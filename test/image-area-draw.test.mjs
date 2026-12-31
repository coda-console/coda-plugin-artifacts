// 圈的一块画在哪、盖多少：按像素存的、反过来的、照片只露一块的。按块拼和整张一个字节不差的随机在 image-core、image-framed，后台和页面一个字节不差的在 image-tone-child。
import assert from 'node:assert/strict';
import test from 'node:test';
import { finish, render } from '../plugin/lib/image/core.mjs';
import { frameOf, KIT, planeOf } from '../plugin/lib/image/frame.mjs';
import { read } from '../plugin/lib/image/png.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { look, pngOf } from './support/image-files.mjs';
import { fileOf, inside, maskFile, opened } from './support/image-inside.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const SRC = 'a'.repeat(64), STILL = [1, 0, 0, 1, 0, 0], PX = 'b'.repeat(64), CELL = 2, W = 240, H = 180;
const about = [{ layer: 'photo', was: STILL, saw: { px: SRC } }];
/** 一块斜着的椭圆，边上有过渡；一格两个点，框从 (40, 30) 起。 */
const MASK = (() => {
  const [w, h] = [70, 56], data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = [(x - 35 + (y - 28) * 0.3) / 28, (y - 28) / 20], far = 1 - Math.sqrt(u * u + v * v);
    data[y * w + x] = Math.round(Math.min(1, Math.max(0, far * 9 + 0.5)) * 255);
  }
  return { w, h, data };
})();
const CELLS = { type: 'pixels', px: PX, of: [MASK.w, MASK.h], box: [40, 30, MASK.w * CELL, MASK.h * CELL], feather: 0, about };
const ROUND = { type: 'polygon', points: [[60, 40], [170, 60], [150, 130], [50, 120]], feather: 0, about };
const maskOf = ({ area }) => (area.px === PX ? MASK : null);

/** 照片和一层反相；`area` 是反相那一层的圈，`cut` 是照片的。 */
const docsOf = ({ area, cut, frame, kind = 'png', more = [], hidden, w = W, h = H, src = SRC } = {}) => new Map([
  ['canvas', { v: 1, w, h, src, kind, space: 'srgb' }],
  ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src, ...(cut && { area: cut }), ...(hidden && { hidden }) }],
  ...more,
  ...(area ? [['layers/spot', { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: '9' }, adjust: { type: 'invert' }, area }]] : []),
  ...(frame ? [['frame', frame]] : []),
]);
/** 那一层的蒙版，画布上每一点盖几成：{ w, h, at(x, y) }。没画那一层的回 null，不带蒙版的处处 255。 */
function covered(code, documents, { id = 'spot', ...how } = {}) {
  const [doc, get] = code(documents, { framed: true, maskOf, pieceOf: () => null, ...how }), layer = doc.layers.find((one) => one.id === id);
  if (!layer) return null;
  if (!layer.mask) return { w: doc.w, h: doc.h, at: () => 255 };
  const { at: [x0, y0], w, h, px } = layer.mask, one = w && h && get(px).block(0, 0); // 画布不到一块大
  return { w: doc.w, h: doc.h, at: (x, y) => (x < x0 || y < y0 || x >= x0 + w || y >= y0 + h ? 0 : one[(y - y0) * w + x - x0]) };
}

const FRAMES = {
  没裁: undefined,
  裁小: { box: { at: [30, 20], size: [150, 120], tilt: 0 } },
  右转: { pose: { turn: 1 } }, 掉个头: { pose: { turn: 2 } }, 左转: { pose: { turn: 3 } },
  翻: { pose: { turn: 0, mirror: true } }, 转了又翻: { pose: { turn: 1, mirror: true } },
  '歪 5 度': { box: { at: [20, 20], size: [190, 130], tilt: 5 } },
  加边: { pad: [9, 30, 21, 4] },
  拉正: { box: { at: [0, 0], size: [180, 140], tilt: 0, quad: [[30, 20], [215, 34], [200, 165], [22, 150]] } },
};

