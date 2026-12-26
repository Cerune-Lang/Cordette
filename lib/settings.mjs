import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { problem } from './schedule.mjs';

const defaults = Object.freeze({
  theme:'lilac', tray:false, hidden:false, closeToTray:false, notifications:false,
  restoreBots:false, dailyBackup:false
});
const keys=Object.keys(defaults);
const themes=['lilac','sky','rose','dark'];
const invalid=()=>problem('invalid-settings');
export const preferencesOp = op=>['settings','save-settings','reset-settings'].includes(op);

function validate(data) {
  if (!data || typeof data!=='object' || Array.isArray(data) ||
      Object.keys(data).length!==keys.length || !themes.includes(data.theme) ||
      keys.some(k=>!Object.hasOwn(data,k) || typeof data[k]!==typeof defaults[k]) ||
      (!data.tray && (data.hidden || data.closeToTray))) throw invalid();
  return data;
}

function checkDirectory(dir) {
  const s=lstatSync(dir,{throwIfNoEntry:false});
  if (s && !s.isDirectory()) throw problem('settings-unavailable');
}

function read(dir) {
  checkDirectory(dir);
  const file=join(dir,'settings.json');
  const s=lstatSync(file,{throwIfNoEntry:false});
  // Older installations have a database but no application preferences.
  if (!s) return {values:defaults,revision:'initial'};
  if (!s.isFile() || s.nlink!==1 || s.size>4096) throw problem('settings-unavailable');
  const bytes=readFileSync(file);
  const revision=createHash('sha256').update(bytes).digest('hex');
  let parsed;
  try {
    parsed=JSON.parse(bytes);
    if (parsed?.version===1 && Object.keys(parsed).length===2) {
      return {values:validate(parsed.values),revision};
    }
  } catch { /* The owner can reset a damaged file from the settings dialog. */ }
  if (Number.isInteger(parsed?.version) && parsed.version>1) throw problem('settings-unavailable');
  return {values:defaults,revision,warning:'settings-damaged'};
}

function write(dir,values,expected) {
  checkDirectory(dir);
  mkdirSync(dir,{recursive:true,mode:0o700});
  const tmp=join(dir,'.settings-'+randomUUID());
  const bytes=JSON.stringify({version:1,values})+'\n';
  writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
  try {
    if (read(dir).revision!==expected) throw problem('settings-changed');
    renameSync(tmp,join(dir,'settings.json'));
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* Only this writer's temporary file. */ }
    throw error;
  }
  return createHash('sha256').update(bytes).digest('hex');
}

