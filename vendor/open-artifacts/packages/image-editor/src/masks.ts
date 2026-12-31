// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 按像素存的圈：一张张蒙版取来、解开，一格一个字节。合成、小图、描边、「改圈」都从这里拿，同一张只有一份。
 * 手上刚做好的直接放进来（{@link Masks.put}）：画着的就是存下的那一份，不用等它绕一圈回来。
 */
import type { LayersCapability, PictureArea, PictureDocs, PictureLayer } from '@openartifactsai/runtime';
import { decodeGrey } from './png.ts';

/** 0～255，一格一个。换了样子就是另一个对象：画过的、描过的都照它是不是同一个认。 */
export interface Grid { w: number; h: number; data: Uint8Array }
type Ringed = { area?: PictureArea | undefined };

export interface Masks {
  /** 这一层圈的那一张。不是按像素存的、还没到的是 `null`；没到的顺手去取。 */
  of(layer: Ringed): Grid | null;
  /** 有看得见的一层，它那一张还在路上。 */
  coming(docs: PictureDocs): boolean;
  /** 人按了一下，等它到。说过没有的再问一回。取不到、等满了还没到是 `null`：没到的后台接着取。 */
  wait(area: PictureArea): Promise<Grid | null>;
  put(px: string, grid: Grid): void;
  drop(px: string): void;
  /** 眼前这一份用着的不丢，别的多了从最久没用的丢起。 */
  keep(docs: PictureDocs): void;
  settled(): boolean;
  stop(): void;
}
export interface MasksHost {
  layers: Pick<LayersCapability, 'bytes' | 'code'>;
  /** 用不着的最多还留多少格。 */
  budget: number;
  arrived(): void;
  failed(message: string): void;
  /** 毫秒：一时取不到的隔多久再取（最后一个一直用下去），人最多等多久。 */
  waits?: { retry: readonly number[]; person: number };
}

const WAITS = { retry: [250, 1000, 3000, 5000], person: 5000 };
const pxOf = (area: PictureArea | undefined): string | null => (area?.type === 'pixels' ? area.px : null);

export function createMasks({ layers, budget, arrived, failed, waits = WAITS }: MasksHost): Masks {
  const { doc } = layers.code;
  const halt = new AbortController();
  const { signal } = halt;
  const got = new Map<string, Grid>(); // 先用过的在前
  const going = new Map<string, Promise<Grid | null>>();
  /** 明确说没有的。断网、在忙不算：接着取，算还在路上。 */
  const refused = new Set<string>();
  /** 还在取、可没人用了的：歇完这一回就不接着取。 */
  const left = new Set<string>();

  async function fetch(px: string): Promise<Grid | null> {
    for (let tries = 0; ; tries += 1) {
      try {
        const { w, h, data } = await decodeGrey(await layers.bytes(px, { signal }));
        return { w, h, data };
      } catch (error) {
        if (signal.aborted) return null;
        const passing = ['unavailable', 'conflict'].includes((error as { code?: string }).code ?? '');
        if (!passing) {
          refused.add(px);
          failed((error as Error).message);
          return null;
        }
        await new Promise((resolve) => setTimeout(resolve, waits.retry[Math.min(tries, waits.retry.length - 1)]));
        if (signal.aborted || left.has(px)) return null;
        if (got.has(px)) return got.get(px)!; // 等的时候手上放进来了
      }
    }
  }
  function ask(px: string, again = false): Promise<Grid | null> {
    const had = got.get(px);
    left.delete(px);
    if (had || (refused.has(px) && !again) || signal.aborted) return Promise.resolve(had ?? null);
    if (!going.has(px)) going.set(px, fetch(px).then((grid) => {
      going.delete(px);
      if (signal.aborted) return null;
      if (grid) refused.delete(px);
      if (grid && !got.has(px)) got.set(px, grid);
      arrived();
      return got.get(px) ?? null;
    }));
    return going.get(px)!;
  }
  return {
    of({ area }) {
      const px = pxOf(area);
      if (px === null) return null;
      if (!got.has(px)) void ask(px);
      return got.get(px) ?? null;
    },
    coming: (docs) => [...docs].some(([path, layer]) => {
      const px = path.startsWith('layers/') ? pxOf((layer as PictureLayer).area) : null;
      return px !== null && !got.has(px) && !refused.has(px) && doc.shown(docs, layer as PictureLayer, path.slice(7));
    }),
    async wait(area) {
      const px = pxOf(area);
      if (px === null) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waits.person); });
      return Promise.race([ask(px, true), late]).finally(() => clearTimeout(timer));
    },
    put(px, grid) {
      refused.delete(px);
      if (!got.has(px)) got.set(px, grid);
    },
    drop: (px) => void got.delete(px),
    keep(docs) {
      const used = new Set([...docs.values()].map((layer) => pxOf((layer as PictureLayer).area)));
      for (const px of going.keys()) used.has(px) ? left.delete(px) : left.add(px);
      let spare = 0;
      for (const [px, { w, h }] of [...got].reverse()) {
        if (used.has(px)) {
          const grid = got.get(px)!;
          got.delete(px);
          got.set(px, grid);
        } else if ((spare += w * h) > budget) got.delete(px);
      }
    },
    settled: () => going.size === 0,
    stop() {
      halt.abort();
      got.clear();
    },
  };
}
