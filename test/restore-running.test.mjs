import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Connections } from '../lib/connections.mjs';
import { restoreBackup } from '../lib/recovery.mjs';

const token = 'fictional-token';
const slot = 'token-B101';
const bot = {id:'101',name:'Mint'};
const guilds = ['11','12','13'].map(id => ({id,name:'Server '+id}));
const catalog = (_,id) => ({
  bot,guild:guilds.find(g => g.id===id),channels:[{id:'31',name:'General'}],roles:[]
});
const failure = (code,extra) => Object.assign(new Error(token),{code,...extra});
const active = state => state.bots.filter(b => b.active).map(b => b.id);
const due = Date.UTC(2030,0,1,12);
const reminder = {title:'Private',content:'Sample post',time:'2030-01-01T12:00',offset:0,days:0,channelId:'31'};

function profile(t,enabled=false) {
  t.mock.timers.enable({apis:['Date'],now:due-60000});
  const dir = mkdtempSync(join(tmpdir(),'cordette-resume-'));
  const values = new Map();
  const vault = {
    get:t.mock.fn(async key => values.get(key)),
    put:t.mock.fn(async (key,value) => { values.set(key,value); }),
    delete:async key => values.delete(key),
    prompt:t.mock.fn(async () => token)
  };
  const discord = {
    account:async () => ({bot,guilds}),
    inspect:catalog,
    discover:t.mock.fn(catalog),
    send:t.mock.fn(async () => ({id:'999'}))
  };
  const notices = t.mock.fn();
  const open = restoreBots => new Connections({dir,edition:'rc',vault,discord,restoreBots,onNotice:notices});
  const f = {
    dir,values,vault,discord,notices,manager:open(enabled),
    act:(op,bot=1,options={}) => f.manager.manage({op,bot,...options}),
    async register(count=1) {
      await f.act('unlock');
      for (const {id:guildId} of guilds.slice(0,count)) {
        const {draft} = await f.act(guildId==='11' ? 'connect' : 'check');
        await f.act('inspect',1,{draft,guildId});
        await f.act('attach',1,{draft,guildId});
      }
    },
    crash() {
      f.manager.close();
      f.manager=open(true);
    },
    async restart(restoreBots=true) {
      await f.manager.shutdown();
      f.manager.close();
      f.manager=open(restoreBots);
    }
  };
  t.after(async () => {
    await f.manager.shutdown();
    f.manager.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return f;
}

test('startup reads only an existing opted-in profile and never prompts or creates a key', async t => {
  const f = profile(t,true);
  assert.equal((await f.manager.resume()).locked,true);
  assert.equal(f.vault.get.mock.callCount(),0);
  assert.deepEqual(readdirSync(f.dir),[]);
  assert.equal(await f.manager.autoBackup(),false);
  await assert.rejects(f.manager.setRestoreBots(true),{publicCode:'invalid-storage-key'});
  await f.register();
  await f.act('start');
  await f.restart(false);
  const reads = f.vault.get.mock.callCount();
  assert.equal((await f.manager.resume()).locked,true);
  assert.equal(f.vault.get.mock.callCount(),reads);
  await f.restart();
  const key = f.values.get('storage');
  f.values.delete('storage');
  assert.equal((await f.manager.resume()).reason,'invalid-storage-key');
  assert.equal(f.values.has('storage'),false);
  f.values.set('storage','0'.repeat(64));
  assert.equal((await f.manager.resume()).reason,'invalid-storage-key');
  f.vault.get.mock.mockImplementationOnce(async () => { throw failure('network'); });
  assert.equal((await f.manager.resume()).reason,'vault-unavailable');
  assert.equal(f.vault.put.mock.callCount(),2);
  assert.equal(f.vault.prompt.mock.callCount(),1);
  f.values.set('storage',key);
  assert.deepEqual(active(await f.act('unlock')),[]);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
});

test('only enabled running registrations resume with fresh permissions, including after refresh', async t => {
  const f = profile(t);
  await f.register(3);
  await f.act('start',1);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]); // Older records have no resume flag.
  await f.manager.setRestoreBots(false);
  await f.act('start',1);
  await f.act('start',2);
  await f.manager.setRestoreBots(true);
  await f.act('refresh',1);
  await f.act('stop',2);
  await f.act('refresh',2);
  await f.restart();
  f.discord.discover.mock.resetCalls();
  const channels = [{id:'32',name:'New'}];
  f.discord.discover.mock.mockImplementationOnce((...args) => ({...catalog(...args),channels}));
  const state = await f.manager.resume();
  assert.deepEqual(active(state),[1]);
  assert.deepEqual(state.bots[0].channels,channels);
  assert.equal(JSON.stringify(state).includes(f.values.get('storage')),false);
  assert.doesNotMatch(JSON.stringify(state),/fictional-token|token-B101|resume/);
  assert.deepEqual(active(await f.manager.resume()),[1]);
  assert.equal(f.discord.discover.mock.callCount(),1);
  assert.equal(f.vault.prompt.mock.callCount(),1);
  await f.manager.setRestoreBots(false);
  assert.deepEqual(active(f.manager.state()),[1]);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
});

