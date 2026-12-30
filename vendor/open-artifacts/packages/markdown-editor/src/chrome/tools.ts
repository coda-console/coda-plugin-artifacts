// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边、贴着选中的、iPhone 上贴着键盘的那一排：现状变了就照 bar.ts 重交，点了什么交回文档去做，要说的话在底中闪一下。
 * 看旧版本时选中几段，那一条换成「恢复这一段」。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { OLD } from '../choices.ts';
import { bottomTools, selectionTools, typingTools, type Facts, type Send } from './bar.ts';
import type { DocEditor } from './editor.ts';
import { connectFind } from './find.ts';

export function connectTools(chrome: Chrome, { desk }: DocEditor): () => void {
  const touch = touchLayout();
  const apple = /Mac|iP(?:hone|ad|od)/.test(navigator.platform);
  const find = connectFind(chrome, desk);
  const send: Send = (wish) => {
    if (wish.do === 'find') return find.open();
    const said = desk.send(wish);
    if (typeof said === 'string') chrome.hint(said);
    else void said?.then((words) => chrome.hint(words));
  };
  /** 上次照着画的现状：没变就不重交。点了要做什么都从 `send` 走，不看是哪次画的。 */
  let [tools, over] = ['', ''];
  const draw = (): void => {
    const found = desk.facts();
    const facts: Facts | null = found && { ...found, touch, apple };
    const now = JSON.stringify(facts);
    if (now !== tools) {
      tools = now;
      // iPhone 上气泡贴着底，底下就不再摆别的：一处一样东西。
      const bar = touch && facts?.talking ? null : facts;
      chrome.bottom(bar && bottomTools(bar, send));
      chrome.phoneMode(bar && typingTools(bar, send));
    }
    const picked = desk.picked();
    const above = picked ? JSON.stringify(picked) : facts?.picked ? now : '';
    if (above === over) return;
    over = above;
    const rect = desk.rect;
    const own = picked?.words ? { words: true } : {};
    if (picked?.confirm !== undefined) {
      chrome.selection({ rect, ...own, tools: [
        [{ kind: 'act', id: 'restore-now', label: picked.confirm, text: true, disabled: true, run() {} }],
        [
          { kind: 'act', id: 'restore-replace', label: '换掉现在这一段', text: true, run: () => desk.restore('replace') },
          { kind: 'act', id: 'restore-keep', label: '两段都留', text: true, run: () => desk.restore('keep') },
        ],
      ] });
      return;
    }
    if (picked) {
      chrome.selection({ rect, ...own, tools: [[{ kind: 'act', id: 'restore-part', label: '恢复这一段', text: true, disabled: picked.missing ? OLD.missing : picked.same ? OLD.same : false, run: () => desk.restore() }]] });
      return;
    }
    const bar = facts && selectionTools(facts, send);
    chrome.selection(bar && { rect, ...bar });
  };
  draw();
  let frame = 0;
  const stops = [
    desk.subscribe((event) => {
      if (event === 'moved') chrome.moved();
      else if (event === 'changed') chrome.changed();
      else if (event === 'facts') draw();
    }),
    // 外框已经改完内容元素的大小；正文量过新的宽窄再挪，放到下一帧。
    chrome.layout.subscribe(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        desk.settle();
        chrome.moved();
      });
    }),
  ];
  return () => {
    cancelAnimationFrame(frame);
    for (const stop of stops) stop();
    find.stop();
  };
}
