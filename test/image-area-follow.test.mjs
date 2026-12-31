// 圈的一块跟着谁走：合成（scene.mjs）、回执（serve.mjs 的 boxesFor）、页面（sight.ts）问的是同一处（frame.mjs）。
// 三份记号是收成一处之前算下来的：多边形的旧文档画出来、写回去、批注落点一个数都不许变。要改它们，先说得出哪种旧文档该变样。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { render } from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as frame from '../plugin/lib/image/frame.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { boxesFor } from '../plugin/lib/image/serve.mjs';
import { editorSource } from './support/editor.mjs';
import { randomFrame } from './support/frame-rounds.mjs';
import { another, blob, reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { createSight } = await editorSource()('image-editor/src/sight');
const FROM = 1_055_001, SEEDS = Array.from({ length: 900 }, (_, i) => FROM + i);
const now = { frame, scene, boxesFor };

/** 走一遍：每一处的回答收成一个记号；`met` 是几种情形各碰到几次。 */
function walked({ frame, scene, boxesFor }, seeds = SEEDS) {
  const seen = { scene: createHash('sha256'), boxes: createHash('sha256'), sight: createHash('sha256') };
  const met = { 没裁过: 0, 圈着照片: 0, 圈着一个字: 0, 圈着一张小图: 0, 圈着几样: 0, 停用了: 0, 整个在外面: 0, 换不过去: 0 };
  const put = (hash, value) => hash.update(JSON.stringify(value));
  for (const seed of seeds) {
    const { r, documents, pieceOf, add, step } = world(seed), one = pieceOf(1);
    for (let i = 0; i < 5; i++) add();
    const canvas = documents.get('canvas'), size = (layer) => (({ w, h, at }) => ({ w, h, at }))(one(layer));
    const held = (layer) => (({ w, h, at, data }) => ({ n: 1, ink: [0, 0, w, h], block: { w, h, at, data }, same: true, full: { w, h, at } }))(one(layer));
    const sight = createSight({ doc, frame }, { held });
    for (let i = 0; i < 4; i++) {
      step();
      const cut = r.int(4) ? randomFrame(r, canvas, { calm: true }) : {};
      if (Object.keys(cut).length > 0) documents.set('frame', cut);
      else documents.delete('frame');
      const plane = frame.planeOf(canvas, documents.get('frame')), n = Math.max(1, Math.max(plane.w, plane.h) / 240), size0 = [plane.w, plane.h].map((v) => Math.ceil(v / n)), [, , W, H] = shotAt(plane, n, size0);
      const photo = blob(random(seed), W, H, true);
      const [sheet, get] = scene(documents, { n, framed: true, size: size0, sizeOf: size, pieceOf: (layer) => (layer.kind === 'photo' ? { w: W, h: H, at: [0, 0], data: photo } : pieceOf(n)(layer)) });
      // 单子里像素的代号带着载入以后的流水号，不记；圈的代号就是那一圈的几何。
      put(seen.scene, sheet.layers.map(({ px, ...layer }) => layer));
      seen.scene.update(render(sheet, get, 0, 0, sheet.w, sheet.h));
      const spots = [...documents.keys()].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7)), boxes = new Map();
      for (const id of spots) {
        const box = doc.boxOf(documents, id, size);
        if (box) boxes.set(id, box);
      }
      const told = boxesFor(documents, boxes);
      put(seen.boxes, told);
      for (const id of spots) {
        const layer = { ...documents.get(`layers/${id}`), id };
        const asked = [...(layer.area?.points ?? []), [0, 0], [r.int(canvas.w), r.int(canvas.h)]];
        const ring = sight.ring(documents, layer);
        put(seen.sight, [sight.box(documents, id), sight.boxOnPaper(documents, id), ring, sight.cropped(documents, layer), sight.idle(documents, layer), asked.map((p) => [sight.toPlane(documents, layer, p), sight.toOwn(documents, layer, p), sight.toPaper(documents, layer, p)])]);
        if (!layer.area) continue;
        if (!documents.has('frame')) met.没裁过++;
        const kind = documents.get(`layers/${layer.area.about[0].layer}`)?.kind;
        if (sight.idle(documents, layer)) met.停用了++;
        else met[layer.area.about.length > 1 ? '圈着几样' : { text: '圈着一个字', picture: '圈着一张小图', photo: '圈着照片' }[kind]]++;
        if (told[id]?.out === 'all') met.整个在外面++;
        if (ring === null) met.换不过去++;
      }
    }
  }
  return { ...Object.fromEntries(Object.entries(seen).map(([name, hash]) => [name, hash.digest('hex')])), met };
}

