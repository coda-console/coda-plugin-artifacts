// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 标题、粗体、列表、链接：光标或选中的那段现在是什么样，点了改哪几个字。只看正文和语法树，不碰页面，单测直接测。
 *
 * 规矩：
 * - 标题、列表按行：选到哪几行就改哪几行，空行跳过；代码块、表格、HTML、开头的信息里不改，全在里面的说明为什么不能用。
 *   引用的 `>`、列表的记号都留着，标题写在它们后面。去掉记号以后会和上下行连成一段、变成别的东西的，补一个空行或加一个反斜杠。
 * - 粗体按看得见的字：每行（表格里每格）各加各的，选中的已经全是粗的就去掉，只去掉一部分时两边的还是粗的。`**` 紧挨着标点、另一边又是字
 *   时认不出来，标点让到外面（`“**你好**”世界`）。没选字时放一对记号，光标停在中间；已经在粗体里就整段去掉。
 * - 链接只在一行（一格）里：选了字就用它，没选就把网址写进去、选中，接着打字就是给它起名。
 */
import type { Line, Text } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef, Tree } from '@lezer/common';

/** 正文、它的语法树、光标或选中的那段。 */
export interface Spot { doc: Text; tree: Tree; from: number; to: number }
export interface Change { from: number; to?: number; insert?: string }
/** 要改的几处（按先后，不重叠），和改完以后选中哪里；没给选区的按改动挪。 */
export interface Edit { changes: Change[]; selection?: { anchor: number; head: number } }
export interface Span { from: number; to: number }
export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** 选到的几行都在这些地方时，为什么不能用。 */
const NO = { code: '代码块里不能用', table: '表格里不能用', html: '网页标记里不能用', meta: '文档开头的信息里不能用', task: '待办里不能用', rule: '这一行不能用' } as const;
/** 点了也做不了的原因。 */
export const WHY = { inline: '代码、网址里不能用', lines: '只能选一行里的字', bold: '这几个字加不了粗体', link: '这里加不了链接', url: '先填网址' } as const;

const BLANK = /^\s*$/;
const names = (node: SyntaxNode | null, test: RegExp): SyntaxNode | null => {
  for (let at = node; at; at = at.parent) if (test.test(at.name)) return at;
  return null;
};
const child = (node: SyntaxNode, name: string): SyntaxNode[] => node.getChildren(name);

/* ---- 一行一行地看 ---- */

interface Heading { level: Level; node: SyntaxNode; setext: boolean }
interface Row {
  line: Line;
  /** 引用、列表的记号后面，字从哪开始。 */
  lead: number;
  /** 照这一行的引用补一个空行时，行里写什么。 */
  quote: string;
  /** 这一行自己带列表的记号。 */
  marked: boolean;
  /** 它是哪个列表项的头一段；一项里接在后面的第二段、引用里的都不算。 */
  item: SyntaxNode | null;
  heading: Heading | null;
  /** 少写了缩进、`>` 也还算在上面那一项（引用）里的一行：该写成怎样的开头。它自成一块以后就不算了，得补上。 */
  lazy: string | null;
  blank: boolean;
  no: { heading: string | null; list: string | null; inline: string | null };
}

/** 开头用 `---` 围起来的信息到第几行为止；没有是 0。和预览认的一样。 */
function metaLines(doc: Text): number {
  if (doc.line(1).text !== '---') return 0;
  for (let n = 2; n <= doc.lines; n += 1) if (/^(?:---|\.\.\.)$/.test(doc.line(n).text)) return n;
  return 0;
}

function rowAt({ doc, tree }: Pick<Spot, 'doc' | 'tree'>, line: Line, meta: number): Row {
  const marks: { name: string; from: number; to: number }[] = [];
  tree.iterate({ from: line.from, to: line.to, enter: ({ name, from, to }) => void (/^(?:QuoteMark|ListMark|TaskMarker)$/.test(name) && from >= line.from && marks.push({ name, from, to })) });
  let [lead, quoted, marked, task] = [line.from, line.from, false, false];
  const skip = (): void => {
    while (lead < line.to && /\s/.test(line.text[lead - line.from]!)) lead += 1;
  };
  for (skip(); ; skip()) {
    const mark = marks.find((one) => one.from === lead);
    if (!mark) break;
    if (mark.name === 'QuoteMark') quoted = mark.to;
    else if (mark.name === 'ListMark') marked = true;
    else task = true;
    lead = mark.to;
  }
  const blank = BLANK.test(doc.sliceString(lead, line.to));
  const inner = tree.resolveInner(lead, blank ? -1 : 1);
  const heading = names(inner, /^(?:ATX|Setext)Heading[1-6]$/);
  const holder = marked || blank ? null : names(inner, /^(?:ListItem|Blockquote)$/);
  const wanted = holder ? opening(doc, holder) : '';
  const own = line.text.slice(0, lead - line.from);
  const lazy = own.length < wanted.length || own.split('>').length < wanted.split('>').length ? wanted : null;
  const block = names(inner, /^(?:FencedCode|CodeBlock|Table|HTMLBlock|CommentBlock|ProcessingInstructionBlock|LinkReference|HorizontalRule)$/);
  const inside = block && (!blank || (block.from < line.from && block.to > line.to)) ? block.name : '';
  const no = line.number <= meta ? NO.meta : /Code/.test(inside) ? NO.code : /HTML|Comment|Instruction/.test(inside) ? NO.html : /^(?:Link|Hor)/.test(inside) ? NO.rule : null;
  const table = inside === 'Table' ? NO.table : null;
  return {
    line,
    lead,
    quote: (lazy ?? line.text.slice(0, quoted - line.from)).replace(/[^>]/g, ' ').trimEnd(),
    marked,
    item: itemOf(marked && blank ? tree.resolveInner(lead, -1) : inner),
    heading: heading && no === null ? { level: Number(heading.name.at(-1)) as Level, node: heading, setext: heading.name.startsWith('S') } : null,
    lazy,
    blank,
    no: { heading: no ?? table ?? (task ? NO.task : null), list: no ?? table, inline: no },
  };
}

function itemOf(inner: SyntaxNode): SyntaxNode | null {
  const holder = names(inner, /^(?:ListItem|Blockquote)$/);
  if (holder?.name !== 'ListItem') return null;
  for (let first = holder.firstChild; first; first = first.nextSibling) if (first.name !== 'ListMark') return first.to >= inner.from || first.name === inner.name ? holder : null;
  return holder;
}

