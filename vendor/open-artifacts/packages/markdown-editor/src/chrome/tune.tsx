// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、面板那一块（`docs/design.md`「调整」）。开哪一块、什么时候开关在 editor-kit 的 `tune/dock.ts`；
 * 面板要读、要做的整个由 `tune.tsx` 经 `tune-desk.ts` 交来（文件开了才有）。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectTuneDock } from '@openartifactsai/editor-kit/react';
import { watchDesk, type TuneDesk } from '../tune-desk.ts';

function connect(chrome: Chrome, desk: TuneDesk): () => void {
  const dock = connectTuneDock(chrome, desk.source);
  desk.opener((id) => dock.open(id));
  /** 现在停在哪一块、摆在哪：变了就把说的那段字带到眼前，小窗盖着哪里告诉效果那一层。 */
  let shown = '';
  const place = (): void => {
    const { block, popped } = chrome.state.get();
    const { dock: where } = chrome.layout.get();
    desk.visit(block === 'tune');
    desk.cover(block === 'tune' && popped ? () => document.querySelector('.ca-chrome [data-block="tune"]')?.getBoundingClientRect() ?? null : null);
    const id = dock.current();
    const next = id ? `${id} ${where}` : '';
    if (next !== shown && id) desk.reveal(id);
    shown = next;
  };
  const stops = [chrome.state.subscribe(place), chrome.layout.subscribe(place), dock.watch(place)];
  return () => {
    for (const stop of stops) stop();
    dock.destroy();
    desk.cover(null);
    desk.opener(() => {});
  };
}

export function connectTune(chrome: Chrome): () => void {
  let stop: (() => void) | null = null;
  const unwatch = watchDesk((desk) => {
    stop?.();
    stop = desk && connect(chrome, desk);
  });
  return () => {
    unwatch();
    stop?.();
    stop = null;
  };
}
