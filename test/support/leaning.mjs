// 考自动摆平用的几张歪着的图，都是代码画的。
import { KIT } from '../../plugin/lib/image/frame.mjs';

export const CANVAS = { w: 900, h: 660 };
const turned = (degrees, [x, y]) => { const a = (degrees * Math.PI) / 180; return [Math.cos(a) * x + Math.sin(a) * y, Math.cos(a) * y - Math.sin(a) * x]; };

/** 一张照片：`paint(x, y)` 画的东西（从正中量起），整个顺时针歪 `lean` 度。有 `quad` 的，是拉正以后看着歪这么多。`times`：照片比画布小几倍。 */
export function photo(paint, { lean = 0, quad, canvas = CANVAS, times = 1 } = {}) {
  const flat = quad ? KIT.flatOf(canvas, quad) : { w: canvas.w, h: canvas.h, map: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, w = canvas.w / times, h = canvas.h / times, data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const at = KIT.through(flat.map, [(x + ((k & 1) + 0.5) / 2) * times, (y + ((k >> 1) + 0.5) / 2) * times]);
      sum += at ? paint(...turned(lean, [at[0] - flat.w / 2, at[1] - flat.h / 2])) : 128;
    }
    data.fill(Math.round(sum / 4), (y * w + x) * 4, (y * w + x) * 4 + 3);
  }
  return { w, h, data };
}
const inside = (v, from, to, every) => { const at = ((v % every) + every) % every; return at > from && at < to; };
/** 一面墙，几排几列深色的窗；三条天色、水、地；只有竖条；只有几小段横的。 */
export const wall = (x, y) => (inside(x, 60, 160, 200) && inside(y, 40, 115, 150) ? 50 : 200);
export const shore = (x, y) => (y < -60 ? 220 : y < 90 ? 130 : 50);
export const posts = (x) => (inside(x, 20, 75, 120) ? 40 : 210);
export const dashes = (x, y) => (Math.abs(y) < 9 && inside(x, 0, 26, 220) ? 40 : 200);
