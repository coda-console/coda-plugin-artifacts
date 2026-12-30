// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 打字时用的字体：和后台画字的是同一套文件（思源黑体，切成一百来块），要哪几个字取哪几块。取不到就用系统的字，写进文件的不受影响。 */
import type { LayersCapability } from '@openartifactsai/runtime';

const FAMILY = 'Coda Artifacts Sans';
export const fontOf = ({ weight, size }: { weight: number; size: number }, zoom = 1): string => `${weight} ${size * zoom}px "${FAMILY}", sans-serif`;

let ruler: CanvasRenderingContext2D | null = null;
/** 最长的一行有多宽，画布上的。 */
export function widthOf(text: { t: string; weight: number; size: number }): number {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = fontOf(text);
  return Math.max(...text.t.split('\n').map((line) => ruler!.measureText(line).width));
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
