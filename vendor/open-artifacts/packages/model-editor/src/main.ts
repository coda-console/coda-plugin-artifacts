// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维（`.glb`）的入口：转着看、点一件、播动画、停在某一刻说一句。只看不写，文件一个字节不动。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * three、零件表、认件的规则都是宿主交来的（host.ts）。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectTalk } from '@openartifactsai/editor-kit/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { AgentCapability, CommentsCapability, FocusCapability, HistoryCapability, LinksCapability } from '@openartifactsai/runtime';
import { createElement } from 'react';
import { connectBars, type Bars } from './bars.ts';
import { connectFocus, stayIn, type PageFocus } from './focus.ts';
import { newGhosts, type Ghost } from './ghosts.ts';
import { connectHands, type Hands } from './hands.ts';
import { dotsOn, modelOf, stillPicked, type PartsCapability } from './host.ts';
import { latestOnly } from './latest.ts';
import { connectVersions, type Versions } from './old-version.ts';
import { mountOver } from './over.tsx';
import { createRemarks, parsePlace, type Place, type Remarks } from './remarks.ts';
import { RemarksView } from './RemarksView.tsx';
import { newStage, type Stage } from './stage.ts';
import type { Hit, Libs, Mesh } from './three.ts';
import { watched } from './watch.ts';
import { newLoading, newWorld, type Loading, type Part, type World } from './world.ts';
import './styles.css';

const SAID = {
  /** 解开以后超了线的（lib/three-d/size.mjs 的 PAGE_MOST）。 */
  heavy: { phone: '这份模型解开以后太大，手机上先不开，到电脑上看', desktop: '这份模型解开以后太大，这里先不开' },
  lost: '画面被系统收走了，重新打开这份文件再看',
  none: '这里画不了三维画面',
  bad: '这份模型画不出来',
  swapped: '模型在外面换过，已经换成新的',
};

interface Caps { parts: PartsCapability; comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; focus: FocusCapability | null }

/** 给人看的一句；自己人扔出来的照说，别的不把英文错话摆给人看。 */
class Said extends Error {}
const wordsOf = (error: unknown, otherwise = SAID.bad): string => (error instanceof Said || /[\u4e00-\u9fff]/.test(String((error as Error)?.message)) ? (error as Error).message : otherwise);

