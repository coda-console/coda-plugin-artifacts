// 公共时间线：设计稿里的例子逐个走一遍。表里的数照设计稿原文抄，不是程序算出来的；对不上就是程序错了。
// 两条轨的假格式，40 拍。「原」是原件上的拍，别的是当时看到的拍。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { held, record } from '../plugin/lib/timeline/record.mjs';

const SONG = Object.freeze({
  src: '甲', unit: 'b', length: 40, tempo: [[0, 120, 'hold']], tracks: [{ key: '鼓', name: '鼓' }, { key: '琴', name: '琴' }],
  clips: [{ key: '鼓-0', track: '鼓', at: [0, 40], media: 'm', in: 0, out: 20 }, { key: '琴-0', track: '琴', at: [0, 40], media: 'm', in: 0, out: 20 }],
});
const on = (edits) => project(SONG, edits);
/** 一步接一步地做，每一步照前面几步都在的样子动手。 */
function made(...actions) {
  const edits = [];
  for (const [id, action] of actions) edits.push(record(on(edits), action, id, edits));
  return edits;
}
const all = [[0, 40]];
/** 原件上这几拍的内容（一条轨的）现在在哪几拍。 */
const where = (plan, track, [start, end]) => plan.lanes.get(track).flatMap(({ was, now }) => {
  const [a, b] = [Math.max(start, was[0]), Math.min(end, was[1])];
  return a < b ? [[now[0] + a - was[0], now[0] + b - was[0]]] : [];
}).sort((a, b) => a[0] - b[0]);

test('一、连剪：第二刀是原 [22,24)；都在余 36 拍，撤掉第一刀长 38 拍', () => {
  const [a, b] = made(['a', { do: 'cut', time: [10, 12] }], ['b', { do: 'cut', time: [20, 22] }]);
  assert.deepEqual(a.op, { cut: [[10, 12]] });
  assert.deepEqual(b.op, { cut: [[22, 24]] });
  assert.equal(on([a, b]).length, 36);
  assert.equal(on([b]).length, 38);
});

test('二、挪后剪：剪的是原 [12,16)；撤掉挪，前半回 [8,12)，后半仍缺', () => {
  const [a, b] = made(['a', { do: 'move', time: [8, 16], to: 32 }], ['b', { do: 'cut', time: [28, 32] }]);
  assert.deepEqual(a.op, { move: [[8, 16]], before: 32 });
  assert.deepEqual(on([a]).toNow([[8, 16]]), [[24, 32]]);
  assert.deepEqual(b.op, { cut: [[12, 16]] });
  assert.deepEqual(on([a, b]).toNow([[8, 16]]), [[24, 28]]);
  assert.deepEqual(on([b]).toNow([[8, 16]]), [[8, 12]]);
});

test('三、落点又挪：甲到 12；撤掉第一步甲回 4，乙一直在 28', () => {
  const [a, b] = made(['a', { do: 'move', time: [4, 8], to: 16 }], ['b', { do: 'move', time: [16, 20], to: 32 }]);
  assert.deepEqual(a.op, { move: [[4, 8]], before: 16 });
  assert.deepEqual(b.op, { move: [[16, 20]], before: 32 });
  assert.deepEqual(on([a]).toNow([[4, 8]]), [[12, 16]]);
  assert.deepEqual(on([a, b]).toNow([[4, 8]]), [[12, 16]]);
  assert.deepEqual(on([a, b]).toNow([[16, 20]]), [[28, 32]]);
  assert.deepEqual(on([b]).toNow([[4, 8]]), [[4, 8]]);
  assert.deepEqual(on([b]).toNow([[16, 20]]), [[28, 32]]);
});

test('四、先说后剪：剪完亮 [8,14)；再插进来、撤掉剪，亮 [8,12)+[14,18)', () => {
  const [a, b] = made(['a', { do: 'cut', time: [10, 12] }], ['b', { do: 'move', time: [18, 20], to: 10 }]);
  assert.deepEqual(on([a]).toNow([[8, 16]]), [[8, 14]]);
  assert.deepEqual(b.op, { move: [[20, 22]], before: 12 });
  assert.deepEqual(on([b]).toNow([[8, 16]]), [[8, 12], [14, 18]]);
});

