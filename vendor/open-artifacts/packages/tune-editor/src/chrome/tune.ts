// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、面板那一块。开哪一块、什么时候开关在 editor-kit 的 tune/dock.ts；面板要读、要做的由 ../tune.ts 交来（文件开了才有）。
 * 这一页就是来拖的：打开文件时有还没采纳的面板，就开着它。后来新到的只改数和点。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectTuneDock } from '@openartifactsai/editor-kit/react';
import { watchDesk, type TuneDesk } from '../tune.ts';

function connect(chrome: Chrome, { source, opener }: TuneDesk): () => void {
  const dock = connectTuneDock(chrome, source);
  opener((id) => dock.open(id));
  let first = true;
  const greet = (): void => {
    const shelf = source.shelf();
    if (!first || !shelf) return;
    first = false;
    const { block, layer, reviewing } = chrome.state.get();
    if (shelf.pending > 0 && block === null && layer === null && !reviewing) dock.open();
  };
  greet();
  const stop = source.subscribe(greet);
  return () => {
    stop();
    dock.destroy();
    opener(() => {});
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
