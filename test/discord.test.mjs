import assert from 'node:assert/strict';
import test from 'node:test';
import { DiscordClient, permitsContent } from '../adapters/discord/client.mjs';
import { runProject } from '../lib/cerune.mjs';
import { Discord } from '../lib/discord.mjs';

const token = 'fake-token';
const payload = {
  botId: '2', guildId: '1', channelId: '5', roleId: '3', content: 'Check complete',
  nonce: 'abcdef123456abcdef123456',
};
const endpoint = '/channels/5/messages';
const json = (data, status = 200, headers) => Response.json(data, { status, headers });
const rule = (id, allow, deny, type = 0) => ({ id, type, allow: String(allow), deny: String(deny) });
const channel = (id, ...rules) => ({ id, name: 'channel-' + id, type: 0, guild_id: '1', permission_overwrites: rules });

function fixture() {
  const data = {
    '/users/@me': { id: '2', bot: true, username: 'bot', privateData: 'secret' },
    '/guilds/1': {
      id: '1', owner_id: '9', name: 'guild', roles: [
        { id: '1', name: '@everyone', permissions: '1024', mentionable: false },
        { id: '3', name: 'release', permissions: String((1n << 56n) | 2048n), mentionable: true },
        { id: '4', name: 'silent', permissions: '0', mentionable: false },
      ],
    },
    '/guilds/1/members/2': { roles: ['3', '4'], user: { id: '2' } },
    '/guilds/1/channels': [channel('5')],
    [endpoint]: { id: '6', channel_id: '5', author: { id: '2' }, nonce: payload.nonce },
  };
  const calls = [];
  const fetch = async (url, options) => {
    const path = url.slice('https://discord.com/api/v10'.length);
    calls.push({ url, path, ...options });
    const reply = data[path];
    return typeof reply === 'function' ? reply(options) : json(reply);
  };
  return { data, calls, fetch, client: new Discord({ fetch }) };
}

function checkError(code, uncertain = false) {
  return error => {
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    assert.equal(Boolean(error.uncertain), uncertain);
    assert.equal('retryAfterMs' in error, code === 'rate-limited');
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(JSON.stringify(error) + error.stack, /fake-token|secret|Check complete/);
    return true;
  };
}

test('stop during permission checks blocks the POST, but keeps a receipt already in flight', async () => {
  const {client, calls, data} = fixture();
  const channels = data['/guilds/1/channels'];
  const first = new AbortController();
  data['/guilds/1/channels'] = () => {
    first.abort();
    return json(channels);
  };
  await assert.rejects(client.send(token,payload,first.signal),checkError('stopped'));
  assert.ok(calls.every(c => c.method === 'GET'));
  data['/guilds/1/channels'] = channels;
  const next = new AbortController();
  const message = data[endpoint];
  data[endpoint] = () => {
    next.abort();
    return json(message);
  };
  assert.deepEqual(await client.send(token,payload,next.signal),{id:'6'});
  assert.equal(calls.filter(c => c.method === 'POST').length,1);
});

test('expiration during channel lookup prevents posting, expiration after POST keeps the receipt', async () => {
  const { client, calls, data } = fixture();
  let now = 0;
  const send = () => client.send(token, payload, undefined, () => now >= 300000);
  const channels = data['/guilds/1/channels'];
  data['/guilds/1/channels'] = () => {
    now = 300000;
    return json(channels);
  };
  await assert.rejects(send(), checkError('expired'));
  assert.ok(calls.every(c => c.method === 'GET'));
  data['/guilds/1/channels'] = channels;
  now = 299999;
  const receipt = data[endpoint];
  data[endpoint] = () => {
    now = 300000;
    return json(receipt);
  };
  assert.deepEqual(await send(), { id: '6' });
  assert.equal(calls.filter(c => c.method === 'POST').length, 1);
});

