// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交三维这一侧：选着的是谁、一个词眼下有没有用、什么时候不能开、画面怎么让开它。
 *
 * 说着的那几件写成 `{ part, src }`，点出来的多带那一点；从哪看、哪一刻不写在里头（转一下就变了），交的时候由批注那一层照此刻补上。
 */
import type { Useful } from '@openartifactsai/editor-kit/ask';
import { createAsk, watchCover, type AskDesk, type AskSubject } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { ModelCode, Table } from './host.ts';
import type { Picked } from './picked.ts';
import { ASKS, MOST, partsIn, peek, WHOLE } from './remarks.ts';
import type { Stage } from './stage.ts';

export interface ModelAsk extends AskDesk<string> {
  /** 现在为什么不能开；能开是 `null`。 */
  refusal(): string | null;
  /** 手上的、画面的变了：说的是谁跟着换；不能开了就收，写了一半的字留着。 */
  tick(): void;
  /** 「说一句」开着时点了另一件：说的换成它。没开着是 `false`。 */
  turnTo(anchor: string): boolean;
}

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
  const no = (): string | null => refusal() ?? tooMany();
  const open = (): void => {
    if (no() !== null) return;
    opening();
    ask.open();
  };
  return {
    ...ask, open, refusal: no,
    toggle: () => (ask.store.getState().full ? ask.close() : open()),
    tick() {
      if (ask.store.getState().full && no() !== null) {
        ask.close();
        const many = refusal() === null ? tooMany() : null; // 别的几样画面上自己说着
        if (many !== null) hint(many);
      } else ask.follow();
    },
    turnTo(anchor) {
      const { open: writing } = comments.store.getState();
      if (writing === null || refusal() !== null) return false;
      return ask.turn(comments.adapter.many?.now?.(anchor) ?? anchor);
    },
  };
}

/** 盖住的变了这么多才重新摆一次画面：写字时卡片一行一行地长，画面别跟着抖。 */
const SHIFT = 20;

export interface Room {
  /** 底下那张卡片盖住内容多高，算进画面四边留的地方（`StageHost.insets`）。 */
  covers(): number;
  look(): void;
  stop(): void;
}
/** 画面在卡片上面那一块里重新摆，和面板打开时一样；凑近着看、说着的那几件还露不出来，就凑到头一件跟前。 */
export function makeRoom({ ask, chrome, content, stage, touch }: { ask: ModelAsk; chrome: Chrome; content: HTMLElement; stage: Stage; touch: boolean }): Room {
  let covered = 0;
  let about = '';
  function expose(): void {
    const world = stage.world();
    const { full } = ask.store.getState();
    const parts = full && world ? partsIn(full).flatMap((id) => world.part(id) ?? []) : [];
    if (covered === 0 || parts.length === 0 || stage.gliding()) return;
    const seen = parts.some((part) => {
      const box = stage.frame(part);
      const [x, y] = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : [-1, -1];
      return x > 0 && x < stage.eye.w && y > 0 && y < stage.eye.h - covered;
    });
    if (!seen) stage.closeTo(parts[0]!);
  }
  function look(): void {
    const { full } = ask.store.getState();
    const now = full && (touch || !chrome.layout.get().wide) ? cover.height() : 0;
    const who = full ? partsIn(full).join() : '';
    const same = now === covered || (now !== 0 && covered !== 0 && Math.abs(now - covered) < SHIFT);
    if (same && who === about) return;
    about = who;
    if (!same) {
      covered = now;
      stage.again();
    }
    requestAnimationFrame(() => requestAnimationFrame(expose)); // 等画面照新的四边画过一帧
  }
  const cover = watchCover(content, look);
  return {
    covers: () => covered,
    look() {
      cover.look();
      look();
    },
    stop: cover.stop,
  };
}