test('五、先剪后说：圈的是原 [8,10)+[12,16)，撤掉剪还亮这两段', () => {
  const [a] = made(['a', { do: 'cut', time: [10, 12] }]);
  const spot = on([a]).toThen([8, 14]);
  assert.deepEqual(spot, [[8, 10], [12, 16]]);
  assert.deepEqual(on([]).toNow(spot), [[8, 10], [12, 16]]);
});

test('六、换件：剪 [10,12) 和原 [22,24) 写成 36 拍的乙，那里没了；换回没剪的甲，回到 [10,12)', () => {
  const edits = made(['a', { do: 'cut', time: [10, 12] }], ['b', { do: 'cut', time: [20, 22] }]);
  assert.equal(on(edits).length, 36);
  assert.deepEqual(on(edits).toNow([[10, 12]]), []);
  assert.deepEqual(on([]).toNow([[10, 12]]), [[10, 12]]);
});

test('反例：全轨剪 [10,12)，再把鼓 [0,4) 挪到现 [8,12)，听得到四拍；先挪后剪只剩两拍', () => {
  const [a, b] = made(['a', { do: 'cut', time: [10, 12] }], ['b', { do: 'move', time: [0, 4], to: 8, tracks: ['鼓'] }]);
  assert.deepEqual(b.op.onto, [[8, 10], [12, 14]]);
  assert.deepEqual(where(on([a, b]), '鼓', [0, 4]), [[8, 12]]);
  assert.deepEqual(where(on([b]), '鼓', [0, 4]), [[8, 10], [12, 14]], '撤掉剪，中间恢复原来两拍');
  assert.deepEqual(where(on([b]), '鼓', [10, 12]), [[10, 12]]);
  const [c, e] = made(['c', { do: 'move', time: [0, 4], to: 8, tracks: ['鼓'] }], ['e', { do: 'cut', time: [10, 12] }]);
  assert.deepEqual(c.op.onto, [[8, 12]]);
  assert.deepEqual(where(on([c, e]), '鼓', [0, 4]), [[8, 10]]);
  assert.deepEqual(where(on([c, e]), '琴', [0, 10]), [[0, 10]], '别的轨不动');
});

test('甲、撤了会听不到：两种都拦下，点得出哪一步、哪几拍；去掉那一步再撤就过；都撤了先重做第二步也拦下', () => {
  const drums = (time, to) => ({ do: 'move', time, to, tracks: ['鼓'] });
  for (const [first, second, at] of [
    [drums([4, 8], 20), drums([30, 34], 4), [4, 8]],
    [drums([0, 4], 20), { do: 'cut', time: [0, 4] }, [0, 4]],
  ]) {
    const [a, b] = made(['人1', first], ['助1', second]);
    assert.deepEqual(held(SONG, [a, b], [b]).filter(({ track }) => track === '鼓'), [{ by: '助1', track: '鼓', at }]);
    assert.equal(held(SONG, [a, b], [b]).length, 1);
    assert.equal(held(SONG, [a, b], [a]), null);
    assert.equal(held(SONG, [a], []), null);
    const back = held(SONG, [], [b]);
    assert.deepEqual(back, [{ by: null, track: '鼓', at }], '占着的是退回原位的内容，没有哪一步可说');
    assert.equal(held(SONG, [], [a]), null);
    assert.equal(held(SONG, [a], [a, b]), null);
  }
});

test('重做当初就盖掉、如今还在原处的，照做；那一段后来被别人挪过，就不算当初盖掉的', () => {
  const [a] = made(['a', { do: 'move', time: [0, 4], to: 20, tracks: ['鼓'] }]);
  assert.deepEqual(a.hid, [{ part: { time: { start: 20, end: 24 }, track: '鼓', clip: '鼓-0' }, at: 20 }]);
  assert.equal(held(SONG, [], [a]), null, '刚撤完就重做');
  // 撤着的时候，别人把 [20,24) 挪到 22。两步同号，先后看编号，两种各摆死一轮。
  const aside = (id) => record(on([]), { do: 'move', time: [20, 24], to: 22, tracks: ['鼓'] }, id, []);
  const before = aside('A'), after = aside('b');
  // 它在前：重做盖掉的是挪到 22 的那两拍。内容还是当初盖掉的那些，不在原处了，不能再盖。
  assert.deepEqual(held(SONG, [before], [before, a]), [{ by: 'A', track: '鼓', at: [22, 24] }]);
  // 它在后：重做铺过去的后两拍一落地就被它盖住，占着的是它。
  assert.deepEqual(held(SONG, [after], [after, a]), [{ by: 'b', track: '鼓', at: [22, 24] }]);
});

