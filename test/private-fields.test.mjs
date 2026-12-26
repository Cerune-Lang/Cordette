import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PrivateFields } from '../lib/private-fields.mjs';
import { Runtime } from '../lib/runtime.mjs';

test('persistent fields require a key and authenticate the record before decoding', () => {
  for (const bad of [undefined, '', '00', 'g'.repeat(64)]) {
    assert.throws(() => new PrivateFields('data.sqlite', bad), /Invalid storage key/);
  }
  const fields = new PrivateFields('data.sqlite',randomBytes(32).toString('hex'));
  const record = fields.seal('bot/1',{value:'fixture'});
  assert.notDeepEqual(record, fields.seal('bot/1',{value:'fixture'}));
  assert.throws(() => fields.open('bot/2', record));
  assert.throws(() => fields.open('reminder/1',record));
  record[record.length-1] ^= 1;
  assert.throws(() => fields.open('bot/1', record));
});

test('SQLite and its journal keep plaintext out, including after a real send claim and reopen',async t => {
  const dir = mkdtempSync(join(tmpdir(),'cordette-storage-'));
  const filename = join(dir,'test.sqlite');
  const storageKey = randomBytes(32).toString('hex');
  const catalog = {
    bot:{name:'Mock bot name',id:'mockbot1'},guild:{name:'Mock guild name',id:'12345678901'},
    channels:[{name:'Mock channel name',id:'mockchannel1'}],roles:[{name:'Mock role name',id:'mockrole1',mentionable:true}]
  };
  const sent = 'mockreceipt1';
  const now = Date.parse('2035-01-01T00:00Z');
  let clock = now;
  const options = {
    filename, storageKey, now:()=>clock, credentials:()=>'fixture-secret',
    next:(after,start)=> start > after ? start : null,
    transport:{discover:async()=>catalog,send:async()=>({id:sent})}
  };
  let runtime = new Runtime(options);
  t.after(() => {
    runtime?.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const check = () => {
    const labels = [storageKey,'fixture-secret','FICTIONAL_BOT',sent,'Mock title','Mock content',
      ...[catalog.bot,catalog.guild,...catalog.channels,...catalog.roles].flatMap(o=>[o.name,o.id])];
    for (const file of readdirSync(dir)) {
      const bytes = readFileSync(join(dir,file));
      for (const label of labels) assert.equal(bytes.includes(Buffer.from(label)),false);
    }
  };
  await runtime.manage({op:'register',key:'FICTIONAL_BOT',guildId:catalog.guild.id});
  await runtime.manage({op:'save',bot:1,title:'Mock title',content:'Mock content',time:'2035-01-01T00:01',
    days:0,offset:0,channelId:'mockchannel1',roleId:'mockrole1'});
  await runtime.manage({op:'start',bot:1});
  clock += 60_000;
  await runtime.tick();
  assert.equal(runtime.state().history[0].message,sent);
  check();
  runtime.close();
  runtime = undefined;
  check();
  assert.throws(()=>new Runtime({...options,storageKey:randomBytes(32).toString('hex')}));
  runtime = new Runtime(options);
  const state = runtime.state();
  assert.equal(state.reminders[0].content,'Mock content');
  assert.equal(state.history[0].message,sent);
  assert.equal(state.bots[0].guild.id,catalog.guild.id);
  assert.equal(state.bots[0].active,false);
  await runtime.manage({op:'forget',bot:1});
  assert.equal(runtime.state().history.length,0);
});
