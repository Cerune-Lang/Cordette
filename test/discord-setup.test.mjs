import assert from 'node:assert/strict';
import test from 'node:test';
import { DiscordClient } from '../adapters/discord/client.mjs';
import { Discord } from '../lib/discord.mjs';

const token = 'synthetic-token';
const bot = { id: '123456789012345678', name: 'Mint' };
const user = { id: bot.id, username: bot.name, bot: true, ignored: token };
const guild = { id: '22', name: 'Garden' };
const first = '/users/@me/guilds?limit=200&after=0';
const invite = 'https://discord.com/oauth2/authorize?client_id=' + bot.id + '&scope=bot&permissions=3072';
const page = Array.from({ length: 200 }, (_, i) => ({
  id: String(9007199254740993n + BigInt(i)), name: 'Garden ' + i
}));

function fixture(...responses) {
  const paths = [];
  const fetch = async (url, options) => {
    assert.ok(url.startsWith('https://discord.com/api/v10/'));
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    assert.ok(options.headers.Authorization === 'Bot ' + token);
    paths.push(url.slice('https://discord.com/api/v10'.length));
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response instanceof Response ? response : Response.json(response);
  };
  return { client: new Discord({ fetch }), fetch, paths };
}

function rejects(code) {
  return error => {
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    assert.equal(error.cause, undefined);
    assert.ok(!(error.stack + JSON.stringify(error)).includes(token));
    return true;
  };
}

test('account offers an invite with only view and send even before the first server joins', async () => {
  const { client, paths } = fixture(user, []);
  assert.deepEqual(await client.account(token), { bot, guilds: [], invite });
  assert.deepEqual(paths, ['/users/@me', first]);
});

test('account advances by the largest exact snowflake and returns only names and IDs', async () => {
  const last = { id: '18446744073709551615', name: '空' };
  const { client, paths } = fixture(user, page.toReversed(), [{ ...last, privateData: token }]);
  assert.deepEqual(await client.account(token), { bot, guilds: [...page.toReversed(), last], invite });
  assert.deepEqual(paths, ['/users/@me', first, '/users/@me/guilds?limit=200&after=' + page.at(-1).id]);
  const exact = fixture(user, page, []);
  assert.equal((await exact.client.account(token)).guilds.length, 200);
  assert.equal(exact.paths.length, 3);
});

test('invalid credentials and unverified identities stop before server discovery', async () => {
  const { client, paths } = fixture();
  for (const bad of ['', null, 'bad token', 'invalid\n', 'x'.repeat(1025)]) {
    await assert.rejects(client.account(bad), rejects('invalid-token'));
    await assert.rejects(client.inspect(bad, guild.id), rejects('invalid-token'));
  }
  await assert.rejects(client.inspect(token, '../other'), rejects('invalid-guild'));
  assert.deepEqual(paths, []);
  for (const bad of [{ ...user, bot: false }, { ...user, username: token },
    { ...user, id: '2&permissions=8' }, { bot: true, id: '1', name: 'missing username' }]) {
    const f = fixture(bad);
    await assert.rejects(f.client.account(token), rejects('invalid-response'));
    assert.deepEqual(f.paths, ['/users/@me']);
  }
});

test('malformed, duplicate and non-advancing server pages fail without a partial account', async () => {
  for (const pages of [[{}], [[guild, guild]], [[...page, guild]], [page, page],
    [page, [guild]], [[{ ...guild, id: '18446744073709551616' }]],
    [[{ ...guild, name: ' ' }]], [[{ ...guild, name: 'echo ' + token }]]]) {
    const { client } = fixture(user, ...pages);
    await assert.rejects(client.account(token), rejects('invalid-response'));
  }
});

test('paginated requests share a rate-limit bucket and expose only fixed error codes', async () => {
  const limited = Response.json(page, { headers: {
    'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset-After': '10'
  } });
  const { client, paths } = fixture(user, limited);
  await assert.rejects(client.account(token), rejects('rate-limited'));
  assert.deepEqual(paths, ['/users/@me', first]);
  for (const [failure, code] of [[new Error(token), 'network'],
    [Response.json({ message: token }, { status: 401 }), 'unauthorized'],
    [Response.json({ message: token }, { status: 403 }), 'forbidden']]) {
    await assert.rejects(fixture(user, failure).client.account(token), rejects(code));
  }
});

const roles = [
  { id: guild.id, name: '@everyone', permissions: '3072', mentionable: false },
  { id: '33', name: 'News', permissions: '0', mentionable: true }
];
function inspection(channels) {
  return fixture(user, { ...guild, roles }, { user, roles: ['33'] }, channels);
}
function channel(id, type, deny = '0') {
  return { id, name: 'Room ' + id, guild_id: guild.id, type, ignored: token,
    permission_overwrites: [{ id: bot.id, type: 1, allow: '0', deny }] };
}

test('inspect explains rejected text and announcement channels using the posting policy', async () => {
  const channels = [channel('1', 0), channel('2', 5, '2048'), channel('3', 0, '1024'),
    channel('4', 5), channel('5', 2), channel('6', 11)];
  const { client, paths } = inspection(channels);
  const display = id => ({ id, name: 'Room ' + id });
  const catalog = {
    bot, guild, roles: [{ id: '33', name: 'News', mentionable: true }],
    channels: ['1','4'].map(display)
  };
  assert.deepEqual(await client.inspect(token, guild.id), {
    ...catalog, deniedChannels: ['2','3'].map(display)
  });
  assert.deepEqual(paths, ['/users/@me', '/guilds/22', '/guilds/22/members/' + bot.id, '/guilds/22/channels']);
  assert.deepEqual(await inspection(channels).client.discover(token, guild.id), catalog);
  assert.deepEqual(await inspection([]).client.inspect(token, guild.id),
    { ...catalog, channels: [], deniedChannels: [] });
});

test('inspect rejects ambiguous destinations and incomplete policy output', async () => {
  for (const channels of [[channel('1', 0), channel('1', 5, '2048')],
    [{ ...channel('1', 0, '2048'), name: token }]]) {
    await assert.rejects(inspection(channels).client.inspect(token, guild.id), rejects('invalid-response'));
  }
  const { fetch } = inspection([channel('1', 0)]);
  const client = new DiscordClient({ fetch, evaluate: () => 'true\nend\n' });
  await assert.rejects(client.inspect(token, guild.id), rejects('policy-unavailable'));
});
