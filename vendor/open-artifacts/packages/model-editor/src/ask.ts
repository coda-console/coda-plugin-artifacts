// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交三维这一侧：选着的是谁、一个词眼下有没有用、什么时候不能开、画面怎么让开它。
 *
 * 说着的那几件写成 `{ part, src }`，点出来的多带那一点；从哪看、哪一刻不写在里头（转一下就变了），交的时候由批注那一层照此刻补上。
 */
import type { Useful } from '@openartifactsai/editor-kit/ask';
import { createAsk, gated, makeRoom, type AskSubject, type GatedAsk, type Room } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { ModelCode, Table } from './host.ts';
import type { Picked } from './picked.ts';
import { ASKS, MOST, partsIn, peek, WHOLE } from './remarks.ts';
import type { Stage } from './stage.ts';

export type ModelAsk = GatedAsk<string>;

export interface ModelAskHost {
  comments: CommentsController<string>;
  code: Pick<ModelCode, 'ask'>;
  picked: Pick<Picked, 'hand' | 'clear'>;
  /** 存着的那份零件表，带着人改过的，面板试着的不在里头。 */
  docs(): Table;
  nameOf(part: string): string | null;
  /** 眼前的这一份为什么不能请助手改；能是 `null`。 */
  refusal(): string | null;
  /** 人手上空着：等来的结果能换选中、开卡片。 */
  calm(): boolean;
  /** 要开了：播着的停下，工具放下。 */
  opening(): void;
  hint(text: string): void;
}

/** 说的是谁，不带从哪看、哪一刻。 */
function plain(anchor: string): string {
  const place = peek(anchor);
  if (!place) return '';
  const { part, src, point, normal } = place;
  return JSON.stringify({ part, ...(point ? { point } : {}), ...(normal ? { normal } : {}), ...(src === undefined ? {} : { src }) });
}

export function createModelAsk({ comments, code, picked, docs, nameOf, refusal, calm, opening, hint }: ModelAskHost): ModelAsk {
  const of = (anchor: string, others: readonly string[] = []): AskSubject<string> => {
    const parts = partsIn({ anchor, others });
    const name = parts.length === 0 ? WHOLE.whole : nameOf(parts[0]!) ?? comments.labelOf(anchor);
    return { kind: code.ask.kindOf(parts), name: parts.length > 1 ? `${name} 等 ${parts.length} 件` : name, anchor, ...(others.length > 0 ? { others } : {}) };
  };
  /** 一份表、一组选着的，每个词只算一次：卡片每一帧都重画。 */
  let known: { of: Table; who: string; words: Map<string, Useful> } | null = null;
  function useful(id: string, parts: readonly string[]): Useful {
    const [table, who] = [docs(), parts.join()];
    if (known?.of !== table || known.who !== who) known = { of: table, who, words: new Map() };
    let is = known.words.get(id);
    if (is === undefined) known.words.set(id, (is = code.ask.useful(id, parts, table)));
    return is;
  }
  const chosen = (): number => picked.hand.read().length;
  const tooMany = (): string | null => (chosen() > MOST ? `选了 ${chosen()} 件，一次最多说 ${MOST} 件` : null);
  const ask = createAsk<string>({
    comments, of, calm, table: ASKS, whole: WHOLE.whole,
    now() {
      const [anchor = '', ...others] = picked.hand.read().map((one) => plain(one.anchor));
      return of(anchor, others);
    },
    select(anchor, others = []) {
      const anchors = [anchor, ...others].map(plain).filter((one) => one !== '');
      if (anchors.length === 0) picked.clear();
      else comments.picks!.pick(anchors);
    },
    useful: (id, subject) => useful(id, partsIn(subject)),
  });
  return gated(ask, { refusal, tooMany, opening, hint });
}

/** 画面在卡片上面那一块里重新摆，和面板打开时一样；凑近着看、说着的那几件还露不出来，就凑到头一件跟前。 */
export function modelRoom({ ask, chrome, content, stage, touch }: { ask: ModelAsk; chrome: Chrome; content: HTMLElement; stage: Stage; touch: boolean }): Room {
  function expose(): void {
    const world = stage.world();
    const { full } = ask.store.getState();
    const parts = full && world ? partsIn(full).flatMap((id) => world.part(id) ?? []) : [];
    if (room.covers() === 0 || parts.length === 0 || stage.gliding()) return;
    const seen = parts.some((part) => {
      const box = stage.frame(part);
      const [x, y] = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : [-1, -1];
      return x > 0 && x < stage.eye.w && y > 0 && y < stage.eye.h - room.covers();
    });
    if (!seen) stage.closeTo(parts[0]!);
  }
  const room = makeRoom({
    ask, chrome, content, touch, again: stage.again, who: (said) => partsIn(said).join(),
    expose: () => void requestAnimationFrame(() => requestAnimationFrame(expose)), // 等画面照新的四边画过一帧
  });
  return room;
}
