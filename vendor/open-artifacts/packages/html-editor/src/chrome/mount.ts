// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页挂界面外框的地方。外框先挂（要先听到 Esc），文件打开以后各路再接上：每一路只导出一个 `connect…(chrome, desk)`，回答拆掉它的函数，这里各叫一行。
 */
import { fileFacts, touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import type { Desk } from '../desk.ts';
import { connectLinks } from '../links.ts';
import { connectLook } from '../look.ts';
import { besideName, createNotices } from '../notices.ts';
import { connectStatus } from '../status.ts';
import { connectTune } from '../tune.tsx';
import { connectVersions, type Versions } from '../versions.ts';
import { bottomBar, noticeSpot, type LaterChrome } from './bottom.ts';
import { connectPoint } from './point.ts';
import { connectTalk } from './talk.tsx';

export interface PageChrome {
  /** 文件叫什么，给框当标题。 */
  title(): string;
  connect(desk: Desk, versions: Versions): void;
  destroy(): void;
}

export function mountPageChrome(content: HTMLElement): PageChrome {
  const file = fileFacts();
  const beside = besideName(file);
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'manual', file: beside.file, touch: touchLayout() });
  const trace = (content.ownerDocument.defaultView as { __codaArtifacts?: { chrome?: unknown; desk?: unknown } } | null)?.__codaArtifacts;
  if (trace) trace.chrome = chrome; // 测试台用
  let stops: (() => void)[] = [];
  return {
    title: () => file.get().name,
    connect(desk, versions) {
      if (trace) trace.desk = desk;
      const halves = assistantHalves(chrome);
      const bar = bottomBar(chrome);
      const spot = noticeSpot(chrome, content);
      const notices = createNotices(spot.say);
      stops = [
        spot.stop,
        connectPoint(bar, desk),
        connectTalk(halves.talk, desk),
        connectTune(halves.tune, desk),
        connectVersions(chrome, desk, versions, notices),
        connectStatus(notices, beside.say, desk, touchLayout()),
        connectLook(chrome, bar, desk),
        connectLinks(desk),
        // 网页里按了一下、滑了一段：外框自己看不见，转告它。
        desk.page.on('heard', ({ message }) => {
          if (message.kind === 'scrolled' && message.by === 'person') chrome.motion.scrolled(message.y, message.maxY);
          if (message.kind !== 'pressed') return;
          const { motion }: LaterChrome = chrome;
          if (motion.pressed) motion.pressed();
          else if (chrome.state.get().layer !== null) chrome.close(); // 点旁边收层：那一下落在网页里，外框没看见
        }),
      ];
    },
    destroy() {
      for (const stop of stops.reverse()) stop();
      chrome.destroy();
      if (trace) {
        delete trace.chrome;
        delete trace.desk;
      }
      file.stop();
    },
  };
}
