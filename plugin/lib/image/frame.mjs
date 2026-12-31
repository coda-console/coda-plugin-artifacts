// 裁剪的几何：原图上的一点画在哪、成品多大。只有这里算，页面、后台、面板算法、给助手的回答用同一份；纯函数，不碰像素。
//
// 两套坐标。「原图」：转正以后的画布，文档里记的、和助手之间说的都是它。「平面」：框加上四边，再翻、转以后眼前的样子；成品只是平面缩放，不另算一套。
// 都是连续的数，整数落在点和点的缝上：第 0 个点占 0～1，它的正中是 0.5。
//
// 九个数按行排：[x, y] 到 [(a*x + b*y + c) / k, (d*x + e*y + f) / k]，k = g*x + h*y + i。
// 正负定死了：k 大于 0 的才是照片正着的这一面；四角拉正的图上 k 到 0 是消失线，再过去是翻到背后的，一律当换不过去。
// 照 `back` 取样的也要守这一条：k 不大于 0 的点是空的，哪怕除出来落在照片里。
//
// 不用 Math.sin 这类：各家引擎末一位不一样，页面和后台就对不上了。
import { aim, apply, inverse, pointsFor, sideOf } from './doc.mjs';

const POINTS = 50e6; // 成品最多多少个点
const TIMES = 4; // 最多放大几倍

// ---- 送进面板算法的 Worker 的几个 ----
// 照源码送：只能用彼此和内置的东西，常数写在函数里面。名单是下面的 KIT。

/** 顺时针 `degrees` 度的 [cos, sin]，±45 度以内。 */
function turnBy(degrees) {
  const a = (degrees * 3.141592653589793) / 180;
  let cos = 1, sin = a, c = 1, s = a;
  for (let k = 1; k < 12; k++) {
    c *= (-a * a) / ((2 * k - 1) * 2 * k);
    s *= (-a * a) / (2 * k * (2 * k + 1));
    cos += c;
    sin += s;
  }
  return [cos, sin];
}

/** 先 `n` 后 `m`。 */
function times(m, n) {
  return m.map((_, at) => {
    const row = at - (at % 3), col = at % 3;
    return m[row] * n[col] + m[row + 1] * n[col + 3] + m[row + 2] * n[col + 6];
  });
}

/** 一点照九个数换过去；消失线那一头的、除出来没有边的回 null。 */
function through([a, b, c, d, e, f, g, h, i], [x, y]) {
  const k = g * x + h * y + i;
  if (!(k > 0)) return null;
  const at = [(a * x + b * y + c) / k, (d * x + e * y + f) / k];
  return at.every(Number.isFinite) ? at : null;
}

/**
 * 四角拉正：原图上四个点（左上起顺时针）围着的那块摊正了多大，两边怎么换。{ w, h, map, back }。
 * 面积和四个点围着的一样，不凭空变大变小；宽比高照镜头算：照片没被裁过时镜头正对着照片正中，四个点就够算出来（Zhang、He 2007，拍白板那篇）。
 */
