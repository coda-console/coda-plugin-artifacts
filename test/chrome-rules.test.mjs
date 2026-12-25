// 界面外框的规矩（editor-kit/src/chrome 里不碰界面的三个文件）：开合、滑动隐藏、摆在哪。
// 开合和滑动各带一段随机操作，和一份笨办法算出来的结果比。种子固定，失败时打印是第几个。
import { editorSource } from './support/editor.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantHalves } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/halves.ts';
import { commentListRoom, setCommentListHosted } from '../vendor/open-artifacts/packages/editor-kit/src/collab/comment-layout.ts';
import { BACK_MS, initialSwipe, swipe } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/swipe.ts';
import { initialState, step } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/state.ts';
import {
  BAR_STRIP, shorterLabels, stackedLabels, coveredOf, dockOf, EDGE, fitBar, placeAt, placeCard, placeClear, placeFloat, placeLayer, placeNear, RIGHT_WIDTH, SEPARATOR, WIDE, isWide, blockCap, yieldOf, toastOf, toastClear,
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
  const layers = ['name', 'add', 'near', 'menu', { tool: 'shape' }, { tool: 'pen' }];
  const blocks = ['tune', 'comments'];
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
      if (kind === 'block') { drop('block'); if (of('layer')?.value === 'add') drop('layer'); stack.unshift({ kind, value }); } else { drop('layer'); stack.push({ kind, value }); }
    };
    for (let i = 0; i < 60; i += 1) {
      if (rnd(8) === 0) wide = !wide;
      const block = blocks[rnd(2)];
      const e = [
        { type: 'layer', layer: layers[rnd(layers.length)] }, { type: 'drop-layer' }, { type: 'open', block }, { type: 'toggle', block },
        { type: 'offer', block }, { type: 'withdraw', block }, { type: 'pop', popped: rnd(2) === 0, wide }, { type: 'close' },
        { type: 'outside' }, { type: 'went', wide }, { type: 'review', on: rnd(2) === 0 },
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
      if (e.type === 'review') { if (e.on && !reviewing) { drop('layer'); drop('block'); popped = false; } reviewing = e.on; }
      const why = `种子 ${seed * 7919} 第 ${i} 步 ${JSON.stringify(e)}`;
      assert.deepEqual([s.layer, s.block, s.popped, s.reviewing], [of('layer')?.value ?? null, of('block')?.value ?? null, popped, reviewing], why);
      assert.ok(s.block === null || s.has.includes(s.block), why);
      assert.ok(!s.popped || s.block === 'tune', why);
    }
  }
});

const canvas = (events, from = initialSwipe) => events.reduce((s, e) => swipe('canvas', s, e), from);
const doc = (events, from = initialSwipe) => events.reduce((s, e) => swipe('scroll', s, e), from);

test('画布：动了超过 8px 才藏，按着一直藏，抬手 600ms 后回来', () => {
  const still = canvas([{ type: 'down', id: '1', x: 0, y: 0, t: 0 }, { type: 'move', id: '1', x: 8, y: 0, t: 10 }]);
  assert.equal(still.hidden, false);
  const moved = canvas([{ type: 'move', id: '1', x: 9, y: 0, t: 20 }], still);
  assert.equal(moved.hidden, true);
  assert.equal(canvas([{ type: 'tick', t: 100_000 }], moved).hidden, true);
  const up = canvas([{ type: 'up', id: '1', t: 1000 }], moved);
  assert.equal(up.back, 1000 + BACK_MS);
  assert.equal(canvas([{ type: 'tick', t: 1599 }], up).hidden, true);
  assert.equal(canvas([{ type: 'tick', t: 1600 }], up).hidden, false);
});

test('画布：原地点一下不藏；两指里抬起一根还算按着', () => {
  const tap = canvas([{ type: 'down', id: '1', x: 5, y: 5, t: 0 }, { type: 'up', id: '1', t: 50 }, { type: 'tap', t: 50 }]);
  assert.deepEqual([tap.hidden, tap.back], [false, null]);
  const pinch = canvas([
    { type: 'down', id: '1', x: 0, y: 0, t: 0 }, { type: 'down', id: '2', x: 100, y: 0, t: 1 }, { type: 'move', id: '2', x: 130, y: 0, t: 2 }, { type: 'up', id: '2', t: 3 },
  ]);
  assert.deepEqual([pinch.hidden, pinch.back], [true, null]);
});

