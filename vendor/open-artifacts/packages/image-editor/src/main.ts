// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图片编辑器的入口：图是一层层叠起来的，画面在这里现合成，用的就是写回文件的那份代码（宿主载入 `lib/image/` 交过来，不打进这个包）。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * 图层只有宿主那一份（`layers`），这里不另存；人做的每一步经 `act` 交出去，当场就看得见。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectTalk } from '@openartifactsai/editor-kit/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { AgentCapability, CommentsCapability, LayersCapability, LinksCapability } from '@openartifactsai/runtime';
import { createElement } from 'react';
import { connectBottom } from './bottom.ts';
import { createCamera } from './camera.ts';
import { createDesk } from './desk.ts';
import { connectHands } from './hands.ts';
import { connectLayers } from './layers.ts';
import { createOutline } from './outline.ts';
import { mountOver } from './over.tsx';
import { createPieces } from './pieces.ts';
import { createRemarks } from './remarks.ts';
import { RemarksView } from './RemarksView.tsx';
import { connectSelection } from './selection.ts';
import { createSight } from './sight.ts';
import { createStage } from './stage.ts';
import { connectStatus } from './status.ts';
import { createThumbs } from './thumbs.ts';
import { watched } from './watch.ts';
import './styles.css';

/** 同时留着的原图块最多多少点、画好的格子最多几格：iPhone 上内存紧，超了整页会被系统收掉。 */
const KEEPS = { touch: { pixels: 16e6, cells: 200 }, mouse: { pixels: 64e6, cells: 600 } };
/** 没放大时，画面离两边多远（iPhone 顶到边）。 */
const SIDE = 12;

interface Caps { layers: LayersCapability; comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null }

function open(content: HTMLElement, scope: string, chrome: Chrome, touch: boolean, caps: Caps): () => void {
  const { layers } = caps;
  const put = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string, into: HTMLElement): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = name;
    into.append(node);
    return node;
  };
  const stage = put('div', 'im-stage', content);
  const paper = put('div', 'im-paper', stage);
  const canvas = put('canvas', 'im-canvas', stage);
  const over = put('div', 'im-over', content);
  over.innerHTML = '<svg aria-hidden="true"></svg>';
  const marks = put('div', 'im-over', content);

  const room = (): { w: number; h: number; top: number; bottom: number; side: number } => {
    const { top, bottom } = chrome.layout.get().covered;
    return { w: content.clientWidth, h: content.clientHeight, top, bottom, side: touch ? 0 : SIDE };
  };
  const keeps = touch ? KEEPS.touch : KEEPS.mouse;
  const pieces = createPieces({
    layers, budget: keeps.pixels,
    arrived() {
      picture.arrived();
      later(true);
    },
    failed: (message) => chrome.hint(message),
  });
  const sight = createSight(layers.code, pieces);
  const camera = createCamera({ paper: () => desk.paper(), room });
  const desk = createDesk({ layers, sight, camera, touch, say: (text) => chrome.hint(text), changed: () => chrome.changed() });
  const picture = createStage({ canvas, paper, code: layers.code, pieces, camera, most: keeps.cells });

  const undo = (): void => void (desk.steps().undo && desk.act({ do: 'undo' }));
  const redo = (): void => void (desk.steps().redo && desk.act({ do: 'redo' }));
  const remarks = createRemarks({ scope, desk, caps, notify: (message) => void toast.add(message) });
  const thumb = createThumbs(layers.code, pieces);
  const block = connectLayers({ chrome, desk, thumb, undo, redo });
  const halves = assistantHalves(chrome);
  halves.tune.assistant({ tune: { count: 0, fresh: false }, comments: { count: 0 } }); // 面板还没接：钮照样摆着
  const pins = (): { x: number; y: number; w: number; h: number }[] => [...marks.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]') ?? []].map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });
  const redraw = [connectBottom({ chrome, desk, content, layers: block.toggle, undo, redo }), block.draw, connectSelection({ chrome, desk, content, pins, say: remarks.say }), connectStatus(chrome, layers, caps.links)];
  const outline = createOutline(over.querySelector('svg')!, desk, remarks.talking);

  /* ---- 什么时候重画 ---- */

  const frames = watched({ n: 0 });
  let frame = 0;
  let whole = false;
  /** 下一帧：描边和标记跟着画面走；`all` 是图层、手上的、像素变了，外框里的也再看一遍。 */
  function later(all: boolean): void {
    whole ||= all;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      frames.set({ n: frames.get().n + 1 });
      outline();
      if (whole) for (const draw of redraw) draw();
      else chrome.moved();
      whole = false;
    });
  }
  let size = '';
  function show(): void {
    if (!layers.ready() || !desk.paper()) return;
    const { w, h } = desk.paper()!;
    picture.show(desk.docs(), desk.hand.get().drag !== null);
    if (size !== `${w} ${h}`) {
      size = `${w} ${h}`;
      camera.fit();
    }
    later(true);
  }
  let covered = '';
  const stops = [
    desk.onChange(show),
    camera.subscribe(() => later(false)),
    remarks.talk.subscribe(() => later(true)),
    connectTalk(halves.talk, remarks.talk),
    connectHands({ desk, chrome, content, stage, undo, redo, dismiss: remarks.dismiss }),
    chrome.state.subscribe(() => later(true)),
    chrome.layout.subscribe((layout) => {
      const now = JSON.stringify([layout.covered.top, layout.covered.bottom, layout.wide]);
      if (now !== covered) camera.again();
      covered = now;
      later(true);
    }),
    mountOver(marks, createElement(RemarksView, { remarks, desk, frames, room })),
    remarks.stop, desk.stop, picture.stop, pieces.stop, block.stop,
  ];
  const seen = new ResizeObserver(() => {
    picture.resize();
    camera.again();
    later(true);
  });
  seen.observe(content);
  const trace = (window as unknown as { __codaArtifacts?: { desk?: unknown } }).__codaArtifacts;
  if (trace) trace.desk = { ...desk, stage: picture, pieces, remarks }; // 测试台用
  show();
  return () => {
    cancelAnimationFrame(frame);
    seen.disconnect();
    for (const stop of stops) stop();
    if (trace) delete trace.desk;
    for (const node of [stage, over, marks]) node.remove();
  };
}

function mount(container: HTMLElement, scope: string): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const editable = watched({ on: true });
  const file = fileFacts({ get: () => editable.get().on, subscribe: (watcher) => editable.subscribe(({ on }) => watcher(on)) });
  const touch = touchLayout();
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = (window as unknown as { __codaArtifacts?: { chrome?: unknown } }).__codaArtifacts;
  if (trace) trace.chrome = chrome;
  void connectHost(['layers', 'comments', 'links', 'agent'], null).then(({ caps }) => {
    if (!mounted) return;
    const { layers } = caps;
    if (!layers) throw new Error('宿主没有给这张图。');
    const tell = (): void => editable.set({ on: !layers.ready() || layers.readOnly() === null });
    const off = layers.onChange(tell);
    tell();
    const shut = open(container, scope, chrome, touch, { ...caps, layers });
    close = () => {
      off();
      shut();
    };
  });
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaImage: { mount: typeof mount };
  }
}

window.codaImage = { mount };
