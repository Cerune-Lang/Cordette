import { mkdirSync } from 'node:fs';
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

async function main() {
  let [mode = '--home',...rest] = process.argv.slice(2);
  // On Windows the installed window keeps this pipe open for the life
  // of the session. A disconnect ends the server even if the window crashes.
  if (mode === '--desktop' && !rest.length && build.prefix && process.platform === 'win32'
      && !process.stdin.isTTY && !process.stdout.isTTY) {
    desktop = createInterface({input:process.stdin});
    const [command] = await Promise.race([once(desktop,'line'),once(desktop,'close')]);
    mode = command === 'HOME' ? '--home' : command === 'DEMO' ? '--demo' : command === 'LIVE' ? '--live' : null;
    if (!mode) desktop.close();
  }
  if (rest.length || !['--home','--demo','--live'].includes(mode)) {
    console.error('node server.mjs [--home | --demo | --live]');
    process.exitCode = 2;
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
  process.umask(0o077);
  if (live) mkdirSync(profile.dir,{recursive:true,mode:0o700});

  const common = { desktop: Boolean(desktop), version: build.label };
  let runtime;
  let changing;
  let stopping = false;
  async function changeDemo() {
    if (runtime) {
      const previous = runtime;
      runtime = undefined;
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
      if (stopping) throw problem('stopped');
      if (runtime) return { ...runtime.state(), ...common, home: false };
      return { ...common, home: true, demo: false, bots: [], reminders: [], history: [], fault: null };
    },
    async manage(body) {
      if (stopping) throw problem('stopped');
      if (changing) throw problem('busy');
      const { op } = body;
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
      return { ...updated, ...common, home: false };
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
  const timer = setInterval(() => runtime?.tick(), 5000);
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    if (changing) await Promise.allSettled([changing]);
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
