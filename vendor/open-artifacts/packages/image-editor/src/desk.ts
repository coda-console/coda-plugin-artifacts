// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上正在弄的，和此刻画着的那一份图层。各处（舞台、图层那一块、选中条、批注）都从这里问，变了从这里听。
 * 改动只经 `act` 交给宿主，这里不记旧样子。还没算一步的盖在画面上，先后是：旧版本（整份换掉）→ 面板在试的 → 手上正挪正拨的 → 停在一个选项上先看看的。
 * 裁剪那一屏看的是整张：最后再过一道（`through`），只换怎么裁，图层都是真的。
 * 做别的事之前先叫 `settle`：打着的字、拨着的杆就地算一步，两件事不搅在一起。手上抓着的一下（{@link Grab}）也由它收掉，所以撤销、离开、选别的都不用另管。
 * 人点出来的走 `act`、`hold`；等网络等来的走 `arrive`、`offer`：那时人在做别的，不收正打着的字，也不换手上的。
 */
import type { LayerAction, LayerReceipt, LayersCapability, PictureCanvas, PictureDocs, PictureFrame, PictureLayer, PicturePlane } from '@openartifactsai/runtime';
import type { Camera } from './camera.ts';
import type { Ring } from './area-draft.ts';
import type { Layer } from './pieces.ts';
import { croppedAs, FRAME, layerIn, loopOf, pathOf, seen, type Loop, type Point, type Sight } from './sight.ts';
import { watched, type Watched } from './watch.ts';

export interface Hand {
  /** 选中的那一层；`p` 是点在哪儿，照那一层自己的坐标：它挪了、画面裁了都还是那一点。从图层那一块选的没有。 */
  picked: { id: string; p: Point | null } | null;
  /** 圈着照片的一块，写得进文件的样子。 */
  area: Loop | null;
  /** 拿着「圈一块」时手上的那一圈（area-draft.ts），一份不改的；没改过形状的，`area` 是同一圈。不带它的 {@link Desk.hold} 就是放下。 */
  ring: Ring | null;
  /** 拿在手上的。 */
  tool: 'area' | 'text' | null;
}
const EMPTY: Hand = { picked: null, area: null, ring: null, tool: null };

/** 一层上的几处新值：`at`、`text.size`、`adjust.light`……和 `/act` 的 `set` 一样写。 */
export type Values = Record<string, unknown>;
/** 正挪、正拉、正拨着的，还没算一步。`id` 是哪一层，{@link FRAME} 是裁剪。 */
export interface Trial { id: string; set: Values; /** 手还按着。 */ held: boolean }

/** 手上抓着的一下：从按下到松手。同时只有一下，按下就拿，不等拖起来。拿着的时候自己那条路上别叫会 `settle` 的，不然自己把自己收掉。 */
export interface Grab {
  /** 还算不算。被别的事收掉以后是假：余下的移动、松手都不算。 */
  readonly live: boolean;
  /** 松手：试着的算一步。收掉过的什么也不做。 */
  keep(): void;
  /** 不要这一下：试着的退回去。收掉过的什么也不做。 */
  drop(): void;
}

/** 能写字的地方。 */
export const FIELDS = 'input:not([type=range], [type=radio], [type=checkbox]), textarea, [contenteditable]';
/** 光标在哪个能写字的地方里：留话框、面板里的都算。 */
function writing(): boolean {
  let node = globalThis.document?.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  return node?.matches(FIELDS) ?? false;
}

/** 键盘拨的：停这么久算一步，毫秒。 */
const STILL_MS = 500;

