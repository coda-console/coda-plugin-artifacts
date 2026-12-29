// 打开白板那一下从哪看起（whiteboard-editor/src/lib/opening.ts、services/opening-view.ts），和打开以后画面不自己动。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const load = editorSource({
  'editor-kit/src/index': "export const wheelZooms = () => false; export const LINK_PLACE_MISSING_MESSAGE = '没找到那一处';",
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => globalThis.hosted;',
  'whiteboard-editor/src/services/version-history': 'export const boardVersions = { store: { getState: () => ({ viewing: null }) } };',
  'whiteboard-editor/src/tools/pen-input': "export const useLastInput = { getState: () => ({ kind: 'mouse' }) }; export const isTouchScreenPen = () => false;",
  'whiteboard-editor/src/services/palm-rejection': 'export const penOrPalmDown = () => false;',
  'whiteboard-editor/src/services/shell': 'export const onShellCommand = () => () => {};',
  'whiteboard-editor/src/services/announce': 'export const announce = () => {}; export const notify = (text) => { globalThis.notified = text; };',
});
const session = new Map();
globalThis.sessionStorage = { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, String(value)) };
globalThis.window ??= Object.assign(new EventTarget(), {});
const { openingCamera, FOOT_ROOM, READABLE_ZOOM, SQUEEZE } = await load('whiteboard-editor/src/lib/opening');
const { onScreen } = await load('whiteboard-editor/src/lib/room');
const { startOpeningView, restoreOwnView } = await load('whiteboard-editor/src/services/opening-view');
const { useCamera } = await load('whiteboard-editor/src/state/camera');
const { useBoard } = await load('whiteboard-editor/src/state/board');
const { reportMeasure } = await load('whiteboard-editor/src/state/measures');
const { fitBoard } = await load('whiteboard-editor/src/services/navigation');
const { clearVersion, showVersion } = await load('whiteboard-editor/src/state/shown-board');
const { startElementDeepLinks } = await load('whiteboard-editor/src/services/deep-links');
const { setBoardScope } = await load('whiteboard-editor/src/services/storage-scope');
const { placeIn, startFirstView, startPlace, stayNow } = await load('whiteboard-editor/src/services/stay');
const { rememberCamera } = await load('whiteboard-editor/src/lib/camera');

