// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 底边、贴着选中的那一条、iPhone 上打字时底下那一排：现状变了就重交，点了什么交回页面去做，要说的话在底中闪一下。 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { Desk, Facts, TuneEditor } from './editor.ts';

const RELOAD = { svg: '<path d="M19.500 12a7.500 7.500 0 1 1-2.400-5.500M19.500 3.800V8h-4.200"/>' };

function acts(facts: Facts, desk: Desk, touch: boolean): { steps: Act[]; reload: Act } {
  const apple = /Mac|iP(?:hone|ad|od)/.test(navigator.platform);
  const keys = (shift: boolean): Partial<Act> => (touch ? {} : { keys: apple ? `${shift ? '⇧' : ''}⌘Z` : shift ? 'Ctrl+Y' : 'Ctrl+Z' });
  return {
    steps: [
      { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !facts.undo, ...keys(false), run: () => desk.send({ do: 'undo' }) },
      { kind: 'act', id: 'redo', label: '重做', icon: 'redo', disabled: !facts.redo, ...keys(true), run: () => desk.send({ do: 'redo' }) },
    ],
    reload: { kind: 'act', id: 'reload', label: '重新载入画面', icon: RELOAD, text: true, disabled: facts.reload ? false : '没有画面接着', run: () => desk.send({ do: 'reload' }) },
  };
}

export function connectTools(chrome: Chrome, { desk }: TuneEditor): () => void {
  const touch = touchLayout();
  /** 上次照着画的现状：没变就不重交。 */
  let [tools, over] = ['', ''];
  const draw = (): void => {
    const facts = desk.facts();
    const now = JSON.stringify(facts);
    if (now !== tools) {
      tools = now;
      const made = facts && acts(facts, desk, touch);
      chrome.bottom(made && { groups: [made.steps, [made.reload]], phone: 'add' });
      // 数字键盘上没有回车：给一颗「完成」。
      chrome.phoneMode(touch && facts?.editing ? { groups: [], done: () => desk.send({ do: 'done' }) } : null);
    }
    const picked = desk.picked();
    const above = JSON.stringify(picked);
    if (above === over) return;
    over = above;
    chrome.selection(picked && {
      rect: desk.rect,
      tools: [[{ kind: 'act', id: 'restore-part', label: '恢复这一个', text: true, disabled: picked.same ? '现在就是这个值' : false, run: () => desk.restore() }]],
    });
  };
  draw();
  let frame = 0;
  const stops = [
    desk.subscribe((event) => {
      if (event === 'moved') chrome.moved();
      else if (event === 'changed') chrome.changed();
      else if (event === 'facts') draw();
      else chrome.hint(event.say);
    }),
    // 外框已经改完内容元素的大小；清单量过新的高矮再挪，放到下一帧。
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
  };
}
