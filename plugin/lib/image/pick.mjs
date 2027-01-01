// 点一样东西圈上它：给模型看的缩图、人点的地方怎么告诉模型、模型的回答怎么换成一圈像素圈。只有算式，不引图片库、不碰模型；
// 模块、算图进程、点选进程三处用。
import { boxIn, cellOf, gridMap, mipsOf, pixelSource, pixels, roomOf } from './area.mjs';

/** 给模型看的照片，长边缩到这么长。 */
export const LONG = 1024;
/** 看图的结果（1 × 256 × 64 × 64 个 32 位小数）存下来多大。 */
export const SEEN_BYTES = 256 * 64 * 64 * 4;
/** 照片缩到多大给模型看。小的也放大到这么长：模型认的就是这个大小。 */
export function smallSize(w, h) {
  const k = LONG / Math.max(w, h);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

// ---- 缩图存成的样子：[原宽, 原高, 小宽, 小高] 四个 32 位数，后面是小图的 RGBA ----

const HEAD = 16;
export function packSmall([W, H], { w, h, data }) {
  const out = Buffer.alloc(HEAD + w * h * 4);
  [W, H, w, h].forEach((v, i) => out.writeUInt32LE(v, i * 4));
  out.set(data, HEAD);
  return out;
}
/** 回 { size: [原宽, 原高], w, h, data }；长短不对、不是这张照片的回 null。 */
export function unpackSmall(bytes, [W, H]) {
  const [w, h] = smallSize(W, H);
  if (bytes.length !== HEAD + w * h * 4 || [W, H, w, h].some((v, i) => bytes.readUInt32LE(i * 4) !== v)) return null;
  return { size: [W, H], w, h, data: bytes.subarray(HEAD) };
}

// ---- 问 ----

/**
 * 人点的几处（`on` 要的、`not` 不要的，[[x, y]]）和框（`box` [x, y, 宽, 高]），照片坐标 → 模型的 { coords, labels }。
 * 标签：要 1、不要 0、框的两个角 2 和 3；没给框的照模型的规矩垫一个标签 −1 的点。`one`：只点了一处，模型的几张候选里挑自评最高的。
 */
export function promptOf({ on = [], not = [], box }, [W, H], [w, h]) {
  const coords = [], labels = [], put = ([x, y], label) => {
    coords.push((x * w) / W, (y * h) / H);
    labels.push(label);
  };
  for (const point of on) put(point, 1);
  for (const point of not) put(point, 0);
  if (box) {
    put([box[0], box[1]], 2);
    put([box[0] + box[2], box[1] + box[3]], 3);
  } else put([0, 0], -1);
  return { coords: Float32Array.from(coords), labels: Float32Array.from(labels), one: on.length === 1 && not.length === 0 && !box };
}

/** 模型给的几张里用哪一张：第 0 张是「说得清是哪一样」时用的，只点一处的从另外几张里挑自评最高的。 */
export function chosen(scores, one) {
  if (!one || scores.length === 1) return 0;
  let best = 1;
  for (let i = 2; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  return best;
}

/** 几种大小都要时最多几张：第 0 张以外的都算。 */
export const SIZES = 3;

// ---- 答 ----

/** 小碎点：小于整张这么大一份、又不到最大那块的这么多，清掉；洞同样办。 */
const SPECK = 0.0003, BESIDE = 0.01;

/** 连着的几块：`is(i)` 的点按 4 邻或 8 邻分块 → { of: Int32Array（块号，从 1 起；不是的 0）, size: [0, …], edge: [false, …]（贴着图边） }。 */
function blobs(w, h, is, diagonal) {
  const of = new Int32Array(w * h), size = [0], edge = [false], stack = new Int32Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (of[start] || !is(start)) continue;
    const id = size.length;
    let count = 0, top = 0, touches = false;
    of[(stack[top++] = start)] = id;
    while (top) {
      const i = stack[--top], x = i % w, y = (i - x) / w;
      count++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || (!diagonal && dx !== 0 && dy !== 0) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
        const j = i + dy * w + dx;
        if (!of[j] && is(j)) of[(stack[top++] = j)] = id;
      }
    }
    size.push(count);
    edge.push(touches);
  }
  return { of, size, edge };
}

/**
 * 解码那一档上认碎点和洞 → { force, found }。`force` 一点一个数：0 照分数算，1 这里一律不要，2 这里一律要；
 * 清掉的那一块连它贴着的一圈一起算（软边出不了这一圈），挨着留下的那些的不算。`found`：留下的那些占哪儿 [左, 上, 右, 下]，什么都没有是 null。
 */
