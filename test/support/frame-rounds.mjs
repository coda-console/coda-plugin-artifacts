// 裁剪几何（plugin/lib/image/frame.mjs）的随机核对：每条性质一个函数，收「哪一份 frame.mjs」和种子，回各种情形碰到几次。
// 题目（随机的框、拉正以后多大）一律拿没写坏的那份出；比的那一边是另写的笨办法：九个数解方程得来，歪、加边、翻、转一步一步做，不看 frame.mjs 怎么算。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { EACH, layersIn, MEGABYTES, pointsFor } from '../../plugin/lib/image/doc.mjs';
import { enough, KIT } from '../../plugin/lib/image/frame.mjs';
import { random } from './random.mjs';

const FAR = 200_000, SRC = '9f'.repeat(32);
export const POSES = [undefined, ...[0, 1, 2, 3].flatMap((turn) => [{ turn }, { turn, mirror: true }])].filter((pose) => !pose || pose.turn || pose.mirror);
export const counter = () => {
  const seen = {};
  return { seen, hit: (name, when = true) => { seen[name] = (seen[name] ?? 0) + (when ? 1 : 0); } };
};
/** 每一样都真的碰到过。 */
export const allHit = (seen, least = 1) => { for (const [name, n] of Object.entries(seen)) assert.ok(n >= least, `「${name}」只碰到 ${n} 次`); };
const near = (a, b, slack, why) => assert.ok(a && b && Math.abs(a[0] - b[0]) <= slack && Math.abs(a[1] - b[1]) <= slack, `${why}：${a} 和 ${b}`);

// ---- 随机的一份 ----
const whole = (r, low, high) => low + r.int(high - low + 1);
/** 四个点：正着的一块、平行的、斜着拍的、消失线穿过照片的、贴着一个角的小块。 */
export function randomQuad(r, { w, h }) {
  for (;;) {
    const j = (a) => r.next() * a, kind = r.int(6);
    const [x0, y0, x1, y1] = [whole(r, 0, w >> 1), whole(r, 0, h >> 1), whole(r, w >> 1, w), whole(r, h >> 1, h)];
    const lean = whole(r, 0, w >> 2), inset = j((x1 - x0) * 0.47);
    let quad = [
      () => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
      () => [[x0 + lean, y0], [x1, y0], [x1 - lean, y1], [x0, y1]],
      () => [[j(w * 0.3), j(h * 0.3)], [w - j(w * 0.3), j(h * 0.3)], [w - j(w * 0.3), h - j(h * 0.3)], [j(w * 0.3), h - j(h * 0.3)]],
      () => [[x0 + inset, y0], [x1 - inset, y0 + j(h * 0.05)], [x1, y1], [x0, y1 - j(h * 0.05)]],
      () => [[x0, y0], [x0 + 30 + j(w * 0.1), y0 + j(20)], [x0 + 25 + j(w * 0.1), y0 + 30 + j(h * 0.1)], [x0, y0 + 25 + j(h * 0.05)]],
      () => [[j(w), j(h)], [j(w), j(h)], [j(w), j(h)], [j(w), j(h)]],
    ][kind]().map((p) => p.map(Math.round));
    const at = r.int(4);
    if (kind === 3) quad = [...quad.slice(at), ...quad.slice(0, at)];
    const corner = quad.map((p, i) => { const [q, s] = [quad[(i + 1) % 4], quad[(i + 2) % 4]]; return (q[0] - p[0]) * (s[1] - q[1]) - (q[1] - p[1]) * (s[0] - q[0]); });
    if (corner.every((v) => v > 576) && quad.every((p, i) => Math.hypot(p[0] - quad[(i + 1) % 4][0], p[1] - quad[(i + 1) % 4][1]) >= 24)) return quad;
  }
}
const randomCanvas = (r) => {
  const [w, h] = r.pick([
    () => [whole(r, 40, 700), whole(r, 40, 700)], () => [whole(r, 300, 4000), whole(r, 300, 3000)], () => [8000, 6000], () => [9999, 5000], () => [1179, whole(r, 20_000, 40_000)],
    () => [whole(r, 16, 40), whole(r, 16_000, 60_000)],
  ])(), kind = r.pick(['jpeg', 'png', 'webp']), long = Math.max(w, h);
  return { v: 1, w, h, src: SRC, kind: long > 16_383 && kind === 'webp' ? 'png' : kind, space: 'srgb' };
};
/** 收得下的一份 frame：六项各自随便有没有，连两头的数。`calm`：不要两头的数。 */
export function randomFrame(r, canvas, { calm = false } = {}) {
  const frame = {};
  if (r.int(5)) {
    for (let i = 0; ; i++) {
      const quad = r.int(5) < 2 ? randomQuad(r, canvas) : undefined, base = quad ? KIT.flatOf(canvas, quad) : canvas;
      const wild = !calm && r.int(4) === 0;
      const size = [base.w, base.h].map((v) => r.pick([() => v, () => whole(r, 16, Math.max(16, v)), () => whole(r, 16, 200), () => (wild ? r.pick([FAR, whole(r, 16, FAR)]) : v * 2)])()).map((v) => Math.min(FAR, Math.max(16, v)));
      const at = [base.w, base.h].map((v, k) => r.pick([() => 0, () => whole(r, 0, v), () => whole(r, -v, v), () => Math.round((v - size[k]) / 2), () => (wild ? whole(r, -FAR, FAR) : 0)])()).map((v) => Math.min(FAR, Math.max(-FAR, v)));
      const box = { at, size, tilt: r.int(3) ? 0 : r.pick([-45, 45, 0.1, -0.1, whole(r, -450, 450) / 10]), ...(quad ? { quad } : {}) };
      if (enough(canvas, box)) { frame.box = box; break; }
      if (i > 60) break;
    }
  }
  if (r.int(3)) { const pose = r.pick(POSES); if (pose) frame.pose = { ...pose }; }
  const reach = Math.max(canvas.w, canvas.h);
  if (r.int(3) === 0) frame.pad = Array.from({ length: 4 }, () => r.pick([() => 0, () => whole(r, 0, 300), () => whole(r, 0, Math.min(FAR, 2 * reach)), () => (calm ? 1 : r.pick([FAR, whole(r, 0, FAR)]))])());
  if (r.int(4) === 0) frame.round = r.pick([0, 100, r.int(101)]);
  if (r.int(3) === 0) frame.size = { [r.pick(['w', 'h'])]: r.pick([() => whole(r, 1, 40), () => whole(r, 100, 5000), () => whole(r, 1, 1_000_000), () => r.pick([1, 1_000_000])])() };
  if (r.int(3) === 0) frame.fill = r.pick(['#ffffff', 'blur']);
  return frame;
}

