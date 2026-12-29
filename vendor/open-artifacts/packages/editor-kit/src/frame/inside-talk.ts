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
  /** 它里面的一点：从左、从上各几成（0～1，到千分之一），见 {@link Described.size}。 */
  spot?: [x: number, y: number];
  /** 指的不是它，是它里面空着的那一点（`spot`）。 */
  empty?: true;
  /** 说的是它里面的几个字：不算空白的第几个字起、是哪几个字（去掉空白）。描在这几个字上；要先送 `few` 那一段，没送到、找不到了描它整个。 */
  few?: [at: number, words: string];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 画面上的一处：框，和要的那一点。 */
export interface Placed extends Rect {
  /** 给的地方带着 `spot` 时才有；滚到里面看不见的地方、被裁掉了是 `null`。`taken`：那里现在压着别的东西了。 */
  spot?: { x: number; y: number; taken: boolean } | null;
  /** 在网页自己的滚动框里滚出去了，现在看不见：往哪边滚就出来。这时框是它整个的，可能正压在别的东西上，也没有 `spot`；只要看得见的位置，有这一项的就不算。 */
  out?: 'up' | 'down' | 'left' | 'right';
}

/** 指中的：一样东西，或空处的一点（`empty`，这时别的几项说的是装着这一点的那一块；`<body>` 就是整页）。 */
export interface Described extends Target {
  words: string;
  /** 带编号那一层的标签名，拿去和源文字核对。 */
  tag: string;
  /** 它自己没有编号：是脚本画的，或是加不了编号的几种标签。 */
  drawn: boolean;
  rect: Rect;
  /** 它整个多大，`spot` 按这个算：自己会滚的算上滚出去的内容，整页是整份的长短。 */
  size: [width: number, height: number];
  /** 这时网页多宽。 */
  wide: number;
  /** 空处才有：旁边最近的是谁。 */
  beside?: { words: string; tag: string };
}

/** 要画的一处。`mark` 是标记：`at` 带着 `spot` 就画在那一点上，不带画在右上角。`ring` 是描一圈，指着空处的（`empty`）再画出那一点。 */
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

/** 样式表里的一条规则：`<style>` 的编号，和从外到里各层第几条（不数 `@import`）。 */
export type RuleAt = [sheet: number, path: number[]];

/** 样子的一个来处。框里只报在哪张表的哪条规则、写的是什么，行号和原文由外面照源码认。 */
export interface Source {
  /** `sheet` 网页里的 `<style>`；`file` 另一份样式文件；`tag` 写在标签的 `style="…"` 上；`attr` 别的属性（`fill="…"`）；`script` 脚本写的表。 */
  in: 'sheet' | 'file' | 'tag' | 'attr' | 'script';
  /** `tag`、`attr`：写在第几个开始标签上，-1 是脚本画的。 */
  n?: number;
  rule?: RuleAt;
  href?: string;
  /** 配上的那条规则的选择器，照浏览器整理过的原文；`&` 没展开。 */
  selector?: string;
  /** 写的是哪个属性（简写就是简写的名字），写的值。 */
  prop: string;
  value: string;
  /** 浏览器拆开以后的名字和值，拿去和源码那一侧的对。 */
  long: [prop: string, value: string];
  /** 整个 `style="…"`，拿去和源码的对。 */
  whole?: string;
  important?: true;
  /** 靠这些状态、条件才成立的。 */
  when?: string[];
  /** 改它动几处：一块算一处、现在看得见几处、前几处叫什么。数不过来是没有这一项。 */
  reach?: { blocks: number; seen: number; names: string[] };
}
/** 用到的一个变量。`by` 是 `null`：没有定义。 */
export interface UsedVar { name: string; value: string; by: Source | null; vars: UsedVar[]; later: Later[] }
/** 换个状态、换个条件会赢的。 */
export interface Later { when: string[]; by: Source }
export interface Found {
  prop: string;
  /** 现在算出来的。 */
  now: string;
  /** `null`：没有谁写过，浏览器自己的。 */
  by: Source | null;
  /** 写在往外第几层上，0 是它自己。 */
  up: number;
  vars: UsedVar[];
  later: Later[];
  /** 现在赢的靠鼠标指着这类状态才成立：不在那个状态里时是谁。 */
  rest?: Source | null;
  /** 写了、但变量代进去不成立的那条：`by` 是退回去以后的。 */
  failed?: Source;
  /** 写的是 `inherit`，外面没有谁定过。 */
  loose?: true;
  /** 有一条的条件浏览器不告诉成不成立（`@container`），是把值放上去比出来的。 */
  tested?: true;
  /** 有的样式表读不到，或同时有动画在改它：`now` 不一定是这条定的。 */
  unsure?: true;
  moving?: true;
}

