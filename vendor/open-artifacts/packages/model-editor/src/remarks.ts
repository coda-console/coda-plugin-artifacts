// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维上的批注：线程、草稿、列表都是 editor-kit 的（和白板、图片同一套），这里管三维这一侧：说的是哪一件的哪一点、从哪看、哪一刻。
 *
 * 位置是一段 JSON，样子写在 `lib/three-d/README.md`「批注里的位置」：`{ part, point, normal, turn, clip?, time? }`。空串是整个模型。
 * 模块跟着换过的文件改它；跟得不准的带 `sure`：`likely` 是推的，`guess` 是说不准。
 */
import { agentReplies, createComments, createRestorePoints, followHref, latestReplied, localDrafts, watchAgentStatus, type CommentsController, type PickAct, type Place as Spotted } from '@openartifactsai/editor-kit';
import { createAsks, MODEL_ASKS } from '@openartifactsai/editor-kit/ask';
import { createShelf, type Shelf } from '@openartifactsai/editor-kit/ask/react';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import type { AgentCapability, CommentsCapability, HistoryCapability, LinksCapability, ModelShown, ProposalsCapability } from '@openartifactsai/runtime';
import type { Turn } from './eye.ts';
import { bareWhole, followedPlaces, modelOf, type ModelCode, type Table } from './host.ts';
import type { At, Stage } from './stage.ts';
import type { Hit } from './three.ts';
import { seconds } from '@openartifactsai/editor-kit/time';
import { watched, type Watched } from '@openartifactsai/editor-kit/watched';
import type { Part, Recorded, Spot, World } from './world.ts';

/** `src`：照哪一份原件说的（它哈希的前 16 位），节点号只在那一版里作数。`words`：那一件当时叫什么，模块跟着换。 */
export interface Place extends Spot { src?: string; words?: string; turn: Turn; clip?: string; time?: number; hidden?: string[]; solo?: string[]; sure?: 'likely' | 'guess' }
const srcOf = (world: World): string => world.model.src.slice(0, 16);

/** 三维的词表。 */
export const ASKS = createAsks(MODEL_ASKS);
export const WHOLE = { whole: '整个模型', say: '对整个模型说一句' };
/** 一句话最多说几处：和模块记得下的一样（`lib/places.mjs` 的 `MANY_PLACES`）。 */
export const MOST = 12;
const NOTES = { likely: '文件换过，这处是推的，不对就拖一下', guess: '文件换过，说不准是哪件了', hidden: '零件藏着' };
const MARKS_KEY = 'coda-artifacts-model-hide-marks';

export interface RemarksState { /** 人不想看到标记。 */ hidden: boolean; agent: { available: boolean; name: string; wakesIdle?: boolean }; /** 「请助手做」开着，人去掉了那一刻。 */ untimed: boolean }
export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly state: Watched<RemarksState>;
  readonly talk: TalkDesk;
  placeOf(anchor: string): Place | null;
  /** 这一件现在叫什么（整条路）；表里没有了是 `null`。 */
  nameOf(part: string): string | null;
  /** 正写着的、正开着的那条说的是哪儿。 */
  talking(): Place | null;
  /** 同上，说着几处的全给。 */
  talkingAll(): Place[];
  /** 说的那一刻：`Walking 1.3 秒`；没说是哪一刻的是空串。 */
  moment(place: Place | null): string;
  /** 「请助手做」里说着这几处，此刻交出去带着哪一刻；不带是空串。和交的时候补的是同一份写法。 */
  momentFor(at: Said): string;
  /** 正写着的这句去掉时刻；「请助手做」开着的就是那一句，一直管到换了说的那几处、收了卡片。 */
  timeless(): void;
  /** 跟得不准的那几句话；准的是 `null`。 */
  note(anchor: string): string | null;
  /** 这条此刻画不出标记：说不准是哪件，或者那一件不在眼前这一版里。 */
  lost(anchor: string): boolean;
  /** 把标记拖到了屏幕上的这一点。 */
  drop(thread: string, at: At): void;
  dismiss(): boolean;
  putAway(): void;
  /** 挂在这条批注上的面板（editor-kit 的 `ask/shelf.ts`）。 */
  panelOf: Shelf['panelOf'];
  taken: Shelf['taken'];
  /** 去看第 `n` 版：助手做那件事之前。 */
  back(n: number): void;
  /** 这几处写了一半的话正在「请助手做」里开着：不算一颗草稿标记。`null` 是没有了。 */
  hold(at: Said | null): void;
  /** 这一份草稿正在「请助手做」里开着。 */
  held(anchor: string): boolean;
  /**
   * 文件换过了：写了一半的跟过去。`before` 是最后认得的那张表，`seen` 是它的画面（中间断过一版的没有了）。
   * 回答认不准、去掉了几处和改说整个模型的几处，由调的人告诉人。
   */
  follow(before: Table, after: World, seen: World | null): { dropped: number; whole: number };
  stop(): void;
}

