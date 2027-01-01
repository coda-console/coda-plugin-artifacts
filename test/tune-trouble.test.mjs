// 拨完当场提醒：「这样拨，「付款」和「下单」压住了　看看」（editor-kit/src/proposals.ts 的 consider、tune/body.ts 的 trouble）。
// 白板的判法是 plugin/lib/formats/board-troubles.mjs，和试跑脚本同一份；网页量的那几样由框答（frame/inside-tune.ts，真的画面在 scripts/html-steps-tune.mjs）。
// 只说多出来的，停手才查，先看着别的一档时不说，不拦采纳。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardTroubles } from '../plugin/lib/formats/board-troubles.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { adoptPage } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { webPage } from './support/tune-web.mjs';

const { panelBody } = await editorSource()('editor-kit/src/tune/body');
const calm = () => new Promise((resolve) => setTimeout(resolve, 600));
const pick = (id, label, more = {}) => ({ id, kind: 'toggle', label, value: false, ...more });
const said = (proposal, state, asides) => panelBody({ proposal, thread: undefined, state, asides, stands: false, restChanges: false, version: 1, redo: 'idle', canEdit: true, unsure: '', enabled: () => true }).trouble;

test('停了的一块：只说为什么停，不提醒、不请重做；旋钮还在、动不了，采纳点不了', () => {
  const proposal = { id: 'p', title: '摆一摆', thread: 't', version: 1, adopted: [], controls: [pick('grow', '放大')] };
  const state = { inputs: { grow: true }, dirty: true, ready: true, skipped: 0, vague: false, busy: false, news: '刚才那次没写进去', problem: '算不出来', unsure: 1, adopted: null, last: null };
  const asides = { many: null, idle: {}, trouble: { words: '压住了', at: ['a'], more: 0 }, looking: false };
  const body = (ended) => panelBody({ proposal, thread: undefined, state, asides, stands: false, restChanges: true, version: 9, redo: 'idle', canEdit: true, ended, unsure: '不确定', enabled: () => true });
  assert.ok(!body(null).readOnly && body(null).canAdopt && body(null).stale && body(null).trouble);
  const { note, trouble, stale, readOnly, canAdopt, controls } = body('文件换过，这一块停了');
  assert.deepEqual([note, trouble, stale, readOnly, canAdopt], [{ text: '文件换过，这一块停了', tone: 'problem' }, null, null, true, false]);
  assert.equal(controls.length, 1);
});

/* ---- 白板 ---- */
const note = (x, y, text, more = {}) => ({ type: 'note', x, y, w: 160, h: 120, text, color: 'yellow', ...more });
const CONTROLS = [pick('grow', '放大'), pick('near', '靠近'), pick('far', '往外'), pick('paint', '标蓝')];
const COMPUTE = `(inputs, artifact, kit) => kit.merge(
  inputs.grow ? kit.set('a', { w: 190 }) : [],
  inputs.near ? kit.moveTo({ b: { x: 170 } }) : [],
  inputs.far ? kit.moveTo({ c: { x: 900 } }) : [],
  inputs.paint ? kit.set('a', { color: 'blue' }) : [],
)`;
const ELEMENTS = {
  'elements/s': { type: 'container', x: -20, y: 300, w: 700, h: 300, text: '阶段一', color: 'blue' },
  'elements/a': note(0, 0, '付款'),
  'elements/b': note(200, 0, '下单'),
  'elements/c': note(40, 340, '一句很长很长很长的话说不完'),
};
const onBoard = async (t, elements = ELEMENTS) => {
  const env = await adoptPage(t, { elements, controls: CONTROLS, compute: COMPUTE });
  const page = await env.open();
  await waitFor(() => page.idle(), '歇下来');
  return { ...env, page, said: () => said(page.panel().proposal, page.state(), page.panel().asides), move: async (inputs) => (page.move(inputs), waitFor(() => page.idle(), '算完')) };
};

test('白板：两个各自没事、合起来压住了：停手以后提醒，放回一个就没；不拦采纳', async (t) => {
  const { page, said, move, docs } = await onBoard(t);
  await move({ grow: true });
  await calm();
  assert.equal(said(), null, '只放大没事');
  await move({ near: true });
  assert.equal(said(), null, '停手以后才说');
  await waitFor(() => said() !== null, '提醒');
  assert.deepEqual(said(), { text: '这样拨，「付款」和「下单」压住了', go: true, hidden: false });
  await move({ grow: false });
  await waitFor(() => said() === null, '放回就没');
  // 跑出分区；几处一起时说最厉害的那一处。
  await move({ far: true });
  await waitFor(() => said()?.text === '这样拨，「一句很长很长很长的话…」跑出了「阶段一」', '跑出分区');
  await move({ grow: true });
  await waitFor(() => said()?.text === '这样拨，「一句很长很长很长的话…」跑出了「阶段一」，还有 1 处', '还有一处');
  await page.adopt();
  await page.quiet();
  const now = await docs();
  assert.deepEqual([now['elements/a'].w, now['elements/b'].x, said()], [190, 170, null], '照样采纳');
});

test('白板：本来就压着的不说，多压一处才说；恢复就没', async (t) => {
  const { page, said, move } = await onBoard(t, { ...ELEMENTS, 'elements/a': note(80, 0, '付款') });
  await move({ paint: true });
  await calm();
  assert.equal(said(), null);
  await move({ grow: true });
  await calm();
  assert.equal(said(), null, '还是那两样，压得更深也不说');
  await move({ far: true });
  await waitFor(() => said() !== null, '多出来的');
  page.reset();
  assert.equal(said(), null);
});

