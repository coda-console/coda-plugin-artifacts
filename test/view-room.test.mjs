// 打开面板时视角让开、关掉放回原处：默认取值就改内容的面板，效果和面板那一块谁先就位都一样。真的白板面板和视角记录，滑动换成要手动走完的替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, panel, useCamera } from './support/adopt-page.mjs';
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
  panel.open.fit(true);
  await sleep(100);
  assert.notDeepEqual(view.target(), first);
  view.arrive();
  panel.giveRoomBack();
  view.arrive();
  assert.deepEqual(useCamera.getState().camera, home);
});
