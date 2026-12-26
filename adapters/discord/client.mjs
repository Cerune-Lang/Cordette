// Discord REST v10. Each operation receives its credentials from the caller.
const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 10_000;
const MESSAGES = 'POST /channels/:id/messages';
const GUILD_PAGE = 200;

function failure(code, uncertain = false) {
  const error = new Error(code);
  error.code = code;
  if (uncertain) error.uncertain = true;
  return error;
}

function requireValue(ok, code = 'invalid-response') {
  if (!ok) throw failure(code);
}

function snowflake(id) {
  return typeof id === 'string' && /^[1-9][0-9]{0,19}$/.test(id) && BigInt(id) <= 0xffffffffffffffffn;
}

function permissions(value) {
  requireValue(typeof value === 'string' && /^[0-9]{1,64}$/.test(value));
  // Preserve every u64 bit. Future higher Discord flags cannot grant a low bit.
  return BigInt.asUintN(64, BigInt(value));
}

function named(item, token, name = item?.name) {
  requireValue(snowflake(item?.id) && typeof name === 'string' && name.trim() && !name.includes('\0'));
  // Return only display fields, even if an upstream response echoes credentials.
  requireValue(item.id !== token && !name.includes(token));
  return { id: item.id, name };
}

// Convert Discord IDs into membership decisions in memory. The Cerune input
// contains only types, booleans and numeric permission flags, in input order.
function accessRows(channels, guild, bot, member) {
  requireValue(Array.isArray(channels) && Array.isArray(member?.roles));
  requireValue(!member.user || member.user.id === bot.id);
  const roles = new Map(guild.roles.map(role => [role.id, role]));
  requireValue(roles.size === guild.roles.length && roles.has(guild.id));
  const assigned = new Set(member.roles);
  let base = permissions(roles.get(guild.id).permissions);
  for (const id of assigned) {
    requireValue(roles.has(id));
    base |= permissions(roles.get(id).permissions);
  }
  const restricted = Boolean(member.pending) || Date.parse(member.communication_disabled_until) > Date.now();
  const owner = guild.owner_id === bot.id;
  return channels.map(channel => {
    requireValue(Number.isInteger(channel?.type) && channel.type >= 0 && channel.type <= 255);
    requireValue(channel.guild_id === undefined || channel.guild_id === guild.id);
    requireValue(Array.isArray(channel.permission_overwrites));
    const masks = [0n, 0n, 0n, 0n, 0n, 0n];
    for (const rule of channel.permission_overwrites) {
      requireValue(snowflake(rule?.id) && (rule.type === 0 || rule.type === 1));
      let offset;
      if (rule.type === 1) {
        if (rule.id !== bot.id) continue;
        offset = 4;
      } else if (rule.id === guild.id) {
        offset = 0;
      } else {
        if (!assigned.has(rule.id)) continue;
        offset = 2;
      }
      masks[offset] |= permissions(rule.allow);
      masks[offset+1] |= permissions(rule.deny);
    }
    return ['C', channel.type, Number(restricted), Number(owner), base, ...masks].join(' ');
  });
}

async function decide(evaluate, rows) {
  try {
    const stdout = await evaluate([...rows, 'end', ''].join('\n'));
    const answers = stdout.split('\n');
    if (answers.pop() === '' && answers.pop() === 'end' && answers.length === rows.length
        && answers.every(s => s === 'true' || s === 'false')) {
      return answers.map(s => s === 'true');
    }
  } catch {
    // Child errors may contain local paths or input. Expose only a fixed code.
  }
  throw failure('policy-unavailable');
}

// Keep punctuation, the letters in the two broadcast names and digit positions.
// Neither the original numeric IDs nor newlines reach the line protocol.
export async function permitsContent(evaluate, content, roleDigits = 0) {
  if (typeof content !== 'string' || !Number.isSafeInteger(roleDigits) || roleDigits < 0) return false;
  const rows = ['L ' + content.length + ' ' + roleDigits];
  if (content.includes('@')) {
    const shape = content.replace(/[^<>@!&0-9herevyon]/gi, '.').replace(/[0-9]/g, '0');
    rows.push('M ' + shape);
  }
  return (await decide(evaluate, rows)).every(Boolean);
}

function seconds(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const ms = Math.ceil(Number(value) * 1000);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0;
}

