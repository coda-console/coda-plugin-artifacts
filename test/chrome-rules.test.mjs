// 界面外框的规矩（editor-kit/src/chrome 里不碰界面的三个文件）：开合、滑动隐藏、摆在哪。
// 开合和滑动各带一段随机操作，和一份笨办法算出来的结果比。种子固定，失败时打印是第几个。
import { editorSource } from './support/editor.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantHalves } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/halves.ts';
import { commentListRoom, setCommentListHosted } from '../vendor/open-artifacts/packages/editor-kit/src/collab/comment-layout.ts';
import { BACK_MS, initialSwipe, swipe } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/swipe.ts';
import { CHROME_CSS } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/styles.ts';
import { initialState, onAdd, step } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/state.ts';
import {
  BAR_STRIP, reviewLabels, coveredOf, dockOf, EDGE, besideAsk, endsOf, stayCap, fitBar, placeAt, placeCard, placeClear, placeFloat, placeLayer, placeNear, placeStay, RIGHT_WIDTH, SEPARATOR, WIDE, isWide, blockCap, yieldOf, toastOf, toastClear,
} from '../vendor/open-artifacts/packages/editor-kit/src/chrome/place.ts';

/** 固定种子的随机数。 */
const random = (seed) => {
  let s = seed >>> 0 || 1;
  return (n) => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s % n;
  };
};
const run = (events, from = initialState) => events.reduce(step, from);
const offered = run([{ type: 'offer', block: 'comments' }, { type: 'offer', block: 'tune' }]);

const { versionTitle } = await editorSource()('editor-kit/src/collab/version-viewer');

test('同时最多一层：开新的顶掉旧的，再开同一层原样不动', () => {
  const s = run([{ type: 'layer', layer: 'name' }, { type: 'layer', layer: { tool: 'shape' } }]);
  assert.deepEqual(s.layer, { tool: 'shape' });
  assert.equal(step(s, { type: 'layer', layer: { tool: 'shape' } }), s);
});

test('同时最多一块；open 再开同一块不关，toggle 关；没人交过内容的打不开', () => {
  assert.equal(step(initialState, { type: 'open', block: 'tune' }), initialState);
  const tune = step(offered, { type: 'open', block: 'tune' });
  assert.equal(tune.block, 'tune');
  assert.equal(step(tune, { type: 'open', block: 'tune' }), tune);
  assert.equal(step(tune, { type: 'toggle', block: 'tune' }).block, null);
  assert.equal(step(tune, { type: 'open', block: 'comments' }).block, 'comments');
});

test('开全部批注把弹出去的面板收回；只有调整、只有宽的时候能弹', () => {
  const popped = run([{ type: 'open', block: 'tune' }, { type: 'pop', popped: true, wide: true }], offered);
  assert.equal(popped.popped, true);
  const all = step(popped, { type: 'open', block: 'comments' });
  assert.deepEqual([all.block, all.popped], ['comments', false]);
  assert.equal(step(all, { type: 'pop', popped: true, wide: true }).popped, false);
  assert.equal(run([{ type: 'open', block: 'tune' }, { type: 'pop', popped: true, wide: false }], offered).popped, false);
});

test('close 先收层再收块；点旁边只收层', () => {
  const both = run([{ type: 'open', block: 'tune' }, { type: 'layer', layer: 'add' }], offered);
  const one = step(both, { type: 'close' });
  assert.deepEqual([one.layer, one.block], [null, 'tune']);
  assert.equal(step(one, { type: 'close' }).block, null);
  assert.equal(step(one, { type: 'outside' }), one);
});

test('开一块时 + 那一层收掉，别的层留着', () => {
  const add = run([{ type: 'layer', layer: 'add' }, { type: 'open', block: 'tune' }], offered);
  assert.deepEqual([add.layer, add.block], [null, 'tune']);
  const name = run([{ type: 'layer', layer: 'name' }, { type: 'open', block: 'tune' }], offered);
  assert.deepEqual([name.layer, name.block], ['name', 'tune']);
});

test('＋ 里再点出来的一层：还算在 ＋ 上，开一块时一起收', () => {
  const again = run([{ type: 'layer', layer: 'add' }, { type: 'layer', layer: { tool: 'ask', add: true } }], offered);
  assert.deepEqual([again.layer, onAdd(again.layer)], [{ tool: 'ask', add: true }, true]);
  assert.equal(step(again, { type: 'open', block: 'tune' }).layer, null);
  assert.deepEqual([onAdd('add'), onAdd({ tool: 'ask' }), onAdd('name'), onAdd(null)], [true, false, false, false]);
});

test('进旧版本：说的就是眼前那一版的块留着，别的收掉', () => {
  const open = run([{ type: 'offer', block: 'layers' }, { type: 'open', block: 'layers' }], offered);
  assert.equal(step(open, { type: 'review', on: true, keep: 'layers' }).block, 'layers');
  assert.equal(step(open, { type: 'review', on: true }).block, null);
  const tune = run([{ type: 'open', block: 'tune' }], offered);
  assert.equal(step(tune, { type: 'review', on: true, keep: 'layers' }).block, null);
});

test('去了内容上：收层，窄的连块也收', () => {
  const both = run([{ type: 'open', block: 'comments' }, { type: 'layer', layer: 'near' }], offered);
  assert.deepEqual([step(both, { type: 'went', wide: true }).layer, step(both, { type: 'went', wide: true }).block], [null, 'comments']);
  assert.deepEqual([step(both, { type: 'went', wide: false }).layer, step(both, { type: 'went', wide: false }).block], [null, null]);
});

test('进旧版本那一下收层，之后再开的层不因为改了条上的字被收', () => {
  const s = run([{ type: 'layer', layer: 'name' }, { type: 'review', on: true }]);
  assert.deepEqual([s.layer, s.reviewing], [null, true]);
  const open = step(s, { type: 'layer', layer: 'near' });
  assert.equal(step(open, { type: 'review', on: true }), open);
});

test('正开着的块被撤走就关', () => {
  const s = run([{ type: 'open', block: 'tune' }, { type: 'withdraw', block: 'tune' }], offered);
  assert.equal(s.block, null);
  assert.equal(step(s, { type: 'open', block: 'tune' }).block, null);
});

