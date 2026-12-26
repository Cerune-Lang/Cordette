// Restore runs under the application's exclusive profile lock with Live closed.
// Backups may run online. SQLite reads committed WAL pages as part of the snapshot.
import { backup, DatabaseSync } from 'node:sqlite';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync,
  rmdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { PrivateFields } from './private-fields.mjs';
import { problem } from './schedule.mjs';

const database = 'reminders.sqlite';
const journals = ['-wal','-shm','-journal'];
const invalid = () => problem('invalid-storage-key');
const unavailable = () => problem('backup-unavailable');

// Match the date and six random characters produced by backup.mjs.
function validName(name) {
  if (typeof name !== 'string' || !/^\d{4}-\d{2}-\d{2}-[a-zA-Z0-9]{6}$/.test(name)) return false;
  const day = name.slice(0,10);
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === day;
}

function inspect(path, directory = false) {
  const stat = lstatSync(path, {throwIfNoEntry:false});
  if (stat && (stat.isSymbolicLink() || (directory ? !stat.isDirectory() :
      !stat.isFile() || stat.nlink !== 1))) throw unavailable();
  return stat;
}

function profile(dir) {
  if (typeof dir !== 'string' || !isAbsolute(dir) || dir.split(/[\\/]/).includes('..')) throw unavailable();
  const path = resolve(dir);
  const parts = [];
  for (let part = path; dirname(part) !== part; part = dirname(part)) parts.push(part);
  if (!parts.length) throw unavailable();
  for (const part of parts.reverse()) if (!inspect(part,true)) return false;
  return true;
}

function existing(dir) {
  const file = join(dir,database);
  const found = inspect(file);
  for (const suffix of journals) {
    if (inspect(file+suffix) && !found) throw unavailable();
  }
  return found;
}

function locate(dir, name) {
  if (!profile(dir)) {
    if (name === undefined) return;
    throw unavailable();
  }
  if (name === undefined) return existing(dir) ? join(dir,database) : undefined;
  if (!validName(name)) throw unavailable();
  const parent = join(dir,'backups');
  const folder = join(parent,name);
  if (!inspect(parent,true) || !inspect(folder,true) || !existing(folder)) throw unavailable();
  return join(folder,database);
}

export function backupFolder(dir, name) {
  if (!validName(name)) throw unavailable();
  return dirname(locate(dir,name));
}

