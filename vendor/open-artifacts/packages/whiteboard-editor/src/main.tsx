// 已修改（Coda Artifacts）：提供挂载和同步卸载入口。页面上多一个“说一句”的入口（codaBoard.say）；挂上界面外框。见 vendor/open-artifacts/CHANGES.md。
/** Entry point of the Whiteboard editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { TuneDraftStore } from '@openartifactsai/editor-kit/tune';
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { App } from './App.tsx';
import { mountBoardChrome } from './chrome/mount.ts';
import { sayAbout } from './collab/say.ts';
import { guardComposingKeys } from './lib/composing-keys.ts';
import { holdShellCover } from './services/boot.ts';
import { prepareBoardLoad, stopBoardLoad } from './services/load-recovery.ts';
import { dropLegacyKeys, setBoardScope } from './services/storage-scope.ts';
import { resetBoardState } from './state/reset.ts';
import './styles.css';

dropLegacyKeys();

function mount(container: HTMLElement, scope: string, wishDraft?: TuneDraftStore): () => void {
  setBoardScope(scope);
  holdShellCover();
  const removeGuard = guardComposingKeys(window, (target) => target instanceof Element && target.closest('.wb-edit') !== null);
  // 外框在编辑器之前挂上：它要先听到 Esc。
  const removeChrome = mountBoardChrome(container, wishDraft);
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

declare global {
  interface Window {
    codaBoard: { mount: typeof mount; say: typeof sayAbout };
  }
}

window.codaBoard = { mount, say: sayAbout };
