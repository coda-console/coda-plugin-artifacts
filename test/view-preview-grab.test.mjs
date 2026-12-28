// 看效果时（画的位置和白板上的真位置不一样），按住、框选、拖、改大小、旋转、对齐、复制都按画面上的认，写进真的白板。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

// 这几个模块要页面、要连宿主，和本测试无关。
const load = editorSource({
  'whiteboard-editor/src/services/session': "export const maybeSession = () => ({ canEdit: true, viewer: { id: 'u1', name: '甲' } }); export const session = maybeSession; export const startSession = async () => {}; export const stopSession = () => {};",
  'editor-kit/src/collab/restore-points': 'export const useRestoreItems = () => []; export const forgetRestorePoints = () => {};',
  'whiteboard-editor/src/services/drawing-layers': 'export const enterLayerAt = () => false; export const pressWhilePicked = () => false; export const layeredDrawing = () => undefined, pickedDrawingLayer = layeredDrawing, topLayerAt = layeredDrawing;',
  'whiteboard-editor/src/services/link-card': 'export const cancelPendingLinkOpen = () => {}; export const clickBoardLink = () => {}; export const openLink = () => {}; export const openCard = () => {};',
  'whiteboard-editor/src/elements/video-playback': 'export const videoClickedRecently = () => false;',
  'whiteboard-editor/src/selection/next-offer': 'export const offerNextItem = () => {}; export const clearNextOffer = () => {};',
});
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame ??= () => 0;

const { useBoard } = await load('whiteboard-editor/src/state/board');
const { useSelection } = await load('whiteboard-editor/src/state/selection');
const { setPreviewComposer, showPreview, clearPreview } = await load('whiteboard-editor/src/state/shown-board');
const { hitContext, pressTargetAt } = await load('whiteboard-editor/src/tools/hit');
const { selectPress } = await load('whiteboard-editor/src/tools/select');
const { addNextItemAtDot, arrowEndGesture, resizeGesture, turnGesture } = await load('whiteboard-editor/src/selection/transform');
const { seenBoard } = await load('whiteboard-editor/src/state/shown-board');
const { alignSelectionTo, duplicateIds, nudgeSelection, rotateSelectionBy, tidySelection } = await load('whiteboard-editor/src/services/actions');
const { arrowLegGesture } = await load('whiteboard-editor/src/selection/transform');
const { placeSticker } = await load('whiteboard-editor/src/tools/sticker');
const { useCamera } = await load('whiteboard-editor/src/state/camera');
const { arrowGeometry, layoutBoxResolver } = await load('whiteboard-core/src/index');
const { FACE_STICKER_ART } = await load('whiteboard-core/src/index');

const card = (id, x, y, more = {}) => ({ id, type: 'shape', kind: 'rounded', x, y, w: 200, h: 120, color: 'blue', text: id, ...more });
/** 一行四张卡片。 */
const ROW = [card('a', 0, 0), card('b', 240, 0), card('c', 480, 0), card('d', 720, 0)];
/** 看到的样子：排成两列，第二张画在第四张真的位置上，还换了颜色和字。 */
const SEEN = { a: { x: 0, y: 300 }, b: { x: 720, y: 0, color: 'pink', text: '换过的字' }, c: { x: 0, y: 460 }, d: { x: 240, y: 460 } };

const show = (elements) => useBoard.setState({ board: { title: '', content: { elements } }, byId: new Map(elements.map((one) => [one.id, one])), order: new Map(elements.map((one, index) => [one.id, index])) });
const now = () => Object.fromEntries(useBoard.getState().board.content.elements.map((one) => [one.id, one]));
const owner = {};
useCamera.setState({ width: 2000, height: 1600 }); // 吸附只看视野里的邻居

function setup(t, changes = SEEN, elements = ROW) {
  setPreviewComposer((documents) => {
    const merged = new Map(useBoard.getState().board.content.elements.map((one) => [one.id, one]));
    for (const [path, value] of documents) {
      const id = path.slice('elements/'.length);
      if (value === null) merged.delete(id);
      else merged.set(id, { ...merged.get(id), id, ...value });
    }
    return { title: '', content: { elements: [...merged.values()] } };
  });
  t.after(() => {
    clearPreview(owner);
    setPreviewComposer(null);
    useSelection.getState().clear();
  });
  useSelection.getState().clear();
  show(structuredClone(elements));
  showPreview(owner, new Map(Object.entries(changes).map(([id, fields]) => [`elements/${id}`, fields])));
}

