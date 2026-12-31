// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图片上的批注：线程、草稿、列表都是 editor-kit 的（和白板、文档同一套），这里管图片这一侧：说的是哪一层的哪一点、标记此刻画在哪。
 *
 * 位置是一段 JSON（docs/module-api.md 里批注的 `location`）：`{ layer, p, at, src, area? }`，圈着的一块是一圈点，或一张蒙版的编号和框，反过来的带 `invert`。`p` 照那一层自己的坐标记，层挪了、放大了标记跟着走；
 * `at` 是落笔时在原图上的哪儿，层没了就画在那儿。圈着的一块照原图的坐标记，所以 `layer` 总是原图。空串是整张图。
 * 裁了、转了、加了边，记的都不变；画的时候才换到眼前的那一张上（sight.ts）。落在裁掉的地方的，标记停在右上角。
 */
import { agentReplies, createComments, createRestorePoints, followHref, latestReplied, localDrafts, watchAgentStatus, type CommentsController } from '@openartifactsai/editor-kit';
import { createAsks, IMAGE_ASKS } from '@openartifactsai/editor-kit/ask';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import type { AgentCapability, CommentsCapability, HistoryCapability, LinksCapability, PictureCanvas, ProposalsCapability } from '@openartifactsai/runtime';
import { useSyncExternalStore } from 'react';
import type { Desk } from './desk.ts';
import type { Layer } from './pieces.ts';
import type { Rims } from './rims.ts';
import { boundsOf, cornerOf, loopIn, outside, seen, tied, type Bounds, type Loop, type Point } from './sight.ts';
import { watched, type Watched } from './watch.ts';

interface Place { layer: string; /** 助手开的只说是哪一层，没有点。 */ p?: Point; at?: Point; src?: string; area?: unknown }

/** 图片的词表。 */
export const ASKS = createAsks(IMAGE_ASKS);
export const WHOLE = { whole: '整张图', say: '对整张图说一句' };
const NOTES = { hidden: '在藏着的那一层上', cropped: '在裁掉的地方', gone: '原来说的那一层找不到了，大约在这儿', swapped: '说这句以后，图在外面换过' };
/** 说的是一点，不是一样东西：算它多大，屏幕上的。 */
const AROUND = 22;
const MARKS_KEY = 'coda-artifacts-image-hide-marks';

export interface RemarksState { /** 人不想看到标记。 */ hidden: boolean; agent: { available: boolean; name: string; wakesIdle?: boolean } }

export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly state: Watched<RemarksState>;
  readonly talk: TalkDesk;
  /** 对一层里的一点（那一层自己的坐标）、圈着照片的一块说一句。没说是哪一点的挑个不挡着的地方。 */
  say(about: { layer: string; p: Point | null } | { area: Loop }): void;
  /** 标记此刻在眼前那一张的哪儿。下面说「占着哪一块」的都是眼前那一张上的。 */
  spot(anchor: string): { world: { x: number; y: number }; state: 'ok' | 'detached' | 'orphaned' } | null;
  /** 说的那样东西此刻占着哪一块，开着的时候描出来；原图、整张调色不描。 */
  about(anchor: string): Bounds | null;
  /** 圈着的那一块此刻占着哪儿；反过来的是整张照片。 */
  ring(anchor: string): Bounds | null;
  /** 圈着照片的哪一块：拿回手上用。 */
  areaOf(anchor: string): Loop | null;
  /** 正在说的、正开着的那条说的是圈的一块：照片的那一圈。 */
  talking(): Loop | null;
  note(anchor: string): string | null;
  lost(anchor: string): boolean;
  dismiss(): boolean;
  /** 说着的、开着的都收起来。 */
  putAway(): void;
  /** 那一处写成批注的位置是什么。 */
  placeOf(about: { layer: string; p: Point | null } | { area: Loop }): object | null;
  /** 看得见的字各占哪儿：标记别压着。 */
  words(): Bounds[];
  /** 位置说的是哪一层。 */
  layerOf(anchor: string): string | null;
  /** 位置说的是那一层的哪一点，照那一层自己的坐标；没说是哪一点的没有。 */
  pointOf(anchor: string): Point | null;
  /** 说的那样东西、那一点、圈的那块此刻占着哪儿；整张图、看不见的没有。 */
  boxOf(anchor: string): Bounds | null;
  /** 挂在这条批注上、还没采纳的面板。 */
  panelOf(thread: string): { id: string; kind: 'pick' | 'dials' } | null;
  /** 挂在这条批注上的面板都采纳了。 */
  taken(thread: string): boolean;
  /** 去看第 `n` 版：助手做那件事之前。 */
  back(n: number): void;
  /** 这一处写了一半的话正在「请助手做」里开着：不算一颗草稿标记。`null` 是没有了。 */
  hold(anchor: string | null): void;
  stop(): void;
}

