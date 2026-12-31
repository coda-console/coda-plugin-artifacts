// 撤销和重做（plugin/lib/steps.mjs、缓冲层的 act，docs/module-api.md 第 24 节）：只退自己的，别人后来改的一样不动。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { gapsOf, groupVersions, readHistory } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { layer, pictures } from './support/derived-env.mjs';
import { photo } from './support/derived-format.mjs';
import { failAppend } from './support/faults.mjs';
import { readOps, request, setup, tempDir } from './support/mock-coda.mjs';

const A = { stack: 's-a', origin: 'p-a' };
const B = { stack: 's-b', origin: 'p-b' };
const text = (id, t, more = {}) => ({ do: 'add', layer: id, data: { kind: 'text', at: 'n', color: '红', text: { t, size: 2 }, ...more } });
const set = (id, values) => ({ do: 'set', layer: id, set: values });
const UNDO = { do: 'undo' };
const REDO = { do: 'redo' };

async function world(t, options) {
  const env = await pictures(options);
  env.start();
  await env.open();
  t.after(async () => {
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  env.agent = (id, patch) => env.buffer.write(env.id, [{ op: 'update', path: `layers/${id}`, patch }], { actor: 'agent', session: 's1', waitForLanding: false });
  env.agentWrite = (writes) => env.buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false });
  env.restart = async () => {
    await env.buffer.close();
    env.start();
    await env.open();
  };
  env.layer = async (id) => (await env.documents())[`layers/${id}`];
  return env;
}
const says = ({ undo, redo }) => [undo?.say ?? null, redo?.say ?? null];
const missed = ({ undone }) => undone.skipped.map(({ layer: id, item, by }) => [id, item, by]);

test('一步一步退回去，再一步一步重做回来；回执带栈现在的样子和这一步是什么', async (t) => {
  const env = await world(t);
  const first = await env.documents();
  const seen = [first];
  const added = await env.act(A, text('t1', '你好'));
  assert.deepEqual(added.named, ['layers/t1']);
  assert.deepEqual(says(added.steps), ['加 t1', null]);
  assert.equal(added.undone, undefined);
  for (const action of [{ do: 'move', layer: 't1', to: [5, 6] }, { do: 'order', layer: 't1', after: 'p' }, { do: 'hide', layer: 't1', hidden: true }, set('t1', { 'text.t': '再见', color: null }), { do: 'remove', layer: 't1' }]) {
    seen.push(await env.documents());
    await env.act(A, action);
  }
  const last = await env.documents();
  assert.deepEqual(says(await env.steps('s-a')), ['删 t1', null]);
  for (const want of seen.toReversed()) {
    const { undone, version } = await env.act(A, UNDO);
    assert.deepEqual([undone.done, undone.skipped], [true, []]);
    assert.equal(version, (await env.history()).head);
    assert.deepEqual(await env.documents(), want);
  }
  assert.deepEqual(says(await env.steps('s-a')), [null, '加 t1']);
  for (const want of [...seen.slice(1), last]) {
    assert.equal((await env.act(A, REDO)).undone.done, true);
    assert.deepEqual(await env.documents(), want);
  }
  const { version } = await env.buffer.snapshot(env.id);
  const nothing = await env.act(A, REDO);
  assert.deepEqual([nothing.undone, nothing.documents, nothing.version], [{ done: false, say: null, skipped: [] }, {}, version]);
});

test('同一层的两项各退各的：别人后来改的那一项留着，说清是谁动的', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '你好'));
  await env.act(A, set('t1', { color: '蓝', 'text.t': '晚上' }));
  await env.agent('t1', { color: '绿' });
  const { undone } = await env.act(A, UNDO);
  assert.deepEqual(undone, { done: true, of: undone.of, say: '调 t1', skipped: [{ layer: 't1', item: 'color', by: 'agent', why: '后来又改过' }] });
  assert.deepEqual([(await env.layer('t1')).color, (await env.layer('t1')).text.t], ['绿', '你好']);
  // 重做只重放真退掉的那一项。
  await env.agent('t1', { color: '紫' });
  assert.deepEqual((await env.act(A, REDO)).undone.skipped, []);
  assert.deepEqual([(await env.layer('t1')).color, (await env.layer('t1')).text.t], ['紫', '晚上']);
});

