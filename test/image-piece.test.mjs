// 只露一块的小图在页面上（image-editor/src 的 sight、outline、remarks、selection）：占哪照整张，点中、图钉照露着的。画出来对不对在 image-small-area，页面和后台一样在 image-page 那几份。
import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as frame from '../plugin/lib/image/frame.mjs';
import * as scene from '../plugin/lib/image/scene.mjs';
import { editorSource } from './support/editor.mjs';
import { allHit, counter, randomFrame } from './support/frame-rounds.mjs';
import { randomBox, randomMask } from './support/image-cells.mjs';
import { open } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';
import { reddens } from './support/image-world.mjs';

// 画界面的（.tsx）不在 Node 里跑：只拿批注用的那一样。
const load = editorSource({ 'editor-kit/src/ask/react': "export * from '@openartifactsai/editor-kit/ask/shelf';", 'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forget = () => {};' });
const { createSight, mendable } = await load('image-editor/src/sight');
const { cornersOf, createOutline } = await load('image-editor/src/outline');
const { createRemarks } = await load('image-editor/src/remarks');
const { connectSelection } = await load('image-editor/src/selection');

const W = 220, H = 160, SRC = 'a'.repeat(64), code = { doc, frame, scene };
const PHOTO = { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC };
const cover = new Map(); // 一样大的总是那一份：全不透明的
const solid = ([w, h]) => {
  const key = `${w} ${h}`;
  if (!cover.has(key)) cover.set(key, { w, h, at: [0, 0], data: new Uint8Array(w * h * 4).fill(255) });
  return cover.get(key);
};
const held = ({ size: [w, h] }) => ({ n: 1, key: '', ink: [0, 0, w, h], block: solid([w, h]), same: true, full: { at: [0, 0], w, h } });

/** 几层小图，多半带圈：两种圈、两种写法、反不反、羽化从没有到最大；叠着、伸到画外、半透明、藏着的都有。圈好以后有的又挪过、改过大小。 */
function some(r) {
  const masks = new Map(), layers = {};
  for (let i = 0, count = 1 + r.int(3); i < count; i += 1) {
    const id = `p${i}`, size = [20 + r.int(W * 1.3), 20 + r.int(H * 1.3)], at = [r.int(W) - 60, r.int(H) - 50];
    const px = String(i + 1).repeat(64), mine = r.int(2) === 0, { of, box } = randomBox(r, { w: W, h: H });
    masks.set(px, randomMask(r, ...of));
    const shape = r.int(2) ? { type: 'pixels', px, of, box } : { type: 'polygon', points: Array.from({ length: 3 + r.int(5) }, () => [r.int(W + 40) - 20, r.int(H + 40) - 20]) };
    const about = mine ? [{ layer: id, was: [size[0], 0, 0, size[1], ...at], saw: { px: 'e'.repeat(64) } }] : [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }];
    const area = r.int(5) ? { ...shape, feather: r.pick([0, 0, 2, 9, 40, 500]), about, ...(r.int(2) ? { invert: true } : {}) } : undefined;
    const moved = r.int(2) ? { at: at.map((v) => v + r.int(60) - 30), size: size.map((v) => Math.max(8, Math.round(v * (0.5 + r.next())))) } : { at, size };
    layers[id] = { kind: 'picture', name: `小图 ${i}`, by: 'agent', place: { in: null, ord: String(i + 3) }, px: 'e'.repeat(64), of: size, ...moved, ...(area ? { area } : {}), ...(r.int(4) ? {} : { opacity: 0.2 }), ...(r.int(9) ? {} : { hidden: true }) };
  }
  const how = r.int(3) ? randomFrame(r, { w: W, h: H }, { calm: true }) : {};
  const docs = new Map([['canvas', { v: 1, w: W, h: H, src: SRC, kind: 'png', space: 'srgb' }], ['layers/photo', PHOTO], ...Object.entries(layers).map(([id, layer]) => [`layers/${id}`, layer]), ...(Object.keys(how).length ? [['frame', how]] : [])]);
  return { docs, layers, maskOf: ({ area }) => masks.get(area.px) ?? null };
}
/** 把一层单独画出来，看每一点盖了几成：不透明度、混合都先去掉，像素全是实的，剩下的只有它在哪、圈让不让。 */
function alone({ docs, maskOf }, id) {
  const plane = frame.frameOf(docs), { opacity, blend, ...bare } = docs.get(`layers/${id}`);
  const [one, get] = scene.scene(new Map(docs).set(`layers/${id}`, bare), { framed: true, size: [plane.w, plane.h], maskOf, only: (layer) => layer.id === id, pieceOf: ({ size }) => solid(size) });
  delete one.end;
  const data = render(one, get, 0, 0, plane.w, plane.h);
  return (x, y) => data[(y * plane.w + x) * 4 + 3];
}

