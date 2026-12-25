// 已修改（Coda Artifacts）：新增文件。画面上的一样东西怎么说清楚是哪一样（编号、字、路），又怎么凭这个找回来。见 vendor/open-artifacts/CHANGES.md。
/**
 * 编号（`data-coda-n`）不是到处都有，也不是只有一份：脚本画的没有，模板抄出来的一个编号好几份。所以还要靠它自己的字和路。
 *
 * 找回来时宁可说找不到，也不挂到长得一样的另一个上：
 * - 源文字里写着、画面上只有一份的，编号就是它，字改了也是它。
 * - 别的要字对得上。指的时候就有好几个一样的（每行一个「删除」），还要外面那一行的字对得上。
 * - 字里的数字变了（计数、时间），只在路没变、同一层的个数没变、别处没有像它的时候才认。
 */
import type { Described, Step, Target } from './inside-talk.ts';
import { attr, childCount, contains, dataOf, find, firstChild, isElement, isText, localName, nextSibling, outer, previousSibling, root, shadowOf, textContent, visible, within } from './inside-dom.ts';

const STAMP = 'data-coda-n';
const WORDS = 120;
/** 找一段字最多看这么多个节点：空荡荡的大容器不必看到底。 */
const NODES = 3000;
/** 看不见的字。 */
const SILENT = new Set(['script', 'style', 'template', 'noscript', 'title', 'desc', 'defs', 'textarea', 'select']);
/** 这几样夹在字中间，前后不隔开。 */
const PHRASE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'tspan', 'u', 'var', 'wbr']);

/** 说清楚是哪一样的那几项。 */
export type Named = Target & Pick<Described, 'words' | 'tag' | 'drawn'>;

export const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** 编号；没有、或不是我们加的那种是 -1。 */
export function stampOf(el: Element): number {
  const text = attr(el, STAMP);
  return text !== null && /^\d{1,7}$/.test(text) ? Number(text) : -1;
}

/** 看得见的字，最多 `most` 个。 */
export function visibleWords(el: Element, most = WORDS): string {
  let text = '';
  let left = NODES;
  const walk = (node: Node): boolean => {
    for (let kid = firstChild(node); kid; kid = nextSibling(kid)) {
      if ((left -= 1) < 0 || text.length > most * 2) return false;
      if (isText(kid)) text += dataOf(kid);
      else if (isElement(kid)) {
        const tag = localName(kid);
        if (SILENT.has(tag) || !visible(kid)) continue;
        const apart = PHRASE.has(tag) ? '' : ' ';
        text += apart;
        const more = walk(shadowOf(kid) ?? kid);
        text += apart;
        if (!more) return false;
      }
      if (text.length > most) text = text.replace(/\s+/g, ' ');
    }
    return true;
  };
  walk(shadowOf(el) ?? el);
  return flat(text).slice(0, most);
}

/** 人怎么叫它：看得见的字；图用替代文字，输入框用提示文字，都没有就用写给读屏的名字。 */
export function wordsOf(el: Element): string {
  const tag = localName(el);
  const own = (...names: string[]): string => {
    for (const name of names) {
      const text = flat(attr(el, name) ?? '');
      if (text) return text.slice(0, WORDS);
    }
    return '';
  };
  if (tag === 'img') return own('alt', 'aria-label', 'title');
  if (tag === 'input') return /^(?:button|submit|reset)$/i.test(attr(el, 'type') ?? '') ? own('value', 'aria-label', 'title') : own('placeholder', 'aria-label', 'title');
  if (tag === 'textarea' || tag === 'select') return own('placeholder', 'aria-label', 'title');
  const named = own('aria-label', 'title');
  if (tag === 'svg' && named) return named;
  const text = visibleWords(el);
  if (text || named || childCount(el) === 0) return text || named;
  const inner = find(el, 'img[alt],[aria-label],svg>title');
  return inner ? flat(attr(inner, 'alt') ?? attr(inner, 'aria-label') ?? textContent(inner) ?? '').slice(0, WORDS) : '';
}

/** 在同一层同样标签里排第几、一共几个。 */
function stepOf(el: Element): Step {
  const tag = localName(el);
  let [at, of] = [0, 1];
  for (let kid = previousSibling(el); kid; kid = previousSibling(kid)) if (isElement(kid) && localName(kid) === tag) at += 1;
  for (let kid = nextSibling(el); kid; kid = nextSibling(kid)) if (isElement(kid) && localName(kid) === tag) of += 1;
  return [tag, at, at + of];
}

/** 照着路往下走；`same` 是每一层的个数都和原来一样。 */
function follow(from: Element, trail: Step[]): { el: Element | null; same: boolean } {
  let at: Element | ShadowRoot | null = from;
  let same = true;
  for (const [tag, index, of] of trail) {
    if (tag === '#') {
      at = isElement(at) ? shadowOf(at) : null;
      if (!at) break;
      continue;
    }
    let [found, count]: [Element | null, number] = [null, 0];
    for (let kid = firstChild(at); kid; kid = nextSibling(kid)) {
      if (!isElement(kid) || localName(kid) !== tag) continue;
      if (count === index) found = kid;
      count += 1;
    }
    same &&= count === of;
    at = found;
    if (!at) break;
  }
  return { el: at && isElement(at) ? at : null, same };
}

const above = (el: Element, up: number): Element | null => {
  let at: Element | null = el;
  for (let i = 0; i < up && at; i += 1) at = outer(at);
  return at;
};

