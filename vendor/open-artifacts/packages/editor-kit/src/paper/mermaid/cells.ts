// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图上的一格 ↔ 源码里那几个字。画面这边按 Mermaid 留的编号、类名认出「这一格是谁的、画着什么字」，源码那边见 scan.ts。
 *
 * 同一类、同一个编号、字也一样才算；有重复的，只有整列的个数和字都一一对得上才算；别的一律不算（算整张图）。宁可少对，不许对错。
 * 编号和类名是 Mermaid 内部的，升级可能变：变了多半掉成「整张图」，要是指错了，测试台随机的那一步会红（scripts/harness-mermaid.mjs）。
 */
import type { Cell } from '../figures.ts';
import { mask, SCAN, type Kind, type Piece } from './scan.ts';

/** 画出来的一格。`ends`：连着哪两头。 */
interface Drawn {
  element: Element;
  words: string;
  kind: string;
  id?: string | null | undefined;
  ends?: string | undefined;
  /** 第几条连线。 */
  n?: number;
}
type What = Partial<Omit<Drawn, 'element'>> & { kind: string };

const NAMED: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ', apos: "'", colon: ':', semi: ';', num: '#' };
const decode = (text: string): string => text.replace(/[#&]#?(\w+);/g, (all, name: string) => (/^\d+$/.test(name) ? String.fromCodePoint(Math.min(0x10ffff, Number(name))) : NAMED[name] ?? all));
/** 两边比字用：换行标签、空白不算；记号留着。 */
export const flat = (text: string): string => decode(text.replace(/<br\s*\/?>/gi, '')).replace(/[\s\u200b\u00a0]+/g, '');
const bare = (text: string): string => text.replace(/[*_`]/g, '');

/** 去掉 Mermaid 给每个编号加的「这张图的编号-」。 */
const strip = (id: string, svg: Element): string => (id.startsWith(`${svg.id}-`) ? id.slice(svg.id.length + 1) : id);
const pick = (svg: Element, selector: string, what: (element: Element) => What): Drawn[] =>
  [...svg.querySelectorAll(selector)].filter((one) => !one.closest('[id$="-background"]')).map((element) => ({ element, words: element.textContent ?? '', ...what(element) }));
/** `<head>-<编号>-<序号>` 里的编号。 */
function nodeId(svg: Element, element: Element | null, head: string): string | null {
  const holder = element?.closest('[id]');
  return holder ? (new RegExp(`^${head}-([\\s\\S]+)-\\d+$`).exec(strip(holder.id, svg))?.[1] ?? null) : null;
}
/** 连线上的字。 */
const labels = (svg: Element): (Drawn & { id: string })[] => pick(svg, 'g.edgeLabel > g.label[data-id]', (one) => ({ kind: 'edge', id: (one as SVGElement).dataset['id']! })) as (Drawn & { id: string })[];
const NODE = 'g.node, g.rough-node';

const CELLS: Record<Kind, (svg: Element) => Drawn[]> = {
  flow: (svg) => [
    ...pick(svg, 'g.nodes g.node, g.nodes g.rough-node', (one) => ({ kind: 'node', id: nodeId(svg, one, 'flowchart') })),
    ...labels(svg),
    ...pick(svg, 'g.cluster', (one) => ({ kind: 'cluster', id: strip(one.id, svg) })),
  ],
  sequence: (svg) => [
    ...pick(svg, 'text.actor', (one) => ({ kind: 'actor', id: one.closest<SVGElement>('[data-id]')?.dataset['id'] ?? null })),
    ...pick(svg, 'text.messageText', () => ({ kind: 'message' })),
    ...pick(svg, 'text.noteText', () => ({ kind: 'note' })),
    ...pick(svg, 'text.loopText, text.sectionTitle', (one) => ({ kind: 'loop', words: (one.textContent ?? '').replace(/^\[([\s\S]*)\]$/, '$1') })),
    ...pick(svg, 'g > text.text', () => ({ kind: 'box' })),
    ...pick(svg, ':scope > text:not([class])', () => ({ kind: 'title' })),
  ],
  state: (svg) => [
    ...pick(svg, `${NODE}, g.statediagram-cluster`, (one) => {
      const id = nodeId(svg, one, 'state');
      const note = id?.match(/^([\s\S]+)----note$/);
      if (note) return { kind: 'note', id: note[1] };
      return { kind: 'node', id, ...(one.matches('.statediagram-cluster') ? { words: one.querySelector('.cluster-label')?.textContent ?? '' } : {}) };
    }),
    ...labels(svg).map((one) => ({ ...one, id: null, n: Number(/\d+$/.exec(one.id)?.[0]) })).sort((a, b) => a.n - b.n),
  ],
  class(svg) {
    const of = (group: string, kind: string): Drawn[] => pick(svg, `.${group} > g.label`, (one) => ({ kind, id: nodeId(svg, one.closest(NODE), 'classId') }));
    return [
      ...of('label-group', 'node'), ...of('members-group', 'member'), ...of('methods-group', 'member'),
      ...of('annotation-group', 'annotation').map((one) => ({ ...one, words: one.words.replace(/[«»]/g, '') })),
      ...pick(svg, 'g.noteLabel', () => ({ kind: 'note' })),
      ...labels(svg).map((one) => ({ ...one, id: null, ends: /^id_([\s\S]+)_\d+$/.exec(one.id)?.[1] })),
    ];
  },
  er(svg) {
    const id = (one: Element): string | null => nodeId(svg, one.closest(NODE), 'entity');
    const of = (name: string, kind: string): Drawn[] => pick(svg, `g.label.${name}`, (one) => ({ kind, id: id(one) }));
    return [
      ...of('name', 'node'), ...pick(svg, 'g.nodes g.label:not([class*=" "])', (one) => ({ kind: 'node', id: id(one) })),
      ...of('attribute-type', 'type'), ...of('attribute-name', 'name'), ...of('attribute-keys', 'keys'), ...of('attribute-comment', 'comment'),
      ...labels(svg).map((one) => ({ ...one, id: null, ends: /^id_entity-([\s\S]+)-\d+_entity-([\s\S]+)-\d+_\d+$/.exec(one.id)?.slice(1).join('_') })),
    ];
  },
  gantt: (svg) => [
    ...pick(svg, 'text[id$="-text"]', (one) => ({ kind: 'task', id: strip(one.id, svg).slice(0, -5) })),
    ...pick(svg, 'text.sectionTitle', () => ({ kind: 'section' })),
    ...pick(svg, 'text.titleText', () => ({ kind: 'title' })),
  ],
  pie: (svg) => [...pick(svg, 'text.pieTitleText', () => ({ kind: 'title' })), ...pick(svg, 'g.legend', () => ({ kind: 'slice' }))],
  mindmap: (svg) => pick(svg, 'g.mindmap-node', (one) => ({ kind: 'node', id: strip(one.id, svg) })),
  timeline: (svg) => [
    ...pick(svg, 'g.timeline-node', (one) => ({ kind: one.parentElement!.matches('.taskWrapper') ? 'task' : one.parentElement!.matches('.eventWrapper') ? 'event' : 'section' })),
    ...pick(svg, ':scope > text, :scope > g > text', () => ({ kind: 'title' })),
  ],
};
/** Mermaid 说的种类 → 哪个扫描器。不在里面的种类只有整张图。 */
const KINDS: Record<string, Kind> = {
  'flowchart-v2': 'flow', flowchart: 'flow', 'flowchart-elk': 'flow', swimlane: 'flow', sequence: 'sequence', stateDiagram: 'state', state: 'state', class: 'class', classDiagram: 'class',
  er: 'er', gantt: 'gantt', pie: 'pie', mindmap: 'mindmap', timeline: 'timeline',
};
/** 画的先后就是写的先后的几类：重复的可以整列对齐。 */
const ORDERED: Partial<Record<Kind, readonly string[]>> = { sequence: ['message', 'note'], class: ['member'], er: ['type', 'name', 'keys', 'comment'], timeline: ['task', 'event'], state: ['edge'] };
/** 这几类画面上认不出编号的，不按字猜。 */
const NEEDS_ID = new Set(['node', 'member', 'annotation']);

function sameWords(piece: Piece, cell: Drawn): boolean {
  const [written, shown] = [flat(piece.words), flat(cell.words)];
  return written === shown || bare(written) === shown || (piece.alt !== undefined && flat(piece.alt) === shown) || (piece.tail !== undefined && written + piece.tail === shown);
}
const ofSame = (piece: Piece, cell: Drawn): boolean =>
  piece.kind === cell.kind
  && (cell.id == null || (piece.ids ? piece.ids.includes(cell.id) : piece.id == null || piece.id === cell.id))
  && (cell.ends === undefined || piece.ends?.join('_') === cell.ends);

/** 画出来的（净化过、分组标题还没挪）和源码对起来。对不上的不在里面，算整张图。 */
export function cellsOf(source: string, type: string, svg: SVGSVGElement): Cell[] {
  const kind = KINDS[type];
  if (!kind) return [];
  const code = mask(source);
  const out = SCAN[kind](code);
  const drawn = CELLS[kind](svg).filter((one) => flat(one.words) !== '');
  // 甘特图里没写编号的事，Mermaid 自己起 task1、task2：只按字认。
  if (kind === 'gantt') for (const cell of drawn) if (cell.kind === 'task' && !out.all.some((one) => one.ids?.includes(cell.id!))) cell.id = null;
  return drawn.flatMap((cell) => {
    if (NEEDS_ID.has(cell.kind) && cell.id == null) return [];
    const found = out.all.filter((piece) => ofSame(piece, cell) && sameWords(piece, cell));
    let piece: Piece | undefined = found[0];
    if (found.length > 1) {
      const same = (one: { kind: string; id?: string | null | undefined }): boolean => one.kind === cell.kind && (one.id ?? null) === (cell.id ?? null);
      const [written, shown] = [out.all.filter(same), drawn.filter(same)];
      const inLine = ORDERED[kind]?.includes(cell.kind) && out.flat && out.clean && written.length === shown.length && written.every((one, n) => sameWords(one, shown[n]!));
      piece = inLine ? written[shown.indexOf(cell)] : undefined;
    }
    // 有哪一句没看懂的，这几个字得在整段里只有一处。
    if (!piece || (!out.clean && code.split(piece.words).length !== 2)) return [];
    const { element } = cell;
    const label = cell.kind === 'cluster' ? element.querySelector('.cluster-label') : null;
    return [{ element, from: piece.from, to: piece.to, group: cell.kind === 'cluster', ...(label ? { label } : {}) }];
  });
}
