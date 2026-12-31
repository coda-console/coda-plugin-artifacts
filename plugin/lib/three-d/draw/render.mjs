// 把摆好的东西画成一张图，三遍：不透明的先定每个像素归哪个三角形、再每个像素上一次色；
// 透射的（替身：不折射，只让后面的透过来）接着画；半透明的最后叠上去。
import { LIGHT } from '../view.mjs';
import { cover, REFS, setup } from './raster.mjs';
import { base, shade } from './shade.mjs';
import { toLinear, toSrgb } from './texture.mjs';
import { multiply } from './math.mjs';

/** 画面的底色（sRGB）。 */
export const BACKGROUND = Object.freeze([48, 50, 54]);
/** 扫过这么多格子就让一下（看有没有喊停、报个进度）。 */
const BATCH = 1_500_000;

/**
 * `items`：scene.mjs 的 itemsOf 给的；`camera`：{ view, proj }。`ss`：每边几倍超采样。`tick(几成)`：隔一阵叫一次。
 * → { width, height, data: RGBA, ids: 每个像素是哪个节点（没有是 -1）, inexact: 这个像素上的东西画不画得准 }。
 */
export async function render(items, { view, proj }, { w, h, ss = 1, tick = async () => {} }) {
  const W = w * ss, H = h * ss, N = W * H, viewProj = multiply(proj, view);
  // 眼睛在世界里的位置：高光和反射要用
  const eye = [0, 1, 2].map((k) => -(view[k * 4] * view[12] + view[k * 4 + 1] * view[13] + view[k * 4 + 2] * view[14]));
  const seen = { eye, matrix: view };

  const solid = [], glass = [], blend = [];
  for (const it of items) (it.prim.material.mode === 'BLEND' ? blend : it.prim.material.transmission > 0 ? glass : solid).push(it);
  // 透明的照 three：按物体原点在镜头里的远近，远的先画
  const depthOf = (it) => view[2] * it.origin[0] + view[6] * it.origin[1] + view[10] * it.origin[2] + view[14];
  for (const group of [glass, blend]) group.sort((a, b) => depthOf(a) - depthOf(b));

  const depth = new Float64Array(N).fill(Infinity), which = new Int32Array(N).fill(-1);
  const ids = new Int32Array(N).fill(-1), inexact = new Uint8Array(N);
  const rgb = new Float32Array(N * 3), bg = BACKGROUND.map((v) => toLinear[v]), tmp = [0, 0, 0, 0];
  for (let p = 0; p < N; p++) rgb.set(bg, p * 3);
  const own = (p, it) => {
    ids[p] = it.node;
    inexact[p] = it.inexact ? 1 : 0;
  };

  let scanned = 0;
  const each = async (list, order, at, draw) => {
    for (let k = 0; k < list.count; k++) {
      const t = order ? order[k] : k;
      scanned += cover(list, t, W, H, (p, x, y, z) => draw(t, p, x, y, z)) + 16;
      if (scanned > BATCH) {
        scanned = 0;
        await tick(at + (k / list.count) * 0.2);
      }
    }
  };

  // 第一遍：只定每个像素归哪个三角形
  const first = setup(solid, viewProj, W, H);
  await tick(0);
  await each(first, null, 0, (t, p, x, y, z) => {
    if (z > depth[p]) return;
    const m = solid[first.refs[t * REFS]].prim.material;
    if (m.mode === 'MASK' && base(first, solid, t, x, y, tmp)[3] < m.cutoff) return;
    depth[p] = z;
    which[p] = t;
  });

  // 第二遍：每个像素只上一次色
  const out = { color: [0, 0, 0], back: [0, 0, 0], alpha: 1, through: 0 };
  for (let y = 0, p = 0; y < H; y++) {
    for (let x = 0; x < W; x++, p++) {
      const t = which[p];
      if (t < 0) continue;
      shade(first, solid, t, x, y, seen, LIGHT, out);
      own(p, solid[first.refs[t * REFS]]);
      rgb.set(out.color, p * 3);
    }
    if (y % 64 === 63) await tick(0.2 + (y / H) * 0.4);
  }

  // 透射的：写深度
  if (glass.length) {
    const list = setup(glass, viewProj, W, H), behind = rgb.slice();
    await each(list, null, 0.6, (t, p, x, y, z) => {
      if (z > depth[p]) return;
      shade(list, glass, t, x, y, seen, LIGHT, out);
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] = out.color[k] + behind[p * 3 + k] * (out.through ? out.back[k] : 0);
      depth[p] = z;
      own(p, glass[list.refs[t * REFS]]);
    });
  }

  // 半透明的：不写深度，叠上去
  if (blend.length) {
    const idDepth = depth.slice(), list = setup(blend, viewProj, W, H);
    // 同一件东西双面时，先背面后正面
    const order = Array.from({ length: list.count }, (_, t) => t)
      .sort((s, t) => list.refs[s * REFS] - list.refs[t * REFS] || list.refs[s * REFS + 4] - list.refs[t * REFS + 4] || s - t);
    await each(list, order, 0.8, (t, p, x, y, z) => {
      if (z > depth[p]) return;
      shade(list, blend, t, x, y, seen, LIGHT, out);
      const a = out.alpha;
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] += (out.color[k] - rgb[p * 3 + k]) * a;
      if (a >= 0.05 && z <= idDepth[p]) {
        idDepth[p] = z;
        own(p, blend[list.refs[t * REFS]]);
      }
    });
  }
  await tick(1);

  // 缩回原大小：颜色在线性空间里平均，节点号取正中那一点
  const data = new Uint8ClampedArray(w * h * 4);
  const small = ss === 1 ? ids : new Int32Array(w * h), rough = ss === 1 ? inexact : new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * w + x;
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const p = ((y * ss + j) * W + x * ss + i) * 3;
          r += rgb[p];
          g += rgb[p + 1];
          b += rgb[p + 2];
        }
      }
      const k = ss * ss;
      data[o * 4] = toSrgb(r / k);
      data[o * 4 + 1] = toSrgb(g / k);
      data[o * 4 + 2] = toSrgb(b / k);
      data[o * 4 + 3] = 255;
      if (ss > 1) {
        const middle = (y * ss + (ss >> 1)) * W + x * ss + (ss >> 1);
        small[o] = ids[middle];
        rough[o] = inexact[middle];
      }
    }
  }
  return { width: w, height: h, data, ids: small, inexact: rough };
}
