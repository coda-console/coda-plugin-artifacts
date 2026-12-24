// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数页挂界面外框的地方。每一路一个文件、只导出一个 `connect…(chrome)`，回答拆掉它的函数；这里各叫一行。
 * 批注（talk）、调整（tune）还没接。
 */
import { fileFacts, touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import type { TuneEditor } from './editor.ts';
import { connectTools } from './tools.ts';
import { connectVersions } from './versions.ts';

export function mountTuneChrome(content: HTMLElement, editor: TuneEditor): () => void {
  const file = fileFacts();
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'scroll', file, touch: touchLayout() });
  // 测试台用：手机上把藏起来的左上、右上叫回来。
  const trace = (content.ownerDocument.defaultView as { __codaArtifacts?: { chrome?: unknown } } | null)?.__codaArtifacts;
  if (trace) trace.chrome = chrome;
  const stops = [connectTools(chrome, editor), connectVersions(chrome, editor)];
  return () => {
    for (const stop of stops.reverse()) stop();
    chrome.destroy();
    if (trace) delete trace.chrome;
    file.stop();
  };
}
