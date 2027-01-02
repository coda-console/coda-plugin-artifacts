// 白板的现成算法（plugin/lib/proposal/kits/board.mjs）。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { separation, shapeOf } from './support/geometry.mjs';

const shape = (x, y, more) => ({ type: 'shape', kind: 'rect', x, y, w: 100, h: 60, color: 'blue', text: '', ...more });
const ELEMENTS = {
  s: { type: 'container', x: 0, y: 0, w: 400, h: 200, color: 'white', text: '区' },
  a: shape(20, 20),
  b: shape(140, 40, { w: 80, h: 40 }),
  c: shape(600, 0),
  t: { type: 'text', x: 600, y: 200, text: '没有宽高', size: 'body', color: 'ink' },
  k: { type: 'sticker', x: 30, y: 10, w: 48, h: 48, glyph: '🙂', on: ['a', 20, 20, 30, 10] },
  ab: { type: 'arrow', from: 'a', to: 'b', head: 'end', dash: false, color: 'ink' },
  free: { type: 'arrow', from: [200, 150], to: [900, 150], head: 'end', dash: false, color: 'ink' },
};
function board(elements = ELEMENTS) {
  const documents = new Map([['board/meta', { v: 1, title: 't', order: Object.keys(elements) }]]);
  for (const [id, data] of Object.entries(elements)) documents.set(`elements/${id}`, data);
  for (const [path, data] of boardFormat.normalize(documents, [...documents.keys()])) data === null ? documents.delete(path) : documents.set(path, data);
  return documents;
}
const documents = board();
const kit = boardKit({ docs: documents });

// 套上改动、核对每个文档白板收得下且规整后不变，回答套完的 kit。
function applied(writes, base = documents) {
  const { changed, problems } = applyWrites(base, writes, { isPath: boardFormat.isPath });
  assert.deepEqual(problems, []);
  const next = new Map(base);
  for (const [path, data] of changed) {
    if (data === null) {
      next.delete(path);
      continue;
    }
    assert.equal(boardFormat.validate(path, data), undefined);
    next.set(path, data);
  }
  // 加了、删了元素时 board/meta 的顺序由缓冲层补，不算。
  const members = [...changed].some(([path, data]) => data === null || !base.has(path));
  // 改了宿主、算法没管或没管全的贴纸（只改大小不带贴纸）由模块在同一批里补上（vendor 的 sticker-follow.ts），也不算。
  const followed = (path) => next.get(path)?.type === 'sticker' && changed.has(`elements/${next.get(path).on?.[0]}`);
  assert.deepEqual([...boardFormat.normalize(next, [...changed.keys()]).keys()].filter((path) => !(members && path === 'board/meta') && !followed(path)), [], '交出的值要是写进文件后的样子');
  return boardKit({ docs: next });
}
const at = (k, id) => [k.box(id).x, k.box(id).y];
const touched = (writes) => writes.map((write) => write.path.slice('elements/'.length)).sort();

test('读：外框、成员、按绘制顺序的编号；量过的大小优先，没量过的估算', () => {
  assert.deepEqual(kit.ids('shape'), ['a', 'b', 'c']);
  assert.deepEqual(kit.members('s').sort(), ['a', 'b', 'k']);
  assert.deepEqual(kit.bounds(['a', 'b']), { x: 20, y: 20, w: 200, h: 60 });
  const estimated = kit.box('t');
  assert.ok(estimated.w > 0 && estimated.h > 0);
  assert.deepEqual(boardKit({ docs: documents, boxes: { t: { x: 0, y: 0, w: 66, h: 22 } } }).box('t'), { x: 600, y: 200, w: 66, h: 22 });
  assert.equal(boardKit({ docs: documents, boxes: new Map([['elements/t', { w: 50, h: 20 }]]) }).box('t').w, 50);
  assert.deepEqual(boardKit({ docs: Object.fromEntries(documents) }).box('b'), kit.box('b'));
  assert.throws(() => kit.box('zz'), /没有元素 zz/);
});

test('挪分区：里面的元素、贴纸和里面的自由端点一起走，两端连着元素的箭头不用写', () => {
  const writes = kit.moveBy(['s'], 50, 10);
  assert.deepEqual(touched(writes), ['a', 'b', 'free', 'k', 's']);
  const next = applied(writes);
  assert.deepEqual(at(next, 'a'), [70, 30]);
  assert.deepEqual(at(next, 'k'), [80, 20]);
  assert.deepEqual(next.element('k').on, ['a', 70, 30, 80, 20]);
  assert.deepEqual([next.element('free').from, next.element('free').to], [[250, 160], [900, 150]]);
  // 点名了的按自己的走。
  const own = applied(kit.moveTo({ s: { x: 100 }, a: { x: 0 } }));
  assert.deepEqual([at(own, 's'), at(own, 'a'), at(own, 'b')], [[100, 0], [0, 20], [240, 40]]);
});

test('点名挪箭头：挪它的自由端点，连着元素的那一端不写', () => {
  assert.deepEqual(kit.moveBy(['free', 'ab'], 0, 5), [{ op: 'update', path: 'elements/free', patch: { from: [200, 155], to: [900, 155] } }]);
});

test('贴纸跟着贴着的元素走', () => {
  const writes = kit.moveBy(['a'], 0, 100);
  assert.deepEqual(touched(writes), ['a', 'k']);
  assert.deepEqual(at(applied(writes), 'k'), [30, 110]);
});

