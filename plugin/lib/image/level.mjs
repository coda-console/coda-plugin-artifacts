// 自动摆平：量裁剪框里那块画面歪了几度，回一个照着写进 `box.tilt` 就平了的数。纯函数；怎么裁、怎么转、怎么拉正只问 frame.mjs。
// 做法：找直线段 → 竖的按「收向同一点」取画面正中那一条，横的取最成气候的那一组 → 两样对得上就取平均 → 不够像回事就说量不准。
// `level` 量的角度顺时针为正：把画面逆时针转这么多就平了。
// 量的不一定对：近处的水纹、一条云带也是直线。所以把照着的那条线一起交回去，给人看。
// 用了 atan2 这几个，各家引擎末一位不一样，只在后台算；数只留到 0.1 度。
import { outlineOf, planeOf, toPaper } from './frame.mjs';

const LONG = 1000; // 缩到长边这么多再量

const o = Object.freeze({
  blur: 1,          // 找边以前先糊几遍（3×3）
  grad: 2.2,        // 明暗每点跳这么多级（0～255）以上才算边
  tol: 16,          // 长线段时，邻点的朝向差在这么多度以内才算同一段
  minLen: 0.025,    // 段最短多长（按长边）
  thin: 0.07,       // 段的宽长比上限（直不直）
  band: 24,         // 横线看离水平多少度以内的
  tall: 36,         // 竖线看离竖直多少度以内的（仰拍收得急，边线本来就斜）
  near: 0.12,       // 收拢点离画面正中至少多远（按长边）；太近的量不出方向
  lean: 0.06,       // 收得越急越扣一点分
  inlier: 0.9,      // 段和拟出来的那条差几度以内算同一组
  power: 1.6,       // 长段比短段说话更响：按长度的几次方投票
  vMin: 2.2,        // 同一组的段加起来至少这么长（按短边）
  hMin: 2,
  share: 0.36,      // 同一组要占同一类里多大一份（按票数）
  long: 0.26,       // 或者其中最长一段至少这么长（按长边）
  agree: 1.2,       // 横竖差这么多度以内取平均
  most: 20,         // 量出来超过这么多度就当没量出来
  byNear: 1,        // 给人看的那条，和这组角度最多差几度
  byReach: 0.004,   // 离那条直线多近算在一条上（按长边）
});

const HOLE = 256; // 灰度是 0～255；这个是说这一格大半透明，没有画面

/**
 * RGBA 缩成长边 most 的灰度（面积平均，只缩不放），要哪一格现算哪一格：→ { w, h, at(x, y) }，`w` `h` 是整张多大。
 * 一格里照透明度加权平均，透明处藏着的颜色不算数；透明度加起来不到一半的回 HOLE。
 * 不把整张先摊出来：只缩一点点的几千万像素，摊开记账一格 13 字节，要几百 MB。
 */
export function cells({ w, h, data }, most = LONG) {
  const k = Math.max(1, Math.max(w, h) / most), W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k));
  // 每一格从原图的哪一列（行）起：第 v 列归第 min(格数 - 1, ⌊v ÷ (size ÷ 格数)⌋) 格。
  const starts = (size, count) => {
    const f = size / count, from = new Int32Array(count + 1).fill(size);
    for (let v = 0, cell = -1; v < size; v++) while (cell < Math.min(count - 1, (v / f) | 0)) from[++cell] = v;
    return from;
  };
  const xs = starts(w, W), ys = starts(h, H);
  const at = (x, y) => {
    const left = xs[x], right = xs[x + 1], top = ys[y], low = ys[y + 1];
    let sum = 0, solid = 0;
    for (let v = top; v < low; v++) for (let i = (v * w + left) * 4, end = (v * w + right) * 4; i < end; i += 4) {
      const alpha = data[i + 3];
      sum += (alpha / 255) * (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]); // 不透明的正好乘 1：和不算透明度时一位不差
      solid += alpha;
    }
    // 够不够一半照整数问：先除再加，正好一半的会随点的先后差出一丁点。
    return solid * 2 < 255 * (right - left) * (low - top) ? HOLE : Math.round(sum / (solid / 255));
  };
  return { w: W, h: H, at };
}

/** 整张的灰度：{ w, h, g, hole? }，`hole` 标着大半透明的格子，没有就不带。 */
export function gray(photo, most = LONG) {
  const { w, h, at } = cells(photo, most), g = new Uint8Array(w * h);
  let hole;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const value = at(x, y);
    if (value === HOLE) (hole ??= new Uint8Array(w * h))[y * w + x] = 1;
    else g[y * w + x] = value;
  }
  return { w, h, g, ...(hole && { hole }) };
}

