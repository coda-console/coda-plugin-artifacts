// 单条录音在外面换了一份、长短一样：说过的那几秒还是那几秒（lib/music/match.mjs 的凭据）。别的换法一条凭据都不给。
// 模块怎么答、页面怎么亮、听法怎么回来，问的都是同一份；这里两边一起对。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { AFCONVERT } from '../plugin/lib/music/media.mjs';
import { documentsOf } from '../plugin/lib/music/documents.mjs';
import { readSingle } from '../plugin/lib/music/single.mjs';
import { readAt } from '../plugin/lib/place.mjs';
import { samePlaces } from '../plugin/lib/where.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { anchorOf, carried, newPlaces, peek, UNSURE } from '../vendor/open-artifacts/packages/music-editor/src/places.ts';
import { newScore } from '../vendor/open-artifacts/packages/music-editor/src/score.ts';
import { code, piece } from './support/music-desk.mjs';
import { env } from './support/three-d-env.mjs';

/** 一条录音的文档：`id` 一个字，`seconds` 秒长。 */
function single(id, seconds, rate = 44100) {
  const hash = id.repeat(64), { project: one, media } = readSingle({ hash, size: 1 }, { frames: Math.round(seconds * rate), rate, channels: 1 });
  return documentsOf(one, hash, media);
}
const change = (before, after) => ({ path: 'timeline', before: before.get('timeline'), after: after.get('timeline'), documents: { before, after } });
const follow = (location, before, after) => musicFormat.follow(location, change(before, after));
const placeIn = (docs, line) => musicFormat.readPlace([readAt(`歌.mp3@1#${line}`, ['歌.mp3'])], docs).location;
/** 页面上打开着 `docs`。 */
function desk(docs) {
  const plan = project(code.index(docs), []), score = newScore(code, docs, plan);
  return { plan, places: newPlaces(code, () => ({ plan, score })) };
}
const LINES = ['time[3s:5.5s]', 'time[7s:10s]', 'time[9.95s:10s]', 'time[4s]', 'time[9.99s]', 'tracks/t1[3s:5.5s]', 'tracks/t1', 'clips/t1-1'];

test('长短一样的一份：中间那几秒一点不挪，圈到末尾的留到末尾，整条的还是整条；都标推的', () => {
  for (const seconds of [10, 10.06, 9.95, 10.0999, 9.9001]) {
    const was = single('a', 10), now = single('b', seconds), end = now.get('timeline').length, { places } = desk(now);
    for (const line of LINES) {
      const spot = placeIn(was, line), { location, touched } = follow(spot, was, now), what = `${line}，换成 ${seconds} 秒`;
      assert.deepEqual([location.as?.src, location.as?.sure, touched], ['b'.repeat(64), 'likely', true], what);
      const { as: _, ...first } = location;
      assert.deepEqual(first, spot, '当初的一个字不动');
      const told = musicFormat.tell(location, now);
      assert.deepEqual([told.sure, told.gone, told.path], ['likely', undefined, undefined], what);
      const { now: [from, to] } = places.where(anchorOf(location));
      if (line.includes('3s:')) assert.deepEqual([from, to], [3, 5.5], what);
      if (line === 'time[7s:10s]') assert.deepEqual([from, to], [7, end], what);
      if (line === 'tracks/t1' || line === 'clips/t1-1') assert.deepEqual([from, to], [0, end], what);
      assert.ok(from < to && to <= end, what);
      assert.equal(places.guessed(anchorOf(location)), true, '页面也说推的');
    }
    assert.deepEqual(follow({ whole: true }, was, now), { location: { whole: true }, touched: false }, '说整份的没有处可推');
  }
});

test('长短不一样：说不准。刚好差 0.1 秒就算不一样', () => {
  for (const seconds of [10.1, 9.9, 12, 3]) {
    const was = single('a', 10), now = single('b', seconds);
    for (const line of LINES) {
      const spot = placeIn(was, line), { location } = follow(spot, was, now);
      assert.deepEqual(location, spot, `${line}，换成 ${seconds} 秒`);
      assert.equal(musicFormat.tell(location, now).sure, 'guess');
      assert.equal(desk(now).places.lost(anchorOf(location)), UNSURE);
      assert.equal(desk(now).places.guessed(anchorOf(location)), false);
    }
  }
});