/** 这一项（引用）接着往下写，每行的开头该是什么。 */
function opening(doc: Text, holder: SyntaxNode): string {
  const line = doc.lineAt(holder.from);
  const mark = holder.name === 'ListItem' ? itemMark(doc, holder) : null;
  return mark ? line.text.slice(0, mark.column).replace(/[^>]/g, ' ') + ' '.repeat(mark.width) : `${line.text.slice(0, holder.from - line.from).replace(/[^>]/g, ' ')}> `;
}

/** 选到的几行：选到下一行行首的不算下一行。空行不算，除非只有这一行。 */
function rowsOf(spot: Spot): Row[] {
  const { doc, from, to } = spot;
  const first = doc.lineAt(from).number;
  const end = doc.lineAt(to);
  const last = to > from && end.from === to && end.number > first ? end.number - 1 : end.number;
  const meta = metaLines(doc);
  const rows = Array.from({ length: last - first + 1 }, (_, n) => rowAt(spot, doc.line(first + n), meta));
  const full = rows.filter((row) => !row.blank || row.marked);
  return full.length > 0 ? full : rows.slice(0, 1);
}

/** 下一行这样开头的，紧挨着一段字也自成一块。 */
const OPENS = /^\s{0,3}(?:#{1,6}(?:\s|$)|[-*+]\s+\S|1[.)]\s+\S|```|~~~|>)/;
const bare = (row: Row): string => row.line.text.slice(row.quote.length);

/**
 * 几行变成了普通的一段：和上下行之间要不要补空行。`turned`：同时变成一段的几行（行号）。补的都放在后一行的行首，行尾的光标不动。
 */
function apart(spot: Spot, rows: readonly Row[], turned: ReadonlySet<number>, last = (row: Row): number => row.line.number): Change[] {
  const { doc } = spot;
  const meta = metaLines(doc);
  const empty = (row: Row): boolean => row.blank && !row.marked;
  const at = new Map<number, string>();
  for (const row of rows) {
    const { line, quote } = row;
    if (line.number > 1) {
      const before = rowAt(spot, doc.line(line.number - 1), meta);
      const closed = before.no.inline === NO.code || before.no.inline === NO.rule || before.no.inline === NO.meta || (before.heading !== null && !turned.has(before.line.number));
      if (!empty(before) && !closed) at.set(line.from, quote);
    }
    const end = last(row);
    if (end < doc.lines && !turned.has(end + 1)) {
      const next = rowAt(spot, doc.line(end + 1), meta);
      if (!empty(next) && !OPENS.test(bare(next))) at.set(next.line.from, quote);
    }
  }
  return [...at].map(([from, prefix]) => ({ from, insert: `${prefix}\n` }));
}

/** 一段里有几行自成了一块，同一段里排在后面、少写了开头的几行就不再连着它：把开头补上。 */
function rest(spot: Spot, rows: readonly Row[]): Change[] {
  const { doc, tree } = spot;
  const meta = metaLines(doc);
  const done = new Set(rows.map(({ line }) => line.number));
  const changes: Change[] = [];
  for (const { line, lead } of rows) {
    const text = names(tree.resolveInner(lead, 1), /^Paragraph$/);
    if (!text) continue;
    for (let n = line.number + 1; n <= doc.lines && doc.line(n).from <= text.to; n += 1) {
      if (done.has(n)) continue;
      done.add(n);
      const row = rowAt(spot, doc.line(n), meta);
      if (row.lazy !== null) changes.push({ from: row.line.from, to: row.lead, insert: row.lazy });
    }
  }
  return changes;
}

/** 按先后排好；同一个位置上，补的空行在前。 */
const sorted = (changes: readonly Change[]): Change[] =>
  changes.filter(({ from, to = from, insert = '' }) => to > from || insert !== '').sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from));
/** 同一个位置上接连几处并成一处。 */
function joined(changes: readonly Change[]): Change[] {
  const out: Required<Change>[] = [];
  for (const { from, to = from, insert = '' } of sorted(changes)) {
    const last = out.at(-1);
    if (last && last.to === from) [last.to, last.insert] = [to, last.insert + insert];
    else out.push({ from, to, insert });
  }
  return out;
}

/** 一处改动以后，光标在哪：正好在写进字的地方，停在写进去的后面。 */
const mapped = (changes: readonly Change[], pos: number): number => {
  let shift = 0;
  for (const { from, to = from, insert = '' } of changes) {
    if (from > pos) break;
    if (to > pos) return from + shift + insert.length;
    shift += insert.length - (to - from);
  }
  return pos + shift;
};
const edited = (spot: Spot, changes: Change[]): Edit | null => {
  if (changes.length === 0) return null;
  const { from, to } = spot;
  const head = mapped(changes, from);
  return { changes, selection: { anchor: head, head: to === from ? head : Math.max(head, mapped(changes, to)) } };
};

/* ---- 标题 ---- */

/** 这几行是几级标题；0 是正文，不一样是 null。 */
const levelOf = (rows: readonly Row[]): Level | null => {
  const levels = new Set(rows.map(({ heading }) => heading?.level ?? 0));
  return levels.size === 1 ? [...levels][0]! : null;
};

