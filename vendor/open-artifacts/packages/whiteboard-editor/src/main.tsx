// 已修改（Coda Artifacts）：提供挂载和同步卸载入口。见 vendor/open-artifacts/CHANGES.md。
/** Entry point of the Whiteboard editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { App } from './App.tsx';
import { guardComposingKeys } from './lib/composing-keys.ts';
import { holdShellCover } from './services/boot.ts';
import { prepareBoardLoad, stopBoardLoad } from './services/load-recovery.ts';
import { dropLegacyKeys, setBoardScope } from './services/storage-scope.ts';
import { resetBoardState } from './state/reset.ts';
import './styles.css';

dropLegacyKeys();

function mount(container: HTMLElement, scope: string): () => void {
  setBoardScope(scope);
  holdShellCover();
  const removeGuard = guardComposingKeys(window, (target) => target instanceof Element && target.closest('.wb-edit') !== null);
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
    root.unmount();
    removeGuard();
    stopBoardLoad();
    resetBoardState();
  };
}

declare global {
  interface Window {
    codaBoard: { mount: typeof mount };
  }
}

window.codaBoard = { mount };
