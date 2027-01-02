// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页挂界面外框的地方。外框先挂（要先听到 Esc），文件打开以后各路再接上：每一路只导出一个 `connect…(chrome, desk)`，回答拆掉它的函数，这里各叫一行。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { hearShift } from '@openartifactsai/editor-kit/chrome/shift';
import { hostPicking } from '@openartifactsai/editor-kit/react';
import type { PageAsk } from '../ask.ts';
import type { Desk } from '../desk.ts';
import { connectLinks } from '../links.ts';
import { connectLook } from '../look.ts';
import { besideName, createNotices } from '../notices.ts';
import { connectStatus } from '../status.ts';
import { hearFingers } from '../fingers.ts';
import { stillFingers } from '../still-fingers.ts';
import { connectTune } from '../tune.tsx';
import type { Remarks } from '../remarks.ts';
import { connectVersions, type Versions } from '../versions.ts';
import { bottomBar } from './bottom.ts';
import { connectPoint } from './point.ts';
import { connectAsk } from './ask.ts';
import { connectTalk } from './talk.tsx';

/** 调整停在右边时网页至少留这么宽：再窄，桌面的网页就换成手机那一版了，看不出在调什么。 */
const TUNE_KEEPS = 640;

export interface PageChrome {
  /** 文件叫什么，给框当标题。 */
  title(): string;
  /** 外框本身。 */
  readonly frame: Chrome;
  /** 浮着的东西压住网页上、下各多少。 */
  covered(): { top: number; bottom: number };
  connect(desk: Desk, own: { versions: Versions; remarks: Remarks; ask: PageAsk }): void;
  destroy(): void;
}

export function mountPageChrome(content: HTMLElement): PageChrome {
  const file = fileFacts();
  const beside = besideName(file);
  const chrome = mountChrome({ page: content.ownerDocument.body, content, surface: 'manual', file: beside.file, touch: touchLayout(), tuneKeeps: TUNE_KEEPS, tucked: tuckedStore() });
  const trace = (content.ownerDocument.defaultView as { __codaArtifacts?: { chrome?: unknown; desk?: unknown } } | null)?.__codaArtifacts;
  if (trace) trace.chrome = chrome; // 测试台用
  let stops: (() => void)[] = [];
  return {
    frame: chrome,
    title: () => file.get().name,
    covered: () => chrome.layout.get().covered,
    connect(desk, { versions, remarks, ask }) {
      if (trace) trace.desk = desk;
      const halves = assistantHalves(chrome);
      const bar = bottomBar(chrome);
      const fingers = hearFingers(chrome, () => desk.pointing.get().on);
      const notices = createNotices((note) => chrome.notice(note));
      const shift = hearShift(content.ownerDocument.defaultView!, (on) => chrome.selectionAside(on));
      const picking = hostPicking(chrome, remarks.comments);
      stops = [
        shift.stop,
        picking.stop,
        desk.pointing.subscribe(picking.draw), // 大一圈、小一圈有没有，跟着它变
        connectPoint(chrome, bar, desk, remarks, ask, picking.escaped),
        connectAsk(bar, ask, desk.old),
        connectTalk(halves.talk, remarks),
        connectTune(halves.tune, desk),
        connectVersions(chrome, desk, versions, notices),
        connectStatus(notices, beside.say, desk, touchLayout()),
        connectLook(chrome, bar, desk),
        connectLinks(desk),
        // 网页里按了一下、划了一段：外框自己看不见，转告它。
        fingers.stop,
        stillFingers(desk.page.place, () => !desk.page.state().running, fingers.hear),
        desk.page.on('heard', ({ message, kept }) => {
          fingers.hear(message);
          if (message.kind === 'shift') shift.hear(message.on);
          // 算点旁边，收掉开着的层：那一下落在网页里，外框看不见。`kept`：点的是开着的那张卡自己的标记，归它那一路。
          if (!kept && /^(?:pressed|pointed|mark)$/.test(message.kind)) content.ownerDocument.defaultView!.dispatchEvent(new CustomEvent('ca-press', { detail: [desk.page.place] }));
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
