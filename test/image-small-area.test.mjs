// 小图只露一块：圈着谁、跟着谁走、画出来是什么、那一刻怎么记、按步撤销、问一点露没露。边画边补的随机在 image-core、image-framed，整套落账的随机在 image-area-steps、image-random-area。
import assert from 'node:assert/strict';
import test from 'node:test';
import { ahead } from '../plugin/view/host/capabilities/layers.mjs';
import { act, ready } from '../plugin/lib/image/acts.mjs';
import { BLENDS, render } from '../plugin/lib/image/core.mjs';
import * as real from '../plugin/lib/image/doc.mjs';
import { filled, problemOfWritten } from '../plugin/lib/image/fill.mjs';
import { frameOf } from '../plugin/lib/image/frame.mjs';
import { heldBy, itemsOf, putItem } from '../plugin/lib/image/items.mjs';
import { scene, showsAt } from '../plugin/lib/image/scene.mjs';
import { randomFrame } from './support/frame-rounds.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { aim, boxOf, equal, known, problemOf } = real;
const SRC = 'a'.repeat(64), ONE = 'b'.repeat(64), TWO = 'c'.repeat(64), MASK = 'd'.repeat(64), STILL = [1, 0, 0, 1, 0, 0], W = 240, H = 180;
const PHOTO = [{ layer: 'photo', was: STILL, saw: { px: SRC } }];
const AT = [30, 20], SIZE = [160, 120];
const own = ([w, h] = SIZE, [x, y] = AT) => [{ layer: 'back', was: [w, 0, 0, h, x, y], saw: { px: ONE } }];
const POINTS = [[70, 50], [150, 60], [130, 120], [64, 104]];
const polygon = (about = PHOTO, more) => ({ type: 'polygon', points: POINTS, feather: 0, about, ...more });
const cells = (about = PHOTO, more) => ({ type: 'pixels', px: MASK, of: [40, 30], box: [62, 46, 80, 60], feather: 0, about, ...more });
const disc = { w: 40, h: 30, data: Uint8Array.from({ length: 1200 }, (_, i) => Math.round(255 * Math.min(1, Math.max(0, 6 * (1 - Math.hypot(((i % 40) - 20) / 18, (Math.floor(i / 40) - 15) / 13)))))) };
const back = (more) => ({ kind: 'picture', name: '背景', by: 'agent', place: { in: null, ord: '5' }, px: ONE, of: SIZE, at: AT, size: SIZE, ...more });
const docs = (more, { frame, photo, others = [] } = {}) => new Map([
  ['canvas', { v: 1, w: W, h: H, src: SRC, kind: 'png', space: 'srgb' }],
  ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC, ...photo }],
  ['layers/back', back(more)], ...others, ...(frame ? [['frame', frame]] : []),
]);

/** 整张画出来。小图的像素照它此刻多大另造，一样大的总是那一份。 */
const made = new Map(), once = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key); };
const pieceOf = (n) => (layer) => {
  const [w, h] = (layer.kind === 'photo' ? [W, H] : layer.size).map((v) => Math.max(1, Math.round(v / n)));
  return { w, h, at: [0, 0], data: once(`${layer.kind} ${layer.px} ${w} ${h}`, () => blob(random(layer.kind === 'photo' ? 1 : 2), w, h, layer.kind === 'photo')) };
};
const maskOf = ({ area }) => (area.px === MASK ? disc : null);
/** 只画小图，照片不画：平面多大不管，摆在哪照 `frame`。 */
function drawn(code, documents, { n = 1, whole = false } = {}) {
  const plane = frameOf(documents), size = [plane.w, plane.h].map((v) => Math.ceil(v / n));
  const [doc, get] = code.scene(documents, { n, framed: true, size, maskOf, only: ({ kind }) => whole || kind !== 'photo', pieceOf: pieceOf(n) });
  return { w: doc.w, h: doc.h, data: code.render(doc, get, 0, 0, doc.w, doc.h) };
}
const code = { scene, render };
const at = ({ w, h, data }, x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[(y * w + x) * 4 + 3]);

