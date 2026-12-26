// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正文：CodeMirror 6 上的 Markdown 源码编辑。只用 Markdown 的解析器（@lezer/markdown），不带 HTML、JS、CSS 的语法，打包小四成。
 */
import { defaultKeymap } from '@codemirror/commands';
import { HighlightStyle, Language, defineLanguageFacet, syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec, type Extension, type StateCommand } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { GFM, parser } from '@lezer/markdown';
import type { TextEditorPort, TextSpan } from '@openartifactsai/runtime';
import { Adopted, Remote, arriving, isPlacing, keeping, typed, waits } from './changes.ts';
import { history, historyKeymap, redo, undo, undoSelection } from './history.ts';
import { continueList } from './lists.ts';
import { placing } from './placing.ts';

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

/** 正文长什么样：折行、语法颜色。只读的那几份（旧版本、看效果）也用它，字和行对得上。 */
export const look: Extension = [EditorView.lineWrapping, language, syntaxHighlighting(highlight)];

/** 这一下撤销、重做不照常做：提交还没回来（不响应），或停在一个要等的占位上（记下或取消这一下，见 placing.ts）。 */
function stopped(view: EditorView, command: StateCommand): boolean {
  if (isPlacing(view.state)) return true;
  const places = view.state.facet(waits);
  if (command === redo) return places?.redo(view) ?? false;
  return (command === undo || command === undoSelection) && (places?.undo(view, command) ?? false);
}
/**
 * 历史的撤销事务不过事务过滤器，只能在入口上拦：按键和系统菜单、摇一摇发来的 `historyUndo` 在这里拦，外壳按钮、面板上的撤销键
 * 经 `steps` 拦。
 */
const guard: Extension = Prec.highest([
  keymap.of(historyKeymap.map(({ key, mac, linux, win, run }) => ({ key, mac, linux, win, run: (view: EditorView) => stopped(view, run as StateCommand) }))),
  EditorView.domEventHandlers({
    beforeinput(event, view) {
      if (!event.inputType.startsWith('history') || !stopped(view, event.inputType === 'historyRedo' ? redo : undo)) return false;
      event.preventDefault();
      return true;
    },
  }),
]);

export interface MarkdownEditorOptions {
  parent: HTMLElement;
  doc: string;
  extensions?: Extension;
  /** 人改了字（含撤销、重做、留哪一份）：换了哪几处，和改之前的字。同一批里掺着别处来的，说不清就不给。 */
  onEdit(spans?: TextSpan[], before?: () => string): void;
  /** 组字结束，字已经进了正文。 */
  onComposed(): void;
}

/** 建正文，回答视图和宿主的 text 能力要的那个接口。 */
export function createEditor({ parent, doc, extensions = [], onEdit, onComposed }: MarkdownEditorOptions): { view: EditorView; port: TextEditorPort } {
  const place = placing();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        typed,
        place.extension,
        guard,
        keymap.of([{ key: 'Enter', run: continueList }, ...historyKeymap, ...defaultKeymap]),
        look,
        // CodeMirror 自带的话里，这里用得到的只有这一句（删掉选中的字时读屏念）。
        EditorState.phrases.of({ 'Selection deleted': '选中的字已删除' }),
        EditorView.contentAttributes.of({ 'aria-label': '正文', spellcheck: 'false', autocapitalize: 'off' }),
        EditorView.updateListener.of((update) => {
          place.noticed(update.transactions);
          // 等听改动的都听过这一笔再补（补的是另一笔改动）。
          if (place.due() || update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))) queueMicrotask(() => place.turned(view, update.transactions));
          const changed = update.transactions.filter((tr) => tr.docChanged);
          const own = changed.filter((tr) => !tr.annotation(Remote) && !tr.annotation(Adopted));
          if (own.length === 0) return;
          if (own.length < changed.length) return void onEdit();
          const spans: TextSpan[] = [];
          update.changes.iterChanges((from, to, start, end) => void spans.push([from, to, end - start]));
          onEdit(spans, () => update.startState.doc.toString());
        }),
        extensions,
      ],
    }),
  });
  const composing = (): boolean => view.composing || view.compositionStarted;
  // 组字结束后 CodeMirror 还要收一轮 DOM 改动，等它说不在组字了再告诉宿主。
  const composed = (): void => {
    setTimeout(() => {
      if (!view.dom.isConnected) return;
      if (composing()) composed();
      else {
        // 组字时挪不了撤销历史，留到现在的。
        place.turned(view, []);
        onComposed();
      }
    }, 60);
  };
  view.contentDOM.addEventListener('compositionend', composed);
  return {
    view,
    port: {
      text: () => view.state.doc.toString(),
      composing,
      apply: (changes, meta) => view.dispatch(arriving(view.state, changes, meta.actor ?? null, meta.missed)),
      replace: (from, to, insert) => view.dispatch(keeping(from, to, insert)),
      // 单独一步：撤销一次退掉整次采纳，不和前后打的字并在一起；提交途中打过字的，这一步放在那些字下面。
      holding: (on) => place.holding(view, on),
      step: (changes, own, result, turns) => place.step(view, changes, own, result, turns),
      keep: (there, top) => place.keep(view, there, top),
      recheck: () => place.recheck(view),
    },
  };
}