/**
 * 调整面板问的（`inside-tune.ts`）。`picks`：几条选择器现在选中哪几样；`m`：这几个媒体条件都成立才算；`in`：得在它们哪一个里面。
 * `flaws`：这会儿页面有什么毛病，回 [[画面多宽, 页面宽出去多少], 伸出去的几样, 字被切掉的几样]。
 */
export type TuneAsk = { picks: { s: string; m?: string[]; in?: string[] }[] } | { flaws: true };

/** 外面 → 框里。 */
export type InsideHears =
  /** 开始、停止指一处。指中了、按了 Escape 都不会自己停。 */
  | { kind: 'point'; on: boolean; /** 正在多选：指针旁边画加号、减号，从字上拖也是框选。 */ many?: boolean }
  /** 要画的几处，整份给。 */
  | { kind: 'marks'; marks: Mark[] }
  /** 描着边的那一处。 */
  | { kind: 'select'; at: Target | null }
  /** 从 `at` 往外第 `up` 圈是什么（0 是它自己），回一句 `ring`。`at` 一直给人原来指的那一处，往里走就是把 `up` 减一。 */
  | { kind: 'ring'; at: Target; up: number }
  /** 另外要跟着报位置的几处，整份给。 */
  | { kind: 'follow'; places: { id: string; at: Target }[] }
  /**
   * 滚到看得见，回一句 `revealed`，编号照抄；`top`、`bottom` 是上下被外框盖住多少。只滚人自己也滚得动的几层。
   * 给了 `y` 就不管看不看得见，摆到原来站着的地方（见 `seen` 的 `first`）；页面还没那么长、摆不到回 `ok: false`。
   */
  | { kind: 'reveal'; id: number; at: Target; top?: number; bottom?: number; y?: number }
  /** 试着换：整份给，上一次试的先还原；空的就是还原。 */
  | { kind: 'patch'; id: number; changes: Change[] }
  /** 试着换的就算数了，以后的 `patch` 从现在这样算起。 */
  | { kind: 'settle' }
  /** 描边和标记的样式文字。认的名字见 inside.ts。 */
  | { kind: 'skin'; css: string }
  /** 要不要报选中的字；报人按了网页一下、手指按下和划过；报眼前露着哪几样（要了先说一次）。 */
  | { kind: 'listen'; words: boolean; press?: boolean; seen?: boolean }
  /** 人正在外框的输入框里写：网页这时叫 `focus()`、`select()` 不起作用，不然后面的字会打进网页。写完了说一声 `on: false`（`writing.ts`）。 */
  | { kind: 'writing'; on: boolean }
  /** 送进来一段问到才用的，一次运行送一回，回一句 `added`。 */
  | { kind: 'add'; name: 'why' | 'few' | 'tune' | 'band'; code: string }
  /** 这几个属性现在的样子由谁决定。`raw`：浏览器读不出原文的几条（简写里有变量、又被盖掉一半），照源码补：拆开后的哪个属性，源码里写的是哪个、什么值。先要送过 `why`。 */
  | { kind: 'why'; id: number; at: Target; props: string[]; raw: [at: RuleAt, long: string, prop: string, value: string][] }
  /** 调整面板问的。先要送过 `tune`。 */
  | { kind: 'tune'; id: number; ask: TuneAsk };