test('圈着谁：照片，或者自己；别的都不收，说清楚只收这两种', () => {
  for (const area of [polygon(), cells(), polygon(own()), cells(own(), { invert: true, feather: 9 })]) assert.equal(problemOf('layers/back', back({ area })), undefined, JSON.stringify(area));
  const title = { layer: 'title', was: STILL, saw: { px: TWO } };
  for (const about of [[title], [...PHOTO, ...own()], [...own(), title]]) {
    assert.match(problemOf('layers/back', back({ area: polygon(about) })), /只能圈着照片（about 写 photo，或者不写）或者圈着自己（about 写 back）/);
    assert.match(problemOfWritten('layers/back', { ...back(), area: { ...polygon(), about: about.map(({ layer }) => ({ layer })) } }, null), /圈着自己（about 写 back）/);
    assert.equal(known('layers/back', back({ area: polygon(about) })), false);
  }
  assert.match(problemOf('layers/other', back({ area: polygon(own()) })), /about 写 other/, '抄了别人的圈');
  assert.deepEqual(heldBy(docs({ area: polygon(own()) }), 'layers/back'), [], '圈着自己的不算有人圈着它');
});

/* ---- 跟着谁走、从不停用 ---- */

/** 露着的是哪儿：和单独一层「只有那一圈」的比。挪、放大、换原料、藏照片、换照片，各一样。 */
function follows({ aim, scene, render }) {
  const now = (more, extra) => drawn({ scene, render }, docs(more, extra));
  /** `there(x, y)`：该露着几成。只看透明度，小图自己有空的地方，只比两头：该空的空、该露的和没圈的一样。 */
  const check = (got, bare, there, why) => {
    let some = 0;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const want = there(x, y);
      if (want === 0) assert.equal(at(got, x, y), 0, `${why}：(${x}, ${y}) 该是空的`);
      else if (want === 255) { assert.equal(at(got, x, y), at(bare, x, y), `${why}：(${x}, ${y}) 该露着`); some += at(bare, x, y) > 0; }
    }
    assert.ok(some > 150, `${why}：露着 ${some} 点`);
  };
  /** 圈盖着几成，照最笨的办法：点进圈里，或者照格子查；挨着边的不说。 */
  const inside = (area) => (x, y) => {
    const { points = null, box } = area;
    if (!points) {
      const [u, v] = [(x + 0.5 - box[0]) / 2, (y + 0.5 - box[1]) / 2], near = [];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const [a, b] = [Math.floor(u) + i, Math.floor(v) + j]; near.push(a < 0 || b < 0 || a >= 40 || b >= 30 ? 0 : disc.data[b * 40 + a]); }
      return near.every((one) => one === near[0]) ? near[0] : -1;
    }
    const sides = points.map(([ax, ay], i) => { const [bx, by] = points[(i + 1) % points.length]; return ((bx - ax) * (y + 0.5 - ay) - (by - ay) * (x + 0.5 - ax)) / Math.hypot(bx - ax, by - ay); });
    return sides.every((d) => d > 1.5) ? 255 : sides.some((d) => d < -1.5) ? 0 : -1;
  };
  const turned = (there) => (x, y) => { const v = there(x, y); return v < 0 ? v : 255 - v; };
  for (const shape of [polygon, cells]) for (const invert of [undefined, true]) {
    const more = invert && { invert }, side = invert ? turned : (it) => it, why = `${shape.name}${invert ? '，反过来' : ''}`;
    const [still, mine] = [shape(PHOTO, more), shape(own(), more)], there = side(inside(shape()));
    for (const [name, area] of [['圈着照片', still], ['圈着自己', mine]]) check(now({ area }), now({}), there, `${why}，${name}`);
    // 挪：圈着照片的洞不动，圈着自己的跟着走。
    const moved = { at: [AT[0] + 14, AT[1] - 9] };
    check(now({ area: still, ...moved }), now(moved), there, `${why}，圈着照片，挪了`);
    check(now({ area: mine, ...moved }), now(moved), (x, y) => there(x - 14, y + 9), `${why}，圈着自己，挪了`);
    // 横着变成一半、竖着变成一倍半：还是身上那一块。
    const scaled = { size: [SIZE[0] / 2, SIZE[1] * 1.5] };
    check(now({ area: still, ...scaled }), now(scaled), there, `${why}，圈着照片，改了大小`);
    assert.deepEqual(aim(docs({ area: mine, ...scaled }), { ...back({ area: mine, ...scaled }), id: 'back' }), { ok: true, map: [0.5, 0, 0, 1.5, AT[0] / 2, -AT[1] / 2] });
    // 一点对一点：缩成一半以后的 (x, y) 就是原来的 (2x - 30, y / 1.5 + …)。
    check(now({ area: mine, ...scaled }), now(scaled), (x, y) => { const near = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => there(Math.floor((x + 0.5 - AT[0]) * 2 + AT[0]) + i, Math.floor((y + 0.5 - AT[1]) / 1.5 + AT[1]) + j))); return near.every((v) => v === near[0]) ? near[0] : -1; }, `${why}，圈着自己，改了大小`);
    // 换一份大小不一样的原料：框没动，露的那一块在画面上也不动。
    const swapped = { px: TWO, of: [37, 91] };
    for (const area of [still, mine]) check(now({ area, ...swapped }), now(swapped), there, `${why}，换了原料`);
    // 照片藏了、换了：都不停用。
    for (const [name, extra] of [['照片藏了', { photo: { hidden: true } }], ['照片换了', { photo: { px: TWO } }]]) for (const area of [still, mine]) check(now({ area }, extra), now({}), there, `${why}，${name}`);
  }
}
test('圈着自己的跟着自己挪、跟着变大变小；圈着照片的不动；换原料、照片藏了换了，洞都还在', () => follows({ aim, ...code }));

