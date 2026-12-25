// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 点了标题、粗体、列表、链接：算出要改的几处（format.ts），在改完的正文上再看一眼成没成，成了才回答一笔事务，撤销一次正好退掉它。
 * 语法树由调用的人给（编辑器里是 `ensureSyntaxTree`，单测里现解析），这里不碰页面。
 */
import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';
import type { Tree } from '@lezer/common';
import { isolateHistory } from '../history.ts';
import type { Wish } from './bar.ts';
import { formatAt, holds, setHeading, setLink, toggleBold, toggleList, urlOf, type Edit, type Spot, type Wanted } from './format.ts';

export type Press = Extract<Wish, { do: 'heading' | 'bold' | 'list' | 'link' }>;
/** 整份的语法树；一时算不完是 null。 */
export type Parse = (state: EditorState) => Tree | null;

/** 改了会把别的字也带变，就不改：说一句，让人自己在源码里写。 */
export const SAID = { failed: '这里改了会带动旁边的字，请直接在正文里改', slow: '文档太长，还没读完，等一下再点' } as const;

export function spotIn(state: EditorState, tree: Tree): Spot {
  const { from, to } = state.selection.main;
  return { doc: state.doc, tree, from, to };
}

function edit(spot: Spot, press: Press): Edit | string | null {
  switch (press.do) {
    case 'heading': return setHeading(spot, press.level);
    case 'bold': return toggleBold(spot);
    case 'list': return toggleList(spot);
    case 'link': return setLink(spot, press.url);
  }
}

/** 点了以后要是什么样。 */
function wanted(before: Spot, press: Press): Wanted {
  const { bold, list } = formatAt(before);
  switch (press.do) {
    case 'heading': return { heading: press.level };
    case 'bold': return { bold: !bold.on };
    case 'list': return { list: !list.on };
    case 'link': return { link: urlOf(press.url) || null };
  }
}

/** 回答要发的事务、一句为什么没做，或 null（本来就是这样）。 */
export function press(state: EditorState, what: Press, parse: Parse): TransactionSpec | string | null {
  const tree = parse(state);
  if (!tree) return SAID.slow;
  const before = spotIn(state, tree);
  const found = edit(before, what);
  if (found === null || typeof found === 'string') return found;
  const { main } = state.selection;
  const { anchor, head } = found.selection ?? { anchor: main.anchor, head: main.head };
  // 从后往前选的，选完还是那个方向。
  const selection = main.anchor > main.head ? EditorSelection.single(head, anchor) : EditorSelection.single(anchor, head);
  const spec: TransactionSpec = { changes: found.changes, selection, annotations: isolateHistory.of('full'), userEvent: 'input.format', scrollIntoView: true };
  const next = state.update(spec).state;
  const after = parse(next);
  if (!after) return SAID.slow;
  return holds(before, found, spotIn(next, after), wanted(before, what)) ? spec : SAID.failed;
}
