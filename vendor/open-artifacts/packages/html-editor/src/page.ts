// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页那个框和它的状态。唯一碰整页能力（宿主的 `page`）的地方，别的文件都从这里问、从这里说。
 *
 * 框里的手一种话只收一句、整份给（标记、跟着走的几处、样式），几路却都要往里放东西。所以各路按自己的名字放，这里合成一句；
 * 手说回来的（点了哪个标记、几处现在在哪）按名字分回去。编号跟着文字走，所以放的是「照这一份文字算」的函数，画面换了一份会重算。
 */
import type { Described, InsideHears, InsideSays, Mark, Placed, Rect, Target } from '@openartifactsai/editor-kit/frame/inside';
import type { PageCapability, PageFlaws, PageShown, PageState, PageTools, PageView, PageWhy } from '@openartifactsai/runtime';

export type { Mark, Placed, Rect, Target };

/**
 * 画面到了没有：是文件现在的那一份，或者正试着看的那一份（它本来就和文件不同）。还停在旧版本、还在换的，回 `null`。
 * 要带人去哪一处的都先问它，并且照它的文字找：编号只对画面上的那一份算数。
 */
export function arrivedAt(page: Pick<Page, 'shown' | 'file'>): PageShown | null {
  const shown = page.shown();
  // 试着看的没换上、又说不准框里是什么样的那一会儿，文字是空缺的（见宿主的 page.mjs）。
  return shown && typeof shown.text === 'string' && (shown.trial || shown.text === page.file().text) ? shown : null;
}

/** 画在网页上的几处。`press`：人点了标记；`at` 是它在页面上的位置。`keeps`：点这一颗不算点旁边，开着的卡片由 `press` 收拾。 */
export interface MarksSource {
  draw(shown: PageShown): Mark[];
  press?(id: string, at: DOMRect): void;
  keeps?(id: string): boolean;
}
/** 要知道现在在哪的几处。位置是页面坐标；看不见是 `null`。 */
export interface PlacesSource {
  places(shown: PageShown): { id: string; at: Target }[];
  moved(places: ReadonlyMap<string, Placed | null>): void;
}
/** 放进来以后：内容变了叫 `again`，不要了叫 `stop`。 */
export interface Placing { again(): void; stop(): void }

export interface PageEvents {
  /** 跑没跑、卡没卡。 */
  state: PageState;
  /** 画面换成了另一份（当场换的、整页重来的都算）。 */
  shown: PageShown;
  /** 文件变了。`before` 是上一份。 */
  file: { text: string; before: string };
  /** 框里的手说的，除了已经分给各路的 `mark`、`where`，和问了才答的 `ring`、`revealed`。 */
  heard: { message: InsideSays; shown: PageShown; kept?: boolean };
  /** 选中的那一处挪了，页面坐标。 */
  selected: Placed | null;
  /** 人点了不是网址的链接，原样（`links.ts`）。 */
  link: string;
  failed: Error;
}

