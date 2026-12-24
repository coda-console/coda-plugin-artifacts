// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 白板挂界面外框的地方。每一路一个文件、只导出一个 `connect…(chrome)`，回答拆掉它的函数；这里各叫一行。
 */
import type { TuneDraftStore } from '@openartifactsai/editor-kit/tune';
import { fileFacts, touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { mayEdit } from './read.ts';
import { connectTalk } from './talk.tsx';
import { connectTools } from './tools.ts';
import { connectTune } from './tune.tsx';
import { connectVersions } from './versions.ts';

export function mountBoardChrome(content: HTMLElement, wishDraft?: TuneDraftStore): () => void {
  const file = fileFacts(mayEdit);
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'canvas', file, touch: touchLayout() });
  // 测试台用：往外框里交东西，看层怎么重画。
  const trace = (content.ownerDocument.defaultView as { __codaArtifacts?: { chrome?: unknown } } | null)?.__codaArtifacts;
  if (trace) trace.chrome = chrome;
  const halves = assistantHalves(chrome);
  const stops = [
    connectTools(chrome),
    connectTalk(halves.talk),
    connectTune(halves.tune, wishDraft),
    connectVersions(chrome),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
    chrome.destroy();
    file.stop();
    if (trace) delete trace.chrome;
  };
}