export const itemOf = (layer: object, item: string): unknown => item.split('.').reduce<unknown>((one, key) => (one as Record<string, unknown> | undefined)?.[key], layer);
/** 两样东西一样不一样，按内容比：键写的先后不算，写成 `undefined` 的当没有。 */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || a === b) return a === b;
  const [one, two] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  return Array.isArray(a) === Array.isArray(b) && [...new Set([...Object.keys(one), ...Object.keys(two)])].every((key) => same(one[key], two[key]));
}
/** 换上几处新值的那一层；`null` 是去掉那一项。 */
export function withValues<T extends object>(layer: T, set: Values): T {
  const next = structuredClone(layer) as Record<string, unknown>;
  for (const [item, value] of Object.entries(set)) {
    const keys = item.split('.');
    const last = keys.pop()!;
    const holder = keys.reduce<Record<string, unknown>>((one, key) => (one[key] ??= {}) as Record<string, unknown>, next);
    if (value === null) delete holder[last];
    else holder[last] = value;
  }
  return next as T;
}

export interface Desk {
  layers: LayersCapability;
  sight: Sight;
  camera: Camera;
  touch: boolean;
  hand: Watched<Hand>;
  /** 此刻画着的，盖上去的都算。没变还是同一个对象。 */
  docs(): PictureDocs;
  /** 画着的换成这样裁，图层不动：`how` 收真要裁成的那一份。`null` 是照真的画。 */
  through(how: ((docs: PictureDocs) => PictureFrame | null) | null): void;
  /** 真要裁成的那一份，正试着的也算：框、数、成品多大照它。平时就是 {@link docs}。 */
  kept(): PictureDocs;
  layer(id: string): Layer | null;
  /** 不算手上在试的：拨杆从这里起。 */
  still(id: string): Layer | null;
  /** 原图多大、是哪一张。 */
  paper(): PictureCanvas | null;
  /** 眼前的那一张：裁过、转过、加过边的。 */
  plane(): PicturePlane | null;
  mayEdit(): boolean;
  /** 拖得动、拉得大的：字、小图，看得见的。原图、调色拖不动。 */
  movable(id: string): boolean;
  /** 那一点从上到下有谁。手指粗，容得多一点。 */
  under(p: Point): string[];
  /** 撤得了、重做得了：刚做、还没听到准话的，手上还没算一步的，也撤得了。 */
  steps(): { undo: boolean; redo: boolean };
  /** 做一步。手上没算完的先算。没做成是 `null`，已经说过了。 */
  act(action: LayerAction): Promise<LayerReceipt | null>;
  /** 等来的一步：不收人手上的。正看着旧版本就先留着，回到现在再做。 */
  arrive(action: LayerAction): Promise<LayerReceipt | null>;
  undo(): void;
  redo(): void;
  remove(id: string): void;
  /** 只留交来的这几样，别的放下。 */
  hold(next: Partial<Hand>): void;
  /** 等来的，想换手上的：人正忙着、看着旧版本就不换，回答 `false`。 */
  offer(next: Partial<Hand>): boolean;
  /** 人正打着字、拖着、拨着、圈着。 */
  busy(): boolean;
  /** 手上正有一下没完：按着画面、抓着、拨着。完了会告诉一声。 */
  holding(): boolean;
  /**
   * 抓一样东西，`id` 同 {@link Trial}。先把别处拨着没落的算掉，上一下还没完的也收掉。那一层被别处删了，这一下就没了：同一个编号又回来的是另一层。
   * `ended`：被别的事收掉时叫一声，这时试着的还没落，拿着的人清掉自己记的；自己 `keep`、`drop` 的不叫。
   */
  grab(id: string, ended?: () => void): Grab;
  /** 手上抓着的那一下不要了（按了 Esc），不管是谁拿着。没抓着回答 `false`。 */
  letGo(): boolean;
  /** 手指、鼠标按着画面。 */
  touching(on: boolean): void;
  /** 有一样东西还在路上（页面没了下次说得出是哪样）。到了、不来了叫回答的那个函数。 */
  awaiting(name: string): () => void;
  /** 正试着的：手按着的、键盘拨着还没停的。 */
  trial(): Trial | null;
  /** 这一层换上这几处看看，还不算一步。`held` 是手按着，松手叫 `land`；不是的停半秒自己算。模块不收的值不换，回答 `false`。 */
  attempt(id: string, set: Values, held: boolean): boolean;
  /** 正试着的算一步；`false` 是不要了。 */
  land(keep?: boolean): void;
  /** 停在一个选项上，先看看那样；移开交 `null`。 */
  peek(id: string, set: Values | null): void;
  /** 面板在试的：照现在的算出来是什么样。 */
  cover(effect: ((docs: PictureDocs) => PictureDocs) | null): void;
  /** 改着一个圈：画着的再过一道，在试的都盖好以后。`null` 是照真的画。 */
  mending(how: ((docs: PictureDocs) => PictureDocs) | null): void;
  /** 看一个旧版本，整份换成它；`null` 回到现在。 */
  see(old: PictureDocs | null): void;
  viewing(): boolean;
  settle(): void;
  /** 这一页要走了：手上的算完，留着的也交出去。 */
  finish(): void;
  /** 圈着的一块换了样子，选中的照旧。手上已经不是「圈一块」的不换，回答 `false`。 */
  ringed(ring: Ring | null): boolean;
  /** 圈一块自己登记：手上有草稿时，撤销、重做先退它的。 */
  onRing(draft: RingHand): void;
  /** 打字的那一处自己登记。 */
  onTyping(typing: TypingHand): void;
  /** 手上的变了，画面不用跟着变：打了一个字。 */
  moved(): void;
  /** 新的一层叫什么编号。 */
  newId(kind: 'text' | 'pic' | 'spot' | 'tone'): string;
  /** 重了名的后面加个数。 */
  named(name: string): string;
  say(text: string): void;
  /** 图层或手上的变了（看哪儿变了听 `camera`）。 */
  onChange(watcher: () => void): () => void;
  /** 交出去了一步，`answer` 是它的回执；撤销、重做也算。 */
  onSent(watcher: (action: LayerAction, answer: Promise<LayerReceipt | null>) => void): () => void;
  stop(): void;
}

