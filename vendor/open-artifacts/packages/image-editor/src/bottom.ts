// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 底边那一排（iPhone 是右下的 ＋）。`wide`、收进「⋯」看的是内容有多宽：右边停着图层时内容也窄。 */
import type { Act, BarItem, Chrome, Groups, Icon, Opener, PhoneMode } from '@openartifactsai/editor-kit/chrome';
import { HOW as CIRCLE } from './area-bar.ts';
import { ICONS } from './crop-bar.ts';
import type { Desk } from './desk.ts';
import type { Typing } from './typing.ts';

/** 内容宽到这个数，「圈一块」「请助手做」带字、缩放那三颗也摆得下。 */
const ROOMY = 600;
const HOW = { area: CIRCLE, text: '点一下，字放在那儿' };
const LASSO: Icon = { svg: '<path stroke-dasharray="3.4 2.8" d="M12 3.8c4.9 0 8.8 2.8 8.8 6.4s-3.9 6.4-8.8 6.4-8.8-2.8-8.8-6.4S7.1 3.8 12 3.8z"/><path d="M6.7 15.4c-1.3 1.6-.7 3.7 1.5 4.5"/>' };
// 一个小机器人的头：和批注的气泡、调整的拨杆、圈一块的套索一眼分得开。
const HELPER: Icon = { svg: '<rect x="4.2" y="8" width="15.6" height="11.8" rx="3.6"/><path d="M12 8V4.9M1.9 12.6v2.6M22.1 12.6v2.6M9.2 12.8v1.9M14.8 12.8v1.9"/><circle cx="12" cy="3.7" r="1.2"/>' };
const LAYERS: Icon = { svg: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>' };

export interface BottomHost {
  chrome: Chrome;
  desk: Desk;
  content: HTMLElement;
  /** 开、关图层那一块。 */
  layers(): void;
  /** 放图：让人挑一张。 */
  pick(): void;
  typing: Typing;
  /** 「请助手做」那张卡片：开着没有，开、收。 */
  ask: { on(): boolean; toggle(): void };
  /** 裁剪那一屏：进去；正裁着时底边整个换成哪一条。 */
  crop: { enter(): void; bar(roomy: boolean): PhoneMode | null };
  /** 拿着「圈一块」时底边整个换成哪一条。 */
  ring(roomy: boolean): PhoneMode | null;
}

/** 回答「再看一遍」。 */
export function connectBottom({ chrome, desk, content, layers, pick, typing, ask, crop, ring }: BottomHost): () => void {
  const { camera, touch } = desk;
  let given = '';
  let cutting: PhoneMode | null = null;
  const act = (id: string, label: string, icon: Icon, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, icon, run, ...more });
  const zooms = (): Act[] => [
    act('out', '缩小', 'zoom-out', () => camera.step(-1)),
    act('fit', '看全部', 'fit', camera.fit),
    act('in', '放大', 'zoom-in', () => camera.step(1)),
  ];
  return () => {
    const { tool } = desk.hand.get();
    const { undo: undoable, redo: redoable } = desk.steps();
    const [may, on, big] = [desk.mayEdit(), chrome.state.get().block === 'layers', !touch && content.clientWidth >= ROOMY];
    const bar = crop.bar(big) ?? ring(big);
    if (bar !== cutting) {
      cutting = bar;
      given = '';
      chrome.phoneMode(bar);
    }
    if (bar) return;
    const now = JSON.stringify([may, on, big, tool, undoable, redoable, typing.on(), ask.on()]);
    if (now === given) return;
    given = now;

    const list: BarItem = { ...act('layers', '图层', LAYERS, layers, { on, text: !touch }), ...(touch ? {} : { fold: { into: 'more', rank: 1 } }) };
    /** 拿在手上，再点一下放下。 */
    const take = (what: 'area' | 'text') => (): void => {
      desk.hold({ tool: tool === what ? null : what });
      if (tool === what) return;
      if (touch) chrome.close();
      else if (what === 'text') chrome.hint(HOW[what]); // 圈一块的写在底边那一条里
    };
    const own: BarItem[] = may ? [
      act('add-text', '加字', 'text', take('text'), { tool: true, on: tool === 'text', goto: true }),
      act('add-image', '放图', 'image', pick, { goto: true }),
      act('area', '圈一块', LASSO, take('area'), { tool: true, on: tool === 'area', goto: true, text: big }),
      { ...act('crop', '裁剪', ICONS.crop, crop.enter, { goto: true, text: big }), ...(touch ? {} : { fold: { into: 'more', rank: 2 } }) },
      list,
      act('ask', '请助手做', HELPER, ask.toggle, { on: ask.on(), text: big }),
    ] : [list];
    const back: BarItem[] = may ? [
      act('undo', '撤销', 'undo', desk.undo, { keys: '⌘Z', disabled: !undoable }),
      act('redo', '重做', 'redo', desk.redo, { keys: '⇧⌘Z', disabled: !redoable }),
      ...(touch ? [zooms()[1]!] : []),
    ] : [];
    const more: Opener = { kind: 'open', id: 'more', label: '更多', icon: 'more', rows: () => zooms().map((one) => [{ ...one, text: true }]) };
    const look: BarItem[] = touch ? [] : may && !big ? [more] : zooms();
    const groups: Groups = [own, back, look].filter((group) => group.length > 0);
    chrome.bottom({ phone: may ? 'add' : act('layers', '图层', LAYERS, layers, { on }), groups });
    if (touch) chrome.phoneMode(typing.on() ? { groups: [], done: typing.end } : tool ? { groups: [[act('how', HOW[tool], 'more', () => {}, { still: true, icon: undefined })]], done: () => desk.hold({}) } : null);
  };
}
