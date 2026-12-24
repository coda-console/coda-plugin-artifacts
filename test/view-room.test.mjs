// 打开面板时视角让开、关掉放回原处：默认取值就改内容的面板，效果和面板那一块谁先就位都一样。真的白板面板和视角记录，滑动换成要手动走完的替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, panel, useCamera } from './support/adopt-page.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const COMPUTE = `(inputs, artifact) => [{ op: "update", path: "elements/e3", patch: { x: artifact.boxes.e3.x + 100 * inputs.times } }]`;

/** 滑动要手动走完：`arrive()` 到地方。和真的一样，停住就留在原地。 */
function sliding(t) {
  let target = null;
  globalThis.__adoptPage.viewport = {
    cameraGliding: () => target !== null,
    glideCamera: (to) => void (target = to),
    stopCameraGlide: () => void (target = null),
    arrive() {
      if (target) useCamera.setState({ camera: target });
      target = null;
    },
  };
  t.after(() => delete globalThis.__adoptPage.viewport);
  return globalThis.__adoptPage.viewport;
}

test('效果先画出来、视角正往那边滑，面板那一块这时才落位：关掉视角还是回到打开前', async (t) => {
  const view = sliding(t);
  // 画面开在内容左上很远的地方：改到的东西看不见，视角要挪过去；画面一下子大到盖住内容，它们就又看得见了。
  const home = { x: -5e5, y: -5e5, zoom: 1 };
  useCamera.setState({ camera: home, width: 800, height: 600, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
  const set = await adoptPage(t, { compute: COMPUTE, controls: [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 3 }] });
  const page = await set.open();
  await waitFor(() => view.cameraGliding(), '打开就画出效果，视角往那边滑');
  // 面板弹成小窗盖住一块，跟着重新摆一次；按这时的画面改到的东西看得见（替身里改画面大小来造这一步）。
  panel.setCover(() => ({ left: 0, top: 550, right: 800, bottom: 600 }));
  t.after(() => panel.setCover(() => null));
  panel.open.fit(true);
  useCamera.setState({ width: 1e6, height: 1e6 });
  await sleep(100);
  view.arrive();
  panel.giveRoomBack();
  view.arrive();
  assert.deepEqual(useCamera.getState().camera, home);
});
