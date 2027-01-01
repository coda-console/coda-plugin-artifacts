// 公共时间线的一处：地址怎么写怎么读、跟一步、页面上圈到的和亮出来的。用两条轨的假格式，连着真的一行地址（lib/place.mjs）走。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { linesOf, readAt, walk } from '../plugin/lib/place.mjs';
import { pair } from '../plugin/lib/timeline/pair.mjs';
import { hearing, placesFor, resolve, reveal } from '../plugin/lib/timeline/places.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';

const FILE = '夜 航.dawproject', DRUM = '鼓+/%.「a', KEYS = '琴';
const song = (more = {}) => ({
  src: '甲', unit: 'b', length: 40, tempo: [[0, 120, 'hold']], tracks: [{ key: DRUM, name: '鼓', up: '组' }, { key: KEYS, name: '琴' }, { key: '组', name: '节奏组' }],
  clips: [{ key: `${DRUM}-0`, track: DRUM, at: [0, 30], media: 'm', in: 0, out: 15 }, { key: '圈', track: KEYS, at: [4, 20], media: 'm', in: 1, out: 5, loop: [0, 3] }],
  ...more,
});
const docs = (t, edits = [], tracks = {}) => new Map([['timeline', { src: t.src, t }], ...t.tracks.map(({ key }) => [`tracks/${key}`, tracks[key] ?? {}]), ...edits.map((edit) => [`edits/${edit.id}`, edit])]);
const format = (more = {}) => ({ labels: { file: '工程' }, ...placesFor({ index: (documents) => documents.get('timeline').t, evidence: () => [], names: { whole: '整首', clip: (key) => `片段 ${key}` }, ...more }) });
const places = format();
const read = (inside, documents, one = places) => one.readPlace([readAt(`${FILE}@3${inside}`, [FILE])], documents);
const lines = (location, documents, id, one = places) => linesOf(one, { location, ...(id ? { id } : {}) }, { file: FILE, v: 3, documents });
const step = (before, after) => ({ path: 'timeline', before: before.get('timeline'), after: after.get('timeline'), documents: { before, after } });
const did = (t, action, id = 'a', edits = []) => record(project(t, edits), action, id, edits);
const T = song(), D = docs(T), ID = 't-0123456789ab';

test('地址那张表：每一种读出来、写回去都是同一行；轨换先后、两头空格不影响', () => {
  for (const [inside, label] of [
    ['', '整首'], ['#time[8b]', '第 8 拍'], ['#time[8b:16b]', '第 8–16 拍'], ['#time[0.333333b:0.666667b]', '第 0.333333–0.666667 拍'],
    [`#tracks/${KEYS}`, '琴'], [`#tracks/${KEYS}+组`, '琴、节奏组'], [`#tracks/${KEYS}+组[2b:12b]`, '琴、节奏组 第 2–12 拍'], ['#clips/圈', '片段 圈'],
  ]) {
    const spot = read(inside, D);
    assert.equal(spot.label, label, inside);
    assert.deepEqual(lines(spot.location, D), [{ at: `夜%20航.dawproject@3${inside}` }], inside);
    assert.deepEqual(lines(JSON.parse(JSON.stringify(spot.location)), D), lines(spot.location, D));
  }
  assert.deepEqual(read(`#tracks/组+${KEYS}[2b:12b]`, D).location, read(`#tracks/${KEYS}+组[ 2b : 12b ]`, D).location);
  // 键里带着 + / % . 「 的，照样写得出、读得回。
  const odd = { src: '甲', tracks: [DRUM, KEYS].sort() }, [{ at }] = lines(odd, D);
  assert.deepEqual(places.readPlace([readAt(at, [FILE])], D).location, odd);
  // 全部的轨写全了，就是 time。
  const [{ at: every }] = lines({ src: '甲', tracks: T.tracks.map(({ key }) => key) }, D);
  assert.deepEqual(places.readPlace([readAt(`${every}[8b:16b]`, [FILE])], D).location, read('#time[8b:16b]', D).location);
});