test('随机开关各层各块、改宽窄、看版本：规矩始终成立，和笨办法一致', () => {
  const layers = ['name', 'add', 'near', 'menu', { tool: 'shape' }, { tool: 'pen' }, { tool: 'ask', add: true }];
  const blocks = ['tune', 'comments', 'layers'];
  for (let seed = 1; seed <= 400; seed += 1) {
    const rnd = random(seed * 7919);
    let s = initialState;
    // 笨办法：开着的东西排成一叠（块在下、层在上），另记交过内容的、弹没弹、看没看版本。
    const has = new Set();
    let stack = [];
    let popped = false;
    let reviewing = false;
    let wide = true;
    const of = (kind) => stack.find((x) => x.kind === kind);
    const drop = (kind) => { stack = stack.filter((x) => x.kind !== kind); if (kind === 'block') popped = false; };
    const put = (kind, value) => {
      if (kind === 'block') { drop('block'); if (of('layer')?.value === 'add' || of('layer')?.value?.add) drop('layer'); stack.unshift({ kind, value }); } else { drop('layer'); stack.push({ kind, value }); }
    };
    for (let i = 0; i < 60; i += 1) {
      if (rnd(8) === 0) wide = !wide;
      const block = blocks[rnd(3)];
      const e = [
        { type: 'layer', layer: layers[rnd(layers.length)] }, { type: 'drop-layer' }, { type: 'open', block }, { type: 'toggle', block },
        { type: 'offer', block }, { type: 'withdraw', block }, { type: 'pop', popped: rnd(2) === 0, wide }, { type: 'close' },
        { type: 'outside' }, { type: 'went', wide }, { type: 'review', on: rnd(2) === 0, ...(rnd(2) ? { keep: 'layers' } : {}) },
      ][rnd(11)];
      s = step(s, e);
      if (e.type === 'layer') put('layer', e.layer);
      if (e.type === 'drop-layer' || e.type === 'outside') drop('layer');
      if (e.type === 'open' && has.has(e.block) && of('block')?.value !== e.block) put('block', e.block);
      if (e.type === 'toggle') {
        if (of('block')?.value === e.block) drop('block');
        else if (has.has(e.block)) put('block', e.block);
      }
      if (e.type === 'offer') has.add(e.block);
      if (e.type === 'withdraw') { has.delete(e.block); if (of('block')?.value === e.block) drop('block'); }
      if (e.type === 'pop') popped = e.popped && e.wide && of('block')?.value === 'tune';
      if (e.type === 'close') { if (stack.length) drop(stack.at(-1).kind); }
      if (e.type === 'went') { drop('layer'); if (!e.wide) drop('block'); }
      if (e.type === 'review') { if (e.on && !reviewing) { drop('layer'); if (!e.keep || of('block')?.value !== e.keep) drop('block'); } reviewing = e.on; }
      const why = `种子 ${seed * 7919} 第 ${i} 步 ${JSON.stringify(e)}`;
      assert.deepEqual([s.layer, s.block, s.popped, s.reviewing], [of('layer')?.value ?? null, of('block')?.value ?? null, popped, reviewing], why);
      assert.ok(s.block === null || s.has.includes(s.block), why);
      assert.ok(!s.popped || s.block === 'tune', why);
    }
  }
});

const fed = (events, from = initialSwipe) => events.reduce((s, e) => swipe(s, e), from);
const at = (type, x = 0, y = 0, t = 0, id = '1') => ({ type, id, x, y, t });

test('划了藏：动了超过 8px 才藏，停下来、抬手、过多久都不自己回来', () => {
  const still = fed([at('down'), at('move', 8)]);
  assert.equal(still.hidden, false);
  const moved = fed([at('move', 9)], still);
  assert.equal(moved.hidden, true);
  assert.equal(fed([at('up', 9), { type: 'tick', t: 100_000 }], moved).hidden, true);
  // 甩出去的那一下一次移动都没报过，只有抬手的位置；两指缩放里哪一根动了都算。
  assert.equal(fed([at('down'), at('up', 0, -9)]).hidden, true);
  assert.equal(fed([at('down'), at('down', 100, 0, 1, '2'), at('move', 130, 0, 2, '2')]).hidden, true);
  // 原地点一下不藏。
  assert.equal(fed([at('down', 5, 5), at('up', 5, 5)]).hidden, false);
});

test('点空处只管出来：藏着的出来，放着的不藏', () => {
  const tapped = { type: 'tapped', t: 1 };
  assert.equal(fed([tapped]).hidden, false);
  assert.equal(fed([tapped, tapped]).hidden, false);
  const away = fed([{ type: 'swiped', t: 0 }]);
  assert.equal(away.hidden, true);
  assert.equal(fed([tapped], away).hidden, false);
  assert.equal(fed([tapped, tapped], away).hidden, false);
});

test('同一根手指只算一样：动过 8px 的只算划，没动过、够得上点空处的抬手才算点', () => {
  const up = (y, tap = true) => ({ ...at('up', 0, y), tap });
  const away = fed([{ type: 'swiped', t: 0 }]);
  for (const from of [initialSwipe, away]) {
    const why = from.hidden ? '原来藏着' : '原来露着';
    // 最后一段只在抬手时报到。
    assert.equal(fed([at('down', 0, 100), at('move', 0, 96), up(82)], from).hidden, true, why);
    // 划出去又划回原处。
    assert.equal(fed([at('down', 0, 100), at('move', 0, 130), up(100)], from).hidden, true, why);
    // 短短一点：抖了不到 8px 的照样算点。
    assert.equal(fed([at('down', 0, 100), at('move', 0, 96), up(93)], from).hidden, false, why);
    // 不够格的那一下（长按、选了字、点在能点的东西上）什么都不改。
    assert.equal(fed([at('down', 0, 100), up(100, false)], from).hidden, from.hidden, why);
  }
});

test('拖滑杆：按着就藏，松开 600ms 后回到拖之前的样子', () => {
  const hold = (held, t) => ({ type: 'hold', held, t });
  const tick = (t) => ({ type: 'tick', t });
  const freed = fed([hold(true, 0), hold(false, 100)]);
  assert.deepEqual([freed.hidden, freed.back], [true, 100 + BACK_MS]);
  assert.equal(fed([tick(99 + BACK_MS)], freed).hidden, true);
  assert.equal(fed([tick(100 + BACK_MS)], freed).hidden, false);
  // 原来就藏着的还是藏着。
  assert.equal(fed([{ type: 'swiped', t: 0 }, hold(true, 1), hold(false, 100), tick(100 + BACK_MS)]).hidden, true);
  // 等着的时候划了，留着藏；点了空处，当场出来。
  assert.equal(fed([{ type: 'swiped', t: 200 }, tick(100 + BACK_MS)], freed).hidden, true);
  assert.equal(fed([{ type: 'tapped', t: 200 }], freed).hidden, false);
  // 还按着滑杆时点了空处：松手以后出来。
  assert.equal(fed([{ type: 'swiped', t: 0 }, hold(true, 1), { type: 'tapped', t: 2 }]).hidden, true);
  // 同一个状态再报一次不重新计时。
  assert.equal(fed([hold(false, 400)], freed).back, 100 + BACK_MS);
});

test('随机手指、点按、滑杆：和照着整段经过重算的笨办法一致', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const rnd = random(seed * 104729);
    let s = initialSwipe;
    let t = 0;
    const past = [];
    // 笨办法：最后一次「划了」在最后一次「点了空处」后面就是藏着；滑杆按着、或松手还不满 600ms 也藏着。
    const replay = () => {
      const down = new Map();
      let [swipedAt, tappedAt, held, until] = [-1, -1, false, null];
      past.forEach((e, i) => {
        const from = down.get(e.id);
        const far = from !== undefined && e.x !== undefined && (e.x - from[0]) ** 2 + (e.y - from[1]) ** 2 > 64;
        if (e.type === 'down') down.set(e.id, [e.x, e.y, false]);
        if (e.type === 'move' && far) [swipedAt, from[2]] = [i, true];
        if (e.type === 'up' && from) {
          if (far) swipedAt = i;
          else if (e.tap && !from[2]) [tappedAt, until] = [i, null];
          down.delete(e.id);
        }
        if (e.type === 'swiped') swipedAt = i;
        if (e.type === 'tapped') [tappedAt, until] = [i, null];
        if (e.type === 'hold' && e.held !== held) [held, until] = [e.held, e.held ? null : e.t + 600];
        if (e.type === 'tick' && until !== null && e.t >= until) until = null;
      });
      return swipedAt > tappedAt || held || until !== null;
    };
    for (let i = 0; i < 80; i += 1) {
      t += rnd(400);
      const id = String(rnd(3));
      const e = [
        { type: 'down', id, x: rnd(14), y: rnd(14), t }, { type: 'move', id, x: rnd(14), y: rnd(14), t }, { type: 'up', id, x: rnd(14), y: rnd(14), t, tap: rnd(2) === 0 },
        { type: 'swiped', t }, { type: 'tapped', t }, { type: 'tapped', t }, { type: 'hold', held: rnd(2) === 0, t }, { type: 'tick', t }, { type: 'tick', t },
      ][rnd(9)];
      past.push(e);
      s = swipe(s, e);
      assert.equal(s.hidden, replay(), `种子 ${seed * 104729} 第 ${i} 步 ${JSON.stringify(e)}`);
    }
  }
});

