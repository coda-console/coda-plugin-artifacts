// 点了「采纳」以后、提交发出去以前，助手先改了白板：改的是要写的那个字段就不写、请人再看一眼；同一个元素的别的字段照写；人自己没存完的先存，
// 不算别处改的。先后靠扣住人自己的那次保存摆出来（提交要排在它后面）。判断和网页、文档是同一份，见 adopt-race.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';

const note = (x) => ({ type: 'note', x, y: 0, w: 160, h: 160, text: `便签 ${x}`, color: 'yellow' });
const BOARD = { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400) };
// 不管原来在哪，摆到拨到的地方。
const PLACE = '(inputs) => [{ op: "update", path: "elements/b", patch: { x: inputs.times * 100 } }]';
const patch = (id, fields) => ({ op: 'update', path: `elements/${id}`, patch: fields });
const change = (id, fields) => (elements) => elements.map((element) => (element.id === id ? { ...element, ...fields } : element));

/** 人自己的一笔（`own`）还没存上，拨到 5（横坐标 500）就点「采纳」；扣着那次保存的时候 `meanwhile`，再放行。 */
async function race(t, own, meanwhile = async () => {}, compute = PLACE, elements = BOARD) {
  const env = await adoptPage(t, { compute, elements });
  const page = await env.open();
  const release = env.hold('/write', { before: true });
  page.edit(own);
  await page.turn(5);
  assert.equal(page.state().ready, true);
  const adopting = page.adopt();
  await release.reached;
  await meanwhile({ ...env, page });
  assert.deepEqual([page.state().busy, env.sent()], [true, 0], '还没交');
  release();
  await adopting;
  return { env, page };
}
const heard = (page, id, key, value) => waitFor(() => page.docs()[`elements/${id}`][key] === value, '这一页听到了');
const b = async (env) => {
  const { x, color, text } = (await env.docs())['elements/b'];
  return { x, color, text };
};

test('白板：助手先挪了同一个元素，不盖，说一句，再点一次写得进', { timeout: 60_000 }, async (t) => {
  const { env, page } = await race(t, change('a', { color: 'pink' }), async ({ others, page }) => {
    await others(patch('b', { x: 240 }));
    await heard(page, 'b', 'x', 240);
  });
  assert.deepEqual([(await b(env)).x, env.sent()], [240, 0]);
  assert.deepEqual([page.state().news, page.state().busy], ['白板刚变了，效果已经重画，再看一眼', false]);
  await waitFor(() => page.state().ready, '照新的重画了');
  await page.adopt();
  await page.quiet();
  assert.deepEqual([(await b(env)).x, (await env.docs())['elements/a'].color, env.sent()], [500, 'pink', 1]);
});

/* 贴着便签 a 的贴纸：别处挪 a，模块在同一批里替它挪过去；面板要把它放到便签 c 上。 */
const STUCK = { ...BOARD, 'elements/s': { type: 'sticker', x: 40, y: 40, size: 48, art: 'star', on: ['a', 0, 0, 40, 40] } };
const TO_C = '(inputs) => [{ op: "update", path: "elements/s", patch: { x: inputs.times * 88, on: ["c", 400, 0, inputs.times * 88, 40] } }]';
const sticker = async (env) => {
  const { x, on } = (await env.docs())['elements/s'];
  return [x, on[0]];
};

test('白板：助手挪的是贴纸底下的便签，贴纸由模块带过去，不算助手改了贴纸，照旧写进去', { timeout: 60_000 }, async (t) => {
  const { env, page } = await race(t, change('b', { color: 'pink' }), async ({ others, page }) => {
    await others(patch('a', { x: 100, color: 'blue' }));
    await heard(page, 's', 'x', 140);
  }, TO_C, STUCK);
  await page.quiet();
  assert.deepEqual([await sticker(env), page.state().news, env.sent()], [[440, 'c'], null, 1]);
});

test('白板：助手挪了便签，贴纸另外放到了别处，算助手改了贴纸：不盖，说一句', { timeout: 60_000 }, async (t) => {
  const { env, page } = await race(t, change('b', { color: 'pink' }), async ({ others, page }) => {
    await others(patch('a', { x: 100 }), patch('s', { x: 160, on: ['a', 100, 0, 160, 40] }));
    await heard(page, 's', 'x', 160);
  }, TO_C, STUCK);
  assert.deepEqual([await sticker(env), page.state().news, env.sent()], [[160, 'a'], '白板刚变了，效果已经重画，再看一眼', 0]);
});

test('白板：助手改的是同一个元素的别的字段，照旧写进去', { timeout: 60_000 }, async (t) => {
  const { env, page } = await race(t, change('a', { color: 'pink' }), async ({ others, page }) => {
    await others(patch('b', { text: '助手写的' }), patch('c', { x: 900 }));
    await heard(page, 'b', 'text', '助手写的');
  });
  await page.quiet();
  assert.deepEqual([await b(env), page.state().news, env.sent()], [{ x: 500, color: 'yellow', text: '助手写的' }, null, 1]);
});

test('白板：人自己刚挪了同一个元素、还没存完，先存、再采纳，不误拦；点了以后又改了一笔也不拦', { timeout: 60_000 }, async (t) => {
  const { env, page } = await race(t, change('b', { x: 260 }), async ({ page }) => page.edit(change('b', { x: 270 })));
  await page.quiet();
  assert.deepEqual([(await b(env)).x, page.state().news, env.sent()], [500, null, 1]);
});

test('白板：照内容算的，点了以后自己又挪了它，算出来成了另一样：不写，再点一次才写', { timeout: 60_000 }, async (t) => {
  const further = '(inputs, artifact) => [{ op: "update", path: "elements/b", patch: { x: artifact.docs["elements/b"].x + inputs.times * 100 } }]';
  const { env, page } = await race(t, change('a', { color: 'pink' }), async ({ page }) => page.edit(change('b', { x: 230 })), further);
  await page.quiet();
  assert.deepEqual([(await b(env)).x, page.state().news, env.sent()], [230, '白板刚变了，效果已经重画，再看一眼', 0]);
  await waitFor(() => page.state().ready, '照新的重画了');
  await page.adopt();
  await page.quiet();
  assert.deepEqual([(await b(env)).x, env.sent()], [730, 1]);
});
