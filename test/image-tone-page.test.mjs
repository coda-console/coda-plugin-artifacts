// 图片页面上的阴影、高光：底图的料没到照 0 画、不算画全，到了补上；顶替的料不认；手按着时用按下那一刻的，松手重算。
// 画出来的都和整张算的（support/image-fake.mjs 的 flat）逐字节比；每条「一样」都另有一条「真的变了」。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { frame, imageWorld, openPage, rounds, until } from './support/image-desk.mjs';
import { picture, png } from './support/image-fake.mjs';
import { randomMask } from './support/image-cells.mjs';
import { random } from './support/random.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { createPieces } from '../vendor/open-artifacts/packages/image-editor/src/pieces.ts';

const SEED = 1_045_001, [W, H] = [1200, 700];
const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const TEXT = { t: '周末', size: 220, weight: 700, color: '#202020', align: 'left', line: 1.2 };
const layer = (ord, kind, more) => ({ kind, name: kind + ord, by: 'agent', place: { in: null, ord }, ...more });
const toned = (ord, more) => layer(ord, 'adjust', { adjust: { ...ZERO, ...more } });
const lit = (docs) => new Map([...docs].map(([path, data]) => { // 同一份，阴影、高光拿掉
  if (!data.adjust) return [path, data];
  const { shadows, highlights, ...adjust } = data.adjust;
  return [path, { ...data, adjust }];
}));

/** 开一张图，写上几层。`shut(问 made 的那一句)` 答真的，那一句就扣着，`open()` 才放；`refuse` 答真的一口回绝；`gone(键)` 答真的那一块内容没有了。 */
async function world(t, layers, { shut = () => false, refuse = () => false, gone = () => false, zoom = 1, made } = {}) {
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: 3 }) }), opened = await it.open('a.png'), { id, again, matter } = opened;
  const write = async (all) => {
    await it.buffer.write(id, Object.entries(all).map(([one, data]) => ({ op: data ? 'set' : 'delete', path: one === 'frame' ? one : `layers/${one}`, ...(data ? { data } : {}) })), { actor: 'agent', session: 's1' });
    await again();
  };
  await write(layers);
  const gate = { shut, waits: [], asked: [] };
  const ask = { ...opened.layers, docs: opened.layers.docs, made: async (body, ...more) => {
    gate.asked.push(body);
    if (refuse(body)) throw Object.assign(new Error('这张图太大'), { code: 'too_large' });
    if (gate.shut(body)) await new Promise((done) => gate.waits.push(done));
    return opened.layers.made(body, ...more);
  }, bytes: async (key, ...more) => {
    if (gone(key)) throw Object.assign(new Error('那张蒙版不见了'), { code: 'not_found' });
    return opened.layers.bytes(key, ...more);
  } };
  const page = openPage(ask, { zoom, made });
  t.after(() => page.stop());
  const docs = () => opened.layers.docs();
  return {
    it, page, gate, write, again, docs, layers: opened.layers, id,
    open() { gate.shut = () => false; for (const done of gate.waits.splice(0)) done(); },
    /** 整张算的。`bases` 同 flat。 */
    flat: async (from = docs(), bases) => Buffer.from((await it.fake.flat(from, matter, bases)).data),
    bases: (from) => it.fake.bases(from, matter),
    look: () => { const got = page.stage.look(1, 0, 0, W, H); return got && Buffer.from(got); },
    still: async () => { for (let i = 0; i < 40; i += 1) await frame(); },
  };
}
const low = (body) => body.n === 8 && (body.do !== 'tiles' || !body.box);
const same = (a, b, why) => assert.ok(a?.equals(b), why);
const differs = (a, b, why) => assert.ok(!a.equals(b), `${why}：这一条就白测了`);

