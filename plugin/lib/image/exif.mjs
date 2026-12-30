// 拍摄信息：看方向，去掉自带的小缩略图；画成一张新图的，另把方向和宽高写对。别的一个字节都不碰。
//
// 小缩略图是改之前的样子，图改了它不跟着变，文件夹里看到的就还是旧图，所以去掉。去的办法是断开指向它的那一下、把它那几个字节抹成 0：
// 整段长短不变，别处写着的位置都还对得上。

const HEAD = 'Exif\0\0';

/** 打开一段拍摄信息（可以带 Exif 开头）：回读数的办法；不是就回 null。 */
function reader(block) {
  const from = block.toString('latin1', 0, 6) === HEAD ? 6 : 0, t = block.subarray(from), order = t.toString('latin1', 0, 2);
  if (t.length < 14 || (order !== 'II' && order !== 'MM')) return null;
  const little = order === 'II';
  return { t, r16: (o) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o)), r32: (o) => (little ? t.readUInt32LE(o) : t.readUInt32BE(o)), w16: (v, o) => (little ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o)), w32: (v, o) => (little ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o)) };
}

/** 一张目录里的几项：Map(编号 → 值所在的位置)，和接下来那张目录的位置写在哪。 */
function directory({ t, r16 }, at) {
  const entries = new Map(), n = r16(at);
  for (let i = 0; i < n; i++) entries.set(r16(at + 2 + i * 12), at + 10 + i * 12);
  const next = at + 2 + n * 12;
  if (next + 4 > t.length) throw new Error('目录不完整');
  return { entries, next };
}

/** 方向，1～8；没写、读不出都是 1。 */
export function turnOf(block) {
  try {
    const it = block && reader(block);
    const at = it && directory(it, it.r32(4)).entries.get(0x112), turn = at ? it.r16(at) : 1;
    return turn >= 1 && turn <= 8 ? turn : 1;
  } catch {
    return 1;
  }
}

/** 去掉自带的小缩略图，回新的一段；没有、读不出就原样给回去。 */
export function withoutThumb(block) {
  try {
    const next = Buffer.from(block), it = reader(next);
    if (!it) return block;
    const first = directory(it, it.r32(4)), second = it.r32(first.next);
    if (!second) return block;
    const { entries } = directory(it, second), at = entries.get(0x201), size = entries.get(0x202);
    if (at && size) it.t.fill(0, it.r32(at), it.r32(at) + it.r32(size));
    it.t.fill(0, first.next, first.next + 4);
    return next;
  } catch {
    return block;
  }
}

/**
 * 转正、重画成一张 w × h 的新图以后，跟着走的那一段（不带 Exif 开头，PNG 要的就是这样）：方向写成正的，记着的宽高换成新的，小缩略图去掉。
 * 读不出的回 null：方向说不准，带过去别处会再转一次。
 */
export function carried(block, { w, h }) {
  try {
    const it = reader(Buffer.from(withoutThumb(block))), first = directory(it, it.r32(4)), more = first.entries.get(0x8769);
    const put = ({ entries }, id, value, type) => {
      const at = entries.get(id);
      if (!at) return;
      it.w16(type, at - 6);
      it.w32(1, at - 4);
      it.w32(0, at);
      if (type === 3) it.w16(value, at);
      else it.w32(value, at);
    };
    if (more) {
      const inner = directory(it, it.r32(more));
      put(inner, 0xa002, w, 4);
      put(inner, 0xa003, h, 4);
    }
    // 头一张目录后写：写坏了的，里面那张会和它叠在一起，方向以这里为准。
    put(first, 0x100, w, 4);
    put(first, 0x101, h, 4);
    put(first, 0x112, 1, 3);
    it.w32(0, first.next);
    const now = directory(it, it.r32(4));
    return now.next === first.next && turnOf(it.t) === 1 ? it.t : null;
  } catch {
    return null;
  }
}

/** 自己写着拍摄时间没有（拍的、数字化的都算）；读不出当没有。 */
export function dated(block) {
  try {
    const it = reader(block), more = directory(it, it.r32(4)).entries.get(0x8769), all = more && directory(it, it.r32(more)).entries;
    return Boolean(all && (all.has(0x9003) || all.has(0x9004)));
  } catch {
    return false;
  }
}

/** 一段空的，往里补东西用。 */
export const EMPTY = Buffer.from('II*\0\b\0\0\0\0\0\0\0\0\0');

