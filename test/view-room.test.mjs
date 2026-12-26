// 打开面板时视角让开、关掉放回原处：算出说的是哪几张、面板画出来了，两样都到才摆，谁先谁后都一样；人动过就不摆。默认取值就改内容的面板也一样。真的白板面板和视角记录，滑动换成要手动走完的替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, panel, surfaceRef, useBoard, useCamera, useSelection } from './support/adopt-page.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const COMPUTE = `(inputs, artifact) => [{ op: "update", path: "elements/e3", patch: { x: artifact.boxes.e3.x + 100 * inputs.times } }]`;

/** 滑动要手动走完：`halfway()` 停在半路上（还在滑），`arrive()` 到地方。和真的一样，停住就留在原地。 */
function sliding(t) {
  let target = null;
  globalThis.__adoptPage.viewport = {
    cameraGliding: () => target !== null,
    glideCamera: (to) => void (target = to),
    stopCameraGlide: () => void (target = null),
    target: () => target,
    halfway() {
      const { camera } = useCamera.getState();
      useCamera.setState({ camera: { x: (camera.x + target.x) / 2, y: (camera.y + target.y) / 2, zoom: (camera.zoom + target.zoom) / 2 } });
    },
    arrive() {
      if (target) useCamera.setState({ camera: target });
      target = null;
    },
  };
  t.after(() => delete globalThis.__adoptPage.viewport);
  return globalThis.__adoptPage.viewport;
}

