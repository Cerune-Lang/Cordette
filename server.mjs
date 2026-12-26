import { mkdirSync } from 'node:fs';
import { build, installed } from './lib/edition.mjs';
import { join } from 'node:path';
import { Demo, seed } from './lib/demo.mjs';
import { Discord } from './lib/discord.mjs';
import { listen } from './lib/http.mjs';
import { Runtime } from './lib/runtime.mjs';
import { nextMinute } from './lib/schedule.mjs';

async function main() {
  const [mode,...rest] = process.argv.slice(2);
  if (rest.length || !['--demo','--live'].includes(mode)) {
    console.error('node server.mjs --demo | --live');
    process.exitCode = 2;
    return;
  }
  const demo = mode === '--demo';
  const profile = demo ? undefined : installed();
  if (!demo && !process.stdout.isTTY) throw new Error('Use an interactive terminal for live mode.');
  if (await nextMinute(60,60,1) !== 5820) throw new Error('Unexpected schedule');
  const storageKey = profile?.setting('STORAGE_KEY');
  if (!demo && !/^[0-9a-f]{64}$/i.test(storageKey ?? '')) {
    console.error('Set ' + build.prefix + 'STORAGE_KEY to 32 random bytes encoded as 64 hexadecimal digits.');
    process.exitCode = 2;
    return;
  }
  process.umask(0o077);
  if (!demo) mkdirSync(profile.dir,{recursive:true,mode:0o700});
  // Acquire the live port before opening the database and recovering pending attempts.
  let runtime;
  const {server,url} = await listen({port:demo ? 0 : 47821, runtime:{
    state: () => ({...runtime.state(),version:build.label}),
    manage: async body => ({...await runtime.manage(body),version:build.label})
  }});
  try {
    runtime = new Runtime({
      filename: demo ? ':memory:' : join(profile.dir,'reminders.sqlite'),
      storageKey, demo, transport:demo ? new Demo() : new Discord(),
      credentials:key => demo ? key : profile.setting('TOKEN_'+key)
    });
    if (demo) await seed(runtime);
  } catch (error) {
    server.close();
    throw error;
  }
  console.log('Cordette',build.label,demo ? '· Demo' : '· Live');
  console.log('Open this private address in your own browser. Keep the link secret.');
  console.log(url);
  const timer = setInterval(() => runtime.tick(), 5000);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    await runtime.shutdown();
    server.close(() => runtime.close());
  };
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}

main().catch(e => {
  console.error(e?.publicCode === 'scheduler-unavailable'
    ? (build.prefix ? 'Extract the complete Cordette package again.' : 'Check CERUNE_BIN and install Cerune 0.12.0.')
    : 'Cannot start Cordette. Check the terminal, local port, storage key and data directory.');
  process.exitCode = 1;
});
