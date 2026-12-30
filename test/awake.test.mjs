// 「它还没开始」（docs/module-api.md 第 10 节）：收下了、那个会话却没开始的，过一会儿在送达状态里说出来；它一开始就不说了。
import assert from 'node:assert/strict';
import test from 'node:test';
import { START_WITHIN_MS, createAwake } from '../plugin/lib/awake.mjs';
import { FILE } from './support/env.mjs';
import { draft, enqueue, handout, post } from './support/queue.mjs';
import { handClock, rowsOf, send, startable } from './support/start.mjs';

const WAIT = START_WITHIN_MS;
const one = { id: 'f1', letter: 'l1', to: 's1', threads: ['t1'] };
function watched() {
  const clock = handClock();
  const heard = [];
  return Object.assign(createAwake({ ...clock, changed: (id) => heard.push(id) }), { clock, heard });
}

test('收下以后 8 秒没动静才算没开始；一开始就不算了，之后不再看它', () => {
  const awake = watched();
  awake.turn('s1', null);
  awake.called(one);
  awake.clock.tick(WAIT * 3); // 等回答的这一阵不算
  assert.equal(awake.asleep(one), false);
  awake.taken(one);
  awake.clock.tick(WAIT - 1);
  assert.equal(awake.asleep(one), false);
  assert.deepEqual(awake.heard, []);
  awake.clock.tick(1);
  assert.equal(awake.asleep(one), true);
  assert.deepEqual(awake.heard, ['f1']);
  awake.turn('s1', 'a');
  assert.equal(awake.asleep(one), false);
  assert.deepEqual(awake.heard, ['f1', 'f1']);
  awake.turn('s1', null);
  awake.clock.tick(WAIT * 3);
  assert.equal(awake.asleep(one), false);
  assert.equal(awake.heard.length, 2);
  assert.equal(awake.clock.waiting, 0);
});

// 开了一轮、听到收下，哪个先到都不一定：两种先后都不说。
for (const [name, steps] of [
  ['先听到收下，再看到它开了一轮', ['taken', 'opened']],
  ['先看到它开了一轮，再听到收下', ['opened', 'taken']],
  ['开了一轮、做完了，才听到收下', ['opened', 'closed', 'taken']],
]) {
  test(`${name}：都不算没开始`, () => {
    const awake = watched();
    awake.turn('s1', null);
    awake.called(one);
    const run = { taken: () => awake.taken(one), opened: () => awake.turn('s1', 'a'), closed: () => awake.turn('s1', null) };
    for (const step of steps) {
      run[step]();
      awake.clock.tick(5);
    }
    awake.turn('s1', null);
    awake.clock.tick(WAIT * 3);
    assert.equal(awake.asleep(one), false);
    assert.deepEqual(awake.heard, []);
  });
}

test('正忙时叫：这一轮跑多久都不算；做完 8 秒还没开下一轮才算', () => {
  const awake = watched();
  awake.turn('s1', 'a');
  awake.called(one);
  awake.taken(one);
  awake.turn('s1', 'a'); // 同一轮又说一遍，不是新的一轮
  awake.clock.tick(WAIT * 10);
  assert.equal(awake.asleep(one), false);
  awake.turn('s1', null);
  awake.clock.tick(WAIT - 1);
  assert.equal(awake.asleep(one), false);
  awake.clock.tick(1);
  assert.equal(awake.asleep(one), true);
});

test('会话不在名单里、名单没听到、以前就叫过的，一律不说', () => {
  const awake = watched();
  const other = { ...one, to: 's2' };
  awake.called(other);
  awake.taken(other);
  awake.turn('s1', null);
  awake.taken(one); // 没说过头一次叫：上一次叫是模块重启以前的事
  awake.clock.tick(WAIT * 2);
  assert.equal(awake.asleep(other), false);
  assert.equal(awake.asleep(one), false);
  awake.called(one);
  awake.taken(one);
  awake.clock.tick(WAIT);
  assert.equal(awake.asleep(one), true);
  awake.turn('s1', undefined);
  assert.equal(awake.asleep(one), false);
  awake.turn('s1', null); // 又在名单里了：照它没在跑重新数
  assert.equal(awake.asleep(one), false);
  awake.clock.tick(WAIT);
  assert.equal(awake.asleep(one), true);
});