let clock = 0;
const sample = (x, y, keys = {}) => ({
  event: { pointerType: 'mouse', button: 0, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, timeStamp: (clock += 5000), ...keys },
  screen: { x, y }, board: { x, y }, target: null, node: null,
});
/** 从 `from` 按下，拖 (dx, dy)。拖的时候按住 ⌘：不吸附。 */
function drag(from, dx, dy, keys = {}, end = 'up') {
  const gesture = selectPress(sample(from[0], from[1], keys));
  const to = sample(from[0] + dx, from[1] + dy, { ...keys, metaKey: true, ctrlKey: true });
  gesture.move?.(to);
  if (end === 'up') gesture.up?.(to);
  else gesture.cancel?.();
}

/** 只有 `changed` 里的这几张的这几个字段变了。 */
const onlyChanged = (changed) => assert.deepEqual(now(), Object.fromEntries(ROW.map((one) => [one.id, { ...one, ...changed[one.id] }])));

test('按住和框选认画面上的那张', (t) => {
  setup(t);
  assert.equal(pressTargetAt(hitContext(), { x: 760, y: 40 }, 'mouse', false)?.id, 'b');
  assert.equal(pressTargetAt(hitContext(), { x: 40, y: 340 }, 'mouse', false)?.id, 'a');
  assert.equal(pressTargetAt(hitContext(), { x: 40, y: 40 }, 'mouse', false), undefined, '原来的位置上现在什么也没有');
  const gesture = selectPress(sample(-20, 400, { shiftKey: true }));
  const to = sample(60, 500, { shiftKey: true });
  gesture.move(to);
  gesture.up(to);
  assert.deepEqual([...useSelection.getState().ids].sort(), ['a', 'c']);
});

test('拖一张被效果挪过的：只写手上那张，落点是看到的位置加拖动的距离', (t) => {
  setup(t);
  drag([760, 40], 80, 10);
  onlyChanged({ b: { x: 800, y: 10 } });
});

test('拖到一半按 Esc：白板和没拖过一样', (t) => {
  setup(t);
  drag([760, 40], 80, 10, {}, 'cancel');
  onlyChanged({});
});

test('选中几张一起拖：各自按看到的位置走，没选的不写', (t) => {
  setup(t);
  useSelection.getState().select(['b', 'c']);
  drag([760, 40], 30, 20);
  onlyChanged({ b: { x: 750, y: 20 }, c: { x: 30, y: 480 } });
});

test('按住 ⌥ 拖：复制的是看到的那张，落在看到的位置加拖动距离，原来的不动', (t) => {
  setup(t);
  drag([760, 40], 80, 10, { altKey: true });
  const [copy, ...more] = useBoard.getState().board.content.elements.slice(ROW.length);
  assert.equal(more.length, 0);
  assert.deepEqual({ x: copy.x, y: copy.y, text: copy.text, color: copy.color }, { x: 800, y: 10, text: 'b', color: 'blue' });
  assert.deepEqual(useBoard.getState().board.content.elements.slice(0, ROW.length), ROW);
});

test('创建副本：落在看到的那张旁边', (t) => {
  setup(t);
  const [made] = duplicateIds(new Set(['b']), 16);
  assert.deepEqual([now()[made].x, now()[made].y], [736, 16]);
  assert.deepEqual(now().b, ROW[1]);
});

test('方向键微移：从看到的位置挪一步', (t) => {
  setup(t);
  useSelection.getState().select(['b']);
  nudgeSelection(1, 0);
  onlyChanged({ b: { x: 721 } });
});

test('对齐：按看到的位置对', (t) => {
  setup(t);
  useSelection.getState().select(['b', 'd']);
  alignSelectionTo('left');
  onlyChanged({ b: { x: 240 }, d: { y: 460, x: 240 } });
});

test('改大小：从看到的框开始；取消回到原样', (t) => {
  setup(t);
  useSelection.getState().select(['b']);
  const press = sample(920, 120);
  const gesture = resizeGesture(press, 'se');
  gesture.move(sample(940, 150, { metaKey: true }));
  assert.deepEqual([now().b.x, now().b.y, Math.round(now().b.w), Math.round(now().b.h), now().b.color], [720, 0, 220, 150, 'blue']);
  gesture.cancel();
  onlyChanged({});
});

test('旋转：原地转的是看到的那张；取消回到原样', (t) => {
  setup(t);
  useSelection.getState().select(['b']);
  const gesture = turnGesture(sample(820, -30));
  gesture.move(sample(900, 60));
  assert.ok(now().b.turn, '转了');
  assert.deepEqual([now().b.x, now().b.y], [720, 0]);
  gesture.cancel();
  onlyChanged({});
});

test('只在效果里有的元素：点它不会动到它盖着的那张', (t) => {
  setup(t, { e: { type: 'shape', kind: 'rounded', x: 240, y: 0, w: 200, h: 120, color: 'pink', text: '多出来的' } });
  drag([300, 40], 80, 10);
  onlyChanged({});
});

