// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 打字时用的字体：和后台画字的是同一套文件（思源黑体，切成一百来块），要哪几个字取哪几块。取不到就用系统的字，写进文件的不受影响。 */
import type { LayersCapability, PictureLayer } from '@openartifactsai/runtime';
import type { Size } from './sight.ts';

const FAMILY = 'Coda Artifacts Sans';
export const fontOf = ({ weight, size }: { weight: number; size: number }, zoom = 1): string => `${weight} ${size * zoom}px "${FAMILY}", sans-serif`;

type Words = NonNullable<PictureLayer['text']>;
let ruler: CanvasRenderingContext2D | null = null;
const widths = (text: { t: string; weight: number; size: number }): TextMetrics[] => {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = fontOf(text);
  return text.t.split('\n').map((line) => ruler!.measureText(line));
};
export const widthOf = (line: string, text: { weight: number; size: number }): number => widths({ ...text, t: line })[0]!.width;
/** 一行行多宽、多高，从 `at` 量起字从哪儿起；`most` 是最长的一行。 */
export function linesOf(text: Words): { lines: string[]; wide: number[]; most: number; step: number; left: number; up: number } {
  const { t, size, align, line } = text;
  const wide = widths(text).map(({ width }) => width);
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: low } = widths({ ...text, t: '字' })[0]!;
  const most = Math.max(...wide);
  const step = size * line;
  return { lines: t.split('\n'), wide, most, step, left: align === 'left' ? 0 : align === 'right' ? -most : -most / 2, up: (step - up - low) / 2 + up };
}
/** 短的那一行往里让多少。 */
export const indent = (align: Words['align'], most: number, wide: number): number => (align === 'left' ? 0 : align === 'right' ? most - wide : (most - wide) / 2);
/** 笔画占着的那一块，后台还没画好时照它。 */
export function inkOf({ text }: Pick<PictureLayer, 'text'>): Size | null {
  if (!text) return null;
  const { wide, most, step, left } = linesOf(text);
  const boxes = widths(text).flatMap(({ actualBoundingBoxLeft: l, actualBoundingBoxRight: r, actualBoundingBoxAscent: up, actualBoundingBoxDescent: low }, i) => {
    const x = left + indent(text.align, most, wide[i]!);
    return l + r > 0 && up + low > 0 ? [[x - l, i * step - up, x + r, i * step + low] as const] : [];
  });
  if (boxes.length === 0) return { at: [0, 0], w: 0, h: 0 };
  const [x, y, r, b] = [0, 1, 2, 3].map((i) => (i < 2 ? Math.floor(Math.min(...boxes.map((one) => one[i]!))) : Math.ceil(Math.max(...boxes.map((one) => one[i]!))))) as [number, number, number, number];
  return { at: [x, y], w: r - x, h: b - y };
}

export interface Fonts {
  /** 这些字要用。都有了回答 `false`；还要取的回答 `true`，取到了告诉一声。 */
  need(text: string): boolean;
  /** 加给页面的几块拿掉：页面还在，不拿掉就一直占着。 */
  stop(): void;
}

export function createFonts(layers: Pick<LayersCapability, 'font'>, arrived: () => void): Fonts {
  interface Slice { file: string; ranges: [from: number, to: number][]; asked: boolean }
  let slices: Slice[] | null = null;
  let asking: Promise<void> | null = null;
  const wanted = new Set<string>();
  const added = new Set<FontFace>();
  let stopped = false;

  async function start(): Promise<void> {
    const css = new TextDecoder().decode(await layers.font('index.css'));
    slices = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map(([, face]) => ({
      file: /url\(\.\/(files\/[\w-]+\.woff2)\)/.exec(face!)![1]!, asked: false,
      ranges: /unicode-range: ([^;]+);/.exec(face!)![1]!.split(',').map((one) => {
        const [from, to = from] = one.trim().slice(2).split('-').map((v) => Number.parseInt(v, 16));
        return [from!, to!];
      }),
    }));
  }
  async function take(slice: Slice): Promise<void> {
    slice.asked = true;
    try {
      const face = new FontFace(FAMILY, (await layers.font(slice.file)).buffer as ArrayBuffer, {
        weight: '100 900', unicodeRange: slice.ranges.map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`).join(),
      });
      await face.load();
      if (stopped) return;
      document.fonts.add(face);
      added.add(face);
      arrived();
    } catch {
      slice.asked = false; // 下回用到再试
    }
  }
  function look(): boolean {
    const needed = new Set<Slice>();
    for (const char of wanted) {
      const code = char.codePointAt(0)!;
      const slice = slices!.findLast(({ ranges }) => ranges.some(([from, to]) => code >= from && code <= to));
      if (slice && !slice.asked) needed.add(slice);
    }
    wanted.clear();
    for (const slice of needed) void take(slice);
    return needed.size > 0;
  }
  return {
    need(text) {
      for (const char of text) wanted.add(char);
      if (slices) return look();
      asking ??= start().then(() => void (stopped || look()), () => void (asking = null));
      return true;
    },
    stop() {
      stopped = true;
      for (const face of added) document.fonts.delete(face);
      added.clear();
    },
  };
}
