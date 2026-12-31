// 圈一块的算法（image-editor/src/area-mask.ts、area-edge.ts）：拆开重写过的，和定下样子时的那份（fixtures/area-first）逐字节一样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { polygon } from '../plugin/lib/image/core.mjs';
import * as firstArea from './fixtures/area-first/area.mjs';
import * as firstEdge from './fixtures/area-first/edge.mjs';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const mask = await load('image-editor/src/area-mask');
const edge = await load('image-editor/src/area-edge');

const SEED = Number(process.env.AREA_SEED ?? 1050001);
const ROUNDS = Number(process.env.AREA_ROUNDS ?? 240);
/** 每一粒种子一串固定的随机数。 */
function dice(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, whole: (from, to) => from + Math.floor(next() * (to - from + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
}

const bytes = (one) => Buffer.from(one.data);
function same(got, wanted, what) {
  assert.deepEqual([[...got.at], got.w, got.h], [[...wanted.at], wanted.w, wanted.h], `${what}：框`);
  if (Buffer.compare(bytes(got), bytes(wanted)) !== 0) {
    const at = got.data.findIndex((value, i) => value !== wanted.data[i]);
    assert.fail(`${what}：第 ${at} 格是 ${got.data[at]}，该是 ${wanted.data[at]}`);
  }
}
const sameLines = (got, wanted, what) => {
  assert.equal(got.length, wanted.length, `${what}：几圈`);
  got.forEach((line, i) => assert.equal(Buffer.compare(Buffer.from(line.buffer, line.byteOffset, line.byteLength), Buffer.from(wanted[i].buffer, wanted[i].byteOffset, wanted[i].byteLength)), 0, `${what}：第 ${i} 圈`));
};

/** 一张随机的蒙版：几个毛边的圆、几个洞、碎点、带过渡的边；常有一侧贴着地界。 */
function draw(roll, W, H, seen) {
  const data = new Uint8Array(W * H);
  const blobs = roll.whole(1, 4);
  for (let k = 0; k < blobs; k++) {
    const [cx, cy, r] = [roll.next() * W, roll.next() * H, (0.08 + roll.next() * 0.4) * Math.min(W, H)];
    const [teeth, deep, hole, soft] = [roll.whole(3, 40), roll.next() * 0.25, roll.next() < 0.4, roll.pick([0.5, 1, 4])];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / (1 + deep * Math.sin(Math.atan2(y - cy, x - cx) * teeth));
        const v = Math.round(255 * Math.max(0, Math.min(1, (r - d) / soft + 0.5)));
        const out = hole ? Math.min(v, Math.round(255 * Math.max(0, Math.min(1, (d - r * 0.4) / soft + 0.5)))) : v;
        if (out > data[y * W + x]) data[y * W + x] = out;
      }
    }
    if (hole) seen.hole = (seen.hole ?? 0) + 1;
  }
  for (let k = roll.pick([0, 0, 5, 40]); k > 0; k--) data[roll.whole(0, W * H - 1)] = roll.pick([0, 90, 127, 128, 200, 255]);
  const out = firstArea.trim({ at: [0, 0], w: W, h: H, data });
  if (out.at[0] === 0 || out.at[1] === 0 || out.at[0] + out.w === W || out.at[1] + out.h === H) seen.rim = (seen.rim ?? 0) + 1;
  return out;
}
/** 整个挪开：地界不从 0 起的也走一遍，结果跟着挪、数不变。 */
const shifted = (one, [dx, dy]) => ({ ...one, at: [one.at[0] + dx, one.at[1] + dy] });

test('加、减、反过来、大一圈小一圈、清碎点，和样子里的逐字节一样', () => {
  const seen = {};
  const count = (name) => { seen[name] = (seen[name] ?? 0) + 1; };
  for (let seed = SEED; seed < SEED + ROUNDS; seed++) {
    const roll = dice(seed);
    const [W, H] = [roll.whole(20, 220), roll.whole(20, 220)];
    const a = draw(roll, W, H, seen);
    const b = draw(roll, W, H, seen);
    const by = [roll.whole(0, 50), -roll.whole(0, 50)];
    const move = roll.pick([[0, 0], [by[0], -30], [-70, 5]]);
    const room = [move[0], move[1], move[0] + W, move[1] + H];
    const [am, bm] = [shifted(a, move), shifted(b, move)];
    const check = (got, wanted, what) => same(got, shifted(wanted, wanted.w ? move : [0, 0]), `第 ${seed} 粒 ${what}`);
    check(mask.join(am, bm), firstArea.join(a, b), '加');
    check(mask.minus(am, bm), firstArea.minus(a, b), '减');
    check(mask.flip(am, room), firstArea.flip(a, W, H), '反过来');
    check(mask.trim({ at: [...move], w: W, h: H, data: mask.lay(am, room).data }), a, '收紧');
    assert.equal(mask.sizeOf(am), firstArea.sizeOf(a));
    for (const r of [roll.whole(1, 6), -roll.whole(1, 6), roll.whole(7, 60), -roll.whole(7, 60), roll.next() * 8, -roll.next() * 8]) {
      const got = mask.grow(am, r, room);
      check(got, firstArea.grow(a, r, W, H), `边挪 ${r}`);
      if (!got.w) count('收没了');
      if (Math.abs(r) > Math.min(a.w, a.h) / 2) count('挪得比东西还大');
      count(r > 0 ? '大一圈' : '小一圈');
    }
    const clean = mask.tidy(am, room);
    check(clean, firstArea.tidy(a, W, H), '清碎点');
    if (clean !== am) count('真清掉了');
  }
  for (const name of ['hole', 'rim', '收没了', '挪得比东西还大', '真清掉了']) assert.ok(seen[name] >= ROUNDS / 12, `「${name}」只碰到 ${seen[name] ?? 0} 次`);
});