test('料扣着：照阴影、高光是 0 画，整层还在，不算画全；到了补上，和整张算的一个字节不差', async (t) => {
  const one = await world(t, { tone: toned('5', { light: 20, shadows: 70, highlights: -40, greens: { hue: 20, saturation: 30, lightness: 0 } }) }, { shut: low });
  await until(() => [0, 1].every((x) => one.page.pieces.has(1, [x, 0])), '画面的料没到');
  await one.still();
  const [zero, right, bare] = [await one.flat(lit(one.docs())), await one.flat(), await one.flat(new Map([...one.docs()].filter(([path]) => path !== 'layers/tone')))];
  differs(zero, right, '阴影、高光没起作用');
  differs(zero, bare, '别的几样没起作用');
  same(one.page.pixels(), zero, '料没到时画的不是照 0 的那一份');
  assert.deepEqual([one.page.stage.shown(), one.page.stage.settled(), one.look(), one.page.stage.painted()], [false, false, null, true], '料没到不算画全，可是眼前不是空的');
  one.open();
  await one.page.settled();
  same(one.page.pixels(), right, '补上以后和整张算的不一样');
  same(one.look(), right);
  assert.equal(one.page.stage.shown(), true);
});

test('底图的料怎么也取不到：照 0 画着，一直不说画好了；说得出少了哪两样；要成品的一块说没有，要眼前这一张的照样给', async (t) => {
  for (const [what, refuse] of [['底下的字', (body) => body.do === 'text'], ['照片', (body) => body.do === 'tiles']]) {
    const it = await world(t, { a: layer('1', 'text', { text: TEXT, at: [120, 60] }), t: toned('2', { shadows: 60, highlights: -40 }) }, { refuse: (body) => low(body) && refuse(body) });
    assert.equal(it.page.stage.shown(), false);
    await it.page.settled();
    await it.still();
    const [plain, whole] = [await it.flat(lit(it.docs())), await it.flat()];
    differs(plain, whole, what);
    same(it.page.pixels(), plain, `${what}：眼前的是照 0 画的`);
    assert.ok(it.look() === null, `${what}：成品什么样说不准，不拿少了两样的充数`);
    const small = it.page.stage.small(W);
    assert.ok(small, `${what}：裁剪照的是眼前这一张，不一直等着`);
    assert.deepEqual([it.page.stage.shown(), it.page.drews(), it.page.stage.painted()], [false, 0, true], `${what}：少了两样，不能说人眼前是这一版`);
    assert.deepEqual(it.page.said, ['阴影、高光画不出来：这张图太大'], what);
    await it.write({ t: toned('2', {}) }); // 不用底图了，眼前的就是全的
    await it.page.settled();
    same(it.look(), plain, what);
    assert.deepEqual(it.page.stage.small(W).block, small.block, `${what}：刚才给的就是眼前那一张`);
    assert.deepEqual([it.page.stage.shown(), it.page.drews()], [true, 1], what);
  }
});
const DARKLESS = '阴影、高光画不出来：这张图太大';
/** 这几层拿掉阴影、高光，别的层照旧。 */
const litAt = (docs, ...ids) => new Map([...docs, ...lit(new Map(ids.map((id) => [`layers/${id}`, docs.get(`layers/${id}`)])))]);
/** 画面那一档（n 为 1）的照片和这几个字都到手了。 */
const fed = (page, ...words) => [0, 1].every((x) => page.pieces.has(1, [x, 0])) && words.every((id) => page.pieces.fresh(1, page.desk.layer(id)));

test('照片做底图的料取不到、底下的字还在路上：当场就说做不成了，要眼前这一张的也不等那个字', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 70 }) }, { refuse: (body) => low(body) && body.do === 'tiles', shut: (body) => low(body) && body.do === 'text' });
  await until(() => one.gate.waits.length > 0 && fed(one.page, 'words'), '料没要');
  await one.still();
  assert.deepEqual(one.page.said, [DARKLESS]);
  assert.ok(one.page.stage.small(W) !== null, '取样还在等那个用不上的字');
  assert.equal(one.page.stage.shown(), false);
});

test('两层各要各的：下面那层只要照片，上面那层还要字，字取不到：上面的当场说，下面的照旧等照片、到了照画', async (t) => {
  const one = await world(t, { low: toned('2', { shadows: 70 }), words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 60, highlights: -60 }) }, { refuse: (body) => low(body) && body.do === 'text', shut: (body) => low(body) && body.do === 'tiles' });
  await until(() => one.gate.waits.length > 0 && fed(one.page, 'words'), '料没要');
  await one.still();
  assert.deepEqual(one.page.said, [DARKLESS], '上面那层当场说');
  assert.ok(one.page.stage.small(W) === null, '下面那层的照片还在路上');
  one.open();
  await one.page.settled();
  const half = await one.flat(litAt(one.docs(), 'tone'));
  differs(await one.flat(litAt(one.docs(), 'tone', 'low')), half, '下面那层的阴影没起作用');
  same(one.page.pixels(), half, '下面那层到了没画上');
  await one.still();
  assert.deepEqual(one.page.said, [DARKLESS], '只说一回');
});

