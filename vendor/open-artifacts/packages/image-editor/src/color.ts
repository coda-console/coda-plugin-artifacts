// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 合成出来的数怎么给屏幕看。合成一律照文件自己的数，和写进文件的一样；只在贴上画布那一下换成屏幕认得的。
 *
 * - sRGB、Display P3 的图：画布开成那一种，数照贴，不换。
 * - 别的（Adobe RGB、相机自己的）：换成 Display P3，画布不会就换成 sRGB。表由模块照文件里的色彩配置算好（`plugin/lib/image/icc.mjs` 的 `tablesOf`），这里只查表。
 * - 配置认不得的：当 sRGB。
 */
import type { PictureCanvas, ScreenTables } from '@openartifactsai/runtime';

export interface Color {
  /** 贴的画布、图块要开成哪一种。 */
  space: PredefinedColorSpace;
  /** 就地换成那一种的数，回答的就是交来的那一份。 */
  paint(pixels: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer>;
}

const as = (space: PredefinedColorSpace): Color => ({ space, paint: (pixels) => pixels as Uint8ClampedArray<ArrayBuffer> });
/** 不用问模块就知道的；要问的是 `undefined`。 */
export const known = ({ space }: Pick<PictureCanvas, 'space'>): Color | undefined => (space === 'other' ? undefined : as(space === 'p3' ? 'display-p3' : 'srgb'));

/** 这里的画布能显示的最宽的一种：照真开出来的那张说的算。 */
export const widest = (): PredefinedColorSpace =>
  (document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' })?.getContextAttributes?.().colorSpace === 'display-p3' ? 'display-p3' : 'srgb');

/** 照模块给的表换。算法和 `icc.mjs` 的 `convert` 一样，出来的数也一样。 */
export function colorOf(tables: ScreenTables | null, space: PredefinedColorSpace): Color {
  if (!tables) return as('srgb');
  const [red, green, blue] = tables.light.map((one) => Float64Array.from(one)) as [Float64Array, Float64Array, Float64Array];
  const [a, b, c, d, e, f, g, h, i] = tables.m as [number, number, number, number, number, number, number, number, number];
  const back = Uint8Array.from(tables.back);
  const most = back.length - 1;
  const number = (light: number): number => back[Math.round(Math.sqrt(light <= 0 ? 0 : light >= 1 ? 1 : light) * most)]!;
  return {
    space,
    paint(pixels) {
      for (let at = 0; at < pixels.length; at += 4) {
        if (pixels[at + 3] === 0) continue;
        const x = red[pixels[at]!]!; // 一点一点地走，不在这儿拆数组：慢一倍
        const y = green[pixels[at + 1]!]!;
        const z = blue[pixels[at + 2]!]!;
        pixels[at] = number(a * x + b * y + c * z);
        pixels[at + 1] = number(d * x + e * y + f * z);
        pixels[at + 2] = number(g * x + h * y + i * z);
      }
      return pixels as Uint8ClampedArray<ArrayBuffer>;
    },
  };
}