// ---- 笨办法 ----
/** 四个点 → 四个角的九个数：八个方程消元解出来，最后一个数是 1；正负照四个点中间那一处定。 */
function solved(from, to) {
  const rows = from.flatMap(([x, y], i) => [[x, y, 1, 0, 0, 0, -x * to[i][0], -y * to[i][0], to[i][0]], [0, 0, 0, x, y, 1, -x * to[i][1], -y * to[i][1], to[i][1]]]);
  for (let c = 0; c < 8; c++) {
    const best = rows.slice(c).reduce((b, row, i) => (Math.abs(row[c]) > Math.abs(rows[b][c]) ? c + i : b), c);
    [rows[c], rows[best]] = [rows[best], rows[c]];
    rows.forEach((row, i) => { if (i !== c) { const k = row[c] / rows[c][c]; for (let j = c; j < 9; j++) row[j] -= k * rows[c][j]; } });
  }
  const m = [...rows.map((row, i) => row[8] / row[i]), 1], [x, y] = [0, 1].map((k) => from.reduce((s, p) => s + p[k], 0) / 4);
  return m.map((v) => v * Math.sign(m[6] * x + m[7] * y + 1));
}
/** 一步一步算：回 { w, h, shot, depth(点), to(点) }；`depth` 不大于 0 的在消失线那一头，照四个点中间是 1 算。 */
export function slow(canvas, { box, pose, pad = [0, 0, 0, 0] } = {}) {
  // 从原点往两边挪一挪再解：点的坐标大，直接解会丢精度。
  const mid = box?.quad ? [0, 1].map((k) => Math.round(box.quad.reduce((s, p) => s + p[k], 0) / 4)) : [0, 0], shy = ([x, y]) => [x - mid[0], y - mid[1]];
  const flat = box?.quad ? KIT.flatOf(canvas, box.quad) : null, m = flat && solved(box.quad.map(shy), [[0, 0], [flat.w, 0], [flat.w, flat.h], [0, flat.h]]);
  const depth = (p) => { const [x, y] = shy(p); return m ? m[6] * x + m[7] * y + m[8] : 1; };
  const { at = [0, 0], size = [canvas.w, canvas.h], tilt = 0 } = box ?? {}, a = (tilt / 180) * Math.PI, [top, right, bottom, left] = pad;
  let [w, h] = [left + size[0] + right, top + size[1] + bottom];
  const turns = pose?.turn ?? 0, [W, H] = [w, h];
  const stand = ([x, y]) => {
    let p = pose?.mirror ? [W - x, y] : [x, y], tall = H, broad = W;
    for (let i = 0; i < turns; i++) { p = [tall - p[1], p[0]]; [broad, tall] = [tall, broad]; }
    return p;
  };
  if (turns % 2) [w, h] = [h, w];
  const to = (p) => {
    let [x, y] = p;
    if (m) { const k = depth(p); [x, y] = shy(p); [x, y] = [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k]; }
    [x, y] = [x - at[0] - size[0] / 2, y - at[1] - size[1] / 2];
    // 框顺时针转了多少，看进去的东西就逆时针转多少。
    [x, y] = [x * Math.cos(-a) - y * Math.sin(-a), x * Math.sin(-a) + y * Math.cos(-a)];
    return stand([x + size[0] / 2 + left, y + size[1] / 2 + top]);
  };
  const [p, q] = [stand([left, top]), stand([left + size[0], top + size[1]])];
  return { w, h, to, depth, stand, shot: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])] };
}
const some = (r, { w, h }) => [r.next() * w * 1.4 - w * 0.2, r.next() * h * 1.4 - h * 0.2];
const onPlane = (r, { w, h }) => [r.next() * w, r.next() * h];

// ---- 每条性质 ----
/** 原图 ↔ 平面：和笨办法一样；乘回原处；四个点落在四个角；没歪没拉正的全是整数。 */
export function mapsAgree(f, seeds, times = 6) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas), plane = f.planeOf(canvas, frame), by = slow(canvas, frame), why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame])}`;
      const { quad, tilt } = frame.box ?? {}, loose = 1e-6 * (1 + Math.max(plane.w, plane.h, canvas.w, canvas.h) / 1000);
      assert.deepEqual([plane.w, plane.h, plane.shot], [by.w, by.h, by.shot], why);
      if (!quad && !tilt) {
        hit('没歪没拉正');
        for (const m of [plane.map, plane.back]) assert.ok(m.length === 9 && m.every((v) => Number.isInteger(v) && !Object.is(v, -0)), why);
        const p = [whole(r, -999, 9999), whole(r, -999, 9999)];
        assert.deepEqual(f.toPaper(plane, f.toPlane(plane, p)), p, why);
      }
      hit('歪了', !!tilt), hit('拉正了', !!quad), hit('拉正又歪了', !!quad && !!tilt), hit('加了边', !!frame.pad), hit(`朝向 ${frame.pose?.turn ?? 0}${frame.pose?.mirror ? ' 翻' : ''}`);
      // 互为反：乘起来是不动的那九个数。
      const [a, b] = [plane.map, plane.back], size = [Math.max(canvas.w, canvas.h), Math.max(plane.w, plane.h)];
      for (const [m, n, big] of [[a, b, size[1]], [b, a, size[0]]]) for (let i = 0; i < 9; i++) {
        const got = [0, 1, 2].reduce((s, j) => s + m[i - (i % 3) + j] * n[j * 3 + (i % 3)], 0);
        const unit = (i % 3 === 2 && i < 6 ? big : 1) / (i > 5 && i < 8 ? big : 1); // 平移那一列按画面多大比，消失线那一行反过来
        assert.ok(Math.abs(got - (i % 4 === 0 ? 1 : 0)) < 1e-6 * unit * (1 + big / 1000), `${why} 第 ${i} 个乘回来是 ${got}`);
      }
      if (quad) {
        const own = f.KIT.flatOf(canvas, quad), [o, , end] = quad.map((p) => f.KIT.through(own.map, p));
        near([end[0] - o[0], end[1] - o[1]], [own.w, own.h], 1e-6 * (own.w + own.h), `${why} 说的多大就摊成多大`);
        const flat = KIT.flatOf(canvas, quad), only = f.planeOf(canvas, { box: { at: [0, 0], size: [flat.w, flat.h], tilt: 0, quad } });
        [[0, 0], [flat.w, 0], [flat.w, flat.h], [0, flat.h]].forEach((corner, i) => near(f.toPlane(only, quad[i]), corner, 1e-6 * flat.w + 1e-6 * flat.h, `${why} 第 ${i + 1} 个角`));
      }
      for (let i = 0; i < 6; i++) {
        const p = some(r, canvas), deep = by.depth(p), got = f.toPlane(plane, p);
        if (Math.abs(deep) < 1e-3) continue;
        assert.equal(got === null, deep < 0, `${why} ${p} 深 ${deep}`);
        hit('消失线那一头的点', deep < 0);
        if (deep < 0) continue;
        near(got, by.to(p), (loose * 100) / Math.min(1, deep * deep), `${why} ${p}`);
      }
    }
  }
  return seen;
}

/** toPaper 回什么、什么时候回 null：照三条一条一条比。 */
export function papersAgree(f, seeds, times = 12) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas), plane = f.planeOf(canvas, frame), why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame])}`;
      const m = plane.back;
      for (let i = 0; i < 8; i++) {
        const [x, y] = onPlane(r, plane), d = m[6] * x + m[7] * y + m[8], p = [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d], got = f.toPaper(plane, [x, y]);
        if (d <= 0) { hit('没有对应的点'); assert.equal(got, null, why); continue; }
        if (p.some((v) => Math.abs(v) > FAR)) { hit('超出二十万'); assert.equal(got, null, why); continue; }
        const [u, v] = p.map(Math.round), e = plane.map, w = e[6] * u + e[7] * v + e[8], slack = Math.max(2, Math.max(plane.w, plane.h) / 200), off = w > 0 ? Math.max(Math.abs((e[0] * u + e[1] * v + e[2]) / w - x), Math.abs((e[3] * u + e[4] * v + e[5]) / w - y)) : Infinity;
        if (Math.abs(off - slack) < 1e-4) continue;
        if (off > slack) { hit('取整以后差太多'); assert.equal(got, null, `${why} 差 ${off}`); continue; }
        hit('换得回来'), hit('差过 2 个点，照画面大小还许放', off > 2);
        near(got, p, 1e-6 * (1 + Math.abs(p[0]) + Math.abs(p[1])), why);
      }
    }
  }
  return seen;
}

