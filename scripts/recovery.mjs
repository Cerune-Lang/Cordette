// Run with the extracted kit's Node. All data belongs to this disposable home.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

let stage = 'arguments';

async function verify(root, home) {
  stage = 'edition isolation';
  const env = { HOME:home, USERPROFILE:home, TEMP:home, TMP:home, TMPDIR:home, PATH:'' };
  for (const name of ['SystemRoot','WINDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  // Set both fixtures before installed() can consult either name.
  Object.assign(process.env, env, {
    CORDETTE_TOKEN_FIXTURE:'daily-sample', CORDETTE_RC_TOKEN_FIXTURE:'preview-sample',
    CORDETTE_STORAGE_KEY:randomBytes(32).toString('hex'),
    CORDETTE_RC_STORAGE_KEY:randomBytes(32).toString('hex')
  });
  const load = name => import(pathToFileURL(join(root,'lib',name + '.mjs')).href);
  const { build, edition, installed } = await load('edition');
  const revision = 'a'.repeat(40);
  const daily = edition({revision,version:'0.1.0'});
  const rc = edition({revision,version:'0.1.0-rc.1'});
  assert.equal(daily.folder,'.cordette');
  assert.equal(rc.folder,'.cordette-rc');
  assert.equal(daily.prefix,'CORDETTE_');
  assert.equal(rc.prefix,'CORDETTE_RC_');
  const preview = build.label.includes('-rc.');
  const selected = preview ? rc : daily;
  assert.equal(build.prefix,selected.prefix);
  const {dir,setting} = installed();
  assert.equal(dir,join(home,selected.folder));
  const storageKey = setting('STORAGE_KEY');
  assert.equal(storageKey,process.env[selected.prefix + 'STORAGE_KEY']);
  mkdirSync(dir,{mode:0o700});

  stage = 'fictional reminder';
  const { Runtime } = await load('runtime');
  const transport = {
    async discover(token, guildId) {
      assert.equal(token,preview ? 'preview-sample' : 'daily-sample');
      return {bot:{id:'2'},guild:{id:guildId},channels:[{id:'3'}],roles:[]};
    }
  };
  const now = () => Date.UTC(2035,0,1);
  const filename = 'reminders.sqlite';
  const runtime = new Runtime({filename:join(dir,filename), storageKey, now, transport,
    credentials:key => setting('TOKEN_' + key)});
  let saved;
  try {
    await runtime.manage({op:'register',key:'FIXTURE',guildId:'1'});
    await runtime.manage({op:'save',bot:1,title:'Sample appointment',content:'Fictional reminder body',
      channelId:'3',time:'2035-01-01T08:00',offset:0,days:127});
    saved = await runtime.manage({op:'start',bot:1});
    assert.equal(saved.bots[0].active,true);
    assert.equal(saved.reminders[0].due,Date.UTC(2035,0,1,8));

    // Include uncheckpointed changes. Pass neither the storage key nor a bot token.
    stage = 'online backup';
    execFileSync(process.execPath,['backup.mjs'],{
      cwd:root, env, windowsHide:true, timeout:30000, stdio:'ignore'
    });
  } finally { runtime.close(); }

  stage = 'backup contents';
  const backups = join(dir,'backups');
  const folders = readdirSync(backups);
  assert.equal(folders.length,1);
  const folder = join(backups,folders[0]);
  const copy = join(folder,filename);
  const bytes = readFileSync(copy);
  assert.ok(bytes.subarray(0,16).equals(Buffer.from('SQLite format 3\0')));
  for (const value of [saved.reminders[0].title,saved.reminders[0].content,storageKey,Buffer.from(storageKey,'hex')]) {
    assert.ok(!bytes.includes(value));
  }

  stage = 'restore into a separate profile';
  const restored = join(mkdtempSync(join(home,'rollback-')),filename);
  copyFileSync(copy,restored);
  const open = key => new Runtime({filename:restored,storageKey:key,now});
  assert.throws(() => open(randomBytes(32).toString('hex')).close());
  const previous = open(storageKey);
  try {
    assert.deepEqual(previous.state(),{...saved,bots:[{...saved.bots[0],active:false}]});
  } finally { previous.close(); }

  stage = 'future database version';
  const newer = new DatabaseSync(restored);
  try { newer.exec('PRAGMA user_version = 2'); }
  finally { newer.close(); }
  const before = readFileSync(restored);
  assert.throws(() => open(storageKey).close(),/Unsupported reminder database version/);
  assert.ok(before.equals(readFileSync(restored)));
  assert.ok(bytes.equals(readFileSync(copy)));
}

try {
  assert.ok(process.argv.length === 3 && process.argv[2]);
  const home = mkdtempSync(join(tmpdir(),'cordette-recovery-'));
  try { await verify(resolve(process.argv[2]),home); }
  finally { rmSync(home,{recursive:true,force:true,maxRetries:3}); }
  console.log('Cordette recovery check passed.');
} catch {
  console.error('Cordette recovery check failed at ' + stage + '.');
  process.exitCode = 1;
}
