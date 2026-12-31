// 裁过的图怎么画：scene 的 framed、core 的 finish 和 soft、warp.mjs。随机的几条在 support/framed-rounds.mjs，每条配故意写坏的几份。
import assert from 'node:assert/strict';
import test from 'node:test';
import { finish, render, soft } from '../plugin/lib/image/core.mjs';
import { frameOf, planeOf } from '../plugin/lib/image/frame.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { allHit } from './support/frame-rounds.mjs';
import { nothingMoves, paperAgrees, photosAgree, piecesAgree, placesAgree } from './support/framed-rounds.mjs';
import { another, blob, fresh, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const START = 1_003_195, FROM = Number(process.env.FRAMED_FROM ?? START), MANY = Number(process.env.FRAMED_SEEDS ?? 0);
/** 平常的一段：从一颗种子岔开。FRAMED_FROM、FRAMED_SEEDS：换一段多跑。 */
const seeds = (count) => Array.from({ length: MANY || count }, (_, i) => (MANY ? FROM + i : FROM * 1000 + i));
const PAPER = Array.from({ length: 1500 }, (_, i) => 1_010_501 + i);
const page = async ({ core = [], order = [], warp = [] } = {}) => ({ ...await fresh(core, order), ...await another('warp.mjs', warp) });

const SRC = 'a'.repeat(64);
const docsOf = ({ w, h, kind = 'png' }, frame, layers = {}, photo = {}) => new Map([
  ['canvas', { v: 1, w, h, src: SRC, kind, space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC, ...photo }],
  ...Object.entries(layers).map(([id, data], i) => [`layers/${id}`, { name: id, by: 'person', place: { in: null, ord: `${i + 2}` }, ...data }]), ...(frame ? [['frame', frame]] : []),
]);
/** 整张画出来：[像素, 单子, 收尾以前的]。`photo`：没裁的照片。 */
function drawn(documents, photo, { pieceOf = () => null, under = null, ...more } = {}) {
  const canvas = documents.get('canvas'), { out, n, way, ...plane } = frameOf(documents), frame = documents.get('frame'), size = n > 1 ? [out.w, out.h] : [plane.w, plane.h], [, , W, H] = shotAt(plane, n, size);
  const taken = way === 'same' ? photo : photoOn(canvas, frame, photo, [W, H]);
  const [doc, get] = scene(documents, { n, framed: true, size, pieceOf: (layer) => (layer.kind === 'photo' ? { ...taken, at: [0, 0] } : pieceOf(layer)), ...more });
  const bare = render(doc, get, 0, 0, doc.w, doc.h);
  return [finish(bare.slice(), { x: 0, y: 0, w: doc.w, h: doc.h }, doc, under), doc, bare];
}
const flat = (w, h, color) => ({ w, h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => color[i % 4]) });
const dot = (data, w, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test('随机的裁法、随机的层：照片一格格取、画面一格格画、一格格垫底切角，拼起来和整张算的一个字节不差', async () => {
  allHit(await piecesAgree(await page(), seeds(160)));
});
test('圈按像素存的、反过来的、照片只露一块的也一样；写了等于没写的，这几种圈画出来也不变', async () => {
  const made = await page(), cells = { cells: true }, at = (from, count) => Array.from({ length: count }, (_, i) => from + i);
  allHit(await piecesAgree(made, at(1_059_401, 160), cells), 2);
  allHit(nothingMoves(made, at(1_059_601, 120), cells));
  allHit(await piecesAgree(made, at(1_070_101, 80), { ...cells, holes: true }), 1);
  allHit(nothingMoves(made, at(1_070_201, 120), { ...cells, holes: true }), 1);
});
test('写了等于没写的：给不给 framed，单子和像素都一样，收尾一个点都不碰', async () => {
  allHit(nothingMoves(await page(), seeds(150)));
});
test('照片落在哪：和照几何反算的一样，翻到背后的、照片外面的是空的；没歪没拉正的一个点一个点照搬', () => {
  allHit(photosAgree(photoOn, seeds(400)));
});
test('字、小图、圈画在哪：和照几何另算的一样；羽化跟着放大、收在 500；整个在裁掉的地方的不画', () => {
  allHit(placesAgree(scene, seeds(3000)));
});
test('藏了照片的 JPG，没歪没拉正的：白纸就是照片露着的那一格，框伸到照片外面的不算；各种大小都和取来的照片一个点不差', () => {
  allHit(paperAgrees(scene, PAPER));
});
test('框伸到照片外面、写了绿的底、上面反相：歪不歪那一点，伸出去的都是绿的，照片那块都是黑的', () => {
  const at = { w: 60, h: 40, kind: 'jpeg' }, layers = { back: { kind: 'adjust', adjust: { type: 'invert' } } };
  for (const tilt of [0, 0.1, 5]) {
    const [data, { w }] = drawn(docsOf(at, { box: { at: [-30, 0], size: [80, 40], tilt }, fill: '#00ff00' }, layers, { hidden: true }), flat(60, 40, [1, 2, 3, 255]), { under: [0, 255, 0] });
    assert.deepEqual([dot(data, w, 8, 20), dot(data, w, 60, 20)], [[0, 255, 0, 255], [0, 0, 0, 255]], `歪 ${tilt}`);
  }
});
test('给了画布大小的：照片块两头都照这一边自己的比例换，总在画布里，至少一个点；没给的照旧', () => {
  // 160×16 加边成 160×24，缩成 16×2：横着十分之一，竖着十二分之一。
  const thin = frameOf(docsOf({ w: 160, h: 16 }, { pad: [5, 0, 3, 0], size: { w: 16 } }));
  assert.deepEqual([thin.out.w, thin.out.h, shotAt(thin, thin.n, [16, 2])], [16, 2, [0, 0, 16, 2]]);
  let small = 0, edge = 0, full = 0;
  for (const seed of seeds(4000)) {
    const r = random(seed), [w, h] = [1 + r.int(r.pick([8, 300, 4000])), 1 + r.int(r.pick([8, 300, 4000]))];
    const bare = r.int(5) === 0, pad = () => (bare ? 0 : r.int(r.pick([1, 4, 60, 4000])));
    const plane = planeOf({ w, h }, { pad: [pad(), pad(), pad(), pad()], ...(r.int(2) ? { pose: { turn: r.int(4), mirror: r.int(2) === 0 } } : {}) });
    const size = [plane.w, plane.h].map((side) => 1 + r.int(r.pick([3, 40, side, 2 * side])));
    const got = shotAt(plane, 1 + r.next() * 9, size), why = `种子 ${seed}：${JSON.stringify([plane.w, plane.h, plane.shot, size, got])}`;
    for (const k of [0, 1]) {
      const [from, span, whole, most] = [plane.shot[k], plane.shot[k + 2], [plane.w, plane.h][k], size[k]], at = got[k], len = got[k + 2];
      assert.ok(at >= 0 && len >= 1 && at + len <= most, why);
      const off = [Math.abs(at - (from * most) / whole), Math.abs(at + len - ((from + span) * most) / whole)];
      if (Math.round(((from + span) * most) / whole) > Math.round((from * most) / whole)) assert.ok(Math.max(...off) <= 0.5, why);
      else { // 这一边缩到不足一点：还是占一个点，一头准、另一头让出去
        assert.ok(len === 1 && Math.min(...off) <= 0.5 && Math.max(...off) <= 1.5, why);
        small++;
        if (Math.round((from * most) / whole) === most) edge++;
      }
    }
    if (bare) { assert.deepEqual(got, [0, 0, ...size], why); full++; }
    const n = r.pick([1, 2, 4, 8, 1 + r.next() * 9]), [x, y, sw, sh] = plane.shot;
    assert.deepEqual(shotAt(plane, n), [Math.round(x / n), Math.round(y / n), Math.ceil(sw / n), Math.ceil(sh / n)], why);
  }
  assert.ok(MANY || (small > 100 && edge > 10 && full > 100), `碰到的：不足一点 ${small}、贴着右边下边 ${edge}、不加边 ${full}`);
});
test('故意写坏的几份，上面几条都得红', async () => {
  for (const [name, { order = [], warp = [] }] of Object.entries({
    '没歪的整块都是纸': { order: [['[{ w: patch[2], h: patch[3], at: patch }]', '[{ w: shot[2], h: shot[3], at: [0, 0] }]']] },
    '纸没挪到照片那儿': { order: [['h: patch[3], at: patch }', 'h: patch[3], at: [0, 0] }']] },
    '压在边上的看除法的零头': { warp: [['const EDGE = 1e-6;', 'const EDGE = 0;']] },
    '纸照整点数、不照正中': { warp: [['!holds(from + 0.5)', '!holds(from)']] },
  })) await reddens(async () => paperAgrees((await another('scene.mjs', order, { './warp.mjs': (await another('warp.mjs', warp)).url })).scene, PAPER), name);
  const run = (count) => Array.from({ length: count }, (_, i) => START * 1000 + i); // 换一段多跑时也用这一段：几十颗里撞不撞得见，看是哪几颗
  for (const [name, broken] of Object.entries({
    '取照片从这一格的边上起算': { warp: [['const u = x0 + x + 0.5', 'const u = x + 0.5']] },
    '照搬从这一格的边上起算': { warp: [['onto(back, x0, y0 + y)', 'onto(back, x0, y)']] },
    '切角照这一格的宽': { core: [['Math.min(u + 0.5, W - u - 0.5)', 'Math.min(u + 0.5, w - u - 0.5)']] },
    '垫底照这一格的位置': { core: [['between(x + i * step, W', 'between(i * step, W']] },
    '隔着取的垫底没隔开': { core: [['between(x + i * step, W', 'between(x + i, W']] },
    '白纸只认头一块': { order: [[': listed(pieceOf(layer))) {', ': listed(pieceOf(layer)).slice(0, 1)) {']] },
  })) await reddens(async () => piecesAgree(await page(broken), run(80)), name);
  for (const [name, broken] of Object.entries({
    '等于没写的也走裁过的路': { order: [["cropped && cropped.way !== 'same' ? cropped : null", 'cropped']] },
    '没有要做的也收尾': { core: [['if (!end) return pixels;', "if (!end) end = { fill: null, round: 100, flat: false };"]] },
  })) await reddens(async () => nothingMoves(await page(broken), run(60)), name);
  for (const [name, broken] of Object.entries({
    '背后的也取': [['if (!(k > 0)) continue;', 'if (k === 0) continue;']], '照搬的差一个点': [['b * y + c + (a + b - 1) / 2', 'b * y + c']], '横竖用同一个比例': [['down = plane.h / H', 'down = plane.w / W']],
    '取样的正中没退半个点': [[': px - 0.5, cy', ': px, cy']],
  })) await reddens(async () => photosAgree((await another('warp.mjs', broken)).photoOn, run(300)), name);
  for (const [name, broken] of Object.entries({
    '羽化没跟着放大': [['area.feather * ring.grow', 'area.feather']], '羽化没收住': [['Math.min(500, area.feather * ring.grow)', '(area.feather * ring.grow)']],
    '先除再挪': [['small(v + move[i])', 'small(v) + move[i]']], '裁掉的照画': [["=== 'all'", "=== 'none'"]],
    '圈没换到平面上': [['ring.points.map(', '(plane ? followed(documents, null, layer).ring(layer.area.points).points : ring.points).map(']],
    '转过、摆平、拉正以后圈没换': [['ring.points.map(', '(plane && [documents.get(`frame`)].some((frame) => frame.pose || frame.box?.tilt || frame.box?.quad) ? followed(documents, null, layer).ring(layer.area.points).points : ring.points).map(']],
  })) await reddens(async () => placesAgree((await fresh([], broken)).scene, run(3000)), name);
});

test('消失线：分母不大于 0 的一律是空的，哪怕除出来落在照片里', () => {
  // 往右收，到 1000 那条竖线就没了；照片还有右边那一大半，翻到背后以后落在左边。
  const canvas = { w: 2000, h: 500 }, quad = [[0, 0], [500, 0], [500, 250], [0, 500]], photo = flat(2000, 500, [10, 200, 30, 255]);
  const box = { at: [-3000, -1000], size: [6000, 3000], tilt: 0, quad }, plane = planeOf(canvas, { box }), [W, H] = [600, 300], { data } = photoOn(canvas, { box }, photo, [W, H]);
  let behind = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [X, Y] = [x * 10 + 5, y * 10 + 5], [a, b, c, d, e, f, g, h, i] = plane.back, k = g * X + h * Y + i;
    if (k > 0) continue;
    assert.equal(dot(data, W, x, y)[3], 0);
    const [u, v] = [(a * X + b * Y + c) / k, (d * X + e * Y + f) / k];
    if (u >= 0 && v >= 0 && u <= 2000 && v <= 500) behind++;
  }
  assert.ok(behind > 20, `只碰到 ${behind} 个`);
});