/** 裁过的平面上一点盖几成，等于它在照片上那一处盖几成：最多差一格，就是在那一处周围一格的最浅和最深之间。 */
function stays(code) {
  let edges = 0;
  for (const area of [CELLS, ROUND]) {
    const whole = covered(code, docsOf({ area }));
    for (const [name, frame] of Object.entries(FRAMES)) for (const n of [1, 2]) {
      const documents = docsOf({ area, frame }), plane = planeOf(documents.get('canvas'), frame), got = covered(code, documents, { n }), why = `${area.type} ${name}，缩 ${n} 倍`;
      assert.ok(got, why);
      let full = 0;
      for (let y = 1; y < got.h - 1; y += 3) for (let x = 1; x < got.w - 1; x += 3) {
        const at = KIT.through(plane.back, [((x + 0.5) * plane.w) / got.w, ((y + 0.5) * plane.h) / got.h]);
        if (!at || at[0] < 4 || at[1] < 4 || at[0] > W - 4 || at[1] > H - 4) continue;
        const reach = CELL + n / 2 + 0.5, near = [];
        for (let v = Math.floor(at[1] - reach); v <= at[1] + reach; v++) for (let u = Math.floor(at[0] - reach); u <= at[0] + reach; u++) near.push(whole.at(u, v));
        const value = got.at(x, y);
        assert.ok(value >= Math.min(...near) - 2 && value <= Math.max(...near) + 2, `${why}：(${x}, ${y}) 盖 ${value}，照片上那一处是 ${Math.min(...near)}～${Math.max(...near)}`);
        if (value === 255) full++;
        if (value > 0 && value < 255) edges++;
      }
      assert.ok(full > 100, `${why}：圈里 ${full} 点`);
    }
  }
  assert.ok(edges > 300, `${edges}`);
}
test('裁小、转、翻、歪着、加边、拉正以后：圈还在照片上原来那一处，差不到一格', () => stays(scene));

/** 正的加反的处处 255。羽化也是；裁过的、缩小的也是。 */
function halves(code) {
  for (const base of [CELLS, ROUND]) for (const feather of [0, 14]) for (const [name, frame] of Object.entries(FRAMES)) {
    const area = { ...base, feather }, one = covered(code, docsOf({ area, frame }), { n: 1.5 }), other = covered(code, docsOf({ area: { ...area, invert: true }, frame }), { n: 1.5 });
    for (let y = 0; y < one.h; y += 2) for (let x = 0; x < one.w; x += 2) if (one.at(x, y) + other.at(x, y) !== 255) assert.fail(`${area.type} ${name}，羽化 ${feather}：(${x}, ${y}) 是 ${one.at(x, y)} 和 ${other.at(x, y)}`);
  }
}
test('反过来：正的加反的，画面上处处 255', () => halves(scene));

const WORDS = (more) => ['layers/words', { kind: 'text', name: '字', by: 'person', place: { in: null, ord: '5' }, at: [100, 90], text: { t: '字', size: 20, weight: 500, color: '#112233', align: 'left', line: 1.2 }, ...more }];
const words = [{ layer: 'words', was: [1, 0, 0, 1, 90, 80], saw: { text: WORDS()[1].text } }], sizeOf = () => ({ at: [0, -10], w: 20, h: 20 });

