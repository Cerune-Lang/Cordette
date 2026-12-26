// Run with the extracted kit's own Node and Cerune, without live credentials.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

let stage = 'arguments';
function check(ok) {
  if (!ok) throw new Error(stage);
}

// Accept only the demo server's exact loopback address. Keep its fragment in memory.
function parseAddress(line) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#([\w-]{43})$/.exec(line);
  check(match);
  const port = Number(match[1]);
  check(port > 1023 && port <= 65535);
  return { port, key: match[2] };
}

async function session(stdout, signal) {
  for await (const line of createInterface({ input: stdout, signal })) {
    if (line.startsWith('http://')) return parseAddress(line);
  }
  throw new Error(stage);
}

// One direct request per check. node:http does not follow redirects.
function localRequest(port, path, signal, key, data) {
  const headers = key ? { 'X-Cordette-Session': key } : {};
  const method = data ? 'POST' : 'GET';
  if (data) {
    headers.Origin = 'http://127.0.0.1:' + port;
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(data);
  }
  return new Promise((accept, reject) => {
    request({ hostname: '127.0.0.1', port, path, method, headers, agent: false, signal }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.once('error', reject);
      res.once('end', () => accept({ status: res.statusCode, body }));
    }).once('error', reject).end(data);
  });
}

// Optional Windows development test. Only the demo server runs inside the kit.
async function verifySessions(root, home, compiler) {
  check(process.platform === 'win32');
  const project = fileURLToPath(new URL('../experiments/desktop-session/', import.meta.url));
  const env = {};
  for (const name of ['SystemRoot', 'WINDIR']) if (process.env[name]) env[name] = process.env[name];
  const config = join(home, 'demo.json');
  await writeFile(config, JSON.stringify({
    schema: 'cerune-process-v1', platform: 'windows',
    limits: { arguments: 2, argument_bytes: 64, stdin_bytes: 5, output_bytes: 4224,
      timeout_ms: 30000, cleanup_timeout_ms: 5000 },
    transfer_bytes: 32768,
    targets: [{ name: 'demo', executable: join(root, 'runtime', 'node.exe'),
      directory: root, environment: Object.entries(env) }],
  }), { flag: 'wx' });

  for (const route of ['hir', 'mir', 'ssa', 'vm']) {
    stage = 'project run ' + route;
    const child = spawn(compiler, [
      'project', 'run', 'demo', '--manifest', 'Cerune.toml', '--allow-read', '.', '--route', route,
      '--permissions-sha256', '3d409c10a94f2c3e58eaabe84df6e7926077674214f0a8a19ca7b01b35437d34',
      '--process-config', config,
    ], { cwd: project, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const done = new Promise(resolve => {
      child.once('close', resolve);
      child.once('error', () => resolve(-1));
    });
    let diagnostics = false;
    child.stderr.on('data', () => { diagnostics = true; });
    child.stdin.on('error', () => { diagnostics = true; });
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(75000)]);
    const interrupt = () => controller.abort();
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    const lines = createInterface({ input: child.stdout, signal })[Symbol.asyncIterator]();
    try {
      child.stdin.write('demo-test\n');
      let previous;
      for (let i = 0; i < 2; i++) {
        stage = 'session notification ' + route;
        const { port, key } = parseAddress((await lines.next()).value);
        stage = 'session authorization ' + route;
        check(key !== previous);
        check((await localRequest(port, '/api/state', signal)).status === 403);
        if (previous) check((await localRequest(port, '/api/state', signal, previous)).status === 403);
        const response = await localRequest(port, '/api/state', signal, key);
        check(response.status === 200);
        const state = JSON.parse(response.body);
        check(state.demo && state.fault === null && state.reminders.length === 4);
        check(state.bots.map(b => b.bot.id).sort().join(',') === 'COCOA,MINT');
        previous = key;
        if (i === 0) child.stdin.write('restart\n');
        else child.stdin.end();
      }
      stage = 'session collection ' + route;
      check((await lines.next()).value === 'closed' && (await lines.next()).done);
      check(await done === 0 && !diagnostics && !signal.aborted);
      console.log('Verified demo restart and shutdown via ' + route + '.');
    } finally {
      if (!child.stdin.writableEnded) child.stdin.end();
      const kill = setTimeout(() => child.kill(), 5000);
      await done;
      clearTimeout(kill);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  }
}

async function verify(root, home, compiler) {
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
    check((await localRequest(port, '/api/state', signal)).status === 403);
    stage = 'demo fixtures';
    const result = await localRequest(port, '/api/state', signal, key);
    check(result.status === 200);
    const state = JSON.parse(result.body);
    check(state.demo === true && state.fault === null);
    check(state.bots.map(b => b.bot.id).sort().join(',') === 'COCOA,MINT');
    check(state.reminders.length === 4);
    check(state.bots.every(b => state.reminders.some(r => r.bot === b.id)));

    stage = 'static assets';
    for (const file of ['index.html', 'style.css', 'app.js']) {
      const asset = await localRequest(port, file === 'index.html' ? '/' : '/' + file, signal);
      check(asset.status === 200 && asset.body.length > 0);
      check(asset.body === await readFile(join(root, 'public', file), 'utf8'));
    }
    const sent = JSON.stringify({op:'stop',bot:1});
    const change = await localRequest(port, '/api/manage', signal, key, sent);
    const after = JSON.parse(change.body);
    check(change.status === 200 && after.demo && !after.bots[0].active && after.version?.startsWith('v'));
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
          const reply = await localRequest(port, '/api/state', signal, key);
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

  if (compiler) await verifySessions(root, home, compiler);
  stage = 'demo storage';
  for (const folder of [home, root]) {
    const files = await readdir(folder, { recursive: true });
    check(!files.some(name => /\.(sqlite3?|db)(-|$)/i.test(name)));
  }
}

try {
  // Node stream and HTTP debugging can log fragments or session headers.
  stage = 'Node debug settings';
  check(!process.env.NODE_DEBUG && !process.env.NODE_DEBUG_NATIVE);
  stage = 'arguments';
  const probe = process.argv.length === 5 && process.argv[3] === '--session' && process.argv[4];
  check((process.argv.length === 3 || probe) && process.argv[2].length > 0);
  const home = await mkdtemp(join(tmpdir(), 'cordette-smoke-'));
  try {
    await verify(resolve(process.argv[2]), home, probe && resolve(probe));
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('Cordette demo smoke check passed.');
} catch {
  // Child output, HTTP errors and stack traces can contain the private address.
  console.error('Cordette demo smoke check failed at ' + stage + '.');
  process.exitCode = 1;
}
