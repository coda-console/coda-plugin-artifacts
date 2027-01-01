// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维上的批注：线程、草稿、列表都是 editor-kit 的（和白板、图片同一套），这里管三维这一侧：说的是哪一件的哪一点、从哪看、哪一刻。
 *
 * 位置是一段 JSON，样子写在 `lib/three-d/README.md`「批注里的位置」：`{ part, point, normal, turn, clip?, time? }`。空串是整个模型。
 * 模块跟着换过的文件改它；跟得不准的带 `sure`：`likely` 是推的，`guess` 是说不准。
 */
import { agentReplies, createComments, followHref, latestReplied, localDrafts, watchAgentStatus, type CommentsController } from '@openartifactsai/editor-kit';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import type { AgentCapability, CommentsCapability, LinksCapability } from '@openartifactsai/runtime';
import type { Turn } from './eye.ts';
import { carried, modelOf, type ModelCode, type Table } from './host.ts';
import type { At, Stage } from './stage.ts';
import type { Hit } from './three.ts';
import { seconds } from './time.ts';
import { watched, type Watched } from './watch.ts';
import type { Part, Spot, World } from './world.ts';

/** `src`：照哪一份原件说的（它哈希的前 16 位），节点号只在那一版里作数。`words`：那一件当时叫什么，模块跟着换。 */
export interface Place extends Spot { src?: string; words?: string; turn: Turn; clip?: string; time?: number; hidden?: string[]; sure?: 'likely' | 'guess' }
const srcOf = (world: World): string => world.model.src.slice(0, 16);

export const WHOLE = { whole: '整个模型', say: '对整个模型说一句' };
const NOTES = { likely: '文件换过，这处是推的，不对就拖一下', guess: '文件换过，说不准是哪件了' };
const MARKS_KEY = 'coda-artifacts-model-hide-marks';

export interface RemarksState { /** 人不想看到标记。 */ hidden: boolean; agent: { available: boolean; name: string; wakesIdle?: boolean } }
export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly state: Watched<RemarksState>;
  readonly talk: TalkDesk;
  placeOf(anchor: string): Place | null;
  /** 对着选中的这一件说一句。 */
  say(part: Part): void;
  /** 刚才点在哪一点上：说的就是那儿。换选了、放掉了给 `null`。 */
  aim(hit: Hit | null): void;
  /** 选着的这一件，写成批注的位置。 */
  about(part: Part): Place | null;
  /** 正写着的、正开着的那条说的是哪儿。 */
  talking(): Place | null;
  /** 说的那一刻：`Walking 1.3 秒`；没说是哪一刻的是空串。 */
  moment(place: Place | null): string;
  /** 正写着的这句去掉时刻。 */
  timeless(): void;
  /** 跟得不准的那几句话；准的是 `null`。 */
  note(anchor: string): string | null;
  /** 这条此刻画不出标记：说不准是哪件，或者那一件不在眼前这一版里。 */
  lost(anchor: string): boolean;
  /** 把标记拖到了屏幕上的这一点。 */
  drop(thread: string, at: At): void;
  dismiss(): boolean;
  putAway(): void;
  /** 文件换过了：正写着的那句跟过去。 */
  follow(before: World, after: World): void;
  stop(): void;
}

export interface RemarksHost {
  scope: string;
  stage: Stage;
  code: ModelCode;
  caps: { comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null };
  /** 带人回到说这句话的地方。 */
  goTo(place: Place): void;
  /** 开了一条、起了笔：手上选中的放下。 */
  opened(): void;
  /** 都收起来了：为了让开卡片挪上去的画面放回去。 */
  closed(): void;
  /** 现在的那张表：眼前还是旧的一份时，叫法照它。 */
  table(): Table;
  notify(message: { title: string; description?: string }): void;
}

