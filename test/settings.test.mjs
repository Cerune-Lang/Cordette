import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppSettings } from '../lib/settings.mjs';
import { linuxHost, windowsHost } from '../lib/settings-host.mjs';

function fixture(t,host) {
  const dir=mkdtempSync(join(tmpdir(),'cordette-settings-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir,folder:'.cordette-rc',host};
}
const read=(prefs,manager)=>prefs.manage({op:'settings'},manager);
const save=(prefs,previous,patch,manager)=>prefs.manage({
  op:'save-settings',revision:previous.revision,values:{...previous.values,...patch}
},manager);
const reset=(prefs,previous,manager)=>prefs.manage({op:'reset-settings',revision:previous.revision},manager);
const denied=publicCode=>({publicCode});

test('fresh and existing profiles default to no side effects, keeping the database independent',async t=>{
  const options=fixture(t);
  const file=join(options.dir,'reminders.sqlite');
  writeFileSync(file,'old data');
  const initial=new AppSettings(options);
  const first=await read(initial);
  assert.equal(first.folder,'~/.cordette-rc');
  assert.equal(first.values.theme,'lilac');
  assert.ok(Object.values(first.values).every(v=>v===false || v==='lilac'));
  assert.deepEqual(readdirSync(options.dir),['reminders.sqlite']);
  const current=await save(initial,first,{theme:'dark',dailyBackup:true});
  const next=new AppSettings(options);
  assert.deepEqual(await read(next),current);
  await assert.rejects(save(next,first,{theme:'sky'}),denied('settings-changed'));
  await reset(next,current);
  assert.deepEqual((await read(new AppSettings(options))).values,first.values);
  assert.equal(readFileSync(file,'utf8'),'old data');
});

test('reject unexpected keys, ill-typed values, unsupported host actions and hidden windows without a tray',async t=>{
  const options=fixture(t);
  const s=new AppSettings(options);
  const initial=await read(s);
  for (const patch of [{token:'test'}, {tray:1},{theme:'other'}, {theme:[]}, {autoStart:true},
    {notifications:true},{restoreBots:true},{dailyBackup:null},{hidden:true},{closeToTray:true}]) {
    await assert.rejects(save(s,initial,patch),denied('invalid-settings'));
  }
  await assert.rejects(s.manage({op:'settings',command:'other'}),denied('invalid-settings'));
  assert.deepEqual(readdirSync(options.dir),[]);
});

test('only a confirmed reset repairs damaged preferences, newer formats and linked files stay intact',async t=>{
  const options=fixture(t);
  const file=join(options.dir,'settings.json');
  writeFileSync(file,'{bad');
  let s=new AppSettings(options);
  const first=await read(s);
  assert.equal(first.warning,'settings-damaged');
  assert.equal(s.restoreBots,false);
  await assert.rejects(save(s,first,{theme:'sky'}),denied('settings-damaged'));
  assert.equal((await reset(s,first)).warning,null);
  const future='{"version":2,"values":{}}';
  writeFileSync(file,future);
  s=new AppSettings(options);
  await assert.rejects(reset(s,await read(s)),denied('settings-unavailable'));
  assert.equal(readFileSync(file,'utf8'),future);
  linkSync(file,join(options.dir,'another'));
  s=new AppSettings(options);
  await assert.rejects(reset(s,await read(s)),denied('settings-unavailable'));
});

test('desktop host messages contain only flags and bounded notice types, and require matching acknowledgement',async t=>{
  const pipe=new EventEmitter();
  const lines=[];
  let registered=false;
  const host=windowsHost(pipe,{write(line) {
    lines.push(line);
    if (line.startsWith('NOTICE')) return;
    const [,id,login]=line.split(' ');
    if (login==='1' || login==='0') registered=login==='1';
    pipe.emit('line','PREFS 0 ERROR');
    pipe.emit('line','PREFS '+id+' '+(login==='?' ? registered?'ON':'OFF' : 'OK'));
  }});
  const options=fixture(t,host);
  const p=new AppSettings(options);
  await p.start();
  assert.deepEqual(lines,['PREFS 1 - 0 0 0 0\n']);
  const first=await read(p);
  p.notice('sent');
  assert.equal(lines.length,2);
  const saved=await save(p,first,{autoStart:true,tray:true,hidden:true,closeToTray:true,notifications:true});
  assert.ok(saved.values.autoStart && registered);
  assert.ok(lines.includes('PREFS 4 1 1 1 1 1\n'));
  p.notice('message text');
  p.notice('sent');
  assert.deepEqual(lines.filter(line=>line.startsWith('NOTICE')),['NOTICE sent\n']);
  const restarted=new AppSettings(options);
  await restarted.start();
  assert.equal(lines.at(-1).split(' ').slice(2).join(' '),'- 1 1 1 1\n');
  assert.ok(!readFileSync(join(options.dir,'settings.json'),'utf8').includes('autoStart'));
  await reset(restarted,saved);
  assert.equal(registered,false);
  const closed=windowsHost(pipe,{write(){pipe.emit('close');}});
  await assert.rejects(closed.login(),denied('startup-unavailable'));
});

test('Linux login is installed on request only and respects other launchers in the same folder',async t=>{
  const options=fixture(t);
  const config=join(options.dir,'config');
  options.host=linuxHost(config,true);
  const settings=new AppSettings(options);
  const file=join(config,'autostart','cordette-rc.desktop');
  await settings.start();
  const first=await read(settings);
  assert.equal(existsSync(config),false);
  const second=await save(settings,first,{autoStart:true});
  assert.ok(second.values.autoStart);
  assert.match(readFileSync(file,'utf8'),/^Exec=\/usr\/bin\/cordette-rc$/m);
  assert.equal(linuxHost(config,false).login(),false);
  await reset(settings,second);
  assert.equal(existsSync(file),false);
  writeFileSync(file,'unrelated application');
  const last=await read(settings);
  assert.equal(last.capabilities.login,false);
  assert.equal(last.warning,'startup-unavailable');
  await assert.rejects(reset(settings,last),denied('startup-unavailable'));
  assert.equal(readFileSync(file,'utf8'),'unrelated application');
});

test('an OS error rolls back the requested restore policy and leaves settings unchanged',async t=>{
  const opts=fixture(t,{login:()=>false, apply(){throw new Error('private detail');}});
  const called=[];
  const manager={locked:false,setRestoreBots:value=>called.push(value)};
  const s=new AppSettings(opts);
  await assert.rejects(save(s,await read(s,manager),{autoStart:true,restoreBots:true},manager),
    denied('startup-unavailable'));
  assert.deepEqual(called,[true,false]);
  assert.deepEqual(readdirSync(opts.dir),[]);
  assert.equal(s.restoreBots,false);
});

test('restore is opt-in and daily snapshots cover an unlocked UTC day, including wake and restart',async t=>{
  const options=fixture(t);
  const settings=new AppSettings(options);
  let open=false, snapshots=0, starts=0;
  const mgr={get locked(){return !open;},resume:()=>starts++,setRestoreBots(){},
    autoBackup(){snapshots++; return true;}};
  const today=Date.UTC(2026,1,1);
  const next=today+86400000;
  await settings.resume(mgr);
  assert.equal(starts,0);
  open=true;
  await save(settings,await read(settings,mgr),{dailyBackup:true,restoreBots:true},mgr);
  assert.equal(starts,0);
  open=false;
  await settings.checkBackup(mgr,()=>[],today);
  assert.equal(snapshots,0);
  open=true;
  await settings.checkBackup(mgr,()=>[],today);
  await settings.checkBackup(mgr,()=>[],today+3600000);
  assert.equal(snapshots,1);
  const again=new AppSettings(options);
  await again.resume(mgr);
  assert.equal(starts,1);
  await again.checkBackup(mgr,()=>['2026-02-01-Abcdef'],today+3600000);
  assert.equal(snapshots,1);
  await again.checkBackup(mgr,()=>{throw new Error('private');},next);
  assert.equal(again.appearance.settingsAlert,'backup-unavailable');
  const saved=await save(again,await read(again,mgr),{theme:'sky'},mgr);
  assert.equal(saved.settingsAlert,'backup-unavailable');
  await again.checkBackup(mgr,()=>[],next+120000);
  assert.equal(snapshots,1);
  await again.checkBackup(mgr,()=>[],next+3600000);
  assert.equal(snapshots,2);
  assert.equal(again.appearance.settingsAlert,null);
});

test('saving a theme and recovering a backup keep the failed restart visible',async t=>{
  const settings=new AppSettings(fixture(t));
  const manager={locked:false,setRestoreBots(){},resume(){throw new Error('private');}};
  await save(settings,await read(settings,manager),{restoreBots:true,dailyBackup:true},manager);
  await settings.resume(manager);
  await settings.checkBackup(manager,()=>{throw new Error('private');},0);
  const saved=await save(settings,await read(settings,manager),{theme:'dark'},manager);
  assert.equal(saved.settingsAlert,'resume-failed');
  assert.deepEqual(saved.otherAlerts,['backup-unavailable']);
  await settings.checkBackup(manager,()=>['1970-01-01-Abcdef'],900000);
  assert.deepEqual(settings.appearance,{theme:'dark',settingsAlert:'resume-failed'});
});
