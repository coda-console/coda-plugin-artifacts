// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 预览里看效果：效果渲染出来的内容和现在的样子逐块比出改过、多了的块（清单按条比）；块里按宿主给的源码位置只标改了的字，
 * 删掉的字、整行照编辑里的样子画记号和占位。对不上字的块（表格、代码块、原样的 HTML）整块上底色。比的是渲染结果，不碰净化的白名单。
 */
import type { Block } from '@openartifactsai/editor-kit/paper';
import type { EffectMarks, TextRange, TextTools } from '@openartifactsai/runtime';
import { EFFECT } from './choices.ts';
import { wordsIn, type Words } from './preview.ts';

const MAX_PAIRS = 250_000;
const LISTS = new Set(['UL', 'OL']);

const keyOf = (node: Element): string => node.outerHTML;

/** 两串键里不动的那些：[[旧下标, 新下标]]（最长公共子序列；两头相同的先拿掉）。 */
function kept(a: readonly string[], b: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) out.push([head, head++]);
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const [n, m] = [a.length - head - tail, b.length - head - tail];
  if (n > 0 && m > 0 && n * m <= MAX_PAIRS) {
    const best = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) best[i]![j] = a[head + i] === b[head + j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[head + i] === b[head + j]) out.push([head + i++, head + j++]);
      else if (best[i + 1]![j]! >= best[i]![j + 1]!) i += 1;
      else j += 1;
    }
  }
  for (let k = tail; k > 0; k -= 1) out.push([a.length - k, b.length - k]);
  return out;
}

function compare(parent: Element | DocumentFragment, old: Element[], now: Element[], deleted: 'gap' | 'struck'): void {
  const pairs = [...kept(old.map(keyOf), now.map(keyOf)), [old.length, now.length] as [number, number]];
  let i = 0;
  let j = 0;
  for (const [pi, pj] of pairs) {
    const gone = old.slice(i, pi);
    const come = now.slice(j, pj);
    const after = now[pj] ?? null;
    // 同一种清单对同一种清单：往里按条比。
    if (gone.length === 1 && come.length === 1 && gone[0]!.tagName === come[0]!.tagName && LISTS.has(come[0]!.tagName)) {
      compare(come[0]!, [...gone[0]!.children], [...come[0]!.children], deleted);
    } else {
      for (const node of come) node.classList.add('md-new');
      if (deleted === 'struck') {
        for (const node of gone) {
          node.classList.add('md-struck');
          parent.insertBefore(node, come[0] ?? after);
        }
      }
    }
    i = pi + 1;
    j = pj + 1;
  }
}

/** 借块里画出来的第几个字到第几个字，套一层记号。 */
interface Wrap {
  from: number;
  to: number;
  name: string;
}

const graphemes = new Intl.Segmenter();

/** 从后往前包：前面那些位置不受影响。 */
function wrap({ nodes }: Words, wraps: Wrap[]): void {
  let limit = Infinity;
  for (const { from, to, name } of wraps.sort((a, b) => b.from - a.from)) {
    const end = Math.min(to, limit);
    for (let n = nodes.length - 1; n >= 0; n -= 1) {
      const { node, at } = nodes[n]!;
      const [start, stop] = [Math.max(0, from - at), Math.min(node.length, end - at)];
      if (stop <= start) continue;
      const middle = start > 0 ? node.splitText(start) : node;
      if (stop - start < middle.length) middle.splitText(stop - start);
      if (middle.data.trim() === '') continue;
      const span = document.createElement('span');
      span.className = name;
      middle.replaceWith(span);
      span.append(middle);
    }
    limit = from;
  }
}

/** 一行占位写什么：没画出来的那几行的开头、一共几行。 */
export type Say = (title: string, lines: number) => string;

/** 整块标的：表格、代码块里按字标会对不齐，也看不出哪一格。 */
const WHOLE = 'table, pre, .md-figure';
const isWhole = (element: Element): boolean => Boolean(element.closest(WHOLE) ?? element.querySelector(WHOLE));

/**
 * 在 `root` 里画记号。`blocks`：里面每一块在 `text` 里的哪一段（按文档里的先后）。`say`：占位上写什么。
 */