test('描线、抓、拖、落回、压暗、短条，和样子里的逐字节一样', () => {
  const seen = {};
  const count = (name) => { seen[name] = (seen[name] ?? 0) + 1; };
  for (let seed = SEED + 10000; seed < SEED + 10000 + ROUNDS; seed++) {
    const roll = dice(seed);
    const [W, H] = [roll.whole(40, 260), roll.whole(40, 260)];
    const one = draw(roll, W, H, seen);
    // 样子里有一处毛病：某一行开头的位置正好算成 -1 时，被当成「没有这一行」，没扫到的也抹成 0（下一条测试单看它）。这种不拿来比。
    if (one.w && (one.at[0] - 1) % one.w === 0 && (one.at[0] - 1) / one.w < one.h && one.at[0] > 0) { count('会抹掉一行'); continue; }
    const room = [0, 0, W, H];
    const z = roll.pick([0.15, 0.4, 1, 1.7, 4]);
    const say = (what) => `第 ${seed} 粒 ${what}`;
    const lines = edge.linesOf(one);
    sameLines(lines, firstEdge.lines(one), say('描线'));
    if (lines.length > 3) count('好几圈');
    for (const line of lines.slice(0, 5)) assert.deepEqual(edge.thinned(line, Math.min(0.7, 0.3 / z)), firstEdge.thin(line, Math.min(0.7, 0.3 / z)), say('抽稀'));
    assert.deepEqual(edge.barsOf(one, z, room).map(({ at, dir, half }) => ({ at, dir, half })), firstEdge.bars(one, z, W, H).map(({ at, dir, half }) => ({ at, dir, half })), say('短条'));
    if (lines.length === 0) continue;
    for (let k = 0; k < 4; k++) {
      const line = roll.pick(lines);
      const i = roll.whole(0, (line.length >> 1) - 1) * 2;
      const p = [line[i] + (roll.next() - 0.5) * 40 / z, line[i + 1] + (roll.next() - 0.5) * 40 / z];
      const reach = roll.pick([undefined, { out: 10, inn: 8 }]);
      const hit = edge.grab(one, p, z, reach);
      const was = firstEdge.grab(one, p, z, reach);
      assert.deepEqual(hit && [lines.indexOf(hit.line), hit.i, hit.u, hit.at, hit.d], was && [firstEdge.lines(one).indexOf(was.line), was.i, was.u, was.at, was.d], say('抓'));
      if (!hit) { count('没抓着'); continue; }
      const tug = edge.begin(one, hit, z, room);
      const tugWas = firstEdge.begin(one, was, z, W, H);
      assert.deepEqual(edge.near(tug), firstEdge.handy(tugWas), say('描粗的那一段'));
      const hand = [(roll.next() - 0.5) * 300, (roll.next() - 0.5) * 300].map((v) => v * roll.pick([0.02, 0.3, 1]));
      const d = edge.eased(hand).map((v) => v / z);
      assert.deepEqual(d, firstEdge.eased(hand).map((v) => v / z), say('起步'));
      const now = edge.pull(tug, d);
      const nowWas = firstEdge.pull(tugWas, d);
      assert.equal(now === null, nowWas === null, say('动没动'));
      const view = [roll.whole(-20, W / 2), roll.whole(-20, H / 2), roll.whole(W / 2 + 5, W + 20), roll.whole(H / 2 + 5, H + 20)];
      assert.deepEqual(edge.shade(one, now?.patch ?? null, view, z), firstEdge.shade(one, nowWas?.patch, view, z), say('压暗'));
      if (!now) { count('没动'); continue; }
      same(now.patch, nowWas.patch, say('扫过的'));
      assert.deepEqual([now.a, now.b, now.tip], [nowWas.a, nowWas.b, nowWas.tip], say('跟着走的'));
      assert.deepEqual(edge.outline(tug, now), firstEdge.outline(tugWas, nowWas), say('拖着时的线'));
      const after = edge.bake(one, now.patch);
      same(after, firstEdge.bake(one, nowWas.patch), say('落回'));
      if (mask.sizeOf(after) !== mask.sizeOf(one)) count('真拖动了');
      // 没扫到的一格都没变
      const wide = mask.lay(one, room);
      const wideAfter = mask.lay(mask.trim(after), room);
      const [px, py, pr, pb] = mask.boxOf(now.patch);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x < px || x >= pr || y < py || y >= pb) && wide.data[y * W + x] !== wideAfter.data[y * W + x]) assert.fail(say(`没扫到的 ${x},${y} 变了`));
    }
  }
  for (const [name, least] of [['好几圈', ROUNDS / 8], ['没抓着', 20], ['没动', 20], ['真拖动了', ROUNDS], ['hole', 20], ['rim', 20]]) assert.ok(seen[name] >= least, `「${name}」只碰到 ${seen[name] ?? 0} 次`);
});