test('跟着谁的那几句各写坏一份，上面那条都红', async () => {
  for (const [name, change] of Object.entries({
    圈着自己也不动: ["about[0].layer === 'photo' ? about[0].was : boxMatrix(layer)", 'about[0].was'],
    圈着照片也跟着自己: ["about[0].layer === 'photo' ? about[0].was : boxMatrix(layer)", 'boxMatrix(layer)'],
    照原料的像素比: ["about[0].layer === 'photo' ? about[0].was : boxMatrix(layer)", "about[0].layer === 'photo' ? about[0].was : [layer.size[0] / layer.of[0] * 160, 0, 0, layer.size[1] / layer.of[1] * 120, ...layer.at]"],
    和调色的一样会停用: ["if (layer.kind !== 'adjust') {", 'if (false) {'],
  })) {
    const doc = await another('doc.mjs', [change]), using = { './doc.mjs': doc.url }, frame = await another('frame.mjs', [], using);
    const broken = { aim: doc.aim, render, ...await another('scene.mjs', [], { ...using, './frame.mjs': frame.url }) };
    await reddens(async () => follows(broken), name);
  }
});

/* ---- 混得对不对 ---- */

const AROUND = [[-400, -400], [900, -400], [900, 900], [-400, 900]];
/** 整张都圈着的，和没有圈的一个字节不差：各种透明度、混合、裁法、缩几分之一。 */
function whole(code) {
  const met = { 圈着照片: 0, 圈着自己: 0, 半透明: 0, 别的混合: 0, 裁过: 0, 缩着: 0 };
  for (let seed = 1_070_301; seed < 1_070_421; seed++) {
    const r = random(seed), looks = { ...(r.int(3) ? { opacity: r.int(101) / 100 } : {}), ...(r.int(2) ? { blend: r.pick(BLENDS) } : {}), at: [r.int(200) - 40, r.int(150) - 40], size: [1 + r.int(200), 1 + r.int(200)] };
    const mine = r.int(2) === 0, frame = r.int(2) ? randomFrame(r, { w: W, h: H }, { calm: true }) : undefined, n = r.pick([1, 1, 2, 3]);
    const area = polygon(mine ? own(looks.size, looks.at) : PHOTO, { points: AROUND, feather: r.pick([0, 0, 20]) });
    const extra = { frame: frame && Object.keys(frame).length ? frame : undefined, photo: r.int(4) ? {} : { hidden: true } };
    const [plain, ringed] = [{ ...looks }, { ...looks, area }].map((more) => drawn(code, docs(more, extra), { n, whole: true }));
    // 圈着照片的跟着照片歪：伸到消失线那头的切掉以后不一定还盖满，只比圈着自己的和没拉正的。
    if (!mine && extra.frame?.box?.quad) continue;
    assert.ok(Buffer.from(plain.data).equals(Buffer.from(ringed.data)), `种子 ${seed}：${JSON.stringify([looks, extra, n])}`);
    met[mine ? '圈着自己' : '圈着照片']++;
    if (looks.opacity < 1) met.半透明++;
    if (looks.blend && looks.blend !== 'normal') met.别的混合++;
    if (extra.frame) met.裁过++;
    if (n > 1) met.缩着++;
  }
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 15), [], JSON.stringify(met));
}
test('整张都圈着的小图和没有圈的一个字节不差：透明度、混合、裁过、缩着看', () => whole(code));

