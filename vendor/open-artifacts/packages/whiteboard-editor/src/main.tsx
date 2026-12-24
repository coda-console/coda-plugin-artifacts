// 已修改（Coda Artifacts）：提供挂载和同步卸载入口；另提供版本面板的开关，给外壳栏文件名下拉里的「版本历史」用。页面上多一个“说一句”的入口（codaBoard.say）；测试台从 `versions` 直接叫看旧版本的控制器；挂上界面外框。见 vendor/open-artifacts/CHANGES.md。
/** Entry point of the Whiteboard editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { App } from './App.tsx';
import { mountBoardChrome } from './chrome/mount.ts';
import { sayAbout } from './collab/say.ts';
import { guardComposingKeys } from './lib/composing-keys.ts';
import { holdShellCover } from './services/boot.ts';
import { prepareBoardLoad, stopBoardLoad } from './services/load-recovery.ts';
import { boardVersions, toggleVersionHistory, useVersionHistory } from './services/version-history.ts';
import { dropLegacyKeys, setBoardScope } from './services/storage-scope.ts';
import { resetBoardState } from './state/reset.ts';
import './styles.css';

dropLegacyKeys();

function mount(container: HTMLElement, scope: string): () => void {
  setBoardScope(scope);
  holdShellCover();
  const removeGuard = guardComposingKeys(window, (target) => target instanceof Element && target.closest('.wb-edit') !== null);
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountBoardChrome(container);
  const root = createRoot(container);
  let mounted = true;
  void prepareBoardLoad().then(() => {
    if (!mounted) return;
    root.render(
      <StrictMode>
        <TooltipProvider>
          <App />
          <Toaster />
        </TooltipProvider>
      </StrictMode>,
    );
  });
  return () => {
    mounted = false;
    removeChrome();
    root.unmount();
    removeGuard();
    stopBoardLoad();
    resetBoardState();
  };
}

/** What the host's title menu needs of the version panel: whether it can open, whether it is open, and a switch. */
const history = {
  state: () => {
    const { available, open } = useVersionHistory.getState();
    return { available, open };
  },
  toggle: (open?: boolean): void => toggleVersionHistory(open),
  /** Calls `listener` when `available` or `open` changes; returns a function that stops it. */
  subscribe: (listener: (state: { available: boolean; open: boolean }) => void): (() => void) =>
    useVersionHistory.subscribe((state, previous) => {
      if (state.available !== previous.available || state.open !== previous.open) listener({ available: state.available, open: state.open });
    }),
};

declare global {
  interface Window {
    codaBoard: { mount: typeof mount; history: typeof history; say: typeof sayAbout; versions: typeof boardVersions };
  }
}

// `versions`: until the page's own chrome calls the controller, checks in a browser do.
window.codaBoard = { mount, history, say: sayAbout, versions: boardVersions };