test('效果先画出来、视角正滑到半路，面板那一块这时才落位：视角接着让开，关掉回到打开前', async (t) => {
  const view = sliding(t);
  // 画面开在内容左上很远的地方：改到的东西看不见，视角要挪过去。
  const home = { x: -5e5, y: -5e5, zoom: 1 };
  useCamera.setState({ camera: home, width: 800, height: 600, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
  const set = await adoptPage(t, { compute: COMPUTE, controls: [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 3 }] });
  await set.open();
  await waitFor(() => view.cameraGliding(), '打开就画出效果，视角往那边滑');
  view.halfway();
  // 面板停到右边、盖住大半画面，跟着重新摆一次：要挪到另一个地方。
  const first = view.target();
  panel.setCover(() => ({ left: 200, top: 0, right: 800, bottom: 600 }));
  t.after(() => panel.setCover(() => null));
  panel.setDrawn(set.proposal);
  t.after(() => panel.setDrawn(null));
  await sleep(100);
  assert.notDeepEqual(view.target(), first);
  view.arrive();
  panel.giveRoomBack();
  view.arrive();
  assert.deepEqual(useCamera.getState().camera, home);
});

const ROOM = { width: 800, height: 600, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
/** 停在右边、盖住右边大半的一块。 */
const CARD = { left: 300, top: 0, right: 800, bottom: 600 };

/**
 * 没碰过的一块面板刚打开：什么时候算出它改哪几张（`known`）、什么时候画出来（`drawn`）由用例定。
 * e3 在画面里、被盖着的那一边；e4 只有算出来才知道也归它管。`far`：e4 在画面外很远。
 */
async function opening(t, { reduced = false, far = false, value = 1 } = {}) {
  const view = sliding(t);
  // 减少动态效果时不滑，一下就到。
  if (reduced) view.glideCamera = (camera) => useCamera.getState().setCamera(camera);
  const home = { x: 0, y: 0, zoom: 1 };
  const note = (x, y) => ({ type: 'note', x, y, w: 120, h: 80, text: '甲', color: 'yellow' });
  const set = await adoptPage(t, {
    elements: { 'elements/e3': note(500, 100), 'elements/e4': note(far ? 2000 : 500, 400) },
    compute: `(inputs) => (inputs.times === 1 ? [] : inputs.times === 3 ? ["e3"] : ["e3", "e4"]).map((id) => ({ op: "update", path: "elements/" + id, patch: { x: 500 + inputs.times } }))`,
    // 带 start 的才有面板清单，批注说的是哪张从那里来；它开着停在原样，默认取值的效果就不画了。
    ...(value === 1 ? { start: `() => ({ inputs: {} })` } : {}),
    controls: [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value }],
  });
  await set.open();
  panel.setOpen(null);
  await sleep(20);
  view.stopCameraGlide();
  useBoard.setState({ revealed: true });
  useSelection.setState({ ids: [] });
  useCamera.setState({ ...ROOM, camera: home });
  t.after(() => (panel.setDrawn(null), panel.setCover(() => null), useBoard.setState({ revealed: false }), useSelection.setState({ ids: [] })));
  const { proposals } = globalThis.__adoptPage.session;
  const { compute } = proposals;
  const gate = Promise.withResolvers();
  // 默认取值的效果照常算（面板自己画的），别的取值是试出来的，等放行。
  proposals.compute = async (...given) => (given[1].times === value || (await gate.promise), compute(...given));
  panel.setDrawn(null);
  panel.useProposals.setState(({ shelf }) => ({ shelf: shelf && { ...shelf, panels: shelf.panels.map((one) => ({ ...one, anchor: '#wb-e3' })) } }));
  panel.setOpen(panel.useProposals.getState().proposals.find((one) => one.id === set.proposal));
  const open = panel.open;
  const seen = (name) => open.touched.has(`elements/${name}`);
  return {
    view, home, open, id: set.proposal,
    camera: () => view.target() ?? useCamera.getState().camera,
    async known() {
      gate.resolve();
      await waitFor(() => seen('e4'), '算出改哪几张');
      await sleep(30);
    },
    /** 画出来了：外框要到下一帧才量到块多高，再下一帧让出地方，白板又晚一步才知道。 */
    async drawn({ card = CARD, after = 3 } = {}) {
      panel.setDrawn(set.proposal);
      const later = (left) => (left > 0 ? requestAnimationFrame(() => later(left - 1)) : panel.setCover(() => card));
      later(after);
      await sleep(80);
    },
    /** 等这几张都露着（没等到就说现在在哪）。 */
    brought: (ids) => waitFor(() => shows(useCamera.getState().camera, ids) || (view.target() && shows(view.target(), ids)), `${ids.join('、')} 露着`, 3000),
    async close() {
      panel.setOpen(null);
      await sleep(20);
      view.arrive();
      return useCamera.getState().camera;
    },
  };
}

/** 这几张都露着，没压在面板下面。 */
const shows = (camera, ids) => ids.every((id) => {
  const { x, y, w = 120, h = 80 } = useBoard.getState().byId.get(id);
  const [left, top] = [(x - camera.x) * camera.zoom, (y - camera.y) * camera.zoom];
  return left >= -1 && top >= -1 && left + w * camera.zoom <= CARD.left + 1 && top + h * camera.zoom <= ROOM.height + 1;
});

test('先算出是哪几张、面板画得晚：画出来、让出地方以后才摆，一回到位，关掉回到打开前', async (t) => {
  const it = await opening(t);
  await it.known();
  await sleep(450);
  assert.deepEqual(it.camera(), it.home, '还没画出来，不挪');
  await it.drawn();
  await it.brought(['e3', 'e4']);
  it.view.arrive();
  assert.deepEqual(await it.close(), it.home);
});

test('面板先画出来、算得慢但没到时限：等算出来再摆，不先挪一半', async (t) => {
  const it = await opening(t);
  await it.drawn();
  assert.deepEqual(it.camera(), it.home);
  await it.known();
  await it.brought(['e3', 'e4']);
});

test('一直算不出：到时限先照批注说的那张摆；后来算出来，还有被盖着的补一次，关掉仍回到打开前', async (t) => {
  const it = await opening(t, { far: true });
  await it.drawn();
  await it.brought(['e3']);
  const first = it.camera();
  assert.ok(!shows(first, ['e4']), JSON.stringify(first));
  it.view.arrive();
  await it.known();
  await it.brought(['e3', 'e4']);
  it.view.arrive();
  assert.deepEqual(await it.close(), it.home);
});

test('后来算出来的本来就露着：不再动', async (t) => {
  const it = await opening(t);
  await it.drawn();
  await it.brought(['e3', 'e4']);
  it.view.arrive();
  const first = it.camera();
  let moves = 0;
  const { glideCamera } = it.view;
  it.view.glideCamera = (to) => ((moves += 1), glideCamera(to));
  await it.known();
  await sleep(60);
  assert.equal(moves, 0);
  assert.deepEqual(it.camera(), first);
});

test('面板没盖着它说的那几张：画出来也不挪', async (t) => {
  const it = await opening(t);
  await it.known();
  await it.drawn({ card: { left: 0, top: 500, right: 400, bottom: 600 } });
  assert.deepEqual(it.camera(), it.home);
});

/** 板上的一下按、滚：替身里按哪儿都算在板上。 */
function onBoard(type) {
  globalThis.Node = EventTarget;
  surfaceRef.current = { contains: () => true };
  try {
    window.dispatchEvent(new Event(type));
    if (type === 'pointerdown') window.dispatchEvent(new Event('pointerup'));
  } finally {
    delete globalThis.Node;
    surfaceRef.current = null;
  }
}

const ACTS = {
  平移: () => useCamera.getState().setCamera({ x: 5, y: 0, zoom: 1 }),
  缩放: () => useCamera.getState().setCamera({ x: 0, y: 0, zoom: 0.9 }),
  改选中: () => useSelection.getState().select(['e4']),
  去了批注: ({ open }) => open.act(),
  在板上按下: () => onBoard('pointerdown'),
  在板上滚: () => onBoard('wheel'),
};

test('等的时候人动过（平移、缩放、改选中、去了一条批注、在板上按或滚）：画出来也不挪', async (t) => {
  for (const [name, act] of Object.entries(ACTS)) await t.test(name, async (t) => {
    const it = await opening(t);
    await it.known();
    act(it);
    const at = it.camera();
    await it.drawn();
    assert.deepEqual(it.camera(), at);
    assert.deepEqual(await it.close(), at);
  });
});

test('照时限先摆过以后人动过：算出来也不补，关掉停在人停的地方', async (t) => {
  for (const [name, act] of Object.entries(ACTS)) await t.test(name, async (t) => {
    const it = await opening(t, { far: true });
    await it.drawn();
    await it.brought(['e3']);
    it.view.arrive();
    act(it);
    const at = it.camera();
    await it.known();
    await sleep(60);
    assert.deepEqual(it.camera(), at);
    assert.deepEqual(await it.close(), ['平移', '缩放'].includes(name) ? at : it.home);
  });
});

test('减少动态效果时一下就到：自己挪的不算人动过，后来算出来照样补', async (t) => {
  const it = await opening(t, { far: true, reduced: true });
  await it.drawn();
  await it.brought(['e3']);
  await it.known();
  await it.brought(['e3', 'e4']);
});

test('按着控件时不挪；别的面板画出来不算；画出来之前收起就不挪', async (t) => {
  await t.test('按着控件', async (t) => {
    const it = await opening(t);
    await it.known();
    it.open.held = true;
    await it.drawn();
    assert.deepEqual(it.camera(), it.home);
  });
  await t.test('别的面板', async (t) => {
    const it = await opening(t);
    // 块里还画着上一块。
    panel.setCover(() => CARD);
    panel.setDrawn('别的');
    await it.known();
    await sleep(80);
    assert.deepEqual(it.camera(), it.home);
  });
  await t.test('收起了', async (t) => {
    const it = await opening(t);
    await it.known();
    panel.setCover(() => CARD);
    panel.setDrawn(it.id);
    panel.setOpen(null);
    await sleep(80);
    assert.deepEqual(it.camera(), it.home);
  });
});

test('停的位置换了：还没画出来时不抢先摆；摆过以后重新摆，人挪过视角就不摆', async (t) => {
  const it = await opening(t);
  await it.known();
  panel.setCover(() => CARD);
  it.open.fit();
  await sleep(80);
  assert.deepEqual(it.camera(), it.home);
  await it.drawn();
  it.view.arrive();
  const first = it.camera();
  // 换到左边。
  panel.setCover(() => ({ left: 0, top: 0, right: 500, bottom: 600 }));
  it.open.fit();
  await sleep(80);
  it.view.arrive();
  assert.notDeepEqual(it.camera(), first);
  useCamera.getState().setCamera({ x: 40, y: 40, zoom: 1 });
  panel.setCover(() => CARD);
  it.open.fit();
  await sleep(80);
  assert.deepEqual(it.camera(), { x: 40, y: 40, zoom: 1 });
});

test('摆过以后人动过（没挪视角的也算），再换停的位置：不摆', async (t) => {
  for (const [name, act] of Object.entries(ACTS)) await t.test(name, async (t) => {
    const it = await opening(t);
    await it.known();
    await it.drawn();
    await it.brought(['e3', 'e4']);
    it.view.arrive();
    act(it);
    const at = it.camera();
    panel.setCover(() => ({ left: 0, top: 0, right: 500, bottom: 600 }));
    it.open.fit();
    await sleep(80);
    assert.deepEqual(it.camera(), at);
  });
});

test('默认取值就画着效果：画出来以后让开；后来算出还有一张也归它管、被盖着，也让出来，关掉回到打开前', async (t) => {
  const it = await opening(t, { value: 3 });
  await waitFor(() => it.open.shown, '画出默认取值的效果', 3000);
  await it.drawn();
  // 只知道动 e3 的时候，让开的是它。
  await it.brought(['e3']);
  it.view.arrive();
  await it.known();
  await it.brought(['e3', 'e4']);
  it.view.arrive();
  assert.deepEqual(await it.close(), it.home);
});

test('头一回还在等让出地方，人动了、停的位置也换了：照样不摆', async (t) => {
  const it = await opening(t);
  await it.known();
  panel.setCover(() => CARD);
  panel.setDrawn(it.id);
  useSelection.getState().select(['e4']);
  it.open.fit();
  await sleep(80);
  assert.deepEqual(it.camera(), it.home);
});

test('白板还没亮相时定的第一眼不算人动过：从那里摆，关掉回到那里', async (t) => {
  const it = await opening(t);
  useBoard.setState({ revealed: false });
  const first = { x: 20, y: 10, zoom: 1 };
  useCamera.getState().setCamera(first);
  useBoard.setState({ revealed: true });
  await it.known();
  await it.drawn();
  await it.brought(['e3', 'e4']);
  it.view.arrive();
  assert.deepEqual(await it.close(), first);
});

test('自己滑到半路，人按键挪了视角（滑动这才停下）：后来算出来也不补', async (t) => {
  const it = await opening(t, { far: true });
  await it.drawn();
  await waitFor(() => it.view.cameraGliding(), '照时限摆');
  const own = { x: 7, y: 9, zoom: 1 };
  useCamera.getState().setCamera(own);
  it.view.stopCameraGlide();
  await it.known();
  await sleep(80);
  assert.deepEqual(it.camera(), own);
  assert.deepEqual(await it.close(), own);
});