function verified(file, key, {checkRecords=false}={}) {
  let db;
  try {
    db = new DatabaseSync(file,{readOnly:true});
    db.exec('PRAGMA trusted_schema=OFF; BEGIN');
    if (db.prepare('PRAGMA user_version').get().user_version !== 1 ||
        db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw invalid();
    const record = db.prepare('SELECT keyCheck FROM metadata WHERE id=1').get();
    const fields = new PrivateFields(file,key);
    if (fields.open('check',record.keyCheck) !== 1) throw invalid();
    if (checkRecords) readRecords(db,fields);
    return db;
  } catch {
    db?.close();
    throw invalid();
  }
}

export function validateKey(dir, key, name) {
  try {
    const file = locate(dir,name);
    if (!file) return false;
    verified(file,key).close();
    return true;
  } catch { throw invalid(); }
}

export function listBackups(dir) {
  const parent = join(dir,'backups');
  if (!profile(dir) || !inspect(parent,true)) return [];
  const entries = [];
  for (const name of readdirSync(parent)) {
    if (!validName(name)) continue;
    const folder = join(parent,name);
    try {
      const file = inspect(folder,true) && existing(folder);
      if (file) entries.push({name, modified:file.mtimeMs});
    } catch (error) {
      if (error.publicCode !== 'backup-unavailable') throw error;
    }
  }
  return entries.sort((a,b) => b.modified-a.modified || b.name.localeCompare(a.name)).map(e => e.name);
}

// Only these files can belong to our newly created staging directory.
function discard(folder) {
  if (!folder || !profile(folder)) return;
  for (const suffix of ['',...journals]) {
    const file = join(folder,database) + suffix;
    if (inspect(file)) unlinkSync(file);
  }
  rmdirSync(folder);
}

async function copyDatabase(source, destination) {
  // On Windows a pending node:sqlite backup step can sleep until the next
  // timer when the GUI is idle. Wake the loop only while a copy is active.
  const wake = process.platform === 'win32' ? setInterval(()=>{},25) : undefined;
  try { await backup(source,destination); }
  finally { clearInterval(wake); }
}

async function snapshot(source, folder, key, checks) {
  const file = join(folder,database);
  const db = verified(source,key);
  try { await copyDatabase(db,file); }
  finally { db.close(); }
  chmodSync(file,0o600);
  verified(file,key,checks).close();
  return file;
}

function readableCopy(dir, key, name) {
  try {
    verified(locate(dir,name),key,{checkRecords:true}).close();
    return true;
  } catch {
    // A partial copy or one from another profile cannot cover this day.
    return false;
  }
}

export async function createBackup(dir, key, {daily=false}={}) {
  let folder;
  try {
    const source = locate(dir);
    if (!source) throw unavailable();
    const parent = join(dir,'backups');
    if (!inspect(parent,true)) mkdirSync(parent,{mode:0o700});
    const prefix = new Date().toISOString().slice(0,10) + '-';
    if (daily) {
      const existing = listBackups(dir).find(name => name.startsWith(prefix) && readableCopy(dir,key,name));
      if (existing) return existing;
    }
    folder = mkdtempSync(join(parent,prefix));
    await snapshot(source,folder,key,{checkRecords:daily});
    return basename(folder);
  } catch (error) {
    discard(folder);
    if (error.publicCode === 'invalid-storage-key') throw invalid();
    throw unavailable();
  }
}

// Checking a copy must preserve its restart flags and schedule.
function readRecords(db, fields) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get() ||
      db.prepare('PRAGMA foreign_key_check').get()) throw invalid();
  const resume = [];
  for (const row of db.prepare('SELECT id,details FROM bots').iterate()) {
    const name='bot/'+row.id;
    const details=fields.open(name,row.details);
    if (Object.hasOwn(details,'resume')) resume.push({id:row.id,name,details});
  }
  for (const row of db.prepare('SELECT bot,details FROM reminders').iterate()) {
    fields.open('reminder/'+row.bot,row.details);
  }
  for (const row of db.prepare('SELECT bot,id,details,message FROM history').iterate()) {
    fields.open('history/'+row.bot,row.details);
    if (row.message !== null) fields.open('receipt/'+row.id,row.message);
  }
  return resume;
}

function prepareRestore(file, key) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    const fields = new PrivateFields(file,key);
    // A snapshot can predate an intentional stop. A restored registration
    // always requires a new explicit start, even if startup recovery is on.
    for (const {id,name,details} of readRecords(db,fields)) {
      delete details.resume;
      db.prepare('UPDATE bots SET details=? WHERE id=?').run(fields.seal(name,details),id);
    }
    // The restored history can predate a successful post. Keep the original
    // schedule for editing, but require a new date for any missed occurrence.
    if (db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete') throw invalid();
    return db.prepare('UPDATE reminders SET due=NULL,retryAt=NULL,revision=revision+1 ' +
      'WHERE due<=? OR retryAt IS NOT NULL').run(Date.now()).changes;
  } catch { throw invalid(); }
  finally { db.close(); }
}

export async function restoreBackup(dir, key, name) {
  let folder;
  try {
    if (!validName(name)) throw unavailable();
    const selected = locate(dir,name);
    folder = mkdtempSync(join(dir,'.restore-'));
    const file = await snapshot(selected,folder,key);
    const paused = prepareRestore(file,key);
    const previous = validateKey(dir,key) ? await createBackup(dir,key) : null;
    const current = locate(dir);
    if (Boolean(current) !== Boolean(previous)) throw unavailable();
    const staged = verified(file,key);
    try {
      // SQLite performs one write transaction and rolls it back on failure.
      // In particular, never rename a file over an existing WAL or SHM.
      if (current) await copyDatabase(staged,current);
    } finally { staged.close(); }
    if (!current) renameSync(file,join(dir,database));
    return {previous,paused};
  } catch (error) {
    if (error.publicCode === 'invalid-storage-key') throw invalid();
    if (error.publicCode === 'backup-unavailable') throw unavailable();
    throw problem('restore-failed');
  } finally { discard(folder); }
}
