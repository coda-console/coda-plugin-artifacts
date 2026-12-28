// 双击（或选中按回车）白板上的网页大卡：人要进这一张。它这时可能还没取回来、在等名额、起跑了还藏着、已经露着、跑不了。
// 卡片自己报现在到了哪一步（FileCard 叫 cardInside），这里照样子一步步报；名额、停下的记录、键盘交给谁都是真的（whiteboard-editor 的 services/file-card.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource({
  'whiteboard-editor/src/services/session': 'export const session = () => ({ faces: globalThis.__faces }), maybeSession = session;',
  'whiteboard-editor/src/services/announce': 'export const announce = () => {}, notify = announce;',
  'editor-kit/src/frame/PageFrame': 'export const PageFrame = null, WHY = {};',
  'whiteboard-editor/src/canvas/surface': 'export const surfaceRef = { current: null }, boardPressed = { current: null };',
});
globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.__faces = { sees: () => true, formatOf: () => 'html', onStale: () => () => {} };
const { cardInside, enterCard, fileCards, resetFileCards, runCard } = await load('whiteboard-editor/src/services/file-card');
const { registerEmbedFrame, stopEmbed, useEmbedStops } = await load('whiteboard-editor/src/elements/embed-control');
const { useSelection } = await load('whiteboard-editor/src/state/selection');
const { useTool } = await load('whiteboard-editor/src/state/tool');
const { useSlots } = await load('whiteboard-editor/src/services/live-slots');

/** 键盘在谁手里：`board` 白板面，`item` 板上的一样东西，`field` 写字的地方，`away` 不在这一页。 */
const BOARD = { matches: () => true };
const FIELD = { matches: () => false };

function rig(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const at = { focus: true, active: BOARD };
  globalThis.document = { hasFocus: () => at.focus, get activeElement() { return at.active; }, body: {}, querySelector: () => ({ focus: () => { at.active = BOARD; } }) };
  resetFileCards();
  useEmbedStops.setState({ stops: new Map() });
  useSelection.getState().select([]);
  useSelection.setState({ editing: null });
  useTool.setState({ commentMode: false });
  const { slots } = fileCards();
  const inside = [];
  const offs = [];
  const card = (id, key = id) => ({
    coming: () => cardInside(id, {}),
    /** 卡面回来了，能跑。`stopped`：这一份停着。 */
    ready(stopped = false) {
      slots.offer(id, key, stopped);
      cardInside(id, { key });
    },
    /** 框挂上了，还藏着。 */
    mount: () => offs.push(registerEmbedFrame(id, () => inside.push(id))),
    how: (how) => cardInside(id, { key, how }),
    none: () => cardInside(id, null),
    runs: () => useSlots.getState().slots.has(id),
  });
  t.after(() => {
    for (const off of offs) off();
    resetFileCards();
    delete globalThis.document;
  });
  return { at, card, inside, slots, wait: () => t.mock.timers.tick(1000) };
}

test('卡面还没回来：留在白板上，回来接着起跑，露出来键盘就在里面', (t) => {
  const { card, inside } = rig(t);
  const a = card('a');
  a.coming();
  assert.equal(enterCard('a'), true);
  assert.deepEqual(useSelection.getState().ids, ['a']);
  a.ready();
  assert.equal(a.runs(), true, '不等满那一会儿，马上给');
  a.how('empty');
  a.mount();
  assert.deepEqual(inside, []);
  a.how('up');
  assert.deepEqual(inside, ['a']);
  a.how('up');
  assert.deepEqual(inside, ['a'], '只交一次');
});

test('在等名额：换它跑，露出来就进；起跑了还藏着的双击也一样；已经露着的当场进', (t) => {
  const { card, inside, wait } = rig(t);
  const all = ['a', 'b', 'c', 'd', 'e'].map((id) => card(id));
  for (const one of all) one.ready();
  wait();
  const e = all[4];
  assert.equal(e.runs(), false);
  assert.equal(enterCard('e'), true);
  assert.equal(e.runs(), true);
  e.mount();
  assert.deepEqual(inside, [], '藏着的框接不住键盘');
  e.how('up');
  assert.deepEqual(inside, ['e']);

  const b = all[1];
  b.mount();
  assert.equal(enterCard('b'), true);
  assert.deepEqual(inside, ['e'], '藏着：先记着');
  b.how('up');
  assert.deepEqual(inside, ['e', 'b']);
  assert.equal(enterCard('b'), true);
  assert.deepEqual(inside, ['e', 'b', 'b'], '露着：当场');
});

