// 裁过的图怎么写回的随机核对：收「哪一份 file.mjs 的 saving」和种子，回各种情形碰到几次。
// 成品的每个点原来是第几个，这里另用笨办法：摆一张写着编号的表，照裁、翻、转、加边一步一步挪。
import assert from 'node:assert/strict';
import { finish } from '../../plugin/lib/image/core.mjs';
import { turnOf } from '../../plugin/lib/image/exif.mjs';
import { open } from '../../plugin/lib/image/file.mjs';
import { frameOf } from '../../plugin/lib/image/frame.mjs';
import { headOf } from '../../plugin/lib/image/head.mjs';
import { read } from '../../plugin/lib/image/png.mjs';
import { counter, POSES } from './frame-rounds.mjs';
import { chunksOf, COUNT, exifOf, pngOf, samplesOf } from './image-files.mjs';
import { random } from './random.mjs';

const KINDS = [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]];
/** 随便一张 PNG：哪一种、几位、有没有 tRNS、写着朝哪边。8 位以上带透明的，留几个快要全透明的点。 */
export function anyPng(r, { w = 17 + r.int(24), h = 17 + r.int(24), turn = r.pick([0, 0, 1, 2, 3, 4, 5, 6, 7, 8]) } = {}) {
  const [type, bitses] = r.pick(KINDS), bits = r.pick(bitses), top = 2 ** bits - 1, count = COUNT[type], extra = [];
  const samples = Array.from({ length: w * h * count }, (_, i) => (count % 2 === 0 && i % count === count - 1 ? r.pick([0, 1, top, top, r.int(top + 1)]) : r.int(top + 1)));
  if (type === 3) extra.push(['PLTE', Array.from({ length: (top + 1) * 3 }, () => r.int(256))]);
  if (count % 2 && r.int(2)) extra.push(['tRNS', type === 3 ? Array.from({ length: top + 1 }, () => r.pick([0, 255, r.int(256)])) : samples.slice(0, count).flatMap((v) => [v >> 8, v & 255])]);
  if (turn) extra.push(['eXIf', exifOf({ turn }).subarray(6)]);
  return { bytes: pngOf({ w, h, bits, type, samples, extra }, r), w, h, bits, type, samples };
}

const grid = (w, h, at) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => at(x, y)));
const flipped = (rows) => rows.map((row) => row.toReversed());
const quarter = (rows) => grid(rows.length, rows[0].length, (x, y) => rows[rows.length - 1 - x][y]);
/** 存着的一张 w × h，照方向摆正。 */
export function facingUp(rows, turn) {
  const [flip, times] = [[0, 0], [1, 0], [0, 2], [1, 2], [1, 3], [0, 1], [1, 1], [0, 3]][turn - 1];
  let now = flip ? flipped(rows) : rows;
  for (let i = 0; i < times; i++) now = quarter(now);
  return now;
}
/** 成品的每个点原来是文件里第几个点，没有的 -1。只管照搬的：裁、翻、转、加边。 */
function placed(it, turn, { box, pose, pad = [0, 0, 0, 0] }) {
  let now = facingUp(grid(it.w, it.h, (x, y) => y * it.w + x), turn);
  if (box) now = grid(...box.size, (x, y) => now[y + box.at[1]]?.[x + box.at[0]] ?? -1);
  const [top, right, low, left] = pad, inner = now;
  now = grid(inner[0].length + left + right, inner.length + top + low, (x, y) => inner[y - top]?.[x - left] ?? -1); // 四边记的是没翻没转时的
  if (pose?.mirror) now = flipped(now);
  for (let i = 0; i < (pose?.turn ?? 0); i++) now = quarter(now);
  return now;
}

/** 照搬的一份：框是整数、不歪不拉正。 */
export function movedFrame(r, { w, h }) {
  const frame = {};
  if (r.int(4)) {
    const size = [w, h].map((v) => 16 + r.int(v)), at = [w, h].map((v, i) => r.pick([0, r.int(v - 8), 8 - r.int(size[i])]));
    if ([w, h].every((v, i) => Math.min(v, at[i] + size[i]) - Math.max(0, at[i]) >= 8)) frame.box = { at, size, tilt: 0 };
  }
  const pose = r.pick(POSES);
  if (pose && r.int(3)) frame.pose = { ...pose };
  if (r.int(3) === 0) frame.pad = Array.from({ length: 4 }, () => r.pick([0, r.int(9)]));
  if (r.int(3) === 0) frame.round = 1 + r.int(100);
  if (r.int(3) === 0) frame.fill = '#28c840';
  return frame;
}