test('底下带圈的一层蒙版拿不到，上面那层的底图一样做不成：两样都说', async (t) => {
  let px = null;
  const one = await world(t, {}, { gone: (key) => key === px });
  await one.page.settled();
  ({ key: px } = await one.layers.upload(new Blob([await greyPng({ at: [0, 0], ...randomMask(random(1), 600, 350) }, [0, 0, 600, 350])]), { as: 'mask' }));
  await one.page.desk.act({ do: 'add', layer: 'ring', data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area: { type: 'pixels', px, of: [600, 350], box: [0, 0, W, H], feather: 1 } } });
  await one.page.desk.act({ do: 'add', layer: 'tone', data: { kind: 'adjust', name: '暗部', adjust: { ...ZERO, shadows: 70 } } });
  await one.page.settled();
  await one.still();
  assert.deepEqual([...one.page.said].sort(), ['圈着的一块画不出来：那张蒙版不见了', '阴影、高光画不出来：那张蒙版不见了'].sort());
  assert.ok(one.page.stage.small(W) !== null);
  assert.equal(one.page.stage.shown(), false);
});

test('照片做底图的几块里有一块拿不到、另一块还会来：算取不到，不算还会来', async (t) => {
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: 3 }) }), { layers } = await it.open('a.png');
  const asked = [];
  // 缩 8 倍以后 5120×75，横着五块；一趟要四块：头一趟一口回绝，第五块一直不回来。
  const pieces = createPieces({ layers: { ...layers, made: (body) => {
    asked.push(body.tiles.length);
    return asked.length === 1 ? Promise.reject(Object.assign(new Error('这张图太大'), { code: 'too_large' })) : new Promise(() => {});
  } }, budget: 1e8, arrived() {}, failed: (why) => assert.fail(why) });
  t.after(() => pieces.stop());
  pieces.picture({ src: 'wide', w: 40960, h: 600, space: 'srgb' });
  pieces.basing(true);
  await until(() => asked.length === 2, '第五块没去要');
  assert.deepEqual(asked, [4, 1]);
  assert.deepEqual([pieces.lowLost({ kind: 'photo' }), pieces.lowComing({ kind: 'photo' })], ['这张图太大', false]);
});

const SQUARE = { type: 'polygon', points: [[50, 50], [250, 50], [250, 200], [50, 200]], feather: 20 };
const FAR = [900, 100], EDGE = [262, 100], INSIDE = [100, 100];
/** 照 `n` 这一档取原图上 `[x, y]` 起的一小块。 */
const spot = (world, [x, y], n = 1) => {
  const got = world.page.stage.look(n, Math.round(x / n), Math.round(y / n), 20, 20);
  return got && Buffer.from(got);
};
/** 整张里的同一块（只有 n 为 1 的整张可比）。 */
const cut = (flat, [x, y], w = W) => Buffer.concat(Array.from({ length: 20 }, (_, row) => flat.subarray(((y + row) * w + x) * 4, ((y + row) * w + x + 20) * 4)));
const given = (got, want, why) => assert.ok(got !== null && got.equals(want), `${why}：${got === null ? '没给' : '和成品不一样'}`);
const withheld = (got, why) => assert.ok(got === null, `${why}：少着的碰得到，却给了`);