function flatOf(canvas, quad) {
  const far = (p, q) => Math.sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]));
  const across = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ratio = () => {
    const [a, b, c, d] = quad.map(([x, y]) => [x - canvas.w / 2, y - canvas.h / 2, 1]);
    const plain = (far(quad[0], quad[1]) + far(quad[3], quad[2])) / (far(quad[0], quad[3]) + far(quad[1], quad[2]));
    const p = dot(across(a, c), d) / dot(across(b, c), d), q = dot(across(a, c), b) / dot(across(d, c), b);
    const right = b.map((v, i) => p * v - a[i]), down = d.map((v, i) => q * v - a[i]);
    // 只往一个方向斜的（最常见），从四个点看不出镜头多长，照手机常见的那一颗算（约合 28mm）。算出来离谱的也是。
    const long = Math.max(canvas.w, canvas.h), seen = -(right[0] * down[0] + right[1] * down[1]) / (right[2] * down[2]);
    const unclear = Math.abs(right[2]) < 0.04 || Math.abs(down[2]) < 0.04 || !(seen > long * long * 0.1225) || seen > long * long * 16;
    const f = unclear ? long * long * 0.6084 : seen, size = ([x, y, z]) => (x * x + y * y) / f + z * z;
    const r = Math.sqrt(size(right) / size(down));
    return r > plain * 0.5 && r < plain * 2 ? r : plain; // 还是离谱就用对边的平均
  };
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad, r = ratio();
  const area = Math.abs((x2 - x0) * (y3 - y1) - (x3 - x1) * (y2 - y0)) / 2;
  const w = Math.max(8, Math.round(Math.sqrt(area * r))), h = Math.max(8, Math.round(Math.sqrt(area / r)));
  // 边长 1 的方块 → 四个点，再除以宽高。
  const ax = x1 - x2, bx = x3 - x2, sx = x0 - x1 + x2 - x3, ay = y1 - y2, by = y3 - y2, sy = y0 - y1 + y2 - y3, under = ax * by - bx * ay;
  const g = (sx * by - bx * sy) / under, k = (ax * sy - sx * ay) / under;
  const [A, B, C, D, E, F, G, H] = [(x1 - x0 + g * x1) / w, (x3 - x0 + k * x3) / h, x0, (y1 - y0 + g * y1) / w, (y3 - y0 + k * y3) / h, y0, g / w, k / h];
  const all = A * (E - F * H) - B * (D - F * G) + C * (D * H - E * G);
  const map = [E - F * H, C * H - B, B * F - C * E, F * G - D, A - C * G, C * D - A * F, D * H - E * G, B * G - A * H, A * E - B * D].map((v) => v / all);
  return { w, h, map, back: [A, B, C, D, E, F, G, H, 1] };
}

/**
 * 什么画在哪，只靠画布和 `frame` 两份；`frame` 可以没有。
 * - `w` `h`：平面多大。只是坐标，哪一步都不照它开画布。
 * - `map` `back`：九个数，原图 → 平面，和它的反。没歪、没拉正的都是整数。
 * - `shot`：[x, y, w, h]，平面上四边以内那一块，照片只画在这里面。
 * - `key`：照片怎么取样，由 box 和 pose 定的一串字；照片一个点都没动过是 null。四边怎么改它都不变，所以取照片用
 *   `planeOf(canvas, { box, pose })` 的 `back`：带着四边算的那份末几位会差一点点。
 */
function planeOf(canvas, frame) {
  const { box, pose, pad } = frame ?? {}, [top, right, bottom, left] = pad ?? [0, 0, 0, 0];
  const [x, y] = box?.at ?? [0, 0], [bw, bh] = box?.size ?? [canvas.w, canvas.h], tilt = box?.tilt ?? 0, quad = box?.quad ?? null;
  const turn = pose?.turn ?? 0, mirror = pose?.mirror === true, still = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const flat = quad ? flatOf(canvas, quad) : { map: still, back: still };
  // 框绕自己的正中顺时针歪了，里面的东西就反着转回来；然后让出左边和上边。
  const [cos, sin] = turnBy(tilt), [cx, cy, ox, oy] = [x + bw / 2, y + bh / 2, left + bw / 2, top + bh / 2];
  const lay = [cos, sin, ox - cos * cx - sin * cy, -sin, cos, oy + sin * cx - cos * cy, 0, 0, 1];
  const lift = [cos, -sin, cx - cos * ox + sin * oy, sin, cos, cy - sin * ox - cos * oy, 0, 0, 1];
  // 先左右翻，再一次一次顺时针转 90 度。
  let [w, h] = [left + bw + right, top + bh + bottom], go = mirror ? [-1, 0, w, 0, 1, 0, 0, 0, 1] : still, undo = go;
  for (let i = 0; i < turn; i++) {
    go = times([0, -1, h, 1, 0, 0, 0, 0, 1], go);
    undo = times(undo, [0, 1, 0, -1, 0, h, 0, 0, 1]);
    [w, h] = [h, w];
  }
  const map = times(go, times(lay, flat.map)), back = times(times(flat.back, lift), undo);
  const [p, q] = [through(go, [left, top]), through(go, [left + bw, top + bh])];
  const shot = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])];
  const same = shot[2] === canvas.w && shot[3] === canvas.h && [1, 0, shot[0], 0, 1, shot[1], 0, 0, 1].every((v, i) => map[i] === v);
  return { w, h, map, back, shot, key: same ? null : JSON.stringify([x, y, bw, bh, tilt, quad, turn, mirror]) };
}