/** 去掉 `#` 以后会变成列表、引用、横线的，加一个反斜杠；`1. 概述` 留着，看着还是一样。 */
const literal = (text: string): string => (/^(?:[-*+](?:\s|$)|>|#{1,6}(?:\s|$)|```|~~~|(?:[-*_]\s*){3,}$)/.test(text) ? '\\' : '');

export function setHeading(spot: Spot, level: 0 | 1 | 2 | 3): Edit | string | null {
  const rows = rowsOf(spot);
  const open = rows.filter(({ no }) => no.heading === null);
  if (open.length === 0) return rows[0]!.no.heading;
  const { doc } = spot;
  const changes: Change[] = [];
  const plain = new Map<number, Row>();
  const under = new Map<number, number>();
  const seen = new Set<number>();
  const mark = level === 0 ? '' : `${'#'.repeat(level)} `;
  for (const row of open) {
    const { heading, line, lead, lazy } = row;
    if (!heading) {
      if (level > 0) changes.push(lazy !== null ? { from: line.from, to: lead, insert: lazy + mark } : { from: lead, insert: `${line.from === lead || /\s/.test(line.text[lead - line.from - 1]!) ? '' : ' '}${mark}` });
      continue;
    }
    if (heading.level === level || seen.has(heading.node.from)) continue;
    seen.add(heading.node.from);
    const { node } = heading;
    const top = doc.lineAt(node.from);
    if (heading.setext) {
      // 底下画线的那种：画线去掉，几行并成一行（正文就还是几行）。
      const line = doc.lineAt(child(node, 'HeaderMark')[0]!.from);
      if (level > 0) for (let n = top.number + 1; n < line.number; n += 1) changes.push({ from: doc.line(n - 1).to, to: rowAt(spot, doc.line(n), 0).lead, insert: ' ' });
      changes.push({ from: node.from, insert: mark || literal(doc.sliceString(node.from, top.to)) }, { from: line.from - 1, to: line.to });
      if (level === 0) {
        plain.set(top.number, rowAt(spot, top, 0));
        for (let n = top.number; n <= line.number; n += 1) under.set(n, line.number);
      }
      continue;
    }
    const [opening, closing] = child(node, 'HeaderMark');
    let start = opening!.to;
    while (start < top.to && /\s/.test(doc.sliceString(start, start + 1))) start += 1;
    changes.push({ from: node.from, to: start, insert: mark || literal(doc.sliceString(start, top.to)) });
    if (closing) changes.push({ from: doc.sliceString(start, closing.from).trimEnd().length + start, to: top.to });
    if (level === 0) plain.set(top.number, row);
  }
  if (level > 0) changes.push(...rest(spot, open));
  const turned = new Set([...plain.keys(), ...under.keys()]);
  return edited(spot, joined([...changes, ...apart(spot, [...plain.values()], turned, (row) => under.get(row.line.number) ?? row.line.number)]));
}

/* ---- 列表 ---- */

/** 列表项：记号在第几列，连同后面的空白（和待办的方框）有多宽，字从哪开始。 */
function itemMark(doc: Text, item: SyntaxNode): { line: Line; column: number; width: number; end: number } {
  const [mark] = child(item, 'ListMark');
  const line = doc.lineAt(mark!.from);
  const gap = /^[ \t]*/.exec(doc.sliceString(mark!.to, line.to))![0].length;
  const box = /^\[[ xX]\](?:[ \t]+|$)/.exec(doc.sliceString(mark!.to + gap, line.to));
  const isTask = box !== null && item.getChild('Task') !== null;
  return { line, column: mark!.from - line.from, width: mark!.to - mark!.from + Math.max(1, Math.min(gap, 4)), end: mark!.to + gap + (isTask ? box[0].length : 0) };
}

export function toggleList(spot: Spot): Edit | string | null {
  const rows = rowsOf(spot);
  const open = rows.filter(({ no }) => no.list === null);
  if (open.length === 0) return rows[0]!.no.list;
  return edited(spot, joined(open.every(({ item }) => item !== null) ? unlisted(spot, open) : listed(spot, open)));
}

function unlisted(spot: Spot, rows: readonly Row[]): Change[] {
  const { doc } = spot;
  const items = new Map(rows.map(({ item }) => [item!.from, item!]));
  const changes: Change[] = [];
  const heads = new Map<number, Row>();
  const ends = new Map<number, number>();
  for (const item of items.values()) {
    const { line, column, width, end } = itemMark(doc, item);
    const last = doc.lineAt(item.to).number;
    changes.push({ from: line.from + column, to: end });
    if (end < line.to || last > line.number) heads.set(line.number, rowAt(spot, line, 0));
    ends.set(line.number, last);
    // 底下的几行跟着往左挪；少缩进的不动。
    for (let n = line.number + 1; n <= last; n += 1) {
      const { from, text } = doc.line(n);
      if (!/^[\s>]*$/.test(text.slice(0, column))) continue;
      let to = column;
      while (to < column + width && /[ \t]/.test(text[to] ?? '')) to += 1;
      changes.push({ from: from + column, to: from + to });
    }
  }
  // 后面紧跟着的还是它自己的几行（下一层的列表、接着的字）：只看整项完了以后的那一行。
  return [...changes, ...apart(spot, [...heads.values()], new Set(heads.keys()), (row) => ends.get(row.line.number)!)];
}

function listed(spot: Spot, rows: readonly Row[]): Change[] {
  const { doc } = spot;
  const meta = metaLines(doc);
  // 上面（下面）紧挨着的那一项用哪个记号，中间隔一个空行也算。
  const near = [-1, 1].flatMap((way) => {
    let n = (way < 0 ? rows[0]! : rows.at(-1)!).line.number + way;
    if (n > 1 && n < doc.lines && BLANK.test(doc.line(n).text)) n += way;
    if (n < 1 || n > doc.lines) return [];
    const { item } = rowAt(spot, doc.line(n), meta);
    return item ? [doc.sliceString(item.from, item.from + 1)] : [];
  });
  const mark = near.find((one) => /[-*+]/.test(one)) ?? '-';
  const changes: Change[] = [];
  const seen = new Set<number>();
  for (const { item, heading, line, lead, blank, quote, lazy } of rows) {
    if (item) continue;
    if (heading?.setext) {
      if (seen.has(heading.node.from)) continue;
      seen.add(heading.node.from);
      const [top, end] = [doc.lineAt(heading.node.from).number, doc.lineAt(heading.node.to).number];
      for (let n = top; n <= end; n += 1) changes.push({ from: rowAt(spot, doc.line(n), meta).lead, insert: n === top ? `${mark} ` : '  ' });
      continue;
    }
    // 空的一项紧跟在一段字后面，会被认成那段字的画线。
    if (blank && line.number > 1 && !rowAt(spot, doc.line(line.number - 1), meta).blank) changes.push({ from: line.from, insert: `${quote}\n` });
    if (lazy !== null) changes.push({ from: line.from, to: lead, insert: `${lazy}${mark} ` });
    else changes.push({ from: lead, insert: `${lead > line.from && !/\s/.test(line.text[lead - line.from - 1]!) ? ' ' : ''}${mark} ` });
  }
  const last = rows.at(-1)!;
  const { number } = last.heading?.setext ? doc.lineAt(last.heading.node.to) : last.line;
  if (!last.item && !last.blank && number < doc.lines) {
    const next = rowAt(spot, doc.line(number + 1), meta);
    // 接在最后一项后面的一行字会被算进那一项。
    if (!next.blank && !next.item && !OPENS.test(bare(next)) && next.no.inline === null) changes.push({ from: next.line.from, insert: `${last.quote}\n` });
  }
  changes.push(...rest(spot, rows.filter(({ item }) => item === null)));
  return changes;
}

/* ---- 行里的字 ---- */

const SPACE = /^\s$/;
const PUNCT = /^[\p{P}\p{S}]$/u;
/** 切不开的：切到一半就连整个一起算。 */
const ATOM = /^(?:InlineCode|Image|Autolink|URL|HTMLTag|Escape|Entity|Comment|ProcessingInstruction)$/;
/** 里面的字能单独加粗的：切到一头在里、一头在外的，连整个一起算。 */
const HOLDER = /^(?:Emphasis|Strikethrough|Link)$/;
const MARK = /Mark$|^(?:LinkTitle|LinkLabel)$/;
/** 变成链接的，粗体也不能切开。 */
const LINKED = /^(?:Emphasis|StrongEmphasis|Strikethrough|Link)$/;
/** 光标在这里面，写进去的记号不作数。 */
const VERBATIM = /^(?:HeaderMark|InlineCode|Autolink|URL|HTMLTag|Image|LinkTitle|LinkLabel|Comment|ProcessingInstruction)$/;

const has = (outer: Span, inner: Span): boolean => outer.from <= inner.from && inner.to <= outer.to;
const meets = (a: Span, b: Span): boolean => a.from < b.to && b.from < a.to;
const contentOf = (node: SyntaxNode): Span => {
  if (node.name === 'Link') {
    const [open, close] = child(node, 'LinkMark');
    return { from: open!.to, to: close?.from ?? node.to };
  }
  return { from: node.firstChild!.to, to: node.lastChild!.from };
};

type Page = Pick<Spot, 'doc' | 'tree'>;
/** 文档里写着网址的名字（`[名]: 网址`）。 */
const defined = new WeakMap<Tree, Set<string>>();
const labelOf = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();
/** `[待定]`、`[1]` 这种，没有写着它的网址，就只是括号里的字，不是链接。 */
function real({ doc, tree }: Page, node: SyntaxNode): boolean {
  if (node.name !== 'Link' || node.getChild('URL')) return true;
  let labels = defined.get(tree);
  if (!labels) {
    const found = new Set<string>();
    tree.iterate({ enter: (one) => {
      const label = one.name === 'LinkReference' ? one.node.getChild('LinkLabel') : null;
      if (label) found.add(labelOf(doc.sliceString(label.from + 1, label.to - 1)));
      return !/^(?:Paragraph|Table|FencedCode|CodeBlock|HTMLBlock)$/.test(one.name);
    } });
    defined.set(tree, (labels = found));
  }
  const label = node.getChild('LinkLabel');
  const { from, to } = label && label.to - label.from > 2 ? { from: label.from + 1, to: label.to - 1 } : contentOf(node);
  return labels.has(labelOf(doc.sliceString(from, to)));
}

/** 选中的字，一行（一格）一段；两头的空白不算，切到一半的连整个一起算。 */
function piecesOf(spot: Spot, rows: readonly Row[], holder = HOLDER): Span[] {
  const { doc, tree } = spot;
  const out: Span[] = [];
  for (const { line, lead, heading, blank, no } of rows) {
    if (blank || no.inline !== null) continue;
    const cells: Span[] = [];
    if (tree.resolveInner(lead, 1).name === 'TableDelimiter' && /^[\s|:-]+$/.test(line.text.slice(lead - line.from))) continue;
    tree.iterate({ from: line.from, to: line.to, enter: (node) => void (node.name === 'TableCell' && cells.push({ from: node.from, to: node.to })) });
    if (cells.length === 0) {
      let [start, end] = [lead, line.to];
      const under = heading?.setext ? child(heading.node, 'HeaderMark')[0]!.from : -1;
      if (line.from <= under && under <= line.to) continue;
      if (heading && !heading.setext) {
        const [opening, closing] = child(heading.node, 'HeaderMark');
        [start, end] = [opening!.to, closing?.from ?? end];
      }
      // 待办的方框、行尾硬换行的反斜杠不是字。
      start += /^\s*\[[ xX]\]\s/.exec(line.text.slice(start - line.from))?.[0].length ?? 0;
      if (/(?:^|[^\\])(?:\\\\)*\\$/.test(doc.sliceString(start, end))) end -= 1;
      cells.push({ from: start, to: end });
    }
    for (const cell of cells) {
      const piece = grown(spot, trimmed(doc, { from: Math.max(cell.from, spot.from), to: Math.min(cell.to, spot.to) }), holder);
      if (piece) out.push(piece);
    }
  }
  return out;
}

function trimmed(doc: Text, { from, to }: Span): Span | null {
  if (to <= from) return null;
  const text = doc.sliceString(from, to);
  const start = from + text.length - text.trimStart().length;
  return start < to ? { from: start, to: from + text.trimEnd().length } : null;
}

function grown(spot: Spot, piece: Span | null, holder: RegExp): Span | null {
  for (let again = piece !== null; again; ) {
    again = false;
    spot.tree.iterate({
      from: piece!.from,
      to: piece!.to,
      enter: (node) => {
        if (!meets(node, piece!) || has(piece!, node)) return;
        if (ATOM.test(node.name) ? node.name === 'URL' && node.node.parent?.name === 'Link' : !holder.test(node.name) || has(contentOf(node.node), piece!) || !real(spot, node.node)) return;
        [piece, again] = [{ from: Math.min(piece!.from, node.from), to: Math.max(piece!.to, node.to) }, true];
      },
    });
  }
  return piece;
}

/** 碰到 `span`（紧挨着也算）的粗体。 */
function strongs(tree: Tree, { from, to }: Span): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  tree.iterate({ from, to, enter: (node) => void (node.name === 'StrongEmphasis' && node.from <= to && node.to >= from && out.push(node.node)) });
  return out;
}

/** 没配上对、照字面显示的 `**`（多半是紧挨着标点没加成的）：留在一段粗体里面会把它断开，一起去掉。 */
function loose({ doc, tree }: Spot, { from, to }: Span): Span[] {
  return [...doc.sliceString(from, to).matchAll(/\*{2,}/g)].map(({ 0: run, index }) => ({ from: from + index, to: from + index + run.length })).filter((run) => {
    let plain = true;
    tree.iterate({ ...run, enter: (node) => void (plain &&= !(meets(node, run) && (ATOM.test(node.name) || MARK.test(node.name)))) });
    return plain;
  });
}

/** 这几段里看得见的字都已经是粗的。标点让到了外面的不算没加上；一个字也没有的不算。 */
function allBold({ doc, tree }: Spot, pieces: readonly Span[]): boolean {
  // 只选了标点、表情时才看它们。
  const found = { word: { any: false, all: true }, other: { any: false, all: true } };
  for (const piece of pieces) {
    const flags = new Uint8Array(piece.to - piece.from); // 1 记号，2 粗的
    const fill = (from: number, to: number, bit: number): void => {
      for (let at = Math.max(from, piece.from); at < Math.min(to, piece.to); at += 1) flags[at - piece.from]! |= bit;
    };
    tree.iterate({
      from: piece.from,
      to: piece.to,
      enter: (node: SyntaxNodeRef) => {
        if (MARK.test(node.name) || node.name === 'Image' || (node.name === 'URL' && node.node.parent?.name === 'Link')) fill(node.from, node.to, 1);
        if (node.name === 'StrongEmphasis') {
          const { from, to } = contentOf(node.node);
          fill(from, to, 2);
        }
      },
    });
    const text = doc.sliceString(piece.from, piece.to);
    let at = 0;
    for (const char of text) {
      const flag = flags[at]!;
      at += char.length;
      if (flag & 1 || SPACE.test(char)) continue;
      const kind = found[PUNCT.test(char) ? 'other' : 'word'];
      kind.any = true;
      kind.all &&= (flag & 2) !== 0;
    }
  }
  const kind = found.word.any ? found.word : found.other;
  return kind.any && kind.all;
}

/** `**` 摆在这里认不认得出来：`gone` 里的记号当作已经去掉，紧挨着的 `*` 连成一串看两头。 */
function flanks(doc: Text, at: number, gone: readonly Span[], side: 1 | -1, low: number, high: number): boolean {
  const next = (way: 1 | -1): string => {
    let pos = at;
    while (way > 0 ? pos < high : pos > low) {
      const cut = gone.find(({ from, to }) => (way > 0 ? from <= pos && pos < to : from < pos && pos <= to));
      if (cut) pos = way > 0 ? cut.to : cut.from;
      else {
        const char = way > 0 ? String.fromCodePoint(doc.sliceString(pos, pos + 2).codePointAt(0)!) : [...doc.sliceString(Math.max(low, pos - 2), pos)].at(-1)!;
        if (char !== '*') return char;
        pos += way * char.length;
      }
    }
    return ' ';
  };
  const [inner, outer] = [next(side), next(side === 1 ? -1 : 1)];
  // 表情这类字，不同的认法说法不一：在里面当标点，在外面当字，两种认法都成。
  return !SPACE.test(inner) && (!PUNCT.test(inner) || SPACE.test(outer) || (outer.length === 1 && PUNCT.test(outer)));
}

/** 一段字两头的 `**` 摆在哪；标点让到外面，链接改在它的字上加。一个字也加不上是空的。 */
function placed(spot: Spot, span: Span, gone: readonly Span[]): Span[] {
  const { doc, tree } = spot;
  const [low, high] = [doc.lineAt(span.from).from, doc.lineAt(span.to).to];
  let { from, to } = span;
  const out: Span[] = [];
  const cut = (pos: number): Span | undefined => gone.find((one) => one.from <= pos && pos < one.to);
  const edge = (pos: number, side: 1 | -1): SyntaxNode | null => {
    for (let at: SyntaxNode | null = tree.resolveInner(pos, side); at; at = at.parent) if ((side > 0 ? at.from : at.to) === pos && (ATOM.test(at.name) || (HOLDER.test(at.name) && real(spot, at))) && has({ from, to }, at)) return at;
    return null;
  };
  /** 一头过不去：是链接就在它的字上另加，别的切不开的放过它，再不然让过一个字。 */
  const step = (side: 1 | -1): number => {
    const pos = side > 0 ? from : to;
    const skip = side > 0 ? cut(pos) : gone.find((one) => one.from < pos && pos <= one.to);
    if (skip) return side > 0 ? skip.to : skip.from;
    const node = edge(pos, side);
    if (node?.name === 'Link') out.push(...placed(spot, contentOf(node), gone));
    else if (node && HOLDER.test(node.name) && !gone.length) return side > 0 ? node.to : node.from;
    if (node) return side > 0 ? node.to : node.from;
    const char = side > 0 ? doc.sliceString(pos, pos + 2) : doc.sliceString(pos - 2, pos);
    return pos + side * (side > 0 ? String.fromCodePoint(char.codePointAt(0)!) : [...char].at(-1)!).length;
  };
  while (from < to && !flanks(doc, from, gone, 1, low, high)) from = step(1);
  while (from < to && !flanks(doc, to, gone, -1, low, high)) to = step(-1);
  if (from < to) out.push({ from, to });
  return out;
}

/** 光标两边正好是一对空的 `**`。 */
const emptyPair = ({ doc, from, to }: Spot): boolean => from === to && doc.sliceString(from - 2, from) === '**' && doc.sliceString(to, to + 2) === '**' && doc.sliceString(from - 3, from - 2) !== '*' && doc.sliceString(to + 2, to + 3) !== '*';
const strongAt = ({ tree, from }: Spot): SyntaxNode | null => names(tree.resolveInner(from, -1), /^StrongEmphasis$/) ?? names(tree.resolveInner(from, 1), /^StrongEmphasis$/);

export function toggleBold(spot: Spot): Edit | string | null {
  const { doc, tree, from, to } = spot;
  const rows = rowsOf(spot);
  if (rows.every(({ no }) => no.inline !== null)) return rows[0]!.no.inline;
  if (from === to) {
    if (emptyPair(spot)) return { changes: [{ from: from - 2, to: from + 2 }], selection: { anchor: from - 2, head: from - 2 } };
    const strong = strongAt(spot);
    if (strong) {
      const { from: start, to: end } = contentOf(strong);
      return edited(spot, [{ from: strong.from, to: start }, { from: end, to: strong.to }]);
    }
    if (caretStuck(spot, rows[0]!)) return WHY.inline;
    return { changes: [{ from, insert: '****' }], selection: { anchor: from + 2, head: from + 2 } };
  }
  let pieces = piecesOf(spot, rows);
  if (pieces.length === 0) return WHY.bold;
  const changes: Change[] = [];
  const wipe = (node: SyntaxNode): Span[] => [{ from: node.from, to: contentOf(node).from }, { from: contentOf(node).to, to: node.to }];
  /** 去掉 `gone`，在 `kept` 两头加上；正好还在原处的记号不动。 */
  const redo = (gone: Span[], kept: Span[]): void => {
    const put: Change[] = kept.flatMap((one) => [{ from: one.from, insert: '**' }, { from: one.to, insert: '**' }]);
    for (const mark of gone) {
      const still = put.findIndex((one) => (one.from === mark.to || one.from === mark.from) && doc.sliceString(mark.from, mark.to) === '**');
      if (still < 0) changes.push(mark);
      else put.splice(still, 1);
    }
    changes.push(...put);
  };
  if (allBold(spot, pieces)) {
    const done = new Set<number>();
    for (const strong of pieces.flatMap((piece) => strongs(tree, piece))) {
      if (done.has(strong.from)) continue;
      done.add(strong.from);
      const content = contentOf(strong);
      // 里面套着的斜体、链接切不开：连整个一起去掉。
      const off = pieces.map((piece) => within(spot, content, piece)).filter((piece) => meets(piece, content));
      if (off.length === 0) continue;
      const kept: Span[] = [];
      let at = content.from;
      for (const piece of [...off, { from: content.to, to: content.to }]) {
        const rest = trimmed(doc, { from: at, to: Math.max(at, piece.from) });
        if (rest) kept.push(rest);
        at = Math.max(at, piece.to);
      }
      const gone = wipe(strong);
      redo(gone, kept.flatMap((one) => placed(spot, one, gone)));
    }
  } else {
    const taken = new Map<number, SyntaxNode>();
    for (const piece of pieces) for (const strong of strongs(tree, piece)) taken.set(strong.from, strong);
    // 碰到的粗体连起来成一段。
    const spans: Span[] = [];
    for (const one of [...pieces, ...taken.values()].map(({ from, to }) => ({ from, to })).sort((a, b) => a.from - b.from)) {
      const last = spans.at(-1);
      if (last && one.from <= last.to) last.to = Math.max(last.to, one.to);
      else spans.push(one);
    }
    pieces = spans;
    let any = false;
    for (const span of pieces) {
      const gone = [...[...taken.values()].filter((node) => has(span, node)).flatMap(wipe), ...loose(spot, span)].sort((a, b) => a.from - b.from);
      const kept = placed(spot, span, gone);
      any ||= kept.length > 0;
      redo(gone, kept);
    }
    if (!any) return WHY.bold;
  }
  const list = joined(changes);
  if (list.length === 0) return WHY.bold;
  // 选着的还是那几个字，记号留在外面。
  let shift = 0;
  let [anchor, head] = [from, to];
  for (const { from: start, to: end = start, insert = '' } of list) {
    const move = insert.length - (end - start);
    if (end <= from || start === from) anchor = Math.max(start + shift + insert.length, from + shift + move);
    if (start < to) head = end >= to ? start + shift + (start >= to ? 0 : insert.length) : to + shift + move;
    shift += move;
  }
  return { changes: list, selection: { anchor, head: Math.max(anchor, head) } };
}

/** `content` 里 `piece` 切到一半的斜体、链接，整个算进去。 */
function within(spot: Spot, content: Span, piece: Span): Span {
  let { from, to } = { from: Math.max(piece.from, content.from), to: Math.min(piece.to, content.to) };
  if (from >= to) return { from, to: from };
  spot.tree.iterate({ from, to, enter: (node) => {
    if (!HOLDER.test(node.name) || !has(content, node) || !meets(node, { from, to }) || has({ from, to }, node) || !real(spot, node.node)) return;
    [from, to] = [Math.min(from, node.from), Math.max(to, node.to)];
  } });
  return { from, to };
}

/** 光标在代码、网址、网页标记里，或在一行的记号中间（`[字]` 和 `(网址)` 之间、表格最外面两根竖线外头）：写进去的不作数，还会把它们拆散。 */
function caretStuck(spot: Spot, row: Row): boolean {
  const { tree, from } = spot;
  if (from < row.lead) return true;
  const link = names(tree.resolveInner(from, -1), /^Link$/);
  if (link && real(spot, link) && from > contentOf(link).to && from < link.to) return true;
  if (names(tree.resolveInner(row.lead, 1), /^Table$/)) {
    const [before, after] = [row.line.text.slice(row.lead - row.line.from, from - row.line.from).trim(), row.line.text.slice(from - row.line.from).trim()];
    if ((before === '' && after.startsWith('|')) || (after === '' && before.endsWith('|'))) return true;
  }
  const node = names(tree.resolveInner(from, -1), VERBATIM);
  return node !== null && node.from < from && from < node.to;
}

/* ---- 链接 ---- */

export interface LinkAt extends Span {
  url: string;
  /** 看得见的字在哪；光一个网址的就是网址。 */
  text: Span;
  /** 网址写在哪；`[字][名]` 那种没写在这里，是 null。 */
  at: Span | null;
  /** 去得掉。光写着的网址去不掉：字还是那几个字。 */
  removable: boolean;
}

export function linkAt({ doc, tree, from, to }: Spot): LinkAt | null {
  const found = [-1, 1].map((side) => names(tree.resolveInner(from, side as -1 | 1), /^(?:Link|Autolink|URL)$/)).find((node) => node && node.from <= from && to <= node.to);
  const node = found && (names(found.parent, /^(?:Link|Autolink)$/) ?? found);
  if (!node || names(node, /^(?:Image|LinkReference)$/) || !real({ doc, tree }, node)) return null;
  const span = { from: node.from, to: node.to };
  if (node.name === 'URL') return { ...span, url: doc.sliceString(node.from, node.to), text: span, at: span, removable: false };
  const url = node.getChild('URL');
  const at = url && { from: url.from, to: url.to };
  if (node.name === 'Autolink') return at && { ...span, url: doc.sliceString(at.from, at.to), text: at, at, removable: true };
  return { ...span, url: at ? doc.sliceString(at.from, at.to).replace(/^<(.*)>$/, '$1') : '', text: contentOf(node), at, removable: true };
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** 人填的网址写进源码的样子：没写协议的域名补上 https，邮箱补上 mailto，会断开链接的字换掉。 */
export function urlOf(typed: string): string {
  let url = typed.trim().replace(/^<(.*)>$/, '$1').replace(/[\r\n\t]+/g, '');
  if (!SCHEME.test(url) || /^[\w.-]+\.[a-z]{2,}:\d/i.test(url)) {
    if (/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(url)) url = `mailto:${url}`;
    else if (/^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}]{2,}(?::\d+)?(?:[/?#]|$)/u.test(url) && !/^[^/]+\.(?:md|markdown|html?|txt|pdf|png|jpe?g|gif|svg|json)$/i.test(url)) url = `https://${url}`;
  }
  let depth = 0;
  const even = [...url].every((char) => (depth += char === '(' ? 1 : char === ')' ? -1 : 0) >= 0) && depth === 0;
  const odd: Record<string, string> = { ' ': '%20', '\u3000': '%20', '<': '%3C', '>': '%3E', '\\': '%5C', '|': '%7C', '`': '%60', '*': '%2A', ...(even ? {} : { '(': '%28', ')': '%29' }) };
  return [...url].map((char) => odd[char] ?? char).join('');
}

/** 选中的字当链接的字用：方括号不成对的，都加反斜杠。 */
function nameOf(text: string): string {
  let depth = 0;
  const even = [...text.replace(/\\./g, '')].every((char) => (depth += char === '[' ? 1 : char === ']' ? -1 : 0) >= 0) && depth === 0;
  return even ? text : text.replace(/\\.|[[\]]/g, (found) => (found.length > 1 ? found : `\\${found}`));
}

/** 填了网址：有链接就换网址，选了字就把它变成链接，什么都没选就把网址写进去。空的是去掉链接。 */
export function setLink(spot: Spot, typed: string): Edit | string | null {
  const { doc, tree, from, to } = spot;
  const link = linkAt(spot);
  const url = urlOf(typed);
  if (url === '') return link?.removable ? removeLink(spot) : link ? null : WHY.url;
  if (link) {
    if (link.at) return link.url === url ? null : edited(spot, [{ ...link.at, insert: url }]);
    return { changes: [{ from: link.text.to, to: link.to, insert: `](${url})` }], selection: { anchor: Math.min(from, link.text.to), head: Math.min(to, link.text.to) } };
  }
  const why = linkStuck(spot);
  if (why) return why;
  if (from === to) {
    const row = rowsOf(spot)[0]!;
    const gap = from > row.line.from && from === row.lead && !SPACE.test(doc.sliceString(from - 1, from)) ? ' ' : '';
    const start = from + gap.length + 1;
    const name = nameOf(url);
    return { changes: [{ from, insert: `${gap}[${name}](${url})` }], selection: { anchor: start, head: start + name.length } };
  }
  const [piece] = piecesOf(spot, rowsOf(spot), LINKED);
  // 链接里不能再套链接：原来的只留下字。
  const inner: Change[] = [];
  tree.iterate({ from: piece!.from, to: piece!.to, enter: (node) => {
    if ((node.name !== 'Link' && node.name !== 'Autolink') || !meets(node, piece!) || !real(spot, node.node)) return;
    const at = node.name === 'Link' ? contentOf(node.node) : { from: node.from + 1, to: node.to - 1 };
    inner.push({ from: node.from, to: at.from, insert: '' }, { from: at.to, to: node.to, insert: '' });
    return false;
  } });
  let name = '';
  let at = piece!.from;
  for (const one of inner) {
    name += doc.sliceString(at, one.from);
    at = one.to!;
  }
  const plain = name + doc.sliceString(at, piece!.to);
  name = nameOf(plain);
  // 字不用动的只在两头加：别处同时在改这几个字也合得上，撤销再重做选的还是它们。
  const changes = name === plain ? joined([{ from: piece!.from, insert: '[' }, ...inner, { from: piece!.to, insert: `](${url})` }]) : [{ from: piece!.from, to: piece!.to, insert: `[${name}](${url})` }];
  return { changes, selection: { anchor: piece!.from + 1, head: piece!.from + 1 + name.length } };
}

export function removeLink(spot: Spot): Edit | null {
  const link = linkAt(spot);
  if (!link?.removable) return null;
  return edited(spot, [{ from: link.from, to: link.text.from }, { from: link.text.to, to: link.to }]);
}

function linkStuck(spot: Spot): string | null {
  const rows = rowsOf(spot);
  const [row] = rows;
  if (rows.every(({ no }) => no.inline !== null)) return row!.no.inline;
  if (spot.from === spot.to) return caretStuck(spot, row!) ? WHY.inline : null;
  const pieces = piecesOf(spot, rows, LINKED);
  if (pieces.length === 0) return WHY.link;
  return pieces.length === 1 && rows.length === 1 ? null : WHY.lines;
}

/* ---- 改完再看一眼 ---- */

export type Wanted = { heading: Level } | { bold: boolean } | { list: boolean } | { link: string | null };
/** 不显示的：各种记号、链接的网址、代码块的语言。 */
const HIDDEN = /Mark$|^(?:TaskMarker|LinkTitle|LinkLabel|LinkReference|TableDelimiter|CodeInfo)$/;
const BLOCK = /^(?:Paragraph|TableCell|FencedCode|CodeBlock|HTMLBlock|(?:ATX|Setext)Heading\d)$/;
/** 看得见的一个字：在哪、几级标题、几层列表、粗不粗、别的样子、在哪一块里。 */
interface Glyph { char: string; at: number; level: number; list: number; bold: boolean; other: string; block: number }

/** [from, to) 里看得见的字，空白不算，`skip` 里的也不算。 */
function glyphs({ doc, tree }: Pick<Spot, 'doc' | 'tree'>, from: number, to: number, skip: RegExp): Glyph[] {
  const out: Glyph[] = [];
  type Style = Omit<Glyph, 'char' | 'at'>;
  let at = from;
  const put = (end: number, style: Style): void => {
    const text = doc.sliceString(at, Math.min(end, to));
    for (let n = 0; n < text.length; n += 1) if (!skip.test(text[n]!)) out.push({ char: text[n]!, at: at + n, ...style });
    at = Math.max(at, end);
  };
  const walk = (node: SyntaxNode, style: Style): void => {
    if (node.to <= at || node.from >= to) return;
    put(node.from, style);
    if (HIDDEN.test(node.name) || (node.name === 'URL' && node.parent?.name === 'Link')) return void (at = Math.max(at, node.to));
    const next = { ...style };
    if (BLOCK.test(node.name)) next.block = node.from;
    if (/Heading\d$/.test(node.name)) next.level = Number(node.name.at(-1));
    if (node.name === 'ListItem') next.list += 1;
    if (node.name === 'StrongEmphasis') next.bold = true;
    if (/^(?:Emphasis|Strikethrough|InlineCode|FencedCode|CodeBlock|Blockquote|Table|HTMLBlock|HTMLTag|Image)$/.test(node.name)) next.other += `${node.name[0]}${node.name[1]} `;
    // 反斜杠不显示，它护着的那个字显示。
    if (node.name === 'Escape') at = node.from + 1;
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, next);
    put(node.to, next);
  };
  walk(tree.topNode, { level: 0, list: 0, bold: false, other: '', block: -1 });
  return out;
}

/** 改的时候可以跟着变的那几段。 */
function reach(before: Spot, want: Wanted): Span[] {
  const rows = rowsOf(before);
  const { tree } = before;
  if ('bold' in want) {
    const out = piecesOf(before, rows);
    // 只去掉一部分粗体时，切到一半的斜体、链接整个跟着。
    for (const piece of [...out]) tree.iterate({ ...piece, enter: (node) => void (HOLDER.test(node.name) && real(before, node.node) && out.push({ from: node.from, to: node.to })) });
    if (before.from === before.to) out.push(...[strongAt(before)].flatMap((node) => (node ? [{ from: node.from, to: node.to }] : [])));
    return out;
  }
  if ('list' in want && !want.list) return rows.flatMap(({ item }) => (item ? [{ from: item.from, to: item.to }] : []));
  return rows.map(({ line, heading }) => (heading ? { from: Math.min(line.from, heading.node.from), to: Math.max(line.to, heading.node.to) } : { from: line.from, to: line.to }));
}

/**
 * 改完以后真的成了要的样子，别的也都没变：看得见的字一个不少，没选到的和不归这一颗管的样子照旧，原来分开的没有并成一段。
 * 文档里有没配上对的记号时，拆掉一对、加上一对可能让它们凑成别的；那样就别写进去。
 * `before`、`after`：改之前、改之后的正文、语法树、选区。
 */
export function holds(before: Spot, { changes }: Edit, after: Spot, want: Wanted): boolean {
  // 刚放下的一对空记号，等着打字。
  if ('bold' in want && want.bold && before.from === before.to) return emptyPair(after);
  // 往里写网址的，字本来就要变。
  if (changes.length > 0 && (!('link' in want) || want.link === null || (before.from < before.to && !linkAt(before)))) {
    // 动到的那几块，连着上下各一块。
    let [from, to] = [changes[0]!.from, changes.at(-1)!.to ?? changes.at(-1)!.from];
    const { topNode } = before.tree;
    const [first, last] = [topNode.childBefore(topNode.childBefore(from)?.from ?? from), topNode.childAfter(topNode.childAfter(to)?.to ?? to)];
    [from, to] = [first ? before.doc.lineAt(first.from).from : 0, last ? before.doc.lineAt(last.to).to : before.doc.length];
    // 加粗时，没配上对的 `*` 会一起去掉。
    const skip = 'bold' in want ? /[\s*]/ : /\s/;
    const [old, now] = [glyphs(before, from, to, skip), glyphs(after, from, to + after.doc.length - before.doc.length, skip)];
    if (old.length !== now.length) return false;
    const spans = reach(before, want);
    const rule = { heading: ['list', 'bold', 'other'], list: ['level', 'bold', 'other'], bold: ['level', 'list', 'other'], link: ['level', 'list', 'bold', 'other'] } as const;
    const kind = Object.keys(want)[0] as keyof typeof rule;
    for (let n = 0; n < old.length; n += 1) {
      const [a, b] = [old[n]!, now[n]!];
      if (a.char !== b.char || rule[kind].some((key) => a[key] !== b[key])) return false;
      if (kind !== 'link' && a[kind === 'heading' ? 'level' : kind] !== b[kind === 'heading' ? 'level' : kind] && !spans.some((span) => span.from <= a.at && a.at < span.to)) return false;
      // 要去掉粗体的，选中的字一个都不能还是粗的（粗体里又套着粗体时会剩下）。
      if ('bold' in want && !want.bold && b.bold && before.from <= a.at && a.at < before.to && !PUNCT.test(a.char)) return false;
      if (n > 0 && a.block !== old[n - 1]!.block && b.block === now[n - 1]!.block) return false;
    }
  }
  const { heading, bold, list, link } = formatAt(after);
  if ('heading' in want) return heading.level === want.heading;
  if ('list' in want) return list.on === want.list;
  if ('link' in want) return want.link === null ? !link.at?.removable : link.at?.url === want.link;
  return bold.on === want.bold;
}

/* ---- 现在的样子 ---- */

export interface Format {
  /** 几级标题，0 是正文；几行不一样是 null。`no`：为什么不能用。 */
  heading: { level: Level | null; no: string | null };
  bold: { on: boolean; no: string | null };
  list: { on: boolean; no: string | null };
  link: { at: LinkAt | null; no: string | null; /** 选中的本来就是一个网址：先替人填上。 */ guess: string };
}

export function formatAt(spot: Spot): Format {
  const { doc, from, to } = spot;
  const rows = rowsOf(spot);
  const no = (of: keyof Row['no']): string | null => (rows.every((row) => row.no[of] !== null) ? rows[0]!.no[of] : null);
  const headings = rows.filter((row) => row.no.heading === null);
  const lists = rows.filter((row) => row.no.list === null);
  const inline = no('inline');
  const link = linkAt(spot);
  const picked = to > from && to - from < 2000 ? doc.sliceString(from, to).trim() : '';
  const caret = from === to;
  return {
    heading: { level: levelOf(headings), no: no('heading') },
    bold: caret
      ? { on: inline === null && (emptyPair(spot) || strongAt(spot) !== null), no: inline ?? (strongAt(spot) === null && caretStuck(spot, rows[0]!) ? WHY.inline : null) }
      : { on: inline === null && allBold(spot, piecesOf(spot, rows)), no: inline },
    list: { on: lists.length > 0 && lists.every(({ item }) => item !== null), no: no('list') },
    link: { at: link, no: link ? null : linkStuck(spot), guess: /^(?:https?:\/\/|mailto:)\S+$/i.test(picked) ? picked : '' },
  };
}
