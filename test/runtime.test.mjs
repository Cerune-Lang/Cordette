import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Runtime } from '../lib/runtime.mjs';

const minute = 60_000;
const due = Date.UTC(2024, 1, 28, 15);
const local = due / minute + 540;
const save = {
  op: 'save', bot: 1, title: 'Reading', content: 'Chapter one', channelId: '5',
  roleId: '8', time: '2024-02-29T00:00', days: 0, offset: 540,
};
const start = { op: 'start', bot: 1 };
const stop = { op: 'stop', bot: 1 };

async function fixture(t, persistent = false) {
  const dir = persistent && mkdtempSync(join(tmpdir(), 'cordette-test-'));
  // Each test supplies the scheduler's next answer in local minutes.
  const clock = { now: due - minute, answer: local };
  const next = t.mock.fn(() => clock.answer);
  const discover = t.mock.fn((token, guildId) => ({
    bot: { id: token === 'private-A' ? '101' : '102' },
    guild: { id: guildId },
    channels: [{ id: '5' }],
    roles: [{ id: '8', mentionable: true }, { id: '9', mentionable: false }],
  }));
  const send = t.mock.fn(() => ({ id: '701' }));
  const storageKey = randomBytes(32).toString('hex');
  const open = () => new Runtime({
    storageKey,
    filename: dir ? join(dir, 'test.sqlite') : ':memory:',
    transport: { discover, send }, credentials: key => 'private-' + key,
    now: () => clock.now, next,
  });
  const f = { runtime: open(), open, clock, discover, send, next };
  t.after(() => {
    f.runtime.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  await f.runtime.manage({ op: 'register', key: 'A', guildId: '11' });
  return f;
}

async function ready(t, changes = {}) {
  const f = await fixture(t);
  await f.runtime.manage({ ...save, ...changes });
  await f.runtime.manage(start);
  f.clock.now = due;
  f.clock.answer = null;
  return f;
}

test('reject invalid dates before scheduling and convert a leap day in JST to UTC once', async t => {
  const { runtime, clock, next } = await fixture(t);
  for (const changes of [
    { time: '2023-02-29T00:00' }, { time: '2024-02-30T12:00' }, { time: '2024-02-29T24:00' },
    { time: '2024-02-29T00:00Z' }, { time: '2100-01-01T00:00' }, { offset: 60 },
    { days: 1.5 }, { days: 128 }, { days: -1 },
  ]) {
    await assert.rejects(runtime.manage({ ...save, ...changes }), { publicCode: 'invalid-date' });
  }
  assert.equal(next.mock.callCount(), 0);
  const { reminders: [r] } = await runtime.manage(save);
  assert.deepEqual(next.mock.calls[0].arguments, [local - 1, local, 0]);
  assert.equal(r.due, due);
  assert.equal(r.start, local);
  clock.now = due;
  await assert.rejects(runtime.manage(save), { publicCode: 'past' });
  clock.answer = null;
  await assert.rejects(runtime.manage(save), { publicCode: 'past' });
  assert.equal(runtime.state().reminders.length, 1);
});

test('UTC reminders are due before five minutes of delay, then expire', async t => {
  const { runtime, clock, send, next } = await fixture(t);
  clock.answer = due / minute;
  const utc = { ...save, offset: 0, time: '2024-02-28T15:00' };
  await runtime.manage(utc);
  await runtime.manage(utc);
  assert.deepEqual(next.mock.calls[0].arguments, [due / minute - 1, due / minute, 0]);
  await runtime.manage(start);
  clock.answer = null;
  clock.now = due + 5 * minute - 1;
  await runtime.tick();
  clock.now++;
  await runtime.tick();
  assert.equal(send.mock.callCount(), 1);
  assert.deepEqual(runtime.state().history.map(h => h.status), ['expired', 'sent']);
});

test('reject unavailable destinations and inline mentions before scheduling', async t => {
  const { runtime, next } = await fixture(t);
  await assert.rejects(runtime.manage({ ...save, channelId: '99' }), { publicCode: 'invalid-channel' });
  await assert.rejects(runtime.manage({ ...save, roleId: '9' }), { publicCode: 'invalid-role' });
  for (const content of ['@everyone', '@here', '<@123>', '<@&123>', '<@!123>']) {
    await assert.rejects(runtime.manage({ ...save, content }), { publicCode: 'invalid-content' });
  }
  assert.equal(next.mock.callCount(), 0);
});

test('a stale edit or deletion cannot overwrite a newer revision', async t => {
  const { runtime } = await fixture(t);
  const { reminders: [{ id, revision }] } = await runtime.manage(save);
  const edit = { ...save, id, revision };
  await runtime.manage({ ...edit, title: 'Updated' });
  await assert.rejects(runtime.manage(edit), { publicCode: 'stale' });
  await assert.rejects(runtime.manage({ ...edit, op: 'delete' }), { publicCode: 'stale' });
  const [current] = runtime.state().reminders;
  assert.equal(current.title, 'Updated');
  assert.equal(current.revision, revision + 1);
  await runtime.manage({ op: 'delete', bot: 1, id, revision: current.revision });
  assert.deepEqual(runtime.state().reminders, []);
});

test('only active bots send, in due order, at most once per bot per tick', async t => {
  const { runtime, clock, send } = await fixture(t);
  await runtime.manage({ op: 'register', key: 'B', guildId: '12' });
  await runtime.manage(save);
  await runtime.manage({ ...save, content: 'Chapter two' });
  await runtime.manage({ ...save, bot: 2, content: 'Chapter three' });
  clock.now = due;
  clock.answer = null;
  await runtime.tick();
  assert.equal(send.mock.callCount(), 0);
  await runtime.manage(start);
  await runtime.manage({ ...start, bot: 2 });
  await runtime.tick();
  assert.deepEqual(send.mock.calls.map(({ arguments: [token, msg] }) =>
    [token, msg.guildId, msg.botId, msg.content]), [
    ['private-A', '11', '101', 'Chapter one'], ['private-B', '12', '102', 'Chapter three'],
  ]);
  await runtime.manage(stop);
  await runtime.tick();
  assert.equal(send.mock.callCount(), 2);
  await runtime.manage(start);
  await runtime.tick();
  await runtime.tick();
  assert.equal(send.mock.callCount(), 3);
  assert.equal(send.mock.calls[2].arguments[1].content, 'Chapter two');
  assert.deepEqual(runtime.state().history.map(h => h.status), ['sent', 'sent', 'sent']);
});

test('if a bot identity changes, stop delivery and require the original bot on restart', async t => {
  const { runtime, discover, send, clock } = await ready(t, { days: 127 });
  clock.answer = local + 1440;
  send.mock.mockImplementationOnce(() => {
    throw Object.assign(new Error('private-A'), { code: 'identity-changed' });
  });
  await runtime.tick();
  assert.equal(runtime.state().bots[0].active, false);
  assert.equal(runtime.state().history[0].reason, 'identity-changed');
  const catalog = discover.mock.calls[0].result;
  discover.mock.mockImplementationOnce(() => ({ ...catalog, bot: { id: '103' } }));
  await assert.rejects(runtime.manage(start), { publicCode: 'identity-changed' });
  clock.now += 1440 * minute;
  await runtime.tick();
  assert.equal(send.mock.callCount(), 1);
  assert.equal(runtime.state().bots[0].bot.id, '101');
});

test('shutdown waits for the receipt, blocks new starts and leaves the next bot untouched', async t => {
  const {runtime,send,clock} = await fixture(t);
  await runtime.manage({op:'register',key:'B',guildId:'12'});
  for (const bot of [1,2]) {
    await runtime.manage({...save,bot});
    await runtime.manage({...start,bot});
  }
  clock.now = due;
  clock.answer = null;
  const began = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  send.mock.mockImplementationOnce(() => {
    began.resolve();
    return receipt.promise;
  });
  const tick = runtime.tick();
  await began.promise;
  let finished = false;
  const drain = runtime.shutdown().then(() => { finished = true; });
  await assert.rejects(runtime.manage(start),{publicCode:'stopped'});
  assert.equal(finished,false);
  receipt.resolve({id:'901'});
  await Promise.all([tick,drain]);
  await runtime.tick();
  assert.equal(send.mock.callCount(),1);
  const state = runtime.state();
  assert.equal(state.bots.some(b => b.active || b.sending),false);
  assert.equal(state.history[0].status,'sent');
  assert.equal(state.history[0].message,'901');
  assert.equal(state.reminders.find(r => r.bot === 2).due,due);
});

test('a late start preserves the channels and roles from the restart', async t => {
  const { runtime, discover } = await fixture(t);
  const original = discover.mock.calls[0].result;
  const pending = Promise.withResolvers();
  discover.mock.mockImplementationOnce(() => pending.promise);
  const opening = runtime.manage(start);
  await runtime.manage(stop);
  const current = { ...original, channels: [{ id: '6' }], roles: [] };
  discover.mock.mockImplementationOnce(() => current);
  const restarted = await runtime.manage(start);
  assert.equal(restarted.bots[0].active, true);
  assert.deepEqual(restarted.bots[0].channels, current.channels);
  assert.deepEqual(restarted.bots[0].roles, current.roles);

  pending.resolve(original);
  assert.deepEqual((await opening).bots, restarted.bots);
  assert.deepEqual(runtime.state().bots, restarted.bots);
});

test('a late refresh leaves the next start in control until stop and removal', async t => {
  const { runtime, discover } = await fixture(t);
  const original = discover.mock.calls[0].result;
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  discover.mock.mockImplementationOnce(() => first.promise);
  const refresh = runtime.manage({ op: 'refresh', bot: 1 });
  const stopped = await runtime.manage(stop);
  discover.mock.mockImplementationOnce(() => second.promise);
  const opening = runtime.manage(start);
  first.resolve({ ...original, channels: [] });
  assert.deepEqual((await refresh).bots, stopped.bots);
  await assert.rejects(runtime.manage(start), { publicCode: 'busy' });
  const forget = { op: 'forget', bot: 1 };
  await assert.rejects(runtime.manage(forget), { publicCode: 'stop-before-removal' });

  await runtime.manage(stop);
  await runtime.manage(forget);
  const registered = await runtime.manage({ op: 'register', key: 'A', guildId: '11' });
  second.resolve({ ...original, roles: [] });
  assert.deepEqual((await opening).bots, registered.bots);
});

test('shutdown keeps the last confirmed destinations when a refresh completes late', async t => {
  const { runtime, discover } = await fixture(t);
  const before = runtime.state().bots;
  const pending = Promise.withResolvers();
  discover.mock.mockImplementationOnce(() => pending.promise);
  const refresh = runtime.manage({ op: 'refresh', bot: 1 });
  const drain = runtime.shutdown();
  pending.resolve({ ...discover.mock.calls[0].result, channels: [] });
  await Promise.all([refresh, drain]);
  assert.deepEqual(runtime.state().bots, before);
});

test('an earlier authentication failure stays in the history while the restarted bot runs', async t => {
  const { runtime, send } = await ready(t);
  const began = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  send.mock.mockImplementationOnce(() => {
    began.resolve();
    return receipt.promise;
  });
  const tick = runtime.tick();
  await began.promise;
  await runtime.manage(stop);
  await assert.rejects(runtime.manage({ op: 'forget', bot: 1 }), { publicCode: 'stop-before-removal' });
  await runtime.manage(start);
  receipt.reject(Object.assign(new Error('unauthorized'), { code: 'unauthorized' }));
  await tick;
  const { bots, history } = runtime.state();
  assert.equal(history[0].status, 'failed');
  assert.equal(history[0].reason, 'unauthorized');
  assert.equal(bots[0].active, true);
  assert.equal(bots[0].sending, false);
  await runtime.tick();
  assert.equal(send.mock.callCount(), 1);
});

test('a restart cannot reactivate the old schedule calculation', async t => {
  const {runtime,send,next} = await ready(t);
  const pending = Promise.withResolvers();
  next.mock.mockImplementationOnce(() => pending.promise);
  const tick = runtime.tick();
  await runtime.manage(stop);
  await runtime.manage(start);
  pending.resolve(null);
  await tick;
  assert.equal(send.mock.callCount(),0);
  assert.equal(runtime.state().reminders[0].due,due);
  await runtime.tick();
  assert.equal(send.mock.callCount(),1);
});

test('cancelling before POST keeps the reminder eligible with its original nonce', async t => {
  const {runtime,send} = await ready(t);
  const began = Promise.withResolvers();
  send.mock.mockImplementationOnce(async (_token,_message,signal) => {
    began.resolve();
    await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
    throw Object.assign(new Error('stopped'),{code:'stopped'});
  });
  const tick = runtime.tick();
  await began.promise;
  await runtime.manage(stop);
  await tick;
  assert.equal(runtime.state().history[0].status,'cancelled');
  await runtime.manage(start);
  await runtime.tick();
  assert.equal(send.mock.callCount(),2);
  assert.equal(send.mock.calls[0].arguments[1].nonce,send.mock.calls[1].arguments[1].nonce);
  assert.equal(runtime.state().history[0].status,'sent');
});

test('stop takes precedence over a pending start or schedule calculation', async t => {
  const { runtime, discover, send, next, clock } = await fixture(t);
  await runtime.manage(save);
  const check = Promise.withResolvers();
  discover.mock.mockImplementationOnce(() => check.promise);
  const opening = runtime.manage(start);
  await assert.rejects(runtime.manage(start), { publicCode: 'busy' });
  await runtime.manage(stop);
  check.resolve(discover.mock.calls[0].result);
  await opening;
  assert.equal(runtime.state().bots[0].active, false);
  assert.equal(discover.mock.callCount(), 2);
  await runtime.manage(start);
  clock.now = due;
  const pending = Promise.withResolvers();
  next.mock.mockImplementationOnce(() => pending.promise);
  const tick = runtime.tick();
  await runtime.manage(stop);
  pending.resolve(null);
  await tick;
  assert.equal(send.mock.callCount(), 0);
  assert.equal(runtime.state().reminders[0].due, due);
  assert.deepEqual(runtime.state().history, []);
});

test('retry only after a confirmed rate limit, using the same nonce for this occurrence', async t => {
  const { runtime, clock, send } = await ready(t, { days: 127 });
  clock.answer = local + 1440;
  send.mock.mockImplementationOnce(() => {
    throw Object.assign(new Error('slow down'), { code: 'rate-limited', retryAfterMs: 1250.5 });
  });
  await runtime.tick();
  const { reminders: [r], history: [first] } = runtime.state();
  assert.equal(first.status, 'waiting');
  assert.equal(r.due, due);
  assert.equal(r.retryAt, due + 1251);
  clock.now = due + 1250;
  await runtime.tick();
  assert.equal(send.mock.callCount(), 1);
  clock.now++;
  await runtime.tick();
  const [original, retry] = send.mock.calls.map(call => call.arguments[1]);
  assert.match(original.nonce, /^[a-f0-9]{24}$/);
  assert.deepEqual(retry, original);
  assert.equal(runtime.state().reminders[0].retryAt, null);
  clock.now = due + 1440 * minute;
  clock.answer = local + 2880;
  await runtime.tick();
  assert.notEqual(send.mock.calls[2].arguments[1].nonce, original.nonce);
  assert.deepEqual(runtime.state().history.map(h => h.status), ['sent', 'sent', 'waiting']);
});

test('an expired backlog never consumes an extra post after a rate limit', async t => {
  const { runtime, clock, send } = await fixture(t);
  await runtime.manage(save);
  clock.answer = local+1;
  const current = {...save,time:'2024-02-29T00:01'};
  await runtime.manage(current);
  await runtime.manage({...current,content:'Chapter two'});
  await runtime.manage(start);
  clock.answer = null;
  clock.now = due+5*minute;
  send.mock.mockImplementationOnce(() => {
    throw Object.assign(new Error('slow down'), {code:'rate-limited', retryAfterMs:1000});
  });
  await runtime.tick();
  assert.deepEqual(runtime.state().history.map(h=>h.status),['waiting','expired']);
  assert.equal(send.mock.callCount(),1);
  await runtime.tick();
  assert.equal(send.mock.calls[1].arguments[1].content,'Chapter two');
  clock.now += 1000;
  await runtime.tick();
  assert.equal(send.mock.calls[2].arguments[1].nonce,send.mock.calls[0].arguments[1].nonce);
});

test('other bots get a turn before one backlog uses up the delivery window', async t => {
  const {runtime,clock,next,send} = await fixture(t);
  await runtime.manage({op:'register',key:'B',guildId:'12'});
  for (let i=0;i<3;i++) await runtime.manage({...save,days:127});
  clock.answer = local+1440;
  await runtime.manage({...save,bot:2,time:'2024-03-01T00:00'});
  await runtime.manage(start);
  await runtime.manage({...start,bot:2});
  clock.now = due+(1440+5)*minute-2500;
  next.mock.mockImplementation((after,start,days) => {
    clock.now += 1000;
    return days ? start + (after < start+1440 ? 1440 : 2880) : null;
  });
  await runtime.tick();
  assert.equal(runtime.state().fault,null);
  assert.deepEqual(send.mock.calls.map(c=>c.arguments[1].botId),['102']);
  assert.equal(runtime.state().history.filter(h=>h.status==='sent').length,1);
});

test('a stale or non-advancing recovery calculation keeps the occurrence pending', async t => {
  const {runtime,clock,next,send} = await ready(t,{days:127});
  clock.now = due + 1450*minute;
  next.mock.mockImplementationOnce(() => {
    clock.now -= 10*minute;
    return local+2880;
  });
  await runtime.tick();
  assert.equal(runtime.state().reminders[0].due,due);
  clock.answer = local;
  await runtime.tick();
  assert.equal(runtime.state().fault,'worker-error');
  assert.deepEqual(runtime.state().history,[]);
  assert.equal(send.mock.callCount(),0);
});

test('an expired reminder advances from the delivery cutoff without replaying missed days', async t => {
  const { runtime, clock, next, send } = await ready(t, { days: 127 });
  clock.now += (10 * 1440 + 8) * minute;
  clock.answer = local + 11 * 1440;
  await runtime.tick();
  await runtime.tick();
  assert.deepEqual(next.mock.calls[1].arguments, [local + 10 * 1440 + 3, local, 127]);
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(runtime.state().history.map(h => h.status), ['expired']);
  assert.equal(runtime.state().reminders[0].due, due + 11 * 1440 * minute);
});

test('stop during recovery leaves the current date ready for the next start', async t => {
  const {runtime,clock,next,send} = await ready(t,{days:127});
  clock.now = due + 1440*minute;
  clock.answer = local + 1440;
  const pending = Promise.withResolvers();
  const began = Promise.withResolvers();
  next.mock.mockImplementationOnce(() => {
    began.resolve();
    return pending.promise;
  },2);
  const tick = runtime.tick();
  await began.promise;
  await runtime.manage(stop);
  pending.resolve(local + 2880);
  await tick;
  assert.equal(send.mock.callCount(),0);
  assert.equal(runtime.state().reminders[0].due,clock.now);
  assert.deepEqual(runtime.state().history.map(h => h.status),['expired']);
  clock.answer = local + 2880;
  await runtime.manage(start);
  await runtime.tick();
  assert.equal(send.mock.callCount(),1);
});

test('an uncertain result never triggers a retry, even with a retry delay', async t => {
  const { runtime, send, clock } = await ready(t);
  send.mock.mockImplementation(() => {
    throw Object.assign(new Error('private-A'), { code: 'timeout', uncertain: true, retryAfterMs: 100 });
  });
  await runtime.tick();
  clock.now += 1000;
  await runtime.tick();
  const { history: [attempt], reminders: [r] } = runtime.state();
  assert.equal(send.mock.callCount(), 1);
  assert.equal(attempt.status, 'uncertain');
  assert.equal(attempt.reason, 'timeout');
  assert.equal(r.retryAt, null);
  assert.equal(r.due, null);
  assert.doesNotMatch(JSON.stringify(runtime.state()), /private-A/);
});

test('a scheduling error leaves the reminder unclaimed until the worker recovers', async t => {
  const { runtime, next, send } = await ready(t);
  next.mock.mockImplementationOnce(() => { throw new Error('private-A'); });
  await runtime.tick();
  const state = runtime.state();
  assert.equal(state.fault, 'worker-error');
  assert.equal(state.bots[0].sending, false);
  assert.equal(state.reminders[0].due, due);
  assert.deepEqual(state.history, []);
  assert.equal(send.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(state), /private-A/);
  await runtime.tick();
  assert.equal(runtime.state().fault, null);
  assert.equal(send.mock.callCount(), 1);
});

test('discard private error details on discovery and delivery', async t => {
  const { runtime, discover, send } = await ready(t);
  const fail = token => { throw Object.assign(new Error(token), { code: token }); };
  discover.mock.mockImplementationOnce(fail);
  await assert.rejects(runtime.manage({ op: 'refresh', bot: 1 }), {
    message: 'discord-error', publicCode: 'discord-error',
  });
  send.mock.mockImplementationOnce(fail);
  await runtime.tick();
  const state = runtime.state();
  assert.equal(state.history[0].reason, 'discord-error');
  assert.equal(state.history[0].status, 'failed');
  assert.doesNotMatch(JSON.stringify(state), /private-A/);
});

test('reopen a real database after a committed send claim without replaying the message', async t => {
  const f = await fixture(t, true);
  const { runtime, send, clock } = f;
  await runtime.manage(save);
  await runtime.manage(start);
  clock.now = due;
  clock.answer = null;
  const posted = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  send.mock.mockImplementationOnce(() => {
    posted.resolve();
    return receipt.promise;
  });
  const tick = runtime.tick();
  await posted.promise;
  assert.equal(runtime.state().history[0].status, 'sending');
  await runtime.tick();
  const { id, revision } = runtime.state().reminders[0];
  await assert.rejects(runtime.manage({ op: 'delete', bot: 1, id, revision }), { publicCode: 'busy' });
  assert.equal(send.mock.callCount(), 1);

  // Simulate losing the database connection before the receipt can be recorded.
  runtime.close();
  receipt.resolve({ id: '701' });
  await tick;
  f.runtime = f.open();
  const { bots, reminders, history } = f.runtime.state();
  assert.equal(bots[0].active, false);
  assert.equal(reminders[0].due, null);
  assert.equal(history[0].status, 'uncertain');
  assert.equal(history[0].reason, 'interrupted');
  await f.runtime.manage(start);
  await f.runtime.tick();
  assert.equal(send.mock.callCount(), 1);
  assert.equal(f.runtime.state().history.length, 1);
});