test('宽窄按页面宽 640；停哪看块、宽窄、弹没弹、右边有没有常驻的一列', () => {
  assert.deepEqual([isWide(WIDE - 1), isWide(WIDE)], [false, true]);
  const at = (o) => dockOf({ block: 'tune', popped: false, wide: true, side: false, ...o });
  assert.equal(at({ block: null }), 'none');
  assert.equal(at({}), 'right');
  assert.equal(at({ wide: false, popped: true }), 'bottom');
  assert.equal(at({ popped: true }), 'float');
  assert.equal(at({ block: 'comments', popped: true }), 'right');
  assert.equal(at({ side: true }), 'bottom');
});

test('调整停右边要给内容留够宽，留不出停下面；全部批注和弹出去的小窗不受它管', () => {
  const at = (o) => dockOf({ block: 'tune', popped: false, wide: true, side: false, keeps: 640, ...o });
  assert.equal(at({ width: 640 + RIGHT_WIDTH }), 'right');
  assert.equal(at({ width: 640 + RIGHT_WIDTH - 1 }), 'bottom');
  assert.equal(at({ width: 700, block: 'comments' }), 'right');
  assert.equal(at({ width: 700, popped: true }), 'float');
  assert.equal(at({ width: 700, keeps: undefined }), 'right');
});

test('停哪：随机的块、宽窄、要留的宽，和照着规矩逐条数的一样', () => {
  const next = random(20261225);
  for (let i = 0; i < 3000; i += 1) {
    const width = 300 + next(1400);
    const o = {
      block: [null, 'tune', 'comments'][next(3)], popped: next(2) === 0, side: next(4) === 0, wide: isWide(width), width,
      keeps: next(3) === 0 ? undefined : 200 + next(900),
    };
    const roomy = o.keeps === undefined || Array.from({ length: RIGHT_WIDTH }).length + o.keeps <= width;
    let want = 'right';
    if (o.block === null) want = 'none';
    else if (!o.wide) want = 'bottom';
    else if (o.popped && o.block === 'tune') want = 'float';
    else if (o.side || (o.block === 'tune' && !roomy)) want = 'bottom';
    assert.equal(dockOf(o), want, `第 ${i} 个：${JSON.stringify(o)}`);
  }
});

test('让位：停右让 280，停下让块高、有底边再让那一条；弹出去不让', () => {
  assert.deepEqual(yieldOf({ dock: 'right', blockHeight: 0, bar: true, side: 0 }), { right: RIGHT_WIDTH, bottom: 0 });
  assert.deepEqual(yieldOf({ dock: 'bottom', blockHeight: 300, bar: true, side: 0 }), { right: 0, bottom: 300 + BAR_STRIP });
  assert.deepEqual(yieldOf({ dock: 'bottom', blockHeight: 300, bar: false, side: 0 }), { right: 0, bottom: 300 });
  assert.deepEqual(yieldOf({ dock: 'float', blockHeight: 300, bar: true, side: 0 }), { right: 0, bottom: 0 });
  assert.equal(coveredOf({ dock: 'bottom', bar: true, plus: false, touch: false }).bottom, 0);
  assert.ok(coveredOf({ dock: 'none', bar: true, plus: false, touch: false }).bottom >= 52);
  assert.deepEqual([blockCap('tune', 1000), blockCap('comments', 1000)], [400, 600]);
  assert.deepEqual([blockCap('tune', 1000, { tune: 0.6 }), blockCap('comments', 1000, { tune: 0.6 })], [600, 600], '哪一页要多一点就自己说，只管说到的那一块');
});

const item = (id, group, extra = {}) => ({ id, width: 32, group, ...extra });

test('底边放不下按 rank 收进层里；wide 的在窄处也收；收不掉就滑', () => {
  const items = [
    item('note', 0), item('shape', 0), item('image', 0, { fold: { into: 'shape', rank: 2 } }),
    item('table', 0, { wide: true, fold: { into: 'shape', rank: 1 } }), item('fit', 1), item('zoom', 1, { wide: true }),
  ];
  assert.deepEqual(fitBar(items, 1000, true), { shown: ['note', 'shape', 'image', 'table', 'fit', 'zoom'], folded: {}, scroll: false });
  assert.deepEqual(fitBar(items, 1000, false), { shown: ['note', 'shape', 'image', 'fit'], folded: { shape: ['table'] }, scroll: false });
  assert.deepEqual(fitBar(items, 96 + SEPARATOR, false), { shown: ['note', 'shape', 'fit'], folded: { shape: ['image', 'table'] }, scroll: false });
  assert.equal(fitBar(items, 10, false).scroll, true);
});

test('收进去的那颗自己也被收掉时，里面的跟着走', () => {
  const items = [item('a', 0), item('b', 0, { fold: { into: 'a', rank: 2 } }), item('c', 0, { fold: { into: 'b', rank: 1 } })];
  assert.deepEqual(fitBar(items, 32, true).folded, { a: ['b', 'c'] });
});

const view = { width: 900, height: 700 };

test('开的层不压左上右上两块：上面的往下放，下面的往上放，放不下限高', () => {
  const host = { x: 8, y: 8, w: 120, h: 28 };
  const name = placeLayer({ from: host, host, size: { width: 240, height: 2000 }, view, top: 44 });
  assert.equal(name.y, 42);
  assert.equal(name.x, EDGE);
  assert.equal(name.maxHeight, 700 - 42 - EDGE);
  const bar = { x: 200, y: 648, w: 500, h: 40 };
  const pop = placeLayer({ from: { x: 300, y: 652, w: 32, h: 32 }, host: bar, size: { width: 216, height: 100 }, view, top: 44 });
  assert.equal(pop.y, 648 - 6 - 100);
  const tall = placeLayer({ from: { x: 300, y: 652, w: 32, h: 32 }, host: bar, size: { width: 216, height: 900 }, view, top: 44 });
  assert.equal(tall.y, 44);
  assert.equal(tall.maxHeight, 648 - 6 - 44);
});

