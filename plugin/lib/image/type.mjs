// 写字：思源黑体（Noto Sans SC，可变字重）切成一百来块，只登记用得到的几块。只在后台跑，页面用同一套字体文件自己画着看。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { colorIn, SRGB } from './icc.mjs';
import { crop, inkOf } from './pixels.mjs';

const find = createRequire(import.meta.url), FAMILY = 'Coda Artifacts Sans';
/** 字体包在哪：给页面的 index.css 和 files/ 都在里面。 */
export const fontHome = () => dirname(find.resolve('@fontsource-variable/noto-sans-sc/index.css'));

let slices = null;
/** 每一块管哪些字，照字体包自己的 index.css：[{ file, ranges: [[从, 到]…], ready }]。 */
function shelf() {
  const css = readFileSync(join(fontHome(), 'index.css'), 'utf8');
  return [...css.matchAll(/@font-face \{([^}]*)\}/g)].map(([, face]) => ({
    file: /url\(\.\/(files\/[\w-]+\.woff2)\)/.exec(face)[1], ready: false,
    ranges: /unicode-range: ([^;]+);/.exec(face)[1].split(',').map((one) => {
      const [from, to = from] = one.trim().slice(2).split('-').map((v) => Number.parseInt(v, 16));
      return [from, to];
    }),
  }));
}

/** 这些字用得到的几块都登记好；回字体里没有的字（各一次，照先后）。没有的由系统字体顶上。 */
function prepare(text, { GlobalFonts }) {
  slices ??= shelf();
  const missing = [];
  for (const char of new Set(text.replaceAll('\n', ''))) {
    const code = char.codePointAt(0), slice = slices.findLast(({ ranges }) => ranges.some(([from, to]) => code >= from && code <= to));
    if (!slice) {
      if (!/\p{M}|\p{Cf}|\s/u.test(char)) missing.push(char); // 看不见的、贴在别的字上的不算
    } else if (!slice.ready) {
      // 字重的范围一定要写：不写就只登记成普通粗细，粗的都是硬描出来的。
      if (!GlobalFonts.registerFromPath(join(fontHome(), slice.file), FAMILY, { weight: '100 900' })) throw new Error(`字体登记不上：${slice.file}`);
      slice.ready = true;
    }
  }
  return missing;
}

const MOST = 16_384;
/**
 * 把一层字画成像素：{ w, h, at, data, missing, glow? }。框正好包住有颜色的像素，`at` 是它的左上角离对齐点（第一行基线）多远。
 * `n` 是缩到几分之一；`to` 是那张图的色彩空间，字的颜色照它换过；给了 `glow` 就带上换过的光晕颜色 [r, g, b]。
 */
export function draw({ t, size, weight, color, align, line }, { n = 1, to = SRGB, glow = null } = {}) {
  const canvas = find('@napi-rs/canvas'), missing = prepare(t, canvas), lines = t.split('\n'), px = size / n, font = `${weight} ${px}px "${FAMILY}", sans-serif`;
  const probe = canvas.createCanvas(1, 1).getContext('2d');
  probe.font = font;
  // 每行从哪儿起、最远画到哪儿；行距按没缩的算好再缩，缩几倍都不会越往下越歪。
  const rows = lines.map((words, i) => {
    const { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: up, actualBoundingBoxDescent: low } = probe.measureText(words);
    const x = -Math.round(align === 'left' ? 0 : align === 'right' ? width : width / 2), y = Math.round(Math.round(i * size * line) / n);
    return { words, x, y, left: x - Math.ceil(Math.max(0, left)), right: x + Math.ceil(Math.max(width, right)), top: y - Math.ceil(Math.max(px, up)), bottom: y + Math.ceil(Math.max(px / 2, low)) };
  });
  const edge = (k, pick) => pick(...rows.map((row) => row[k])), pad = 4;
  const x0 = Math.max(-MOST, edge('left', Math.min) - pad), y0 = edge('top', Math.min) - pad;
  const w = Math.min(MOST, edge('right', Math.max) + pad - x0), h = Math.min(MOST, edge('bottom', Math.max) + pad - y0);
  const paper = canvas.createCanvas(w, h), pen = paper.getContext('2d');
  pen.font = font;
  pen.fillStyle = `rgb(${colorIn(color, to).join(',')})`;
  for (const { words, x, y } of rows) pen.fillText(words, x - x0, y - y0);
  const data = new Uint8ClampedArray(pen.getImageData(0, 0, w, h).data), box = inkOf({ w, h, data });
  const more = { missing, ...(glow ? { glow: colorIn(glow.color, to) } : {}) };
  if (!box) return { w: 1, h: 1, at: [0, 0], data: new Uint8ClampedArray(4), ...more }; // 只有空格
  return { ...crop({ w, h, data }, box), at: [x0 + box[0], y0 + box[1]], ...more };
}
