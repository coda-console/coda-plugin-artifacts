// 音乐页面说着的一处（vendor/…/music-editor/src/places.ts、picked.ts）：圈着的、说过的、助手指的都是原件上的拍和轨，亮在哪现问编排。
// 编排、认处、露出来、跟过去用真的（view/host/formats/music.mjs 的 musicCode）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { record } from '../plugin/lib/timeline/record.mjs';
import { newLayout, NOWHERE } from '../vendor/open-artifacts/packages/music-editor/src/layout.ts';
import { newPicked } from '../vendor/open-artifacts/packages/music-editor/src/picked.ts';
import { anchorOf, carried, GONE, newPlaces, peek, UNSURE } from '../vendor/open-artifacts/packages/music-editor/src/places.ts';
import { newSight } from '../vendor/open-artifacts/packages/music-editor/src/sight.ts';
import { addressOf, code, piece } from './support/music-desk.mjs';

const MAC = { w: 1180, h: 800, touch: false }, PHONE = { w: 390, h: 760, touch: true };
const TRACKS = { 鼓: [[0, 32], [48, 96]], 贝斯: [[16, 96]], 主唱: [[40, 60]] };
const shape = (edits = []) => piece({ length: 96, tracks: TRACKS, edits });
/** 剪掉、挪走：一笔一笔照现在的样子记。 */
function edited(...asks) {
  const edits = [];
  for (const ask of asks) edits.push(record(shape(edits).plan, ask, `e${edits.length + 1}`, edits));
  return shape(edits);
}
const at = (one) => newPlaces(code, () => one);
const laid = (one, screen = MAC) => { const l = newLayout(one.score, screen, NOWHERE); return newLayout(one.score, screen, l.all()); };
/** 从（第几拍，第几条轨）圈到（第几拍，第几条轨）：两头都落在格子里头一点，不正好在格线上。 */
function circled(one, l, [from, top], [to, bottom]) {
  const spot = (when, lane) => [l.x(when), lane < 0 ? l.ruler.y + 6 : l.y(lane) + l.lane / 2], grab = l.grab(spot(from + 0.2, top));
  const { ask } = l.stretch(grab, spot(to - 0.2, bottom));
  return code.resolve(ask.view, ask.hit, one.plan).map(anchorOf);
}
const address = (one, anchor) => addressOf(one, peek(anchor));

test('圈空白：没有片段的地方也指得出是哪条轨的哪一段', () => {
  const one = shape(), places = at(one);
  for (const screen of [MAC, PHONE]) {
    const [anchor, ...more] = circled(one, laid(one, screen), [32, 0], [48, 0]);
    assert.deepEqual(more, []);
    const found = places.where(anchor);
    assert.deepEqual(found.lanes, [0]);
    assert.deepEqual(found.now, [32, 48]);
    assert.equal(one.score.rows[0].blocks.some(({ from, to }) => from < 48 && 32 < to), false, '这一段本来就空着');
    assert.match(address(one, anchor), /^tracks\/鼓\[32b:48b\]$/);
    assert.equal(places.name(anchor), '鼓　第 9–12 小节');
  }
});

test('标尺上圈的是全部轨，几条轨上圈的只有那几条；整条轨、片段各有各的叫法', () => {
  const one = shape(), places = at(one), l = laid(one);
  assert.equal(places.name(circled(one, l, [0, -1], [16, -1])[0]), '全部轨　第 1–4 小节');
  assert.deepEqual(places.where(circled(one, l, [0, -1], [16, -1])[0]).now, [0, 16]);
  assert.equal(places.name(circled(one, l, [0, 0], [16, 1])[0]), '鼓、贝斯　第 1–4 小节');
  const ask = l.whole([0, 2]), [both] = code.resolve(ask.view, ask.hit, one.plan).map(anchorOf);
  assert.deepEqual(peek(both).tracks.toSorted(), ['主唱', '鼓']);
  assert.equal(places.name(both), '鼓、主唱，整条');
  const clip = code.resolve(l.point([l.x(50), l.y(2) + 20]).clips.view, l.point([l.x(50), l.y(2) + 20]).clips.hit, one.plan)[0];
  assert.equal(clip.clip, '主唱-1');
  assert.equal(places.name(anchorOf(clip)), '「主唱 1」　第 11–15 小节');
  assert.equal(places.name(''), '整首');
});