test('写错的答 invalid，没有的答 not_found', () => {
  for (const inside of ['#time', '#time[8]', '#time[8b:8b]', '#time[9b:8b]', '#time[8b:3s]', '#time[0.1111111b:0.1111112b]', '#time[8b:16b][1b:2b]', '#time[8b][0,0,1,1]', '#bars[8b]', `#tracks/${KEYS}[8b]`, `#tracks/${KEYS}/1`, '#clips/圈[1b:2b]', '#clips/圈/2[1s]', '#clips/圈[1s:2s]', '#clips/圈/2/1', '#time[8b]「咚」', '#tracks', '#time[x]']) assert.throws(() => read(inside, D), { code: 'invalid' }, inside);
  for (const inside of ['#time[40b]', '#time[39b:41b]', '#tracks/贝斯', `#tracks/${KEYS}+贝斯[1b:2b]`, '#clips/没有', '#clips/圈/9', '#clips/圈/2[1s:9s]']) assert.throws(() => read(inside, D), { code: 'not_found' }, inside);
  assert.throws(() => places.readPlace([readAt(`${FILE}#time[8b]`, [FILE])], D), { code: 'invalid', message: /要带 @版本/ });
  assert.throws(() => places.readPlace([{ short: '第 8 拍' }], D), { code: 'invalid' });
  assert.deepEqual(places.readPlace([{ short: '琴' }], D).location, { src: '甲', tracks: ['琴'] });
  assert.deepEqual(places.readPlace([{ short: '整首' }], D).location, { whole: true });
  assert.throws(() => read('#clips/圈', docs(T, [did(T, { do: 'cut', time: [4, 20] })])), { code: 'not_found' });
});

test('剪后连续的一处和剪口两边的一处，写出来不一样，读回来各是各的', () => {
  const before = read('#time[8b:16b]', D).location, cut = docs(T, [did(T, { do: 'cut', time: [10, 12] })]);
  const after = read('#time[8b:14b]', cut).location;
  assert.notDeepEqual(before, after);
  // 先说的那一处现在看着也是连着的 8–14，照它写读回来会少两拍，所以不写。
  assert.deepEqual(lines(before, cut, ID), [{ at: `${ID}:1`, note: '现在是第 8–14 拍，原来选中的有 2 拍不在了' }]);
  assert.deepEqual(lines(after, cut, ID), [{ at: '夜%20航.dawproject@3#time[8b:14b]' }]);
  assert.deepEqual(lines(before, D, ID), [{ at: '夜%20航.dawproject@3#time[8b:16b]' }], '撤掉剪，又写得出了');
  assert.deepEqual(lines(after, D, ID), [{ at: `${ID}:1`, note: '现在是第 8–10、12–16 拍' }]);
});

test('中间插了东西的写不成一行：给 编号:第几处，没编号只给明细；全剪掉的说没了', () => {
  const spot = read('#time[8b:16b]', D).location, inserted = docs(T, [did(T, { do: 'move', time: [30, 32], to: 12 })]);
  assert.deepEqual(lines(spot, inserted, ID), [{ at: `${ID}:1`, note: '现在是第 8–12、14–18 拍' }]);
  assert.deepEqual(lines(spot, inserted), [{ note: '现在是第 8–12、14–18 拍' }]);
  const gone = docs(T, [did(T, { do: 'cut', time: [6, 18] })]);
  assert.deepEqual(places.tell(spot, gone), { docs: ['timeline'], moves: true, wide: true, gone: true });
  assert.deepEqual(lines(spot, gone), [{ gone: true }]);
  assert.throws(() => places.readPlace([{ location: spot }], gone), { code: 'not_found' });
  // 一条轨上说着内容的，跟着内容走；说着空处的，留在那一刻。
  const line = `#tracks/${KEYS}[2b:8b]`, here = read(line, D).location;
  assert.deepEqual(here.parts.map(({ clip, time }) => [clip, time]), [['圈', { start: 4, end: 8 }], [undefined, { start: 2, end: 4 }]]);
  const moved = docs(T, [did(T, { do: 'move', time: [4, 8], to: 30, tracks: [KEYS] })]);
  assert.deepEqual(lines(here, moved), [{ note: '现在是第 2–4、30–34 拍' }]);
});

test('几处合成一条；整首只能单独说；一点没写的是整首', () => {
  const many = places.readPlace([readAt(`${FILE}@3#time[8b]`, [FILE]), readAt(`${FILE}@3#tracks/${KEYS}`, [FILE])], D);
  assert.equal(many.label, '第 8 拍 等 2 处');
  assert.deepEqual(many.places, [{ src: '甲', tracks: [KEYS] }]);
  assert.throws(() => places.readPlace([readAt(`${FILE}@3`, [FILE]), readAt(`${FILE}@3#time[8b]`, [FILE])], D), { code: 'invalid' });
  assert.deepEqual(places.tell({ whole: true }, D), { docs: [], moves: false, path: [] });
  assert.deepEqual(places.follow({ whole: true }, step(D, docs(song({ src: '丙' })))), { location: { whole: true }, touched: false });
});