test('拿着编号来了的、一定没收的不再看；看着的封数有上限', () => {
  const awake = watched();
  awake.turn('s1', null);
  const two = { ...one, letter: 'l2', threads: ['t2', 't3'] };
  for (const each of [one, two]) {
    awake.called(each);
    awake.taken(each);
  }
  awake.clock.tick(WAIT);
  awake.came('f1', 't3', 's2'); // 不是收信的会话
  awake.came('f2', 't3', 's1'); // 不是这份文件
  assert.deepEqual([one, two].map(awake.asleep), [true, true]);
  awake.came('f1', 't3', 's1');
  assert.deepEqual([one, two].map(awake.asleep), [true, false]);
  awake.over(one);
  assert.equal(awake.asleep(one), false);
  for (let n = 0; n < 400; n += 1) {
    awake.called({ ...one, letter: `m${n}` });
    awake.taken({ ...one, letter: `m${n}` });
  }
  assert.ok(awake.clock.waiting <= 200);
  awake.close();
  assert.equal(awake.clock.waiting, 0);
});

/** 接着真的批注、假的平台。`heard()`：这一阵为送达状态推了几次事件。 */
async function rig(t, more = {}) {
  const clock = handClock();
  const env = await startable(t, { ...more, clock });
  let pushed = 0;
  const { publish } = env.buffer;
  env.buffer.publish = (id, event) => {
    if (event.type === 'deliveries') pushed += 1;
    return publish.call(env.buffer, id, event);
  };
  const asleep = async () => Object.entries(await rowsOf(env)).filter(([, row]) => row.asleep).map(([thread]) => thread);
  const heard = () => {
    const now = pushed;
    pushed = 0;
    return now;
  };
  /** 推事件要先看一眼盘：等到推了为止。 */
  const push = async () => {
    for (let left = 200; pushed === 0 && left > 0; left -= 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return heard();
  };
  return { env, clock, asleep, heard, push };
}

test('升级以前就开着的会话收下、不动：过 8 秒最近那一行带上记号，推一次事件；人说了话它一开始，记号没了，又推一次', async (t) => {
  const { env, clock, asleep, heard, push } = await rig(t);
  env.mock.turn('s1', null);
  env.world.old.add('s1');
  const a = await draft(env, 'e3');
  assert.equal((await send(env, a)).status, 200);
  assert.equal(env.world.rounds.length, 0);
  assert.deepEqual(await asleep(), []);
  heard();
  clock.tick(WAIT);
  assert.equal(await push(), 1);
  assert.deepEqual(await asleep(), [a.id]);
  env.world.begin('s1');
  assert.equal(await push(), 1);
  assert.deepEqual(await asleep(), []);
});

test('平常的会话收下就开始：不带记号', async (t) => {
  const { env, clock, asleep, heard } = await rig(t);
  env.mock.turn('s1', null);
  const a = await draft(env, 'e3');
  await send(env, a);
  assert.equal(env.world.rounds.length, 1);
  heard();
  env.world.end('s1');
  clock.tick(WAIT * 2);
  assert.deepEqual(await asleep(), []);
  assert.equal(heard(), 0);
});

test('几条一封：每条都带；它拿着其中一条的编号来，整封都不带了；关掉的不带', async (t) => {
  const { env, clock, asleep } = await rig(t);
  env.mock.turn('s1', null);
  env.world.old.add('s1');
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  assert.equal((await enqueue(env, [a.id, b.id, c.id])).status, 200);
  assert.equal((await handout(env)).status, 200);
  assert.equal(env.world.calls.length, 1);
  clock.tick(WAIT);
  assert.deepEqual((await asleep()).sort(), [a.id, b.id, c.id].sort());
  assert.equal((await post(env, 'comments/resolve', { thread: c.id, resolved: true, session: 's1' })).status, 200);
  assert.deepEqual((await asleep()).sort(), [a.id, b.id].sort());
  await env.call('threads', { file: FILE, thread: `${a.id}#1` }, 's1');
  assert.deepEqual(await asleep(), []);
});

test('说不准以后又问到真答案：那一刻才算收下；重启以后不说', async (t) => {
  const { env, clock, asleep } = await rig(t, { answers: (n) => (n === 1 ? 'mute' : 'ok') });
  env.mock.turn('s1', null);
  env.world.old.add('s1');
  const a = await draft(env, 'e3');
  assert.equal((await send(env, a)).status, 503);
  clock.tick(WAIT * 2);
  assert.deepEqual(await asleep(), []);
  assert.equal((await send(env, a)).status, 200);
  assert.deepEqual(await asleep(), []);
  clock.tick(WAIT);
  assert.deepEqual(await asleep(), [a.id]);
  const next = await env.restart();
  next.mock.turn('s1', null);
  clock.tick(WAIT * 2);
  assert.equal((await rowsOf(next))[a.id].asleep, undefined);
});