test('一行、一列、网格、等距、对齐', () => {
  const row = applied(kit.row(['a', 'b', 'c'], { gap: 10 }));
  assert.deepEqual(['a', 'b', 'c'].map((id) => at(row, id)), [[20, 0], [130, 0], [220, 0]]);
  const centered = applied(kit.row(['a', 'b'], { gap: 10, x: 0, y: 0, align: 'center' }));
  assert.deepEqual([at(centered, 'a'), at(centered, 'b')], [[0, 0], [110, 10]]);
  const column = applied(kit.column(['a', 'b'], { gap: 10, align: 'right' }));
  assert.deepEqual([at(column, 'a'), at(column, 'b')], [[20, 20], [40, 90]]);
  const grid = applied(kit.grid(['a', 'b', 'c'], { columns: 2, gap: 10, x: 0, y: 300 }));
  assert.deepEqual(['a', 'b', 'c'].map((id) => at(grid, id)), [[0, 300], [110, 300], [0, 370]]);
  const spread = applied(kit.spread(['c', 'a', 'b']));
  assert.equal(spread.box('b').x - (spread.box('a').x + 100), spread.box('c').x - (spread.box('b').x + 80));
  assert.deepEqual([at(spread, 'a'), at(spread, 'c')], [at(kit, 'a'), at(kit, 'c')]);
  const bottom = applied(kit.align(['a', 'b', 'c'], 'bottom'));
  assert.deepEqual(['a', 'b', 'c'].map((id) => bottom.box(id).y + bottom.box(id).h), [80, 80, 80]);
  assert.throws(() => kit.align(['a'], 'diagonal'), /不认识的对齐/);
  // 几个编号的数组当一整块排。
  const block = applied(kit.row([['a', 'b'], 'c'], { gap: 10 }));
  assert.equal(block.box('b').x - block.box('a').x, 120);
  assert.equal(block.box('c').x, 230);
});

test('取值就是现状时一条也不交', () => {
  assert.deepEqual(kit.row(['a', 'b'], { gap: 20, align: 'keep' }), []);
  assert.deepEqual(kit.scalePositions(['a', 'b', 'c'], 1), []);
  assert.deepEqual(kit.resize(['a', 't', 'c'], 1), []);
  assert.deepEqual(kit.emphasize(['a', 'b'], 0), []);
  assert.deepEqual(kit.jitter(['a', 'b', 'c', 't'], { amount: 0 }), []);
  assert.deepEqual(kit.recolor(['a'], 'blue'), []);
  assert.deepEqual(kit.texts({ t: '没有宽高' }), []);
  assert.deepEqual(kit.refit('s', []), []);
  assert.deepEqual(kit.set('a', { color: 'blue', solid: null }), []);
});

test('缩放位置和大小、主次：中心不动；文字改字号；改不了大小的不动', () => {
  const apart = applied(kit.scalePositions(['a', 'c'], { x: 2 }));
  assert.deepEqual([apart.box('a').x, apart.box('c').x, apart.box('a').y], [-270, 890, 20]);
  const big = applied(kit.resize(['a', 't'], 2));
  assert.deepEqual(big.box('a'), { x: -30, y: -10, w: 200, h: 120 });
  assert.equal(big.element('t').size, 32);
  assert.equal(applied(kit.resize(['t'], 1.75)).element('t').size, 'large', '字号正好是某一档时写档名');
  assert.equal(applied(kit.resize(['a'], 1000)).element('a').w, 8000);
  assert.deepEqual(kit.resize(['ab'], 2), []);
  const ranked = applied(kit.emphasize(['a', 'c'], 1));
  assert.deepEqual([ranked.element('a').w, ranked.element('c').w], [140, 85]);
});

test('颜色和文字', () => {
  const next = applied(kit.merge(kit.recolor(['a', 's', 't'], '#AA00ff'), kit.texts({ t: '换了', ab: '依赖' })));
  assert.equal(next.element('a').color, '#aa00ff');
  assert.equal(next.element('t').text, '换了');
  assert.equal(next.element('ab').label, '依赖');
  assert.throws(() => kit.recolor(['a'], 'ink'), /没有 ink 这种颜色/);
  assert.throws(() => kit.recolor(['t'], 'yellow'), /没有 yellow 这种颜色/);
  assert.equal(kit.pick(0, [1, 2, 3]), 1);
  assert.equal(kit.pick(0.6, [1, 2, 3]), 2);
  assert.equal(kit.pick(9, [1, 2, 3]), 3);
  assert.equal(kit.lerp(8, 40, 0.5), 24);
});

test('随意：同一个种子结果一样，换种子不一样，偏移和倾斜有上限', () => {
  const options = { amount: 1, seed: 3, shift: 10, turn: 4 };
  const writes = kit.jitter(['a', 'b', 'c'], options);
  assert.deepEqual(boardKit({ docs: documents }).jitter(['a', 'b', 'c'], options), writes);
  assert.notDeepEqual(kit.jitter(['a', 'b', 'c'], { ...options, seed: 4 }), writes);
  const next = applied(writes);
  for (const id of ['a', 'b', 'c']) {
    assert.ok(Math.abs(next.box(id).x - kit.box(id).x) <= 10 && Math.abs(next.box(id).y - kit.box(id).y) <= 10);
    assert.ok(Math.abs(next.element(id).turn ?? 0) <= 4);
  }
  // 加一个元素进来，别的元素的偏移不跟着变。
  assert.deepEqual(kit.jitter(['b'], options), kit.jitter(['a', 'b'], options).filter((write) => write.path === 'elements/b'));
  assert.equal(kit.random('x')(), boardKit({ docs: documents }).random('x')());
});

test('拼改动：同一路径合一条，后面的盖过前面的，和现状一样的字段去掉', () => {
  const move = kit.moveBy(['c'], 10, 0);
  const back = kit.after(move).moveBy(['c'], -10, 5);
  assert.deepEqual(kit.merge(move, back), [{ op: 'update', path: 'elements/c', patch: { y: 5 } }]);
  assert.deepEqual(kit.merge(move, kit.recolor(['c'], 'pink'))[0].patch, { x: 610, color: 'pink' });
  assert.deepEqual(kit.merge([{ op: 'update', path: 'elements/a', patch: { turn: 3 } }], [{ op: 'update', path: 'elements/a', patch: { turn: null } }]), []);
  assert.deepEqual(kit.merge(move, [{ op: 'delete', path: 'elements/c' }], move), [{ op: 'delete', path: 'elements/c' }]);
  const set = kit.merge([{ op: 'set', path: 'elements/new', data: { x: 1 } }], [{ op: 'update', path: 'elements/new', patch: { y: 2 } }]);
  assert.deepEqual(set, [{ op: 'set', path: 'elements/new', data: { x: 1, y: 2 } }]);
});