/** `cells` 的格子记下最近算过的：相邻的点问的常是同一格。本子定长，格子撞了位置就重算；只管快慢，回的数一样。 */
function recall({ w, h, at }) {
  const SLOTS = 1 << 20, keys = new Int32Array(SLOTS).fill(-1), values = new Uint16Array(SLOTS);
  return { w, h, at(x, y) {
    const key = y * w + x, slot = key & (SLOTS - 1);
    if (keys[slot] !== key) { keys[slot] = key; values[slot] = at(x, y); }
    return values[slot];
  } };
}

/** 算一点的明暗跳多少要看到旁边几个点：糊的几遍，再加 1。 */
function near(hole, w, h, x, y) {
  const r = o.blur + 1;
  for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) if (hole[yy * w + xx]) return true;
  return false;
}

/** 直线段：朝向一致的相邻边点连成一块，够长够细的才算。回 [{ x, y, len, a, ends }]，a 是线的方向（度，0 是水平，顺时针为正），ends 是两头 [x0, y0, x1, y1]。`hole` 标着哪些点没有画面（照片外面、大半透明）：这种地方的边不是画面里的线，挨着它的不算。 */
function segments({ w, h, g, hole }) {
  const N = w * h;
  let src = Float32Array.from(g);
  const tmp = new Float32Array(N);
  for (let k = 0; k < o.blur; k++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; tmp[i] = (src[x > 0 ? i - 1 : i] + 2 * src[i] + src[x < w - 1 ? i + 1 : i]) / 4; }
    const out = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; out[i] = (tmp[y > 0 ? i - w : i] + 2 * tmp[i] + tmp[y < h - 1 ? i + w : i]) / 4; }
    src = out;
  }
  const gx = new Float32Array(N), gy = new Float32Array(N), mag = new Float32Array(N), ori = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const dx = (3 * (src[i - w + 1] - src[i - w - 1]) + 10 * (src[i + 1] - src[i - 1]) + 3 * (src[i + w + 1] - src[i + w - 1])) / 32;
    const dy = (3 * (src[i + w - 1] - src[i - w - 1]) + 10 * (src[i + w] - src[i - w]) + 3 * (src[i + w + 1] - src[i - w + 1])) / 32;
    if (hole && near(hole, w, h, x, y)) continue;
    gx[i] = dx; gy[i] = dy; mag[i] = Math.sqrt(dx * dx + dy * dy); ori[i] = Math.atan2(dy, dx);
  }
  // 只留垂直于边的方向上最大的那一点，边才细
  const thin = new Uint8Array(N);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i];
    if (m < o.grad) continue;
    const ux = gx[i] / m, uy = gy[i] / m;
    const at = (sx, sy) => { const px = x + sx, py = y + sy, ix = Math.floor(px), iy = Math.floor(py), ax = px - ix, ay = py - iy, p = iy * w + ix; return mag[p] * (1 - ax) * (1 - ay) + mag[p + 1] * ax * (1 - ay) + mag[p + w] * (1 - ax) * ay + mag[p + w + 1] * ax * ay; };
    if (m >= at(ux, uy) && m > at(-ux, -uy)) thin[i] = 1;
  }
  const order = [];
  for (let i = 0; i < N; i++) if (thin[i]) order.push(i);
  order.sort((a, b) => mag[b] - mag[a]);
  const used = new Uint8Array(N), stack = new Int32Array(N), out = [], tol = (o.tol * Math.PI) / 180, least = o.minLen * Math.max(w, h);
  for (const seed of order) {
    if (used[seed]) continue;
    let n = 0, sc = Math.cos(ori[seed]), ss = Math.sin(ori[seed]);
    stack[n++] = seed; used[seed] = 1;
    let mean = ori[seed];
    for (let k = 0; k < n; k++) {
      const i = stack[k], x = i % w, y = (i / w) | 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 1 || yy < 1 || xx >= w - 1 || yy >= h - 1) continue;
        const j = yy * w + xx;
        if (used[j] || !thin[j]) continue;
        let d = ori[j] - mean;
        if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
        if (Math.abs(d) > tol) continue;
        used[j] = 1; stack[n++] = j; sc += Math.cos(ori[j]); ss += Math.sin(ori[j]); mean = Math.atan2(ss, sc);
      }
    }
    if (n < least * 0.6) continue;
    let W = 0, mx = 0, my = 0;
    for (let k = 0; k < n; k++) { const i = stack[k], v = mag[i]; W += v; mx += v * (i % w); my += v * ((i / w) | 0); }
    mx /= W; my /= W;
    // 沿梯度方向挪到小数位置上再拟直线，量角才准
    let xx = 0, yy = 0, xy = 0;
    const pts = [];
    for (let k = 0; k < n; k++) {
      const i = stack[k], m = mag[i], ux = gx[i] / m, uy = gy[i] / m, x = i % w, y = (i / w) | 0;
      const at = (s) => { const px = x + ux * s, py = y + uy * s, ix = Math.floor(px), iy = Math.floor(py), ax = px - ix, ay = py - iy, p = iy * w + ix; return mag[p] * (1 - ax) * (1 - ay) + mag[p + 1] * ax * (1 - ay) + mag[p + w] * (1 - ax) * ay + mag[p + w + 1] * ax * ay; };
      const a = at(-1), b = at(1), bend = a - 2 * m + b, s = bend < 0 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * bend))) : 0;
      pts.push(x + ux * s, y + uy * s);
    }
    for (let k = 0; k < pts.length; k += 2) { const dx = pts[k] - mx, dy = pts[k + 1] - my; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
    const dir = 0.5 * Math.atan2(2 * xy, xx - yy), cx = Math.cos(dir), cy = Math.sin(dir);
    let lo = Infinity, hi = -Infinity, across = 0;
    for (let k = 0; k < pts.length; k += 2) { const dx = pts[k] - mx, dy = pts[k + 1] - my, t = dx * cx + dy * cy, p = dy * cx - dx * cy; if (t < lo) lo = t; if (t > hi) hi = t; across += p * p; }
    const len = hi - lo, wide = Math.sqrt(across / (pts.length / 2)) * 3.5;
    if (len < least || wide > Math.max(2.5, len * o.thin) || pts.length / 2 < len * 0.5) continue;
    out.push({ x: mx, y: my, len, a: (dir * 180) / Math.PI, ends: [mx + lo * cx, my + lo * cy, mx + hi * cx, my + hi * cy] });
  }
  return out;
}

