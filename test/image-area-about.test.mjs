// 圈的一块写进来时怎么收：两种圈收不收（doc.mjs）、圈着谁和那一刻怎么记（doc.mjs 的 aboutOf、circled，fill.mjs），旧版插件怎么看它。
import assert from 'node:assert/strict';
import test from 'node:test';
import { ahead } from '../plugin/view/host/capabilities/layers.mjs';
import { act } from '../plugin/lib/image/acts.mjs';
import * as real from '../plugin/lib/image/doc.mjs';
import { filled, problemOfWritten } from '../plugin/lib/image/fill.mjs';
import { newer } from '../plugin/lib/image/head.mjs';
import { heldBy } from '../plugin/lib/image/items.mjs';
import { boxesFor } from '../plugin/lib/image/serve.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { aim, boxOf, equal, known, problemOf } = real;
const KEY = 'a'.repeat(64), [ONE, TWO] = ['b'.repeat(64), 'c'.repeat(64)], STILL = [1, 0, 0, 1, 0, 0];
const ON_PHOTO = [{ layer: 'photo', was: STILL, saw: { px: KEY } }];
const POINTS = [[10, 10], [90, 10], [90, 80]];
const polygon = (more) => ({ type: 'polygon', points: POINTS, feather: 4, about: ON_PHOTO, ...more });
const cells = (more) => ({ type: 'pixels', px: ONE, of: [30, 20], box: [-10, 20, 60, 40], feather: 4, about: ON_PHOTO, ...more });
const layer = (more, ord = '5') => ({ kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord }, adjust: { type: 'invert' }, ...more });
const TEXT = { t: '标题', size: 40, weight: 500, color: '#112233', align: 'left', line: 1.2 };
const docs = (more = {}) => new Map([
  ['canvas', { v: 1, w: 400, h: 300, src: KEY, kind: 'png', space: 'srgb' }],
  ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: KEY }],
  ['layers/title', { kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '3' }, at: [20, 30], text: TEXT }],
  ['layers/logo', { kind: 'picture', name: '标志', by: 'person', place: { in: null, ord: '4' }, px: TWO, of: [40, 20], at: [100, 100], size: [80, 40] }],
  ...Object.entries(more).map(([id, data]) => [`layers/${id}`, data]),
]);
const says = (area, pattern) => {
  const wrong = problemOf('layers/spot', layer({ area }));
  if (pattern === undefined) assert.equal(wrong, undefined, JSON.stringify(area));
  else assert.match(wrong ?? '收了', pattern, JSON.stringify(area));
};

test('两种圈都收，都能反过来；像素圈的框要除得尽、两个方向一样大、一边最多 4896 格', () => {
  for (const area of [polygon(), polygon({ invert: true }), cells(), cells({ invert: true }), cells({ of: [60, 40] }), cells({ of: [4896, 1], box: [0, 0, 4896, 1] })]) says(area);
  says(polygon({ invert: false }), /area invert 只在是 true 时才写/);
  for (const box of [[-10, 20, 61, 40], [-10, 20, 60, 60], [-10, 20, 15, 10]]) says(cells({ box }), /同一个整数倍/);
  for (const box of [[-9, 20, 60, 40], [-10, 21, 60, 40]]) says(cells({ box }), /一格（2 个点）的整数倍/);
  for (const box of [[-10, 20, 0, 40], [-10, 20, 60], [0.5, 20, 60, 40], [199_990, 20, 60, 40], '框']) says(cells({ box }), /box 应为/);
  for (const of of [[4897, 1], [0, 1], [30.5, 20]]) says(cells({ of }), /of 应为 1～4896/);
  says(cells({ px: '蒙版' }), /px 应为 64 位/);
  says({ ...cells(), points: POINTS }, /不认识的一项：points/);
  says({ ...polygon(), box: [0, 0, 10, 10] }, /不认识的一项：box/);
  for (const key of ['px', 'of', 'box', 'feather', 'about']) says(Object.fromEntries(Object.entries(cells()).filter(([one]) => one !== key)), new RegExp(`缺 ${key}`));
  says(cells({ type: 'mask' }), /polygon、pixels/);
});