test('取样按透明加权：透明的红和不透明的蓝中间取一点还是蓝；一色的图怎么拉还是那一色，边上没有半透明', () => {
  const two = { w: 40, h: 40, data: new Uint8ClampedArray(6400) };
  for (let i = 0; i < 1600; i++) two.data.set(i % 40 < 20 ? [255, 0, 0, 0] : [0, 0, 255, 255], i * 4);
  const { data } = photoOn({ w: 40, h: 40 }, { box: { at: [0, 0], size: [40, 40], tilt: 7 } }, two, [93, 93]);
  let half = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    assert.deepEqual([...data.subarray(i, i + 3)], [0, 0, 255]);
    if (data[i + 3] < 255) half++;
  }
  assert.ok(half > 50, '没取到两种颜色中间');
  for (const color of [[200, 13, 90, 255], [200, 13, 90, 77]]) {
    // 1001 × 1000 缩到宽 500 这种除不尽的，最外面一圈也和里面一样。
    for (const [canvas, size, box] of [[{ w: 1001, h: 1000 }, [500, 500]], [{ w: 301, h: 200 }, [907, 603]], [{ w: 300, h: 200 }, [150, 100], { at: [60, 50], size: [150, 100], tilt: 12.3 }]]) {
      const out = photoOn(canvas, { box }, flat(canvas.w, canvas.h, color), size).data;
      for (let i = 0; i < out.length; i += 4) if (out[i + 3] !== color[3] || out[i] !== 200 || out[i + 1] !== 13 || out[i + 2] !== 90) assert.fail(`${size} 第 ${i / 4} 个点是 ${out.subarray(i, i + 4)}`);
    }
  }
});