/** 字、小图的位置：中心跟着画面走；放到哪就在哪；再问一次不动。 */
export function offsetsAgree(f, seeds, times = 8) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas, { calm: r.int(3) > 0 }), plane = f.planeOf(canvas, frame), by = slow(canvas, frame);
      const [x, y] = some(r, canvas).map(Math.round), w = whole(r, 1, 900), h = whole(r, 1, 400), box = [x, y, w, h], straight = !frame.box?.quad && !frame.box?.tilt, middle = [x + w / 2, y + h / 2];
      const why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame, box])}`, on = f.offsetOnPlane(plane, box), deep = by.depth(middle);
      const half = (frame.pose?.turn ?? 0) % 2 === 1 && (w + h) % 2 === 1, slack = Math.max(2, Math.max(plane.w, plane.h) / 200);
      if (Math.abs(deep) > 1e-3) {
        assert.equal(on === null, deep < 0, why);
        hit('中心在消失线那一头', deep < 0);
      }
      if (on) {
        assert.ok(on.every((v) => Number.isInteger(v) && !Object.is(v, -0)), why);
        const at = by.to(middle);
        if (deep > 0.05) near([middle[0] + on[0], middle[1] + on[1]], at, 0.5 + 1e-3 * (1 + 1 / (deep * deep)), `${why} 中心`);
        assert.deepEqual(f.offsetOnPaper(plane, box, [x + on[0], y + on[1]]), [0, 0], `${why} 拿起来原地放下`);
        hit('转 90 度差半个点', straight && half);
      }
      for (let i = 0; i < 4; i++) {
        const spot = onPlane(r, plane).map(Math.round), move = f.offsetOnPaper(plane, box, spot);
        const missBy = (by) => { const to = f.offsetOnPlane(plane, [x + by[0], y + by[1], w, h]); return to ? Math.max(Math.abs(x + by[0] + to[0] - spot[0]), Math.abs(y + by[1] + to[1] - spot[1])) : Infinity; };
        const m = plane.back, [sx, sy] = [spot[0] + w / 2, spot[1] + h / 2], d = m[6] * sx + m[7] * sy + m[8], want = [(m[0] * sx + m[1] * sy + m[2]) / d - middle[0], (m[3] * sx + m[4] * sy + m[5]) / d - middle[1]];
        if (move) {
          assert.ok(move.every((v) => Number.isInteger(v) && !Object.is(v, -0)), why);
          const miss = missBy(move);
          assert.ok(d > 0 && miss <= slack, `${why} 要 ${spot} 差 ${miss}`);
          if (straight) assert.equal(miss, 0, `${why} 要 ${spot}`);
          assert.ok(Math.abs(move[0] - want[0]) <= 1.001 && Math.abs(move[1] - want[1]) <= 1.001 || miss === 0, `${why} 要 ${spot}`);
          const [bx, bb] = [x + move[0], y + move[1]];
          assert.ok([bx, bx + w, bb, bb + h].every((v) => Math.abs(v) <= FAR) || (move[0] === 0 && move[1] === 0), why);
          const again = [bx, bb, w, h], there = f.offsetOnPlane(plane, again);
          assert.deepEqual(f.offsetOnPaper(plane, again, [bx + there[0], bb + there[1]]), [0, 0], `${why} 放好了再问`);
          hit('放得下，一个点不差', miss === 0), hit('放得下，差 1 或 2', miss > 0 && miss <= 2), hit('放得下，差得更多', miss > 2), hit('差半个点的也放得准', straight && half);
        } else {
          const out = [x + want[0], x + want[0] + w, y + want[1], y + want[1] + h].some((v) => Math.abs(v) > FAR - 1);
          const missed = d > 0 && !out && [Math.floor, Math.ceil].flatMap((a) => [Math.floor, Math.ceil].map((b) => missBy([a(want[0]), b(want[1])]))).every((v) => v > slack);
          assert.ok(d <= 0 || out || missed, `${why} 要 ${spot}：该放得下`);
          hit('放不下：没有对应的点', d <= 0), hit('放不下：超出二十万', d > 0 && out), hit('放不下：差太多', missed);
        }
      }
    }
  }
  return seen;
}

/** 成品多大：六项随便凑、随便去掉几项，都有一张画得出、存得下的。 */
export function outsAgree(f, seeds, times = 20) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const thin = r.int(12) === 0; // 很小的图、层占满了内存、画布拉得极细长：照比例缩，短的那边不到一个点
      const canvas = thin ? { ...randomCanvas(r), w: whole(r, 16, 190), h: whole(r, 16, 190) } : randomCanvas(r), all = randomFrame(r, canvas), own = canvas.w * canvas.h, documents = new Map([['canvas', canvas]]);
      if (thin) {
        const flat = r.int(2), long = () => whole(r, 60_000, FAR);
        Object.assign(all, { box: { at: [0, 0], size: [16, 16], tilt: 0 }, pad: flat ? [0, long(), 0, long()] : [long(), 0, long(), 0] });
        delete all.size;
      }
      if (thin || r.int(3) === 0) for (let i = 0, n = thin ? 30 : r.int(30); i < n; i++) documents.set(`layers/p${i}`, { kind: 'picture', of: [6000, 4000], size: [10, 10], at: [0, 0] });
      const layers = (layersIn(documents) * own) / 1e6, stack = EACH[canvas.kind === 'png' ? 'deep' : canvas.kind][0];
      for (const frame of [all, thin ? all : Object.fromEntries(Object.entries(all).filter(() => r.int(2)))]) {
        documents.set('frame', frame);
        if (r.int(4) === 0) { // 要的正好顶到头：另一边进上去就超出五千万，或者超出内存放得下的
          const plain = slow(canvas, { ...frame, pose: undefined }), key = r.pick(['w', 'h']), top = Math.min(50e6, pointsFor(documents));
          frame.size = { [key]: Math.min(1_000_000, Math.max(1, Math.floor(Math.sqrt((top * plain[key]) / plain[key === 'w' ? 'h' : 'w'])))) };
        }
        const it = f.frameOf(documents), { w, h, out, n } = it, why = `种子 ${seed}·${k} ${JSON.stringify([canvas, layers, frame, out, n])}`;
        assert.deepEqual([it.map, it.back, it.shot, it.key], (({ map, back, shot, key }) => [map, back, shot, key])(f.planeOf(canvas, frame)), why);
        const side = { jpeg: 65_535, webp: 16_383, png: 1_000_000 }[canvas.kind], room = pointsFor(documents);
        assert.ok(Math.abs(room - Math.max(own, ((MEGABYTES - 230 - 4 * layers) / stack) * 1e6)) <= 1.001, why); // 往下取整，再加除法的零头
        assert.ok(Number.isInteger(out.w) && Number.isInteger(out.h) && out.w >= 1 && out.h >= 1 && out.w * out.h <= 50e6 && Math.max(out.w, out.h) <= side, why);
        // 至少留一个点宽，所以这时比内存放得下的多一点：平面最细长是 600000 比 16，最多到 37500 个点。
        const lone = Math.min(out.w, out.h) === 1 && out.w * out.h > room;
        assert.ok(out.w * out.h <= (lone ? 37_500 : room), why);
        hit('只剩一个点宽，比内存放得下的多一点', lone);
        const sheet = n > 1 ? out.w * out.h : w * h; // 合成开的那张
        assert.ok(n >= 1 && sheet <= 50e6 && (lone || sheet <= own || 230 + (sheet / 1e6) * stack + 4 * layers <= MEGABYTES + 1e-6), why);
        const odd = (frame.pose?.turn ?? 0) % 2 === 1, want = frame.size?.w ?? frame.size?.h, side1 = frame.size && (frame.size.w === undefined) === odd ? 0 : 1; // 要的那边是眼前的宽（0）还是高（1）
        const got = [out.w, out.h], full = [w, h], asked = want ? want / full[side1] : 1;
        const tops = { times: 4, pixels: Math.sqrt(50e6 / (w * h)), side: side / Math.max(w, h), room: Math.sqrt(room / (w * h)) }, least = Math.min(...Object.values(tops));
        hit(`收住：${out.held ?? '没有'}`), hit('要了多大', !!want), hit('转过 90 度又要了多大', !!want && odd);
        if (out.held === null) {
          assert.ok(asked <= least * (1 + 1e-9), why);
          if (!want) assert.deepEqual(got, full, why);
          else {
            const exact = (full[1 - side1] * want) / full[side1], over = got[side1] * Math.max(1, Math.round(exact)) > Math.min(50e6, room);
            hit('另一边进上去就超', over && Math.floor(exact) !== Math.round(exact));
            assert.equal(got[side1], want, why);
            assert.equal(got[1 - side1], over ? Math.max(1, Math.floor(exact)) : Math.max(1, Math.round(exact)), why);
          }
          assert.ok(Math.abs(n - Math.max(1, 1 / asked)) < 1e-9 * n, why);
        } else {
          assert.ok(asked > least && tops[out.held] <= least * (1 + 1e-12), why);
          for (const i of [0, 1]) assert.ok(got[i] === 1 || (got[i] <= full[i] * least * (1 + 1e-9) && got[i] > full[i] * least * (1 - 1e-9) - 1), `${why} 两边都往下取整`);
          assert.ok(Math.abs(n - Math.max(1, 1 / least)) < 1e-9 * n, why);
        }
        hit('合成的比平面小', n > 1), hit('合成完再放大', out.w > w || out.h > h), hit('平面比五千万大', w * h > 50e6);
        // 照结果分，不照写了哪几个键分。
        const by = slow(canvas, frame), pose = slow(canvas, { pose: frame.pose }), corners = [[0, 0], [canvas.w, 0], [canvas.w, canvas.h], [0, canvas.h]];
        const still = by.w === pose.w && by.h === pose.h && corners.every((p) => by.depth(p) > 0 && pose.to(p).every((v, i) => Math.abs(v - by.to(p)[i]) < 1e-7)) && !(frame.box?.quad && !Number.isInteger(it.map[2]))
          && String(by.shot) === String(pose.shot) && !frame.round && out.w === w && out.h === h && (!frame.fill || canvas.kind === 'jpeg');
        assert.equal(it.way, !still ? 'full' : frame.pose ? 'pose' : 'same', why);
        hit(`way ${it.way}`), hit('写了键、等于没写', it.way === 'same' && Object.keys(frame).length > 0);
      }
    }
  }
  return seen;
}

/** 没裁过的、只转了翻了的：哪种格式、多长、放了多少层，成品都是原图自己那么大。打得开的都算，只能看的另存走的也是这里。 */
export function ownsAgree(f, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), kind = r.pick(['jpeg', 'png', 'webp', 'heic', 'cmyk']), most = { jpeg: 65_535, cmyk: 65_535, webp: 16_384 }[kind] ?? 1_000_000;
    const long = r.pick([most, whole(r, 1, most), whole(r, 1, 12_000)]), top = Math.min(most, Math.floor(150e6 / long)), short = r.pick([top, whole(r, 1, top)]);
    const [w, h] = r.int(2) ? [long, short] : [short, long], documents = new Map([['canvas', { v: 1, w, h, src: SRC, kind, space: 'srgb' }]]), pose = r.pick(POSES), layers = r.pick([0, 1, 30]);
    for (let i = 0; i < layers; i++) documents.set(`layers/p${i}`, { kind: 'picture', of: [6000, 4000], size: [600, 400], at: [0, 0] });
    if (pose) documents.set('frame', { pose });
    const { out, n, way } = f.frameOf(documents), turned = (pose?.turn ?? 0) % 2 === 1;
    assert.deepEqual([out, n, way], [{ w: turned ? h : w, h: turned ? w : h, held: null }, 1, pose ? 'pose' : 'same'], `种子 ${seed} ${JSON.stringify([kind, w, h, pose, layers])}`);
    hit('没转没翻', !pose), hit('一边顶到头', long === most), hit('WebP 长过编码器编得出的', kind === 'webp' && long > 16_383), hit('比五千万大', w * h > 50e6), hit('层占满了内存', layers === 30);
  }
  return seen;
}

/** 取样那串字：四边、圆角、大小、底色不改它；一样的字就取一样的样。 */
export function keysAgree(f, seeds, times = 10) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = randomCanvas(r), known = new Map();
    for (let k = 0; k < times; k++) {
      const frame = randomFrame(r, canvas), { key } = f.planeOf(canvas, frame), why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame])}`;
      for (const other of [{ box: frame.box, pose: frame.pose }, { ...frame, pad: [1, 2, 3, 4], round: 7, size: { w: 9 }, fill: 'blur' }]) assert.equal(f.planeOf(canvas, other).key, key, why);
      const { shot, back } = f.planeOf(canvas, { box: frame.box, pose: frame.pose }), sampled = JSON.stringify([shot.slice(2), back]);
      assert.equal(key === null, sampled === JSON.stringify([[canvas.w, canvas.h], [1, 0, 0, 0, 1, 0, 0, 0, 1]]), why);
      if (known.has(key)) assert.equal(known.get(key), sampled, why);
      known.set(key, sampled);
      hit('一个点都没动', key === null), hit('动过', key !== null);
      for (const pose of POSES) {
        const one = f.planeOf(canvas, { ...frame, pose });
        if (String(pose?.turn ?? 0) + !!pose?.mirror !== String(frame.pose?.turn ?? 0) + !!frame.pose?.mirror) assert.notEqual(one.key, key, why);
      }
    }
  }
  return seen;
}