/** 边上盖了一半的，按盖几成混：等于把小图那一点的透明度乘上几成再混。 */
function edges({ scene, render }) {
  for (const blend of [undefined, 'multiply', 'screen', 'luminosity']) for (const opacity of [undefined, 0.6]) {
    const looks = { ...(blend && { blend }), ...(opacity && { opacity }) }, documents = docs({ ...looks, area: polygon(PHOTO, { feather: 12 }) });
    const [doc, get] = scene(documents, { maskOf, pieceOf: pieceOf(1) }), got = render(doc, get, 0, 0, W, H), { mask } = doc.layers.find(({ id }) => id === 'back'), shape = get(mask.px).block(0, 0);
    const { data } = pieceOf(1)(back()), cut = { w: SIZE[0], h: SIZE[1], at: [0, 0], data: Float32Array.from(data) };
    for (let i = 0; i < SIZE[0] * SIZE[1]; i++) {
      const [x, y] = [(i % SIZE[0]) + AT[0] - mask.at[0], Math.floor(i / SIZE[0]) + AT[1] - mask.at[1]];
      cut.data[i * 4 + 3] *= (x < 0 || y < 0 || x >= mask.w || y >= mask.h ? 0 : shape[y * mask.w + x]) / 255;
    }
    const [doc2, get2] = scene(docs(looks), { maskOf, pieceOf: (layer) => (layer.kind === 'photo' ? pieceOf(1)(layer) : cut) }), want = render(doc2, get2, 0, 0, W, H);
    let soft = 0;
    for (let i = 0; i < want.length; i++) assert.ok(Math.abs(got[i] - want[i]) <= 1, `${blend} ${opacity}：第 ${i} 个是 ${got[i]}，该是 ${want[i]}`);
    for (const v of shape) soft += v > 0 && v < 255;
    assert.ok(soft > 500);
  }
}
test('软边按盖了几成混，透明度、混合照旧算', () => edges(code));

test('混的那几句各写坏一份，上面两条里管它的那条会红', async () => {
  for (const [name, check, change] of [
    ['不看透明度', whole, ['opacity * (shape[m] / 255), under', '(shape[m] / 255), under']],
    ['不看混合', whole, ["  const { one: single, all, plain } = mixOf(blend);", "  const { one: single, all, plain } = mixOf('normal');"]],
    ['不看盖几成', edges, ['opacity * (shape[m] / 255), under', 'opacity, under']],
  ]) await reddens(async () => check({ scene, render: (await another('core.mjs', [change])).render }), name);
});

/* ---- 那一刻怎么记 ---- */

/** 助手写一份整的，照写完的样子填。 */
function written(before, data, code = { filled }) {
  assert.equal(problemOfWritten('layers/back', data, before.get('layers/back') ?? null), undefined);
  return code.filled(new Map([...before, ['layers/back', data]]), ['layers/back'], before, 'agent').get('layers/back');
}
const naked = ({ about, ...area }) => area;

