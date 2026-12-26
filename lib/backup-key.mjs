// Portable recovery is opt-in. This file wraps only the SQLite storage key.
import { randomBytes, scrypt } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PrivateFields } from './private-fields.mjs';
import { backupFolder, validateKey } from './recovery.mjs';
import { problem } from './schedule.mjs';

const derive = promisify(scrypt);
// Version 1 fixes the KDF parameters and the exact record length. PrivateFields
// adds a 12-byte IV and 16-byte tag to the JSON string (64 hex digits + quotes).
const header = Buffer.from('CDK\x01', 'ascii');
const saltBytes = 16;
const sealedAt = header.length + saltBytes;
const recordBytes = sealedAt + 12 + 16 + 66;
const validKey = key => typeof key === 'string' && /^[0-9a-fA-F]{64}$/.test(key);
const failed = () => problem('backup-key-failed');

export function validPassphrase(value) {
  return typeof value === 'string' && Buffer.byteLength(value) <= 1024 && value.isWellFormed() &&
    !/[\0\r\n]/.test(value) && value.trim().length > 0 && [...value].length >= 12;
}

function inputs(dir, name, passphrase, edition) {
  if ((edition !== 'rc' && edition !== 'stable') || !validPassphrase(passphrase)) throw failed();
  const folder = backupFolder(dir, name);
  return { file: join(folder, 'key.bin'), purpose: 'backup-key/v1/' + edition + '/' + name };
}

async function wrappingKey(passphrase, salt) {
  const password = Buffer.from(passphrase, 'utf8');
  let key;
  try {
    key = await derive(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
    return new PrivateFields('key.bin', key.toString('hex'));
  } finally {
    password.fill(0);
    key?.fill(0);
  }
}

function regular(stat, size) {
  return stat.isFile() && stat.nlink === 1n && stat.size === BigInt(size);
}

// Only backups with a recovery key are useful on the locked screen.
// readBackupKey authenticates it when the user selects one.
export function hasBackupKey(dir,name) {
  try {
    return regular(lstatSync(join(backupFolder(dir,name),'key.bin'),{bigint:true}),recordBytes);
  } catch { return false; }
}

function checkOpen(file, fd, size) {
  const entry = lstatSync(file, { bigint: true });
  const opened = fstatSync(fd, { bigint: true });
  if (!regular(entry, size) || !regular(opened, size) ||
      entry.dev !== opened.dev || entry.ino !== opened.ino) throw failed();
}

export async function saveBackupKey(dir, name, key, passphrase, edition) {
  try {
    const { file, purpose } = inputs(dir, name, passphrase, edition);
    if (!validKey(key) || lstatSync(file, { throwIfNoEntry: false })) throw failed();
    const salt = randomBytes(saltBytes);
    const fields = await wrappingKey(passphrase, salt);
    const record = Buffer.concat([header, salt, fields.seal(purpose, key)]);
    // Recheck the directory chain and the selected snapshot after async scrypt.
    if (record.length !== recordBytes || !validateKey(dir, key, name)) throw failed();
    const fd = openSync(file, 'wx', 0o600);
    try {
      checkOpen(file, fd, 0);
      writeFileSync(fd, record);
      fsyncSync(fd);
      checkOpen(file, fd, recordBytes);
    } finally { closeSync(fd); }
  } catch { throw failed(); }
}

export async function readBackupKey(dir, name, passphrase, edition) {
  try {
    const { file, purpose } = inputs(dir, name, passphrase, edition);
    if (!regular(lstatSync(file, { bigint: true }), recordBytes)) throw failed();
    // Bound reads even if the file changes between the directory lookup and open.
    const record = Buffer.alloc(recordBytes + 1);
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      checkOpen(file, fd, recordBytes);
      if (readSync(fd, record, 0, record.length, 0) !== recordBytes) throw failed();
    } finally { closeSync(fd); }
    if (!record.subarray(0, header.length).equals(header)) throw failed();
    const fields = await wrappingKey(passphrase, record.subarray(header.length, sealedAt));
    const key = fields.open(purpose, record.subarray(sealedAt, recordBytes));
    if (!validKey(key) || !validateKey(dir, key, name)) throw failed();
    return key;
  } catch { throw failed(); }
}