test('the local check uses GET only and reports a fixed result without names or IDs', async () => {
  const { client, calls, data } = fixture();
  assert.equal(await client.probe(token, '1', ''), 'setup');
  assert.equal(await client.probe(undefined, '1'), 'setup');
  assert.equal(calls.length, 0);
  assert.equal(await client.probe(token, '1'), 'ready');
  assert.equal(await client.probe(token, '1', '5'), 'ready');
  assert.equal(await client.probe(token, '1', '9'), 'unavailable');
  data['/guilds/1/channels'] = [channel('5',rule('2',0,2048,1))];
  assert.equal(await client.probe(token, '1', '5'), 'unavailable');
  assert.equal(await client.probe(token, '1'), 'unavailable');
  data['/users/@me'] = () => new Response('secret',{status:401});
  assert.equal(await client.probe(token, '1'), 'authorization');
  data['/users/@me'] = () => { throw new Error('secret'); };
  assert.equal(await client.probe(token, '1'), 'failed');
  data['/users/@me'] = () => json({ retry_after:10 },429);
  assert.equal(await client.probe(token, '1'), 'wait');
  assert.ok(calls.every(c => c.method === 'GET' && c.body === undefined));
});

test('discover returns only named channels with both permissions, and excludes @everyone', async () => {
  const { client, data, calls } = fixture();
  data['/guilds/1/channels'].push(
    channel('10', rule('1', 0, 1024)),
    channel('11', rule('3', 0, 2048)),
    channel('12', rule('1', 0, 3072), rule('4', 3072, 0), rule('3', 0, 3072)),
    channel('13', rule('2', 0, 1024, 1), rule('3', 3072, 0)),
    channel('14', rule('2', 3072, 0, 1), rule('1', 0, 3072)),
    { ...channel('15'), type: 5 },
    { ...channel('16'), type: 11 },
    { ...channel('17'), type: 2 },
  );
  assert.deepEqual(await client.discover(token, '1'), {
    bot: { id: '2', name: 'bot' }, guild: { id: '1', name: 'guild' },
    roles: [{ id: '3', name: 'release', mentionable: true }, { id: '4', name: 'silent', mentionable: false }],
    channels: ['5', '12', '14', '15'].map(id => ({ id, name: 'channel-' + id })),
  });
  assert.deepEqual(calls.map(call => call.path), ['/users/@me', '/guilds/1', '/guilds/1/members/2', '/guilds/1/channels']);
  for (const call of calls) {
    assert.equal(call.url, 'https://discord.com/api/v10' + call.path);
    assert.equal(call.headers.Authorization, 'Bot ' + token);
    assert.equal(call.redirect, 'error');
    assert.equal(call.method, 'GET');
  }
});

