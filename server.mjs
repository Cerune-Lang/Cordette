import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer as localSocket } from 'node:net';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AppSettings, preferencesOp } from './lib/settings.mjs';
import { linuxHost, windowsHost } from './lib/settings-host.mjs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { build, installed } from './lib/edition.mjs';
import { join } from 'node:path';
import { listen } from './lib/http.mjs';
import { nextMinute, problem } from './lib/schedule.mjs';

let desktop;
let serving = false;

// The welcome screen can open before Cerune or a bot has been configured.
async function openRuntime(profile, storageKey) {
  if (await nextMinute(60,60,1) !== 5820) throw problem('scheduler-unavailable');
  const { Runtime } = await import('./lib/runtime.mjs');
  if (profile) {
    const { Discord } = await import('./lib/discord.mjs');
    return new Runtime({
      filename: join(profile.dir,'reminders.sqlite'), storageKey,
      transport: new Discord(), credentials: key => profile.setting('TOKEN_'+key)
    });
  }
  const { Demo, seed } = await import('./lib/demo.mjs');
  const demo = new Runtime({
    filename: ':memory:', demo: true, transport: new Demo(), credentials: key => key
  });
  try {
    await seed(demo);
    return demo;
  } catch (error) {
    await demo.shutdown();
    demo.close();
    throw error;
  }
}

async function openManager(settings,resumeSession=false) {
  let restoring=resumeSession;
  // Keep one listener for the database, including while the GUI restores a backup.
  if (process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE || process.env.NODE_OPTIONS ||
      process.execArgv.some(arg=>/^--(inspect|trace|report|diagnostic|heapsnapshot|tls-keylog)/.test(arg))) {
    throw problem('manager-unavailable');
  }
  const profile=installed();
  const { Connections }=await import('./lib/connections.mjs');
  const { systemVault }=await import('./lib/vault.mjs');
  const { Discord }=await import('./lib/discord.mjs');
  const { listBackups }=await import('./lib/recovery.mjs');
  const manager=new Connections({dir:profile.dir,vault:systemVault(),discord:new Discord(),
    restoreBots:settings.restoreBots,onNotice:kind=>settings.notice(kind),
    edition:build.prefix==='CORDETTE_RC_' ? 'rc' : 'stable'});
  const view=data=>({...data,...settings.appearance,resumeSession,restoring,desktop:Boolean(desktop),version:build.label,epoch:manager.generation});
  let saving;
  const listener=await listen({port:47821,runtime:{
    get generation() { return manager.generation; },
    state:()=>view(manager.state()),
    manage:async body=>{
      if (body.epoch!==manager.generation) throw problem('stale');
      if ((saving || (restoring && !preferencesOp(body.op))) && body.op!=='stop') throw problem('busy');
      if (preferencesOp(body.op)) {
        saving=settings.manage(body,manager);
        try { return await saving; }
        finally { saving=undefined; }
      }
      return view(await manager.manage(body));
    }
  }});
  const timer=setInterval(()=>{
    manager.tick();
    if (!saving) void settings.checkBackup(manager,listBackups);
  },5000);
  let stopping=false;
  return {url:listener.url,async resume(){
    try { await settings.resume(manager); }
    finally { restoring=false; }
  },async stop(){
    if (stopping) return;
    stopping=true;
    clearInterval(timer);
    if (saving) await Promise.allSettled([saving]);
    await manager.shutdown();
    listener.server.close(()=>manager.close());
  }};
}