test('看是谁写的，不看值：别人改走又改回我那个值，也不退', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '你好'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.agent('t1', { color: '绿' });
  await env.agent('t1', { color: '蓝' });
  const { undone, version, documents } = await env.act(A, UNDO);
  assert.equal(undone.done, false);
  assert.deepEqual(documents, {});
  assert.equal(version, 5);
  assert.equal((await env.layer('t1')).color, '蓝');
});

test('退掉的一项归回之前的那一步，还能接着往前退；别人的撤回以后，自己的又退得动', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '你好'));
  await env.act(A, set('t1', { color: '一' }));
  await env.act(A, set('t1', { color: '二' }));
  await env.act(B, set('t1', { color: '三' }));
  await env.act(B, UNDO);
  for (const want of ['一', '红']) {
    assert.equal((await env.act(A, UNDO)).undone.done, true);
    assert.equal((await env.layer('t1')).color, want);
  }
});

test('两个标签页各退各的，互相算别人', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '你好'));
  await env.act(B, set('t1', { color: '蓝' }));
  const { undone } = await env.act(A, UNDO);
  assert.deepEqual([undone.done, undone.skipped], [false, [{ layer: 't1', item: null, by: 'person', why: '后来在上面改过', touched: ['color'] }]]);
  await env.act(B, UNDO);
  assert.equal((await env.layer('t1')).color, '红');
});

test('退不动的也往前走：再按一次退的是更早的一步，重启以后也一样', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '你好'));
  await env.act(A, set('t1', { 'text.t': '晚上' }));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.agent('t1', { color: '绿' });
  const { undone, steps } = await env.act(A, UNDO);
  assert.equal(undone.done, false);
  assert.deepEqual(says(steps), ['改字 t1', null]);
  const line = (await readFile(env.log, 'utf8')).split('\n').filter((one) => one.includes('undo_passed')).map((one) => JSON.parse(one));
  assert.equal(line.length, 1);
  const { at, file, blobs, writeId, of, ...rest } = line[0];
  assert.deepEqual(rest, { type: 'undo_passed', actor: 'person', session: 's1', stack: 's-a', redo: false, version: 5 });
  assert.equal(of, (await env.history()).versions.find(({ v }) => v === 4).entries[0].b);
  await env.restart();
  assert.deepEqual(says(await env.steps('s-a')), ['改字 t1', null]);
  await env.act(A, UNDO);
  assert.equal((await env.layer('t1')).text.t, '你好');
});

test('退「新建一层」：别人改过、圈着它的就不去掉；退「删掉一层」：编号又用上了就不放', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.agentWrite([layer('ring', '圈', 'o', { around: ['t1'] })]);
  let { undone } = await env.act(A, UNDO);
  assert.deepEqual(undone, { done: false, of: undone.of, say: '加 t1', skipped: [{ layer: 't1', item: null, by: 'agent', why: '有一块圈着它' }] });
  await env.act(A, text('t2', '二'));
  await env.act(A, { do: 'remove', layer: 't2' });
  await env.agentWrite([layer('t2', '助手的')]);
  ({ undone } = await env.act(A, UNDO));
  assert.deepEqual(undone.skipped, [{ layer: 't2', item: null, by: 'agent', why: '这个编号又用上了' }]);
  assert.equal((await env.layer('t2')).color, '助手的');
  // 助手又把它删了：空出来的那个位置也是助手的。
  await env.agentWrite([{ op: 'delete', path: 'layers/t2' }]);
  assert.equal((await env.act(A, UNDO)).undone.done, false);
  assert.equal(await env.layer('t2'), undefined);
});