test('藏了照片的 JPG：白纸跟着照片走，上面反相的，翻一下、裁一刀、歪一点，照片那一块颜色都一样；加的边是纯白', () => {
  const at = { w: 60, h: 40, kind: 'jpeg' }, layers = { back: { kind: 'adjust', adjust: { type: 'invert' } } }, photo = flat(60, 40, [70, 80, 90, 255]);
  for (const frame of [undefined, { pose: { turn: 0, mirror: true } }, { pose: { turn: 1 } }, { box: { at: [5, 5], size: [30, 20], tilt: 0 } }, { box: { at: [15, 10], size: [30, 20], tilt: 5 } }]) {
    const [data] = drawn(docsOf(at, frame, layers, { hidden: true }), photo);
    for (let i = 0; i < data.length; i += 4) assert.deepEqual([...data.subarray(i, i + 4)], [0, 0, 0, 255], JSON.stringify(frame));
  }
  const [data, doc] = drawn(docsOf(at, { pad: [10, 0, 0, 20] }, layers, { hidden: true }), photo);
  assert.deepEqual([doc.w, doc.h], [80, 50]);
  for (let y = 0; y < 50; y++) for (let x = 0; x < 80; x++) assert.deepEqual(dot(data, 80, x, y), x < 20 || y < 10 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
  // 歪着、露出四个角的：白纸的形状和照片一模一样。
  const slant = { box: { at: [0, 0], size: [60, 40], tilt: 20 } }, plain = drawn(docsOf(at, slant, {}), photo)[2], paper = drawn(docsOf(at, slant, {}, { hidden: true }), photo)[2];
  let empty = 0;
  for (let i = 3; i < plain.length; i += 4) {
    assert.equal(paper[i], plain[i]);
    if (paper[i]) assert.equal(paper[i - 1], 255);
    else empty++;
  }
  assert.ok(empty > 50);
  // PNG 藏了就是透明的，没有纸。
  assert.ok(drawn(docsOf({ ...at, kind: 'png' }, { pose: { turn: 1 } }, {}, { hidden: true }), photo)[0].every((v) => v === 0));
});

test('垫底和圆角：JPG 不写就是白，别的不写是透明；只填空着的；圆角 PNG 切成透明、JPG 切成白，后切', () => {
  const photo = flat(40, 40, [10, 20, 30, 255]), frame = { pad: [0, 20, 0, 0] };
  const corner = (kind, more, under) => { const [data, { w }] = drawn(docsOf({ w: 40, h: 40, kind }, { ...frame, ...more }), photo, { under }); return [dot(data, w, 50, 20), dot(data, w, 0, 0), dot(data, w, 30, 20)]; };
  const own = [10, 20, 30, 255], white = [255, 255, 255, 255];
  assert.deepEqual(corner('png', {}, null), [[0, 0, 0, 0], own, own]);
  assert.deepEqual(corner('jpeg', {}, null), [white, own, own]);
  assert.deepEqual(corner('png', { fill: '#010203' }, [1, 2, 3]), [[1, 2, 3, 255], own, own]);
  assert.deepEqual(corner('jpeg', { fill: 'blur' }, null), [white, own, own], '没料的当没写');
  assert.deepEqual(corner('png', { fill: 'blur' }, soft(photo.data, 40, 40)), [own, own, own]);
  const [clear, , inside] = [corner('png', { round: 100, fill: '#010203' }, [1, 2, 3])[1], 0, corner('png', { round: 100, fill: '#010203' }, [1, 2, 3])[2]];
  assert.deepEqual([clear[3], inside], [0, own]);
  assert.deepEqual(corner('jpeg', { round: 100, fill: '#010203' }, [1, 2, 3])[1], white);
  // 半透明的照片：垫上去照透明混。
  const [data] = drawn(docsOf({ w: 40, h: 40 }, { fill: '#000000' }), flat(40, 40, [200, 100, 50, 51]), { under: [0, 0, 0] });
  assert.deepEqual(dot(data, 40, 9, 9), [40, 20, 10, 255]);
});

test('糊好的一小张：什么都没画的回 null；一色的还是那一色；透明里藏着的颜色不渗出来；空着的一大片慢慢变过去，没有一条线', () => {
  assert.equal(soft(new Uint8ClampedArray(400), 10, 10), null);
  for (const [w, h] of [[300, 200], [7, 5], [1, 1], [20, 4000]]) {
    const one = soft(flat(w, h, [9, 130, 251, 255]).data, w, h);
    assert.ok(Math.max(one.w, one.h) <= 96 && one.w > 0 && one.h > 0);
    for (let i = 0; i < one.data.length; i += 4) assert.deepEqual([...one.data.subarray(i, i + 4)], [9, 130, 251, 255]);
  }
  const [w, h] = [400, 200], data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < 60 ? [0, 0, 255, 255] : x > 380 ? [0, 255, 0, 255] : [255, 0, 0, 0], (y * w + x) * 4);
  const one = soft(data, w, h);
  let most = 0;
  for (let y = 0; y < one.h; y++) for (let x = 0; x < one.w; x++) {
    const now = dot(one.data, one.w, x, y);
    assert.equal(now[0], 0, '透明里的红渗出来了');
    if (x) most = Math.max(most, Math.abs(now[1] - dot(one.data, one.w, x - 1, y)[1]));
  }
  assert.ok(most < 60, `旁边两个点差了 ${most}`);
});