test('很短的一条也留得住', () => {
  const was = single('a', 0.05), now = single('b', 0.08), { location } = follow(placeIn(was, 'time[0.01s:0.05s]'), was, now);
  assert.deepEqual(desk(now).places.where(anchorOf(location)).now, [0.016, 0.08]);
});

test('换回原件：模块和页面都答准的；再换一份还是推的', () => {
  const [a, b, c] = [single('a', 10), single('b', 10.05), single('c', 10.02)];
  for (const line of LINES) {
    const spot = placeIn(a, line), away = follow(spot, a, b).location, home = follow(away, b, a).location;
    assert.ok(home.as, '推过的那一份还带着');
    const told = musicFormat.tell(home, a);
    assert.deepEqual([told.sure, told.path && told.path.length > 0], [undefined, true], line);
    assert.equal(desk(a).places.guessed(anchorOf(home)), false, `${line}：页面也说准的`);
    assert.deepEqual(desk(a).places.where(anchorOf(home)).now, desk(a).places.where(anchorOf(spot)).now);
    const on = follow(away, b, c).location;
    assert.deepEqual([on.as.src, on.as.sure], ['c'.repeat(64), 'likely']);
  }
});

test('工程换了一份、录音换成工程、工程换成录音：说不准；工程里正好只有一段按秒的录音也一样', () => {
  const track = { t1: [[0, 10]] }, of = (src, more) => {
    const { documents } = piece({ length: 10, unit: 's', meter: [], tracks: track, ...more });
    return new Map(documents).set('timeline', { ...documents.get('timeline'), src: src.repeat(64) });
  };
  const beats = (src) => of(src, { unit: 'b', meter: [[0, 4, 4]] });
  for (const [what, was, now] of [['工程', of('a'), of('b')], ['按拍的工程', beats('a'), beats('b')], ['录音换成工程', single('a', 10), of('b')], ['工程换成录音', of('a'), single('b', 10)]]) {
    const spot = code.resolve({ from: 0, scale: 10, rows: [] }, { x: [30, 55] }, desk(was).plan)[0], { location } = follow(spot, was, now);
    assert.deepEqual(location, spot, what);
    assert.equal(musicFormat.tell(location, now).sure, 'guess', what);
    assert.equal(desk(now).places.lost(anchorOf(location)), UNSURE, what);
  }
});

test('说的时候循环着的那几秒跟着走；换得不一样长就放开、说一句；换回来照原样', () => {
  const [a, b, other] = [single('a', 10), single('b', 10.05), single('c', 14)], one = desk(a);
  const said = anchorOf({ ...placeIn(a, 'time[3s:5.5s]'), hear: code.hearing(one.plan, { loop: [7, 10], solo: ['t1'] }) });
  const step = (was, now) => (anchor) => carried(anchor, (place) => code.follow(place, was, now), code.most);
  const moved = step(a, b)(said);
  assert.deepEqual(desk(b).places.hearing(moved), { loop: [7, 10.05], solo: ['t1'], reason: null });
  assert.deepEqual(one.places.hearing(step(b, a)(moved)), { loop: [7, 10], solo: ['t1'], reason: null });
  const gone = desk(other).places.hearing(step(a, other)(said));
  assert.deepEqual([gone.loop, gone.solo], [null, []]);
  assert.match(gone.reason, /接不上/);
  for (const hear of [{ src: 1 }, { src: 'a'.repeat(64), loop: '全' }, { src: 'a'.repeat(64), loop: [[3, 1]] }, { src: 'a'.repeat(64), solo: [1] }, 7]) {
    assert.deepEqual(follow({ ...placeIn(a, 'time[3s:5.5s]'), hear }, a, b).location.hear, hear, '写得不成样子的不跟，也不抛');
  }
  // 模块账上跟过的和页面自己跟的是同一份。
  assert.deepEqual(follow(peek(said), a, b).location, peek(moved));
});