/** 人改、页面先画、助手写：同一件事三处记成一个样。大小、位置和圈一起改的，照改完的记。 */
function moments({ act, ahead, filled, doc }) {
  const met = { 圈着自己: 0, 圈着照片: 0, 一起改的: 0, 原来就有圈: 0, 带回那一刻: 0 };
  for (let seed = 1_070_501; seed < 1_070_801; seed++) {
    const r = random(seed), before = docs(r.int(2) ? { area: r.pick([polygon, cells])(r.pick([PHOTO, own()])) } : {}), now = before.get('layers/back');
    if (r.int(2)) before.set('layers/back', { ...now, at: [r.int(90), r.int(90)], size: [1 + r.int(300), 1 + r.int(300)] });
    const it = before.get('layers/back'), old = it.area, mine = old ? old.about[0].layer === 'back' : r.int(2) === 0;
    const shape = r.pick([() => naked(polygon(PHOTO, { points: [[r.int(50), 3], ...POINTS] })), () => naked(cells(PHOTO, { box: [r.int(9) * 2, 4, 80, 60] }))])();
    const change = { ...(r.int(3) ? {} : { size: [1 + r.int(300), 1 + r.int(300)] }), ...(r.int(3) ? {} : { at: [r.int(90), r.int(90)] }) }, keep = old !== undefined && r.int(3) === 0;
    const about = keep ? old.about : mine ? [{ layer: 'back' }] : r.pick([undefined, [{ layer: 'photo' }]]), area = { ...shape, ...(about && { about }) }, set = r.int(2) ? { ...change, area } : { area, ...change };
    const action = { do: 'set', layer: 'back', set }, why = `种子 ${seed}：${JSON.stringify([it, set])}`, after = { ...it, ...change };
    const person = act(action, before), got = filled(new Map([...before, ...person]), ['layers/back'], before, 'person').get('layers/back');
    const page = ahead(action, before, doc)['layers/back'];
    const want = { ...shape, about: keep ? old.about.map((one) => ({ ...one, saw: { px: one.layer === 'back' ? it.px : SRC } })) : mine ? own(after.size, after.at) : PHOTO };
    assert.deepEqual(got, { ...after, area: want }, `${why}：人`);
    assert.deepEqual(page, got, `${why}：页面先画的`);
    if (!keep) assert.deepEqual(written(before, { ...after, area }, { filled }), got, `${why}：助手`);
    met[mine ? '圈着自己' : '圈着照片']++;
    if (Object.keys(change).length > 0) met.一起改的++;
    if (old) met.原来就有圈++;
    if (keep) met.带回那一刻++;
  }
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 30), [], JSON.stringify(met));
}
const acts = { act, ahead, filled, doc: real };
test('那一刻：人、页面先画的、助手写的记成一个样；大小和圈一起改的照改完的记；带回那一刻的留着', () => moments(acts));

test('那一刻的几句各写坏一份，上面那条都红', async () => {
  for (const [name, doc = [], fill = [], acting = []] of [
    ['圈着自己也照原料的像素记', [["layer === own && it.kind === 'picture' ? boxMatrix(it) : matrixOf(it)", 'matrixOf(it)']]],
    ['明写着圈自己的也当圈着照片', [['self ? [{ layer: own }] : PHOTO', 'PHOTO']]],
    ['人改的照改之前的记', [], [], [['ringed(documents, path, next)', '{ ...next, area: ringed(documents, path, { ...now, area: next.area }).area }']]],
    ['写进来的没说是谁的', [], [['aboutOf(next, area, old, path.slice(7))', 'aboutOf(next, area, old)']]],
  ]) {
    const one = await another('doc.mjs', doc), using = { './doc.mjs': one.url }, two = await another('fill.mjs', fill, using);
    const { act: broken } = await another('acts.mjs', acting, { ...using, './fill.mjs': two.url });
    await reddens(async () => moments({ act: broken, ahead, filled: two.filled, doc: one }), name);
  }
});

