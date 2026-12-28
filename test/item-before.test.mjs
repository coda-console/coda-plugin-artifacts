// 条目的 before：归属到这一条的第一个版本之前的那个版本号（把文件恢复到它，助手为这一条做的全部改动都没有了）。
// GET /files/<编号>/items 的每条记录都有这个键；还没有归属的写入为 null。docs/module-api.md 第 10 节「条目」。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { itemFacts, readHistory } from '../plugin/lib/history.mjs';
import { listItems, recordsOf } from '../plugin/lib/items.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { onElement } from './support/items.mjs';
import { workspaceOf } from './support/mock-coda.mjs';

const note = (id) => ({ op: 'set', path: `elements/${id}`, data: { type: 'note', x: 900, y: 0, w: 100, h: 100, text: id }, ifMatch: null });
const version = async (env) => (await env.buffer.snapshot(env.id)).version;
const person = (env, text) => env.buffer.write(env.id, [{ op: 'update', path: 'elements/e3', patch: { text } }], { actor: 'person', session: 's1' });
const handOut = async (env, label = 'e3') => {
  const thread = await env.comments.create(env.id, onElement([label], `改一下 ${label}`));
  await env.comments.send(env.id, thread.id, { session: 's1', to: 's1' });
  return thread;
};
const items = async (env) => (await env.svc('GET', `/files/${env.id}/items`)).body.items;
const beforeOf = async (env, item) => (await items(env)).find((one) => one.item === item).before;

test('还没有归属的写入：before 是 null；带 before 的键总在（形状里排在 versionPoint 之后、reason 之前）', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const [one] = await items(env);
  assert.equal(one.item, `${thread.id}#1`);
  assert.equal(one.before, null);
  assert.deepEqual(Object.keys(one).slice(-4), ['endedAt', 'versionPoint', 'before', 'reason']);
});

test('有一次、多次归属写入：before 是第一次归属写入之前的版本，之后再写也不变；版本点跟着最后一次', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  const start = await version(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  assert.equal(await beforeOf(env, item), start, '第一次归属写入之前的版本（恢复到它就都没有了）');
  await env.call('write', { file: FILE, item, writes: [note('x2')] });
  await env.call('write', { file: FILE, item, writes: [note('x3')] });
  const [one] = await items(env);
  assert.deepEqual([one.before, one.versionPoint], [start, start + 3]);
});

test('中间夹着别人的写入：仍然指向第一次归属写入之前；别人在开始之前的写入算在 before 里', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  await person(env, '开始之前人改的');
  const beforeStart = await version(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await person(env, '夹在中间人改的');
  await env.call('write', { file: FILE, item, writes: [note('x2')] });
  assert.equal(await beforeOf(env, item), beforeStart, '指向第一次之前，不受中间别人的写入影响');
  // 把文件恢复到 before：助手为这一条做的全部改动都没有了
  const restored = await env.call('restore', { file: FILE, version: beforeStart, current: await version(env) });
  assert.equal(restored.restored, true);
  const paths = (await env.buffer.snapshot(env.id)).documents.map((doc) => doc.path);
  assert.deepEqual(['elements/x1', 'elements/x2'].map((path) => paths.includes(path)), [false, false]);
});

test('没有带编号的写入（推断归属）也一样：第一笔归属到它的写入之前', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  await env.call('write', { file: FILE, item, writes: [note('x1')] }); // 开始处理
  const first = await beforeOf(env, item);
  await person(env, '人改');
  await env.call('read', { file: FILE }); // 别人改过：读过才能接着写
  const inferred = await env.call('write', { file: FILE, writes: [note('x2')] }); // 没带 item：按处理中推断
  assert.equal(inferred.inferred, true);
  assert.equal(await beforeOf(env, item), first);
});

test('同一线程两轮：各自的 before 不同且正确', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const first = `${thread.id}#1`;
  const start = await version(env);
  await env.call('write', { file: FILE, item: first, writes: [note('x1')] });
  await env.call('reply', { file: FILE, thread: first, text: '做完了', result: 'done' });
  await person(env, '人看过后又改了');
  await env.comments.reply(env.id, thread.id, '还要再改');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const second = `${thread.id}#2`;
  assert.equal(await beforeOf(env, second), null, '第二轮还没开始');
  const beforeSecond = await version(env);
  await env.call('read', { file: FILE }); // 人改过：读过才能接着写
  await env.call('write', { file: FILE, item: second, writes: [note('x2')] });
  assert.deepEqual([await beforeOf(env, first), await beforeOf(env, second)], [start, beforeSecond]);
  assert.ok(beforeSecond > start + 1);
});

test('两个线程交错写：每条各自的第一个归属版本之前', async (t) => {
  const env = await baselineEnv(t);
  const a = await handOut(env, 'e3');
  const b = await handOut(env, 'e4');
  const start = await version(env);
  await env.call('write', { file: FILE, item: `${a.id}#1`, writes: [note('x1')] }); // start + 1
  await env.call('write', { file: FILE, item: `${b.id}#1`, writes: [note('y1')] }); // start + 2
  await env.call('write', { file: FILE, item: `${a.id}#1`, writes: [note('x2')] }); // start + 3
  assert.deepEqual([await beforeOf(env, `${a.id}#1`), await beforeOf(env, `${b.id}#1`)], [start, start + 1]);
});

