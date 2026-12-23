// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档挂界面外框的地方。每一路一个文件、只导出一个 `connect…(chrome)`，回答拆掉它的函数；这里各叫一行。
 */
import { fileFacts, touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import type { DocEditor } from './editor.ts';
import { connectTalk } from './talk.tsx';
import { connectTools } from './tools.ts';
import { connectTune } from './tune.tsx';
import { connectVersions } from './versions.ts';
import './interim.css';

export function mountDocChrome(content: HTMLElement, editor: DocEditor): () => void {
  const file = fileFacts();
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'scroll', file, touch: touchLayout() });
  const halves = assistantHalves(chrome);
  const stops = [
    connectTools(chrome, editor),
    connectTalk(halves.talk, editor),
    connectTune(halves.tune),
    connectVersions(chrome, editor),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
    chrome.destroy();
    file.stop();
  };
}