const insets = { left: 16, top: 56, right: 16, bottom: 88 };
const SIZES = [[320, 700], [390, 760], [390, 380], [1200, 760]];
const surfaces = SIZES.map(([width, height]) => ({ width, height, insets }));
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}：${a}，应为 ${b}`);
const cornerAt = (camera, box) => {
  const at = onScreen(camera, box);
  near(at.left, 32, '左边');
  near(at.top, 72, '上边');
};

test('正文在下限正好 11px', () => assert.equal(16 * READABLE_ZOOM, 11));

test('比屏幕小的居中、不放大；只有一样东西也一样', () => {
  for (const surface of surfaces) {
    const box = { x: 5000, y: -3000, w: 100, h: 40 };
    const camera = openingCamera(box, [box], surface);
    assert.equal(camera.zoom, 1);
    const at = onScreen(camera, box);
    near((at.left + at.right) / 2, surface.width / 2, '左右居中');
    near((at.top + at.bottom) / 2, 56 + (surface.height - 56 - 88) / 2, '上下居中');
  }
});

test('窄屏上一张便签不会被缩小', () => {
  const box = { x: 0, y: 0, w: 240, h: 200 };
  assert.equal(openingCamera(box, [box], surfaces[0]).zoom, 1);
});

test('装不下：极宽、极高、又宽又高，都从左上角、按下限摆，另一头露在外面', () => {
  for (const surface of surfaces) for (const box of [{ x: -700, y: 40, w: 20_000, h: 60 }, { x: 10, y: -900, w: 60, h: 20_000 }, { x: 0, y: 0, w: 4000, h: 3000 }]) {
    const camera = openingCamera(box, [box], surface);
    assert.equal(camera.zoom, READABLE_ZOOM);
    cornerAt(camera, box);
    const at = onScreen(camera, box);
    assert.ok(at.right > surface.width || at.bottom > surface.height, '没有露出还有更多');
  }
});

test('只差一点就缩一点全露出来：再缩不到 15% 装得下就居中，要缩得更多就按看得清的大小从左上角摆', () => {
  const surface = surfaces[1];
  assert.equal(SQUEEZE, 0.15);
  const floor = READABLE_ZOOM * 0.85;
  const [across, down] = [(390 - 32) / floor, (760 - 144) / floor];
  for (const fits of [{ x: 0, y: 0, w: across - 1, h: 100 }, { x: 0, y: 0, w: 100, h: down - 1 }]) {
    const camera = openingCamera(fits, [fits], surface);
    assert.ok(camera.zoom < READABLE_ZOOM && camera.zoom >= floor - 1e-9, `缩放 ${camera.zoom}`);
    const at = onScreen(camera, fits);
    assert.ok(at.left >= 16 - 1e-6 && at.right <= 390 - 16 + 1e-6 && at.top >= 56 - 1e-6 && at.bottom <= 760 - 88 + 1e-6, `没全露出来：${JSON.stringify(at)}`);
    near(at.left - 16, 390 - 16 - at.right, '两边留的一样');
  }
  for (const over of [{ x: 0, y: 0, w: across + 1, h: 100 }, { x: 0, y: 0, w: 100, h: down + 1 }]) {
    const camera = openingCamera(over, [over], surface);
    assert.equal(camera.zoom, READABLE_ZOOM);
    cornerAt(camera, over);
  }
});

test('横着放不下、竖着只被底边盖住一点：往上挪这么多让最底下露全；超过上面留的那点空就照旧从左上角摆', () => {
  // 页面真交的那组数（chrome/tools.ts）：底边实际盖住 56，让位时再多留一截。
  const foot = 56;
  const surface = (height) => ({ width: 360, height, insets: { left: 16, top: 56, right: 16, bottom: foot + FOOT_ROOM } });
  const top = 72; // 从左上角摆时内容上边在屏幕上的位置
  // 预览里那块白板：360×620 时底边那一条盖住表格最后一行。
  const sample = { x: 0, y: 0, w: 828, h: 737.5 };
  const camera = openingCamera(sample, [sample], surface(620));
  const at = onScreen(camera, sample);
  near(camera.zoom, READABLE_ZOOM, '缩放不变');
  near(at.left, 32, '左右不动');
  near(at.bottom, 620 - foot, '最底下正好露全');
  assert.ok(at.top >= 56 && at.top < top, `上边 ${at.top} 应该往上挪了、但还在让开的那一排以下`);
  // 超出从 -8 到 40 像素，一个一个地过：只有 (0, 16] 往上挪。高 16k 的内容摆出来正好 11k 像素，边界上没有小数。
  const box = { x: -700, y: 40, w: 4000, h: 736 };
  for (let under = -8; under <= 40; under += 1) {
    const height = top + 506 + foot - under;
    const seen = onScreen(openingCamera(box, [box], surface(height)), box);
    near(seen.left, 32, `超出 ${under}：左边`);
    near(seen.top, under > 0 && under <= 16 ? top - under : top, `超出 ${under}：上边`);
  }
});

test('空白板：100%，原点在内容会开始的地方', () => {
  for (const surface of surfaces) {
    const camera = openingCamera(undefined, [], surface);
    assert.equal(camera.zoom, 1);
    cornerAt(camera, { x: 0, y: 0, w: 1, h: 1 });
  }
});

test('左上角什么都没有：从最上面一行开始', () => {
  const surface = surfaces[1];
  const items = [{ x: 0, y: 3000, w: 200, h: 100 }, { x: 2600, y: 30, w: 200, h: 100 }, { x: 3000, y: 0, w: 200, h: 100 }];
  const camera = openingCamera({ x: 0, y: 0, w: 3200, h: 3100 }, items, surface);
  cornerAt(camera, { x: 2600, y: 0, w: 1, h: 1 });
});

test('随机：和笨办法算的缩放一样；装得下的看得全；装不下的，开头总有东西看得见', () => {
  const { next } = random(20_261_224);
  const int = (low, high) => low + Math.floor(next() * (high - low + 1));
  for (let round = 0; round < 4000; round += 1) {
    const surface = { width: int(320, 1600), height: int(380, 1000), insets };
    const spread = [300, 1500, 8000][int(0, 2)];
    const items = Array.from({ length: int(1, 8) }, () => ({ x: int(-spread, spread), y: int(-spread, spread), w: int(20, 900), h: int(20, 600) }));
    const [x, y] = [Math.min(...items.map((one) => one.x)), Math.min(...items.map((one) => one.y))];
    const content = { x, y, w: Math.max(...items.map((one) => one.x + one.w)) - x, h: Math.max(...items.map((one) => one.y + one.h)) - y };
    const camera = openingCamera(content, items, surface);
    const clear = { left: 16, top: 56, right: surface.width - 16, bottom: surface.height - 88 };
    const whole = (at) => at.left >= clear.left - 1e-6 && at.top >= clear.top - 1e-6 && at.right <= clear.right + 1e-6 && at.bottom <= clear.bottom + 1e-6;
    const floor = READABLE_ZOOM * 0.85;
    const could = content.w * floor <= clear.right - clear.left && content.h * floor <= clear.bottom - clear.top;
    const roomy = Math.min((clear.right - clear.left - 32) / content.w, (clear.bottom - clear.top - 32) / content.h);
    near(camera.zoom, could ? Math.min(1, Math.max(floor, roomy)) : READABLE_ZOOM, `第 ${round} 轮缩放`);
    assert.equal(whole(onScreen(camera, content)), could, `第 ${round} 轮`);
    assert.ok(items.some((item) => {
      const at = onScreen(camera, item);
      return at.left >= clear.left - 1e-6 && at.top >= clear.top - 1e-6 && clear.right - at.left >= Math.min(item.w, 80) * camera.zoom - 1e-6 && clear.bottom - at.top >= Math.min(item.h, 80) * camera.zoom - 1e-6;
    }), `第 ${round} 轮：开头看不见东西 ${JSON.stringify({ surface, items })}`);
  }
});

// ---- 打开的过程 ----

const shape = (id, x, y, w = 200, h = 100) => ({ type: 'shape', kind: 'rect', id, x, y, w, h, color: 'blue', text: id });
const show = (elements) => {
  const { board } = useBoard.getState();
  useBoard.setState({ board: { ...board, content: { ...board.content, elements } }, byId: new Map(elements.map((one) => [one.id, one])), status: 'ready' });
};
const fresh = (width = 1200, height = 760) => {
  useBoard.setState(useBoard.getInitialState());
  useCamera.setState({ ...useCamera.getInitialState(), width, height });
};
const camera = () => useCamera.getState().camera;

test('揭幕之前跟着内容和窗口重摆；揭幕之后都不动', async () => {
  session.clear();
  fresh(1, 1);
  const stop = startOpeningView('a');
  assert.deepEqual(camera(), { x: 0, y: 0, zoom: 1 }, '还没有大小时不摆');
  useCamera.getState().setViewport(1200, 760);
  show([shape('a', 0, 0), shape('b', 5000, 0)]);
  cornerAt(camera(), { x: 0, y: 0, w: 1, h: 1 });
  assert.equal(camera().zoom, READABLE_ZOOM);
  show([shape('a', 0, 0)]);
  assert.equal(camera().zoom, 1);
  const before = camera();
  useCamera.getState().setViewport(390, 760);
  assert.notDeepEqual(camera(), before);
  // 量到的高度比估的高得多：一样要重摆。
  show([{ type: 'note', id: 'n', x: 0, y: 0, w: 120, h: 100, text: 'n', color: 'yellow' }]);
  const estimated = camera();
  reportMeasure('n', { h: 4000 });
  await Promise.resolve();
  assert.notDeepEqual(camera(), estimated);
  assert.equal(camera().zoom, READABLE_ZOOM);
  useBoard.setState({ revealed: true });
  const opened = camera();
  show([shape('a', 0, 0), shape('b', 5000, 5000), shape('c', -5000, 0)]);
  useCamera.getState().setViewport(800, 300);
  useCamera.getState().setInsets({ top: 0, right: 280, bottom: 300, left: 0 });
  assert.deepEqual(camera(), opened);
  fitBoard();
  assert.ok(camera().zoom < READABLE_ZOOM, '看全部不受下限管');
  stop();
});

test('揭幕时还没有大小：等有了再摆一次，之后不动', () => {
  session.clear();
  fresh(0, 0);
  show([shape('a', 3000, 3000)]);
  startOpeningView('a');
  useBoard.setState({ revealed: true });
  useCamera.getState().setViewport(390, 760);
  const opened = camera();
  near(onScreen(opened, { x: 3000, y: 3000, w: 200, h: 100 }).left, 95, '居中');
  useCamera.getState().setViewport(1200, 760);
  assert.deepEqual(camera(), opened);
});

test('看旧版本：换上去、收掉画面都不动；「看全部」看的是那一版的全部', () => {
  session.clear();
  fresh();
  show([shape('a', 0, 0)]);
  const stop = startOpeningView('v');
  useBoard.setState({ revealed: true });
  const opened = camera();
  showVersion({ title: '', content: { elements: [shape('a', 0, 0), shape('gone', 9000, 9000)] } });
  assert.deepEqual(camera(), opened);
  fitBoard();
  const at = onScreen(camera(), { x: 9000, y: 9000, w: 200, h: 100 });
  assert.ok(at.right < 1200 && at.bottom < 760);
  const fitted = camera();
  clearVersion();
  assert.deepEqual(camera(), fitted);
  stop();
});

test('记住的位置：人挪过、缩过的恢复，自动摆的不恢复，以前自动铺出来的过小缩放不恢复', () => {
  const reopen = () => { fresh(); return restoreOwnView('k'); };
  const open = () => { show([shape('a', 0, 0), shape('b', 9000, 9000)]); startOpeningView('k'); useBoard.setState({ revealed: true }); };
  const remember = () => rememberCamera('k', camera()); // 平时由 viewport.ts 的 keepCameraRemembered 停 250 毫秒后记
  session.clear();
  assert.equal(reopen(), false, '没记过');
  open();
  remember();
  assert.equal(reopen(), false, '还是打开时那一份：重新摆');
  open();
  fitBoard();
  remember();
  const all = camera();
  assert.ok(all.zoom < READABLE_ZOOM);
  assert.equal(reopen(), true, '人按的「看全部」照样恢复，再小也是');
  assert.deepEqual(camera(), all);
  // 以前的版本只记画面，不记打开时摆在哪。
  for (const [zoom, kept] of [[0.12, false], [0.6, false], [READABLE_ZOOM, true], [2, true]]) {
    session.clear();
    rememberCamera('k', { x: 7, y: 8, zoom });
    assert.equal(reopen(), kept, `${zoom}`);
    assert.deepEqual(camera(), kept ? { x: 7, y: 8, zoom } : { x: 0, y: 0, zoom: 1 });
  }
});

test('打开时指着的元素：在就去看它；不在了照平时打开的样子摆，不缩到看不清', () => {
  for (const [id, there] of [['b', true], ['gone', false]]) {
    session.clear();
    fresh();
    globalThis.notified = undefined;
    globalThis.location = { hash: `#element=${id}`, pathname: '/' };
    setBoardScope('k');
    show([shape('a', 0, 0), shape('b', 9000, 9000)]);
    const stop = startElementDeepLinks();
    useBoard.setState({ revealed: true });
    const at = onScreen(camera(), { x: 9000, y: 9000, w: 200, h: 100 });
    assert.equal(at.left > 0 && at.right < 1200 && at.top > 0 && at.bottom < 760, there);
    if (!there) {
      assert.equal(camera().zoom, READABLE_ZOOM);
      cornerAt(camera(), { x: 0, y: 0, w: 1, h: 1 });
      assert.match(globalThis.notified, /已从白板移除/);
    }
    stop();
    delete globalThis.location;
  }
});

