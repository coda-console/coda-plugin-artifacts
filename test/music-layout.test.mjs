// 音乐页面的版面（vendor/…/music-editor/src/layout.ts）：坐标只在那里算。点、圈到哪一处用真的 resolve，露出来用真的 reveal，地址用真的 tell。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { record } from '../plugin/lib/timeline/record.mjs';
import { clockWords } from '../plugin/lib/music/grid.mjs';
import { markWords } from '../vendor/open-artifacts/packages/music-editor/src/grid.ts';
import { speedOf } from '../vendor/open-artifacts/packages/music-editor/src/hands.ts';
import { blockAt, blocksIn, newLayout, NOWHERE } from '../vendor/open-artifacts/packages/music-editor/src/layout.ts';
import { rowOf } from '../vendor/open-artifacts/packages/music-editor/src/score.ts';
import { addressOf, code, piece } from './support/music-desk.mjs';

const SCREENS = { mac: { w: 1180, h: 800, touch: false }, narrow: { w: 900, h: 800, touch: false }, phone: { w: 390, h: 760, touch: true }, small: { w: 320, h: 568, touch: true } };
const EIGHT = Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`t${n + 1}`, [[n * 4, 96 - n * 4]]]));
const open = (score, screen) => { const first = newLayout(score, screen, NOWHERE); return newLayout(score, screen, first.open()); };
const ask = ({ plan }, { view, hit }) => code.resolve(view, hit, plan);
const near = (a, b, far, say) => assert.ok(Math.abs(a - b) <= far, `${say ?? ''} ${a} 和 ${b} 差得比 ${far} 多`);
const random = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

test('八条轨一屏放完：轨名列、轨高、打开时露几小节、一拍多宽，和样子里那张表一样', () => {
  const { score } = piece({ length: 96, tracks: EIGHT });
  for (const [name, head, lane, bars, beat] of [['phone', 56, 64, 8, 10], ['small', 48, 40, 6.5, 10], ['mac', 132, 70, 24, 11], ['narrow', 104, 70, 19, 10]]) {
    const l = open(score, SCREENS[name]), { w, touch } = SCREENS[name];
    assert.equal(l.head, head, name);
    assert.equal(l.lane, lane, name);
    near((w - head - (touch ? 8 : 12)) / l.view.scale / 4, bars, 0.25, name);
    near(l.view.scale, beat, 0.5, name);
    assert.ok(l.y(8) <= SCREENS[name].h - (touch ? 156 : 166), name);
  }
});

test('手机上调整的抽屉开着：底边那条不在，轨一直排到时间条上面', () => {
  const { score } = piece({ length: 96, tracks: EIGHT });
  for (const [w, h, lane] of [[390, 528, 46], [320, 407, 31]]) {
    const l = open(score, { w, h, touch: true, low: true });
    assert.equal(l.lane, lane);
    assert.ok(l.y(8) <= h - 70);
    assert.ok(open(score, { w, h, touch: true }).lane < lane);
  }
});

test('点 → 是谁 → 露出来 → 还是那一点：随便缩、随便滚，来回都对得上', () => {
  const next = random(7), { plan, score, ...one } = piece({ length: 96, tracks: { a: [[0, 8], [8, 40], [44, 96]], b: [[2, 30]], c: [[10, 90, { loop: [0, 7], out: 7 }]] } });
  let clips = 0;
  for (let round = 0; round < 400; round += 1) {
    const screen = SCREENS[Object.keys(SCREENS)[round % 4]];
    let l = open(score, screen);
    l = newLayout(score, screen, l.zoom(0.5 + next() * 8, next() * screen.w));
    l = newLayout(score, screen, l.pan((next() - 0.5) * 3000, 0));
    const spot = [l.head + next() * (screen.w - l.head), l.top + next() * l.lane * 3], hit = l.hit(spot);
    near(l.x(l.at(spot[0])), spot[0], 1e-6);
    if (!hit.block) continue;
    clips += 1;
    const asked = l.point(spot), [place] = ask({ plan }, asked.clips);
    assert.equal(place.clip, hit.block.clip);
    const { targets } = code.reveal(place, plan);
    const boxes = l.boxes(targets);
    assert.ok(boxes.some(({ x, y, w, h }) => x <= spot[0] && spot[0] < x + w + 1e-6 && y <= spot[1] && spot[1] < y + h), `第 ${round} 回：亮着的没盖住点的那一下`);
    // 挪到看得见整段的地方，原来那一刻还是它。
    const shown = newLayout(score, screen, l.show(targets)), again = [shown.x(hit.at), shown.y(hit.lane) + 1];
    assert.ok(again[0] >= shown.head - 1 && again[0] <= screen.w, `第 ${round} 回：露出来以后那一点不在眼前`);
    assert.equal(shown.hit(again).block?.clip, place.clip);
    assert.deepEqual(addressOf({ ...one, plan }, ask({ plan }, shown.point(again).clips)[0]), `clips/${place.clip}`);
  }
  assert.ok(clips > 200, `只点中了 ${clips} 回`);
});