function detail(root: DocumentFragment, blocks: readonly Block[], text: string, { added, gaps, cuts, gone }: EffectMarks, tools: TextTools | null, say: Say = EFFECT.gone): void {
  /** 这个位置的字画在哪一块：最里面的那块。 */
  const holding = (at: number): Block | undefined => blocks.findLast((block) => block.from <= at && at < block.to);
  const known = new Map<Block, Words>();
  const wordsOf = (block: Block): Words => {
    let words = known.get(block);
    if (!words) known.set(block, (words = wordsIn(block.element, text.slice(block.from, block.to), tools?.hunks.bind(tools))));
    return words;
  };
  const wraps = new Map<Block, Wrap[]>();
  const put = (block: Block, one: Wrap): void => void (wraps.get(block) ?? wraps.set(block, []).get(block)!).push(one);
  /** 源码里这一段画在那一块的哪几个字；对不上回答 `null`。 */
  const shown = (block: Block, from: number, to: number): { from: number; to: number } | null => {
    const found = tools?.follow({ from: from - block.from, to: Math.min(to, block.to) - block.from }, wordsOf(block).out);
    return found && found.to > found.from ? found : null;
  };

  // 整块标着的，能按字对上的换成只标那几个字。
  for (const node of root.querySelectorAll('.md-new')) {
    if (isWhole(node)) continue;
    const inside = blocks.filter((block) => node === block.element || node.contains(block.element));
    if (inside.length === 0) continue;
    const [from, to] = [Math.min(...inside.map((block) => block.from)), Math.max(...inside.map((block) => block.to))];
    const ranges = added.filter(([start, end]) => start < to && end > from);
    const found = ranges.map(([start, end]) => {
      const block = holding(Math.max(start, from));
      const there = block && shown(block, Math.max(start, block.from), end);
      return block && there ? { block, ...there } : null;
    });
    if (found.includes(null)) continue;
    // 什么记号都落不到这一块上（只是编号变了之类）：整块留着。
    const removed = [...cuts, ...gaps, ...gone.map((one) => one.at)].some((at) => at >= from && at <= to);
    if (ranges.length === 0 && !removed) continue;
    node.classList.remove('md-new');
    for (const one of found) put(one!.block, { from: one!.from, to: one!.to, name: 'md-new' });
  }

  for (const at of cuts) {
    const block = holding(at) ?? holding(at - 1);
    if (!block || isWhole(block.element)) continue;
    const after = at < block.to ? [...graphemes.segment(text.slice(at, block.to))][0]?.segment : undefined;
    const before = [...graphemes.segment(text.slice(block.from, at))].at(-1)?.segment;
    const next = after ? shown(block, at, at + after.length) : null;
    const last = !next && before ? shown(block, at - before.length, at) : null;
    if (next) put(block, { ...next, name: 'md-cut' });
    else if (last) put(block, { ...last, name: 'md-cut-after' });
    else block.element.classList.add('md-gap');
  }
  for (const [block, list] of wraps) wrap(wordsOf(block), list);

  /** 接缝 `at` 下面的那一块：在表格、代码块里面的算那一整块的上边。 */
  const below = (at: number): Element | null => {
    const inside = blocks.find((block) => block.from < at && at < block.to && block.element.matches(WHOLE));
    const block = inside ?? blocks.find((one) => one.from >= at);
    if (!block) return null;
    const whole = block.element.closest(WHOLE);
    if (whole) return whole.closest('.md-table') ?? whole;
    return block.element.closest('li') ?? block.element;
  };
  for (const { at, title, lines } of gone) {
    const next = below(at);
    const row = document.createElement(next?.tagName === 'LI' ? 'li' : 'div');
    row.className = 'md-gone';
    row.textContent = say(title, lines);
    if (next) next.before(row);
    else root.append(row);
  }
  for (const at of gaps) {
    const next = below(at);
    if (next) next.classList.add('md-gap');
    else root.lastElementChild?.classList.add('md-gap-end');
  }
}

/** 把效果画进 `body`：`current` 是现在的样子，`effect`、`text` 是效果画出来的和它的原文。 */
export function markPreview(body: HTMLElement, current: DocumentFragment, effect: { fragment: DocumentFragment; blocks: readonly Block[] }, text: string, marks: EffectMarks, tools: TextTools | null, deleted: 'gap' | 'struck'): void {
  compare(effect.fragment, [...current.children], [...effect.fragment.children], deleted);
  if (deleted === 'gap') detail(effect.fragment, effect.blocks, text, marks, tools);
  body.replaceChildren(effect.fragment);
}

/** 旧的一版画成预览（还没放进页面）以后，标出和现在不一样的那几段（`places`，源码里的位置）；能对上字的只标那几个字。 */
export function markDiffering({ fragment, blocks }: { fragment: DocumentFragment; blocks: readonly Block[] }, text: string, places: readonly TextRange[], marks: EffectMarks, tools: TextTools | null, say: Say): void {
  for (const { from, to } of places) {
    const inside = blocks.filter((block) => block.from < to && block.to > from);
    // 最里面的那几块；表格、代码块标整块。
    for (const { element } of inside) if (!inside.some((other) => other.element !== element && element.contains(other.element))) (element.closest(WHOLE) ?? element).classList.add('md-new');
  }
  detail(fragment, blocks, text, marks, tools, say);
}
