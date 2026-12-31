// 图片的文档（plugin/lib/image/doc.mjs、items.mjs）：收哪些、先后、圈的那块跟着谁、一项一项地换。
import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../plugin/lib/image/core.mjs';
import { aim, apply, between, boxOf, inverse, known, layersOf, LIMITS, matrixOf, outOf, placesOver, problemOf, problemOfAll, sawOf, sizeAt, sizeGiven } from '../plugin/lib/image/doc.mjs';
import { MOST } from '../plugin/lib/image/head.mjs';
import { heldBy, itemsOf, putItem, sayOf } from '../plugin/lib/image/items.mjs';
import { scene } from '../plugin/lib/image/scene.mjs';
import { another, reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const SRC = '9f'.repeat(32), PIC = '51'.repeat(32);
const place = (ord) => ({ in: null, ord });
const examples = () => ({
  canvas: { v: 1, w: 4032, h: 3024, src: SRC, kind: 'jpeg', space: 'p3' },
  'layers/photo': { kind: 'photo', name: '照片', by: 'file', place: place('1'), px: SRC },
  'layers/face': { kind: 'adjust', name: '脸颊亮一点', by: 'agent', place: place('515'), adjust: { type: 'curves', rgb: [[0, 0], [110, 134], [255, 255]] },
    area: { type: 'polygon', points: [[1200, 1500], [1500, 1420], [1620, 1700], [1350, 1840]], feather: 60, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] } },
  'layers/title': { kind: 'text', name: '标题', by: 'agent', place: place('725'), at: [2016, 2700], text: { t: '周末领养日', size: 420, weight: 700, color: '#4a2410', align: 'center', line: 1.2 }, glow: { color: '#fff4e4', blur: 40, opacity: 0.85, dx: 0, dy: 0 } },
  'layers/logo': { kind: 'picture', name: '角标', by: 'agent', place: place('835'), px: PIC, of: [960, 320], at: [120, 120], size: [480, 160], opacity: 0.9 },
  'layers/tone': { kind: 'adjust', name: '照片调色', by: 'person', place: place('3'), adjust: { type: 'tone', light: 20, contrast: 0, warm: -10, saturation: 0 } },
});
const docs = () => new Map(Object.entries(examples()));

test('接口里的例子都认得，合起来也对', () => {
  for (const [path, data] of docs()) assert.equal(problemOf(path, data), undefined, path);
  assert.equal(problemOfAll(docs()), undefined);
  assert.match(problemOfAll(new Map([...docs()].filter(([path]) => path !== 'layers/photo'))), /缺/);
  assert.match(problemOfAll(docs().set('canvas', { ...examples().canvas, src: PIC })), /不是同一张/);
  const many = docs();
  for (let i = many.size; i <= LIMITS.layers; i++) many.set(`layers/x${i}`, examples()['layers/logo']);
  assert.equal(problemOfAll(many), undefined);
  assert.match(problemOfAll(many.set('layers/more', examples()['layers/logo'])), /最多 100 层/);
});

const every = (value, at = []) => (value !== null && typeof value === 'object' ? [at, ...Object.entries(value).flatMap(([k, v]) => every(v, [...at, Array.isArray(value) ? Number(k) : k]))] : []);
/** 每一级都多一个键、每一个键都少一次，全都不能算认得。 */
function strict({ known }) {
  for (const [path, data] of docs()) {
    for (const at of every(data)) {
      const next = structuredClone(data), holder = at.reduce((o, k) => o[k], next);
      if (Array.isArray(holder)) holder.push(null);
      else holder.later = 1;
      assert.equal(known(path, next), false, `${path} 的 ${at.join('.') || '最外面'} 多了一样`);
    }
  }
  const change = (path, edit) => {
    const next = structuredClone(examples()[path]);
    edit(next);
    return known(path, next);
  };
  assert.equal(change('canvas', (d) => { d.v = 2; }), false);
  assert.equal(change('canvas', (d) => { d.kind = 'avif'; }), false);
  assert.equal(change('layers/title', (d) => { d.kind = 'path'; }), false);
  assert.equal(change('layers/face', (d) => { d.adjust.type = 'color balance'; }), false);
  assert.equal(change('layers/face', (d) => { d.area.type = 'brush'; }), false);
  assert.equal(change('layers/face', (d) => { d.area.about[0].saw = { path: 1 }; }), false);
  assert.equal(change('layers/title', (d) => { d.place.in = 'group-1'; }), false);
  for (const path of ['mask/one', 'layers/', 'layers/大写', 'layers/a/b', 'layers', '']) assert.equal(known(path, examples()['layers/logo']), false, path);
  assert.equal(known('layers/photo', examples()['layers/logo']), false);
  assert.equal(known('layers/logo', examples()['layers/photo']), false);
  for (const nothing of [null, undefined, 1, 'x', []]) assert.equal(known('layers/logo', nothing), false);
}