test('放大、缩小、滚动以后圈同一处：位置和地址一字不差', () => {
  const one = piece({ length: 96, tracks: EIGHT });
  for (const screen of Object.values(SCREENS)) {
    const seen = new Set(), base = open(one.score, screen);
    for (const by of [0.01, 0.8, 1, 1.9, 3, 5.5, 9, 40]) {
      const zoomed = newLayout(one.score, screen, base.zoom(by, 0));
      // 起手、松手落在这一段头尾两格里随便哪儿都行。画得最粗时一格是一小节，所以圈整小节。
      const l = newLayout(one.score, screen, zoomed.show([{ now: [8, 16] }])), edge = Math.min(0.24, 1.5 / l.view.scale);
      const from = l.grab([l.x(8 + edge), l.y(1) + 5]), { ask: made } = l.stretch(from, [l.x(16 - edge), l.y(2) + 5]);
      const back = l.stretch(l.grab([l.x(16 - edge), l.y(2) + 5]), [l.x(8 + edge), l.y(1) + 5]).ask;
      for (const each of [made, back]) { const [place] = ask(one, each); seen.add(`${addressOf(one, place)} ${JSON.stringify(place)}`); }
    }
    assert.equal(seen.size, 1, [...seen].join('\n'));
    assert.match([...seen][0], /^tracks\/t2\+t3\[8b:16b\] /);
  }
});

test('圈着的时候滚了、缩了：起手那一点还说着原来的内容', () => {
  const one = piece({ length: 96, tracks: EIGHT }), screen = SCREENS.phone;
  const l = open(one.score, screen), grab = l.grab([l.x(5.5), l.y(3) + 2]);
  const later = newLayout(one.score, screen, newLayout(one.score, screen, l.pan(-400, 0)).zoom(1.4, 200));
  const [place] = ask(one, later.stretch(grab, [later.x(47.5), later.y(3) + 9]).ask);
  assert.equal(addressOf(one, place), 'tracks/t4[5b:48b]');
});

test('尺子上圈的是全部轨，轨名列是整条轨；轨上拖过头尾，落在头尾', () => {
  const one = piece({ length: 96, tracks: EIGHT }), l = open(one.score, SCREENS.mac), ruler = l.ruler.y + 4;
  const grab = l.grab([l.x(4.2), ruler]);
  assert.equal(grab.lane, -1);
  assert.equal(addressOf(one, ask(one, l.stretch(grab, [l.x(7.9), l.y(5)]).ask)[0]), 'time[4b:8b]');
  assert.equal(l.hit([10, l.y(2) + 3]).zone, 'head');
  assert.equal(addressOf(one, ask(one, l.whole([2]))[0]), 'tracks/t3');
  assert.equal(addressOf(one, ask(one, l.whole([2, 3, 4]))[0]), 'tracks/t3+t4+t5');
  const past = ask(one, l.stretch(l.grab([l.x(90.5), l.y(0) + 3]), [5000, l.y(0) + 3]).ask)[0];
  assert.equal(addressOf(one, past), 'tracks/t1[90b:96b]');
  for (const spot of [[10, 10], [600, 10], [600, 790]]) assert.equal(l.hit(spot).zone, 'bare', String(spot));
});