test('照片能只露一块，圈的只能是自己；字明说不收，写和做都一样', () => {
  const all = docs(), photo = all.get('layers/photo'), on = [{ layer: 'title', was: STILL, saw: { text: TEXT } }];
  for (const area of [polygon(), cells({ invert: true })]) assert.equal(problemOf('layers/photo', { ...photo, area }), undefined);
  for (const about of [on, [...ON_PHOTO, ...on]]) assert.match(problemOf('layers/photo', { ...photo, area: polygon({ about }) }), /圈着照片自己才行/);
  const title = all.get('layers/title');
  assert.match(problemOf('layers/title', { ...title, area: polygon() }), /：字还不能只露一块/);
  assert.match(problemOfWritten('layers/title', { ...title, area: { type: 'polygon', points: POINTS, feather: 0 } }, title), /：字还不能只露一块/);
  for (const set of [{ area: polygon() }, { 'area.feather': 3 }, { 'area.invert': true }]) assert.throws(() => act({ do: 'set', layer: 'title', set }, all), /：字还不能只露一块/);
});

test('照片圈着自己：藏了、换了样子也不算停用，不算有别的层圈着它；反过来的占整张画布', () => {
  const all = docs(), photo = { ...all.get('layers/photo'), area: cells() };
  all.set('layers/photo', photo);
  assert.deepEqual(boxOf(all, 'photo'), [-10, 20, 60, 40]);
  assert.deepEqual(heldBy(all, 'layers/photo'), []);
  all.set('layers/photo', { ...photo, hidden: true, area: { ...photo.area, about: [{ ...ON_PHOTO[0], saw: { px: TWO } }] } });
  assert.deepEqual(aim(all, all.get('layers/photo'), 'photo'), { ok: true, map: STILL });
  assert.equal(aim(all, layer({ area: cells() }), 'spot').ok, false, '别的层圈着藏了的照片：照旧停用');
  assert.deepEqual(boxOf(docs({ spot: layer({ area: cells({ invert: true }) }) }), 'spot'), [0, 0, 400, 300]);
  const cropped = docs({ spot: layer({ area: cells({ invert: true }) }), away: layer({ area: cells() }) }).set('frame', { box: { at: [200, 100], size: [100, 100], tilt: 0 } });
  assert.deepEqual(boxesFor(cropped, new Map(['spot', 'away'].map((id) => [id, boxOf(cropped, id)]))), { spot: { box: [0, 0, 400, 300] }, away: { box: [-10, 20, 60, 40], out: 'all' } });
});

/* ---- 圈着谁、那一刻 ---- */

/** 助手写一份整的：先查，再照写完的样子填。 */
function written(before, data, { fill = filled, others = [] } = {}) {
  const after = new Map([...before, ...others, ['layers/spot', data]]);
  const wrong = problemOfWritten('layers/spot', data, before.get('layers/spot') ?? null);
  if (wrong) throw new Error(wrong);
  return fill(after, ['layers/spot'], before, 'agent').get('layers/spot').area;
}

/** 挪一挪、改一改，再换上一圈：和照规矩另写的一遍比。`doc`：doc.mjs 的哪一份。 */
function rounds(doc, fill, count) {
  const met = { 原样留着: 0, 留着那一刻: 0, 重记: 0, 几层的只带回一半: 0, 换了蒙版: 0, 换了框: 0, 换了种类: 0 };
  for (let seed = 1_057_001; seed < 1_057_001 + count; seed++) {
    const r = random(seed), all = docs(), who = r.pick([['photo'], ['title'], ['logo'], ['title', 'logo']]);
    const shape = () => r.pick([() => ({ type: 'polygon', points: [[r.int(9), 0], ...POINTS] }), () => ({ type: 'pixels', px: r.pick([ONE, TWO]), of: [30, 20], box: [r.int(3) * 2, 20, 60, 40] })])();
    const moment = (id) => ({ layer: id, was: doc.matrixOf(all.get(`layers/${id}`)), saw: doc.sawOf(all.get(`layers/${id}`)) });
    const old = { ...shape(), feather: 4, ...(r.int(2) ? { invert: true } : {}), about: who.map(moment) };
    all.set('layers/spot', layer({ area: old }));
    // 圈完以后，圈着的东西动过、换过字。
    for (const id of ['title', 'logo']) if (r.int(3)) all.set(`layers/${id}`, { ...all.get(`layers/${id}`), at: [r.int(300), r.int(200)], ...(id === 'title' && r.int(2) ? { text: { ...TEXT, t: '改过' } } : {}) });
    const next = r.int(3) ? shape() : Object.fromEntries(Object.entries(old).filter(([key]) => !['feather', 'invert', 'about'].includes(key)));
    const lies = [[2, 0, 0, 2, 0, 0], undefined], asked = r.int(5) ? who : r.pick([['photo'], ['logo'], ['logo', 'title']]), truly = r.int(3) > 0;
    const about = r.int(6) ? asked.map((id, i) => {
      const mine = old.about.find((one) => one.layer === id)?.was, was = mine && (truly || r.int(2)) ? mine : r.pick(lies);
      return { layer: id, ...(was ? { was } : {}), ...(r.int(4) ? { saw: { px: TWO } } : {}) };
    }) : undefined;
    const area = { ...next, feather: r.pick([4, 9]), ...(r.int(2) ? { invert: true } : {}), ...(about ? { about } : {}) }, why = `种子 ${seed}`;
    const got = written(all, layer({ area }), { fill }), named = about ?? [{ layer: 'photo' }], alike = equal(named.map((one) => one.layer), who);
    const { feather, invert, about: kept, ...form } = old, still = equal(form, next), back = named.map((one, i) => alike && equal(one.was, old.about[i].was));
    const want = alike && still && named.every((one) => one.was && one.saw) ? ['原样留着', old.about]
      : alike && back.every(Boolean) ? ['留着那一刻', who.map((id, i) => ({ ...moment(id), was: old.about[i].was }))] : ['重记', named.map((one) => moment(one.layer))];
    met[want[0]]++;
    if (alike && !still && back.some(Boolean) && !back.every(Boolean)) met.几层的只带回一半++;
    if (next.type !== old.type) met.换了种类++;
    else if (next.type === 'pixels' && next.px !== old.px) met.换了蒙版++;
    else if (next.type === 'pixels' && !equal(next.box, old.box)) met.换了框++;
    assert.deepEqual(got.about, want[1], `${why}：该${want[0]}`);
    assert.deepEqual([got.feather, got.invert], [area.feather, area.invert], why);
  }
  return met;
}

