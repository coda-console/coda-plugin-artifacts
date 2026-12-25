// 页面替挪过宿主的贴纸补写位置（live-board.ts 的 scheduleStickerWrite）不能盖掉别人在它之后写进去的东西。
// 先后全用闸门定：补写已经发出、别人的改动先进模块、补写后到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';

const note = (x) => ({ type: 'note', x, y: 1000, w: 300, h: 300, text: '垫子', color: 'pink' });
const elements = { 'elements/p': note(0), 'elements/q': note(500), 'elements/c': note(1000), 'elements/s': { type: 'sticker', x: 540, y: 1040, size: 48, art: 'star', on: ['q', 500, 1000, 540, 1040] } };
// 把贴纸从 q 挪到 p，顺手给另一张便签换色（用来看页面听到了没有、改动是不是只退了一半）。
const toP = [{ op: 'update', path: 'elements/s', patch: { x: 40, on: ['p', 0, 1000, 40, 1040] } }, { op: 'update', path: 'elements/c', patch: { color: 'blue' } }];
const compute = `(inputs) => inputs.times === 1 ? [] : ${JSON.stringify(toP)}`;

async function scene(t) {
  const env = await adoptPage(t, { compute, elements });
  const view = await env.open();
  const at = (id) => view.doc.value().content.elements.find((one) => one.id === id);
  const sticker = async () => (await env.docs())['elements/s'];
  /** 别人挪了宿主，页面听到了；过一两秒它要把跟过去的贴纸写回去。 */
  const moveHost = async () => {
    await env.others({ op: 'update', path: 'elements/q', patch: { x: 600 } });
    await waitFor(() => at('q').x === 600, '页面看到宿主挪了');
  };
  const check = async () => {
    await view.quiet();
    const s = await sticker();
    assert.deepEqual([s.on[0], s.x, (await env.docs())['elements/c'].color], ['p', 40, 'blue'], '贴纸留在后写的地方');
  };
  return { env, view, at, sticker, moveHost, check };
}

test('点了采纳、提交在路上时页面补写贴纸位置：采纳的改动不被盖', { timeout: 40_000 }, async (t) => {
  const { env, view, at, sticker, moveHost, check } = await scene(t);
  await view.turn(2);
  await moveHost();
  const commit = env.hold('/commit', { before: true });
  const write = env.hold('/write', { before: true });
  const adopting = view.adopt();
  await commit.reached;
  assert.equal(view.doc.getSnapshot().pending, 0, '场景没摆成：提交发出时补写应该还没开始');
  await write.reached;
  assert.equal((await sticker()).x, 540, '场景没摆成：补写还扣着，模块里是老样子');
  commit();
  await waitFor(async () => (await sticker()).on[0] === 'p' && at('c').color === 'blue', '采纳进了模块、页面也听到了');
  write();
  await adopting;
  await check();
});

test('补写已经发出、助手接着改了同一张贴纸：助手的改动不被盖', { timeout: 40_000 }, async (t) => {
  const { env, at, moveHost, check } = await scene(t);
  const write = env.hold('/write', { before: true });
  await moveHost();
  await write.reached;
  await env.others(...toP);
  await waitFor(() => at('c').color === 'blue', '页面听到了助手的改动');
  write();
  await check();
});