/** 原图上的一点画在平面的哪一处。不取整；在消失线那一头的回 null。 */
function toPlane(plane, point) {
  return through(plane.map, point);
}

/** 取整记下、再画出来，最多许差几个点：平面长边的二百分之一，至少 2。照死的数卡，远近差得多的大照片上会有一片放不下，其实看不出差。 */
function slackOf(plane) {
  return Math.max(2, plane.w / 200, plane.h / 200);
}

/**
 * 平面上的一点是原图的哪一处。不取整。记不下来的回 null：没有对应的点；超出 ±200,000；取整记下以后，再画出来差得超过 `slackOf`。
 * 拉正以后再加边，边上离照片远的那一段就是这样。
 */
function toPaper(plane, [x, y]) {
  const at = through(plane.back, [x, y]);
  if (!at || at.some((v) => Math.abs(v) > 200_000)) return null;
  const seen = through(plane.map, at.map(Math.round)), slack = slackOf(plane);
  return seen && Math.abs(seen[0] - x) <= slack && Math.abs(seen[1] - y) <= slack ? at : null;
}

/** 字、小图现在画在哪：`box` 是原图坐标的框 [x, y, w, h]（字是量出来的那个，n 为 1），回在平面上要挪多少，整数。照中心走，框照旧摆正、大小不变。 */
function offsetOnPlane(plane, [x, y, w, h]) {
  const at = through(plane.map, [x + w / 2, y + h / 2]);
  return at && [Math.round(at[0] - x - w / 2) + 0, Math.round(at[1] - y - h / 2) + 0]; // 加 0：-0 收成 0
}

/**
 * 反过来：要 `box` 的左上角画在平面的 `spot`，原图坐标里还得挪多少，整数。已经画在那儿的不挪；差半个点的地方，挑画出来最准的那一个。
 * 记不下来的回 null，和 `toPaper` 的三种一样；挪完整个框都得在 ±200,000 里。
 */
function offsetOnPaper(plane, [x, y, w, h], spot) {
  const missBy = (move) => {
    const on = offsetOnPlane(plane, [x + move[0], y + move[1], w, h]);
    return on ? [x + move[0] + on[0] - spot[0], y + move[1] + on[1] - spot[1]].map(Math.abs) : [Infinity, Infinity];
  };
  if (Math.max(...missBy([0, 0])) === 0) return [0, 0];
  const at = through(plane.back, [spot[0] + w / 2, spot[1] + h / 2]);
  if (!at) return null;
  const [dx, dy] = [at[0] - x - w / 2, at[1] - y - h / 2];
  let best = null, least = [Infinity, Infinity];
  for (const move of [[Math.floor(dx), Math.floor(dy)], [Math.ceil(dx), Math.floor(dy)], [Math.floor(dx), Math.ceil(dy)], [Math.ceil(dx), Math.ceil(dy)]]) {
    const off = missBy(move), gap = Math.max(...off) - Math.max(...least);
    if (gap < 0 || (gap === 0 && off[0] + off[1] < least[0] + least[1])) [best, least] = [move, off];
  }
  if (!best || Math.max(...least) > slackOf(plane)) return null;
  const [mx, my] = best;
  return [x + mx, x + mx + w, y + my, y + my + h].some((v) => Math.abs(v) > 200_000) ? null : [mx + 0, my + 0];
}

/** 一圈点只留 `side(点)` 不小于 0 的那半边；`side` 要是一次的式子。 */
function cut(points, side) {
  return points.flatMap((p, i) => {
    const q = points[(i + 1) % points.length], [a, b] = [side(p), side(q)];
    const cross = (a >= 0) !== (b >= 0) ? [[0, 1].map((k) => (a * q[k] - b * p[k]) / (a - b))] : []; // 这样写，整数的点切出来一点不差
    return a >= 0 ? [p, ...cross] : cross;
  });
}

/** 圈的一块跟着谁走：`about` 只有一样、又是字或小图的，回那一层的编号，圈跟着它平移；别的回 null，跟着照片走。只有这里分。 */
function riderOf(documents, about) {
  const only = about.length === 1 ? about[0].layer : null, kind = only === null ? undefined : documents.get(`layers/${only}`)?.kind;
  return kind === 'text' || kind === 'picture' ? only : null;
}

