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
  /** 等它到。取不到是 `null`。 */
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
}

const RETRY_MS = [250, 1000, 3000];
const pxOf = (area: PictureArea | undefined): string | null => (area?.type === 'pixels' ? area.px : null);

export function createMasks({ layers, budget, arrived, failed }: MasksHost): Masks {
  const { doc } = layers.code;
  const halt = new AbortController();
  const { signal } = halt;
  const got = new Map<string, Grid>(); // 先用过的在前
  const going = new Map<string, Promise<Grid | null>>();
  const refused = new Set<string>();

  async function fetch(px: string): Promise<Grid | null> {
    for (let tries = 0; ; tries += 1) {
      try {
        const { w, h, data } = await decodeGrey(await layers.bytes(px, { signal }));
        return { w, h, data };
      } catch (error) {
        if (signal.aborted) return null;
        const passing = ['unavailable', 'conflict'].includes((error as { code?: string }).code ?? '');
        if (!passing || tries >= RETRY_MS.length) {
          refused.add(px);
          failed((error as Error).message);
          return null;
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS[tries]));
        if (signal.aborted) return null;
      }
    }
  }
  function ask(px: string): Promise<Grid | null> {
    const had = got.get(px);
    if (had || refused.has(px) || signal.aborted) return Promise.resolve(had ?? null);
    if (!going.has(px)) going.set(px, fetch(px).then((grid) => {
      going.delete(px);
      if (signal.aborted) return null;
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
    wait: (area) => Promise.resolve(pxOf(area)).then((px) => (px === null ? null : ask(px))),
    put(px, grid) {
      refused.delete(px);
      if (!got.has(px)) got.set(px, grid);
    },
    drop: (px) => void got.delete(px),
    keep(docs) {
      const used = new Set([...docs.values()].map((layer) => pxOf((layer as PictureLayer).area)));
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
