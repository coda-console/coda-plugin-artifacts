// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「请助手做」什么时候开得了，开着时变成开不了的怎么收：三维、音乐、文档、网页都一样。白板还要看正在挑、正在框选，图片会去圈一块，各写各的。 */
import type { AskDesk } from './ask.ts';

export interface GateHost {
  /** 眼前这一份为什么不能请助手做，画面上自己说着；能是 `null`。 */
  refusal(): string | null;
  /** 手上选的比一句话能说的多：怎么说；没超是 `null`。开着时变成这样的，收的时候用 `hint` 说。 */
  tooMany?(): string | null;
  hint?(text: string): void;
  /** 要开了：手上正做着的放下，说着的定下来。 */
  opening?(): void;
}

export interface GatedAsk<A> extends AskDesk<A> {
  /** 现在为什么不能开；能开是 `null`。 */
  refusal(): string | null;
  /** 手上的、画面的变了：说的是谁跟着换；不能开了就收，写了一半的字留着。 */
  tick(): void;
  /** 「说一句」开着时点了另一处：说的换成它。没开着是 `false`。 */
  turnTo(anchor: A): boolean;
}

export function gated<A>(ask: AskDesk<A>, { refusal, tooMany = () => null, hint, opening }: GateHost): GatedAsk<A> {
  const { comments } = ask.host;
  const no = (): string | null => refusal() ?? tooMany();
  const open = (): void => {
    if (no() !== null) return;
    opening?.();
    ask.open();
  };
  return {
    ...ask, open, refusal: no,
    toggle: () => (ask.store.getState().full ? ask.close() : open()),
    tick() {
      if (!ask.store.getState().full) return;
      if (no() === null) return ask.follow();
      ask.close();
      const many = refusal() === null ? tooMany() : null;
      if (many !== null) hint?.(many);
    },
    turnTo(anchor) {
      if (comments.store.getState().open === null || refusal() !== null) return false;
      return ask.turn(comments.adapter.many?.now?.(anchor) ?? anchor);
    },
  };
}
