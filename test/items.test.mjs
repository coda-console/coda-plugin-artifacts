// 条目（线程的一轮交办，plugin/lib/items.mjs）：编号、状态机的纯函数，交出时开一轮（批注存储），视图看到的线程形状不变。
// 写入归属、回报结果、关闭兜底的测试接在后面（同一个文件）。docs/module-api.md 第 10 节「条目」。
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chmodSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { STATES, attribute, bookLetter, currentRound, endRound, itemId, listItems, materialize, newRound, parseItem, planRound, recordsOf } from '../plugin/lib/items.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { waitFor } from './support/mock-coda.mjs';

const at = '2026-12-16T08:00:00.000Z';
const letter = (n, to = 's1') => ({ letter: `l-${n}`, from: 's1', to, at });
// 账上存的一轮；facts：版本记录里归属到条目的版本（buffer.itemVersions 的回答）。
const stored = (n, extra = {}) => ({ ...newRound({ round: n, base: 1, letter: letter(n) }), ...extra });
const ended = (state) => ({ state, at, reason: null, inferred: false });
const started = { startedAt: at, lastVersion: 2 };
// 带事实的一轮：state 是 'delivered' | 'processing' | 'done' | 'failed'。
const record = (thread, n, state, extra = {}) => materialize(thread, { ...stored(n, extra), end: state === 'done' || state === 'failed' ? ended(state) : null }, state === 'delivered' ? undefined : started);
const onElement = (ids, text) => ({ anchor: `#wb-${ids[0]}`, label: `Shape "${ids[0]}"`, location: { ids }, text });

test('条目编号：<线程>#<轮次>；只给线程编号时轮次为 null；不是字符串或是空串的以 invalid 拒绝；别的整串原样当线程编号，不去空格', () => {
  assert.equal(itemId('t-a', 2), 't-a#2');
  assert.deepEqual(parseItem('t-a#12'), { thread: 't-a', round: 12 });
  assert.deepEqual(parseItem('t-a'), { thread: 't-a', round: null });
  assert.deepEqual(parseItem('t-a#x'), { thread: 't-a#x', round: null }, '后缀不是数字就是线程编号的一部分，找不到时报 not_found');
  assert.deepEqual(parseItem('  '), { thread: '  ', round: null }, '全空白不去空格，整串当线程编号（找不到时报 not_found）');
  for (const bad of ['', 5, null, {}]) assert.throws(() => parseItem(bad), { code: 'invalid' });
});

test('状态由账（结束的标记）和版本记录里的事实（有没有版本归属到它）推出：已交出 → 处理中 → 已处理 / 没做成；版本点是最后一个归属的版本', () => {
  const one = stored(1);
  assert.deepEqual(['state', 'startedAt', 'versionPoint', 'endedAt', 'inferred'].map((key) => materialize('t-a', one, undefined)[key]), ['delivered', null, null, null, false]);
  assert.deepEqual(['state', 'startedAt', 'versionPoint'].map((key) => materialize('t-a', one, started)[key]), ['processing', at, 2]);
  endRound(one, 'done', { at: '2026-12-16T08:05:00.000Z' });
  const done = materialize('t-a', one, { startedAt: at, lastVersion: 9 });
  assert.deepEqual([done.state, done.endedAt, done.versionPoint, done.inferred, done.reason], ['done', '2026-12-16T08:05:00.000Z', 9, false, null], '结束之后又有归属的版本：状态不变，版本点跟着最后一个版本');
  endRound(one, 'failed', { at, reason: '做到一半', inferred: false });
  assert.deepEqual([materialize('t-a', one, undefined).state, materialize('t-a', one, undefined).reason, materialize('t-a', one, undefined).versionPoint], ['failed', '做到一半', null], '没做成又没有归属的版本：没有版本点');
  endRound(one, 'done', { at, inferred: true });
  assert.deepEqual([materialize('t-a', one, undefined).reason, materialize('t-a', one, undefined).inferred], [null, true], '再报一次以最后一次为准');
  assert.ok(Object.values(STATES).length === 5, '四种加上已撤回（待交队列的需求新增）');
});

test('当前的一轮：最近一个没结束的，都结束了是最近一轮，没有轮次是 undefined', () => {
  assert.equal(currentRound([]), undefined);
  assert.equal(currentRound(undefined), undefined);
  assert.equal(currentRound([record('t', 1, 'done'), record('t', 2, 'failed')]).round, 2);
  assert.equal(currentRound([record('t', 1, 'done'), record('t', 2, 'processing')]).round, 2);
  assert.equal(currentRound([record('t', 1, 'processing'), record('t', 2, 'done')]).round, 1, '函数的定义：最近一个没结束的（实际账上不会出现这种排列，见 bookLetter）');
});

