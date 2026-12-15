// 条目（线程的一轮交办，plugin/lib/items.mjs）：编号、状态机的纯函数，交出时开一轮（批注存储），视图看到的线程形状不变。
// 写入归属、回报结果、关闭兜底的测试接在后面（同一个文件）。docs/module-api.md 第 10 节「条目」。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { STATES, attribute, currentRound, itemId, markEnded, markWritten, newRound, parseItem, planRound } from '../plugin/lib/items.mjs';
import { baselineEnv } from './support/baseline.mjs';

const at = '2026-12-16T08:00:00.000Z';
const round = (n, state = STATES.delivered, extra = {}) => ({ ...newRound({ round: n, letter: `l-${n}`, from: 's1', to: 's1', base: 1, at }), state, ...extra });
const onElement = (ids, text) => ({ anchor: `#wb-${ids[0]}`, label: `Shape "${ids[0]}"`, location: { ids }, text });

test('条目编号：<线程>#<轮次>；只给线程编号时轮次为 null；不是字符串或是空的以 invalid 拒绝', () => {
  assert.equal(itemId('t-a', 2), 't-a#2');
  assert.deepEqual(parseItem('t-a#12'), { thread: 't-a', round: 12 });
  assert.deepEqual(parseItem('t-a'), { thread: 't-a', round: null });
  assert.deepEqual(parseItem('t-a#x'), { thread: 't-a#x', round: null }, '后缀不是数字就是线程编号的一部分，找不到时报 not_found');
  for (const bad of ['', '  ', 5, null, {}]) assert.throws(() => parseItem(bad), { code: 'invalid' });
});

test('当前的一轮：最近一个没结束的，都结束了是最近一轮，没有轮次是 undefined', () => {
  assert.equal(currentRound([]), undefined);
  assert.equal(currentRound(undefined), undefined);
  assert.equal(currentRound([round(1, 'done'), round(2, 'failed')]).round, 2);
  assert.equal(currentRound([round(1, 'done'), round(2, 'processing')]).round, 2);
  assert.equal(currentRound([round(1, 'processing'), round(2, 'done')]).round, 1, '旧的一轮还没结束时它是当前的（最近一个没结束的）');
});

test('再次交出的安排：没有轮次或上一轮已结束开新的一轮；上一轮已交出重发；上一轮处理中开新的一轮', () => {
  assert.deepEqual(planRound(undefined), { round: 1, reuse: false });
  assert.deepEqual(planRound([round(1, 'delivered')]), { round: 1, reuse: true });
  assert.deepEqual(planRound([round(1, 'done')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([round(1, 'failed')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([round(1, 'processing')]), { round: 2, reuse: false });
  assert.deepEqual(planRound([round(1, 'done'), round(2, 'delivered')]), { round: 2, reuse: true });
});

test('状态机：已交出 → 处理中（第一笔写入）→ 已处理；已结束后再写入状态不变、版本点更新；没做成没动过文件时没有版本点', () => {
  const one = round(1);
  assert.equal(markWritten(one, { at, version: 4, inferred: true }), true);
  assert.deepEqual([one.state, one.startedAt, one.inferred, one.versionPoint], ['processing', at, true, null]);
  assert.equal(markWritten(one, { at, version: 5, inferred: false }), false, '处理中再写：什么都不变，版本点在报结果时定');
  markEnded(one, 'done', { at: '2026-12-16T08:05:00.000Z', version: 6 });
  assert.deepEqual([one.state, one.inferred, one.endedAt, one.versionPoint, one.reason], ['done', false, '2026-12-16T08:05:00.000Z', 6, null]);
  assert.equal(markWritten(one, { at, version: 9, inferred: true }), true);
  assert.deepEqual([one.state, one.inferred, one.versionPoint], ['done', false, 9]);
  assert.equal(markWritten(one, { at, version: 9, inferred: true }), false, '版本点没变就不算改');
  const idle = round(2);
  markEnded(idle, 'failed', { at, version: 6, reason: '做不到' });
  assert.deepEqual([idle.state, idle.startedAt, idle.versionPoint, idle.reason], ['failed', null, null, '做不到']);
  const worked = round(3, 'processing', { startedAt: at });
  markEnded(worked, 'failed', { at, version: 7, reason: '做到一半' });
  assert.deepEqual([worked.versionPoint, worked.reason], [7, '做到一半']);
  markEnded(worked, 'done', { at, version: 8, inferred: true });
  assert.deepEqual([worked.state, worked.inferred, worked.versionPoint, worked.reason], ['done', true, 8, null], '已结束的再报一次，以最后一次为准');
});

test('归属：给完整编号、只给线程编号；编号不存在 not_found；不给时只看交给这个会话、处理中的条目（恰好 1 条推断，2 条以上提醒，0 条什么都不说）', () => {
  const rounds = { 't-a': [round(1, 'done'), round(2, 'processing')], 't-b': [round(1, 'delivered')], 't-c': [round(1, 'processing', { to: 's2' })] };
  const threadIds = ['t-a', 't-b', 't-c', 't-d'];
  assert.deepEqual(attribute({ rounds, threadIds, item: 't-a#1', session: 's1' }), { id: 't-a#1', inferred: false });
  assert.deepEqual(attribute({ rounds, threadIds, item: 't-a', session: 's1' }), { id: 't-a#2', inferred: false });
  assert.deepEqual(attribute({ rounds: { 't-a': [round(1, 'done')] }, threadIds, item: 't-a', session: 's1' }), { id: 't-a#1', inferred: false }, '都结束了：最近一轮');
  for (const item of ['t-a#3', 't-a#0', 't-d', 't-d#1', 't-x', 't-x#1']) assert.throws(() => attribute({ rounds, threadIds, item, session: 's1' }), { code: 'not_found' }, item);
  assert.deepEqual(attribute({ rounds, threadIds, session: 's1' }), { id: 't-a#2', inferred: true }, 't-b 只是已交出、t-c 交给了别的会话：都不参与');
  assert.deepEqual(attribute({ rounds, threadIds, session: 's2' }), { id: 't-c#1', inferred: true });
  assert.equal(attribute({ rounds, threadIds, session: 's9' }), null);
  assert.equal(attribute({ rounds: { 't-b': [round(1, 'delivered')] }, threadIds, session: 's1' }), null, '只有已交出的：不推断');
  const two = attribute({ rounds: { ...rounds, 't-b': [round(1, 'processing')] }, threadIds, session: 's1' });
  assert.equal(two.id, null);
  assert.match(two.notice, /没带 item.*2 条（t-a#2、t-b#1）.*不会计入按条撤回/);
  assert.equal(attribute({ rounds: { 't-gone': [round(1, 'processing')] }, threadIds, session: 's1' }), null, '线程已经删了的条目不参与');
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
  assert.deepEqual({ ...item, letter: '<信>', sentAt: '<AT>' }, {
    item: `${thread.id}#1`, thread: thread.id, round: 1, letter: '<信>', from: 's1', to: 's2', base, state: 'delivered', inferred: false,
    sentAt: '<AT>', startedAt: null, endedAt: null, versionPoint: null, reason: null,
  });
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
  assert.deepEqual(await env.comments.thread(env.id, thread.id), sent.body.thread);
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