function cleaned(scores, w, h) {
  const fg = blobs(w, h, (i) => scores[i] > 0, true), bg = blobs(w, h, (i) => !(scores[i] > 0), false);
  const biggest = fg.size.reduce((a, b) => Math.max(a, b), 0);
  const small = (n) => n < SPECK * w * h && n < BESIDE * biggest;
  const speck = (i) => fg.of[i] !== 0 && small(fg.size[fg.of[i]]);
  const hole = (i) => bg.of[i] !== 0 && !bg.edge[bg.of[i]] && small(bg.size[bg.of[i]]);
  const force = new Uint8Array(w * h);
  const around = (i, each) => {
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h) each(i + dy * w + dx);
  };
  const beside = (i, is) => {
    let found = false;
    around(i, (j) => { if (is(j)) found = true; });
    return found;
  };
  let left = w, top = h, right = 0, bottom = 0;
  for (let i = 0; i < w * h; i++) {
    const gone = speck(i), filled = hole(i);
    if (gone || filled) {
      const value = gone ? 1 : 2;
      // 一圈里的另一种点跟着改；挨着留下的那一边的不改：改了会啃掉它的软边。
      const kept = gone ? (j) => fg.of[j] !== 0 && !small(fg.size[fg.of[j]]) : (j) => bg.of[j] !== 0 && (bg.edge[bg.of[j]] || !small(bg.size[bg.of[j]]));
      around(i, (j) => { if (j === i || !beside(j, kept)) force[j] = value; });
    }
    if ((fg.of[i] !== 0 && !gone) || filled) {
      const x = i % w, y = (i - x) / w;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x + 1 > right) right = x + 1;
      if (y + 1 > bottom) bottom = y + 1;
    }
  }
  return { force, found: right > left ? [left, top, right, bottom] : null };
}

/** 分数离零不到这么多算拿不准（虚背景上一整片在零上下抖，照零线切出毛刺）；抹匀用的高斯，标准差是模型 256 那一档的 2 格。 */
const UNSURE = 1, SOFTEN = (2 * LONG) / 256;

/** 只理顺拿不准的点：分数先夹到 ±UNSURE 再抹匀，抹完跟周围多数不一边（正负翻了）的才换。别处一个数不动：吊绳、椅腿这些细东西里头分数大，够不着。回新的一张，不改 `scores`。 */
export function evenUnsure(scores, w, h) {
  const r = Math.ceil(2.5 * SOFTEN), k = new Float64Array(2 * r + 1);
  let all = 0;
  for (let i = -r; i <= r; i++) all += k[i + r] = Math.exp((-i * i) / (2 * SOFTEN * SOFTEN));
  for (let i = 0; i < k.length; i++) k[i] /= all;
  let left = w, top = h, right = 0, bottom = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (scores[y * w + x] > 0) {
    if (x < left) left = x;
    if (x >= right) right = x + 1;
    if (y < top) top = y;
    bottom = y + 1;
  }
  if (right <= left) return scores;
  left = Math.max(0, left - r); top = Math.max(0, top - r); right = Math.min(w, right + r); bottom = Math.min(h, bottom + r);
  const bw = right - left, from = Math.max(0, top - r), to = Math.min(h, bottom + r), across = new Float64Array(bw * (to - from));
  for (let y = from; y < to; y++) for (let x = left; x < right; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += k[i + r] * Math.min(UNSURE, Math.max(-UNSURE, scores[y * w + Math.min(w - 1, Math.max(0, x + i))]));
    across[(y - from) * bw + x - left] = v;
  }
  const out = Float32Array.from(scores);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    if (!(Math.abs(scores[y * w + x]) < UNSURE)) continue;
    let v = 0;
    for (let i = -r; i <= r; i++) v += k[i + r] * across[(Math.min(to - 1, Math.max(from, y + i)) - from) * bw + x - left];
    if ((v > 0) !== (scores[y * w + x] > 0)) out[y * w + x] = v;
  }
  return out;
}

/**
 * `scores`：模型给的一张分数，w × h（照片缩小的那一档），大于 0 是认得的那一样。`size`：照片 [宽, 高]。
 * 回 { data, of: [列, 行], box: [x, y, 宽, 高]（照片坐标）, share（占照片几成，0～1）}；什么都没认出回 null。
 * 边是软的：分数先双线性放大到格子上，拿分数 ÷ 那一点的梯度当离边几格，加 0.5 夹到 0～1，交界约一格宽。
 */
