// 同上：蒙版的加减、大小、清碎点。只把涂实一圈点换成引产品自己的那个，去掉没用到的。不改。
import * as C from '../../../plugin/lib/image/core.mjs';
// 圈出来的一块：点的、框的、绕的都先变成同一种东西——一张灰度蒙版 { at, w, h, data }（0–255，外面是 0，坐标是画布的）。
// 大一圈、小一圈、加一块、减一块都在它上面做，做完还是它。羽化、反过来不动它，画的时候现算。

export const EMPTY = { at: [0, 0], w: 0, h: 0, data: new Uint8Array(0) };
const at = (m, x, y) => { const u = x - m.at[0], v = y - m.at[1]; return u < 0 || v < 0 || u >= m.w || v >= m.h ? 0 : m.data[v * m.w + u]; };
export const holds = (m, p) => at(m, Math.floor(p[0]), Math.floor(p[1])) > 127;
/** 收紧到有东西的那一圈。 */
export function trim(m) { let a = m.w, b = m.h, c = 0, d = 0; for (let y = 0, i = 0; y < m.h; y++) for (let x = 0; x < m.w; x++, i++) if (m.data[i]) { if (x < a) a = x; if (x >= c) c = x + 1; if (y < b) b = y; if (y >= d) d = y + 1; } if (c <= a) return EMPTY; if (!a && !b && c === m.w && d === m.h) return m; const w = c - a, h = d - b, data = new Uint8Array(w * h); for (let y = 0; y < h; y++) data.set(m.data.subarray((y + b) * m.w + a, (y + b) * m.w + c), y * w); return { at: [m.at[0] + a, m.at[1] + b], w, h, data }; }
export const fromPoly = (pts, W, H) => { const m = C.polygon(pts, 0, W, H); return trim({ at: m.at, w: m.w, h: m.h, data: m.px }); };
/** 一共多大，照点数。 */
export const sizeOf = (m) => { let n = 0; for (let i = 0; i < m.data.length; i++) n += m.data[i]; return n / 255; };
const span = (a, b) => { if (!a.w) return [b.at[0], b.at[1], b.at[0] + b.w, b.at[1] + b.h]; if (!b.w) return [a.at[0], a.at[1], a.at[0] + a.w, a.at[1] + a.h]; return [Math.min(a.at[0], b.at[0]), Math.min(a.at[1], b.at[1]), Math.max(a.at[0] + a.w, b.at[0] + b.w), Math.max(a.at[1] + a.h, b.at[1] + b.h)]; };
const lay = (m, [x0, y0, x1, y1], fill = 0) => { const w = x1 - x0, h = y1 - y0, data = new Uint8Array(w * h); if (fill) data.fill(fill); for (let y = 0; y < m.h; y++) { const Y = y + m.at[1] - y0; if (Y < 0 || Y >= h) continue; const s = Math.max(0, x0 - m.at[0]), e = Math.min(m.w, x1 - m.at[0]); if (e > s) data.set(m.data.subarray(y * m.w + s, y * m.w + e), Y * w + s + m.at[0] - x0); } return { at: [x0, y0], w, h, data }; };
export function join(a, b) { const r = lay(a, span(a, b)); for (let y = 0, i = 0; y < r.h; y++) for (let x = 0; x < r.w; x++, i++) { const v = at(b, x + r.at[0], y + r.at[1]); if (v > r.data[i]) r.data[i] = v; } return r; }
export function minus(a, b) { const r = { ...a, data: a.data.slice() }; for (let y = 0, i = 0; y < r.h; y++) for (let x = 0; x < r.w; x++, i++) { const v = 255 - at(b, x + r.at[0], y + r.at[1]); if (v < r.data[i]) r.data[i] = v; } return trim(r); }
export const flip = (m, W, H) => { const r = lay(m, [0, 0, W, H]); for (let i = 0; i < r.data.length; i++) r.data[i] = 255 - r.data[i]; return trim(r); };
/** 两块重合多少（交比并）。 */
export function alike(a, b) { let both = 0; for (let y = 0, i = 0; y < a.h; y++) for (let x = 0; x < a.w; x++, i++) both += Math.min(a.data[i], at(b, x + a.at[0], y + a.at[1])); both /= 255; return both / Math.max(1, sizeOf(a) + sizeOf(b) - both); }
export const inside = (a, b) => { let both = 0; for (let y = 0, i = 0; y < a.h; y++) for (let x = 0; x < a.w; x++, i++) both += Math.min(a.data[i], at(b, x + a.at[0], y + a.at[1])); return both / 255 / Math.max(1, sizeOf(a)); };