test('一刻吸到最近的格线，片段照真正按着的那一点认', () => {
  const one = piece({ length: 96, tracks: { a: [[0, 7.9], [7.9, 20]] } }), l = open(one.score, SCREENS.mac), spot = [l.x(7.95), l.y(0) + 20];
  const { clips, moment } = l.point(spot);
  assert.equal(ask(one, clips)[0].clip, 'a-2');
  assert.equal(addressOf(one, ask(one, l.point([l.x(8.2), l.ruler.y + 2]).moment).at(-1)), 'time[8b]');
  assert.equal(moment.hit.x, 8);
  // 结尾那条线不是一刻：吸到它前面那一格的头。
  assert.equal(l.point([l.x(95.9), l.ruler.y + 2]).moment.hit.x, 95);
});

test('剪开、挪走以后断成几段的都亮；接得上的并成一块', () => {
  const t = { length: 96, tracks: EIGHT }, bare = piece(t), edits = [];
  const [place] = ask(bare, { view: { from: 0, scale: 1, rows: [{ track: 't1', top: 0, bottom: 1 }, { track: 't2', top: 1, bottom: 2 }] }, hit: { x: [8, 24], y: [0.5, 1.5] } });
  edits.push(record(bare.plan, { do: 'move', time: [12, 16], to: 60 }, 'x1', edits));
  const cut = piece({ ...t, edits }), l = open(cut.score, SCREENS.mac), { targets } = code.reveal(place, cut.plan), boxes = l.boxes(targets);
  // 剩下的 8–12、16–24 合到一起是 8–20，挪走的在 56–60；两条轨一样长，各并成一块。
  assert.deepEqual(boxes.map(({ x, y, w, h }) => [l.at(x), l.at(x + w), (y - l.top) / l.lane, h / l.lane].map((value) => Math.round(value * 1000) / 1000)), [[8, 20, 0, 2], [56, 60, 0, 2]]);
  // 两个挨着的片段一起圈着，中间没有缝。
  assert.equal(l.boxes([{ track: 't1', clip: 'x', now: [0, 4] }, { track: 't1', clip: 'y', now: [4, 9] }]).length, 1);
  const [far] = l.boxes([{ now: [0, 96] }]);
  assert.equal(far.h, l.lane * 8);
});

test('露出来：已经整个露着的不动；露不出的挪过去，放不下才缩小', () => {
  const { score } = piece({ length: 400, tracks: EIGHT }), l = open(score, SCREENS.phone);
  assert.deepEqual(l.show([{ track: 't2', now: [4, 8] }]), l.view);
  const away = l.show([{ track: 't2', now: [200, 208] }]);
  assert.equal(away.scale, l.view.scale);
  const there = newLayout(score, SCREENS.phone, away);
  near((there.x(200) + there.x(208)) / 2, 56 + (390 - 56 - 8) / 2, 1);
  for (const now of [[200, 208], [there.at(60), there.at(70)], [there.at(360), there.at(380)]]) assert.deepEqual(there.show([{ track: 't2', now }]), away);
  const wide = l.show([{ now: [100, 300] }]), all = newLayout(score, SCREENS.phone, wide);
  assert.ok(wide.scale < l.view.scale);
  assert.ok(all.x(100) >= 56 && all.x(300) <= 390 - 8);
});

test('缩放时手底下那一刻不动；缩到整首为止，滚不出头尾', () => {
  const { score } = piece({ length: 400, tracks: EIGHT }), screen = SCREENS.mac;
  const l = newLayout(score, screen, open(score, screen).pan(-900, 0));
  near(newLayout(score, screen, l.zoom(2.3, 500)).at(500), l.at(500), 1e-9);
  const all = newLayout(score, screen, l.zoom(0.0001, 500));
  near(all.x(0), all.head, 1e-9);
  near(all.x(400), screen.w - 12, 1e-6);
  assert.deepEqual(all.view, l.all());
  assert.equal(newLayout(score, screen, l.pan(1e6, 0)).view.from, 0);
  near(newLayout(score, screen, l.pan(-1e6, 0)).x(400), screen.w - 12, 1e-6);
});

test('四十条轨放不下：轨高到 18 为止，往下滚得到最后一条，露出来也会滚过去', () => {
  const { score } = piece({ length: 96, tracks: Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`t${n}`, [[0, 96]]])) }), screen = SCREENS.phone, l = open(score, screen);
  assert.equal(l.lane, 18);
  assert.ok(l.seen().length < 40);
  const last = newLayout(score, screen, l.show([{ track: 't39', now: [0, 4] }]));
  assert.equal(l.show([{ track: 't39', now: [60, 64] }]).down, last.view.down);
  assert.equal(last.seen().at(-1).lane, 39);
  near(last.y(40), last.body.y + last.body.h, 1e-9);
  assert.equal(last.hit([200, last.y(39) + 3]).lane, 39);
});