test('只改羽化、反过来的一个字不动；换了形状又把那一刻一字不差带回来的留着，什么样照现在的记；别的都重记', (t) => {
  const met = rounds(real, filled, 1500);
  t.diagnostic(JSON.stringify(met));
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 20), [], JSON.stringify(met));
});

test('多大写了不认：没换蒙版的照原来的', () => {
  const before = docs({ spot: layer({ area: cells() }) });
  assert.deepEqual(written(before, layer({ area: cells({ of: [1, 1], box: [0, 0, 60, 40] }) })).of, [30, 20]);
  const { of, ...bare } = cells();
  assert.deepEqual(written(before, layer({ area: bare })).of, [30, 20]);
});

test('人换一圈：圈着谁不换；带回那一刻的留着，没带的、不对的照现在；新圈的圈着照片；页面先画的和模块收下的一样', () => {
  const was = [1, 0, 0, 1, 20, 30], about = [{ layer: 'title', was, saw: { text: TEXT } }], all = docs({ spot: layer({ area: polygon({ about }) }), dial: layer({}) });
  all.set('layers/title', { ...all.get('layers/title'), at: [70, 80] });
  const now = [{ layer: 'title', was: [1, 0, 0, 1, 70, 80], saw: { text: TEXT } }];
  const both = (action) => {
    const got = act(action, all), path = `layers/${action.layer}`;
    assert.deepEqual(ahead(action, all, real)[path], got.get(path), JSON.stringify(action));
    return got.get(path);
  };
  const set = (id, set) => both({ do: 'set', layer: id, set }).area;
  for (const [given, want] of [[about, about], [undefined, now], [[{ layer: 'title', was: STILL }], now], [ON_PHOTO, now], ['乱写', now]]) {
    const { about: _, ...bare } = cells();
    assert.deepEqual(set('spot', { area: { ...bare, ...(given ? { about: given } : {}) } }), { ...bare, about: want }, JSON.stringify(given));
  }
  assert.deepEqual(set('spot', { area: { ...polygon(), feather: 9, invert: true } }), { ...polygon({ about }), feather: 9, invert: true }, '形状没换：不管带没带');
  assert.deepEqual(set('spot', { 'area.feather': 7, 'area.invert': true }), polygon({ about, feather: 7, invert: true }));
  assert.deepEqual(set('spot', { 'area.invert': null }), polygon({ about }));
  assert.deepEqual(set('spot', { 'area.invert': false }), polygon({ about }));
  assert.equal(set('spot', { area: null }), undefined);
  assert.deepEqual(set('dial', { area: cells({ about: now }) }), cells(), '原来没有圈的：圈着照片');
  assert.deepEqual(set('photo', { area: cells({ about: undefined }) }), cells(), '照片只露一块');
  assert.deepEqual(both({ do: 'add', layer: 'fresh', data: { kind: 'adjust', name: '新', adjust: { type: 'invert' }, area: cells({ about: now }) } }).area, cells());
  for (const one of ['area.feather', 'area.invert']) assert.throws(() => act({ do: 'set', layer: 'dial', set: { [one]: 3 } }, all), /没有圈/);
  for (const action of [{ do: 'move', layer: 'photo', to: [1, 1] }, { do: 'remove', layer: 'photo' }]) assert.throws(() => act(action, all), /原图动不了/);
  assert.throws(() => act({ do: 'set', layer: 'photo', set: { opacity: 1 } }, all), /不收这一项：opacity/);
});

