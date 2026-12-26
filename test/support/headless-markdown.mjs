// 没有页面的文档编辑器：正文、撤销历史、列表回车、批注跟随用的都是编辑器自己的源码（vendor/open-artifacts/packages/markdown-editor）
// 和真的 CodeMirror 状态（codemirror/，从锁定的依赖里抄来）；只有画面没有。
import { registerHooks } from 'node:module';

const SOURCE = new URL('../../vendor/open-artifacts/packages/markdown-editor/src/', import.meta.url);
const COPIES = new URL('./codemirror/', import.meta.url);
const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
// 历史里只有挂页面事件那一处用到 view；列表回车要看语法树，这里当作都不在代码块里。
const PLACES = {
  '@codemirror/state': new URL('state.mjs', COPIES).href,
  '@codemirror/commands': new URL('commands.mjs', COPIES).href,
  '@marijn/find-cluster-break': new URL('find-cluster-break.mjs', COPIES).href,
  '@codemirror/view': stub('export const EditorView = { domEventHandlers: () => [] }, Direction = {};'),
  '@codemirror/language': stub(`const none = () => { throw new Error('没有页面时用不到'); };
export const IndentContext = none, getIndentation = none, indentString = none, matchBrackets = none, getIndentUnit = none, indentUnit = none;
export const syntaxTree = () => ({ resolveInner: () => ({ name: '', parent: null }) });`),
  '@lezer/common': stub('export const NodeProp = null;'),
};
const hooks = registerHooks({
  resolve: (name, context, next) => (Object.hasOwn(PLACES, name) ? { url: PLACES[name], format: 'module', shortCircuit: true } : next(name, context)),
});
const load = (file) => import(new URL(file, SOURCE).href);
const [own, original, { EditorState, Transaction }, changes, { nextItem }, { draftSlot, createTracker }, { intact, placing }, { post }] = await Promise.all([
  load('history.ts'), import('@codemirror/commands'), import('@codemirror/state'), load('changes.ts'), load('lists.ts'), load('tracker.ts'), load('placing.ts'), load('posting.ts'),
]);
hooks.deregister();

const { Adopted, Remote, arriving, hunksOf, keeping, steps, stepsWatcher, typed } = changes;
export { draftSlot, createTracker, intact, post };
/** 撤销历史两份：编辑器自己带的、`@codemirror/commands` 原来的。直接对着状态核对时用。 */
export const histories = { own, original, changes, EditorState, Transaction };

/**
 * `now()`：这一刻的毫秒数（撤销按它把连着打的字并成一步）。`onChange({ mine, adopted, spans, hunks, before, after })`：正文改了，和 document.tsx 听到的一样。
 * 回答 { port（交给 text 能力）, text(), type(from, to, insert), enter(at), undo(), redo(), steps(), composing }。
 */
export function headlessEditor(doc, { now, tools, onChange }) {
  const place = placing();
  let state = EditorState.create({ doc, extensions: [own.history(), typed, place.extension] });
  let composing = false;
  let batches = 0;
  /** 和编辑器视图一样收：一条现成的事务、一串（挪采纳的位置时），或几个事务说明。一次派发只报一次改动。 */
  const dispatch = (...specs) => {
    const list = Array.isArray(specs[0]) ? specs[0] : [specs[0] instanceof Transaction ? specs[0] : state.update(...specs, { annotations: Transaction.time.of(now()) })];
    const before = state;
    batches += 1;
    state = list.at(-1).state;
    place.noticed(list);
    if (list.some((tr) => tr.docChanged) && !state.doc.eq(before.doc)) {
      const whole = list.slice(1).reduce((all, tr) => all.compose(tr.changes), list[0].changes);
      const spans = []; // 和 editor.ts 交给宿主的一样
      whole.iterChanges((from, to, start, end) => spans.push([from, to, end - start]));
      onChange({ spans, mine: list.some((tr) => tr.docChanged && !tr.annotation(Remote)), edited: list.some((tr) => tr.docChanged && !tr.annotation(Remote) && !tr.annotation(Adopted)), adopted: list.some((tr) => tr.annotation(Adopted)), hunks: hunksOf(whole, before.doc, state.doc, tools), before: before.doc.toString(), after: state.doc.toString() });
    }
    stepped();
    place.turned(target(), list);
  };
  // 按钮最后一次听说的样子：和 document.tsx 用的是同一个，每一批事务之后看一遍。
  let told = { undo: false, redo: false };
  const stepped = stepsWatcher(() => steps.state(target()), () => void (told = steps.state(target())));
  const target = () => ({ get state() { return state; }, get composing() { return composing; }, dispatch });
  return {
    text: () => state.doc.toString(),
    type: (from, to, insert, userEvent = insert === '' ? 'delete.backward' : 'input.type') => dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent }),
    /** 一次改好几处。 */
    edit: (changes) => dispatch({ changes, userEvent: 'input' }),
    enter(at) {
      dispatch({ selection: { anchor: at } });
      dispatch(nextItem(state) ?? { changes: { from: at, insert: '\n' }, selection: { anchor: at + 1 }, userEvent: 'input' });
    },
    undo: () => steps.undo(target()),
    redo: () => steps.redo(target()),
    steps: () => steps.state(target()),
    select: (anchor, head = anchor) => dispatch({ selection: { anchor, head } }),
    selection: () => ({ anchor: state.selection.main.anchor, head: state.selection.main.head }),
    told: () => told,
    /** 派发过几批。 */
    batches: () => batches,
    get composing() { return composing; },
    set composing(value) { composing = value; },
    port: {
      text: () => state.doc.toString(),
      composing: () => composing,
      apply(list, meta) {
        if (composing) throw new Error('组字中套了别处的改动');
        dispatch(arriving(state, list, meta.actor ?? null, meta.missed));
      },
      replace: (...change) => dispatch(keeping(...change)),
      holding: (on) => place.holding(target(), on),
      step: (changes, own, result, turns) => place.step(target(), changes, own, result, turns),
      keep: (there, top) => place.keep(target(), there, top),
      recheck: () => place.recheck(target()),
    },
  };
}
