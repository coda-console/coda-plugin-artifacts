// 投递记录：推给所有页面的 deliveries 事件、Ask 请求的上限、只读最近若干行、老记录的文案；缓冲层释放文件时批注缓存一起释放。
import assert from 'node:assert/strict';
import { appendFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { MAX_ASK_BYTES, RECENT_DELIVERIES, createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { NO_RESEND, deliveryRows, deliverySummary } from '../plugin/view/host/delivery-state.mjs';
import { mockCoda, readLines, request, setup, waitFor, workspaceOf } from './support/mock-coda.mjs';

async function start(t, { idleMs = 60_000 } = {}) {
  const env = await setup();
  const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  const buffer = createBuffer({ host: mock.host, state: env.state, writeDelayMs: 60_000, idleMs, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: mock.host, state: env.state, buffer });
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  return { ...env, mock, buffer, comments, id, handler: filesHandler(buffer, comments) };
}
const listen = async (buffer, id) => {
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  return events;
};

test('送达结果变了就推 { type: deliveries, rev } 给所有连着的页面：送到、没送到、Ask 都推，rev 只往前走', async (t) => {
  const { buffer, comments, id } = await start(t);
  const one = await listen(buffer, id);
  const other = await listen(buffer, id);
  const thread = await comments.create(id, { anchor: '', label: 'Whole board', text: '看看' });
  await comments.send(id, thread.id, { session: 's1' });
  await assert.rejects(comments.send(id, thread.id, { session: 's1', to: 'nope' }));
  await comments.ask(id, { session: 's1', request: { text: '排整齐' } });
  for (const events of [one, other]) {
    const revs = events.filter((event) => event.type === 'deliveries').map((event) => event.rev);
    assert.equal(revs.length, 3);
    assert.deepEqual([...revs].sort((a, b) => a - b), revs);
  }
});

test('Ask 请求的 JSON 超过上限：不发，以 too_large 拒绝并说明原因；记一行没送到（不存请求、不能重发），外壳写明原因和不能重发', async (t) => {
  const { comments, id, mock, state, handler } = await start(t);
  const told = mock.told.length;
  const big = { text: '看看这些', context: { selection: 'x'.repeat(MAX_ASK_BYTES) } };
  await assert.rejects(comments.ask(id, { session: 's1', request: big }), { code: 'too_large', message: /超过上限 64 KB/ });
  assert.equal(mock.told.length, told, '没有发');
  const last = (await readLines(join(state, 'files', id, 'deliveries.jsonl'))).at(-1);
  assert.deepEqual([last.kind, last.result, 'request' in last], ['ask', 'failed', false]);
  // 经服务：错误码和原因交给视图（agent 能力把原因交给编辑器）。
  const response = await request(handler, 'POST', `/files/${id}/ask`, { session: 's1', request: big });
  assert.equal((await response.json()).error.code, 'too_large');
  const rows = deliveryRows(await comments.deliveries(id));
  assert.equal(rows[0].retry, false);
  assert.match(rows[0].text, /超过上限 64 KB/);
  assert.ok(rows[0].text.endsWith(NO_RESEND));
  assert.deepEqual(deliverySummary(rows), { state: 'fail', text: '没送到 · 不能重发：没存请求原文' });
});

test('没登记的文件编号带超大请求：先核对编号，回答 not_found，不留下任何文件', async (t) => {
  const { comments, state } = await start(t);
  const unknown = '0'.repeat(24);
  const big = { text: '看看', context: { selection: 'x'.repeat(MAX_ASK_BYTES) } };
  await assert.rejects(comments.ask(unknown, { session: 's1', request: big }), { code: 'not_found' });
  await assert.rejects(readdir(join(state, 'files', unknown)), { code: 'ENOENT' });
});

test('老的没送到的 Ask（没存请求原文）：不写「点开重发」，写明不能重发和原因；存了请求的照旧能重发', () => {
  const at = new Date().toISOString();
  const old = deliveryRows({ ask: { kind: 'ask', id: 'd-old', to: 's1', result: 'failed', message: '会话不见了', at } });
  assert.equal(old[0].retry, false);
  assert.ok(old[0].text.includes('：会话不见了 · ') && old[0].text.endsWith(`。${NO_RESEND}`), old[0].text);
  assert.equal(deliverySummary(old).text, '没送到 · 不能重发：没存请求原文');
  const kept = deliveryRows({ ask: { kind: 'ask', id: 'd-new', to: 's1', result: 'failed', message: '会话不见了', at, resendable: true } });
  assert.deepEqual([kept[0].retry, deliverySummary(kept).text], [true, '没送到 · 点开重发']);
  assert.equal(deliverySummary([]), null);
});

test('送达状态只读最近若干行：文件很大时也只看最后 RECENT_DELIVERIES 行', async (t) => {
  const { comments, id, state } = await start(t);
  const path = join(state, 'files', id, 'deliveries.jsonl');
  const line = (n, extra = {}) => JSON.stringify({ id: `d-${n}`, kind: 'comment', thread: `t-${n}`, to: 's1', result: 'told', at: new Date().toISOString(), ...extra }) + '\n';
  // 很早的一条 Ask（之后又有很多投递）：已经不在最近的行里。
  await appendFile(path, line('ask', { kind: 'ask', thread: null, request: { text: '很早' } }));
  await appendFile(path, Array.from({ length: RECENT_DELIVERIES + 50 }, (_, n) => line(n)).join(''));
  const latest = await comments.deliveries(id);
  assert.equal(latest.ask, null);
  assert.equal(Object.keys(latest.threads).length, RECENT_DELIVERIES);
  assert.ok(latest.threads[`t-${RECENT_DELIVERIES + 49}`]);
  assert.equal(latest.threads['t-0'], undefined);
  await assert.rejects(comments.ask(id, { session: 's1', delivery: 'd-ask' }), { code: 'not_found' });
});

test('缓冲层释放文件（空闲）时批注缓存一起释放：再用时重新从盘上读', async (t) => {
  const { buffer, comments, id, state } = await start(t, { idleMs: 50 });
  const created = await comments.create(id, { anchor: '', label: 'Whole board', text: '第一条' });
  assert.equal((await comments.list(id)).threads.length, 1);
  await waitFor(() => buffer.loaded().length === 0, '空闲释放');
  // 释放后盘上的变了（比如另一个进程改的）：再读时看到的是盘上的。
  const saved = { rev: 7, threads: [{ ...created, label: '盘上改的' }] };
  await writeFile(join(state, 'files', id, 'comments.json'), JSON.stringify(saved));
  await waitFor(async () => (await comments.list(id)).rev === 7, '重新读盘');
  assert.equal((await comments.list(id)).threads[0].label, '盘上改的');
  // 之后的改动接在盘上的之后。
  await comments.reply(id, created.id, '接着');
  assert.equal((await comments.list(id)).rev, 8);
});

test('助手直接回复一个从没投递过的线程：投递记录里没有它', async (t) => {
  const { comments, id } = await start(t);
  const thread = await comments.create(id, { anchor: '', label: 'Whole board', text: '没发过' });
  await comments.agentReply(id, thread.id, '助手自己来回复的');
  assert.deepEqual(await comments.deliveries(id), { threads: {}, ask: null });
});
