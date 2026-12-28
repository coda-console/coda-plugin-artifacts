// 文档底边命令的测试用：真的语法树（codemirror/ 里抄来的解析器，和编辑器同一套配置），`[`…`]` 标选中的字、`|` 标光标的写法。
import { registerHooks } from 'node:module';

const SOURCE = new URL('../../vendor/open-artifacts/packages/markdown-editor/src/chrome/', import.meta.url);
const COPIES = new URL('./codemirror/', import.meta.url);
const PLACES = {
  '@codemirror/state': 'state.mjs', '@marijn/find-cluster-break': 'find-cluster-break.mjs',
  '@codemirror/commands': 'commands.mjs', '@lezer/common': 'lezer-common.mjs', '@lezer/highlight': 'lezer-highlight.mjs', '@lezer/markdown': 'lezer-markdown.mjs',
};
// 编辑器自己的包按源码载（类型由 Node 剥掉）。
const LINKS = {
  '@openartifactsai/protocol/link-target': new URL('../../vendor/open-artifacts/packages/protocol/src/link-target.ts', import.meta.url).href,
  '@openartifactsai/editor-kit/paper/front-matter': new URL('../../vendor/open-artifacts/packages/editor-kit/src/paper/front-matter.ts', import.meta.url).href,
  '@openartifactsai/editor-kit/tune/outline': new URL('../../vendor/open-artifacts/packages/editor-kit/src/tune/outline.ts', import.meta.url).href,
};
// 撤销历史只在挂页面事件那一处用到 view，缩进那几条命令才用到 language：这里都走不到。
const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS = {
  '@codemirror/view': stub('export const EditorView = { domEventHandlers: () => [] }, Direction = {};'),
  '@codemirror/language': stub('export const IndentContext = null, getIndentation = null, indentString = null, matchBrackets = null, getIndentUnit = null, indentUnit = null, syntaxTree = null;'),
};
const hooks = registerHooks({
  resolve: (name, context, next) => Object.hasOwn(LINKS, name) ? next(LINKS[name], context) : (Object.hasOwn(STUBS, name) ? { url: STUBS[name], format: 'module', shortCircuit: true } : Object.hasOwn(PLACES, name) ? { url: new URL(PLACES[name], COPIES).href, format: 'module', shortCircuit: true } : next(name, context)),
});
const own = (file) => import(new URL(file, SOURCE).href);
const [format, bar, presses, paragraphs, outlines, { history, redo, undo }, { ChangeSet, EditorState, Text }, { GFM, parser }] = await Promise.all([
  own('format.ts'), own('bar.ts'), own('press.ts'), own('../paragraphs.ts'), own('../outlines.ts'), own('../history.ts'), import('@codemirror/state'), import('@lezer/markdown'),
]);
hooks.deregister();
export { bar, format, outlines, paragraphs };

const language = parser.configure(GFM);
export const parse = (text) => language.parse(text);
export const spotOf = (text, from, to = from) => ({ doc: Text.of(text.split('\n')), tree: parse(text), from, to });

/** `‹`、`›` 括着选中的字，`¦` 是光标；一个都没有时光标在最前。 */
export function marked(source) {
  const caret = source.indexOf('¦');
  if (caret >= 0) return { text: source.replace('¦', ''), from: caret, to: caret };
  const from = Math.max(0, source.indexOf('‹'));
  const to = source.indexOf('›');
  return { text: source.replace(/[‹›]/g, ''), from, to: to < 0 ? from : to - 1 };
}
export const shown = (text, from, to) => (from === to ? `${text.slice(0, from)}¦${text.slice(from)}` : `${text.slice(0, from)}‹${text.slice(from, to)}›${text.slice(to)}`);