test('效果没挪过的那张，和平时一样', (t) => {
  setup(t, { b: { color: 'pink' } });
  drag([300, 40], 80, 10);
  onlyChanged({ b: { x: 320, y: 10 } });
});

test('双击改字：进的是看到的那张', (t) => {
  setup(t);
  const at = sample(760, 40);
  selectPress(at).up(at);
  const again = { ...at, event: { ...at.event, timeStamp: at.event.timeStamp + 100 } };
  selectPress(again);
  assert.equal(useSelection.getState().editing?.id, 'b');
});

test('箭头接头拖到画着的卡片上，接的是那一张', (t) => {
  setup(t, SEEN, [...ROW, { id: 'r', type: 'arrow', from: 'a', to: 'c', head: 'end', dash: false, color: 'ink' }]);
  const gesture = arrowEndGesture(sample(0, 0), 'r', 'to');
  gesture.move(sample(820, 60));
  gesture.up(sample(820, 60));
  assert.equal(now().r.to, 'b');
});

test('点边上的圆点加一个：加在看到的那张旁边', (t) => {
  setup(t);
  assert.ok(addNextItemAtDot(ROW[1], 'right'));
  const made = useBoard.getState().board.content.elements.at(-1);
  // 看到的 b 右边缘在 920、竖向中线在 60。
  assert.ok(made.x >= 920 && made.y + made.h / 2 === 60, `加在了 (${made.x}, ${made.y})`);
  assert.deepEqual(now().b, ROW[1]);
});

test('裁剪中的图片照真的位置画：裁剪写的框不会带上效果里的位置', (t) => {
  setup(t);
  assert.equal(seenBoard().byId.get('b').x, 720);
  useSelection.getState().select(['b']);
  useSelection.getState().setCropping('b');
  assert.equal(seenBoard().byId.get('b').x, 240);
});

test('不按 ⌘ 拖：吸到画着的邻居上', (t) => {
  setup(t, { b: { x: 260, y: 300 } });
  const gesture = selectPress(sample(40, 40));
  gesture.move(sample(40, 337));
  gesture.up(sample(40, 337));
  assert.equal(now().a.y, 300, 'b 画在 y=300，真的在 0');
});

test('改大小时吸到画着的邻居上', (t) => {
  setup(t, { b: { x: 260, y: 300 } });
  useSelection.getState().select(['a']);
  const gesture = resizeGesture(sample(200, 120), 'se');
  gesture.move(sample(200, 417));
  gesture.up(sample(200, 417));
  assert.equal(now().a.h, 420, 'b 画着的下边在 420');
});

test('按角度转：转的是看到的那张', (t) => {
  setup(t);
  useSelection.getState().select(['b']);
  assert.ok(rotateSelectionBy(90));
  onlyChanged({ b: { x: 720, y: 0, turn: 90 } });
});

test('整理排列：从看到的位置排，没选的不写', (t) => {
  setup(t);
  useSelection.getState().select(['b', 'c']);
  assert.ok(tidySelection());
  // 看到的两张从 (0, 0) 起算（c 画在 x=0），真位置的那两张从 x=240 起算。
  assert.deepEqual([now().b.x, now().b.y, now().c.y], [0, 0, 0]);
  assert.deepEqual([now().a, now().d], [ROW[0], ROW[3]]);
});

test('拖箭头中间的一段：按画着的路径弯，只写弯折', (t) => {
  const arrow = { id: 'r', type: 'arrow', from: 'a', to: 'b', head: 'end', dash: false, color: 'ink' };
  setup(t, SEEN, [...ROW, arrow]);
  const { byId } = seenBoard();
  const route = arrowGeometry(byId.get('r'), byId, layoutBoxResolver(new Map())).elbow;
  assert.ok(route?.length >= 4, '画着的是折线');
  const [p, q] = [route[1], route[2]];
  const middle = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const upright = Math.abs(p[0] - q[0]) < 1;
  const gesture = arrowLegGesture(sample(...middle), 'r', 1, route);
  gesture.move(sample(middle[0] + (upright ? 60 : 0), middle[1] + (upright ? 0 : 60)));
  gesture.up();
  const { bends, jog, ...rest } = now().r;
  assert.ok(bends !== undefined || jog !== undefined, '弯了');
  assert.deepEqual(rest, arrow);
});

test('给选中的卡片投票：票落在它真的位置上，跟着它', (t) => {
  setup(t);
  useSelection.getState().select(['b']);
  assert.ok(placeSticker({ art: FACE_STICKER_ART }, { x: 0, y: 0 }, { pop: false }));
  assert.equal(useBoard.getState().board.content.elements.at(-1).on?.[0], 'b');
});
