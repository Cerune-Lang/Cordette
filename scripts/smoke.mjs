// Run with the extracted kit's own Node and Cerune, without live credentials.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

let stage = 'arguments';
function check(ok) {
  if (!ok) throw new Error(stage);
}

// Accept only the demo server's exact loopback address. Keep its fragment in memory.
async function session(stdout, signal) {
  for await (const line of createInterface({ input: stdout, signal })) {
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#([\w-]{43})$/.exec(line);
    if (match) {
      const port = Number(match[1]);
      check(port > 1023 && port <= 65535);
      return { port, key: match[2] };
    }
  }
  throw new Error(stage);
}

// One direct request per check. node:http does not follow redirects.
function read(port, path, signal, key) {
  const headers = key ? { 'X-Cordette-Session': key } : {};
  return new Promise((accept, reject) => {
    get({ hostname: '127.0.0.1', port, path, headers, agent: false, signal }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.once('error', reject);
      res.once('end', () => accept({ status: res.statusCode, body }));
    }).once('error', reject);
  });
}

async function verify(root, home) {
  stage = 'bundled runtime';
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const binary = name => join(root, 'runtime', name + suffix);
  check((await stat(binary('cerune'))).isFile());
  const env = { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, PATH: '', CERUNE_BIN: '' };
  for (const key of ['SystemRoot', 'WINDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }

  stage = 'demo startup';
  const child = spawn(binary('node'), ['server.mjs', '--demo'], {
    cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = new Promise(done => child.once('close', done));
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const deadline = setTimeout(cancel, 45_000);
  child.on('error', cancel);
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const { port, key } = await session(child.stdout, signal);
    stage = 'unauthenticated request';
    check((await read(port, '/api/state', signal)).status === 403);
    stage = 'demo fixtures';
    const result = await read(port, '/api/state', signal, key);
    check(result.status === 200);
    const state = JSON.parse(result.body);
    check(state.demo === true && state.fault === null);
    check(state.bots.map(b => b.bot.id).sort().join(',') === 'COCOA,MINT');
    check(state.reminders.length === 4);
    check(state.bots.every(b => state.reminders.some(r => r.bot === b.id)));

    stage = 'static assets';
    for (const file of ['index.html', 'style.css', 'app.js']) {
      const asset = await read(port, file === 'index.html' ? '/' : '/' + file, signal);
      check(asset.status === 200 && asset.body.length > 0);
      check(asset.body === await readFile(join(root, 'public', file), 'utf8'));
    }
    const sent = JSON.stringify({op:'stop',bot:1});
    const change = await fetch('http://127.0.0.1:' + port + '/api/manage', {
      method:'POST', signal, redirect:'error', body:sent,
      headers:{Origin:'http://127.0.0.1:' + port,'Content-Type':'application/json','X-Cordette-Session':key}
    });
    const after = await change.json();
    check(change.ok && after.demo && !after.bots[0].active && after.version?.startsWith('v'));
    check(child.exitCode === null && child.signalCode === null && !signal.aborted);
  } finally {
    clearTimeout(deadline);
    child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 3_000);
    await closed;
    clearTimeout(force);
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }

  if (process.platform === 'win32') {
    stage = 'desktop handshake and shutdown';
    for (const [command, expected] of [['DEMO', 0], ['LIVE', 2], ['INVALID', 2]]) {
      const worker = spawn(binary('node'), ['server.mjs', '--desktop'], {
        cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
      const done = new Promise((resolve, reject) => {
        worker.once('close', resolve);
        worker.once('error', reject);
      });
      const timeout = setTimeout(() => worker.kill(), 10_000);
      try {
        worker.stdin.write(command + '\n');
        if (command === 'DEMO') {
          const signal = AbortSignal.timeout(9_000);
          const {port, key} = await session(worker.stdout, signal);
          const reply = await read(port, '/api/state', signal, key);
          check(reply.status === 200 && JSON.parse(reply.body).demo === true);
          worker.stdin.end();
        }
        // With no storage key or an invalid command, startup must fail even
        // while the parent is still waiting for a reply with the pipe open.
        check(await done === expected);
      } finally {
        clearTimeout(timeout);
        if (worker.exitCode === null) worker.kill();
      }
    }
  }

  stage = 'demo storage';
  for (const folder of [home, root]) {
    const files = await readdir(folder, { recursive: true });
    check(!files.some(name => /\.(sqlite3?|db)(-|$)/i.test(name)));
  }
}

try {
  check(process.argv.length === 3 && process.argv[2].length > 0);
  const home = await mkdtemp(join(tmpdir(), 'cordette-smoke-'));
  try {
    await verify(resolve(process.argv[2]), home);
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('Cordette demo smoke check passed.');
} catch {
  // Child output, HTTP errors and stack traces can contain the private address.
  console.error('Cordette demo smoke check failed at ' + stage + '.');
  process.exitCode = 1;
}