test('换了内容、还没存上、后台一时没回应：接着等', (t) => {
  const { card, inside } = rig(t);
  const a = card('a');
  a.ready();
  enterCard('a');
  for (const how of ['unsaved', undefined, 'offline', 'empty']) a.how(how);
  const next = card('a', '改过的');
  next.ready();
  next.mount();
  next.how('up');
  assert.deepEqual(inside, ['a']);
});

test('进不去的：记着的作废，再双击才交还（去开链接）', (t) => {
  const { card, inside } = rig(t);
  const a = card('a');
  a.coming();
  assert.equal(enterCard('a'), true);
  a.none(); // 卡面回来说读不了
  assert.equal(enterCard('a'), false);
  a.ready();
  a.mount();
  a.how('up');
  assert.deepEqual(inside, [], '后来又好了，也不迟到地进去');

  for (const how of ['held', 'update', 'no']) {
    const b = card(`b-${how}`);
    b.coming();
    assert.equal(enterCard(`b-${how}`), true);
    b.ready();
    b.how(how);
    b.mount();
    b.how('up');
    assert.deepEqual(inside, [], how);
    b.how(how);
    assert.equal(enterCard(`b-${how}`), false, how);
  }
  assert.equal(enterCard('不是网页'), false);
});

test('等的时候人去做别的了：不抢', (t) => {
  const { at, card, inside } = rig(t);
  const turns = {
    写批注: () => { at.active = FIELD; },
    到会话里打字: () => { at.focus = false; },
    改便签: () => useSelection.setState({ editing: { kind: 'element', id: 'n' } }),
    '改便签又改完了': () => {
      useSelection.setState({ editing: { kind: 'element', id: 'n' } });
      useSelection.setState({ editing: null });
    },
    选了别的: () => useSelection.getState().select(['n']),
    选了别的又选回来: () => {
      useSelection.getState().select(['n']);
      useSelection.getState().select(['a']);
    },
    批注模式: () => useTool.setState({ commentMode: true }),
    让另一张跑: () => runCard('b'),
    双击另一张: () => enterCard('b'),
    离开这块板: () => resetFileCards(),
  };
  for (const [what, turn] of Object.entries(turns)) {
    Object.assign(at, { focus: true, active: BOARD });
    useTool.setState({ commentMode: false });
    useSelection.setState({ editing: null });
    const [a, b] = [card('a'), card('b')];
    fileCards();
    a.coming();
    b.coming();
    assert.equal(enterCard('a'), true, what);
    a.mount();
    turn();
    a.how('up');
    assert.deepEqual(inside, [], what);
  }
});

test('跑着抢键盘停下的：双击、回车重新运行，不顺带进去；别的原因停的交还', (t) => {
  const { card, inside, slots } = rig(t);
  const a = card('a');
  a.ready();
  runCard('a');
  stopEmbed('a', 'a', 'keyboard');
  slots.refuse('a', 'a');
  a.how(undefined);
  assert.equal(a.runs(), false);
  assert.equal(enterCard('a'), true);
  assert.deepEqual([a.runs(), useEmbedStops.getState().stops.size], [true, 0]);
  a.mount();
  a.how('up');
  assert.deepEqual(inside, [], '只是再跑起来');

  const b = card('b');
  stopEmbed('b', 'b', 'silent');
  b.ready(true);
  assert.equal(enterCard('b'), false);
  assert.equal(b.runs(), false);

  // 卡面还没回来就双击，回来才知道这一份停着：作废，不替人重新运行。
  const c = card('c');
  stopEmbed('c', 'c', 'keyboard');
  c.coming();
  assert.equal(enterCard('c'), true);
  c.ready(true);
  assert.equal(c.runs(), false);
  c.mount();
  c.how('up');
  assert.deepEqual(inside, []);
});
