// 助手指着的几处怎么摆（editor-kit/src/focus/place.ts）：哪边、那一小句贴哪、边上那一条停哪。随机摆一堆浮着的东西，和一格一格扫出来的笨办法比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeAt, isSeen, overlap, sayAt, sideOf } from '../vendor/open-artifacts/packages/editor-kit/src/focus/place.ts';
import { edgeWords } from '../vendor/open-artifacts/packages/editor-kit/src/focus/pointed.ts';

const CLEAR = { x: 0, y: 44, w: 800, h: 556 };
const SIZE = { w: 120, h: 26 };
const inside = (place, size, clear) => place.x >= clear.x && place.y >= clear.y && place.x + size.w <= clear.x + clear.w && place.y + size.h <= clear.y + clear.h;
const at = (place, size = SIZE) => ({ ...place, ...size });

function random(seed) {
  let state = seed;
  const next = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  return (low, high) => Math.round(low + next() * (high - low));
}

test('看得见、在哪边：露出一点边不算看见；斜着出去的按差得最远的那一边；文档只分上下', () => {
  assert.equal(isSeen({ x: 790, y: 100, w: 100, h: 50 }, CLEAR), true);
  assert.equal(isSeen({ x: 795, y: 100, w: 100, h: 50 }, CLEAR), false);
  assert.equal(isSeen({ x: 100, y: 0, w: 100, h: 48 }, CLEAR), false, '压在外框底下的不算');
  assert.equal(isSeen({ x: 100, y: 100, w: 3, h: 3 }, CLEAR), true, '本来就小的整个露着就算');
  assert.equal(sideOf({ x: 900, y: 1500, w: 10, h: 10 }, CLEAR), 'down');
  assert.equal(sideOf({ x: 2900, y: 1500, w: 10, h: 10 }, CLEAR), 'right');
  assert.equal(sideOf({ x: -500, y: 20, w: 10, h: 10 }, CLEAR), 'left');
  assert.equal(sideOf({ x: 2900, y: 1500, w: 10, h: 10 }, CLEAR, true), 'down');
});

test('那一小句：先上、下、右、左；文档先放段末空处、再往下；挡着就挪过去', () => {
  const box = { x: 300, y: 300, w: 200, h: 80 };
  const plain = { box, size: SIZE, clear: CLEAR, avoid: [], others: [] };
  assert.deepEqual(sayAt(plain), { x: 294, y: 264 });
  assert.deepEqual(sayAt({ ...plain, below: true }), { x: 294, y: 390 });
  assert.deepEqual(sayAt({ ...plain, below: true, tail: { x: 508, y: 330 } }), { x: 508, y: 330 });
  const bar = { x: 250, y: 240, w: 300, h: 40 };
  assert.deepEqual(sayAt({ ...plain, avoid: [bar] }), { x: 294, y: 390 }, '上面有贴身条就放下面');
  const around = [bar, { x: 250, y: 385, w: 300, h: 40 }, { x: 505, y: 300, w: 40, h: 80 }, { x: 160, y: 300, w: 138, h: 80 }];
  const there = sayAt({ ...plain, avoid: around });
  assert.ok(around.every((one) => overlap(at(there), one) === 0), `四边都有东西时要挪过去：${JSON.stringify(there)}`);
  assert.ok(inside(sayAt({ ...plain, box: { x: -500, y: -500, w: 3000, h: 3000 } }), SIZE, CLEAR), '比画面还大的也摆在里头');
});

test('随机：那一小句总在露着的一块里；四边原位有一处谁都不压，摆出来的就谁都不压', () => {
  let freed = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const pick = random(seed);
    const rect = (w, h) => ({ x: pick(-40, 780), y: pick(0, 580), w: pick(10, w), h: pick(10, h) });
    const box = rect(300, 200);
    const avoid = Array.from({ length: pick(0, 6) }, () => rect(300, 120));
    const others = Array.from({ length: pick(0, 2) }, () => rect(200, 100));
    const place = sayAt({ box, size: SIZE, clear: CLEAR, avoid, others });
    assert.ok(inside(place, SIZE, CLEAR), `种子 ${seed}`);
    const x = Math.max(8, Math.min(box.x - 6, 800 - 8 - SIZE.w));
    const y = Math.max(52, Math.min(box.y + box.h / 2 - SIZE.h / 2, 600 - 8 - SIZE.h));
    const free = [{ x, y: box.y - 10 - SIZE.h }, { x, y: box.y + box.h + 10 }, { x: box.x + box.w + 10, y }, { x: box.x - 10 - SIZE.w, y }]
      .some((one) => inside(one, SIZE, { x: 8, y: 52, w: 784, h: 540 }) && [...avoid, ...others, box].every((other) => overlap(at(one), other) === 0));
    if (!free) continue;
    freed += 1;
    assert.ok([...avoid, box].every((one) => overlap(at(place), one) === 0), `种子 ${seed}：有空处却压着东西`);
  }
  assert.ok(freed > 1000, `有空处的只有 ${freed} 次，测不出东西`);
});

