// 图片的一处写成地址，随机考：写出去读得回同一处；没碰它的改动走过去再走回来，地址一字不差；层删了只答没了，恢复了认回同一处；手画的圈不拿外框冒充。
// 另两条：跟一步只在指着的那一层删掉时换位置；从任一旧版的地址走到现在，和批注账上跟着的一样（真的版本记录）。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { imagePlaces } from '../plugin/lib/formats/image-places.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { bring, isWhole, linesOf, readAt, walk } from '../plugin/lib/place.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { world } from './support/image-world.mjs';
import { madeHistory } from './support/place-history.mjs';
import { random } from './support/random.mjs';
import { apply, matrixOf } from '../plugin/lib/image/doc.mjs';
import { oneLine } from '../plugin/lib/text.mjs';

const FROM = Number(process.env.PLACE_FROM ?? 1);
const ROUNDS = Number(process.env.PLACE_ROUNDS ?? 60);
const seeds = Array.from({ length: ROUNDS }, (_, n) => FROM + n);
const THREAD = 't-b0d84b5315e1';
const FILE = '山 顶#2@3.jpg';
const PX = 'a'.repeat(64);

const src = (documents) => documents.get('canvas').src.slice(0, 16);
const layersIn = (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7));
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const boxed = (documents, [x, y, w, h]) => ({ layer: 'photo', p: [x + w, y], at: [x + w, y], src: src(documents), area: { type: 'polygon', points: rect(x, y, w, h) } });
/** 几层、照片上的几点、圈的几块，和一张图来回改几步。 */
function picture(seed) {
  const one = world(seed, { cells: true, holes: true });
  for (let n = 0; n < 6; n += 1) one.step();
  return one;
}
function boxOf(r, { w, h }) {
  const [x, y] = [r.int(w), r.int(h)];
  return [x, y, 1 + r.int(w - x), 1 + r.int(h - y)];
}
/** 写得成一行的随便一处。 */
function plainPlace(r, documents) {
  const canvas = documents.get('canvas');
  if (r.int(12) === 0) return { whole: true, src: src(documents) };
  if (r.int(3) === 0) return boxed(documents, boxOf(r, canvas));
  const layer = r.pick(layersIn(documents));
  if (r.int(3) === 0) return { layer, src: src(documents) };
  const p = layer === 'photo' ? [r.int(canvas.w + 1), r.int(canvas.h + 1)] : [r.int(300) - 60, r.int(300) - 60];
  return imagePlaces.readPlace([{ path: ['layers', layer], blocks: [p.join(',')] }], documents).location;
}
/** 写不尽的：手画的、按像素的、说的是圈外面的。 */
function roundPlace(r, documents) {
  const canvas = documents.get('canvas'), [x, y, w, h] = boxOf(r, canvas);
  const area = r.pick([
    () => ({ type: 'polygon', points: Array.from({ length: 5 + r.int(6) }, () => [r.int(canvas.w + 40) - 20, r.int(canvas.h + 40) - 20]) }),
    () => ({ type: 'polygon', points: [[x, y], [x + w, y + h], [x + w, y], [x, y + h]] }), // 四个角都在，连起来是个叉
    () => ({ type: 'pixels', px: PX, box: [x - 4, y, w + 8, h] }),
    () => ({ type: 'polygon', points: rect(x, y, w, h), invert: true }),
  ])();
  return { layer: 'photo', p: [x + w, y], at: [x + w, y], src: src(documents), area };
}
const lines = (location, v, documents, more) => linesOf(imagePlaces, { id: THREAD, location }, { file: FILE, v, documents, ...more });
const read = (line, documents) => imagePlaces.readPlace([readAt(line, [FILE])], documents).location;