/** 在最上面加一层拉阴影的调色；圈着的由模块记下圈的是谁。 */
async function shade(one, area) {
  await one.page.settled();
  await one.page.desk.act({ do: 'add', layer: 'tone', data: { kind: 'adjust', name: '暗部', adjust: { ...ZERO, shadows: 70 }, ...(area ? { area } : {}) } });
  await one.page.settled();
  await one.still();
}
/** 底图做不成的一层调色，圈不圈由 `area` 定；另开一张什么都要得到的，拿来对。 */
async function holed(t, area, made) {
  const layers = { words: layer('3', 'text', { at: [200, 400], text: TEXT }) };
  const short = await world(t, layers, { refuse: (body) => low(body) && body.do === 'text', made }), whole = await world(t, layers);
  for (const one of [short, whole]) await shade(one, area);
  return { short, whole };
}
async function ringed(t, made) {
  const { short, whole } = await holed(t, SQUARE, made);
  const [right, without] = [await whole.flat(), await whole.flat(lit(whole.docs()))];
  for (const at of [EDGE, INSIDE]) differs(cut(right, at), cut(without, at), `${at}`);
  given(spot(short, FAR), cut(right, FAR), '离得远');
  given(spot(short, FAR, 2), spot(whole, FAR, 2), '离得远，打字取色的那一档');
  for (const n of [1, 2]) {
    withheld(spot(short, EDGE, n), `压着羽化的边（${n}）`);
    withheld(spot(short, INSIDE, n), `圈里（${n}）`);
  }
}
test('底图做不成的一层离得远：取样照给；压着它圈的边、在圈里的不给', (t) => ringed(t));

test('底图做不成的一层没圈：哪儿都不给', async (t) => {
  const { short } = await holed(t);
  for (const n of [1, 2]) for (const at of [FAR, INSIDE]) withheld(spot(short, at, n), `${at}（${n}）`);
});

test('写坏的一份会红：取样不看少着的碰不碰得到', async (t) => {
  const stage = await spoilt('stage.ts', 'createStage', [' || holey(n, [x, y, x + w, y + h])', '']);
  await assert.rejects(ringed(t, { stage }), /少着的碰得到，却给了/);
});

/** 蒙版拿不到的一层：圈在原图左上的一块。 */
async function unmasked(t, { invert = false, made } = {}) {
  let px = null;
  const short = await world(t, {}, { gone: (key) => key === px, made }), whole = await world(t, {});
  const blank = await greyPng({ at: [0, 0], ...randomMask(random(1), 100, 75) }, [0, 0, 100, 75]);
  for (const one of [short, whole]) {
    await one.page.settled();
    const { key } = await one.layers.upload(new Blob([blank]), { as: 'mask' });
    if (one === short) px = key;
    await one.page.desk.act({ do: 'add', layer: 'ring', data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area: { type: 'pixels', px: key, of: [100, 75], box: [50, 50, 200, 150], feather: 20, ...(invert ? { invert } : {}) } } });
    await one.page.settled();
    await one.still();
  }
  assert.deepEqual(short.page.said, ['圈着的一块画不出来：那张蒙版不见了']);
  return { short, whole };
}
async function lostRing(t, made) {
  const { short, whole } = await unmasked(t, { made });
  const right = await whole.flat();
  given(spot(short, FAR), cut(right, FAR), '离得远');
  given(spot(short, FAR, 2), spot(whole, FAR, 2), '离得远，打字取色的那一档');
  for (const n of [1, 2]) {
    withheld(spot(short, EDGE, n), `压着羽化的边（${n}）`);
    withheld(spot(short, INSIDE, n), `圈里（${n}）`);
  }
}
test('蒙版拿不到的一层离得远：取样照给；压着它的边、在它圈里的不给', (t) => lostRing(t));
test('蒙版拿不到的一层是反过来的：哪儿都不给', async (t) => {
  const { short } = await unmasked(t, { invert: true });
  for (const n of [1, 2]) for (const at of [FAR, INSIDE]) withheld(spot(short, at, n), `${at}（${n}）`);
});
test('换的背景蒙版拿不到：反过来的圈也只少它自己那一张，碰不着的照给', async (t) => {
  let px = null;
  const short = await world(t, {}, { gone: (key) => key === px }), whole = await world(t, {});
  const [hole, sheet] = [await greyPng({ at: [0, 0], ...randomMask(random(1), 100, 75) }, [0, 0, 100, 75]), png({ w: 20, h: 15, data: new Uint8Array(20 * 15 * 4).fill(255) })];
  for (const one of [short, whole]) {
    await one.page.settled();
    const { key } = await one.layers.upload(new Blob([hole]), { as: 'mask' }), { key: back } = await one.layers.upload(new Blob([sheet]));
    if (one === short) px = key;
    await one.page.desk.act({ do: 'add', layer: 'back', data: { kind: 'picture', name: '背景', px: back, of: [20, 15], at: [40, 40], size: [240, 180], area: { type: 'pixels', px: key, of: [100, 75], box: [50, 50, 200, 150], feather: 20, invert: true } } });
    await one.page.settled();
    await one.still();
  }
  const right = await whole.flat();
  differs(cut(right, INSIDE), cut(await whole.flat(new Map([...whole.docs()].filter(([path]) => path !== 'layers/back'))), INSIDE), '背景');
  given(spot(short, FAR), cut(right, FAR), '离得远');
  given(spot(short, FAR, 2), spot(whole, FAR, 2), '离得远，打字取色的那一档');
  for (const n of [1, 2]) for (const at of [[270, 100], INSIDE]) withheld(spot(short, at, n), `${at}（${n}）`);
});
test('写坏的一份会红：拿不到的蒙版算占哪儿时不算羽化', async (t) => {
  const stage = await spoilt('stage.ts', 'createStage', ['sight.reach(docs!, layer, n)', 'sight.reach(docs!, { ...layer, area: { ...layer.area!, feather: 0 } }, n)']);
  await assert.rejects(lostRing(t, { stage }), /压着羽化的边（\d）：少着的碰得到，却给了/);
});