test('滚动：往下 12 藏，往回 24 出，两头出；程序滚的和回弹不算', () => {
  const at = (top, t) => ({ type: 'scroll', top, max: 1000, t });
  const held = doc([at(100, 0), { type: 'down', id: '1', x: 0, y: 0, t: 1 }, at(111, 2)]);
  assert.equal(held.hidden, false);
  const down = doc([at(112, 3)], held);
  assert.equal(down.hidden, true);
  assert.equal(doc([at(89, 4)], down).hidden, true);
  assert.equal(doc([at(88, 5)], down).hidden, false);
  assert.equal(doc([at(0, 6)], down).hidden, false);
  assert.equal(doc([at(1000, 6)], down).hidden, false);
  // 没人碰：程序滚多远都不动。
  assert.equal(doc([at(100, 0), at(500, 1000)]).hidden, false);
  // 到底以后弹回来：超出的那段夹掉了，不算往回。
  const end = doc([at(990, 0), { type: 'down', id: '1', x: 0, y: 0, t: 1 }, at(1000, 2), at(1060, 3), at(1000, 4)]);
  assert.equal(end.hidden, false);
});

test('滚动：抬手以后接着滚仍算人滚的，停过了就不算', () => {
  const at = (top, t) => ({ type: 'scroll', top, max: 1000, t });
  const flick = doc([at(100, 0), { type: 'down', id: '1', x: 0, y: 0, t: 1 }, at(105, 2), { type: 'up', id: '1', x: 0, y: -40, t: 3 }, at(140, 100), at(200, 200)]);
  assert.equal(flick.hidden, true);
  const later = doc([at(100, 0), { type: 'down', id: '1', x: 0, y: 0, t: 1 }, { type: 'up', id: '1', t: 3 }, at(400, 500)]);
  assert.equal(later.hidden, false);
});

test('滚动：原地点一下以后程序滚的不算人滚；拖过再抬手、浏览器接管的照算', () => {
  const at = (top, t) => ({ type: 'scroll', top, max: 1000, t });
  const down = (t, id = '1') => ({ type: 'down', id, x: 0, y: 0, t });
  const up = (t, y = 0, id = '1') => ({ type: 'up', id, x: 0, y, t });
  // 点一下 100ms 后程序滚 200。
  assert.equal(doc([at(100, 0), down(1), up(50), at(300, 150)]).hidden, false);
  // 手指抖了几像素也还是点。
  assert.equal(doc([at(100, 0), down(1), { type: 'move', id: '1', x: 0, y: 8, t: 2 }, up(50, 8), at(300, 150)]).hidden, false);
  // 甩出去：中间一次都没报过移动，只有抬手的位置。
  assert.equal(doc([at(100, 0), down(1), up(50, -9), at(140, 100), at(200, 200)]).hidden, true);
  // 拖出去又拖回原处：拖过就是拖过。
  assert.equal(doc([at(100, 0), down(1), { type: 'move', id: '1', x: 0, y: 30, t: 2 }, up(50), at(140, 100)]).hidden, true);
  // 浏览器接管了滚动：那一刻手指可能只走了几个像素。
  assert.equal(doc([at(100, 0), down(1), { type: 'up', id: '1', x: 0, y: 3, taken: true, t: 50 }, at(140, 100)]).hidden, true);
  // 惯性滚着时按一下刹车，再之后程序滚的不算。
  const coasting = doc([at(100, 0), down(1), up(20, -40), at(105, 60)]);
  assert.equal(doc([down(80), up(120), at(300, 180)], coasting).hidden, false);
  // 两根手指：拖的那根先抬、停着的后抬，没有惯性；停着的先抬、拖的后抬，有。
  assert.equal(doc([at(100, 0), down(1), down(2, '2'), up(20, -40), up(30, 0, '2'), at(300, 100)]).hidden, false);
  assert.equal(doc([at(100, 0), down(1), down(2, '2'), up(20, 0, '2'), up(30, -40), at(300, 100)]).hidden, true);
});

test('藏着的时候滚不出来了就自己回来；还能滚的、本来就短又自己点着藏的不动', () => {
  const room = (max, t = 10) => ({ type: 'room', max, t });
  const hidden = doc([{ type: 'scroll', top: 100, max: 1000, t: 0 }, { type: 'down', id: '1', x: 0, y: 0, t: 1 }, { type: 'scroll', top: 150, max: 1000, t: 2 }, { type: 'up', id: '1', t: 3 }]);
  assert.equal(hidden.hidden, true);
  assert.equal(doc([room(24)], hidden).hidden, true, '还够滚回来');
  assert.equal(doc([room(23)], hidden).hidden, false);
  assert.equal(doc([room(0)], hidden).hidden, false);
  assert.equal(doc([room(500), room(10), room(500)], hidden).hidden, false, '回来以后不再藏');
  // 浏览器自己把滚动位置夹回来的那一下，说的也是短了。
  assert.equal(doc([{ type: 'scroll', top: 0, max: 0, t: 1000 }], hidden).hidden, false);
  const short = doc([room(5), { type: 'tap', t: 20 }]);
  assert.equal(short.hidden, true);
  assert.equal(doc([room(5), room(9)], short).hidden, true);
  assert.equal(canvas([{ type: 'hold', held: true, t: 0 }, room(100), room(0)]).hidden, true, '画布没有滚动');
});

