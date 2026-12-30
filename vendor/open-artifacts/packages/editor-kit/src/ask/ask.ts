// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」那张卡片背后：说的是谁、写着什么、点过哪些词、交出去。画在 AskCard.tsx，不认识哪一种格式。
 *
 * 一张卡片两种大小。`full` 从底边开，说的是手上选中的那样东西，换选就跟着换；`small` 就是「说一句」的留话框（批注的草稿开着就是它开着）。
 * 写了一半的话都放在批注的草稿里：关掉再开还在，换了说的是谁跟着过去。正在交、还没有结果的时候不搬，有了结果再跟。
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CommentsController } from '../collab/comments.ts';
import { addTo, dropFrom, type Ask, type Asks } from './table.ts';

/** 说的是谁：词表里的哪一类、叫什么、批注的锚。 */
export interface AskSubject<A> { kind: string; name: string; anchor: A }

export interface AskHost<A> {
  comments: CommentsController<A>;
  table: Asks;
  /** 整份作品叫什么。 */
  whole: string;
  /** 手上选中的是谁；没选就是整份。 */
  now(): AskSubject<A>;
  /** 一个锚说的是谁。 */
  of(anchor: A): AskSubject<A>;
  /** 选中那个锚说的；整份的就是放下手上的。 */
  select(anchor: A): void;
  /** 让人圈一块。圈到了、不圈了都叫 `back`。 */
  circle?(): void;
  /** 等来的结果到了：能不能换选中、开卡片。人正忙着就不能。不给就是随时都能。 */
  calm?(): boolean;
}

export type AskSize = 'full' | 'small';

export interface AskState<A> {
  /** 底边那张开着，说的是谁。 */
  full: AskSubject<A> | null;
  /** 去圈一块了，卡片先收着。 */
  away: { size: AskSize; anchor: A } | null;
  /** 正在交的那一条，还不知道交成没有。 */
  going: string | null;
  /** 上一次没交成：交的是哪处的哪句话，为什么。字一改就不算了。 */
  wrong: AskFailure<A> | null;
  /** 哪些词是点出来的（自己打的不算），按锚。 */
  pressed: Readonly<Record<string, readonly string[]>>;
}

/** `at`：那句话现在在哪处；`key`：交的时候说的是哪处；`said`：框里写着什么，`own`：交的就是它；`thread`：没听到准话的，那条批注还留着，等着看它到底送到没有。 */
export interface AskFailure<A> { at: A; key: string; said: string; own: boolean; body: string; reason: string; operation: string; thread?: string }

/** 那句话认出来是什么：点亮的词、点出来却用不上的、去掉它们以后交出去的字。 */
export interface AskReading { lit: Ask[]; off: Ask[]; body: string }

export interface AskDesk<A> {
  readonly store: UseBoundStore<StoreApi<AskState<A>>>;
  readonly host: AskHost<A>;
  read(text: string, subject: AskSubject<A>): AskReading;
  open(): void;
  close(): void;
  toggle(): void;
  /** 点一个词：写进那句话，再点拿掉；互相矛盾的换掉。`typed` 是正打着、拿来找它的那一小截。 */
  press(word: Ask, subject: AskSubject<A>, typed?: string): void;
  /** 手上选中的变了：底边那张跟着换。 */
  follow(): void;
  /** 小号开着时在画面上点了另一样。没开着是 `false`。正在交的等有了结果再换。 */
  turn(anchor: A): boolean;
  circle(size: AskSize): void;
  /** 圈完了。`found`：手上圈着一块；没圈到的回到原来说的那样。 */
  back(found: boolean): void;
  /** 交出去的收回来了：选中说的那样，话和点过的词回到卡片里。人正忙着别的，话留在原处，说一句。 */
  restore(anchor: A, text: string, words: readonly string[]): void;
  /** 没交成的原因，说的正是现在写着的这句。 */
  wrongAt(anchor: A): string | null;
  /** 交出去：送到了才收卡片。`send` 是假的就先记下。 */
  submit(subject: AskSubject<A>, text: string, how: { send: boolean; to?: readonly string[] }): Promise<void>;
  /** 页面要换走了：正在交、已经记成批注的那句，卡片里不再留一份。要在批注停下以前叫，底才跟着清。 */
  stop(): void;
}