/**
 * 横的：找角度一致的那一拨。横线不许「随位置渐变」：浪、路沿、屋檐各有各的斜法，一渐变就能把地平线拉歪。
 */
function flat(list) {
  if (!list.length) return null;
  const weight = list.map((s) => s.len ** o.power), total = weight.reduce((a, b) => a + b, 0);
  let best = { v: -1, a0: 0 };
  for (const i of [...list.keys()].sort((i, j) => weight[j] - weight[i]).slice(0, 60)) {
    let v = 0;
    for (let k = 0; k < list.length; k++) { const d = Math.abs(list[k].a - list[i].a) / o.inlier; if (d < 1) v += weight[k] * (1 - d * d); }
    if (v > best.v) best = { v, a0: list[i].a };
  }
  let a0 = best.a0, inl = [];
  for (let turn = 0; turn < 3; turn++) {
    inl = list.map((s, i) => [s, weight[i]]).filter(([s]) => Math.abs(s.a - a0) < o.inlier);
    if (!inl.length) return null;
    a0 = inl.reduce((t, [s, w]) => t + s.a * w, 0) / inl.reduce((t, [, w]) => t + w, 0);
  }
  return summary(a0, inl, total);
}
const summary = (angle, inl, total) => ({ angle, share: inl.reduce((t, [, w]) => t + w, 0) / total, length: inl.reduce((t, [s]) => t + s.len, 0), longest: Math.max(...inl.map(([s]) => s.len)), count: inl.length, inl: inl.map(([s]) => s.of), sides: inl.some(([s]) => s.p < -0.08) && inl.some(([s]) => s.p > 0.08) });

/** 对称 3×3 阵最小特征值那个向量（雅可比转几圈）。 */
function least(M) {
  const A = M.map((r) => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 24; it++) {
    let p = 0, q = 1;
    for (const [i, j] of [[0, 2], [1, 2]]) if (Math.abs(A[i][j]) > Math.abs(A[p][q])) { p = i; q = j; }
    if (Math.abs(A[p][q]) < 1e-12) break;
    const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]), c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) { const x = A[k][p], y = A[k][q]; A[k][p] = c * x - s * y; A[k][q] = s * x + c * y; }
    for (let k = 0; k < 3; k++) { const x = A[p][k], y = A[q][k]; A[p][k] = c * x - s * y; A[q][k] = s * x + c * y; }
    for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
  }
  const m = [0, 1, 2].reduce((b, k) => (A[k][k] < A[b][b] ? k : b), 0);
  return V.map((r) => r[m]);
}