test('眼前露着的、点中的和老老实实一块块问的一样：叠着的、长短不齐的都算', () => {
  const next = random(11);
  for (let round = 0; round < 60; round += 1) {
    const blocks = Array.from({ length: 1 + Math.floor(next() * 40) }, (_, n) => { const from = Math.floor(next() * 200) / 2; return { clip: `c${n}`, from, to: from + 0.5 + Math.floor(next() * (n % 5 ? 20 : 150)) / 2 }; }).sort((a, b) => a.from - b.from);
    const row = rowOf(blocks);
    for (let at = -1; at < 180; at += 0.7) assert.equal(blockAt(row, at), blocks.findLast(({ from, to }) => from <= at && at < to) ?? null);
    for (let k = 0; k < 20; k += 1) { const from = next() * 150, to = from + next() * 60; assert.deepEqual(blocksIn(row, [from, to]).map(({ clip }) => clip), blocks.filter((one) => one.from < to && one.to > from).map(({ clip }) => clip)); }
  }
});

test('叠着的：最上面的是后放的，和 resolve 数出来的是同一批', () => {
  const next = random(3), tracks = { a: Array.from({ length: 30 }, () => { const from = Math.floor(next() * 80); return [from, from + 2 + Math.floor(next() * 14)]; }) };
  const one = piece({ length: 96, tracks }), l = open(one.score, SCREENS.mac);
  for (let at = 0.05; at < 96; at += 0.31) {
    const found = ask(one, l.point([l.x(at), l.y(0) + 5]).clips).flatMap(({ clip }) => clip ?? []);
    assert.equal(l.hit([l.x(at), l.y(0) + 5]).block?.clip, found[0], `第 ${at} 拍`);
  }
});

test('两千个片段：找一次只看十几个，不从头数', () => {
  let looked = 0;
  const blocks = Array.from({ length: 2000 }, (_, n) => ({ clip: `c${n}`, to: n * 2 + 2, get from() { looked += 1; return n * 2; } })), row = rowOf(blocks);
  looked = 0;
  for (let at = 1; at < 4000; at += 40) assert.equal(blockAt(row, at).clip, `c${Math.floor(at / 2)}`);
  assert.ok(looked / 100 <= 12, `一次看了 ${looked / 100} 个`);
  looked = 0;
  assert.equal(blocksIn(row, [2000, 2100]).length, 50);
  assert.ok(looked <= 60, `看了 ${looked} 个`);
});

test('拍号变了、按秒记的工程：圈整小节，吸到的是真的小节线', () => {
  const one = piece({ length: 60, meter: [[0, 4, 4], [8, 3, 4], [20, 7, 8]], tracks: EIGHT }), { grid } = one.score;
  assert.deepEqual([0, 7.9, 8, 11, 19, 20, 24].map((at) => grid.cell(at, 'bar')), [[0, 4], [4, 8], [8, 11], [11, 14], [17, 20], [20, 23.5], [23.5, 27]]);
  assert.deepEqual([0, 4, 8, 11, 20, 23.5].map(grid.bar), [1, 2, 3, 4, 7, 8]);
  assert.deepEqual([[grid.bar(12.5), grid.beatIn(12.5)], [grid.bar(23), grid.beatIn(23)]], [[4, 2], [7, 4]]);
  // 每分钟 93 拍，一小节不是整数秒；六位小数以后格线还是自己那一格的头。
  const timed = piece({ length: 120, unit: 's', tempo: [[0, 93, 'hold'], [30, 141, 'hold']], tracks: { a: [[0, 120]] } }).score.grid;
  let at = 0;
  for (let bar = 1; at < 119; bar += 1) {
    const [from, to] = timed.cell(at, 'bar');
    assert.equal(from, at, `第 ${bar} 小节`);
    assert.equal(timed.bar(at), bar);
    assert.equal(timed.beatIn(at), 1);
    assert.ok(to > from);
    at = to;
  }
});