test('先改大小再排布；量过的大小跟着换算', () => {
  const sized = kit.resize(['a'], 2);
  const writes = kit.merge(sized, kit.after(sized).row(['a', 'b'], { gap: 10, x: 0 }));
  assert.equal(applied(writes).box('b').x, 210);
  const measured = boardKit({ docs: documents, boxes: { t: { w: 100, h: 20 } } });
  assert.deepEqual([measured.after(measured.resize(['t'], 2)).box('t').w, measured.after(measured.texts({ t: '短' })).box('t').w], [200, 16]);
});

test('分区跟着内容变大变小，四边的留白不变', () => {
  const moves = kit.row(['a', 'b'], { gap: 120 });
  const next = applied(kit.merge(moves, kit.refit('s', moves)));
  assert.deepEqual(next.box('s'), { x: 0, y: 0, w: 500, h: 200 });
});

test('只凭源码就能用：自己的，加 uses 里写着的', () => {
  const uses = Object.entries(boardKit.uses).map(([name, use]) => `const ${name} = ${use};`).join('\n');
  const rebuilt = new Function(`${uses}\nreturn (${boardKit.toString()})`)()({ docs: Object.fromEntries(documents) });
  const calls = (k) => {
    const sized = k.emphasize(['a', 't'], 0.5);
    return [
      k.row(['a', 'b'], { gap: 3 }), k.column(['a', 'b']), k.grid(['a', 'b', 'c']), k.spread(['a', 'b', 'c']), k.align(['a', 'b'], 'vcenter'),
      k.scalePositions(['a', 'c'], 2), k.moveTo({ s: { x: 5 } }), k.recolor(['a'], 'pink'), k.texts({ t: 'x' }), k.jitter(['a'], { amount: 1 }),
      k.merge(sized, k.after(sized).refit('s', sized)), k.ids(), k.box('ab'), k.box('free'),
      k.along(['a', 'b', 'c'], k.circle(), { turn: 1 }), k.along(['a', 'b'], k.arch()), k.along(['a', 'b'], k.wave()),
      k.toward(sized, 0.5), k.makeRoom(sized), k.overlaps(), k.overlaps(sized),
    ];
  };
  assert.deepEqual(calls(rebuilt), calls(kit));
});

// ---- 走到一半、沿曲线摆、腾地方、查重叠 ----

// 带种子的样本：跑起来每次一样，出了事能复现。
function sampler(seed) {
  const next = boardKit({ docs: {} }).random(seed);
  const between = (min, max) => min + next() * (max - min);
  const whole = (min, max) => Math.floor(between(min, max + 1));
  return { next, between, whole, one: (list) => list[whole(0, list.length - 1)] };
}
// 高矮宽窄不一的一批元素，随手散着放（可以互相压着：算法不许指望原来是整齐的）。
function scattered(random, count) {
  const elements = {};
  for (let index = 0; index < count; index += 1) {
    const at = { x: Math.round(random.between(-300, 900)), y: Math.round(random.between(-200, 600)) };
    elements[`e${index}`] = random.one([
      { type: 'note', ...at, w: random.whole(120, 260), h: 180, color: 'yellow', text: '一段话'.repeat(random.whole(1, 60)), tilt: random.whole(-2, 2) },
      { type: 'shape', kind: 'rect', ...at, w: random.whole(80, 320), h: random.whole(60, 220), color: 'blue', text: '' },
      { type: 'text', ...at, text: '一行字'.repeat(random.whole(1, 6)), size: random.one(['body', 'large', 'title']), color: 'ink' },
    ]);
  }
  return elements;
}
const gapsOf = (k, ids) => ids.flatMap((id, index) => ids.slice(index + 1).map((other) => ({ pair: `${id}×${other}`, gap: separation(shapeOf(k, id), shapeOf(k, other)) })));
const middle = (frame) => [frame.x + frame.w / 2, frame.y + frame.h / 2];
const near = (a, b, slack, label) => assert.ok(Math.abs(a - b) <= slack, `${label}：${a} 和 ${b}`);

test('沿曲线摆：任意高矮、任意曲线都不压，间距不小于 gap，中心或左上角不动', () => {
  for (let round = 0; round < 60; round += 1) {
    const random = sampler(`along-${round}`);
    const count = random.whole(2, 14);
    const elements = scattered(random, count);
    const docs = board(elements);
    const k = boardKit({ docs });
    const names = Object.keys(elements);
    const curve = random.one([k.circle(), k.arch(random.between(0, 0.8)), k.wave(random.between(0.02, 0.4), random.one([0.5, 1, 1.5, 2])), (t) => ({ x: Math.cos(t * 4) * (1 + t), y: Math.sin(t * 4) * (1 + t) })]);
    const gap = random.whole(0, 80);
    const turn = random.one([0, 0.3, 1]);
    const anchor = random.one(['center', 'top-left']);
    const writes = k.along(names, curve, { gap, turn, anchor });
    const next = applied(writes, docs);
    const label = `第 ${round} 组（${count} 个，gap ${gap}，turn ${turn}）`;
    for (const { pair, gap: apart } of gapsOf(next, names)) assert.ok(apart >= gap - 0.5, `${label}：${pair} 只隔 ${apart}`);
    // 按画出来占的地方比。
    const drawn = (kit) => {
      const points = names.flatMap((id) => shapeOf(kit, id));
      const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    };
    const [was, now] = [drawn(k), drawn(next)];
    if (anchor === 'center') middle(was).forEach((value, index) => near(value, middle(now)[index], 1.5, label));
    else {
      near(was.x, now.x, 1.5, label);
      near(was.y, now.y, 1.5, label);
    }
    for (const id of names) {
      const degrees = next.element(id).turn ?? 0;
      assert.ok(Math.abs(degrees) <= 90 * turn + 0.5, `${label}：${id} 转了 ${degrees}`);
      assert.deepEqual([next.box(id).w, next.box(id).h], [k.box(id).w, k.box(id).h], `${label}：只挪位置`);
    }
  }
});

