import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const home = {
  home: true, demo: false, desktop: false, version: 'dev', theme: 'lilac', settingsAlert: null,
  bots: [], reminders: [], history: [], fault: null
};
const env = {};
for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'CERUNE_BIN']) {
  if (process.env[key]) env[key] = process.env[key];
}

async function launch(t, args, cwd = root, desktopCommand) {
  const child = spawn(process.execPath, ['server.mjs', ...args], {
    cwd, env:{...env,HOME:cwd,USERPROFILE:cwd}, windowsHide: true, stdio: ['pipe','pipe','ignore']
  });
  const done = once(child, 'close').then(([code]) => code);
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await done;
  });
  const signal = AbortSignal.timeout(30000);
  if (desktopCommand) child.stdin.write(desktopCommand + '\n');
  const output = createInterface({ input: child.stdout, signal });
  for await (const line of output) {
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#([\w-]{43})$/.exec(line);
    if (!match) continue;
    const port = Number(match[1]);
    assert.ok(port > 1023 && port <= 65535);

    function begin(write, authenticated = true, delayed = false) {
      const headers = {};
      if (authenticated) headers['X-Cordette-Session'] = match[2];
      if (write) {
        headers.Origin = 'http://127.0.0.1:' + port;
        headers['Content-Type'] = 'application/json';
      }
      if (delayed) headers.Expect = '100-continue';
      const req = request({
        hostname: '127.0.0.1', port, headers, signal, agent: false,
        path: write ? '/api/manage' : '/api/state', method: write ? 'POST' : 'GET'
      });
      const response = once(req, 'response').then(async ([res]) => {
        let text = '';
        res.setEncoding('utf8');
        for await (const part of res) text += part;
        return { status: res.statusCode, body: JSON.parse(text) };
      });
      return { req, response };
    }
    return {
      send(body, authenticated) {
        const { req, response } = begin(body !== undefined, authenticated);
        req.end(JSON.stringify(body));
        return response;
      },
      async holdStop() {
        const { req, response } = begin(true, true, true);
        const accepted = once(req, 'continue');
        req.flushHeaders();
        await accepted;
        return () => {
          req.end(JSON.stringify({ op: 'stop', bot: 1 }));
          return response;
        };
      },
      disconnect() { child.stdin.end(); return done; }
    };
  }
  throw new Error('No loopback address from server');
}

test('default Home authenticates changes and isolates each demo on the same listener', async t => {
  const { send, holdStop } = await launch(t, []);
  assert.deepEqual(await send(), { status: 200, body: home });
  assert.equal((await send(undefined, false)).status, 403);
  assert.equal((await send({ op: 'demo' }, false)).status, 403);
  for (const body of [{ op: 'live' }, { op: 'open-manager' }, { op: 'unlock' }, { op: 'home' }, { op: 'demo', bot: 1 },
    { op: 'start', bot: 1 }, { op: 'register', key: 'FAKE', guildId: '1' }]) {
    assert.deepEqual(await send(body), { status: 400, body: { error: 'unknown-operation' } });
  }
  const pair = await Promise.all([send({ op: 'demo' }), send({ op: 'demo' })]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 400]);
  const demo = pair.find(r => r.status === 200).body;
  assert.equal(demo.home, false);
  assert.equal(demo.demo, true);
  assert.equal(demo.desktop, false);
  assert.equal(demo.version, 'dev');
  assert.deepEqual(demo.bots.map(b => b.bot.id), ['MINT', 'COCOA']);
  assert.equal(demo.reminders.length, 4);
  for (const body of [{ op: 'live' }, { op: 'demo' }, { op: 'home', bot: 1 }]) {
    assert.deepEqual(await send(body), { status: 400, body: { error: 'unknown-operation' } });
  }
  const stopped = await send({ op: 'stop', bot: 1 });
  assert.equal(stopped.body.home, false);
  assert.equal(stopped.body.desktop, false);
  assert.equal(stopped.body.bots[0].active, false);
  const finishOldStop = await holdStop();
  assert.deepEqual(await send({ op: 'home' }), { status: 200, body: home });
  assert.deepEqual(await send(), { status: 200, body: home });
  const fresh = await send({ op: 'demo' });
  assert.equal(fresh.body.bots[0].active, true);
  assert.deepEqual(await finishOldStop(), { status: 400, body: { error: 'stale' } });
  assert.equal((await send()).body.bots[0].active, true);
});

test('settings require a session and a demo discards its own theme on exit',async t=>{
  const {send}=await launch(t,[]);
  assert.equal((await send({op:'settings'},false)).status,403);
  const current=(await send({op:'settings'})).body;
  assert.equal(current.capabilities.persistent,false);
  const save=(s,patch)=>send({op:'save-settings',revision:s.revision,values:{...s.values,...patch}});
  assert.equal((await save(current,{autoStart:true})).status,400);
  assert.equal((await save(current,{theme:'sky'})).status,200);
  assert.equal((await send()).body.theme,'sky');
  await send({op:'demo'});
  const preview=(await send({op:'settings'})).body;
  assert.equal(preview.values.theme,'lilac');
  await save(preview,{theme:'dark'});
  assert.equal((await send()).body.theme,'dark');
  assert.equal((await send({op:'home'})).body.theme,'sky');
  await send({op:'demo'});
  assert.equal((await send()).body.theme,'lilac');
});

test('explicit demo also returns to Home', async t => {
  const { send } = await launch(t, ['--demo']);
  assert.equal((await send()).body.demo, true);
  assert.deepEqual(await send({ op: 'home' }), { status: 200, body: home });
});

test('invalid flags and extra arguments fail before opening a listener', () => {
  for (const args of [['--unknown'], ['--home','--demo'], ['--demo','extra'], ['--desktop','HOME']]) {
    const result = spawnSync(process.execPath, ['server.mjs', ...args],
      { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
});

test('Home works in a minimal kit without the compiler, database runtime or Discord client', async t => {
  const kit = await mkdtemp(join(tmpdir(), 'cordette-welcome-'));
  t.after(() => rm(kit, { recursive: true, force: true }));
  await mkdir(join(kit, 'lib'));
  for (const file of ['server.mjs', 'lib/edition.mjs', 'lib/http.mjs', 'lib/cerune.mjs', 'lib/schedule.mjs',
    'lib/settings.mjs', 'lib/settings-host.mjs']) {
    await copyFile(join(root, file), join(kit, file));
  }
  await writeFile(join(kit, 'package.json'), JSON.stringify({ version: '0.1.0-rc.1', revision: '1'.repeat(40) }));
  const expected = { ...home, version: 'v0.1.0-rc.1' };
  await t.test('failed demo startup leaves the empty Home available', async child => {
    const { send } = await launch(child, ['--home'], kit);
    assert.deepEqual(await send(), { status: 200, body: expected });
    assert.deepEqual(await send({ op: 'demo' }), { status: 400, body: { error: 'scheduler-unavailable' } });
    assert.deepEqual(await send(), { status: 200, body: expected });
  });
  if (process.platform === 'win32') {
    await t.test('the installed desktop accepts HOME and exits on disconnect', async child => {
      const desktop = await launch(child, ['--desktop'], kit, 'HOME');
      assert.deepEqual(await desktop.send(), { status: 200, body: { ...expected, desktop: true } });
      assert.equal(await desktop.disconnect(), 0);
    });
  }
});
