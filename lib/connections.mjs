import { randomBytes } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Runtime } from './runtime.mjs';
import { problem } from './schedule.mjs';
import { validateKey, listBackups, createBackup, restoreBackup } from './recovery.mjs';
import { saveBackupKey, readBackupKey, validPassphrase, hasBackupKey } from './backup-key.mjs';

const known=new Set(['unauthorized','invalid-token','invalid-response','rate-limited','timeout',
  'network','forbidden','not-found','invalid-guild','policy-unavailable']);
const requireValue=(value,code='unknown-operation')=>{ if (!value) throw problem(code); };
const slot=alias=>'token-'+alias;
const validKey=value=>typeof value==='string' && /^[a-f0-9]{64}$/i.test(value);

// One manager owns the live listener for the lifetime of the database.
// Only an explicit setup operation can ask the host to display a secure prompt.
export class Connections {
  #vault;
  #dir;
  #edition;
  #discord;
  #key;
  #db;
  #draft;
  #timer;
  #operation;
  #closing=false;
  #revoked=new Set();
  #lockedReason;
  #restoreBots;
  #notice;
  generation=0;

  constructor({dir,edition,vault,discord,restoreBots=false,onNotice=()=>{}}) {
    this.#restoreBots=restoreBots===true;
    this.#notice=async kind=>{
      try { await onNotice(kind); }
      catch { /* A desktop notification can fail after Discord has accepted the post. */ }
    };
    this.#dir=dir;
    this.#edition=edition;
    this.#vault=vault;
    this.#discord=discord;
  }

  state() {
    const view=this.#db?.state() ?? {bots:[],reminders:[],history:[],fault:null,now:Date.now()};
    const bindings=this.#db?.bindings() ?? [];
    for (const bot of view.bots) {
      const {alias,resume,busy}=bindings.find(b=>b.id===bot.id);
      // Manual unlock clears saved restart requests. During resume the
      // current lookup is busy and later registrations are still queued.
      if (resume && !bot.active) bot.resuming=busy ? 'checking' : 'queued';
      bot.needsToken=this.#revoked.has(alias);
      bot.linked=bindings.filter(b=>b.alias===alias).length;
    }
    return {...view,managed:true,home:false,demo:false,locked:!this.#db,reason:this.#lockedReason,
      existing:existsSync(join(this.#dir,'reminders.sqlite'))};
  }

  get locked() { return !this.#db; }
  tick() { return this.#db?.tick(); }
  #discard() { clearTimeout(this.#timer); this.#draft=undefined; }
  async shutdown() {
    this.#closing=true;
    this.#discard();
    const current=this.#db;
    // Stop pending deliveries before waiting for an OS prompt or a network request.
    await Promise.allSettled([current?.shutdown(), this.#operation]);
    this.#discard();
    if (this.#db!==current) await this.#db?.shutdown();
  }
  close() { this.#db?.close(); }

  async #open(key,resuming=false) {
    const db=new Runtime({filename:join(this.#dir,'reminders.sqlite'),storageKey:key,
      credentials:alias=>this.#vault.get(slot(alias)),transport:this.#discord,
      restoreBots:this.#restoreBots,onNotice:this.#notice});
    const missing=new Set();
    try {
      db.state(); // Check encrypted fields before exposing this database to the GUI.
      // A manual unlock or restore always begins with all registrations stopped.
      if (!resuming) db.setRestoreBots(this.#restoreBots);
      for (const alias of new Set(db.bindings().map(b=>b.alias))) {
        if (!await this.#vault.get(slot(alias)).catch(()=>null)) missing.add(alias);
      }
    } catch {
      db.close();
      throw problem('damaged-storage');
    }
    this.#db=db;
    this.#key=key;
    this.#lockedReason=undefined;
    this.#revoked=missing;
  }

  async setRestoreBots(enabled) {
    requireValue(!this.#closing,'stopped');
    requireValue(!this.#operation,'busy');
    requireValue(typeof enabled==='boolean','invalid-settings');
    requireValue(!enabled || this.#db,'invalid-storage-key');
    this.#db?.setRestoreBots(enabled);
    this.#restoreBots=enabled;
  }

  async resume() {
    requireValue(!this.#closing,'stopped');
    if (!this.#restoreBots || this.#db || !existsSync(join(this.#dir,'reminders.sqlite'))) return this.state();
    return this.#exclusive(async ()=>{
      try {
        const key=await this.#vault.get('storage');
        requireValue(validKey(key) && validateKey(this.#dir,key),'invalid-storage-key');
        if (this.#closing) return this.state();
        await this.#open(key,true);
      } catch (error) {
        this.#lockedReason=['invalid-storage-key','damaged-storage'].includes(error?.publicCode)
          ? error.publicCode : 'vault-unavailable';
        if (!this.#closing) this.#notice('attention');
        return this.state();
      }
      let failed=false;
      for (const {id} of this.#db.bindings()) {
        if (this.#closing) break;
        // Stop can also cancel a bot waiting behind another Discord lookup.
        if (!this.#binding(id).resume) continue;
        try { await this.#act({op:'start',bot:id}); }
        catch {
          if (this.#closing) break;
          await this.#db.manage({op:'stop',bot:id});
          failed=true;
        }
      }
      if (failed && !this.#closing) this.#notice('attention');
      return this.state();
    });
  }

  async autoBackup() {
    if (!this.#db || this.#closing || this.#operation) return false;
    return this.#exclusive(async ()=>{
      await createBackup(this.#dir,this.#key,{daily:true});
      return true;
    });
  }

  async #unlock({op,name}) {
    requireValue(!this.#db);
    const dir=this.#dir;
    mkdirSync(dir,{recursive:true,mode:0o700});
    let key;
    if (op==='import-key') {
      key=await this.#vault.prompt('storage');
    } else if (op==='recover-key') {
      requireValue(listBackups(dir).includes(name),'backup-unavailable');
      key=await readBackupKey(dir,name,await this.#vault.prompt('passphrase'),this.#edition);
    } else {
      key=await this.#vault.get('storage');
    }
    const exists=existsSync(join(dir,'reminders.sqlite'));
    const backups=listBackups(dir);
    if (!key && op==='unlock' && !exists && !backups.length) key=randomBytes(32).toString('hex');
    requireValue(validKey(key),'invalid-storage-key');
    const hasData=validateKey(dir,key);
    if (!hasData && backups.length) validateKey(dir,key,name ?? backups[0]);
    if (!hasData && !backups.length && op!=='unlock') throw problem('backup-unavailable');
    if (op!=='unlock' || !hasData) await this.#vault.put('storage',key);
    await this.#open(key);
    return this.state();
  }

  async #archive({op,name}) {
    if (op==='backups') {
      const names=listBackups(this.#dir);
      return {names:this.#db ? names : names.filter(name=>hasBackupKey(this.#dir,name))};
    }
    requireValue(this.#db && !this.#db.bindings().some(b=>b.busy),'stop-before-removal');
    if (op==='backup') {
      const pass=await this.#vault.prompt('passphrase');
      requireValue(validPassphrase(pass),'weak-passphrase');
      requireValue(pass===await this.#vault.prompt('confirm'),'passphrase-mismatch');
      const saved=await createBackup(this.#dir,this.#key);
      await saveBackupKey(this.#dir,saved,this.#key,pass,this.#edition);
      return {saved};
    }
    requireValue(listBackups(this.#dir).includes(name),'backup-unavailable');
    this.#discard();
    const key=this.#key;
    validateKey(this.#dir,key,name);
    this.generation++;
    await this.#db.shutdown();
    this.#db.close();
    this.#db=undefined;
    this.#key=undefined;
    try {
      const result=await restoreBackup(this.#dir,key,name);
      await this.#open(key);
      return {...this.state(),restored:result};
    } catch {
      this.#lockedReason='restore-failed';
      throw problem(this.#lockedReason);
    }
  }

  async #request(operation) {
    try { return await operation(); }
    catch(e) { throw problem(known.has(e?.code) ? e.code : 'discord-error'); }
  }

  #binding(id) {
    const found=this.#db.bindings().find(b=>b.id===id);
    requireValue(found,'invalid-bot');
    return found;
  }

  #stopped(alias) {
    requireValue(!this.#db.bindings().some(b=>b.alias===alias && b.busy),'stop-before-removal');
  }

  async #account({op,bot}) {
    this.#discard();
    const existing=op==='connect' ? null : this.#binding(bot);
    if (op==='revoke' || op==='replace') this.#stopped(existing.alias);
    if (op==='revoke') {
      await this.#vault.delete(slot(existing.alias));
      this.#revoked.add(existing.alias);
      return this.state();
    }
    const token=op==='check' ? await this.#vault.get(slot(existing.alias)) :
      await this.#vault.prompt(existing ? slot(existing.alias) : 'new-token');
    requireValue(token,'token-unavailable');
    const account=await this.#request(()=>this.#discord.account(token));
    if (existing) requireValue(account.bot.id===existing.identity,'identity-changed');
    if (op==='replace') {
      await this.#vault.put(slot(existing.alias),token);
      this.#revoked.delete(existing.alias);
      return this.state();
    }
    if (existing) this.#revoked.delete(existing.alias);
    const alias=existing?.alias ?? 'B'+account.bot.id;
    if (!existing && this.#db.bindings().some(b=>b.identity===account.bot.id || b.alias===alias)) {
      throw problem('already-connected');
    }
    const id=randomBytes(12).toString('hex');
    this.#draft={id,account,alias,token,existing};
    this.#timer=setTimeout(()=>this.#discard(),120000);
    this.#timer.unref();
    return {...account,draft:id};
  }

  async #select({op,draft,guildId}) {
    const d=this.#draft;
    requireValue(d && draft===d.id,'expired-setup');
    if (op==='discard') { this.#discard(); return {}; }
    if (op==='recheck') {
      const account=await this.#request(()=>this.#discord.account(d.token));
      requireValue(this.#draft===d,'expired-setup');
      requireValue(account.bot.id===d.account.bot.id,'identity-changed');
      d.account=account;
      d.guild=undefined;
      return {...account,draft};
    }
    requireValue(d.account.guilds.some(g=>g.id===guildId),'invalid-guild');
    if (op==='inspect') {
      d.guild=undefined;
      const info=await this.#request(()=>this.#discord.inspect(d.token,guildId));
      requireValue(this.#draft===d,'expired-setup');
      requireValue(info.bot.id===d.account.bot.id && info.guild.id===guildId,'identity-changed');
      d.guild=guildId;
      return info;
    }
    requireValue(d.guild===guildId,'invalid-guild');
    if (d.existing) this.#binding(d.existing.id);
    const key=slot(d.alias);
    const previous=d.existing ? null : await this.#vault.get(key);
    requireValue(this.#draft===d,'expired-setup');
    try {
      if (!d.existing) await this.#vault.put(key,d.token);
      await this.#db.manage({op:'register',key:d.alias,guildId,expectedBotId:d.account.bot.id});
    } catch(e) {
      if (!d.existing) {
        if (previous) await this.#vault.put(key,previous);
        else await this.#vault.delete(key);
      }
      throw e;
    } finally { this.#discard(); }
    return this.state();
  }

  async #act(body) {
    const {op,bot}=body;
    if (['unlock','import-key','recover-key'].includes(op)) {
      try { return await this.#unlock(body); }
      catch(e) { this.#lockedReason=e.publicCode || 'vault-unavailable'; throw e; }
    }
    if (['backup','restore','backups'].includes(op)) return this.#archive(body);
    requireValue(this.#db,'invalid-storage-key');
    try {
      if (['connect','check','replace','revoke'].includes(op)) return await this.#account(body);
      if (['inspect','recheck','attach','discard'].includes(op)) return await this.#select(body);
      requireValue(['start','refresh','forget','save','delete'].includes(op));
      const binding=this.#binding(bot);
      let previous;
      if (op==='forget') {
        this.#discard();
        requireValue(!binding.busy,'stop-before-removal');
        if (!this.#db.bindings().some(b=>b.alias===binding.alias && b.id!==bot)) {
          previous=await this.#vault.get(slot(binding.alias));
          if (previous) await this.#vault.delete(slot(binding.alias));
        }
      }
      try { await this.#db.manage(body); }
      catch (error) {
        if (previous && this.#db.bindings().some(b=>b.id===bot)) {
          await this.#vault.put(slot(binding.alias),previous);
        }
        throw error;
      }
      if (op==='start' || op==='refresh') this.#revoked.delete(binding.alias);
      return this.state();
    } catch(e) {
      if (bot && ['unauthorized','invalid-token','token-unavailable','identity-changed'].includes(e.publicCode)
          && ['check','start','refresh'].includes(op)) this.#revoked.add(this.#binding(bot).alias);
      throw e;
    }
  }

  async manage(body) {
    requireValue(!this.#closing,'stopped');
    if (body.op==='stop' && this.#db) {
      await this.#db.manage(body);
      return this.state();
    }
    return this.#exclusive(()=>this.#act(body));
  }

  async #exclusive(operation) {
    requireValue(!this.#operation,'busy');
    const job=this.#operation=operation();
    try { return await job; }
    finally { this.#operation=undefined; }
  }
}