test('开着的白板又被带 `#…` 的链接点到：滚过去；没有那一处的说一声，不动；卸下以后不再听', (t) => {
  t.after(() => { delete globalThis.hosted; delete globalThis.location; });
  session.clear();
  fresh();
  globalThis.notified = undefined;
  globalThis.location = { hash: '', pathname: '/' };
  let arrive, off = 0;
  globalThis.hosted = { links: { arrival: () => undefined, onArrival: (run) => { arrive = run; return () => { off += 1; }; } } };
  setBoardScope('k');
  show([shape('a', 0, 0), shape('b', 9000, 9000)]);
  const stop = startElementDeepLinks();
  useBoard.setState({ revealed: true });
  const seen = () => { const at = onScreen(camera(), { x: 9000, y: 9000, w: 200, h: 100 }); return at.left > 0 && at.right < 1200 && at.top > 0 && at.bottom < 760; };
  assert.equal(seen(), false);
  arrive('element=b');
  assert.equal(seen(), true);
  const was = camera();
  arrive('第三季度');
  assert.deepEqual([camera(), globalThis.notified], [was, '没找到那一处']);
  stop();
  assert.equal(off, 1);
});

test('打开时从哪看起：宿主替它记着停在哪的只听宿主的，没说就是打开时的样子；没有这一样的照这一页记着的镜头；点着某个元素进来的照旧', (t) => {
  t.after(() => { delete globalThis.hosted; delete globalThis.location; });
  const mine = { x: 700, y: 800, zoom: 2 };
  const open = (hosted, hash = '') => {
    session.clear();
    rememberCamera('k', mine); // 换走以前这一页记着的
    fresh();
    setBoardScope('k');
    globalThis.location = { hash, pathname: '/' };
    globalThis.hosted = hosted;
    const own = restoreOwnView('k');
    show([shape('a', 0, 0), shape('b', 9000, 9000)]);
    const { stop, old } = startFirstView('k', own || hash !== '');
    useBoard.setState({ revealed: true });
    stop();
    return [camera(), old];
  };
  const asked = [];
  const host = (stay) => ({ focus: { stayed: () => (asked.push(stay), stay) } });
  const [start] = open(host({}));
  assert.notDeepEqual(start, mine, '说了没动过');
  assert.deepEqual(open(host(undefined)), [start, undefined], '什么都没说：从名单里去掉过，或头一次开');
  assert.deepEqual(open(host({ old: 3 })), [start, 3]);
  const { width, height } = useCamera.getState();
  assert.deepEqual(open(host({ x: 100, y: 200, zoom: 1 })), [{ x: 100 - width / 2, y: 200 - height / 2, zoom: 1 }, undefined]);
  assert.equal(asked.length, 4, '一次打开只问一声');
  for (const hosted of [undefined, {}, { focus: null }, { focus: {} }]) assert.deepEqual(open(hosted), [mine, undefined], '上游自己的宿主');
  assert.deepEqual(open(host({ x: 1, y: 2, zoom: 1 }), '#element=b'), [mine, undefined]);
  assert.equal(asked.length, 4);
});