function retryDelay(header) {
  if (!header) return 0;
  if (Number.isFinite(Number(header))) return seconds(header);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function rateError(ms) {
  const error = failure('rate-limited');
  error.retryAfterMs = Math.max(1, Math.ceil(ms));
  return error;
}

// Share limits across clients on the same transport without storing tokens.
// Bucket IDs omit the major resource, so retain the guild or channel ID.
const limitsByTransport = new WeakMap();
class Limits {
  globalUntil = 0;
  buckets = new Map();
  blocked = new Map();
  starts = [];

  check(route, major, start = false) {
    const now = performance.now();
    while (this.starts.length && this.starts[0] <= now - 1000) this.starts.shift();
    for (const [key, until] of this.blocked) {
      if (until <= now) this.blocked.delete(key);
    }
    const bucket = this.buckets.get(route) ?? route;
    const until = Math.max(this.globalUntil, this.blocked.get(bucket + ':' + major) ?? 0,
      this.starts.length >= 50 ? this.starts[0] + 1000 : 0);
    if (until > now) throw rateError(until - now);
    if (start) this.starts.push(now);
  }

  observe(route, major, { status, headers }, data) {
    const bucket = headers.get('x-ratelimit-bucket');
    if (bucket) this.buckets.set(route, bucket);
    if (status !== 429 && headers.get('x-ratelimit-remaining') !== '0') return;
    const reset = seconds(headers.get('x-ratelimit-reset-after'))
      || Math.max(0, seconds(headers.get('x-ratelimit-reset')) - Date.now());
    const wait = Math.max(seconds(data?.retry_after), retryDelay(headers.get('retry-after')), reset) || 1000;
    const until = performance.now() + wait;
    if (data?.global === true || headers.get('x-ratelimit-global') === 'true'
        || headers.get('x-ratelimit-scope') === 'global') {
      this.globalUntil = Math.max(until, this.globalUntil);
    } else {
      const key = (this.buckets.get(route) ?? route) + ':' + major;
      this.blocked.set(key, Math.max(until, this.blocked.get(key) ?? 0));
    }
    if (status === 429) throw rateError(wait);
  }
}

export class DiscordClient {
  #evaluate;
  #fetch;
  #limits;

  constructor({ fetch = globalThis.fetch, evaluate }) {
    this.#evaluate = evaluate;
    this.#fetch = fetch;
    if (!limitsByTransport.has(fetch)) limitsByTransport.set(fetch, new Limits());
    this.#limits = limitsByTransport.get(fetch);
  }

  async #request(token, route, major, path, body) {
    this.#limits.check(route, major, true);
    const posting = body !== undefined;
    const controller = new AbortController();
    const headers = {
      Authorization: 'Bot ' + token,
      'User-Agent': 'DiscordBot (https://github.com/Cerune-Lang/Cordette, 1.0)',
    };
    if (posting) headers['Content-Type'] = 'application/json';
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response, data;
    try {
      response = await this.#fetch(API + path, {
        method: posting ? 'POST' : 'GET', headers, redirect: 'error',
        signal: controller.signal, body: posting ? JSON.stringify(body) : undefined,
      });
      try {
        data = await response.json();
      } catch {
        if (controller.signal.aborted && response.status !== 429) throw failure('timeout');
      }
    } catch {
      throw failure(controller.signal.aborted ? 'timeout' : 'network', posting);
    } finally {
      clearTimeout(timer);
    }
    this.#limits.observe(route, major, response, data);
    const status = response.status;
    if (status === 401) throw failure('unauthorized');
    if (status === 403) throw failure('forbidden');
    if (status === 404) throw failure('not-found');
    if (!response.ok) throw failure('discord-error', posting && (status >= 500 || status < 400 || status === 408));
    if (!data || typeof data !== 'object') throw failure('invalid-response', posting);
    return data;
  }

  // Expose only a fixed result, suitable for sharing without server details.
  async probe(token, guildId, channelId) {
    if (!token || !snowflake(guildId) || (channelId !== undefined && !snowflake(channelId))) return 'setup';
    try {
      const { channels } = await this.discover(token, guildId);
      return channels.some(c => channelId === undefined || c.id === channelId) ? 'ready' : 'unavailable';
    } catch (e) {
      if (e.code === 'invalid-token') return 'setup';
      if (['unauthorized','forbidden','not-found'].includes(e.code)) return 'authorization';
      if (e.code === 'rate-limited') return 'wait';
      return 'failed';
    }
  }

  async #bot(token) {
    requireValue(typeof token === 'string' && /^[A-Za-z0-9._-]{1,1024}$/.test(token), 'invalid-token');
    const user = await this.#request(token, 'GET /users/@me', '', '/users/@me');
    requireValue(user.bot === true && typeof user.username === 'string');
    return named(user, token, user.username);
  }

  async account(token) {
    const bot = await this.#bot(token);
    const guilds = [];
    const seen = new Set();
    let after = 0n;
    while (true) {
      // Snowflakes can exceed Number.MAX_SAFE_INTEGER. Advance only past this page.
      const path = '/users/@me/guilds?limit=' + GUILD_PAGE + '&after=' + after;
      const page = await this.#request(token, 'GET /users/@me/guilds', '', path);
      requireValue(Array.isArray(page) && page.length <= GUILD_PAGE);
      let last = after;
      for (const item of page) {
        const guild = named(item, token);
        const id = BigInt(guild.id);
        requireValue(id > after && !seen.has(guild.id));
        seen.add(guild.id);
        guilds.push(guild);
        if (id > last) last = id;
      }
      if (page.length < GUILD_PAGE) break;
      after = last;
    }
    // VIEW_CHANNEL (1024) and SEND_MESSAGES (2048).
    const invite = 'https://discord.com/oauth2/authorize?client_id=' + bot.id + '&scope=bot&permissions=3072';
    return { bot, guilds, invite };
  }

  async discover(token, guildId) {
    const { bot, guild, roles, channels } = await this.inspect(token, guildId);
    return { bot, guild, roles, channels };
  }

  async inspect(token, guildId) {
    requireValue(snowflake(guildId), 'invalid-guild');
    const bot = await this.#bot(token);
    const base = '/guilds/' + guildId;
    const guild = await this.#request(token, 'GET /guilds/:id', guildId, base);
    requireValue(guild.id === guildId && Array.isArray(guild.roles));
    const roles = guild.roles.map(role => {
      requireValue(typeof role?.mentionable === 'boolean');
      return { ...named(role, token), mentionable: role.mentionable };
    });
    const member = await this.#request(token, 'GET /guilds/:id/members/:bot', guildId, base + '/members/' + bot.id);
    const channels = await this.#request(token, 'GET /guilds/:id/channels', guildId, base + '/channels');
    const answers = await decide(this.#evaluate, [
      ...accessRows(channels, guild, bot, member),
      ...roles.map(role => 'R ' + Number(role.id === guildId) + Number(role.mentionable))
    ]);
    roles.forEach((role, i) => { role.mentionable = answers[channels.length + i]; });
    const allowed = [];
    const deniedChannels = [];
    const seen = new Set();
    for (const [i, channel] of channels.entries()) {
      requireValue(snowflake(channel.id) && !seen.has(channel.id));
      seen.add(channel.id);
      if (channel.type !== 0 && channel.type !== 5) continue;
      const destination = named(channel, token);
      if (answers[i]) allowed.push(destination);
      else deniedChannels.push(destination);
    }
    return {
      bot, guild: named(guild, token),
      roles: roles.filter(role => role.id !== guildId),
      channels: allowed, deniedChannels
    };
  }

  async send(token, { botId, guildId, channelId, content, roleId, nonce } = {}, signal, isExpired) {
    requireValue(snowflake(guildId), 'invalid-guild');
    if (botId !== undefined) requireValue(snowflake(botId), 'identity-changed');
    requireValue(snowflake(channelId), 'invalid-channel');
    const notify = roleId !== undefined && roleId !== null && roleId !== '';
    if (notify) requireValue(snowflake(roleId) && roleId !== guildId, 'invalid-role');
    requireValue(typeof nonce === 'string' && /^[A-Za-z0-9]{24}$/.test(nonce), 'invalid-nonce');
    requireValue(typeof content === 'string' && content.trim()
      && !content.includes('\0'), 'invalid-content');
    const text = notify ? '<@&' + roleId + '> ' + content : content;
    requireValue(text.length <= 2000, 'invalid-content');

    requireValue(await permitsContent(this.#evaluate, content, notify ? roleId.length : 0), 'invalid-content');
    if (signal?.aborted) throw failure('stopped');
    if (isExpired?.()) throw failure('expired');
    this.#limits.check(MESSAGES, channelId);
    const { bot, channels, roles } = await this.discover(token, guildId);
    if (botId !== undefined) requireValue(bot.id === botId, 'identity-changed');
    requireValue(channels.some(channel => channel.id === channelId), 'channel-unavailable');
    if (notify) requireValue(roles.some(role => role.id === roleId && role.mentionable), 'role-unavailable');
    // Use the scheduler's clock up to this point. Once POST starts, wait for its receipt.
    if (signal?.aborted) throw failure('stopped');
    if (isExpired?.()) throw failure('expired');
    const message = await this.#request(token, MESSAGES, channelId, '/channels/' + channelId + '/messages', {
      content: text,
      allowed_mentions: notify ? { parse: [], roles: [roleId] } : { parse: [] },
      nonce, enforce_nonce: true,
    });
    if (!snowflake(message.id) || message.channel_id !== channelId
        || (message.author && message.author.id !== bot.id)
        || (message.nonce != null && message.nonce !== nonce)) {
      throw failure('invalid-response', true);
    }
    return { id: message.id };
  }
}