const inside = (ring, [x, y]) => ring.reduce((odd, [ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length];
  return (ay <= y) !== (by <= y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax) ? !odd : odd;
}, false);
/** 一点离这圈线多近。 */
const gap = (ring, [x, y]) => Math.min(...ring.map(([ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length], [dx, dy] = [bx - ax, by - ay], t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}));
/** 圈：平面上的一点在不在圈里，和它在原图上的那一点在不在圈里是一回事；消失线那一头的一律不在。 */
export function ringsAgree(f, seeds, times = 10) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas, { calm: true }), plane = f.planeOf(canvas, frame), by = slow(canvas, frame), { quad } = frame.box ?? {};
      const middle = r.int(3) ? null : some(r, canvas), about = Math.max(canvas.w, canvas.h) / 12; // 有时只圈一小块，整圈都落在消失线那一头的也碰得到
      const points = Array.from({ length: whole(r, 3, 9) }, () => (middle ? middle.map((v) => v + (r.next() - 0.5) * about) : some(r, canvas)).map(Math.round)), why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame, points])}`;
      const box = [...some(r, canvas).map(Math.round), whole(r, 1, 300), whole(r, 1, 300)], kind = r.pick(['text', 'picture']);
      const documents = new Map([['canvas', canvas], ['frame', frame], ['layers/photo', { kind: 'photo' }], ['layers/one', { kind }], ['layers/two', { kind: 'text' }]]), ring = (...about) => f.ringOnPlane(documents, plane, about.map((layer) => ({ layer })), points, (id) => (id === 'one' ? box : null));
      const along = ring('one'), on = f.offsetOnPlane(plane, box);
      assert.deepEqual(along, on && { points: points.map(([x, y]) => [x + on[0], y + on[1]]), grow: 1 }, why);
      hit('跟着一个字、一张小图', !!on), hit('那一层画不出来', !on);
      assert.equal(ring('two'), null, '量不出框的那一层');
      const got = ring('photo');
      assert.deepEqual(ring(), got, `${why} 没说圈着谁的照照片走`);
      assert.deepEqual(ring('photo', 'one'), got, `${why} 圈着两样的照照片走`);
      const depths = points.map(by.depth), crossed = depths.some((d) => d > 1e-3) && depths.some((d) => d < -1e-3);
      hit('圈跨过消失线', crossed), hit('整圈在消失线那一头', depths.every((d) => d < -1e-3));
      const whose = [...Array.from({ length: 12 }, () => onPlane(r, plane)), ...[[0, 0], [plane.w, 0], [plane.w, plane.h], [0, plane.h]]];
      for (let i = 0; i < 8; i++) { const [p, q, s] = [r.pick(points), r.pick(points), r.pick(points)], at = f.toPlane(plane, [0, 1].map((j) => (p[j] + q[j] + s[j]) / 3)); if (at && at.every((v, j) => v >= 0 && v <= [plane.w, plane.h][j])) whose.push(at); }
      for (const at of whose) {
        const m = plane.back, d = m[6] * at[0] + m[7] * at[1] + m[8], back = [(m[0] * at[0] + m[1] * at[1] + m[2]) / d, (m[3] * at[0] + m[4] * at[1] + m[5]) / d];
        if (Math.abs(d) < 1e-6 || (d > 0 && gap(points, back) < 1e-3 * Math.max(1, Math.abs(back[0]), Math.abs(back[1]))) || (got && gap(got.points, at) < 1e-3)) continue;
        const should = d > 0 && inside(points, back);
        assert.equal(!!got && inside(got.points, at), should, `${why} ${at}`);
        hit('点在圈里', should), hit('平面上消失线那一头的点', d < 0);
      }
      if (!got) continue;
      assert.ok(got.points.length >= 3 && got.points.flat().every(Number.isFinite), why);
      if (!quad) assert.equal(got.grow, 1, why);
      else if (depths.every((d) => d > 0.05) && points.every((p, i) => String(f.toPlane(plane, p)) === String(got.points[i]))) { // 一点没切掉的
        const c = [0, 1].map((j) => (Math.min(...points.map((p) => p[j])) + Math.max(...points.map((p) => p[j]))) / 2), e = 0.01, [a, b, s, t] = [[-e, 0], [e, 0], [0, -e], [0, e]].map(([x, y]) => by.to([c[0] + x, c[1] + y]));
        const grow = Math.sqrt(Math.abs((b[0] - a[0]) * (t[1] - s[1]) - (b[1] - a[1]) * (t[0] - s[0]))) / (2 * e);
        assert.ok(Math.abs(got.grow - grow) < 1e-3 * grow + 1e-5, `${why} 放大 ${got.grow} 和 ${grow}`);
        hit('羽化跟着放大', Math.abs(grow - 1) > 0.05);
      }
    }
  }
  return seen;
}

/** 平面上的一圈换回照片上：照片上的一点在不在圈里，和它在平面上的那一点在不在给的那圈里、又露没露着，是一回事。 */
export function ringsBack(f, seeds, times = 10) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas, { calm: true }), plane = f.planeOf(canvas, frame), by = slow(canvas, frame), { w, h } = plane, [sx, sy, sw, sh] = by.shot;
      const shape = r.int(4), points = [
        () => [[0, 0], [w, 0], [w, h], [0, h]], // 正看着的那一块
        () => Array.from({ length: whole(r, 3, 9) }, () => some(r, plane)), // 随便一圈，会交叉
        () => { const n = whole(r, 5, 14), [x, y] = onPlane(r, plane), big = r.next() * Math.max(w, h); return Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n, far = big * (i % 2 ? 1 : 0.35); return [x + far * Math.cos(a), y + far * Math.sin(a)]; }); }, // 星形，凹的
        () => { const at = (from) => [4, 6, 8, 10, 12, 14].map((m, i) => [i % 4 === 0 || i % 4 === 3 ? sx - m - from : sx + sw + m + from, i % 4 < 2 ? sy - m - from : sy + sh + m + from]); return [...at(0), ...at(1).reverse()]; }, // 在照片外面绕了一圈多，里头空着
      ][shape]();
      if (r.int(2)) points.forEach((p) => p.forEach((v, i) => { p[i] = Math.round(v); }));
      const why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame, points])}`, got = f.ringOnPaper(canvas, plane, points);
      if (got) {
        assert.ok(got.length >= 3 && got.every(([x, y]) => Number.isInteger(x) && Number.isInteger(y) && !Object.is(x, -0) && !Object.is(y, -0) && x >= 0 && y >= 0 && x <= canvas.w && y <= canvas.h), `${why} ${JSON.stringify(got)}`);
        assert.ok(got.every((p, i) => String(p) !== String(got.at(i - 1))), `${why} 挨着重复`);
      }
      if (shape === 3) assert.equal(got, null, `${why} 里头是空的`);
      hit('在外面绕一圈多', shape === 3), hit('圈着了', !!got), hit('一点没圈着', !got), hit('切出来的点比给的多', got?.length > points.length);
      const around = got && [0, 1].map((i) => [Math.min(...got.map((p) => p[i])), Math.max(...got.map((p) => p[i]))]);
      for (let i = 0; i < 16; i++) {
        const p = around && r.int(2) ? around.map(([a, b]) => a + r.next() * (b - a)) : [r.next() * canvas.w, r.next() * canvas.h], deep = by.depth(p), at = deep > 1e-3 ? by.to(p) : null;
        if (Math.abs(deep) <= 1e-3) continue;
        const out = !at || at[0] < sx || at[1] < sy || at[0] > sx + sw || at[1] > sy + sh, should = !out && inside(points, at);
        if (got) {
          if (gap(got, p) < 1) continue; // 取整挪得动的这一条边上不算
          assert.equal(inside(got, p), should, `${why} ${p} → ${JSON.stringify(got)}`);
          hit('点在圈里', should), hit('点在圈里、没露着', out && inside(points, at ?? [NaN, NaN])), hit('点在外面', !should);
        } else if (should) { // 说没圈着的，圈着的那一块得是小得取整就没了
          const roomy = gap(points, at) > 2 && Math.min(at[0] - sx, at[1] - sy, sx + sw - at[0], sy + sh - at[1]) > 2 && gap([[0, 0], [canvas.w, 0], [canvas.w, canvas.h], [0, canvas.h]], p) > 3;
          assert.ok(!roomy || [[2, 0], [-2, 0], [0, 2], [0, -2]].some(([x, y]) => { const m = f.planeOf(canvas, frame).back, q = [at[0] + x, at[1] + y], d = m[6] * q[0] + m[7] * q[1] + m[8]; return Math.hypot((m[0] * q[0] + m[1] * q[1] + m[2]) / d - p[0], (m[3] * q[0] + m[4] * q[1] + m[5]) / d - p[1]) < 1.5; }), `${why} ${p} 明明圈着`);
        }
      }
    }
  }
  return seen;
}