test('沿曲线摆：顺序、间隔、闭合，写错了说清楚', () => {
  const docs = board(Object.fromEntries(['a', 'b', 'c', 'd'].map((id, index) => [id, shape(index * 120, 0)])));
  const k = boardKit({ docs });
  const names = ['a', 'b', 'c', 'd'];
  const line = applied(k.along(names, (t) => ({ x: t, y: 0 }), { gap: 20 }), docs);
  assert.deepEqual(names.map((id) => line.box(id).x - line.box('a').x), [0, 121, 242, 363]);
  // 圆从正上方起顺时针，跟着弯时两侧竖过来、上下是正的，不倒着。
  const round = applied(k.along(names, k.circle(), { turn: 1 }), docs);
  const [a, b, c, d] = names.map((id) => middle(round.box(id)));
  assert.ok(a[1] < b[1] && b[0] > c[0] && c[1] > d[1] && d[0] < a[0], '顺时针');
  assert.deepEqual(names.map((id) => Math.abs(round.element(id).turn ?? 0)), [0, 90, 0, 90]);
  // turn 0 把原来歪着的也扶正。
  const tilted = board({ a: shape(0, 0, { turn: 30 }), b: shape(300, 0) });
  assert.equal(applied(boardKit({ docs: tilted }).along(['a', 'b'], (t) => ({ x: t, y: 0 })), tilted).element('a').turn, undefined);
  assert.deepEqual(k.along([], k.circle()), []);
  assert.throws(() => k.along(names, 'circle'), /第二个参数是曲线函数/);
  assert.throws(() => k.along(names, k.circle(), { anchor: 'left' }), /不认识的 anchor/);
  assert.throws(() => k.along(names, () => ({ x: 1, y: 1 })), /只是一个点/);
  assert.throws(() => k.along(names, (t) => ({ x: t })), /没有给出/);
  assert.throws(() => k.along(names, (t) => ({ x: Math.abs(t - 0.5), y: 0 })), /几乎重合/);
});

test('挪到紧挨着 0 的地方交出的是 0，不是 -0', () => {
  const docs = board({ a: shape(20, 20) });
  const [write] = boardKit({ docs }).moveTo({ a: { x: -0.001 } });
  assert.ok(Object.is(write.patch.x, 0));
});

test('走到一半：0 一点不变，1 就是目标，中间按比例、颜色文字过半才换', () => {
  const target = [
    { op: 'update', path: 'elements/a', patch: { x: 220, w: 200, turn: -350, color: 'pink', text: '新' } },
    { op: 'update', path: 'elements/t', patch: { size: 'title' } },
    { op: 'update', path: 'elements/free', patch: { from: [300, 150] } },
    { op: 'set', path: 'elements/new', data: shape(0, 500) },
    { op: 'delete', path: 'elements/c' },
  ];
  assert.deepEqual(kit.toward(target, 0), []);
  assert.deepEqual(kit.toward(target, -1), []);
  assert.deepEqual(kit.toward(target, 1), kit.merge(target));
  assert.deepEqual(kit.toward(target, 7), kit.merge(target));
  const half = applied(kit.toward(target, 0.5));
  assert.deepEqual([half.element('a').x, half.element('a').w, half.element('a').turn, half.element('a').color, half.element('a').text], [120, 150, 5, 'blue', '']);
  assert.equal(half.element('t').size, 32, '字号按像素过渡：16 到 48');
  assert.deepEqual(half.element('free').from, [250, 150]);
  assert.equal(half.element('new'), undefined);
  assert.ok(half.element('c'));
  const most = applied(kit.toward(target, 0.6));
  assert.deepEqual([most.element('a').color, most.element('a').text], ['pink', '新']);
  assert.ok(most.element('new'));
  assert.equal(most.element('c'), undefined);
  // 目标里「去掉转角」也是走过去的；set 一个已有的元素按逐字段走。
  const turned = board({ a: shape(0, 0, { turn: 40 }) });
  const back = boardKit({ docs: turned });
  assert.equal(applied(back.toward([{ op: 'update', path: 'elements/a', patch: { turn: null } }], 0.5), turned).element('a').turn, 20);
  assert.equal(applied(back.toward([{ op: 'set', path: 'elements/a', data: shape(100, 0, { turn: 40 }) }], 0.25), turned).element('a').x, 25);
});

test('走到一半：随机目标下每一档都写得进，位置一直在起点和终点之间', () => {
  for (let round = 0; round < 30; round += 1) {
    const random = sampler(`toward-${round}`);
    const elements = scattered(random, random.whole(2, 8));
    const docs = board(elements);
    const k = boardKit({ docs });
    const names = Object.keys(elements);
    const target = k.merge(k.along(names, k.arch(0.5), { turn: 1 }), k.jitter(names, { amount: 1, seed: round, shift: 30, turn: 20 }));
    const goal = applied(target, docs);
    assert.deepEqual(k.toward(target, 0), []);
    for (const t of [0.05, 0.3, 0.5, 0.75, 0.95]) {
      const now = applied(k.toward(target, t), docs);
      for (const id of names) {
        for (const axis of ['x', 'y']) {
          const [from, to, value] = [k.element(id)[axis], goal.element(id)[axis], now.element(id)[axis]];
          near(value, from + (to - from) * t, 0.6, `第 ${round} 组 ${id}.${axis} t=${t}`);
        }
      }
    }
  }
});