test('manual unlock clears old flags after a reset and replacement never restarts a revoked bot', async t => {
  const f = profile(t,true);
  await f.register();
  await f.act('start');
  await f.restart(false);
  await f.act('unlock');
  await f.manager.setRestoreBots(true);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
  await f.act('start');
  await f.act('stop');
  await f.act('revoke');
  await f.act('replace');
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
  await f.act('forget');
  await f.restart();
  assert.deepEqual((await f.manager.resume()).bots,[]);
});

test('failed identity and permission checks leave only verified connections active', async t => {
  const f = profile(t,true);
  await f.register(3);
  for (const id of [1,2,3]) await f.act('start',id);
  await f.restart();
  f.discord.discover.mock.resetCalls();
  f.discord.discover.mock.mockImplementationOnce((...args) => ({...catalog(...args),bot:{id:'201'}}));
  f.discord.discover.mock.mockImplementationOnce(() => { throw failure('forbidden'); },1);
  const state = await f.manager.resume();
  assert.deepEqual(active(state),[3]);
  assert.equal(state.bots[0].bot.id,'101');
  assert.deepEqual(f.notices.mock.calls.map(c => c.arguments),[['attention']]);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[3]);
  await f.restart();
  f.values.delete(slot);
  const revoked = await f.manager.resume();
  assert.deepEqual(active(revoked),[]);
  assert.equal(revoked.bots[2].needsToken,true);
  await f.restart();
  f.values.set(slot,token);
  assert.deepEqual(active(await f.manager.resume()),[]);
});

test('stop cancels in-flight and queued restarts while other operations remain guarded', async t => {
  const f = profile(t,true);
  await f.register(2);
  await f.act('start',1);
  await f.act('start',2);
  await f.restart();
  const began = Promise.withResolvers();
  const result = Promise.withResolvers();
  f.discord.discover.mock.mockImplementationOnce(() => {
    began.resolve();
    return result.promise;
  });
  const startup = f.manager.resume();
  await began.promise;
  const statuses=()=>f.manager.state().bots.map(bot=>bot.resuming);
  assert.deepEqual(statuses(),['checking','queued']);
  await assert.rejects(f.manager.setRestoreBots(false),{publicCode:'busy'});
  assert.equal(await f.manager.autoBackup(),false);
  await f.act('stop',1);
  assert.deepEqual(statuses(),[undefined,'queued']);
  await f.act('stop',2);
  assert.deepEqual(statuses(),[undefined,undefined]);
  result.resolve(catalog(token,'11'));
  assert.deepEqual(active(await startup),[]);
  assert.deepEqual(statuses(),[undefined,undefined]);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
});

test('a background snapshot can run while active and restored copies always start stopped', async t => {
  const f = profile(t,true);
  await f.register();
  await f.act('start');
  const backup = f.manager.autoBackup();
  assert.equal(await f.manager.autoBackup(),false);
  await assert.rejects(f.act('restore'),{publicCode:'busy'});
  assert.equal(await backup,true);
  const {names:[name]} = await f.act('backups');
  assert.deepEqual(active(f.manager.state()),[1]);
  assert.equal(f.vault.prompt.mock.callCount(),1);
  await f.act('stop');
  assert.deepEqual(active(await f.act('restore',1,{name})),[]);
  await f.restart();
  assert.deepEqual(active(await f.manager.resume()),[]);
  await f.restart();
  assert.deepEqual(await f.act('backups'),{names:[]});
  await restoreBackup(f.dir,f.values.get('storage'),name);
  assert.deepEqual(active(await f.manager.resume()),[]);
});