/** 一句话说着的一处或几处。 */
export interface Said { anchor: string; others?: readonly string[] | undefined }

export interface RemarksHost {
  scope: string;
  stage: Stage;
  code: ModelCode;
  caps: { comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; proposals: ProposalsCapability | null; /** 存着的那份零件表，带着人改过的。 */ docs(): Table };
  /** 打开这条批注上的面板。 */
  openPanel(id: string): void;
  /** 去看第 `n` 版。 */
  preview(n: number): void;
  /** 带人回到说这句话的地方。`said`：记着的原样（定点时补的角度不算它记过看法）。 */
  goTo(place: Place, said: Place): void;
  /** 眼前藏着、只看着的，和记下来的这一处看得见没有。 */
  shown(): ModelShown;
  shows(said: Recorded): boolean;
  /** 选着的那一列归画面这一页管（清单、画面、选中条读同一份）。锚是 `{ part, src }`，点出来的多带那一点。 */
  hand: { read(): readonly Spotted<string>[]; write(places: readonly Spotted<string>[]): void };
  /** 正好选着一件时，底下那一条中间放的那几颗。 */
  acts(places: readonly Spotted<string>[]): readonly PickAct[];
  /** 开了一条、起了笔：手上选中的放下。 */
  opened(): void;
  /** 都收起来了：为了让开卡片挪上去的画面放回去。 */
  closed(): void;
  /** 现在的那张表：眼前还是旧的一份时，叫法照它。 */
  table(): Table;
  notify(message: { title: string; description?: string }): void;
}

const isPoint = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
/** 锚里写的是什么，不问认不认得：选着的几处还没有角度，整个模型也写着 `part`。空串（整个模型）、读不出的是 `null`。 */
export function peek(anchor: string): Place | null {
  try {
    const place = JSON.parse(anchor) as Place | null;
    return typeof place?.part === 'string' ? place : null;
  } catch {
    return null;
  }
}
/** 说着哪几件；整个模型的不算。 */
export const partsIn = ({ anchor, others = [] }: Said): string[] => [anchor, ...others].flatMap((one) => {
  const part = peek(one)?.part;
  return part === undefined || part === 'model' ? [] : [part];
});
/** 整个模型、又没带点（读不出的也算）：只能单独说。 */
const wholeOf = (anchor: string): boolean => {
  const place = peek(anchor);
  return !place || bareWhole(place);
};
const four = (n: number): number => Number(n.toPrecision(6));
export function parsePlace(anchor: string): Place | null {
  try {
    const place = JSON.parse(anchor) as Place;
    // 整个模型是空串，或带着模型坐标里的一点、说话时的角度（从整个模型上说的）；一件可以只说是哪件（回助手问的那一句），点由画面补。
    return typeof place.part === 'string' && (isPoint(place.point) || (place.point === undefined && (place.part !== 'model' || place.turn !== undefined))) ? place : null;
  } catch {
    return null;
  }
}
const remembered = (): boolean => {
  try {
    return localStorage.getItem(MARKS_KEY) === '1';
  } catch {
    return false;
  }
};