/** 改一次：真的变更集收得下（按先后、不重叠），回答改完的字和选区。 */
export function applied({ text, from, to }, edit) {
  if (edit === null || typeof edit === 'string') return { text, from, to, said: edit };
  const changes = ChangeSet.of(edit.changes, text.length);
  const after = changes.apply(Text.of(text.split('\n'))).toString();
  const { anchor, head } = edit.selection;
  if (!(anchor >= 0 && head >= 0 && Math.max(anchor, head) <= after.length)) throw new Error('选区出界了');
  return { text: after, from: Math.min(anchor, head), to: Math.max(anchor, head), said: null };
}
/** `source` 点一下以后的样子（同一种写法）；没改成的回答那句话，或 null。 */
export function clicked(source, act, ...rest) {
  const at = marked(source);
  const after = applied(at, format[act](spotOf(at.text, at.from, at.to), ...rest));
  return after.said ?? (after.text === at.text && act !== 'noop' ? null : shown(after.text, after.from, after.to));
}
export const stateOf = (source) => {
  const { text, from, to } = marked(source);
  return format.formatAt(spotOf(text, from, to));
};

/**
 * 看得见的每个字（空白不算）是什么样，从语法树里现数，不用被测的东西：{ char, at, bold, whole, em, del, code, link, level, list, quote, block }。
 * `block`：在第几块里（段、标题、格、代码块），两个字的 `block` 一样就是连在一段里。
 */
export function visible(text) {
  const out = [];
  const tree = parse(text);
  const hidden = /^(?:HeaderMark|QuoteMark|ListMark|TaskMarker|EmphasisMark|StrikethroughMark|CodeMark|CodeInfo|LinkMark|LinkTitle|LinkLabel|LinkReference|TableDelimiter|HTMLBlock|HorizontalRule)$/;
  const walk = (node, style) => {
    if (hidden.test(node.name) || (node.name === 'URL' && node.parent.name === 'Link')) return;
    const next = { ...style };
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
    if (heading) next.level = Number(heading[1]);
    if (heading || /^(?:Paragraph|TableCell|FencedCode|CodeBlock|Task)$/.test(node.name)) next.block = `${node.name}@${node.from}`;
    if (node.name === 'ListItem') next.list += 1;
    if (node.name === 'Blockquote') next.quote += 1;
    if (node.name === 'StrongEmphasis') next.bold = true;
    if (node.name === 'Emphasis') next.em = true;
    if (node.name === 'Strikethrough') next.del = true;
    if (/^(?:Image|URL|Autolink)$/.test(node.name)) next.whole = true;
    if (/^(?:InlineCode|FencedCode|CodeBlock)$/.test(node.name)) next.code = true;
    if (node.name === 'Link' || node.name === 'Autolink') next.link = text.slice(node.getChild('URL')?.from ?? 0, node.getChild('URL')?.to ?? 0);
    let at = node.from;
    const put = (to) => {
      for (; at < to; at += 1) if (!/\s/.test(text[at])) out.push({ char: text[at], at, ...next });
    };
    for (let child = node.firstChild; child; child = child.nextSibling) {
      put(child.from);
      if (child.name === 'Escape') out.push({ char: text[child.from + 1], at: child.from + 1, ...next });
      else walk(child, next);
      at = child.to;
    }
    put(node.to);
  };
  walk(tree.topNode, { bold: false, whole: false, em: false, del: false, code: false, link: null, level: 0, list: 0, quote: 0, block: '' });
  return out;
}

/** 带真的撤销历史的一份正文：`press(what)` 点一下（照编辑器那样先算、再看成没成、再派发），回答没做成的那句话或 null。 */
export function pressing(source, { backwards = false, slow = false } = {}) {
  const at = marked(source);
  let state = EditorState.create({ doc: at.text, selection: backwards ? { anchor: at.to, head: at.from } : { anchor: at.from, head: at.to }, extensions: [history()] });
  const dispatch = (tr) => void (state = tr.state ?? tr);
  const run = (command) => command({ state, dispatch });
  return {
    press(what) {
      const found = presses.press(state, what, (now) => (slow ? null : parse(now.doc.toString())));
      if (found === null || typeof found === 'string') return found;
      state = state.update(found).state;
      return null;
    },
    type(insert) {
      const { from, to } = state.selection.main;
      state = state.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.type' }).state;
    },
    undo: () => run(undo),
    redo: () => run(redo),
    text: () => state.doc.toString(),
    selection: () => state.selection.main,
    shown: () => shown(state.doc.toString(), state.selection.main.from, state.selection.main.to),
    format: () => format.formatAt(presses.spotIn(state, parse(state.doc.toString()))),
  };
}
export const { SAID } = presses;
