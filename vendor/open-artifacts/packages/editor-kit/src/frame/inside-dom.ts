// 已修改（Coda Artifacts）：新增文件。框里那只手用的浏览器方法，网页的脚本跑之前先留一份。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页会改写浏览器的方法，表单里的输入框还会顶掉表单自己的属性名（`<input name="parentNode">`）。所以都从原型上取，留一份，
 * 用的时候指明对谁用。这份脚本比网页自己的先跑，取到的是原来的。`#__PURE__`：另送的那一段（inside-why.ts）也引这里，它用不着的打包时去掉。
 */
const { apply, getOwnPropertyDescriptor } = Reflect;
const Shadow = ShadowRoot;

type Method = (...args: never[]) => unknown;
/** 原型上的一个方法，第一个参数是对谁用。 */
export function method<T extends object, K extends keyof T>(owner: { prototype: T }, name: K): T[K] extends Method ? (self: T, ...args: Parameters<T[K]>) => ReturnType<T[K]> : never {
  const run = owner.prototype[name] as unknown as (...args: unknown[]) => unknown;
  return ((self: T, ...args: unknown[]) => apply(run, self, args)) as never;
}
/** 原型上的一个属性。 */
export function getter<T extends object, K extends keyof T>(owner: { prototype: T }, name: K): (self: T) => T[K] {
  const get = getOwnPropertyDescriptor(owner.prototype, name)!.get!;
  return (self) => apply(get, self, []) as T[K];
}
function setter<T extends object, K extends keyof T>(owner: { prototype: T }, name: K): (self: T, value: T[K]) => void {
  const set = getOwnPropertyDescriptor(owner.prototype, name)!.set!;
  return (self, value) => void apply(set, self, [value]);
}

export const parentNode = /*#__PURE__*/ getter(Node, 'parentNode');
export const firstChild = /*#__PURE__*/ getter(Node, 'firstChild');
export const nextSibling = /*#__PURE__*/ getter(Node, 'nextSibling');
export const previousSibling = /*#__PURE__*/ getter(Node, 'previousSibling');
export const isConnected = /*#__PURE__*/ getter(Node, 'isConnected');
export const nodeType = /*#__PURE__*/ getter(Node, 'nodeType');
export const textContent = /*#__PURE__*/ getter(Node, 'textContent');
export const insertBefore = /*#__PURE__*/ method(Node, 'insertBefore');
export const removeChild = /*#__PURE__*/ method(Node, 'removeChild');
export const contains = /*#__PURE__*/ method(Node, 'contains');
export const dataOf = /*#__PURE__*/ getter(CharacterData, 'data');
export const setData = /*#__PURE__*/ setter(CharacterData, 'data');
export const localName = /*#__PURE__*/ getter(Element, 'localName');
export const shadowOf = /*#__PURE__*/ getter(Element, 'shadowRoot');
export const childCount = /*#__PURE__*/ getter(Element, 'childElementCount');
export const attr = /*#__PURE__*/ method(Element, 'getAttribute');
export const setAttr = /*#__PURE__*/ method(Element, 'setAttribute');
export const dropAttr = /*#__PURE__*/ method(Element, 'removeAttribute');
export const matches = /*#__PURE__*/ method(Element, 'matches');
export const find = /*#__PURE__*/ method(Element, 'querySelector');
export const boxOf = /*#__PURE__*/ method(Element, 'getBoundingClientRect');
export const scrollBy = /*#__PURE__*/ method(Element, 'scrollBy') as (self: Element, by: ScrollToOptions) => void;
const all = /*#__PURE__*/ method(Element, 'querySelectorAll');
const allIn = /*#__PURE__*/ method(DocumentFragment, 'querySelectorAll');
const atPoint = /*#__PURE__*/ method(Document, 'elementsFromPoint');
const atPointIn = /*#__PURE__*/ method(ShadowRoot, 'elementsFromPoint');
const seen = /*#__PURE__*/ method(Element, 'checkVisibility');
const hostOf = /*#__PURE__*/ getter(ShadowRoot, 'host');
export const listen = /*#__PURE__*/ method(EventTarget, 'addEventListener');
export const unlisten = /*#__PURE__*/ method(EventTarget, 'removeEventListener');
export const hold = /*#__PURE__*/ method(Event, 'preventDefault');
export const halt = /*#__PURE__*/ method(Event, 'stopImmediatePropagation');
const makeRange = /*#__PURE__*/ method(Document, 'createRange');
const rangeAll = /*#__PURE__*/ method(Range, 'selectNodeContents');
const rangeBox = /*#__PURE__*/ method(Range, 'getBoundingClientRect');
const make = /*#__PURE__*/ method(Document, 'createElement');
export const makeText = /*#__PURE__*/ method(Document, 'createTextNode');
export const root = /*#__PURE__*/ getter(Document, 'documentElement');

/** 把 `owner` 自己的方法 `name` 包一层：`off()` 时叫它什么也不做，别的时候和没包一样（参数、回答、抛什么错、名字、属性都还是原来那个的）。 */
export function mute(owner: object, name: string, off: () => boolean): void {
  const its = getOwnPropertyDescriptor(owner, name)!;
  Object.defineProperty(owner, name, { ...its, value: new Proxy(its.value, { apply: (run, self, args) => (off() ? undefined : apply(run, self, args)) }) });
}

export const styleOf = /*#__PURE__*/ window.getComputedStyle.bind(window);
export const frame = /*#__PURE__*/ window.requestAnimationFrame.bind(window);
export const later = /*#__PURE__*/ window.setTimeout.bind(window) as (run: () => void, ms: number) => number;
export const cancelLater = /*#__PURE__*/ window.clearTimeout.bind(window);
export const now = /*#__PURE__*/ performance.now.bind(performance);
export const Watcher = MutationObserver;
export const Sheet = CSSStyleSheet;

const caretAt = /*#__PURE__*/ method(Document, 'caretRangeFromPoint');
/** 这一点上的字缝；不在字上是 null。 */
export const gapAt = (x: number, y: number): Range | null => caretAt(document, x, y);

export const create = (tag: string): HTMLElement => make(document, tag) as HTMLElement;
export const isElement = (node: Node | null): node is Element => node !== null && nodeType(node) === 1;
export const isText = (node: Node | null): node is Text => node !== null && nodeType(node) === 3;
export const within = (from: Element | ShadowRoot, selector: string): Element[] => [...(isElement(from) ? all(from, selector) : allIn(from, selector))];
export const elementsAt = (x: number, y: number, from?: ShadowRoot): Element[] => (from ? atPointIn(from, x, y) : atPoint(document, x, y));

export function drop(node: Node | null | undefined): void {
  const parent = node && parentNode(node);
  if (parent) removeChild(parent, node);
}

/** 外面的一层；出了影子树是挂着它的那个。到 `<html>` 外面是 null。 */
export function outer(node: Node): Element | null {
  const parent = parentNode(node);
  if (parent === null) return null;
  if (isElement(parent)) return parent;
  return parent instanceof Shadow ? hostOf(parent) : null;
}

/** 看得见：没有收起、没有设成看不见、不是全透明。 */
export const visible = (el: Element): boolean => seen(el, { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false });

/** 里面的字占的那一块。 */
export function wordsBox(el: Element): DOMRect {
  const range = makeRange(document);
  rangeAll(range, el);
  return rangeBox(range);
}