test('查重叠：算上倾斜；分区里的、垫底的牌子、贴纸贴着的不算', () => {
  const docs = board({
    s: { type: 'container', x: 0, y: 0, w: 600, h: 300, color: 'white', text: '区' },
    a: shape(20, 20),
    b: shape(110, 20), // 和 a 压 10px
    c: shape(560, 20), // 伸出分区
    d: shape(20, -70, { h: 60 }), // 压在分区标题上
    k: { type: 'sticker', x: 100, y: 10, w: 48, h: 48, glyph: '🙂', on: ['a', 20, 20, 100, 10] },
    back: shape(-20, 400, { w: 300, h: 100 }),
    words: { type: 'text', x: 0, y: 420, text: '底牌上的字', size: 'body', color: 'ink' },
  });
  const k = boardKit({ docs });
  const pairs = (list) => list.map(({ a, b }) => `${a}×${b}`).sort();
  assert.deepEqual(pairs(k.overlaps()), ['a×b', 'b×k', 's×c', 's×d']);
  assert.deepEqual(k.overlaps(['a', 'b']), [{ a: 'a', b: 'b', depth: 10 }]);
  assert.deepEqual(k.overlaps(['a', 'k']), []);
  assert.deepEqual(k.overlaps(['back', 'words']), []);
  // 改动套上之后再查；把改动直接当第一个参数给也行。
  const apart = k.moveBy(['b'], 40, 0);
  assert.deepEqual(k.overlaps(['a', 'b'], apart), []);
  assert.deepEqual(pairs(k.overlaps(apart)), ['s×c', 's×d']);
  // 两个正方块对角放着，横竖看不压，转 45 度就压上了。
  const diamonds = board({ p: shape(0, 0, { h: 100 }), q: shape(105, 0, { h: 100 }) });
  const d = boardKit({ docs: diamonds });
  assert.deepEqual(d.overlaps(), []);
  assert.equal(d.overlaps([{ op: 'update', path: 'elements/p', patch: { turn: 45 } }]).length, 1);
  // 垫底的要画在下面：画在上面盖住别的，算压住。
  const covered = board({ words: { type: 'text', x: 0, y: 0, text: '字', size: 'body', color: 'ink' }, lid: shape(-20, -20, { w: 200, h: 100 }) });
  assert.equal(boardKit({ docs: covered }).overlaps().length, 1);
});

test('腾地方：推开分区时，撑大后才盖住它的元素不被一起带走', () => {
  const docs = board({ a: shape(969, 408, { w: 189, h: 128 }), s: { type: 'container', x: 969, y: 572, w: 352, h: 431, color: 'white', text: '' } });
  const k = boardKit({ docs });
  const writes = k.makeRoom(k.set('a', { w: 252, h: 393 }));
  const next = k.after(writes);
  assert.equal(next.box('a').y, 408, '变大的那个留在原处');
  assert.ok(next.box('s').y >= 408 + 393);
  assert.deepEqual(next.overlaps(), []);
  // 改动里挪进分区的、新加进去的，照样跟着分区走。
  const c = boardKit({ docs: board({ big: shape(0, 0, { w: 300, h: 100 }), s: { type: 'container', x: 0, y: 200, w: 400, h: 200, color: 'white', text: '' }, out: shape(900, 0) }) });
  const changes = c.merge(c.set('big', { h: 300 }), c.moveTo({ out: { x: 20, y: 260 } }), [{ op: 'set', path: 'elements/new', data: shape(200, 260) }]);
  const after = c.after(c.makeRoom(changes));
  assert.deepEqual(after.members('s').sort(), ['new', 'out']);
  assert.ok(after.box('s').y >= 300);
});

test('腾地方（随机样本）：本来谁也不压谁，变大之后照样不压、成员不掉出分区', () => {
  let seed = 11;
  const int = (low, high) => low + ((seed = (seed * 48271) % 2147483647) % (high - low + 1));
  const hit = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  const within = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
  for (let round = 0; round < 400; round += 1) {
    const placed = [];
    const put = (make, fits) => {
      for (let tries = 0; tries < 40; tries += 1) {
        const one = make();
        if (placed.every((other) => !hit(other, one) || fits(other, one))) return placed.push(one);
      }
      return 0;
    };
    const sections = int(0, 2);
    for (let i = 0; i < sections; i += 1) put(() => ({ id: `s${i}`, section: true, x: int(0, 1200), y: int(0, 900), w: int(300, 700), h: int(200, 500) }), () => false);
    for (let i = 0; i < 12; i += 1) put(() => ({ id: `n${i}`, section: false, x: int(0, 1800), y: int(0, 1400), w: int(40, 220), h: int(30, 160) }), (other, one) => other.section && within(other, one));
    const docs = board(Object.fromEntries(placed.map(({ id, section, ...rect }) => [id, section ? { type: 'container', ...rect, color: 'white', text: '' } : { ...shape(rect.x, rect.y), ...rect }])));
    const items = placed.filter((one) => !one.section);
    const target = items[int(0, items.length - 1)];
    const k = boardKit({ docs });
    const next = k.after(k.makeRoom(k.set(target.id, { w: target.w + int(0, 300), h: target.h + int(0, 300) })));
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const [a, b] = [placed[i], placed[j]];
        const [first, second] = [next.box(a.id), next.box(b.id)];
        if (a.section && within(a, b)) assert.ok(within(first, second), `第 ${round} 组：${b.id} 掉出了 ${a.id}`);
        else assert.ok(!hit(first, second), `第 ${round} 组：${a.id} 和 ${b.id} 压住了`);
      }
    }
  }
});

