// 条目的边界：条目账读不了、冷启动时无效的编号、超长的信、投递记录里随知会变的值、旧形状的账。docs/module-api.md 第 10、11 节。
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { deliveryText } from '../plugin/lib/comments.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { toolName } from './support/mock-coda.mjs';
import { assertShape, onElement, roundsOf, versionOf, writeText } from './support/items.mjs';

test('条目账读不了（comments.json 不是完整的 JSON）：不带 item 的写入照常写，结果和以前逐字相同；带 item 的拒绝并说明原因，什么都不写', async (t) => {
  const env = await baselineEnv(t);
  await writeFile(join(env.state, 'files', env.id, 'comments.json'), '{');
  const plain = await writeText(env, '普通写');
  assert.deepEqual(Object.keys(plain), ['written', 'seq', 'hashes']);
  assert.equal(plain.written, true);
  const before = { version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents };
  await assert.rejects(writeText(env, '带编号', { item: 't-aaaaaaaaaaaa#1' }), { code: 'unavailable', effects: 'none', message: /批注记录.*读不了/ });
  assert.deepEqual({ version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents }, before);
});

test('冷启动：状态目录是空的，第一次调用就带不存在的 item，报 not_found，不登记文件、不载入、不产生操作记录和快照', async (t) => {
  const env = await baselineEnv(t, { open: false });
  assert.deepEqual(await readdir(env.state), []);
  const input = { file: FILE, item: 't-missing#1', writes: [{ op: 'set', path: 'elements/n1', data: { type: 'note', x: 0, y: 0, w: 10, h: 10, text: 'x' }, ifMatch: null }] };
  await assert.rejects(env.call('write', input), { code: 'not_found', effects: 'none' });
  assert.deepEqual(await readdir(env.state), [], '什么状态都没产生');
  assert.deepEqual(env.buffer.loaded(), []);
});

test('已登记的文件上带无效的 item：同样在载入之前就拒绝，不载入缓冲层', async (t) => {
  const env = await baselineEnv(t);
  await env.buffer.flush(env.id);
  const ops = await readFile(join(env.state, 'files', env.id, 'ops.jsonl'), 'utf8').catch(() => '');
  await assert.rejects(writeText(env, 'x', { item: 't-missing#1' }), { code: 'not_found' });
  assert.equal(await readFile(join(env.state, 'files', env.id, 'ops.jsonl'), 'utf8').catch(() => ''), ops);
});

test('信的固定部分（不含批注正文）就超出 4000 字：拼装直接抛 invalid，不拼出超长的文字；正常的一条、几条照旧', () => {
  const thread = { id: 't-a', label: 'x', location: {}, messages: [{ author: { kind: 'person' }, text: '正文' }] };
  const item = (n, path) => ({ item: `t-a#${n}`, path, thread, documents: null, format: boardFormat });
  assert.throws(() => deliveryText({ letter: 'l-0123456789ab', items: [item(1, `${'a'.repeat(4100)}.board.json`)], toolName }), { code: 'invalid', message: /信.*固定/ });
  assert.throws(() => deliveryText({ letter: 'l-0123456789ab', items: [item(1, `${'a'.repeat(1900)}.board.json`), item(2, `${'b'.repeat(1900)}.board.json`)], toolName }), { code: 'invalid' });
  assert.ok(deliveryText({ letter: 'l-0123456789ab', items: [item(1, 'a.board.json'), item(2, 'b.board.json')], toolName }).length <= 4000);
  // 固定部分放得下、正文很长：截断，照旧不超过上限。
  const long = { ...thread, messages: [{ author: { kind: 'person' }, text: '长'.repeat(6000) }] };
  assert.ok(deliveryText({ letter: 'l-0123456789ab', items: [{ ...item(1, 'a.board.json'), thread: long }], toolName }).length <= 4000);
});

test('投递记录的 chars 是知会文字的长度、deliveries 事件的 rev 是 deliveries.jsonl 的字节数：只钉形状，不钉数值（知会长短跨位数也成立）', async (t) => {
  const env = await baselineEnv(t);
  const events = [];
  await env.buffer.connect(env.id, {}, { send: (event) => events.push(event), end() {} });
  const sizes = [];
  for (const body of ['短', '中'.repeat(700), '长'.repeat(1300)]) {
    const thread = await env.comments.create(env.id, onElement(['e3'], body));
    await env.comments.send(env.id, thread.id, { session: 's1' });
    sizes.push(env.mock.told.at(-1).text.length);
  }
  assert.ok(sizes[0] < 1000 && sizes.at(-1) >= 1000, `跨位数：${sizes}`);
  const { threads } = (await env.svc('GET', `/files/${env.id}/deliveries`)).body;
  const entries = Object.values(threads);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map((entry) => entry.chars), sizes);
  for (const entry of entries) assert.deepEqual(Object.keys(entry), ['at', 'file', 'id', 'by', 'to', 'kind', 'thread', 'chars', 'result']);
  const revs = events.filter((event) => event.type === 'deliveries').map((event) => event.rev);
  assert.equal(revs.length, 3);
  assert.equal(revs.at(-1), Buffer.byteLength(await readFile(join(env.state, 'files', env.id, 'deliveries.jsonl'), 'utf8')), 'rev 是文件长度');
  assert.deepEqual([...revs].sort((x, y) => x - y), revs, '只往前走');
});

test('旧形状的条目账（每轮自带 letter、state 这些字段）照常读：读出来和新形状一样；再交出时补成新形状，旧的一轮保留', async (t) => {
  const env = await baselineEnv(t);
  const thread = { id: 't-0123456789ab', anchor: '', label: '旧账', location: {}, status: 'open', messages: [{ id: 'm-0123456789ab', author: { kind: 'person', name: '我' }, text: '旧账', at: '2026-12-16T08:00:00.000Z' }] };
  const old = { round: 1, letter: 'l-aaaaaaaaaaaa', from: 's1', to: 's2', base: 1, state: 'done', inferred: true, sentAt: '2026-12-16T08:00:00.000Z', startedAt: null, endedAt: '2026-12-16T08:05:00.000Z', versionPoint: 1, reason: null };
  const file = join(env.state, 'files', env.id, 'comments.json');
  await writeFile(file, JSON.stringify({ rev: 3, threads: [thread], rounds: { [thread.id]: [old] } }));
  const [one] = await roundsOf(env, thread);
  assertShape(one, { item: `${thread.id}#1`, state: 'done', inferred: true, to: 's2', letter: 'l-aaaaaaaaaaaa', endedAt: old.endedAt, base: 1 });
  assert.deepEqual(one.letters, [{ letter: 'l-aaaaaaaaaaaa', from: 's1', to: 's2', at: old.sentAt }]);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const stored = JSON.parse(await readFile(file, 'utf8')).rounds[thread.id];
  assert.equal(stored.length, 2);
  for (const round of stored) assert.deepEqual(Object.keys(round).sort(), ['base', 'end', 'letters', 'round']);
  assert.deepEqual((await roundsOf(env, thread)).map((entry) => [entry.round, entry.state]), [[1, 'done'], [2, 'delivered']]);
});
