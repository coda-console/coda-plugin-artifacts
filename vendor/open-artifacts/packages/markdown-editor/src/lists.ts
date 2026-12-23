// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 列表里回车接着下一项。只管这一件：别的缩进、续行照旧。 */
import { syntaxTree } from '@codemirror/language';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { Command } from '@codemirror/view';

/** 缩进（连同引用的 `>`）、项目符号、符号后的空白、`[ ]`、内容。 */
const ITEM = /^((?:\s*>)*\s*)([-*+]|(\d{1,9})([.)]))([ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?(.*)$/;

/** 在列表项里回车要改什么；不归这里管回答 `null`。 */
export function nextItem(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection;
  if (ranges.length !== 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  const found = ITEM.exec(line.text);
  if (!found) return null;
  const [, indent = '', bullet = '', number, mark = '', gap = '', box, content = ''] = found;
  const start = line.to - content.length;
  if (main.head < start) return null;
  for (let node = syntaxTree(state).resolveInner(line.from + indent.length, 1); node.parent; node = node.parent) if (/Code/.test(node.name)) return null;
  // 空项：退出列表，引用还留着。
  if (content.trim() === '') return { changes: { from: line.from, to: line.to, insert: indent.trimEnd() === '' ? '' : `${indent.trimEnd()} ` }, userEvent: 'delete', scrollIntoView: true };
  const lead = `${indent}${number === undefined ? bullet : `${Number(number) + 1}${mark}`}${gap || ' '}${box ? '[ ] ' : ''}`;
  const rest = content.slice(main.head - start);
  const to = main.head + rest.length - rest.trimStart().length;
  const insert = `${state.lineBreak}${lead}`;
  return { changes: { from: main.head, to, insert }, selection: { anchor: main.head + insert.length }, userEvent: 'input', scrollIntoView: true };
}

export const continueList: Command = (view) => {
  if (view.composing || view.compositionStarted || view.state.readOnly) return false;
  const change = nextItem(view.state);
  if (change) view.dispatch(change);
  return change !== null;
};