test('故意写坏的几份，圈着谁那条都得红', async () => {
  for (const [name, changes] of Object.entries({
    只比点: [['equal(outline(a), outline(b))', "equal(a.points, b.points)"]],
    换了框不算换: [['const outline = ({ feather, invert, about, of, ...shape })', 'const outline = ({ feather, invert, about, of, box, ...shape })']],
    换了蒙版不算换: [['const outline = ({ feather, invert, about, of, ...shape })', 'const outline = ({ feather, invert, about, of, px, ...shape })']],
    带回来的也重记: [['was: keep ? old.about[i].was : layer === own', 'was: layer === own']],
    写了什么都认: [['equal(was, old.about[i].was)', 'was']],
    带回一层就都留: [['const keep = same && asked.every', 'const keep = same && asked.some']],
    什么样也留旧的: [['saw: sawOf(it) });\n  }', 'saw: keep ? old.about[i].saw : sawOf(it) });\n  }']],
    换了圈着谁也留: [['equal(old.about.map(({ layer }) => layer), layers)', 'old.about.length === layers.length']],
  })) {
    const doc = await another('doc.mjs', changes), fill = await another('fill.mjs', [], { './doc.mjs': doc.url });
    await reddens(async () => rounds(doc, fill.filled, 1500), name);
  }
});

/* ---- 旧版插件 ---- */

test('还不认识这几种圈的旧版：记录里有一样就整份只能看，不会照没有的画了写回去', async () => {
  // 旧版的规矩：只有多边形，没有反过来，照片、小图身上没有圈。
  const old = await another('doc.mjs', [
    ["  }, { invert: onlyTrue }),\n  pixels: (value) => cells(value) ?? grid(value),\n", '  }),\n'],
    ['{ hidden: onlyTrue, area }', '{ hidden: onlyTrue }'],
    ['{ ...looks, area });\nconst layer', '{ ...looks });\nconst layer'],
  ]);
  const head = await another('head.mjs', [], { './doc.mjs': old.url }), photo = docs().get('layers/photo'), logo = docs().get('layers/logo');
  const line = (path, after) => [{ path, before: null, after }];
  assert.equal(head.newer(line('layers/spot', layer({ area: polygon() }))), false);
  for (const [path, data] of [['layers/spot', layer({ area: cells() })], ['layers/spot', layer({ area: polygon({ invert: true }) })], ['layers/photo', { ...photo, area: polygon() }], ['layers/logo', { ...logo, area: polygon() }]]) {
    assert.equal(head.newer(line(path, data)), true, JSON.stringify(data));
    assert.equal(newer(line(path, data)), false);
    assert.ok(known(path, data));
  }
});

test('0.3.7 会圈，只是不收小图带圈的：记录里有一张就整份只能看；没带圈的照旧能改', async () => {
  const old = await another('doc.mjs', [['{ ...looks, area });\nconst layer', '{ ...looks, area: NOT_YET });\nconst layer']]), head = await another('head.mjs', [], { './doc.mjs': old.url });
  const logo = docs().get('layers/logo'), line = (area) => [{ path: 'layers/logo', before: null, after: { ...logo, ...(area && { area }) } }];
  assert.deepEqual([undefined, polygon(), cells({ invert: true }), polygon({ about: [{ layer: 'logo', was: [80, 0, 0, 40, 100, 100], saw: { px: TWO } }] })].map((area) => [head.newer(line(area)), newer(line(area))]), [[false, false], [true, false], [true, false], [true, false]]);
});

test('0.3.7 小图最多画 2400 万点、一边 8192：记录里有一张画得更大的，在它那儿整份只能看', async () => {
  const old = await another('doc.mjs', [['drawnSide: 16_384, drawn: 61_000_000', 'drawnSide: 8192, drawn: 24_000_000']]), head = await another('head.mjs', [], { './doc.mjs': old.url });
  const logo = docs().get('layers/logo'), line = (size) => [{ path: 'layers/logo', before: null, after: { ...logo, size } }];
  assert.deepEqual([[6000, 4000], [8192, 2000], [8193, 10], [6000, 4001], [16_384, 3000]].map((size) => [head.newer(line(size)), newer(line(size))]), [[false, false], [false, false], [true, false], [true, false], [true, false]]);
});