const isPoint = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
export function parsePlace(anchor: string): Place | null {
  try {
    const place = JSON.parse(anchor) as Place;
    // 整个模型是空串，或带着模型坐标里的一点；一件可以只说是哪件（回助手问的那一句），点由画面补。
    return typeof place.part === 'string' && (isPoint(place.point) || (place.point === undefined && place.part !== 'model')) ? place : null;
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

export function createRemarks({ scope, stage, code, caps, goTo, opened, closed, table, notify }: RemarksHost): Remarks {
  const state = watched<RemarksState>({ hidden: remembered(), agent: { available: false, name: '助手' } });
  let aimed: Hit | null = null;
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
    if (known) return known;
    const hit = pointed(world, part);
    if (!hit) return place;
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
  const momentOf = (place: Place | null) => (place?.time === undefined ? null : code.view.momentAt(modelOf(table()).clips, place));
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
  const note = (anchor: string): string | null => (lost(anchor) ? NOTES.guess : placeOf(anchor)?.sure === 'likely' ? NOTES.likely : null);
  const titleOf = (anchor: string, was = ''): string => {
    const place = placeOf(anchor);
    if (!place) return WHOLE.whole;
    const name = lost(anchor) ? null : nameOf(place.part);
    // 说不准时叫最后认得的那个名字，和工具说的「可能是「…」」一样。
    return name === null ? place.words || was || '说不准的一件' : [name, moment(place)].filter(Boolean).join('　');
  };

  const comments: CommentsController<string> = createComments<string>({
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
    reveal: (anchor) => {
      hide(false);
      const place = placeOf(anchor);
      if (place && !lost(anchor)) goTo(place);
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
    if (aimed && part.all.includes(aimed.object)) return aimed;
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
  function write(world: World, part: Part, hit: Hit): Place {
    const at = stage.timed() && world.model.clips[stage.clip()] ? { clip: code.view.clipKey(world.model.clips, stage.clip()), time: code.view.roundTime(stage.time()) } : {};
    const { yaw, pitch, dist, target } = stage.eye.now();
    const four = (n: number): number => Number(n.toPrecision(6));
    return { ...world.spot(part, hit), src: srcOf(world), turn: { yaw: four(yaw), pitch: four(pitch), dist: four(dist), target: target.map(four) as Turn['target'] }, ...at };
  }
  const about = (part: Part): Place | null => {
    const world = stage.world();
    const hit = world && pointed(world, part);
    return hit ? write(world, part, hit) : null;
  };
  /** 正写着的这句换个地方说，字跟过去。 */
  function rewrite(anchor: string): void {
    const now = store.getState();
    const { draft } = now;
    if (draft === null || draft === anchor) return;
    const words = now.open?.text ?? now.drafts[comments.wordsIndex(now, draft)]?.text ?? '';
    now.writeDraft(draft, '');
    now.setDraft(anchor);
    if (words) store.getState().writeDraft(anchor, words);
  }

  const watchers = new Set<() => void>();
  const tell = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  const marked = (): boolean => {
    const { threads, showResolved, drafts, draft } = store.getState();
    return threads.some((one) => one.messages.length > 0 && (one.status === 'open' || showResolved) && !comments.isWhole(one))
      || drafts.some((one) => !comments.isWholeAnchor(one.anchor) && !(draft !== null && comments.draftIndex([one], draft) === 0));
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
    comments, state, talk, placeOf, about, moment, note, lost, dismiss,
    aim(hit) {
      aimed = hit;
    },
    say(part) {
      const place = about(part);
      if (!place) return notify({ title: '这一件现在看不见，转过来再说' });
      aimed = null;
      store.getState().setDraft(JSON.stringify(place));
    },
    talking: () => placeOf(open()),
    timeless() {
      const place = placeOf(store.getState().draft ?? '');
      if (!place) return;
      const { clip: _clip, time: _time, ...rest } = place;
      rewrite(JSON.stringify(rest));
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
    follow(before, after) {
      aimed = null;
      const { draft } = store.getState();
      const place = draft ? parsed(draft) : null;
      if (!draft || !place) return;
      const to = carried(code, place, before.table, after.table);
      if (to.sure !== 'guess' && after.part(to.part)) return rewrite(JSON.stringify(to));
      // 说不准是哪件了：字留着，算说整个模型的那一处；原来那一点画在哪，还说那儿。
      const p = before.at(placeOf(draft) ?? place);
      const { normal: _normal, point: _point, sure: _sure, ...rest } = place;
      const point = p ? code.view.readPoint(code.view.writePoint(after.root.worldToLocal(p).toArray()).slice(1, -1)) : null;
      // 时刻照整个模型再跟这一步：动画的段换了文件要照两版认。
      const { src: _src, ...said } = carried(code, { ...rest, part: 'model' }, before.table, after.table);
      rewrite(JSON.stringify({ ...said, ...(point ? { point } : {}) }));
      notify({ title: '文件刚换过，说不准是哪件了：先算说整个模型的' });
    },
    stop() {
      for (const stop of stops) stop();
      watchers.clear();
    },
  };
}
