// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 眼前的看法（角度、段和时刻、藏着、只看着）只有一份。照一条批注看的时候它是借来的：自己那一份整个放在这里，
 * 「回刚才的视角」拿回去；人自己藏、露了，眼前的就是自己的，借的作废。转、缩放、播、拖时刻不算。
 */
import type { ModelMatch, ModelShown, ModelTurn } from '@openartifactsai/runtime';
import { modelOf, type ModelCode, type Table } from './host.ts';

export interface Own {
  turn: ModelTurn;
  shown: ModelShown;
  /** 停着的那一刻和记它时那一份原件；不会动的没有。 */
  clip?: string;
  time?: number;
  src: string;
  /** 借的时候角度、藏着的动过（只动了时刻的，那句话另说）。 */
  turned: boolean;
}
export interface Borrow {
  /** 放着的自己那一份；眼前的就是自己的时候是 `null`。 */
  own(): Own | null;
  /** 眼前的换成借来的了。`before` 是动手之前的样子：头一次借放的是它，接着借放着的不换。 */
  lend(before: Omit<Own, 'turned'>, turned: boolean): void;
  /** 拿回自己那一份。 */
  back(): Own | null;
  /** 眼前这份成了自己的。 */
  settle(): void;
  /** 关掉再开：放回上次放着的。 */
  put(own: Own): void;
  /** 换了文件：放着的那份整份换成新的（{@link carriedOwn}）。 */
  carry(to: (own: Own) => Own): void;
}

export function newBorrow(): Borrow {
  let kept: Own | null = null;
  return {
    own: () => kept,
    lend(before, turned) {
      kept = kept ? { ...kept, turned: kept.turned || turned } : { ...before, turned };
    },
    back() {
      const was = kept;
      kept = null;
      return was;
    },
    settle() {
      kept = null;
    },
    put(own) {
      kept = own;
    },
    carry(to) {
      if (kept) kept = to(kept);
    },
  };
}

/**
 * 放着的那一份换到新文件上：藏着、只看着的换号，段的叫法问 `clipNow`（认不出是 ''），`src` 换成新原件的。
 * `found`：这两张表认件的结果。它记的原件不是 `before` 那一份的，「第N段」认不了。
 */
export function carriedOwn(code: ModelCode, own: Own, before: Table, after: Table, found: ModelMatch): Own {
  const from = code.view.sameSource(own, modelOf(before)) ? before : undefined;
  return {
    ...own,
    shown: code.shown.carryShown(own.shown, found, after).shown,
    ...(own.clip === undefined ? {} : { clip: code.view.clipNow(from, after, own.clip, found) }),
    src: modelOf(after).src.slice(0, 16),
  };
}

/* ---- 停在哪：两份各到 200 个号也要装进 4,096 字，号只写数字 ---- */

const PART = 'parts/';
export interface Stowed { hidden?: number[]; solo?: number[] }
export function stow({ hidden, solo }: ModelShown): Stowed {
  const numbers = (ids: readonly string[]): number[] => ids.map((id) => Number(id.slice(PART.length)));
  return { ...(hidden.length > 0 ? { hidden: numbers(hidden) } : {}), ...(solo.length > 0 ? { solo: numbers(solo) } : {}) };
}
/** 认不出的（从前写的是整条路径）当没有。号对不对得上由 `readShown` 认。 */
export function unstow(stowed: { hidden?: unknown; solo?: unknown }): { hidden: string[]; solo: string[] } {
  const paths = (list: unknown): string[] => (Array.isArray(list) ? list.filter(Number.isInteger).map((n) => `${PART}${n as number}`) : []);
  return { hidden: paths(stowed.hidden), solo: paths(stowed.solo) };
}
