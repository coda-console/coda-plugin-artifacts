// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」那张卡片背后：说的是谁、写着什么、点过哪些词、交出去。画在 AskCard.tsx，不认识哪一种格式。
 *
 * 一张卡片两种大小。`full` 从底边开，说的是手上选中的那样东西，换选就跟着换；`small` 就是「说一句」的留话框（批注的草稿开着就是它开着）。
 * 写了一半的话都放在批注的草稿里：关掉再开还在，换了说的是谁跟着过去。正在交、还没有结果的时候不搬，有了结果再跟。
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CommentsController } from '../collab/comments.ts';
import type { Spot } from '../collab/places.ts';
import { addTo, clash, dropFrom, type Ask, type AskLine, type Asks, type Useful, type WholeAsk } from './table.ts';

/** 说的是谁：词表里的哪一类、叫什么、批注的锚。说着几处的，`anchor` 是头一处，别的几处在 `others`，和批注存的一样；写了一半的话跟着这几处，不跟头一处。
 * `short`：在「外面一圈」那一颗上怎么叫，不写就写 `name`。 */
export interface AskSubject<A> extends Spot<A> { kind: string; name: string; short?: string }

export interface AskHost<A> {
  comments: CommentsController<A>;
  table: Asks;
  /** 整份作品叫什么。 */
  whole: string;
  /** 手上选中的是谁；没选就是整份。 */
  now(): AskSubject<A>;
  /** 一个锚说的是谁；`others`：还说着别的几处，下同。 */
  of(anchor: A, others?: readonly A[]): AskSubject<A>;
  /** 选中那个锚说的；整份的就是放下手上的。 */
  select(anchor: A, others?: readonly A[]): void;
  /** 眼下用不用得上，见 {@link Useful}。`id` 是词的编号，两颗整的是 `see`、`dials`；只问表里这一类有的。每次画都问，要答得快。不给就是都用得上。 */
  useful?(id: string, subject: AskSubject<A>): Useful;
  /** 说着的这一处外面一圈是什么；没有就是 `null`。大的那张上摆一颗，点了 `select` 它。不给的格式那里写「换成整份」。 */
  outer?(subject: AskSubject<A>): AskSubject<A> | null;
  /** 让人圈一块。圈到了、不圈了都叫 `back`。 */
  circle?(): void;
  /** 等来的结果到了：能不能换选中、开卡片。人正忙着就不能。不给就是随时都能。 */
  calm?(): boolean;
  /** 「说一句」那张记下、交出去，收了：手上选着的该放下的放下。 */
  finished?(): void;
}

export type AskSize = 'full' | 'small';

export interface AskState<A> {
  /** 底边那张开着，说的是谁。 */
  full: AskSubject<A> | null;
  /** 去圈一块了，卡片先收着。 */
  away: ({ size: AskSize } & Spot<A>) | null;
  /** 正在交的那一条，还不知道交成没有。 */
  going: string | null;
  /** 上一次没交成：交的是哪处的哪句话，为什么。字一改就不算了。 */
  wrong: AskFailure<A> | null;
  /** 哪些词是点出来的（自己打的不算），按说着的那几处。 */
  pressed: readonly { at: Spot<A>; words: readonly string[] }[];
}

/** `at`：那句话现在在哪处；`from`：交的时候说的是哪处；`said`：框里写着什么，`own`：交的就是它；`thread`：没听到准话的，那条批注还留着，等着看它到底送到没有。 */
export interface AskFailure<A> { at: Spot<A>; from: Spot<A>; said: string; own: boolean; body: string; reason: string; operation: string; thread?: string }

/** 那句话认出来是什么：点亮的词（自己打的、用不上的不算）、点出来却用不上的、去掉它们以后交出去的字。 */
export interface AskReading { lit: Ask[]; off: Ask[]; body: string }