/** 按钮：点了以后眼前真的那样动，写法只有一种。 */
export function posesAgree(f, seeds) {
  const { seen, hit } = counter(), eye = { right: ([x, y], { h }) => [h - y, x], left: ([x, y], { w }) => [y, w - x], mirror: ([x, y], { w }) => [w - x, y], flip: ([x, y], { h }) => [x, h - y] };
  for (const seed of seeds) {
    const r = random(seed), canvas = randomCanvas(r), { pose: _, ...rest } = randomFrame(r, canvas, { calm: true });
    for (const pose of POSES) for (const [button, act] of Object.entries(eye)) {
      const next = f.posed(pose, button), why = `种子 ${seed} ${JSON.stringify([canvas.w, canvas.h, rest, pose, button, next])}`;
      assert.ok(POSES.some((one) => JSON.stringify(one ?? null) === JSON.stringify(next)), why);
      const [was, now] = [f.planeOf(canvas, { ...rest, pose }), f.planeOf(canvas, { ...rest, pose: next ?? undefined })], turned = button === 'right' || button === 'left';
      assert.deepEqual([now.w, now.h], turned ? [was.h, was.w] : [was.w, was.h], why);
      for (let i = 0; i < 4; i++) {
        const p = some(r, canvas), at = f.toPlane(was, p);
        if (!at) { assert.equal(f.toPlane(now, p), null, why); continue; }
        near(f.toPlane(now, p), act(at, was), 1e-6 * (1 + Math.abs(at[0]) + Math.abs(at[1])), why);
      }
      const out = (pose) => f.frameOf(new Map([['canvas', canvas], ['frame', { ...rest, ...(pose ? { pose } : {}) }]])).out, [a, b] = [out(pose), out(next)];
      assert.deepEqual([b.w, b.h, b.held], turned ? [a.h, a.w, a.held] : [a.w, a.h, a.held], `${why} 成品只换横竖`);
      const undo = { right: 'left', left: 'right', mirror: 'mirror', flip: 'flip' }[button];
      assert.deepEqual(f.posed(next, undo), pose ?? null, why);
      hit(button);
    }
  }
  return seen;
}