test('删掉再放回来，里面每一项还归原来的人；重做删掉时，后来圈上去的挡着，早就圈着的不挡', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.agent('t1', { color: '绿' });
  await env.agentWrite([layer('ring', '圈', 'o', { around: ['t1'] })]);
  await env.act(A, { do: 'remove', layer: 't1' });
  await env.act(A, UNDO);
  assert.equal((await env.layer('t1')).color, '绿');
  assert.equal((await env.act(A, REDO)).undone.done, true);
  await env.act(A, UNDO);
  await env.agentWrite([layer('ring2', '圈', 'o', { around: ['t1'] })]);
  assert.deepEqual(missed(await env.act(A, REDO)), [['t1', null, 'agent']]);
  assert.deepEqual(missed(await env.act(A, UNDO)), [['t1', null, 'agent']]); // 建它的那一步：助手改过颜色，退不掉
  assert.equal((await env.layer('t1')).color, '绿');
});

test('重做删掉时，别人退了又重做回来的那一圈也挡着', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(B, { do: 'add', layer: 'ring', data: { kind: 'ring', at: 'o', around: ['t1'] } });
  await env.act(B, UNDO);
  await env.act(A, { do: 'remove', layer: 't1' });
  await env.act(A, UNDO);
  assert.equal((await env.act(B, REDO)).undone.done, true); // 归属回到最早加圈的那一批，动它却是刚才
  assert.deepEqual(missed(await env.act(A, REDO)), [['t1', null, 'person']]);
  assert.ok(await env.layer('t1'));
});

test('同一编号删了再加成别的种类：整份算一项，退了连归属一起回去', async (t) => {
  const env = await world(t);
  await env.act(A, text('x', '一'));
  await env.act(A, set('x', { color: '蓝' }));
  const { version } = await env.buffer.snapshot(env.id);
  await env.agentWrite([{ op: 'delete', path: 'layers/x' }]);
  await env.agentWrite([layer('x', '笔', 'q')]);
  await env.buffer.restore(env.id, { version, actor: 'person', session: 's1', stack: 's-a' });
  assert.equal((await env.layer('x')).kind, 'text');
  const { undone } = await env.act(A, UNDO);
  assert.deepEqual({ ...undone, of: typeof undone.of }, { done: true, of: 'string', say: `回到第 ${version} 版`, skipped: [] });
  assert.deepEqual([(await env.layer('x')).kind, (await env.layer('x')).color], ['stroke', '笔']);
  assert.deepEqual(missed(await env.act(A, UNDO)), [['x', 'color', 'agent']]); // 现在这一份是助手的
  assert.equal((await env.act(A, UNDO)).undone.done, false);
  assert.equal((await env.layer('x')).color, '笔');
});

test('新的改动清空重做；外面换过图，两条栈都清空，之前的动作不再照旧图做', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.act(A, UNDO);
  await env.act(A, { do: 'move', layer: 't1', to: [1, 1] });
  assert.deepEqual(says(await env.steps('s-a')), ['挪 t1', null]);
  await env.act(B, { do: 'move', layer: 't1', to: [2, 2] });
  const old = env.first;
  await env.put(photo('外面换的'));
  await env.check();
  for (const stack of ['s-a', 's-b']) assert.deepEqual(says(await env.steps(stack)), [null, null]);
  const { version } = await env.buffer.snapshot(env.id);
  const { createHash } = await import('node:crypto');
  const src = createHash('sha256').update(old).digest('hex');
  await assert.rejects(env.act(A, text('t2', '二'), { src }), (error) => error.code === 'stale' && error.current === version && error.message === '图在外面换过，这一步没做');
  await env.restart();
  assert.deepEqual(says(await env.steps('s-a')), [null, null]);
});