/** 八种方向各是什么：[先左右翻不翻, 再顺时针转几次 90 度]。 */
const WAYS = [[0, 0], [1, 0], [0, 2], [1, 2], [1, 3], [0, 1], [1, 1], [0, 3]];
/** 存着的先照 `turn` 转正、再照 `pose`（frame 的那一项）摆，合起来方向该写几。 */
export function turned(turn, pose) {
  const [flip, times] = WAYS[turn - 1], mirror = pose?.mirror ? 1 : 0, all = [flip ^ mirror, ((pose?.turn ?? 0) + (mirror ? 4 - times : times)) % 4];
  return WAYS.findIndex((one) => String(one) === String(all)) + 1;
}

/** 方向改写成 `turn`，别的一个字节不动。没写着方向的，头一张目录补上这一行；没有这一段、读不出的，给一段只写着方向的。带不带 Exif 开头照原来的，没有的不带。 */
export function facingTo(block, turn) {
  const lead = block?.toString('latin1', 0, 6) === HEAD ? block.subarray(0, 6) : Buffer.alloc(0), withLine = (one) => Buffer.concat([lead, withLines(one, 4, [[0x112, { short: turn }]])]), bare = () => withLine(EMPTY);
  try {
    const next = Buffer.from(block), it = reader(next), at = directory(it, it.r32(4)).entries.get(0x112);
    if (!at) return withLine(next);
    it.w16(3, at - 6);
    it.w32(1, at - 4);
    it.w32(0, at);
    it.w16(turn, at);
    return turnOf(next) === turn ? next : bare();
  } catch {
    return bare();
  }
}

/** 补上拍摄时间：`said` 是 [[编号, 字]]，`block` 是 {@link carried} 回的。那张目录添上这几行，没有那张的另起一张；别的一个字节不动。 */
export function timed(block, said) {
  const link = directory(reader(block), reader(block).r32(4)).entries.get(0x8769);
  if (link) return withLines(block, link, said);
  const { t, at } = added(reader(block), null, said);
  return withLines(t, 4, [[0x8769, at]]);
}

/** `link` 那儿指着的那张目录添上几行 [编号, 值]，指它的那一下改过来。回新的一段，不带 Exif 开头。 */
function withLines(block, link, more) {
  const it = reader(block), { t, at } = added(it, directory(it, it.r32(link)), more);
  reader(t).w32(at, link);
  return t;
}
/** 一张目录（`old`，没有就是空的）添上几行，另写一份接在最后，在 `at`。值是字、数，或者两个字节的数 { short }。 */
function added(it, old, more) {
  const kept = [...(old?.entries ?? [])].map(([id, o]) => [id, it.t.subarray(o - 8, o + 4)]), rows = [...kept, ...more].sort(([a], [b]) => a - b);
  const at = (it.t.length + 1) & ~1, texts = at + 6 + rows.length * 12, out = reader(Buffer.concat([it.t, Buffer.alloc(texts + rows.length * 20 - it.t.length)]));
  rows.forEach(([id, value], i) => {
    const o = at + 2 + i * 12, text = typeof value === 'string', short = value.short !== undefined;
    if (value.length === 12 && !text) return void out.t.set(value, o); // 原来的一行
    out.w16(id, o);
    out.w16(text ? 2 : short ? 3 : 4, o + 2);
    out.w32(text ? value.length + 1 : 1, o + 4);
    if (short) out.w16(value.short, o + 8);
    else out.w32(text ? texts + i * 20 : value, o + 8);
    if (text) out.t.write(value, texts + i * 20);
  });
  out.w16(rows.length, at);
  return { t: out.t, at };
}

/**
 * 八种方向：看的样子有多大，和存的 (u, v) 那一点在看的样子里排第几（at + u × du + v × dv）。
 * 都是直线，所以两边的数组不用先转过来就能对着比。
 */
export function facing(turn, w, h) {
  const flip = turn > 4, W = flip ? h : w, H = flip ? w : h;
  const right = turn === 2 || turn === 3 || turn === 6 || turn === 7, down = turn === 3 || turn === 4 || turn === 7 || turn === 8;
  const [du, dv] = flip ? [down ? -W : W, right ? -1 : 1] : [right ? -1 : 1, down ? -W : W];
  return { w: W, h: H, at: (right ? W - 1 : 0) + (down ? (H - 1) * W : 0), du, dv };
}

/** 存着的像素转正。 */
export function upright(data, w, h, turn) {
  if (turn === 1) return data;
  const { at, du, dv } = facing(turn, w, h), from = new Uint32Array(data.buffer, data.byteOffset, w * h), out = new Uint32Array(w * h);
  for (let v = 0, i = 0; v < h; v++) for (let u = 0, o = at + v * dv; u < w; u++, o += du) out[o] = from[i++];
  return new Uint8ClampedArray(out.buffer);
}