test('剪过以后格子跟着原件的拍走，剪口自己算一条边；小节重新数', () => {
  const t = { length: 96, tracks: EIGHT }, { plan } = piece(t), { grid, rows } = piece({ ...t, edits: [record(plan, { do: 'cut', time: [6, 17] }, 'x1', [])] }).score;
  assert.deepEqual(rows[0].blocks.map(({ from, to }) => [from, to]), [[0, 6], [6, 85]], '剪口两边是两块');
  assert.deepEqual([5, 6, 8, 9].map((at) => grid.cell(at, 'bar')), [[4, 6], [6, 9], [6, 9], [9, 13]]);
  assert.deepEqual([0, 4, 9, 13].map(grid.bar), [1, 2, 3, 4]);
  assert.equal(grid.bars, 21);
});

test('单条录音：一条波形占中间，没有轨名列，按秒吸', () => {
  const one = piece({ length: 92.4, unit: 's', meter: [], single: true, tracks: { main: [[0, 92.4]] } }), l = open(one.score, SCREENS.phone);
  assert.equal(one.score.alone, true);
  assert.equal(l.head, 8);
  near(l.x(92.4), 390 - 8, 1e-6);
  const close = newLayout(one.score, SCREENS.phone, l.zoom(20, 8));
  const [place] = ask(one, close.stretch(close.grab([close.x(1.23), close.top + 9]), [close.x(3.78), close.top + 9]).ask);
  assert.equal(addressOf(one, place), 'time[1.2s:3.8s]');
  assert.deepEqual([0, 30, 60, 90].map(markWords), ['0 秒', '30 秒', '1 分', '1 分 30 秒']);
  assert.deepEqual([0, 12.34, 59.96, 75.5].map(clockWords), ['0.0 秒', '12.3 秒', '1 分 0.0 秒', '1 分 15.5 秒']);
});

test('是不是单条录音听模块的：按秒记、只有一条轨的工程还是工程，照样有轨名列', () => {
  const given = { length: 92.4, unit: 's', meter: [], tracks: { main: [[0, 92.4]] } }, { score } = piece(given), l = open(score, SCREENS.phone);
  assert.deepEqual([score.alone, l.head], [false, 56]);
  assert.equal(piece({ ...given, single: true }).score.alone, true);
});

test('底下有卡片、时间条升上去了：轨在它们上面重新排，不缩放；收了回到原样', () => {
  const { score } = piece({ length: 96, tracks: EIGHT }), plain = open(score, SCREENS.phone);
  const under = newLayout(score, { ...SCREENS.phone, covered: 420 }, plain.view), lifted = newLayout(score, { ...SCREENS.phone, lift: 54 }, plain.view);
  assert.ok(under.body.y + under.body.h <= 760 - 420, `${under.body.y + under.body.h}`);
  assert.ok(lifted.body.y + lifted.body.h <= 760 - 156 - 54);
  assert.deepEqual([under.view.scale, under.view.from], [plain.view.scale, plain.view.from]);
  assert.equal(newLayout(score, { ...SCREENS.phone, covered: 40 }, plain.view).lane, plain.lane, '比底边那条还矮的不算');
});

test('尺子：标着的数隔得开；挤的时候少标，不漏也不重', () => {
  const { score } = piece({ length: 4000, tracks: EIGHT }), screen = SCREENS.mac, first = open(score, screen);
  for (const by of [0.0001, 0.02, 0.1, 0.5, 1, 3, 12]) {
    const l = newLayout(score, screen, first.zoom(by, 0)), told = l.lines().filter(({ say }) => say !== undefined);
    for (const { x, say } of told) near(l.at(x), (say - 1) * 4, 1e-6);
    for (let n = 1; n < told.length; n += 1) assert.ok(told[n].x - told[n - 1].x >= 34, `${by}：隔 ${told[n].x - told[n - 1].x}`);
    assert.ok(told.length >= 2 && l.lines().length < 600, `${by}：${told.length} 个数、${l.lines().length} 条线`);
    assert.equal(new Set(told.map(({ say }) => say)).size, told.length);
  }
  assert.ok(first.lines().some(({ big }) => !big), '打开时就画得出拍线');
});