export function createRemarks({ scope, stage, code, caps, openPanel, preview, hand, acts, goTo, shown, shows, opened, closed, table, notify }: RemarksHost): Remarks {
  const state = watched<RemarksState>({ hidden: remembered(), agent: { available: false, name: '助手' }, untimed: false });
  let names: { of: Table; list: Map<string, { path: string }> } | null = null;
  /** 现在叫什么；没有了是 `null`。 */
  const nameOf = (part: string): string | null => {
    const now = table();
    if (names?.of !== now) names = { of: now, list: code.parts.labelsOf(now) };
    return names.list.get(part)?.path ?? null;
  };
  const cache = new Map<string, Place | null>();
  // 没带点的那几条：头一回画的时候在看得见的地方给它定一个，记到这份模型换掉为止。
  const found = new WeakMap<World, Map<string, Place>>();
  function pinned(anchor: string, place: Place): Place {
    const world = stage.world();
    const part = world?.part(place.part);
    if (!world || !part) return place;
    let here = found.get(world);
    if (!here) found.set(world, here = new Map());
    const known = here.get(anchor);
    // 定过的点那一片后来不画了、这一件还露着：换一个画着的。
    if (known && (shows(known) || !shows(place))) return known;
    // 看得见的地方找不到（背面的、关在里头的）：用这一件离眼睛最近的一点。
    const hit = pointed(world, part) ?? stage.nearest(part);
    if (!hit) return known ?? place;
    const { point, normal, turn } = write(world, part, hit);
    const full: Place = { ...place, point, ...(normal ? { normal } : {}), turn: place.turn ?? turn };
    here.set(anchor, full);
    return full;
  }
  const placeOf = (anchor: string): Place | null => {
    const place = parsed(anchor);
    return place && place.point === undefined ? pinned(anchor, place) : place;
  };
  const parsed = (anchor: string): Place | null => {
    const known = cache.get(anchor);
    if (known !== undefined) return known;
    if (cache.size > 1000) cache.clear();
    const place = parsePlace(anchor);
    cache.set(anchor, place);
    return place;
  };
  /** 记的那一刻在眼前这张表里是哪一刻（和后台画图、一行地址问的是同一个函数）。 */
  const momentOf = (place: Place | null) => (place?.time === undefined ? null : code.view.momentAt(modelOf(table()), place));
  const moment = (place: Place | null): string => {
    const at = momentOf(place);
    return at?.clip === undefined ? '' : `${at.clip} ${seconds(at.time)} 秒`;
  };
  const lost = (anchor: string): boolean => {
    const place = parsed(anchor);
    if (place === null) return false;
    // 号只在写明的那一份原件里作数；整个模型没有号。
    const stale = place.part !== 'model' && place.src !== undefined && !modelOf(table()).src.startsWith(place.src);
    return stale || place.sure === 'guess' || !table().has(place.part);
  };
  const note = (anchor: string): string | null => {
    if (lost(anchor)) return NOTES.guess;
    const place = placeOf(anchor);
    // 照记下来的问：没带点的问这一件，画标记定的那一点不算。
    if (place && !shows(parsed(anchor) ?? place)) return NOTES.hidden;
    return place?.sure === 'likely' ? NOTES.likely : null;
  };
  const titleOf = (anchor: string, was = ''): string => {
    const place = placeOf(anchor);
    if (!place) return WHOLE.whole;
    const name = lost(anchor) ? null : nameOf(place.part);
    // 说不准时叫最后认得的那个名字，和工具说的「可能是「…」」一样。
    return name === null ? place.words || was || '说不准的一件' : [name, moment(place)].filter(Boolean).join('　');
  };

  const shelf = createShelf(caps.proposals, openPanel);
  const restore = createRestorePoints({ comments: () => caps.comments, history: () => caps.history, useHistoryAvailable: () => caps.history !== null, preview, notify });
  const comments: CommentsController<string> = createComments<string>({
    openPanel,
    usePinPanel: shelf.usePinPanel,
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    // 改一句交过的话，重新认一遍词：眼下没用的照样不算。
    asks(text, on, spot) {
      const [documents, parts] = [caps.docs(), partsIn(spot)];
      return ASKS.asksIn(text, on, ({ id }) => code.ask.useful(id, documents, parts));
    },
    notify,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    // 正写着的那一条，时刻在上面那颗能去掉的里面，标题里不再写一遍。
    label: (anchor) => (anchor !== '' && comments.store.getState().draft === anchor ? nameOf(placeOf(anchor)?.part ?? '') ?? WHOLE.whole : titleOf(anchor)),
    state: (anchor) => (lost(anchor) ? 'orphaned' : placeOf(anchor)?.sure === 'likely' ? 'moved' : 'ok'),
    stateNote: () => null, // 说的话各占一行，见 useNotes
    useNotes: (thread) => {
      const changed = momentOf(parsed(thread.anchor))?.changed;
      return [note(thread.anchor), changed ? code.view.momentNote(changed) : null].filter((said): said is string => Boolean(said));
    },
    useTitles: () => (thread) => titleOf(thread.anchor, thread.label),
    reveal: (anchor, thread) => {
      hide(false);
      // 整条点开、头一处找不到了：去后面头一处找得到的。卡片里点某一处的不递 `thread`，就是那一处。
      const to = (thread && lost(anchor) ? comments.placesOf(thread).find((one) => !lost(one.anchor))?.anchor : undefined) ?? anchor;
      const place = placeOf(to);
      if (place && !lost(to)) goTo(place, parsed(to)!);
    },
    canComment: () => true,
    canSendToAgent: () => state.get().agent.available,
    agentName: () => state.get().agent.name,
    agentWakesIdle: () => state.get().agent.wakesIdle,
    viewerName: () => '我',
    // 批注里的相对路径从工作目录根算起。
    openLink: (href) => followHref(href, { links: caps.links, dir: '', here: () => {}, say: notify }),
    noun: '模型',
    wholeArtifact: () => '',
    draftStore: () => localDrafts(scope),
    // 同一件、同一份原件就是同一处：再点它，接着写那一句，点和角度换成新的。整个模型上的点照原文比。
    same(a, b) {
      const [x, y] = [peek(a), peek(b)];
      return Boolean(x && y && x.part !== 'model' && x.part === y.part && (x.src ?? '') === (y.src ?? ''));
    },
    many: {
      most: MOST,
      other: true,
      more: (places) => !places.some(wholeOf),
      takes: (place, places) => places.length === 0 || (!wholeOf(place) && !places.some(wholeOf)),
      gone(anchor) {
        const place = peek(anchor);
        return place !== null && place.part !== 'model' && !table().has(place.part);
      },
      acts,
      hand,
      // 开卡片前照此刻重补一遍角度、时刻：上一回超过 12 处没开成的，不留旧的。
      settle() {
        const places = hand.read();
        const next = places.map((one) => ({ ...one, anchor: filled(one.anchor) }));
        if (next.some((one, n) => one.anchor !== places[n]!.anchor)) hand.write(next);
      },
      // 卡片上 `再指一处` 加的这时补；时刻照正写着的那句。
      now(anchor) {
        const place = peek(anchor);
        if (!place) return anchor;
        if (untimed(place)) return place.turn ? timelessOf(anchor) : filled(anchor, {});
        if (place.turn) return anchor;
        const first = peek(store.getState().open?.places[0]?.anchor ?? '');
        return filled(anchor, first?.turn ? { ...(first.clip === undefined ? {} : { clip: first.clip, time: first.time }) } : undefined);
      },
    },
  });
  const { store } = comments;

  function hide(hidden: boolean): void {
    try {
      localStorage.setItem(MARKS_KEY, hidden ? '1' : '0');
    } catch {
      // 记不下就只管这一次。
    }
    state.set({ hidden });
  }
  function dismiss(): boolean {
    const { draft, active, gone, setDraft, setActive, dismissGone } = store.getState();
    if (draft) setDraft(null); // 整个模型的那个框长在列表上，不在这里收
    else if (active !== null) setActive(null);
    else if (gone) dismissGone();
    else return false;
    return true;
  }
  const open = (now = store.getState()): string => now.draft || (now.draft === null && now.threads.find((one) => one.id === now.active)?.anchor) || '';

  /** 说的是哪一点：刚点过的那一点还在这一件里就用它；不然在看得见的地方找一点。 */
  function pointed(world: World, part: Part): Hit | null {
    const spots = world.points(part).map((p) => stage.onScreen(p));
    const box = stage.frame(part);
    if (!box) return null;
    const middle: At = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    const toward = (spot: At, k: number): At => [spot[0] * k + middle[0] * (1 - k), spot[1] * k + middle[1] * (1 - k)];
    for (const at of [middle, ...spots.map((spot) => toward(spot, 2 / 3)), ...spots.map((spot) => toward(spot, 0.94))]) {
      if (at[0] < 0 || at[1] < 0 || at[0] > stage.eye.w || at[1] > stage.eye.h) continue;
      const hit = stage.hitAt(at);
      if (hit && part.all.includes(hit.object)) return hit;
    }
    return null;
  }
  function timelessOf(anchor: string): string {
    const place = peek(anchor);
    if (!place) return anchor;
    const { clip: _clip, time: _time, ...rest } = place;
    return JSON.stringify(rest);
  }
  /** 「请助手做」正说着这一处，人按过 ×：不带时刻。 */
  const untimed = ({ part }: Place): boolean => state.get().untimed && holding !== null && partsIn(holding).includes(part);
  /** 此刻从哪看。 */
  const turned = (): Turn => {
    const { yaw, pitch, dist, target } = stage.eye.now();
    return { yaw: four(yaw), pitch: four(pitch), dist: four(dist), target: target.map(four) as Turn['target'] };
  };
  /** 此刻停在哪一刻：人碰过时间条才带。 */
  const moving = (world: World): Pick<Place, 'clip' | 'time'> => (stage.timed() ? code.view.thisMoment(world.model.clips, stage.clip(), stage.time()) : {});
  function write(world: World, part: Part, hit: Hit): Place {
    return { ...world.spot(part, hit), src: srcOf(world), turn: turned(), ...moving(world), ...code.shown.writeShown(shown()) } as Place;
  }
  /** 选着的一处补上此刻的看法：点了哪一点的带着那一点，清单里选的、框的不编一个点，说的就是那一整件。 */
  function filled(anchor: string, moment?: Pick<Place, 'clip' | 'time'>): string {
    const place = peek(anchor);
    const world = stage.world();
    if (!place || !world) return anchor;
    const { turn: _turn, clip: _clip, time: _time, hidden: _hidden, solo: _solo, ...said } = place;
    return JSON.stringify({ ...said, src: said.src ?? srcOf(world), turn: turned(), ...(moment ?? moving(world)), ...code.shown.writeShown(shown()) });
  }
  /**
   * 没写完的、正写着的每一处都过一遍 `to`。照 html-editor 的 `follow`：直接换进草稿里，字和卡片还是那一张。
   * `only`：只换正写着的这一句。
   */
  function reword(to: (anchors: readonly string[]) => readonly (string | null)[], only = false): void {
    const { drafts, open } = store.getState();
    // 正写着的那一张也在 `drafts` 里：照编号各过一次，数处数的才不重。
    const each = new Map([...drafts, ...(open ? [open] : [])].map((one) => [one.id, one]));
    const now = new Map([...each.values()].map((one) => {
      if (only && one.id !== open?.id) return [one.id, one];
      const next = to(one.places.map((each) => each.anchor));
      // `null` 是这一处去掉；留下的编号不变。
      const places = one.places.flatMap((each, n) => (next[n] === null ? [] : [{ ...each, anchor: next[n]! }]));
      if (places.length === one.places.length && places.every((each, n) => each.anchor === one.places[n]!.anchor)) return [one.id, one];
      const [anchor, ...others] = places.map((each) => each.anchor);
      const { others: _, ...rest } = one;
      return [one.id, { ...rest, places, anchor: anchor!, ...(others.length > 0 ? { others } : {}) }];
    }));
    const next = open ? now.get(open.id)! : open;
    if (next !== open || drafts.some((one) => now.get(one.id) !== one)) store.setState({ drafts: drafts.map((one) => now.get(one.id)!), open: next, draft: next && next.anchor });
  }

  const watchers = new Set<() => void>();
  const tell = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  /** 正在「请助手做」里开着的那一份。 */
  let holding: Said | null = null;
  const held = (anchor: string): boolean => {
    const own = holding && store.getState().drafts[comments.wordsIndex(store.getState(), holding.anchor, holding.others)];
    return own?.anchor === anchor;
  };
  const marked = (): boolean => {
    const { threads, showResolved, drafts, draft } = store.getState();
    return threads.some((one) => one.messages.length > 0 && (one.status === 'open' || showResolved) && !comments.isWhole(one))
      || drafts.some((one) => !comments.isWholeAnchor(one.anchor) && !held(one.anchor) && !(draft !== null && comments.draftIndex([one], draft) === 0));
  };
  const talk: TalkDesk = {
    state() {
      const { available, listed, listOpen, threads } = store.getState();
      return { available, ready: listed, open: listOpen, count: threads.filter((one) => one.status === 'open' && one.messages.length > 0).length, replies: agentReplies(threads), hidden: state.get().hidden, marked: marked() };
    },
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    toggle: (on = !store.getState().listOpen) => store.getState().setListOpen(on),
    latest() {
      const thread = latestReplied(store.getState().threads);
      if (!thread || comments.isWhole(thread)) return false;
      comments.show(thread);
      return true;
    },
    hide,
  };

  let was = '';
  const stops = [
    store.subscribe((now, before) => {
      if ((now.active !== null && now.active !== before.active) || (now.draft && now.draft !== before.draft)) {
        opened();
        if (state.get().hidden) hide(false);
      }
      const saying = open(now);
      if (was && !saying) closed();
      was = saying;
      tell();
    }),
    state.subscribe(tell),
    watchAgentStatus(caps.agent, ({ available, name, wakesIdle }) => state.set({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })),
    () => comments.stop(),
  ];
  void comments.start(caps.comments);

  return {
    comments, state, talk, placeOf, nameOf, moment, note, lost,
    momentFor({ anchor, others }) {
      const now = store.getState();
      return moment(peek(comments.adapter.many!.now!(now.drafts[comments.wordsIndex(now, anchor, others)]?.anchor ?? anchor)));
    },
    dismiss, held,
    panelOf: shelf.panelOf, taken: shelf.taken,
    back: (n) => void restore.go(n),
    hold(at) {
      if (JSON.stringify(at) === JSON.stringify(holding)) return;
      holding = at;
      if (state.get().untimed) state.set({ untimed: false });
      tell();
    },
    talking: () => placeOf(open()),
    talkingAll() {
      const { open: writing, threads, active } = store.getState();
      const thread = writing ? null : threads.find((one) => one.id === active);
      const anchors = writing ? writing.places.map((one) => one.anchor) : thread ? comments.placesOf(thread).map((one) => one.anchor) : [];
      return anchors.flatMap((anchor) => placeOf(anchor) ?? []);
    },
    // 时刻一句话只有一个：一次去掉每一处的。
    timeless() {
      if (holding) state.set({ untimed: true });
      else reword((anchors) => anchors.map(timelessOf), true);
    },
    drop(thread, at) {
      const world = stage.world();
      const hit = stage.hitAt(at);
      if (world && hit) void comments.move(thread, JSON.stringify(write(world, world.partOf(hit.object), hit)));
    },
    putAway() {
      const { setDraft, setActive } = store.getState();
      setDraft(null);
      setActive(null);
    },
    // 正写着的、写了一半搁着的，每一处跟各的；字一个不动。
    follow(before, after, seen) {
      const told = { dropped: 0, whole: 0 };
      /** 原来那一点落在模型哪儿（新一版的模型坐标）。 */
      const onModel = (place: Place): Spot['point'] | null => {
        const p = seen?.at(place);
        return p ? code.view.readPoint(code.view.writePoint(after.root.worldToLocal(p).toArray()).slice(1, -1)) : null;
      };
      reword((anchors) => {
        const read = anchors.map(parsed);
        // 读不出的只有整个模型那个空串，它单独一处，换什么都是它。
        if (read.some((place) => place === null)) return anchors;
        const went = followedPlaces(code, read as Place[], before, after.table, onModel);
        told.dropped += went.dropped;
        told.whole += went.whole;
        return went.places.map((place) => place && JSON.stringify(place));
      });
      return told;
    },
    stop() {
      for (const stop of stops) stop();
      shelf.stop();
      watchers.clear();
    },
  };
}
