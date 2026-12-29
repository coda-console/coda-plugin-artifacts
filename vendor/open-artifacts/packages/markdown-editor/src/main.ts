// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档编辑器的入口：编辑（源码）和预览两种看法，批注、旧版本叠在上面。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。文字怎么存、别人同时改怎么合，都在宿主的 `text` 能力里。
 * 对宿主的约定和白板编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。按钮都在界面外框里（chrome/），保存没存上也由它说。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { FrameHost } from '@openartifactsai/editor-kit/frame';
import { connectHost } from '@openartifactsai/editor-kit/session';
import type { Desk, DeskEvent, Watched } from './chrome/editor.ts';
import { mountDocChrome } from './chrome/mount.ts';
import { openDocument, type OpenDocument } from './document.tsx';
import { createDocVersions } from './old-version.ts';
import './styles.css';

let current: OpenDocument | null = null;

/** 起跑记录里只记账的那一半（plugin/view/host/capabilities/frames.mjs 的 connectStarts），画图之前用。用到才取。 */
const starts = async (): Promise<FrameHost | null> => (await (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts?.use('starts').catch(() => null)) as FrameHost | null ?? null;

/** 给外框看的一项状态：变了叫一声。 */
function watched<S>(state: () => S): Watched<S> & { tell(): void } {
  const watchers = new Set<(state: S) => void>();
  return {
    state,
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    tell: () => watchers.forEach((watcher) => watcher(state())),
  };
}

const comments = {
  ...watched(() => current?.remarks() ?? { available: false, ready: false, open: false, count: 0, replies: 0, hidden: false, marked: false }),
  toggle: (open?: boolean): void => current?.toggleRemarks(open),
  latest: (): boolean => current?.showLatestReply() ?? false,
  hide: (hidden: boolean): void => current?.hideMarks(hidden),
};

const deskWatchers = new Set<(event: DeskEvent) => void>();
const tellDesk = (event: DeskEvent): void => deskWatchers.forEach((watcher) => watcher(event));
const NOTHING = { at: 0, total: 0 };
const desk = {
  facts: () => current?.desk.facts() ?? null,
  rect: () => current?.desk.rect() ?? null,
  send: (wish) => current?.desk.send(wish) ?? null,
  picked: () => current?.desk.picked() ?? null,
  restore: (choice) => current?.desk.restore(choice),
  find: {
    look: (words) => current?.desk.find.look(words) ?? NOTHING,
    step: (by) => current?.desk.find.step(by) ?? NOTHING,
    now: () => current?.desk.find.now() ?? NOTHING,
    close: () => current?.desk.find.close(),
  },
  settle: () => current?.desk.settle(),
  subscribe(watcher) {
    deskWatchers.add(watcher);
    return () => deskWatchers.delete(watcher);
  },
} satisfies Desk;

/** 外框比文档先挂上：先记着，打开了再接。 */
let bar: Chrome | null = null;
let unpick = (): void => {};
const picking = (chrome: Chrome): (() => void) => {
  bar = chrome;
  return () => {
    unpick();
    unpick = () => {};
    bar = null;
  };
};

const tell = (): void => {
  comments.tell();
  tellDesk('facts');
};

function mount(container: HTMLElement, scope: string): () => void {
  let mounted = true;
  const versions = createDocVersions();
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountDocChrome(container, { comments, versions: versions.viewer, desk, picking });
  void connectHost(['text', 'comments', 'history', 'links', 'agent', 'proposals', 'focus'], null).then(({ caps }) => {
    if (!mounted) return;
    if (!caps.text) throw new Error('宿主没有给这份文档。');
    current = openDocument(container, { ...caps, text: caps.text, starts }, scope, versions, tell, tellDesk);
    if (bar) unpick = current.picking(bar);
    tell();
  });
  return () => {
    mounted = false;
    current?.leaving();
    removeChrome();
    current?.close();
    current = null;
    tell();
  };
}

declare global {
  interface Window {
    codaMarkdown: { mount: typeof mount };
  }
}

window.codaMarkdown = { mount };