test('进程重开后（事实从 ops.jsonl 重建）before 不变；缓冲层的内存索引和 /items 一致', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  const start = await version(env);
  await env.call('write', { file: FILE, item, writes: [note('x1')] });
  await person(env, '人改');
  await env.call('write', { file: FILE, item, writes: [note('x2')] });
  const live = (await env.buffer.itemVersions(env.id)).get(item);
  assert.equal(live.before, start, '写入时随写入更新的内存索引');
  await env.buffer.close();
  const history = await readHistory(env.state, env.id);
  assert.equal(itemFacts(history).get(item).before, start, '从版本记录读出的');
  const again = await startEnv({ lib: await loadLib(), workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  t.after(() => again.buffer.close().catch(() => {}));
  assert.equal((await again.buffer.itemVersions(again.id)).get(item).before, start);
  assert.equal((await again.svc('GET', `/files/${again.id}/items`)).body.items[0].before, start);
});

test('没有版本记录（ops.jsonl 不在）：before 是 null，不报错', async (t) => {
  const env = await baselineEnv(t);
  await handOut(env);
  await env.buffer.close();
  await rm(join(env.state, 'files', env.id, 'ops.jsonl'));
  const body = (await env.svc('GET', `/files/${env.id}/items`)).body;
  assert.deepEqual(body.items.map((one) => [one.state, one.before, one.versionPoint]), [['delivered', null, null]]);
});

test('版本记录读不出事实（facts 为 null，和 versionPoint 一样）：before 是 null，不抛', () => {
  const rounds = { 't-a': [{ round: 1, base: 1, letters: [{ letter: 'l-1', from: 's1', to: 's1', at: '2026-12-17T00:00:00.000Z' }], end: null }] };
  const [one] = listItems(rounds, ['t-a'], null);
  assert.deepEqual([one.before, one.versionPoint, one.state], [null, null, 'delivered']);
  assert.equal('before' in recordsOf(rounds, 't-a', null)[0], false, '别处用到的条目记录不带 before');
});

test('版本记录真的读不了（ops.jsonl 被换成目录）：GET /items 和以前一样报 log_failed（不给「都没开始」的错状态），不因 before 另有变化', async (t) => {
  const env = await baselineEnv(t);
  await handOut(env);
  await env.buffer.close();
  const ops = join(env.state, 'files', env.id, 'ops.jsonl');
  await rm(ops);
  await mkdir(ops);
  await assert.rejects(() => env.comments.items(env.id), { code: 'log_failed' });
});

test('第一个归属的版本就是版本记录里最早的一个：没有更早的版本可以恢复，before 是 null', () => {
  const history = { versions: [{ v: 1, at: '2026-12-17T00:00:00.000Z', item: 't-a#1' }, { v: 2, at: '2026-12-17T00:00:01.000Z', item: 't-a#1' }] };
  assert.deepEqual(itemFacts(history).get('t-a#1'), { firstVersion: 1, startedAt: '2026-12-17T00:00:00.000Z', lastVersion: 2, before: null });
});

test('账（comments.json）的形状不变：条目的 before 不存进账里', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  await env.call('write', { file: FILE, item: `${thread.id}#1`, writes: [note('x1')] });
  const ledger = await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8');
  assert.doesNotMatch(ledger, /before|versionPoint|startedAt/);
});

test('before 只出现在 GET /items：撤回、交出、队列、线程列表、助手工具的回答里都没有这个键', async (t) => {
  const env = await baselineEnv(t);
  const a = (await env.svc('POST', `/files/${env.id}/comments/create`, { ...onElement(['e3'], '改一下'), session: 's1' })).body.thread;
  const b = (await env.svc('POST', `/files/${env.id}/comments/create`, { ...onElement(['e4'], '再改一下'), session: 's1' })).body.thread;
  const post = (path, body) => env.svc('POST', `/files/${env.id}/${path}`, { session: 's1', ...body });
  const answers = [];
  answers.push((await post('queue/add', { threads: [a.id, b.id] })).body);
  answers.push((await post('queue/handout', { to: 's1', threads: [a.id] })).body);
  answers.push((await post('queue/withdraw', { item: `${a.id}#1` })).body);
  answers.push((await env.svc('GET', `/files/${env.id}/queue`)).body);
  answers.push((await post('queue/handout', { to: 's1', threads: [b.id] })).body);
  await env.call('write', { file: FILE, item: `${b.id}#1`, writes: [note('x1')] });
  answers.push((await post('queue/withdraw', { item: `${b.id}#1` })).body); // 已经开始：被拒的回答
  answers.push(await env.comments.list(env.id));
  answers.push(await env.call('threads', { file: FILE, status: 'all' }), await env.call('threads', { file: FILE, thread: `${b.id}#1` }));
  answers.push(await env.call('reply', { file: FILE, thread: `${b.id}#1`, text: '好了', result: 'done' }));
  answers.push(await env.call('versions', { file: FILE }));
  for (const answer of answers) assert.doesNotMatch(JSON.stringify(answer), /"before"/);
  const listed = (await env.svc('GET', `/files/${env.id}/items`)).body.items;
  assert.ok(listed.length >= 2 && listed.every((one) => 'before' in one), 'GET /items 的每一条都有');
});
