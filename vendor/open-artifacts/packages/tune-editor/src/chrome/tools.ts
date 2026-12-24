// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 底边、贴着选中的那一条、iPhone 上打字时底下那一排：现状变了就重交，点了什么交回页面去做，要说的话在底中闪一下。 */
import type { Act, BarItem, Chrome } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { Desk, Facts, TuneEditor } from './editor.ts';

const RELOAD = { svg: '<path d="M19.500 12a7.500 7.500 0 1 1-2.400-5.500M19.500 3.800V8h-4.200"/>' };

/** 准星。 */
const PICK = { svg: '<circle cx="12" cy="12" r="5.500"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>' };

function acts(facts: Facts, desk: Desk, touch: boolean, wide: boolean): { steps: BarItem[]; picture: BarItem[] } {
  const apple = /Mac|iP(?:hone|ad|od)/.test(navigator.platform);
  const keys = (shift: boolean): Partial<Act> => (touch ? {} : { keys: apple ? `${shift ? '⇧' : ''}⌘Z` : shift ? 'Ctrl+Y' : 'Ctrl+Z' });
  const asking = facts.pick === 'asking';
  // 窄处只留图标；等着的时候换成「取消」两个字。
  const pick: Act[] = facts.pick === 'none' ? [] : [{
    kind: 'act', id: 'pick', label: asking ? '取消' : '在画面里选', ...(asking ? { on: true } : { icon: PICK, text: wide || touch }), run: () => desk.send({ do: 'pick' }),
  }];
  return {
    steps: [
      { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !facts.undo, ...keys(false), run: () => desk.send({ do: 'undo' }) },
      { kind: 'act', id: 'redo', label: '重做', icon: 'redo', disabled: !facts.redo, ...keys(true), run: () => desk.send({ do: 'redo' }) },
    ],
    picture: [
      ...pick,
      { kind: 'act', id: 'reload', label: '重新载入画面', icon: RELOAD, text: true, disabled: facts.reload ? false : '没有画面接着', run: () => desk.send({ do: 'reload' }) },
    ],
  };
}

export function connectTools(chrome: Chrome, { desk }: TuneEditor): () => void {
  const touch = touchLayout();
  /** 上次照着画的现状：没变就不重交。 */
  let [tools, over] = ['', ''];
  let docked = chrome.layout.get().dock;
  const draw = (): void => {
    const facts = desk.facts();
    const { wide } = chrome.layout.get();
    const now = JSON.stringify([facts, wide]);
    if (now !== tools) {
      tools = now;
      const made = facts && acts(facts, desk, touch, wide);
      chrome.bottom(made && { groups: [made.steps, made.picture], phone: 'more' });
      // 数字键盘上没有回车：给一颗「完成」。
      chrome.phoneMode(touch && facts?.editing ? { groups: [], done: () => desk.send({ do: 'done' }) } : null);
    }
    const picked = desk.picked();
    const above = JSON.stringify(picked);
    if (above === over) return;
    over = above;
    if (!picked) chrome.selection(null);
    else if (picked.old) {
      chrome.selection({
        rect: desk.rect,
        tools: [[{ kind: 'act', id: 'restore-part', label: '恢复这一个', text: true, disabled: picked.same ? '现在就是这个值' : false, run: () => desk.restore() }]],
      });
    } else chrome.selection({ rect: desk.rect, tools: [], ...(picked.panel === null ? {} : { panel: () => desk.panel() }), say: () => desk.say() });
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
        // 停在下面的面板收了，清单整张放得下、没得滚了：滚动时藏起来的几处没有别的机会回来。
        const { dock } = chrome.layout.get();
        if (touch && dock !== docked && !desk.scrolls()) chrome.motion.scrolled(0, 0);
        docked = dock;
        draw();
        chrome.moved();
      });
    }),
  ];
  return () => {
    cancelAnimationFrame(frame);
    for (const stop of stops) stop();
  };
}