test('resume a daily reminder inside the current window without replaying an old retry', async t => {
  const f = profile(t,true);
  const today = due + 86400000;
  await f.register();
  await f.act('save',1,{...reminder,days:127});
  await f.act('start');
  t.mock.timers.setTime(due);
  f.discord.send.mock.mockImplementationOnce(() => {
    throw failure('rate-limited',{retryAfterMs:2000});
  });
  await f.manager.tick();
  await f.restart();
  t.mock.timers.setTime(today + 5*60000 - 1);
  await f.manager.resume();
  await f.manager.tick();
  await f.restart();
  await f.manager.resume();
  await f.manager.tick();
  const {history,reminders:[r]} = f.manager.state();
  assert.deepEqual(history.map(h => [h.due,h.status]), [
    [today,'sent'],[due,'expired'],[due,'waiting']
  ]);
  assert.equal(r.due,today + 86400000);
  assert.equal(r.retryAt,null);
  assert.equal(f.discord.send.mock.callCount(),2);
  assert.notEqual(f.discord.send.mock.calls[0].arguments[1].nonce,f.discord.send.mock.calls[1].arguments[1].nonce);
});

test('resuming at the five-minute cutoff skips the current weekly occurrence in Japan', async t => {
  const f = profile(t,true);
  const week = 7*86400000;
  const midnight = Date.UTC(2030,0,1,15); // Wednesday 00:00 in Japan, Tuesday in UTC
  await f.register();
  await f.act('save',1,{...reminder,time:'2030-01-02T00:00',offset:540,days:4});
  await f.act('start');
  await f.restart();
  t.mock.timers.setTime(midnight + week + 5*60000);
  await f.manager.resume();
  await f.manager.tick();
  await f.manager.tick();
  const {history,reminders:[r]} = f.manager.state();
  assert.deepEqual(history.map(h => [h.due,h.status]),[[midnight,'expired']]);
  assert.equal(r.due,midnight + 2*week);
  assert.equal(f.discord.send.mock.callCount(),0);
});

test('resume rechecks delivery order and posts once per pass after advancing an old date', async t => {
  const f = profile(t,true);
  const today = due + 86400000;
  await f.register();
  await f.act('save',1,{...reminder,days:127});
  await f.act('save',1,{...reminder,time:'2030-01-02T11:59',content:'Earlier'});
  await f.act('start');
  await f.restart();
  t.mock.timers.setTime(today);
  await f.manager.resume();
  await f.manager.tick();
  assert.deepEqual(f.discord.send.mock.calls.map(c => c.arguments[1].content),['Earlier']);
  await f.manager.tick();
  assert.deepEqual(f.manager.state().history.map(h => [h.due,h.status]), [
    [today,'sent'],[today-60000,'sent'],[due,'expired']
  ]);
});

test('resume clears an expired backlog before the oldest current reminder times out', async t => {
  const f = profile(t,true);
  const today = due + 86400000;
  await f.register();
  await f.act('save',1,{...reminder,days:127});
  await f.act('save',1,{...reminder,time:'2030-01-01T12:01'});
  await f.act('save',1,{...reminder,time:'2030-01-02T11:59',content:'Earlier'});
  await f.act('start');
  await f.restart();
  t.mock.timers.setTime(today + 4*60000 - 1);
  await f.manager.resume();
  await f.manager.tick();
  assert.deepEqual(f.discord.send.mock.calls.map(c => c.arguments[1].content),['Earlier']);
  t.mock.timers.tick(5000);
  await f.manager.tick();
  await f.restart();
  await f.manager.resume();
  await f.manager.tick();
  assert.deepEqual(f.manager.state().history.map(h => [h.due,h.status]), [
    [today,'sent'],[today-60000,'sent'],[due+60000,'expired'],[due,'expired']
  ]);
  assert.equal(f.discord.send.mock.callCount(),2);
  assert.equal(f.manager.state().reminders.find(r=>r.days===127).due,today+86400000);
});