test('「我在改这儿」的框归谁：指着一层归那一层；指着里面一点、照片上一块的，框就是那一处，不归整层', () => {
  const { documents } = picture(1);
  const [layer] = layersIn(documents).filter((id) => id !== 'photo');
  const ids = (at) => imagePlaces.working.ids(imagePlaces.readPlace([readAt(at, ['a.png'])], documents));
  for (const at of [layer, `a.png@3#layers/${layer}`]) assert.deepEqual(ids(at), [layer], at);
  for (const at of ['photo', 'a.png@3#layers/photo']) assert.deepEqual(ids(at), ['photo'], at);
  for (const at of [`a.png@3#layers/${layer}[3,4]`, 'a.png@3#layers/photo[3,4]', 'a.png@3#layers/photo[3,4,5,6]', [3, 4, 5, 6]]) assert.deepEqual(ids(at), [], String(at));
});

test('② 去了回得来：随机一处写成地址，读回一字不差，再写也一字不差；照位置自己记着的写，指的也是它', () => {
  const kinds = new Set();
  for (const seed of seeds) {
    const { r, documents } = picture(seed);
    for (let n = 0; n < 12; n += 1) {
      const location = plainPlace(r, documents), why = `种子 ${seed}：${JSON.stringify(location)}`;
      const [one, ...more] = lines(location, 3, documents);
      assert.ok(more.length === 0 && !one.gone && !one.sure && one.at && !one.at.startsWith(THREAD), why);
      assert.deepEqual(read(one.at, documents), location, `${why}\n${one.at}`);
      assert.deepEqual(lines(read(one.at, documents), 3, documents), [one], why);
      assert.deepEqual(read(lines(location, 3)[0].at, documents), location, why);
      kinds.add(location.whole ? '整张' : location.area ? '一块' : location.p ? '一点' : '一层');
    }
  }
  assert.ok(ROUNDS < 10 || kinds.size === 4);
});

test('手画的圈、按像素圈的、圈外面的：不给地址，只给外框，说清只是外框；已经留了话的指回批注里那一处', () => {
  for (const seed of seeds) {
    const { r, documents } = picture(seed + 10_000), canvas = documents.get('canvas');
    for (let n = 0; n < 8; n += 1) {
      const location = roundPlace(r, documents), why = `种子 ${seed}：${JSON.stringify(location)}`;
      const told = imagePlaces.tell(location, documents);
      assert.equal(told.path, undefined, why);
      assert.equal(lines(location, 3, documents)[0].at, `${THREAD}:1`, why);
      const [{ at, note }] = linesOf(imagePlaces, { location }, { file: FILE, v: 3, documents });
      assert.match(note, /只是(?:那一圈的)?外框/, why);
      const { area } = read(at, documents); // 外框本身要读得回，而且不出图
      if (area) assert.ok(area.points.every(([x, y]) => x >= 0 && y >= 0 && x <= canvas.w && y <= canvas.h), why);
      assert.equal(note.includes('以外的地方'), location.area.invert === true, why);
    }
  }
});