test('随机滚动：和从头翻一遍经过的笨办法一致；藏着又滚不出来的一次都没有', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const rnd = random(seed * 7907);
    let [s, t, max, top] = [initialSwipe, 0, 300, 100];
    const past = [];
    const replay = () => {
      let hidden = false;
      let tapped = false; // 短文档里自己点着藏的
      let room = null;
      const down = new Map(); // 按着的手指：落在哪、拖过没有
      let hand = -1; // 人的手管到什么时候
      let last = null;
      let walk = []; // 这个方向上接连滚的几步
      for (const e of past) {
        const was = room;
        if (e.type === 'room' || e.type === 'scroll') room = e.max;
        if (hidden && was !== null && room < was && room < 24) [hidden, tapped, walk] = [false, false, []];
        if (e.type === 'down') down.set(e.id, { x: e.x, y: e.y, dragged: false });
        if (e.type === 'move' && down.has(e.id)) { const f = down.get(e.id); f.dragged ||= Math.hypot(e.x - f.x, e.y - f.y) > 8; }
        if (e.type === 'up' && down.has(e.id)) {
          const f = down.get(e.id);
          down.delete(e.id);
          if (e.taken || f.dragged || Math.hypot(e.x - f.x, e.y - f.y) > 8) hand = e.t + 150;
          else if (down.size === 0) hand = -1;
        }
        if (e.type === 'tap') [hidden, tapped, walk] = [!hidden, !hidden, []];
        if (e.type !== 'scroll') continue;
        const by = last === null ? 0 : e.top - last;
        last = e.top;
        if (down.size === 0 && e.t > hand) { walk = []; continue; }
        hand = e.t + 150;
        if (e.top === 0 || e.top === e.max) { [hidden, tapped, walk] = [false, false, []]; continue; }
        if (by === 0) continue;
        if (walk.length && Math.sign(walk[0]) !== Math.sign(by)) walk = [];
        walk.push(by);
        const far = walk.reduce((a, b) => a + b, 0);
        if (far >= 12) hidden = true;
        if (far <= -24) [hidden, tapped] = [false, false];
      }
      return { hidden, tapped, room };
    };
    for (let i = 0; i < 60; i += 1) {
      t += rnd(120);
      const id = String(rnd(2));
      const kind = rnd(11);
      const [x, y] = [rnd(13), rnd(13)]; // 落点、抬手处都在 8 这条线两边
      if (kind === 0) max = rnd(3) === 0 ? rnd(30) : 100 + rnd(400);
      if (kind > 4) top = Math.max(0, top + rnd(41) - 20);
      top = Math.min(top, max);
      const e = kind === 0 ? { type: 'room', max, t } : kind === 1 ? { type: 'down', id, x: 0, y: 0, t } : kind === 2 ? { type: 'up', id, x, y, taken: rnd(5) === 0, t }
        : kind === 3 ? { type: 'tap', t } : kind === 4 ? { type: 'move', id, x, y, t } : { type: 'scroll', top, max, t };
      past.push(e);
      s = swipe('scroll', s, e);
      const want = replay();
      assert.equal(s.hidden, want.hidden, `种子 ${seed * 7907} 第 ${i} 步 ${JSON.stringify(e)}`);
      assert.ok(!s.hidden || want.tapped || want.room === null || want.room >= 12, `种子 ${seed * 7907} 第 ${i} 步：藏着又滚不出来`);
    }
  }
});

test('点空白：文档里切换，画布上不管', () => {
  assert.equal(doc([{ type: 'tap', t: 0 }]).hidden, true);
  assert.equal(doc([{ type: 'tap', t: 0 }, { type: 'tap', t: 500 }]).hidden, false);
  assert.equal(canvas([{ type: 'tap', t: 0 }]).hidden, false);
});

