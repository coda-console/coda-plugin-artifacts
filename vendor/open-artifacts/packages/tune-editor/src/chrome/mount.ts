// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数页挂界面外框的地方。每一路一个文件、只导出一个 `connect…(chrome)`，回答拆掉它的函数；这里各叫一行。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectTalk } from '@openartifactsai/editor-kit/react';
import type { TuneEditor } from './editor.ts';
import { connectTools } from './tools.ts';
import { connectTune } from './tune.ts';
import { connectVersions } from './versions.ts';

export function mountTuneChrome(content: HTMLElement, editor: TuneEditor): () => void {
  const file = fileFacts();
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'scroll', file, touch: touchLayout(), tucked: tuckedStore(), share: { tune: 0.6 }, popOut: () => editor.desk.popOut() });
  // 测试台用：手机上把藏起来的左上、右上叫回来。
  const trace = (content.ownerDocument.defaultView as { __codaArtifacts?: { chrome?: unknown } } | null)?.__codaArtifacts;
  if (trace) trace.chrome = chrome;
  const halves = assistantHalves(chrome);
  const stops = [connectTools(chrome, editor), connectTalk(halves.talk, editor.talk), connectTune(halves.tune), connectVersions(chrome, editor)];
  return () => {
    for (const stop of stops.reverse()) stop();
    chrome.destroy();
    if (trace) delete trace.chrome;
    file.stop();
  };
}
