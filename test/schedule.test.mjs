import test from 'node:test';
import { ChildProcess } from 'node:child_process';
import assert from 'node:assert/strict';
import { nextMinute, localMinute } from '../lib/schedule.mjs';
import { Demo, seed } from '../lib/demo.mjs';
import { Runtime } from '../lib/runtime.mjs';

// A short-lived scheduler may finish before the parent can write to the pipe.
// Make the race deterministic by rejecting even an empty write after exit.
test('a scheduler with no stdin payload only closes its input', async t => {
  const spawn = ChildProcess.prototype.spawn;
  let closed = false;
  t.mock.method(ChildProcess.prototype, 'spawn', function (...args) {
    const result = spawn.apply(this, args);
    const input = this.stdin;
    const end = input.end;
    t.mock.method(input, 'end', function (data) {
      closed = true;
      if (data !== undefined) this.emit('error', new Error('pipe already closed'));
      return end.call(this);
    });
    return result;
  });
  assert.equal(await nextMinute(60,60,1),5820);
  assert.equal(closed,true);
});

test('published compiler computes the next weekday and the end of a one-shot', async () => {
  const after = localMinute('2030-05-08T15:00');
  const start = localMinute('2030-05-08T15:00');
  assert.equal(await nextMinute(after,start,0),null);
  assert.equal(await nextMinute(after,start,127),localMinute('2030-05-09T15:00'));
  assert.equal(await nextMinute(after,start,1),localMinute('2030-05-13T15:00'));
});

test('demo dispatches once and advances the daily reminder using Cerune', async t => {
  let now=Date.parse('2030-05-08T05:58:00Z');
  const runtime=new Runtime({
    filename:':memory:', demo:true, credentials:key=>key, transport:new Demo(), now:()=>now
  });
  t.after(()=>runtime.close());
  await seed(runtime);
  now+=120000;
  await Promise.all([runtime.tick(),runtime.tick()]);
  const snapshot=runtime.state();
  assert.equal(snapshot.history.length,1);
  assert.equal(snapshot.history[0].status,'demo');
  assert.equal(snapshot.reminders.find(r=>r.id===snapshot.history[0].reminder).due,now+86400000);
  await assert.rejects(runtime.manage({op:'forget',bot:1}), {publicCode:'stop-before-removal'});
  await runtime.manage({op:'stop',bot:1});
  const kept=await runtime.manage({op:'forget',bot:1});
  assert.equal(kept.history.length,0);
  assert.deepEqual(kept.bots.map(b=>b.id),[2]);
  assert.deepEqual(kept.reminders.map(r=>r.bot),[2]);
});

test('finish the last local occurrence even when delivery crosses into 2100', async t => {
  const last = '2099-12-31T23:59';
  const previous = '2099-12-30T23:59';
  for (const [offset, days, delay, start = last] of [
    [0, 0, 60_000], [540, 127, 299_999], [0, 0, 300_000],
    [540, 127, 360_000], [0, 127, 360_000], [540, 127, 60_000, previous],
  ]) {
    await t.test(`offset ${offset}, mask ${days}, delay ${delay} ms`, async t => {
      const due = (localMinute(last) - offset) * 60_000;
      let now = (localMinute(start) - offset - 1) * 60_000;
      const runtime = new Runtime({
        filename: ':memory:', demo: true, credentials: key => key,
        transport: new Demo(), now: () => now,
      });
      t.after(() => runtime.close());
      await runtime.manage({ op: 'register', key: 'MINT', guildId: '1' });
      await runtime.manage({
        op: 'save', bot: 1, title: 'Last', content: 'Test', channelId: '1',
        roleId: '', time: start, days, offset,
      });
      await runtime.manage({ op: 'start', bot: 1 });
      now = due + delay;
      await runtime.tick();
      await runtime.tick();
      const { fault, reminders, history } = runtime.state();
      assert.equal(fault, null);
      assert.equal(reminders[0].due, null);
      const expected = [[due, delay < 300_000 ? 'demo' : 'expired']];
      if (start === previous) expected.push([due - 86_400_000, 'expired']);
      assert.deepEqual(history.map(r => [r.due, r.status]), expected);
    });
  }
});
