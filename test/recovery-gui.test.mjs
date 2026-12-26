import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { PrivateFields } from '../lib/private-fields.mjs';
import { createBackup, listBackups, restoreBackup, validateKey } from '../lib/recovery.mjs';
import { Runtime } from '../lib/runtime.mjs';

const invalid = {publicCode:'invalid-storage-key'};
const unavailable = {publicCode:'backup-unavailable'};
const newKey = () => randomBytes(32).toString('hex');
const file = dir => join(dir,'reminders.sqlite');
const snapshot = (dir,name) => file(join(dir,'backups',name));
function sql(filename, work) {
  const db = new DatabaseSync(filename);
  try { return work(db); }
  finally { db.close(); }
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'cordette-recovery-test-'));
  const key = newKey();
  const now = Math.floor(Date.now()/60000)*60000;
  const send = t.mock.fn(() => ({id:'fixture-receipt'}));
  const open = (filename=file(dir)) => new Runtime({
    filename, storageKey:key, credentials:()=>'fixture-only', now:()=>now,
    next:()=>null, transport:{send, discover:() => ({
      bot:{id:'2',name:'Test bot'}, guild:{id:'3',name:'Test guild'}, channels:[{id:'4'}], roles:[]
    })}
  });
  t.after(() => rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return {dir,key,now,open,send};
}

async function populated(t) {
  const f = fixture(t);
  const {dir,key,now,open} = f;
  const app = open();
  try {
    await app.manage({op:'register',key:'TEST',guildId:'3'});
    // Include a just-due post, a future post, and an outstanding retry.
    sql(file(dir),db => {
      const fields = new PrivateFields(file(dir),key);
      for (const [title,due,retry] of [
        ['Just due',now,null],['Future',now+86400000,null],['Retry',now,now+600000]
      ]) {
        const details = fields.seal('reminder/1',{title,content:'Fictional body',channelId:'4',roleId:''});
        db.prepare('INSERT INTO reminders(bot,details,start,days,offset,due,retryAt,nonce,revision) ' +
          'VALUES (1,?,?,0,0,?,?,?,1)').run(details,due/60000,due,retry,randomBytes(12).toString('hex'));
      }
    });
  } finally { app.close(); }
  return f;
}

test('key validation checks the selected database in read-only mode, without recovery', async t => {
  const {dir,key,open} = fixture(t);
  assert.equal(validateKey(dir,key),false);
  assert.deepEqual(listBackups(dir),[]);
  await assert.rejects(createBackup(dir,key),unavailable);
  assert.deepEqual(readdirSync(dir),[]);
  open().close();
  const db = file(dir);
  sql(db,c => c.exec("INSERT INTO history VALUES (1,1,1,X'01',1,1,'sending',NULL,NULL)"));
  const before = readFileSync(db);
  assert.equal(validateKey(dir,key),true);
  for (const bad of [newKey(),null,'invalid']) assert.throws(()=>validateKey(dir,bad),invalid);
  assert.ok(before.equals(readFileSync(db)));
  sql(db,c => {
    assert.equal(c.prepare('SELECT status FROM history').get().status,'sending');
    c.exec('PRAGMA user_version=2');
  });
  assert.throws(()=>validateKey(dir,key),invalid);
  sql(db,c => c.exec('PRAGMA user_version=1; DELETE FROM metadata'));
  assert.throws(()=>validateKey(dir,key),invalid);
  writeFileSync(db,'not a database');
  assert.throws(()=>validateKey(dir,key),invalid);
});

test('online backup includes WAL records, restore preserves the newer copy and stops replay', async t => {
  const {dir,key,now,open,send} = await populated(t);
  const app = open();
  let name;
  try {
    await app.manage({op:'start',bot:1});
    assert.ok(existsSync(file(dir)+'-wal'));
    name = await createBackup(dir,key);
    assert.match(name,/^\d{4}-\d{2}-\d{2}-[a-zA-Z0-9]{6}$/);
    await app.tick();
    assert.equal(send.mock.callCount(),1);
    assert.equal(app.state().history[0].message,'fixture-receipt');
  } finally { app.close(); }
  const bytes = readFileSync(snapshot(dir,name));
  for (const item of ['Test bot','Fictional body',key,'fixture-only']) assert.ok(!bytes.includes(item));
  assert.equal(validateKey(dir,key,name),true);
  assert.throws(()=>validateKey(dir,newKey(),name),invalid);
  const {previous,paused} = await restoreBackup(dir,key,name);
  assert.equal(paused,2);
  assert.notEqual(previous,name);
  assert.deepEqual(listBackups(dir).sort(),[name,previous].sort());
  assert.ok(bytes.equals(readFileSync(snapshot(dir,name))));
  const newer = open(snapshot(dir,previous));
  try { assert.equal(newer.state().history[0].message,'fixture-receipt'); }
  finally { newer.close(); }
  const restored = open();
  try {
    const {bots,history,reminders} = restored.state();
    assert.equal(bots[0].active,false);
    assert.deepEqual(history,[]);
    const rows = reminders.sort((a,b)=>a.id-b.id);
    assert.deepEqual(rows.map(r=>[r.due,r.retryAt,r.revision]),
      [[null,null,2],[now+86400000,null,1],[null,null,2]]);
    await restored.manage({op:'start',bot:1});
    await restored.tick();
    assert.equal(send.mock.callCount(),1);
  } finally { restored.close(); }
});