/** 每一点离选中的（on）有多远，平方。两趟一维的，准的。 */
function far(on, w, h) {
  const INF = 1e12, f = new Float64Array(w * h), n = Math.max(w, h), v = new Int32Array(n), z = new Float64Array(n + 1), row = new Float64Array(n), out = new Float64Array(n); for (let i = 0; i < f.length; i++) f[i] = on[i] ? 0 : INF;
  const pass = (len) => { let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF; for (let q = 1; q < len; q++) { let s; do { const r = v[k]; s = (row[q] + q * q - (row[r] + r * r)) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = INF; } k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) ** 2 + row[v[k]]; } };
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) row[y] = f[y * w + x]; pass(h); for (let y = 0; y < h; y++) f[y * w + x] = out[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) row[x] = f[y * w + x]; pass(w); for (let x = 0; x < w; x++) f[y * w + x] = out[x]; } return f;
}
/** 边往外推 r 个点；负的往里收。贴着画边的那一侧往里收时不动。 */
export function grow(m, r, W, H) {
  if (!r || !m.w) return m; const g = Math.ceil(Math.abs(r)) + 1, box = r > 0 ? [Math.max(0, m.at[0] - g), Math.max(0, m.at[1] - g), Math.min(W, m.at[0] + m.w + g), Math.min(H, m.at[1] + m.h + g)] : [Math.max(0, m.at[0] - 1), Math.max(0, m.at[1] - 1), Math.min(W, m.at[0] + m.w + 1), Math.min(H, m.at[1] + m.h + 1)], q = lay(m, box), on = new Uint8Array(q.data.length);
  for (let i = 0; i < on.length; i++) on[i] = r > 0 ? (q.data[i] > 127 ? 1 : 0) : (q.data[i] > 127 ? 0 : 1); const d = far(on, q.w, q.h), k = Math.abs(r); for (let i = 0; i < on.length; i++) { const v = Math.max(0, Math.min(1, k + 0.5 - Math.sqrt(d[i]))); q.data[i] = Math.round((r > 0 ? v : 1 - v) * 255); } return trim(q);
}
/** 换一张画布（四角拉正前后）：from 把新画布上的点换回这一份的。 */
export function warp(m, W, H, from) { const data = new Uint8Array(W * H); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { const [u, v] = from([x + 0.5, y + 0.5]), a = u - 0.5, b = v - 0.5, x0 = Math.floor(a), y0 = Math.floor(b), s = a - x0, t = b - y0; data[i] = Math.round((at(m, x0, y0) * (1 - s) + at(m, x0 + 1, y0) * s) * (1 - t) + (at(m, x0, y0 + 1) * (1 - s) + at(m, x0 + 1, y0 + 1) * s) * t); } return trim({ at: [0, 0], w: W, h: H, data }); }
/** 交给合成的那一份：羽化过、反过来过。 */
export function dress(m, f, invert, W, H) { const g = f ? Math.ceil(f * 2.2) + 2 : 0; let r = m.w ? lay(m, [Math.max(0, m.at[0] - g), Math.max(0, m.at[1] - g), Math.min(W, m.at[0] + m.w + g), Math.min(H, m.at[1] + m.h + g)]) : { at: [0, 0], w: 1, h: 1, data: new Uint8Array(1) }; if (f) r = { ...r, data: C.blur(r.data, r.w, r.h, Math.round(f)) }; if (!invert) return r; const all = lay(r, [0, 0, W, H]); for (let i = 0; i < all.data.length; i++) all.data[i] = 255 - all.data[i]; return all; }