test('再次交出的安排：没有轮次或上一轮已结束开新的一轮；上一轮已交出重发；上一轮处理中开新的一轮', () => {
  assert.deepEqual(planRound(undefined), { round: 1, reuse: false });
  assert.deepEqual(planRound([record('t', 1, 'delivered')]), { round: 1, reuse: true });
  assert.deepEqual(planRound([record('t', 1, 'done')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([record('t', 1, 'failed')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([record('t', 1, 'processing')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([record('t', 1, 'done'), record('t', 2, 'delivered')]), { round: 2, reuse: true });
});

test('落账：账上已有这一轮就把这封信记进它的信里（别的不动）；没有就新开一轮，基准版本取落账那一刻，同一步里结束上一轮没结束的（标为推断）', () => {
  const list = [];
  assert.equal(bookLetter(list, { round: 1, reuse: false }, { ...letter(1), base: 5 }), true);
  assert.deepEqual(list, [{ round: 1, base: 5, letters: [letter(1)], end: null }]);
  // 同一轮再来一封（重发、同时交给另一个会话、原收件人已经报了结果）：只多一封信。
  endRound(list[0], 'done', { at });
  assert.equal(bookLetter(list, { round: 1, reuse: true }, { ...letter(2, 's2'), base: 9 }), true);
  assert.equal(bookLetter(list, { round: 1, reuse: true }, { ...letter(2, 's2'), base: 9 }), true, '同一封信记两次只算一次');
  assert.deepEqual([list.length, list[0].base, list[0].letters.map((one) => [one.letter, one.to]), list[0].end.state], [1, 5, [['l-1', 's1'], ['l-2', 's2']], 'done']);
  // 新开第 2 轮：上一轮没结束就结束它。
  const open = [stored(1)];
  assert.equal(bookLetter(open, { round: 2, reuse: false }, { ...letter(3), base: 8 }), true);
  assert.deepEqual([open[0].end, open[1].round, open[1].base, open[1].end], [{ state: 'done', at, reason: null, inferred: true }, 2, 8, null]);
  assert.equal(bookLetter(open, { round: 5, reuse: false }, { ...letter(4), base: 8 }), false, '轮次对不上（线程被删又重建）不记');
});

test('归属：给完整编号、只给线程编号；编号不存在 not_found；不给时只看交给这个会话、处理中的条目（恰好 1 条推断，2 条以上提醒，0 条什么都不说）', () => {
  const rounds = {
    't-a': [record('t-a', 1, 'done'), record('t-a', 2, 'processing')],
    't-b': [record('t-b', 1, 'delivered')],
    't-c': [{ ...record('t-c', 1, 'processing'), letters: [letter(1, 's2')] }],
  };
  const threadIds = ['t-a', 't-b', 't-c', 't-d'];
  assert.deepEqual(attribute({ rounds, threadIds, item: 't-a#1', session: 's1' }), { id: 't-a#1', inferred: false });
  assert.deepEqual(attribute({ rounds, threadIds, item: 't-a', session: 's1' }), { id: 't-a#2', inferred: false });
  assert.deepEqual(attribute({ rounds: { 't-a': [record('t-a', 1, 'done')] }, threadIds, item: 't-a', session: 's1' }), { id: 't-a#1', inferred: false }, '都结束了：最近一轮');
  for (const item of ['t-a#3', 't-a#0', 't-d', 't-d#1', 't-x', 't-x#1']) assert.throws(() => attribute({ rounds, threadIds, item, session: 's1' }), { code: 'not_found' }, item);
  assert.deepEqual(attribute({ rounds, threadIds, session: 's1' }), { id: 't-a#2', inferred: true }, 't-b 只是已交出、t-c 交给了别的会话：都不参与');
  assert.deepEqual(attribute({ rounds, threadIds, session: 's2' }), { id: 't-c#1', inferred: true });
  assert.equal(attribute({ rounds, threadIds, session: 's9' }), null);
  assert.equal(attribute({ rounds, threadIds, session: 's1', inference: false }), null, '版本记录读不到时不推断');
  assert.equal(attribute({ rounds: { 't-b': [record('t-b', 1, 'delivered')] }, threadIds, session: 's1' }), null, '只有已交出的：不推断');
  const two = attribute({ rounds: { ...rounds, 't-b': [record('t-b', 1, 'processing')] }, threadIds, session: 's1' });
  assert.equal(two.id, null);
  assert.match(two.notice, /没带 item.*2 条（t-a#2、t-b#1）.*没有记到任何一条名下/);
  assert.equal(attribute({ rounds: { 't-gone': [record('t-gone', 1, 'processing')] }, threadIds, session: 's1' }), null, '线程已经删了的条目不参与');
  assert.deepEqual(listItems({ 't-a': [stored(1)] }, ['t-a', 't-z'], new Map()).map((one) => one.item), ['t-a#1']);
  assert.equal(recordsOf({}, 't-a', null).length, 0);
});

test('交出：没有轮次就新开一轮（已交出，记下信编号、交给谁、谁交的、基准版本、交出时间）；条目只经 /items 看得到', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  assert.deepEqual((await env.svc('GET', `/files/${env.id}/items`)).body, { rev: 1, items: [] });
  const base = (await env.buffer.snapshot(env.id)).version;
  await env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  const { body } = await env.svc('GET', `/files/${env.id}/items`);
  assert.equal(body.rev, 2, '交出涨一次 rev，和以前一样');
  assert.equal(body.items.length, 1);
  const [item] = body.items;
  assert.deepEqual({ ...item, letter: '<信>', sentAt: '<AT>', letters: '<信们>' }, {
    item: `${thread.id}#1`, thread: thread.id, round: 1, letter: '<信>', from: 's1', to: 's2', letters: '<信们>', base, state: 'delivered', inferred: false,
    sentAt: '<AT>', how: 'start', readAt: null, startedAt: null, endedAt: null, versionPoint: null, before: null, reason: null,
  });
  assert.deepEqual(item.letters, [{ letter: item.letter, from: 's1', to: 's2', at: item.sentAt, how: 'start' }], '送达的每一封信都记在账上');
  assert.match(item.letter, /^l-[0-9a-f]{12}$/);
  assert.ok(Date.parse(item.sentAt));
  assert.ok(Number.isInteger(base) && base >= 1);
});

test('未开始时重发：不新开一轮，沿用原来的编号和基准版本，信编号、交给谁、交出时间更新；agent 状态照旧是 delivered', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const [first] = (await env.comments.items(env.id)).items;
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e3', patch: { text: '人又改了' } }], { actor: 'person', session: 's1' });
  const sent = await env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  assert.deepEqual(sent.agent, { status: 'delivered' });
  const { items } = await env.comments.items(env.id);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].item, items[0].base, items[0].state, items[0].to], [first.item, first.base, 'delivered', 's2']);
  assert.notEqual(items[0].letter, first.letter);
  assert.equal(env.mock.told.length, 2);
});

test('并发的同一次交出（连点）共用一次 tell，只开一轮', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await Promise.all([env.comments.send(env.id, thread.id, { session: 's1' }), env.comments.send(env.id, thread.id, { session: 's1' })]);
  assert.equal(env.mock.told.length, 1);
  assert.deepEqual((await env.comments.items(env.id)).items.map((one) => [one.item, one.state]), [[`${thread.id}#1`, 'delivered']]);
});

/**
 * 两次一起交出，后一次读版本记录时卡住，等前一次整个做完（发信、落账）才往下走。回答两次的结果。
 * 按是哪一次调用来认，不按第几次读：机器忙时第二次读可能是前一次落账的那次。
 */
async function lateTwin(env, once, between = async () => {}) {
  const who = new AsyncLocalStorage();
  const read = env.buffer.itemVersions.bind(env.buffer);
  let early;
  let held = false;
  env.buffer.itemVersions = async (id) => {
    if (who.getStore() === 'late' && !held) {
      held = true;
      await early.catch(() => {});
      await between();
    }
    return read(id);
  };
  early = who.run('early', once);
  const results = await Promise.allSettled([early, who.run('late', once)]);
  env.buffer.itemVersions = read;
  assert.ok(held, '后一次没走到卡住的地方，这个用例什么都没摆出来');
  return results;
}

test('连点两下，后到的那次读得慢、前一次都落完账了它才往下走：也只发一封；之后又说了话再点，才再发', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const results = await lateTwin(env, () => env.comments.send(env.id, thread.id, { session: 's1' }));
  assert.deepEqual(results.map((one) => one.value?.agent), [{ status: 'delivered' }, { status: 'delivered' }]);
  assert.equal(env.mock.told.length, 1);
  assert.deepEqual((await env.comments.items(env.id)).items.map((one) => [one.item, one.letters.length]), [[`${thread.id}#1`, 1]]);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal(env.mock.told.length, 1, '收过了、谁也没再说话');
  await env.comments.reply(env.id, thread.id, '再深一点');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal(env.mock.told.length, 2);
});