test('左边从第 1 格起的，拖一下别处一格不变（样子里这时会抹掉最上面一行）', () => {
  const W = 120;
  const one = firstArea.trim({ at: [0, 0], w: W, h: 80, data: Uint8Array.from({ length: W * 80 }, (_, i) => (i % W >= 1 && i % W < 90 && i >= W * 10 && i < W * 70 ? 255 : 0)) });
  assert.deepEqual([...one.at], [1, 10]);
  const p = [90, 40];
  const now = edge.pull(edge.begin(one, edge.grab(one, p, 1), 1, [0, 0, W, 80]), [12, 0]).patch;
  const was = firstEdge.pull(firstEdge.begin(one, firstEdge.grab(one, p, 1), 1, W, 80), [12, 0]).patch;
  const changed = (patch, row, many) => Array.from({ length: many }, (_, x) => mask.valueAt(patch, patch.at[0] + x, row) !== mask.valueAt(one, patch.at[0] + x, row)).filter(Boolean).length;

  assert.ok(now.at[1] <= 10, '扫过的那一片带着最上面一行');
  assert.equal(changed(now, 10, 4), 0);
  assert.ok(changed(was, 10, 4) > 0, '样子里那份在这儿抹掉了几格；不抹了就把上一条测试里跳过的那一句去掉');
  assert.ok(changed(now, 40, now.w) > 0, '拖到的地方真的变了');
});

test('点涂实：地界不从 0 起也一样；改一格就比得出来', () => {
  let fewer = 0;
  const ring = Array.from({ length: 120 }, (_, i) => [60.3 + 41.7 * Math.cos((i / 60) * Math.PI), 50.8 + 41.7 * Math.sin((i / 60) * Math.PI)]);
  const wanted = firstArea.fromPoly(ring, 130, 90);
  same(mask.fromRing(ring, [0, 0, 130, 90], polygon), wanted, '从 0 起');
  same(mask.fromRing(ring.map(([x, y]) => [x - 64, y + 32]), [-64, 32, 66, 122], polygon), shifted(wanted, [-64, 32]), '挪开的');
  // 大的：分块算的，和整个算一样；中间那些块确实没问过它
  const roll = dice(SEED + 20000);
  for (let k = 0; k < 40; k++) {
    const [w, h] = [roll.whole(300, 700), roll.whole(300, 600)];
    const turn = roll.next() * Math.PI;
    const [cx, cy, a, b] = [roll.next() * w, roll.next() * h, 40 + roll.next() * w, 40 + roll.next() * h];
    const many = roll.pick([4, 4, 120]);
    const points = many === 4 ? [[-a, -b], [a, -b], [a, b], [-a, b]].map(([x, y]) => [cx + x * Math.cos(turn) - y * Math.sin(turn), cy + x * Math.sin(turn) + y * Math.cos(turn)])
      : Array.from({ length: many }, (_, i) => [cx + a * Math.cos((i / many) * 2 * Math.PI), cy + b * Math.sin((i / many) * 2 * Math.PI)]);
    let asked = 0;
    const counted = (...all) => { const part = polygon(...all); asked += part.w * part.h; return part; };
    const got = mask.fromRing(roll.pick([points, [...points].reverse()]), [0, 0, w, h], counted);
    same(got, firstArea.fromPoly(points, w, h), `大的第 ${k} 个`);
    if (asked < got.w * got.h * 0.7) fewer++;
  }
  assert.ok(fewer > 10, `只有 ${fewer} 个跳过了中间`);
  const other = { ...wanted, data: wanted.data.slice() };
  other.data[1234] ^= 1;
  assert.throws(() => same(other, wanted, '改过一格'), /第 1234 格/);
});