export interface Page {
  /** 网页占着的那块地方。要改它多宽（看手机版）就改它；它现在在哪问 {@link Page.box}。 */
  readonly place: HTMLElement;
  /** 网页在页面上占哪，页面坐标；正在挪的那一会儿照挪完的算。 */
  box(): { left: number; top: number; right: number; bottom: number };
  /** 整块往上挪着多少像素；给了数就挪到那么多，网页自己不知道。 */
  lift(by?: number): number;
  readonly tools: PageTools;
  /** 文件现在的整份文字和第几版。 */
  file(): { text: string; version?: number };
  state(): PageState;
  /** 画面上是哪一份；没有在跑的是 `null`。 */
  shown(): PageShown | null;
  again(): void;
  stop(): void;
  /** 试着看看这一份；`null` 是不试了。 */
  trial(text: string | null): void;
  /** 眼前这个框当场换得成 `text` 吗（只算，不换）；没有在跑的是 `false`。 */
  fits(text: string): boolean;
  /** 从 `from` 换到 `to` 里的随便哪一份，动到画面上看得见的哪几样（照 `from` 数的编号）；说不出来是 `null`。 */
  touched(from: string, to: readonly string[]): Promise<readonly number[] | null>;
  /** 画着 `text` 时页面有什么毛病；说不出来是 `null`。 */
  flaws(text: string): Promise<PageFlaws | null>;
  /** 看第几版；`null` 是现在的。 */
  look(version: number | null): Promise<boolean>;
  /** 在看的旧版本；在看现在的是 `null`。 */
  old(): { text: string; version: number } | null;
  /** 往文件里写一次，见 `PageCapability.rewrite`。 */
  rewrite: PageCapability['rewrite'];
  /** 每一路一个名字，再放一次就换掉原来的。 */
  marks(owner: string, source: MarksSource): Placing;
  places(owner: string, source: PlacesSource): Placing;
  skin(owner: string, css: string): void;
  /** 描着边的那一处。只有一处：指着的、开着的那条批注说的（`pointing.ts`、`remarks.ts`）。 */
  select(at: ((shown: PageShown) => Target | null) | null): void;
  /** 它现在在哪，页面坐标。 */
  selected(): Placed | null;
  /** 各路画着的标记说的那几样现在在哪，页面坐标（标记占着哪一块见 pins.ts）；`few`：说的是几个字。要的时候才跟着量；挪了、多了少了叫 `moved`。 */
  pins(moved: () => void): { placed(): { few: boolean; rect: Placed }[]; stop(): void };
  /** 点按归我们、还给网页。 */
  point(on: boolean, many?: boolean): void;
  /** 没在指的时候也报：选中了哪几个字（`words`），眼前露着哪几样（`seen`）。 */
  attend(): void;
  /** 从 `at` 往外第 `up` 圈是什么；`shown` 是照哪一份文字答的。没有在跑的框、认不出、框撤下了是 `null`。 */
  ring(at: Target, up: number): Promise<{ at: Described; up: number; more: boolean; shown: PageShown } | null>;
  /** 滚到看得见，`top`、`bottom` 是没挪的时候上下被盖住多少。滚不过去是 `false`；说滚好了的时候，各处的位置已经是新的。 */
  reveal(at: Target, covered?: { top?: number; bottom?: number }): Promise<boolean>;
  /** 摆到站在 `y` 的地方（框里的手说的 `seen.first`）；页面还没那么长、找不到是 `false`。 */
  stand(at: Target, y: number): Promise<boolean>;
  /**
   * 这个锚说的那一处，现在的样子由哪条样式决定，和那是文件的第几版。照当时那一份文字答，问着的时候网页换了就重问。
   * 整页、找不到、只猜得出在哪的锚，网页没在跑、停着、等太久，都是 `null`；不报错。`props` 不给就是字色、底色、底图、字号。
   */
  why(anchor: string, props?: readonly string[]): Promise<PageWhy | null>;
  /** 框里的位置换成页面坐标。 */
  onPage<R extends Rect>(rect: R): R;
  on<K extends keyof PageEvents>(kind: K, listener: (event: PageEvents[K]) => void): () => void;
  close(): void;
}

/** 指着一样东西的，点在它哪里只说给助手听：描的、标的都是整样东西，标记在它的角上。空处的才是那一点。 */
export function wholeOf(at: object | null): Target | null {
  if (!at) return null;
  const { spot, ...rest } = at as Target;
  return rest.empty && spot ? { ...rest, spot } : rest;
}

