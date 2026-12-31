// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** index.ts 里各项的最短用法。只给人看和类型检查用，不进产物；里面的动作都是占位的。 */
import type { Act, Chrome, ChromeOptions, FileFacts, Mount, MountChrome, Watched } from './index.ts';

declare const chrome: Chrome, mountChrome: MountChrome, content: HTMLElement, file: Watched<FileFacts>, panel: Mount;
declare function run(what: string): void;
const act = (id: string, label: string, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run: () => run(id), ...more });

/** 接上。宿主的数据（文件名、位置、出事没有、最近文件）经 `file` 进来。 */
export const connect = (touch: boolean): Chrome => mountChrome({ page: document.body, content, surface: 'canvas', file, touch } satisfies ChromeOptions);

/** 白板底边：一组组工具；会按下、会变灰、当场办、点开平铺一层；窄了先收「图片」，表格、分区进「形状」。 */
export function whiteboardBottom(tool: string | null, undo: boolean, redo: boolean): void {
  chrome.bottom({
    phone: 'add',
    groups: [
      [
        act('note', '便签', { icon: 'note', on: tool === 'note', tool: true, goto: true }),
        { kind: 'open', id: 'shape', label: '形状', icon: 'shape', unroll: true, rows: () => [[act('rect', '矩形', { icon: 'rect', goto: true })]] },
        { kind: 'open', id: 'pen', label: '画笔', icon: 'pen', on: tool === 'pen', tool: true, press: () => run('take-pen'), rows: () => [[{ kind: 'choice', id: 'nib', label: '笔', value: 'pen', options: [{ value: 'pen', label: '钢笔' }], pick: run }]] },
        { kind: 'open', id: 'image', label: '图片', icon: 'image', press: () => run('upload'), fold: { into: 'shape', rank: 1 }, rows: () => [[act('upload', '上传图片', { goto: true })]] },
        { ...act('table', '表格', { icon: 'table', goto: true }), wide: true, fold: { into: 'shape', rank: 0 } },
      ],
      [act('undo', '撤销', { icon: 'undo', disabled: !undo }), act('redo', '重做', { icon: 'redo', disabled: !redo })],
      [{ ...act('out', '缩小', { icon: 'zoom-out' }), wide: true }, act('fit', '看全部', { icon: 'fit' })],
    ],
  });
}

/** 贴着选中的那一条：跟着画面走；几颗、点开的一层、说一句。 */
export function selectionBar(box: () => { x: number; y: number; w: number; h: number } | null, hasPanel: boolean): void {
  chrome.selection({
    rect: box,
    tools: [[
      { kind: 'open', id: 'color', label: '颜色', icon: { swatch: '#9cc3f5' }, rows: () => [[{ kind: 'swatches', id: 'fill', label: '填充', value: null, options: [{ value: 'blue', label: '蓝', css: '#9cc3f5' }], pick: run }]] },
      { kind: 'open', id: 'text', label: '文字', icon: 'aa', rows: () => [[{ kind: 'field', id: 'link', label: '链接', value: '', placeholder: '贴一个链接', commit: run }]] },
      act('copy', '副本', { icon: 'copy' }),
      { ...act('lock', '锁定', { icon: 'lock' }), wide: true, fold: { into: 'text', rank: 0 } },
    ]],
    ...(hasPanel ? { panel: () => chrome.open('tune') } : {}),
    say: () => run('say-about-selection'),
  });
  chrome.moved(); // 画面平移、缩放、拖动的每一帧
}

/** 文档底边：分段，中间一组只在编辑时有；iPhone 上平时一颗「编辑」，打字时换成贴着键盘的一排。 */
export function documentBottom(editing: boolean): void {
  const marks = [act('heading', '标题', { icon: 'heading' }), act('bold', '粗体', { icon: 'bold' })];
  const steps = [act('undo', '撤销', { icon: 'undo' }), act('redo', '重做', { icon: 'redo' })];
  const view = { kind: 'choice' as const, id: 'view', label: '看法', value: editing ? 'edit' : 'preview', options: [{ value: 'preview', label: '预览' }, { value: 'edit', label: '编辑' }], pick: run };
  chrome.bottom({ phone: act('edit', '编辑'), groups: [[view], ...(editing ? [marks] : []), steps] });
  chrome.phoneMode(editing ? { groups: [marks, steps], done: () => run('preview') } : null);
}