/** 圈整个在画面外的反过来是整张；跟着字走、停用、料没到的各是什么样。 */
function told(code) {
  const every = (got, value, why) => { assert.ok(got, why); for (let y = 0; y < got.h; y += 5) for (let x = 0; x < got.w; x += 5) assert.equal(got.at(x, y), value, why); };
  const gone = { box: { at: [190, 140], size: [40, 36], tilt: 0 } }, both = [CELLS, ROUND];
  for (const area of both) {
    every(covered(code, docsOf({ area, frame: gone })), 0, `${area.type}：圈在裁掉的地方`);
    every(covered(code, docsOf({ area: { ...area, invert: true }, frame: gone })), 255, `${area.type}：反过来，整张都算`);
    // 圈整个翻到消失线那一头：正的没得画，反的还是整张。
    const steep = { box: { at: [-90, -60], size: [100, 90], tilt: 0, quad: [[200, 100], [230, 100], [238, 176], [192, 176]] } }, far = { ...area, ...(area.type === 'pixels' ? { box: [0, -8000, 140, 112] } : { points: area.points.map(([x, y]) => [x, y - 8000]) }) };
    assert.equal(covered(code, docsOf({ area: far, frame: steep })), null, `${area.type}：换不过去的不画`);
    every(covered(code, docsOf({ area: { ...far, invert: true }, frame: steep })), 255, `${area.type}：换不过去的反过来是整张`);
    // 跟着字：字从 (90, 80) 挪到 (100, 90)；整张右转，字还是正的，正中从 (110, 90) 到 (90, 110)。
    const rides = { ...area, about: words }, frame = FRAMES.右转, still = covered(code, docsOf({ area })), moved = covered(code, docsOf({ area: rides, frame, more: [WORDS()] }), { sizeOf });
    for (let y = 0; y < moved.h; y += 3) for (let x = 0; x < moved.w; x += 3) assert.equal(moved.at(x, y), still.at(x + 10, y - 30), `${area.type}：跟着字走了 (-10, 30)，形状不转`);
    for (const invert of [false, true]) {
      const it = { ...rides, ...(invert && { invert }) }, why = `${area.type}${invert ? '，反过来' : ''}`;
      assert.equal(covered(code, docsOf({ area: it, frame, more: [WORDS()] }), { sizeOf: () => null }), null, `${why}：字还没量到`);
      assert.equal(covered(code, docsOf({ area: it, more: [WORDS({ hidden: true })] }), { sizeOf }), null, `${why}：字藏了`);
      assert.equal(covered(code, docsOf({ area: it }), { sizeOf }), null, `${why}：字没了`);
      if (area.type === 'pixels') assert.equal(covered(code, docsOf({ area: { ...area, ...(invert && { invert }) } }), { maskOf: () => null }), null, `${why}：蒙版没到`);
    }
  }
}
test('圈在裁掉的地方，反过来整张都算；跟着字挪；字藏了、没了、没量到、蒙版没到的都不画', () => told(scene));

test('画的那几句各写坏一份，上面三条里管它的那条会红', async () => {
  for (const [name, check, changes] of [
    ['照片裁过以后没换回原图', stays, [['back: plane?.back, across', 'across']]],
    ['缩小时照画布的格子取', stays, [['const [across, down] = stepOn(plane ?? canvas, doc);\n    const map', 'const [across, down] = [1, 1];\n    const map']]],
    ['点圈反过来没反', halves, [["invert ? reversed(polygon(points, feather, doc.w, doc.h, part), part) : polygon", 'false ? null : polygon']]],
    ['反过来只在圈的框里反', halves, [['bounds = invert ? { at: [0, 0], w: doc.w, h: doc.h } : boundsOf(points', 'bounds = boundsOf(points']]],
    ['换不过去的反过来也不画', told, [['if (!ring) return invert ? null : undefined;', 'if (!ring) return undefined;']]],
    ['字没量到就当整张', told, [['if (plane && it.rider !== null && !at(it.rider)) return late();', '']]],
    ['没跟着字', told, [['by: it.by, aim', 'by: null, aim']]],
    ['没照圈的那一刻', told, [['aim: it.map, box', 'aim: null, box']]],
    ['停用了也画', told, [['const opacity = layer.opacity ?? 1, mask = aim(documents, layer).ok ? ', 'const opacity = layer.opacity ?? 1, mask = true ? ']]],
  ]) {
    const { scene: broken } = await another('scene.mjs', changes);
    await reddens(async () => check(broken), name);
  }
});