test('不认识的写法一样都不放过：每一级多一个键、换一种没见过的种类', async () => {
  strict({ known });
  // 只查最外面一级的，得红。
  await reddens(async () => strict(await another('doc.mjs', [['return `不认识的一项：${key}`;', "{ if (Object.hasOwn(value, 'kind') || Object.hasOwn(value, 'v')) return `不认识的一项：${key}`; }"], ['(must[key] ?? may[key])(inner)', '(must[key] ?? may[key])?.(inner)']])), '只查最外面一级');
  await reddens(async () => strict(await another('doc.mjs', [["(v === 1 ? undefined : '是更新的写法')", "(v >= 1 ? undefined : '是更新的写法')"]])), '更新的画布也收');
});

test('上限和范围：说得清是哪一项', () => {
  const wrong = (path, edit) => {
    const next = structuredClone(examples()[path]);
    edit(next);
    return problemOf(path, next);
  };
  const title = (edit) => wrong('layers/title', edit), logo = (edit) => wrong('layers/logo', edit), face = (edit) => wrong('layers/face', edit), tone = (edit) => wrong('layers/tone', edit);
  assert.match(title((d) => { d.text.t = ''; }), /text t 应为一段字/);
  assert.match(title((d) => { d.text.t = '字'.repeat(501); }), /最多 500 个字/);
  assert.match(title((d) => { d.text.t = '\n'.repeat(20); }), /最多 20 行/);
  assert.match(title((d) => { d.text.t = 'a\tb'; }), /控制字符/);
  assert.match(title((d) => { d.text.t = '\ud800'; }), /控制字符/);
  assert.match(title((d) => { d.text.t = '一二三四五六七八九十'; d.text.size = 2000; }), /排出来太大/);
  assert.equal(title((d) => { d.text.t = '𠮷'.repeat(20); d.text.size = 800; }), undefined);
  assert.match(title((d) => { d.text.size = 7; }), /text size 应为 8～2000/);
  assert.match(title((d) => { d.text.line = 1.234; }), /两位小数/);
  assert.match(title((d) => { d.text.color = '#FFF'; }), /#rrggbb/);
  assert.match(title((d) => { d.at = [1.5, 2]; }), /at 应为/);
  assert.match(title((d) => { d.glow.blur = 201; }), /glow blur/);
  assert.match(title((d) => { d.hidden = false; }), /hidden 只在是 true/);
  assert.match(title((d) => { d.name = ' '; }), /name/);
  assert.match(title((d) => { d.blend = '正片叠底'; }), /blend/);
  assert.match(title((d) => { d.opacity = Number.NaN; }), /opacity/);
  assert.match(title((d) => { d.place.ord = '50'; }), /ord/);
  // 原料和画出来的各有各的线，话也分开说。
  for (const size of [[8192, 7446], [16_384, 3723], [3723, 16_384], [6284, 4713], [8871, 6653], [9680, 6250]]) assert.equal(logo((d) => { d.size = size; }), undefined, String(size));
  assert.match(logo((d) => { d.size = [8192, 7447]; }), /^画得太大.*6100 万/);
  assert.match(logo((d) => { d.size = [16_385, 10]; }), /size .*1～16384/);
  assert.equal(logo((d) => { d.of = [6000, 4000]; }), undefined);
  assert.match(logo((d) => { d.of = [6000, 4001]; }), /^原料太大.*2400 万/);
  assert.match(logo((d) => { d.of = [8193, 10]; }), /of .*1～8192/);
  assert.match(logo((d) => { d.size = [0, 10]; }), /size/);
  assert.match(logo((d) => { d.of = [9000, 10]; }), /of/);
  assert.match(face((d) => { d.adjust.rgb = [[10, 0], [10, 20]]; }), /从左到右/);
  assert.match(face((d) => { d.adjust.rgb = [[0, 0]]; }), /2～16 个点/);
  assert.match(face((d) => { d.area.points.length = 2; }), /3～200 个点/);
  assert.match(face((d) => { d.area.feather = 501; }), /feather/);
  assert.match(face((d) => { d.area.about = []; }), /哪几层/);
  assert.match(face((d) => { d.area.about.push(d.area.about[0]); }), /写了两次/);
  assert.match(face((d) => { d.area.about[0].was = [1, 0, 0, 0, 0, 0]; }), /六个数/);
  assert.match(tone((d) => { d.adjust.light = 101; }), /light/);
  assert.match(tone((d) => { delete d.adjust.warm; }), /缺 warm/);
  assert.match(tone((d) => { d.adjust = { type: 'levels', black: 200, white: 100, outBlack: 0, outWhite: 255 }; }), /比 white 小/);
  assert.match(wrong('layers/photo', (d) => { d.locked = true; }), /不认识的一项：locked/);
  assert.match(wrong('layers/photo', (d) => { d.opacity = 0.5; }), /不认识的一项：opacity/);
});

test('先后：随便往哪儿插，总落在中间，写法总收得下', () => {
  assert.deepEqual([between(null, null), between('1', null), between('49', '5'), between('5', '6'), between(null, '1')], [['5'], ['5'], ['495'], ['55'], ['05']]);
  assert.deepEqual([between(null, null, 4), between('5', '52', 2), between('5', '5'), between('6', '5'), between(NINES, null), between(TINY, `${'0'.repeat(399)}2`)], [['2', '4', '6', '8'], ['506', '513'], null, null, null, null]);
  const r = random(7), ords = ['1'];
  for (let i = 0; i < 3000; i++) {
    const k = 1 + r.int(ords.length), [ord] = between(ords[k - 1], ords[k] ?? null);
    assert.ok(ords[k - 1] < ord && (ords[k] === undefined || ord < ords[k]), `${ords[k - 1]} < ${ord} < ${ords[k]}`);
    assert.match(ord, /^\d{0,399}[1-9]$/);
    ords.splice(k, 0, ord);
  }
  let top = '1';
  for (let i = 0; i < 1000; i++) [top] = between(top, null);
  assert.ok(top.length < 400);
});

test('放到哪一层的紧上面：多半只动它自己；上面几层和那一层先后一样的，依次往上让开', () => {
  const text = examples()['layers/title'], photo = examples()['layers/photo'];
  const stack = (ords, base = '1') => new Map([['layers/photo', { ...photo, place: place(base) }], ...Object.entries(ords).map(([id, ord]) => [`layers/${id}`, { ...text, place: place(ord) }])]);
  const after = (documents, id, onto) => {
    const moved = placesOver(documents, id, onto), next = new Map(documents);
    for (const [path, where] of moved) next.set(path, { ...(documents.get(path) ?? text), place: where });
    return [layersOf(next).map((layer) => layer.id).join(' '), [...moved.keys()].map((path) => path.slice(7)).join(' ')];
  };
  // 甲、乙一样，丙原来就在它俩中间放不进去。
  assert.deepEqual(after(stack({ a: '5', b: '5', c: '7' }), 'c', 'a'), ['photo a c b', 'c b']);
  assert.deepEqual(after(stack({ a: '5', b: '5', c: '5', d: '5', e: '6' }), 'e', 'b'), ['photo a b e c d', 'e c d']);
  assert.deepEqual(after(stack({ a: '5', b: '5', c: '7' }), 'c', 'b'), ['photo a b c', 'c']);
  assert.deepEqual(after(stack({ a: '5', b: '5', c: '7' }), '新的', 'a'), ['photo a 新的 b c', '新的 b']);
  assert.deepEqual(after(stack({ a: '5', b: '5' }), 'a', 'b'), ['photo b a', 'a']);
  assert.deepEqual(after(stack({ a: '5', b: '5' }), '新的'), ['photo a b 新的', '新的']);
  // 原图永远在最下面，它自己的先后写成多少都不算数。
  assert.deepEqual(after(stack({ a: '05', b: '2', c: '7' }, '9'), 'c', 'photo'), ['photo c a b', 'c']);
  assert.deepEqual(after(stack({ a: '1', b: '2' }), 'b', 'photo'), ['photo b a', 'b']);
  assert.deepEqual([placesOver(stack({ a: '5' }), 'a', '没有'), placesOver(stack({ a: '5' }), 'a', 'a')], [null, null]);
});

const NINES = '9'.repeat(400), TINY = `${'0'.repeat(399)}1`;
/** `low`、`high` 之间写得出几个不超过 400 位的先后（null 是到头）：当成一样长的整数减一减。 */
const room = (low, high) => (high === null ? 10n ** 400n : BigInt(high.padEnd(400, '0'))) - (low === null ? 0n : BigInt(low.padEnd(400, '0'))) - 1n;

/**
 * 随便一叠，1～100 层，先后随便给：一样的、只差最后一位的、小得前面全是 0 的、顶到头的。每次放完，和「从名单里拿出来、插到那一层后面」比；
 * 动到的正好是放得下的最少几层：紧上面连着的一段，一直让到最上面也不行才是整摞。
 */
function stacks(placesOver) {
  const seen = { alone: 0, tied: 0, long: 0, whole: 0, most: 0 };
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed), text = examples()['layers/title'], size = r.pick([1, 3, 7, 7, 30, 100]), ids = Array.from({ length: size }, (_, i) => `l${i}`);
    const documents = new Map([['layers/photo', { ...examples()['layers/photo'], place: place(r.pick(['1', '1', '4', '05', NINES])) }]]);
    const near = (ord) => { // 差一个尾数的
      const next = String(BigInt(ord.padEnd(400, '0')) + BigInt(1 + r.int(2))).padStart(400, '0');
      return next.length > 400 || next.endsWith('0') ? ord : next;
    };
    const any = () => {
      const had = [...documents.values()].map((data) => data.place.ord);
      return r.pick([() => r.pick(['1', '3', '35', '4', '05', '001']), () => r.pick(had), () => r.pick(had), () => near(r.pick(had)), () => near(r.pick(had)), () => TINY, () => `${'0'.repeat(398)}1`, () => `${'0'.repeat(398)}${1 + r.int(9)}`, () => NINES, () => `${NINES.slice(1)}8`])();
    };
    for (const id of ids.slice(0, size - r.int(3))) documents.set(`layers/${id}`, { ...text, place: place(any()) });
    for (let i = 0; i < 8; i++) {
      const all = layersOf(documents), id = r.pick(ids), left = all.filter((one) => one.id !== id);
      const tight = left.filter((one, k) => one.kind !== 'photo' && room(one.place.ord, left[k + 1]?.place.ord ?? null) < 1n); // 紧上面夹不进去的，多挑它们
      const onto = r.int(5) === 0 ? undefined : r.pick(tight.length > 0 && r.int(2) ? tight : left).id;
      const at = onto === undefined ? left.length - 1 : left.findIndex((one) => one.id === onto), above = left.slice(at + 1).map((one) => one.place.ord), said = `种子 ${seed} 第 ${i} 次：把 ${id} 放到 ${onto} 上面`;
      const low = left[at].kind === 'photo' ? null : left[at].place.ord, fits = (k) => room(low, above[k] ?? null) >= BigInt(k + 1);
      const least = Array.from({ length: above.length + 1 }, (_, k) => k).find(fits), moved = placesOver(documents, id, onto), want = left.map((one) => one.id).toSpliced(at + 1, 0, id);
      assert.equal([...moved.keys()][0], `layers/${id}`, said);
      assert.deepEqual([...moved.keys()].sort(), (least === undefined ? want.slice(1) : want.slice(at + 1, at + 2 + least)).map((one) => `layers/${one}`).sort(), `${said}：动的不是该动的那几层`);
      for (const [path, where] of moved) {
        assert.equal(problemOf(path, { ...(documents.get(path) ?? text), place: where }), undefined, said);
        documents.set(path, { ...(documents.get(path) ?? text), place: where });
      }
      assert.deepEqual(layersOf(documents).map((one) => one.id), want, said);
      seen[least === undefined ? 'whole' : least === 0 ? 'alone' : low === above[0] ? 'tied' : 'long']++;
      seen.most = Math.max(seen.most, moved.size);
      if (r.int(2)) documents.set(`layers/${r.pick(ids)}`, { ...text, place: place(any()) }); // 助手写的，不管和谁一样
    }
  }
  assert.ok(seen.alone > 800 && seen.tied > 150 && seen.long > 100 && seen.whole > 150 && seen.most === 100, JSON.stringify(seen));
  return seen;
}
test('随便一叠、先后一样或长到头：放完总在那一层的紧上面，别的相互的先后不变，动的层最少', (t) => t.diagnostic(JSON.stringify(stacks(placesOver))));