/** 随便点：点到谁，和「一层一层单独画出来，谁盖到一半以上」一样。 */
function clicked(make, count = 260) {
  const { seen, hit } = counter();
  for (let seed = 1_090_000; seed < 1_090_000 + count; seed += 1) {
    const r = random(seed), it = some(r), sight = make(code, { held }, undefined, it.maskOf), { w, h } = sight.plane(it.docs);
    if (w * h > 1e6) continue; // 单独画每一层太慢，这么大的留给别的种子
    const shown = Object.entries(it.layers).filter(([, { hidden }]) => !hidden).reverse().map(([id, layer]) => ({ id, layer, at: alone(it, id) }));
    for (let i = 0; i < 40; i += 1) {
      const [x, y] = [r.int(w), r.int(h)], want = shown.filter(({ at }) => at(x, y) >= 128).map(({ id }) => id);
      const got = sight.under(it.docs, [x + 0.5, y + 0.5], 2);
      assert.deepEqual(got.filter((id) => id !== 'photo'), want, `种子 ${seed}：(${x}, ${y})，${JSON.stringify([...it.docs])}`);
      for (const { id, layer, at } of shown) {
        if (!layer.area) continue;
        const [l, t, right, b] = sight.box(it.docs, id) ?? [0, 0, 0, 0];
        if (x < l || y < t || x >= right || y >= b) continue;
        hit(at(x, y) >= 128 ? '露着' : '洞里');
        hit('边上半透明', at(x, y) > 0 && at(x, y) < 255);
        hit('圈着自己', layer.area.about[0].layer !== 'photo');
        hit('圈着照片', layer.area.about[0].layer === 'photo');
        hit('裁过', it.docs.has('frame'));
        hit('拉正过', it.docs.get('frame')?.box?.quad !== undefined);
      }
      hit('叠着', want.length > 1);
    }
  }
  allHit(seen, 60);
}
test('点小图：只有露着的地方点得中，洞里点到的是下面那层；和一层一层单独画出来看的一样', () => clicked(createSight));

test('不看圈的、不看羽化的、当成照圈摆的，上面那条都红', async () => {
  const wrap = (change) => (parts, pieces, measure, maskOf) => createSight({ ...parts, scene: { ...scene, showsAt: change } }, pieces, measure, maskOf);
  for (const [name, change] of Object.entries({
    不看圈: () => true,
    不看羽化: (docs, layer, ...rest) => scene.showsAt(docs, { ...layer, area: { ...layer.area, feather: 0 } }, ...rest),
    差一个点: (docs, layer, [x, y], how) => scene.showsAt(docs, layer, [x + 1, y], how),
  })) await reddens(async () => clicked(wrap(change)), name);
});