test('批注气泡：那段字压在浮着的条下面照样摆，整个出了画面才收', () => {
  const screen = { x: 0, y: 0, w: 760, h: 800 }, area = { x: 8, y: 44, w: 744, h: 700 }, size = { width: 288, height: 168 };
  const card = (y, x = 40) => placeCard({ x, y, w: 59, h: 18 }, size, screen, area, 8);
  // 压在底边那一条下面（y 在 744 到 800）：摆在它上面，不越过可摆范围。
  assert.deepEqual(card(750), { x: 8, y: 744 - 8 - 168 });
  assert.equal(card(799).y + size.height <= 744, true);
  assert.equal(card(801), null);
  assert.equal(card(-19), null);
  assert.notEqual(card(-18), null);
  assert.equal(card(300, 761), null);
  // 随便摆：露着一点就有位置、整个在可摆范围里；本来就在范围里的和 placeNear 一样。
  for (let seed = 1; seed <= 2000; seed += 1) {
    const rnd = random(seed * 4241);
    const t = { x: rnd(1000) - 120, y: rnd(1100) - 150, w: 1 + rnd(200), h: 1 + rnd(120) };
    const at = placeCard(t, size, screen, area, 8);
    const seen = t.x + t.w >= 0 && t.x <= 760 && t.y + t.h >= 0 && t.y <= 800;
    assert.equal(at !== null, seen, `种子 ${seed * 4241} ${JSON.stringify(t)}`);
    if (!at) continue;
    assert.ok(at.x >= area.x && at.x + size.width <= area.x + area.w && at.y >= area.y && at.y + size.height <= area.y + area.h, `种子 ${seed * 4241} ${JSON.stringify([t, at])}`);
    if (t.x >= area.x && t.x + t.w <= area.x + area.w && t.y >= area.y && t.y + t.h <= area.y + area.h) assert.deepEqual(at, placeNear(t, size, area, true, 8));
  }
});

test('一直开着的卡片：没有东西可贴的停底边上面，让开说的那样东西；贴着的下、上、右、左挑一边', () => {
  const area = { x: 8, y: 44, w: 984, h: 640 };
  const size = { width: 428, height: 340 };
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + size.width && a.y < b.y + b.h && b.y < a.y + size.height;
  assert.deepEqual(placeStay(null, size, area, [], 8), { x: 286, y: 340, spot: 'middle' });
  const title = { x: 420, y: 560, w: 160, h: 60 };
  const clear = placeStay(null, size, area, [title], 8);
  assert.equal(hit(clear, title), false);
  assert.ok(clear.y + size.height <= area.y + area.h);
  // 一整张图躲不开：横着的照旧在正中，竖着的靠到露得多的那一边。
  assert.equal(placeStay(null, size, area, [{ x: 65, y: 44, w: 870, h: 640 }], 8).spot, 'middle');
  assert.equal(placeStay(null, size, area, [{ x: 260, y: 44, w: 480, h: 640 }], 8).x, 8);
  const small = { width: 288, height: 150 };
  assert.equal(placeStay({ x: 400, y: 200, w: 100, h: 40 }, small, area, [], 8).spot, 'down');
  assert.equal(placeStay({ x: 400, y: 600, w: 100, h: 40 }, small, area, [], 8).spot, 'up');
  // 屏外的停在边上，不藏。
  assert.deepEqual(placeStay({ x: -900, y: 300, w: 100, h: 40 }, small, area, [], 8).x, 8);
  // 范围比它还矮：从上沿摆起。
  assert.equal(placeStay(null, size, { ...area, h: 200 }, [], 8).y, 44);

  // 随便摆：总在范围里；躲得开就不压；卡片高矮变了、差不多好就不换边。
  let seed = 7;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 4000; i += 1) {
    const s = { width: 200 + rnd(300), height: 60 + rnd(280) };
    const keep = Array.from({ length: rnd(4) }, () => ({ x: rnd(1000), y: rnd(700), w: 1 + rnd(120), h: 1 + rnd(80) }));
    const at = rnd(2) ? { x: rnd(1000), y: rnd(700), w: 1 + rnd(200), h: 1 + rnd(100) } : null;
    const one = placeStay(at, s, area, keep, 8);
    assert.ok(one.x >= area.x && one.x + s.width <= area.x + area.w && one.y >= area.y && one.y + s.height <= area.y + area.h);
    const over = (spot) => [...(at ? [at] : []), ...keep].some((r) => spot.x < r.x + r.w && r.x < spot.x + s.width && spot.y < r.y + r.h && r.y < spot.y + s.height);
    if (!at && over(one)) {
      const low = area.y + area.h - s.height - 4;
      for (const x of [area.x, area.x + (area.w - s.width) / 2, area.x + area.w - s.width]) assert.ok(over({ x, y: low }), JSON.stringify([s, keep, one]));
    }
    assert.equal(placeStay(at, s, area, keep, 8, one.spot).spot, one.spot);
  }
});

test('平铺、贴着的、弹出的都留在页面里', () => {
  const size = { width: 216, height: 200 };
  const at = placeAt({ x: 890, y: 690 }, size, view, 44);
  assert.ok(at.x + size.width <= view.width - EDGE && at.y + size.height <= view.height);
  const area = { x: 8, y: 44, w: 884, h: 600 };
  assert.equal(placeNear({ x: -500, y: 100, w: 50, h: 50 }, size, area, false, 8), null);
  assert.equal(placeNear({ x: 100, y: 300, w: 50, h: 50 }, size, area, false, 8).y, 300 - 8 - 200);
  assert.equal(placeNear({ x: 100, y: 300, w: 50, h: 50 }, size, area, true, 8).y, 358);
  assert.equal(placeNear({ x: 100, y: 80, w: 50, h: 50 }, size, area, false, 8).y, 138);
  // 能放的地方比它还矮（下面停着块）：往上让，不出页面。
  assert.equal(placeNear({ x: 100, y: 50, w: 50, h: 20 }, { width: 80, height: 44 }, { x: 8, y: 52, w: 374, h: 37 }, false, 8).y, 89 - 44);
  assert.equal(placeNear({ x: 100, y: 10, w: 50, h: 10 }, { width: 80, height: 44 }, { x: 8, y: 0, w: 374, h: 30 }, false, 8).y, 0);
  // 让到顶上那一排下沿为止，再矮就压下面的块，不盖左上右上。
  assert.equal(placeNear({ x: 100, y: 52, w: 50, h: 8 }, { width: 80, height: 44 }, { x: 8, y: 52, w: 374, h: 10 }, false, 8).y, 44);
  const free = placeFloat(size, view, null, 44, 60);
  assert.ok(free.x + size.width <= view.width && free.y + size.height <= view.height - 60);
  const moved = placeFloat(size, view, { x: 600, y: 400, w: 300, h: 300 }, 44, 60);
  assert.notDeepEqual(moved, free);
});

test('右上两颗的数：批注和调整各交一半，谁后交都不盖掉对方的', () => {
  const sent = [];
  const chrome = { assistant: (counts) => sent.push(counts), other: () => 'same' };
  const { talk, tune } = assistantHalves(chrome);
  talk.assistant({ tune: null, comments: { count: 3 } });
  tune.assistant({ tune: { count: 1, fresh: true }, comments: { count: 0 } });
  talk.assistant({ tune: null, comments: { count: 4 } });
  assert.deepEqual(sent.at(-1), { tune: { count: 1, fresh: true }, comments: { count: 4 } });
  assert.equal(talk.other, chrome.other);
});

test('批注列表画进外框的那一块以后，不再给右边的面板留地方', () => {
  assert.ok(commentListRoom(1200, true, false) > 0);
  setCommentListHosted(true);
  assert.equal(commentListRoom(1200, true, false), 0);
  setCommentListHosted(false);
  assert.ok(commentListRoom(1200, true, false) > 0);
});