export interface RemarksHost {
  scope: string;
  desk: Desk;
  rims: Pick<Rims, 'loop'>;
  caps: { comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; proposals: ProposalsCapability | null };
  /** 开一块面板。 */
  openPanel(id: string): void;
  /** 去看第 `n` 版。 */
  preview(n: number): void;
  notify(message: { title: string; description?: string }): void;
}

const isPoint = (value: unknown): value is Point => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
function parse(anchor: string): Place | null {
  try {
    const place = JSON.parse(anchor) as Place;
    return typeof place.layer === 'string' && (place.p === undefined || isPoint(place.p)) ? place : null;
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

export function createRemarks({ scope, desk, rims, caps, openPanel, preview, notify }: RemarksHost): Remarks {
  const { sight, camera } = desk;
  const state = watched<RemarksState>({ hidden: remembered(), agent: { available: false, name: '助手' } });
  const srcNow = (): string => ((desk.docs().get('canvas') as PictureCanvas | undefined)?.src ?? '').slice(0, 16);

  /** 右上角里一点：在藏着的层上、在裁掉的地方的标记停在这儿。 */
  const corner = (): { x: number; y: number } => ({ x: desk.plane()!.w - 44 / camera.get().zoom, y: 6 / camera.get().zoom });
  /** 露着的照片占的框。 */
  const shot = (): Bounds => sight.box(desk.docs(), 'photo')!;
  const whole = (): Bounds => [0, 0, desk.plane()!.w, desk.plane()!.h];
  const inside = ([x, y]: Point, [l, t, r, b]: Bounds): boolean => x >= l && y >= t && x <= r && y <= b;

  /** 没说是哪一点的，挑个不挡着的地方。 */
  function aside(layer: Layer): Point {
    const [l, t, r, b] = layer.kind === 'photo' ? shot() : whole();
    const { zoom } = camera.get();
    const ring = tied(layer) ? sight.ring(desk.docs(), layer) : null;
    const box = layer.kind === 'text' || layer.kind === 'picture' ? sight.box(desk.docs(), layer.id) : null;
    return ring ? cornerOf(ring) : box ? [Math.max(box[0], box[2] - 20 / zoom), box[1] + 10 / zoom] : [l + (r - l) * 0.85, t + (b - t) * 0.12];
  }
  /** 只露一块的，标记落在露着的地方；手正拖着的时候先估着。 */
  const inked = (layer: Layer, p: Point): Point => sight.shown(desk.docs(), layer, p, desk.trial()?.held ?? false);
  function spot(anchor: string): ReturnType<Remarks['spot']> {
    const place = parse(anchor);
    const plane = desk.plane();
    if (!place || !plane) return null;
    const { w, h } = plane;
    const layer = desk.layer(place.layer);
    if (!layer) {
      const [x, y] = (place.at && isPoint(place.at) ? sight.onPlane(desk.docs(), place.at) : null) ?? [w / 2, h / 2];
      return { world: { x: Math.min(w * 0.92, Math.max(0, x)), y: Math.min(h * 0.92, Math.max(0, y)) }, state: 'orphaned' };
    }
    if (!seen(layer) || cropped(place, layer)) return { world: corner(), state: 'detached' };
    // 说的是字：挂在那几个字右上角的外面，不压着字。
    const words = layer.kind === 'text' ? sight.box(desk.docs(), layer.id) : null;
    if (words) return { world: { x: words[2], y: words[1] }, state: 'ok' };
    const area = loopIn(place.area);
    const [x, y] = area ? within(cornerOf(edgeOf(area)), shot()) : inked(layer, (place.p && sight.toPlane(desk.docs(), layer, place.p)) ?? aside(layer));
    return { world: { x, y }, state: 'ok' };
  }
  const within = ([x, y]: Point, [l, t, r, b]: Bounds): Point => [Math.min(r, Math.max(l, x)), Math.min(b, Math.max(t, y))];
  /** 圈的边上的点，眼前那一张上的：标记、说话的框挂在真的边上。蒙版还在路上的先照它的框。 */
  const edgeOf = (area: Loop): Point[] => {
    const all = rims.loop(desk.docs(), area)?.flat() ?? [];
    return all.length > 0 ? all : sight.loop(desk.docs(), area) ?? [[shot()[2], shot()[1]]];
  };
  const spanOf = (area: Loop): Bounds | null => {
    const ring = area.invert ? null : sight.loop(desk.docs(), area);
    return area.invert ? shot() : ring && boundsOf(ring);
  };
  /** 说的那一处一点都露不出来。照片上的照露着的那一块算：加的边上没有照片。圈露着一部分的不算。 */
  function cropped({ p, area: on }: Place, layer: Layer): boolean {
    const docs = desk.docs();
    const area = loopIn(on);
    if (area) {
      const box = spanOf(area);
      return !box || outside(box, shot());
    }
    if (layer.kind === 'text' || layer.kind === 'picture' || layer.area) return sight.cropped(docs, layer);
    const at = p && sight.toPlane(docs, layer, p);
    return p !== undefined && (!at || !inside(at, layer.kind === 'photo' ? shot() : whole()));
  }
  function note(anchor: string): string | null {
    const place = parse(anchor);
    if (!place) return null;
    const at = spot(anchor)?.state;
    return at === 'orphaned' ? NOTES.gone : at === 'detached' ? (seen(desk.layer(place.layer)!) ? NOTES.cropped : NOTES.hidden) : place.src && srcNow() && place.src !== srcNow() ? NOTES.swapped : null;
  }
  const label = (anchor: string): string => {
    const place = parse(anchor);
    return !place ? WHOLE.whole : place.area ? '圈的一块' : desk.layer(place.layer)?.name ?? '没了的一层';
  };

  const { history, proposals } = caps;
  const restore = createRestorePoints({ comments: () => caps.comments, history: () => history, useHistoryAvailable: () => history !== null, preview, notify });
  // 宿主每次都给新的一份，没变的话照旧用原来那份。
  const shelf = watched({ now: proposals?.shelf() ?? null });
  const shelved = proposals?.onChange(() => {
    const now = proposals.shelf();
    if (JSON.stringify(now) !== JSON.stringify(shelf.get().now)) shelf.set({ now });
  });

  const comments: CommentsController<string> = createComments<string>({
    notify,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    label,
    state: (anchor) => spot(anchor)?.state ?? 'ok',
    stateNote: () => null, // 说的话各占一行，见 useNotes
    useNotes: (thread) => {
      const said = note(thread.anchor);
      return said ? [said] : [];
    },
    // 层改了名字，标题跟着；层没了，照说的时候叫什么。
    useTitles: () => (thread) => {
      const place = parse(thread.anchor);
      return place && !place.area ? desk.layer(place.layer)?.name ?? thread.label : thread.label;
    },
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    asks: ASKS.asksIn,
    openPanel,
    usePinPanel(thread) {
      const panel = useSyncExternalStore(shelf.subscribe, shelf.get).now?.panels.find((one) => one.thread === thread && !one.adopted);
      return panel ? { title: panel.title, fresh: !panel.seen, open: () => openPanel(panel.id) } : null;
    },
    reveal: (anchor) => {
      hide(false);
      const at = spot(anchor);
      if (at) show(at.world);
    },
    canComment: () => true,
    canSendToAgent: () => state.get().agent.available,
    agentName: () => state.get().agent.name,
    agentWakesIdle: () => state.get().agent.wakesIdle,
    viewerName: () => '我',
    // 批注里的相对路径从工作目录根算起。
    openLink: (href) => followHref(href, { links: caps.links, dir: '', here: () => {}, say: notify }),
    noun: '图片',
    wholeArtifact: () => '',
    draftStore: () => localDrafts(scope),
  });
  const { store } = comments;

  /** 放大着看、那一点在外面：挪过去。 */
  function show({ x, y }: { x: number; y: number }): void {
    if (!camera.get().fitted) camera.center([x, y]);
  }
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
    if (draft) setDraft(null); // 整张的那个框长在列表上，不在这里收
    else if (active !== null) setActive(null);
    else if (gone) dismissGone();
    else return false;
    return true;
  }
  const open = (now = store.getState()): string => now.draft || (now.draft === null && now.threads.find((one) => one.id === now.active)?.anchor) || '';

  const areaOf = (anchor: string): Loop | null => loopIn(parse(anchor)?.area);
  function where(about: Parameters<Remarks['say']>[0]): Place | null {
    const src = srcNow();
    const rounded = ([x, y]: Point): Point => [Math.round(x), Math.round(y)];
    if ('area' in about) {
      // 挑眼前最靠右上的那一点：照片转过的，原图上的右上不是眼前的右上。
      const { area } = about;
      const outside = area.invert ? { invert: true } : {};
      if (area.type === 'pixels' || area.invert) {
        if (!sight.loop(desk.docs(), area)) return null;
        const at = sight.onPaper(desk.docs(), cornerOf(edgeOf(area)));
        const { w, h } = desk.paper()!;
        const p: Point = at ? [Math.min(w, Math.max(0, Math.round(at[0]))), Math.min(h, Math.max(0, Math.round(at[1])))] : [0, 0];
        return { layer: 'photo', p, at: p, src, area: { ...(area.type === 'pixels' ? { type: area.type, px: area.px, box: area.box } : { type: area.type, points: area.points.map(rounded) }), ...outside } };
      }
      const ring = area.points.map((point) => ({ point, on: sight.onPlane(desk.docs(), point) })).filter((one): one is { point: Point; on: Point } => one.on !== null);
      if (ring.length === 0) return null;
      const far = cornerOf(ring.map(({ on }) => on));
      const at = rounded(ring.find(({ on }) => on === far)!.point);
      return { layer: 'photo', p: at, at, src, area: { type: 'polygon', points: area.points.map(rounded) } };
    }
    const layer = desk.layer(about.layer);
    if (!layer || !desk.paper()) return null;
    const p = about.p ?? sight.toOwn(desk.docs(), layer, inked(layer, aside(layer)));
    return { layer: layer.id, ...(p ? { p: rounded(p), at: rounded(sight.toPaper(desk.docs(), layer, p)) } : {}), src };
  }

  const watchers = new Set<() => void>();
  const tell = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  let held: string | null = null;
  const marked = (): boolean => {
    const { threads, showResolved, drafts, draft } = store.getState();
    return threads.some((one) => one.messages.length > 0 && (one.status === 'open' || showResolved) && !comments.isWhole(one))
      || drafts.some((one) => !comments.isWholeAnchor(one.anchor) && one.anchor !== held && !(draft !== null && comments.draftIndex([one], draft) === 0));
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
      // 开了一条、起了笔：手上选中的放下，同时只有一处；藏着的标记也出来。
      if ((now.active !== null && now.active !== before.active) || (now.draft && now.draft !== before.draft)) {
        desk.hold({});
        if (state.get().hidden) hide(false);
      }
      const about = open(now);
      if (was && !about) camera.again(); // 为了让开留话框挪上去的，挪回来
      was = about;
      tell();
    }),
    state.subscribe(tell),
    watchAgentStatus(caps.agent, ({ available, name, wakesIdle }) => state.set({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })),
    () => comments.stop(), () => shelved?.(),
  ];
  void comments.start(caps.comments);

  return {
    comments, state, talk, spot, note, dismiss, placeOf: where,
    putAway() {
      const { setDraft, setActive } = store.getState();
      setDraft(null);
      setActive(null);
    },
    words: () => sight.list(desk.docs()).filter((one) => one.kind === 'text' && seen(one)).map((one) => sight.box(desk.docs(), one.id)).filter((box) => box !== null),
    layerOf: (anchor) => parse(anchor)?.layer ?? null,
    hold(anchor) {
      if (anchor === held) return;
      held = anchor;
      tell();
    },
    pointOf: (anchor) => parse(anchor)?.p ?? null,
    areaOf,
    about(anchor) {
      const place = parse(anchor);
      const layer = place && !place.area ? desk.layer(place.layer) : null;
      if (!layer || !seen(layer) || layer.kind === 'photo' || (layer.kind === 'adjust' && !layer.area)) return null;
      return sight.box(desk.docs(), layer.id);
    },
    ring(anchor) {
      const area = areaOf(anchor);
      return area && spanOf(area);
    },
    boxOf(anchor) {
      const place = parse(anchor);
      const layer = place && desk.layer(place.layer);
      if (!layer || cropped(place, layer) || (!place.area && !seen(layer))) return null;
      const area = loopIn(place.area);
      if (area) return spanOf(area);
      if (layer.kind === 'text' || layer.kind === 'picture' || layer.area) return sight.box(desk.docs(), layer.id);
      const at = spot(anchor)!.world;
      const r = AROUND / camera.get().zoom;
      return [at.x - r, at.y - r, at.x + r, at.y + r];
    },
    panelOf(thread) {
      const found = proposals?.shelf()?.panels.find((one) => one.thread === thread && !one.adopted);
      const [first] = proposals?.list().find(({ id }) => id === found?.id)?.controls ?? [];
      return found ? { id: found.id, kind: first?.kind === 'choice' ? 'pick' : 'dials' } : null;
    },
    taken(thread) {
      const mine = proposals?.shelf()?.panels.filter((one) => one.thread === thread) ?? [];
      return mine.length > 0 && mine.every((one) => one.adopted);
    },
    back: (n) => void restore.go(n),
    talking: () => areaOf(open()),
    lost: (anchor) => anchor !== '' && spot(anchor)?.state === 'orphaned',
    say(about) {
      const place = where(about);
      if (place) store.getState().setDraft(JSON.stringify(place));
    },
    stop() {
      for (const stop of stops) stop();
      watchers.clear();
    },
  };
}