/** 框里的一点是照片的哪一处，笨办法：绕正中转回去，拉正了的再除回原图；消失线那一头的回 null。 */
function shown(canvas, { at, size, tilt, quad }) {
  const m = quad ? KIT.flatOf(canvas, quad).back : [1, 0, 0, 0, 1, 0, 0, 0, 1], a = (tilt * Math.PI) / 180;
  return ([x, y]) => {
    const [u, v] = [x - size[0] / 2, y - size[1] / 2], p = [at[0] + size[0] / 2 + u * Math.cos(a) - v * Math.sin(a), at[1] + size[1] / 2 + u * Math.sin(a) + v * Math.cos(a)], k = m[6] * p[0] + m[7] * p[1] + m[8];
    return k > 0 ? [(m[0] * p[0] + m[1] * p[1] + m[2]) / k, (m[3] * p[0] + m[4] * p[1] + m[5]) / k] : null;
  };
}
/** 一点离照片的边还有多少，在外面的是负的。 */
const depthIn = ({ w, h }, p) => (p ? Math.min(p[0], p[1], w - p[0], h - p[1]) : -Infinity);
/** 框绕正中放到几成，最靠外的那个角离照片的边还有多少。照片是凸的，四个角都在里面，整个框就在里面。 */
const worst = (canvas, box, k = 1) => {
  const to = shown(canvas, box), [w, h] = box.size;
  return Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => depthIn(canvas, to([(w / 2) * (1 + x * k), (h / 2) * (1 + y * k)]))));
};
/** 框里的几点（0～1，框的横竖）在不在照片上：回 [平面上的一点, 离照片的边多远]，在照片外面的是负的。 */
function asked(canvas, { box = { at: [0, 0], size: [canvas.w, canvas.h], tilt: 0 }, pose, pad = [0, 0, 0, 0] } = {}, points) {
  const to = shown(canvas, box), { stand } = slow(canvas, { box, pose, pad }), [w, h] = box.size;
  return points.map(([u, v]) => [u * w, v * h]).map((p) => [stand([p[0] + pad[3], p[1] + pad[0]]), depthIn(canvas, to(p))]);
}
const GRID = Array.from({ length: 576 }, (_, i) => [((i % 24) + 0.5) / 24, (Math.floor(i / 24) + 0.5) / 24]);
const RIM = Array.from({ length: 401 }, (_, i) => i / 400).flatMap((t) => [[t, 0], [t, 1], [0, t], [1, t]]);
/** 露着的照片在平面上占的框 [左, 上, 右, 下]：照片的角落在框里的、框的四条边上走 400 步还在照片上的，两样合起来的外框，差不到一步（`slack`）。一点都没有的回 null。 */
export function visibleBox(canvas, frame) {
  const { shot: [x, y, w, h], to, depth } = slow(canvas, frame);
  const corners = [[0, 0], [canvas.w, 0], [canvas.w, canvas.h], [0, canvas.h]].filter((p) => depth(p) > 0).map(to).filter((p) => p[0] >= x && p[1] >= y && p[0] <= x + w && p[1] <= y + h);
  const all = [...corners, ...asked(canvas, frame, RIM).filter(([, deep]) => deep >= 0).map(([p]) => p)], ends = (i) => all.map((p) => p[i]);
  return all.length === 0 ? null : { box: [Math.min(...ends(0)), Math.min(...ends(1)), Math.max(...ends(0)), Math.max(...ends(1))], slack: Math.max(w, h) / 400 + 1e-6 };
}
/** 随便一个框：有挨着边刚伸出去一两个点的、整个在外面的、方的；四个角有整个挪到照片外面的、挪出去一半的。 */
function anyBox(r, canvas) {
  const away = r.int(4), inner = r.int(3) ? undefined : randomQuad(r, canvas), go = [canvas.w, canvas.h].map((v) => (r.int(2) ? 1 : -1) * Math.round(v * (away === 0 ? 1.1 + r.next() : r.next() * 0.8)));
  const quad = inner && away < 2 ? inner.map((p) => p.map((v, i) => v + go[i])) : inner, { w, h } = quad ? KIT.flatOf(canvas, quad) : canvas;
  const size = r.pick([
    () => [whole(r, 16, Math.max(16, w)), whole(r, 16, Math.max(16, h))], () => [whole(r, 16, w * 2 + 16), whole(r, 16, h * 2 + 16)], () => [Math.max(16, w), Math.max(16, h)], () => { const one = whole(r, 16, Math.max(16, Math.min(w, h))); return [one, one]; }, () => [whole(r, 16, 24), whole(r, 16, 400)],
  ])();
  const at = r.pick([
    () => [w, h].map((v, i) => whole(r, Math.min(0, v - size[i]), Math.max(0, v - size[i]))), () => [w, h].map((v, i) => whole(r, -size[i] - 20, v + 20)), () => [whole(r, -2, 2), whole(r, -2, 2)],
  ])();
  // 四个角在外面的，框有时放回照片上：照片正中在拉正以后的哪儿，就放在哪儿附近。
  const home = quad && r.int(2) && KIT.through(KIT.flatOf(canvas, quad).map, [canvas.w / 2, canvas.h / 2]);
  if (home && home.every((v) => Math.abs(v) < FAR / 2)) home.forEach((v, i) => { at[i] = Math.round(v - size[i] / 2); });
  return { at, size, tilt: r.int(5) < 2 ? 0 : r.pick([45, -45, 0.1, whole(r, -450, 450) / 10, whole(r, -50, 50) / 10]) + 0, ...(quad ? { quad } : {}) };
}