test('夹不进去的让开，让到顶还不行的整摞重新编号', () => {
  const text = examples()['layers/title'], stack = (ords) => new Map([['layers/photo', examples()['layers/photo']], ...Object.entries(ords).map(([id, ord]) => [`layers/${id}`, { ...text, place: place(ord) }])]);
  const moved = (ords, id, onto) => Object.fromEntries([...placesOver(stack(ords), id, onto)].map(([path, { ord }]) => [path.slice(7), ord]));
  assert.deepEqual(moved({ a: `5${'0'.repeat(398)}1`, b: `5${'0'.repeat(398)}2`, c: '7' }, '新的', 'a'), { 新的: '56', b: '63' });
  assert.deepEqual(moved({ a: '5', b: NINES }, '新的', 'b'), { 新的: '7', a: '2', b: '5' });
  assert.deepEqual(moved({ a: '5', b: NINES }, '新的'), { 新的: '7', a: '2', b: '5' });
  assert.deepEqual(moved({ a: TINY }, '新的', 'photo'), { 新的: '3', a: '6' });
  assert.deepEqual(moved({ a: `5${'9'.repeat(399)}`, b: '61' }, '新的', 'a'), { 新的: '6' }); // 短的就夹得进去，不用让
});

test('从下到上：原图永远第一，先后一样的按编号', () => {
  const documents = docs().set('layers/under', { ...examples()['layers/logo'], place: place('05') }).set('layers/logo-2', examples()['layers/logo']);
  assert.deepEqual(layersOf(documents).map(({ id }) => id), ['photo', 'under', 'tone', 'face', 'title', 'logo', 'logo-2']);
});