test('连点两下，中间批注指着的那样东西被改了字：交的还是同一次，只发一封', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await lateTwin(env, () => env.comments.send(env.id, thread.id, { session: 's1' }),
    () => env.buffer.write(env.id, [{ op: 'update', path: 'elements/e3', patch: { text: '两下之间改的字' } }], { actor: 'person', session: 's1' }));
  assert.equal(env.mock.told.length, 1);
});

for (const [what, meanwhile] of [
  ['助手照第一封开工写了一笔', (env, thread) => env.call('write', { file: FILE, item: `${thread.id}#1`, writes: [note('x1')] })],
  ['助手回了一句', (env, thread) => env.comments.agentReply(env.id, thread.id, '这就改')],
]) {
  test(`连点两下，中间${what}：交的还是同一次，只发一封，这一轮和助手的回复原样`, async (t) => {
    const env = await baselineEnv(t);
    const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
    let seen;
    await lateTwin(env, () => env.comments.send(env.id, thread.id, { session: 's1' }), async () => {
      await meanwhile(env, thread);
      seen = [(await env.comments.items(env.id)).items, (await env.comments.thread(env.id, thread.id)).agent];
    });
    assert.equal(env.mock.told.length, 1);
    assert.deepEqual([(await env.comments.items(env.id)).items, (await env.comments.thread(env.id, thread.id)).agent], seen);
  });
}

test('「全部发给助手」连点两下，中间助手开工写了一笔：只发一封，两次回答同样的条目', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await env.comments.enqueue(env.id, { threads: [thread.id], session: 's1' });
  const results = await lateTwin(env, () => env.comments.handout(env.id, { session: 's1' }),
    () => env.call('write', { file: FILE, item: `${thread.id}#1`, writes: [note('x1')] }));
  assert.equal(env.mock.told.length, 1);
  assert.deepEqual(results.map((one) => one.value?.items), [[`${thread.id}#1`], [`${thread.id}#1`]]);
  assert.deepEqual((await env.comments.items(env.id)).items.map((one) => [one.item, one.state]), [[`${thread.id}#1`, 'processing']]);
});

test('「全部发给助手」连点两下，后一次连文件信息都读得慢：照样等前一次的结果，不说队列是空的', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await env.comments.enqueue(env.id, { threads: [thread.id], session: 's1' });
  // 后一次读 meta.json 时卡住，最多等到前一次做完。现在读批注按点的先后排队，前一次的落账排在它后面，等不到，到时放行。
  const who = new AsyncLocalStorage();
  const read = fsp.readFile;
  let early;
  let held = false;
  fsp.readFile = async (path, ...rest) => {
    if (who.getStore() === 'late' && !held && String(path).endsWith('meta.json')) {
      held = true;
      await Promise.race([early, sleep(500)]);
    }
    return read(path, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.readFile = read;
    syncBuiltinESMExports();
  });
  const once = () => env.comments.handout(env.id, { session: 's1' });
  early = who.run('early', once);
  const results = await Promise.allSettled([early, who.run('late', once)]);
  assert.ok(held, '后一次没读到 meta.json，这个用例什么都没摆出来');
  assert.deepEqual(results.map((one) => one.value?.items ?? one.reason?.message), [[`${thread.id}#1`], [`${thread.id}#1`]]);
  assert.equal(env.mock.told.length, 1);
});

test('前一封还在路上、人又说了一句再点：是另一次交出，新的那句要发到', async (t) => {
  let arrive;
  const env = await baselineEnv(t, { tell: () => new Promise((resolve) => { (arrive ??= []).push(() => resolve({ told: true })); }) });
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const first = env.comments.send(env.id, thread.id, { session: 's1' });
  await waitFor(() => arrive?.length === 1);
  await env.comments.reply(env.id, thread.id, '再宽一点');
  const second = env.comments.send(env.id, thread.id, { session: 's1' });
  await waitFor(() => arrive.length === 2);
  for (const one of arrive) one();
  await Promise.all([first, second]);
  assert.match(env.mock.told.at(-1).text, /再宽一点/);
});

test('送到了但账没写成：那句改不了了，要改就再说一句，再发另发一封带上它', async (t) => {
  let lock;
  const env = await baselineEnv(t, { tell: () => (lock?.(), { told: true }) });
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const dir = join(env.state, 'files', env.id);
  lock = () => chmodSync(dir, 0o500); // 信发出去的那一刻起账写不进
  t.after(() => chmodSync(dir, 0o700));
  await assert.rejects(env.comments.send(env.id, thread.id, { session: 's1' }), { code: 'internal' });
  chmodSync(dir, 0o700);
  lock = null;
  await assert.rejects(env.comments.edit(env.id, thread.id, thread.messages[0].id, '改成蓝色'), { code: 'conflict', message: /已经发给助手了/ });
  await env.comments.reply(env.id, thread.id, '还是蓝色吧');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal(env.mock.told.length, 2);
  assert.match(env.mock.told.at(-1).text, /还是蓝色吧/);
});

