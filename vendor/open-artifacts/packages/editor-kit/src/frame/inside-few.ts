// 已修改（Coda Artifacts）：新增文件。描到里面的几个字：用到才送进框里的一段。见 vendor/open-artifacts/CHANGES.md。
/**
 * 说的是一样东西里的几个字（`Target.few`）时，圈画在这几个字上，不画在它整个上。手的脚本每份网页都带、大小有上限，这一段单独送
 * （`inside.ts` 的 `add`）；没送到、网页不许跑、字找不到了，就描它整个。
 */
import { create, dataOf, firstChild, insertBefore, isElement, isText, matches, nextSibling } from './inside-dom.ts';
import type { Rect } from './inside-talk.ts';

/** 里面不算空白的第 `at` 个字起、正好是 `words` 的那一段，一个文字节点一截（整段量的话，里面的标签自己也占一份，同一行会多出几个框）；数得对不上时（脚本加了字），只有一处的也算。脚本、样式里的不算。 */
function rangesOf(el: Element, [at, words]: [number, string]): Range[] {
  let all = '';
  const from: [Text, number][] = [];
  const walk = (first: Node | null): void => {
    for (let node = first; node; node = nextSibling(node)) {
      if (isText(node)) {
        const data = dataOf(node);
        for (let i = 0; i < data.length; i += 1) {
          if (!/\S/.test(data[i]!)) continue;
          all += data[i];
          from.push([node, i]);
        }
      } else if (isElement(node) && !matches(node, 'script,style,noscript')) walk(firstChild(node));
    }
  };
  walk(firstChild(el));
  const first = all.startsWith(words, at) ? at : all.indexOf(words);
  if (words === '' || first < 0 || (first !== at && first !== all.lastIndexOf(words))) return [];
  const ranges: Range[] = [];
  let last: Text | null = null;
  for (const [node, i] of from.slice(first, first + words.length)) {
    if (node !== last) {
      ranges.push(document.createRange());
      ranges.at(-1)!.setStart(node, i);
    }
    ranges.at(-1)!.setEnd(node, i + 1);
    last = node;
  }
  return ranges;
}

const join = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
/** 占的几行，裁到看得见的那一块里：同一行的几截（有加粗的、链接）并成一个。 */
function rowsOf(ranges: Range[], seen: Rect): Rect[] {
  const rows: Rect[] = [];
  for (const { x, y, right, bottom } of ranges.flatMap((one) => [...one.getClientRects()])) {
    const [left, top] = [Math.max(x, seen.x), Math.max(y, seen.y)];
    const one = { x: left, y: top, width: Math.min(right, seen.x + seen.width) - left, height: Math.min(bottom, seen.y + seen.height) - top };
    if (one.width <= 0 || one.height <= 0) continue;
    const last = rows.at(-1);
    if (last && one.y < last.y + last.height / 2 && last.y < one.y + one.height / 2) rows[rows.length - 1] = join(last, one);
    else rows.push(one);
  }
  return rows;
}

/**
 * 收那样东西和是哪几个字，回答每一帧怎么量：`(它看得见的那一块, 画它的那个圈)` → 这几个字一共占多大一块，看不见了是 null。
 * 圈里一行一个 `<i>`，按几成摆，圈多大它们跟着多大；`.few` 的圈自己不描边。认不出这几个字的，照整样描；
 * 送进来时网页可能已经改写过浏览器的方法，叫不动也照整样描：在这里出错会让手整个停下。
 */
export function few(el: Element, what: [number, string]): (seen: Rect, node: HTMLElement | null) => Rect | null {
  let ranges: Range[] = [];
  let drawn: string | null = null;
  const lines = (node: HTMLElement | null, looks: string[]): void => {
    if (!node || drawn === looks.join()) return;
    drawn = looks.join();
    node.classList.toggle('few', looks.length > 0);
    node.textContent = '';
    for (const look of looks) {
      const line = create('i');
      line.style.cssText = look;
      insertBefore(node, line, null);
    }
  };
  try {
    ranges = rangesOf(el, what);
  } catch { /* 照整样描 */ }
  return (seen, node) => {
    try {
      if (ranges.length > 0) {
        const rows = rowsOf(ranges, seen);
        if (rows.length === 0) return null;
        const all = rows.reduce(join);
        const of = (value: number, size: number): string => `${(value / size) * 100}%`;
        lines(node, rows.map((row) => `position:absolute;box-sizing:border-box;left:${of(row.x - all.x, all.width)};top:${of(row.y - all.y, all.height)};width:${of(row.width, all.width)};height:${of(row.height, all.height)}`));
        return all;
      }
    } catch {
      ranges = [];
    }
    lines(node, []);
    return seen;
  };
}
