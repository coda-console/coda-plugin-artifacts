// 由模块填的几样（plugin/lib/image/fill.mjs）：by、place、of、about 里的 was 和 saw。写了也不认，不给也收得下。
import assert from 'node:assert/strict';
import test from 'node:test';
import { layersOf, matrixOf, problemOf, sawOf } from '../plugin/lib/image/doc.mjs';
import * as real from '../plugin/lib/image/fill.mjs';
import { another, randomAdjust, reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const KEY = 'a'.repeat(64), PX = 'b'.repeat(64);
const TEXT = { t: '标题', size: 40, weight: 500, color: '#112233', align: 'left', line: 1.2 };
const base = () => new Map([
  ['canvas', { v: 1, w: 400, h: 300, src: KEY, kind: 'png', space: 'srgb' }],
  ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: KEY }],
  ['layers/title', { kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '5' }, at: [20, 30], text: TEXT }],
]);
const POINTS = [[0, 0], [50, 0], [50, 50]];
const area = (more) => ({ type: 'polygon', points: POINTS, feather: 4, ...more });
const adjust = (more) => ({ kind: 'adjust', name: '圈', adjust: { type: 'invert' }, ...more });
/** 照缓冲层的次序走：先一份一份查，再照整批写完的样子填。 */
function write(before, writes, { filled, problemOfWritten } = real) {
  const after = new Map(before);
  for (const [path, data] of writes) {
    const wrong = data && problemOfWritten(path, data, after.get(path) ?? null);
    if (wrong) throw Object.assign(new Error(`${path}：${wrong}`), { code: 'invalid' });
    data ? after.set(path, data) : after.delete(path);
  }
  for (const [path, data] of filled(after, writes.map(([path]) => path), before, 'agent')) after.set(path, data);
  return after;
}

test('新的一层：不给的都填上；写了 by、was、saw 也不认', () => {
  const after = write(base(), [
    ['layers/a', { kind: 'text', name: 'a', by: 'person', at: [0, 0], text: TEXT }],
    ['layers/b', { kind: 'picture', name: 'b', px: PX, of: [10, 20], at: [0, 0], size: [5, 10] }],
    ['layers/c', adjust({ area: area() })],
    ['layers/d', adjust({ area: area({ about: [{ layer: 'title', was: [9, 9, 9, 9, 9, 9], saw: { px: PX } }] }) })],
  ]);
  for (const path of ['layers/a', 'layers/b', 'layers/c', 'layers/d']) {
    assert.equal(problemOf(path, after.get(path)), undefined);
    assert.equal(after.get(path).by, 'agent');
  }
  assert.deepEqual(layersOf(after).map(({ id }) => id), ['photo', 'title', 'a', 'b', 'c', 'd']);
  assert.deepEqual(after.get('layers/c').area.about, [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: KEY } }]);
  assert.deepEqual(after.get('layers/d').area.about, [{ layer: 'title', was: [1, 0, 0, 1, 20, 30], saw: { text: TEXT } }]);
});

test('改已有的层：谁加的、先后、原料多大照旧；圈的照这一批写完的样子记', () => {
  const before = write(base(), [['layers/c', adjust({ area: area({ about: [{ layer: 'title' }] }) })], ['layers/b', { kind: 'picture', name: 'b', px: PX, of: [10, 20], at: [0, 0], size: [5, 10] }]]);
  const was = before.get('layers/c'), title = { ...before.get('layers/title'), at: [70, 80] };
  // 只改羽化：圈的那一刻不变。
  assert.deepEqual(write(before, [['layers/title', title], ['layers/c', { ...was, area: { ...was.area, feather: 9 } }]]).get('layers/c').area.about, was.area.about);
  // 换了点：重记，照挪完的标题。账上那一刻一字不差带回来的除外，点说的还是那一刻（image-area-about.test.mjs）。
  const points = [[1, 1], [50, 0], [50, 50]], about = [{ layer: 'title' }];
  assert.deepEqual(write(before, [['layers/title', title], ['layers/c', { ...was, area: { ...was.area, points, about } }]]).get('layers/c').area.about[0].was, [1, 0, 0, 1, 70, 80]);
  assert.deepEqual(write(before, [['layers/title', title], ['layers/c', { ...was, area: { ...was.area, points } }]]).get('layers/c').area.about, was.area.about);
  // 点没变、was 是自己写的：不认，照现在的重记不了旧的，就照原来那一刻。
  assert.deepEqual(write(before, [['layers/c', { ...was, area: { ...was.area, about: [{ layer: 'title', was: [2, 0, 0, 2, 0, 0], saw: { px: PX } }] } }]]).get('layers/c').area.about, was.area.about);
  const picture = before.get('layers/b'), again = write(before, [['layers/b', { ...picture, of: [999, 1], by: 'person', name: '换名' }], ['layers/title', { ...title, by: 'agent' }]]);
  assert.deepEqual([again.get('layers/b').of, again.get('layers/b').by, again.get('layers/title').by], [[10, 20], 'agent', 'person']);
  const { place, ...bare } = picture;
  assert.deepEqual(write(before, [['layers/b', bare]]).get('layers/b').place, place);
});

