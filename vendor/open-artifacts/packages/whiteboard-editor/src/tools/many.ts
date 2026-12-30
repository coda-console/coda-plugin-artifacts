// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 多选：点一下加上、去掉，拖一个框只加不减，不挪东西、不进去、不打开。加减的是选中的几样，还是写着的那句话说的几样，
 * 由批注那边认（`collab/many.ts` 接在这里），画的、按的只看这里的状态，不分。
 */
import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';
import { useSelection } from '../state/selection.ts';

export interface ManyState {
  /** 正在加减。 */
  on: boolean;
  /** 开着的那句话说的几样整样的东西；没在写、说的不是整样的，是 `null`。 */
  said: readonly ElementId[] | null;
  /** 给那句话加的时候正框着的几样，松手才算。 */
  framed: readonly ElementId[];
  /** 键盘走到的那一样。 */
  focus: ElementId | null;
}

export const useMany = create<ManyState>()(() => ({ on: false, said: null, framed: [], focus: null }));

export interface ManyDesk {
  /** `fresh`：框过一次进来的，一律给选中的几样加，不管有没有写着的话。 */
  start(fresh: boolean): void;
  /** 加上这几样，已经在的不动。 */
  add(ids: readonly ElementId[]): void;
  /** 点了一样（连同它那一组）：都在就去掉，不然加上缺的。 */
  toggle(id: ElementId): void;
}
let desk: ManyDesk | null = null;
export function connectManyDesk(next: ManyDesk): () => void {
  desk = next;
  return () => {
    if (desk === next) desk = null;
  };
}

export const pickingMany = (): boolean => useMany.getState().on;
/** 列里现在是哪几样。 */
export const manyIds = (): readonly ElementId[] => useMany.getState().said ?? useSelection.getState().ids;
export const startMany = (fresh = false): void => desk?.start(fresh);
export const addMany = (ids: readonly ElementId[]): void => desk?.add(ids);
export const toggleMany = (id: ElementId): void => desk?.toggle(id);
