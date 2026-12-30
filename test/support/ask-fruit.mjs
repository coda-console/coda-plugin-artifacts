// 「光色跟上底图」随机挑地方用的样本：代码画的几颗果子。一颗和一颗不一样亮、不一样鲜，一颗自己身上也有明有暗，带籽、带反光：和真照片里一碗草莓一个道理。
const W = 150, H = 120;
/** 亮度是 `light`、浓淡是 `deep` 的一种红。浓淡＝（最大 − 最小）÷（最大 ＋ 最小）。 */
function red(light, deep) {
  const part = [1 + deep, 1 - deep * 0.9, 1 - deep], m = light / (0.2126 * part[0] + 0.7152 * part[1] + 0.0722 * part[2]);
  return part.map((one) => one * m);
}
/** 一颗：整张都是它，不用再描轮廓。`r` 是 support/random.mjs 的。 */
export function fruit(r, { light, deep }) {
  const data = new Uint8ClampedArray(W * H * 4), turn = r.next() * 6;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
    const u = x / W - 0.5, v = y / H - 0.5, side = Math.cos(turn) * u + Math.sin(turn) * v; // 光从一边来
    const seed = (x + 7 * ((y / 13) & 1)) % 15 < 3 && y % 13 < 3, shine = Math.sin(x / 11 + turn) * Math.sin(y / 9) > 0.86;
    const c = seed ? red(light * 1.5, deep * 0.6) : shine ? red(light * 1.7, deep * 0.7) : red(light * (1 + 0.75 * side), deep * (1 - 0.3 * side)), n = (r.next() - 0.5) * 14;
    data.set([c[0] + n, c[1] + n, c[2] + n, 255], i);
  }
  return { w: W, h: H, data };
}
/** 一碗六颗：各颗的明暗、浓淡照一张真照片里那几颗的样子。 */
export const BOWL = [[72, 0.53], [88, 0.49], [64, 0.5], [120, 0.44], [80, 0.51], [67, 0.56]].map(([light, deep]) => ({ light, deep }));
/** 贴上去的那一颗：对得上的，和五种对不上的。 */
export const STUCK = { 对得上: [82, 0.5], 偏暗: [42, 0.62], 偏鲜: [66, 0.76], 偏淡: [66, 0.32], 偏亮: [150, 0.42], 又暗又鲜: [48, 0.74] };