test('被盖掉过、后来又挪走了的：再听不到时，只点现在占着的那一步，不点早先盖过它的', () => {
  const drums = (id, time, to, edits) => record(on(edits), { do: 'move', time, to, tracks: ['鼓'] }, id, edits);
  const x = drums('x', [30, 34], 4, []), y = drums('y', [4, 8], 12, []); // x 盖掉 [4,8)；撤了它，y 把 [4,8) 挪到 12；再重做 x
  assert.equal(held(SONG, [y], [x, y]), null);
  assert.deepEqual(where(on([x, y]), '鼓', [4, 8]), [[12, 16]]);
  const v = drums('v', [12, 16], 20, [x, y]), z = drums('z', [36, 40], 12, [x, y, v]);
  assert.deepEqual(held(SONG, [x, y, v, z], [x, y, z]), [{ by: 'z', track: '鼓', at: [12, 16] }]);
});

test('两步同号，先后看编号：两种先后各摆死一轮，怎么摆、怎么撤过都一样', () => {
  const lay = (id, time) => record(on([]), { do: 'move', time, to: 20, tracks: ['鼓'] }, id, []);
  for (const [x, y] of [['a', 'b'], ['b', 'a']]) {
    const one = lay(x, [0, 4]), two = lay(y, [8, 12]);
    assert.deepEqual([one.order, two.order], [[1, 0], [1, 0]]);
    const top = x < y ? [8, 12] : [0, 4]; // 编号在后的后做，盖在上面
    for (const edits of [[one, two], [two, one]]) assert.deepEqual(where(on(edits), '鼓', top), [[20, 24]]);
  }
  // 批内序号在编号前面比；编号照字符比，不看地区。
  const first = { ...lay('z', [0, 4]), order: [1, 0] }, second = { ...lay('a', [8, 12]), order: [1, 1] };
  assert.deepEqual(where(on([second, first]), '鼓', [8, 12]), [[20, 24]]);
  assert.deepEqual(where(on([lay('a', [0, 4]), lay('B', [8, 12])]), '鼓', [0, 4]), [[20, 24]], 'B 在 a 前面');
});

test('人剪、人撤、助手剪、人重做：新的一步总排在看得见的几步后面，同一组步总是同一个样子', () => {
  const [a] = made(['人1', { do: 'cut', time: [10, 12] }]);
  const b = record(on([]), { do: 'cut', time: [20, 22] }, '助1', []);
  assert.deepEqual([a.order, b.order], [[1, 0], [1, 0]]);
  const c = record(on([b, a]), { do: 'move', time: [0, 2], to: 30 }, '人2', [b, a]);
  assert.deepEqual(c.order, [2, 0]);
  const look = ({ length, lanes }) => ({ length, lanes: [...lanes] });
  for (const edits of [[a, b, c], [c, b, a], [b, c, a]]) assert.deepEqual(look(on(edits)), look(on([b, a, c])));
  assert.deepEqual(look(on([a, b, c].filter((one) => one !== a))), look(on([b, c])));
});