test('四个角从哪一个数起、往哪边数都是同一块；写偏了、写错了的说清哪里不对', () => {
  const documents = new Map([
    ['canvas', { v: 1, w: 200, h: 100, src: PX, kind: 'png', space: 'srgb' }],
    ['layers/photo', { kind: 'photo', name: '照片', px: PX }],
    ['layers/title', { kind: 'text', name: '标题', at: [20, 30], text: { t: '山顶\n日出' } }],
    ['layers/tone', { kind: 'adjust', name: '', hidden: true }],
  ]);
  const at = (location, more) => linesOf(imagePlaces, { location }, { file: 'a.png', v: 3, documents, ...more })[0];
  for (let from = 0; from < 4; from += 1) {
    const turned = [...rect(10, 20, 30, 40).slice(from), ...rect(10, 20, 30, 40).slice(0, from)];
    for (const points of [turned, turned.toReversed()]) assert.deepEqual(at({ layer: 'photo', p: [40, 20], src: src(documents), area: { points } }), { at: 'a.png@3#layers/photo[10,20,30,40]' });
  }
  assert.deepEqual(at({ layer: 'title', src: src(documents) }), { at: 'a.png@3#layers/title「标题」', note: '写着「山顶 日出」' });
  assert.deepEqual(at({ layer: 'title', p: [5, -5], src: src(documents) }), { at: 'a.png@3#layers/title[5,-5]', note: '「标题」上的一点，画布 [25, 25]；写着「山顶 日出」' });
  assert.deepEqual(at({ layer: 'tone' }), { at: 'a.png@3#layers/tone', note: '这一层现在藏着' });
  // 照片整张换过：照片上的一点、一块说不准指的还是不是那儿，不把旧坐标抄成新照片上的地址；整一层、别的层上的点照认。
  const swapped = 'f'.repeat(16), unsure = { note: '说不准；图后来在外面换过，位置照的是以前那张', sure: 'guess' };
  assert.deepEqual(at({ layer: 'photo', p: [5, 6], src: swapped }), unsure);
  assert.deepEqual(at({ layer: 'photo', p: [40, 20], src: swapped, area: { points: rect(10, 20, 30, 40) } }), unsure);
  assert.equal(linesOf(imagePlaces, { id: THREAD, location: { layer: 'photo', p: [5, 6], src: swapped } }, { file: 'a.png', v: 3, documents })[0].at, `${THREAD}:1`);
  assert.equal(at({ layer: 'photo', src: swapped }).at, 'a.png@3#layers/photo「照片」');
  assert.equal(at({ layer: 'title', p: [5, -5], src: swapped }).at, 'a.png@3#layers/title[5,-5]');
  assert.deepEqual(at({ layer: 'photo', p: [500, 6], src: src(documents) }), { at: 'a.png@3#layers/photo', note: '点的是 [500, 6]，在现在这张图外面' });
  assert.deepEqual(at({ layer: 'photo', p: [500, 6], src: src(documents), area: { points: rect(300, 0, 20, 20) } }), { at: 'a.png@3#layers/photo', note: '圈的一块，[300, 0, 20, 20] 只是外框' });
  assert.deepEqual(at({ layer: 'photo', p: [5, 6], src: src(documents), area: { type: '以后的' } }), { at: 'a.png@3#layers/photo', note: '圈的一块，认不出是什么形状' });
  assert.deepEqual(at({ layer: 'no', at: [7, 8] }), { note: '原来在画布 [7, 8]', gone: true });

  const asks = (one) => () => imagePlaces.readPlace([readAt(one, ['a.png'])], documents);
  for (const [one, code, message] of [
    ['a.png@3#layers/title「题标」', 'invalid', '对不上：写的是「题标」，第 3 版那一层叫「标题」'],
    ['a.png@3#layers/no', 'not_found', '第 3 版里没有 layers/no'],
    ['a.png#frame', 'not_found', '现在这一版里没有 frame'],
    ['a.png@3#layers/photo[201,5]', 'invalid', '[201,5] 在图外面：照片是 200×100'],
    ['a.png@3#layers/photo[300,5,9,9]', 'invalid', 'area 全在图外面：画布是 200×100'],
    ['a.png@3#layers/title[1,2,3,4]', 'invalid', /^一块只圈在照片上/],
    ['a.png@3#layers/title[1:2]', 'invalid', /^方括号里写/],
    ['a.png@3#layers/photo[1,2]「照片」', 'invalid', '一层上的一点、一块不带原话'],
    ['a.png@3#[1,2]', 'invalid', /^整张图不带方括号和原话/],
    ['没有', 'not_found', /^没有这一层：没有/],
  ]) assert.throws(asks(one), { code, message }, one);
  assert.throws(asks([1, 2, 0, 4]), { code: 'invalid' });
});

