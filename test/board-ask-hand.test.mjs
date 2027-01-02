// 白板上「请助手做」说的是谁（whiteboard-editor/src/chrome/ask.ts）：就是手上选中的那几样；选不住的几个字，开了卡片、字放下以后说的还是它们，不悄悄换成整张；换到外面一圈就是选中它。
// 选中、白板、三问都是真的；卡片背后那一份只记下页面交的是什么，画面和批注用替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as asking from '../plugin/lib/board/useful.mjs';
import { editorSource } from './support/editor.mjs';

const EDITOR = 'whiteboard-editor/src/';
const world = (globalThis.__askHand = { asking, hints: [], comments: { open: null, adding: false, available: true }, heard: [] });
const load = editorSource({
  'ui/src/index': 'export const toast = { add() {} };',
  'editor-kit/src/ask/react': `
    const store = (state) => { const all = new Set(); return { getState: () => state, setState: (next) => { const before = state; state = { ...state, ...next }; for (const one of all) one(state, before); }, subscribe: (one) => (all.add(one), () => all.delete(one)) }; };
    export const createAsk = (host) => {
      const cards = store({ full: null, away: false });
      const desk = { store: cards, host, turned: [], stop() {}, open: () => cards.setState({ full: host.now() }), close: () => cards.setState({ full: null }), follow: () => cards.setState({ full: host.now() }), turn: (anchor) => desk.turned.push(anchor) };
      return desk;
    };
    export const createStrips = () => ({ store: store({ n: 0 }), start() {}, stop() {}, touched() {} });
    export const createShelf = () => ({ panelOf: () => null, taken: () => false, stop() {} });
    export const watchCover = () => ({ height: () => 0, look() {}, stop() {} });`,
  'editor-kit/src/chrome/facts': 'export const touchLayout = () => false;',
  [`${EDITOR}services/session`]: 'export const maybeSession = () => ({ canEdit: true, asking: globalThis.__askHand.asking }); export const session = maybeSession;',
  [`${EDITOR}services/navigation`]: 'export const revealBox = () => {};',
  [`${EDITOR}canvas/surface`]: 'export const surfaceRef = { current: null };',
  [`${EDITOR}elements/embed-control`]: 'export const focusBoardHome = () => {}; export const isInSelectionBar = () => false;',
  [`${EDITOR}collab/comments`]: `const state = globalThis.__askHand;
    export const useComments = { getState: () => state.comments, subscribe: (one) => (state.heard.push(one), () => {}) };
    export const boardComments = { wholeArtifact: () => ({ anchor: '', label: '整块白板', location: {} }), canComment: () => true, labelOf: ({ label }) => label, isWhole: () => false };`,
  [`${EDITOR}collab/proposal-panel`]: 'export const openPanel = () => {};',
  [`${EDITOR}collab/restore-points`]: 'export const goBefore = () => {};',
  [`${EDITOR}state/looking-back`]: 'export const lookingBack = () => globalThis.__askHand.old === true; export const useLookingBack = { subscribe: () => () => {} };',
  [`${EDITOR}chrome/read`]: 'export const busyNow = () => false;',
  // 正打着字、选着几个字时，手上的是那几个字。
  [`${EDITOR}chrome/act`]: `import { useSelection } from '${new URL(`../vendor/open-artifacts/packages/${EDITOR}state/selection.ts`, import.meta.url)}';
    export const sayTarget = () => { const { ids, editing } = useSelection.getState(); return editing ? { kind: 'part', id: editing.id } : ids.length > 0 ? { kind: 'elements', ids } : { kind: 'board' }; };`,
  [`${EDITOR}collab/say`]: `import { anchorOn } from '${new URL(`../vendor/open-artifacts/packages/${EDITOR}collab/board-places.ts`, import.meta.url)}';
    export const draftFor = (target) => target.kind === 'part' ? { anchor: 'words', label: '「三发」', location: { ids: [target.id], part: 'text', start: 1, end: 3 } } : anchorOn(target.ids);`,
});
const core = await load('whiteboard-core/src/index');
const { useBoard } = await load(`${EDITOR}state/board`);
const { useSelection } = await load(`${EDITOR}state/selection`);
const { useShownBoard } = await load(`${EDITOR}state/shown-board`);
const { connectAsk, askButton, useAsking } = await load(`${EDITOR}chrome/ask`);
const { anchorOn } = await load(`${EDITOR}collab/board-places`);
const { MAX_ANCHOR_ITEMS } = core;
globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);

const note = (id, text, x, y = 60) => ({ id, type: 'note', x, y, w: 180, h: 100, color: 'yellow', text });
const ELEMENTS = [{ id: 'z', type: 'container', x: 0, y: 0, w: 480, h: 300, text: '发版' }, note('n1', '周三发版，阿宁盯着测试', 40), note('n2', '', 260), note('n3', '外面的', 800)].map((one) => core.normalizeElement(one));
const place = (elements) => {
  const content = { elements };
  useShownBoard.setState({ board: { content } });
  useBoard.setState({ board: { content }, byId: new Map(elements.map((one) => [one.id, one])) });
};