test('字还没量到的先不画；量到了就画；裁在外面的字，光晕也不露进来', () => {
  const photo = flat(200, 100, [0, 0, 0, 255]), word = { kind: 'text', at: [150, 50], text: { t: '字', size: 20, weight: 400, color: '#ffffff', align: 'left', line: 1 }, glow: { color: '#ffffff', blur: 60, opacity: 1, dx: 0, dy: 0 } };
  const piece = { w: 20, h: 20, at: [0, -10], data: blob(random(3), 20, 20, true) }, pieceOf = () => piece, sizeOf = () => ({ w: 20, h: 20, at: [0, -10] });
  const ids = (frame, more) => drawn(docsOf({ w: 200, h: 100 }, frame, { word }), photo, { pieceOf, ...more })[1].layers.map(({ id }) => id);
  const turned = { pose: { turn: 1 } }, left = { box: { at: [0, 0], size: [140, 100], tilt: 0 } };
  assert.deepEqual(ids(turned, {}), ['photo']);
  assert.deepEqual(ids(turned, { sizeOf: () => null }), ['photo']);
  assert.deepEqual(ids(turned, { sizeOf }), ['photo', 'word']);
  assert.deepEqual(ids(left, { sizeOf }), ['photo']);
  assert.deepEqual(ids({ ...left, pad: [0, 30, 0, 0] }, { sizeOf }), ['photo', 'word'], '落在加的边上的照画');
});