test('同一个写入编号只退一步：断线重交、重启以后重交、没退成的重交都一样', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.act(A, set('t1', { color: '绿' }));
  const [one, again] = await Promise.all([env.act(A, UNDO, { writeId: 'u1' }), env.act(A, UNDO, { writeId: 'u1' })]);
  assert.deepEqual(again, one);
  assert.equal((await env.layer('t1')).color, '蓝');
  await env.restart();
  const { recorded, steps, undone, documents, idle } = await env.act(A, UNDO, { writeId: 'u1' });
  assert.deepEqual([recorded, undone, says(steps), one.idle, idle], [true, undefined, ['调 t1', '调 t1'], undefined, undefined]);
  assert.equal(documents['layers/t1'].color, '蓝');
  // 没退成的、没有可退的，重启以后也认得。
  await env.agent('t1', { color: '紫' });
  const none = await env.act(A, UNDO, { writeId: 'u2' });
  assert.deepEqual([none.undone.done, none.idle], [false, true]);
  assert.equal((await env.act(B, UNDO, { writeId: 'u3' })).undone.say, null);
  await env.act(B, set('t1', { 'text.t': '乙' }));
  await env.restart();
  for (const [tab, id] of [[A, 'u2'], [B, 'u3']]) {
    const before = await env.steps(tab.stack);
    const answer = await env.act(tab, UNDO, { writeId: id });
    assert.deepEqual([answer.recorded, answer.documents, answer.steps, answer.idle], [true, {}, before, true]);
  }
  assert.equal((await env.layer('t1')).text.t, '乙');
});

test('什么都没变的一步：回执说没成为一步，不进撤销栈；重交、重启以后重交都一样说', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  const before = await env.steps('s-a');
  const first = await env.act(A, set('t1', { 'text.t': '一' }), { writeId: 'w1' });
  assert.deepEqual([first.idle, first.steps], [true, before]);
  assert.equal((await env.act(A, set('t1', { 'text.t': '一' }), { writeId: 'w1' })).idle, true);
  await env.restart();
  const again = await env.act(A, set('t1', { 'text.t': '一' }), { writeId: 'w1' });
  assert.deepEqual([again.recorded, again.idle, again.steps], [true, true, before]);
  assert.equal((await env.act(A, set('t1', { 'text.t': '二' }))).idle, undefined);
});

test('先认编号，再比底图：写成了的动作，换图以后重交照样答写成了', async (t) => {
  const env = await world(t);
  const src = (await env.layer('base')).key;
  await env.act(A, text('t1', '一'), { writeId: 'w1', src });
  await env.buffer.flush(env.id);
  await env.put(photo('外面换的'));
  await env.check();
  await env.restart();
  assert.equal((await env.act(A, text('t1', '一'), { writeId: 'w1', src })).recorded, true);
  await assert.rejects(env.act(A, text('t9', '一'), { writeId: 'w9', src }), { code: 'stale' });
});

test('采纳、人的恢复算自己的一步；助手的写、助手的恢复都不进栈，带了 stack 也不算', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  const { version, log } = await env.buffer.snapshot(env.id);
  const proposals = { get: async () => ({ title: '标题样式', session: 's1' }), adopted: async () => {} };
  const comments = { exclusive: (_id, run) => run() };
  const body = { session: 's1', basis: { kind: 'artifact', version, log }, operation: 'op1', proposal: 'p1', inputs: {}, writes: [{ op: 'update', path: 'layers/t1', patch: { color: '金' } }] };
  const runtime = runtimeFor(env.buffer, env.state);
  const receipt = await runtime.commit(env.id, { ...body, stack: 's-a' }, { comments, proposals });
  // 栈的名字不算进认重交的指纹。
  assert.deepEqual(await runtime.commit(env.id, { ...body, stack: 's-b' }, { comments, proposals }), receipt);
  assert.deepEqual(says(await env.steps('s-a')), ['采纳了「标题样式」', null]);
  await env.buffer.restore(env.id, { version: 1, actor: 'person', session: 's1', stack: 's-a' });
  assert.equal(await env.layer('t1'), undefined);
  await env.buffer.write(env.id, [layer('g', '助手')], { actor: 'agent', session: 's1', stack: 's-a', waitForLanding: false });
  assert.deepEqual(says(await env.steps('s-a')), ['回到第 1 版', null]);
  assert.equal((await env.act(A, UNDO)).undone.done, true);
  assert.equal((await env.layer('t1')).color, '金');
  assert.equal((await env.act(A, UNDO)).undone.say, '采纳了「标题样式」');
  assert.equal((await env.layer('t1')).color, '红');
  assert.equal((await env.layer('g')).color, '助手');
});