/** 看得见的那一截，页面坐标；全滚出去了是 `null`，贴着它的条就收着。 */
export function inView(page: Pick<Page, 'box'>, at: Rect | Placed | null | undefined): { x: number; y: number; w: number; h: number } | null {
  if (!at || ('out' in at && at.out)) return null;
  const around = page.box();
  const [x, y] = [Math.max(at.x, around.left), Math.max(at.y, around.top)];
  const [w, h] = [Math.min(at.x + at.width, around.right) - x, Math.min(at.y + at.height, around.bottom) - y];
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** 滚过去最多等多久，毫秒。 */
const REVEAL_MS = 2000;
const PINS = '#pins';
const SPLIT = '\n'; // 名字和编号之间，两边都不会有

export function openPage(capability: PageCapability, place: HTMLElement, title: string): Page {
  const listeners = new Map<keyof PageEvents, Set<(event: never) => void>>();
  const tell = <K extends keyof PageEvents>(kind: K, event: PageEvents[K]): void => {
    for (const listener of [...(listeners.get(kind) ?? [])]) (listener as (event: PageEvents[K]) => void)(event);
  };
  const marks = new Map<string, MarksSource>();
  const places = new Map<string, PlacesSource>();
  const skins = new Map<string, string>();
  let selecting: ((shown: PageShown) => Target | null) | null = null;
  // 框里的坐标：页面坐标要用时再算，框自己会挪（看手机版居中、停右边让位）。
  let selected: Placed | null = null;
  const found = new Map<string, Map<string, Placed | null>>();
  let closed = false;
  let view: PageView | null = null;
  let text = capability.file()?.text ?? '';

  /* ---- 说给框里 ---- */

  const compose: Record<string, (shown: PageShown) => InsideHears> = {
    marks: (shown) => ({ kind: 'marks', marks: [...marks].flatMap(([owner, source]) => source.draw(shown).map((mark) => ({ ...mark, id: owner + SPLIT + mark.id }))) }),
    follow: (shown) => ({ kind: 'follow', places: [...places].flatMap(([owner, source]) => source.places(shown).map(({ id, at }) => ({ id: owner + SPLIT + id, at }))) }),
    select: (shown) => ({ kind: 'select', at: selecting?.(shown) ?? null }),
    skin: () => ({ kind: 'skin', css: [...skins.values()].join('\n') }),
  };
  const set = (name: string, what: InsideHears | ((shown: PageShown) => InsideHears)): void => view?.hand.set(name, what);
  const due = new Set<string>();
  /** 这一轮里变了几次都只说一句。 */
  const again = (name: string): void => {
    if (due.size === 0) queueMicrotask(flush);
    due.add(name);
    if (name === 'marks' && places.has(PINS)) due.add('follow');
  };
  function flush(): void {
    const names = [...due];
    due.clear();
    if (!closed) for (const name of names) set(name, compose[name]!);
  }

  /* ---- 框里说的 ---- */

  let lifted = 0;
  let moving = false;
  const box: Page['box'] = () => {
    const { left, top, right, bottom } = place.getBoundingClientRect();
    if (!moving) return { left, top, right, bottom };
    const by = -lifted - new DOMMatrixReadOnly(getComputedStyle(place).transform).m42;
    return { left, top: top + by, right, bottom: bottom + by };
  };
  const onPage = <R extends Rect>(rect: R): R => {
    const { left, top } = box();
    const spot = (rect as { spot?: Placed['spot'] }).spot;
    return { ...rect, x: rect.x + left, y: rect.y + top, ...(spot ? { spot: { ...spot, x: spot.x + left, y: spot.y + top } } : {}) };
  };
  /** 走圈的：能力那边保证每一问按先后都有一句答（框撤下了也补）。滚过去的认编号。 */
  const rings: ((answer: { at: Described; up: number; more: boolean; shown: PageShown } | null) => void)[] = [];
  /** 等着答的几回滚过去，按编号：等不及的那一回，它的回答晚到了不能算给后面的。 */
  const reveals = new Map<number, (ok: boolean) => void>();
  let trips = 0;
  /** 选中的、各路要跟的，现在在哪。 */
  function placed(): void {
    tell('selected', selected && onPage(selected));
    for (const [owner, mine] of found) places.get(owner)?.moved(new Map([...mine].map(([id, rect]) => [id, rect && onPage(rect)])));
  }
  function arrived(select: Placed | null, list: readonly { id: string; rect: Placed | null }[]): void {
    found.clear();
    for (const owner of places.keys()) found.set(owner, new Map());
    for (const one of list) {
      const [owner, id] = split(one.id);
      found.get(owner)?.set(id, one.rect);
    }
    selected = select;
    placed();
  }
  const split = (id: string): [string, string] => [id.slice(0, id.indexOf(SPLIT)), id.slice(id.indexOf(SPLIT) + 1)];
  function hear(message: InsideSays, shown: PageShown): void {
    if (message.kind === 'mark') {
      const [owner, id] = split(message.id);
      const { x, y, width, height } = onPage(message.rect);
      const source = marks.get(owner);
      tell('heard', { message, shown, ...(source?.keeps?.(id) ? { kept: true } : {}) });
      source?.press?.(id, new DOMRect(x, y, width, height));
      return;
    }
    if (message.kind === 'where') return arrived(message.select, message.places);
    // 新起来的框一处都不用跟，就不会说 `where`：上一个框留下的位置在这里收掉。有要跟的等它说，不先空一下。
    if (message.kind === 'ready' && !selecting?.(shown) && [...places.values()].every((one) => one.places(shown).length === 0)) arrived(null, []);
    if (message.kind === 'ring') return rings.shift()?.(message.at && { at: message.at, up: message.up, more: message.more, shown });
    if (message.kind === 'revealed') return reveals.get(message.id)?.(message.ok);
    // 圈的编号说给外面时带着哪一路的名字，这里去掉。
    tell('heard', { message: message.kind === 'pointed' && message.on ? { ...message, on: message.on.map((id) => split(id)[1]) } : message, shown });
  }

  view = capability.attach(place, {
    title,
    changed(state) {
      place.dataset.how = state.how;
      if (!state.running && selected) tell('selected', (selected = null));
      tell('state', state);
    },
    shown: (shown) => tell('shown', shown),
    heard: (message, shown) => hear(message as InsideSays, shown),
    linked: (href) => tell('link', href),
    failed: (error) => tell('failed', error),
  });
  place.dataset.how = view.state().how;
  const resized = globalThis.ResizeObserver && new ResizeObserver(placed);
  resized?.observe(place);
  set('listen', { kind: 'listen', words: false, press: true });
  const unfile = capability.onFile((file) => {
    const before = text;
    text = file.text;
    tell('file', { text, before });
  });

  const put = <S>(all: Map<string, S>, name: string, owner: string, source: S): Placing => {
    all.set(owner, source);
    again(name);
    return {
      again: () => all.get(owner) === source && again(name),
      stop() {
        if (all.get(owner) !== source) return;
        all.delete(owner);
        again(name);
      },
    };
  };
  const live = view;
  const ask = (question: Extract<InsideHears, { kind: 'ring' | 'reveal' }>): boolean => live.hand.say(question);
  const trip = (how: Omit<Extract<InsideHears, { kind: 'reveal' }>, 'kind' | 'id'>): Promise<boolean> => new Promise((done) => {
    const id = ++trips;
    const end = (ok: boolean): void => {
      if (!reveals.delete(id)) return;
      clearTimeout(timer);
      done(ok);
    };
    const timer = setTimeout(() => end(false), REVEAL_MS);
    reveals.set(id, end);
    if (!ask({ kind: 'reveal', id, ...how })) end(false);
  });
  return {
    place,
    box,
    lift(by = lifted) {
      const to = Math.max(0, Math.round(by));
      if (to === lifted) return lifted;
      [lifted, moving] = [to, true];
      place.style.transform = to > 0 ? `translateY(${-to}px)` : '';
      placed();
      return lifted;
    },
    tools: capability.tools,
    file: () => capability.file() ?? { text },
    state: live.state,
    shown: live.shown,
    again: live.again,
    stop: live.stop,
    trial: live.trial,
    fits: live.fits,
    touched: live.touched,
    flaws: live.flaws,
    look: live.look,
    old: live.old,
    rewrite: capability.rewrite,
    marks: (owner, source) => put(marks, 'marks', owner, source),
    places: (owner, source) => put(places, 'follow', owner, source),
    skin(owner, css) {
      skins.set(owner, css);
      again('skin');
    },
    select(at) {
      selecting = at;
      again('select');
    },
    selected: () => selected && onPage(selected),
    pins(moved) {
      let at: { few: boolean; rect: Placed }[] = [];
      const placing = put(places, 'follow', PINS, {
        places: (shown) => [...marks.values()].flatMap((one) => one.draw(shown)).filter((mark) => mark.look === 'mark').map((mark, n) => ({ id: `${n}${mark.at.few ? ' few' : ''}`, at: mark.at })),
        moved(places) {
          at = [...places].flatMap(([id, rect]) => (rect && !rect.out ? [{ few: id.endsWith(' few'), rect }] : []));
          moved();
        },
      });
      return { placed: () => at, stop: placing.stop };
    },
    point: (on, many = false) => set('point', { kind: 'point', on, ...(many ? { many } : {}) }),
    attend: () => set('listen', { kind: 'listen', words: true, press: true, seen: true }),
    ring: (at, up) => new Promise((done) => {
      rings.push(done);
      if (ask({ kind: 'ring', at, up })) return;
      rings.splice(rings.indexOf(done), 1);
      done(null);
    }),
    reveal: (at, covered) => trip({ at, top: (covered?.top ?? 0) + lifted, bottom: Math.max(0, (covered?.bottom ?? 0) - lifted) }),
    stand: (at, y) => trip({ at, y }),
    why: (anchor, props) => live.why((text) => {
      const { sure, at } = capability.tools.target(text, anchor);
      return sure === 'exact' || sure === 'likely' ? at : null;
    }, props),
    onPage,
    on(kind, listener) {
      const all = listeners.get(kind) ?? new Set();
      listeners.set(kind, all);
      all.add(listener as (event: never) => void);
      return () => all.delete(listener as (event: never) => void);
    },
    close() {
      closed = true;
      resized?.disconnect();
      unfile();
      listeners.clear();
      live.detach();
    },
  };
}