test('中间隔着别的轨也是一处；一条都不给是全部轨', () => {
  const one = shape(), l = laid(one), got = ([ask]) => code.resolve(ask.view, ask.hit, one.plan);
  const places = at(one), gap = got([l.range([16, 32], [0, 2])]);
  assert.equal(gap.length, 1);
  assert.deepEqual(places.where(anchorOf(gap[0])).lanes, [0, 2]);
  assert.deepEqual(places.where(anchorOf(got([l.range([16, 32], [])])[0])).lanes, []);
});

test('拖圈好的边线：另一头不动，轨不跟着手变', () => {
  const one = shape(), l = laid(one), lanes = [0, 2], now = [16, 32];
  const grab = l.edge([l.x(32) + 3, l.y(0) + 20], now, lanes);
  assert.ok(grab);
  const { now: wide, lanes: kept } = l.stretch(grab, [l.x(47.8), l.y(1) + 5]);
  assert.deepEqual(wide, [16, 48]);
  assert.deepEqual(kept, lanes);
  const left = l.edge([l.x(16) - 2, l.y(2) + 20], now, lanes);
  assert.deepEqual(l.stretch(left, [l.x(4.2), l.y(2)]).now, [4, 32]);
  assert.equal(l.edge([l.x(24), l.y(0) + 20], now, lanes), null, '中间不是边线');
  assert.equal(l.edge([l.x(32), l.y(1) + 20], now, lanes), null, '没圈着的那条轨上不是边线');
});

test('圈到边上才自己走，手离边越近走得越快', () => {
  const l = laid(shape());
  assert.equal(l.nudge([600, 300]), 0);
  assert.ok(l.nudge([1178, 300]) > l.nudge([1165, 300]) && l.nudge([1165, 300]) > 0);
  assert.ok(l.nudge([l.head + 2, 300]) < 0);
});

test('剪了、挪了以后圈着的跟着走：断成几段几段都亮，没了说「这一处没了」', () => {
  const before = shape(), [anchor] = circled(before, laid(before), [16, 1], [32, 1]);
  assert.deepEqual(at(before).where(anchor).now, [16, 32]);

  const cut = edited({ do: 'cut', time: [4, 8] }), moved = at(cut).where(anchor);
  assert.deepEqual(moved.now, [12, 28], '前头剪掉四拍，这一段往前挪四拍');
  assert.equal(moved.parts, 1);

  const split = edited({ do: 'move', time: [20, 24], to: 70 }), broken = at(split).where(anchor);
  assert.equal(broken.parts, 2);
  const lit = laid(split).boxes(broken.targets);
  assert.equal(lit.length, 2, '两截各亮一块');
  assert.equal(broken.targets.reduce((sum, { now: [from, to] }) => sum + to - from, 0), 16, '一拍没少');
  assert.match(at(split).name(anchor), /^贝斯　第 \d+ 小节等 2 段$|^贝斯　第 \d+–\d+ 小节等 2 段$/);

  const gone = edited({ do: 'cut', time: [12, 40] });
  assert.equal(at(gone).where(anchor), null);
  assert.equal(at(gone).lost(anchor), GONE);
  assert.equal(at(gone).name(at(before).named(anchor)), '贝斯　第 5–8 小节（没了）');

  // 圈着的手里那份：没了的放下，还在的留着。
  let told = 0;
  const [other] = circled(before, laid(before), [60, 1], [70, 1]), picked = newPicked(() => { told += 1; });
  picked.hand.write([{ anchor }, { anchor: other }]);
  const places = at(gone), follow = (place) => code.follow(place, before.documents, gone.documents);
  assert.equal(picked.carry((one) => carried(one, follow, code.most), (one) => places.lost(one) === null), 1);
  assert.deepEqual(picked.anchors().map((one) => places.where(one) !== null), [true]);
  assert.equal(told, 2);
});

