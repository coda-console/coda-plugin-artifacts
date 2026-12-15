// 缓冲层按格式适配器规整：内存和写出的文件一致，版本和文件对得上（悬空箭头、OA 补的默认字段、元素顺序）。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { readJson, setup, waitFor } from './support/mock-coda.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };

async function open(t, env) {
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  return { buffer, id, events };
}
const persisted = (snapshot) => Object.fromEntries(snapshot.documents.filter((doc) => doc.path === 'board/meta' || doc.path.startsWith('elements/')).map((doc) => [doc.path, doc.data]));

test('删掉连着箭头的元素：悬空箭头同一批一起删、记在人的名下，另推给视图；写回、重新载入后不多出外部版本', async (t) => {
  const env = await setup();
  const first = await open(t, env);
  const receipt = await first.buffer.write(first.id, [{ op: 'delete', path: 'elements/e4' }], { actor: 'person', session: 's1', origin: 'view-1' });
  // e6（e3→e4）、e7（e4→e5）悬空；order 去掉它们。
  assert.deepEqual(Object.keys(receipt.documents).sort(), ['board/meta', 'elements/e4', 'elements/e6', 'elements/e7']);
  const changes = first.events.filter((event) => event.type === 'change');
  assert.deepEqual(changes.map((event) => [event.origin, event.actor, Object.keys(event.changes).sort()]), [
    ['view-1', 'person', ['elements/e4']],
    [null, 'person', ['board/meta', 'elements/e6', 'elements/e7']],
  ]);
  const history = await readHistory(env.state, first.id);
  assert.deepEqual(history.versions.map((v) => [v.v, v.actor, v.entries.map((entry) => entry.path).sort()]), [
    [1, 'external', history.versions[0].entries.map((entry) => entry.path).sort()],
    [2, 'person', ['board/meta', 'elements/e4', 'elements/e6', 'elements/e7']],
  ]);
  const expected = persisted(await first.buffer.snapshot(first.id));
  await first.buffer.close();
  const items = (await readJson(env.file)).items.map((item) => item.id);
  assert.equal(items.includes('e6') || items.includes('e7'), false, '文件里也没有');
  const again = await open(t, env);
  assert.deepEqual(persisted(await again.buffer.snapshot(again.id)), expected, '重新载入后和内存一致');
  assert.equal((await readHistory(env.state, again.id)).head, 2, '没有多出载入版本');
});

test('agent 新建元素没列进 order、字段不全：order 和 OA 补的默认值记在同一批，重新载入后不多出外部版本', async (t) => {
  const env = await setup();
  const first = await open(t, env);
  await first.buffer.write(first.id, [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '新的' }, ifMatch: null }], { actor: 'agent', session: 's1' });
  const snapshot = await first.buffer.snapshot(first.id);
  assert.equal(snapshot.documents.find((doc) => doc.path === 'board/meta').data.order.at(-1), 'n1');
  assert.equal(snapshot.documents.find((doc) => doc.path === 'elements/n1').data.size, 'body', 'OA 补上的默认字段');
  const expected = persisted(snapshot);
  await first.buffer.close();
  const again = await open(t, env);
  assert.deepEqual(persisted(await again.buffer.snapshot(again.id)), expected);
  assert.equal((await readHistory(env.state, again.id)).head, 2);
});

test('外部删了元素，内存里没写回的新箭头连着它：合并时一并删掉，记在外部的这一批里', async (t) => {
  const env = await setup();
  const { buffer, id, events } = await open(t, env);
  const arrow = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e6').data;
  await buffer.write(id, [{ op: 'set', path: 'elements/a1', data: { ...arrow, from: 'e3', to: 'e8' } }], { actor: 'person', session: 's1', origin: 'view-1' });
  const value = JSON.parse(await readFile(env.file, 'utf8'));
  value.items = value.items.filter((item) => item.id !== 'e8' && item.id !== 'e9');
  await writeFile(`${env.file}.external`, JSON.stringify(value, null, 2));
  await rename(`${env.file}.external`, env.file);
  await waitFor(() => events.some((event) => event.type === 'change' && event.actor === 'external' && 'elements/a1' in event.changes), '外部合并');
  const external = events.find((event) => event.type === 'change' && event.actor === 'external');
  assert.equal(external.changes['elements/a1'], null);
  assert.equal(external.changes['elements/e8'], null);
  await buffer.flush(id); // 排在合并（推事件之后才记版本）后面
  const snapshot = await buffer.snapshot(id);
  assert.equal(snapshot.documents.some((doc) => doc.path === 'elements/a1'), false);
  const history = await readHistory(env.state, id);
  const merged = history.versions.at(-1);
  assert.equal(merged.actor, 'external');
  assert.ok(merged.entries.some((entry) => entry.path === 'elements/a1' && entry.after === null && entry.normalized));
  // 内存和文件一致了：没有还没写回的改动。
  assert.equal((await buffer.snapshot(id)).saved, true);
});