export interface RingHand {
  /** 退一步、重做一步；手上没有可退的是 `false`，照旧退文档的。 */
  back(way: 'undo' | 'redo'): boolean;
  /** `only`：改着一个圈，只退这里头的，退到头就停。`again`：手上是撤销放回来的一圈、还没动过，重做就是账上那一步。 */
  steps(): { undo: boolean; redo: boolean; only: boolean; again: boolean };
  /** 账上这就要撤、要重做的一步，回来会换掉手上的圈：接着按的先等它。 */
  waits(way: 'undo' | 'redo'): boolean;
  /** 这一页要走了：改到一半的算完。 */
  leave(): void;
}

export interface TypingHand {
  on(): boolean;
  /** 别的事要开始了，先把它算完。 */
  end(): void;
  /** 这时候停手会是哪一步；没改什么是 `null`。 */
  step(): LayerAction | null;
}

export interface DeskHost {
  layers: LayersCapability;
  sight: Sight;
  camera: Camera;
  touch: boolean;
  /** 底中一闪的一句。 */
  say(text: string): void;
  /** 人刚改了一处。 */
  changed(): void;
}

/** 一项一项叫什么：和「这一层」、选中条上的字一样。 */
const CALLED: Record<string, string> = {
  at: '位置', size: '大小', place: '先后', name: '名字', opacity: '不透明度', glow: '光晕', area: '圈的地方', hidden: '显示和隐藏',
  box: '裁剪的框', pose: '朝向', pad: '加的边', round: '圆角', fill: '底色',
  'text.t': '字', 'text.size': '大小', 'text.weight': '粗细', 'text.color': '颜色', 'text.align': '对齐', 'text.line': '行距', adjust: '调色',
  'adjust.light': '明暗', 'adjust.contrast': '对比', 'adjust.shadows': '阴影', 'adjust.highlights': '高光', 'adjust.warm': '冷暖', 'adjust.saturation': '浓淡', 'adjust.vibrance': '鲜艳度',
  'adjust.reds': '红色', 'adjust.yellows': '黄色', 'adjust.greens': '绿色', 'adjust.cyans': '青色', 'adjust.blues': '蓝色', 'adjust.magentas': '洋红色',
};
const AGAIN = '后来又改过';
/** 撤销、重做时有几样没动，怎么跟人说。别人后来改过同一层的，说清是谁、哪几样；说不清的照模块给的原因说。 */
const FRAMED = ['box', 'pose', 'pad', 'round', 'size', 'fill'];
export function stuck({ done, skipped }: NonNullable<LayerReceipt['undone']>, way: string, layerOf: (id: string) => Layer | null): string {
  const [{ layer, by, why }] = skipped as [typeof skipped[number]];
  // 裁剪也报成 `frame`，和编号正好叫这个的图层分开：几项的名字对得上，又没有这一层，或那几项图层没有。
  const framed = layer === 'frame' && skipped.every(({ item }) => item !== null && FRAMED.includes(item) && (item !== 'size' || !layerOf(layer)));
  const { name = null, kind = null } = framed ? { name: '裁剪' } : layerOf(layer) ?? {};
  const parts = [...new Set(skipped.flatMap(({ item, touched }) => (item === null ? touched ?? [] : [item]))
    .map((item) => (item === 'opacity' && kind === 'adjust' ? '强弱' : framed && item === 'size' ? '成品大小' : CALLED[item] ?? CALLED[item.split('.')[0]!])))];
  if (name === null || parts.length < 1 || parts.length > 3 || parts.some((one) => one === undefined) || skipped.some((one) => one.layer !== layer || one.by !== by || (one.why !== AGAIN && !one.touched))) {
    return done ? `有 ${skipped.length} 处${why}，留着没动` : `${way}不了：${name === null ? '' : `「${name}」`}${why}`;
  }
  const what = `${by === 'agent' ? '助手' : ''}${AGAIN}「${name}」的${parts.join('、')}`;
  return done ? `${what}，那里没动` : `${way}不了：${what}`;
}