test('乙、散开但没丢', async (t) => {
  await t.test('剪 [10,12)，剩下的挪到 28 前，再撤剪：句子在 [24,30)，补回来的两拍留在 [8,10)', () => {
    const [a, b] = made(['a', { do: 'cut', time: [10, 12] }], ['b', { do: 'move', time: [8, 14], to: 28 }]);
    assert.equal(held(SONG, [a, b], [b]), null);
    assert.deepEqual(on([b]).toNow([[8, 10], [12, 16]]), [[24, 30]]);
    assert.deepEqual(on([b]).toNow([[10, 12]]), [[8, 10]]);
  });
  await t.test('鼓铺在接缝两边，撤掉挪：前四拍在 30，后四拍在 10', () => {
    const [a, b] = made(['a', { do: 'move', time: [10, 14], to: 34 }], ['b', { do: 'move', time: [0, 8], to: 26, tracks: ['鼓'] }]);
    assert.deepEqual(b.op.onto, [[30, 34], [10, 14]], '落处照看到的先后记，不排');
    assert.equal(held(SONG, [a, b], [b]), null);
    assert.deepEqual(where(on([b]), '鼓', [0, 4]), [[30, 34]]);
    assert.deepEqual(where(on([b]), '鼓', [4, 8]), [[10, 14]]);
  });
  await t.test('插在挪来的前面，撤第一步：跟着右边那段去了 20', () => {
    const [a, b] = made(['a', { do: 'move', time: [20, 24], to: 8 }], ['b', { do: 'move', time: [30, 32], to: 8 }]);
    assert.equal(b.op.before, 20);
    assert.deepEqual(on([b]).toNow([[30, 32]]), [[20, 22]]);
  });
});

test('原地不动、什么都没动着不成一步；越界、空的、没有的轨不收；选全了轨就是动时间', () => {
  const nothing = { ...SONG, clips: [SONG.clips[1]] };
  for (const action of [{ do: 'move', time: [4, 8], to: 4 }, { do: 'move', time: [4, 8], to: 8 }, { do: 'move', time: [4, 8], to: 6 }, { do: 'move', time: [4, 8], to: 4, tracks: ['鼓'] }]) assert.equal(record(on([]), action, 'x', []), null, JSON.stringify(action));
  assert.equal(record(project(nothing, []), { do: 'cut', time: [4, 8], tracks: ['鼓'] }, 'x', []), null);
  assert.equal(record(project(nothing, []), { do: 'move', time: [4, 8], to: 20, tracks: ['鼓'] }, 'x', []), null);
  for (const action of [
    { do: 'cut', time: [38, 41] }, { do: 'cut', time: [-1, 2] }, { do: 'cut', time: [4, 4] }, { do: 'cut', time: [8, 4] }, { do: 'cut', time: [0.1234567, 4] }, { do: 'cut' },
    { do: 'cut', time: [4, 8], tracks: [] }, { do: 'cut', time: [4, 8], tracks: ['贝斯'] }, { do: 'move', time: [4, 8] }, { do: 'move', time: [4, 8], to: 41 }, { do: 'move', time: [4, 8], to: 38, tracks: ['鼓'] }, { do: 'copy', time: [4, 8] },
  ]) assert.throws(() => record(on([]), action, 'x', []), { code: 'invalid' }, JSON.stringify(action));
  assert.deepEqual(record(on([]), { do: 'cut', time: [4, 8], tracks: ['琴', '鼓'] }, 'x', []).op, { cut: [[4, 8]] });
  assert.equal(record(on([]), { do: 'move', time: [4, 8], to: 40 }, 'x', []).op.before, 'end');
});

test('别的原件上记的几步不重放；挪空着的一段也盖住落处；全剪光了还能撤', () => {
  const [a] = made(['a', { do: 'cut', time: [0, 40] }]);
  assert.equal(on([{ ...a, src: '丙' }]).length, 40);
  assert.deepEqual([on([a]).length, on([a]).toThen([0, 1]), on([a]).lanes.get('鼓')], [0, [], []]);
  assert.equal(held(SONG, [a], []), null);
  const gap = { ...SONG, clips: [{ ...SONG.clips[0], at: [8, 40] }, SONG.clips[1]] };
  const b = record(project(gap, []), { do: 'move', time: [0, 4], to: 20, tracks: ['鼓'] }, 'b', []);
  assert.deepEqual(b.op, { paste: [{ track: '鼓', parts: [] }], onto: [[20, 24]] });
  assert.deepEqual(where(project(gap, [b]), '鼓', [0, 40]), [[8, 20], [24, 40]]);
});