test('自己的坐标到画布，再回来', () => {
  const { 'layers/logo': logo, 'layers/title': title } = examples();
  assert.deepEqual(apply(matrixOf(logo), [960, 320]), [600, 280]);
  assert.deepEqual(apply(matrixOf(title), [40, -120]), [2056, 2580]);
  assert.deepEqual(apply(inverse(matrixOf(logo)), [600, 280]), [960, 320]);
});

test('圈的那块跟着圈的层走：挪了、改了大小跟着；藏了、变了样、挪散了、没了就停用；变回来自己就好', () => {
  const { 'layers/title': title, 'layers/logo': logo, 'layers/face': face } = examples();
  const spot = { ...face, area: { ...face.area, points: [[1600, 2300], [2400, 2300], [2400, 2800]], about: [{ layer: 'title', was: matrixOf(title), saw: sawOf(title) }, { layer: 'logo', was: matrixOf(logo), saw: sawOf(logo) }] } };
  const look = (edits) => {
    const documents = docs().set('layers/spot', spot);
    for (const [id, more] of Object.entries(edits)) documents.set(`layers/${id}`, { ...documents.get(`layers/${id}`), ...more });
    return aim(documents, spot);
  };
  assert.deepEqual(look({}), { ok: true, map: [1, 0, 0, 1, 0, 0] });
  assert.deepEqual(look({ title: { at: [2116, 2650] }, logo: { at: [220, 70] } }).map, [1, 0, 0, 1, 100, -50]);
  assert.equal(look({ title: { at: [2116, 2700] } }).why, '圈的几样挪散了');
  assert.equal(look({ title: { hidden: true } }).why, '圈的「标题」藏起来了');
  assert.equal(look({ title: { text: { ...title.text, t: '换了' } } }).why, '圈的「标题」变了样');
  assert.equal(look({ title: { glow: undefined } }).why, '圈的「标题」变了样');
  assert.equal(look({ logo: { px: SRC } }).why, '圈的「角标」变了样');
  const gone = docs();
  gone.delete('layers/logo');
  assert.equal(aim(gone, spot).why, '圈的那层不在了');
  const alone = { ...spot, area: { ...spot.area, points: [[120, 120], [600, 120], [600, 280]], about: [spot.area.about[1]] } };
  const bigger = docs().set('layers/logo', { ...logo, at: [0, 0], size: [960, 320] }), { map } = aim(bigger, alone);
  assert.deepEqual(alone.area.points.map((point) => apply(map, point).map(Math.round)), [[0, 0], [960, 0], [960, 320]]);
  assert.deepEqual(boxOf(bigger.set('layers/spot', alone), 'spot'), [0, 0, 960, 320]);
});