test('占哪不看圈：框、坐标怎么换、挪到哪记成什么，和同一张没有圈的一个数不差', () => {
  const { seen, hit } = counter();
  for (let seed = 1_091_000; seed < 1_091_400; seed += 1) {
    const r = random(seed), it = some(r), sight = createSight(code, { held }, undefined, it.maskOf);
    const plain = new Map([...it.docs].map(([path, { area, ...layer }]) => [path, layer]));
    for (const id of Object.keys(it.layers)) {
      const [ringed, bare] = [it.docs, plain].map((docs) => {
        const layer = { ...docs.get(`layers/${id}`), id }, p = [13, 21];
        return [sight.box(docs, id), sight.boxOnPaper(docs, id), sight.toPlane(docs, layer, p), sight.toOwn(docs, layer, p), sight.toPaper(docs, layer, p), sight.anchor(docs, layer), sight.atFor(docs, layer, p), sight.cropped(docs, layer), sight.idle(docs, layer)];
      });
      assert.deepEqual(ringed, bare, `种子 ${seed}：${id}`);
      hit('带圈', it.layers[id].area !== undefined);
      hit('在裁掉的地方', ringed[7]);
    }
  }
  allHit(seen, 20);
});

test('找一处露着的：本来就露着的不动；在洞里的换到露着的一点；一大块都露着却找不着的没有', () => {
  const { seen, hit } = counter();
  for (let seed = 1_092_000; seed < 1_092_300; seed += 1) {
    const r = random(seed), it = some(r), sight = createSight(code, { held }, undefined, it.maskOf), { w, h } = sight.plane(it.docs);
    if (w * h > 1e6) continue;
    for (const [id, one] of Object.entries(it.layers)) {
      if (!one.area) continue;
      const layer = { ...one, id }, at = alone(it, id), box = sight.box(it.docs, id);
      if (!box || one.hidden) continue;
      const [l, t, right, b] = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(w, box[2]), Math.min(h, box[3])];
      if (right - l < 4 || b - t < 4) continue;
      const p = [l + r.next() * (right - l), t + r.next() * (b - t)], solidAt = ([x, y]) => at(Math.floor(x), Math.floor(y)) >= 128;
      let open = 0;
      for (let i = 0; i < 400; i += 1) open += solidAt([l + ((i % 20 + 0.5) * (right - l)) / 20, t + ((Math.floor(i / 20) + 0.5) * (b - t)) / 20]);
      const got = sight.shown(it.docs, layer, p);
      if (solidAt(p)) {
        assert.equal(got, p, `种子 ${seed}`);
        hit('本来就露着');
      } else if (open > 40) {
        assert.ok(solidAt(got), `种子 ${seed}：${id} 露着 ${open} / 400，停在 ${got}`);
        hit('换了一处');
      } else hit('几乎全挖空了');
      const rough = sight.shown(it.docs, layer, p, true); // 手拖着时估的：照不羽化的圈
      assert.ok(rough === p || scene.showsAt(it.docs, { ...layer, area: { ...one.area, feather: 0 } }, rough, it), `种子 ${seed}`);
    }
  }
  allHit(seen, 15);
});

test('蒙版没到：点不中，图钉也不挪；到了当场就认，文档还是那一份也认', () => {
  const area = { type: 'pixels', px: '1'.repeat(64), of: [10, 10], box: [0, 0, 100, 100], feather: 0, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] };
  const docs = new Map([['canvas', { v: 1, w: W, h: H, src: SRC, kind: 'png', space: 'srgb' }], ['layers/photo', PHOTO], ['layers/back', { kind: 'picture', name: '背景', by: 'agent', place: { in: null, ord: '2' }, px: SRC, of: [W, H], at: [0, 0], size: [W, H], area }]]);
  let mask = null, asked = 0;
  const counting = { ...scene, showsAt: (...how) => { asked += 1; return scene.showsAt(...how); } };
  const sight = createSight({ ...code, scene: counting }, { held }, undefined, () => mask), layer = { ...docs.get('layers/back'), id: 'back' };
  assert.deepEqual(sight.under(docs, [50, 50], 2), ['photo']);
  assert.deepEqual(sight.shown(docs, layer, [150, 50]), [150, 50]);
  mask = { w: 10, h: 10, data: new Uint8Array(100).fill(255) };
  assert.deepEqual(sight.under(docs, [50, 50], 2), ['back', 'photo']);
  assert.deepEqual(sight.under(docs, [150, 50], 2), ['photo']);
  asked = 0;
  for (let i = 0; i < 5; i += 1) sight.under(docs, [50, 50], 2);
  assert.equal(asked, 0, '同一份文档、同一点，问过的不再问：选中条每画一回都要问一遍');
});