test('按秒的：单条录音圈 12.5 到 18 秒；按拍的也能照秒写，写回来是拍', () => {
  const tune = docs(song({ unit: 's', tempo: [], tracks: [{ key: '1', name: '歌' }], clips: [{ key: '1-0', track: '1', at: [0, 40], media: 'm', in: 0, out: 40 }] }));
  const spot = read('#time[12.5s:18s]', tune);
  assert.equal(spot.label, '第 12.5–18 秒');
  assert.deepEqual(lines(spot.location, tune), [{ at: '夜%20航.dawproject@3#time[12.5s:18s]' }]);
  assert.deepEqual(read('#tracks/1[12.5s:18s]', tune).location, spot.location, '只有一条轨，选它就是选全部');
  assert.throws(() => read('#time[12b]', tune), { code: 'invalid' });
  assert.deepEqual(lines(read('#time[4s:5s]', D).location, D), [{ at: '夜%20航.dawproject@3#time[8b:10b]' }]);
});

test('画面里的一块：只有带画面的格式收，六位小数，不出画面', () => {
  const film = format({ framed: true }), one = docs(song({ unit: 's', tempo: [] }));
  const spot = read('#time[2.04s][0.123456,0.2,0.3,0.4]', one, film).location;
  assert.deepEqual(spot, { src: '甲', parts: [{ time: { at: 2.04 } }], box: { x: 0.123456, y: 0.2, w: 0.3, h: 0.4 } });
  assert.deepEqual(lines(spot, one, undefined, film), [{ at: '夜%20航.dawproject@3#time[2.04s][0.123456,0.2,0.3,0.4]' }]);
  for (const block of ['0.8,0,0.3,1', '0,0,0,1', '0,0,1', '-0.1,0,1,1']) assert.throws(() => read(`#time[2s][${block}]`, one, film), { code: 'invalid' }, block);
  assert.throws(() => read('#time[2s:3s][0,0,1,1]', one, film), { code: 'invalid' });
});

test('跟一步：平移的不算碰过；少了、回来了、挪进来了、换了音量静音的算', () => {
  const [{ at }] = lines({ src: '甲', tracks: [DRUM] }, D), spot = places.readPlace([readAt(`${at}[8b:16b]`, [FILE])], D).location, time = read('#time[8b:16b]', D).location;
  const after = (action, edits = []) => docs(T, [...edits, did(T, action, 'z', edits)]);
  const went = (location, now, before = D) => {
    const answer = places.follow(location, step(before, now));
    assert.equal(answer.location, location, '原件没换，位置原样');
    return answer.touched;
  };
  const shift = after({ do: 'cut', time: [0, 4] }), hole = after({ do: 'cut', time: [10, 12] });
  const away = after({ do: 'move', time: [8, 16], to: 24 }), drums = after({ do: 'move', time: [8, 16], to: 20, tracks: [DRUM] }), into = after({ do: 'move', time: [0, 2], to: 10, tracks: [KEYS] });
  assert.deepEqual([shift, hole, away, drums, into].map((now) => went(spot, now)), [false, true, false, false, false]);
  assert.deepEqual([shift, hole, away, drums, into].map((now) => went(time, now)), [false, true, false, true, true]);
  assert.equal(went(spot, D, hole), true, '回来了也算');
  for (const [tracks, want] of [[{ [DRUM]: { mute: true } }, true], [{ [DRUM]: { gain: 0.5 } }, true], [{ 组: { mute: true } }, true], [{ [KEYS]: { mute: true } }, false]]) {
    assert.equal(went(spot, docs(T, [], tracks)), want, JSON.stringify(tracks));
    assert.equal(went(time, docs(T, [], tracks)), true);
  }
});