/** 接上一块板；回答卡片背后那一份和底边那颗。 */
function open(t, elements = ELEMENTS) {
  Object.assign(world, { old: false, hints: [], comments: { open: null, adding: false, available: true } });
  useSelection.setState({ ids: [], editing: null, layer: null, marquee: null });
  place(elements);
  const stop = connectAsk({ hint: (text) => world.hints.push(text), layout: { get: () => ({ wide: true }), subscribe: () => () => {} } }, {});
  t.after(stop);
  const { ask } = useAsking.getState().now;
  const about = () => { const { full } = ask.store.getState(); return full && [full.kind, full.name]; };
  return { ask, about, pick: (...ids) => useSelection.setState({ ids }) };
}

test('说的是手上选中的那一处，不自动换大；没选是整块', (t) => {
  const { ask, about, pick } = open(t);
  ask.open();
  assert.deepEqual(about(), ['whole', '整块白板']);
  pick('n1');
  assert.deepEqual(about(), ['note', '便签「周三发版，阿宁盯…」'], '开着时选了别的，跟着换');
  pick('n2');
  assert.deepEqual(about(), ['note', '便签'], '没字的只写是什么');
  pick('n1', 'n3');
  assert.deepEqual(about(), ['several', '选中的 2 样']);
  pick('z');
  assert.deepEqual(about(), ['frame', '一个分区「发版」']);
  pick();
  assert.deepEqual(about(), ['whole', '整块白板']);
});

test('选着几个字时开卡片：字放下了，说的还是那几个字；选了别的才换；关了再开是整张', (t) => {
  const { ask, about, pick } = open(t);
  useSelection.setState({ ids: ['n1'], editing: { kind: 'element', id: 'n1' } });
  ask.open();
  assert.equal(useSelection.getState().editing, null);
  assert.deepEqual(about(), ['words', '「三发」']);
  place([...ELEMENTS]); // 板上别处变了
  assert.deepEqual(about(), ['words', '「三发」']);
  pick('n3');
  assert.deepEqual(about(), ['note', '便签「外面的」']);
  ask.close();
  useSelection.setState({ ids: ['n1'], editing: { kind: 'element', id: 'n1' } });
  ask.open();
  ask.close();
  ask.open();
  assert.deepEqual(about()[0], 'note');
});

test('外面一圈：几个字 → 整张便签 → 这个分区 → 整块白板，每一步都是真的选中', (t) => {
  const { ask, about } = open(t);
  useSelection.setState({ ids: ['n1'], editing: { kind: 'element', id: 'n1' } });
  ask.open();
  const seen = [];
  for (let at = ask.host.now(); at; at = ask.host.outer(at)) {
    ask.host.select(at.anchor);
    seen.push([at.short ?? at.name, ...about(), useSelection.getState().ids.join()]);
  }
  assert.deepEqual(seen, [['「三发」', 'words', '「三发」', 'n1'], ['整张便签', 'note', '便签「周三发版，阿宁盯…」', 'n1'], ['这个分区', 'frame', '一个分区「发版」', 'z'], ['整块白板', 'whole', '整块白板', '']]);
});

test('换成说那几个字：一步到位，中间不先变成整张（写着的话会跟着它搬）', (t) => {
  const { ask, pick } = open(t), seen = [];
  useSelection.setState({ ids: ['n1'], editing: { kind: 'element', id: 'n1' } });
  const words = ask.host.now().anchor;
  useSelection.setState({ editing: null });
  pick('n3');
  ask.open();
  ask.store.subscribe(({ full }) => seen.push(full.kind));
  ask.host.select(words);
  assert.deepEqual(seen, ['words']);
});

test('选太多点不了名：那颗灰着说为什么，开着的收起来；看旧版本也灰着', (t) => {
  const many = Array.from({ length: MAX_ANCHOR_ITEMS + 2 }, (_, n) => core.normalizeElement(note(`m${n}`, '字', n * 400, (n % 2) * 400))), { ask, about, pick } = open(t, many);
  assert.equal(askButton().why, null);
  ask.open();
  pick(...many.filter((_, n) => n !== 20).map(({ id }) => id)); // 中间空着一样，说不成一整片
  assert.equal(about(), null);
  assert.ok(askButton().why && world.hints.length === 1);
  ask.open();
  assert.equal(about(), null);
  pick('m0');
  assert.equal(askButton().why, null);
  world.old = true;
  assert.equal(askButton().why, '正在看旧版本，回到现在再改');
  ask.open();
  assert.equal(about(), null);
});

test('小号开着时选了另一样：说的换成它；只是放下了，不换', (t) => {
  const { ask, pick } = open(t);
  pick('n1');
  world.comments = { ...world.comments, open: { anchor: {} } };
  pick('n3');
  assert.deepEqual(ask.turned.map(({ anchor }) => anchor), [anchorOn(['n3']).anchor]);
  pick();
  assert.equal(ask.turned.length, 1);
});