test('原图藏了：JPG 底下是白的，PNG、WebP 是透明的；没到的先不画', () => {
  const one = (kind, photo, piece) => {
    const documents = new Map([['canvas', { v: 1, w: 3, h: 1, src: SRC, kind, space: 'srgb' }], ['layers/photo', { ...examples()['layers/photo'], ...photo }]]);
    return [...render(...scene(documents, { n: 1, pieceOf: () => piece }), 0, 0, 1, 1)];
  };
  const piece = { w: 3, h: 1, at: [0, 0], data: new Uint8ClampedArray([9, 8, 7, 255, 1, 1, 1, 255, 1, 1, 1, 255]) };
  assert.deepEqual(one('jpeg', {}, piece), [9, 8, 7, 255]);
  assert.deepEqual(one('jpeg', { hidden: true }, piece), [255, 255, 255, 255]);
  assert.deepEqual(one('png', { hidden: true }, piece), [0, 0, 0, 0]);
  assert.deepEqual(one('webp', { hidden: true }, piece), [0, 0, 0, 0]);
  assert.deepEqual(one('jpeg', {}, null), [0, 0, 0, 0]);
});

test('scene：像素没换，层的写法一个字不变；换了就换一个编号，照它认得出哪儿该重画', () => {
  const piece = (v) => ({ w: 1, h: 1, at: [0, 0], data: new Uint8ClampedArray([v, v, v, 255]) }), a = piece(1), b = piece(1);
  const made = (it) => JSON.stringify(scene(docs(), { n: 2, pieceOf: () => it })[0]);
  assert.equal(made(a), made(a));
  assert.notEqual(made(a), made(b));
  const [doc] = scene(docs(), { n: 8, pieceOf: (layer) => (layer.id === 'title' ? a : null) }), [title] = doc.layers.filter(({ id }) => id === 'title');
  assert.deepEqual([doc.w, doc.h, title.at, title.shadow.blur], [504, 378, [252, 338], 5]);
  const glowOf = (piece) => scene(docs(), { n: 1, pieceOf: () => piece })[0].layers.find(({ id }) => id === 'title').shadow.color, hex = docs().get('layers/title').glow.color;
  assert.deepEqual(glowOf(a), [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)));
  assert.deepEqual(glowOf({ ...a, glow: [1, 2, 3] }), [1, 2, 3]); // 换到这张图的色彩空间以后的数
  assert.deepEqual(scene(docs(), { n: 1, pieceOf: () => a, only: ({ id }) => id === 'logo' })[0].layers.map(({ id }) => id), ['logo']);
});