/**
 * 圈换到平面上：{ points, grow }，`grow` 是羽化要乘的倍数。`about` 是圈着谁的那份名单，批注的圈给 []。`points` 是照 `aim` 跟好了的（原图坐标），停用了的别来问。
 * 跟着字、小图走的（riderOf），跟着那一层平移，形状不变：`boxOf(编号)` 回它在原图上的框。别的照照片逐点换，羽化照圈中心那一处放大了多少。
 * 整圈都在消失线那一头的、那一层画不出来的回 null。
 */
function ringOnPlane(documents, plane, about, points, boxOf) {
  const rider = riderOf(documents, about);
  if (rider !== null) {
    const box = boxOf(rider), by = box && offsetOnPlane(plane, box);
    return by ? { points: points.map(([x, y]) => [x + by[0], y + by[1]]), grow: 1 } : null;
  }
  // 先在原图上切掉消失线那一头的，不切会翻到背后去。切在平面最远的角再往外一倍的地方：切出来的那条边画不到平面上。
  const [g, h, i] = plane.back.slice(6), [G, H, I] = plane.map.slice(6), { w, h: tall } = plane;
  const farthest = Math.max(i, g * w + i, h * tall + i, g * w + h * tall + i);
  if (!(farthest > 0)) return null;
  const near = cut(points, ([x, y]) => G * x + H * y + I - 1 / (2 * farthest));
  if (near.length < 3) return null;
  const middle = [0, 1].map((k) => (Math.min(...near.map((p) => p[k])) + Math.max(...near.map((p) => p[k]))) / 2);
  const under = G * middle[0] + H * middle[1] + I, [a, b, c, d, e, f] = plane.map;
  const all = Math.abs(a * (e * I - f * H) - b * (d * I - f * G) + c * (d * H - e * G));
  return { points: near.map((point) => through(plane.map, point)), grow: Math.round(Math.sqrt(all / (under * under * under)) * 1e6) / 1e6 };
}

/** 照片画在平面的哪一块：一圈点，凸的，消失线那一头的已经切掉；整张都在那一头的回 []。伸出平面的不切。 */
function outlineOf(canvas, plane) {
  return ringOnPlane(null, plane, [], [[0, 0], [canvas.w, 0], [canvas.w, canvas.h], [0, canvas.h]])?.points ?? [];
}

/** 平面上的一圈点只留在照片上的：换回去落在原图里。凹的圈切完会有贴着边来回的一段，填出来不差。 */
function onPhoto(canvas, plane, points) {
  const [a, b, c, d, e, f, g, k, i] = plane.back;
  const X = ([x, y]) => a * x + b * y + c, Y = ([x, y]) => d * x + e * y + f, K = ([x, y]) => g * x + k * y + i; // 原图上是 X / K、Y / K；下面四条都不小于 0，K 就不会是负的
  return [X, (p) => canvas.w * K(p) - X(p), Y, (p) => canvas.h * K(p) - Y(p)].reduce(cut, points);
}

/** 照片露着的那一块：平面上的一圈点，凸的。加的边、框伸到照片外面和歪着露出来的空处都不算；占满了的就是 `shot` 的四个角，一点不差。一点都没露的回 []。 */
function visibleOf(canvas, plane) {
  const [x, y, w, h] = plane.shot;
  return onPhoto(canvas, plane, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
}

/** 照片那一圈的几条边，在框自己的平面上（框是 0～宽、0～高）：[a, b, c]，a*x + b*y + c 不小于 0 的在照片这一侧。 */
function edgesOf(canvas, box) {
  const ring = outlineOf(canvas, planeOf(canvas, { box }));
  return ring.map(([x, y], i) => {
    const [p, q] = ring[(i + 1) % ring.length];
    return [y - q, p - x, x * (q - y) - y * (p - x)];
  });
}

/** 框里露着多少照片，照平面上的大小量，不取整。拉没拉正都是这一条；四个角外面、照片里面的也算露着。 */
function overlapOf(canvas, box) {
  const ring = visibleOf(canvas, planeOf(canvas, { box }));
  return Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - y * ring[(i + 1) % ring.length][0], 0)) / 2;
}

/** 框里露着的照片够不够：至少 64 个点，8 × 8 那么大。最小的框是 16 × 16，歪着、伸出去一半都还够。一份裁剪收不收，问的是 frameProblem。 */
function enough(canvas, box) {
  return overlapOf(canvas, box) >= 64;
}

