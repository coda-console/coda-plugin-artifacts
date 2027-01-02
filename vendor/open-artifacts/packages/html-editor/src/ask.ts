// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、词表、小条都是 editor-kit 的（`ask/`），这里交网页这一侧：选着的是谁、一个词眼下有没有用、什么时候不能开、
 * 画面怎么让开它、小条贴着哪。说着的是哪一类、外面一圈、用不用得上，问的是模块那一份算法（`page.tools.ask`，lib/html/useful.mjs）。
 *
 * 说着的就是手上选中的那一处（`pointing.ts`）、几处（批注那边的 `chosen`），这里不另记一份。
 */
import { createAsks, PAGE_ASKS, PAGE_WHOLE } from '@openartifactsai/editor-kit/ask';
import { createAsk, gated, watchCover, type AskSubject, type GatedAsk } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import type { CommentThread, PageShown } from '@openartifactsai/runtime';
import { watched, type Old, type Panels, type Pointing, type Watched } from './desk.ts';
import type { Page, Placed, Rect as Box } from './page.ts';
import type { Remarks } from './remarks.ts';

export const ASKS = createAsks(PAGE_ASKS, PAGE_WHOLE);
export const WHOLE_NAME = '整页';

/** 一份文字、一个问题只算一次：卡片每一帧都重画，问一回要把整页读一遍。 */
function once<T>(page: Pick<Page, 'file'>): (key: string, answer: (text: string) => T) => T {
  let known: { text: string; answers: Map<string, T> } | null = null;
  return (key, answer) => {
    const { text } = page.file();
    if (known?.text !== text) known = { text, answers: new Map() };
    let is = known.answers.get(key);
    if (is === undefined) known.answers.set(key, (is = answer(text)));
    return is;
  };
}

/** 一个词眼下用不用得上。`anchors`：说着的那几处，整页的是空串。 */
export function usefulOn(page: Page): (id: string, anchors: readonly string[]) => boolean {
  const ask = once<boolean>(page);
  return (id, anchors) => {
    const said = anchors.filter((one) => one !== '');
    return ask(`${id}\n${said.join('\n')}`, (text) => page.tools.ask.useful(id, said, text));
  };
}

export type PageAsk = GatedAsk<string>;

export interface PageAskHost {
  remarks: Remarks;
  page: Page;
  pointing: Pointing;
  old: Old;
  panels: Panels;
}

export function createPageAsk({ remarks, page, pointing, old, panels }: PageAskHost): PageAsk {
  const { comments } = remarks;
  const store = comments.store;
  const said = (anchor: string, others: readonly string[] = []): string[] => [anchor, ...others].filter((one) => one !== '');
  const named = once<{ kind: string; name: string }>(page);
  const of = (anchor: string, others: readonly string[] = []): AskSubject<string> => {
    const anchors = said(anchor, others);
    const { kind, name } = named(anchors.join('\n'), (text) => ({ kind: page.tools.ask.kindOf(anchors, text), name: page.tools.ask.nameOf(anchors, text) }));
    return { kind, name, anchor, ...(others.length > 0 ? { others } : {}) };
  };
  const useful = usefulOn(page);
  const outward = once<{ up: string | null }>(page);
  const refusal = (): string | null => (old.get().n !== null ? '正在看旧版本，回到现在再改' : null);
  const ask = gated(createAsk<string>({
    comments, of, table: ASKS, whole: WHOLE_NAME,
    now() {
      const [first, ...others] = store.getState().chosen.map((one) => one.anchor);
      return first !== undefined && others.length > 0 ? of(first, others) : of(pointing.get().picked?.anchor ?? '');
    },
    select(anchor, others = []) {
      const anchors = said(anchor, others);
      const { draft, setDraft, chosen } = store.getState();
      if (draft !== null) setDraft(null);
      if (anchors.length > 1) {
        // 先放下单选的：没在指的时候放下它会连选着的几处一起放。
        pointing.drop();
        comments.picks!.pick(anchors);
        return;
      }
      if (chosen.length > 0) comments.picks!.pick([]);
      if (anchors.length === 0) pointing.drop();
      else if (pointing.get().picked?.anchor !== anchors[0]) pointing.hold(anchors[0]!);
    },
    useful: (id, { anchor, others }) => useful(id, said(anchor, others)),
    outer({ anchor, others }) {
      if (others?.length || anchor === '') return null;
      const { up } = outward(anchor, (text) => ({ up: page.tools.ask.outer(anchor, text) }));
      return up === null ? null : { ...of(up), short: '大一圈' };
    },
    calm: () => old.get().n === null && !store.getState().adding && !panels.get().source?.title?.(),
  }), { refusal });

  /** 手上的、文件变了：各路自己先换完锚，再看说的是谁。 */
  let due = false;
  const later = (): void => {
    if (due) return;
    due = true;
    queueMicrotask(() => {
      due = false;
      ask.tick();
    });
  };
  /**
   * 卡片在说哪几处，归卡片管；「指一处」只管还能不能再挑。能不能挑一变（他关了又开、整套收起、网页停了又跑起来），
   * 手上会放空：说着的那几处当场拿回来，赶在 `later` 之前，话就不会跟去整页。
   */
  let { on: wasOn, able: wasAble } = pointing.get();
  function keep(): void {
    const { full } = ask.store.getState();
    if (full && said(full.anchor, full.others).length > 0 && refusal() === null) ask.host.select(full.anchor, full.others);
  }
  /** 是开卡片替他指上的：收起来还回去。他自己关过，就不算了。 */
  let lent = false;
  /** 卡片开着，点就是选：没在指就先指上。网页停着就指不了。 */
  function lend(): void {
    if (pointing.get().on) return;
    pointing.point(true);
    lent = pointing.get().on;
  }
  function giveBack(): void {
    if (lent) return pointing.point(false);
    if (pointing.get().on) return;
    // 没在指的时候，手上那几处是这张卡片留着的。
    if (store.getState().chosen.length > 0) comments.picks!.pick([]);
    pointing.drop();
  }
  const stops = [
    pointing.subscribe(({ on, able }) => {
      if (!on) lent = false;
      const turned = on !== wasOn || able !== wasAble;
      [wasOn, wasAble] = [on, able];
      if (turned) keep();
      later();
    }),
    old.subscribe(later),
    page.on('file', later),
    store.subscribe((now, before) => {
      if (now.chosen !== before.chosen) later();
    }),
    ask.store.subscribe((now, before) => {
      if (!before.full && now.full) lend();
      else if (before.full && !now.full) giveBack();
    }),
  ];
  return {
    ...ask,
    stop() {
      for (const stop of stops.splice(0)) stop();
      ask.stop();
    },
  };
}