test('看不到整份的、换了原件没凭据的：说不准，不抛；只核原件的认不出答 missed；换回来还是准的', () => {
  const spot = read('#time[10b:12b]', D).location, other = docs(song({ src: '丙' })), cut = docs(T, [did(T, { do: 'cut', time: [10, 12] })]);
  assert.deepEqual(places.follow(spot, { path: 'timeline', before: D.get('timeline'), after: D.get('timeline') }), { location: spot, touched: true, rough: true });
  assert.deepEqual(places.tell(spot), { docs: ['timeline'], moves: true, wide: true });
  assert.deepEqual(places.tell(spot, new Map()), { docs: ['timeline'], moves: true, wide: true, sure: 'guess' });
  assert.deepEqual(places.follow(spot, step(cut, other)), { location: spot, touched: true, rough: true });
  assert.deepEqual(lines(spot, other, ID), [{ at: `${ID}:1`, note: '说不准', sure: 'guess' }]);
  assert.equal(places.tell(spot, cut).gone, true);
  const home = places.follow(spot, step(other, D));
  assert.equal(home.location, spot);
  assert.deepEqual(lines(spot, D), [{ at: '夜%20航.dawproject@3#time[10b:12b]' }]);
  assert.deepEqual(places.follow(spot, { path: 'timeline', after: D.get('timeline') }), { location: spot, touched: false });
  assert.deepEqual(places.follow(spot, { path: 'timeline', after: other.get('timeline') }), { location: spot, touched: false, missed: true });
  assert.deepEqual(places.follow(spot, { path: 'timeline', after: null }), { location: spot, touched: false, missed: true });
  assert.throws(() => places.readPlace([{ location: spot }], other), { code: 'not_found' });
});

test('凭据争着同一截的、只有一半凭据的，都说不准；推的写明是推的；真没了又换回来，话还在', () => {
  const next = song({ src: '丙' }), other = docs(next), spot = read('#time[10b:12b]', D).location;
  const edge = (was, now, more) => ({ from: { time: { start: was[0], end: was[1] } }, to: now && { time: { start: now[0], end: now[1] } }, points: now && [[was[0], now[0]], [was[1], now[1]]], why: '造的', ...more });
  const went = (edges) => {
    const one = format({ evidence: () => edges }), { location } = one.follow(spot, step(D, other)), told = one.tell(location, other);
    assert.deepEqual(lines(one.follow(location, step(other, D)).location, D, undefined, one), [{ at: '夜%20航.dawproject@3#time[10b:12b]' }]);
    return told.gone ? '没了' : told.sure ?? told.blocks;
  };
  assert.deepEqual(went([edge([0, 40], [0, 40])]), ['10b:12b']);
  assert.deepEqual(went([edge([0, 20], [20, 40]), edge([20, 40], [0, 20])]), ['30b:32b'], '段和段之间可以调次序');
  assert.equal(went([edge([0, 11], [0, 11])]), 'guess');
  assert.equal(went([edge([0, 20], [0, 20]), edge([10, 12], [30, 32])]), 'guess', '一截对出两处');
  assert.equal(went([edge([0, 20], [0, 20]), edge([30, 32], [11, 13])]), 'guess', '两截争一处');
  assert.equal(went([edge([0, 40], [0, 40], { sure: 'likely' })]), 'likely');
  assert.equal(went([edge([0, 20], null)]), '没了');
  assert.equal(went([edge([0, 20], null, { sure: 'likely' })]), 'guess', '推出来的没了，不说没了');
  // 推过一次的，再换一份还是推的。
  const third = docs(song({ src: '丁' })), sure = [edge([0, 40], [0, 40], { sure: 'likely' })], one = format({ evidence: () => sure });
  const twice = one.follow(one.follow(spot, step(D, other)).location, step(other, third)).location;
  assert.deepEqual([twice.as.src, twice.as.sure, twice.parts], ['丁', 'likely', spot.parts]);
});

test('两版的差别：只挪了一段说挪了，不说删了又加；改过的字段带着', () => {
  const plan = project(T, []), moved = project(T, [did(T, { do: 'move', time: [8, 12], to: 32, tracks: [DRUM] })]), clip = `${DRUM}-0`;
  const changes = pair(plan, moved).filter(({ was, now, moved: away }) => !was || !now || away);
  assert.deepEqual(changes, [{ was: { track: DRUM, clip, at: [8, 12] }, now: { track: DRUM, clip, at: [32, 36] }, moved: true }]);
  const next = project(song({ src: '丙' }), []), edge = { from: { clip, time: { start: 0, end: 30 } }, to: { track: DRUM, clip, time: { start: 0, end: 30 } }, points: [[0, 0], [30, 30]], why: '造的', changed: ['level'] };
  const found = pair(plan, next, [edge]);
  assert.deepEqual(found.filter(({ changed }) => changed).map(({ was, now }) => [was.at, now.at]), [[[0, 30], [0, 30]]]);
  assert.ok(found.filter(({ changed }) => !changed).every(({ was, now, sure }) => (!was || !now) && sure === 'guess'), '没凭据的两边都说不准');
});