/**
 * 竖的：仰拍、俯拍时往一个点收。两两相交找那个点（同次坐标，收在无穷远就是平行），
 * 答案是画面正中到那个点的方向。收在画面里头的不算（花瓣、放射状的东西）。
 */
function upright(list) {
  if (!list.length) return null;
  const weight = list.map((s) => s.len ** o.power), total = weight.reduce((a, b) => a + b, 0);
  // 每段：直线的三个数，和它自己的方向
  const L = list.map((s) => { const t = (s.a * Math.PI) / 180, c = Math.cos(t), n = Math.sin(t); return { c, n, k: -(c * s.x + n * s.y), x: s.x, y: s.y }; });
  const far = Math.sin((o.inlier * Math.PI) / 180);
  const off = (i, [X, Y, W]) => { const l = L[i], dx = X - l.x * W, dy = Y - l.y * W, m = Math.hypot(dx, dy); return m < 1e-9 ? 0 : Math.abs(dx * l.c + dy * l.n) / m; }; // 段的方向和指向那个点的方向之间夹角的正弦
  const angleOf = ([X, Y]) => (Math.abs(Y) < 1e-12 ? 90 : (Math.atan(X / -Y) * 180) / Math.PI);
  // 收拢点：离正中不能太近，而且说好的那些段得都在它同一头（仰拍全在下面、俯拍全在上面）。花瓣那种往四面放射的不算。
  const okPoint = ([X, Y, W]) => Math.abs(W) < 1e-12 || Math.hypot(X / W, Y / W) > o.near;
  const oneSide = (p) => { if (Math.abs(p[2]) < 1e-12) return true; const vy = p[1] / p[2]; let under = 0, over = 0; for (let i = 0; i < L.length; i++) if (off(i, p) < far) { if (L[i].y > vy) under += weight[i]; else over += weight[i]; } return Math.min(under, over) <= 0.08 * (under + over); };
  const score = (v) => { let t = 0; for (let i = 0; i < L.length; i++) { const d = off(i, v) / far; if (d < 1) t += weight[i] * (1 - d * d); } const d = Math.abs(v[2]) < 1e-12 ? 0 : Math.abs(v[2]) / Math.hypot(v[0], v[1]); return t * (1 - Math.min(0.25, d * o.lean)); };
  let best = { v: -1, p: null };
  const tryOne = (p) => { if (!okPoint(p) || Math.abs(angleOf(p)) > o.most) return; const v = score(p); if (v > best.v && oneSide(p)) best = { v, p }; };
  const tops = [...list.keys()].sort((i, j) => weight[j] - weight[i]).slice(0, 48);
  for (const i of tops) tryOne([L[i].n, -L[i].c, 0]);
  for (let m = 0; m < tops.length; m++) for (let n = m + 1; n < tops.length; n++) {
    const a = L[tops[m]], b = L[tops[n]];
    tryOne([a.n * b.k - a.k * b.n, a.k * b.c - a.c * b.k, a.c * b.n - a.n * b.c]);
  }
  if (!best.p) return null;
  let p = best.p, inl = [];
  for (let turn = 0; turn < 3; turn++) {
    inl = [...L.keys()].filter((i) => off(i, p) < far);
    if (inl.length < 2) break;
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const i of inl) { const l = [L[i].c, L[i].n, L[i].k]; for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) M[r][s] += weight[i] * l[r] * l[s]; }
    const q = least(M);
    if (!okPoint(q) || !oneSide(q)) break;
    p = q;
  }
  inl = [...L.keys()].filter((i) => off(i, p) < far);
  if (!inl.length) return null;
  return summary(angleOf(p), inl.map((i) => [list[i], weight[i]]), total);
}

function measure(img) {
  const { w, h } = img, short = Math.min(w, h), long = Math.max(w, h);
  const hs = [], vs = [], S = long;
  for (const s of segments(img)) {
    const x = (s.x - w / 2) / S, y = (s.y - h / 2) / S;
    if (Math.abs(s.a) <= o.band) hs.push({ len: s.len, a: s.a, x, y, p: (s.y - h / 2) / h, of: s });
    else if (Math.abs(s.a) >= 90 - o.tall) vs.push({ len: s.len, a: s.a > 0 ? s.a - 90 : s.a + 90, x, y, p: (s.x - w / 2) / w, of: s });
  }
  const H = flat(hs), V = upright(vs);
  const judge = (G, least) => {
    if (!G) return 0;
    const enough = G.length / (short * least), pure = G.share / o.share, far = G.longest / (long * o.long);
    return Math.min(enough, Math.max(pure, Math.min(far, pure * 1.6)));
  };
  return { H, V, hSure: judge(H, o.hMin), vSure: judge(V, o.vMin) };
}

