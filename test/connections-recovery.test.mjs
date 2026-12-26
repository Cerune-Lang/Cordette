import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Connections } from '../lib/connections.mjs';

const phrase = 'sample-only-backup-phrase';
const token = 'fictional-discord-credential';
const dbFile = dir => join(dir,'reminders.sqlite');
const folder = (dir,name) => join(dir,'backups',name);
const randomKey = () => randomBytes(32).toString('hex');

function profile(t) {
  const dir = mkdtempSync(join(tmpdir(),'cordette-connections-test-'));
  const saved = new Map();
  const answers = new Map([['new-token',token],['passphrase',phrase],['confirm',phrase]]);
  const privateValues = new Set([token,phrase]);
  const vault = {
    get: async name => saved.get(name),
    put: async (name,value) => { privateValues.add(value); saved.set(name,value); },
    delete: async name => saved.delete(name),
    prompt: async name => {
      assert.ok(answers.has(name),'unexpected credential request');
      const value = answers.get(name);
      privateValues.add(value);
      return value;
    }
  };
  const bot = {id:'12',name:'Sample bot'};
  const guild = {id:'23',name:'Sample server'};
  const catalog = {bot,guild,channels:[{id:'34',name:'Sample channel'}],roles:[]};
  const discord = {
    account: async () => ({bot,guilds:[guild]}),
    inspect: async () => ({...catalog,deniedChannels:[]}),
    discover: async () => catalog
  };
  let manager;
  const safe = value => {
    const serialized = JSON.stringify(value);
    for (const secret of privateValues) {
      assert.ok(!serialized.includes(secret),'unexpected secret in public response');
    }
    return value;
  };
  async function stop() {
    await manager.shutdown();
    manager.close();
  }
  function start() { manager = new Connections({dir,edition:'rc',vault,discord}); }
  start();
  t.after(async () => {
    await stop();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return {dir,saved,answers,privateValues,
    state: () => safe(manager.state()),
    restart: async () => { await stop(); start(); },
    async act(op,options={}) {
      try { return safe(await manager.manage({op,...options})); }
      catch (error) {
        safe({message:error.message,code:error.publicCode});
        throw error;
      }
    }
  };
}

async function connect(p) {
  const {draft} = await p.act('connect');
  const request = {draft,guildId:'23'};
  await p.act('inspect',request);
  const state = await p.act('attach',request);
  assert.equal(state.bots.length,1);
  assert.equal(state.bots[0].active,false);
  return state.bots[0].id;
}

test('first unlock creates one key; a restart and the correct imported key recover the same bot',async t => {
  const p = profile(t);
  assert.equal(p.state().locked,true);
  assert.equal(p.state().existing,false);
  assert.equal((await p.act('unlock')).locked,false);
  const key = p.saved.get('storage');
  assert.ok(/^[a-f0-9]{64}$/.test(key));
  await connect(p);
  await p.restart();
  assert.equal((await p.act('unlock')).bots[0].bot.name,'Sample bot');
  assert.ok(p.saved.get('storage')===key);
  await p.restart();
  p.saved.delete('storage');
  const before = readFileSync(dbFile(p.dir));
  await assert.rejects(p.act('unlock'),{publicCode:'invalid-storage-key'});
  p.answers.set('storage',randomKey());
  await assert.rejects(p.act('import-key'),{publicCode:'invalid-storage-key'});
  assert.equal(p.saved.has('storage'),false);
  assert.equal(p.state().locked,true);
  assert.deepEqual(p.state().bots,[]);
  assert.ok(before.equals(readFileSync(dbFile(p.dir))));
  p.answers.set('storage',key);
  const state = await p.act('import-key');
  assert.equal(state.locked,false);
  assert.equal(state.bots[0].guild.id,'23');
  assert.ok(p.saved.get('storage')===key);
});

test('a passphrase-protected backup can restore after restart and transfer without bot credentials',async t => {
  const p = profile(t);
  await p.act('unlock');
  const bot = await connect(p);
  await p.act('start',{bot});
  await assert.rejects(p.act('backup'),{publicCode:'stop-before-removal'});
  await p.act('stop',{bot});
  p.answers.set('confirm','another sample phrase');
  await assert.rejects(p.act('backup'),{publicCode:'passphrase-mismatch'});
  assert.deepEqual(await p.act('backups'),{names:[]});
  p.answers.set('confirm',phrase);
  const {saved:name} = await p.act('backup');
  assert.deepEqual(await p.act('backups'),{names:[name]});
  const vaultKey = p.saved.get('storage');
  const original = folder(p.dir,name);
  const target = profile(t);
  target.privateValues.add(vaultKey);
  const moved = folder(target.dir,name);
  mkdirSync(moved,{recursive:true});
  for (const file of ['reminders.sqlite','key.bin']) {
    const bytes = readFileSync(join(original,file));
    for (const secret of [vaultKey,phrase,token]) assert.ok(!bytes.includes(secret));
    copyFileSync(join(original,file),join(moved,file));
  }

  await p.act('forget',{bot});
  await p.restart();
  assert.equal((await p.act('unlock')).bots.length,0);
  const local = await p.act('restore',{name});
  assert.equal(local.bots[0].bot.id,'12');
  assert.ok(local.restored.previous && local.restored.previous!==name);
  assert.equal(local.bots[0].active,false);
  const rollback = await p.act('restore',{name:local.restored.previous});
  assert.equal(rollback.bots.length,0);

  assert.deepEqual(await target.act('backups'),{names:[name]});
  await assert.rejects(target.act('unlock'),{publicCode:'invalid-storage-key'});
  target.answers.set('passphrase','incorrect sample phrase');
  await assert.rejects(target.act('recover-key',{name}),{publicCode:'backup-key-failed'});
  assert.equal(target.saved.size,0);
  assert.ok(!existsSync(dbFile(target.dir)));
  target.answers.set('passphrase',phrase);
  const recovered = await target.act('recover-key',{name});
  assert.equal(recovered.locked,false);
  assert.equal(recovered.bots.length,0);
  assert.deepEqual([...target.saved.keys()],['storage']);
  assert.ok(target.saved.get('storage')===vaultKey);
  const transferred = await target.act('restore',{name});
  assert.equal(transferred.bots[0].guild.id,'23');
  assert.equal(transferred.bots[0].active,false);
  await assert.rejects(target.act('start',{bot}),{publicCode:'token-unavailable'});
  assert.equal(target.state().bots[0].needsToken,true);
  await target.restart();
  assert.equal((await target.act('unlock')).bots[0].active,false);
});

test('invalid selections and damaged backup data cannot replace an open profile',async t => {
  const p = profile(t);
  await p.act('unlock');
  await connect(p);
  const {saved:name} = await p.act('backup');
  const db = dbFile(folder(p.dir,name));
  writeFileSync(db,'corrupt fixture');
  await assert.rejects(p.act('restore',{name:'../'+name}),{publicCode:'backup-unavailable'});
  await assert.rejects(p.act('restore',{name}),{publicCode:'invalid-storage-key'});
  assert.equal(p.state().locked,false);
  assert.equal(p.state().bots[0].guild.id,'23');
  await p.restart();
  p.saved.delete('storage');
  await assert.rejects(p.act('recover-key',{name}),{publicCode:'backup-key-failed'});
  assert.equal(p.saved.has('storage'),false);
  assert.equal(p.state().locked,true);
});