test('几层一起说锚在头一层上；点、块、整张一次只能一个；已经认得的一处位置原样还回来', () => {
  for (const seed of seeds) {
    const { r, documents } = picture(seed + 20_000), ids = layersIn(documents);
    const asked = [...new Set(Array.from({ length: 1 + r.int(3) }, () => r.pick(ids)))];
    const spot = imagePlaces.readPlace(asked.map((short) => ({ short })), documents);
    const name = oneLine(documents.get(`layers/${asked[0]}`).name ?? '', 60);
    assert.deepEqual(spot, { anchor: '', label: `${name}${asked.length > 1 ? ` 等 ${asked.length} 层` : ''}`, location: { layer: asked[0], src: src(documents) } });
    assert.deepEqual(imagePlaces.readPlace(asked.map((id) => readAt(`${FILE.replace(/[ #]/g, (c) => (c === ' ' ? '%20' : '%23'))}@1#layers/${id}`, [FILE])), documents), spot);
    const [x, y, w, h] = boxOf(r, documents.get('canvas'));
    assert.deepEqual(imagePlaces.readPlace([{ short: [x, y, w, h] }], documents), { anchor: '', label: '圈的一块', location: boxed(documents, [x, y, w, h]) });
    for (const location of [plainPlace(r, documents), roundPlace(r, documents)]) assert.equal(imagePlaces.readPlace([{ location }], documents).location, location);
    assert.throws(() => imagePlaces.readPlace([{ short: ids[0] }, { short: [x, y, w, h] }], documents), { code: 'invalid' });
    assert.throws(() => imagePlaces.readPlace([{ short: ids[0] }, { path: [], blocks: [] }], documents), { code: 'invalid' });
  }
});

test('③ 没碰的不动、④ 删了不乱挂：别处随便改，走过去走回来一字不差；层删了只答没了，恢复了还是它', async () => {
  let [still, gone] = [0, 0];
  for (const seed of seeds) {
    const { r, documents, step } = picture(seed + 30_000);
    const states = [new Map(documents)], first = states[0];
    const location = plainPlace(r, first);
    for (let n = 0; n < 12; n += 1) {
      step();
      states.push(new Map(documents));
    }
    states.push(first);
    const past = madeHistory(states), why = `种子 ${seed}：${JSON.stringify(location)}`;
    const [was] = lines(location, 1, first);
    let here = location;
    for (let v = 2; v <= past.head; v += 1) {
      const now = states[v - 1], path = location.layer && `layers/${location.layer}`;
      const { location: next, touched, ...rest } = await walk(imagePlaces, here, { from: v - 1, to: v, history: past });
      assert.deepEqual(rest, {}, why);
      assert.equal(touched.length > 0, path !== undefined && !isDeepStrictEqual(states[v - 2].get(path), now.get(path)), `${why} 第 ${v} 版`);
      const [told] = lines(next, v, now, { first: [was.at] });
      if (path && !now.has(path)) {
        assert.deepEqual([told.gone, told.at], [true, was.at], `${why} 第 ${v} 版`);
        gone += 1;
      } else {
        // 改了名字的换新名字，编号和坐标一个不变。
        assert.equal(told.at.replace(/「[^]*$/, ''), was.at.replace('@1', `@${v}`).replace(/「[^]*$/, ''), `${why} 第 ${v} 版`);
        still += 1;
      }
      here = next;
    }
    assert.deepEqual(lines(here, 1, first)[0], was, why);
    const there = await walk(imagePlaces, location, { from: 1, to: past.head - 1, history: past });
    const back = await walk(imagePlaces, there.location, { from: past.head - 1, to: 1, history: past });
    assert.deepEqual(lines(back.location, 1, first)[0], was, why);
  }
  assert.ok(ROUNDS < 40 || (still > ROUNDS * 4 && gone > ROUNDS / 4), `${still} ${gone}`);
});