test('几版直接比到底（walk），位置还是原样', async () => {
  const edits = [did(T, { do: 'cut', time: [0, 4] })], versions = [D, docs(T, edits), docs(T, [...edits, did(T, { do: 'cut', time: [6, 8] }, 'b', edits)])];
  const history = { first: 1, head: 3, lacks: () => null, read: (value) => value, at: async (v) => versions[v - 1], steps: (low, high) => [2, 3].filter((v) => v > low && v <= high).map((v) => ({ v, path: `edits/${'ab'[v - 2]}` })) };
  const spot = read('#time[10b:16b]', D).location, went = await walk(places, spot, { from: 1, to: 3, history });
  assert.equal(went.location, spot);
  assert.deepEqual(went.touched.map(({ v }) => v), [3]);
});

test('页面圈到的换成一处：放大、滚动以后圈同一处，地址一字不差；圈空处也说得出；什么都没碰着是空的', () => {
  const plan = project(T, []), rows = [{ track: DRUM, top: 0, bottom: 20 }, { track: KEYS, top: 20, bottom: 40 }, { track: '组', top: 40, bottom: 60 }];
  const near = { from: 0, scale: 10, rows, snap: 0.25 }, far = { from: 7.3, scale: 173.3, rows, snap: 0.25 }, px = ({ from, scale }, at) => (at - from) * scale;
  for (const view of [near, far]) {
    const [spot, ...rest] = resolve(view, { x: [px(view, 8) + 0.4, px(view, 12)], y: [25, 30] }, plan);
    assert.deepEqual([lines(spot, D), rest], [[{ at: `夜%20航.dawproject@3#tracks/${KEYS}[8b:12b]` }], []]);
  }
  const at = (hit) => resolve(near, hit, plan).map((spot) => lines(spot, D)[0].at.split('#')[1]);
  assert.deepEqual(at({ x: [300, 340], y: [22, 38] }), [`tracks/${KEYS}[30b:34b]`], '空着的一段');
  assert.deepEqual(at({ x: [300, 340], y: [5, 55] }), ['time[30b:34b]'], '圈住了全部的轨');
  assert.deepEqual(at({ x: [340, 300] }), ['time[30b:34b]'], '标尺上，倒着拖');
  assert.deepEqual(at({ x: 101, y: 30 }), ['clips/圈', 'time[10b]']);
  assert.deepEqual(at({ x: 10, y: 30 }), ['time[1b]'], '点在空处');
  assert.deepEqual(at({ y: 30 }), [`tracks/${KEYS}`]);
  for (const hit of [{ x: [300, 340], y: 200 }, { x: 900, y: 30 }, { x: -50, y: 30 }, { x: [300, 300.4] }, {}]) assert.deepEqual(at(hit), [], JSON.stringify(hit));
});

test('带回眼前：亮在现在的对应处；当时的听法认得回的恢复，认不全的放开并说一句', () => {
  const plan = project(T, []), cut = project(T, [did(T, { do: 'cut', time: [0, 4] })]), spot = read('#time[8b:16b]', D).location;
  const detail = hearing(plan, { at: 9, loop: [8, 16], solo: [KEYS] });
  assert.deepEqual(detail, { src: '甲', at: 9, loop: [[8, 16]], solo: [KEYS] });
  assert.deepEqual(reveal(spot, cut, detail), { targets: [{ now: [4, 12] }], view: { at: 5, loop: [4, 12], solo: [KEYS] } });
  const split = project(T, [did(T, { do: 'move', time: [30, 32], to: 12 })]);
  assert.deepEqual(reveal(spot, split, detail), { targets: [{ now: [8, 12] }, { now: [14, 18] }], view: { at: 9, solo: [KEYS] }, reason: '当时循环的那一段接不上了，没有循环' });
  assert.deepEqual(reveal(spot, project(T, [did(T, { do: 'cut', time: [6, 18] })])), { targets: [], reason: '这一处已经剪掉了' });
  assert.deepEqual(reveal(spot, project(song({ src: '丙' }), [])).targets, []);
  assert.deepEqual(reveal({ whole: true }, plan), { targets: [{ now: [0, 40] }] });
});

test('页面也用它：沿着引用一路查下去，没有 node:', async () => {
  const seen = new Set(), queue = ['plan', 'record', 'pair', 'places', 'q'].map((name) => new URL(`../plugin/lib/timeline/${name}.mjs`, import.meta.url).href);
  while (queue.length > 0) {
    const url = queue.pop();
    if (seen.has(url)) continue;
    seen.add(url);
    for (const [, from] of (await readFile(new URL(url), 'utf8')).matchAll(/^(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
      assert.match(from, /^\.\.?\//, `${url} 引了 ${from}`);
      queue.push(new URL(from, url).href);
    }
  }
  assert.ok(seen.size > 5);
});