test('框和出没出画', () => {
  const documents = docs(), sizeOf = () => ({ w: 1056, h: 516, at: [-528, -396] });
  assert.deepEqual(boxOf(documents, 'title', sizeOf), [1488, 2304, 1056, 516]);
  assert.deepEqual(boxOf(documents, 'logo'), [120, 120, 480, 160]);
  assert.deepEqual(boxOf(documents, 'photo'), [0, 0, 4032, 3024]);
  assert.deepEqual(boxOf(documents, 'tone'), [0, 0, 4032, 3024]);
  assert.deepEqual(boxOf(documents, 'face'), [1200, 1420, 420, 420]);
  assert.equal(boxOf(documents, 'nobody'), null);
  const canvas = documents.get('canvas');
  assert.deepEqual([[0, 0, 4032, 3024], [-1, 0, 5, 5], [4030, 0, 3, 5], [4032, 0, 5, 5], [-5, 0, 5, 5]].map((box) => outOf(canvas, box)), [undefined, 'part', 'part', 'all', 'all']);
});

test('一项一项地换：把不一样的几项换过去，就成了另一份；不许动原来那份', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { documents, add, step } = world(seed);
    for (let i = 0; i < 4; i++) add();
    const before = new Map(documents);
    for (let i = 0; i < 4; i++) step();
    for (const path of new Set([...before.keys(), ...documents.keys()])) {
      const [a, b] = [before.get(path) ?? null, documents.get(path) ?? null], frozen = JSON.stringify(a);
      const [from, to] = [itemsOf(path, a), itemsOf(path, b)];
      let next = a;
      if (path === 'canvas' || !a || !b) next = putItem(path, a, '', b ?? undefined);
      else for (const item of new Set([...from.keys(), ...to.keys()])) if (item !== '') next = putItem(path, next, item, to.get(item));
      const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : Array.isArray(v) ? v.map(sorted) : v);
      // 调色换了种类时，两种都没有的键要一起去掉。
      assert.deepEqual(sorted(next), sorted(b), `种子 ${seed}，${path}`);
      assert.equal(JSON.stringify(a), frozen);
    }
  }
  assert.deepEqual([...itemsOf('layers/logo', examples()['layers/logo']).keys()], ['', 'name', 'by', 'place', 'px+of', 'at', 'size', 'opacity']);
});