test('送到了但账没写成：再点只补账，不把送到的信再发一遍；助手照它开了工以后再点才另发', async (t) => {
  let lock;
  const env = await baselineEnv(t, { tell: () => (lock?.(), { told: true }) });
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const dir = join(env.state, 'files', env.id);
  t.after(() => chmodSync(dir, 0o700));
  const send = () => env.comments.send(env.id, thread.id, { session: 's1' });
  const unbooked = async () => {
    lock = () => chmodSync(dir, 0o500);
    await assert.rejects(send(), { code: 'internal' });
    chmodSync(dir, 0o700);
    lock = null;
  };
  await send();
  await env.comments.reply(env.id, thread.id, '再深一点');
  await unbooked();
  await send();
  assert.equal(env.mock.told.length, 2, '再点只补账');
  await env.comments.reply(env.id, thread.id, '还差一点');
  await unbooked();
  await env.call('write', { file: FILE, item: `${thread.id}#1`, writes: [note('x1')] });
  await send();
  assert.equal(env.mock.told.length, 4, '上一轮已经在做了，这次是新的一轮');
  assert.deepEqual((await env.comments.items(env.id)).items.map((one) => one.round), [1, 2]);
});

test('连点两下而没送到：后到的那次得到同一个失败，不自己再发；之后再点照常发', async (t) => {
  let answers = 0;
  const env = await baselineEnv(t, { tell: () => ({ told: (answers += 1) > 1 }) });
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const results = await lateTwin(env, () => env.comments.send(env.id, thread.id, { session: 's1' }));
  assert.deepEqual(results.map((one) => one.reason?.code), ['unavailable', 'unavailable']);
  assert.equal(env.mock.told.length, 1);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal(env.mock.told.length, 2);
});

test('连点两下，中间画面动了：只发一封，附注里写着点第一下时正看着哪里', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  const at = (x) => ({ version: 1, seeing: { x, y: 0, w: 800, h: 600, zoom: 1, ids: [] }, selected: null });
  const views = [at(0), at(40)];
  await lateTwin(env, () => env.comments.send(env.id, thread.id, { session: 's1', view: views.shift() }));
  assert.equal(env.mock.told.length, 1);
  const first = await learned(env);
  await env.comments.reply(env.id, thread.id, '再看一眼');
  const alone = await env.comments.send(env.id, thread.id, { session: 's1', view: at(0) }).then(() => learned(env));
  // 认「w=800」，不认光秃秃的 800：信里带着随机编号，编号里正好有 800 就多认一行。
  const sight = (text) => text.split('\n').filter((line) => line.includes('w=800'));
  assert.equal(sight(first).length, 1, first);
  assert.deepEqual(sight(first), sight(alone).slice(0, 1));
});

test('没送到：不开轮次，线程也不变', async (t) => {
  const env = await baselineEnv(t, { tell: () => ({ told: false }) });
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  await assert.rejects(env.comments.send(env.id, thread.id, { session: 's1' }), { code: 'unavailable' });
  assert.deepEqual((await env.comments.items(env.id)).items, []);
});

test('视图看到的东西不变：线程的形状只有契约的字段，/comments 回答、send 的回答、推的事件都不带条目', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, { ...onElement(['e3'], '改成红色'), detail: '数据库形状' });
  const sent = await env.svc('POST', `/files/${env.id}/comments/send`, { thread: thread.id, session: 's1' });
  const shape = ['anchor', 'detail', 'id', 'label', 'location', 'messages', 'status', 'agent'].sort();
  assert.deepEqual(Object.keys(sent.body.thread).sort(), shape);
  assert.deepEqual(Object.keys(sent.body), ['thread']);
  const listed = (await env.svc('GET', `/files/${env.id}/comments`)).body;
  assert.deepEqual(Object.keys(listed), ['rev', 'threads']);
  assert.deepEqual(Object.keys(listed.threads[0]).sort(), shape);
  assert.deepEqual(listed.threads[0], sent.body.thread);
  // 给视图的另带照账算出来的 `sent`（到过助手手里的话），别的和模块里的一样。
  assert.deepEqual(await env.comments.forView(env.id, await env.comments.thread(env.id, thread.id)), sent.body.thread);
  assert.equal(sent.body.thread.messages[0].sent, true);
  assert.doesNotMatch(JSON.stringify([listed, sent.body]), /rounds|letter|versionPoint/);
});

test('存储：轮次存在 comments.json 的同级键 rounds；没有条目的文件不写这个键；旧文件（没有 rounds）照常读、照常写', async (t) => {
  const env = await baselineEnv(t);
  const file = join(env.state, 'files', env.id, 'comments.json');
  const thread = await env.comments.create(env.id, onElement(['e3'], '改成红色'));
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))), ['rev', 'threads']);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const stored = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(Object.keys(stored), ['rev', 'threads', 'rounds']);
  assert.deepEqual(Object.keys(stored.rounds), [thread.id]);
  assert.equal(Object.hasOwn(stored.threads[0], 'rounds'), false);
  // 删线程时条目一起删。
  await env.comments.remove(env.id, thread.id);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))), ['rev', 'threads']);
  // 手写的旧文件：没有 rounds。
  await writeFile(file, JSON.stringify({ rev: 7, threads: [] }));
  const again = await baselineEnv(t);
  assert.deepEqual((await again.comments.items(again.id)).items, []);
});

// ---- 写入归属 ----
import { readOps } from './support/mock-coda.mjs';
import { FILE } from './support/env.mjs';
import { versionsOf, learned } from './support/items.mjs';

const note = (id, text = id) => ({ op: 'set', path: `elements/${id}`, data: { type: 'note', x: 900, y: 0, w: 100, h: 100, text }, ifMatch: null });
const BARE_RESULT = ['written', 'seq', 'hashes', 'version', 'operation'];

