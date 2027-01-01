// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 点一下去问模块：那一处是哪一样东西。只发这一点，不带以前点过的、手上的圈；「减一块」要几种大小都要，由草稿挑。 */
import type { LayersCapability } from '@openartifactsai/runtime';
import type { Asked, Found, Picked } from './area-draft.ts';
import type { Desk } from './desk.ts';
import type { PickGate } from './pick-gate.ts';

/** 这一下没做成，不是没认出来。 */
export const LOST = '这一下没做成，再点一下';
const LARGE = '这台电脑内存不够认这一张，拖个框圈上';

/** 去认一次。作废了的回什么都行，草稿不看。`gone`：模块说点选没下（409）。 */
export type PickAsk = (asked: Asked) => Promise<Picked | 'gone'>;
type Layers = Pick<LayersCapability, 'made' | 'bytes'>;

export const createPickAsk = (desk: Pick<Desk, 'paper'> & { layers: Layers }): PickAsk => async ({ photo, mode, signal }) => {
  const { layers } = desk;
  try {
    const answer = await layers.made({ do: 'pick', src: desk.paper()!.src, on: [photo!], ...(mode === 'sub' ? { every: true } : {}) }, { signal });
    const areas = 'areas' in answer ? answer.areas.map(({ area }) => area) : 'area' in answer && answer.area ? [answer.area] : [];
    const sheets = areas.map(({ box, of, px }): Found => ({ box, of, png: () => layers.bytes(px, { signal }) }));
    if (!sheets[0]) return null;
    // 头一张总要用，跟着取来：「稍等」说到它来为止
    const first = await sheets[0].png();
    return { sheets: [{ ...sheets[0], png: async () => first }, ...sheets.slice(1)] };
  } catch (error) {
    const { code } = error as { code?: string };
    return code === 'need_model' ? 'gone' : { why: code === 'too_large' ? LARGE : LOST };
  }
};

/** 拿起「圈一块」、点选又下好了，就先让模块看一遍照片，头一下快些：不等它，没看成也不说。回答的函数每次重画叫一下。 */
export function createSeer(desk: Pick<Desk, 'paper' | 'hand'> & { layers: Layers }, gate: Pick<PickGate, 'way'>): () => void {
  let seen: string | null = null;
  return () => {
    const src = desk.hand.get().tool === 'area' && gate.way() === 'ready' ? desk.paper()?.src ?? null : null;
    if (src === seen) return;
    seen = src;
    if (src !== null) void desk.layers.made({ do: 'pick', src }).catch(() => {});
  };
}