test('退了就不合格的整步不退，栈照样往前走；记不下来的报错，栈不动', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一二三四五六七八九十'));
  await env.act(A, set('t1', { 'text.t': '短', color: '蓝' }));
  await env.agent('t1', { text: { size: 9 } });
  const { undone } = await env.act(A, UNDO);
  assert.equal(undone.done, false);
  assert.deepEqual(undone.skipped.map(({ item }) => item).sort(), ['color', 'text.t']);
  assert.match(undone.skipped[0].why, /排出来太大/);
  assert.equal((await env.layer('t1')).color, '蓝');

  await env.act(A, set('t1', { color: '绿' }));
  const mend = failAppend(env.log);
  await assert.rejects(env.act(A, UNDO, { writeId: 'u1' }), { code: 'log_failed' });
  mend();
  assert.equal((await env.act(A, UNDO, { writeId: 'u1' })).undone.done, true);
  assert.equal((await env.layer('t1')).color, '蓝');
});

test('做不了的动作整步不做，说清为什么', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  const { version } = await env.buffer.snapshot(env.id);
  await assert.rejects(env.act(A, text('t1', '一')), { code: 'invalid' });
  await assert.rejects(env.act(A, { do: 'move', layer: 'zz', to: [0, 0] }), (error) => error.code === 'missing_document' && error.paths[0].path === 'layers/zz');
  await assert.rejects(env.act(A, set('t1', { 'text.size': 999 })), { code: 'invalid' });
  await assert.rejects(env.act(A, { do: 'fly', layer: 't1' }), { code: 'invalid' });
  for (const more of [{ stack: '不行' }, { stack: undefined }, { origin: 'a b' }, { writeId: '' }, { session: null }]) await assert.rejects(env.act(A, UNDO, more), { code: 'invalid' });
  assert.equal((await env.buffer.snapshot(env.id)).version, version);
});

test('只能看的：动作不收，栈是空的', async (t) => {
  const env = await world(t, { flags: () => ({ viewOnly: { message: '只能看', saveAs: true } }) });
  await assert.rejects(env.act(A, text('t1', '一')), { code: 'read_only' });
  assert.deepEqual(await env.steps('s-a'), { undo: null, redo: null });
});

test('版本列表：紧挨着撤的并成一条「撤了：…」，中间隔了别人的单独一条，重做单独一条', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.act(A, UNDO);
  const list = async () => groupVersions(await env.history()).map(({ from, version, actor, say, changes }) => [from, version, actor, say ?? null, changes.length]);
  assert.deepEqual(await list(), [[3, 4, 'person', '撤了：调 t1', 0], [2, 2, 'person', null, 1], [1, 1, 'external', null, 2]]);
  await env.act(A, REDO);
  await env.agentWrite([layer('g', '助手')]);
  await env.act(A, UNDO);
  assert.deepEqual((await list()).slice(0, 4), [[7, 7, 'person', '撤了：调 t1', 1], [6, 6, 'agent', null, 1], [5, 5, 'person', '重做了：调 t1', 1], [3, 4, 'person', '撤了：调 t1', 0]]);
  await env.act(A, { do: 'move', layer: 't1', to: [1, 1] });
  assert.deepEqual((await list())[0], [8, 8, 'person', null, 1]); // 之后的改动不并进「撤了」
});

