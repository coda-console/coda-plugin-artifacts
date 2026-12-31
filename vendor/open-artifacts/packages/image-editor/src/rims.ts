// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 存着的圈画成什么线：选中的那一层、批注说的那一块、小条要让开的那一块。按像素存的从蒙版描，描法和手上的草稿是同一份
 * （area-edge.ts），所以存完再打开还是那几条线；按点存的就是那一圈点。反过来的，外面那一圈是能圈到哪的边。
 */
import type { PictureArea, PictureDocs, PictureLayer } from '@openartifactsai/runtime';
import type { Backstage } from './area-back.ts';
import { thinned } from './area-edge.ts';
import { EMPTY, type Mask } from './area-mask.ts';
import { across, scaled } from './area-place.ts';
import type { Camera } from './camera.ts';
import type { Masks } from './masks.ts';
import type { Layer } from './pieces.ts';
import type { Loop, Point, Sight } from './sight.ts';

export interface Rims {
  /** 这一层的圈，平面上的几条线；蒙版、描线还在路上的是 `null`，到了会再叫一遍画。没圈、换不过去是空的。 */
  layer(docs: PictureDocs, layer: Layer): Point[][] | null;
  /** 圈着照片的一块。 */
  loop(docs: PictureDocs, area: Loop): Point[][] | null;
  /** 手上刚存下的，线已经描好了。 */
  put(area: Pixels, lines: readonly Float32Array[]): void;
  stop(): void;
}
type Pixels = { type: 'pixels'; px: string; box: readonly [number, number, number, number] };
export interface RimsHost {
  sight: Pick<Sight, 'ring' | 'loop' | 'spread' | 'plane' | 'box'>;
  camera: Pick<Camera, 'get'>;
  masks: Pick<Masks, 'of'>;
  backstage: Pick<Backstage, 'run'>;
  /** 描好了，再画一遍。 */
  changed(): void;
}

const KEEP = 24;

export function createRims({ sight, camera, masks, backstage, changed }: RimsHost): Rims {
  interface Kept { lines: readonly Float32Array[] | null; level: number; thin: Point[][] }
  const kept = new Map<string, Kept>(); // 先用过的在前
  let gone = false;
  const keyOf = ({ px, box }: Pixels): string => `${px} ${box.join()}`;
  function keep(key: string, one: Kept): Kept {
    kept.delete(key);
    kept.set(key, one);
    if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
    return one;
  }
  /** 一张蒙版摆在哪几格。 */
  const maskOf = ({ box: [x, y, w] }: Pixels, grid: { w: number; h: number; data: Uint8Array }): { mask: Mask; cell: number } => {
    const cell = w / grid.w;
    return { mask: { at: [x / cell, y / cell], ...grid }, cell };
  };
  /** 格子上的几条线，照放多大抽稀过。 */
  function linesOf(area: Pixels, map: readonly number[]): { lines: Point[][]; cell: number } | null {
    const key = keyOf(area);
    const grid = masks.of({ area: area as PictureArea });
    if (!grid) return null;
    const { mask, cell } = maskOf(area, grid);
    let one = kept.get(key);
    if (!one) {
      one = keep(key, { lines: null, level: NaN, thin: [] });
      const { at: [x, y], w, h } = mask;
      const asked = one;
      void backstage.run({ now: EMPTY, room: [x, y, x + w, y + h], level: 0, what: { do: 'set', with: mask } }).then(({ lines }) => {
        asked.lines ??= lines;
        if (!gone) changed();
      }, () => void kept.delete(key));
    }
    if (!one.lines) return null;
    keep(key, one);
    const level = Math.round(Math.log2(camera.get().zoom * cell * Math.hypot(map[0]!, map[3]!)) * 2);
    if (one.level !== level) Object.assign(one, { level, thin: one.lines.filter((line) => line.length > 6).map((line) => thinned(line, Math.min(0.7, 0.3 / 2 ** (level / 2)))) });
    return { lines: one.thin, cell };
  }
  /** `edge`：能圈到哪，平面上的一圈。 */
  function drawn(area: PictureArea | Loop, map: readonly number[], edge: () => Point[] | null, ring: () => Point[] | null): Point[][] | null {
    let out: Point[][] = [];
    if (area.type === 'pixels') {
      const found = linesOf(area as Pixels, map);
      if (!found) return null;
      out = found.lines.map((line) => across(scaled(map, found.cell), line));
    } else {
      const points = ring();
      if (points) out = [points];
    }
    const outer = area.invert ? edge() : null;
    return outer ? [...out, outer] : out;
  }
  const photo = (docs: PictureDocs): Point[] | null => {
    const at = sight.box(docs, 'photo');
    return at && [[at[0], at[1]], [at[2], at[1]], [at[2], at[3]], [at[0], at[3]]];
  };
  return {
    layer(docs, layer) {
      const { area } = layer as PictureLayer;
      const found = area && sight.spread(docs, layer);
      if (!area || !found) return [];
      const { w, h } = sight.plane(docs);
      return drawn(area, found.map, () => (found.rider === null ? photo(docs) : [[0, 0], [w, 0], [w, h], [0, h]]), () => sight.ring(docs, layer));
    },
    loop: (docs, area) => drawn(area, sight.plane(docs).map, () => photo(docs), () => sight.loop(docs, area)),
    put(area, lines) {
      keep(keyOf(area), { lines, level: NaN, thin: [] });
    },
    stop() {
      gone = true;
      kept.clear();
    },
  };
}