test('添一张带圈的：圈着自己照放进去的框记；同一下里图和蒙版都量，写来的大小不认', async () => {
  const before = docs();
  before.delete('layers/back');
  const add = (area, more) => ({ do: 'add', layer: 'back', data: { kind: 'picture', name: '背景', px: ONE, of: SIZE, at: AT, size: SIZE, area, ...more } });
  for (const [about, want] of [[undefined, PHOTO], [[{ layer: 'photo' }], PHOTO], [[{ layer: 'back' }], own()], [[{ layer: 'title' }], PHOTO]]) {
    const action = add({ ...naked(polygon()), ...(about && { about }) }), got = act(action, before).get('layers/back');
    assert.deepEqual(got.area, polygon(want), JSON.stringify(about));
    assert.deepEqual(ahead(action, before, real)['layers/back'].area, polygon(want));
  }
  for (const [more, says] of [[{ size: undefined }, /size/], [{ at: ['a', 1] }, /at/], [{ size: [0, 5] }, /size/]]) assert.throws(() => act(add({ ...naked(polygon()), about: [{ layer: 'back' }] }, more), before), { code: 'invalid', message: says });

  const { mkdtemp, writeFile } = await import('node:fs/promises'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const home = await mkdtemp(join(tmpdir(), 'small-area-')), file = (name, w, h, type, count) => { const path = join(home, name); return writeFile(path, pngOf({ w, h, bits: 8, type, samples: Array(w * h * count).fill(200) }, random(3))).then(() => path); };
  const paths = { [ONE]: await file('图.png', 20, 10, 6, 4), [MASK]: await file('蒙版.png', 8, 6, 0, 1) };
  const { action } = await ready(add({ ...naked(cells()), of: [1, 1] }, { of: [3, 3] }), { held: async (key) => paths[key] ?? null, put: () => assert.fail('没换图'), convert: () => assert.fail('不用转') });
  assert.deepEqual([action.data.of, action.data.area.of, action.data.px, action.data.area.px], [[20, 10], [8, 6], ONE, MASK]);
  const { rm } = await import('node:fs/promises');
  await rm(home, { recursive: true });
});

/* ---- 撤销：圈是一项，位置、大小、透明度各是一项 ---- */

test('按步撤销：小图的圈整个一项退，挪、改大小、透明度各退各的，洞跟着退回去的框走', async (t) => {
  const env = await imageEnv(t, { '图.png': pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Array(9600).fill(120) }, random(4)) });
  await env.open();
  const px = await env.matter.put(env.id, pngOf({ w: 6, h: 4, bits: 8, type: 6, samples: Array(96).fill(80) }, random(5)));
  const { src } = (await env.documents()).get('canvas');
  const run = (tab, action) => env.buffer.act(env.id, { session: 's1', origin: tab, stack: tab, src, writeId: `${tab}-${Math.random()}`, action, ready: (one) => env.format.ready(one, { held: async (key) => (await env.matter.hold(env.id, key))?.path ?? null }) });
  const now = async () => (await env.documents()).get('layers/back'), area = (points = POINTS) => ({ type: 'polygon', points, feather: 0, about: [{ layer: 'back' }] });
  await run('one', { do: 'add', layer: 'back', data: { kind: 'picture', name: '背景', px, at: [5, 6], size: [12, 8] } });
  await run('one', { do: 'set', layer: 'back', set: { area: area() } });
  const first = await now();
  assert.deepEqual(first.area.about, [{ layer: 'back', was: [12, 0, 0, 8, 5, 6], saw: { px } }]);
  await run('two', { do: 'move', layer: 'back', to: [9, 9] });
  await run('one', { do: 'set', layer: 'back', set: { opacity: 0.5 } });
  await run('one', { do: 'set', layer: 'back', set: { 'area.feather': 7, 'area.invert': true } });
  await run('two', { do: 'set', layer: 'back', set: { size: [24, 16] } });
  const last = await now();
  assert.deepEqual([last.area.feather, last.area.invert, last.area.about], [7, true, first.area.about]);
  assert.deepEqual((await run('one', { do: 'undo' })).undone.skipped, []);
  assert.deepEqual(await now(), { ...last, area: first.area }, '只退圈：别人挪的、改的大小都在');
  await run('two', { do: 'undo' });
  assert.deepEqual(await now(), { ...last, area: first.area, size: [12, 8] });
  await run('one', { do: 'undo' });
  await run('one', { do: 'undo' });
  assert.deepEqual(await now(), Object.fromEntries(Object.entries({ ...first, at: [9, 9] }).filter(([key]) => key !== 'area')), '圈、透明度都退了，别人挪的还在');
  for (let i = 0; i < 3; i++) await run('one', { do: 'redo' });
  assert.deepEqual(await now(), { ...last, size: [12, 8] });
  assert.deepEqual([...itemsOf('layers/back', last).keys()].filter((item) => /area/.test(item)), ['area']);
  assert.equal(putItem('layers/back', last, 'area', undefined).area, undefined);
});

/* ---- 这一点露没露 ---- */

