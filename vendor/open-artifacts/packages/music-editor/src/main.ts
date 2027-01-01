// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐（`.dawproject` 工程和单条录音）的入口：看得见轨和片段，听得见。只看不写，文件一个字节不动。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。编排、位置怎么算、谁响都是宿主交来的（`tracks` 和它的 `code`）。
 * 一条线：编排 → `score`（要画什么）→ `layout`（画在哪）→ 画。手走回来也只经版面。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { TracksCapability } from '@openartifactsai/runtime';
import { connectBars } from './bars.ts';
import { connectHands } from './hands.ts';
import { newHeads } from './heads.ts';
import type { At, Screen } from './layout.ts';
import { newNeedle } from './needle.ts';
import { newCanvas } from './paint.ts';
import { newScore, type Score } from './score.ts';
import { newSight } from './sight.ts';
import { createTransport, type Options } from './transport.ts';
import { newWaves } from './waves.ts';
import './styles.css';

/** 离播放头多近算按着它。 */
const NEAR = { touch: 22, mouse: 7 };

interface Trace { chrome?: unknown; music?: unknown }
const traceOf = (): Trace | undefined => (window as unknown as { __codaArtifacts?: Trace }).__codaArtifacts;

function open(content: HTMLElement, chrome: Chrome, touch: boolean, tracks: TracksCapability): () => void {
  const { code } = tracks;
  const part = (name: string): HTMLElement => {
    const node = document.createElement('div');
    node.className = name;
    content.append(node);
    return node;
  };
  const stage = part('ms-stage');
  const canvas = newCanvas(stage, touch);
  const over = part('ms-over');
  const heads = newHeads(over);
  const needle = newNeedle(over);
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const kind = touch ? 'touch' : 'mouse';
  let [stopped, frame, stale, painted, spent] = [false, 0, true, 0, 0];

  const screen = (): Screen => ({ w: Math.max(1, content.clientWidth), h: Math.max(1, content.clientHeight), touch });
  let made = { documents: tracks.documents(), plan: tracks.plan()!, solo: tracks.state().solo };
  let score: Score = newScore(code, made.documents, made.plan, made.solo);
  const sight = newSight(score, screen(), () => calm.matches);

  /** 轨要重画。只是播放头走的不叫它。 */
  function redraw(): void {
    stale = true;
    soon();
  }
  function soon(): void {
    if (!stopped) frame ||= requestAnimationFrame(draw);
  }
  const waves = newWaves(tracks, redraw);

  const play = (): void => (tracks.state().playing ? tracks.pause() : tracks.play());
  const seek = (at: number): void => {
    tracks.seek(at);
    soon();
  };
  const bars = connectBars({
    chrome, content, touch, tracks, play, seek, score: () => score,
    zoom(by) {
      const { body } = sight.now();
      sight.zoom(by, body.x + body.w / 2);
      redraw();
    },
    all() {
      sight.all();
      redraw();
    },
  });
  const hands = connectHands({
    content, stage, touch, play,
    tall: () => sight.now().tall,
    over(at) {
      const layout = sight.now();
      if (layout.hit(at).zone !== 'ruler') return 'rest';
      return Math.abs(layout.x(tracks.state().at) - at[0]) <= NEAR[kind] ? 'needle' : 'ruler';
    },
    hold: sight.hold,
    pan(dx, dy) {
      sight.pan(dx, dy);
      redraw();
    },
    zoom(by, x) {
      sight.zoom(by, x);
      redraw();
    },
    fling(speed) {
      sight.fling(speed);
      redraw();
    },
    seek: ([x]) => seek(Math.min(score.length, Math.max(0, sight.now().at(x)))),
    tap() {
      if (touch) chrome.motion.tapped();
    },
    twice(at: At) {
      const { block, lane } = sight.now().hit(at);
      if (block) sight.close([{ track: score.lanes[lane]!.key, clip: block.clip, now: [block.from, block.to] }]);
      else sight.all();
      redraw();
    },
    tug: (on) => chrome.motion.grab(on),
  });

  function draw(time: number): void {
    frame = 0;
    if (stopped) return;
    const { at, playing } = tracks.state();
    const was = sight.now();
    const moving = sight.tick(time);
    if (playing && !hands.busy()) sight.follow(at);
    const layout = sight.now();
    if (stale || layout !== was) {
      stale = false;
      painted += 1;
      const began = performance.now();
      const { w, h } = screen();
      canvas.size(w, h);
      canvas.draw(layout, score, waves, dark.matches);
      heads.draw(layout, score);
      spent = performance.now() - began;
      chrome.moved();
    }
    needle.draw(layout, at);
    bars.tick();
    if (moving || playing) soon();
  }

  const offTracks = tracks.onChange(({ said }) => {
    if (said) chrome.hint(said);
    const now = { documents: tracks.documents(), plan: tracks.plan(), solo: tracks.state().solo };
    if (now.plan && (now.documents !== made.documents || now.plan !== made.plan || now.solo !== made.solo)) {
      made = { ...now, plan: now.plan };
      score = newScore(code, made.documents, made.plan, made.solo);
      sight.lay(score, screen());
      stale = true;
    }
    soon();
  });
  const sized = new ResizeObserver(() => {
    sight.lay(score, screen());
    stale = true;
    // 当场画：等下一帧就会先露出一帧拉伸了的。
    cancelAnimationFrame(frame);
    draw(performance.now());
  });
  sized.observe(content);
  dark.addEventListener('change', redraw);
  const offState = chrome.state.subscribe(soon);
  tracks.player((options: never) => createTransport(options as Options));
  redraw();

  const trace = traceOf();
  if (trace) trace.music = { layout: sight.now, state: tracks.state, painted: () => painted, spent: () => spent };
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    if (trace) delete trace.music;
    sized.disconnect();
    dark.removeEventListener('change', redraw);
    offState();
    offTracks();
    hands.stop();
    bars.stop();
    waves.stop();
    tracks.pause();
    for (const node of [stage, over]) node.remove();
  };
}

function mount(container: HTMLElement): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const file = fileFacts();
  const touch = touchLayout();
  container.toggleAttribute('data-touch', touch);
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = traceOf();
  if (trace) trace.chrome = chrome;
  const words = document.createElement('p');
  words.className = 'ms-blank';
  words.textContent = '正在打开…';
  container.append(words);
  void connectHost(['tracks'], null).then(({ caps: { tracks } }) => {
    if (!mounted) return;
    if (!tracks) throw new Error('宿主没有给这份音乐。');
    let off = (): void => {};
    const start = (): void => {
      if (!mounted || !tracks.ready() || !tracks.plan()) return;
      off();
      words.hidden = true;
      close = open(container, chrome, touch, tracks);
    };
    off = tracks.onChange(start);
    close = off;
    start();
  }).catch((error: unknown) => void toast.add({ title: error instanceof Error ? error.message : String(error) }));
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    words.remove();
    container.removeAttribute('data-touch');
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaMusic: { mount: typeof mount };
  }
}

window.codaMusic = { mount };