function open(content: HTMLElement, scope: string, chrome: Chrome, touch: boolean, caps: Caps, libs: Libs, blank: { say(text: string | null): void; now(): string | null }): () => void {
  const { parts } = caps;
  const { code } = parts;
  // 手机上内存紧，超了整页会被系统收掉：各有各的线。
  const device = touch ? 'phone' : 'desktop';
  const phone = code.size.PAGE_MOST.phone;
  const tooBig = `这份模型超过 ${phone.bytes / 1e6} MB，手机上先不开，到电脑上看`;
  const layer = (name: string): HTMLElement => {
    const node = document.createElement('div');
    node.className = `td-over ${name}`;
    content.append(node);
    return node;
  };
  const frames = watched({ n: 0 });
  const away = (): boolean => document.documentElement.hasAttribute('data-ca-away');
  let stopped = false;
  let picked: string | null = null;
  let below: string[] = [];
  let bars: Bars | null = null;
  let hands: Hands | null = null;
  let focus: PageFocus | null = null;
  let versions: Versions | null = null;

  /* ---- 画面 ---- */

  const stage: Stage = newStage(libs, {
    content, code, touch,
    insets() {
      const { top, bottom } = chrome.layout.get().covered;
      return { top: Math.max(top, 44) + 6, bottom: Math.max(bottom, 56) + (bars?.timed() ? 50 : 6), left: code.view.MARGIN, right: code.view.MARGIN };
    },
    marks(world) {
      const meshes = (part: Part | null): readonly Mesh[] => part?.all ?? [];
      const said = remarks.talking();
      const sel = resting() ? [] : chosen() ? meshes(chosen()) : said && !behind() && !remarks.lost(JSON.stringify(said)) ? meshes(world.part(said.part)) : [];
      return { sel, tag: focus?.lit() ?? [] };
    },
    drew: () => tick(),
    turned: () => draw(),
    lost: () => blank.say(SAID.lost),
  });
  const over = { pins: layer('td-pins'), ghosts: layer('td-ghosts'), point: layer('td-point') };
  const chosen = (): Part | null => (picked === null ? null : stage.world()?.part(picked) ?? null);
  /** 眼前没有东西可点、可说：看着旧版本，或还没画出来。 */
  const resting = (): boolean => (versions?.viewing() ?? false) || stage.world() === null;
  /** 文件换过了、眼前还是旧的那一份：批注说的已经是新的，先不画标记。 */
  const behind = (): boolean => stage.world() === null || (!(versions?.viewing() ?? false) && modelOf(parts.table()).src !== stage.world()!.model.src);

  /* ---- 选 ---- */

  function pick(id: string | null, hit: Hit | null = null, under: string[] = []): void {
    [picked, below] = [id, under];
    remarks.aim(hit);
    draw();
  }
  function tap(hit: Hit | null, time: number | null): void {
    if (resting()) return;
    remarks.dismiss();
    if (hit && time !== null) {
      // 播着时点零件：停在按下去的那一刻，选中它。
      stage.play(false);
      stage.seek(time);
    }
    if (!hit) {
      chrome.motion.tapped();
      if (picked !== null) pick(null);
      return;
    }
    const { id } = stage.world()!.partOf(hit.object);
    if (id === picked) remarks.aim(hit);
    else pick(id, hit);
  }

  /* ---- 批注 ---- */

  const remarks: Remarks = createRemarks({
    scope, stage, code, caps, table: parts.table, notify: ({ title, description }) => chrome.hint(description ? `${title}：${description}` : title),
    goTo,
    opened() {
      stage.play(false);
      if (picked !== null) queueMicrotask(() => pick(null));
      later();
    },
    closed() {
      stage.lift(0);
      later();
    },
  });
  /** 回到说这句话的地方：正看得见的不转；段、时刻、角度一起回去。 */
  function goTo(place: Place): void {
    versions?.leave();
    const world = stage.world();
    if (!world) return;
    const moment = place.time === undefined ? null : code.view.momentAt(world.model, place);
    if (moment) {
      stage.play(false);
      if (moment.index >= 0 && moment.index !== stage.clip()) stage.choose(moment.index);
      if (moment.index >= 0) stage.seek(moment.time);
      if (moment.changed) chrome.hint(code.view.momentNote(moment.changed));
    }
    world.pose(stage.time());
    const at = world.at(place);
    if (!at) return;
    const [x, y] = stage.onScreen(at);
    const inside = x > 10 && y > 40 && x < stage.eye.w - 10 && y < stage.eye.h - 60;
    if (inside && stage.sight(place, 'go') === 'front') return stage.soon();
    bars?.from(stage.eye.now());
    stage.hold();
    stage.go(place.turn);
  }
  const threads = (): { id: string; anchor: string }[] => remarks.comments.store.getState().threads.filter((one) => one.status === 'open' && one.messages.length > 0 && one.anchor !== '');
  const show = (id: string): void => {
    const thread = remarks.comments.store.getState().threads.find((one) => one.id === id);
    if (thread) remarks.comments.show(thread);
  };
  const pins = (): { x: number; y: number; w: number; h: number }[] => [...over.pins.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]') ?? []].map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });

  /* ---- 每一帧、要紧的变了 ---- */

  const ghosts = newGhosts(over.ghosts);
  function tick(): void {
    bars?.tick();
    chrome.moved();
    const world = stage.world();
    const { active } = remarks.comments.store.getState();
    const list: Ghost[] = [];
    const put = (id: string, place: Place, run: () => void, pointed?: true): void => {
      const at = world!.at(place);
      if (at) list.push({ id, at: stage.onScreen(at), open: run, ...(pointed ? { pointed } : {}) });
    };
    if (world && !resting() && !behind() && !remarks.state.get().hidden) for (const { id, anchor } of threads()) {
      const place = remarks.placeOf(anchor);
      if (place && id !== active && !remarks.lost(anchor) && stage.sight(place, id) === 'back') put(id, place, () => show(id));
    }
    if (world) for (const { id, place } of focus?.behind() ?? []) put(id, place, () => goTo(place), true);
    ghosts.draw(list, stage.eye);
    frames.set({ n: frames.get().n + 1 });
    focus?.moved();
  }
  let asked = 0;
  function draw(): void {
    if (asked || stopped || away()) return; // 藏着的时候不画，露回来再说
    asked = requestAnimationFrame(() => {
      asked = 0;
      if (stopped) return;
      bars?.draw();
      stage.soon();
    });
  }
  const later = draw;

  /* ---- 从原件到画面 ---- */

  let loading: Loading | null = null;
  async function read(src: string, signal: AbortSignal, progress: (got: number, total: number) => void): Promise<World> {
    const stop = new AbortController();
    const off = (): void => stop.abort();
    signal.addEventListener('abort', off);
    let refused = false;
    try {
      const bytes = await parts.matter(src, { signal: stop.signal, progress(got, total) {
        if (touch && Math.max(got, total) > phone.bytes) {
          refused = true;
          return off();
        }
        progress(got, total);
      } }).catch((error: unknown) => Promise.reject(refused ? new Said(tooBig) : error));
      signal.throwIfAborted();
      // 字节已经到齐的请求，中止了也可能照样读完（系统 WebKit）：超没超再认一次。
      if (refused) throw new Said(tooBig);
      const read = code.glb.readGlb(new Uint8Array(bytes));
      if ('problem' in read) throw new Said(read.problem);
      // 交给载入器之前照描述算：超了线的不解开。
      if (code.size.overPage(code.size.unpackedSize(read.json, read.bin), device)) throw new Said(SAID.heavy[device]);
      loading ??= newLoading(libs, stage.paint.gl, { most: touch ? phone.side : null });
      const table = src === modelOf(parts.table()).src ? parts.table() : code.parts.tableOf(read.json, { src });
      const world = newWorld(libs.three, code, table, await loading.parse(bytes));
      if (signal.aborted) world.stop();
      signal.throwIfAborted();
      return world;
    } finally {
      signal.removeEventListener('abort', off);
    }
  }
  /** 现在的那一份，和正看着的旧的那一份。 */
  let now: World | null = null;
  let old: World | null = null;
  // 旧版本已经摆上屏（包括没能画出来的），与正在取旧原件分开。
  let showingOld = false;
  const dropOld = (): void => {
    if (old && old !== now) old.stop();
    old = null;
  };
  /** 头一份还在载：进度写在画面正中。 */
  const say = (got: number, total: number): void => blank.say(total > 0 ? `正在打开… ${Math.min(99, Math.floor((got / total) * 100))}%` : '正在打开…');
  const latest = latestOnly<World>({
    wanted: () => (parts.ready() ? modelOf(parts.table()).src : null),
    shown: () => now?.model.src ?? null,
    load(src, signal) {
      const first = now === null;
      if (first) blank.say('正在打开…');
      return read(src, signal, (got, total) => {
        if (first && !signal.aborted) say(got, total);
      });
    },
    show(next) {
      const had = now;
      now = next;
      if (showingOld) {
        if (had && had !== old) had.stop();
        return;
      }
      const carried = had && picked !== null ? stillPicked(code, picked, had.table, next.table) : null;
      blank.say(null);
      if (had) remarks.follow(had, next);
      stage.show(next);
      had?.stop();
      pick(carried !== null && next.part(carried) ? carried : null);
      if (had) chrome.hint(SAID.swapped);
      else began();
    },
    fail(error) {
      const had = now;
      now = null;
      if (showingOld) {
        if (had && had !== old) had.stop();
        return;
      }
      stage.show(null);
      had?.stop();
      blank.say(wordsOf(error));
      pick(null);
    },
    discard: (world) => world.stop(),
  });
  const take = (): Promise<void> => latest.take();
  /** 头一份画出来了：回到上次停着的地方。 */
  function began(): void {
    const { turn, clip, time, old: was } = stayIn(caps.focus?.stayed?.());
    if (clip !== undefined) {
      const n = code.view.clipIndex(now!.model.clips, clip);
      if (n >= 0) stage.choose(n);
      if (n >= 0) stage.seek(time!);
    }
    if (turn) stage.put(turn);
    if (was !== undefined) void versions?.again(was);
  }

  /* ---- 旧版本 ---- */

  let turning: AbortController | null = null;
  if (caps.history) versions = connectVersions({
    chrome, history: caps.history, redraw: later, notify: (text) => chrome.hint(text),
    async open(src) {
      turning?.abort();
      const mine = turning = new AbortController();
      if (now?.model.src === src) return now;
      if (old?.model.src === src) return old;
      return read(src, mine.signal, () => {}).catch((error: unknown) => Promise.reject(new Said(wordsOf(error))));
    },
    show(world) {
      showingOld = true;
      remarks.putAway();
      bars?.from(null);
      stage.play(false);
      const was = old;
      old = world;
      stage.show(world);
      if (was && was !== world && was !== now) was.stop();
      blank.say(null);
      pick(null);
    },
    hide() {
      showingOld = false;
      turning?.abort();
      stage.show(now);
      dropOld();
      blank.say(null);
      later();
      void take();
    },
  });

  /* ---- 接起来 ---- */

  bars = connectBars({
    chrome, content, stage, code, touch, resting, pins, picked: chosen, below: () => below.length,
    talking: () => {
      const { draft, active } = remarks.comments.store.getState();
      return draft !== null || active !== null;
    },
    bigger() {
      const part = chosen();
      if (part?.up) pick(part.up.id, null, [...below, part.id]);
    },
    smaller() {
      const id = below.at(-1);
      if (id) pick(id, null, below.slice(0, -1));
    },
    say() {
      const part = chosen();
      stage.play(false);
      if (part) remarks.say(part);
      if (touch && chrome.state.get().block !== null) chrome.close();
    },
    dots: (clip) => dotsOn(code, stage.world()?.model, clip, threads().map(({ id, anchor }) => ({ id, place: remarks.placeOf(anchor) }))),
    open: show,
  });
  hands = connectHands({
    content, stage, touch, tap,
    tug(on) {
      chrome.motion.grab(on);
      if (!on) draw();
    },
    twice(hit) {
      if (stage.world() === null) return;
      if (hit) stage.closeTo(stage.world()!.partOf(hit.object));
      else stage.fit();
    },
    play() {
      if (!resting()) stage.play(!stage.playing());
    },
    escape() {
      if (picked !== null) {
        pick(null);
        return true;
      }
      return remarks.dismiss() || (focus?.dismiss() ?? false) || (versions?.leave() ?? false);
    },
  });
  if (caps.focus) focus = connectFocus({
    stage, code, focus: caps.focus, content, layer: over.point, goTo, away,
    picked() {
      const part = chosen();
      return part && remarks.about(part);
    },
    old: () => versions?.n() ?? null,
    version: () => (behind() ? null : parts.version()),
    blank: () => versions?.blank() ?? blank.now(),
    painted: () => stage.world() !== null,
  });
  // 手机上手指全离开画面，上下几条就回来：外框是照文档定的，划过以后要点一下空处才回来。
  const lifted = (event: TouchEvent): void => {
    if (event.touches.length === 0) setTimeout(() => {
      if (!stopped) chrome.motion.tapped();
    });
  };
  if (touch) for (const name of ['touchend', 'touchcancel'] as const) content.addEventListener(name, lifted, { passive: true });
  let covered = '';
  const stops = [
    parts.onChange(() => {
      void take();
      later();
    }),
    remarks.talk.subscribe(later), remarks.state.subscribe(later),
    connectTalk(chrome, remarks.talk),
    chrome.state.subscribe(() => later()),
    chrome.layout.subscribe(({ covered: now, dock }) => {
      const next = JSON.stringify([now, dock]);
      if (next !== covered) stage.again();
      covered = next;
      later();
    }),
    mountOver(over.pins, createElement(RemarksView, { remarks, stage, chrome, touch, frames, away: () => resting() || behind(), insets: () => {
      const { top, bottom } = chrome.layout.get().covered;
      return { top, bottom: Math.max(bottom, bars?.timed() ? 104 : 0) };
    } })),
    versions ? () => versions!.stop() : () => {}, () => focus?.stop(), hands.stop, bars.stop, remarks.stop,
  ];
  const turned = (): void => {
    stage.rest(away());
    draw();
    focus?.moved();
  };
  window.addEventListener('openartifacts:away', turned);
  turned();
  void take();
  const trace = (window as unknown as { __codaArtifacts?: { model?: unknown } }).__codaArtifacts;
  if (trace) trace.model = { stage, remarks, pick, picked: () => picked, below: () => below, versions, focus: () => focus, now: () => now, old: () => old, parse: parsePlace, tugging: () => hands!.tugging() }; // 测试台用
  return () => {
    stopped = true;
    cancelAnimationFrame(asked);
    latest.stop();
    turning?.abort();
    window.removeEventListener('openartifacts:away', turned);
    for (const name of ['touchend', 'touchcancel'] as const) content.removeEventListener(name, lifted);
    for (const stop of stops) stop();
    dropOld();
    now?.stop();
    loading?.stop();
    stage.stop();
    for (const node of Object.values(over)) node.remove();
    if (trace) delete trace.model;
  };
}