test('旧记录没有这几个字段：照样打得开，栈是空的，接着改接着能退', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.buffer.close();
  const lines = (await readFile(env.log, 'utf8')).split('\n').map((line) => {
    if (!line.startsWith('{')) return line;
    const { stack, undoes, redo, ...rest } = JSON.parse(line);
    return JSON.stringify(rest);
  });
  await writeFile(env.log, lines.join('\n'));
  env.start();
  await env.open();
  assert.deepEqual(says(await env.steps('s-a')), [null, null]);
  await env.act(A, set('t1', { color: '绿' }));
  assert.equal((await env.act(A, UNDO)).undone.done, true);
  assert.equal((await env.layer('t1')).color, '蓝');
});

test('记录里这几样写坏了：当没有，版本一样不少', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.act(A, set('t1', { color: '蓝' }));
  await env.act(A, UNDO);
  await env.buffer.close();
  const lines = (await readFile(env.log, 'utf8')).split('\n').map((line) => (line.includes('"undoes"') ? line.replace(/"undoes":"[^"]+"/, '"undoes":7') : line));
  await writeFile(env.log, lines.join('\n'));
  await appendFile(env.log, '{"type":"undo_passed","stack":3}\n');
  env.start();
  await env.open();
  assert.equal((await env.history()).head, 4);
  assert.equal((await env.act(A, UNDO)).undone.done, true);
  assert.equal((await env.layer('t1')).color, '蓝');
});

test('记录里「倒过来的是哪一批」指着自己、互相指着：版本列表照样列得出，一版不少', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  for (const action of [UNDO, REDO]) await env.act(A, action);
  await env.act(B, text('t2', '二'));
  await env.act(A, UNDO);
  await env.buffer.close();
  const log = await readFile(env.log, 'utf8');
  const all = groupVersions(await env.history());
  const turned = log.split('\n').filter((line) => line.includes('"undoes"')).map((line) => JSON.parse(line));
  assert.equal(turned.length, 3);
  /** 第 i 个倒过来的那一批改成指着 to(i)。 */
  const listed = async (to) => {
    let i = 0;
    await writeFile(env.log, log.split('\n').map((line) => (line.includes('"undoes"') ? line.replace(/"undoes":"[^"]+"/, `"undoes":"${to(i++)}"`) : line)).join('\n'));
    const history = await env.history();
    // 转不出来的话，同一批的 undoes 会被读上没完：数着，超了就当场红，不用等超时。
    let reads = 0;
    for (const version of history.versions.filter(({ undoes }) => undoes)) {
      const { undoes } = version;
      Object.defineProperty(version, 'undoes', { get: () => (assert.ok((reads += 1) < 200, '一直在往回找，转不出来'), undoes) });
    }
    const groups = groupVersions(history);
    assert.equal(groups.reduce((sum, { from, version }) => sum + version - from + 1, 0), history.versions.length);
    return groups.map(({ say }) => say ?? null);
  };
  // 好好的记录：重做、再撤，一路找回最早的那一步，说的都是它（不是倒过来以后的「删 t1」）。
  assert.deepEqual(all.map(({ say }) => say ?? null).filter(Boolean), ['撤了：加 t1', '重做了：加 t1', '撤了：加 t1']);
  assert.deepEqual(await listed((i) => turned[i].undoes), all.map(({ say }) => say ?? null));
  for (const to of [(i) => turned[i].b, (i) => turned[(i + 1) % 3].b, (i) => turned[2 - i].b]) {
    const says = await listed(to);
    assert.equal(says.filter((say) => /^(撤|重做)了：./.test(say)).length, 3, JSON.stringify(says));
  }
});

test('记录里有一版的号大得没边：缺着哪几版说得清，不一个一个数过去', async () => {
  // 一个一个数的话会一直攒着，直到这条线程的内存用完：照它有没有用完看，不看花了多久。
  const code = `const { gapsOf } = await import(${JSON.stringify(new URL('../plugin/lib/history.mjs', import.meta.url).href)});
    const { parentPort } = await import('node:worker_threads');
    const of = (list, vouched = []) => ({ versions: list.map((v) => ({ v })), vouched });
    parentPort.postMessage(gapsOf(of([1, 2, 5, Number.MAX_SAFE_INTEGER - 1]), Number.MAX_SAFE_INTEGER - 1).length);`;
  const worker = new Worker(`import(${JSON.stringify(`data:text/javascript,${encodeURIComponent(code)}`)})`, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 64 } });
  const [gaps] = await once(worker, 'message');
  await worker.terminate();
  assert.equal(gaps, 2);
  const of = (list, vouched = []) => ({ versions: list.map((v) => ({ v })), vouched });
  assert.deepEqual([gapsOf(of([1, 2, 3]), 3), gapsOf(of([1, 4, 5]), 5), gapsOf(of([2, 5]), 6), gapsOf(of([1, 4]), 2)], [[], [[2, 3]], [[1, 1], [3, 4], [6, 6]], [[2, 2]]]);
  // 换上那一版时就缺着的不算；那以后又缺的照算。
  assert.deepEqual(gapsOf(of([1, 4, 5], [{ v: 5, lacking: [[2, 3]] }]), 5), []);
  assert.deepEqual(gapsOf(of([1, 5], [{ v: 5, lacking: [[2, 3]] }]), 5), [[2, 4]]);
  assert.deepEqual(gapsOf(of([1, 4, 5], [{ v: 5, lacking: [[2, 3]] }]), 4), [[2, 3]]);
});

test('写回标记说缺着哪几版：一个一个数的、几段的、混着的、乱着的，读出来是同一种', async () => {
  const state = await tempDir(), at = '2026-12-29T00:00:00.000Z';
  const line = (v) => ({ at, actor: 'external', session: null, op: 'set', path: 'canvas', id: null, before: null, after: { w: 1, h: 1 }, v, b: `b${v}`, i: 0, n: 1 });
  const read = async (id, lacking, versions = [1, 4]) => {
    await mkdir(join(state, 'files', id), { recursive: true });
    await writeFile(join(state, 'files', id, 'ops.jsonl'), `${[...versions.map(line), { type: 'written', at, hash: 'h', v: versions.at(-1), lacking }].map((one) => JSON.stringify(one)).join('\n')}\n`);
    const history = await readHistory(state, id, { isPersisted: () => true });
    return [gapsOf(history, versions.at(-1)), history.vouched[0].lacking];
  };
  const wrote = [
    [[2, 3], [[2, 3]]], [[[2, 3]], [[2, 3]]], [[3, 2], [[2, 3]]], [[3, [2, 2]], [[2, 3]]], [[[2, 3], 2, [3, 3]], [[2, 3]]],
    [[null, 'x', 2.5, [3, 2], [2], [1, 2, 3], {}, 3, 2], [[2, 3]]], // 不像话的丢掉
  ];
  for (const [i, [lacking, spans]] of wrote.entries()) assert.deepEqual(await read(`a${i}`, lacking), [[], spans], JSON.stringify(lacking));
  assert.deepEqual(await read('b', [9, [2, 4], 6, 5, 3], [1, 7, 8, 10]), [[], [[2, 6], [9, 9]]]);
  // 没说到的照算缺。
  assert.deepEqual(await read('c', [2]), [[[2, 3]], [[2, 2]]]);
  assert.deepEqual(await read('d', [2, 4], [1, 5]), [[[2, 4]], [[2, 2], [4, 4]]]);
});

test('没退成的那一行说到的版本号，也不再给别的版用', async (t) => {
  const env = await world(t);
  await env.act(A, text('t1', '一'));
  await env.agentWrite([layer('ring', '圈', 'o', { around: ['t1'] })]);
  await env.act(A, UNDO);
  await env.buffer.close();
  const lines = (await readFile(env.log, 'utf8')).split('\n').filter((line) => !line.includes('"v":3,') && !line.includes('"v":3}'));
  await writeFile(env.log, lines.join('\n'));
  await env.put(photo('外面换的'));
  env.start();
  await env.open();
  assert.equal((await env.history()).head, 4);
});

test('路由：/act、/steps 各自的回答；这种文件不收 /write，别的格式没有这两条', async (t) => {
  const env = await world(t);
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer });
  const handler = filesHandler(env.buffer, comments, env.state);
  const ask = async (method, route, body) => {
    const answer = await request(handler, method, `/files/${env.id}/${route}`, body);
    return { status: answer.status, body: await answer.json() };
  };
  const src = (await env.layer('base')).key;
  const base = { session: 's1', ...A, src };
  const added = await ask('POST', 'act', { ...base, writeId: 'w1', ...text('t1', '一') });
  assert.equal(added.status, 200);
  const { id: first } = added.body.steps.undo;
  assert.equal(typeof first, 'string');
  assert.deepEqual(added.body.steps, { undo: { id: first, say: '加 t1' }, redo: null });
  assert.deepEqual((await ask('GET', 'steps?stack=s-a')).body, added.body.steps);
  assert.equal((await ask('GET', 'steps')).body.error.code, 'invalid');
  const undone = await ask('POST', 'act', { ...base, writeId: 'w2', do: 'undo' });
  assert.deepEqual(undone.body.undone, { done: true, of: first, say: '加 t1', skipped: [] }, '说得出退的是哪一步');
  const { id: second } = undone.body.steps.redo;
  assert.notEqual(second, first, '倒过来的那一批自己也是一步');
  const stale = await ask('POST', 'act', { ...base, src: 'x', writeId: 'w3', do: 'undo' });
  assert.deepEqual([stale.status, stale.body.error], [409, { code: 'stale', message: '图在外面换过，这一步没做', current: 3 }]);
  assert.equal((await ask('POST', 'write', { session: 's1', writes: [layer('z', '红')] })).body.error.code, 'invalid');
  const restored = await ask('POST', 'history/restore', { session: 's1', stack: 's-a', version: 2 });
  assert.deepEqual(restored.body, { version: 4, changed: ['layers/t1'] });
  assert.deepEqual((await ask('GET', 'steps?stack=s-a')).body.undo.say, '回到第 2 版');
});