test('旧版本上指的一处：现在没有的说没了，说不准的说说不准，不亮错地方', () => {
  const old = shape(), now = edited({ do: 'cut', time: [4, 8] });
  const [anchor] = circled(old, laid(old), [32, 0], [48, 0]), places = at(now);
  assert.deepEqual(places.where(anchor).now, [28, 44], '亮在现在的对应处，不是原来那几个小节');
  const other = anchorOf({ ...peek(anchor), src: 'b'.repeat(64) });
  assert.equal(places.where(other), null);
  assert.equal(places.lost(other), UNSURE);
});

test('说的时候怎么听着的：记的是原件上的，文件改过也照着回来；轨没了说一声', () => {
  const one = shape(), [anchor] = circled(one, laid(one), [16, 1], [32, 1]);
  const said = anchorOf({ ...peek(anchor), hear: code.hearing(one.plan, { loop: [16, 32], solo: ['贝斯', '主唱'] }) });
  assert.deepEqual(at(one).hearing(said), { loop: [16, 32], solo: ['贝斯', '主唱'], reason: null });
  assert.equal(at(one).heard(at(one).hearing(said)), '循环着第 5–8 小节，只听着贝斯、主唱');
  assert.deepEqual(at(edited({ do: 'cut', time: [4, 8] })).hearing(said).loop, [12, 28]);
  assert.equal(at(one).hearing(anchor), null, '没记过的不动人现在的');
  assert.deepEqual(at(one).hearing(anchorOf({ ...peek(anchor), hear: code.hearing(one.plan, { loop: null, solo: [] }) })), { loop: null, solo: [], reason: null }, '记着什么都没开：回去也都放开');
  assert.ok(at(one).same(said, anchor), '听法不同，还是同一处');
});

test('记听法、叫法以后位置的长度在模块收得下的之内', () => {
  const one = shape(), [anchor] = circled(one, laid(one), [16, 1], [32, 1]), places = at(one);
  const full = places.named(anchorOf({ ...peek(anchor), hear: code.hearing(one.plan, { loop: [16, 32], solo: ['鼓', '贝斯', '主唱'] }) }));
  assert.ok(full.length < 1500, `${full.length} 个字`);
  assert.equal(peek(full).words, '贝斯　第 5–8 小节');
});

test('放着时播放头走出右边就翻页；人自己挪开了不拽回来，播放头回到眼前、重新按播放才接着跟', () => {
  const { score } = shape(), sight = newSight(score, PHONE, () => true), x = (at) => sight.now().x(at);
  const seen = (at) => x(at) >= sight.now().head && x(at) <= PHONE.w;
  sight.follow(2);
  const from = sight.now().view.from, far = Math.ceil(sight.now().at(PHONE.w)) + 1;
  assert.equal(sight.now().view.from, from);
  sight.follow(far);
  assert.ok(seen(far), '走出右边翻过去了');
  sight.pan(4000, 0);
  const mine = sight.now().view.from;
  assert.ok(!seen(far));
  sight.follow(far);
  assert.equal(sight.now().view.from, mine, '人挪开的，留在原处');
  sight.show([{ track: '鼓', now: [80, 90] }]);
  sight.follow(2);
  assert.ok(seen(85), '带人去看的一处也不被拽走');
  sight.chase();
  sight.follow(2);
  assert.ok(seen(2), '重新按播放：回到播放头');
  sight.pan(-20, 0);
  sight.follow(8);
  sight.follow(70);
  assert.ok(seen(70), '挪了一点、播放头还在眼前：照旧跟着翻');
});