test('administrator bypasses overwrites, but only a mentionable role can be selected', async () => {
  const { client, data, calls } = fixture();
  data['/guilds/1'].roles[1].permissions = '8';
  data['/guilds/1/channels'] = [channel('5', rule('2', 0, 3072, 1))];
  assert.equal((await client.discover(token, '1')).channels.length, 1);
  await assert.rejects(client.send(token, { ...payload, roleId: '4' }), checkError('role-unavailable'));
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('send rechecks channel access and rejects changed guild or invalid permissions', async () => {
  const { client, data, calls } = fixture();
  await client.discover(token, '1');
  await assert.rejects(client.send(token, { ...payload, botId: '17' }), checkError('identity-changed'));
  data['/guilds/1/channels'] = [channel('5', rule('1', 0, 2048))];
  await assert.rejects(client.send(token, payload), checkError('channel-unavailable'));
  data['/guilds/1/channels'] = [{ ...channel('5'), guild_id: '99' }];
  await assert.rejects(client.send(token, payload), checkError('invalid-response'));
  data['/guilds/1'].roles[0].permissions = 'secret';
  await assert.rejects(client.send(token, payload), checkError('invalid-response'));
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('send uses explicit mentions and enforces a nonce, with no automatic retry', async () => {
  for (const roleId of ['3', null, '', undefined]) {
    const { client, calls } = fixture();
    assert.deepEqual(await client.send(token, { ...payload, roleId }), { id: '6' });
    const sent = calls.filter(call => call.method === 'POST');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].path, endpoint);
    assert.equal(sent[0].redirect, 'error');
    assert.deepEqual(JSON.parse(sent[0].body), {
      content: roleId ? '<@&3> Check complete' : 'Check complete',
      allowed_mentions: roleId ? { parse: [], roles: ['3'] } : { parse: [] },
      nonce: payload.nonce, enforce_nonce: true,
    });
  }
});

test('malformed credentials, IDs, nonce, forbidden mentions and excess content stop before fetch', async () => {
  const { client, calls } = fixture();
  await assert.rejects(client.discover('Bot x\r\nfake-token', '1'), checkError('invalid-token'));
  for (const bad of [1, '0', '01', '18446744073709551616', '../users/@me', '5\n']) {
    await assert.rejects(client.discover(token, bad), checkError('invalid-guild'));
    await assert.rejects(client.send(token, { ...payload, channelId: bad }), checkError('invalid-channel'));
    await assert.rejects(client.send(token, { ...payload, roleId: bad }), checkError('invalid-role'));
  }
  await assert.rejects(client.send(token, { ...payload, roleId: '1' }), checkError('invalid-role'));
  await assert.rejects(client.send(token, { ...payload, nonce: 'x'.repeat(26) }), checkError('invalid-nonce'));
  for (const content of ['@everyone', '@here', '<@2>', '<@!2>', '<@&3>', 'a\0b', ' ', 'x'.repeat(1995)]) {
    await assert.rejects(client.send(token, { ...payload, content }), checkError('invalid-content'));
  }
  assert.equal(calls.length, 0);
});

test('global 429 blocks other bots and routes on this transport, even on a second client', async () => {
  for (const headers of [{}, { 'X-RateLimit-Global': 'true' }, { 'X-RateLimit-Scope': 'global' }]) {
    const { client, calls, data, fetch } = fixture();
    data[endpoint] = () => json({ global: !Object.keys(headers).length, retry_after: 1.25, message: 'secret' },
      429, { ...headers, 'Retry-After': '5' });
    await assert.rejects(client.send(token, payload), error => {
      checkError('rate-limited')(error);
      assert.equal(error.retryAfterMs, 5000);
      return true;
    });
    await assert.rejects(new Discord({ fetch }).discover('other-token', '8'), checkError('rate-limited'));
    assert.equal(calls.length, 5);
  }
});

test('a channel wait applies before preflight and does not block another channel', async () => {
  const { client, data, calls } = fixture();
  data[endpoint] = () => json({ retry_after: 2.375 }, 429);
  await assert.rejects(client.send(token, payload), { code: 'rate-limited', retryAfterMs: 2375 });
  await assert.rejects(client.send(token, payload), checkError('rate-limited'));
  assert.equal(calls.length, 5);
  data['/guilds/1/channels'].push(channel('7'));
  data['/channels/7/messages'] = { id: '8', channel_id: '7' };
  assert.deepEqual(await client.send(token, { ...payload, channelId: '7' }), { id: '8' });
});

test('shared buckets honor fractional reset-after on success', async () => {
  const { client, data, calls } = fixture();
  const members = data['/guilds/1/members/2'];
  const channels = data['/guilds/1/channels'];
  const headers = { 'X-RateLimit-Bucket': 'shared' };
  data['/guilds/1/members/2'] = () => json(members, 200, headers);
  data['/guilds/1/channels'] = () => json(channels, 200, {
    ...headers, 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset-After': '5.75',
  });
  await client.discover(token, '1');
  await assert.rejects(client.discover(token, '1'), checkError('rate-limited'));
  assert.equal(calls.at(-1).path, '/guilds/1');
});

test('POST failures omit response data and mark uncertain delivery only when needed', async () => {
  for (const [reply, code, uncertain] of [
    [() => json({ message: 'secret' }, 400), 'discord-error', false],
    [() => json({ message: 'secret' }, 401), 'unauthorized', false],
    [() => json({ message: 'secret' }, 403), 'forbidden', false],
    [() => json({ message: 'secret' }, 404), 'not-found', false],
    [() => json({ message: 'secret' }, 503), 'discord-error', true],
    [() => new Response('secret'), 'invalid-response', true],
    [() => json({ id: '6', channel_id: '99' }), 'invalid-response', true],
    [() => { throw new Error('fake-token secret'); }, 'network', true],
  ]) {
    const { client, data, calls } = fixture();
    data[endpoint] = reply;
    await assert.rejects(client.send(token, payload), checkError(code, uncertain));
    assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  }
});

test('timeout while reading permissions has no effect, timeout during POST is uncertain', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const path of ['/users/@me', endpoint]) {
    const { client, data } = fixture();
    data[path] = ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('fake-token secret')));
      t.mock.timers.tick(10_000);
    });
    await assert.rejects(client.send(token, payload), checkError('timeout', path === endpoint));
  }
});

