// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数页的入口（.tune）。画面在别处跑，这一页是它的遥控器：一行画面状态、一张参数清单。
 *
 * 只认宿主给的能力（`window.openartifacts`）。值怎么存、怎么合、怎么撤销在 `params`，画面在 `live`，都在宿主里。
 * 对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 */
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { connectHost } from '@openartifactsai/editor-kit/session';
import type { Desk, DeskEvent } from './chrome/editor.ts';
import { mountTuneChrome } from './chrome/mount.ts';
import { createTuneVersions } from './old-version.ts';
import { openPage, type OpenPage } from './page.ts';
import './styles.css';

let current: OpenPage | null = null;
const watchers = new Set<(event: DeskEvent) => void>();
const tell = (event: DeskEvent): void => watchers.forEach((watcher) => watcher(event));

const desk: Desk = {
  facts: () => current?.desk.facts() ?? null,
  send: (wish) => current?.desk.send(wish),
  picked: () => current?.desk.picked() ?? null,
  rect: () => current?.desk.rect() ?? null,
  restore: () => current?.desk.restore(),
  settle: () => current?.desk.settle(),
  subscribe(watcher) {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  },
};

function mount(container: HTMLElement, _scope: string): () => void {
  let mounted = true;
  const versions = createTuneVersions();
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountTuneChrome(container, { versions: versions.viewer, desk });
  const trace = (window as { __codaArtifacts?: { panels?: unknown } }).__codaArtifacts;
  void connectHost(['params', 'live', 'history', 'proposals'], null).then(({ caps: { params, ...caps } }) => {
    if (!mounted) return;
    if (!params) throw new Error('宿主没有给这份参数文件。');
    current = openPage(container, { ...caps, params }, versions, touchLayout(), tell);
    // 测试台用：调整那一块接上之前，从这里开面板、动控件。
    if (trace) trace.panels = current.panels;
    tell('facts');
  });
  return () => {
    mounted = false;
    removeChrome();
    current?.close();
    current = null;
    if (trace) delete trace.panels;
  };
}

declare global {
  interface Window {
    codaTune: { mount: typeof mount };
  }
}

window.codaTune = { mount };
