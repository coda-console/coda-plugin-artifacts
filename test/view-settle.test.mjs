// 看方案的效果之前先规整一遍（whiteboard-core/src/settle.ts）：和模块收下一次采纳的结论要一致（收不收、收下后写进去什么），
// 看到的才就是会写进去的。拿一组歪的元素比两边，模块那边走真的缓冲层（采纳的提交：记为人，按助手写入的规则核对）。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { boardText } from '../plugin/lib/board-format.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { setup } from './support/mock-coda.mjs';

const format = await board.proposal();

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { settleDocuments } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/settle.ts');
hooks.deregister();

const { documents } = boardFormat.parse(JSON.stringify({
  format: 'open-artifacts-whiteboard', version: 1, title: '歪的', items: [
    { id: 'a', type: 'note', x: 0, y: 0, w: 160, h: 120, text: '甲', color: 'yellow' },
    { id: 'b', type: 'shape', kind: 'rounded', x: 300, y: 0, w: 200, h: 100, text: '乙', color: 'green' },
    { id: 't', type: 'text', x: 0, y: 300, text: '丙', size: 'body', color: 'ink' },
    { id: 'ab', type: 'arrow', from: 'a', to: 'b' },
  ],
}));
const doc = (id, more = {}) => ({ ...documents.get(`elements/${id}`), ...more });

/** 这批改动按一次采纳交给模块：不收时为 null，收下时为写完后进文件的文档。 */
async function byModule(t, changes) {
  const env = await setup();
  await writeFile(env.file, boardText(documents));
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 40, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const writes = Object.entries(changes).map(([path, data]) => (data === null ? { op: 'delete', path } : { op: 'set', path, data }));
  try {
    await buffer.write(id, writes, { actor: 'person', session: 's1', guard: true });
  } catch (error) {
    if (error.code === 'invalid') return null;
    throw error;
  }
  return new Map((await buffer.snapshot(id)).documents.filter(({ path }) => boardFormat.isPersisted(path)).map(({ path, data }) => [path, data]));
}
/** `unreadable` 里指的是不是这个路径。 */
const names = (unreadable, path) => unreadable.some((one) => one.path === path);

const CROOKED = {
  '缺了一端的箭头': { 'elements/x': { type: 'arrow', from: 'a' } },
  '两端是同一个的箭头': { 'elements/x': { type: 'arrow', from: 'a', to: 'a' } },
  '连着不存在的元素': { 'elements/x': { type: 'arrow', from: 'a', to: 'zz' } },
  '连着文字（不是盒子）': { 'elements/x': { type: 'arrow', from: 'a', to: 't' } },
  '现成的箭头改去连不存在的': { 'elements/ab': doc('ab', { to: 'zz' }) },
  '箭头连着的元素删了': { 'elements/b': null },
  '箭头连着的元素变成了文字': { 'elements/b': { type: 'text', x: 0, y: 0, text: '乙' } },
  '少写了默认字段': { 'elements/x': { type: 'note', x: 10, y: 10, text: '新' } },
  '没有位置': { 'elements/x': { type: 'note', text: '新' } },
  '位置是文字': { 'elements/a': doc('a', { x: '10' }) },
  '不认识的类型': { 'elements/x': { type: 'widget', x: 0, y: 0 } },
  '不认识的颜色和字段': { 'elements/a': doc('a', { color: 'rainbow', extra: { deep: true } }) },
  '大小太离谱': { 'elements/a': doc('a', { w: 1e9, h: -5 }) },
  '歪过了头': { 'elements/a': doc('a', { tilt: 400, turn: 725 }) },
  '小数很长': { 'elements/a': doc('a', { x: 1 / 3, y: 2 / 7 }) },
  '规整完和现在一样': { 'elements/a': doc('a', { extra: 1 }) },
  '图片没有来源': { 'elements/x': { type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'nope' } },
  '一批里有好有坏': { 'elements/a': doc('a', { x: 50 }), 'elements/x': { type: 'arrow', from: 'a' }, 'elements/y': { type: 'shape', x: 1, y: 2 } },
  '新的箭头连着同一批新加的': { 'elements/x': { type: 'note', x: 900, y: 0, text: '新' }, 'elements/xa': { type: 'arrow', from: 'a', to: 'x', bends: 'no' } },
  '标题和先后': { 'board/meta': { v: 1, title: '  新标题  ', order: ['t', 'zz', 'a', 'a', 'b'] } },
  '只改标题': { 'board/meta': { ...documents.get('board/meta'), title: '新标题' } },
  '标题没带上': { 'board/meta': { v: 1, order: documents.get('board/meta').order } },
  '只换先后': { 'board/meta': { ...documents.get('board/meta'), order: ['t', 'ab', 'b', 'a'] } },
  '删掉一端的同时改这条箭头': { 'elements/b': null, 'elements/ab': doc('ab', { dash: true }) },
  '删掉一端和这条箭头': { 'elements/b': null, 'elements/ab': null },
  '删掉一端，箭头改接到新加的盒子': { 'elements/b': null, 'elements/x': { type: 'note', x: 900, y: 0, text: '新' }, 'elements/ab': doc('ab', { to: 'x' }) },
};
for (const [name, changes] of Object.entries(CROOKED)) test(`歪的元素：${name}`, async (t) => {
  const settled = settleDocuments(documents, new Map(Object.entries(changes)));
  const whole = await byModule(t, changes);
  assert.equal(settled.unreadable.length > 0, whole === null, `模块${whole === null ? '不收' : '收下了'}，视图报放不进的是 ${JSON.stringify(settled.unreadable.map((one) => one.path))}`);
  // 放得进的那部分：模块收得下，写进去的和看到的一样。
  const rest = Object.fromEntries(Object.entries(changes).filter(([path]) => !names(settled.unreadable, path)));
  const after = whole ?? (await byModule(t, rest));
  assert.notEqual(after, null, '把放不进的去掉之后模块还是不收');
  const mine = new Map([...documents].filter(([path]) => boardFormat.isPersisted(path)));
  for (const [path, data] of settled.changes) data === null ? mine.delete(path) : mine.set(path, data);
  // board/meta 的先后由模块补（新加的排在最后，画的时候也是这样排），没碰它时只比元素。
  if (!('board/meta' in rest)) for (const board of [mine, after]) board.delete('board/meta');
  assert.deepEqual(Object.fromEntries(mine), Object.fromEntries(after));
  for (const [path, data] of settled.changes) assert.notDeepEqual(data, documents.get(path) ?? null, `${path} 没变，不该算改动`);
});

