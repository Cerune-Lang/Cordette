import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { listen } from '../lib/http.mjs';

async function local(t, runtime) {
  const { server, url } = await listen({ port: 0, runtime });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { origin, host, hash, port } = new URL(url);
  assert.equal(server.address().address, '127.0.0.1');
  assert.equal(host, `127.0.0.1:${server.address().port}`);
  assert.match(hash, /^#[A-Za-z0-9_-]{43}$/);
  const session = { 'X-Cordette-Session': hash.slice(1) };
  const write = { ...session, Origin: origin, 'Content-Type': 'application/json' };

  function send(path, headers, body, method = body === undefined ? 'GET' : 'POST') {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method, headers, agent: false }, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', part => { text += part; });
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject);
      if (Array.isArray(body)) {
        for (const chunk of body) req.write(chunk);
        req.end();
      } else {
        req.end(body);
      }
    });
  }
  return { send, session, write, origin, host };
}

test('the loopback API serves state and forwards a UTF-8 object once', async t => {
  const managed = [];
  const { send, session, write, origin } = await local(t, {
    async state() { return { running: true }; },
    async manage(body) { managed.push(body); return { saved: true }; },
  });
  const state = await send('/api/state', session);
  assert.equal(state.status, 200);
  assert.deepEqual(JSON.parse(state.text), { running: true });
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.equal(state.headers['referrer-policy'], 'no-referrer');
  assert.match(state.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(state.headers['access-control-allow-origin'], undefined);
  assert.equal((await send('/api/state', { ...session, Origin: origin })).status, 200);

  const body = { name: 'おはよう', enabled: false };
  const saved = await send('/api/manage', { ...write, 'Content-Type': 'application/json; charset=utf-8' },
    JSON.stringify(body));
  assert.equal(saved.status, 200);
  assert.deepEqual(JSON.parse(saved.text), { saved: true });
  assert.deepEqual(managed, [body]);
});

test('host, origin and per-listener sessions are checked before any operation', async t => {
  let called = 0;
  const record = () => ++called;
  const { send, session, write, origin, host } = await local(t, { state: record, manage: record });
  const other = await local(t, {});
  for (const headers of [
    {}, other.session, { ...session, Origin: 'null' }, { ...session, Origin: [origin, origin] },
    { ...session, Host: 'localhost' }, { ...session, Host: host + '.invalid' },
    { 'X-Cordette-Session': Array(2).fill(session['X-Cordette-Session']) },
  ]) {
    assert.equal((await send('/api/state', headers)).status, 403);
  }
  for (const headers of [
    session, { ...write, ...other.session }, { ...write, Origin: other.origin },
    { ...write, Origin: origin + '.invalid' }, { ...write, Host: other.host },
    { Origin: origin, 'Content-Type': 'application/json' },
  ]) {
    assert.equal((await send('/api/manage', headers, '{}')).status, 403);
  }
  assert.equal((await send('/api/manage', session)).status, 405);
  assert.equal((await send('/api/state', write, '{}')).status, 405);
  for (const path of ['/../Cerune.toml', '/app.js?x=1', '/api/state/', '/%2e%2e/lib/http.mjs']) {
    assert.equal((await send(path, session)).status, 404);
  }
  assert.equal(called, 0);
});

test('management accepts only complete UTF-8 JSON objects of at most 64 KiB', async t => {
  let calls = 0;
  const { send, write } = await local(t, { manage: () => ++calls });
  const post = (body, headers) => send('/api/manage', { ...write, ...headers }, body);
  for (const body of ['', 'null', '[]', 'true', '12', '"value"', '{', '{}{}',
    Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125])]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post('{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('{}', { 'Content-Encoding': 'gzip' })).status, 415);
  const limit = 64 * 1024;
  const text = '{"n":"あ"}';
  const full = text.padEnd(limit - (Buffer.byteLength(text) - text.length));
  assert.equal((await post(full + ' ')).status, 413);
  assert.equal((await post([full, ' '])).status, 413);
  assert.equal(calls, 0);
  assert.equal((await post(full)).status, 200);
  assert.equal(calls, 1);
});

test('only short public codes can leave the runtime on errors', async t => {
  let code = 'invalid-schedule';
  const fail = async () => { throw Object.assign(new Error('private body'), { publicCode: code }); };
  const { send, write, session } = await local(t, { manage: fail, state: fail });
  const known = await send('/api/manage', write, '{}');
  assert.equal(known.status, 400);
  assert.deepEqual(JSON.parse(known.text), { error: code });
  for (code of [undefined, {}, 'not a code', 'ABC', 'secret/path', 'a--b', 'x'.repeat(49)]) {
    const error = await send('/api/state', session);
    assert.equal(error.status, 500);
    assert.deepEqual(JSON.parse(error.text), { error: 'internal-error' });
  }
});