/** 框里 → 外面。 */
export type InsideSays =
  /** 可以说话了（网页自己的脚本还没跑）。 */
  | { kind: 'ready' }
  /** 点了一样。`add`：按着 ⇧。`on`：多选时、按着 ⇧ 时，这一点落在画着的哪几圈里，先去掉的在前；圈可能是旧的，哪一处还在手上由外面认。 */
  | { kind: 'pointed'; at: Described; add?: boolean; on?: string[] }
  /** 往外第 `up` 圈。`up` 是真走到的那一圈，到了整页就不再多；`more` 是外面还有没有。原来那一处找不到了 `at` 是 `null`。 */
  | { kind: 'ring'; at: Described | null; up: number; more: boolean }
  /** 指的时候按了 Escape；停不停外面定。 */
  | { kind: 'point-end' }
  /** 指的时候按着 ⇧ 没有：变了才说。 */
  | { kind: 'shift'; on: boolean }
  /** 用网页的时候（没在指）按了 Escape，网页自己没用掉（`preventDefault`）。 */
  | { kind: 'escape' }
  /**
   * 用网页的时候（没在指），人按了网页一下。手指的多说一句点到的是什么：`empty` 是空处，点下去什么也不会发生；`unsure` 是说不准（画布上，
   * 网页把这一下拦下来了）。不带的都不是空处：按钮、链接、输入框这些，惯性还没停时的一下，按住超过半秒，选中了字。`at`：按在视口的哪里。
   */
  | { kind: 'pressed'; at?: [x: number, y: number]; on?: 'empty' | 'unsure' }
  /**
   * 眼前露着哪几样，源文字里的编号，从上到下。人滚了、按了，停下来以后才看，和上回一样就不说；粘在屏幕上的导航不算。
   * `first`：拿来认停在哪的一样（正中那一列里最矮的），和它站在哪：顶边还在画面里的，离画面顶上几成画面高；已经过去了的是负的，过去了它自己的几成。
   */
  | { kind: 'seen'; at: number[]; first?: { n: number; y: number } }
  /** 手指按下了。在指的时候也说。 */
  | { kind: 'down' }
  /**
   * 开始用网页了。手指：划过了 8px（一次手势一回，网页滚不动也说；浏览器接管了滚动也说）。滚轮、键盘：往下一共滚过了 48px（往回滚的减掉，
   * 说过就从头数；网页自己滚的、外面叫它滚过去的不算）。鼠标：点进了输入框、能打字的地方。在指的时候也说。
   */
  | { kind: 'swiped' }
  /** 人转了滚轮、按了键：往哪边、滚没滚动都说，隔半秒说一回。外面替他摆位置的据此停手。 */
  | { kind: 'rolled' }
  /** 按了 ⌘\，网页自己没用掉（`preventDefault`）。在指的时候也说。 */
  | { kind: 'tuck' }
  | { kind: 'mark'; id: string; rect: Rect }
  /**
   * 选中的、要跟的几处现在在哪，整份说。滚一滚就看得见的都有位置：整页滚出去的，框在视口外面；在里层的滚动框里滚出去的，带着 `out`。
   * 没有东西可看的（没打开的页签、折着的、脚本拿掉了、被裁掉又滚不动的）是 `null`。
   */
  | { kind: 'where'; select: Placed | null; places: { id: string; rect: Placed | null }[] }
  /** 人选中了几个字（在指的时候不用要也会说）：在哪一样东西里、前后各几十个字；取消了是 `at: null`。 */
  | { kind: 'words'; at: Described | null; text: string; before: string; after: string }
  /** 在指的时候拖着圈了一片：完全落在框里、最外面的那几样；`near` 是离松手的地方最近的第几样；`add`：按着 ⇧。什么也没圈到也说。 */
  | { kind: 'area'; at: Described[]; near: number; add?: boolean }
  /** 换上了没有。没换上时网页是没试过的样子，外面整页重来。 */
  | { kind: 'patched'; id: number; ok: boolean }
  /** 滚过去了没有：现在看不见的（没打开的页签里、轮播图没翻到的一张）滚不过去。 */
  | { kind: 'revealed'; id: number; ok: boolean }
  /** 送进来了没有：网页自带的策略不许跑内联脚本就没有。 */
  | { kind: 'added'; name: string; ok: boolean }
  /** `found` 是 `null`：找不到那样东西。`unread`：读不到的样式表。 */
  | { kind: 'why'; id: number; found: Found[] | null; unread: string[] }
  /** `said` 是几串源文字里的编号；答不出来是 `null`。 */
  | { kind: 'tune'; id: number; said: number[][] | null };

/** 一段字最多多长：网页能照样子编一句，长短由这里管。 */
const LONG = 4000;
/** 原样抄来的一整段（整个 `style="…"`、写成 `data:` 的地址）最多多长。 */
const WHOLE = 2_000_000;
/** 位置最多报几处：两样东西各要一处，批注再多也到不了。 */
const PLACES = 5000;
/** 从带编号的那一层往里最多走几层。 */
const DEEP = 2000;

type Loose = Record<string, unknown>;
const about = (data: unknown): Loose => (typeof data === 'object' && data !== null ? (data as Loose) : {});
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isText = (value: unknown, most = LONG): value is string => typeof value === 'string' && value.length <= most;
const isWhole = (value: unknown): boolean => isText(value, WHOLE);
const listOf = (value: unknown, good: (one: unknown) => boolean, most = 200): boolean => Array.isArray(value) && value.length <= most && value.every((one) => good(one));
const isRect = (data: unknown): data is Rect => ['x', 'y', 'width', 'height'].every((key) => isNumber(about(data)[key]));
const isSpot = (data: unknown): boolean => isNumber(about(data).x) && isNumber(about(data).y) && typeof about(data).taken === 'boolean';
const isPlaced = (data: unknown): data is Placed => isRect(data) && (about(data).spot === undefined || about(data).spot === null || isSpot(about(data).spot))
  && maybe(about(data).out, (out) => ['up', 'down', 'left', 'right'].includes(out as string));
const isPlace = (data: unknown): data is { id: string; rect: Placed | null } => isText(about(data).id) && (about(data).rect === null || isPlaced(about(data).rect));
const isPair = (data: unknown): boolean => Array.isArray(data) && data.length === 2 && data.every(isNumber);
const isStep = (data: unknown): data is Step => Array.isArray(data) && data.length === 3 && isText(data[0]) && isNumber(data[1]) && isNumber(data[2]);

