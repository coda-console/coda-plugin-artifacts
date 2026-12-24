// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档编辑器的入口：编辑（源码）和预览两种看法，批注、版本叠在上面。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。文字怎么存、别人同时改怎么合，都在宿主的 `text` 能力里；
 * 保存状态由宿主显示，这里不再放一份。对宿主的约定和白板编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数，`history` 是标题菜单里的版本历史；
 * 多三项：`modes`（切换看法）、`steps`（手机上的撤销、重做），按钮都由宿主画在栏上；`comments`（标题菜单里的「全部批注」「隐藏批注标记」）。
 */
import { connectHost } from '@openartifactsai/editor-kit/session';
import { mountDocChrome } from './chrome/mount.ts';
import { openDocument, type Mode, type OpenDocument } from './document.tsx';
import './styles.css';

const MODES = [{ id: 'edit', label: '编辑' }, { id: 'preview', label: '预览' }] as const;

/** 打开默认看排好的，要改再点「编辑」。 */
let mode: Mode = 'preview';
let current: OpenDocument | null = null;

/** 一项给宿主看的状态：变了叫一声。 */
function watched<S>(state: () => S): { state: () => S; subscribe(watcher: (state: S) => void): () => void; tell(): void } {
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

const modes = {
  ...watched(() => ({ mode, modes: MODES })),
  set(next: Mode): void {
    if (next === mode) return;
    mode = next;
    current?.setMode(next);
    modes.tell();
  },
};
const history = {
  ...watched(() => current?.versions() ?? { available: false, open: false }),
  toggle: (open?: boolean): void => current?.toggleVersions(open),
};
const comments = {
  ...watched(() => current?.remarks() ?? { available: false, open: false, count: 0, hidden: false }),
  toggle: (open?: boolean): void => current?.toggleRemarks(open),
  hide: (hidden: boolean): void => current?.hideMarks(hidden),
};
const steps = {
  ...watched(() => current?.steps() ?? { undo: false, redo: false }),
  undo: (): void => current?.step('undo'),
  redo: (): void => current?.step('redo'),
};
const tell = (): void => {
  steps.tell();
  history.tell();
  comments.tell();
};

function mount(container: HTMLElement, scope: string): () => void {
  let mounted = true;
  mode = 'preview';
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountDocChrome(container, { modes, history, comments, steps });
  void connectHost(['text', 'comments', 'history', 'links', 'agent', 'proposals'], null).then(({ caps }) => {
    if (!mounted) return;
    if (!caps.text) throw new Error('宿主没有给这份文档。');
    current = openDocument(container, { ...caps, text: caps.text }, scope, mode, tell);
    tell();
  });
  return () => {
    mounted = false;
    removeChrome();
    current?.close();
    current = null;
    tell();
  };
}

declare global {
  interface Window {
    codaMarkdown: { mount: typeof mount; modes: typeof modes; history: typeof history; comments: typeof comments; steps: typeof steps };
  }
}

window.codaMarkdown = { mount, modes, history, comments, steps };