test('换过录音以后，旧的圈和新点的同一处算同一处；另一首的、整首的、不同遍的循环不算。页面和模块答得一样', () => {
  const [a, b, c, other] = [single('a', 10), single('b', 10.05), single('c', 10.02), single('d', 14)];
  const hear = code.hearing(desk(a).plan, { loop: [7, 10], solo: ['t1'] });
  /** 页面和模块各答一遍，两边得一样。 */
  const alike = (docs, one, two, what) => {
    const [page, module] = [desk(docs).places.same(anchorOf(one), anchorOf(two)), samePlaces(musicFormat, docs)({ location: one }, { location: two })];
    assert.equal(page, module, `${what}：页面说${page ? '是' : '不是'}，模块说${module ? '是' : '不是'}`);
    return page;
  };
  let apart = 0;
  for (const line of LINES) {
    const was = placeIn(a, line), moved = follow({ ...was, hear, words: '当时的叫法' }, a, b).location, { as: { src, sure: _, ...on } } = moved, fresh = { src, ...on };
    assert.equal(alike(b, moved, fresh, line), true, `${line}：旧的圈和新点的`);
    assert.equal(alike(b, fresh, moved, line), true, line);
    assert.equal(alike(a, follow(moved, b, a).location, was, line), true, `${line}：换回原件`);
    assert.equal(alike(c, follow(moved, b, c).location, follow(fresh, b, c).location, line), true, `${line}：两处都是推过来的`);
    assert.equal(alike(b, moved, was, line), false, `${line}：没跟过来的认不出，不当成同一处`);
    // 只有一条轨，time[3s:5.5s] 和 tracks/t1[3s:5.5s] 本来就是同一处：原来是不是，跟过来还是不是。
    for (const more of LINES) {
      const one = placeIn(a, more), before = JSON.stringify(one) === JSON.stringify(was);
      assert.equal(alike(b, moved, follow(one, a, b).location, `${line} 和 ${more}`), before, `${line} 和 ${more}`);
      apart += before ? 0 : 1;
    }
    assert.equal(alike(other, follow(moved, b, other).location, { ...fresh, src: 'd'.repeat(64) }, line), false, `${line}：换成另一首`);
    assert.equal(alike(b, moved, { whole: true }, line), false, `${line}：和整首`);
    assert.equal(alike(other, was, { ...was, words: '别的叫法' }, line), true, `${line}：都认不出的比原来那一处，不比叫法`);
  }
  assert.ok(apart >= 50, `比过 ${apart} 对不同的`);
  assert.equal(samePlaces(musicFormat, b)({ location: { whole: true } }, { location: { whole: true } }), true);
  const { documents } = piece({ length: 16, tracks: { 鼓: [[0, 16, { loop: [0, 4], out: 4 }]] } });
  const pass = (n) => musicFormat.readPlace([readAt(`曲.dawproject@1#clips/鼓-1/${n}`, ['曲.dawproject'])], documents).location;
  assert.equal(alike(documents, pass(1), pass(1), '第 1 遍'), true);
  assert.equal(alike(documents, pass(1), pass(2), '第 1、2 遍'), false);
});

