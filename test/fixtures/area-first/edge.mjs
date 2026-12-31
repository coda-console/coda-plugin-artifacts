// 定下样子时的那份算法，原样留着当对照：test/image-area-page.test.mjs 拿它和产品里拆开重写过的逐字节比。不改。
// 选中以后拖边：只有数，不认页面，Node 里直接能跑。
// 蒙版 m = { at:[x,y], w, h, data:0–255 }，坐标都是图上的点；z 是「图上一点 = 屏幕上几点」。
// 真的东西一直是蒙版。线从蒙版描出来，有向：选中的一侧在左手边，外圈和洞同一套规矩。
//
// 拖一下：
//   1. A = 线上离手指最近的那一点。手走多少 A 走多少（起步的 5 点在后面 15 点里补回来，见 eased）。
//   2. 沿线离 A 有 d 远的点跟着走 w = 3t² − 2t³，t = 1 − d/R；R = max(30, 1.7 × 拖了多远) × 宽窄，最多到这一圈的三分之一。
//      远近沿着匀过的线量（毛边来回拐的不算进去）。每一下都从按下时的线重新算。
//   3. 「新的那段走过去、老的那段走回来」合成一条闭合线，它在每一处绕了几圈 = 要加几层（往里推是负的）。
//      原来在里面是 1、外面是 0，加起来 ≥ 1 才是里面。推过对面去的是 −1，还是外面，翻不出一块；拉过别处的是 2，还是里面，不会挖出洞。
//   4. 只重算扫过的那一片和老线压着的那几点，别处原样。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), at = (m, x, y) => { const u = x - m.at[0], v = y - m.at[1]; return u < 0 || v < 0 || u >= m.w || v >= m.h ? 0 : m.data[v * m.w + u]; };
/** 手指离线多远算抓住：外 30、里 22（圈小时里面少让）；影响多宽：最少 30、拖多远的 1.7 倍、最多一圈的三分之一。 */
export const REACH = { out: 30, inn: 22, slop: 5, catchUp: 15, least: 30, times: 1.7, most: 1 / 3, ease: (t) => t * t * (3 - 2 * t) };

// ---- 描线 ----
let next = new Int32Array(0);
/** 一格一格地走一半一半的地方。g 是四边垫了一圈 0 的格子（W×H），回答一圈圈的点（格子坐标，x、y 挨着放）。 */
function walk(g, W, H) {
  const N = W * H, T = 127.5; if (next.length < N * 2) next = new Int32Array(N * 2).fill(-1); const starts = [], link = (a, b) => { next[a] = b; starts.push(a); };
  for (let y = 0; y < H - 1; y++) for (let i = y * W, end = i + W - 1; i < end; i++) {
    const a = g[i] > T, b = g[i + 1] > T, c = g[i + W + 1] > T, d = g[i + W] > T; if (a === b && b === c && c === d) continue;
    const k = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0), t = i, r = N + i + 1, o = i + W, l = N + i;
    if (k === 1) link(t, l); else if (k === 2) link(r, t); else if (k === 3) link(r, l); else if (k === 4) link(o, r); else if (k === 5) { link(t, l); link(o, r); } else if (k === 6) link(o, t); else if (k === 7) link(o, l); else if (k === 8) link(l, o); else if (k === 9) link(t, o); else if (k === 10) { link(r, t); link(l, o); } else if (k === 11) link(r, o); else if (k === 12) link(l, r); else if (k === 13) link(t, r); else link(l, t);
  }
  const all = []; for (const e of starts) { if (next[e] < 0) continue; const p = []; let q = e; while (next[q] >= 0) { const v = q >= N, i = v ? q - N : q, j = v ? i + W : i + 1, s = (T - g[i]) / (g[j] - g[i]), x = i % W, y = (i / W) | 0; p.push(v ? x : x + s, v ? y + s : y); const n = next[q]; next[q] = -1; q = n; } all.push(p); } return all;
}
const known = new WeakMap();
/** 一张蒙版的每一圈（一个点都不抽），从长到短。同一张只描一次。 */
export function lines(m) {
  if (!m.w) return []; if (known.has(m)) return known.get(m); const W = m.w + 2, H = m.h + 2, g = new Uint8Array(W * H); for (let y = 0; y < m.h; y++) g.set(m.data.subarray(y * m.w, (y + 1) * m.w), (y + 1) * W + 1);
  const all = walk(g, W, H).map((p) => { const q = new Float32Array(p.length); for (let i = 0; i < p.length; i += 2) { q[i] = p[i] + m.at[0] - 0.5; q[i + 1] = p[i + 1] + m.at[1] - 0.5; } return q; }).sort((a, b) => b.length - a.length); known.set(m, all); return all;
}
/** 画的时候用的：抽稀到差不出 eps 个图上的点。 */
export function thin(q, eps) {
  const n = q.length >> 1, pt = (i) => [q[i * 2], q[i * 2 + 1]]; if (n < 6) return Array.from({ length: n }, (_, i) => pt(i)); const keep = new Uint8Array(n), half = n >> 1, st = [0, half, half, n - 1]; keep[0] = keep[half] = keep[n - 1] = 1;
  while (st.length) { const b = st.pop(), a = st.pop(), x0 = q[a * 2], y0 = q[a * 2 + 1], dx = q[b * 2] - x0, dy = q[b * 2 + 1] - y0, len = Math.hypot(dx, dy); let most = eps, to = -1; for (let i = a + 1; i < b; i++) { const u = q[i * 2] - x0, v = q[i * 2 + 1] - y0, d = len < 1e-6 ? Math.hypot(u, v) : Math.abs(u * dy - v * dx) / len; if (d > most) { most = d; to = i; } } if (to > 0) { keep[to] = 1; st.push(a, to, to, b); } }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(pt(i)); return out;
}