// 发给 s1 的一条线程：回答 { thread, item（t#1） }。
async function handed(env, label = 'e3', to = 's1') {
  const thread = await env.comments.create(env.id, onElement([label], `改一下 ${label}`));
  await env.comments.send(env.id, thread.id, { session: 's1', to });
  return { thread, item: `${thread.id}#1` };
}
const stateOf = async (env, item) => (await env.comments.items(env.id)).items.find((one) => one.item === item);
// agent 的写入各行（规整一并改的 board/meta 等「normalized」行另看）。
const opsOf = async (env) => (await readOps(env.state, env.id)).filter((line) => line.actor === 'agent' && !line.normalized && line.path.startsWith('elements/'));
const version = async (env) => (await env.buffer.snapshot(env.id)).version;

test('写入带完整编号：归到这一条，已交出 → 处理中（记下开始时间），结果里写明归属；再写一笔状态不变', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  const first = await env.call('write', { file: FILE, item, writes: [note('x1')] });
  assert.deepEqual([first.written, first.item, 'inferred' in first, 'notice' in first], [true, item, false, false]);
  const after = await stateOf(env, item);
  assert.deepEqual([after.state, after.inferred, after.versionPoint, after.endedAt], ['processing', false, 2, null], '版本点：最后一笔归属到它的写入落成的版本');
  assert.ok(Date.parse(after.startedAt));
  const second = await env.call('write', { file: FILE, item, writes: [note('x2')] });
  assert.equal(second.item, item);
  assert.deepEqual(await stateOf(env, item), { ...after, versionPoint: 3 }, '处理中再写：状态、开始时间不变，版本点跟着最后一笔归属的版本');
});

test('写入归属记进操作记录（这一批的每一行带 item）和版本记录；版本列表里有归属的带条目编号，没有归属的不带条目编号', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e3', patch: { text: '人改的' } }], { actor: 'person', session: 's1' });
  await env.call('write', { file: FILE, writes: [note('x0')] });
  const written = await env.call('write', { file: FILE, item, writes: [note('x1'), note('x2')] });
  const lines = await opsOf(env);
  assert.deepEqual(lines.map((line) => [line.path, line.item]), [['elements/x0', undefined], ['elements/x1', item], ['elements/x2', item]]);
  assert.equal(lines.every((line) => !('inferred' in line)), true, '显式的归属不带 inferred');
  assert.equal((await readOps(env.state, env.id)).find((line) => line.actor === 'person').item, undefined, '人的写不带 item');
  const { versions, current } = await env.call('versions', { file: FILE });
  assert.equal(current, await version(env));
  const byVersion = (v) => versions.find((line) => line.version === v);
  assert.equal(byVersion(current).item, item);
  assert.equal('inferred' in byVersion(current), false);
  for (const line of versions.filter((one) => one.version !== current)) assert.equal('item' in line, false, `版本 ${line.version} 没有归属，不带 item`);
  assert.deepEqual(Object.keys(byVersion(current - 1)), ['version', 'from', 'first', 'at', 'actor', 'session', 'mine', 'operation', 'elements', 'meta'], '没有归属的不多出条目字段');
  assert.deepEqual(Object.keys(byVersion(current)), ['version', 'from', 'first', 'at', 'actor', 'session', 'mine', 'item', 'operation', 'elements', 'meta']);
  // 不给文件：调用会话改过的全部文件，同样带。
  assert.equal((await env.call('versions', {})).files[0].versions[0].item, item);
  assert.equal(written.seq > 0, true);
});

test('视图的版本路由不带条目；人的写的回执只多点名写的路径和现在的版本号', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  const { body } = await env.svc('POST', `/files/${env.id}/history`, { session: 's1', scope: 'all' });
  assert.equal(body.versions[0].actor, 'agent');
  assert.doesNotMatch(JSON.stringify(body), /item|inferred/);
  const receipt = await env.svc('POST', `/files/${env.id}/write`, { writes: [{ op: 'update', path: 'elements/e3', patch: { text: '人改的' } }], session: 's1' });
  assert.deepEqual(Object.keys(receipt.body).sort(), ['documents', 'epoch', 'hashes', 'named', 'seq', 'version']);
  assert.deepEqual(receipt.body.named, ['elements/e3']);
  assert.equal(receipt.body.version, await version(env));
});

test('只给线程编号：归到该线程当前的一轮', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  assert.equal((await env.call('write', { file: FILE, item: thread.id, writes: [note('x1')] })).item, item);
  assert.equal((await stateOf(env, item)).state, 'processing');
});

test('编号不存在：整批拒绝（not_found，effects none），什么都没写——文件、版本、操作记录、条目都不变', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  const before = { version: await version(env), ops: (await readOps(env.state, env.id)).length, items: await env.comments.items(env.id), docs: (await env.buffer.snapshot(env.id)).documents };
  const none = (await env.comments.create(env.id, onElement(['e4'], '从没交出过'))).id;
  for (const bad of [`${thread.id}#2`, `${thread.id}#0`, 't-000000000000', 't-000000000000#1', none, `${none}#1`, `${thread.id}#x`]) {
    await assert.rejects(env.call('write', { file: FILE, item: bad, writes: [note('x1')] }), { code: 'not_found', effects: 'none' }, bad);
  }
  await assert.rejects(env.call('write', { file: FILE, item: '', writes: [note('x1')] }), { code: 'invalid', effects: 'none' });
  const items = await env.comments.items(env.id);
  assert.equal(items.items.find((one) => one.item === item).state, 'delivered');
  assert.deepEqual({ version: await version(env), ops: (await readOps(env.state, env.id)).length, items: before.items.items, docs: (await env.buffer.snapshot(env.id)).documents }, { ...before, items: before.items.items });
  assert.equal(items.rev - before.items.rev, 1, '只有 create 那一次涨了 rev');
});

test('冲突（ifMatch 对不上）的写入不归属：条目仍是已交出', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  const result = await env.call('write', { file: FILE, item, writes: [{ op: 'update', path: 'elements/e3', patch: { text: 'x' }, ifMatch: '0'.repeat(64) }] });
  assert.equal(result.written, false);
  assert.equal('item' in result, false);
  assert.equal((await stateOf(env, item)).state, 'delivered');
  assert.equal((await opsOf(env)).length, 0);
});

