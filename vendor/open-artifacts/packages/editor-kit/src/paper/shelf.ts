// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画好了、现在没放在页面上的图：换一换看法、改别处的字、卡片移开又回来都不用重画。整页共用一架。
 * 同一段源码放在两处的各画各的：图里的编号在一棵树里不能重。
 */
import type { Figure } from './drawers.ts';

export interface Shown {
  figure: Figure;
  key: string;
  /** 横着滚到哪；还没露出来过是 null。 */
  left: number | null;
  /** 大约占多少字。 */
  size: number;
}
const KEEP = { figures: 40, letters: 4 * 1024 * 1024 };
/** 先放进来的在前。 */
const shelf: Shown[] = [];

export const keyOf = (lang: string, code: string, dark: boolean): string => `${lang}\n${dark}\n${code}`;
export const shown = (figure: Figure, key: string): Shown => ({ figure, key, left: null, size: key.length + figure.element.innerHTML.length });
export function put(one: Shown): void {
  shelf.push(one);
  let sum = shelf.reduce((all, { size }) => all + size, 0);
  while (shelf.length > KEEP.figures || sum > KEEP.letters) sum -= shelf.shift()!.size;
}
export function take(key: string): Shown | null {
  const at = shelf.findLastIndex((one) => one.key === key);
  return at < 0 ? null : shelf.splice(at, 1)[0]!;
}