// Login registration belongs to the OS. Always query it when opening the
// dialog. Loading a preference file can never create a startup entry.
export class AppSettings {
  #dir;
  #folder;
  #host;
  #values=defaults;
  #revision='initial';
  #busy=false;
  #warning;
  #backupDay;
  #nextCheck=0;
  #restoring=false;
  #alerts=new Set();
  constructor({dir,folder,host}={}) {
    this.#dir=dir;
    this.#folder=folder;
    this.#host=host;
    if (dir) {
      try {
        const current=read(dir);
        this.#values=current.values;
        this.#revision=current.revision;
        this.#warning=current.warning;
      } catch { this.#warning='settings-unavailable'; }
    }
  }
  get restoreBots() { return this.#values.restoreBots; }
  get appearance() {
    const [first,...rest]=[this.#warning,...this.#alerts].filter(Boolean);
    return {theme:this.#values.theme,settingsAlert:first || null,
      ...(rest.length ? {otherAlerts:rest} : {})};
  }
  async start() {
    if (!this.#host?.tray) return;
    try { await this.#host.apply(this.#values); }
    catch { this.#alerts.add('startup-unavailable'); }
  }
  notice(kind) {
    if (kind==='attention' && this.#restoring) this.#alerts.add('resume-failed');
    if (this.#values.notifications || (kind==='attention' && this.#restoring))
      this.#host?.notify?.(kind);
  }
  async resume(manager) {
    if (!this.restoreBots) return;
    this.#restoring=true;
    try {
      await manager.resume();
      if (manager.locked && !this.#alerts.has('resume-failed')) this.notice('attention');
    }
    catch { this.notice('attention'); }
    finally { this.#restoring=false; }
  }

  async #view(manager) {
    let autoStart=false,warning=this.#warning;
    let login=Boolean(this.#host);
    if (login) {
      try { autoStart=await this.#host.login(); }
      catch { login=false; warning??='startup-unavailable'; }
    }
    const tray=Boolean(this.#host?.tray);
    return {
      values:{...this.#values,autoStart},
      revision:this.#revision+'-'+(login ? Number(autoStart) : 'x'),
      folder:this.#folder ? '~/'+this.#folder : '',
      warning:warning || null,
      ...this.appearance,
      capabilities:{persistent:Boolean(this.#dir),login,tray,notifications:tray,
        restore:Boolean(manager && !manager.locked),backup:Boolean(this.#dir)}
    };
  }
  async manage(body,manager) {
    if (this.#busy) throw problem('busy');
    this.#busy=true;
    try {
      const {op,revision,values}=body;
      const query=op==='settings', reset=op==='reset-settings';
      const allowed=query ? ['op'] : reset ? ['op','revision'] : ['op','revision','values'];
      if (!preferencesOp(op) || Object.keys(body).some(k=>!allowed.includes(k) && k!=='epoch')) throw invalid();
      const current=await this.#view(manager);
      if (query) return current;
      if (this.#warning==='settings-unavailable') throw problem(this.#warning);
      if (this.#warning && !reset) throw problem(this.#warning);
      if (revision!==current.revision) throw problem('settings-changed');
      if (!reset && (!values || typeof values.autoStart!=='boolean')) throw invalid();
      const {autoStart,...next}=reset ? {...defaults,autoStart:false} : values;
      validate(next);
      const previous=this.#values;
      const capabilities=current.capabilities;
      if ((!capabilities.login && autoStart) ||
          (!capabilities.tray && !reset && ['hidden','tray','closeToTray','notifications']
            .some(k=>next[k]!==previous[k])) ||
          (!capabilities.restore && next.restoreBots && !previous.restoreBots) ||
          (!capabilities.backup && next.dailyBackup)) throw invalid();
      if (this.#dir && read(this.#dir).revision!==this.#revision) throw problem('settings-changed');
      const loginChanged=autoStart!==current.values.autoStart;
      if (reset && this.#host && !capabilities.login) throw problem('startup-unavailable');
      const resumeChanged=manager && next.restoreBots!==previous.restoreBots;
      if (resumeChanged) await manager.setRestoreBots(next.restoreBots);
      let applied=false;
      try {
        if (this.#host) {
          try { await this.#host.apply(next,loginChanged ? autoStart : undefined); }
          catch { throw problem('startup-unavailable'); }
          applied=true;
        }
        this.#revision=this.#dir ? write(this.#dir,next,this.#revision) : randomUUID();
      } catch (error) {
        if (applied) {
          try { await this.#host.apply(previous,loginChanged ? current.values.autoStart : undefined); }
          catch { this.#alerts.add('startup-unavailable'); }
        }
        if (resumeChanged) await manager.setRestoreBots(previous.restoreBots);
        throw error;
      }
      this.#values=next;
      this.#warning=undefined;
      if (applied) this.#alerts.delete('startup-unavailable');
      if (!next.dailyBackup) this.#alerts.delete('backup-unavailable');
      if (next.dailyBackup!==previous.dailyBackup) this.#nextCheck=0;
      return await this.#view(manager);
    } catch (error) {
      throw error.publicCode ? error : problem('settings-unavailable');
    } finally { this.#busy=false; }
  }

  async checkBackup(manager,list,now=Date.now()) {
    if (!this.#values.dailyBackup || this.#busy || now<this.#nextCheck || manager.locked) return;
    this.#nextCheck=now+60000;
    const day=new Date(now).toISOString().slice(0,10);
    if (this.#backupDay===day) return;
    try {
      if (list(this.#dir).some(name=>name.startsWith(day+'-')) || await manager.autoBackup()) {
        this.#backupDay=day;
        this.#alerts.delete('backup-unavailable');
      }
    } catch {
      this.#nextCheck=now+15*60000;
      this.#alerts.add('backup-unavailable');
      this.notice('attention');
    }
  }
}