/** 框里露着多少照片：在框里密密点一片格子，一个一个换回去看在不在照片里。没歪没拉正的照两个正着的框算，一点不差；差不差一个点宽也照它。 */
export function showsAgree(f, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = randomCanvas(r), { w, h } = canvas;
    for (let k = 0; k < 5; k++) {
      const box = k === 4 ? { at: [-12, 0], size: [16, 16], tilt: 0 } : anyBox(r, canvas), // 最后一个正好露着 4 × 16
        { at, size, tilt, quad } = box, all = size[0] * size[1], got = f.overlapOf(canvas, box), bare = f.bareOf(canvas, box), taken = f.enough(canvas, box), why = `种子 ${seed}·${k} ${JSON.stringify([w, h, box])}`;
      let of = got;
      if (tilt === 0 && !quad) {
        const [x, y] = [w, h].map((v, i) => Math.max(0, Math.min(v, at[i] + size[i]) - Math.max(0, at[i])));
        of = x * y;
        assert.equal(got, of, why);
      } else {
        const to = shown(canvas, box);
        let n = 0;
        for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) n += depthIn(canvas, to([((i + 0.5) / 60) * size[0], ((j + 0.5) / 60) * size[1]])) >= 0;
        assert.ok(Math.abs(got / all - n / 3600) <= 0.04, `${why}：露着 ${got / all}，数出来 ${n / 3600}`);
        if (worst(canvas, box) > 1e-6) assert.equal(got, all, `${why} 整个在照片里，一点不差`);
        if (quad) {
          const near = KIT.flatOf(canvas, quad), corner = quad.map((p) => depthIn(canvas, p) >= 0), over = size.some((v, i) => at[i] + v < 0 || at[i] > [near.w, near.h][i]);
          hit('四个角整个在照片外面，框在四角里：没露', corner.every((one) => !one) && got === 0), hit('四个角有一半在外面', corner.some(Boolean) && corner.some((one) => !one)), hit('框在四个角外面、照片上：算露着', tilt === 0 && over && got > 0);
        }
      }
      const empty = all - of;
      assert.equal(taken, of >= 64, `${why} 露着 ${of}`);
      assert.equal(bare, empty < Math.max(...size) ? 0 : empty / all, why);
      hit('歪着的', tilt !== 0), hit('拉正以后的', !!quad), hit('一点没露', got === 0), hit('露了一部分', bare > 0 && got > 0), hit('不露空，一点不差', bare === 0 && empty === 0), hit('露着一点，不够', !taken && got > 0), hit('正好 64 个点', of === 64), hit('以前的线不收、现在收', taken && got < 256), hit('空着的不到一个点宽', bare === 0 && empty > 0.01), hit('正好空一个点宽', empty === Math.max(...size));
    }
  }
  return seen;
}

