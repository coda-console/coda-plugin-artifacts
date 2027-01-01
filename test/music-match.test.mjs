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
import { project } from '../plugin/lib/timeline/plan.mjs';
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
  const step = (was, now) => (anchor) => carried(anchor, (place) => code.follow(place, was, now));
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
