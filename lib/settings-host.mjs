// The desktop host owns OS integration. The web page can request booleans,
// never a command, a registry value, a path or notification text.
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { problem } from './schedule.mjs';

const unavailable = () => problem('startup-unavailable');

export function windowsHost(pipe, output) {
  let serial=0, pending;
  function exchange(flags, replies) {
    if (pending || pipe.closed) return Promise.reject(unavailable());
    return new Promise((resolve,reject)=>{
      const id=++serial;
      const finish=reply=>{
        clearTimeout(timer);
        pending=undefined;
        if (replies.includes(reply)) resolve(reply);
        else reject(unavailable());
      };
      const timer=setTimeout(()=>finish(),5000);
      pending={id,finish};
      output.write('PREFS '+id+' '+flags+'\n');
    });
  }
  pipe.on('line',line=>{
    const match=/^PREFS ([1-9]\d*) (ON|OFF|OK|ERROR)$/.exec(line);
    if (match && pending?.id===Number(match[1])) pending.finish(match[2]);
  });
  pipe.once('close',()=>pending?.finish());
  return {
    tray:true,
    async login() { return (await exchange('? 0 0 0 0',['ON','OFF']))==='ON'; },
    async apply(values,login) {
      const flags=[values.tray,values.hidden,values.closeToTray,values.notifications].map(Number);
      await exchange([login===undefined ? '-' : Number(login),...flags].join(' '),['OK']);
    },
    notify(kind) {
      if (!pipe.closed && ['sent','attention'].includes(kind)) output.write('NOTICE '+kind+'\n');
    }
  };
}

// Only the installed Linux package has a durable launch path. A copied
// archive or a browser running the demo cannot register a command.
export function linuxHost(config,rc) {
  const app=rc ? 'cordette-rc' : 'cordette';
  const dir=join(config,'autostart');
  const file=join(dir,app+'.desktop');
  const executable='/usr/bin/'+app;
  const entry=['[Desktop Entry]','Type=Application','Name='+(rc ? 'Cordette RC':'Cordette'),
    'TryExec='+executable,'Exec='+executable,'Terminal=true',''].join('\n');
  function login() {
    if (!isAbsolute(config)) throw unavailable();
    for (const path of [config,dir]) {
      const stat=lstatSync(path,{throwIfNoEntry:false});
      if (stat && !stat.isDirectory()) throw unavailable();
    }
    const s=lstatSync(file,{throwIfNoEntry:false});
    if (!s) return false;
    if (!s.isFile() || s.nlink!==1 || s.size!==entry.length || readFileSync(file,'utf8')!==entry)
      throw unavailable();
    return true;
  }
  return {
    tray:false,login,
    apply(_values,enabled) {
      if (enabled===undefined || login()===enabled) return;
      if (enabled) {
        mkdirSync(dir,{recursive:true,mode:0o700});
        writeFileSync(file,entry,{mode:0o600,flag:'wx'});
      } else unlinkSync(file);
    }
  };
}