test('看旧版本那一条上的字一级级收短：先去「改的」，再只留时间；「读不出来」一直留着', () => {
  const at = new Date(2026, 11, 24, 9, 5).toISOString();
  for (const [who, expected] of [
    ['你', ['9:05 你改的', '9:05 你', '9:05']],
    ['助手（别的会话）', ['9:05 助手（别的会话）改的', '9:05 助手（别的会话）', '9:05']],
    ['别处', ['9:05 别处改的', '9:05 别处', '9:05']],
  ]) {
    const title = versionTitle({ n: 2, at, who }, new Date(2026, 11, 24));
    assert.deepEqual(reviewLabels(title), expected);
    assert.deepEqual(reviewLabels(title, '读不出来'), [...expected.map((one) => `${one}，读不出来`), '9:05\n读不出来']);
  }
  assert.deepEqual(reviewLabels(versionTitle({ n: 2, at, who: '你' }, new Date(2027, 0, 1))).slice(0, 3), ['2026年12月24日 9:05 你改的', '2026年12月24日 9:05 你', '2026年12月24日 9:05']);
  assert.deepEqual(reviewLabels('第 7 版'), ['第 7 版']);
});

test('提示条让开底边上最高的那一样：停底下的块、浮着的条、升起的框，键盘再往上顶', () => {
  const none = { right: 0, bottom: 0 };
  const at = (more) => toastOf({ taken: none, covered: 0, inset: 0, sheet: 0, lift: 0, ...more });
  assert.deepEqual(at({}), { right: 0, foot: 16 });
  assert.deepEqual(at({ taken: { right: RIGHT_WIDTH, bottom: 0 } }), { right: RIGHT_WIDTH, foot: 16 });
  assert.equal(at({ taken: { right: 0, bottom: 300 }, inset: 34 }).foot, 300 + 34 + 12);
  // 块停在底下时浮着的条在它下面，算过了的不再加一次。
  assert.equal(at({ taken: { right: 0, bottom: 300 }, covered: 52 }).foot, 312);
  assert.equal(at({ covered: 52 }).foot, 64);
  assert.equal(at({ covered: 52, sheet: 400 }).foot, 412);
  assert.equal(at({ covered: 52, lift: 290 }).foot, 354);
});

test('提示条让开贴身条和底中那一句：撞上才让，一层层往上，上面放不下就留在原处', () => {
  const clear = (boxes, foot = 64, height = 600) => toastClear(foot, boxes, height, 48);
  assert.equal(clear([]), 64);
  // 在提示条那一截的上面或下面的不管。
  assert.equal(clear([{ y: 200, h: 44 }, { y: 560, h: 30 }]), 64);
  assert.equal(clear([{ y: 500, h: 44 }]), 108);
  // 让开靠下的那一样以后撞上更高的：接着让。传进来的次序不要紧。
  assert.equal(clear([{ y: 440, h: 44 }, { y: 500, h: 44 }]), 168);
  assert.equal(clear([{ y: 500, h: 44 }, { y: 440, h: 44 }]), 168);
  // 让上去要盖到顶上那一排：不让。
  assert.equal(clear([{ y: 90, h: 44 }], 64, 200), 64);
  const next = random(91);
  for (let n = 0; n < 2000; n += 1) {
    const height = 300 + next(600);
    const foot = 16 + next(200);
    const boxes = Array.from({ length: next(3) }, () => ({ y: next(height), h: 20 + next(60) }));
    const got = toastClear(foot, boxes, height, 48);
    assert.ok(got >= foot);
    // 让得开的时候，提示条那一截上什么都没有。
    if (got > foot || boxes.every((b) => !(b.y < height - foot && b.y + b.h > height - foot - 56))) {
      for (const b of boxes) assert.ok(!(b.y < height - got && b.y + b.h > height - got - 56), JSON.stringify({ foot, height, boxes, got }));
    }
  }
});

test('只剩时间还放不下：日期叠到几点上面，再不行年份和「读不出来」各占一行；当天的、没有时间的不折', () => {
  const at = new Date(2026, 11, 23, 16, 53).toISOString();
  const folded = (title, note) => reviewLabels(title, note).filter((one) => one.includes('\n'));
  const last = (today) => folded(versionTitle({ n: 2, at, who: '你' }, today));
  assert.deepEqual(last(new Date(2026, 11, 23)), []);
  assert.deepEqual(last(new Date(2026, 11, 24)), ['12月23日\n16:53']);
  assert.deepEqual(last(new Date(2027, 0, 1)), ['2026年12月23日\n16:53', '2026年\n12月23日\n16:53']);
  assert.deepEqual(folded('16:53', '读不出来'), ['16:53\n读不出来']);
  assert.deepEqual(folded('2026年12月23日 16:53', '读不出来'), ['2026年12月23日\n16:53，读不出来', '2026年\n12月23日\n16:53\n读不出来']);
  assert.deepEqual(folded('第 7 版'), []);
});

test('悬停的样子只给真有指针的：触屏上点完不留灰底', async () => {
  const { readFile } = await import('node:fs/promises');
  const { CHROME_CSS } = await import('../vendor/open-artifacts/packages/editor-kit/src/chrome/styles.ts');
  const { COMMENTS_CSS } = await import('../vendor/open-artifacts/packages/editor-kit/src/collab/cds/comments-css.ts');
  const file = (name) => readFile(new URL(`../plugin/view/host/${name}`, import.meta.url), 'utf8');
  const sheets = { 外框: CHROME_CSS, 批注和面板: COMMENTS_CSS, 外壳: await file('shell.css'), 首页: await file('files-page.css'),
    查找条: await file('../../../vendor/open-artifacts/packages/markdown-editor/src/styles.css'), 工具: await file('../../../vendor/open-artifacts/packages/whiteboard-editor/src/chrome/tools.css') };
  for (const [name, css] of Object.entries(sheets)) {
    const open = [];
    const bare = [];
    let hovers = 0;
    for (const [, head, mark] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
      if (mark === '}') open.pop();
      if (mark !== '{') continue;
      open.push(head.trim());
      if (!/:hover/.test(head)) continue;
      hovers += 1;
      if (!open.some((one) => /^@media.*\(hover: ?hover\)/.test(one))) bare.push(head.trim());
    }
    assert.ok(hovers > 0, `${name}：一条悬停都没找到，认法不对`);
    assert.deepEqual(bare, [], `${name}：没放进 @media (hover: hover)`);
  }
});

test('贴身条让开标记：上面放得下、下面放不下时照样横着让；没有标记时和原来摆在一处', () => {
  const area = { x: 8, y: 44, w: 374, h: 780 };
  const size = { width: 200, height: 44 };
  const thing = { x: 140, y: 300, w: 100, h: 60 };
  const base = placeNear(thing, size, area, false, 20);
  assert.deepEqual(placeClear(thing, size, area, false, 20, []), { ...base, lie: 'up' });
  // 上面那一行被图钉挡着：换到下面。
  const above = { x: 170, y: 250, w: 44, h: 44 };
  assert.deepEqual(placeClear(thing, size, area, false, 20, [above]), { x: base.x, y: 380, lie: 'down' });
  // 换下去以后上面空出来了也不跳回去。
  assert.equal(placeClear(thing, size, area, false, 20, [{ ...above, x: 900 }], 'down').y, 380);
  // 两边都挡着：原来那一边横着让开，让得最少。
  const below = { x: 170, y: 390, w: 44, h: 44 };
  assert.deepEqual(placeClear(thing, { width: 100, height: 44 }, area, false, 20, [above, below]), { x: 70, y: 236, lie: 'up' });
  // 太宽、横着让不开：越过标记再远一点。
  assert.deepEqual(placeClear(thing, size, area, false, 20, [above, below]), { x: base.x, y: 206, lie: 'up' });
});