test('没给 item、交给这个会话的处理中条目恰好 1 条：推断归属（记录里标明推断），结果里写明', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  const result = await env.call('write', { file: FILE, writes: [note('x2')] });
  assert.deepEqual([result.item, result.inferred, 'notice' in result], [item, true, false]);
  const lines = await opsOf(env);
  assert.deepEqual(lines.map((line) => [line.path, line.item, line.inferred]), [['elements/x1', item, undefined], ['elements/x2', item, true]]);
  const latest = (await env.call('versions', { file: FILE })).versions[0];
  assert.deepEqual([latest.item, latest.inferred], [item, true]);
});

test('没给 item、已交出但还没开始处理的条目不参与推断：写入照常，结果里不多出归属相关的字段，条目不动', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env);
  const result = await env.call('write', { file: FILE, writes: [note('x1')] });
  assert.deepEqual(Object.keys(result), BARE_RESULT);
  assert.equal((await stateOf(env, item)).state, 'delivered');
  assert.equal((await opsOf(env))[0].item, undefined);
});

test('没给 item、没有任何条目：结果里不多出归属相关的字段', async (t) => {
  const env = await baselineEnv(t);
  const result = await env.call('write', { file: FILE, writes: [note('x1')] });
  assert.deepEqual(Object.keys(result), BARE_RESULT);
  assert.equal(result.written, true);
});

test('没给 item、交给别的会话的处理中条目不参与推断', async (t) => {
  const env = await baselineEnv(t);
  const { item } = await handed(env, 'e3', 's2');
  await env.call('write', { file: FILE, item, writes: [note('x1')] }, 's2');
  assert.equal((await stateOf(env, item)).state, 'processing');
  const result = await env.call('write', { file: FILE, writes: [note('x2')] }, 's1');
  assert.deepEqual(Object.keys(result), BARE_RESULT);
  assert.equal((await opsOf(env)).at(-1).item, undefined);
});

test('没给 item、处理中的条目有 2 条以上：照常写入、不归属，结果里列出这几条的编号并说明没有记到任何一条名下', async (t) => {
  const env = await baselineEnv(t);
  const a = await handed(env);
  const b = await handed(env, 'e4');
  await env.call('write', { file: FILE, item: a.item, writes: [note('x1')] });
  await env.call('write', { file: FILE, item: b.item, writes: [note('x2')] });
  const result = await env.call('write', { file: FILE, writes: [note('x3')] });
  assert.deepEqual(Object.keys(result), [...BARE_RESULT, 'notice']);
  assert.equal(result.written, true);
  assert.match(result.notice, new RegExp(`没带 item.*2 条（${a.item}、${b.item}）.*没有记到任何一条名下`));
  const last = (await opsOf(env)).at(-1);
  assert.deepEqual([last.path, last.item], ['elements/x3', undefined]);
  assert.equal((await env.buffer.snapshot(env.id)).documents.some((doc) => doc.path === 'elements/x3'), true);
});

// 每个线程任何时候最多只有一轮没结束，而且就是最后一轮；返回每个线程的轮次状态，方便断言。
async function openRounds(env) {
  const { items } = await env.comments.items(env.id);
  const byThread = Map.groupBy(items, (one) => one.thread);
  for (const [thread, rounds] of byThread) {
    const open = rounds.filter((one) => one.state === 'delivered' || one.state === 'processing');
    assert.ok(open.length === 0 || (open.length === 1 && open[0] === rounds.at(-1)), `${thread}：没结束的轮次应至多一个、且是最后一轮：${rounds.map((one) => one.state)}`);
  }
  return Object.fromEntries([...byThread].map(([thread, rounds]) => [thread, rounds.map((one) => one.state)]));
}

test('处理中又交出一次：新一轮已交出，上一轮被结束（已处理、标为推断，版本点和结束时间就是交出那一刻）；已交出的重发不结束任何一轮', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  const before = await stateOf(env, item);
  assert.equal(before.state, 'processing');
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e3', patch: { text: '人看过后又改了' } }], { actor: 'person', session: 's1' });
  await env.comments.reply(env.id, thread.id, '还要加个边框');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const { items } = await env.comments.items(env.id);
  assert.deepEqual(items.map((one) => [one.item, one.state, one.inferred]), [[item, 'done', true], [`${thread.id}#2`, 'delivered', false]]);
  const [first, second] = items;
  assert.equal(first.versionPoint, 2, '版本点是上一轮最后一笔归属写入的版本，不是交出那一刻的版本（那是人写的）');
  assert.equal(second.base, await version(env), '新一轮的基准版本是落账那一刻文件的版本');
  assert.equal(first.endedAt, second.sentAt, '结束上一轮和新开一轮在同一步里');
  assert.deepEqual([first.startedAt, first.reason, first.base], [before.startedAt, null, before.base]);
  assert.ok(second.base > before.base, '新一轮有自己的基准版本');
  await openRounds(env);
  // 新一轮还是已交出时再发：重发，不结束也不新开。
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.deepEqual((await env.comments.items(env.id)).items.map((one) => [one.item, one.state]), [[item, 'done'], [`${thread.id}#2`, 'delivered']]);
  // 只给线程编号：就是第 2 轮。
  await env.call('read', { file: FILE }); // 人改过：读过才能接着写
  assert.equal((await env.call('write', { file: FILE, item: thread.id, writes: [note('x2')] })).item, `${thread.id}#2`);
  assert.deepEqual(await openRounds(env), { [thread.id]: ['done', 'processing'] });
});

test('处理中 → 人追问并再次交出 → 助手不带编号写入：没有处理中的条目，写入不归属，结果里什么都不加，上一轮的版本点不变', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await env.comments.reply(env.id, thread.id, '再追加一点');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const closed = await stateOf(env, item);
  assert.deepEqual([closed.state, closed.inferred], ['done', true]);
  const opsBefore = (await opsOf(env)).length;
  const result = await env.call('write', { file: FILE, writes: [note('x2')] });
  assert.deepEqual(Object.keys(result), BARE_RESULT);
  const lines = await opsOf(env);
  assert.deepEqual([lines.length - opsBefore, lines.at(-1).path, lines.at(-1).item], [1, 'elements/x2', undefined]);
  assert.deepEqual(await stateOf(env, item), closed);
  assert.deepEqual([(await stateOf(env, `${thread.id}#2`)).state], ['delivered']);
});