test('填不了的说清楚：圈的层不在、圈调色层、换种类、形状不对', () => {
  const before = write(base(), [['layers/c', adjust({ area: area() })]]);
  const no = (writes, pattern) => assert.throws(() => write(before, writes), (error) => error.code === 'invalid' && pattern.test(error.message), String(pattern));
  no([['layers/d', adjust({ area: area({ about: [{ layer: 'gone' }] }) })]], /不在：gone/);
  no([['layers/d', adjust({ area: area({ about: [{ layer: 'c' }] }) })]], /调色/);
  no([['layers/title', null], ['layers/d', adjust({ area: area({ about: [{ layer: 'title' }] }) })]], /不在：title/);
  no([['layers/c', { kind: 'text', name: 'c', at: [0, 0], text: TEXT }]], /已经是调色了/);
  no([['layers/d', adjust({ area: area({ about: 'title' }) })]], /圈的是哪几层/);
  no([['layers/d', adjust({ area: { type: 'polygon', feather: 0 } })]], /缺 points/);
  no([['layers/d', { ...adjust(), of: [1, 1] }]], /不认识的一项：of/);
  no([['layers/d', 7]], /应为一个对象/);
});

/** 随便一张图，抹掉由模块填的几样、或者乱写，整批交进去：收得下，填的和自己算的一样。 */
function round(seed, using) {
  const r = random(seed), { documents, step } = world(seed);
  for (let i = 0; i < 12; i++) step();
  const before = new Map([...documents].filter(([path]) => /^(canvas|layers\/photo)$/.test(path) || r.int(2)));
  const writes = [...documents].filter(([path]) => /^layers\/(?!photo)/.test(path)).map(([path, data]) => {
    const { by, place, ...rest } = structuredClone(data), old = before.get(path);
    if (r.int(2)) rest.by = 'person';
    const keeps = old || r.int(3) === 0;
    if (r.int(2) && keeps) rest.place = place;
    if (rest.kind === 'adjust' && r.int(3) === 0) rest.adjust = randomAdjust(r);
    if (rest.area) {
      rest.area.about = rest.area.about.filter(({ layer }) => documents.has(`layers/${layer}`)).map(({ layer }) => ({ layer, ...(r.int(2) ? { was: [3, 0, 0, 3, 0, 0], saw: { px: PX } } : {}) }));
      if (rest.area.about.length === 0) delete rest.area.about;
      if (r.int(2)) rest.area.points[0] = [r.int(300), r.int(300)];
    }
    return [path, rest];
  });
  const after = write(before, writes, using);
  for (const [path, data] of writes) {
    const now = after.get(path), old = before.get(path), said = `第 ${seed} 回 ${path}`;
    assert.equal(problemOf(path, now), undefined, said);
    assert.equal(now.by, old?.by ?? 'agent', said);
    if (data.place ?? old?.place) assert.deepEqual(now.place, data.place ?? old.place, said);
    if (!now.area) continue;
    const same = old && JSON.stringify(old.area.points) === JSON.stringify(now.area.points) && JSON.stringify(old.area.about.map((one) => one.layer)) === JSON.stringify((data.area.about ?? [{ layer: 'photo' }]).map((one) => one.layer)) && (data.area.about ?? []).every((one) => one.was);
    if (same && data.area.about) assert.deepEqual(now.area.about, old.area.about, said);
    else for (const { layer, was, saw } of now.area.about) assert.deepEqual([was, saw], [matrixOf(after.get(`layers/${layer}`)), sawOf(after.get(`layers/${layer}`))], said);
  }
  // 没给先后的，照写的先后放在原来那些的上面。
  const loose = writes.filter(([path, data]) => !data.place && !before.has(path)).map(([path]) => path.slice(7)), order = layersOf(after).map(({ id }) => id);
  assert.deepEqual(order.slice(order.length - loose.length), loose, `第 ${seed} 回的先后`);
}

test('随机：抹掉、乱写由模块填的几样，填出来都对', () => {
  for (let seed = 1; seed <= 300; seed++) round(seed);
});

test('故意写坏的几种，随机那条都红', async () => {
  const broken = {
    '认了自己写的 by': [['by: was?.by ?? by', 'by: documents.get(path).by ?? was?.by ?? by']],
    '都放在同一个先后': [['next.set(one, { ...next.get(one), place });', "next.set(one, { ...next.get(one), place: { in: null, ord: '9' } });"]],
  };
  const inDoc = {
    '照写之前的样子记圈': [['    const it = documents.get(`layers/${layer}`);\n    if (!it) return `圈的那一层不在', '    const it = documents.get(`layers/${layer}`) && { ...documents.get(`layers/${layer}`), at: [0, 0] };\n    if (!it) return `圈的那一层不在']],
    '点换了也不重记': [['same && sameRing(area, old) && ', 'same && ']],
  };
  for (const [name, changes] of [...Object.entries(broken), ...Object.entries(inDoc)]) {
    const using = name in broken ? await another('fill.mjs', changes) : await another('fill.mjs', [], { './doc.mjs': (await another('doc.mjs', changes)).url });
    await reddens(async () => { for (let seed = 1; seed <= 300; seed++) round(seed, using); }, name);
  }
});