/** 和画出来的同一个答案：没裁、裁过、羽化、反过来、圈着谁、照片的、调色的都问。 */
function told({ showsAt }, { count = 160 } = {}) {
  const met = { 露着: 0, 空着: 0, 裁过: 0, 反过来: 0, 照片的: 0, 调色的: 0, 挪过: 0 };
  for (let seed = 1_070_901; seed < 1_070_901 + count; seed++) {
    const r = random(seed), frame = r.int(3) ? randomFrame(r, { w: W, h: H }, { calm: true }) : {}, id = r.pick(['back', 'back', 'photo', 'dial']);
    const area = r.pick([polygon, cells])(id === 'back' && r.int(2) ? own() : PHOTO, { feather: r.pick([0, 0, 13]), ...(r.int(3) ? {} : { invert: true }) }), more = r.int(2) ? { at: [AT[0] + r.int(40) - 20, AT[1] + r.int(40) - 20], size: [100 + r.int(90), 80 + r.int(80)] } : {};
    const documents = docs({ ...more, ...(id === 'back' ? { area } : {}) }, {
      frame: Object.keys(frame).length ? frame : undefined, photo: id === 'photo' ? { area } : {}, others: id === 'dial' ? [['layers/dial', { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: '9' }, adjust: { type: 'invert' }, area }]] : [],
    });
    const plane = frameOf(documents), layer = { ...documents.get(`layers/${id}`), id }, [doc, get] = scene(documents, { framed: true, size: [plane.w, plane.h], maskOf, only: (one) => one.id === id, pieceOf: pieceOf(1) }), it = doc.layers.find((one) => one.id === id);
    if (!it) continue; // 整个在裁掉的地方：没画，也就没得比
    const { mask } = it, blocks = new Map();
    const cover = (x, y) => {
      if (!mask) return 255;
      if (x < mask.at[0] || y < mask.at[1] || x >= mask.at[0] + mask.w || y >= mask.at[1] + mask.h) return 0;
      const [i, j] = [x >> 10, y >> 10], key = `${i} ${j}`;
      if (!blocks.has(key)) blocks.set(key, get(mask.px).block(i, j));
      const [l, t, right] = [Math.max(mask.at[0], i * 1024), Math.max(mask.at[1], j * 1024), Math.min(mask.at[0] + mask.w, (i + 1) * 1024)];
      return blocks.get(key)[(y - t) * (right - l) + x - l];
    };
    for (let i = 0; i < 30; i++) {
      const [x, y] = [r.int(plane.w), r.int(plane.h)], want = cover(x, y) >= 128;
      assert.equal(showsAt(documents, layer, [x + r.next() * 0.99, y + r.next() * 0.99], { maskOf }), want, `种子 ${seed}：(${x}, ${y}) 盖 ${cover(x, y)}，${JSON.stringify([frame, layer])}`);
      met[want ? '露着' : '空着']++;
      if (documents.has('frame')) met.裁过++;
      if (area.invert) met.反过来++;
      if (id !== 'back') met[id === 'photo' ? '照片的' : '调色的']++;
      else if (more.at) met.挪过++;
    }
    for (const point of [[-1, 5], [5, -0.5], [plane.w, 5], [5, plane.h]]) assert.equal(showsAt(documents, layer, point, { maskOf }), false, '平面外面');
  }
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 60), [], JSON.stringify(met));
}
test('一点露没露：和画出来的那张蒙版一个答案，裁过、羽化、反过来、挪过的都是；平面外面的不露', () => told({ showsAt }));

test('一点露没露：没有圈的都露着；答不出的回空，不许当成露着、没露着', () => {
  const layerOf = (documents, id = 'back') => ({ ...documents.get(`layers/${id}`), id }), bare = docs(), ringed = docs({ area: cells() });
  assert.equal(showsAt(bare, layerOf(bare), [100, 80]), true, '没有圈的不用递什么');
  assert.equal(showsAt(ringed, layerOf(ringed), [100, 80]), null, '蒙版没到');
  assert.equal(showsAt(ringed, layerOf(ringed), [100, 80], { maskOf }), true);
  assert.equal(showsAt(ringed, layerOf(ringed), [5, 5], { maskOf }), false);
  const text = { t: '字', size: 20, weight: 500, color: '#112233', align: 'left', line: 1.2 }, about = [{ layer: 'words', was: [1, 0, 0, 1, 90, 80], saw: { text } }];
  const others = (more) => [['layers/words', { kind: 'text', name: '字', by: 'person', place: { in: null, ord: '6' }, at: [90, 80], text, ...more }], ['layers/dial', { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: '9' }, adjust: { type: 'invert' }, area: polygon(about) }]];
  const cropped = docs({}, { frame: { pose: { turn: 1 } }, others: others() }), off = docs({}, { others: others({ hidden: true }) });
  assert.equal(showsAt(cropped, layerOf(cropped, 'dial'), [90, 100], { maskOf }), null, '裁过的，跟着的字还没量到');
  assert.equal(typeof showsAt(cropped, layerOf(cropped, 'dial'), [90, 100], { sizeOf: () => ({ at: [0, -10], w: 20, h: 20 }) }), 'boolean');
  assert.equal(showsAt(off, layerOf(off, 'dial'), [100, 80]), false, '停用了的调色圈');
  assert.deepEqual([boxOf(ringed, 'back'), equal(boxOf(ringed, 'back'), boxOf(bare, 'back'))], [[...AT, ...SIZE], true], '框还是整张的框');
});

