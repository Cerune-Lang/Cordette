import { backup, DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { basename, join } from 'node:path';
import { build, installed } from './lib/edition.mjs';

const { dir } = installed();
process.umask(0o077);
try {
  const db = new DatabaseSync(join(dir,'reminders.sqlite'), { readOnly:true });
  try {
    const parent = join(dir,'backups');
    mkdirSync(parent,{recursive:true,mode:0o700});
    const folder = mkdtempSync(join(parent,new Date().toISOString().slice(0,10) + '-'));
    const file = join(folder,'reminders.sqlite');
    await backup(db,file);
    const copy = new DatabaseSync(file,{readOnly:true});
    try {
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error();
    } finally { copy.close(); }
    console.log('Backup ready:', join(build.folder,'backups',basename(folder),'reminders.sqlite'));
  } finally { db.close(); }
} catch {
  console.error('Backup failed. Check the existing data and free space before updating.');
  process.exitCode = 1;
}
