import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Connections } from '../lib/connections.mjs';
import { listen } from '../lib/http.mjs';
import { problem } from '../lib/schedule.mjs';

const original = 'fixture-original';
const replacement = 'fixture-replacement';
const other = 'fixture-other-bot';
const slot = 'token-B101';
const servers = [{ id: '11', name: 'First' }, { id: '12', name: 'Second' }];
const identity = token => token === other ? { id: '102', name: 'Cocoa' } : { id: '101', name: 'Mint' };
const error = publicCode => ({ publicCode, message: publicCode });
const denied = () => Object.assign(new Error(original), { code: 'forbidden' });

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cordette-connections-'));
  const values = new Map();
  const vault = {
    prompt: t.mock.fn(async () => original),
    get: t.mock.fn(async key => values.get(key) ?? null),
    put: t.mock.fn(async (key, value) => { values.set(key, value); }),
    delete: t.mock.fn(async key => { values.delete(key); })
  };
  const catalog = (token, guildId) => ({
    bot: identity(token), guild: servers.find(s => s.id === guildId),
    channels: [{ id: '31', name: 'General' }], roles: []
  });
  const discord = {
    account: t.mock.fn(async token => ({
      bot: identity(token), guilds: servers,
      invite: 'https://discord.com/oauth2/authorize?client_id=' + identity(token).id + '&scope=bot&permissions=3072'
    })),
    inspect: t.mock.fn(async (token, id) => ({
      ...catalog(token, id), deniedChannels: [{ id: '32', name: 'Read only' }]
    })),
    discover: t.mock.fn(async (token, id) => catalog(token, id))
  };
  function safe(value) {
    const text = JSON.stringify(value);
    for (const secret of [original, replacement, other, slot, values.get('storage')]) {
      if (secret) assert.ok(!text.includes(secret), 'public response includes a credential or vault slot');
    }
    return value;
  }
  const open = () => new Connections({ dir, edition: 'rc', vault, discord });
  const f = {
    dir, values, vault, discord, safe, manager: open(),
    async manage(body) {
      try { return safe(await f.manager.manage(body)); }
      catch (e) { safe([e.message, e.stack, e.cause, e]); throw e; }
    },
    async restart() {
      await f.manager.shutdown();
      f.manager.close();
      f.manager = open();
      return f.manage({ op: 'unlock' });
    },
    async attach(guildId = '11', bot) {
      const { draft } = await f.manage(bot ? { op: 'check', bot } : { op: 'connect' });
      await f.manage({ op: 'inspect', draft, guildId });
      return f.manage({ op: 'attach', draft, guildId });
    }
  };
  t.after(async () => {
    await f.manager.shutdown();
    f.manager.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  assert.equal(f.manager.state().locked, true);
  await assert.rejects(f.manage({ op: 'connect' }), error('invalid-storage-key'));
  assert.equal((await f.manage({ op: 'unlock' })).locked, false);
  assert.equal(vault.prompt.mock.callCount(), 0);
  return f;
}

test('an interrupted last-server removal keeps the original credential and registration', async t => {
  const f=await fixture(t);
  await f.attach();
  const db=new DatabaseSync(join(f.dir,'reminders.sqlite'));
  try {
    db.exec("CREATE TRIGGER keep BEFORE DELETE ON bots BEGIN SELECT RAISE(ABORT,'rollback'); END");
  } finally { db.close(); }
  await assert.rejects(f.manage({op:'forget',bot:1}), /rollback/);
  assert.equal(f.values.get(slot), original);
  assert.equal((await f.restart()).bots[0].needsToken, false);
});

test('damaged encrypted records leave the management screen locked', async t => {
  const f=await fixture(t);
  await f.attach();
  const db=new DatabaseSync(join(f.dir,'reminders.sqlite'));
  try { db.exec("UPDATE bots SET details=X'00'"); }
  finally { db.close(); }
  await assert.rejects(f.restart(),error('damaged-storage'));
  const view=f.manager.state();
  assert.equal(view.locked,true);
  assert.equal(view.reason,'damaged-storage');
  assert.deepEqual(view.bots,[]);
});

test('shutdown stops the runtime while another system prompt is still open', async t => {
  const f=await fixture(t);
  await f.attach();
  await f.manage({op:'start',bot:1});
  const pending=Promise.withResolvers();
  f.vault.prompt.mock.mockImplementationOnce(()=>pending.promise);
  const second=f.manage({op:'connect'});
  const closing=f.manager.shutdown();
  const active=f.manager.state().bots[0].active;
  pending.resolve(null);
  await assert.rejects(second, error('token-unavailable'));
  await closing;
  assert.equal(active,false);
});

test('failed registration preserves an earlier credential from before a restore', async t => {
  const f = await fixture(t);
  f.values.set(slot, replacement);
  f.discord.discover.mock.mockImplementation(async () => { throw denied(); });
  await assert.rejects(f.attach(), error('forbidden'));
  assert.equal(f.values.get(slot), replacement);
  assert.deepEqual(f.manager.state().bots, []);
});

test('inspect an offered server before registration and check the saved account after restart', async t => {
  const f = await fixture(t);
  f.discord.account.mock.mockImplementationOnce(async () => ({ bot: identity(original), guilds: [] }));
  const { draft, guilds } = await f.manage({ op: 'connect' });
  assert.deepEqual(guilds, []);
  const selection = { draft, guildId: '11' };
  await assert.rejects(f.manage({ op: 'inspect', ...selection }), error('invalid-guild'));
  assert.equal(f.discord.inspect.mock.callCount(), 0);
  assert.deepEqual((await f.manage({ op: 'recheck', draft })).guilds, servers);
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('invalid-guild'));
  const info = await f.manage({ op: 'inspect', ...selection });
  assert.deepEqual(info.deniedChannels.map(c => c.id), ['32']);
  assert.equal(f.values.has(slot), false);
  await assert.rejects(f.manage({ op: 'attach', draft, guildId: '12' }), error('invalid-guild'));
  const registered = await f.manage({ op: 'attach', ...selection });
  const [bot] = registered.bots;
  assert.equal(bot.active, false);
  assert.equal(bot.guild.id, '11');
  assert.deepEqual(bot.channels.map(c => c.id), ['31']);
  assert.equal(bot.deniedChannels, undefined);
  assert.ok(f.values.get(slot) === original);
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('expired-setup'));
  await f.manage({ op: 'start', bot: bot.id });
  const reopened = await f.restart();
  assert.deepEqual(reopened.bots, registered.bots);
  const account = await f.manage({ op: 'check', bot: bot.id });
  assert.deepEqual(account.bot, bot.bot);
  assert.equal(f.vault.prompt.mock.callCount(), 1);
  for (const file of readdirSync(f.dir).filter(file => file.startsWith('reminders.sqlite'))) {
    const bytes = readFileSync(join(f.dir, file));
    for (const value of [original, slot, f.values.get('storage')]) assert.ok(!bytes.includes(value));
  }
});