async function main() {
  let [mode = '--home',...rest] = process.argv.slice(2);
  let initial=mode==='--home' && process.stdout.isTTY;
  let test=false;
  // On Windows the installed window keeps this pipe open for the life
  // of the session. A disconnect ends the server even if the window crashes.
  if (mode === '--desktop' && !rest.length && build.prefix && process.platform === 'win32'
      && !process.stdin.isTTY && !process.stdout.isTTY) {
    desktop = createInterface({input:process.stdin});
    const [command] = await Promise.race([once(desktop,'line'),once(desktop,'close')]);
    initial=command==='LOGIN' || command==='START';
    test=command==='TEST';
    mode=initial || test || command==='HOME' ? '--home' : command==='DEMO' ? '--demo'
      : command==='LIVE' ? '--live' : command==='MANAGE' ? '--manage' : null;
    if (!mode) desktop.close();
  }
  if (rest.length || !['--home','--demo','--live','--manage'].includes(mode)) {
    console.error('node server.mjs [--home | --demo | --live | --manage]');
    process.exitCode = 2;
    return;
  }
  process.umask(0o077);
  const managedApp=build.prefix && !test && ['--home','--manage'].includes(mode);
  let host, profileLock;
  if (managedApp) {
    // Hold one edition-specific application slot across Home -> Manager.
    // The database listener still excludes a second worker in legacy Live.
    profileLock=localSocket(socket=>socket.destroy());
    const slot=process.platform==='win32' ? '\\\\.\\pipe\\cordette-app-'+build.folder :
      '\0cordette-app-'+process.getuid()+'-'+build.folder;
    const name=process.platform==='win32' ? slot+'-'+createHash('sha256').update(homedir()).digest('hex').slice(0,24) : slot;
    profileLock.listen(name);
    await once(profileLock,'listening');
    profileLock.unref();
    if (desktop) host=windowsHost(desktop,process.stdout);
    else if (process.platform==='linux' &&
        fileURLToPath(import.meta.url)==='/opt/cordette-rc/server.mjs' && build.folder==='.cordette-rc') {
      host=linuxHost(process.env.XDG_CONFIG_HOME || join(homedir(),'.config'),true);
    }
  }
  // A manually launched Live window inherits the tray policy, but its
  // settings dialog, like the demo, has no authority to change it.
  if (mode==='--live' && desktop) host=windowsHost(desktop,process.stdout);
  const settings=new AppSettings(managedApp || host ? {dir:installed().dir,folder:build.folder,host} : {});
  const resume=initial && managedApp && settings.restoreBots;
  if (mode==='--manage' || resume) {
    if (!desktop && !process.stdout.isTTY) throw problem('invalid-session');
    const manager=await openManager(settings,resume);
    console.log(manager.url);
    void settings.start().then(()=>{ if (resume) return manager.resume(); });
    if (desktop) {
      serving=true;
      desktop.once('close',manager.stop);
      if (desktop.closed) await manager.stop();
    }
    process.once('SIGINT',manager.stop);
    process.once('SIGTERM',manager.stop);
    return;
  }
  const live = mode === '--live';
  const profile = live ? installed() : undefined;
  if (live && !desktop && !process.stdout.isTTY) throw new Error('Use an interactive terminal for live mode.');
  const storageKey = profile?.setting('STORAGE_KEY');
  if (live && !/^[0-9a-f]{64}$/i.test(storageKey ?? '')) {
    console.error('Set ' + build.prefix + 'STORAGE_KEY to 32 random bytes encoded as 64 hexadecimal digits.');
    process.exitCode = 2;
    return;
  }
  if (live) mkdirSync(profile.dir,{recursive:true,mode:0o700});

  const common = { desktop: Boolean(desktop), version: build.label,
    ...(build.prefix && mode==='--demo' ? {directDemo:true} : {}) };
  let runtime;
  let preview=new AppSettings();
  let changing;
  let manager;
  let stopping = false;
  async function changeDemo() {
    if (runtime) {
      const previous = runtime;
      runtime = undefined;
      preview=new AppSettings();
      await previous.shutdown();
      previous.close();
    } else {
      // Publish the demo only after every fictional reminder is ready.
      runtime = await openRuntime();
    }
  }
  const session = {
    generation: 0,
    state() {
      if (stopping || manager) throw problem('stopped');
      if (runtime) return { ...runtime.state(), ...common, ...preview.appearance, home: false };
      return { ...common, ...settings.appearance, home: true, demo: false, bots: [], reminders: [], history: [], fault: null };
    },
    async manage(body) {
      if (stopping) throw problem('stopped');
      if (changing) throw problem('busy');
      const { op } = body;
      if (preferencesOp(op)) {
        changing=(runtime ? preview : settings).manage(body);
        try { return await changing; }
        finally { changing=undefined; }
      }
      if (op==='open-manager' && !desktop && build.prefix && mode==='--home' &&
          !runtime && !manager && Object.keys(body).length===1) {
        // The desktop window uses its own confirmed MANAGE handshake. Portable
        // launchers move to a fresh origin and session before opening the vault.
        this.generation++;
        changing=openManager(settings);
        try {
          manager=await changing;
          server.close();
          clearInterval(timer);
          return {location:manager.url};
        } catch { throw problem('manager-unavailable'); }
        finally { changing=undefined; }
      }
      if (manager) throw problem('stopped');
      if (op === 'demo' || op === 'home') {
        if (live || op !== (runtime ? 'home' : 'demo') || Object.keys(body).length !== 1) {
          throw problem('unknown-operation');
        }
        this.generation++;
        changing = changeDemo();
        try { await changing; }
        finally { changing = undefined; this.generation++; }
        return this.state();
      }
      if (!runtime || op === 'live') throw problem('unknown-operation');
      const current = runtime;
      const updated = await current.manage(body);
      if (stopping) throw problem('stopped');
      if (current !== runtime) throw problem('stale');
      return { ...updated, ...common, ...preview.appearance, home: false };
    }
  };
  // Acquire the live port before opening the database and recovering pending attempts.
  const {server,url} = await listen({port:live ? 47821 : 0, runtime:session});
  try {
    if (mode !== '--home') runtime = await openRuntime(profile, storageKey);
  } catch (error) {
    server.close();
    throw error;
  }
  if (!desktop) {
    console.log('Cordette',build.label,live ? '· Live' : runtime ? '· Demo' : '· Home');
    console.log('Open this private address in your own browser. Keep the link secret.');
  }
  console.log(url);
  void settings.start();
  const timer = setInterval(() => runtime?.tick(), 5000);
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    if (changing) await Promise.allSettled([changing]);
    if (manager) return manager.stop();
    await runtime?.shutdown();
    server.close(() => runtime?.close());
  };
  if (desktop) {
    serving = true;
    desktop.once('close',stop);
    if (desktop.closed) await stop();
  }
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}

main().catch(e => {
  console.error(e?.publicCode === 'scheduler-unavailable'
    ? (build.prefix ? 'Extract the complete Cordette package again.' : 'Check CERUNE_BIN and install Cerune 0.12.0.')
    : 'Cannot start Cordette. Check the terminal, local port, storage key and data directory.');
  process.exitCode = 1;
}).finally(() => {
  if (desktop && !serving) {
    desktop.close();
    process.stdin.destroy();
  }
});