test('拖滑杆：按着就藏，松开 600ms 后回来', () => {
  const held = canvas([{ type: 'hold', held: true, t: 0 }]);
  assert.equal(held.hidden, true);
  const freed = canvas([{ type: 'hold', held: false, t: 100 }], held);
  assert.equal(canvas([{ type: 'tick', t: 100 + BACK_MS }], freed).hidden, false);
});

test('拖完滑杆 600ms 里又碰了一下文档：抬手再等 600ms 照样回来；这一下是在往下滚的照滚的算', () => {
  const freed = doc([{ type: 'hold', held: true, t: 0 }, { type: 'hold', held: false, t: 100 }]);
  const touched = doc([{ type: 'down', id: '1', x: 0, y: 0, t: 200 }, { type: 'tick', t: 5000 }], freed);
  assert.deepEqual([touched.hidden, touched.back], [true, null], '按着的时候不回来，也不留着计时');
  const up = doc([{ type: 'up', id: '1', t: 5100 }], touched);
  assert.equal(doc([{ type: 'tick', t: 5099 + BACK_MS }], up).hidden, true);
  assert.equal(doc([{ type: 'tick', t: 5100 + BACK_MS }], up).hidden, false);
  // 两根手指：抬起一根还算按着。
  const two = doc([{ type: 'down', id: '2', x: 0, y: 0, t: 210 }, { type: 'up', id: '1', t: 220 }], touched);
  assert.equal(two.back, null);
  assert.equal(doc([{ type: 'up', id: '2', t: 230 }], two).back, 230 + BACK_MS);
  // 碰的这一下往下滚了：是人滚着藏的，抬手不自己回来。
  const at = (top, t) => ({ type: 'scroll', top, max: 1000, t });
  const read = doc([at(100, 1), { type: 'down', id: '1', x: 0, y: 0, t: 200 }, at(105, 210), at(140, 220), { type: 'up', id: '1', t: 230 }], freed);
  assert.deepEqual([read.hidden, read.back], [true, null]);
});

test('随机：文档里没滚、没点，拖完滑杆以后不管怎么碰，全松开 600ms 就回来', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = random(seed * 6151);
    let [s, t, held, loose] = [initialSwipe, 0, false, null];
    const down = new Set();
    let hidden = false; // 笨办法：按过滑杆就藏，全松开满 600ms 才回来
    for (let i = 0; i < 80; i += 1) {
      t += rnd(300);
      if (hidden && loose !== null && t >= loose + BACK_MS) hidden = false;
      const id = String(rnd(3));
      const e = [{ type: 'down', id, x: 0, y: 0, t }, { type: 'up', id, t }, { type: 'hold', held: rnd(2) === 0, t }][rnd(3)];
      const busy = held || down.size > 0;
      s = swipe('scroll', swipe('scroll', s, { type: 'tick', t }), e);
      if (e.type === 'down') down.add(id);
      if (e.type === 'up') down.delete(id);
      if (e.type === 'hold') { held = e.held; hidden ||= held; }
      const now = held || down.size > 0;
      loose = now ? null : busy ? t : loose;
      assert.equal(s.hidden, hidden, `种子 ${seed * 6151} 第 ${i} 步 ${JSON.stringify(e)}`);
    }
  }
});