export function ringFrom(scores, [w, h], [W, H]) {
  const cell = cellOf(W, H), gw = Math.ceil(W / cell), gh = Math.ceil(H / cell);
  scores = evenUnsure(scores, w, h);
  const { force, found } = cleaned(scores, w, h);
  if (!found) return null;
  // 一格走解码那一档几个点
  const across = (cell * w) / W, down = (cell * h) / H;
  // 只算认得的那一块周围：往外留两个解码点。
  const range = (from, to, step, most) => [Math.max(0, Math.floor((from - 2) / step)), Math.min(most, Math.ceil((to + 2) / step))];
  const [x0, x1] = range(found[0], found[2], across, gw), [y0, y1] = range(found[1], found[3], down, gh);
  const bw = x1 - x0, grid = new Uint8Array(bw * (y1 - y0));
  // 每一列落在解码那一档的哪两个点之间，先算好。
  const lefts = new Int32Array(bw), parts = new Float64Array(bw), nears = new Int32Array(bw);
  const place = (v, side) => {
    const u = Math.min(side - 1, Math.max(0, v)), i = Math.min(Math.floor(u), Math.max(0, side - 2));
    return [i, u - i];
  };
  for (let x = 0; x < bw; x++) {
    const centre = (x0 + x + 0.5) * across;
    [lefts[x], parts[x]] = place(centre - 0.5, w);
    nears[x] = Math.min(w - 1, Math.floor(centre));
  }
  let left = bw, top = y1 - y0, right = 0, bottom = 0, sum = 0;
  const step = w > 1 ? 1 : 0;
  for (let y = 0, o = 0; y < y1 - y0; y++) {
    const centre = (y0 + y + 0.5) * down, [row, fy] = place(centre - 0.5, h), upper = row * w, lower = h > 1 ? upper + w : upper;
    const near = Math.min(h - 1, Math.floor(centre)) * w;
    for (let x = 0; x < bw; x++, o++) {
      const forced = force[near + nears[x]];
      let value = 0;
      if (forced === 2) value = 255;
      else if (forced === 0) {
        const i = lefts[x], fx = parts[x];
        const a = scores[upper + i], b = scores[upper + i + step], c = scores[lower + i], d = scores[lower + i + step];
        const high = a + (b - a) * fx, low = c + (d - c) * fx, score = high + (low - high) * fy;
        const dx = ((b - a) * (1 - fy) + (d - c) * fy) * across, dy = (low - high) * down, slope = Math.sqrt(dx * dx + dy * dy);
        const alpha = slope > 0 ? score / slope + 0.5 : score > 0 ? 1 : 0; // 平的地方没有边，照正负
        value = alpha >= 1 ? 255 : alpha > 0 ? Math.floor(alpha * 255 + 0.5) : 0;
      }
      if (!value) continue;
      grid[o] = value;
      sum += value;
      if (x < left) left = x;
      if (x + 1 > right) right = x + 1;
      if (y < top) top = y;
      bottom = y + 1;
    }
  }
  if (right <= left) return null;
  const [l, t, r, b] = boxIn([0, 0, gw, gh], [x0 + left, y0 + top, x0 + right, y0 + bottom]);
  const data = new Uint8Array((r - l) * (b - t));
  for (let y = Math.max(t, y0); y < Math.min(b, y1); y++) {
    const from = (y - y0) * bw + Math.max(l, x0) - x0, to = (y - y0) * bw + Math.min(r, x1) - x0;
    data.set(grid.subarray(from, to), (y - t) * (r - l) + Math.max(l, x0) - l);
  }
  return { data, of: [r - l, b - t], box: [l * cell, t * cell, (r - l) * cell, (b - t) * cell], share: Math.min(1, (sum / 255) * cell * cell / (W * H)) };
}

/**
 * 模型的整份回答 → 几圈像素圈（ringFrom 的样子）。`masks`：几张分数挨着放，`scores`：各自的自评。
 * 平时最多一圈，挑哪张见 chosen，没认出是空的。`every`：几种大小都要，第 0 张以外的照自评从高到低，没认出的不列，一模一样的只留前一张；
 * 只点一处、自评最高的那张又有东西时，头一张就是平时那张；它清完是空的，平时算没认出，`every` 照列后面的。
 */
