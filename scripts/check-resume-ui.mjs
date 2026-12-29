// Exercise the shipped markup and event handlers with two fictional registrations.
// The browser receives no session key and the fixture has no Discord connection.
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

// This function runs in the test page before the deferred app script.
function exercise() {
  const bots=['checking','queued'].map((resuming,index)=>({
    id:index+1, resuming, active:false, sending:false,
    bot:{name:'Example'}, guild:{name:'Group '+index},
    channels:[{id:'3',name:'test'}], roles:[]
  }));
  const now=Date.UTC(2027,0,1);
  const reminders=bots.map(({id})=>({
    bot:id, id, title:'Example', channelId:'3', days:0, content:'Reminder', due:now+3600000
  }));
  // Sunday 15:00 UTC is Monday 00:00 JST. The second bot stays on Sunday.
  for (const [i,r] of reminders.entries()) {
    const time=Date.UTC(2027,0,3,15)-i*60000;
    Object.assign(r,{start:time/60000,due:time,offset:0,days:64});
  }
  const state={now,managed:true,epoch:1,version:'test',restoring:true,bots,reminders,history:[]};
  const requests=[];
  window.fetch=async (url,options)=>{
    if (url==='/api/state' && options.method==='GET') return Response.json(state);
    const {op,bot,epoch}=JSON.parse(options.body);
    requests.push(op+'-'+bot);
    if (url!=='/api/manage' || options.method!=='POST' || epoch!==1 || op!=='stop') {
      throw new Error('Unexpected request');
    }
    delete bots[bot-1].resuming;
    state.restoring=bots.some(b=>b.resuming);
    return Response.json(state);
  };

  const el=id=>document.getElementById(id);
  const toggle=el('toggle');
  const status=()=>el('status').textContent;
  const check=(ok,step)=>{
    if (!ok) {
      document.body.dataset.check=step;
      throw new Error(step);
    }
  };
  const checkEditingDisabled=disabled=>{
    const buttons=el('cards').querySelectorAll('button');
    check(buttons.length===2 && [...buttons].every(b=>b.disabled===disabled),'edit-delete');
    check(el('new').disabled===disabled,'create');
  };
  async function waitFor(test,step) {
    for (let i=0;i<100;i++) {
      if (test()) return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    check(false,step);
  }
  let pageError=false;
  window.addEventListener('error',()=>{ pageError=true; });
  window.addEventListener('unhandledrejection',()=>{ pageError=true; });
  window.confirm=()=>false;
  window.addEventListener('load',async ()=>{
    await waitFor(()=>status()==='再開確認中','first-check');
    for (const [index,label] of [[1,'再開待ち'],[0,'再開確認中']]) {
      el('accounts').querySelectorAll('.account')[index].click();
      check(status()===label && el('forget').hidden,'registration');
      checkEditingDisabled(true);
      const card=el('cards').querySelector('article');
      check(card.querySelector('.pill').textContent===(index?'毎週 日':'毎週 月'),'weekly-day');
      check(card.querySelector('.when small').textContent===(index?'01/03':'01/04'),'weekly-date');
      check(!toggle.disabled && toggle.textContent.includes('停止する'),'stop-control');
      toggle.click();
      // The first cancellation leaves the other check running.
      await waitFor(()=>status()==='停止中' && toggle.disabled===(index===1),'cancel');
    }
    checkEditingDisabled(false);
    el('cards').querySelector('button').click();
    check(el('editor').open && el('time').value==='2027-01-03T15:00' &&
      el('offset').value==='0' && el('week').querySelector('[aria-pressed=true]').textContent==='日','weekly-edit');
    el('editor').close();
    check(toggle.textContent.includes('起動する'),'start-control');
    check(requests.join(',')==='stop-2,stop-1','requests');
    check(!pageError && el('grid').children.length>7,'render');
    document.body.dataset.check='passed';
  });
}

const load=file=>readFile(new URL('../public/'+file,import.meta.url),'utf8');
const html=(await load('index.html')).replace('</body>','<script src="/check.js"></script></body>');
const pages=new Map([
  ['/', ['text/html',html]],
  ['/check.js', ['text/javascript',`(${exercise})();`]],
  ['/app.js', ['text/javascript',await load('app.js')]],
  ['/style.css', ['text/css',await load('style.css')]]
]);
const server=createServer((req,res)=>{
  const page=pages.get(req.url);
  if (!page || req.method!=='GET') return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':page[0]+'; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'"});
  res.end(page[1]);
});
const profile=await mkdtemp(join(tmpdir(),'cordette-ui-'));
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {stdout}=await promisify(execFile)(process.argv[2] || 'google-chrome',[
    '--headless=new','--no-first-run','--disable-background-networking','--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--disable-extensions','--user-data-dir='+profile,'--dump-dom','--virtual-time-budget=6000',
    'http://127.0.0.1:'+server.address().port+'/'
  ],{timeout:30000,windowsHide:true});
  const result=stdout.match(/<body\b[^>]* data-check="([a-z-]+)"/)?.[1];
  if (result!=='passed') throw new Error('Resume controls failed at '+(result || 'page load'));
  console.log('Queued and checking registrations cancelled in order. Editing available after both stops.');
} finally {
  server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:3});
}