test('白板：先看着别的一档时不说这一档的，移开又在；点「看看」先回到选着的', async (t) => {
  const { page, said, move } = await onBoard(t);
  await move({ grow: true });
  page.panel().peek({ near: true });
  await waitFor(() => page.drawn().elements.find((one) => one.id === 'b').x === 170, '先看');
  await calm();
  assert.equal(said(), null, '先看的不提醒');
  page.panel().peek(null);
  await waitFor(() => page.drawn().elements.find((one) => one.id === 'b').x === 200, '回去');
  await move({ near: true });
  await waitFor(() => said() !== null, '提醒');
  page.panel().peek({ near: false });
  await waitFor(() => said().hidden, '藏起来');
  page.panel().peek(null);
  await waitFor(() => !said().hidden, '又在');
  page.panel().peek({ near: false });
  await waitFor(() => said().hidden, '停在别的上');
  page.panel().seek();
  assert.deepEqual([page.drawn().elements.find((one) => one.id === 'b').x, page.panel().peeking], [170, false], '先回到选着的');
});

test('白板：大小照画出来量的算；没给量的才估', () => {
  const docs = { 'elements/a': note(0, 0, '短', { h: 40 }), 'elements/b': note(0, 200, '乙') };
  const changes = { 'elements/a': { ...docs['elements/a'], text: '长'.repeat(200) } };
  const over = (drawn) => boardTroubles(boardKit, { docs, boxes: { a: { x: 0, y: 0, w: 160, h: 44 } } }, changes, drawn).map(({ kind, at }) => [kind, ...at]);
  assert.deepEqual(over({}), [['over', 'a', 'b']]);
  assert.deepEqual(over({ a: { x: 0, y: 0, w: 160, h: 120 } }), []);
  assert.deepEqual(boardTroubles(boardKit, { docs, boxes: {} }, { 'elements/n': note(20, 220, '新') }, {}).map(({ at }) => at), [['b', 'n']], '新加的');
  assert.deepEqual(boardTroubles(boardKit, { docs, boxes: {} }, { 'elements/b': null }, {}), []);
});

test('白板：出了分区还跨着它的边的，只说出了分区', () => {
  const docs = { 'elements/s': ELEMENTS['elements/s'], 'elements/c': ELEMENTS['elements/c'] };
  const moved = (x) => boardTroubles(boardKit, { docs, boxes: {} }, { 'elements/c': { ...docs['elements/c'], x } }).map(({ kind, at }) => [kind, ...at]);
  assert.deepEqual(moved(600), [['out', 'c', 's']]);
  assert.deepEqual(moved(300), [], '还在里面');
});

/* ---- 网页 ---- */
const PAGE = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { width: 300px; color: red; }\n</style>\n<div class="card">内容</div>\n';
const PANEL = { at: '内容', controls: [{ id: 'w', kind: 'slider', label: '宽', min: 100, max: 900, step: 100, value: 300 }], compute: `(inputs, artifact) => {
  const text = artifact.docs['text/body'].text;
  const next = text.replace(/width: \\d+px/, 'width: ' + inputs.w + 'px');
  return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
}` };
const width = (text) => Number(/width: (\d+)px/.exec(text)[1]);
/** 框里量到的：画面 400 宽；窄于 200 时第 2 样的字被切掉。`already`：本来就切着的。 */
const frameOf = (state = {}) => ({
  said: (ask, text) => ('flaws' in ask ? [[state.view ?? 400, Math.max(0, width(text) - 400)], width(text) > 400 ? [7] : [], [...(state.already ?? []), ...(width(text) < 200 ? [2] : [])]] : [[]]),
});

test('网页：比屏幕宽了、有字被切掉了当场说；点「看看」滚过去描一下', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [PANEL], frame: frameOf({ already: [5] }) });
  const page = await env.open();
  const panel = page.panel();
  const listed = page.listed()[0];
  const now = () => said({ ...listed, controls: PANEL.controls, presets: [], thread: 't', adopted: [] }, panel.state(), panel.asides());
  await calm();
  panel.set('w', 500);
  await waitFor(() => now()?.text === '这样拨，页面比屏幕宽了', '宽了');
  panel.seek();
  await waitFor(() => page.rings.at(-1)?.ms > 0, '描一下');
  assert.deepEqual([page.reveals, page.rings.at(-1).at, page.rings.at(-1).kind], [[7], [7], 'changed']);
  panel.set('w', 200);
  await waitFor(() => now() === null, '不宽了');
  panel.set('w', 100);
  await waitFor(() => now()?.text === '这样拨，有字被切掉了', '切掉了');
  assert.deepEqual(panel.asides().trouble.at, [2], '本来就切着的不算');
  panel.adopt();
  await env.onDisk(PAGE.replace('300px', '100px'));
  await waitFor(() => now() === null, '采纳了');
  // 采纳以后再拨，跟采纳后的样子比。
  await calm();
  panel.set('w', 600);
  await waitFor(() => now()?.text === '这样拨，页面比屏幕宽了', '又宽了');
});

test('网页：本来就宽的不说；量的那会儿画面不一样宽、没量到原来的，都不说', async (t) => {
  const state = {};
  const env = await webPage(t, { content: PAGE.replace('300px', '500px'), panels: [PANEL], frame: frameOf(state) });
  let page = await env.open();
  let panel = page.panel();
  await calm();
  panel.set('w', 700);
  await calm();
  assert.equal(panel.asides().trouble, null, '本来就宽');
  panel.reset();
  await env.person(PAGE);
  await waitFor(() => page.seen() === PAGE, '换新');
  await calm();
  state.view = 390;
  panel.set('w', 500);
  await calm();
  assert.equal(panel.asides().trouble, null, '转了屏');
  panel.reset();
  await calm();
  panel.set('w', 600);
  await waitFor(() => panel.asides().trouble, '照新的宽重新量过');
});