test('a CLI backup can restore into an empty profile, but never over orphan journals', async t => {
  const {dir,key} = await populated(t);
  const fresh = join(dir,'new-profile');
  const name = '2025-11-30-AbC123';
  mkdirSync(join(fresh,'backups',name),{recursive:true});
  copyFileSync(file(dir),snapshot(fresh,name));
  assert.deepEqual(listBackups(fresh),[name]);
  assert.equal(validateKey(fresh,key,name),true);
  for (const suffix of ['-wal','-shm','-journal']) {
    const orphan = file(fresh)+suffix;
    writeFileSync(orphan,'fixture');
    await assert.rejects(restoreBackup(fresh,key,name),invalid);
    assert.equal(readFileSync(orphan,'utf8'),'fixture');
    assert.ok(!existsSync(file(fresh)));
    unlinkSync(orphan);
  }
  assert.deepEqual(await restoreBackup(fresh,key,name),{previous:null,paused:2});
  assert.equal(validateKey(fresh,key),true);
});

test('the wrong key and a damaged encrypted record leave the current database intact', async t => {
  const {dir,key} = await populated(t);
  const name = await createBackup(dir,key);
  const before = readFileSync(file(dir));
  await assert.rejects(createBackup(dir,newKey()),invalid);
  await assert.rejects(restoreBackup(dir,newKey(),name),invalid);
  sql(snapshot(dir,name),db => db.exec("UPDATE reminders SET details=X'01' WHERE id=1"));
  await assert.rejects(restoreBackup(dir,key,name),invalid);
  assert.deepEqual(listBackups(dir),[name]);
  assert.ok(before.equals(readFileSync(file(dir))));
  assert.ok(!readdirSync(dir).some(name => name.startsWith('.restore-')));
});

test('a failed SQLite destination transaction keeps current data and the safety copy', async t => {
  const {dir,key} = await populated(t);
  const name = await createBackup(dir,key);
  // SQLite rejects a page-size change when restoring into an existing WAL database.
  sql(snapshot(dir,name),db => {
    const size = db.prepare('PRAGMA page_size').get().page_size === 4096 ? 8192 : 4096;
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA page_size='+size+'; VACUUM');
    assert.equal(db.prepare('PRAGMA page_size').get().page_size,size);
  });
  sql(file(dir),db => db.exec('DELETE FROM reminders WHERE id=1'));
  await assert.rejects(restoreBackup(dir,key,name),{publicCode:'restore-failed'});
  const other = listBackups(dir).filter(n => n!==name);
  assert.equal(other.length,1);
  for (const dbFile of [file(dir),snapshot(dir,other[0])]) {
    sql(dbFile,db => assert.equal(db.prepare('SELECT count(*) AS n FROM reminders').get().n,2));
  }
  assert.equal(validateKey(dir,key),true);
});

test('accept only direct backup children and regular unlinked SQLite files', async t => {
  const {dir,key} = await populated(t);
  const parent = join(dir,'backups');
  const name = await createBackup(dir,key);
  const linked = '2026-04-30-abcdef';
  symlinkSync(join(parent,name),join(parent,linked),'junction');
  for (const bad of [undefined,null,{},'..',name+'/..',name+'\\..','../'+name,
    name+':other',name+'\n','2026-02-30-abcdef',join(parent,name),linked]) {
    await assert.rejects(restoreBackup(dir,key,bad),unavailable);
  }
  const alias = join(parent,'2026-05-01-abcdef');
  mkdirSync(alias);
  linkSync(file(dir),file(alias));
  assert.deepEqual(listBackups(dir),[name]);
  assert.throws(()=>validateKey(dir,key),invalid);
  unlinkSync(file(alias));
  linkSync(file(dir),file(alias)+'-wal');
  await assert.rejects(restoreBackup(dir,key,basename(alias)),unavailable);
  unlinkSync(file(alias)+'-wal');
  const nested = join(dir,'other');
  mkdirSync(nested);
  symlinkSync(parent,join(nested,'backups'),'junction');
  assert.throws(()=>listBackups(nested),unavailable);
  await assert.rejects(restoreBackup(nested,key,name),unavailable);
  const linkedRoot = join(dir,'linked');
  symlinkSync(nested,linkedRoot,'junction');
  assert.throws(()=>validateKey(linkedRoot,key),invalid);
  assert.equal(validateKey(dir,key),true);
});
