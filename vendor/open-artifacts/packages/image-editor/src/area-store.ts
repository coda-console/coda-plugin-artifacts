// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上的一圈写成存得进文件的样子：没改过形状的框和圆是一圈点，当场就有；别的编成一张灰度 PNG 交上去，回来是它的编号。
 * 交好的那一张当场放进页面自己的架子，线也是手上现成的：画着的就是存下的那一份，不闪一下。
 */
import type { Backstage } from './area-back.ts';
import type { Ring } from './area-draft.ts';
import { linesOf } from './area-edge.ts';
import { lay, type Mask } from './area-mask.ts';
import type { Desk } from './desk.ts';
import type { Grid, Masks } from './masks.ts';
import type { Rims } from './rims.ts';
import { loopOf, type Loop } from './sight.ts';

export interface AreaStore {
  /** 不用交的当场回；要交的等它。同一张只交一次，没交成的再叫就再交。 */
  save(ring: Ring): Loop | Promise<Loop>;
  /** 先看着：这一张摆成要存的那个框，和交上去以后画出来的一格不差。 */
  laid(ring: Ring, px: string): { loop: Loop; grid: Grid };
}
export interface AreaStoreHost {
  desk: Pick<Desk, 'layers'>;
  backstage: Pick<Backstage, 'pack'>;
  masks: Pick<Masks, 'put'>;
  rims: Pick<Rims, 'put'>;
}

/** 没存成，怎么跟人说。 */
export const unsaved = (error: unknown, what: string): string => ((error as { code?: string }).code === 'unavailable' ? `没连上，${what}` : `${what}：${(error as Error).message}`);

export function createAreaStore({ desk, backstage, masks, rims }: AreaStoreHost): AreaStore {
  const going = new WeakMap<Mask, Promise<Loop & { type: 'pixels' }>>();
  function laid({ mask, cell, box, invert }: Pick<Ring, 'mask' | 'cell' | 'box' | 'invert'>, px: string): { loop: Loop & { type: 'pixels' }; grid: Grid } {
    const { at: [x, y], w, h, data } = lay(mask, box);
    return { loop: { type: 'pixels', px, box: [x * cell, y * cell, w * cell, h * cell], of: [w, h], ...(invert ? { invert: true } : {}) }, grid: { w, h, data } };
  }
  async function send({ mask, cell, box }: Ring): Promise<Loop & { type: 'pixels' }> {
    const { key } = await desk.layers.upload(new Blob([await backstage.pack(mask, box)], { type: 'image/png' }), { as: 'mask' });
    const { loop, grid } = laid({ mask, cell, box, invert: false }, key);
    masks.put(key, grid);
    rims.put(loop, linesOf(mask));
    return loop;
  }
  return {
    laid,
    save(ring) {
      const { area, mask, invert } = ring;
      if (area) return loopOf(area, invert);
      let one = going.get(mask);
      if (!one) {
        one = send(ring);
        going.set(mask, one);
        one.catch(() => going.delete(mask));
      }
      return one.then((loop): Loop => (invert ? { ...loop, invert: true } : loop));
    },
  };
}