// ---- 抓 ----
const spanOf = (q) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (let i = 0; i < q.length; i += 2) { a = Math.min(a, q[i]); c = Math.max(c, q[i]); b = Math.min(b, q[i + 1]); d = Math.max(d, q[i + 1]); } return [a, b, c, d]; };
/** 手指在 p：抓没抓住边。回答 { line, i, u, at, d }：第几圈、哪两点之间、线上那一点、离多远（屏幕上的点）。太碎的小圈（总长不到 24 点）让给大的。 */
export function grab(m, p, z, reach = REACH) {
  const all = lines(m); let best = null; for (const small of [false, true]) { for (const q of all) { if (q.length * 0.4 * z < 24 !== small) continue; for (let i = 0, n = q.length; i < n; i += 2) { const j = i + 2 === n ? 0 : i + 2, ax = q[i], ay = q[i + 1], dx = q[j] - ax, dy = q[j + 1] - ay, u = clamp(((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1), x = ax + dx * u, y = ay + dy * u, d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (!best || d < best.d) best = { line: q, i: i >> 1, u, at: [x, y], d }; } } if (best) break; }
  if (!best) return null; best.d = Math.sqrt(best.d) * z; const inside = at(m, Math.floor(p[0]), Math.floor(p[1])) > 127, b = spanOf(best.line), side = Math.min(b[2] - b[0], b[3] - b[1]) * z; return best.d <= (inside ? Math.min(reach.inn, Math.max(8, side / 4)) : reach.out) ? best : null;
}

// ---- 拖 ----
/** 起步那 5 点不算，可是后面 15 点里补回来：不跳一下，走出 20 点以后 A 和手指差的就和按下时一样。d 是屏幕上的点。 */
export function eased(d) { const n = Math.hypot(d[0], d[1]), { slop: a, catchUp: b } = REACH, k = n <= a ? 0 : n < a + b ? ((n - a) * (a + b)) / b / n : 1; return [d[0] * k, d[1] * k]; }
export const widthOf = (far, wide = 1) => Math.max(REACH.least, REACH.times * far) * wide;
const ROWS = 4;
/** 按下时算好的：从 A 起头、够密的一圈，每一点离 A 沿线多远，每一小行上线穿过哪儿。 */
export function begin(m, hit, z, W, H) {
  const src = hit.line, n0 = src.length >> 1, most = 2 / z, x = [hit.at[0]], y = [hit.at[1]];
  for (let k = 0; k < n0; k++) { const j = (hit.i + 1 + k) % n0, bx = src[j * 2], by = src[j * 2 + 1], ax = x.at(-1), ay = y.at(-1), c = Math.ceil(Math.hypot(bx - ax, by - ay) / most); for (let q = 1; q < c; q++) { x.push(ax + ((bx - ax) * q) / c); y.push(ay + ((by - ay) * q) / c); } x.push(bx); y.push(by); }
  { const ax = x.at(-1), ay = y.at(-1), c = Math.ceil(Math.hypot(x[0] - ax, y[0] - ay) / most); for (let q = 1; q < c; q++) { x.push(ax + ((x[0] - ax) * q) / c); y.push(ay + ((y[0] - ay) * q) / c); } }
  const n = x.length; let raw = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; raw += Math.hypot(x[j] - x[i], y[j] - y[i]); }
  // 匀两遍（前后各 8 个屏幕点），只拿来量远近
  const half = Math.max(1, Math.min(Math.round((8 / z / raw) * n), Math.floor(n / 12))), smooth = (v) => { const out = new Float64Array(n); let s = 0; for (let i = -half; i <= half; i++) s += v[(i + n) % n]; for (let i = 0; i < n; i++) { out[i] = s / (2 * half + 1); s += v[(i + half + 1) % n] - v[(i - half + n) % n]; } return out; }, sx = smooth(smooth(x)), sy = smooth(smooth(y)), far = new Float64Array(n + 1); for (let i = 0; i < n; i++) { const j = (i + 1) % n; far[i + 1] = far[i] + Math.hypot(sx[j] - sx[i], sy[j] - sy[i]); }
  const cut = cuts(lines(m), m.at[1] * ROWS, (m.at[1] + m.h) * ROWS); return { m, z, W, H, x, y, n, far, all: far[n], cut, line: src, at: hit.at };
}
/** 还没拖：一拖会跟着走的是哪一段（s 是 begin 算好的）。鼠标到了线边上先把它描粗。 */
export function handy(s, wide = 1) { const R = Math.min(widthOf(0, wide) / s.z, s.all * REACH.most), out = []; let a = 0, b = 0; while (b < s.n - 1 && s.far[b + 1] < R) b++; while (-a < s.n - b - 1 && s.all - s.far[s.n + a - 1] < R) a--; for (let k = a; k <= b; k++) { const j = (k + s.n) % s.n; out.push([s.x[j], s.y[j]]); } return out; }
/** 每一小行上，线在哪儿穿过去、往上还是往下。 */
function cuts(all, y0, y1) {
  const row = [], xs = [], sg = [], rows = y1 - y0, one = (ax, ay, bx, by) => cross(ax, ay, bx, by, y0, y1, row, xs, sg); for (const q of all) for (let i = 0, n = q.length; i < n; i += 2) { const j = i + 2 === n ? 0 : i + 2; one(q[i], q[i + 1], q[j], q[j + 1]); } return { y0, ...sorted(row, xs, sg, rows) };
}
function cross(ax, ay, bx, by, y0, y1, row, xs, sg) { if (ay === by) return; const down = by > ay, lo = Math.max(y0, Math.ceil((down ? ay : by) * ROWS - 0.5)), hi = Math.min(y1, Math.ceil((down ? by : ay) * ROWS - 0.5)); for (let r = lo; r < hi; r++) { row.push(r - y0); xs.push(ax + (((r + 0.5) / ROWS - ay) / (by - ay)) * (bx - ax)); sg.push(down ? -1 : 1); } }
function sorted(row, xs, sg, rows) {
  const from = new Int32Array(rows + 1); for (const r of row) from[r + 1]++; for (let r = 0; r < rows; r++) from[r + 1] += from[r]; const put = from.slice(), X = new Float64Array(xs.length), S = new Int8Array(xs.length); for (let k = 0; k < xs.length; k++) { const q = put[row[k]]++; X[q] = xs[k]; S[q] = sg[k]; }
  for (let r = 0; r < rows; r++) for (let i = from[r] + 1; i < from[r + 1]; i++) { const v = X[i], s = S[i]; let j = i - 1; while (j >= from[r] && X[j] > v) { X[j + 1] = X[j]; S[j + 1] = S[j]; j--; } X[j + 1] = v; S[j + 1] = s; } return { from, X, S };
}
/** 手走了 d（图上的点，已经 eased 过）。回答 { patch, moved, a, b, tip }：扫过那一片的新蒙版、跟着走的那段新位置、它是第几点到第几点、A 现在在哪；没动是 null。 */
export function pull(s, d, wide = 1) {
  const { x, y, n, far, all, z, W, H, m } = s, tip = [clamp(x[0] + d[0], 0, W), clamp(y[0] + d[1], 0, H)], dx = tip[0] - x[0], dy = tip[1] - y[0], R = Math.min(widthOf(Math.hypot(dx, dy) * z, wide) / z, all * REACH.most); if (Math.hypot(dx, dy) * z < 0.25) return null;
  let b = 1, a = 0; while (b < n && far[b] < R) b++; while (-a < n - b - 1 && all - far[n + a - 1] < R) a--; // 从 a（负的，倒着数）到 b，两头不动
  a = Math.max(a - 1, b - n); const len = b - a + 1, mx = new Float64Array(len), my = new Float64Array(len), w = new Float64Array(len); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const see = (u, v) => { if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v; };
  for (let k = 0; k < len; k++) { const j = (a + k + n) % n, t = 1 - (a + k < 0 ? all - far[j] : far[j]) / R; w[k] = t > 0 ? REACH.ease(Math.min(1, t)) : 0; mx[k] = w[k] ? clamp(x[j] + dx * w[k], 0, W) : x[j]; my[k] = w[k] ? clamp(y[j] + dy * w[k], 0, H) : y[j]; see(x[j], y[j]); see(mx[k], my[k]); }
  x0 = Math.max(0, Math.floor(x0) - 3); y0 = Math.max(0, Math.floor(y0) - 3); x1 = Math.min(W, Math.ceil(x1) + 3); y1 = Math.min(H, Math.ceil(y1) + 3); const pw = x1 - x0, ph = y1 - y0, Y0 = y0 * ROWS, Y1 = y1 * ROWS, row = [], xs = [], sg = [];
  for (let k = 0; k + 1 < len; k++) { const i = (a + k + n) % n, j = (i + 1) % n; if (!w[k] && !w[k + 1]) continue; cross(mx[k], my[k], mx[k + 1], my[k + 1], Y0, Y1, row, xs, sg); cross(x[j], y[j], x[i], y[i], Y0, Y1, row, xs, sg); }
  const dyn = sorted(row, xs, sg, Y1 - Y0), cov = new Float32Array(pw * ph), hot = new Uint8Array(pw * ph), old = s.cut, rows = old.from.length - 1;
  for (let k = 0; k < len; k++) { if (w[k] * Math.hypot(dx, dy) < 0.25) continue; const j = (a + k + n) % n, u = Math.floor(x[j]) - x0, v = Math.floor(y[j]) - y0; for (let q = Math.max(0, v - 1); q <= Math.min(ph - 1, v + 1); q++) for (let p = Math.max(0, u - 1); p <= Math.min(pw - 1, u + 1); p++) hot[q * pw + p] = 1; } // 老线压着的那几点：过渡是半明半暗的，不重算会留一道缝
  for (let r = 0; r < Y1 - Y0; r++) {
    const o = ((r / ROWS) | 0) * pw, q = r + Y0 - old.y0, has = q >= 0 && q < rows; let i = has ? old.from[q] : 0, j = dyn.from[r], ie = has ? old.from[q + 1] : 0, je = dyn.from[r + 1], in0 = 0, in1 = 0, px = -1e9;
    while (i < ie || j < je) { const takeOld = j >= je || (i < ie && old.X[i] <= dyn.X[j]), X = takeOld ? old.X[i] : dyn.X[j]; if (X > px) { const l = Math.max(0, px - x0), e = Math.min(pw, X - x0); if (e > l) { if (in0 + in1 >= 1) { const f = Math.floor(l), c = Math.ceil(e); if (c - f === 1) cov[o + f] += e - l; else { cov[o + f] += f + 1 - l; for (let p = f + 1; p < c - 1; p++) cov[o + p] += 1; cov[o + c - 1] += e - c + 1; } } if (in1) for (let p = Math.floor(l), c = Math.ceil(e); p < c; p++) hot[o + p] = 1; } px = X; } if (takeOld) in0 += old.S[i++]; else in1 += dyn.S[j++]; }
  }
  const data = new Uint8Array(pw * ph); for (let v = 0; v < ph; v++) { const Y = v + y0 - m.at[1], base = Y >= 0 && Y < m.h ? Y * m.w - m.at[0] : -1; for (let u = 0, k = v * pw; u < pw; u++, k++) data[k] = hot[k] ? Math.min(255, Math.round((cov[k] / ROWS) * 255)) : base !== -1 && u + x0 >= m.at[0] && u + x0 < m.at[0] + m.w ? m.data[base + u + x0] : 0; }
  return { patch: { at: [x0, y0], w: pw, h: ph, data }, mx, my, w, a, b, tip };
}
/** 松手：那一片换进去，别处原样。 */
export function bake(m, p) { const x0 = Math.min(m.at[0], p.at[0]), y0 = Math.min(m.at[1], p.at[1]), w = Math.max(m.at[0] + m.w, p.at[0] + p.w) - x0, h = Math.max(m.at[1] + m.h, p.at[1] + p.h) - y0, data = new Uint8Array(w * h); for (const q of [m, p]) for (let y = 0; y < q.h; y++) data.set(q.data.subarray(y * q.w, (y + 1) * q.w), (y + q.at[1] - y0) * w + q.at[0] - x0); return { at: [x0, y0], w, h, data }; }

// ---- 拖着时画什么 ----
/** 此刻真的边上的线，一段一段的：still 没动的、live 跟着手走的。照这一刻算出来的蒙版挑，被并进去的、推没了的不画——所以松手以后线不会变。 */
export function outline(s, r) {
  const { x, y, n, z, m } = s, p = r.patch, val = (u, v) => { const a = u - p.at[0], b = v - p.at[1]; return a >= 0 && b >= 0 && a < p.w && b < p.h ? p.data[b * p.w + a] : at(m, u, v); }, still = [], live = [], step = 1 / z;
  const edge = (u, v) => { if (u < p.at[0] + 1 || v < p.at[1] + 1 || u > p.at[0] + p.w - 1 || v > p.at[1] + p.h - 1) { if (u < p.at[0] - 1 || v < p.at[1] - 1 || u > p.at[0] + p.w + 1 || v > p.at[1] + p.h + 1) return true; } const [a, b, k] = z > 1 ? [Math.floor(u - 0.5), Math.floor(v - 0.5), 1] : [Math.floor(u) - 1, Math.floor(v) - 1, 2]; let on = false, off = false; for (let j = b; j <= b + k; j++) for (let i = a; i <= a + k; i++) if (val(i, j) > 127) on = true; else off = true; return on && off; };
  const run = (into, count, get) => { let one = null, lx = 1e9, ly = 1e9; for (let k = 0; k < count; k++) { const [u, v] = get(k); if (k && k < count - 1 && Math.hypot(u - lx, v - ly) < step) continue; lx = u; ly = v; if (edge(u, v)) { if (!one) into.push((one = [])); one.push([u, v]); } else one = null; } };
  run(live, r.mx.length, (k) => [r.mx[k], r.my[k]]); run(still, n - (r.b - r.a) + 1, (k) => { const j = (r.b + k) % n; return [x[j], y[j]]; });
  for (const q of lines(m)) if (q !== s.line) run(still, (q.length >> 1) + 1, (k) => { const j = (k * 2) % q.length; return [q[j], q[j + 1]]; }); return { still, live };
}
/** 压暗用的：眼前这一屏（box，图上的点）里选中的是哪儿，粗一点描一圈。 */
export function shade(m, p, box, z) {
  const S = Math.max(1, Math.floor(0.8 / z)), x0 = Math.floor(box[0]), y0 = Math.floor(box[1]), W = Math.ceil((box[2] - x0) / S) + 2, H = Math.ceil((box[3] - y0) / S) + 2, g = new Uint8Array(W * H), h = S >> 1;
  for (const q of p ? [m, p] : [m]) { const a = Math.max(1, Math.ceil((q.at[0] - x0 - h) / S) + 1), c = Math.min(W - 2, Math.floor((q.at[0] + q.w - 1 - x0 - h) / S) + 1); for (let v = Math.max(1, Math.ceil((q.at[1] - y0 - h) / S) + 1), e = Math.min(H - 2, Math.floor((q.at[1] + q.h - 1 - y0 - h) / S) + 1); v <= e; v++) { const o = ((v - 1) * S + h + y0 - q.at[1]) * q.w - q.at[0] + x0 + h; for (let u = a; u <= c; u++) g[v * W + u] = q.data[o + (u - 1) * S]; } }
  return walk(g, W, H).map((l) => { const out = []; for (let i = 0; i < l.length; i += 2) out.push([(l[i] - 1) * S + h + x0 + 0.5, (l[i + 1] - 1) * S + h + y0 + 0.5]); return out; });
}

// ---- 告诉人「边能拖」的短条 ----
/** 沿线隔一段放一条（长 26 点），挪到附近最平的地方；照片边上的那段尽量不放。回答 [{ at, dir }]，dir 顺着线。 */
export function bars(m, z, W, H) {
  const out = [], all = lines(m); all.forEach((q, k) => {
    const n = q.length >> 1; let T = 0; const s = new Float64Array(n + 1); for (let i = 0; i < n; i++) { const j = (i + 1) % n; s[i + 1] = T += Math.hypot(q[j * 2] - q[i * 2], q[j * 2 + 1] - q[i * 2 + 1]); } if (T * z < (k ? 200 : 60)) return;
    const many = clamp(Math.round((T * z) / 260), k ? 2 : 4, 60), half = Math.min(13, (T * z) / many / 4) / z, find = (d) => { d = ((d % T) + T) % T; let a = 0, b = n; while (b - a > 1) { const c = (a + b) >> 1; if (s[c] <= d) a = c; else b = c; } return a; }, spot = (d) => { const i = find(d), j = (i + 1) % n, t = (((d % T) + T) % T - s[i]) / (s[i + 1] - s[i] || 1); return [q[i * 2] + (q[j * 2] - q[i * 2]) * t, q[i * 2 + 1] + (q[j * 2 + 1] - q[i * 2 + 1]) * t]; };
    for (let c = 0; c < many; c++) { let best = null; for (let e = -10; e <= 10; e++) { const d = ((c + 0.5 + e * 0.04) * T) / many, a = spot(d - half), b = spot(d + half), len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]; let off = 0, sum = 0; for (let t = -6; t <= 6; t++) { const p = spot(d + (half * t) / 4), v = (p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]; off = Math.max(off, Math.abs(v)); if (Math.abs(t) <= 4) sum += v / 9; } const mid = [(a[0] + b[0]) / 2 + sum * u[1], (a[1] + b[1]) / 2 - sum * u[0]], rim = mid[0] < 2 || mid[1] < 2 || mid[0] > W - 2 || mid[1] > H - 2, bad = off * z * 2 + Math.abs(e) * 0.2 + (rim ? 6 : 0); if (!best || bad < best.bad) best = { bad, at: mid, dir: u, half }; } if (best.bad < 13) out.push(best); }
  }); return out;
}