export function ringsFrom(masks, scores, { one, every = false }, [w, h], size) {
  const order = every ? [...scores.keys()].slice(1, SIZES + 1).sort((a, b) => scores[b] - scores[a]) : [chosen(scores, one)], rings = [];
  for (const i of order) {
    const ring = ringFrom(masks.subarray(i * w * h, (i + 1) * w * h), [w, h], size);
    if (ring && !rings.some(({ box, data }) => box.every((v, k) => v === ring.box[k]) && Buffer.compare(data, ring.data) === 0)) rings.push(ring);
  }
  return rings;
}

// ---- 交进来的抠图、蒙版 ----

/** 淡于这个数的不算圈上：判空、收框都不看它；框里的数照给的存。 */
export const FAINT = 4;

/** 一张图（8 位 RGBA）拿哪个数当蒙版：有透明的地方照透明度，一点透明都没有照亮度。→ { w, h, data }，一格一个字节。 */
export function maskIn({ w, h, data }) {
  let clear = false;
  for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 255;
  const out = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) out[p] = clear ? data[i + 3] : (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114 + 500) / 1000;
  return { w, h, data: out };
}

/**
 * `mask`（maskIn 的样子）的格子均匀铺满原图上的 `box` [x, y, 宽, 高]（横竖各铺各的），换到我们自己的格子上 → 同 ringFrom 的样子；没有一格到 FAINT 的回 null。`size`：照片 [宽, 高]。
 * 取样和画圈是同一份（area.mjs 的 pixels），缩小时也是两边照压得多的那一边一起平均：大小正好对上的一格不变，挪过、放大过、单边压扁过的圈换回来画着还是原样。
 */
export function ringOver(mask, [bx, by, bw, bh], [W, H]) {
  const cell = cellOf(W, H), room = roomOf([[bx, by], [bx + bw, by + bh]], cell, [W / 2, H / 2]); // 这个框盖得着的那些格
  // 照片最右、最下那一格常常不满，正中落到照片外面。这一格盖没盖着，看它露在照片里那一截的正中在不在框里：
  // 在，框就当它到了这一格的正中，多出来的由 sample 照抄蒙版最外一格；框从那一截后头才开始，这一格不要。
  const [[x0, across], [y0, down]] = [[bx, bw, mask.w, W, room[0]], [by, bh, mask.h, H, room[1]]].map(([from, long, n, end, first]) => {
    const last = Math.ceil(end / cell) - 1, seen = (last * cell + end) / 2;
    return [first === last && from > seen ? last + 1 : first, from <= seen && seen <= from + long ? Math.max(n, (((last + 0.5) * cell - from) * n) / long) : n];
  });
  const gw = room[2] - x0, gh = room[3] - y0, box = [bx - x0 * cell, by - y0 * cell, bw, bh], [l, t, r, b] = [box[0], box[1], box[0] + bw, box[1] + bh].map((v) => v / cell);
  if (gw <= 0 || gh <= 0) return null;
  const mips = { ...mipsOf(mask), of: [across, down] };
  const source = pixelSource(mips, gridMap({ across: cell, down: cell, box, of: [mask.w, mask.h] }), [[l, t], [r, t], [r, b], [l, b]]);
  const { at: [ax, ay], w, h, px } = pixels(source, 0, false, gw, gh);
  let left = gw, top = gh, right = 0, bottom = 0;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o++) {
    if (px[o] < FAINT) continue;
    left = Math.min(left, ax + x);
    right = Math.max(right, ax + x + 1);
    top = Math.min(top, ay + y);
    bottom = Math.max(bottom, ay + y + 1);
  }
  if (right <= left) return null;
  const [kl, kt, kr, kb] = boxIn([0, 0, gw, gh], [left, top, right, bottom]), wide = kr - kl, data = new Uint8Array(wide * (kb - kt));
  let sum = 0;
  for (let y = Math.max(kt, ay); y < Math.min(kb, ay + h); y++) {
    const from = (y - ay) * w + Math.max(kl, ax) - ax, row = px.subarray(from, from + Math.min(kr, ax + w) - Math.max(kl, ax));
    data.set(row, (y - kt) * wide + Math.max(kl, ax) - kl);
    for (const v of row) sum += v;
  }
  return { data, of: [wide, kb - kt], box: [(x0 + kl) * cell, (y0 + kt) * cell, wide * cell, (kb - kt) * cell], share: Math.min(1, (sum / 255) * cell * cell / (W * H)) };
}
