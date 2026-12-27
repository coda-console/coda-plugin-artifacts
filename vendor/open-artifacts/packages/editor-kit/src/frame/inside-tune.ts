// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板要问网页的，问到才送进框里（inside-talk.ts 的 `add`），只答编号：
 * - 几条选择器现在选中了哪几样；问哪几条由外面照源码算（`plugin/lib/html/touched.mjs`）。
 * - 这会儿页面是不是比画面宽了、哪几样的字被切掉了。哪些是本来就有的由外面比（`html-editor/src/panel.ts`）。
 */
import type { TuneAsk } from './inside-talk.ts';
import { attr, boxOf, matches, outer, root, styleOf, visible, within, wordsBox } from './inside-dom.ts';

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

function picked(picks: Extract<TuneAsk, { picks: unknown }>['picks']): number[] {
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

/** 毛病最多说这么几处，太大的页面只看前面这么多样。 */
const FLAWS = 20;
const LOOKED = 5000;
/** 差这么几个像素看不出来：小数、边框、字的下沿。 */
const SLACK = 3;
const CLIPS = /hidden|clip/;

function flaws(): number[][] {
  const html = root(document)!;
  const all = within(html, 'body *').slice(0, LOOKED);
  const { body } = document;
  const page = document.scrollingElement ?? html;
  const { clientWidth: view, scrollLeft: rolled } = page;
  // 页面自己裁掉的横着滑不动，不算宽了。
  const over = [html, body].some((el) => el && CLIPS.test(styleOf(el).overflowX)) ? 0 : page.scrollWidth - view;
  const wide: number[] = [];
  if (over > 1) {
    const sticks = (el: Element | null): boolean => el !== null && el !== html && el !== body && boxOf(el).right + rolled > view + 1;
    /** 自己滚、自己裁的里面伸出去不要紧。 */
    const kept = (el: Element): boolean => {
      for (let at = outer(el); at && at !== body && at !== html; at = outer(at)) if (styleOf(at).overflowX !== 'visible') return true;
      return false;
    };
    for (const el of all) {
      if (wide.length >= FLAWS) break;
      if (sticks(el) && !sticks(outer(el)) && seen(el) && !kept(el)) wide.push(numberOf(el));
    }
  }
  const cut: number[] = [];
  for (const el of all) {
    const { overflowX, overflowY } = styleOf(el);
    const [x, y] = [CLIPS.test(overflowX), CLIPS.test(overflowY)];
    if (!x && !y) continue;
    const box = boxOf(el);
    // 一两个像素的是给读屏软件的字，本来就不给看。
    if (box.width < 8 || box.height < 8 || !visible(el)) continue;
    const words = wordsBox(el);
    if (words.width > 0 && ((x && (words.right > box.right + SLACK || words.left < box.left - SLACK)) || (y && (words.bottom > box.bottom + SLACK || words.top < box.top - SLACK)))) cut.push(numberOf(el));
  }
  const own = (list: number[]): number[] => [...new Set(list)].filter((n) => n >= 0);
  return [[view, over], own(wide), own(cut)];
}

export function tune(ask: TuneAsk): number[][] {
  return 'flaws' in ask ? flaws() : [picked(ask.picks)];
}
