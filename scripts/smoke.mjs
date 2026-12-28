// Run with the extracted kit's own Node and Cerune, without live credentials.
import { spawn, spawnSync } from 'node:child_process';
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

// Accept only the local server's exact loopback address. Keep its fragment in memory.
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
async function verifySessions(root, home, compiler, includeImages) {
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

  const options = { cwd: project, env, windowsHide: true };
  const routes = ['hir', 'mir', 'ssa', 'vm'].map(route => [route, [
    'project', 'run', 'demo', '--manifest', 'Cerune.toml', '--allow-read', '.', '--route', route,
  ]]);
  if (includeImages) {
    for (const format of ['ir', 'vm']) {
      stage = 'project build ' + format;
      const image = join(home, 'demo.' + format);
      const build = spawnSync(compiler, [
        'project', 'build', format, 'demo', '--manifest', 'Cerune.toml', '--allow-read', '.',
        '--include-sources', '-o', image,
      ], { ...options, stdio: 'ignore', timeout: 30000 });
      check(!build.error && build.status === 0);
      // Keep stdin free for demo-test, restart and EOF. The image carries no grant.
      routes.push(['saved-' + format, [
        'run-image', format, image, '--allow-stdin', '--manifest', 'Cerune.toml', '--target', 'demo',
      ]]);
    }
  }

  for (const [route, args] of routes) {
    stage = 'session launch ' + route;
    const child = spawn(compiler, [
      ...args,
      '--permissions-sha256', '3d409c10a94f2c3e58eaabe84df6e7926077674214f0a8a19ca7b01b35437d34',
      '--process-config', config,
    ], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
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
        stage = 'session cleanup ' + route;
        const requested = (await lines.next()).value;
        check(requested === 'false' || requested === 'true');
        console.log(route, i + 1, 'termination_requested=' + requested);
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

function checkHome(state, desktop) {
  check(state.home === true && state.demo === false && state.desktop === desktop);
  check(state.fault === null && state.version?.startsWith('v'));
  for (const list of [state.bots, state.reminders, state.history]) {
    check(Array.isArray(list) && list.length === 0);
  }
}

function checkDemo(state) {
  check(state.demo === true && state.fault === null);
  check(state.bots.map(b => b.bot.id).sort().join(',') === 'COCOA,MINT');
  check(state.reminders.length === 4);
  check(state.bots.every(b => state.reminders.some(r => r.bot === b.id)));
}

async function verifyServer(root, node, env, mode) {
  stage = mode + ' startup';
  const child = spawn(node, ['server.mjs', mode], {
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
    stage = mode + ' without a session';
    check((await localRequest(port, '/api/state', signal)).status === 403);
    const selectDemo = JSON.stringify({op:'demo'});
    check((await localRequest(port, '/api/manage', signal, null, selectDemo)).status === 403);
    const api = async data => {
      const path = data ? '/api/manage' : '/api/state';
      const result = await localRequest(port, path, signal, key, data);
      check(result.status === 200);
      return JSON.parse(result.body);
    };
    if (mode === '--home') {
      stage = 'empty home';
      checkHome(await api(), false);
      stage = 'home permissions';
      const denied = await localRequest(port, '/api/manage', signal, key, JSON.stringify({op:'live'}));
      check(denied.status === 400 && JSON.parse(denied.body).error === 'unknown-operation');
      checkHome(await api(), false);
      stage = 'select demo';
      const seeded = await api(selectDemo);
      check(seeded.home === false);
      checkDemo(seeded);
    }
    stage = mode + ' demo fixtures';
    checkDemo(await api());

    stage = 'static assets';
    for (const file of ['index.html', 'style.css', 'app.js']) {
      const asset = await localRequest(port, file === 'index.html' ? '/' : '/' + file, signal);
      check(asset.status === 200 && asset.body.length > 0);
      check(asset.body === await readFile(join(root, 'public', file), 'utf8'));
    }
    stage = mode + ' stop demo bot';
    const after = await api(JSON.stringify({op:'stop',bot:1}));
    check(after.demo && !after.bots[0].active && after.version?.startsWith('v'));
    if (mode === '--home') {
      stage = 'return to empty home';
      checkHome(await api(JSON.stringify({op:'home'})), false);
      checkHome(await api(), false);
    }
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
}

async function verify(root, home, compiler, includeImages) {
  stage = 'bundled runtime';
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const binary = name => join(root, 'runtime', name + suffix);
  check((await stat(binary('cerune'))).isFile());
  const env = { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, PATH: '', CERUNE_BIN: '' };
  for (const key of ['SystemRoot', 'WINDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }

  // The optional Cerune experiment also runs against the published rc.3 kit.
  const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const hasHome = !(compiler && version === '0.1.0-rc.3');
  if (hasHome) {
    stage = 'portable launchers';
    const win = process.platform === 'win32';
    for (const [file, mode] of [['Cordette', '--home'], ['Demo', '--demo']]) {
      const script = await readFile(join(root, file + (win ? '.cmd' : '.sh')), 'utf8');
      const node = win ? '".\\runtime\\node.exe"' : 'exec ./runtime/node';
      check(script.split(/\r?\n/).includes(node + ' server.mjs ' + mode));
    }
    await verifyServer(root, binary('node'), env, '--home');
  }
  await verifyServer(root, binary('node'), env, '--demo');

  if (process.platform === 'win32') {
    const commands = [['DEMO', 0], ['LIVE', 2], ['INVALID', 2]];
    if (hasHome) commands.push(['HOME', 0], [null, 2]);
    for (const [command, expected] of commands) {
      stage = 'desktop handshake and shutdown ' + (command ?? 'EOF');
      const worker = spawn(binary('node'), ['server.mjs', '--desktop'], {
        cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
      const done = new Promise((resolve, reject) => {
        worker.once('close', resolve);
        worker.once('error', reject);
      });
      const timeout = setTimeout(() => worker.kill(), 10_000);
      try {
        if (command === null) worker.stdin.end();
        else worker.stdin.write(command + '\n');
        if (expected === 0) {
          const signal = AbortSignal.timeout(9_000);
          const {port, key} = await session(worker.stdout, signal);
          const reply = await localRequest(port, '/api/state', signal, key);
          check(reply.status === 200);
          const state = JSON.parse(reply.body);
          if (command === 'HOME') checkHome(state, true);
          else checkDemo(state);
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

  if (compiler) await verifySessions(root, home, compiler, includeImages);
  stage = 'offline storage';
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
  const [kit, mode, compiler, option, ...extra] = process.argv.slice(2);
  check(kit && extra.length === 0);
  if (mode !== undefined) {
    check(mode === '--session' && compiler && !compiler.startsWith('--'));
    check(option === undefined || option === '--include-images');
  }
  const home = await mkdtemp(join(tmpdir(), 'cordette-smoke-'));
  try {
    await verify(resolve(kit), home, compiler && resolve(compiler), option === '--include-images');
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('Cordette demo smoke check passed.');
} catch {
  // Child output, HTTP errors and stack traces can contain the private address.
  console.error('Cordette demo smoke check failed at ' + stage + '.');
  process.exitCode = 1;
}