export function createAsk<A>(host: AskHost<A>): AskDesk<A> {
  const { comments, table } = host;
  const talk = comments.store;
  const store = create<AskState<A>>()(() => ({ full: null, away: null, going: null, wrong: null, pressed: {} }));
  const keyOf = (anchor: A): string => comments.adapter.serialize(anchor);
  const textAt = (anchor: A): string => talk.getState().drafts[comments.wordsIndex(talk.getState(), anchor)]?.text ?? '';
  const pressedAt = (anchor: A): readonly string[] => store.getState().pressed[keyOf(anchor)] ?? [];
  const setPressed = (anchor: A, words: readonly string[]): void => {
    const { [keyOf(anchor)]: _, ...rest } = store.getState().pressed;
    store.setState({ pressed: words.length > 0 ? { ...rest, [keyOf(anchor)]: words } : rest });
  };
  /** 正在交；这时候点了另一样，先记着。 */
  let handing = false;
  let turned: { to: A } | null = null;
  /** 已经记成批注、还在等回音的那句。 */
  let sent: { anchor: A; said: string | null } | null = null;
  /** 那句话搬了家，没交成的原因跟着走。`mixed`：和那边本来有的接在一起了，交的不全是它。 */
  function bring(from: A, to: A, text: string, mixed: boolean): void {
    const { wrong } = store.getState();
    if (wrong && keyOf(wrong.at) === keyOf(from) && wrong.said === text) store.setState({ wrong: { ...wrong, at: to, said: textAt(to), own: wrong.own && !mixed } });
  }
  /** 话和点过的词都带过去。那边本来有话的接在后面，一个字不丢。 */
  function carry(from: A, to: A): void {
    if (keyOf(from) === keyOf(to)) return;
    const [text, there, pressed] = [textAt(from), textAt(to), pressedAt(from)];
    if (text === '') return;
    talk.getState().writeDraft(from, '');
    talk.getState().writeDraft(to, there ? `${there}\n${text}` : text);
    setPressed(from, []);
    setPressed(to, [...new Set([...pressedAt(to), ...pressed])]);
    bring(from, to, text, there !== '');
  }
  function read(text: string, { kind, anchor }: AskSubject<A>): AskReading {
    const lit = table.wordsIn(text);
    const pressed = pressedAt(anchor);
    const off = lit.filter((one) => !one.on.includes(kind) && pressed.includes(one.id));
    return { lit, off, body: off.reduce((left, one) => dropFrom(left, one.say), text).trim() };
  }
  const close = (): void => {
    if (store.getState().full) store.setState({ full: null });
  };
  /** 交出去了：那几个字清掉（`said` 是空的就是没动过它），说它的那张卡片收起来。 */
  function finish(anchor: A, said: string | null): void {
    if (said !== null && textAt(anchor) === said) {
      talk.getState().writeDraft(anchor, '');
      setPressed(anchor, []);
    }
    const { draft, setDraft } = talk.getState();
    const { full } = store.getState();
    if (full && keyOf(full.anchor) === keyOf(anchor)) close();
    if (draft !== null && keyOf(draft) === keyOf(anchor)) setDraft(null);
  }
  /** 没听到准话的，在清单里看见它到了：照交成了收。清单可能比「没听到」还先来，所以两头都看。 */
  function arrived(): void {
    const { wrong } = store.getState();
    const thread = wrong?.thread && talk.getState().threads.find((one) => one.id === wrong.thread);
    if (!thread || thread.agent === undefined) return;
    store.setState({ wrong: null });
    finish(wrong.at, wrong.own ? wrong.said : null);
  }
  talk.subscribe(({ threads }, before) => {
    if (threads !== before.threads) arrived();
  });

  async function submit(subject: AskSubject<A>, text: string, { send, to }: { send: boolean; to?: readonly string[] }): Promise<void> {
    const { anchor, kind } = subject;
    const { body } = read(text, subject);
    if (body === '' || talk.getState().writing.includes('new')) return;
    // 交的就是卡片里写着的那句（输入框交来的去掉了头尾的空白），交成了照原样清掉；别处交的不动它。
    const said = textAt(anchor);
    const mine = text.trim() === said.trim() ? said : null;
    const asks = table.asksIn(body, kind);
    const more = { ...(to ? { to } : {}), asks, ...(asks.words[0] === 'dials' ? { wants: 'panel' as const } : {}) };
    const { wrong } = store.getState();
    store.setState({ wrong: null });
    if (!send) {
      if (!(await comments.create(anchor, body, { ...more, open: false }))) return;
      comments.adapter.notify?.({ title: '记下了，助手还没动', description: '攒好了在「批注」里一起发。' });
      return finish(anchor, mine);
    }
    const again = wrong && wrong.key === keyOf(anchor) && wrong.body === body ? { operation: wrong.operation } : {};
    const how = await comments.hand(anchor, body, { ...more, ...again, written(going) {
      sent = { anchor, said: mine };
      store.setState({ going });
    } });
    sent = null;
    store.setState({ going: null });
    if (how.ok) return finish(anchor, mine);
    if (!how.reason) return;
    store.setState({ wrong: { at: anchor, key: keyOf(anchor), said, own: mine !== null, body, reason: how.unsure ? how.reason : `没交成。${how.reason}`, operation: how.operation, ...(how.thread ? { thread: how.thread } : {}) } });
    arrived();
  }

  const desk: AskDesk<A> = {
    store, host, read, close,
    open() {
      const { draft, setActive } = talk.getState();
      if (draft !== null) host.select(draft); // 小号换成大的，说的还是那一样
      setActive(null);
      store.setState({ full: host.now(), away: null });
    },
    toggle: () => (store.getState().full ? close() : desk.open()),
    press(word, { anchor }, typed = '') {
      const text = textAt(anchor);
      const lit = table.wordsIn(text);
      if (lit.some(({ id }) => id === word.id)) return talk.getState().writeDraft(anchor, dropFrom(text, word.say));
      // 打的这一小截就是在找它：换成它的说法。
      let next = typed && word.about.includes(typed) && text.endsWith(typed) ? text.slice(0, -typed.length) : text;
      if (word.one !== undefined) for (const other of lit) if (other.row === word.row && other.one === word.one) next = dropFrom(next, other.say);
      talk.getState().writeDraft(anchor, addTo(next, word.say));
      setPressed(anchor, [...new Set([...pressedAt(anchor), word.id])]);
    },
    follow() {
      const { full } = store.getState();
      if (!full || handing) return;
      const now = host.now();
      if (keyOf(now.anchor) === keyOf(full.anchor) && now.name === full.name && now.kind === full.kind) return;
      carry(full.anchor, now.anchor);
      store.setState({ full: now });
    },
    turn(anchor) {
      const { draft, draftMark, resizeDraft } = talk.getState();
      if (draft === null || draftMark !== null || comments.isWholeAnchor(draft)) return false;
      if (handing) {
        turned = { to: anchor };
        return true;
      }
      const [pressed, text, there] = [pressedAt(draft), textAt(draft), textAt(anchor)];
      setPressed(draft, []);
      resizeDraft(anchor);
      if (keyOf(draft) !== keyOf(anchor)) bring(draft, anchor, text, there !== '');
      setPressed(anchor, [...new Set([...pressedAt(anchor), ...pressed])]);
      return true;
    },
    circle(size) {
      if (handing) return;
      const { draft, setDraft } = talk.getState();
      const anchor = size === 'full' ? store.getState().full?.anchor : draft;
      if (anchor === undefined || anchor === null) return;
      store.setState({ away: { size, anchor }, full: null });
      if (size === 'small') setDraft(null);
      host.circle?.();
    },
    back(found) {
      const { away } = store.getState();
      if (!away) return;
      if (!found) host.select(away.anchor);
      const now = found || away.size === 'full' ? host.now() : host.of(away.anchor);
      carry(away.anchor, now.anchor);
      store.setState({ away: null, full: away.size === 'full' ? now : null });
      if (away.size === 'small') talk.getState().setDraft(now.anchor);
    },
    restore(anchor, text, words) {
      const calm = host.calm?.() ?? true;
      if (calm) host.select(anchor);
      const to = calm ? host.now().anchor : anchor;
      const there = textAt(to);
      talk.getState().writeDraft(to, there ? `${there}\n${text}` : text);
      setPressed(to, [...new Set([...pressedAt(to), ...words])]);
      if (calm) desk.open();
      else comments.adapter.notify?.({ title: `撤回来了，话还留在「${host.of(anchor).name}」那儿` });
    },
    wrongAt(anchor) {
      const { wrong } = store.getState();
      return wrong && keyOf(wrong.at) === keyOf(anchor) && wrong.said === textAt(anchor) ? wrong.reason : null;
    },
    async submit(subject, text, how) {
      if (handing) return;
      handing = true;
      try {
        await submit(subject, text, how);
      } finally {
        handing = false;
        const after = turned;
        turned = null;
        if (after) desk.turn(after.to);
        desk.follow();
      }
    },
    stop() {
      if (sent) finish(sent.anchor, sent.said);
      sent = null;
    },
  };
  return desk;
}