test('垫底是模糊的：透出垫底的那几块照整张糊出来，少了哪儿都算碰到；盖严了的离得远照给', async (t) => {
  const layers = { words: layer('3', 'text', { at: [200, 400], text: TEXT }), frame: { pad: [0, 300, 0, 0], fill: 'blur' } };
  const short = await world(t, layers, { refuse: (body) => low(body) && body.do === 'text' }), whole = await world(t, layers);
  for (const one of [short, whole]) await shade(one, SQUARE);
  given(spot(short, FAR), cut(await whole.flat(), FAR, W + 300), '盖严了、离得远');
  withheld(spot(short, [1300, 100]), '加出来的边上');
});

test('要拨还没拨，料先去要、取不到：眼前什么也没少，不作声；真拨到阴影才说，拨着只说一回；拨回 0 再拨又说', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { light: 10 }) }, { refuse: low });
  await one.page.settled();
  one.page.near('tone');
  await one.page.settled();
  await one.still();
  assert.deepEqual(['text', 'tiles'].map((what) => one.gate.asked.filter((body) => low(body) && body.do === what).length), [1, 1], '各要过一回，没要到');
  assert.deepEqual([one.page.said, one.page.stage.shown()], [[], true]);
  const drag = async (shadows) => {
    one.page.desk.attempt('tone', { 'adjust.shadows': shadows }, true);
    await one.still();
  };
  const why = '阴影、高光画不出来：这张图太大';
  for (const shadows of [20, 45]) await drag(shadows);
  assert.deepEqual([one.page.said, one.page.stage.shown()], [[why], false]);
  await drag(0);
  assert.equal(one.page.stage.shown(), true);
  await drag(-30);
  assert.deepEqual(one.page.said, [why, why]);
});
test('底下一层都看不见：没有料可等，照样算画好了', async (t) => {
  const it = await world(t, { t: toned('2', { shadows: 60 }) });
  await it.write({ photo: { ...it.docs().get('layers/photo'), hidden: true } });
  await it.page.settled();
  same(it.look(), await it.flat(), '');
  assert.equal(it.page.stage.shown(), true);
});
test('先后各摆死一轮：底图的料先到、画面的后到，和反过来，最后都一样', async (t) => {
  for (const [why, shut] of [['画面的后到', (body) => body.do === 'tiles' && body.n !== 8], ['底图的后到', low]]) {
    const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 60, highlights: -60 }) }, { shut });
    await one.still();
    assert.equal(one.page.stage.shown(), false, why);
    one.open();
    await one.page.settled();
    same(one.page.pixels(), await one.flat(), why);
  }
});