test('连着不存在元素的箭头是放不进，不是把现有的箭头删掉', () => {
  const settled = settleDocuments(documents, new Map([['elements/ab', doc('ab', { to: 'zz' })]]));
  assert.deepEqual(settled, { changes: new Map(), unreadable: [{ path: 'elements/ab', what: '箭头' }] });
  // 面板自己删掉了一端：箭头跟着走。
  assert.deepEqual(settleDocuments(documents, new Map([['elements/b', null]])), { changes: new Map([['elements/b', null], ['elements/ab', null]]), unreadable: [] });
});

test('面板改不了白板标题：算放不进，写明原因', () => {
  const meta = documents.get('board/meta');
  const { changes, unreadable } = settleDocuments(documents, new Map([['board/meta', { ...meta, title: '新标题' }]]));
  assert.equal(changes.size, 0);
  assert.equal(unreadable[0].path, 'board/meta');
  assert.match(unreadable[0].reason, /标题.*撤销/);
  assert.equal(unreadable[0].what, '新的白板标题');
});

test('面板改标题：原因要传到助手那里（视图拼上报的话在另一个文件里）', async (t) => {
  const panel = {
    id: 'p-1', thread: 't-1', title: '起名', controls: [{ id: 'on', kind: 'toggle', label: '改名', value: false }], presets: [], adopted: [],
    compute: '() => [{ op: "update", path: "board/meta", patch: { title: "新标题" } }]',
  };
  const troubles = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith('/trouble')) troubles.push(JSON.parse(init.body));
    return new Response(JSON.stringify(url.endsWith('/proposals') ? { rev: 1, proposals: [panel] } : {}), { status: 200 });
  };
  const link = connectProposals({ id: 'f', session: 's', format, spawn: nodeSpawn });
  t.after(() => {
    link.close();
    globalThis.fetch = original;
  });
  const listed = new Promise((resolve) => link.capability.onChange(() => link.capability.list().length > 0 && resolve()));
  link.take({ type: 'snapshot', epoch: 'e', seq: 1, version: 1, documents: [] });
  await listed;
  const artifact = { docs: Object.fromEntries(documents), boxes: {} };
  await assert.rejects(link.capability.compute('p-1', { on: true }, artifact, { settle: settleDocuments }), { code: 'invalid', message: /标题放不进白板/ });
  assert.equal(troubles.length, 1);
  assert.match(troubles[0].message, /标题.*撤销/);
});

test('没有歪的：原样交回，不多不少', () => {
  const changes = new Map([['elements/a', doc('a', { x: 40 })], ['elements/t', null]]);
  assert.deepEqual(settleDocuments(documents, changes), { changes, unreadable: [] });
});

test('放不进白板的说得出是哪个：在白板上的说它写着什么，新加的说是什么', () => {
  const { unreadable } = settleDocuments(documents, new Map([['elements/a', doc('a', { x: 'x' })], ['elements/x', { type: 'arrow', from: 'a' }], ['elements/y', { type: 'widget' }]]));
  assert.deepEqual(unreadable.map((one) => one.what), ['便签「甲」', '新加的箭头', '新加的内容']);
});