test('腾地方：挪到原来在下面的内容身上、让开一段又撞上的，都接着让', () => {
  const footer = { type: 'text', x: 0, y: 200, text: '脚注脚注脚注脚注脚注脚注脚注脚注脚注', size: 'body', color: 'ink' };
  const k = boardKit({ docs: board({ a: shape(0, 0), b: shape(200, 0), c: shape(400, 0), f: footer }) });
  // b 下到第二行把脚注推下去，c 下到第三行正好落在脚注让开后的位置。
  const next = k.after(k.makeRoom(k.moveTo({ b: { x: 0, y: 152 }, c: { x: 0, y: 270 } })));
  assert.ok(next.box('f').y >= 270 + 60);
  assert.deepEqual([next.box('b').y, next.box('c').y], [152, 270]);
  // 直接落在脚注下半截。
  assert.ok(k.after(k.makeRoom(k.moveTo({ c: { x: 0, y: 210 } }))).box('f').y >= 290);
  // 整个落在大底牌上：垫在卡片下面的不动；画在卡片上面的会盖住它，要让开。
  const plate = shape(0, 200, { w: 400, h: 300 });
  for (const [order, stays] of [[['f', 'a'], true], [['a', 'f'], false]]) {
    const p = boardKit({ docs: board(Object.fromEntries(order.map((id) => [id, id === 'f' ? plate : shape(0, 0)]))) });
    const moved = p.makeRoom(p.moveTo({ a: { x: 40, y: 240 } }));
    assert.equal(p.after(moved).box('f').y === 200, stays);
    assert.deepEqual(p.overlaps(moved), []);
  }
  // 中心落进分区的算挪进去的：分区不让（让了会连它一起带走）。
  const s = boardKit({ docs: board({ a: shape(0, 0), s: { type: 'container', x: 0, y: 200, w: 400, h: 300, color: 'white', text: '' } }) });
  assert.deepEqual(s.makeRoom(s.moveTo({ a: { x: 40, y: 190 } })).map((write) => write.path), ['elements/a']);
});

test('腾地方（随机样本）：一排卡片横着拉开、往下错行，下面的内容让开', () => {
  let seed = 5;
  const int = (low, high) => low + ((seed = (seed * 48271) % 2147483647) % (high - low + 1));
  const hit = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  for (let round = 0; round < 500; round += 1) {
    const h = int(60, 180);
    const cards = Array.from({ length: int(2, 9) }, (_, i) => ({ id: `c${i}`, x: i * 200, y: 0, w: 160, h }));
    const below = [];
    for (let i = 0, y = h + int(8, 120), count = int(1, 3); i < count; i += 1) {
      below.push({ id: `f${i}`, x: int(0, 400), y, w: int(60, 500), h: int(20, 120) });
      y += below.at(-1).h + int(0, 60);
    }
    const scale = int(4, 30);
    const right = [];
    const moves = {};
    let day = 0;
    for (const card of cards) {
      const x = day * scale;
      day += int(0, 40);
      let lane = right.findIndex((edge) => x >= edge + 24);
      if (lane < 0) lane = right.length;
      right[lane] = x + card.w;
      moves[card.id] = { x, y: lane * (h + 32) };
    }
    const all = [...cards, ...below];
    const k = boardKit({ docs: board(Object.fromEntries(all.map(({ id, ...rect }) => [id, { ...shape(rect.x, rect.y), ...rect }]))) });
    const writes = k.makeRoom(k.moveTo(moves));
    const next = k.after(writes);
    for (const card of cards) assert.deepEqual([next.box(card.id).x, next.box(card.id).y], [moves[card.id].x, moves[card.id].y], `第 ${round} 组：${card.id} 没停在指定的位置`);
    assert.deepEqual(k.overlaps(writes), [], `第 ${round} 组`);
  }
});

test('腾地方（随机样本）：只挪一块到任意地方，原来在它下面、右边的都不被它压住', () => {
  let seed = 3;
  const int = (low, high) => low + ((seed = (seed * 48271) % 2147483647) % (high - low + 1));
  const hit = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  for (let round = 0; round < 500; round += 1) {
    const placed = [];
    for (let i = 0; i < 10; i += 1) {
      for (let tries = 0; tries < 40; tries += 1) {
        const one = { id: `n${i}`, x: int(0, 1200), y: int(0, 1100), w: int(40, 220), h: int(30, 160) };
        if (placed.every((other) => !hit(other, one))) { placed.push(one); break; }
      }
    }
    const moved = placed[int(0, placed.length - 1)];
    const k = boardKit({ docs: board(Object.fromEntries(placed.map(({ id, ...rect }) => [id, { ...shape(rect.x, rect.y), ...rect }]))) });
    const writes = k.makeRoom(k.moveTo({ [moved.id]: { x: int(0, 1200), y: int(0, 1300) } }));
    const after = new Set(placed.filter((one) => one !== moved && (one.y >= moved.y + moved.h || one.x >= moved.x + moved.w)).map((one) => one.id));
    const bad = k.overlaps(writes).filter(({ a, b }) => (a === moved.id && after.has(b)) || (b === moved.id && after.has(a)));
    assert.deepEqual(bad, [], `第 ${round} 组`);
  }
});

test('turn: 0 和没有 turn 一样：不出改动；本来转着的会去掉', () => {
  const k = boardKit({ docs: board({ a: shape(0, 0), b: shape(200, 0, { turn: 90 }) }) });
  assert.deepEqual(k.set('a', { turn: 0 }), []);
  assert.deepEqual(k.merge([{ op: 'update', path: 'elements/a', patch: { turn: 0 } }]), []);
  assert.deepEqual(k.set('b', { turn: 0 }), [{ op: 'update', path: 'elements/b', patch: { turn: null } }]);
  assert.deepEqual(k.merge([{ op: 'update', path: 'elements/b', patch: { turn: 0 } }]), [{ op: 'update', path: 'elements/b', patch: { turn: null } }]);
});

