// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 开合的规矩（docs/design.md「最多两级」），不碰界面：同时最多一层、一块。外框的画法只照这里的结果画。
 *
 * - 开一层顶掉上一层；再点同一颗收掉。
 * - 开一块顶掉上一块；开别的块时，弹出去的面板一起收回。`+` 那一层随着收：块停在底边时 `+` 不在了，那一层没处摆。
 * - Esc、点旁边：先收层，再收块（点旁边只收层）。
 * - 去了内容上：收层；窄的时候连块也收。
 * - 看旧版本：进去那一下层和块都收；说的就是眼前那一版的块（`keep`）留着。
 * - 没有人交过内容的块打不开；正开着的块被撤走就关。
 */
import type { BlockId, ChromeState, Layer } from './index.ts';

export interface RuleState extends Omit<ChromeState, 'away' | 'tucked'> {
  /** 交过内容的块。 */
  has: readonly BlockId[];
}

export type RuleEvent =
  | { type: 'layer'; layer: Layer }
  | { type: 'drop-layer' }
  | { type: 'open'; block: BlockId }
  | { type: 'toggle'; block: BlockId }
  | { type: 'offer'; block: BlockId }
  | { type: 'withdraw'; block: BlockId }
  | { type: 'pop'; popped: boolean; wide: boolean }
  | { type: 'close' }
  | { type: 'outside' }
  | { type: 'went'; wide: boolean }
  | { type: 'review'; on: boolean; keep?: BlockId };

export const initialState: RuleState = { layer: null, block: null, popped: false, reviewing: false, has: [] };

export const sameLayer = (a: Layer | null, b: Layer | null): boolean =>
  a === b || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && a.tool === b.tool);

/** 摆在 ＋ 上的：它铺开的那一层，和从那里面再点出来的。 */
export const onAdd = (layer: Layer | null): boolean => layer === 'add' || (typeof layer === 'object' && layer?.add === true);

/** 规矩。没有变化时原样回答 `s`（画法靠它省掉重画）。 */
export function step(s: RuleState, e: RuleEvent): RuleState {
  switch (e.type) {
    case 'layer':
      return sameLayer(s.layer, e.layer) ? s : { ...s, layer: e.layer };
    case 'drop-layer':
    case 'outside':
      return s.layer === null ? s : { ...s, layer: null };
    case 'open':
      if (!s.has.includes(e.block) || s.block === e.block) return s;
      return { ...s, block: e.block, popped: false, layer: onAdd(s.layer) ? null : s.layer };
    case 'toggle':
      if (s.block === e.block) return { ...s, block: null, popped: false };
      return step(s, { type: 'open', block: e.block });
    case 'offer':
      return s.has.includes(e.block) ? s : { ...s, has: [...s.has, e.block] };
    case 'withdraw': {
      if (!s.has.includes(e.block)) return s;
      const has = s.has.filter((b) => b !== e.block);
      return s.block === e.block ? { ...s, has, block: null, popped: false } : { ...s, has };
    }
    case 'pop': {
      // 只有调整面板能弹出去，而且只在宽的时候。
      const popped = e.popped && e.wide && s.block === 'tune';
      return popped === s.popped ? s : { ...s, popped };
    }
    case 'close':
      if (s.layer !== null) return { ...s, layer: null };
      return s.block === null ? s : { ...s, block: null, popped: false };
    case 'went': {
      const block = e.wide ? s.block : null;
      if (s.layer === null && block === s.block) return s;
      return { ...s, layer: null, block, popped: block === null ? false : s.popped };
    }
    case 'review':
      if (s.reviewing === e.on) return s;
      if (!e.on) return { ...s, reviewing: false };
      return s.block !== null && s.block === e.keep ? { ...s, reviewing: true, layer: null } : { ...s, reviewing: true, layer: null, block: null, popped: false };
  }
}