test('露没露的几句各写坏一份，上面都红', async () => {
  for (const [name, change] of Object.entries({
    差一点就算露着: ['one.px[0] >= 128', 'one.px[0] > 0'],
    当没裁过: ["plane = cropped.way === 'same' ? null : cropped, { w, h } = plane ?? canvas;\n  const at", "plane = null, { w, h } = cropped;\n  const at"],
    错一格: ['it.make([at[0], at[1], at[0] + 1, at[1] + 1])', 'it.make([at[0] + 2, at[1], at[0] + 3, at[1] + 1])'],
  })) { const broken = await another('scene.mjs', [change]); await reddens(async () => told(broken), name); }
});

test('小图拆成几块并排给，和整张给的一个字节不差：带圈、透明度、混合、裁过、缩着看；只给一部分的，那一部分照样对', () => {
  const cut = ({ w, h, data }, columns, rows, keep = () => true) => {
    const blocks = [], at = (side, parts, i) => Math.round((side * i) / parts);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
      const [x, y, right, low] = [at(w, columns, c), at(h, rows, r), at(w, columns, c + 1), at(h, rows, r + 1)], out = new Uint8ClampedArray((right - x) * (low - y) * 4);
      for (let row = y; row < low; row++) out.set(data.subarray((row * w + x) * 4, (row * w + right) * 4), (row - y) * (right - x) * 4);
      if (keep(c, r)) blocks.push({ w: right - x, h: low - y, at: [x, y], data: out });
    }
    return blocks;
  };
  const draw = (documents, n, split) => {
    const plane = frameOf(documents), size = [plane.w, plane.h].map((v) => Math.ceil(v / n)), whole = pieceOf(n);
    const [doc, get] = scene(documents, { n, framed: true, size, maskOf, pieceOf: (layer) => (layer.kind === 'photo' || !split ? whole(layer) : split(whole(layer))) });
    return { w: doc.w, data: render(doc, get, 0, 0, doc.w, doc.h) };
  };
  const frame = { box: { at: [20, 10], size: [190, 150], tilt: 7 }, pose: { turn: 1 } };
  for (const area of [undefined, polygon(PHOTO, { feather: 9 }), cells(own(), { invert: true })]) for (const more of [{}, { opacity: 0.6, blend: 'multiply' }]) for (const n of [1, 2]) for (const shape of [undefined, frame]) {
    const documents = docs({ ...more, ...(area && { area }) }, { frame: shape }), say = JSON.stringify([area?.type, more, n, Boolean(shape)]);
    assert.deepEqual(draw(documents, n, (it) => cut(it, 3, 2)).data, draw(documents, n).data, say);
  }
  // 只给左半边：左半边和整张的一样，右半边只剩照片。
  const documents = docs({ area: polygon() }), [all, half, bare] = [draw(documents, 1), draw(documents, 1, (it) => cut(it, 2, 1, (c) => c === 0)), draw(docs({ hidden: true }), 1)], middle = AT[0] + SIZE[0] / 2;
  for (let y = 0; y < H; y++) for (const [from, to, want] of [[0, middle, all], [middle, W, bare]]) assert.deepEqual(half.data.subarray((y * W + from) * 4, (y * W + to) * 4), want.data.subarray((y * W + from) * 4, (y * W + to) * 4));
  assert.notDeepEqual(half.data, all.data);
});