test('查重叠：一样大的叠在一起、分区长大把外面的吞进去，都算', () => {
  const docs = board({
    s: { type: 'container', x: 0, y: 0, w: 400, h: 200, color: 'white', text: '区' },
    a: shape(20, 20),
    b: shape(140, 20),
    out: { type: 'text', x: 20, y: 300, text: '外面的说明', size: 'body', color: 'ink' },
    big: shape(600, 0, { w: 200, h: 100 }),
    tag: shape(620, 200, { w: 80, h: 40 }),
  });
  const k = boardKit({ docs });
  const pairs = (list) => list.map(({ a, b }) => `${a}×${b}`);
  assert.deepEqual(k.overlaps(), []);
  assert.deepEqual(pairs(k.overlaps(k.moveTo({ b: { x: 20, y: 20 } }))), ['a×b']);
  assert.deepEqual(pairs(k.overlaps(k.set('s', { h: 500 }))), ['s×out']);
  assert.deepEqual(pairs(k.overlaps(k.set('big', { h: 400 }))), ['big×tag'], '形状长大盖住原来不在它上面的，也算');
  // 特意挪进分区、挪到大形状上的不算；里面的成员跟着分区长大也不算。
  assert.deepEqual(k.overlaps(k.moveTo({ out: { x: 260, y: 120 } })), []);
  assert.deepEqual(k.overlaps(k.moveTo({ tag: { x: 660, y: 30 } })), []);
  assert.deepEqual(k.overlaps(k.set('s', { w: 450 })), []);
});

test('腾地方：分区撑开，下面和右边的整体让开，没动过的内容之间相对位置不变', () => {
  const docs = board({
    head: { type: 'text', x: 0, y: -90, text: '上面的标题', size: 'body', color: 'ink' },
    s: { type: 'container', x: 0, y: 0, w: 400, h: 200, color: 'white', text: '区' },
    a: shape(20, 20),
    b: shape(140, 20),
    foot: shape(0, 230),
    far: shape(200, 420),
    side: shape(430, 60),
    ab: { type: 'arrow', from: 'a', to: 'foot', head: 'end', dash: false, color: 'ink' },
  });
  const k = boardKit({ docs });
  assert.deepEqual(k.makeRoom([]), []);
  assert.deepEqual(k.makeRoom(k.moveBy(['a'], 0, 0)), []);
  const writes = k.moveBy(['b'], 200, 150);
  const next = applied(k.makeRoom(writes), docs);
  // 装不下了才撑开：超出的那一边留白按原来的，最多 48。
  assert.deepEqual(next.box('s'), { x: 0, y: 0, w: 488, h: 278 });
  assert.deepEqual(at(next, 'foot'), [0, 308], '原来隔 30，还隔 30');
  assert.deepEqual(at(next, 'far'), [200, 498], '更下面的一起挪');
  assert.deepEqual(at(next, 'side'), [518, 60], '右边原来隔 30，还隔 30');
  assert.deepEqual(at(next, 'head'), [0, -90], '上面的不动');
  // 把结果再拼一次不变；装得下时分区不动（不缩）。
  assert.deepEqual(k.merge(writes, k.makeRoom(writes)), k.makeRoom(writes));
  assert.deepEqual(touched(k.makeRoom(k.moveBy(['b'], -10, 0))), ['b']);
  // 自己先 refit 过的，照 refit 的大小让位。
  const fitted = k.merge(writes, k.refit('s', writes));
  const loose = applied(k.makeRoom(fitted), docs);
  assert.deepEqual([loose.box('s').w, loose.box('s').h, loose.element('foot').y], [600, 350, 380]);
  // 原来离得远的，够得开就不动。
  const roomy = board({ a: shape(0, 0), below: shape(0, 400) });
  const r = boardKit({ docs: roomy });
  assert.deepEqual(touched(r.makeRoom(r.resize(['a'], 2))), ['a']);
});

test('腾地方：随机长大之后，原来不压的还是不压', () => {
  for (let round = 0; round < 40; round += 1) {
    const random = sampler(`room-${round}`);
    const elements = {};
    const [columns, rows] = [random.whole(1, 3), random.whole(2, 4)];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) elements[`e${row}_${column}`] = shape(column * 300 + random.whole(0, 40), row * 220 + random.whole(0, 30), { w: random.whole(100, 240), h: random.whole(60, 180) });
    }
    const docs = board(elements);
    const k = boardKit({ docs });
    const names = Object.keys(elements);
    const grown = [random.one(names)];
    const writes = k.merge(grown.flatMap((id) => k.set(id, { w: k.box(id).w + random.whole(0, 300), h: k.box(id).h + random.whole(0, 300) })));
    const next = applied(k.makeRoom(writes), docs);
    for (const { pair, gap } of gapsOf(next, names)) assert.ok(gap >= -0.5, `第 ${round} 组长大 ${grown}：${pair} 压了 ${-gap}`);
    assert.deepEqual(next.overlaps(), [], `第 ${round} 组`);
  }
});

test('主次的倍率可以指定，默认最主要 1.4 倍、最次要 0.85 倍', () => {
  const next = applied(kit.emphasize(['a', 'c'], 1, { first: 1.2, last: 1 }));
  assert.deepEqual([next.element('a').w, next.element('c').w], [120, 100]);
  const half = applied(kit.emphasize(['a', 'c'], 0.5));
  assert.deepEqual([half.element('a').w, half.element('c').w], [120, 93]);
});

test('分区按转过之后的样子撑开', () => {
  const moves = kit.set('a', { turn: 45 });
  const next = applied(kit.merge(moves, kit.refit('s', moves)));
  const frame = next.box('s');
  for (const [x, y] of shapeOf(next, 'a')) assert.ok(x >= frame.x && y >= frame.y && x <= frame.x + frame.w && y <= frame.y + frame.h);
});