/** 两个框叠着多少。 */
const lapped = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** 连看得见的把手一圈；比离它的空窄一点，正常那两排才不算压。 */
const around = ({ x, y, w, h }, gap) => { const by = Math.min(11, gap - 1); return { x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by }; };
/** 它的左右上下，有没有一边放得下整条。 */
const roomBeside = (own, size, area) => own.x - size.width >= area.x || own.x + own.w + size.width <= area.x + area.w || own.y - size.height >= area.y || own.y + own.h + size.height <= area.y + area.h;

test('贴身条让开标记：和一格一格试出来的比', () => {
  const lap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  for (let seed = 1; seed <= 1500; seed += 1) {
    const rnd = random(seed * 6151);
    const area = { x: 8, y: 44, w: 150 + rnd(120), h: 100 + rnd(260) };
    const size = { width: 60 + rnd(80), height: 30 + rnd(20) };
    const thing = { x: rnd(200), y: 40 + rnd(280), w: 10 + rnd(90), h: 10 + rnd(90) };
    // 图钉画在带小数的地方；让开按向外取整算，摆上去的坐标再取整也不许叠着。
    const marks = Array.from({ length: rnd(5) }, () => ({ x: thing.x - 44 + rnd(thing.w + 88) + rnd(100) / 100, y: thing.y - 70 + rnd(thing.h + 140) + rnd(100) / 100, w: 44, h: 44 }));
    const keep = marks.map((r) => ({ x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) }));
    const below = rnd(2) === 1;
    const had = [undefined, 'up', 'down'][rnd(3)];
    const base = placeNear(thing, size, area, below, 8);
    const got = placeClear(thing, size, area, below, 8, marks, had);
    const why = `第 ${seed} 个：${JSON.stringify({ area, size, thing, keep, below, had, got })}`;
    if (!base) { assert.equal(got, null, why); continue; }
    const right = Math.max(area.x, area.x + area.w - size.width);
    // 它自己（连看得见的把手）排在标记前面：旁边有一条放得下，就只在不压它的地方里挑。
    const own = around(thing, 8);
    const spare = roomBeside(own, size, area);
    const mine = (x, y) => spare && lapped({ x, y, w: size.width, h: size.height }, own) > 0;
    if (area.h < size.height || (keep.length === 0 && !mine(base.x, base.y))) { assert.deepEqual([got.x, got.y], [base.x, base.y], why); continue; }
    assert.ok(!mine(got.x, got.y), `有地方却压着它自己，${why}`);
    assert.ok(got.x >= area.x && got.x <= right && got.y >= area.y && got.y <= area.y + area.h - size.height, `出了范围，${why}`);
    const covered = (x, y) => keep.reduce((sum, r) => sum + lap({ x, y, w: size.width, h: size.height }, r), 0);
    const rows = [thing.y - 8 - size.height, thing.y + thing.h + 8].filter((y) => y >= area.y && y + size.height <= area.y + area.h);
    const free = [];
    for (const y of [base.y, ...rows]) for (let x = area.x; x <= right; x += 1) if (covered(x, y) === 0 && !mine(x, y)) free.push({ x, y });
    if (free.length > 0) assert.equal(covered(got.x, got.y), 0, `有空地方却盖住了，${why}`);
    if (free.length > 0) assert.equal(marks.reduce((sum, r) => sum + lap({ x: Math.round(got.x), y: Math.round(got.y), w: size.width, h: size.height }, r), 0), 0, `取整以后叠着了，${why}`);
    // 摆在上一回那一边、正对着就空着的，不换边。
    const kept = [base.y, ...rows].find((y) => (y < thing.y ? 'up' : 'down') === had && covered(base.x, y) === 0 && !mine(base.x, y));
    if (kept !== undefined) assert.deepEqual([got.x, got.y], [base.x, kept], `白白换了地方，${why}`);
    const hidden = (x, y) => keep.filter((r) => r.x + r.w / 2 >= x && r.x + r.w / 2 <= x + size.width && r.y + r.h / 2 >= y && r.y + r.h / 2 <= y + size.height).length;
    const open = [base.y, ...rows].some((y) => Array.from({ length: Math.floor(right - area.x) + 1 }, (_, i) => area.x + i).some((x) => hidden(x, y) === 0 && !mine(x, y)));
    if (open) assert.equal(hidden(got.x, got.y), 0, `标记中心能露着却盖住了，${why}`);
  }
});

test('贴身条不压贴着的那样东西：手机上一张小图被两行字夹着，上行字挪到哪儿都不压它', () => {
  // 照片 3000×2250 整张放在 390×844 里；条约宽 300。
  const [zoom, top] = [390 / 3000, 268];
  const at = (left, y, w, h) => ({ x: left * zoom, y: top + y * zoom, w: w * zoom, h: h * zoom });
  const hot = (r) => ({ ...r, y: r.y - Math.max(0, 44 - r.h) / 2, h: Math.max(44, r.h) });
  const [area, size] = [{ x: 8, y: 48, w: 374, h: 732 }, { width: 300, height: 44 }];
  const thing = at(1200, 950, 600, 400);
  const words = (middle) => hot(at(900, middle - 70, 1200, 140));
  const over = [];
  for (let middle = 350; middle <= 750; middle += 25) {
    const got = placeClear(thing, size, area, false, 20, [words(middle), words(1550)]);
    const covers = lapped({ x: got.x, y: got.y, w: 300, h: 44 }, thing);
    if (covers > 0) over.push(`上行 ${middle}：压着 ${Math.round(covers)}`);
  }
  assert.deepEqual(over, []);
});

test('贴身条不压贴着的那样东西：只要有一处不压它的地方就不压，哪怕没有标记；哪儿都压才照原来的摆', () => {
  let [spare, none, bare] = [0, 0, 0];
  for (let seed = 1; seed <= 2000; seed += 1) {
    const rnd = random(seed * 7919);
    const area = { x: 8, y: 44, w: 150 + rnd(220), h: 100 + rnd(300) };
    const size = { width: 60 + rnd(120), height: 30 + rnd(20) };
    const big = rnd(3) === 0;
    const thing = big ? { x: rnd(40), y: 30 + rnd(40), w: 60 + rnd(400), h: 60 + rnd(420) } : { x: rnd(260), y: 40 + rnd(280), w: 10 + rnd(120), h: 10 + rnd(90) };
    const marks = rnd(3) ? Array.from({ length: 1 + rnd(5) }, () => ({ x: thing.x - 44 + rnd(thing.w + 88) + rnd(100) / 100, y: thing.y - 70 + rnd(thing.h + 140) + rnd(100) / 100, w: 44, h: 44 })) : [];
    const [below, gap] = [rnd(2) === 1, rnd(2) ? 8 : 20];
    const got = placeClear(thing, size, area, below, gap, marks, [undefined, 'up', 'down'][rnd(3)]);
    const why = `第 ${seed} 个：${JSON.stringify({ area, size, thing, marks, below, gap, got })}`;
    if (!got || area.h < size.height) continue;
    const box = (x, y) => ({ x, y, w: size.width, h: size.height });
    // 四边连把手让开：旁边有一条放得下它，就算有地方。
    const own = around(thing, gap);
    const free = roomBeside(own, size, area);
    if (marks.length === 0) bare += 1;
    if (free) {
      spare += 1;
      assert.equal(lapped(box(got.x, got.y), own), 0, `有地方却压着它，${why}`);
    } else {
      none += 1;
      if (marks.length === 0) assert.deepEqual([got.x, got.y], Object.values(placeNear(thing, size, area, below, gap)), `哪儿都压着，该照原来的摆，${why}`);
    }
    assert.ok(got.x >= area.x && got.x + size.width <= Math.max(area.x + area.w, area.x + size.width) && got.y >= area.y && got.y + size.height <= area.y + area.h, `出了范围，${why}`);
  }
  assert.ok(spare > 1000 && none > 50 && bare > 300, `三种情形都要碰到：${[spare, none, bare]}`);
});