export interface AskDesk<A> {
  readonly store: UseBoundStore<StoreApi<AskState<A>>>;
  readonly host: AskHost<A>;
  /** 摆哪几行词：用得上的、差一步的，加上已经点进那句话的（后来用不上了也留着，等人拿掉）。 */
  rowsOf(subject: AskSubject<A>): AskLine[];
  /** 摆哪几颗整的。 */
  wholeOf(subject: AskSubject<A>): WholeAsk[];
  /** 眼下用不用得上，照格式答的。 */
  answer(id: string, subject: AskSubject<A>): Useful;
  /** 这个词现在就能要：是这一类的，眼下也用得上。点亮、交出去问的都是这一个。 */
  fits(word: Ask, subject: AskSubject<A>): boolean;
  read(text: string, subject: AskSubject<A>): AskReading;
  open(): void;
  close(): void;
  toggle(): void;
  /** 点一个词：写进那句话，再点拿掉；不能一起要的（{@link clash}），亮着的那个换掉。`typed` 是正打着、拿来找它的那一小截。 */
  press(word: Ask, subject: AskSubject<A>, typed?: string): void;
  /** 手上选中的变了：底边那张跟着换。 */
  follow(): void;
  /** 小号开着时在画面上点了另一样。没开着是 `false`。正在交的等有了结果再换。 */
  turn(anchor: A, others?: readonly A[]): boolean;
  circle(size: AskSize): void;
  /** 圈完了。`found`：手上圈着一块；没圈到的回到原来说的那样。 */
  back(found: boolean): void;
  /** 交出去的收回来了：选中说的那样，话和点过的词回到卡片里。人正忙着别的，话留在原处，说一句。 */
  restore(anchor: A, text: string, words: readonly string[], others?: readonly A[]): void;
  /** 没交成的原因，说的正是现在写着的这句。 */
  wrongAt(anchor: A, others?: readonly A[]): string | null;
  /** 交出去：送到了才收卡片。`send` 是假的就先记下。 */
  submit(subject: AskSubject<A>, text: string, how: { send: boolean; to?: readonly string[] }): Promise<void>;
  /** 页面要换走了：正在交、已经记成批注的那句，卡片里不再留一份。要在批注停下以前叫，底才跟着清。 */
  stop(): void;
}