test('腾地方：换了字变大的照样被推开；别的元素挪进来时原来在那儿的往下让', () => {
  const words = (y, text) => ({ type: 'text', x: 0, y, text, size: 'body', color: 'ink' });
  const docs = board({ head: words(0, '标题'), body: words(30, '正文'), a: shape(0, 200), b: shape(120, 200) });
  const k = boardKit({ docs });
  // 标题变大、正文同时换了字：正文没挪地方，照样往下让。
  const louder = k.merge(k.set('head', { size: 'huge' }), k.texts({ body: '换过的正文' }));
  assert.deepEqual(applied(k.makeRoom(louder), docs).overlaps(), []);
  // 两张卡片挪到正文的位置上：标题不动，正文让到卡片下面。
  const up = k.row(['a', 'b'], { gap: 20, x: 0, y: 30 });
  const next = applied(k.makeRoom(up), docs);
  assert.deepEqual(at(next, 'head'), [0, 0]);
  assert.equal(next.box('body').y, 30 + 60 + 24);
  assert.deepEqual(next.overlaps(), []);
});

test('没量过的表格只估一次：改过之后的 kit 接着用，换了字、列宽、字号才重估', () => {
  const table = (more) => ({ type: 'table', x: 0, y: 0, cols: { a: { at: 1 }, b: { at: 2, w: 200 } }, rows: { r: { at: 1, a: '一二三', b: 'words' } }, ...more });
  const docs = board({ t: table(), a: shape(0, 400) });
  const data = docs.get('elements/t');
  let reads = 0;
  const rows = new Proxy(data.rows, { ownKeys: (target) => ((reads += 1), Reflect.ownKeys(target)) });
  const k = boardKit({ docs: new Map([...docs, ['elements/t', { ...data, rows }]]) });
  const first = k.box('t');
  const once = reads;
  assert.ok(once > 0);
  assert.deepEqual(k.after(k.moveBy(['t'], 50, 0)).box('t'), { ...first, x: 50 });
  assert.equal(reads, once, '只挪了地方不重估');
  assert.equal(k.after(k.set('t', { cols: { b: { w: 300 } } })).box('t').w, first.w + 100);
  assert.ok(k.after(k.set('t', { size: 'title' })).box('t').h > first.h);
  assert.ok(k.after(k.set('t', { rows: { r: { a: '一\n二\n三' } } })).box('t').h > first.h);
  assert.deepEqual(k.box('t'), first);
  reads = 0;
  assert.deepEqual(boardKit({ docs: new Map([...docs, ['elements/t', { ...data, rows }]]), boxes: { t: { x: 0, y: 0, w: 9, h: 8 } } }).box('t'), { x: 0, y: 0, w: 9, h: 8 });
  assert.equal(reads, 0, '量过的不估');
});

test('锁着的推不动：整块拉开到 1.6，别的绕开它，没有一对压住，锁着的一动不动', async () => {
  const note = (x, y, more) => ({ type: 'note', x, y, w: 180, h: 100, color: 'yellow', text: '便签', ...more });
  const zone = (x, y, text) => ({ type: 'container', x, y, w: 460, h: 380, color: 'white', text });
  const docs = board({
    z1: zone(40, 40, '摊位'), z2: zone(560, 40, '宣传'),
    a: note(60, 100), b: note(280, 100), c: note(60, 260), d: note(580, 100), e: note(800, 100), f: note(580, 260),
    title: { type: 'text', x: 40, y: -60, text: '排期', size: 'title', color: 'ink', locked: true },
    free: note(40, 480), paid: note(280, 480, { locked: true }), s1: shape(520, 480), s2: shape(760, 480),
  });
  const k = boardKit({ docs });
  const locked = k.ids((data) => data.locked === true);
  assert.deepEqual([locked, k.overlaps()], [['title', 'paid'], []]);
  // 锁着的照样写得出来：页面套的时候跳过它，靠这一条说「有几个锁着的没动」。
  assert.deepEqual(touched(k.set('paid', { color: 'pink' })), ['paid']);
  const settled = (writes) => applied(writes.filter(({ path }) => docs.get(path)?.locked !== true), docs);
  const check = (writes, label) => {
    const next = settled(writes);
    assert.deepEqual(next.overlaps().map(({ a, b }) => `${a}×${b}`), [], label);
    for (const id of locked) assert.deepEqual(next.element(id), k.element(id), label);
  };
  // 推人的时候不推锁着的：上面的分区长高，正下方那张锁着，是分区让开它。
  const taller = k.makeRoom(k.set('z1', { h: 560 }));
  assert.deepEqual(touched(taller).filter((id) => locked.includes(id)), []);
  check(taller, '分区长高');
  // 做法里给人的那段代码，照抄了拖到头。
  const asks = await readFile(new URL('../plugin/skills/board/references/asks.md', import.meta.url), 'utf8');
  const source = asks.match(/^function \(\{ space, type, color \}[\s\S]*?^\}$/m)[0];
  const whole = (0, eval)(`(${source})`);
  for (const space of [1, 1.3, 1.6]) for (const type of [0.85, 1, 1.3]) check(whole({ space, type, color: 'keep' }, {}, k), `间距 ${space}、字 ${type}`);
  // 只拉开一个分区：它自己站着不动，只往右、往下长。
  const one = (0, eval)(`(${source.replace('PICKED = []', "PICKED = ['z2']")})`)({ space: 1.6, type: 1, color: 'keep' }, {}, k);
  const grown = settled(one).box('z2');
  assert.deepEqual([grown.x, grown.y], [560, 40]);
  assert.ok(grown.w > 460 && grown.h > 380);
  // 分区里面有锁着的：分区也站在原地，不然锁着的就落到外面去了。
  const inside = board({ ...Object.fromEntries(k.ids().map((id) => [id, k.element(id)])), e: note(800, 100, { locked: true }) });
  const held = boardKit({ docs: inside });
  const spread = whole({ space: 1.6, type: 1, color: 'keep' }, {}, held).filter(({ path }) => inside.get(path)?.locked !== true);
  const after = applied(spread, inside);
  assert.deepEqual([after.overlaps(), at(after, 'z2'), after.members('z2').includes('e')], [[], [560, 40], true]);
});