test('不变量：无论怎么交出、写入、报结果、关闭，每个线程至多一轮没结束且是最后一轮', async (t) => {
  const env = await baselineEnv(t);
  const a = await env.comments.create(env.id, onElement(['e3'], 'A'));
  const b = await env.comments.create(env.id, onElement(['e4'], 'B'));
  const send = (thread) => env.comments.send(env.id, thread.id, { session: 's1' });
  const write = (thread, round, id) => env.call('write', { file: FILE, item: `${thread.id}#${round}`, writes: [note(id)] });
  const reply = (thread, result) => env.call('reply', { file: FILE, thread: thread.id, text: `回报 ${result}`, result });
  const steps = [
    () => send(a), () => send(a), () => write(a, 1, 'y1'), () => send(b), () => send(a), () => write(a, 2, 'y2'), () => write(b, 1, 'y3'),
    () => send(a), () => reply(a, 'failed'), () => send(a), () => send(b), () => write(a, 4, 'y4'), () => reply(b, 'done'), () => env.call('resolve', { file: FILE, thread: a.id }),
    () => env.comments.setResolved(env.id, a.id, false), () => send(a), () => write(a, 5, 'y5'), () => send(a),
  ];
  for (const step of steps) {
    await step();
    await openRounds(env);
  }
  const states = await openRounds(env);
  // a：#1 被第二次交出结束，#2 被再次交出结束，#3 报没做成，#4 被关闭兜底，#5 被最后一次交出结束，#6 刚交出。
  assert.deepEqual(states[a.id], ['done', 'done', 'failed', 'done', 'done', 'delivered']);
  assert.deepEqual(states[b.id], ['done', 'done']);
});

test('写入和删线程同时发生：删除排在写入之后（同一个队列），写入照常归属，没有「条目不在了」的提醒', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  const real = env.buffer.write.bind(env.buffer);
  let inside;
  const entered = new Promise((resolve) => {
    inside = resolve;
  });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  env.buffer.write = async (...args) => {
    inside();
    await hold;
    return real(...args);
  };
  const writing = env.call('write', { file: FILE, item, writes: [note('x1')] });
  await entered;
  const removing = env.comments.remove(env.id, thread.id);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal((await env.comments.list(env.id)).threads.length, 1, '删除还在排队');
  release();
  const [result] = await Promise.all([writing, removing]);
  assert.deepEqual([result.written, result.item, 'notice' in result], [true, item, false]);
  assert.equal((await env.comments.list(env.id)).threads.length, 0);
  assert.equal((await versionsOf(env))[0].item, item);
});

// ---- 回报结果、关闭的兜底、结束之后 ----

test('reply 不带 result：和以前完全一样（回复照记、agent 状态 replied），条目不动', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  const before = await stateOf(env, item);
  const replied = await env.call('reply', { file: FILE, thread: thread.id, text: '先问一句：红色是哪种红？' });
  assert.deepEqual(Object.keys(replied), ['file', 'thread']);
  assert.deepEqual([replied.thread.agent, replied.thread.status, replied.thread.messages.at(-1).text], [{ status: 'replied' }, 'open', '先问一句：红色是哪种红？']);
  assert.deepEqual(await stateOf(env, item), before);
});

test('reply 带 done：照常记回复，当前的一轮变成已处理，版本点是那时文件的版本号；线程保持打开；给视图的线程不带条目', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  const { rev } = await env.comments.items(env.id);
  const replied = await env.call('reply', { file: FILE, thread: thread.id, text: '改好了', result: 'done' });
  assert.deepEqual(Object.keys(replied), ['file', 'thread']);
  assert.deepEqual([replied.thread.status, replied.thread.agent, replied.thread.messages.at(-1).text], ['open', { status: 'replied' }, '改好了']);
  assert.equal('resolvedBy' in replied.thread, false);
  const done = await stateOf(env, item);
  assert.deepEqual([done.state, done.inferred, done.versionPoint, done.reason], ['done', false, await version(env), null]);
  assert.ok(Date.parse(done.endedAt));
  assert.equal((await env.comments.items(env.id)).rev, rev + 1, '回复是一次对视图可见的改动');
  assert.equal(Object.hasOwn(await env.comments.thread(env.id, thread.id), 'rounds'), false);
});

test('reply 带 failed：当前的一轮变成没做成，回复的文字就是原因；动过文件的有版本点，没动过的没有', async (t) => {
  const env = await baselineEnv(t);
  const worked = await handed(env);
  await env.call('write', { file: FILE, item: worked.item, writes: [note('x1')] });
  await env.call('reply', { file: FILE, thread: worked.thread.id, text: '做到一半，e3 是图片，改不了', result: 'failed' });
  const failed = await stateOf(env, worked.item);
  assert.deepEqual([failed.state, failed.reason, failed.versionPoint, failed.inferred], ['failed', '做到一半，e3 是图片，改不了', await version(env), false]);
  const idle = await handed(env, 'e4');
  await env.call('reply', { file: FILE, thread: idle.thread.id, text: '没看懂要改什么', result: 'failed' });
  const none = await stateOf(env, idle.item);
  assert.deepEqual([none.state, none.reason, none.startedAt, none.versionPoint], ['failed', '没看懂要改什么', null, null]);
});

test('reply 带 done 但 agent 没写过文件：已交出直接变成已处理（没有开始时间、没有版本点）', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  await env.call('reply', { file: FILE, thread: thread.id, text: '看了，不用改', result: 'done' });
  const one = await stateOf(env, item);
  assert.deepEqual([one.state, one.startedAt, one.versionPoint], ['done', null, null], '一笔归属的写入都没有：没有版本点');
});

test('reply 带结果但线程没有条目（没交出过）：回复照记，结果里的 notice 说明结果没记；result 不是 done、failed 报 invalid，什么都不记', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '口头说过了'));
  const replied = await env.call('reply', { file: FILE, thread: thread.id, text: '改好了', result: 'done' });
  assert.equal(replied.thread.messages.length, 2);
  assert.match(replied.notice, /没有交给助手的条目.*结果没有记/);
  assert.deepEqual((await env.comments.items(env.id)).items, []);
  await assert.rejects(env.call('reply', { file: FILE, thread: thread.id, text: '再说一句', result: 'ok' }), { code: 'invalid', effects: 'none' });
  assert.equal((await env.comments.thread(env.id, thread.id)).messages.length, 2);
});