test('non-JSON 429 uses Retry-After, then the caller can explicitly retry', async t => {
  let now = 40;
  t.mock.method(performance, 'now', () => now);
  const { client, data, calls } = fixture();
  const normal = data['/users/@me'];
  data['/users/@me'] = () => new Response('secret', { status: 429, headers: { 'Retry-After': '2' } });
  await assert.rejects(client.discover(token, '1'), { code: 'rate-limited', retryAfterMs: 2000 });
  data['/users/@me'] = normal;
  now += 1999;
  await assert.rejects(client.discover(token, '1'), { code: 'rate-limited', retryAfterMs: 1 });
  assert.equal(calls.length, 1);
  now++;
  assert.equal((await client.discover(token, '1')).bot.id, '2');
});

test('the local request ceiling includes preflight calls and expires after a second', async t => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const { client, calls } = fixture();
  for (let i = 0; i < 12; ++i) await client.discover(token, '1');
  await assert.rejects(client.send(token, payload), { code: 'rate-limited', retryAfterMs: 1000 });
  assert.equal(calls.length, 50);
  assert.ok(calls.every(call => call.method === 'GET'));
  now += 1000;
  assert.deepEqual(await client.send(token, payload), { id: '6' });
});

test('a failed or incomplete policy batch prevents the POST', async () => {
  for (const reply of [null,'','true\n','true\nend\n','true\nfalse\ntrue\ntrue\ntrue\nend\n',
    'true\nfalse\ntrue\nBAD\nend\n','true\nfalse\ntrue\nfalse\nend\nextra\n']) {
    const { fetch, calls } = fixture();
    const client = new DiscordClient({fetch,evaluate:async input => {
      if (input.startsWith('L ')) return 'true\nend\n';
      if (reply === null) throw new Error('secret');
      return reply;
    }});
    await assert.rejects(client.send(token,payload),checkError('policy-unavailable'));
    assert.equal(calls.filter(call => call.method === 'POST').length,0);
  }
});

test('only numeric masks and flags enter a single batch for a large server', async () => {
  const {fetch, data} = fixture();
  const n = 500;
  data['/guilds/1/channels'] = Array.from({length:n},(_,i) =>
    channel(String(50000+i),rule('3',0,i%2 ? 2048 : 0)));
  let batches = 0;
  const client = new DiscordClient({fetch,evaluate:input => {
    batches++;
    assert.doesNotMatch(input,/secret|channel|fake-token|50000|@everyone/);
    assert.equal(input.split('\n').length,n+5);
    return runProject('discord', [], input);
  }});
  const { channels } = await client.discover(token, '1');
  assert.equal(batches,1);
  assert.equal(channels.length,250);
  assert.equal(channels.at(-1).id,'50498');
});