test('底下的字换了，缩 8 倍的新一份还没到：不拿旧的那份算，照 0 画；到了补上', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 80 }) });
  await one.page.settled();
  const old = await one.bases(one.docs());
  one.gate.shut = low;
  await one.write({ words: layer('3', 'text', { at: [200, 400], text: { ...TEXT, t: '领养日', color: '#f0f0f0' } }) });
  await until(() => one.gate.waits.length > 0 && one.page.pieces.fresh(1, one.page.desk.layer('words')), '新字没到');
  await one.still();
  const [zero, right] = [await one.flat(lit(one.docs())), await one.flat()];
  differs(await one.flat(one.docs(), old), zero, '拿旧底图画的正好一样');
  same(one.page.pixels(), zero, '新字的料没到，画的不是照 0 的那一份');
  assert.equal(one.page.stage.shown(), false);
  one.open();
  await one.page.settled();
  same(one.page.pixels(), right);
});

test('底图的料不掺进画面：缩 8 倍的字先到，画面垫的还是原来那一档的旧字，不是放大的新字', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 80 }) });
  await one.page.settled();
  one.gate.shut = (body) => body.do === 'text' && body.n !== 8;
  await one.write({ words: layer('3', 'text', { at: [200, 400], text: { ...TEXT, t: '领养日' } }) });
  await until(() => one.gate.waits.length > 0 && one.page.pieces.low(one.page.desk.layer('words')), '底图的料没到');
  await one.still();
  assert.equal(one.page.pieces.held(one.page.desk.layer('words')).same, false, '画面拿底图的那一份当新字用了');
  one.open();
  await one.page.settled();
  same(one.page.pixels(), await one.flat());
});

test('手按着拖下面的字：上面那层照按下那一刻的底图画；松手照新的算', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 80, highlights: -30 }) });
  await one.page.settled();
  const then = await one.bases(one.docs()), { desk } = one.page;
  for (const at of [[260, 420], [500, 600]]) {
    desk.attempt('words', { at }, true);
    await one.still();
    const now = desk.docs(), held = await one.flat(now, then);
    differs(held, await one.flat(now), '拖到那里底图没变');
    same(one.look(), held, `拖到 ${at}：画的不是按下那一刻的底图`);
  }
  desk.land(true);
  await until(() => one.layers.caughtUp(), '没写成', one.again);
  await one.page.settled();
  same(one.page.pixels(), await one.flat(), '松手以后没照新的算');
});

test('按下时底图还没有：半路到了就用上，照的是手上正拖着的那一份；松手再照新的算', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', { shadows: 80 }) }, { shut: low });
  const { desk } = one.page;
  await until(() => one.page.pieces.fresh(1, desk.layer('words')) && one.page.pieces.has(1, [0, 0]) && one.page.pieces.has(1, [1, 0]), '画面的料没到');
  desk.attempt('words', { at: [500, 600] }, true);
  await one.still();
  assert.equal(one.look(), null);
  one.open();
  await until(() => one.look() !== null, '到了也没用上');
  const mid = await one.bases(desk.docs());
  same(one.look(), await one.flat(desk.docs(), mid));
  desk.attempt('words', { at: [220, 300] }, true);
  await one.still();
  differs(await one.flat(desk.docs()), await one.flat(desk.docs(), mid), '又拖开底图没变');
  same(one.look(), await one.flat(desk.docs(), mid), '又拖开以后换了底图');
  desk.land(false);
  await one.page.settled();
  same(one.page.pixels(), await one.flat(), '不要了，没回到原来的');
});

test('手按着头一回拨阴影：料早要来了，这一下就看得见，不等松手', async (t) => {
  const one = await world(t, { words: layer('3', 'text', { at: [200, 400], text: TEXT }), tone: toned('5', {}) });
  await one.page.settled();
  const lows = () => one.gate.asked.filter(low).length;
  assert.equal(one.gate.asked.filter((body) => low(body) && body.do === 'text').length, 0, '没人要拨，不去要');
  one.page.near('tone');
  await until(() => one.page.pieces.settled() && one.page.pieces.low(one.page.desk.layer('words')), '选中了也没去要');
  const was = lows();
  one.page.desk.attempt('tone', { 'adjust.shadows': 65 }, true);
  await one.still();
  const right = await one.flat(one.page.desk.docs());
  differs(right, await one.flat(), '拨了和没拨一样');
  same(one.look(), right);
  one.page.desk.attempt('tone', { 'adjust.shadows': -40 }, true);
  await one.still();
  same(one.look(), await one.flat(one.page.desk.docs()));
  assert.equal(lows(), was, '拨着又去要了');
});

