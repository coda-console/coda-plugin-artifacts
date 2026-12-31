// 考「请助手做」用的几张图：全是代码画的，600×450。同一处景：灰墙、地、一只带斑纹的「主角」、一块死黑、一块亮、一张中性灰卡。
import { pngOf } from './image-files.mjs';
import { random } from './random.mjs';

export const W = 600, H = 450;
/** 主角的外框、灰卡、圈的一块、小图的样子。 */
export const STAR = [210, 140, 200, 230], CARD = [470, 250, 60, 60], SPOT = [40, 250, 120, 120], KIN = [40, 50, 120, 80];
const inside = ([x, y, w, h], px, py) => px >= x && px < x + w && py >= y && py < y + h;

/** 「拍歪了」的那张：墙上几条砖缝，顺时针歪这么多度。 */
export const LEAN = 3;
const [COS, SIN] = [Math.cos((LEAN * Math.PI) / 180), Math.sin((LEAN * Math.PI) / 180)];
/** 「天」的那张：上面这么高是天，淡淡的，在青和蓝中间，越往下越白。 */
export const SKY = 120;
/** 离最近一条砖缝的正中多远，边上化开一个点。 */
const seam = (x, y) => { const at = (y - H / 2) * COS - (x - W / 2) * SIN, off = Math.abs((((at % 60) + 60) % 60) - 30); return Math.min(1, Math.max(0, 2.5 - off)); };

function scene(x, y, r, kind) {
  const lean = kind === 'lean';
  const down = y / H, noise = (r.next() - 0.5) * (lean ? 4 : 10);
  let c = [186 - 70 * down, 188 - 78 * down, 184 - 84 * down]; // 墙到地，微微发暖
  if (kind === 'sky' && y < SKY) c = [150 + y / 6, 186 + y / 12, 212];
  if (lean) c = c.map((one) => one - 45 * seam(x, y));
  if (inside(CARD, x, y)) c = [128, 128, 128];
  else if (inside([20, 390, 170, 50], x, y)) c = [24, 26, 32]; // 影子
  else if (inside([440, 340, 140, 80], x, y)) c = [236, 233, 226]; // 亮的
  else if (inside(SPOT, x, y)) { const wave = 26 * Math.sin(x / 9) * Math.sin(y / 11); c = [112 + wave, 104 + wave, 84 + wave]; }
  else {
    const [sx, sy, sw, sh] = STAR, u = (x - sx - sw / 2) / (sw / 2), v = (y - sy - sh / 2) / (sh / 2);
    if (u * u + v * v < 1) { const stripe = 34 * Math.sin((x + y * 0.4) / 7); c = [168 + stripe, 122 + stripe, 74 + stripe]; }
  }
  return c.map((one) => one + noise);
}
const LIGHTS = {
  plain: (c) => c,
  sky: (c) => c,
  lean: (c) => c,
  dark: (c) => (c > 215 ? c : c * 0.38), // 只有那一块亮，别的都在暗处
  bright: (c) => 255 - (255 - c) * 0.5,
  haze: (c) => 78 + c * 0.5,
};
/** 小图的格子花。`dull`：同样的东西，在这张照片的光里暗一些、淡一些。 */
const checks = (x, y, dull) => { const c = ((x >> 3) + (y >> 3)) & 1 ? [70, 190, 250] : [40, 220, 200], l = lumOf(c); return dull ? c.map((one) => (l + (one - l) * 0.72) * 0.8) : c; };
const lumOf = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
/** `kind`：plain、lean（拍歪了，墙上有砖缝）、sky（上面一截是天）、dark（暗的）、bright（过曝的）、haze（灰蒙蒙的）。`kin`：照片里本来就有一块和小图一样的东西，照片里的是 vivid（鲜亮的）还是 dull（暗淡的）。 */
export function picture(kind, { w = W, h = H, kin } = {}) {
  const r = random(7), samples = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (const one of kin && inside(KIN, x, y) ? checks(x, y, kin === 'dull') : scene(x, y, r, kind).map(LIGHTS[kind])) samples.push(Math.min(255, Math.max(0, Math.round(one))));
  return pngOf({ w, h, bits: 8, type: 2, samples }, r);
}
/** 小图：偏冷、偏亮、很鲜的一块，120×80，左上角缺一块是透明的。`look`：vivid、dull（暗淡的）、ink（一格深、一格鲜）。 */
export function sticker(look = 'vivid') {
  const samples = [];
  for (let y = 0; y < 80; y++) for (let x = 0; x < 120; x++) samples.push(...(look === 'ink' && ((x >> 3) + (y >> 3)) & 1 ? [6, 10, 34] : checks(x, y, look === 'dull')).map(Math.round), x < 30 && y < 30 ? 0 : 255);
  return pngOf({ w: 120, h: 80, bits: 8, type: 6, samples }, random(3));
}
/** 小图的轮廓，画在 `[x, y, w, h]` 时。 */
export const outline = ([x, y, w, h]) => [[0.25, 0], [1, 0], [1, 1], [0, 1], [0, 0.375], [0.25, 0.375]].map(([a, b]) => [Math.round(x + a * w), Math.round(y + b * h)]);