/** 一段离水平（横的）或离竖直（竖的）歪几度，顺时针为正。 */
const lean = (s, upr) => (upr ? (s.a > 0 ? s.a - 90 : s.a + 90) : s.a);

/**
 * 拿来给人看的那一条：同一组里和这组角度差不过 near 度的（竖线往一点收，靠边的本来就斜，不拿它们），
 * 再把大致在一条直线上的几段并起来（中间断开也算），挑加起来最长的。回两头 [x0, y0, x1, y1]。
 */
function stand(group, upr, long) {
  let c = group.inl.filter((s) => Math.abs(lean(s, upr) - group.angle) <= o.byNear);
  if (!c.length) c = [group.inl.reduce((a, b) => (Math.abs(lean(b, upr) - group.angle) < Math.abs(lean(a, upr) - group.angle) ? b : a))];
  c.sort((a, b) => b.len - a.len);
  const reach = o.byReach * long;
  let best = null;
  for (const seed of c.slice(0, 40)) {
    const t = (seed.a * Math.PI) / 180, cx = Math.cos(t), cy = Math.sin(t), off = (x, y) => (y - seed.y) * cx - (x - seed.x) * cy;
    const used = c.filter((s) => Math.abs(lean(s, upr) - lean(seed, upr)) <= 1 && Math.abs(off(s.ends[0], s.ends[1])) <= reach && Math.abs(off(s.ends[2], s.ends[3])) <= reach);
    const sum = used.reduce((a, s) => a + s.len, 0);
    if (!best || sum > best.sum) best = { sum, used, cx, cy, seed };
  }
  const { used, cx, cy, seed, sum } = best;
  const mid = used.reduce((a, s) => a + s.len * ((s.y - seed.y) * cx - (s.x - seed.x) * cy), 0) / sum, ox = seed.x - mid * cy, oy = seed.y + mid * cx;
  const ts = used.flatMap((s) => [(s.ends[0] - ox) * cx + (s.ends[1] - oy) * cy, (s.ends[2] - ox) * cx + (s.ends[3] - oy) * cy]), lo = Math.min(...ts), hi = Math.max(...ts);
  return [ox + lo * cx, oy + lo * cy, ox + hi * cx, oy + hi * cy];
}

/**
 * 一张灰度图歪几度：{ angle, by }，量不准回 null。angle 顺时针为正。
 * by 是照着哪条线：{ h?: [[x0, y0], [x1, y1]], v?: [[x0, y0], [x1, y1]] }，按画面宽高的比例（0～1）；h 是横的（左头在前）、v 是竖的（上头在前），用到哪样给哪样。
 */
export function level(img) {
  const { w, h } = img, { H, V, hSure, vSure } = measure(img), round = (v, by) => Math.round(v * by) / by;
  let angle, took;
  if (vSure >= 1 && hSure >= 1 && Math.abs(H.angle - V.angle) <= o.agree) [angle, took] = [(H.angle * hSure + V.angle * vSure) / (hSure + vSure), 'hv'];
  // 对不上：两边都有左右两头的竖线，信竖的（横线一斜着看就收）；竖线只挤在一边的，看谁更成气候
  else if (vSure >= 1 && (hSure < 1 || V.sides || vSure > hSure * 1.3)) [angle, took] = [V.angle, 'v'];
  else if (hSure >= 1) [angle, took] = [H.angle, 'h'];
  if (!took || Math.abs(angle) > o.most) return null;
  const at = (x, y) => [round(Math.min(1, Math.max(0, x / w)), 1e4), round(Math.min(1, Math.max(0, y / h)), 1e4)];
  const by = [...took].map((k) => {
    const [x0, y0, x1, y1] = stand(k === 'h' ? H : V, k === 'v', Math.max(w, h)), ends = [at(x0, y0), at(x1, y1)];
    return [k, (k === 'h' ? x0 > x1 : y0 > y1) ? ends.reverse() : ends];
  });
  return { angle: round(angle, 10), by: Object.fromEntries(by) };
}