test('别的格式：提交、恢复带了 stack 也不理，记录里什么都不多；两条路由没有', async () => {
  const { state, mock } = await setup();
  const buffer = createBuffer({ host: mock.host, state });
  const handler = filesHandler(buffer, createComments({ host: mock.host, state, buffer }), state);
  try {
    const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
    const ask = async (method, route, body) => {
      const answer = await request(handler, method, `/files/${id}/${route}`, body);
      return { status: answer.status, body: await answer.json() };
    };
    const { version, log, documents } = await buffer.snapshot(id);
    const { path } = documents.find((one) => one.path.startsWith('elements/'));
    const commit = await ask('POST', 'commit', { session: 's1', stack: '随便什么', basis: { kind: 'artifact', version, log }, operation: 'op1', writes: [{ op: 'delete', path }] });
    assert.equal(commit.status, 200);
    const back = await ask('POST', 'history/restore', { session: 's1', stack: '随便什么', version });
    assert.deepEqual(Object.keys(back.body), ['version', 'changed']);
    assert.equal((await ask('POST', 'write', { session: 's1', writes: [{ op: 'delete', path }] })).status, 200);
    assert.ok((await readOps(state, id)).every((line) => !['stack', 'undoes', 'redo'].some((name) => Object.hasOwn(line, name))));
    assert.equal((await ask('GET', 'steps?stack=s-a')).body.error.code, 'not_found');
    assert.equal((await ask('POST', 'act', { session: 's1' })).body.error.code, 'not_found');
    await assert.rejects(buffer.act(id, { session: 's1', stack: 's-a', writeId: 'w', action: { do: 'undo' } }), { code: 'invalid' });
  } finally {
    await buffer.close();
  }
});
