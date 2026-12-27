// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板要问网页的：几条选择器现在选中了哪几样。问到才送进框里（inside-talk.ts 的 `add`）。
 * 问哪几条由外面照源码算（`plugin/lib/html/touched.mjs`），这里只答编号。
 */
import type { TuneAsk } from './inside-talk.ts';
import { attr, boxOf, matches, outer, root, visible, within } from './inside-dom.ts';

/** 最多答这么多样：再多外面也只说「动了很多处」。 */
const MOST = 2000;

/** 自己的编号；脚本画出来的没有，算在外面最近的有编号的那一样上。 */
function numberOf(el: Element): number {
  for (let at: Element | null = el; at; at = outer(at)) {
    const n = attr(at, 'data-coda-n');
    if (n !== null && /^\d+$/.test(n)) return Number(n);
  }
  return -1;
}
const isIn = (el: Element, by: string[]): boolean => {
  for (let at: Element | null = el; at; at = outer(at)) if (by.some((one) => matches(at!, one))) return true;
  return false;
};
const seen = (el: Element): boolean => {
  const { width, height } = boxOf(el);
  return width > 0 && height > 0 && visible(el);
};

function picked({ picks }: TuneAsk): number[] {
  const found = new Set<number>();
  const html = root(document)!;
  for (const { s, m = [], in: by } of picks) {
    if (!m.every((one) => matchMedia(one).matches)) continue;
    try {
      for (const el of [...(matches(html, s) ? [html] : []), ...within(html, s)]) {
        if (found.size >= MOST) break;
        if ((!by || isIn(el, by)) && seen(el)) found.add(numberOf(el));
      }
    } catch { /* 浏览器不认得的选择器，这条规则本来就不生效 */ }
  }
  found.delete(-1);
  return [...found].sort((a, b) => a - b);
}

export function tune(ask: TuneAsk): number[][] {
  return [picked(ask)];
}