test('右上两颗的数没变就不再交给外框：每打一个字都会来报一次数，交一次外框就整个重画一遍', () => {
  const given = [];
  const { talk, tune } = assistantHalves({ assistant: (next) => given.push(structuredClone(next)) });
  const count = (n, fresh = false) => tune.assistant({ tune: { count: n, fresh }, comments: { count: 0 } });
  talk.assistant({ tune: null, comments: { count: 0 } });
  assert.equal(given.length, 1, '头一次一定要交');
  count(0);
  for (let n = 0; n < 20; n += 1) count(0);
  for (let n = 0; n < 20; n += 1) talk.assistant({ tune: null, comments: { count: 0 } });
  assert.equal(given.length, 2);
  count(1, true);
  count(1, false);
  talk.assistant({ tune: null, comments: { count: 3 } });
  tune.assistant({ tune: null, comments: { count: 0 } });
  assert.deepEqual(given.slice(2), [
    { tune: { count: 1, fresh: true }, comments: { count: 0 } },
    { tune: { count: 1, fresh: false }, comments: { count: 0 } },
    { tune: { count: 1, fresh: false }, comments: { count: 3 } },
    { tune: null, comments: { count: 3 } },
  ]);
});

test('贴着某样东西的那一条开的下拉往离开它的一边开；那边放不下换一边，两边都放不下挑大的', () => {
  const view = { width: 760, height: 700 };
  // 图在条上面：离开它就是往下，哪怕这一条在下半页、平常会往上开。
  const host = { x: 200, y: 420, w: 320, h: 40 };
  const from = { x: 240, y: 424, w: 32, h: 32 };
  const picture = { x: 200, y: 180, w: 320, h: 228 };
  const size = { width: 312, height: 170 };
  assert.equal(placeLayer({ from, host, size, view, top: 44 }).y, 420 - 6 - 170, '没给图时照原来');
  assert.equal(placeLayer({ from, host, size, view, top: 44, away: picture }).y, 466);
  // 图在条下面：往上。
  assert.equal(placeLayer({ from, host, size, view, top: 44, away: { ...picture, y: 480 } }).y, 420 - 6 - 170);
  // 离开图的那边放不下、盖住图的那边放得下：换过去。
  const low = { ...host, y: 600 };
  assert.equal(placeLayer({ from, host: low, size, view, top: 44, away: { ...picture, y: 360 } }).y, 600 - 6 - 170);
  // 两边都放不下：挑露得多的一边，限高。
  const tall = { width: 312, height: 900 };
  assert.deepEqual(placeLayer({ from, host, size: tall, view, top: 44, away: picture }), placeLayer({ from, host, size: tall, view, top: 44 }));
});

// ---- 要看着某样东西变的那一层：能不盖它就不盖 ----
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r, area) => r.x >= area.x && r.y >= area.y && r.x + r.w <= area.x + area.w && r.y + r.h <= area.y + area.h;
const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** 一页：顶上那一排和底边那一条之间是能放的范围；选中条照外框的摆法贴着图。 */
const pageWith = ({ width, height, picture, touch = false }) => {
  const top = touch ? 48 : 44;
  const area = { x: EDGE, y: top, w: width - 2 * EDGE, h: height - top - (touch ? 64 : 56) };
  const at = placeClear(picture, { width: Math.min(360, width - 16), height: touch ? 44 : 40 }, area, false, touch ? 20 : 18, []);
  if (!at) return null;
  const host = { x: at.x, y: at.y, w: Math.min(360, width - 16), h: touch ? 44 : 40 };
  return { view: { width, height }, top, area, host, from: { x: host.x + 44, y: host.y + 4, w: 32, h: 32 }, away: picture };
};
/** 不盖图的几处，照先后：条的上面、图的下面、（宽屏）图的右边、左边。 */
const spotsFor = ({ view, area, host, from, away }, size) => {
  const { width: w, height: h } = size;
  const right = area.x + area.w, bottom = area.y + area.h;
  const x = between(from.x + from.w / 2 - w / 2, area.x, Math.max(area.x, right - w));
  const ys = [between(away.y, area.y, Math.max(area.y, bottom - h)), host.y + host.h + 6, host.y - 6 - h];
  const beside = (name, sx) => ys.map((y) => ({ name, x: sx, y }));
  return [
    { name: '条的上面', x, y: host.y - 6 - h },
    { name: '图的下面', x, y: Math.max(area.y, away.y + away.h + 6, host.y + host.h + 6) },
    ...(view.width >= WIDE ? [...beside('图的右边', Math.max(area.x, away.x + away.w + 6)), ...beside('图的左边', Math.min(right - w, away.x - 6 - w))] : []),
  ].filter((spot) => { const r = { x: spot.x, y: spot.y, w, h }; return inside(r, area) && !hits(r, away) && !hits(r, host); });
};
const placedIn = (page, size) => {
  const at = placeLayer({ from: page.from, host: page.host, size, view: page.view, top: page.top, away: page.away, area: page.area });
  return { ...at, rect: { x: at.x, y: at.y, w: size.width, h: Math.min(size.height, at.maxHeight) } };
};
/** 有地方躲就躲开：整层露着、在能放的范围里、不盖图也不盖条，而且是先后里头一处。 */
const staysClear = (page, size, label) => {
  const [first] = spotsFor(page, size);
  assert.ok(first, `${label}：这一例本来就该有地方`);
  const { rect, maxHeight } = placedIn(page, size);
  assert.ok(maxHeight >= size.height, `${label}：整层露着（给 ${maxHeight}，要 ${size.height}）`);
  assert.ok(!hits(rect, page.away), `${label}：不盖图 ${JSON.stringify(rect)}`);
  assert.ok(!hits(rect, page.host), `${label}：不盖条`);
  assert.ok(inside(rect, page.area), `${label}：不出页、不压顶上和底边 ${JSON.stringify(rect)}`);
  assert.deepEqual([rect.x, rect.y], [first.x, first.y], `${label}：该摆在${first.name}`);
  return first.name;
};