test('跟一步：只有指着的那一层删掉时换一次「最后在画布哪里」；在哪份文档里说得对；不知道改之前的不算碰到', () => {
  let moved = 0;
  for (const seed of seeds) {
    const { r, documents, step } = picture(seed + 40_000);
    let held = Array.from({ length: 6 }, () => (r.int(3) ? plainPlace(r, documents) : roundPlace(r, documents)));
    for (let n = 0; n < 12; n += 1) {
      const before = new Map(documents);
      step();
      const changed = [...new Set([...before.keys(), ...documents.keys()])].filter((path) => !isDeepStrictEqual(before.get(path), documents.get(path))).map((path) => ({ path, before: before.get(path) ?? null, after: documents.get(path) ?? null }));
      held = held.map((location) => {
        const why = `种子 ${seed}：${JSON.stringify([location, changed])}`;
        const docs = location.layer ? [`layers/${location.layer}`] : [];
        const told = imagePlaces.tell(location);
        assert.deepEqual([told.docs, isWhole(told)], [docs, docs.length === 0], why);
        let next = location;
        for (const change of changed) {
          const got = imagePlaces.follow(next, change);
          // 那一层删掉的时候记下它最后在画布哪里；别的时候一个字不换。
          const gone = docs.includes(change.path) && change.before && change.after === null && next.p && ['text', 'picture'].includes(change.before.kind);
          const at = gone ? apply(matrixOf(change.before), next.p).map(Math.round) : next.at;
          const stays = isDeepStrictEqual(at, next.at);
          assert.deepEqual(got.location, stays ? next : { ...next, at }, why);
          assert.equal(got.location === next, stays, why);
          assert.ok(stays || told.moves, `${why}：换了它，却说不会换`);
          if (!stays) moved += 1;
          assert.equal(got.touched, docs.includes(change.path), why);
          const blind = imagePlaces.follow(next, { path: change.path, after: change.after });
          assert.deepEqual([blind.location === next, blind.touched, Boolean(blind.missed)], [true, false, docs.includes(change.path) && change.after === null], why);
          next = got.location;
        }
        assert.equal(Boolean(imagePlaces.tell(next, documents).gone), docs.length > 0 && !documents.has(docs[0]), why);
        return next;
      });
    }
  }
  assert.ok(ROUNDS < 40 || moved > 0, '一次也没换过位置');
});

test('两条路一个答案：真的版本记录里，任一旧版的地址走到现在，和批注账上跟着的一样', async (t) => {
  const PNG = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Uint8Array.from({ length: 60 * 40 * 4 }, (_, i) => (i * 37) % 251) }, random(1));
  const text = (name, at, words, ord = '5') => ({ kind: 'text', name, by: 'person', place: { in: null, ord }, at, text: { t: words, size: 12, weight: 500, color: '#112233', align: 'left', line: 1.2 } });
  for (const seed of seeds.slice(0, Math.ceil(ROUNDS / 10))) {
    const r = random(seed + 50_000);
    const env = await imageEnv(t, { 'a.png': PNG });
    await env.open();
    const write = (...writes) => env.buffer.write(env.id, writes, { actor: 'person', session: 's1' });
    await write({ op: 'set', path: 'layers/one', data: text('甲', [5, 6], '一') }, { op: 'set', path: 'layers/two', data: text('乙', [9, 9], '二', '7') });
    const { comments, buffer } = env;
    const now = () => env.documents();
    const spots = [{ layer: 'one', p: [3, -2] }, { layer: 'two' }, { layer: 'photo', p: [7, 8] }].map((one) => ({ ...one, ...(one.p ? { at: one.p } : {}), src: 'x' }));
    const { src: base } = (await now()).get('canvas');
    const ids = [];
    for (const spot of spots) ids.push((await comments.create(env.id, { anchor: '', label: '一处', text: '看看', location: { ...spot, src: base.slice(0, 16) } })).id);
    const ledger = async (id) => (await comments.thread(env.id, id)).location;
    const old = [];
    for (let n = 0; n < 8; n += 1) {
      const { version } = await buffer.snapshot(env.id), documents = await now();
      for (const id of ids) {
        const [{ at, gone }] = lines(await ledger(id), version, documents);
        if (!gone) old.push([id, version, at]);
      }
      const name = r.pick(['one', 'two']), path = `layers/${name}`, data = documents.get(path);
      if (!data) await write({ op: 'set', path, data: text('又来', [r.int(40), r.int(30)], '回来了', name === 'one' ? '5' : '7') });
      else if (r.int(3) === 0) await write({ op: 'delete', path });
      else await write({ op: 'set', path, data: { ...data, at: [r.int(40), r.int(30)], name: `改名 ${n}` } });
    }
    const history = await placeHistory(env.state, env.id), documents = await now();
    for (const [id, v, line] of old) {
      const got = await bring(imagePlaces, readAt(line, [FILE]), { file: FILE, history });
      const [one] = lines(got.location, history.head, documents), [right] = lines(await ledger(id), history.head, documents);
      assert.deepEqual(one, right, `种子 ${seed}：第 ${v} 版的 ${line}`);
    }
    await buffer.flush(env.id); // 关之前先画完：关的时候只等一小会儿
  }
});