function isDescribed(data: unknown): data is Described {
  const { n, words, tag, drawn, rect, trail, copy, near, size, wide, spot, empty, beside } = about(data);
  return isNumber(n) && isText(words) && isText(tag) && typeof drawn === 'boolean' && isRect(rect) && isPair(size) && isNumber(wide)
    && (spot === undefined || isPair(spot)) && (empty === undefined || (empty === true && spot !== undefined))
    && (beside === undefined || (isText(about(beside).words) && isText(about(beside).tag)))
    && (trail === undefined || listOf(trail, isStep, DEEP))
    && (copy === undefined || isPair(copy))
    && (near === undefined || (Array.isArray(near) && isNumber(near[0]) && isText(near[1])));
}

const isShort = (value: unknown): boolean => isText(value);
const maybe = (value: unknown, good: (one: unknown) => boolean): boolean => value === undefined || good(value);
const isRule = (data: unknown): boolean => Array.isArray(data) && data.length === 2 && isNumber(data[0]) && listOf(data[1], isNumber, 50);
function isSource(data: unknown): boolean {
  const it = about(data);
  const reach = about(it.reach);
  return ['sheet', 'file', 'tag', 'attr', 'script'].includes(it.in as string) && [it.prop, it.value].every(isShort) && Array.isArray(it.long) && it.long.length === 2 && it.long.every(isShort)
    && maybe(it.n, isNumber) && maybe(it.rule, isRule) && [it.href, it.selector, it.whole].every((one) => maybe(one, isWhole)) && maybe(it.when, (when) => listOf(when, isShort))
    && maybe(it.reach, () => isNumber(reach.blocks) && isNumber(reach.seen) && listOf(reach.names, isShort, 10));
}
const isLater = (data: unknown): boolean => listOf(about(data).when, isShort) && isSource(about(data).by);
function isVar(data: unknown, deep = 0): boolean {
  const it = about(data);
  return deep < 20 && isShort(it.name) && isShort(it.value) && (it.by === null || isSource(it.by)) && listOf(it.later, isLater) && listOf(it.vars, (one) => isVar(one, deep + 1));
}
function isFound(data: unknown): boolean {
  const it = about(data);
  return isShort(it.prop) && isShort(it.now) && isNumber(it.up) && (it.by === null || isSource(it.by)) && listOf(it.vars, (one) => isVar(one)) && listOf(it.later, isLater)
    && (it.rest === undefined || it.rest === null || isSource(it.rest)) && maybe(it.failed, isSource);
}

/** 框里说的一句；不认得、缺了东西、长得离谱的是 `undefined`。外面收到的每一句都先过这里，后面的就不用再疑心形状。 */
export function readInside(data: unknown): InsideSays | undefined {
  const it = about(data);
  const good = ((): boolean => {
    switch (it.kind) {
      case 'ready':
      case 'point-end':
      case 'escape':
      case 'down':
      case 'swiped':
      case 'rolled':
      case 'tuck':
        return true;
      case 'pressed':
        return maybe(it.at, isPair) && (it.on === undefined || it.on === 'empty' || it.on === 'unsure');
      case 'shift':
        return typeof it.on === 'boolean';
      case 'seen':
        return listOf(it.at, isNumber) && maybe(it.first, (first) => isNumber(about(first).n) && isNumber(about(first).y));
      case 'pointed':
        return isDescribed(it.at) && maybe(it.add, (add) => typeof add === 'boolean') && maybe(it.on, (on) => listOf(on, isText));
      case 'area':
        return listOf(it.at, isDescribed) && isNumber(it.near) && maybe(it.add, (add) => typeof add === 'boolean');
      case 'ring':
        return (it.at === null || isDescribed(it.at)) && isNumber(it.up) && typeof it.more === 'boolean';
      case 'mark':
        return isText(it.id) && isRect(it.rect);
      case 'where':
        return (it.select === null || isPlaced(it.select)) && listOf(it.places, isPlace, PLACES);
      case 'words':
        return (it.at === null || isDescribed(it.at)) && isText(it.text) && isText(it.before) && isText(it.after);
      case 'patched':
      case 'revealed':
        return isNumber(it.id) && typeof it.ok === 'boolean';
      case 'added':
        return isText(it.name) && typeof it.ok === 'boolean';
      case 'why':
        return isNumber(it.id) && (it.found === null || listOf(it.found, isFound)) && listOf(it.unread, isShort);
      case 'tune':
        return isNumber(it.id) && (it.said === null || listOf(it.said, (one) => listOf(one, isNumber, PLACES)));
      default:
        return false;
    }
  })();
  return good ? (data as InsideSays) : undefined;
}