/* ---- 桌面上的几样 ---- */

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

/** 换了背景的一张：背景比画布大一圈，正中挖空一块露出人像。 */
const HOLE = [[80, 40], [140, 40], [140, 130], [80, 130]];
const swapped = (more = {}, area = {}) => open({ w: W, h: H }, undefined, {
  back: { kind: 'picture', name: '背景', by: 'agent', place: { in: null, ord: '5' }, px: 'b'.repeat(64), of: [W + 20, H + 20], at: [-10, -10], size: [W + 20, H + 20],
    area: { type: 'polygon', points: HOLE, feather: 2, invert: true, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }], ...area }, ...more },
});
const remarksOf = ({ desk, sight }) => createRemarks({ scope: 'x', desk, rims: { loop: (docs, area) => { const ring = sight.loop(docs, area); return ring && [ring]; } }, caps: { comments: null, agent: null, links: null, history: null, proposals: null }, openPanel() {}, preview() {}, notify() {} });
const drawnBy = (it) => {
  const svg = { innerHTML: '' };
  createOutline(svg, it.desk, { layer: () => [[[0, 0], [9, 9], [0, 9]]], loop: () => [] }, () => false, () => null, () => null, () => [{ ids: ['back'], look: 'im-more' }])();
  return svg.innerHTML;
};

test('选中带圈的小图：描整张的框、四个角在整张上；和没有圈的画得一样', () => {
  const [ringed, bare] = [swapped(), swapped({ area: undefined })];
  for (const it of [ringed, bare]) it.desk.hold({ picked: { id: 'back', p: null } });
  assert.equal(drawnBy(ringed), drawnBy(bare));
  assert.match(drawnBy(ringed), /<rect class="im-sel"/);
  assert.match(drawnBy(ringed), /<rect class="im-more"/);
  assert.deepEqual(cornersOf(ringed.desk, 'back'), cornersOf(bare.desk, 'back'));
});

test('选中条：背景上点「下面是照片」；人像上点到的是照片，说得出上面没有背景；圈钉在照片上的给「改圈」，圈着自己的不给', () => {
  const it = swapped(), { desk } = it;
  let selection = null;
  const draw = connectSelection({ ring: () => null, chrome: { layout: { get: () => ({ wide: true }) }, selection(next) { selection = next; }, moved() {} }, desk, content: {}, pins: () => [], say() {}, typing: () => false,
    panel: () => null, tune() {}, props() {}, propsShown: () => false, crop() {}, tone() {}, spot() {}, keep: { whole() {}, use() {} }, mend: { open() {} } });
  const [out, hole] = [[20, 20], [110, 90]], ids = () => selection.tools.flat().map(({ id }) => id);
  assert.deepEqual([desk.under(out), desk.under(hole)], [['back', 'photo'], ['photo']]);
  desk.hold({ picked: { id: 'back', p: desk.sight.toOwn(desk.docs(), desk.layer('back'), out) } });
  draw();
  assert.deepEqual(ids(), ['what', 'other', 'mend', 'props', 'remove']);
  assert.equal(selection.tools.flat()[1].label, '下面是照片');
  desk.hold({ picked: { id: 'photo', p: hole } });
  draw();
  assert.ok(!ids().includes('other'), ids().join());
  const own = swapped({}, { about: [{ layer: 'back', was: [1, 0, 0, 1, -10, -10], saw: { px: 'b'.repeat(64) } }] });
  assert.deepEqual([mendable(desk.layer('back')) !== undefined, mendable(own.desk.layer('back')), mendable(swapped({ area: undefined }).desk.layer('back'))], [true, undefined, undefined]);
});