/** 框里有几成没有照片，0～1。空着的加起来还不到最长那条边一个点宽的，算 0。 */
function bareOf(canvas, box) {
  const [w, h] = box.size, bare = w * h - overlapOf(canvas, box);
  return bare < Math.max(w, h) ? 0 : bare / (w * h);
}

/**
 * 框往里收到一点不露空：正中不动，长宽比不变，两边各让出一样多的整数个点。本来就不露的（`bareOf` 是 0）原样回。
 * 正中不在照片上、收完有一边不足 16 的回 null。照片那一圈是凸的，所以正中到每条边还剩多少、框往那边伸多少，一除就是能放到几成。
 */
function insideOf(canvas, box) {
  if (bareOf(canvas, box) === 0) return box;
  const [w, h] = box.size, edges = edgesOf(canvas, box);
  if (edges.length === 0) return null;
  const most = Math.min(...edges.map(([a, b, c]) => {
    const reach = (Math.abs(a) * w + Math.abs(b) * h) / 2;
    return reach > 0 ? ((a * w + b * h) / 2 + c) / reach : 1;
  }));
  const [dx, dy] = [w, h].map((long) => Math.ceil((long * (1 - most)) / 2 - 1e-6)); // 减一点：正好是整数的，别被除法的零头多收一个
  const size = [w - 2 * dx, h - 2 * dy];
  return Math.min(...size) < 16 ? null : { ...box, at: [box.at[0] + dx, box.at[1] + dy], size };
}

/**
 * `frame` 的框换成 `tilt` 度，回那个框；没有框的当整张。原来没露空的，换完收到还是不露空，收不成回 null。
 * 原来就伸出照片的、四边加过边的，空着的是人自己要的：只换角度，露出来的角归底色。拖着尺子时每次都从按下那一刻的框算。
 */
function tilted(canvas, frame, tilt) {
  const from = frame?.box ?? { at: [0, 0], size: [canvas.w, canvas.h], tilt: 0 }, to = { ...from, tilt }, edged = frame?.pad?.some((v) => v > 0) ?? false;
  return !edged && bareOf(canvas, from) === 0 ? insideOf(canvas, to) : to;
}

/**
 * 写进来的框补全：只写了 `quad` 的，是拉正以后整张。助手的写、面板的 `kit.frame` 都只问这里；存进文档的总是写全的。
 * `quad` 另带了一两样的不猜，没写的那几样写成 null：并到原来的框上也不会借用拉正以前的 `at`、`size`，收的时候那一句会说清楚。四个点不成样子的原样回。
 */
function spelled(canvas, box) {
  const { quad, ...rest } = box ?? {}, keys = ['at', 'size', 'tilt'], given = keys.filter((key) => (rest[key] ?? null) !== null);
  if (!Array.isArray(quad) || given.length === 3) return box;
  if (given.length > 0) return { ...Object.fromEntries(keys.map((key) => [key, null])), ...box };
  if (quad.length !== 4 || !quad.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isInteger))) return box;
  const { w, h } = flatOf(canvas, quad);
  return Number.isFinite(w) && Number.isFinite(h) ? { ...box, at: [0, 0], size: [w, h], tilt: 0 } : box;
}

/** 面板算法的 Worker 要带上的（imageKit.uses），一个都不能少。 */
export const KIT = Object.freeze({ turnBy, times, through, flatOf, planeOf, toPlane, slackOf, toPaper, offsetOnPlane, offsetOnPaper, cut, ringOnPlane, riderOf, outlineOf, onPhoto, visibleOf, edgesOf, overlapOf, enough, bareOf, insideOf, tilted, spelled });
export { bareOf, enough, flatOf, insideOf, offsetOnPaper, offsetOnPlane, outlineOf, overlapOf, planeOf, ringOnPlane, spelled, through, tilted, toPaper, toPlane, visibleOf };

// ---- 别的 ----