test('随机手指：和照着整段经过重算的笨办法一致', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = random(seed * 104729);
    let s = initialSwipe;
    let t = 0;
    const past = [];
    // 笨办法：把经过整个重放一遍，只记「哪几根按着、藏没藏、几时回来」。
    const replay = () => {
      const down = new Map();
      let hidden = false;
      let until = Infinity;
      let held = false;
      for (const e of past) {
        if (hidden && !held && down.size === 0 && e.t >= until && e.type === 'tick') hidden = false;
        if (e.type === 'down') { down.set(e.id, [e.x, e.y]); until = Infinity; }
        if (e.type === 'move' && down.has(e.id)) {
          const [x, y] = down.get(e.id);
          if ((e.x - x) ** 2 + (e.y - y) ** 2 > 64) hidden = true;
        }
        if (e.type === 'up' && down.delete(e.id) && down.size === 0 && !held && hidden) until = e.t + 600;
        if (e.type === 'hold' && e.held !== held) {
          held = e.held;
          if (held) { hidden = true; until = Infinity; } else if (down.size === 0) until = e.t + 600;
        }
      }
      return hidden;
    };
    for (let i = 0; i < 80; i += 1) {
      t += rnd(400);
      const id = String(rnd(3));
      const e = [
        { type: 'down', id, x: rnd(40), y: rnd(40), t }, { type: 'move', id, x: rnd(40), y: rnd(40), t }, { type: 'up', id, t },
        { type: 'hold', held: rnd(2) === 0, t }, { type: 'tick', t },
      ][rnd(5)];
      past.push(e);
      s = swipe('canvas', s, e);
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

test('滑动隐藏：自己调 motion 的（跨框的网页）交来的滚动都算人滚的', () => {
  const at = (top, t) => ({ type: 'scroll', top, max: 1000, t });
  const s = [at(100, 0), at(200, 5000)].reduce((state, e) => swipe('manual', state, e), initialSwipe);
  assert.equal(s.hidden, true);
});

test('看旧版本那一条上的字一级级收短：先去「改的」，再只留时间；「读不出来」一直留着', () => {
  const at = new Date(2026, 11, 24, 9, 5).toISOString();
  for (const [who, expected] of [
    ['你', ['9:05 你改的', '9:05 你', '9:05']],
    ['助手（别的会话）', ['9:05 助手（别的会话）改的', '9:05 助手（别的会话）', '9:05']],
    ['外部改动', ['9:05 外部改动', '9:05']],
  ]) {
    const title = versionTitle({ n: 2, at, who }, new Date(2026, 11, 24));
    assert.deepEqual(shorterLabels(title), expected);
    assert.deepEqual(shorterLabels(`${title}，读不出来`), expected.map((one) => `${one}，读不出来`));
  }
  assert.deepEqual(shorterLabels(versionTitle({ n: 2, at, who: '你' }, new Date(2027, 0, 1))), ['2026年12月24日 9:05 你改的', '2026年12月24日 9:05 你', '2026年12月24日 9:05']);
  assert.deepEqual(shorterLabels('第 7 版'), ['第 7 版']);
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
  const last = (today) => stackedLabels(shorterLabels(versionTitle({ n: 2, at, who: '你' }, today)).at(-1));
  assert.deepEqual(last(new Date(2026, 11, 23)), []);
  assert.deepEqual(last(new Date(2026, 11, 24)), ['12月23日\n16:53']);
  assert.deepEqual(last(new Date(2027, 0, 1)), ['2026年12月23日\n16:53', '2026年\n12月23日\n16:53']);
  assert.deepEqual(stackedLabels('16:53，读不出来'), ['16:53\n读不出来']);
  assert.deepEqual(stackedLabels('2026年12月23日 16:53，读不出来'), ['2026年12月23日\n16:53，读不出来', '2026年\n12月23日\n16:53\n读不出来']);
  assert.deepEqual(stackedLabels('第 7 版'), []);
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
    if (keep.length === 0 || area.h < size.height) { assert.deepEqual([got.x, got.y], [base.x, base.y], why); continue; }
    const right = Math.max(area.x, area.x + area.w - size.width);
    assert.ok(got.x >= area.x && got.x <= right && got.y >= area.y && got.y <= area.y + area.h - size.height, `出了范围，${why}`);
    const covered = (x, y) => keep.reduce((sum, r) => sum + lap({ x, y, w: size.width, h: size.height }, r), 0);
    const rows = [thing.y - 8 - size.height, thing.y + thing.h + 8].filter((y) => y >= area.y && y + size.height <= area.y + area.h);
    const free = [];
    for (const y of [base.y, ...rows]) for (let x = area.x; x <= right; x += 1) if (covered(x, y) === 0) free.push({ x, y });
    if (free.length > 0) assert.equal(covered(got.x, got.y), 0, `有空地方却盖住了，${why}`);
    if (free.length > 0) assert.equal(marks.reduce((sum, r) => sum + lap({ x: Math.round(got.x), y: Math.round(got.y), w: size.width, h: size.height }, r), 0), 0, `取整以后叠着了，${why}`);
    // 摆在上一回那一边、正对着就空着的，不换边。
    const kept = [base.y, ...rows].find((y) => (y < thing.y ? 'up' : 'down') === had && covered(base.x, y) === 0);
    if (kept !== undefined) assert.deepEqual([got.x, got.y], [base.x, kept], `白白换了地方，${why}`);
    const hidden = (x, y) => keep.filter((r) => r.x + r.w / 2 >= x && r.x + r.w / 2 <= x + size.width && r.y + r.h / 2 >= y && r.y + r.h / 2 <= y + size.height).length;
    const open = [base.y, ...rows].some((y) => Array.from({ length: Math.floor(right - area.x) + 1 }, (_, i) => area.x + i).some((x) => hidden(x, y) === 0));
    if (open) assert.equal(hidden(got.x, got.y), 0, `标记中心能露着却盖住了，${why}`);
  }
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
