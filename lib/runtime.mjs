import { DatabaseSync } from 'node:sqlite';
import { checkContent } from './discord.mjs';
import { PrivateFields } from './private-fields.mjs';
import { randomBytes } from 'node:crypto';
import { LAST_MINUTE, localMinute, nextMinute, problem } from './schedule.mjs';

const minute = 60000;
const grace = 5 * minute;
const codes = new Set(['policy-unavailable','invalid-token','invalid-guild','invalid-channel','invalid-role',
  'invalid-content','invalid-nonce','channel-unavailable','role-unavailable',
  'unauthorized','forbidden','not-found','rate-limited','timeout','network',
  'discord-error','invalid-response','identity-changed','stopped','token-unavailable']);
const safeCode = e => codes.has(e?.code) ? e.code : 'discord-error';
const flag = code => Object.assign(new Error(code), {code});

function plain(value, limit, code) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) {
    throw problem(code);
  }
  return value.trim();
}

export class Runtime {
  #db;
  #fields;
  #active = new Map();
  #stopping = false;
  #pending = new Set();
  #sending = new Set();
  #checking = new Map();
  #busy = false;
  #fault = null;
  #transport;
  #credentials;
  #next;
  #restoreBots;
  #onNotice;
  constructor({filename, storageKey, transport, credentials, demo = false, now = Date.now, next = nextMinute,
    restoreBots = false, onNotice = () => {}}) {
    this.#restoreBots = restoreBots;
    this.#onNotice = onNotice;
    this.demo = demo;
    this.now = now;
    this.#transport = transport;
    this.#credentials = credentials;
    this.#next = next;
    this.#fields = new PrivateFields(filename, storageKey);
    this.#db = new DatabaseSync(filename);
    try { this.#initialize(); }
    catch (e) { this.#db.close(); throw e; }
  }

  #initialize() {
    // Check before changing the journal or recovering interrupted deliveries.
    const version = this.#db.prepare('PRAGMA user_version').get().user_version;
    if (version > 1 || version < 0) throw new Error('Unsupported reminder database version');
    this.#db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS metadata(id INTEGER PRIMARY KEY, keyCheck BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS bots(
        id INTEGER PRIMARY KEY AUTOINCREMENT, details BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminders(
        id INTEGER PRIMARY KEY AUTOINCREMENT, bot INTEGER NOT NULL REFERENCES bots(id),
        details BLOB NOT NULL, start INTEGER NOT NULL, days INTEGER NOT NULL,
        offset INTEGER NOT NULL, due INTEGER, retryAt INTEGER, nonce TEXT NOT NULL,
        revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS history(
        id INTEGER PRIMARY KEY, bot INTEGER NOT NULL, reminder INTEGER NOT NULL,
        details BLOB NOT NULL, due INTEGER NOT NULL,
        at INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT, message BLOB
      );
    `);
    // Authenticate before recovering a pending delivery. A wrong key must leave it intact.
    const interrupted = this.#transaction(() => {
      const entry = this.#q('SELECT keyCheck FROM metadata WHERE id=1').get();
      if (entry) {
        if (this.#fields.open('check',entry.keyCheck) !== 1) throw new Error('Invalid storage key');
      } else {
        if (this.#q('SELECT 1 FROM bots LIMIT 1').get()) throw new Error('Missing key check');
        this.#q('INSERT INTO metadata VALUES (1,?)').run(this.#fields.seal('check',1));
      }
      if (version === 0) this.#db.exec('PRAGMA user_version = 1');
      return this.#q("UPDATE history SET status='uncertain', reason='interrupted' WHERE status='sending'").run().changes;
    });
    if (interrupted) this.#onNotice('attention');
  }

  async shutdown() {
    this.#stopping = true;
    this.#checking.clear();
    for (const run of this.#active.values()) run.abort();
    // Keep the run identity until any last authentication failure is recorded.
    await Promise.allSettled(this.#pending);
    this.#active.clear();
  }

  async #track(task) {
    this.#pending.add(task);
    try { return await task; }
    finally { this.#pending.delete(task); }
  }

  close() { this.#db.close(); }
  #q(sql) { return this.#db.prepare(sql); }
  #transaction(fn) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.#db.exec('COMMIT');
      return value;
    } catch (e) {
      this.#db.exec('ROLLBACK');
      throw e;
    }
  }

  #unpack({details,...row}, kind) {
    return {...row,...this.#fields.open(kind + '/' + row.bot,details)};
  }

  #bot({id,details}) {
    return {id,...this.#fields.open('bot/'+id,details)};
  }

  #writeBot({id,alias,catalog}, resume) {
    const details = this.#fields.seal('bot/'+id,{alias,catalog,resume:resume || undefined});
    this.#q('UPDATE bots SET details=? WHERE id=?').run(details,id);
  }

  // A change in preferences takes effect for already running bots, too.
  setRestoreBots(enabled) {
    this.#transaction(() => {
      for (const row of this.#q('SELECT * FROM bots').all()) {
        const b = this.#bot(row);
        const resume = enabled && this.#active.has(b.id);
        if ((b.resume === true) !== resume) this.#writeBot(b,resume);
      }
    });
    this.#restoreBots = enabled;
  }

  #stop(bot) {
    this.#active.get(bot)?.abort();
    this.#active.delete(bot);
    this.#checking.delete(bot);
    if (this.#restoreBots) {
      const b = this.#bot(this.#q('SELECT * FROM bots WHERE id=?').get(bot));
      if (b.resume === true) this.#writeBot(b,false);
    }
  }

  state() {
    const bots = this.#q('SELECT * FROM bots ORDER BY id').all().map(row => {
      const {id,catalog} = this.#bot(row);
      return {id,...catalog,active:!this.#stopping && this.#active.has(id),sending:this.#sending.has(id)};
    });
    return {
      demo: this.demo, now: this.now(), fault: this.#fault, bots,
      reminders: this.#q(`SELECT id,bot,details,start,days,offset,due,
        retryAt,revision FROM reminders ORDER BY due IS NULL,due,id`).all()
        .map(row => this.#unpack(row,'reminder')),
      history: this.#q('SELECT * FROM history ORDER BY id DESC LIMIT 200').all().map(row => {
        const message = row.message && this.#fields.open('receipt/'+row.id,row.message);
        return {...this.#unpack(row,'history'),message};
      })
    };
  }

  // The connection manager uses the encrypted alias to find every server
  // sharing this token. The public state never contains credentials.
  bindings() {
    return this.#q('SELECT * FROM bots ORDER BY id').all().map(row=>{
      const {id,alias,catalog,resume}=this.#bot(row);
      const busy=this.#active.has(id) || this.#sending.has(id) || this.#checking.has(id);
      return {id,alias,identity:catalog.bot.id,busy,resume:resume===true};
    });
  }

  async #token(key) {
    let token;
    try { token=await this.#credentials(key); }
    catch { throw flag('token-unavailable'); }
    if (!token) throw flag('token-unavailable');
    return token;
  }

  async #discover(alias, guildId) {
    try {
      const info = await this.#transport.discover(await this.#token(alias), guildId);
      if (info.guild.id !== guildId) throw flag('invalid-guild');
      return info;
    } catch (e) { throw problem(safeCode(e)); }
  }

  async manage(body) {
    if (this.#stopping) throw problem('stopped');
    return this.#track(this.#manage(body));
  }

  async #manage(body) {
    const {op,bot} = body;
    if (op === 'register') {
      const {key,guildId} = body;
      if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,30}$/.test(key)) throw problem('invalid-key');
      if (typeof guildId !== 'string' || !/^[1-9]\d{0,19}$/.test(guildId)) throw problem('invalid-guild');
      const info = await this.#discover(key, guildId);
      if (body.expectedBotId !== undefined && info.bot.id !== body.expectedBotId) throw problem('identity-changed');
      this.#transaction(() => {
        for (const row of this.#q('SELECT * FROM bots').all()) {
          const {catalog} = this.#bot(row);
          if (catalog.bot.id === info.bot.id && catalog.guild.id === guildId) throw problem('already-registered');
        }
        const id = this.#q("INSERT INTO bots(details) VALUES (X'')").run().lastInsertRowid;
        this.#writeBot({id,alias:key,catalog:info},false);
      });
      return this.state();
    }
    if (!Number.isSafeInteger(bot)) throw problem('invalid-bot');
    const row = this.#q('SELECT * FROM bots WHERE id=?').get(bot);
    if (!row) throw problem('invalid-bot');
    const b = this.#bot(row);
    if (op === 'forget') {
      if (this.#active.has(bot) || this.#sending.has(bot) || this.#checking.has(bot)) {
        throw problem('stop-before-removal');
      }
      this.#transaction(() => {
        this.#q('DELETE FROM history WHERE bot=?').run(bot);
        this.#q('DELETE FROM reminders WHERE bot=?').run(bot);
        this.#q('DELETE FROM bots WHERE id=?').run(bot);
      });
    } else if (op === 'stop') {
      this.#stop(bot);
    } else if (op === 'start' || op === 'refresh') {
      if (this.#checking.has(bot)) throw problem('busy');
      const operation = Symbol();
      this.#checking.set(bot,operation);
      try {
        const info = await this.#discover(b.alias, b.catalog.guild.id);
        if (info.bot.id !== b.catalog.bot.id) throw problem('identity-changed');
        // Stop invalidates the check even if the same bot has already restarted.
        if (this.#checking.get(bot) !== operation) return this.state();
        this.#writeBot({...b,catalog:info},this.#restoreBots && (op === 'start' || this.#active.has(bot)));
        if (op === 'start' && !this.#active.has(bot)) {
          this.#active.set(bot,new AbortController());
        }
      } finally { if (this.#checking.get(bot) === operation) this.#checking.delete(bot); }
    } else if (op === 'save') {
      await this.#save(b,body);
    } else if (op === 'delete') {
      if (this.#sending.has(bot)) throw problem('busy');
      if (!Number.isSafeInteger(body.id) || !Number.isSafeInteger(body.revision)
        || !this.#q('DELETE FROM reminders WHERE id=? AND bot=? AND revision=?').run(body.id,bot,body.revision).changes) {
        throw problem('stale');
      }
    } else throw problem('unknown-operation');
    return this.state();
  }

  async #save(b,body) {
    const {channelId,roleId='',time,days,offset,id,revision} = body;
    const {channels,roles} = b.catalog;
    if (!channels.some(c => c.id === channelId)) throw problem('invalid-channel');
    if (roleId !== '' && !roles.some(r => r.id === roleId && r.mentionable)) throw problem('invalid-role');
    const title = plain(body.title,60,'invalid-title');
    const content = plain(body.content,1950,'invalid-content');
    const allowed = await checkContent(content, roleId.length).catch(() => { throw problem('policy-unavailable'); });
    if (!allowed) throw problem('invalid-content');
    if (![0,540].includes(offset) || !Number.isInteger(days) || days < 0 || days > 127) {
      throw problem('invalid-date');
    }
    const start = localMinute(time);
    const due = await this.#next(Math.floor(this.now()/minute)+offset, start, days);
    if (due == null || (due-offset)*minute <= this.now()) throw problem('past');
    if (this.#sending.has(b.id)) throw problem('busy');
    const details = this.#fields.seal('reminder/'+b.id,{title,content,channelId,roleId});
    const values = [details,start,days,offset,(due-offset)*minute,randomBytes(12).toString('hex')];
    if (id === undefined) {
      this.#q(`INSERT INTO reminders(details,start,days,offset,due,nonce,bot,revision)
        VALUES (?,?,?,?,?,?,?,1)`).run(...values,b.id);
    } else if (!Number.isSafeInteger(id) || !Number.isSafeInteger(revision)
      || !this.#q(`UPDATE reminders SET details=?,start=?,days=?,offset=?,
        due=?,nonce=?,revision=revision+1,retryAt=NULL WHERE id=? AND bot=? AND revision=?`).run(...values,id,b.id,revision).changes) {
      throw problem('stale');
    }
  }

  async tick() {
    if (this.#busy || this.#stopping) return;
    return this.#track(this.#pass());
  }

  #oldestDue(bot) {
    const now = this.now();
    const row = this.#q(`SELECT * FROM reminders
      WHERE bot=? AND due<=? AND (retryAt IS NULL OR retryAt<=?) ORDER BY due,id LIMIT 1`)
      .get(bot,now,now);
    return row && this.#unpack(row,'reminder');
  }

  async #pass() {
    this.#busy = true;
    try {
      this.#fault = null;
      // Take one turn per registration. Only an expired occurrence earns
      // another turn, after the other bots have had a chance to send.
      let round = [...this.#active];
      while (round.length) {
        const again = [];
        for (const [bot, run] of round) {
          if (run.signal.aborted) continue;
          const r = this.#oldestDue(bot);
          if (!r) continue;
          this.#sending.add(bot);
          try {
            const cutoff = this.now()-grace;
            if (r.due <= cutoff) {
              if (await this.#expire(r,cutoff,run.signal)) again.push([bot,run]);
            } else {
              await this.#dispatch(r,run.signal);
            }
          } finally { this.#sending.delete(bot); }
        }
        round = again;
      }
    } catch { this.#fault = 'worker-error'; }
    finally { this.#busy = false; }
  }

  // Advance the schedule and record the old occurrence together, before any POST.
  #claim(r,next,expired) {
    return this.#transaction(() => {
      const changed = this.#q(`UPDATE reminders SET due=?,retryAt=NULL,revision=revision+1,nonce=?
        WHERE id=? AND revision=? AND due=?`).run(next==null ? null : (next-r.offset)*minute,
        randomBytes(12).toString('hex'),r.id,r.revision,r.due);
      if (!changed.changes) return null;
      const details = this.#fields.seal('history/'+r.bot,{title:r.title,channelId:r.channelId});
      const id = this.#q(`INSERT INTO history(bot,reminder,details,due,at,status)
        VALUES (?,?,?,?,?,?)`).run(r.bot,r.id,details,r.due,this.now(),expired?'expired':'sending').lastInsertRowid;
      this.#q('DELETE FROM history WHERE id IN (SELECT id FROM history ORDER BY id DESC LIMIT -1 OFFSET 200)').run();
      return id;
    });
  }

  #nextForDispatch(r,at) {
    // next() looks strictly after this minute. The clock may cross into 2100
    // while the final occurrence is still eligible for delivery.
    const after = Math.floor(at/minute) + r.offset;
    return this.#next(Math.min(after,LAST_MINUTE),r.start,r.days);
  }

  async #expire(r,cutoff,signal) {
    // next() starts strictly after the cutoff, preserving today's eligible
    // occurrence. A one-off has no further occurrences.
    const next = r.days ? await this.#nextForDispatch(r,cutoff) : null;
    if (signal.aborted || this.now()-grace < cutoff) return false;
    if (next != null && (next-r.offset)*minute <= cutoff) throw problem('scheduler-unavailable');
    return this.#claim(r,next,true) != null;
  }

  async #dispatch(r,signal) {
    const now = this.now();
    const earliest = Math.max(r.due,r.retryAt ?? r.due);
    if (now < earliest) return;
    const next = await this.#nextForDispatch(r,now);
    if (signal.aborted || this.now() < earliest) return;
    const {alias,catalog} = this.#bot(this.#q('SELECT * FROM bots WHERE id=?').get(r.bot));
    const isExpired = () => this.now()-r.due >= grace;
    const expired = isExpired();
    const revision = r.revision + 1;
    const attempt = this.#claim(r,next,expired);
    if (!attempt || expired) return;
    let receipt;
    try {
      const token = await this.#token(alias);
      if (signal.aborted) throw flag('stopped');
      if (isExpired()) throw flag('expired');
      receipt = await this.#transport.send(token, {
        botId:catalog.bot.id,guildId:catalog.guild.id,channelId:r.channelId,roleId:r.roleId,
        content:r.content,nonce:r.nonce
      },signal,isExpired);
    } catch (e) {
      // Sleep can span the vault lookup or Discord's permission checks.
      if (e?.code === 'expired' && !e.uncertain) {
        this.#q("UPDATE history SET status='expired' WHERE id=?").run(attempt);
        return;
      }
      const code = safeCode(e);
      const retry = !e?.uncertain && code === 'rate-limited' && Number.isFinite(e.retryAfterMs) && e.retryAfterMs > 0;
      this.#transaction(() => {
        const cancelled = code === 'stopped' && !e.uncertain;
        if (retry || cancelled) {
          this.#q('UPDATE reminders SET due=?,nonce=?,retryAt=? WHERE id=? AND revision=?')
            .run(r.due,r.nonce,retry ? this.now()+Math.ceil(e.retryAfterMs) : null,r.id,revision);
        }
        const status = e?.uncertain ? 'uncertain' : retry ? 'waiting' : cancelled ? 'cancelled' : 'failed';
        this.#q('UPDATE history SET status=?,reason=? WHERE id=?').run(status,code,attempt);
      });
      // The failure belongs to this delivery. Only its own run can be stopped.
      if (this.#active.get(r.bot)?.signal === signal &&
          ['unauthorized','invalid-token','token-unavailable','identity-changed'].includes(code)) {
        this.#stop(r.bot);
      }
      if (e?.uncertain || (!retry && code !== 'stopped')) this.#onNotice('attention');
      return;
    }
    this.#q('UPDATE history SET status=?,message=? WHERE id=?')
      .run(this.demo ? 'demo' : 'sent',this.#fields.seal('receipt/'+attempt,receipt.id),attempt);
    if (!this.demo) this.#onNotice('sent');
  }
}
