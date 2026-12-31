// 画在图上的记号：橙框（指着哪一件）和斜线（哪些画不准）。照画好的像素直接涂，不进场景。
import { cover, setup } from './raster.mjs';
import { multiply } from './math.mjs';

const ORANGE = [255, 150, 0];
/** 被别的东西挡住的那部分罩多浓的橙。 */
const TINT = 0.35;
/** 斜线的间隔和粗细（点）。 */
const EVERY = 12, THICK = 2;

const blend = (data, p, color, alpha) => {
  for (let k = 0; k < 3; k++) data[p * 4 + k] += (color[k] - data[p * 4 + k]) * alpha;
};

/**
 * 给点名的那几样描一圈橙边；被别的东西挡住的那部分罩一层淡橙，看得出它在后头什么地方。
 * `items`：要描的那几样；`ids`：画面上每个像素归哪个节点；`nodes`：算作点名的节点号。
 */
export function outline({ data, ids, width: w, height: h }, items, { view, proj }, nodes) {
  // 要的是整个剪影：单面的材质背对着镜头也算。
  const whole = items.map((it) => ({ ...it, prim: { ...it.prim, material: { double: true } } }));
  const on = new Uint8Array(w * h), list = setup(whole, multiply(proj, view), w, h);
  for (let t = 0; t < list.count; t++) cover(list, t, w, h, (p) => (on[p] = 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (on[p]) {
        if (!nodes.has(ids[p])) blend(data, p, ORANGE, TINT);
        continue;
      }
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const X = x + dx, Y = y + dy;
          if (X >= 0 && Y >= 0 && X < w && Y < h && on[Y * w + X]) {
            near = true;
            break;
          }
        }
      }
      if (near) blend(data, p, ORANGE, 1);
    }
  }
}

/** 画不准的那些像素打斜线：底下暗就画亮线，亮就画暗线。 */
export function hatch({ data, inexact, width: w, height: h }) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!inexact[p] || (x + y) % EVERY >= THICK) continue;
      const bright = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2] > 128;
      blend(data, p, bright ? [0, 0, 0] : [255, 255, 255], 0.6);
    }
  }
}