/**
 * `layer` 圈的那一块现在在哪、跟着谁：「圈的那一刻的坐标」（文档里记的点、框）和平面之间怎么换。合成、回执、页面都只问这里。
 * `plane`：没裁过的可以给 null，平面就是原图。`boxOf(编号)`：字、小图在原图上的框，还不知道的回 null。
 * - `ok`、`why`：圈着的停用了没有，为什么（doc.mjs 的 aim）。停用了的照样换得过去，照圈的那一刻、当它圈着照片：页面还要把那一圈画出来。
 * - `map`：圈的那一刻 → 现在的原图，六个数。`rider`：跟着哪一层走，跟着照片的是 null。
 * - `by`：裁过的、跟着一层走的，那一层在平面上挪了多少，算不出来是 null；别的都是 null。area.mjs 的 gridMap 要它。
 * - `to(点)`、`from(点)`：去和回，都不取整；换不过去是 null。
 * - `ring(一圈点)`：整圈换到平面上，{ points, grow }，`grow` 是羽化要乘的倍数；换不过去是 null。一圈的不要一点一点地换，跨过消失线的要先切。
 */
export function followed(documents, plane, layer, boxOf) {
  const { ok, map = [1, 0, 0, 1, 0, 0], why } = aim(documents, layer), about = ok ? layer.area.about : [], rider = riderOf(documents, about);
  const moved = () => {
    const box = plane ? boxOf(rider) : null;
    return plane ? box && offsetOnPlane(plane, box) : [0, 0];
  };
  const by = ([x, y], move, way) => move && [x + way * move[0], y + way * move[1]];
  return {
    ok, ...(ok ? {} : { why }), map, rider, by: plane && rider !== null ? moved() : null,
    to(point) {
      const at = apply(map, point);
      return rider !== null ? by(at, moved(), 1) : plane ? through(plane.map, at) : at;
    },
    from(point) {
      const at = rider !== null ? by(point, moved(), -1) : plane ? through(plane.back, point) : point;
      return at && apply(inverse(map), at);
    },
    ring(points) {
      const aimed = points.map((point) => apply(map, point));
      return plane ? ringOnPlane(documents, plane, about, aimed, boxOf) : { points: aimed, grow: 1 };
    },
  };
}

/**
 * 从 `before` 改成 `documents` 以后，裁剪的框收不收：里头得有照片（enough）。收的回 undefined，不收的回一句话，是哪一份由叫的人写。
 * 答案靠的那几个数都没变的不再问一遍：收下过的照样留着。落账、试跑面板、页面上拖着和预演，都只问这里。
 */
export function frameProblem(documents, before) {
  const on = (all) => { const { w, h } = all.get('canvas') ?? {}, { at, size, tilt, quad } = all.get('frame')?.box ?? {}; return JSON.stringify([w, h, at, size, tilt, quad]); };
  const box = documents.get('frame')?.box;
  if (!box || on(documents) === on(before) || enough(documents.get('canvas'), box)) return undefined;
  return `box 里几乎没有照片，至少要露着 8 × 8 那么大一块照片${box.quad ? '（写了 quad 的，at、size 说的是拉正以后那张图上的位置）' : ''}`;
}

/**
 * 平面，再加成品多大：
 * - `out`：{ w, h, held }，眼前的横竖。`held`：没照要的来，是哪一条收住的（'times' 'pixels' 'side' 'room'），照要的来了是 null。
 *   每边至少一个点：图很小、层占满内存、画布又极细长时，会比内存那一条多出一点，最多到 37500 个点。
 * - `n`：合成时缩到几分之一，不小于 1；字和小图照它。照片横竖各照各的比例铺满 `out`。
 * - `way`：'same' 写了等于没写；'pose' 只有朝向变了；'full' 别的。照算出来的结果分，不照写了哪几个键。
 */
