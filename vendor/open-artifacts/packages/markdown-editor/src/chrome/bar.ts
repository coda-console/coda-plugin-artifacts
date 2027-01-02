// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边和选中条上各有什么：照着一份现状（`Facts`）算出来交给外框，点了什么都经 `send` 说出去。不碰页面，单测直接测。
 *
 * - 底边：`请助手做`（外框摆）；`预览｜编辑`；编辑时多标题、粗体、列表、链接；撤销、重做；查找。
 * - iPhone：平时右下一颗「编辑」；编辑时换成贴着键盘的一排，「完成」回到预览。
 * - 贴着选中的字：说一句、再指一处；预览里加复制；Mac 上编辑时加粗体、链接（iPhone 上这两颗已经在键盘上那一排里）。
 */
import { parseLink } from '@openartifactsai/protocol/link-target';
import type { Act, BarItem, Bottom, Choice, Groups, Item, Opener, PhoneMode, Rows, Selection } from '@openartifactsai/editor-kit/chrome';
import type { Format } from './format.ts';

export interface Facts {
  editing: boolean;
  /** 光标、选中的那段现在是什么样；没在编辑是 null。 */
  format: Format | null;
  undo: boolean;
  redo: boolean;
  /** 选着字。 */
  picked: boolean;
  /** 选着的是系统选的字（只在手指的设备上说）：那一条放屏幕底下。 */
  words?: boolean;
  /** 批注的气泡、留话框开着。 */
  talking: boolean;
  /** 能不能说一句。 */
  say: boolean;
  /** 选着的那段字有面板可调。 */
  panel: boolean;
  /** 「请助手做」：卡片开着没有，现在为什么不能开；没有这件事是 `null`。 */
  ask: { on: boolean; why: string | null } | null;
  /** iPhone 的摆法。 */
  touch: boolean;
  /** 快捷键照 Mac 写。 */
  apple: boolean;
}

export type Wish =
  | { do: 'view'; mode: 'preview' | 'edit' }
  | { do: 'heading'; level: 0 | 1 | 2 | 3 }
  | { do: 'bold' }
  | { do: 'list' }
  /** 空的是去掉。 */
  | { do: 'link'; url: string }
  | { do: 'open'; url: string }
  | { do: 'undo' }
  | { do: 'redo' }
  | { do: 'copy' }
  | { do: 'find' }
  | { do: 'say' }
  /** 带着选中的字开始一处一处加减。 */
  | { do: 'gather' }
  | { do: 'panel' }
  /** 开、收「请助手做」那张卡片。 */
  | { do: 'ask' };
export type Send = (wish: Wish) => void;

const LEVELS = [{ value: '0', label: '正文' }, { value: '1', label: '一级' }, { value: '2', label: '二级' }, { value: '3', label: '三级' }];
/** 点开一层的没有变灰的样子：照样点得开，里面写为什么不能用（手机上没有悬停提示，也看得到）。 */
const refused = (why: string): Rows => [[{ kind: 'act', id: 'why', label: why, text: true, disabled: true, run: () => {} }]];

function headingOf({ heading }: Format, send: Send): Opener {
  const { level, no } = heading;
  return {
    kind: 'open', id: 'heading', label: '标题', icon: 'heading', on: no === null && level !== null && level > 0, unroll: true,
    rows: () => (no !== null ? refused(no) : [[{
      kind: 'choice', id: 'level', label: '标题', value: level === null ? null : String(level), options: LEVELS, pick: (value) => send({ do: 'heading', level: Number(value) as 0 | 1 | 2 | 3 }),
    }]]),
  };
}

function boldOf({ bold: { on, no } }: Format, send: Send): Act {
  return { kind: 'act', id: 'bold', label: '粗体', icon: 'bold', on, disabled: no ?? false, run: () => send({ do: 'bold' }) };
}

function listOf({ list: { on, no } }: Format, send: Send): Act {
  return { kind: 'act', id: 'list', label: '列表', icon: 'list', on, disabled: no ?? false, run: () => send({ do: 'list' }) };
}