// ---- 描边：照一半一半的地方走一圈，一圈一条线 ----
export function loops(m) {
  if (!m.w) return []; const S = Math.max(m.w, m.h) > 500 ? 2 : 1, W = Math.ceil(m.w / S) + 2, H = Math.ceil(m.h / S) + 2, g = new Float32Array(W * H), T = 127.5; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) g[y * W + x] = m.data[Math.min(m.h - 1, (y - 1) * S) * m.w + Math.min(m.w - 1, (x - 1) * S)];
  // 格子的横边编号 y*W+x，竖边再加 W*H；有向：选中的在左手边，每条边正好一进一出。
  const N = W * H, next = new Int32Array(N * 2).fill(-1), link = (a, b) => { next[a] = b; };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { const i = y * W + x, a = g[i] > T, b = g[i + 1] > T, c = g[i + W + 1] > T, d = g[i + W] > T, k = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0); if (k === 0 || k === 15) continue; const t = i, r = N + i + 1, o = i + W, l = N + i;
    if (k === 1) link(t, l); else if (k === 2) link(r, t); else if (k === 3) link(r, l); else if (k === 4) link(o, r); else if (k === 5) { link(t, l); link(o, r); } else if (k === 6) link(o, t); else if (k === 7) link(o, l); else if (k === 8) link(l, o); else if (k === 9) link(t, o); else if (k === 10) { link(r, t); link(l, o); } else if (k === 11) link(r, o); else if (k === 12) link(l, r); else if (k === 13) link(t, r); else link(l, t); }
  const spot = (e) => { const v = e >= N, i = v ? e - N : e, j = v ? i + W : i + 1, s = (T - g[i]) / (g[j] - g[i]), x = i % W, y = (i / W) | 0; return [m.at[0] + ((v ? x : x + s) - 1) * S + 0.5, m.at[1] + ((v ? y + s : y) - 1) * S + 0.5]; }, all = [];
  for (let e = 0; e < next.length; e++) { if (next[e] < 0) continue; const p = []; let q = e; while (next[q] >= 0) { p.push(spot(q)); const n = next[q]; next[q] = -1; q = n; } if (p.length > 3) all.push(thin(p, 0.7)); } return all.sort((a, b) => b.length - a.length);
}
function thin(p, eps) { if (p.length < 6) return p; const keep = new Uint8Array(p.length), half = p.length >> 1, st = [[0, half], [half, p.length - 1]]; keep[0] = keep[half] = keep[p.length - 1] = 1; while (st.length) { const [a, b] = st.pop(), [x0, y0] = p[a], dx = p[b][0] - x0, dy = p[b][1] - y0, n = Math.hypot(dx, dy) || 1e-9; let most = eps, at2 = -1; for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i][0] - x0) * dy - (p[i][1] - y0) * dx) / n; if (d > most) { most = d; at2 = i; } } if (at2 > 0) { keep[at2] = 1; st.push([a, at2], [at2, b]); } } return p.filter((_, i) => keep[i]); }
export const boxOf = (m) => [m.at[0], m.at[1], m.at[0] + m.w, m.at[1] + m.h];
// ---- 清小碎点：模型刚给出来的蒙版，把零星的小岛去掉、小洞填上。人动过以后不许再过这一遍。
/** 小到整张图的万分之三、又不到最大那一块的百分之一，才算碎点。大的洞（项圈）、分开的几块（几只脚）都留着。 */
export const SPECK = { photo: 0.0003, main: 0.01 };
export function tidy(m, W, H, seen) {
  if (!m.w) return m; const w = m.w + 2, h = m.h + 2, n = w * h, d = new Uint8Array(n); for (let y = 0; y < m.h; y++) d.set(m.data.subarray(y * m.w, (y + 1) * m.w), (y + 1) * w + 1); // 四周垫一圈空的
  // 一行一行切成段：每行从「没选中」起，选中、没选中轮着来。上下两行碰着的同类段并成一块；选中的斜着碰也算，没选中的不算
  let cap = 1 << 14, from = new Int32Array(cap), top = new Int32Array(cap), c = 0; const row = new Int32Array(h + 1); for (let y = 0, p = 0; y < h; y++) { row[y] = c; let was = 2; for (const end = p + w; p < end; p++) { const on = d[p] >> 7; if (on !== was) { if (c === cap) { cap *= 2; const a = new Int32Array(cap), b = new Int32Array(cap); a.set(from); b.set(top); from = a; top = b; } from[c] = p; top[c] = c; c++; was = on; } } } row[h] = c;
  const at0 = (k) => { while (top[k] !== k) k = top[k] = top[top[k]]; return k; }, on = (k) => d[from[k]] >> 7, last = (k) => (k + 1 < c ? from[k + 1] : n) - 1;
  for (let y = 1; y < h; y++) for (let k = row[y], q = row[y - 1]; k < row[y + 1]; k++) { const s = from[k] - w, e = last(k) - w, v = on(k); while (q > row[y - 1] && last(q - 1) >= s - 1) q--; while (q < row[y] && last(q) < s - v) q++; for (let j = q; j < row[y] && from[j] <= e + v; j++) if (on(j) === v) { const a = at0(j), b = at0(k); if (a < b) top[b] = a; else top[a] = b; } }
  const all = new Map(), out = at0(0); for (let k = 0; k < c; k++) { const r = at0(k); let one = all.get(r); if (!one) all.set(r, (one = { on: on(r) === 1, first: r, out: r === out, n: 0, box: [w, h, 0, 0] })); const y = (from[k] / w) | 0, x = from[k] - y * w, z = last(k) - y * w; one.n += z - x + 1; if (x < one.box[0]) one.box[0] = x; if (z > one.box[2]) one.box[2] = z; if (y < one.box[1]) one.box[1] = y; if (y > one.box[3]) one.box[3] = y; }
  let main = 0; for (const o of all.values()) if (o.on && o.n > main) main = o.n; const least = Math.min(W * H * SPECK.photo, main * SPECK.main), gone = new Set(); for (const o of all.values()) if (!o.out && o.n < least) gone.add(o);
  if (seen) { const parts = [...all.values()], id = new Int32Array(n), num = new Map(parts.map((o, i) => [o.first, i + 1])); for (let k = 0; k < c; k++) id.fill(num.get(at0(k)), from[k], last(k) + 1); seen(parts, [...gone], id, w, least); } if (!gone.size) return m;
  // 小洞里还套着小岛：跟着外头那一块走，不然填完又剩一个更小的。外头那一块＝它最上一行最左那一段左边挨着的
  const ends = (o) => (gone.has(o) ? ends(all.get(at0(o.first - 1))) : o.on), turn = new Set([...gone].filter((o) => ends(o) !== o.on)); for (let k = 0; k < c; k++) { const o = all.get(at0(k)); if (turn.has(o)) d.fill(o.on ? 0 : 255, from[k], last(k) + 1); }
  // 连它外头那一点过渡一起抹平；挨着留下那些的过渡不碰
  for (const o of turn) for (let y = Math.max(1, o.box[1] - 2); y <= Math.min(h - 2, o.box[3] + 2); y++) for (let x = Math.max(1, o.box[0] - 2); x <= Math.min(w - 2, o.box[2] + 2); x++) { const p = y * w + x; if (o.on ? d[p] > 127 || !d[p] : d[p] <= 127 || d[p] === 255) continue; let by = false; for (let v = -w; v <= w && !by; v += w) for (let u = -1; u <= 1 && !by; u++) by = d[p + v + u] > 127 === o.on; if (!by) d[p] = o.on ? 0 : 255; }
  const data = new Uint8Array(m.w * m.h); for (let y = 0; y < m.h; y++) data.set(d.subarray((y + 1) * w + 1, (y + 1) * w + 1 + m.w), y * m.w); return trim({ ...m, data });
}