export function createDesk({ layers, sight, camera, touch, say, changed }: DeskHost): Desk {
  const { doc, frame } = layers.code;
  const hand = watched<Hand>(EMPTY);
  const watchers = new Set<() => void>();
  /** 在路上的几件，和它们做成以后撤得了、重做得了没有：回答还没到就又按了，不能丢。 */
  let going = 0;
  let ahead = { undo: false, redo: false };
  let trial: Trial | null = null;
  let peeking: { id: string; set: Values } | null = null;
  let effect: ((docs: PictureDocs) => PictureDocs) | null = null;
  let old: PictureDocs | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let typing: TypingHand = { on: () => false, end() {}, step: () => null };
  let ringing: RingHand = { back: () => false, steps: () => ({ undo: false, redo: false, only: false, again: false }), waits: () => false, leave() {} };
  let mender: ((docs: PictureDocs) => PictureDocs) | null = null;
  const heard = new Set<Parameters<Desk['onSent']>[0]>();
  let pressed = false;
  let grabbed: { id: string; ended?: (() => void) | undefined } | null = null;
  const coming = new Set<{ name: string }>();
  /** 等来了、正看着旧版本所以先留着的。 */
  const waiting: { action: LayerAction; done(receipt: LayerReceipt | null): void }[] = [];
  let count = 0;
  let last: { from: unknown[]; out: PictureDocs } | null = null;
  let through: ((docs: PictureDocs) => PictureFrame | null) | null = null;
  let shownAs: { how: unknown; from: PictureDocs; frame: PictureFrame | null; out: PictureDocs } | null = null;

  const frameNow = (docs: PictureDocs): PictureFrame | undefined => docs.get('frame') as PictureFrame | undefined;
  /** 换上几处新值的那一层，调色收成存着的写法：先画的和存下来的是同一份。 */
  const withSet = <T extends object>(layer: T, set: Values): T => {
    const next = withValues(layer, set) as T & Pick<PictureLayer, 'adjust'>;
    return next.adjust ? { ...next, adjust: doc.plainAdjust(next.adjust) } : next;
  };
  const over = (docs: PictureDocs, on: { id: string; set: Values } | null): PictureDocs => {
    if (on?.id === FRAME) return croppedAs(docs, doc.framed(frameNow(docs), on.set));
    const layer = on && (docs.get(pathOf(on.id)) as PictureLayer | undefined);
    return layer ? new Map(docs).set(pathOf(on.id), withSet(layer, on.set)) : docs;
  };
  const kept = (): PictureDocs => {
    const from = [old ?? layers.docs(), effect, trial, peeking, mender];
    if (last && from.every((one, i) => one === last!.from[i])) return last.out;
    let out = from[0] as PictureDocs;
    if (!old) out = over(over(effect ? effect(out) : out, trial), peeking);
    if (!old && mender) out = mender(out);
    last = { from, out };
    return out;
  };
  /** 拖着框时台面上的一点没变：回同一个对象，画过的格子、量过的都还认。 */
  const docs = (): PictureDocs => {
    const from = kept();
    if (!through || !from.has('canvas')) return from;
    const was = shownAs?.how === through ? shownAs : null;
    if (was?.from === from) return was.out;
    const next = through(from);
    const frame = was && same(was.frame, next) ? was.frame : next;
    const steady = was !== null && was.frame === frame && [...new Set([...from.keys(), ...was.from.keys()])].every((path) => path === 'frame' || from.get(path) === was.from.get(path));
    shownAs = { how: through, from, frame, out: steady ? was.out : croppedAs(from, frame) };
    return shownAs.out;
  };
  /** 正试着的现在算一步会是哪一步；没变是 `null`。 */
  function stepOf({ id, set: all }: Trial): LayerAction | null {
    const now = id === FRAME ? frameNow(layers.docs()) ?? {} : layerIn(layers.docs(), id);
    const set = now && Object.fromEntries(Object.entries(all).filter(([item, value]) => !same(itemOf(now, item) ?? null, value)));
    if (!set || Object.keys(set).length === 0) return null;
    if (id === FRAME) return { do: 'frame', set };
    return Object.keys(set).join() === 'at' ? { do: 'move', layer: id, to: set['at'] as Point } : { do: 'set', layer: id, set };
  }
  const moved = layers.inHand(() => ({
    steps: [typing.step(), trial && stepOf(trial), ...waiting.map(({ action }) => action)].filter((one) => one !== null),
    coming: [...coming].map(({ name }) => name),
  }));
  const tell = (): void => {
    moved();
    for (const watcher of [...watchers]) watcher();
  };
  const layer = (id: string): Layer | null => layerIn(docs(), id);
  const still = (id: string): Layer | null => layerIn(old ?? layers.docs(), id);
  const mayEdit = (): boolean => layers.ready() && layers.readOnly() === null && old === null;
  const picture = (): PictureCanvas | null => (docs().get('canvas') as PictureCanvas | undefined) ?? null;

  function send(action: LayerAction): Promise<LayerReceipt | null> {
    if (old !== null) {
      say('正在看旧版本，回到现在再改');
      return Promise.resolve(null);
    }
    if (!mayEdit()) return layers.act(action); // 为什么不行，那一头会说
    going += 1;
    ahead = action.do === 'undo' ? { ...ahead, redo: true } : action.do === 'redo' ? { ...ahead, undo: true } : { undo: true, redo: false };
    const answer = layers.act(action).then((receipt) => {
      going -= 1;
      if (going === 0) ahead = { undo: false, redo: false };
      const undone = receipt?.undone;
      if (undone && undone.skipped.length > 0) say(stuck(undone, action.do === 'undo' ? '撤' : '重做', still));
      else if (undone && !undone.done) say(action.do === 'undo' ? '没有可撤的了' : '没有可重做的了');
      tell();
      return receipt;
    });
    for (const watcher of [...heard]) watcher(action, answer);
    changed();
    return answer;
  }
  function land(keep = true): void {
    clearTimeout(timer);
    const was = trial;
    if (!was) return;
    const step = keep ? stepOf(was) : null;
    if (step) void send(step); // 先交出去再放手：中间不闪回原处
    trial = null;
    tell();
  }
  /** 手上的一下收掉。 */
  function release(): void {
    const was = grabbed;
    grabbed = null;
    was?.ended?.();
  }
  /** 手上的一下收掉，试着的也不要。 */
  function toss(): void {
    clearTimeout(timer);
    trial = null;
    release();
  }
  function settle(): void {
    release(); // 在落下之前：拿着的人还要照试着的记账
    if (peeking) {
      peeking = null;
      tell();
    }
    typing.end();
    land();
  }
  /** 留着的都交出去；还看着旧版本就直接交，眼前的不变。 */
  function handOver(): void {
    for (const { action, done } of waiting.splice(0)) void (old === null ? send(action) : layers.act(action)).then(done);
  }
  /** 正等着的那一步回来以后，接着按的几下。 */
  const after: ('undo' | 'redo')[] = [];
  let turning = false;
  function back(way: 'undo' | 'redo'): void {
    if (turning) return void after.push(way);
    const { only } = ringing.steps();
    if (only) settle(); // 改着圈时拨到一半的，是它自己的一步
    if (ringing.back(way) || only) return;
    settle();
    if (!ahead[way] && !layers.steps()[way]) return;
    turning = ringing.waits(way);
    const answer = send({ do: way });
    if (turning) void answer.then(() => {
      turning = false;
      while (!turning && after.length > 0) back(after.shift()!);
    });
  }

  let src = picture()?.src;
  /** 那一层已经不在了。裁剪的不看：没有那一份就是整张。 */
  const gone = (one: { id: string } | null): boolean => one !== null && one.id !== FRAME && !layers.docs().has(pathOf(one.id));
  const stops = [
    hand.subscribe(tell),
    layers.onChange(({ said }) => {
      const now = (layers.docs().get('canvas') as PictureCanvas | undefined)?.src;
      const { picked, area, ring, tool } = hand.get();
      const swapped = src !== undefined && now !== src;
      // 图在外面换过：手上的都是照旧样子指的。别处删了那一层：抓着的、正试着的都不算了。
      if (swapped || gone(grabbed) || gone(trial)) toss();
      if (swapped || gone(peeking)) peeking = null;
      src = now;
      if (old === null) hand.set(swapped ? EMPTY : { picked: picked && layer(picked.id) ? picked : null, area, ring, tool });
      if (said) say(said);
      tell();
    }),
  ];

  const desk: Desk = {
    layers, sight, camera, touch, docs, kept, layer, still, mayEdit, settle, say,
    hand: { get: hand.get, subscribe: hand.subscribe },
    through(how) {
      if (through === how) return;
      through = how;
      shownAs = null;
      tell();
    },
    paper: picture,
    plane: () => (picture() ? sight.plane(docs()) : null),
    movable(id) {
      const found = mayEdit() ? layer(id) : null;
      return found !== null && (found.kind === 'text' || found.kind === 'picture') && seen(found);
    },
    under: (p) => sight.under(docs(), p, (touch ? 12 : 5) / camera.get().zoom),
    steps() {
      const { undo, redo } = layers.steps();
      const mine = ringing.steps();
      if (mine.only) return { undo: mine.undo || (trial !== null && !trial.held), redo: mine.redo };
      if (mine.undo || mine.redo || hand.get().ring) return { undo: mine.undo || undo !== null, redo: mine.redo || (mine.again && redo !== null) };
      return { undo: undo !== null || ahead.undo || (trial !== null && !trial.held), redo: redo !== null || ahead.redo };
    },
    act(action) {
      settle();
      return send(action);
    },
    arrive(action) {
      if (old === null) return send(action);
      return new Promise((done) => {
        waiting.push({ action, done });
        moved();
      });
    },
    undo: () => back('undo'),
    redo: () => back('redo'),
    remove(id) {
      const found = still(id);
      if (!found || !mayEdit()) return;
      if (found.kind === 'photo') return say('照片删不掉，别的层都能删');
      void desk.act({ do: 'remove', layer: id });
    },
    hold(next) {
      settle();
      hand.set({ ...EMPTY, ...next });
    },
    offer(next) {
      if (old !== null || desk.busy()) return false;
      hand.set({ ...EMPTY, ...next });
      return true;
    },
    busy: () => pressed || grabbed !== null || trial !== null || hand.get().tool !== null || typing.on() || writing(),
    grab(id, ended) {
      settle();
      const mine = grabbed = { id, ended };
      const done = (keep: boolean) => (): void => {
        if (grabbed !== mine) return;
        grabbed = null;
        if (trial) land(keep);
        else tell();
      };
      return { get live() { return grabbed === mine; }, keep: done(true), drop: done(false) };
    },
    letGo() {
      if (!grabbed) return false;
      toss();
      tell();
      return true;
    },
    holding: () => pressed || grabbed !== null || (trial?.held ?? false),
    touching(on) {
      if (pressed === on) return;
      pressed = on;
      if (!on) tell();
    },
    awaiting(name) {
      const one = { name };
      coming.add(one);
      moved();
      return () => {
        if (coming.delete(one)) moved();
      };
    },
    trial: () => trial,
    attempt(id, set, held) {
      if (!held && grabbed) settle(); // 手上抓着，键盘又拨别的：是另一步
      if (trial && trial.id !== id) land();
      if (!mayEdit()) return false;
      const all = { ...trial?.set, ...set };
      if (id === FRAME) {
        const docs = layers.docs();
        const next = doc.framed(frameNow(docs), all) ?? {};
        if (doc.problemOf('frame', next) || frame.frameProblem(new Map(docs).set('frame', next), docs)) return false;
      } else {
        const now = still(id);
        if (!now) return false;
        const { id: _, ...data } = withSet(now, all);
        if (doc.problemOf(pathOf(id), data)) return false;
      }
      peeking = null;
      trial = { id, set: all, held };
      clearTimeout(timer);
      if (!held) timer = setTimeout(() => land(), STILL_MS);
      tell();
      return true;
    },
    land,
    peek(id, set) {
      if (set === null && peeking === null) return;
      peeking = set && mayEdit() ? { id, set } : null;
      tell();
    },
    cover(next) {
      if (effect === next) return;
      effect = next;
      tell();
    },
    mending(how) {
      if (mender === how) return;
      mender = how;
      tell();
    },
    see(next) {
      if (old === next) return;
      if (next !== null) settle();
      old = next;
      hand.set(EMPTY);
      if (next === null) handOver();
      tell();
    },
    viewing: () => old !== null,
    finish() {
      settle();
      ringing.leave();
      handOver();
    },
    ringed(ring) {
      if (old !== null || hand.get().tool !== 'area') return false;
      hand.set({ picked: hand.get().picked, tool: 'area', ring, area: ring?.area ? loopOf(ring.area, ring.invert) : null });
      return true;
    },
    onRing: (now) => void (ringing = now),
    onTyping: (now) => void (typing = now),
    moved,
    newId: (kind) => `${kind}-${layers.page.replace(/^p-/, '')}-${count += 1}`,
    named(name) {
      const taken = new Set([...layers.docs().values()].map((one) => (one as PictureLayer).name));
      let out = name;
      for (let n = 2; taken.has(out); n += 1) out = `${name} ${n}`;
      return out;
    },
    onChange(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    onSent(watcher) {
      heard.add(watcher);
      return () => heard.delete(watcher);
    },
    stop() {
      desk.finish();
      for (const stop of stops) stop();
      watchers.clear();
      heard.clear();
    },
  };
  return desk;
}