/** PNG：没动过的点、没动过的通道，存着的数一位不差；没有原来的点的照成品写，空的就是空的。 */
export async function samplesStay(saving, [from, to]) {
  const { seen, hit } = counter();
  for (let seed = from; seed <= to; seed++) {
    const r = random(seed), photo = anyPng(r), { bytes, bits, type, samples } = photo, head = headOf(bytes), turn = head.turn, frame = movedFrame(r, head), why = `种子 ${seed}，${bits} 位、第 ${type} 种、方向 ${turn}，${JSON.stringify(frame)}`;
    const canvas = { v: 1, w: head.w, h: head.h, src: '9f'.repeat(32), kind: 'png', space: 'srgb' }, { way, out } = frameOf(new Map([['canvas', canvas], ['frame', frame]]));
    if (way === 'same') continue;
    const from = placed(photo, turn, frame), [w, h] = [from[0].length, from.length], flat = from.flat(), own = read(bytes).data, now = { w, h, data: new Uint8ClampedArray(w * h * 4) };
    assert.deepEqual([out.w, out.h], [w, h], why);
    flat.forEach((i, o) => { if (i >= 0) now.data.set(own.subarray(i * 4, i * 4 + 4), o * 4); });
    const before = now.data.slice(), edits = r.int(3) ? 12 : 0;
    for (let k = 0; k < edits; k++) { // 上面的层：有的只动一个通道，有的只动透明，有的整个盖住
      const o = r.int(w * h) * 4;
      if (r.int(3)) { if (now.data[o + 3]) now.data[o + r.int(4)] ^= 1 + r.int(200); } else now.data.set([9, 200, r.int(256), 255], o);
    }
    const end = { fill: frame.fill ?? null, round: frame.round ?? 0, flat: false }, left = new Uint8ClampedArray(w * h * 4).fill(255);
    finish(now.data, { x: 0, y: 0, w, h }, { w, h, end }, frame.fill ? [0x28, 0xc8, 0x40] : null);
    finish(left, { x: 0, y: 0, w, h }, { w, h, end: { ...end, fill: null } }, null); // 圆角还剩几成
    const { w: _, h: __, ...rest } = await open(bytes), it = { head, w: head.w, h: head.h, bytes, sw: rest.sw, sh: rest.sh };
    const made = await saving({ it, now: { ...now, data: now.data.slice() }, cut: { way, frame, size: { w, h } } }), back = samplesOf(made);
    assert.deepEqual([back.w, back.h, back.bits, headOf(made).turn], [w, h, bits === 16 ? 16 : 8, 1], why);
    const again = read(made).data, said = chunksOf(made).find(([kind]) => kind === 'eXIf');
    assert.equal(Boolean(said), chunksOf(bytes).some(([kind]) => kind === 'eXIf'), `${why}：拍摄信息`);
    if (said) assert.equal(turnOf(said[1]), 1, why);
    const count = COUNT[type], out2 = COUNT[back.type], direct = type !== 3 && bits >= 8, unit = bits === 16 ? 257 : 1;
    let kept = 0, empty = 0, near = 0;
    for (let i = 0; i < w * h; i++) {
      const o = i * 4, was = flat[i], bare = now.data[o + 3] === 0, spot = `${why}：第 ${i % w} 列第 ${Math.floor(i / w)} 行`;
      assert.equal(again[o + 3], now.data[o + 3], `${spot}，透明`);
      if (!bare) for (let q = 0; q < 3; q++) assert.equal(again[o + q], now.data[o + q], `${spot}，颜色`);
      const alpha = out2 % 2 ? 255 * unit : back.samples[i * out2 + out2 - 1];
      if (was < 0 || left[o + 3] === 0) { // 没有原来的点
        empty += bare;
        if (was >= 0 && bits === 16 && bare && count % 2 === 0 && samples[was * count + count - 1] === 1) near++;
        assert.equal(alpha, now.data[o + 3] * unit, `${spot}，新添的地方存着的透明`);
        continue;
      }
      if (!direct || (bare && own[was * 4 + 3] !== 0)) continue;
      for (let q = 0; q < 4; q++) {
        if (now.data[o + q] !== before[o + q] || (bare && before[o + 3] !== 0)) continue;
        if (q === 3 && count % 2) continue;
        const stored = q === 3 ? alpha : back.samples[i * out2 + (out2 > 2 ? q : 0)];
        assert.equal(stored, samples[was * count + (q === 3 ? count - 1 : count > 2 ? q : 0)], `${spot}，第 ${q} 个通道原来的数`);
        kept++;
      }
    }
    hit('留住了原来的数', kept > 0);
    hit('16 位的只动了几个通道', bits === 16 && edits > 0 && kept > 0);
    hit('不透明的多出空的地方', empty > 0 && count % 2 === 1 && !chunksOf(bytes).some(([kind]) => kind === 'tRNS'));
    hit('写了底色的', !!frame.fill && flat.includes(-1));
    hit('一个字节装几个点的', bits < 8 && !!frame.box);
    hit('查色表的', type === 3);
    hit('用 tRNS 记透明，又加了边', !!frame.pad && chunksOf(bytes).some(([kind]) => kind === 'tRNS'));
    hit('文件自己写着方向', turn > 1);
    hit('16 位的角上原来只有 1/65535，切掉了', near > 0);
    hit('一个点都没动，只换了位置', edits === 0 && !frame.round && !flat.includes(-1));
  }
  return seen;
}