export function frameOf(documents) {
  const canvas = documents.get('canvas'), frame = documents.get('frame') ?? {}, plane = planeOf(canvas, frame);
  const { w, h } = plane, { size, pose, round = 0, fill } = frame, own = canvas.w * canvas.h;
  // `size` 照没翻没转的样子记：转过 90 度的，它说的宽是眼前的高。
  const wide = size && (size.w !== undefined) === ((pose?.turn ?? 0) % 2 === 0), want = size && (size.w ?? size.h);
  const area = (points) => [Math.sqrt(points / (w * h)), (one, other) => Math.sqrt((points * one) / other)];
  // 收的是裁出来、放大出来的，每一条都让原图自己那么大的过：没裁过的一点不缩，只能看的大图、长图也不缩。
  const most = Math.max(sideOf(canvas.kind), canvas.w, canvas.h), long = Math.max(w, h), room = pointsFor(documents), points = Math.max(POINTS, own);
  const lines = [['times', TIMES, (one) => one * TIMES], ['pixels', ...area(points)], ['side', most / long, (one) => (one * most) / long], ['room', ...area(room)]];
  let k = size ? want / (wide ? w : h) : 1, held = null, fit = null;
  for (const [name, top, to] of lines) if (top < k) [held, k, fit] = [name, top, to];
  const beside = (one, other) => {
    const near = Math.max(1, Math.round((other * want) / one));
    return want * near > Math.min(points, room) ? Math.max(1, Math.floor((other * want) / one)) : near; // 要的刚好顶到头，另一边进上去会超出一条
  };
  const ends = fit ? [fit(w, h), fit(h, w)].map((v) => Math.max(1, Math.floor(v))) : !size ? [w, h] : wide ? [want, beside(w, h)] : [beside(h, w), want];
  const bare = planeOf(canvas, { pose }), like = (key) => String(plane[key]) === String(bare[key]);
  const plain = ['w', 'h', 'map', 'shot'].every(like) && round === 0 && ends[0] === w && ends[1] === h && (fill === undefined || canvas.kind === 'jpeg');
  return { ...plane, out: { w: ends[0], h: ends[1], held }, n: Math.max(1, 1 / k), way: !plain ? 'full' : bare.key === null ? 'same' : 'pose' };
}

/** 一圈里头有多大，进一次出一次地数（和 core.mjs 画蒙版一样），圈会交叉，所以一段一段横着量。够分清「有」和「没有」就行，不是准数。 */
function roughly(points) {
  const ys = [...new Set(points.map((p) => p[1]))].sort((a, b) => a - b);
  const across = (line) => {
    const hits = points.flatMap(([ax, ay], i) => {
      const [bx, by] = points[(i + 1) % points.length];
      return (ay <= line) !== (by <= line) ? [ax + ((line - ay) / (by - ay)) * (bx - ax)] : [];
    }).sort((a, b) => a - b);
    return hits.reduce((sum, x, i) => sum + (i % 2 ? x : -x), 0);
  };
  return ys.slice(1).reduce((sum, y, i) => sum + (y - ys[i]) * Math.max(...[0.3, 0.7].map((at) => across(ys[i] + at * (y - ys[i])))), 0); // 量两处：交叉点正好在一处时，那一处量出来是 0
}

/**
 * 反过来：平面上的一圈，圈着照片的哪一块。回一圈原图上的点，整数、都在画布里。
 * 先切到照片露着的那一块（四边以内、换回去落在原图里），再逐点换。
 * 一点照片都没圈着的、小到连不成一块的回 null。切出来的点可能比给的多。
 */
export function ringOnPaper(canvas, plane, points) {
  const [x0, y0, w, h] = plane.shot;
  const inside = onPhoto(canvas, plane, [([x]) => x - x0, ([x]) => x0 + w - x, ([, y]) => y - y0, ([, y]) => y0 + h - y].reduce(cut, points));
  if (inside.length < 3 || roughly(inside) < 1) return null;
  const spots = inside.map((p) => through(plane.back, p).map((v, j) => Math.min(j ? canvas.h : canvas.w, Math.max(0, Math.round(v))) + 0));
  const ring = spots.filter((p, j) => String(p) !== String(spots.at(j - 1)));
  const [p] = ring, q = ring.find((one) => String(one) !== String(p));
  return q && ring.some((one) => (q[0] - p[0]) * (one[1] - p[1]) !== (q[1] - p[1]) * (one[0] - p[0])) ? ring : null; // 取整以后都在一条线上
}

/** 眼前右转、左转、左右翻、上下翻以后，`pose` 该写成什么；转回原样回 null。 */
export function posed(pose, button) {
  const t = pose?.turn ?? 0, m = pose?.mirror === true;
  const [turn, mirror] = { right: [t + 1, m], left: [t + 3, m], mirror: [4 - t, !m], flip: [6 - t, !m] }[button];
  return turn % 4 === 0 && !mirror ? null : { turn: turn % 4, ...(mirror ? { mirror: true } : {}) };
}
