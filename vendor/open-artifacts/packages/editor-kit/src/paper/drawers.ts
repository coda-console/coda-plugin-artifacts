// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 写成源码的图，画出来是什么样的一份。谁会画列在 index.ts 的 DRAWERS。
/** 图上的一格，和它在这一段源码里的那几个字。 */
export interface Cell {
  element: Element;
  /** 标题不在 `element` 里面的（分组的标题挪到了线上面）。 */
  label?: Element;
  from: number;
  to: number;
  /** 圈着别的格子的。 */
  group: boolean;
}
export interface Figure {
  element: SVGSVGElement;
  cells: readonly Cell[];
  /** 放进页面以后叫：放不下就缩，缩到图里最小的字是 `least` 像素为止。变宽变窄时再叫一次，不重画。 */
  fit(room: number, least: number): void;
}
/** 画不出来：`line` 是这一段里第几行，说不清是 null。 */
export interface Trouble {
  line: number | null;
  words: string;
}
export interface Drawer {
  load(): Promise<unknown>;
  draw(code: string, dark: boolean): Promise<Figure | Trouble>;
}