test('没换过原件的：写得出地址的两处，地址一样就是同一处，不一样就不是', () => {
  const edits = [], tracks = { 鼓: [[0, 16, { loop: [0, 4], out: 4 }], [20, 32]], 贝斯: [[4, 12], [12, 20], [24, 32]], 主唱: [[8, 24]] };
  const shape = () => piece({ length: 32, tracks, edits });
  for (const ask of [{ do: 'cut', time: [6, 7] }, { do: 'cut', time: [12, 14], tracks: ['贝斯'] }]) edits.push(record(shape().plan, ask, `e${edits.length + 1}`, edits));
  const { documents, plan } = shape(), rows = Object.keys(tracks).map((track, n) => ({ track, top: n * 20, bottom: n * 20 + 20 }));
  const spans = ['0b:2b', '1b:3b', '4b:10b', '5b:12b', '12b:16b'], inside = ['0s:1s', '0.5s:1.5s'];
  const lines = ['tracks/鼓', 'tracks/鼓+贝斯', 'tracks/贝斯+鼓', 'tracks/鼓+贝斯+主唱', 'clips/鼓-1', 'clips/鼓-1/1', 'clips/鼓-1/2', 'clips/贝斯-1', 'time[2b]',
    ...spans.flatMap((span) => ['time', 'tracks/鼓', 'tracks/贝斯', 'tracks/贝斯+鼓', 'tracks/鼓+贝斯+主唱'].map((who) => `${who}[${span}]`)), ...inside.flatMap((span) => ['clips/鼓-1/1', 'clips/鼓-1/2', 'clips/主唱-1'].map((who) => `${who}[${span}]`))];
  const places = lines.map((line) => musicFormat.readPlace([readAt(`曲.dawproject@1#${line}`, ['曲.dawproject'])], documents).location);
  for (const x of [[0, 20], [10, 30], [40, 100], 20]) for (const y of [undefined, [1, 10], [1, 30], [1, 50]]) places.push(...code.resolve({ from: 0, scale: 10, rows, snap: 0.5 }, { x, ...(y && { y }) }, plan));
  const told = places.map((place) => ({ place, at: musicFormat.tell(place, documents) })).filter(({ at }) => at.path), same = samePlaces(musicFormat, documents);
  let equal = 0;
  for (const [n, one] of told.entries()) for (const other of told.slice(n + 1)) {
    const address = ({ at: { path, blocks = [] } }) => JSON.stringify([path, blocks]), want = address(one) === address(other);
    assert.equal(same({ location: one.place }, { location: other.place }), want, `${address(one)} 和 ${address(other)}`);
    equal += want ? 1 : 0;
  }
  assert.ok(told.length > 50 && equal > 10, `${told.length} 处，${equal} 对一样的`);
});

test('同一首压成另一种：经真的批注账，中间的、到末尾的、整条的都还在，标推的；换成别的说不准；换回来准的', { skip: !existsSync(AFCONVERT) && '没有 afconvert' }, async (t) => {
  const file = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
  const path = '歌.mp3', e = await env(t, { [path]: file('tone.mp3') }, { format: musicFormat });
  await e.open(path);
  const docs = await e.documents(path), { length } = docs.get('timeline');
  const [first, ...more] = ['time[0.2s:0.4s]', `time[0.5s:${length}s]`, 'tracks/t1', 'clips/t1-1'].map((line) => musicFormat.readPlace([readAt(`${path}@1#${line}`, [path])], docs));
  const res = await e.ask('POST', `/files/${e.id(path)}/comments/create`, { session: 's1', anchor: '', label: first.label, location: first.location, places: more.map((one) => one.location), text: '这里闷' });
  const { thread: { id } } = await res.json();
  const spots = async () => (await e.call('threads', { file: path, thread: id })).thread.places;
  await e.replace(path, file('tone-bare.mp3'));
  const next = (await e.documents(path)).get('timeline').length;
  assert.ok(Math.abs(next - length) < 0.1, `${length} 和 ${next}`);
  const now = await spots();
  assert.deepEqual(now.map((one) => one.sure), ['likely', 'likely', 'likely', 'likely']);
  assert.match(now[0].note, /0\.2–0\.4 秒/);
  assert.match(now[1].note, new RegExp(`0\\.5–${next} 秒`));
  await e.restart();
  await e.open(path);
  assert.deepEqual(await spots(), now, '重开以后一样');
  await e.replace(path, file('tone.mp3'));
  assert.deepEqual((await spots()).map((one) => [one.sure, one.at.startsWith(`${path}@3`)]), Array(4).fill([undefined, true]));
});