test('宿主记着的停在哪：正中那一点和缩放，换了大小的屏幕上还是那一点在正中；还是打开那一眼的不算；揭幕以后不再动', () => {
  session.clear();
  globalThis.location = { hash: '', pathname: '/' };
  setBoardScope('k');
  fresh();
  assert.equal(stayNow(), null, '还没揭幕');
  show([shape('a', 0, 0), shape('b', 9000, 9000)]);
  startOpeningView('k');
  useBoard.setState({ revealed: true });
  assert.deepEqual(stayNow(), {}, '没动过：说得出，没有哪一处');
  assert.equal(placeIn({}), undefined);
  const { width, height } = useCamera.getState();
  useCamera.getState().setCamera({ x: 100, y: 200, zoom: 2 });
  const stay = stayNow();
  assert.deepEqual(stay, { x: 100 + width / 4, y: 200 + height / 4, zoom: 2 });
  fresh();
  useCamera.setState({ width: 390, height: 760 });
  show([shape('a', 0, 0), shape('b', 9000, 9000)]);
  const stop = startPlace(placeIn(stay));
  useCamera.setState({ width: 390, height: 700 }); // 揭幕前量到的大小又变了
  useBoard.setState({ revealed: true });
  assert.deepEqual([camera().x + 390 / 4, camera().y + 700 / 4, camera().zoom], [stay.x, stay.y, 2]);
  useCamera.getState().setCamera({ x: 1, y: 2, zoom: 1 });
  useCamera.setState({ height: 380 });
  assert.deepEqual(camera(), { x: 1, y: 2, zoom: 1 });
  stop();
  showVersion({ title: '', content: { elements: [] } });
  assert.equal(stayNow(), null, '画面上不是现在的、也说不出是哪一版');
  clearVersion();
  for (const bad of [undefined, { x: 1, y: 2 }, { x: 'a', y: 2, zoom: 1 }, { x: 1, y: null, zoom: 1 }]) assert.equal(placeIn(bad), undefined);
  assert.equal(placeIn({ x: 1, y: 2, zoom: 900 }).zoom, 8);
  delete globalThis.location;
});