test('wrong bot replacement leaves the saved token intact, revocation survives a restart', async t => {
  const f = await fixture(t);
  await f.attach();
  f.vault.prompt.mock.mockImplementationOnce(async () => other);
  await assert.rejects(f.manage({ op: 'replace', bot: 1 }), error('identity-changed'));
  assert.ok(f.values.get(slot) === original);
  const revoked = await f.manage({ op: 'revoke', bot: 1 });
  assert.equal(revoked.bots[0].needsToken, true);
  assert.equal(f.values.has(slot), false);
  assert.equal((await f.restart()).bots[0].needsToken, true);
  await assert.rejects(f.manage({ op: 'start', bot: 1 }), error('token-unavailable'));
  assert.equal(f.manager.state().bots[0].active, false);
  f.vault.prompt.mock.mockImplementationOnce(async () => replacement);
  const updated = await f.manage({ op: 'replace', bot: 1 });
  assert.equal(updated.bots[0].needsToken, false);
  assert.equal(updated.bots[0].active, false);
  assert.ok(f.values.get(slot) === replacement);
});

test('two servers share one token until the last removal, with changes blocked while running', async t => {
  const f = await fixture(t);
  await f.attach();
  await assert.rejects(f.manage({ op: 'connect' }), error('already-connected'));
  const linked = await f.attach('12', 1);
  assert.deepEqual(linked.bots.map(b => [b.guild.id, b.linked]), [['11', 2], ['12', 2]]);
  await f.manage({ op: 'start', bot: 2 });
  const prompts = f.vault.prompt.mock.callCount();
  for (const op of ['replace', 'revoke']) {
    await assert.rejects(f.manage({ op, bot: 1 }), error('stop-before-removal'));
  }
  await assert.rejects(f.manage({ op: 'forget', bot: 2 }), error('stop-before-removal'));
  assert.equal(f.vault.prompt.mock.callCount(), prompts);
  assert.ok(f.values.get(slot) === original);
  assert.equal(f.manager.state().bots[1].active, true);
  await f.manage({ op: 'stop', bot: 2 });
  const remaining = await f.manage({ op: 'forget', bot: 1 });
  assert.equal(remaining.bots[0].linked, 1);
  assert.ok(f.values.get(slot) === original);
  await f.manage({ op: 'forget', bot: 2 });
  assert.equal(f.values.has(slot), false);
});