export function createAsk<A>(host: AskHost<A>): AskDesk<A> {
  const { comments, table } = host;
  const talk = comments.store;
  const store = create<AskState<A>>()(() => ({ full: null, away: null, going: null, wrong: null, pressed: [] }));
  const spotOf = ({ anchor, others }: Spot<A>): Spot<A> => (others?.length ? { anchor, others } : { anchor });
  /** 说的是不是同一处，由批注那一层答：同一处能有几种写法，话是同一份。写法也一样的是 `written`。 */
  const same = (a: Spot<A>, b: Spot<A>): boolean => comments.sameSpot(a, b);
  const written = ({ anchor, others = [] }: Spot<A>): string => JSON.stringify([anchor, ...others].map((one) => comments.adapter.serialize(one)));
  const textAt = ({ anchor, others }: Spot<A>): string => talk.getState().drafts[comments.wordsIndex(talk.getState(), anchor, others)]?.text ?? '';
  const writeAt = ({ anchor, others }: Spot<A>, text: string): void => talk.getState().writeDraft(anchor, text, others);
  const pressedAt = (at: Spot<A>): readonly string[] => store.getState().pressed.find((one) => same(one.at, at))?.words ?? [];
  const setPressed = (at: Spot<A>, words: readonly string[]): void => {
    const rest = store.getState().pressed.filter((one) => !same(one.at, at));
    store.setState({ pressed: words.length > 0 ? [...rest, { at: spotOf(at), words }] : rest });
  };
  const answer = (id: string, subject: AskSubject<A>): Useful => (host.useful ? host.useful(id, subject) : true);
  const fits = (word: Ask, subject: AskSubject<A>): boolean => word.on.includes(subject.kind) && answer(word.id, subject) === true;
  /** 正在交；这时候点了另一样，先记着。 */
  let handing = false;
  let turned: Spot<A> | null = null;
  /** 已经记成批注、还在等回音的那句。 */
  let sent: { at: Spot<A>; said: string | null } | null = null;
  /** 那句话搬了家，没交成的原因跟着走。`mixed`：和那边本来有的接在一起了，交的不全是它。 */
  function bring(from: Spot<A>, to: Spot<A>, text: string, mixed: boolean): void {
    const { wrong } = store.getState();
    if (wrong && same(wrong.at, from) && wrong.said === text) store.setState({ wrong: { ...wrong, at: to, said: textAt(to), own: wrong.own && !mixed } });
  }
  /** 话和点过的词都带过去。那边本来有话的接在后面，一个字不丢。 */
  function carry(from: Spot<A>, to: Spot<A>): void {
    if (same(from, to)) {
      const text = textAt(from);
      if (text !== '' && written(from) !== written(to)) writeAt(to, text); // 同一份话，换成新的写法
      return;
    }
    const [text, there, pressed] = [textAt(from), textAt(to), pressedAt(from)];
    if (text === '') return;
    writeAt(from, '');
    writeAt(to, there ? `${there}\n${text}` : text);
    setPressed(from, []);
    setPressed(to, [...new Set([...pressedAt(to), ...pressed])]);
    bring(from, to, text, there !== '');
  }
  function read(text: string, subject: AskSubject<A>): AskReading {
    const pressed = pressedAt(subject);
    const lit = table.wordsIn(text).filter((one) => pressed.includes(one.id) || fits(one, subject));
    const off = lit.filter((one) => !fits(one, subject));
    return { lit, off, body: off.reduce((left, one) => dropFrom(left, one.say), text).trim() };
  }
  const close = (): void => {
    if (store.getState().full) store.setState({ full: null });
  };
  /** 交出去了：那几个字清掉（`said` 是空的就是没动过它），说它的那张卡片收起来。 */
  function finish(at: Spot<A>, said: string | null): void {
    if (said !== null && textAt(at) === said) {
      writeAt(at, '');
      setPressed(at, []);
    }
    const { open, setDraft } = talk.getState();
    const { full } = store.getState();
    if (full && same(full, at)) close();
    if (open !== null && same(open, at)) setDraft(null);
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
    const { anchor, others, kind } = subject;
    const at = spotOf(subject);
    const { body } = read(text, subject);
    if (body === '' || talk.getState().writing.includes('new')) return;
    // 交的就是卡片里写着的那句（输入框交来的去掉了头尾的空白），交成了照原样清掉；别处交的不动它。
    const said = textAt(at);
    const mine = text.trim() === said.trim() ? said : null;
    const { open } = talk.getState();
    const small = open !== null && same(open, at);
    const done = (): void => {
      finish(at, mine);
      if (small && turned === null && talk.getState().open === null) host.finished?.(); // 等的时候人没去说别的
    };
    const asks = table.asksIn(body, kind, (id) => answer(id, subject));
    const more = { ...(to ? { to } : {}), ...(others?.length ? { others } : {}), asks, ...(asks.words[0] === 'dials' ? { wants: 'panel' as const } : {}) };
    const { wrong } = store.getState();
    store.setState({ wrong: null });
    if (!send) {
      // 交的是底里那一句照它自己的写法，和发出去的（`hand`）一样：带着的那些是写它的时候定的。
      const draft = mine === null ? undefined : talk.getState().drafts[comments.wordsIndex(talk.getState(), anchor, others)]?.id;
      if (!(await comments.create(anchor, body, { ...more, ...(draft === undefined ? {} : { draft }), open: false }))) return;
      comments.adapter.notify?.({ title: '记下了，助手还没动', description: '攒好了在「批注」里一起发。' });
      return done();
    }
    const again = wrong && same(wrong.from, at) && wrong.body === body ? { operation: wrong.operation } : {};
    const how = await comments.hand(anchor, body, { ...more, ...again, written(going) {
      sent = { at, said: mine };
      store.setState({ going });
    } });
    sent = null;
    store.setState({ going: null });
    if (how.ok) return done();
    if (!how.reason) return;
    store.setState({ wrong: { at, from: at, said, own: mine !== null, body, reason: how.unsure ? how.reason : `没交成。${how.reason}`, operation: how.operation, ...(how.thread ? { thread: how.thread } : {}) } });
    arrived();
  }

  const desk: AskDesk<A> = {
    store, host, answer, fits, read, close,
    rowsOf(subject) {
      const lit = new Set(read(textAt(subject), subject).lit.map(({ id }) => id));
      return table.rowsFor(subject.kind, (id) => lit.has(id) || answer(id, subject));
    },
    wholeOf: (subject) => table.wholeFor(subject.kind, (id) => answer(id, subject)),
    open() {
      const { open, setActive } = talk.getState();
      if (open !== null) host.select(open.anchor, open.others); // 小号换成大的，说的还是那一样
      const now = host.now();
      if (open !== null && !handing) carry(open, now); // 选中以后写法变了的，话也跟过去
      setActive(null);
      store.setState({ full: now, away: null });
    },
    toggle: () => (store.getState().full ? close() : desk.open()),
    press(word, subject, typed = '') {
      const text = textAt(subject);
      if (table.wordsIn(text).some(({ id }) => id === word.id)) return writeAt(subject, dropFrom(text, word.say));
      // 打的这一小截就是在找它：换成它的说法。
      let next = typed && word.about.includes(typed) && text.endsWith(typed) ? text.slice(0, -typed.length) : text;
      for (const other of read(text, subject).lit) if (clash(word, other)) next = dropFrom(next, other.say);
      writeAt(subject, addTo(next, word.say));
      setPressed(subject, [...new Set([...pressedAt(subject), word.id])]);
    },
    follow() {
      const { full } = store.getState();
      if (!full || handing) return;
      const now = host.now();
      if (written(now) === written(full) && now.name === full.name && now.kind === full.kind) return;
      carry(full, now);
      store.setState({ full: now });
    },
    turn(anchor, others) {
      const { open, draftMark, resizeDraft } = talk.getState();
      if (open === null || draftMark !== null || comments.isWholeAnchor(open.anchor)) return false;
      const to = spotOf({ anchor, others });
      if (handing) {
        turned = to;
        return true;
      }
      const [pressed, text, there] = [pressedAt(open), textAt(open), textAt(to)];
      setPressed(open, []);
      resizeDraft(anchor, others);
      if (!same(open, to)) bring(open, to, text, there !== '');
      setPressed(to, [...new Set([...pressedAt(to), ...pressed])]);
      return true;
    },
    circle(size) {
      if (handing) return;
      const { open, setDraft } = talk.getState();
      const at = size === 'full' ? store.getState().full : open;
      if (at === null) return;
      store.setState({ away: { size, ...spotOf(at) }, full: null });
      if (size === 'small') setDraft(null);
      host.circle?.();
    },
    back(found) {
      const { away } = store.getState();
      if (!away) return;
      if (!found) host.select(away.anchor, away.others);
      const now = found || away.size === 'full' ? host.now() : host.of(away.anchor, away.others);
      carry(away, now);
      store.setState({ away: null, full: away.size === 'full' ? now : null });
      if (away.size === 'small') talk.getState().setDraft(now.anchor, null, now.others);
    },
    restore(anchor, text, words, others) {
      const calm = host.calm?.() ?? true;
      if (calm) host.select(anchor, others);
      const to = calm ? host.now() : spotOf({ anchor, others });
      const there = textAt(to);
      writeAt(to, there ? `${there}\n${text}` : text);
      setPressed(to, [...new Set([...pressedAt(to), ...words])]);
      if (calm) desk.open();
      else comments.adapter.notify?.({ title: `撤回来了，话还留在「${host.of(anchor, others).name}」那儿` });
    },
    wrongAt(anchor, others) {
      const { wrong } = store.getState();
      const at = { anchor, others };
      return wrong && same(wrong.at, at) && wrong.said === textAt(at) ? wrong.reason : null;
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
        if (after) desk.turn(after.anchor, after.others);
        desk.follow();
      }
    },
    stop() {
      if (sent) finish(sent.at, sent.said);
      sent = null;
    },
  };
  return desk;
}