test('谁圈着这一层；一批改了什么说成一句', () => {
  const before = docs();
  assert.deepEqual(heldBy(before, 'layers/photo'), ['layers/face']);
  assert.deepEqual(heldBy(before, 'layers/title'), []);
  const say = (path, more, was = before.get(path)) => sayOf(new Map([[path, was]]), new Map([[path, more && { ...was, ...more }]]));
  assert.equal(say('layers/title', { at: [1, 2] }), '挪了「标题」');
  assert.equal(say('layers/title', { text: { ...examples()['layers/title'].text, t: '新' } }), '改了「标题」的字');
  assert.equal(say('layers/title', { name: '大字' }), '把「标题」改名叫「大字」');
  assert.equal(say('layers/logo', { at: [0, 0], size: [1, 1] }), '改了「角标」的大小');
  assert.equal(say('layers/logo', { hidden: true }), '藏了「角标」');
  assert.equal(say('layers/tone', { adjust: { type: 'invert' } }), '调了「照片调色」');
  assert.equal(say('layers/tone', null), '删了「照片调色」');
  assert.equal(say('layers/new', examples()['layers/logo'], null), '加了「角标」');
  assert.equal(say('canvas', { src: PIC }), '换了原图');
  assert.equal(sayOf(before, before), '');
  assert.equal(sayOf(before, new Map([['layers/title', null], ['layers/logo', null]])), '删了「标题」，还有 1 层');
});

test('小图画得多大算大：盖得住最大的能改的照片，每边再多一成', () => {
  const logo = examples()['layers/logo'];
  // 各种长宽比，照片正好到能改的上限；每边乘 1.1，往上取整。
  for (const ratio of [1, 4 / 3, 3 / 2, 16 / 9, 2, 3, 4]) {
    const h = Math.floor(Math.sqrt(MOST.edit / ratio)), w = Math.floor(MOST.edit / h), size = [w, h].map((side) => Math.ceil(side * 1.1));
    for (const one of [size, size.toReversed()]) assert.equal(problemOf('layers/logo', { ...logo, size: one }), undefined, `${w} × ${h}`);
  }
  assert.deepEqual([LIMITS.side, LIMITS.pixels], [8192, 24_000_000], '原料那条不动：传上来时照它缩');
});

test('小图的哪一档单给：缩到那一档还超过 2400 万点的不给，粗一档的给', () => {
  assert.deepEqual([sizeAt([9680, 6250], 1), sizeAt([9680, 6250], 8), sizeAt([3, 1], 512)], [[9680, 6250], [1210, 781], [1, 1]]);
  assert.deepEqual([[6000, 4000], [6000, 4001], [9680, 6250]].map((size) => [1, 2, 4].map((n) => sizeGiven(size, n))), [[true, true, true], [false, true, true], [false, true, true]]);
  // 收得下的最大一张，粗一档总给得出：页面不会一份都没有。
  assert.ok(sizeGiven([8192, 7446], 2) && sizeGiven([16_384, 3723], 2));
});