/** 往里收、换角度：收完四个角都在照片里，再大两个点就有一个角出去；收不成的是真收不成；人自己要的边不动。 */
/** 照片露着的那一块：和一格一格问来的对得上；占满了的正好是那四个角，加的边、伸到照片外面的空处都不在里头。 */
export function visiblesAgree(f, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = randomCanvas(r), far = 1e-3 * (1 + Math.max(canvas.w, canvas.h) / 1000);
    for (let k = 0; k < 4; k++) {
      const { pose, pad } = randomFrame(r, canvas, { calm: true }), frame = { box: anyBox(r, canvas), ...(pose && { pose }), ...(pad && { pad }) }, why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, frame])}`;
      const ring = f.visibleOf(canvas, f.planeOf(canvas, frame)), [x, y, w, h] = slow(canvas, frame).shot;
      if (worst(canvas, frame.box) > 1e-6) hit('占满了'), assert.deepEqual(ring, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], why);
      let on = 0;
      for (const [p, deep] of asked(canvas, frame, GRID)) {
        on += deep > far;
        if (Math.abs(deep) > far) assert.equal(inside(ring, p), deep > 0, `${why} ${p}：离照片的边 ${deep}，那一圈 ${JSON.stringify(ring)}`);
      }
      hit('一点没露', ring.length === 0), hit('露了一部分', on > 0 && on < 576), hit('露了一部分，加了边', on > 0 && on < 576 && !!pad), hit('露了一部分，转过翻过', on > 0 && on < 576 && !!pose), hit('露了一部分，拉正过', on > 0 && on < 576 && !!frame.box.quad);
      assert.ok(ring.length > 0 || on === 0, why);
    }
  }
  return seen;
}

export function shrinksAgree(f, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = randomCanvas(r);
    /** `got` 是 `box` 收完的样子。 */
    const held = (box, got, why) => {
      const [w, h] = box.size, middle = worst(canvas, box, 0), slack = 1e-5 * (1 + Math.max(canvas.w, canvas.h) / 1000);
      if (f.bareOf(canvas, box) === 0) return hit('本来就不露'), assert.deepEqual(got, box, why);
      if (Math.abs(middle) < slack) return undefined;
      if (middle < 0) return hit('正中不在照片上'), assert.equal(got, null, why);
      if (got === null) return hit('收完太小'), assert.ok(worst(canvas, box, Math.min(1, 18 / Math.min(w, h))) < slack, `${why} 收得成`);
      const [dx, dy] = [0, 1].map((i) => got.at[i] - box.at[i]);
      assert.deepEqual({ ...got, at: box.at, size: box.size }, box, why);
      assert.ok(Number.isInteger(dx) && Number.isInteger(dy) && dx >= 0 && dy >= 0 && got.size[0] === w - 2 * dx && got.size[1] === h - 2 * dy && Math.min(...got.size) >= 16, `${why} 两边让出的一样多 ${JSON.stringify(got)}`);
      assert.ok(Math.abs(dx * h - dy * w) <= Math.max(w, h) * (1 + 1e-9), `${why} 长宽比 ${JSON.stringify(got)}`);
      assert.equal(f.bareOf(canvas, got), 0, why);
      assert.ok(worst(canvas, got) > -slack, `${why} 还露着 ${JSON.stringify(got)}`);
      assert.ok(worst(canvas, { ...got, at: got.at.map((v) => v - 1), size: got.size.map((v) => v + 2) }) < slack, `${why} 收多了 ${JSON.stringify(got)}`);
      hit('收了'), hit('收了，拉正过的', !!box.quad), hit('收了，歪着的', box.tilt !== 0), hit('方的收完还是方的', w === h && got.size[0] === got.size[1] && dx > 0);
    };
    for (let k = 0; k < 4; k++) {
      const box = r.int(8) ? anyBox(r, canvas) : undefined, tilt = r.pick([0, 45, -45, whole(r, -450, 450) / 10, whole(r, -30, 30) / 10]) + 0, why = `种子 ${seed}·${k} ${JSON.stringify([canvas.w, canvas.h, box, tilt])}`;
      if (box) held(box, f.insideOf(canvas, box), why);
      const from = box ?? { at: [0, 0], size: [canvas.w, canvas.h], tilt: 0 }, got = f.tilted(canvas, { box }, tilt), full = f.bareOf(canvas, from) === 0;
      hit('没有框，当整张', !box);
      if (full) held({ ...from, tilt }, got, `${why} 换角度`), hit('换角度，跟着收', got !== null && got.size[0] < from.size[0]);
      else hit('伸出照片的，只换角度'), assert.deepEqual(got, { ...from, tilt }, why);
      if (full) assert.deepEqual(f.tilted(canvas, { box }, from.tilt), from, `${why} 拨回来一个数不变`);
      assert.deepEqual(f.tilted(canvas, { box, pad: [0, 0, k, 1] }, tilt), { ...from, tilt }, `${why} 四边加过边的只换角度`);
    }
  }
  return seen;
}

/** 送进 Worker 的几个：各自的源码放进一个干净的环境里拼起来，和引来的那份逐个一样。 */
export function kitStands(f, seeds, times = 6) {
  const { seen, hit } = counter(), room = vm.createContext(Object.create(null));
  const names = Object.keys(f.KIT), source = names.map((name) => `const ${name} = ${f.KIT[name].toString()};`).join('\n');
  vm.runInContext(`'use strict';\n${source}\nglobalThis.run = (name, args) => JSON.stringify(({ ${names.join(', ')} })[name](...JSON.parse(args)));`, room);
  const both = (name, ...args) => {
    let got;
    try {
      got = room.run(name, JSON.stringify(args));
    } catch (error) {
      assert.fail(`${name} 自己站不住：${error.message}`);
    }
    const want = f.KIT[name](...args);
    assert.equal(got, JSON.stringify(want), name);
    hit(name), hit(`${name} 回 null`, want === null);
    return want;
  };
  for (const seed of seeds) {
    const r = random(seed);
    for (let k = 0; k < times; k++) {
      const canvas = randomCanvas(r), frame = randomFrame(r, canvas), plane = both('planeOf', canvas, frame), box = [...some(r, canvas).map(Math.round), whole(r, 1, 300), whole(r, 1, 300)];
      if (frame.box?.quad) both('flatOf', canvas, frame.box.quad);
      both('turnBy', frame.box?.tilt ?? 0), both('times', plane.map, plane.back), both('through', plane.map, some(r, canvas));
      const any = frame.box ?? anyBox(r, canvas);
      both('outlineOf', canvas, plane), both('onPhoto', canvas, plane, [some(r, plane), some(r, plane), some(r, plane)]), both('visibleOf', canvas, plane), both('edgesOf', canvas, any), both('overlapOf', canvas, any), both('enough', canvas, any), both('bareOf', canvas, any), both('insideOf', canvas, any), both('tilted', canvas, frame.box, whole(r, -450, 450) / 10), both('ringOnPlane', null, plane, [], [[0, 0], [canvas.w, 0], [canvas.w, canvas.h]].map((p) => p.map((v) => v * r.next() * 1.5)));
      for (let i = 0; i < 4; i++) both('toPlane', plane, some(r, canvas)), both('slackOf', plane), both('toPaper', plane, onPlane(r, plane)), both('offsetOnPlane', plane, box), both('offsetOnPaper', plane, box, onPlane(r, plane).map(Math.round));
    }
  }
  for (const name of ['planeOf', 'flatOf', 'turnBy', 'times', 'slackOf', 'outlineOf', 'onPhoto', 'visibleOf', 'edgesOf', 'overlapOf', 'enough', 'bareOf']) delete seen[`${name} 回 null`]; // 这几个从不回 null
  return seen;
}