test('批注：指着背景的，图钉落在露着的地方；背景挪了、洞盖住原来那一点，换到最近的露着的一处；手拖着时也不进洞里', () => {
  const it = swapped(), { desk, put, docs } = it, remarks = remarksOf(it), inHole = ({ x, y }) => x > 81 && x < 139 && y > 41 && y < 129;
  const where = (place) => remarks.spot(JSON.stringify(place)).world;
  for (const place of [{ layer: 'back' }, { layer: 'back', p: [120, 90] }]) assert.ok(!inHole(where(place)), JSON.stringify([place, where(place)]));
  assert.deepEqual(where({ layer: 'back', p: [40, 40] }), { x: 30, y: 30 }, '露着的就在说的那一点');
  assert.deepEqual(where({ layer: 'photo', p: [110, 90] }), { x: 110, y: 90 }, '人像上的归照片，照旧');
  const { x, y } = where({ layer: 'back', p: [95, 90] }); // 平面上的 (85, 80)：洞的左边近
  assert.ok(x < 81 && Math.abs(y - 80) < 12, `${x}, ${y}`);
  const p = [60, 90]; // 平面上的 (50, 80)，露着；往右挪 40 就进洞里
  assert.deepEqual(where({ layer: 'back', p }), { x: 50, y: 80 });
  desk.attempt('back', { at: [30, -10] }, true);
  assert.ok(!inHole(where({ layer: 'back', p })));
  desk.letGo();
  put('layers/back', { ...docs().get('layers/back'), at: [30, -10] });
  assert.ok(!inHole(where({ layer: 'back', p })));
  // 新写的一条没说是哪一点：记下来的那一点也露着。
  const said = remarks.placeOf({ layer: 'back' });
  assert.ok(desk.sight.shows(desk.docs(), desk.layer('back'), desk.sight.toPlane(desk.docs(), desk.layer('back'), said.p)), JSON.stringify(said));
  // 圈着一块说的落在照片上，不归背景。
  assert.equal(remarks.placeOf({ area: { type: 'polygon', points: HOLE } }).layer, 'photo');
});

test('露没露不会一动就问：同一处只算一次；手拖着时图钉让位不算羽化，选中条不问', () => {
  const asked = [], it = swapped({}, { feather: 200 }), docs = it.desk.docs(), layer = it.desk.layer('back');
  const sight = createSight({ doc, frame, scene: { ...scene, showsAt(from, one, ...rest) { asked.push(one.area.feather); return scene.showsAt(from, one, ...rest); } } }, { held });
  for (let i = 0; i < 60; i += 1) sight.under(docs, [20.1 + i / 100, 20.5], 2);
  assert.deepEqual(asked, [200]);
  asked.length = 0;
  for (let i = 0; i < 30; i += 1) { const one = { ...layer, at: [layer.at[0] + i, layer.at[1]] }; sight.shown(new Map(docs).set('layers/back', one), one, [110, 90], true); }
  assert.ok(asked.length > 0 && asked.every((feather) => feather === 0), '拖着时算了羽化');
  let count = 0;
  const desk = { ...it.desk, under: (p) => { count += 1; return it.desk.under(p); }, trial: () => ({ id: 'back', set: {}, held: true }) };
  desk.hold({ picked: { id: 'back', p: [30, 30] } });
  const draw = connectSelection({ ring: () => null, chrome: { layout: { get: () => ({ wide: true }) }, selection() {}, moved() {} }, desk, content: {}, pins: () => [], say() {}, typing: () => false, panel: () => null, propsShown: () => false, keep: {}, mend: {} });
  for (let i = 0; i < 30; i += 1) draw();
  assert.equal(count, 0);
});