/** 数字不算，别的都一样；没有数字的不算。 */
const close = (a: string, b: string): boolean => /\d/.test(a) && a.replace(/[\d.,]+/g, '0') === b.replace(/[\d.,]+/g, '0');

/** 画面上带编号的，按编号收着；改了结构就作废，用到时再数。 */
export function createFinder(onShadow: (shadow: ShadowRoot) => void) {
  let index: Map<number, Element[]> | null = null;

  function scan(): Map<number, Element[]> {
    const map = new Map<number, Element[]>();
    const read = (el: Element): void => {
      const n = stampOf(el);
      if (n >= 0) {
        const list = map.get(n);
        if (list) list.push(el);
        else map.set(n, [el]);
      }
      const shadow = shadowOf(el);
      if (!shadow) return;
      onShadow(shadow);
      for (const each of within(shadow, '*')) read(each);
    };
    const top = root(document);
    if (top) {
      read(top);
      for (const el of within(top, '*')) read(el);
    }
    return map;
  }

  const bases = (n: number): Element[] => (n < 0 ? [root(document)!] : ((index ??= scan()).get(n) ?? []));

  /** 同一个编号底下，标签、字都一样的（含它自己）。先比便宜的：下一层的个数、里面全部的字。 */
  function alike(el: Element, n: number, drawn: boolean): Element[] {
    const [tag, kids, text] = [localName(el), childCount(el), textContent(el)];
    const words = wordsOf(el);
    return pool(n, tag, drawn).filter((one) => one === el || (childCount(one) === kids && textContent(one) === text && wordsOf(one) === words));
  }
  function pool(n: number, tag: string, drawn: boolean): Element[] {
    const from = bases(n);
    if (!drawn) return from;
    const seen = new Set<Element>();
    const list: Element[] = [];
    const add = (inside: Element | ShadowRoot): void => {
      for (const el of within(inside, tag)) if (localName(el) === tag && stampOf(el) < 0 && !seen.has(el)) {
        seen.add(el);
        list.push(el);
      }
    };
    for (const base of from) {
      add(base);
      const own = shadowOf(base);
      if (own) add(own);
    }
    return list;
  }

  /** 往外第几层开始，和那几个一样的都不一样了。 */
  function nearOf(el: Element, others: Element[]): [number, string] {
    for (let up = 1; up < 12; up += 1) {
      const mine = above(el, up);
      if (!mine || mine === root(document) || localName(mine) === 'body') break;
      const theirs = others.map((one) => above(one, up));
      if (theirs.some((one) => one === mine)) break;
      const words = wordsOf(mine);
      if (words && theirs.every((one) => !one || wordsOf(one) !== words)) return [up, words];
    }
    return [0, ''];
  }

  return {
    /** 画面上编号是 `n` 的，有几份给几份。 */
    copies: bases,

    /** 树上多了、少了东西。 */
    stale(): void {
      index = null;
    },

    describe(el: Element): Named {
      const trail: Step[] = [];
      let base = el;
      while (stampOf(base) < 0) {
        const up = outer(base);
        if (!up) break;
        if (shadowOf(up) && !contains(up, base)) trail.unshift(['#', 0, 1], stepOf(base));
        else trail.unshift(stepOf(base));
        base = up;
      }
      const n = stampOf(base);
      const drawn = base !== el;
      const same = bases(n);
      const words = wordsOf(el);
      const target: Target = { n, words };
      if (drawn) target.trail = trail;
      if (same.length > 1) target.copy = [Math.max(0, same.indexOf(base)), same.length];
      if (drawn || same.length > 1) {
        const others = alike(el, n, drawn).filter((one) => one !== el);
        if (others.length > 0 || words === '') target.near = nearOf(el, others);
      }
      return { ...target, words, tag: localName(base), drawn };
    },

    /** 找回来；说不准是 null。 */
    find({ n, words, trail, copy, near }: Target): Element | null {
      const from = bases(n);
      if (from.length === 0) return null;
      if (!trail && !copy) {
        if (from.length === 1) return from[0]!;
        const same = words === undefined ? [] : from.filter((one) => wordsOf(one) === words);
        return same.length === 1 ? same[0]! : (same.length > 1 ? same : from).find(visible) ?? null;
      }
      const base = from[copy ? copy[0] : 0];
      const { el, same } = base ? follow(base, trail ?? []) : { el: null, same: false };
      const steady = same && from.length === (copy ? copy[1] : 1); // 路上每一层的个数都没变
      const tag = trail?.at(-1)?.[0] ?? (el ? localName(el) : '');
      if (words === undefined) return steady ? el : null;
      const nearby = (one: Element): boolean => {
        const around = near && near[0] > 0 ? above(one, near[0]) : null;
        return around !== null && wordsOf(around) === near![1];
      };
      if (el && wordsOf(el) === words) {
        if (near ? near[0] > 0 && nearby(el) : steady) return el;
        if (near && near[0] === 0) return steady ? el : null;
      }
      const list = pool(n, tag, trail !== undefined);
      const exact = list.filter((one) => wordsOf(one) === words);
      if (exact.length > 0) {
        const left = near ? exact.filter(nearby) : exact;
        return left.length === 1 ? left[0]! : null;
      }
      return el && steady && close(wordsOf(el), words) && list.filter((one) => close(wordsOf(one), words)).length === 1 ? el : null;
    },
  };
}
