import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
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
  if (!demo && !process.stdout.isTTY) throw new Error('Use an interactive terminal for live mode.');
  if (await nextMinute(60,60,1) !== 5820) throw new Error('Unexpected schedule');
  const storageKey = demo ? undefined : process.env.CORDETTE_STORAGE_KEY;
  if (!demo && !/^[0-9a-f]{64}$/i.test(storageKey ?? '')) {
    console.error('Set CORDETTE_STORAGE_KEY to 32 random bytes encoded as 64 hexadecimal digits.');
    process.exitCode = 2;
    return;
  }
  process.umask(0o077);
  const dir = join(homedir(),'.cordette');
  if (!demo) mkdirSync(dir,{recursive:true,mode:0o700});
  // Acquire the live port before opening the database and recovering pending attempts.
  let runtime;
  const {server,url} = await listen({port:demo ? 0 : 47821, runtime:{
    state: () => runtime.state(),
    manage: body => runtime.manage(body)
  }});
  try {
    runtime = new Runtime({
      filename: demo ? ':memory:' : join(dir,'reminders.sqlite'),
      storageKey, demo, transport:demo ? new Demo() : new Discord(),
      credentials:key => demo ? key : process.env['CORDETTE_TOKEN_'+key]
    });
    if (demo) await seed(runtime);
  } catch (error) {
    server.close();
    throw error;
  }
  console.log(demo ? 'Cordette · Demo' : 'Cordette · Live');
  console.log('Open this private address in your own browser. Keep the link secret.');
  console.log(url);
  const timer = setInterval(() => runtime.tick(), 5000);
  const stop = () => {
    clearInterval(timer);
    server.close();
    // Node waits for pending requests. Abrupt exits are recovered from the journal.
  };
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}

main().catch(e => {
  console.error(e?.publicCode === 'scheduler-unavailable'
    ? 'Check CERUNE_BIN and install Cerune 0.12.0 or newer.'
    : 'Cannot start Cordette. Check the terminal, local port, storage key and data directory.');
  process.exitCode = 1;
});