const KEPT = {
  scene: '4e0bce8f7636ad5759c3f3ce136cf233eec3859a0e230ef1fa2651653d5b34a8',
  boxes: 'd5f9ca2639c6faf9a03046b829055aafdb07d87f55be4a614cdc62de166c15d1',
  sight: '78af5a205ced1fd2e02023776fc3e66cffb58fbb42ce80576fe585c9160aceff',
};

test('多边形的旧文档：画出来、回执说的框、页面上的圈和落点，和收成一处之前一个数都不差', () => {
  const { met, ...now3 } = walked(now);
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 15), [], `碰到的：${JSON.stringify(met)}`);
  assert.deepEqual(now3, KEPT);
});

test('去和回：一点换过去再换回来还在原处，和整圈换的一样；没裁过的给不给平面都一样；停用了的当圈着照片', () => {
  const met = { 跟着一层: 0, 跟着照片: 0, 停用了: 0, 没裁过: 0, 换不过去: 0, 切过: 0 };
  for (const seed of SEEDS.slice(0, 300)) {
    const { r, documents, pieceOf, add, step } = world(seed), one = pieceOf(1), canvas = documents.get('canvas');
    for (let i = 0; i < 6; i++) add();
    for (let i = 0; i < 3; i++) step();
    if (r.int(3)) documents.set('frame', randomFrame(r, canvas, { calm: true }));
    const plane = frame.planeOf(canvas, documents.get('frame')), boxOf = (id) => doc.boxOf(documents, id, (layer) => one(layer));
    for (const [path, layer] of documents) {
      if (!layer.area) continue;
      const by = frame.followed(documents, plane, layer, boxOf), why = `种子 ${seed} ${path}`, now = doc.aim(documents, layer);
      assert.deepEqual([by.ok, by.why, by.map], [now.ok, now.why, now.ok ? now.map : [1, 0, 0, 1, 0, 0]], why);
      met[by.ok ? (by.rider === null ? '跟着照片' : '跟着一层') : '停用了']++;
      if (!by.ok) assert.equal(by.rider, null, why);
      const there = layer.area.points.map(by.to), ring = by.ring(layer.area.points);
      if (there.includes(null)) { met.换不过去++; continue; }
      // 挨着消失线、远在画面外头的点，整圈换的时候会切掉。
      if (JSON.stringify(ring.points) !== JSON.stringify(there)) {
        met.切过++;
        for (const [x, y] of there) if (x >= 0 && y >= 0 && x <= plane.w && y <= plane.h) assert.ok(ring.points.some((p) => p[0] === x && p[1] === y), why);
      }
      for (const [i, point] of there.entries()) {
        const back = by.from(point), far = Math.max(1, ...point.map(Math.abs), ...layer.area.points[i].map(Math.abs));
        assert.ok(back.every((v, k) => Math.abs(v - layer.area.points[i][k]) < 1e-6 * far), `${why}：${layer.area.points[i]} → ${point} → ${back}`);
      }
      if (documents.has('frame')) continue;
      met.没裁过++;
      assert.deepEqual(ring.points, there, why);
      const plain = frame.followed(documents, null, layer, () => assert.fail('没裁过的不问框'));
      assert.deepEqual([plain.rider, plain.ring(layer.area.points), layer.area.points.map(plain.to)], [by.rider, ring, there], why);
    }
  }
  assert.deepEqual(Object.entries(met).filter(([name, many]) => many < (['换不过去', '切过'].includes(name) ? 1 : 30)), [], JSON.stringify(met));
});

test('只有一处在分跟着谁：把它改坏，合成、回执、页面三处都红', async () => {
  const few = SEEDS.slice(0, 90), good = walked(now, few);
  for (const [name, change] of Object.entries({
    一律跟着照片: ["return kind === 'text' || kind === 'picture' ? only : null;", 'return null;'],
    圈着几样的也跟头一样: ['about.length === 1 ? about[0].layer', 'about.length > 0 ? about[0].layer'],
  })) {
    const bad = await another('frame.mjs', [change]), using = { './frame.mjs': bad.url };
    const told = walked({ frame: bad, scene: (await another('scene.mjs', [], using)).scene, boxesFor: (await another('serve.mjs', [], using)).boxesFor }, few);
    for (const where of ['scene', 'boxes', 'sight']) await reddens(async () => assert.equal(told[where], good[where]), `${name}：${where}`);
  }
});
