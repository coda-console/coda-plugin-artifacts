// 一张假的图：图层、裁剪那几份就放在内存里，`act` 照模块的规矩改、当场生效；桌面、镜头、换算都是真的。
import assert from 'node:assert/strict';
import * as area from '../../plugin/lib/image/area.mjs';
import * as base from '../../plugin/lib/image/base.mjs';
import * as core from '../../plugin/lib/image/core.mjs';
import * as doc from '../../plugin/lib/image/doc.mjs';
import * as geometry from '../../plugin/lib/image/frame.mjs';
import * as items from '../../plugin/lib/image/items.mjs';
import * as scene from '../../plugin/lib/image/scene.mjs';
import { createCamera } from '../../vendor/open-artifacts/packages/image-editor/src/camera.ts';
import { createDesk, withValues } from '../../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { createSight } from '../../vendor/open-artifacts/packages/image-editor/src/sight.ts';

/** 字不缩时占多大：一个字 20 宽。后台量的和页面量的是同一个数。 */
export const wordsOf = ({ text: { t, size, align } }) => {
  const w = Math.round((t.length * size) / 2);
  return { at: [align === 'left' ? 0 : align === 'right' ? -w : -Math.round(w / 2), -size], w, h: Math.round(size * 1.2) };
};
const solid = (w, h) => ({ w, h, at: [0, 0], data: new Uint8Array(w * h * 4).fill(255) });
const held = (layer) => {
  if (layer.kind === 'text') {
    const full = wordsOf(layer);
    return { n: 1, key: '', ink: [0, 0, full.w, full.h], block: { ...solid(full.w, full.h), at: full.at }, same: true, full };
  }
  const [w, h] = layer.size;
  return { n: 1, key: '', ink: [0, 0, w, h], block: solid(w, h), same: true, full: { at: [0, 0], w, h } };
};
export const PIC = (at, size, more = {}) => ({ kind: 'picture', name: '小黑', by: 'person', place: { in: null, ord: '5' }, px: 'c'.repeat(64), of: [size[0] * 2, size[1] * 2], at, size, ...more });
export const TEXT = (at, more = {}) => ({ kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '6' }, at, text: { t: '周末领养', size: 20, weight: 700, color: '#ff2200', align: 'left', line: 1.3, ...more } });
export const SPOT = (points, about) => ({ kind: 'adjust', name: '圈的一块', by: 'person', place: { in: null, ord: '7' }, adjust: { type: 'tone', light: 10 }, area: { type: 'polygon', points, feather: 10, about } });

/** 一张图：`act` 照模块的规矩改（`offset` 加到 `at` 上），当场生效。 */
export function open(canvas, frame, layers) {
  let docs = new Map([
    ['canvas', { v: 1, src: 'a'.repeat(64), kind: 'png', space: 'srgb', ...canvas }],
    ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: 'a'.repeat(64) }],
    ...(frame ? [['frame', frame]] : []), ...Object.entries(layers).map(([id, layer]) => [`layers/${id}`, layer]),
  ]);
  const [acts, said, watchers] = [[], [], new Set()];
  let hand;
  const tell = () => { for (const watcher of [...watchers]) watcher({}); };
  const capability = {
    code: { doc, core, scene, frame: geometry, base, items, area }, page: 'p-one', ready: () => true, readOnly: () => null, docs: () => docs, version: () => 1, caughtUp: () => true,
    steps: () => ({ undo: null, redo: null }), inHand: (look) => { hand = look; return () => {}; }, onChange: (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); },
    async act(action) {
      acts.push(structuredClone(action));
      const path = `layers/${action.layer}`, was = docs.get(path);
      if (action.do === 'frame') {
        const next = doc.framed(docs.get('frame'), action.set);
        assert.ok(!doc.problemOf('frame', next ?? {}), '模块不收的裁法不该交出来');
        docs = new Map(docs);
        if (next) docs.set('frame', next);
        else docs.delete('frame');
      } else if (action.do === 'add') docs = new Map(docs).set(path, { by: 'person', place: { in: null, ord: '9' }, ...action.data });
      else {
        const next = withValues(was, action.do === 'move' ? { at: action.to } : action.set);
        if (next.adjust) next.adjust = doc.plainAdjust(next.adjust);
        docs = new Map(docs).set(path, action.offset ? { ...next, at: next.at.map((one, i) => one + action.offset[i]) } : next);
      }
      tell();
      return { version: 2 };
    },
  };
  const sight = createSight(capability.code, { held });
  let desk;
  const camera = createCamera({ paper: () => desk.plane(), room: () => ({ w: 1000, h: 700, top: 50, bottom: 60, side: 10 }) });
  desk = createDesk({ layers: capability, sight, camera, touch: false, say: (text) => said.push(text), changed() {} });
  camera.fit();
  return { desk, sight, camera, acts, said, capability, hand: () => hand(), docs: () => docs, put: (path, data) => { docs = new Map(docs); if (data) docs.set(path, data); else docs.delete(path); tell(); } };
}
