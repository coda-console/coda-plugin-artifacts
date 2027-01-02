// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、词表都是 editor-kit 的（`ask/`），这里交文档这一侧：说着的是哪一处、外面一圈是什么、一个词眼下有没有用、什么时候不能开。
 *
 * 一节、一张表浏览器选不出来，所以说着的那一处自己拿着，不看选区：开卡片时照手上选着的定，开着时点了、选了别处才换。
 * 存的是锚，和草稿、批注的锚一样登记给 tracker，跟着正文走；是哪一类每次照它现在在哪现认。
 */
import { createAsks, DOC_ASKS, DOC_WHOLE, type Useful } from '@openartifactsai/editor-kit/ask';
import { createAsk, type AskDesk, type AskSubject } from '@openartifactsai/editor-kit/ask/react';
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { CommentAsks, TextRange, TextTools } from '@openartifactsai/runtime';
import { sameRange } from './tracker.ts';

/** 插件的 `lib/markdown/useful.mjs`，宿主随文字上的算法一起递来：模块、页面、单测读同一份。 */
export interface AskCode {
  kindOf(places: readonly TextRange[], text: string): string;
  nameOf(places: readonly TextRange[], text: string): string;
  outer(places: readonly TextRange[], text: string): { kind: string; place: TextRange | null } | null;
  useful(id: string, places: readonly TextRange[], text: string): Useful;
  titleAt(position: number, text: string): TextRange | null;
}
export type DocTools = TextTools & { ask?: AskCode };

/** 文档的词表：一处最多四行，一行最多四个词。 */
export const ASKS = createAsks(DOC_ASKS, { ...DOC_WHOLE, most: { rows: 4, words: 4 } });
const WHOLE = '整篇';
/** 卡片上「外面一圈」那一颗写什么。 */
const SHORT: Record<string, string> = { whole: WHOLE, section: '这一节', table: '整张表', diagram: '整张图' };
/** 说着它们时画一个框，不给字垫底色：里面有标题、表格，垫出来一块一块的。 */
const FRAMED = new Set(['section', 'table']);

/** 说着的一处或几处；整篇的锚是空串。 */
export interface Said { anchor: string; others?: readonly string[] | undefined }

export interface DocAsk extends AskDesk<string> {
  /** 现在为什么不能开；能开是 `null`。 */
  refusal(): string | null;
  /** 卡片开着时在正文上点了、选了另一处：说的换成它。`null` 是整篇。 */
  point(range: TextRange | null): void;
  /** 正文、能不能开变了：说的是谁重认一遍，不能开了就收，写了一半的字留着。 */
  tick(): void;
  /** 说着的几处的锚；整篇是空的。 */
  places(): readonly string[];
  /** 一句话认出哪几个词，用不上的不算；改一句交过的话时问。 */
  asksIn(text: string, on: string, said: Said): CommentAsks;
}

export interface DocAskHost {
  comments: CommentsController<string>;
  code: AskCode;
  /** 现在的正文；没改过就是同一个字符串。 */
  text(): string;
  /** 一处的锚现在指着哪一段；没了是 `null`。 */
  rangeOf(anchor: string): TextRange | null;
  anchorOf(range: TextRange): string;
  /** 开卡片时手上的那一处：选着的字，或者光标停着的标题；没有是 `null`。 */
  hand(): TextRange | null;
  /** 眼前为什么不能请助手改；能是 `null`。 */
  refusal(): string | null;
  /** 人手上空着：等来的结果能换选中、开卡片。 */
  calm(): boolean;
  /** 开了：选蓝的字放掉，说着的那一处由卡片描。 */
  opening(): void;
  /** 说着的换了、收了（`null`）。`framed`：画一个框，不给字垫底色。 */
  held(said: Said | null, framed: boolean): void;
}

export function createDocAsk({ comments, code, text, rangeOf, anchorOf, hand, refusal, calm, opening, held }: DocAskHost): DocAsk {
  let said: Said = { anchor: '' };
  const placesOf = ({ anchor, others = [] }: Said): TextRange[] | null => {
    if (anchor === '') return [];
    const places = [anchor, ...others].flatMap((one) => rangeOf(one) ?? []);
    return places.length > 0 ? places : null;
  };
  /** 同一份正文、同一处，每样只算一次：卡片每画一回都问。 */
  let known: { text: string; who: string; kind: string; name: string; outer?: AskSubject<string> | null; words: Map<string, Useful> } | null = null;
  const about = (places: readonly TextRange[]): NonNullable<typeof known> => {
    const [now, who] = [text(), places.map(({ from, to }) => `${from}-${to}`).join()];
    if (known?.text !== now || known.who !== who) known = { text: now, who, kind: code.kindOf(places, now), name: code.nameOf(places, now), words: new Map() };
    return known;
  };
  const of = (anchor: string, others: readonly string[] = []): AskSubject<string> => {
    const more = others.length > 0 ? { others } : {};
    const places = placesOf({ anchor, others });
    // 说着的字没了：不替人换成整篇，没有词，只能打字。
    if (!places) return { kind: 'gone', name: comments.labelOf(anchor), anchor, ...more };
    const { kind, name } = about(places);
    return { kind, name, anchor, ...more };
  };
  const useful = (id: string, spot: Said): Useful => {
    const places = placesOf(spot);
    if (!places) return false;
    const { words } = about(places);
    let is = words.get(id);
    if (is === undefined) words.set(id, (is = code.useful(id, places, text())));
    return is;
  };
  const tell = (): void => {
    const { full } = ask.store.getState();
    held(full && { anchor: full.anchor, others: full.others }, full !== null && FRAMED.has(full.kind));
  };
  /** 说的换成它。先登记再认：一样的话有几处时，锚要在 tracker 里才说得准是哪一处。 */
  const take = (next: Said): void => {
    said = next;
    held(said, false);
  };
  const ask = createAsk<string>({
    comments, of, calm, useful, table: ASKS, whole: WHOLE,
    now: () => of(said.anchor, said.others),
    select(anchor, others) {
      take({ anchor, others });
      ask.follow();
    },
    outer(subject) {
      const places = placesOf(subject);
      if (!places) return { kind: 'whole', name: WHOLE, anchor: '' };
      const now = about(places);
      if (now.outer !== undefined) return now.outer;
      const found = code.outer(places, now.text);
      return (now.outer = found && { kind: found.kind, short: SHORT[found.kind]!, name: code.nameOf(found.place ? [found.place] : [], now.text), anchor: found.place ? anchorOf(found.place) : '' });
    },
  });
  ask.store.subscribe((state, before) => {
    if (state.full === before.full) return;
    if (!before.full) opening();
    tell();
  });
  const open = (): void => {
    if (refusal() !== null) return;
    const range = hand();
    take({ anchor: range ? anchorOf(range) : '' });
    ask.open(); // 「说一句」开着的话，它把说的换成那一处
  };
  return {
    ...ask, open, refusal,
    toggle: () => (ask.store.getState().full ? ask.close() : open()),
    point(range) {
      if (!ask.store.getState().full) return;
      const now = said.anchor === '' ? null : rangeOf(said.anchor);
      if (said.others?.length ? false : range === null ? said.anchor === '' : sameRange(range, now)) return;
      take({ anchor: range ? anchorOf(range) : '' });
      ask.follow();
    },
    tick() {
      if (!ask.store.getState().full) return;
      if (refusal() !== null) ask.close();
      else ask.follow();
    },
    places: () => (said.anchor === '' ? [] : [said.anchor, ...(said.others ?? [])]),
    asksIn: (words, on, spot) => ASKS.asksIn(words, on, (id) => useful(id, spot)),
  };
}