/** 裁剪框里露着照片的那一块，照眼前的样子摆正，灰度、长边不过 LONG：{ img, at, size }，`at` `size` 是它在平面上的哪一块。一点照片都没露的回 null。 */
function seen(photo, canvas, plane) {
  if (plane.key === null) return { img: gray(photo), at: [0, 0], size: [canvas.w, canvas.h] };
  const ring = outlineOf(canvas, plane);
  if (ring.length === 0) return null;
  const [low, high] = [Math.min, Math.max].map((end) => [0, 1].map((k) => end(...ring.map((p) => p[k]))));
  const at = low.map((v) => Math.max(0, v)), span = high.map((v, k) => Math.min(plane.shot[k + 2], v) - at[k]);
  if (!(Math.min(...span) > 0)) return null;
  const scale = Math.min(1, photo.w / canvas.w, LONG / Math.max(...span)), [w, h] = span.map((v) => Math.max(1, Math.floor(v * scale)));
  const from = recall(cells(photo, scale * Math.max(canvas.w, canvas.h))), g = new Uint8Array(w * h), hole = new Uint8Array(w * h);
  const [a, b, c, d, e, f, p, q, r] = plane.back, across = from.w / canvas.w, down = from.h / canvas.h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = at[0] + (x + 0.5) / scale, py = at[1] + (y + 0.5) / scale, k = p * px + q * py + r, i = y * w + x;
    const sx = (a * px + b * py + c) / k, sy = (d * px + e * py + f) / k;
    if (!(k > 0) || sx < 0 || sy < 0 || sx >= canvas.w || sy >= canvas.h) { hole[i] = 1; continue; }
    const u = Math.min(from.w - 1, Math.max(0, sx * across - 0.5)), v = Math.min(from.h - 1, Math.max(0, sy * down - 0.5));
    const ix = Math.floor(u), iy = Math.floor(v), ax = u - ix, ay = v - iy, right = ix < from.w - 1 ? 1 : 0, under = iy < from.h - 1 ? 1 : 0;
    const nw = from.at(ix, iy), ne = from.at(ix + right, iy), sw = from.at(ix, iy + under), se = from.at(ix + right, iy + under);
    // 这一点用得着的几格里有大半透明的，它也是空洞。
    if (nw === HOLE || (ax > 0 && ne === HOLE) || (ay > 0 && (sw === HOLE || (ax > 0 && se === HOLE)))) hole[i] = 1;
    else g[i] = Math.round((nw * (1 - ax) + ne * ax) * (1 - ay) + (sw * (1 - ax) + se * ax) * ay);
  }
  return { img: { w, h, g, hole }, at, size: [w / scale, h / scale] };
}

/**
 * 自动摆平。`photo`：整张照片 { w, h, data }，RGBA，缩过的也行；`canvas`：原图 { w, h }；`frame`：文档里那一份，只看 `box` 和 `pose`，可以没有。
 * 量的是裁剪框里、拉正以后的那一块，「横」是人眼前正着看的横。回 { tilt, along }，量不准回 null：
 * - `tilt`：照着写进 `box.tilt` 就平了的数，不是还差多少。
 * - `along`：照着哪条横线，原图上的两点，眼前左边那头在前；照竖边的是 "vertical"：那是很多条收向一处，没有哪一条说了算。
 * 转过去以后框怎么收，由手上有整份裁剪的那一头去问 frame.mjs 的 tilted：四边加过边的不收，这里只看得见 `box` 和 `pose`。
 */
export function levelOf(photo, canvas, { box, pose } = {}) {
  const plane = planeOf(canvas, { box, pose }), view = seen(photo, canvas, plane), found = view && level(view.img);
  if (!found) return null;
  // 框顺时针歪多少，里面的画面就逆时针转多少；翻是在这以后才翻的，翻过的正负就反过来。转 90 度不碍事。
  const tilt = Math.round(((box?.tilt ?? 0) + (pose?.mirror ? -found.angle : found.angle)) * 10) / 10 + 0;
  if (Math.abs(tilt) > 45) return null;
  if (!found.by.h) return { tilt, along: 'vertical' };
  const along = found.by.h.map((p) => toPaper(plane, p.map((v, k) => view.at[k] + v * view.size[k])));
  return along.includes(null) ? null : { tilt, along: along.map(([x, y]) => [Math.min(canvas.w, Math.max(0, Math.round(x))), Math.min(canvas.h, Math.max(0, Math.round(y)))]) };
}