function mount(container: HTMLElement, scope: string): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const file = fileFacts();
  const touch = touchLayout();
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = (window as unknown as { __codaArtifacts?: { chrome?: unknown } }).__codaArtifacts;
  if (trace) trace.chrome = chrome;
  const words = document.createElement('p');
  words.className = 'td-blank';
  words.hidden = true;
  container.append(words);
  const blank = {
    now: () => (words.hidden ? null : words.textContent),
    say(text: string | null) {
      words.hidden = text === null;
      if (text !== null && words.textContent !== text) words.textContent = text;
    },
  };
  void connectHost(['parts', 'comments', 'links', 'agent', 'history', 'focus'], null).then(async ({ caps }) => {
    if (!mounted) return;
    const parts = caps.parts as PartsCapability | null; // 能力表里不认得 three 的样子，这里认
    if (!parts) throw new Error('宿主没有给这份模型。');
    blank.say('正在打开…');
    try {
      const libs = await parts.libs();
      if (!mounted) return;
      close = open(container, scope, chrome, touch, { ...caps, parts }, libs, blank);
    } catch (error) {
      console.error(error);
      if (mounted) blank.say(wordsOf(error, SAID.none));
    }
  }).catch((error: unknown) => void toast.add({ title: error instanceof Error ? error.message : String(error) }));
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    words.remove();
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaModel: { mount: typeof mount };
  }
}

window.codaModel = { mount };