test('随机：边上那一条贴着边、离那一处最近；沿边扫得到空处就不压东西', () => {
  let blocked = 0;
  let inward = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const pick = random(seed);
    const side = ['up', 'down', 'left', 'right'][pick(0, 3)];
    const most = seed % 5 === 0 ? 700 : 260; // 隔几次来几条长的，占满一边
    const avoid = Array.from({ length: pick(0, 5) }, () => ({ x: pick(-20, 780) - (most > 260 ? 300 : 0), y: pick(20, 580) - (most > 260 ? 200 : 0), w: pick(20, most), h: pick(20, most - 60) }));
    const target = { x: pick(-900, 1700), y: pick(-900, 1700) };
    const place = edgeAt({ side, size: SIZE, clear: CLEAR, avoid, at: target });
    assert.ok(inside(place, SIZE, CLEAR), `种子 ${seed}`);
    const flat = side === 'up' || side === 'down';
    const edge = { up: 52, down: 600 - 8 - SIZE.h, left: 8, right: 800 - 8 - SIZE.w }[side];
    if ((flat ? place.y : place.x) !== edge) { // 往里让了一行：沿边真的没有空处，让开以后也真的没压着
      inward += 1;
      const [from, to] = flat ? [8, 800 - 8 - SIZE.w] : [52, 600 - 8 - SIZE.h];
      for (let along = from; along <= to; along += 1) {
        const one = flat ? { x: along - 4, y: edge, w: SIZE.w + 8, h: SIZE.h } : { x: edge, y: along - 4, w: SIZE.w, h: SIZE.h + 8 };
        assert.ok(avoid.some((other) => overlap(one, other) > 0), `种子 ${seed}：沿边还有空处却往里让了`);
      }
      assert.ok(avoid.every((other) => overlap(at(place), other) === 0), `种子 ${seed}：让开了还压着`);
      continue;
    }
    const [low, high] = flat ? [8, 800 - 8 - SIZE.w] : [52, 600 - 8 - SIZE.h];
    const want = Math.max(low, Math.min(flat ? target.x - SIZE.w / 2 : target.y - SIZE.h / 2, high));
    let best = null;
    for (let along = low; along <= high; along += 1) {
      const one = flat ? { x: along, y: place.y } : { x: place.x, y: along };
      if (avoid.some((other) => overlap(at(one), other) > 0)) continue;
      if (best === null || Math.abs(along - want) < Math.abs(best - want)) best = along;
    }
    const mine = flat ? place.x : place.y;
    if (best === null) continue;
    if (Math.abs(best - want) >= 1) blocked += 1;
    // 我们离障碍留 4 像素，所以可能比扫出来的远一点；空处窄到留不出这 4 像素的，两边都不算。
    const roomy = avoid.every((other) => overlap({ ...at(flat ? { x: best, y: place.y } : { x: place.x, y: best }), ...(flat ? { x: best - 4, w: SIZE.w + 8 } : { y: best - 4, h: SIZE.h + 8 }) }, other) === 0);
    if (roomy) assert.ok(avoid.every((other) => overlap(at(place), other) === 0), `种子 ${seed}：沿边有空处却压着东西`);
    if (avoid.every((other) => overlap(at(place), other) === 0)) assert.ok(Math.abs(mine - want) <= Math.abs(best - want) + SIZE.w + 8 || !roomy, `种子 ${seed}：停得比最近的空处远`);
  }
  assert.ok(blocked > 300, `被挡过的只有 ${blocked} 次`);
  assert.ok(inward > 0, '一次都没往里让过');
  // iPhone 底下正中一条提示，两边都放不下：停在它上面一行。
  const phone = { side: 'down', size: { w: 109, h: 25 }, clear: { x: 0, y: 40, w: 390, h: 740 }, at: { x: 163, y: 1800 } };
  assert.deepEqual(edgeAt({ ...phone, avoid: [{ x: 117, y: 752, w: 156, h: 32 }] }), { x: 108.5, y: 723 });
});

test('边上那一条的话：全在外面时是那句话带箭头，几处写共几处；还有看得见的就只说还有几处', () => {
  const all = { say: '是这段吗', from: null, total: 1, all: true };
  assert.equal(edgeWords('down', 1, all), '↓ 是这段吗');
  assert.equal(edgeWords('right', 2, { ...all, total: 3, from: '写周报' }), '「写周报」是这段吗（共 3 处） →');
  assert.equal(edgeWords('up', 1, { ...all, say: null }), '↑ 助手指的在上面');
  assert.equal(edgeWords('left', 2, { ...all, all: false }), '← 还有 2 处');
});