test('裁过、转过的图：底图照没裁的整张做，和整张算的一样；只改裁法不重要料', async (t) => {
  const one = await world(t, { tone: toned('5', { shadows: 70, highlights: 50 }), frame: { box: { at: [300, 100], size: [500, 400], tilt: 9 }, pose: { turn: 1 } } });
  await one.page.settled();
  same(one.page.pixels(), await one.flat());
  differs(await one.flat(), await one.flat(lit(one.docs())), '阴影、高光没起作用');
  const was = one.gate.asked.filter(low).length;
  await one.write({ frame: { box: { at: [320, 140], size: [500, 400], tilt: -6 } } });
  await one.page.settled();
  same(one.page.pixels(), await one.flat());
  assert.equal(one.gate.asked.filter(low).length, was);
});

test('藏起来再露出来：底图的照片还在，不重新要；换了底图的照片才重来', async (t) => {
  const one = await world(t, { tone: toned('5', { shadows: 70 }) });
  await one.page.settled();
  const was = one.gate.asked.filter(low).length, { stage, pieces } = one.page;
  assert.ok(was > 0);
  stage.rest(true);
  pieces.rest(true);
  await one.still();
  pieces.rest(false);
  stage.rest(false);
  await one.page.settled();
  same(one.page.pixels(), await one.flat());
  assert.equal(one.gate.asked.filter(low).length, was);
});

const SEEDS = Number(process.env.IMAGE_SEEDS ?? 3), FROM = Number(process.env.IMAGE_FROM ?? SEED);
for (const [title, how] of [['只有人', {}], ['助手也来改', { agent: 'any' }], ['裁剪也混着改', { crop: true }]]) {
  test(`随机：带阴影、高光的混着做，每一步补几格等于整张重算（${title}）`, async (t) => {
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await rounds(t, { seed, toned: true, ...how });
  });
}

/** 换掉几处字的一份：相对的引用照原来的地方找。 */
async function spoilt(file, name, ...swaps) {
  const at = new URL(`../vendor/open-artifacts/packages/image-editor/src/${file}`, import.meta.url);
  let code = await readFile(at, 'utf8');
  for (const [from, to] of swaps) {
    assert.equal(code.split(from).length, 2, `${file} 里要正好有一处「${from}」`);
    code = code.replace(from, () => to);
  }
  const path = join(await tempDir(), file);
  await writeFile(path, code.replace(/(from ')(\.[^']+)(')/g, (_, a, link, z) => a + new URL(link, at).href + z));
  return (await import(pathToFileURL(path).href))[name];
}
const BROKEN = {
  '底图变了不重画': async () => ({ stage: await spoilt('stage.ts', 'createStage', ['    if (!unasked) return bases;', '    if (!unasked || bases.size > 0) return bases;']) }),
  '松手不照新的算': async () => ({ stage: await spoilt('stage.ts', 'createStage', ['if (released) unasked = true;', ''], ['      near = upon;\n      unasked = true;', '      near = upon;\n      unasked = now;']) }),
  '旧字的料拿来充数': async () => ({ pieces: await spoilt('pieces.ts', 'createPieces', ['.find((one) => one?.key === keyOf(layer));', '.find((one) => one);']) }),
};
for (const [name, make] of Object.entries(BROKEN)) {
  test(`写坏的一份会红：${name}`, async (t) => {
    const made = await make();
    for (let seed = SEED; seed < SEED + 12; seed += 1) {
      const error = await rounds(t, { seed, steps: 16, toned: true, made }).then(() => null, (one) => one);
      if (!error) continue;
      assert.match(error.message, /补出来的和整张算的|撤到头|放下再画的|一直没画完/, error.stack);
      t.diagnostic(`第 ${seed - SEED + 1} 颗：${error.message.slice(0, 80)}`);
      return;
    }
    assert.fail('十二个种子都没看出来');
  });
}