test('member and server restrictions survive reordering and high permission bits', async () => {
  const {client,data} = fixture();
  data['/guilds/1'].roles.push({id:'7',name:'group',permissions:'0',mentionable:true});
  data['/guilds/1/members/2'].roles.push('7');
  const mix=[rule('1',0,2048),rule('7',0,2048),rule('3',2048,0),rule('9',0,3072)];
  data['/guilds/1/channels'] = [channel('5',...mix),channel('6',...mix.toReversed()),
    channel('10',...mix,rule('2',0,2048,1))];
  data['/guilds/1'].roles[1].permissions=String(1n<<80n);
  assert.deepEqual((await client.discover(token,'1')).channels.map(c=>c.id),['5','6']);
  data['/guilds/1/members/2'].pending=true;
  data['/guilds/1'].owner_id='2';
  assert.deepEqual((await client.discover(token,'1')).channels,[]);
});

test('message shape checks never forward the original text, IDs or extra records', async () => {
  for (const [content,expected] of [['連絡\n@EVERYONE',false],['<@&123456>',false],
    ['桜\nM @he\nre\nend',true],['<@!123456>',false],['<@&123456',true]]) {
    const allowed = await permitsContent(input => {
      assert.doesNotMatch(input,/桜|連絡|123456/);
      const lines = input.split('\n');
      assert.equal(lines.length, 4);
      assert.equal(lines[0], 'L ' + content.length + ' 0');
      assert.match(lines[1], /^M /);
      assert.deepEqual(lines.slice(2), ['end', '']);
      return runProject('discord', [], input);
    },content);
    assert.equal(allowed,expected);
  }
});

test('plain content sends only UTF-16 and role digit counts to the policy', async () => {
  const batches = [];
  const allowed = await permitsContent(input => {
    batches.push(input);
    return 'true\nend\n';
  }, '秘密🌙\nend');
  assert.equal(allowed, true);
  assert.deepEqual(batches, ['L 8 0\nend\n']);
});

test('a denied or incomplete length check stops before even the discovery requests', async () => {
  for (const [reply, code] of [['false\nend\n', 'invalid-content'], ['true\n', 'policy-unavailable']]) {
    const { fetch, calls } = fixture();
    const batches = [];
    const client = new DiscordClient({ fetch, evaluate: input => {
      batches.push(input);
      return reply;
    } });
    await assert.rejects(client.send(token, payload), checkError(code));
    assert.deepEqual(batches, ['L 14 1\nend\n']);
    assert.equal(calls.length, 0);
  }
});

test('the final UTF-16 limit includes the role prefix and both units of each emoji', async () => {
  for (const [roleId, content, units] of [
    ['', '🌙'.repeat(1000), 2000],
    ['18446744073709551615', '🌙'.repeat(987) + '桜', 1975],
  ]) {
    const { fetch, calls, data } = fixture();
    if (roleId) {
      data['/guilds/1'].roles.push({ id: roleId, name: 'news', permissions: '0', mentionable: true });
    }
    const batches = [];
    const client = new DiscordClient({ fetch, evaluate: input => {
      batches.push(input);
      return runProject('discord', [], input);
    } });
    await client.send(token, { ...payload, roleId, content });
    assert.equal(batches[0], 'L ' + units + ' ' + roleId.length + '\nend\n');
    const sent = calls.filter(call => call.method === 'POST');
    assert.equal(sent.length, 1);
    assert.equal(JSON.parse(sent[0].body).content.length, 2000);

    // A permissive policy cannot override the transport's final length cap.
    const before = calls.length;
    const permissive = new DiscordClient({ fetch, evaluate: () => 'true\nend\n' });
    await assert.rejects(permissive.send(token, { ...payload, roleId, content: content + 'a' }),
      checkError('invalid-content'));
    assert.equal(calls.length, before);
  }
});