test('波形对着素材的哪里：循环每一遍从头来，速度变了在那儿断开', () => {
  const { score } = piece({ length: 32, tempo: [[0, 120, 'hold'], [8, 60, 'hold']], tracks: { a: [[4, 16, { in: 1, out: 3, loop: [1, 3] }]], b: [[0, 4, { media: undefined }], [4, 8, { stretch: 0.25 }], [8, 12, { level: 0 }], [12, 16, { media: 'unread:x' }]] } });
  const [loop] = score.rows[0].blocks;
  assert.deepEqual(loop.seams, [8, 10, 12, 14]);
  assert.deepEqual(score.waves(loop).map(({ now, on }) => [...now, ...on]), [[4, 8, 1, 3], [8, 10, 1, 3], [10, 12, 1, 3], [12, 14, 1, 3], [14, 16, 1, 3]]);
  assert.deepEqual(score.rows[1].blocks.map(({ hollow, off }) => [hollow, off]), [[true, false], [true, false], [false, true], [true, false]]);
  const long = piece({ length: 32, tempo: [[0, 120, 'hold'], [8, 60, 'hold']], tracks: { a: [[4, 16]] } }).score;
  assert.deepEqual(long.waves(long.rows[0].blocks[0]).map(({ now, on }) => [...now, ...on]), [[4, 8, 0, 2], [8, 16, 2, 10]]);
});

test('松手的快慢：照最后那一小段算；页面卡了、点隔得很开也算得出；停住了再松是零', () => {
  assert.equal(speedOf([[0, 300], [500, 300], [520, 280], [540, 260], [560, 240]], 565), -1);
  assert.equal(speedOf([[0, 300], [100, 250], [200, 200]], 210), -0.5);
  assert.equal(speedOf([[0, 300], [100, 250]], 400), 0);
  assert.equal(speedOf([[0, 300]], 10), 0);
});

test('轨那一块切成的格子：拼起来盖满眼前，只滚不缩时同一格里的东西一点不动', () => {
  const next = random(5), { score } = piece({ length: 400, tracks: Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`t${n}`, [[n, 396]]])) });
  for (const screen of Object.values(SCREENS)) {
    const inside = new Map(), base = open(score, screen);
    for (let round = 0; round < 40; round += 1) {
      const l = newLayout(score, screen, base.pan(-next() * 5000, -next() * 400)), tiles = l.tiles(256);
      for (let k = 0; k < 30; k += 1) {
        const x = l.head + next() * (Math.min(screen.w, l.x(400)) - l.head - 1), y = l.body.y + next() * (l.body.h - 1);
        assert.equal(tiles.filter((t) => t.x <= x && x < t.x + t.w && t.y <= y && y < t.y + t.h).length, 1, `${x} ${y}`);
      }
      for (const { name, x, y, lanes, now } of tiles) {
        const spot = [l.x(200) - x, l.y(lanes[0]) - y, ...now], had = inside.get(name);
        if (had) spot.forEach((value, n) => near(value, had[n], 1e-6, name));
        else inside.set(name, spot);
      }
    }
  }
});

test('一段挪到哪：哪一头离格线近就照哪一头吸，长短不变，不出头尾；里头、边线分得开', () => {
  const next = random(11), { score } = piece({ length: 96, tracks: EIGHT });
  for (const screen of Object.values(SCREENS)) {
    const l = open(score, screen), unit = l.step === 'bar' ? 4 : l.step;
    for (let round = 0; round < 200; round += 1) {
      const from = Math.floor(next() * 80), span = [from + (round % 3) / 4, from + 1 + Math.floor(next() * 12)], long = span[1] - span[0], start = (next() * 1.4 - 0.2) * 96, to = l.land(span, start);
      assert.ok(to >= 0 && to + long <= 96, `${to}`);
      const on = (at) => Math.abs(at / unit - Math.round(at / unit)) < 1e-9;
      assert.ok(on(to) || on(to + long) || to === 0 || to + long === 96, `${span} 放到 ${to}`);
      if (start >= 0 && start + long <= 96) near(to, start, unit / 2 + 1e-9);
    }
    assert.equal(l.land([4, 8], 4.1), 4, '没挪开的还在原处');
    const y = l.y(1) + l.lane / 2, middle = [(l.x(8) + l.x(16)) / 2, y];
    assert.deepEqual([l.inside(middle, [8, 16], [1]), l.inside(middle, [8, 16], []), l.inside(middle, [8, 16], [0, 2]), l.inside([l.x(17), y], [8, 16], [1])], [true, true, false, false]);
    assert.equal(l.edge(middle, [8, 16], [1]), null, '中间不是边线');
  }
});