test('cancelling or expiring setup discards the token and prevents late registration', async t => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  f.vault.prompt.mock.mockImplementationOnce(async () => { throw problem('cancelled'); });
  await assert.rejects(f.manage({ op: 'connect' }), error('cancelled'));
  assert.equal(f.discord.account.mock.callCount(), 0);
  for (const cancel of [true, false]) {
    const { draft } = await f.manage({ op: 'connect' });
    await f.manage({ op: 'inspect', draft, guildId: '11' });
    if (cancel) await f.manage({ op: 'discard', draft });
    else t.mock.timers.tick(120001);
    await assert.rejects(f.manage({ op: 'attach', draft, guildId: '11' }), error('expired-setup'));
  }
  assert.equal(f.values.has(slot), false);
  assert.deepEqual(f.manager.state().bots, []);
});

test('a late Discord response cannot refresh an expired setup', async t => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  for (const op of ['inspect', 'recheck']) {
    const { draft } = await f.manage({ op: 'connect' });
    const pending = Promise.withResolvers();
    const service = op === 'inspect' ? f.discord.inspect : f.discord.account;
    service.mock.mockImplementationOnce(() => pending.promise);
    const checking = f.manage({ op, draft, guildId: '11' });
    await assert.rejects(f.manage({ op: 'connect' }), error('busy'));
    t.mock.timers.tick(120001);
    pending.resolve({ bot: identity(original), guild: servers[0], guilds: servers });
    await assert.rejects(checking, error('expired-setup'));
    await assert.rejects(f.manage({ op: 'attach', draft, guildId: '11' }), error('expired-setup'));
  }
  assert.equal(f.values.has(slot), false);
});

test('permission failures and failed registration leave no saved token or usable draft', async t => {
  const f = await fixture(t);
  f.discord.account.mock.mockImplementationOnce(async () => { throw new Error(original); });
  await assert.rejects(f.manage({ op: 'connect' }), error('discord-error'));
  const { draft } = await f.manage({ op: 'connect' });
  const selection = { draft, guildId: '11' };
  f.discord.inspect.mock.mockImplementationOnce(async () => { throw denied(); });
  await assert.rejects(f.manage({ op: 'inspect', ...selection }), error('forbidden'));
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('invalid-guild'));
  await f.manage({ op: 'inspect', ...selection });
  f.discord.discover.mock.mockImplementationOnce(async () => { throw denied(); });
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('forbidden'));
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('expired-setup'));
  assert.equal(f.values.has(slot), false);
  assert.deepEqual(f.manager.state().bots, []);
});

test('a token changed outside the app cannot register a different bot after inspection', async t => {
  const f = await fixture(t);
  await f.attach();
  const { draft } = await f.manage({ op: 'check', bot: 1 });
  const selection = { draft, guildId: '12' };
  await f.manage({ op: 'inspect', ...selection });
  f.values.set(slot, other);
  await assert.rejects(f.manage({ op: 'attach', ...selection }), error('identity-changed'));
  assert.equal(f.manager.state().bots.length, 1);
});

test('HTTP callers cannot select a vault alias or register a token directly', async t => {
  const f = await fixture(t);
  await f.attach();
  f.values.set('token-UNRELATED', other);
  const { server, url } = await listen({ port: 0, runtime: f.manager });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { origin, port, hash } = new URL(url);
  async function post(body) {
    const req = request({
      hostname: '127.0.0.1', port, method: 'POST', path: '/api/manage', agent: false,
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Cordette-Session': hash.slice(1) }
    });
    const response = once(req, 'response');
    req.end(JSON.stringify(body));
    const [res] = await response;
    let text = '';
    res.setEncoding('utf8');
    for await (const chunk of res) text += chunk;
    return { status: res.statusCode, data: f.safe(JSON.parse(text)) };
  }
  const injected = { key: 'UNRELATED', alias: 'UNRELATED', token: other };
  assert.equal((await post({ op: 'register', ...injected, guildId: '12' })).status, 400);
  const check = await post({ op: 'check', bot: 1, ...injected });
  if (check.status === 200) assert.deepEqual(check.data.bot, identity(original));
  else assert.equal(check.status, 400);
  assert.ok(!f.vault.get.mock.calls.some(call => call.arguments[0] === 'token-UNRELATED'));
  assert.ok(f.values.get(slot) === original);
  assert.equal(f.manager.state().bots.length, 1);
});
