// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The words of an editing surface, counted as a part counts them: one line per
 * surface line, no list markers, no invisible joiners — and the way back from
 * a count to a place in the DOM. (The surface draws `->` as typed; the caller
 * lines it up with the part's `→`.)
 */

/** Characters drawn but not counted. */
const UNSEEN = /[\u200b\u200c]/g;
const counted = (data: string): string => data.replace(UNSEEN, '').replace(/\u00a0/g, ' ');

export interface SurfaceWords {
  text: string;
  /** Where a DOM position (a selection's end) is in {@link text}. */
  at(node: Node, offset: number): number;
  /** The DOM range of a stretch of {@link text}. */
  range(from: number, to: number): Range;
}

export function surfaceWords(root: HTMLElement): SurfaceWords {
  const spots: { node: Text; start: number; length: number }[] = [];
  let text = '';
  let lines = 0;
  // Whether the current line has been opened (a block opens one; its `<br>` or text must not open another).
  let open = false;
  const begin = (): void => {
    if (lines > 0) text += '\n';
    lines += 1;
    open = true;
  };
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!open) begin();
      const words = counted((node as Text).data);
      spots.push({ node: node as Text, start: text.length, length: words.length });
      text += words;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.tagName;
    if (tag === 'BR') {
      if (!open) begin();
      // A `<br>` with more words after it breaks the line (a nested list opens its own).
      if (element.nextSibling !== null && !/^(UL|OL)$/.test(element.nextSibling.nodeName)) begin();
      return;
    }
    const list = tag === 'UL' || tag === 'OL';
    const block = list || tag === 'DIV' || tag === 'P' || tag === 'LI';
    if (block) open = false;
    // A block that only holds blocks has no line of its own.
    if (block && !list && ![...element.children].some((child) => /^(DIV|P|UL|OL)$/.test(child.tagName))) begin();
    element.childNodes.forEach(walk);
    if (block) open = false;
  };
  root.childNodes.forEach(walk);

  const at = (node: Node, offset: number): number => {
    const hit = spots.find((spot) => spot.node === node);
    if (hit) return hit.start + counted(hit.node.data.slice(0, offset)).length;
    const probe = root.ownerDocument.createRange();
    probe.setStart(node, offset);
    const next = spots.find((spot) => probe.comparePoint(spot.node, 0) >= 0);
    return next ? next.start : text.length;
  };
  /** The DOM position of a count; `end`: stay on the text it ends rather than move to the next. */
  const point = (count: number, end: boolean): [Node, number] => {
    const spot = spots.find((one) => count < one.start + one.length || (end && count === one.start + one.length)) ?? spots.at(-1);
    if (!spot) return [root, 0];
    const { data } = spot.node;
    let raw = 0;
    for (let seen = 0; seen < count - spot.start && raw < data.length; raw += 1) if (!/[\u200b\u200c]/.test(data[raw]!)) seen += 1;
    return [spot.node, raw];
  };
  return {
    text,
    at,
    range(from, to) {
      const range = root.ownerDocument.createRange();
      range.setStart(...point(from, false));
      range.setEnd(...point(to, true));
      return range;
    },
  };
}