test('agent 写的箭头连着不在的元素、恢复的箭头连着已删的元素：写进文件时会被丢掉，整批以 invalid 拒绝，什么也不写', async (t) => {
  const env = await setup();
  const { buffer, id } = await open(t, env);
  const arrow = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e6').data;
  await assert.rejects(
    buffer.write(id, [{ op: 'set', path: 'elements/a1', data: { ...arrow, from: 'e3', to: 'nope' }, ifMatch: null }], { actor: 'agent', session: 's1' }),
    { code: 'invalid', message: /elements\/a1：写进文件时会被丢掉/ },
  );
  assert.equal((await buffer.snapshot(id)).documents.some((doc) => doc.path === 'elements/a1'), false);
  // 删 e4（e6、e7 一并删掉），再只恢复箭头 e6：它连着的 e4 不在，拒绝。
  await buffer.write(id, [{ op: 'delete', path: 'elements/e4' }], { actor: 'person', session: 's1' });
  const head = (await readHistory(env.state, id)).head;
  await assert.rejects(buffer.restore(id, { version: 1, paths: ['elements/e6'], actor: 'person', session: 's1' }), { code: 'invalid' });
  assert.equal((await readHistory(env.state, id)).head, head, '没有新版本');
  // 连同 e4 一起恢复就行。
  assert.deepEqual((await buffer.restore(id, { version: 1, paths: ['elements/e4', 'elements/e6'], actor: 'person', session: 's1' })).changed, ['elements/e4', 'elements/e6']);
});

test('board/meta 也换成写出再读回的样子（空标题、order 不是数组、被删掉）：回执、版本记录、文件、内存四处一致，重新载入后不多出外部版本', async (t) => {
  const cases = {
    空标题: (meta) => ({ op: 'set', path: 'board/meta', data: { ...meta, title: '' } }),
    'order 不是数组': (meta) => ({ op: 'set', path: 'board/meta', data: { ...meta, order: 'e3' } }),
    删掉: () => ({ op: 'delete', path: 'board/meta' }),
  };
  for (const [name, op] of Object.entries(cases)) {
    const env = await setup();
    const first = await open(t, env);
    const before = (await first.buffer.snapshot(first.id)).documents.find((doc) => doc.path === 'board/meta').data;
    const receipt = await first.buffer.write(first.id, [op(before)], { actor: 'person', session: 's1', origin: 'view-1' });
    const meta = receipt.documents['board/meta'];
    assert.ok(meta && typeof meta.title === 'string' && Array.isArray(meta.order), `${name}：回执里是读回的 meta`);
    const history = await readHistory(env.state, first.id);
    assert.deepEqual(history.versions.at(-1).entries.find((entry) => entry.path === 'board/meta').after, meta, `${name}：版本记录`);
    assert.deepEqual((await stateAt(env.state, first.id, history.head, history)).get('board/meta'), meta, `${name}：重放版本记录`);
    assert.deepEqual(persisted(await first.buffer.snapshot(first.id))['board/meta'], meta, `${name}：内存`);
    await first.buffer.close();
    assert.equal((await readJson(env.file)).title, meta.title, `${name}：文件`);
    const again = await open(t, env);
    assert.deepEqual(persisted(await again.buffer.snapshot(again.id))['board/meta'], meta, `${name}：重新载入`);
    assert.equal((await readHistory(env.state, again.id)).head, history.head, `${name}：没有多出载入版本`);
  }
});

test('order 前面有 800 个不存在的编号、后面是倒序的元素：先去掉不存在的再交给 OA，回执、版本记录、文件、内存都是倒序，不算超限', async (t) => {
  const env = await setup();
  const first = await open(t, env);
  const before = (await first.buffer.snapshot(first.id)).documents.find((doc) => doc.path === 'board/meta').data;
  const reversed = Object.keys(persisted(await first.buffer.snapshot(first.id))).filter((path) => path.startsWith('elements/')).map((path) => path.slice('elements/'.length)).reverse();
  assert.equal(reversed.length, 12);
  const ghosts = Array.from({ length: 800 }, (_, index) => `ghost${index}`);
  // agent 的写：不经人的写入那一步 order 合并（那里已经去掉不存在的），原样到规整。
  const receipt = await first.buffer.write(first.id, [{ op: 'set', path: 'board/meta', data: { ...before, order: [...ghosts, ...reversed] } }], { actor: 'agent', session: 's1' });
  assert.deepEqual(receipt.documents['board/meta'].order, reversed, '回执');
  const history = await readHistory(env.state, first.id);
  assert.deepEqual(history.versions.at(-1).entries.find((entry) => entry.path === 'board/meta').after.order, reversed, '版本记录');
  const snapshot = await first.buffer.snapshot(first.id);
  assert.deepEqual(persisted(snapshot)['board/meta'].order, reversed, '内存');
  assert.equal(snapshot.problem, null, '不算超限');
  await first.buffer.flush(first.id);
  assert.equal((await first.buffer.snapshot(first.id)).problem, null, '写回后也不算超限');
  await first.buffer.close();
  assert.deepEqual((await readJson(env.file)).items.map((item) => item.id), reversed, '文件');
});