test('三等分的一段切三次再合上，边界严丝合缝', () => {
  const edges = [0, 0.333333, 0.666667, 1];
  const edits = made(...[2, 1, 0].map((n) => [`剪${n}`, { do: 'cut', time: [edges[n], edges[n + 1]], tracks: ['鼓'] }]));
  assert.deepEqual(where(on(edits), '鼓', all[0]), [[1, 40]]);
  assert.deepEqual(where(on(edits.slice(1)), '鼓', all[0]), [[0.666667, 1], [1, 40]].reduce((out, [a, b]) => (out.length > 0 ? [[out[0][0], b]] : [[a, b]]), []));
  assert.deepEqual(on([]).lanes, on(edits.filter(() => false)).lanes);
  assert.deepEqual(on(edits.slice(0, 1)).lanes.get('鼓'), [{ clip: '鼓-0', was: [0, 0.666667], now: [0, 0.666667] }, { clip: '鼓-0', was: [1, 40], now: [1, 40] }]);
  // 一段一段挪开再挪回去，还是一整截。
  const moved = made(...[0, 1, 2].map((n) => [`去${n}`, { do: 'move', time: [0, [0.333333, 0.333334, 0.333333][n]], to: 20 }]));
  assert.deepEqual(on(moved).toThen([19, 20]), [[0, 1]]);
});

test('叠着的片段各是各的，循环的每一遍分开；速度跟着搬走的那一段', () => {
  const song = { ...SONG, tempo: [[0, 120, 'hold'], [10, 60, 'hold'], [12, 120, 'line'], [20, 60, 'hold']], clips: [{ key: '底', track: '鼓', at: [0, 40], media: 'm', in: 0, out: 9 }, { key: '圈', track: '鼓', at: [20, 32], media: 'm', in: 1, out: 5, loop: [0, 4], stretch: 1 }, { key: '叠', track: '鼓', at: [4, 8], media: 'm', in: 0, out: 9 }] };
  assert.deepEqual(project(song, []).lanes.get('鼓'), [
    { clip: '底', was: [0, 40], now: [0, 40] }, { clip: '叠', was: [4, 8], now: [4, 8] },
    { clip: '圈', was: [20, 23], now: [20, 23], pass: 1 }, { clip: '圈', was: [23, 27], now: [23, 27], pass: 2 }, { clip: '圈', was: [27, 31], now: [27, 31], pass: 3 }, { clip: '圈', was: [31, 32], now: [31, 32], pass: 4 },
  ]);
  const cut = record(project(song, []), { do: 'cut', time: [6, 24], tracks: ['鼓'] }, 'a', []);
  assert.deepEqual(cut.op.clear, [
    { time: { start: 6, end: 24 }, track: '鼓', clip: '底' }, { time: { start: 6, end: 8 }, track: '鼓', clip: '叠' },
    { time: { start: 20, end: 23 }, track: '鼓', clip: '圈', pass: 1 }, { time: { start: 23, end: 24 }, track: '鼓', clip: '圈', pass: 2 },
  ]);
  const move = record(project(song, []), { do: 'move', time: [8, 16], to: 30 }, 'b', []);
  assert.deepEqual(project(song, []).tempo, song.tempo);
  // 剩 [0,8)、[16,30)、搬来的 [8,16)、[30,40)：匀着变的从 120 到 60，第 16 拍正好 90。
  assert.deepEqual(project(song, [move]).tempo, [[0, 120, 'hold'], [8, 90, 'line'], [12, 60, 'hold'], [22, 120, 'hold'], [24, 60, 'hold'], [26, 120, 'line'], [30, 90, 'hold'], [30, 60, 'hold']]);
});

test('素材那一侧的秒数除不尽：放几遍就是几遍，每一遍都停在整拍上', () => {
  // 每分钟 110 拍、四拍一遍（2.1818… 秒）的，和三拍走两秒的。
  for (const [beats, seconds, more] of [[4, 240 / 110, {}], [3, 2, { stretch: 2 / 3 }]]) {
    for (let times = 1; times <= 64; times += 1) {
      const clip = { key: '圈', track: '鼓', at: [0, beats * times], media: 'm', in: 0, out: seconds, loop: [0, seconds], ...more };
      const plan = project({ ...SONG, length: beats * times, tempo: [[0, 110, 'hold']], clips: [clip] }, []);
      assert.deepEqual(plan.lanes.get('鼓').map(({ pass, was }) => [pass, was]), Array.from({ length: times }, (_, n) => [n + 1, [n * beats, (n + 1) * beats]]));
    }
  }
});