function linkOf({ link: { at, no, guess } }: Format, send: Send): Opener {
  const rows = (): Rows => {
    if (no !== null) return refused(no);
    const field: Item = { kind: 'field', id: 'url', label: '网址', value: at?.url ?? guess, placeholder: '贴一个链接', commit: (url) => send({ do: 'link', url }) };
    if (!at) return [[field]];
    const acts: Item[] = [];
    // 认不出是什么链接的点了没反应，不摆。
    if (parseLink(at.url)) acts.push({ kind: 'act', id: 'open', label: '打开', text: true, run: () => send({ do: 'open', url: at.url }) });
    if (at.removable) acts.push({ kind: 'act', id: 'unlink', label: '去掉链接', text: true, run: () => send({ do: 'link', url: '' }) });
    return acts.length > 0 ? [[field], acts] : [[field]];
  };
  return { kind: 'open', id: 'link', label: '链接', icon: 'link', on: at !== null, unroll: true, rows };
}

/** 窄的时候先收链接，再收列表、粗体，都收进标题那一层。 */
const folded = (item: BarItem, rank: number): BarItem => ({ ...item, fold: { into: 'heading', rank } });
const marksOf = (format: Format, send: Send): BarItem[] => [headingOf(format, send), folded(boldOf(format, send), 3), folded(listOf(format, send), 2), folded(linkOf(format, send), 1)];

function steps({ undo, redo, touch, apple }: Facts, send: Send): Act[] {
  const keys = (shift: boolean): Partial<Act> => (touch ? {} : { keys: apple ? `${shift ? '⇧' : ''}⌘Z` : shift ? 'Ctrl+Y' : 'Ctrl+Z' });
  return [
    { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !undo, ...keys(false), run: () => send({ do: 'undo' }) },
    { kind: 'act', id: 'redo', label: '重做', icon: 'redo', disabled: !redo, ...keys(true), run: () => send({ do: 'redo' }) },
  ];
}

const GLASS = { svg: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>' };

export function bottomTools(facts: Facts, send: Send): Bottom {
  const view: Choice = {
    kind: 'choice', id: 'mode', label: '看法', value: facts.editing ? 'edit' : 'preview', options: [{ value: 'preview', label: '预览' }, { value: 'edit', label: '编辑' }],
    pick: (value) => send({ do: 'view', mode: value === 'edit' ? 'edit' : 'preview' }),
  };
  const find: Act = { kind: 'act', id: 'find', label: '查找', icon: GLASS, ...(facts.touch ? {} : { keys: facts.apple ? '⌘F' : 'Ctrl+F' }), run: () => send({ do: 'find' }) };
  const groups: Groups = [[view], ...(facts.editing && facts.format ? [marksOf(facts.format, send)] : []), steps(facts, send), [find]];
  return { ...(facts.ask ? { ask: { ...facts.ask, toggle: () => send({ do: 'ask' }) } } : {}), groups, phone: { kind: 'act', id: 'edit', label: '编辑', text: true, run: () => send({ do: 'view', mode: 'edit' }) } };
}

/** iPhone 上编辑时贴着键盘的一排；没在编辑是 null。 */
export function typingTools(facts: Facts, send: Send): PhoneMode | null {
  if (!facts.touch || !facts.editing || !facts.format) return null;
  return { groups: [marksOf(facts.format, send), steps(facts, send)], done: () => send({ do: 'view', mode: 'preview' }) };
}

/** 贴着选中的字那一条；没选字、什么也没有可做的是 null。 */
export function selectionTools(facts: Facts, send: Send): Omit<Selection, 'rect'> | null {
  if (!facts.picked) return null;
  const copy: Act = { kind: 'act', id: 'copy', label: '复制', icon: 'copy', run: () => send({ do: 'copy' }) };
  const tools: Groups = !facts.editing ? [[copy]] : facts.format && !facts.touch ? [[boldOf(facts.format, send), linkOf(facts.format, send)]] : [];
  if (tools.length === 0 && !facts.say && !facts.panel) return null;
  return { tools, ...(facts.words ? { words: true } : {}), ...(facts.panel ? { panel: () => send({ do: 'panel' }) } : {}), ...(facts.say ? { say: () => send({ do: 'say' }), again: () => send({ do: 'gather' }) } : {}) };
}