/** 说着的那一处和卡片之间至少留这么宽，和网页顶上也是。 */
const CLEAR = 8;

/**
 * 窄处底边那张盖着网页下半截：说着的那一处在它底下就滚上来，网页到头了整块往上挪。
 * 只在换了说的是谁、卡片高矮变了的时候动，人自己滚走的不拉回来。
 */
export function makeRoom({ ask, remarks, page, chrome, content, touch }: { ask: PageAsk; remarks: Remarks; page: Page; chrome: Chrome; content: HTMLElement; touch: boolean }): { stop(): void } {
  let done = '';
  /** 换过了还没挪：等量到它在哪。 */
  let pending = false;
  function look(): void {
    cover.look();
    const { full } = ask.store.getState();
    const anchor = full && (touch || !chrome.layout.get().wide) ? full.anchor : '';
    const height = anchor === '' ? 0 : cover.height();
    const now = `${anchor}\n${Math.round(height / 20)}`;
    if (now !== done) {
      done = now;
      pending = height > 0;
      remarks.about(anchor);
      // 等这一处量出来。
      requestAnimationFrame(() => requestAnimationFrame(move));
    } else move();
  }
  function move(): void {
    const at = remarks.spot.get().at;
    if (!pending || !at) return;
    pending = false;
    void uncover(at, cover.height());
  }
  /** 还差多少露出来；露着的、比留得出的地方还高的（顶已经到头）不动。 */
  const under = (at: Box, top: number): number => Math.min(at.y + at.height - top + CLEAR, at.y - page.box().top - CLEAR);
  async function uncover(at: Box, height: number): Promise<void> {
    const top = content.getBoundingClientRect().bottom - height;
    const by = under(at, top);
    if (by <= 1 || !(await remarks.clear(at.y + at.height - by))) return;
    const now = remarks.spot.get().at;
    if (now && ask.store.getState().full) remarks.raise(Math.min(under(now, top), page.box().bottom - top), top);
  }
  const cover = watchCover(content, look);
  const later = (): void => void requestAnimationFrame(look);
  const stops = [ask.store.subscribe(later), remarks.spot.subscribe(move), chrome.layout.subscribe(later)];
  return {
    stop() {
      cover.stop();
      for (const stop of stops) stop();
    },
  };
}

export interface StripPlaces extends Watched<{ n: number }> {
  /** 一条批注说着的那一处在页面的哪儿；整页的、看不见的是 `null`。 */
  rectOf(thread: CommentThread): Rect | null;
  stop(): void;
}

/** 小条、助手指出来的紫框贴着那一处摆：跟着量它们在哪。 */
export function stripPlaces({ page, remarks, strips }: { page: Page; remarks: Remarks; strips: { shown(): readonly { thread: CommentThread }[]; sees(): readonly CommentThread[]; store: { subscribe(watcher: () => void): () => void } } }): StripPlaces {
  const state = watched({ n: 0 });
  let places: ReadonlyMap<string, Placed | null> = new Map();
  const measuring = page.places('strips', {
    places: ({ text }: PageShown) => [...strips.shown().map(({ thread }) => thread), ...strips.sees()].flatMap((thread) => {
      const at = remarks.targetOf(text, thread);
      return at ? [{ id: thread.id, at }] : [];
    }),
    moved(all) {
      places = new Map(all);
      state.set({ n: state.get().n + 1 });
    },
  });
  const stops = [
    strips.store.subscribe(() => measuring.again()),
    remarks.comments.store.subscribe((now, before) => {
      if (now.threads !== before.threads) measuring.again();
    }),
  ];
  return {
    get: state.get,
    subscribe: state.subscribe,
    rectOf(thread) {
      const at = places.get(thread.id);
      return at && !at.out ? { x: at.x, y: at.y, w: at.width, h: at.height } : null;
    },
    stop() {
      for (const stop of stops) stop();
      measuring.stop();
    },
  };
}