// ---- 照片只露一块 ----
const FULL = { ...CELLS, box: [-20, -20, 280, 224] };
/** 照片整块取好样，画出来、收好尾。 */
function shown({ scene, render }, documents, photo, under = null) {
  const canvas = documents.get('canvas'), plane = frameOf(documents), frame = documents.get('frame'), size = [plane.w, plane.h], [, , w, h] = shotAt(plane, 1, size);
  const taken = plane.way === 'same' ? photo : photoOn(canvas, frame, photo, [w, h]), full = { w: MASK.w, h: MASK.h, data: new Uint8Array(MASK.w * MASK.h).fill(255) };
  const [doc, get] = scene(documents, { framed: true, size, maskOf: ({ area }) => (area.box === FULL.box ? full : MASK), pieceOf: () => ({ ...taken, at: [0, 0] }) });
  return { w: doc.w, h: doc.h, data: finish(render(doc, get, 0, 0, doc.w, doc.h), { x: 0, y: 0, w: doc.w, h: doc.h }, doc, under) };
}
const photoOf = (seed, solid) => ({ w: W, h: H, data: blob(random(seed), W, H, solid) });

/** 整张都圈着和没圈一个字节不差：歪着的、垫了黑底的 JPG，边上也不多一圈白。 */
function nothingLost(code) {
  for (const [name, frame] of Object.entries(FRAMES)) for (const kind of ['jpeg', 'png']) {
    const photo = photoOf(3, kind === 'jpeg'), fill = { ...frame, fill: '#101010' };
    const plain = shown(code, docsOf({ kind, frame: fill }), photo, [16, 16, 16]), whole = shown(code, docsOf({ kind, frame: fill, cut: FULL }), photo, [16, 16, 16]);
    assert.ok(Buffer.from(plain.data).equals(Buffer.from(whole.data)), `${kind} ${name}`);
  }
}
/** 露着的是照片，别处 PNG 是空的、JPG 是白的；边上按盖了几成混。 */
function onlyThere(code) {
  for (const invert of [false, true]) for (const area of [CELLS, ROUND]) for (const [name, frame] of Object.entries({ 没裁: undefined, 右转: FRAMES.右转 })) for (const kind of ['png', 'jpeg']) {
    const photo = photoOf(5, true), cut = { ...area, feather: 6, ...(invert && { invert }) }, documents = docsOf({ kind, frame, cut }), got = shown(code, documents, photo), plain = shown(code, docsOf({ kind, frame }), photo);
    const mask = covered(scene, docsOf({ frame, area: cut }));
    for (let y = 0; y < got.h; y += 2) for (let x = 0; x < got.w; x += 2) {
      const i = (y * got.w + x) * 4, m = mask.at(x, y), [r, g, b, a] = got.data.subarray(i, i + 4), was = plain.data.subarray(i, i + 3), why = `${kind} ${area.type} ${name}${invert ? ' 反过来' : ''}：(${x}, ${y}) 盖 ${m}`;
      assert.equal(a, kind === 'png' ? m : 255, why);
      for (const [k, v] of [r, g, b].entries()) if (m > 0 || kind === 'jpeg') assert.ok(Math.abs(v - (kind === 'png' ? was[k] : (was[k] * m + 255 * (255 - m)) / 255)) <= 0.51, `${why}：${v}，照片是 ${was[k]}`);
    }
  }
}
test('照片只露一块：露着的一点不变，别处 PNG 是空的、JPG 是白的；整张都圈着的和没圈一个字节不差', async () => {
  nothingLost({ scene, render });
  onlyThere({ scene, render });
  for (const [name, check, order, core] of [
    ['JPG 没铺白', onlyThere, [['(layer.hidden || layer.area)', 'layer.hidden']], []],
    ['照片没带蒙版', onlyThere, [['      if (mask) it.mask = mask;\n      if (layer.glow)', '      if (layer.glow)']], []],
    ['一点一点叠时不看盖几成', onlyThere, [], [['opacity * (shape[m] / 255), under', 'opacity, under']]],
  ]) {
    const broken = { ...await another('scene.mjs', order), ...await another('core.mjs', core) };
    await reddens(async () => check(broken), name);
  }
});

