// 已修改（Coda Artifacts）：新增文件。页面和框里那只手（inside.ts）说的话。见 vendor/open-artifacts/CHANGES.md。
/**
 * 两边走引导脚本的那个私有口子（`boot.ts` 的 HandLine）。框里只懂编号、字、位置；标的是批注还是别的、说几分准，外面定。
 * 位置都按框的视口算，单位是 CSS 像素。
 */

/** 从带编号的那一层往下的一步：标签、在同一层同样标签里排第几（从 0 起）、一共几个。进影子树是 `['#', 0, 1]`。 */
export type Step = [tag: string, at: number, of: number];

/** 指着网页里的一样东西。外面原样收着、原样交回来就行。 */
export interface Target {
  /** 源文字里第几个开始标签（`stampPage` 加的）；网页里一层带编号的都没有时是 -1，路从 `<html>` 往下走。 */
  n: number;
  /** 它自己的字。 */
  words?: string;
  /** 它自己没有编号（脚本画的）：从带编号的那一层往下的路。 */
  trail?: Step[];
  /** 这个编号在画面上不止一份（模板抄出来的）：第几份、一共几份。 */
  copy?: [at: number, of: number];
  /** 指的时候还有和它一样的字、一样的标签：往外第几层开始和它们不一样、那一层的字。`[0, '']` 是哪一层都一样。 */
  near?: [up: number, words: string];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 指中的一样东西。 */
export interface Described extends Target {
  words: string;
  /** 带编号那一层的标签名，拿去和源文字核对。 */
  tag: string;
  /** 它自己没有编号：是脚本画的，或是加不了编号的几种标签。 */
  drawn: boolean;
  rect: Rect;
}

/** 要画的一处。`mark` 是右上角的标记，`ring` 是描一圈。 */
export interface Mark {
  id: string;
  at: Target;
  look: 'mark' | 'ring';
  /** 标记里的字。 */
  text?: string;
  /** 交给样式认的名字，写在 `data-tone` 上。 */
  tone?: string;
}

/**
 * 就地换的一处（`plugin/lib/html/patch.mjs` 算出来的）。`from` 是换之前的，网页自己已经改过、对不上时整批不换。
 * - 字：`n` 里第 `gap` 个空当的字（空当按带编号的下一层和注释隔开，从 0 起）。`<style>` 的内容也是这样一处。
 * - 属性：没有这个属性是 `null`。
 */
export type Change =
  | { n: number; tag: string; gap: number; from: string; to: string }
  | { n: number; tag: string; name: string; from: string | null; to: string | null };

/** 外面 → 框里。 */
export type InsideHears =
  /** 开始、停止指一处。指中一处自己就停。 */
  | { kind: 'point'; on: boolean }
  /** 要画的几处，整份给。 */
  | { kind: 'marks'; marks: Mark[] }
  /** 描着边的那一处。 */
  | { kind: 'select'; at: Target | null }
  /** 另外要跟着报位置的几处，整份给。 */
  | { kind: 'follow'; places: { id: string; at: Target }[] }
  /** 滚到看得见；`top`、`bottom` 是上下被外框盖住多少。 */
  | { kind: 'reveal'; at: Target; top?: number; bottom?: number }
  /** 试着换：整份给，上一次试的先还原；空的就是还原。 */
  | { kind: 'patch'; id: number; changes: Change[] }
  /** 试着换的就算数了，以后的 `patch` 从现在这样算起。 */
  | { kind: 'settle' }
  /** 描边和标记的样式文字。认的名字见 inside.ts。 */
  | { kind: 'skin'; css: string }
  /** 要不要报滚动、报选中的字。 */
  | { kind: 'listen'; scroll: boolean; words: boolean };

/** 框里 → 外面。 */
export type InsideSays =
  /** 可以说话了（网页自己的脚本还没跑）。 */
  | { kind: 'ready' }
  | { kind: 'pointed'; at: Described }
  /** 按 Escape 停了。 */
  | { kind: 'point-end' }
  | { kind: 'mark'; id: string; rect: Rect }
  /** 选中的、要跟的几处现在的位置，整份说；看不见是 `null`。滚出画面不算看不见，位置在视口外面。 */
  | { kind: 'where'; select: Rect | null; places: { id: string; rect: Rect | null }[] }
  /** 主要滚的那一块滚到哪、最多到哪。 */
  | { kind: 'scrolled'; x: number; y: number; maxX: number; maxY: number; by: 'person' | 'page' }
  /** 人选中了几个字：在哪一样东西里、前后各几十个字；取消了是 `at: null`。 */
  | { kind: 'words'; at: Described | null; text: string; before: string; after: string }
  /** 换上了没有。没换上时网页是没试过的样子，外面整页重来。 */
  | { kind: 'patched'; id: number; ok: boolean }
  /** 滚过去了没有：现在看不见的（没打开的页签里）滚不过去。 */
  | { kind: 'revealed'; ok: boolean };

type Loose = Record<string, unknown>;
const about = (data: unknown): Loose => (typeof data === 'object' && data !== null ? (data as Loose) : {});
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isRect = (data: unknown): data is Rect => ['x', 'y', 'width', 'height'].every((key) => isNumber(about(data)[key]));
const isPlace = (data: unknown): data is { id: string; rect: Rect | null } => isText(about(data).id) && (about(data).rect === null || isRect(about(data).rect));
const isStep = (data: unknown): data is Step => Array.isArray(data) && data.length === 3 && isText(data[0]) && isNumber(data[1]) && isNumber(data[2]);

function isDescribed(data: unknown): data is Described {
  const { n, words, tag, drawn, rect, trail, copy, near } = about(data);
  return isNumber(n) && isText(words) && isText(tag) && typeof drawn === 'boolean' && isRect(rect)
    && (trail === undefined || (Array.isArray(trail) && trail.every(isStep)))
    && (copy === undefined || (Array.isArray(copy) && copy.length === 2 && copy.every(isNumber)))
    && (near === undefined || (Array.isArray(near) && isNumber(near[0]) && isText(near[1])));
}

/** 框里说的一句；不认得、缺了东西的是 `undefined`。 */
export function readInside(data: unknown): InsideSays | undefined {
  const it = about(data);
  const good = ((): boolean => {
    switch (it.kind) {
      case 'ready':
      case 'point-end':
        return true;
      case 'pointed':
        return isDescribed(it.at);
      case 'mark':
        return isText(it.id) && isRect(it.rect);
      case 'where':
        return (it.select === null || isRect(it.select)) && Array.isArray(it.places) && it.places.every(isPlace);
      case 'scrolled':
        return ['x', 'y', 'maxX', 'maxY'].every((key) => isNumber(it[key])) && (it.by === 'person' || it.by === 'page');
      case 'words':
        return (it.at === null || isDescribed(it.at)) && isText(it.text) && isText(it.before) && isText(it.after);
      case 'patched':
        return isNumber(it.id) && typeof it.ok === 'boolean';
      case 'revealed':
        return typeof it.ok === 'boolean';
      default:
        return false;
    }
  })();
  return good ? (data as InsideSays) : undefined;
}