test('结束之后再带着编号写入：照常归属，状态不变，版本点更新为这笔写入之后的版本', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await env.call('reply', { file: FILE, thread: thread.id, text: '改好了', result: 'done' });
  const done = await stateOf(env, item);
  const { rev } = await env.comments.items(env.id);
  const result = await env.call('write', { file: FILE, item, writes: [note('x2')] });
  assert.equal(result.item, item);
  const after = await stateOf(env, item);
  assert.deepEqual([after.state, after.endedAt, after.versionPoint], ['done', done.endedAt, done.versionPoint + 1]);
  assert.equal(after.versionPoint, await version(env));
  assert.equal((await env.comments.items(env.id)).rev, rev, '只动条目：rev 不涨、不推事件');
  // 只给线程编号：都结束了，归到最近一轮。
  assert.equal((await env.call('write', { file: FILE, item: thread.id, writes: [note('x3')] })).item, item);
  assert.equal((await stateOf(env, item)).versionPoint, await version(env));
  // 已结束的条目不参与推断。
  assert.deepEqual(Object.keys(await env.call('write', { file: FILE, writes: [note('x4')] })), BARE_RESULT);
});

test('结束后再交出是新的一轮（第 2 轮）：有自己的基准版本和状态，第 1 轮的版本点不被覆盖', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await env.call('reply', { file: FILE, thread: thread.id, text: '改好了', result: 'done' });
  const first = await stateOf(env, item);
  await env.comments.reply(env.id, thread.id, '再加个边框');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const second = await stateOf(env, `${thread.id}#2`);
  assert.deepEqual([second.state, second.round, second.base], ['delivered', 2, await version(env)]);
  assert.ok(second.base >= first.versionPoint);
  assert.equal((await env.comments.thread(env.id, thread.id)).agent.status, 'delivered');
  // 带第 2 轮的编号写入、报完成：第 1 轮不变。
  await env.call('write', { file: FILE, item: `${thread.id}#2`, writes: [note('x2')] });
  await env.call('reply', { file: FILE, thread: thread.id, text: '边框加了', result: 'done' });
  assert.deepEqual(await stateOf(env, item), first);
  const again = await stateOf(env, `${thread.id}#2`);
  assert.deepEqual([again.state, again.versionPoint], ['done', await version(env)]);
  assert.ok(again.versionPoint > first.versionPoint);
  // 只给线程编号的写入归到最近一轮；写第 1 轮的编号不影响第 2 轮。
  await env.call('write', { file: FILE, item, writes: [note('x3')] });
  assert.equal((await stateOf(env, item)).versionPoint, await version(env));
  assert.equal((await stateOf(env, `${thread.id}#2`)).versionPoint, again.versionPoint);
});

test('resolve：当前的一轮还没结束就替 agent 补记已处理（标为推断）并定下版本点，然后照常关闭；已结束的一轮不动', async (t) => {
  const env = await baselineEnv(t);
  const a = await handed(env);
  await env.call('write', { file: FILE, item: a.item, writes: [note('x1')] });
  const resolved = await env.call('resolve', { file: FILE, thread: a.thread.id });
  assert.deepEqual(Object.keys(resolved), ['file', 'thread']);
  assert.deepEqual([resolved.thread.status, resolved.thread.resolvedBy], ['resolved', { kind: 'agent', name: 'Agent' }]);
  const one = await stateOf(env, a.item);
  assert.deepEqual([one.state, one.inferred, one.versionPoint, one.reason], ['done', true, await version(env), null]);
  assert.ok(Date.parse(one.endedAt));
  // 已交出（一笔都没写）也补记。
  const b = await handed(env, 'e4');
  await env.call('resolve', { file: FILE, thread: b.thread.id });
  assert.deepEqual([(await stateOf(env, b.item)).state, (await stateOf(env, b.item)).inferred], ['done', true]);
  // 已经报过结果的一轮不动（failed 不会被改成 done）。
  const c = await handed(env, 'e5');
  await env.call('reply', { file: FILE, thread: c.thread.id, text: '做不了', result: 'failed' });
  const failed = await stateOf(env, c.item);
  await env.call('resolve', { file: FILE, thread: c.thread.id });
  assert.deepEqual(await stateOf(env, c.item), failed);
  // 线程没有条目：和以前一样。
  const d = await env.comments.create(env.id, onElement(['e6'], '没交出过'));
  const plain = await env.call('resolve', { file: FILE, thread: d.id });
  assert.equal(plain.thread.status, 'resolved');
  assert.deepEqual((await env.comments.items(env.id)).items.map((entry) => entry.thread).includes(d.id), false);
});

test('人在视图里关闭线程不动条目', async (t) => {
  const env = await baselineEnv(t);
  const { item, thread } = await handed(env);
  await env.svc('POST', `/files/${env.id}/comments/resolve`, { thread: thread.id, resolved: true });
  assert.equal((await stateOf(env, item)).state, 'delivered');
});

test('线程删除后，版本记录里留下的条目编号照常输出：versions（给文件和不给文件）不报错，条目列表里已经没有它，带这个编号再写入报 not_found', async (t) => {
  const env = await baselineEnv(t);
  const { thread, item } = await handed(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await env.comments.remove(env.id, thread.id);
  assert.deepEqual((await env.comments.items(env.id)).items, []);
  const { versions } = await env.call('versions', { file: FILE });
  assert.equal(versions[0].item, item, '悬空的编号只是版本记录里的一个字符串，原样给出');
  const all = await env.call('versions', {});
  assert.equal(all.files[0].versions[0].item, item);
  assert.equal((await env.svc('POST', `/files/${env.id}/history`, { session: 's1', scope: 'all' })).status, 200);
  await assert.rejects(env.call('write', { file: FILE, item, writes: [note('x2')] }), { code: 'not_found', effects: 'none' });
});