test('一步一步退：随机改几十下，再一路退回去、重做回来，每一张都一字不差，记的只有变过的', async () => {
  const { work, goBack } = await load('image-editor/src/area-work');
  let kept = 0;
  let whole = 0;
  const did = {};
  for (let seed = SEED + 30000; seed < SEED + 30000 + ROUNDS / 8; seed++) {
    const roll = dice(seed);
    const [W, H] = [roll.whole(200, 400), roll.whole(200, 400)];
    const room = [0, 0, W, H];
    let now = mask.EMPTY;
    const states = [now];
    const backs = [];
    const run = (what, more = {}) => {
      const { mask: next, back, size, before, lines } = work({ now, room, level: 0, what, ...more });
      assert.equal(size, mask.sizeOf(next));
      assert.equal(before, mask.sizeOf(more.solid ? mask.flip(now, room) : now));
      sameLines(lines, firstEdge.lines(next), `第 ${seed} 粒 线`);
      did[what.do] = (did[what.do] ?? 0) + 1;
      return { next, back };
    };
    for (let k = 0; k < 14; k++) {
      const kind = k === 0 ? 'set' : roll.pick(['set', 'join', 'minus', 'grow', 'grow', 'bake', 'bake']);
      const other = kind === 'grow' || kind === 'bake' ? null : draw(roll, W, H, {});
      let what = { do: kind, with: other };
      if (kind === 'grow') what = { do: 'grow', by: roll.whole(-12, 12) };
      if (kind === 'bake') {
        const [line] = edge.linesOf(now);
        if (!line) continue;
        const i = roll.whole(0, (line.length >> 1) - 1) * 2;
        const pulled = edge.pull(edge.begin(now, edge.grab(now, [line[i], line[i + 1]], 1), 1, room), [roll.whole(-60, 60), roll.whole(-60, 60)]);
        if (!pulled) continue;
        what = { do: 'bake', patch: pulled.patch };
      }
      const { next, back } = run(what, roll.next() < 0.2 ? { solid: true } : {});
      now = next;
      states.push(now);
      backs.push(back);
      kept += back.runs.byteLength + back.bytes.byteLength;
      whole += states.at(-2).data.length;
    }
    const ahead = [];
    for (let k = states.length - 1; k > 0; k--) {
      const { next, back } = run({ do: 'back', steps: [backs[k - 1]] });
      same(next, states[k - 1], `第 ${seed} 粒 退到第 ${k - 1} 张`);
      ahead.push(back);
      now = next;
    }
    for (let k = 1; k < states.length; k++) {
      const { next } = run({ do: 'back', steps: [ahead.pop()] });
      same(next, states[k], `第 ${seed} 粒 重做到第 ${k} 张`);
      now = next;
    }
    same(run({ do: 'back', steps: [...backs].reverse() }).next, states[0], `第 ${seed} 粒 一口气退回去`);
    // 退错了张看得出来
    if (states.length > 3 && Buffer.compare(bytes(states[1]), bytes(states[2])) !== 0) assert.throws(() => same(goBack(states[3], backs[0]), states[1], '退错'));
  }
  for (const name of ['set', 'join', 'minus', 'grow', 'bake']) assert.ok(did[name] >= 10, `${name} 只走了 ${did[name]} 次`);
  assert.ok(kept < whole / 2, `记了 ${kept}，整张整张存是 ${whole}`);
});

test('线程起不来、半路没了，都在页面里算完', async () => {
  const { createBackstage } = await load('image-editor/src/area-back');
  const { work } = await load('image-editor/src/area-work');
  const room = [0, 0, 100, 80];
  const job = { now: mask.EMPTY, room, level: 0, what: { do: 'set', with: draw(dice(SEED), 100, 80, {}) } };
  const wanted = work(job).mask;
  for (const start of [null, () => { throw new Error('不许'); }]) {
    const back = createBackstage(start);
    same((await back.run(job)).mask, wanted, '没线程');
    assert.equal(back.where(), 'page');
  }
  // 线程收了活不吭声、报错、说算不了
  const ends = [];
  const silent = createBackstage(() => { const one = { postMessage() { setTimeout(() => one.onerror({}), 5); }, terminate: () => ends.push(1) }; return one; });
  assert.equal(silent.where(), 'thread');
  const [a, b] = await Promise.all([silent.run(job), silent.run(job)]);
  same(a.mask, wanted, '没了以后');
  same(b.mask, wanted, '排着的那件');
  assert.equal(silent.where(), 'page');
  assert.equal(ends.length, 1);
  const stuck = createBackstage(() => { const one = { postMessage: ({ n }) => setTimeout(() => one.onmessage({ data: { n, error: '坏了' } }), 1), terminate() {} }; return one; });
  await assert.rejects(stuck.run(job), /坏了/);
});
