// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数页的入口（.tune）。画面在别处跑，这一页是它的遥控器：一行画面状态、一张参数清单，批注和可调面板叠在外框里。
 *
 * 只认宿主给的能力（`window.openartifacts`）。值怎么存、怎么合、怎么撤销在 `params`，画面在 `live`，都在宿主里。
 * 对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。`mountFloat` 是弹出去的那块「调整」（float.tsx），在它自己的一页里。
 */
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import type { Desk, DeskEvent } from './chrome/editor.ts';
import { mountTuneChrome } from './chrome/mount.ts';
import { mountFloat } from './float.tsx';
import { createTuneVersions } from './old-version.ts';
import { openPage, type OpenPage } from './page.ts';
import './styles.css';

let current: OpenPage | null = null;
const watchers = new Set<(event: DeskEvent) => void>();
const tell = (event: DeskEvent): void => watchers.forEach((watcher) => watcher(event));

const desk: Desk = {
  facts: () => current?.desk.facts() ?? null,
  send: (wish) => current?.desk.send(wish),
  say: () => current?.desk.say(),
  panel: () => current?.desk.panel(),
  picked: () => current?.desk.picked() ?? null,
  rect: () => current?.desk.rect() ?? null,
  restore: () => current?.desk.restore(),
  popOut: () => current?.desk.popOut() ?? Promise.resolve(false),
  settle: () => current?.desk.settle(),
  scrolls: () => current?.desk.scrolls() ?? false,
  subscribe(watcher) {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  },
};

const talkWatchers = new Set<() => void>();
const tellTalk = (): void => talkWatchers.forEach((watcher) => watcher());
const talk: TalkDesk = {
  state: () => current?.talk() ?? { available: false, open: false, count: 0, hidden: false, marked: false },
  subscribe(watcher) {
    talkWatchers.add(watcher);
    return () => talkWatchers.delete(watcher);
  },
  toggle: (open) => current?.toggleTalk(open),
  hide: (hidden) => current?.hideMarks(hidden),
};

function mount(container: HTMLElement, scope: string): () => void {
  let mounted = true;
  const versions = createTuneVersions();
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountTuneChrome(container, { versions: versions.viewer, desk, talk });
  void connectHost(['params', 'live', 'history', 'proposals', 'comments', 'agent'], null).then(({ caps: { params, ...caps } }) => {
    if (!mounted) return;
    if (!params) throw new Error('宿主没有给这份参数文件。');
    current = openPage(container, { ...caps, params }, scope, versions, touchLayout(), tell, tellTalk);
    tell('facts');
    tellTalk();
  });
  return () => {
    mounted = false;
    removeChrome();
    current?.close();
    current = null;
    tellTalk();
  };
}

declare global {
  interface Window {
    codaTune: { mount: typeof mount; mountFloat: typeof mountFloat };
  }
}

window.codaTune = { mount, mountFloat };