test('要看着图变的那一层：居中、贴顶、贴底、小屏都有地方躲', () => {
  const size = { width: 320, height: 154 };
  // 上面差几像素放不下整层（旧的高度）：放到图下面。
  assert.equal(staysClear(pageWith({ width: 390, height: 844, touch: true, picture: { x: 45, y: 285, w: 300, h: 180 } }), { width: 320, height: 173 }, '图居中'), '图的下面');
  assert.equal(staysClear(pageWith({ width: 760, height: 800, picture: { x: 230, y: 267, w: 300, h: 180 } }), size, '图居中、宽屏'), '条的上面');
  // 图贴顶：条在图下面，「条的上面」正好是图。
  assert.equal(staysClear(pageWith({ width: 390, height: 844, touch: true, picture: { x: 45, y: 52, w: 300, h: 180 } }), size, '图贴顶'), '图的下面');
  assert.equal(staysClear(pageWith({ width: 390, height: 844, touch: true, picture: { x: 45, y: 590, w: 300, h: 180 } }), size, '图贴底'), '条的上面');
  assert.equal(staysClear(pageWith({ width: 375, height: 667, touch: true, picture: { x: 45, y: 248, w: 285, h: 171 } }), size, '小屏'), '图的下面');
  // 窄而高的图占住中间：条自己就站在图旁边，层开在条的上面，都不盖图。
  assert.equal(staysClear(pageWith({ width: 1100, height: 700, picture: { x: 450, y: 60, w: 200, h: 560 } }), size, '图很高'), '条的上面');
  assert.equal(staysClear(pageWith({ width: 1100, height: 700, picture: { x: 800, y: 60, w: 280, h: 560 } }), size, '图很高、靠右'), '条的上面');
});

test('要看着图变的那一层：图铺满了躲不开，压上去，挑压得少的一边', () => {
  const size = { width: 320, height: 154 };
  const full = pageWith({ width: 390, height: 844, touch: true, picture: { x: 0, y: 0, w: 390, h: 844 } });
  assert.equal(spotsFor(full, size).length, 0);
  const { rect, maxHeight } = placedIn(full, size);
  assert.ok(maxHeight >= size.height && !hits(rect, full.host));
  // 条上下都装得下：图只伸到条下面一点，下面压得少。
  const view = { width: 390, height: 600 };
  const host = { x: 8, y: 250, w: 360, h: 44 }, from = { x: 60, y: 256, w: 32, h: 32 };
  const away = { x: 0, y: 0, w: 390, h: 340 };
  const at = placeLayer({ from, host, size, view, top: 48, away, area: { x: 8, y: 48, w: 374, h: 370 } });
  assert.equal(at.y, host.y + host.h + 6);
});

test('要看着图变的那一层：随便摆，只要有一处躲得开就不盖图', () => {
  const found = new Map();
  let none = 0;
  for (let seed = 1; seed <= 20000; seed++) {
    const next = random(seed);
    const width = 320 + next(900), height = 480 + next(520), touch = next(2) === 0;
    const w = 40 + next(width), h = 40 + next(height);
    const page = pageWith({ width, height, touch, picture: { x: next(width) - w / 2 | 0, y: next(height) - h / 2 | 0, w, h } });
    if (!page) continue;
    const size = { width: 200 + next(121), height: 60 + next(300) };
    if (spotsFor(page, size).length === 0) {
      none += 1;
      const at = placedIn(page, size);
      assert.ok(at.y >= page.top && !hits(at.rect, page.host), `种子 ${seed}：躲不开时不压顶上、不压条`);
      continue;
    }
    const name = staysClear(page, size, `种子 ${seed}`);
    found.set(name, (found.get(name) ?? 0) + 1);
  }
  assert.equal(found.size, 4, `四种地方都摆到过：${[...found]}`);
  assert.ok(none > 100, `躲不开的也试到了：${none}`);
});

test('哪一版后面跟着的那一小句（裁剪不一样）：收短时一直留着，只剩时间时叠成两行；名字里的逗号不当成它', () => {
  const at = new Date(2026, 11, 24, 9, 5).toISOString();
  const titleOf = (who) => versionTitle({ n: 2, at, who }, new Date(2026, 11, 24));
  assert.deepEqual(reviewLabels(titleOf('你'), '裁剪不一样'), ['9:05 你改的，裁剪不一样', '9:05 你，裁剪不一样', '9:05，裁剪不一样', '9:05\n裁剪不一样']);
  assert.deepEqual(reviewLabels(titleOf('张，三')), ['9:05 张，三改的', '9:05 张，三', '9:05']);
  assert.deepEqual(reviewLabels(titleOf('团队，审阅版本')), ['9:05 团队，审阅版本', '9:05'], '名字后半截不是那一小句');
  assert.deepEqual(reviewLabels(titleOf('团队，审阅版本'), '裁剪不一样'), ['9:05 团队，审阅版本，裁剪不一样', '9:05，裁剪不一样', '9:05\n裁剪不一样']);
});

test('收尾的两颗：给哪颗摆哪颗，「完成」永远最右；iPhone 上能挪到和撤销一排，Mac 上没有那一排', () => {
  const at = (more) => endsOf({ done: false, cancel: false, beside: null, touch: true, ...more });
  assert.deepEqual(at({ done: true }), { bar: ['done'], beside: null }); // 别的格式只给这一颗
  assert.deepEqual(at({ cancel: true }), { bar: ['cancel'], beside: null });
  assert.deepEqual(at({}), { bar: [], beside: null });
  assert.deepEqual(at({ done: true, cancel: true }), { bar: ['cancel', 'done'], beside: null });
  assert.deepEqual(at({ cancel: true, beside: 'acts' }), { bar: ['cancel'], beside: 'acts' });
  assert.deepEqual(at({ done: true, cancel: true, beside: 'ends' }), { bar: [], beside: ['cancel', 'done'] });
  assert.deepEqual(at({ beside: 'ends' }), { bar: [], beside: null }); // 一颗都没有，不留空条
  for (const beside of ['acts', 'ends']) assert.deepEqual(at({ done: true, cancel: true, beside, touch: false }), { bar: ['cancel', 'done'], beside: null });
});

test('手拖着东西时让开的样子只挂在新的类上：别的格式原来的淡出一句没改', () => {
  const rules = CHROME_CSS.split('\n').filter((line) => /cc-grab|cc-beside|cc-snug/.test(line) && !line.startsWith('/*'));
  assert.ok(rules.length >= 8);
  for (const line of rules) for (const one of line.slice(0, line.indexOf('{')).split(/,(?![^(]*\))/)) assert.match(one, /cc-grab|cc-beside|cc-snug/);
  assert.match(CHROME_CSS, /\.cc-touch\.cc-grab :is\(\.cc-bar, \.cc-undo, \.cc-beside, \.cc-tl, \.cc-tr\) \{ opacity: 0; pointer-events: none/);
});

test('iPhone 左下有「请助手做」：撤销、重做排在它右边；放不下两颗只出一颗，不压着两边', () => {
  const at = (from, to, count = 2) => besideAsk({ from, to, each: 44, count, gap: 8 });
  assert.deepEqual(at(130, 330), { count: 2, left: 138 });
  assert.deepEqual(at(130, 234), { count: 2, left: 138 }, '正好放得下');
  assert.deepEqual(at(130, 233), { count: 1, left: 138 }, '差一点就只出撤销');
  assert.deepEqual(at(130, 180), { count: 1, left: 133 }, '一颗也留不足空的，两边匀着');
  assert.deepEqual(at(130, 330, 1), { count: 1, left: 138 }, '只有一颗的不多出');
});

test('iPhone 上一直开着的卡片最高放到几成：矮的屏幕放宽', () => {
  assert.deepEqual([844, 640, 639, 568].map((h) => Math.round((stayCap(h) / h) * 100)), [60, 60, 76, 76]);
});
