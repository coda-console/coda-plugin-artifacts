// CodeMirror 6 上的 Markdown 源码编辑器，和它接同步核心（plugin/lib/text/sync.mjs）的那一层。
// 只用 Markdown 的解析器（@lezer/markdown），不带 HTML、JS、CSS 的语法，打包小四成。
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Language, HighlightStyle, defineLanguageFacet, syntaxHighlighting } from '@codemirror/language';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { GFM, parser } from '@lezer/markdown';

/** 标在远端改动的事务上：值是 { actor }。 */
export const Remote = Annotation.define();

const language = new Language(defineLanguageFacet({}), parser.configure(GFM), [], 'markdown');
const highlight = HighlightStyle.define([
  { tag: tags.heading1, class: 'md-h md-h1' },
  { tag: tags.heading2, class: 'md-h md-h2' },
  { tag: tags.heading, class: 'md-h' },
  { tag: tags.processingInstruction, class: 'md-mark' },
  { tag: tags.strong, class: 'md-strong' },
  { tag: tags.emphasis, class: 'md-em' },
  { tag: tags.strikethrough, class: 'md-del' },
  { tag: tags.link, class: 'md-link' },
  { tag: tags.url, class: 'md-url' },
  { tag: tags.monospace, class: 'md-code' },
  { tag: tags.quote, class: 'md-quote' },
  { tag: tags.contentSeparator, class: 'md-mark' },
]);

/** 只读地显示一份文字用的扩展（看面板效果时盖在上面的那一份）：样子和编辑器一样，不能改、拿不到焦点。 */
export const previewExtensions = () => [EditorView.lineWrapping, language, syntaxHighlighting(highlight), EditorState.readOnly.of(true), EditorView.editable.of(false)];

/**
 * 回答 { view, editor }。`editor` 是同步核心要的那个接口；`onEdit` 在人改了字时调。
 * `undoRemote`：只给验证用的反面对照——远端改动也记进撤销。
 */
export function createMarkdownEditor({ parent, doc, extensions = [], onEdit = () => {}, onComposed = () => {}, undoRemote = false }) {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        EditorView.lineWrapping,
        language,
        syntaxHighlighting(highlight),
        EditorView.contentAttributes.of({ 'aria-label': '正文', spellcheck: 'false', autocapitalize: 'off' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && update.transactions.some((tr) => tr.docChanged && !tr.annotation(Remote))) onEdit(update);
        }),
        ...extensions,
      ],
    }),
  });
  const composing = () => view.composing || view.compositionStarted;
  // 组字结束后 CodeMirror 还要收一轮 DOM 改动，等它说不在组字了再告诉同步核心。
  const composed = () => setTimeout(() => (composing() ? composed() : onComposed()), 60);
  view.contentDOM.addEventListener('compositionend', composed);
  const editor = {
    text: () => view.state.doc.toString(),
    composing,
    apply: (changes, meta) => view.dispatch({
      changes,
      annotations: undoRemote ? [Remote.of(meta)] : [Remote.of(meta), Transaction.addToHistory.of(false)],
    }),
    replace: (from, to, insert) => view.dispatch({ changes: { from, to, insert }, userEvent: 'input.resolve' }),
  };
  return { view, editor };
}