/**
 * 圈一块：做到一半能退出，圈好了有几样接着做的。iPhone 上接着做的和撤销、重做一排（`beside`）；Mac 上没有那一排，贴着圈给。
 * 改一个圈好的：两颗都给，iPhone 上摆在上面那一排（`'ends'`），Mac 上在底边那条最右。手拖着边线的时候叫 `motion.grab`。
 */
export function ringBottom(touch: boolean, changing: boolean, dragging: boolean): void {
  const back = [act('undo', '撤销', { icon: 'undo' }), act('redo', '重做', { icon: 'redo' })] as const;
  const next = [[act('spot', '只调这一块'), act('keep', '抠出来')], [act('say', '说一句')]];
  const groups = [[act('bigger', '大一圈'), act('smaller', '小一圈')]];
  if (changing) chrome.phoneMode({ groups, cancel: () => run('drop'), done: () => run('keep'), both: true, back, beside: 'ends' });
  else chrome.phoneMode({ groups, cancel: () => run('drop'), both: true, back, beside: next });
  if (!touch && !changing) chrome.selection({ rect: () => null, tools: next });
  chrome.motion.grab(dragging);
}

/** 临时的一块：调整（停右、停下、弹小窗由外框定）、全部批注。 */
export function blocks(current: string): void {
  chrome.assistant({ tune: { count: 2, fresh: true, ready: true }, comments: { count: 3, ready: true, replies: 2 } });
  chrome.block('tune', { tabs: [{ id: 'a', label: '卡片间距' }, { id: 'b', label: '便签高矮', done: true }], current, pick: run, content: panel });
  chrome.block('comments', { content: panel });
  chrome.open('tune', current); // 点了角上的滑杆标记
}

/** 批注线程、留话框。 */
export function thread(mark: () => { x: number; y: number; w: number; h: number } | null, talk: Mount): void {
  chrome.near({ anchor: mark, content: talk, closed: () => run('thread-closed') });
}

/** 看旧版本：底边换一条；选中一样东西只有「恢复这一样」。回到现在就把这两项交 null。 */
export function oldVersion(comparing: boolean): void {
  chrome.review({ label: '10:31 你改的', prev: () => run('prev'), compare: { on: comparing, toggle: () => run('compare') }, restore: () => run('restore'), leave: () => run('leave') });
  chrome.selection({ rect: () => null, tools: [[act('restore-one', '恢复这一样')]] });
}

/** 左上那一层：文件那几样来自宿主；版本和批注标记开关来自编辑器。 */
export function nameLayer(): void {
  chrome.versions({ rows: [{ id: '7', time: '10:31', who: '你', what: '改了 2 样' }], current: null, view: (id) => run(`view ${id}`) });
  chrome.marks({ on: true, toggle: () => run('marks') });
}

/** 以后的格式：网页（底边一颗「指一处」，没有选中条）、实时内容（没有底边，右上只有批注）、图片（右边常驻图层）。 */
export function otherFormats(pointing: boolean): void {
  chrome.bottom({ phone: act('point', '指一处', { on: pointing, tool: true }), groups: [[act('point', '指一处', { on: pointing, tool: true })]] });
  chrome.bottom(null);
  chrome.assistant({ tune: null, comments: { count: 0 } });
  chrome.side({ width: 280, content: panel });
  chrome.motion.swiped(); // surface: 'manual' 时框里的网页自己报：划了、点了空处
  chrome.motion.tapped();
  chrome.motion.aside(pointing); // Mac：正在指时左上、右上让开
  chrome.toggleTucked(); // Mac：框里按了 ⌘\
}