test('uncertain posts are never replayed and notifications contain only new result categories', async t => {
  const f = profile(t,true);
  await f.register();
  for (let i=0;i<3;i++) await f.act('save',1,reminder);
  await f.act('start');
  await f.restart();
  await f.manager.resume();
  t.mock.timers.tick(60000);
  f.discord.send.mock.mockImplementationOnce(() => {
    throw failure('network',{uncertain:true,retryAfterMs:100});
  });
  f.notices.mock.mockImplementationOnce(async () => { throw failure('network'); });
  await f.manager.tick();
  await f.restart();
  await f.manager.resume();
  await f.manager.tick();
  t.mock.timers.tick(5*60000);
  await f.manager.tick();
  await f.restart();
  const state = await f.manager.resume();
  await f.manager.tick();
  assert.deepEqual(state.history.map(h => h.status),['expired','sent','uncertain']);
  assert.deepEqual(f.notices.mock.calls.map(c => c.arguments),[['attention'],['sent']]);
  assert.equal(f.discord.send.mock.callCount(),2);
  assert.notEqual(f.discord.send.mock.calls[0].arguments[1].nonce,f.discord.send.mock.calls[1].arguments[1].nonce);
});

test('waking after the delivery window during vault lookup leaves the post expired', async t => {
  const f = profile(t,true);
  await f.register();
  await f.act('save',1,reminder);
  await f.act('start');
  t.mock.timers.tick(60000);
  const reading = Promise.withResolvers();
  const lookup = Promise.withResolvers();
  f.vault.get.mock.mockImplementationOnce(() => {
    reading.resolve();
    return lookup.promise;
  });
  const tick = f.manager.tick();
  await reading.promise;
  t.mock.timers.tick(5*60000);
  lookup.resolve(token);
  await tick;
  await f.restart();
  const state = await f.manager.resume();
  await f.manager.tick();
  assert.equal(state.history[0].status,'expired');
  assert.equal(f.discord.send.mock.callCount(),0);
});

test('a crash after POST prompts one review and resumes the bot without resending', async t => {
  const f = profile(t,true);
  await f.register();
  await f.act('save',1,reminder);
  await f.act('start');
  t.mock.timers.tick(60000);
  const posted = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  f.discord.send.mock.mockImplementationOnce(() => {
    posted.resolve();
    return receipt.promise;
  });
  const tick = f.manager.tick();
  await posted.promise;
  f.crash();
  receipt.resolve({id:'999'});
  await tick;
  for (let i=0;i<2;i++) {
    const state = await f.manager.resume();
    assert.deepEqual(active(state),[1]);
    assert.equal(state.history[0].status,'uncertain');
    assert.equal(state.history[0].reason,'interrupted');
    await f.manager.tick();
    await f.restart();
  }
  assert.equal(f.discord.send.mock.callCount(),1);
  assert.deepEqual(f.notices.mock.calls.map(c => c.arguments),[['attention']]);
});

test('an authentication failure during shutdown clears the saved run', async t => {
  const f = profile(t,true);
  await f.register();
  await f.act('save',1,reminder);
  await f.act('start');
  t.mock.timers.tick(60000);
  const posted = Promise.withResolvers();
  const result = Promise.withResolvers();
  f.discord.send.mock.mockImplementationOnce(() => {
    posted.resolve();
    return result.promise;
  });
  const tick = f.manager.tick();
  await posted.promise;
  const closing = f.manager.shutdown();
  assert.equal(await f.manager.autoBackup(),false);
  await assert.rejects(f.manager.setRestoreBots(true),{publicCode:'stopped'});
  result.reject(failure('unauthorized'));
  await Promise.all([closing,tick]);
  await f.restart();
  const state = await f.manager.resume();
  assert.deepEqual(active(state),[]);
  assert.equal(state.history[0].reason,'unauthorized');
  assert.deepEqual(f.notices.mock.calls.map(c => c.arguments),[['attention']]);
});
