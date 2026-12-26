import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readBackupKey, saveBackupKey } from '../lib/backup-key.mjs';
import { createBackup } from '../lib/recovery.mjs';
import { Runtime } from '../lib/runtime.mjs';

const phrase = '🌙'.repeat(12);
const keyFile = (dir, name) => join(dir, 'backups', name, 'key.bin');
const makeKey = () => randomBytes(32).toString('hex');

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cordette-portable-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const key = makeKey();
  new Runtime({ filename: join(dir, 'reminders.sqlite'), storageKey: key }).close();
  const name = await createBackup(dir, key);
  return { dir, key, name, file: keyFile(dir, name) };
}

function rejected(task) {
  return assert.rejects(task, error => {
    assert.equal(error.publicCode, 'backup-key-failed');
    assert.equal(error.message, 'backup-key-failed');
    assert.equal(error.cause, undefined);
    assert.deepEqual({ ...error }, { publicCode: 'backup-key-failed' });
    return true;
  });
}

test('opt-in encrypted key travels with the backup to a fresh profile', async t => {
  const { dir, key, name, file } = await fixture(t);
  assert.ok(!existsSync(file));
  await saveBackupKey(dir, name, key, phrase, 'rc');
  const record = readFileSync(file);
  assert.ok(!record.includes(key) && !record.includes(Buffer.from(key, 'hex')) && !record.includes(phrase));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  await rejected(saveBackupKey(dir, name, key, phrase, 'rc'));
  assert.ok(record.equals(readFileSync(file)));

  const fresh = join(dir, 'fresh');
  mkdirSync(join(fresh, 'backups', name), { recursive: true });
  for (const part of ['reminders.sqlite', 'key.bin']) {
    copyFileSync(join(dir, 'backups', name, part), join(fresh, 'backups', name, part));
  }
  assert.ok(await readBackupKey(fresh, name, phrase, 'rc') === key);
  await rejected(readBackupKey(fresh, name, phrase + '!', 'rc'));
  await rejected(readBackupKey(fresh, name, phrase, 'stable'));

  const other = await createBackup(dir, key);
  await saveBackupKey(dir, other, key, phrase, 'rc');
  const next = readFileSync(keyFile(dir, other));
  assert.ok(!record.subarray(4, 20).equals(next.subarray(4, 20)));
  copyFileSync(file, keyFile(dir, other));
  await rejected(readBackupKey(dir, other, phrase, 'rc'));
});

test('storage key must match the selected snapshot and each record must be intact', async t => {
  const { dir, key, name, file } = await fixture(t);
  await rejected(saveBackupKey(dir, name, makeKey(), phrase, 'stable'));
  assert.ok(!existsSync(file));
  await saveBackupKey(dir, name, key, phrase, 'stable');
  assert.ok(await readBackupKey(dir, name, phrase, 'stable') === key);
  const record = readFileSync(file);
  for (const index of [3, 4, record.length - 1]) {
    const changed = Buffer.from(record);
    changed[index] ^= 1;
    writeFileSync(file, changed);
    await rejected(readBackupKey(dir, name, phrase, 'stable'));
  }
  for (const bytes of [record.subarray(1), Buffer.concat([record, Buffer.alloc(1)])]) {
    writeFileSync(file, bytes);
    await rejected(readBackupKey(dir, name, phrase, 'stable'));
  }
});

test('invalid keys, passphrases and destinations leave the backup untouched', async t => {
  const { dir, key, name, file } = await fixture(t);
  for (const bad of ['', null, ' '.repeat(12), '🌙'.repeat(11), '🌙'.repeat(257), phrase + '\n',
    phrase + '\r', phrase + '\0', phrase + '\ud800']) {
    await rejected(saveBackupKey(dir, name, key, bad, 'rc'));
  }
  for (const bad of [null, key.slice(1), key + '0', 'g'.repeat(64)]) {
    await rejected(saveBackupKey(dir, name, bad, phrase, 'rc'));
  }
  await rejected(saveBackupKey(dir, name, key, phrase, 'dev'));
  for (const bad of [undefined, '..', '../' + name, name + '\\..', name + ':stream']) {
    await rejected(saveBackupKey(dir, bad, key, phrase, 'rc'));
    await rejected(readBackupKey(dir, bad, phrase, 'rc'));
  }
  assert.ok(!existsSync(file));
});

test('reject linked directories and linked key files on read and write', async t => {
  const { dir, key, name, file } = await fixture(t);
  const sibling = '2024-01-03-abcdef';
  symlinkSync(join(dir, 'backups', name), join(dir, 'backups', sibling), 'junction');
  await rejected(saveBackupKey(dir, sibling, key, phrase, 'rc'));
  assert.ok(!existsSync(file));
  await saveBackupKey(dir, name, key, phrase, 'rc');
  await rejected(readBackupKey(dir, sibling, phrase, 'rc'));
  const alias = join(dir, 'linked');
  linkSync(file, alias);
  await rejected(readBackupKey(dir, name, phrase, 'rc'));
  await rejected(saveBackupKey(dir, name, key, phrase, 'rc'));
  unlinkSync(file);
  symlinkSync(join(dir, 'backups'), file, 'junction');
  await rejected(readBackupKey(dir, name, phrase, 'rc'));
  await rejected(saveBackupKey(dir, name, key, phrase, 'rc'));
});