test('写回：没有透明的 PNG、16 位的、灰度的、WebP、JPG，照片只露一块、里里外外各是什么', async () => {
  const tasks = await inside(), r = random(1_059_801), solid = blob(r, W, H, true), deep = Array.from({ length: W * H * 3 }, (_, i) => (i * 131 + (i >> 7) * 77) % 65_536);
  const files = {
    没有透明的: [pngOf({ w: W, h: H, bits: 8, type: 2, samples: [...solid].filter((_, i) => i % 4 < 3) }, r)],
    '16 位的': [pngOf({ w: W, h: H, bits: 16, type: 2, samples: deep }, r)],
    灰度的: [pngOf({ w: W, h: H, bits: 8, type: 0, samples: [...solid].filter((_, i) => i % 4 === 0) }, r)],
    webp: [await fileOf('webp', { w: W, h: H, data: solid }, 0), 3],
    jpeg: [await fileOf('jpeg', { w: W, h: H, data: new Uint8ClampedArray(W * H * 4).map((_, i) => [40, 90, 160, 255][i % 4]) }, 0), 6],
  };
  for (const [name, [bytes, near = 1]] of Object.entries(files)) {
    const it = opened(bytes), { px, path } = maskFile(r, MASK), { src } = it.canvas, before = await look(bytes);
    const cut = { ...CELLS, px, about: [{ layer: 'photo', was: STILL, saw: { px: src } }] }, bare = name === 'jpeg';
    it.pieces[px] = path;
    for (const invert of [false, true]) {
      it.documents.set('layers/photo', { ...it.documents.get('layers/photo'), area: { ...cut, ...(invert && { invert }) } });
      const { bytes: made } = await tasks.out(it), after = await look(made), mask = covered(scene, docsOf({ area: { ...CELLS, ...(invert && { invert }) } })), why = `${name}${invert ? '，反过来' : ''}`;
      assert.deepEqual([after.w, after.h], [W, H], why);
      for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
        const i = (y * W + x) * 4, m = mask.at(x, y);
        if (m > 0 && m < 255) { if (!bare) assert.ok(Math.abs(after.data[i + 3] - m) <= near, why); continue; }
        if (!bare) assert.equal(after.data[i + 3], m, `${why}：(${x}, ${y})`);
        if (m === 0 && !bare) continue;
        const edge = bare && [[-9, 0], [9, 0], [0, -9], [0, 9]].some(([u, v]) => mask.at(Math.min(W - 1, Math.max(0, x + u)), Math.min(H - 1, Math.max(0, y + v))) !== m); // JPG 一小格八个点，挨着边的会渗
        for (let k = 0; k < 3 && !edge; k++) assert.ok(Math.abs(after.data[i + k] - (m === 0 ? 255 : before.data[i + k])) <= near, `${why}：(${x}, ${y}) 是 ${after.data[i + k]}`);
      }
      if (name === '16 位的') { // 全露着的点，十六位一位不差
        const { bits, type, samples } = read(made);
        assert.deepEqual([bits, type], [16, 6]);
        for (let i = 0; i < W * H; i += 7) if (mask.at(i % W, Math.floor(i / W)) === 255) assert.deepEqual([...samples.subarray(i * 4, i * 4 + 4)], [...deep.slice(i * 3, i * 3 + 3), 65_535], why);
      }
    }
  }
});

test('蒙版的文件不在、坏了的：写回停下，不照没有它的写', async () => {
  const tasks = await inside(), r = random(1_059_802), it = opened(await fileOf('png', photoOf(1, true), 0)), { px } = maskFile(r, MASK);
  it.documents.set('layers/photo', { ...it.documents.get('layers/photo'), area: { ...CELLS, px, about: [{ layer: 'photo', was: STILL, saw: { px: it.canvas.src } }] } });
  await assert.rejects(tasks.out({ ...it, pieces: { ...it.pieces, [px]: '/没有这个文件' } }), { code: 'bad_file' });
  const { path } = maskFile(r, { ...MASK, data: MASK.data.toReversed() });
  await assert.rejects(tasks.out({ ...it, pieces: { ...it.pieces, [px]: path } }), { code: 'bad_file' });
});
