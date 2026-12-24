// 批注里那块能调的面板，正文这一侧：算、看效果、采纳、还原。
// - 面板控件就是白板用的 TunePanel（vendor 里的 React 组件）和它的样式，这里只接线；
// - 算法是产品里那一份（proposal/kits/markdown.mjs），在 Worker 里跑（proposal/sandbox.mjs）；
// - 看效果画在另一份只读的编辑器上，盖在真的那份上面：真的那份一个字不动，撤销、同步、光标都不受影响。
import { isolateHistory, redo, undo } from '@codemirror/commands';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { BlockType, Decoration, EditorView, WidgetType } from '@codemirror/view';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { applyWrites } from '../../../../plugin/lib/proposal/apply.mjs';
import { markdownKit } from '../../../../plugin/lib/proposal/kits/markdown.mjs';
import { createRunner } from '../../../../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, coerceInputs, defaultInputs, isEnabled } from '../../../../plugin/lib/proposal/schema.mjs';
import { locate } from '../../../../plugin/lib/text/anchor.mjs';
import { diff, lines, textHunks, mapStart } from '../../../../plugin/lib/text/diff.mjs';
import { changesBetween } from '../../../../plugin/lib/text/sync.mjs';
import { TunePanel } from '../../../../vendor/open-artifacts/packages/editor-kit/src/collab/TunePanel.tsx';
import { COMMENTS_CSS } from '../../../../vendor/open-artifacts/packages/editor-kit/src/collab/cds/comments-css.ts';
import { previewExtensions } from '../cm.mjs';

const PATH = 'text/body';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function spawn(source) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => {
    terminate();
    URL.revokeObjectURL(url);
  };
  return worker;
}

// ---- 只读那一份上的标记 ----

const setShown = StateEffect.define();
const shownMarks = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(setShown)) next = effect.value;
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 划掉的原文：`block` 时自己占几行，否则夹在行里。只画，不进只读那一份的文字（采纳的还是算出来的那份）。 */
class Struck extends WidgetType {
  constructor(text, block) {
    super();
    Object.assign(this, { text, block });
  }
  eq(other) {
    return other.text === this.text && other.block === this.block;
  }
  // 还没画出来时按行数估个高度，滚动位置不至于先偏一下。
  get estimatedHeight() {
    return this.block ? this.text.split('\n').length * 28 : -1;
  }
  toDOM() {
    const node = document.createElement(this.block ? 'div' : 'del');
    node.className = this.block ? 'tune-struck' : 'tune-struck-in';
    if (!this.block) node.textContent = this.text;
    else for (const line of this.text.split('\n')) {
      const row = node.appendChild(document.createElement('div'));
      if (/^#{1,6} /.test(line)) row.className = 'md-h';
      row.appendChild(document.createElement('del')).textContent = line;
    }
    return node;
  }
}

/**
 * 改过的地方：换了、多了的字上底色。删掉的两种画法（`deleted`）：
 * `'gap'` 在接缝那一行的左边画一小截短线；`'struck'` 把原文划掉留在原处（换掉的旧说法也一样）。
 */
function changeMarks(state, before, after, comments, conflicts, deleted) {
  const out = [];
  const { doc } = state;
  const a = lines(before);
  const b = lines(after);
  const starts = [0];
  for (const line of b) starts.push(starts.at(-1) + line.length);
  const mark = (from, to) => to > from && out.push(Decoration.mark({ class: 'tune-new' }).range(from, to));
  const struck = deleted === 'struck';
  /** 短线画在 `at` 那一行上边；`at` 在文末时画在最后一行下边。 */
  const seam = (at) => {
    const below = at < doc.length || doc.length === 0;
    out.push(Decoration.line({ class: below ? 'tune-gap' : 'tune-gap-end' }).range(doc.lineAt(at).from));
  };
  /** 整行删掉的原文，插在第 `bs` 行前面；两头的空行不画。 */
  const strike = (from, to, bs) => {
    const text = a.slice(from, to).join('').replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, '').replace(/\r/g, '');
    if (text === '') return false;
    const at = Math.min(starts[bs], doc.length);
    const side = at < doc.length || doc.length === 0 ? -1 : 1;
    out.push(Decoration.widget({ widget: new Struck(text, true), block: true, side }).range(at));
    return true;
  };
  const inline = (at, text) => text !== '' && out.push(Decoration.widget({ widget: new Struck(text, false), side: -1 }).range(at));
  for (const hunk of diff(a, b)) {
    if (hunk.bs === hunk.be) {
      if (!struck || !strike(hunk.as, hunk.ae, hunk.bs)) seam(Math.min(starts[hunk.bs], doc.length));
      continue;
    }
    // 一行对一行的标换掉的那一截（从第一处到最后一处连成一段：按字比出来的零碎标记看着花）；整段进来的整行标。
    const paired = hunk.ae - hunk.as === hunk.be - hunk.bs;
    if (struck && !paired) strike(hunk.as, hunk.ae, hunk.bs);
    for (let k = 0; k < hunk.be - hunk.bs; k += 1) {
      const start = starts[hunk.bs + k];
      const line = b[hunk.bs + k].replace(/\n$/, '');
      const old = paired ? a[hunk.as + k].replace(/\n$/, '') : null;
      const changed = paired ? textHunks(old, line) : null;
      if (!changed) {
        if (struck && paired) strike(hunk.as + k, hunk.as + k + 1, hunk.bs + k);
        mark(start, start + line.length);
      } else if (changed.every((one) => one.newStart === one.newEnd)) {
        // 行里只删了字（删一段里的几句）：新的那份上没有可上底色的地方。
        if (!struck) {
          if (changed.length > 0) seam(start);
        } else for (const one of changed) inline(start + one.newStart, old.slice(one.oldStart, one.oldEnd));
      } else {
        if (struck) inline(start + changed[0].newStart, old.slice(changed[0].oldStart, changed.at(-1).oldEnd));
        mark(start + changed[0].newStart, start + changed.at(-1).newEnd);
      }
    }
  }
  for (const { at, id } of comments) out.push(Decoration.mark({ class: 'mark-comment', attributes: { 'data-thread': id } }).range(at.start, at.end));
  // 还没处理的冲突照样标着两份各是哪几行（处理它的按钮只在真的那份上）。
  for (const { side, at, length } of conflicts) {
    for (let line = doc.lineAt(at); ; line = doc.line(line.number + 1)) {
      out.push(Decoration.line({ class: `conflict ${side}` }).range(line.from));
      if (line.to >= at + length || line.number === doc.lines) break;
    }
  }
  return Decoration.set(out, true);
}

/**
 * `view`：真的编辑器；`host`：它的外层（只读那份盖在这上面）；`onShown()`：看效果开始、变了、结束；
 * `onLeave(position)`：人点了正文，要回到真的文档（位置是真文档里的）。
 */
// 那份样式是 Tailwind 编出来的，边框和阴影靠 @property 给初值，而 shadow root 里的 @property 不生效。
// 白板页面自己也用 Tailwind，全局已经声明过；别的页面要在文档上补一份。
function declareProperties() {
  if (document.querySelector('style[data-tune-properties]')) return;
  const style = document.createElement('style');
  style.dataset.tuneProperties = '';
  style.textContent = (COMMENTS_CSS.match(/@property\s+--[\w-]+\s*\{[^}]*\}/g) ?? []).join('\n');
  document.head.append(style);
}

export function createTune({ view, host, comments, conflicts, onShown, onLeave }) {
  const overlay = document.createElement('div');
  overlay.className = 'tune-view';
  overlay.hidden = true;
  host.append(overlay);
  let ghost = null; // 只读的那一份
  let shown = null; // 画着的效果 { base, text, inputs }
  let deleted = 'gap'; // 删掉的内容怎么画，见 changeMarks
  let scrolled = false; // 看效果时人自己滚过
  const panels = new Map(); // 批注线程 → 面板
  let active = null;

  // ---- 读位置：认住一行两边都有的字，让它留在屏幕上原来的高度，不按像素 ----
  // 一行的字本身在哪：划掉的原文是挂在行前行后的块，不算进这一行的位置。
  const textTop = (editor, at) => {
    const block = editor.lineBlockAt(at);
    return (Array.isArray(block.type) ? block.type.find((part) => part.type === BlockType.Text) ?? block : block).top;
  };
  const topOf = (editor) => {
    const top = editor.scrollDOM.scrollTop;
    if (top < 4) return null;
    const { doc } = editor.state;
    return { top, line: doc.lineAt(editor.lineBlockAtHeight(top - editor.documentPadding.top).from).number };
  };
  /** 要在改动之前叫（量的是现在的版面）；回答改完之后把滚动摆回去的函数。 */
  const keep = (editor, spot, to) => {
    if (!spot) return (target) => void (target.scrollDOM.scrollTop = 0);
    const { doc } = editor.state;
    const hunks = diff(lines(doc.toString()), lines(to));
    // 第 i 行（从 0 数）改完是第几行；改掉、删掉的回答 null。
    const moved = (i) => {
      let shift = 0;
      for (const hunk of hunks) {
        if (i < hunk.as) break;
        if (i < hunk.ae) return null;
        shift = hunk.be - hunk.ae;
      }
      return i + shift;
    };
    // 从最上面那一行往下找第一行留得下来的字，往下没有再往上找。
    const order = [];
    for (let n = spot.line; n <= doc.lines; n += 1) order.push(n);
    for (let n = spot.line - 1; n >= 1; n -= 1) order.push(n);
    const number = order.find((n) => doc.line(n).text.trim() !== '' && moved(n - 1) !== null);
    if (number === undefined) return () => {};
    const rel = textTop(editor, doc.line(number).from) + editor.documentPadding.top - spot.top;
    const after = moved(number - 1) + 1;
    // 编辑器量完版面后会照它自己记的那一行再挪一次滚动，所以等它这一轮做完（微任务，还没画到屏幕上）再摆。
    return (target) => target.requestMeasure({
      write: () => queueMicrotask(() => {
        const at = target.state.doc.line(Math.min(after, target.state.doc.lines)).from;
        target.scrollDOM.scrollTop = textTop(target, at) + target.documentPadding.top - rel;
      }),
      read: () => {},
    });
  };

  function draw(base, text, inputs) {
    const from = ghost ?? view;
    const restore = keep(from, topOf(from), text);
    const was = from.state.doc.toString();
    if (!ghost) {
      ghost = new EditorView({
        parent: overlay,
        state: EditorState.create({ doc: text, extensions: [...previewExtensions(), shownMarks] }),
      });
      overlay.hidden = false;
      scrolled = false;
      for (const type of ['wheel', 'touchmove']) ghost.scrollDOM.addEventListener(type, () => (scrolled = true), { passive: true });
      ghost.contentDOM.addEventListener('click', (event) => {
        const at = ghost.posAtCoords({ x: event.clientX, y: event.clientY }) ?? 0;
        onLeave(Math.min(mapStart(textHunks(ghost.state.doc.toString(), view.state.doc.toString()), at), view.state.doc.length));
      });
    } else {
      ghost.dispatch({ changes: changesBetween(was, text) });
    }
    const marked = comments().flatMap(({ id, anchor }) => {
      const at = locate(text, anchor);
      return at ? [{ id, at }] : [];
    });
    const real = view.state.doc.toString();
    const moved = textHunks(real, text);
    const clashing = conflicts().flatMap((conflict) => {
      const from = mapStart(moved, conflict.from);
      return ['mine', 'theirs'].flatMap((side) => {
        const wanted = conflict[side].replace(/\n$/, '');
        const at = wanted === '' ? -1 : text.indexOf(wanted, Math.max(0, from - 1));
        return at < 0 ? [] : [{ side, at, length: wanted.length }];
      });
    });
    ghost.dispatch({ effects: setShown.of(changeMarks(ghost.state, base, text, marked, clashing, deleted)) });
    restore(ghost);
    shown = { base, text, inputs };
    onShown();
  }

  function hide() {
    if (!ghost) return;
    // 看效果时人滚过，回来时停在同一处内容上；没滚过就不碰真的那份的滚动位置。
    if (scrolled) keep(ghost, topOf(ghost), view.state.doc.toString())(view);
    ghost.destroy();
    ghost = null;
    shown = null;
    overlay.hidden = true;
    onShown();
  }

  // ---- 面板 ----
  const rest = (panel) => ({ ...defaultInputs(panel.proposal), ...panel.adopted?.inputs });
  const textNow = () => view.state.doc.toString();
  /** 从哪份文字算：采纳之后没有别的改动时，从采纳之前的样子算，不会越叠越多。 */
  const originOf = (panel, text) => (panel.adopted && panel.adopted.after === text ? panel.adopted.before : text);

  function wordsOf(control, value) {
    if (control.kind === 'choice') return control.options.find((option) => option.value === value)?.label ?? '';
    if (control.kind === 'slider' && control.ends) {
      const part = (value - control.min) / (control.max - control.min);
      return `${control.label} ${part < 0.45 ? `偏${control.ends[0]}` : part > 0.55 ? `偏${control.ends[1]}` : '居中'}`;
    }
    return `${control.label} ${value}`;
  }
  function noteOf(panel) {
    if (panel.problem) return { text: panel.problem, tone: 'problem' };
    if (panel.news) return { text: panel.news };
    if (!panel.adopted || panel.dirty || panel.adopted.after !== textNow()) return null;
    return { text: `已采纳 · ${panel.proposal.controls.map((control) => wordsOf(control, panel.adopted.inputs[control.id])).filter(Boolean).slice(0, 3).join('，')}` };
  }

  function render(panel) {
    const { proposal, inputs } = panel;
    panel.root?.render(createElement(TunePanel, {
      title: proposal.title,
      controls: proposal.controls,
      inputs,
      presets: proposal.presets,
      note: noteOf(panel),
      isEnabled: (id) => isEnabled(proposal, id, inputs),
      canAdopt: active === panel && shown !== null && same(shown.inputs, inputs) && !panel.busy,
      canReset: panel.dirty || !same(inputs, rest(panel)),
      onInput: (id, value) => move(panel, { ...panel.inputs, [id]: value }),
      onPreset: (preset) => move(panel, { ...panel.inputs, ...preset }),
      onAdopt: () => adopt(panel),
      onReset: () => reset(panel),
      onKeyDown: (event) => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
        event.preventDefault();
        (event.shiftKey ? redo : undo)(view);
      },
    }));
  }

  function move(panel, inputs) {
    panel.inputs = coerceInputs(panel.proposal, inputs);
    panel.dirty = true;
    panel.news = null;
    render(panel);
    void compute(panel);
  }

  /** 按现在的正文和取值算一遍，画出来。回答算的结果；被更新的取值顶掉了回答 null。 */
  async function compute(panel) {
    panel.pending += 1;
    try {
      return await computeOnce(panel);
    } finally {
      panel.pending -= 1;
    }
  }
  async function computeOnce(panel) {
    const current = textNow();
    const from = originOf(panel, current);
    if (panel.loaded !== from) {
      panel.loaded = from;
      panel.runner.load({ proposal: panel.proposal, artifact: { docs: { [PATH]: { text: from } } } });
    }
    const inputs = panel.inputs;
    const result = await panel.runner.run(inputs);
    if (active !== panel || !panel.dirty || panel.inputs !== inputs) return null;
    if (textNow() !== current) return compute(panel); // 算的时候正文变了
    if (!result.ok) {
      if (result.reason === 'superseded' || result.reason === 'closed') return null;
      hide();
      panel.problem = `算不出来：${result.message}`;
      render(panel);
      return null;
    }
    panel.problem = null;
    const { changed } = applyWrites({ [PATH]: { text: from } }, result.writes, { isPath: (path) => path === PATH });
    const next = changed.get(PATH)?.text ?? from;
    if (next === current) hide();
    else draw(current, next, inputs);
    render(panel);
    return { current, next, from, inputs };
  }

  function reset(panel) {
    panel.inputs = rest(panel);
    panel.dirty = false;
    panel.news = null;
    panel.problem = null;
    hide();
    render(panel);
  }

  async function adopt(panel) {
    if (!shown || panel.busy) return;
    const seen = shown.text;
    panel.busy = true;
    render(panel);
    const effect = await compute(panel);
    panel.busy = false;
    if (!effect || effect.next !== seen) {
      panel.news = '正文刚变了，效果已经重画，再看一眼';
      return render(panel);
    }
    const { current, next, from, inputs } = effect;
    const previous = panel.adopted;
    panel.adopted = { before: from, after: next, inputs, previous };
    panel.dirty = false;
    hide();
    // 一个事务：撤销一步退掉整次采纳，也不和前后打的字并成一步。
    view.dispatch({ changes: changesBetween(current, next), userEvent: 'input.tune', annotations: isolateHistory.of('full') });
    render(panel);
  }

  return {
    /** 这条批注带一块面板。 */
    add(thread, input) {
      const proposal = checkProposal(input);
      const panel = { thread, proposal, inputs: defaultInputs(proposal), pending: 0, dirty: false, busy: false, news: null, problem: null, adopted: null, loaded: null, root: null, element: null, runner: createRunner({ spawn, kit: markdownKit }) };
      panels.set(thread, panel);
    },
    /** 气泡打开某条批注时：回答它的面板节点（没有面板回答 null），并接着画上次调到的样子。 */
    open(thread) {
      const panel = panels.get(thread);
      if (active !== panel) this.close();
      if (!panel) return null;
      if (!panel.element) {
        panel.element = document.createElement('div');
        panel.element.className = 'tune-host';
        const shadow = panel.element.attachShadow({ mode: 'open' });
        declareProperties();
        const style = document.createElement('style');
        style.textContent = COMMENTS_CSS;
        const root = document.createElement('div');
        root.className = 'cds-root';
        root.dataset.density = 'comfortable';
        root.dataset.platform = 'web';
        root.style.setProperty('--cds-rem-scale', '1');
        const media = matchMedia('(prefers-color-scheme: dark)');
        const theme = () => (root.dataset.mode = media.matches ? 'dark' : 'light');
        media.addEventListener('change', theme);
        theme();
        shadow.append(style, root);
        panel.root = createRoot(root);
      }
      active = panel;
      panel.news = null;
      render(panel);
      // 和白板面板自己的规则一样（组件里那条认不到 shadow root 外面的气泡）：面板露不全、又不在顶上三分之一时才往下卷，卷得尽量少。
      requestAnimationFrame(() => {
        const card = panel.element.closest('.card');
        if (!card) return;
        const [box, view] = [panel.element.getBoundingClientRect(), card.getBoundingClientRect()];
        const head = card.querySelector('.card-head').offsetHeight;
        const above = box.top - view.top - head;
        if (box.bottom > view.bottom && above > (view.height - head) / 3) card.scrollTop += Math.min(box.bottom - view.bottom, above);
      });
      if (panel.dirty) void compute(panel);
      return panel.element;
    },
    /** 气泡关了：正文恢复原样，面板记着取值。 */
    close() {
      active = null;
      hide();
    },
    /** 正文变了。`mine`：是人自己打的。 */
    changed({ mine }) {
      if (!active) return;
      if (mine) {
        // 一打字就回到真的文档。
        const tried = active.dirty;
        active.dirty = false;
        hide();
        if (tried) {
          active.inputs = rest(active);
          active.news = '正文在改，效果先收起了';
        }
        return render(active);
      }
      if (active.dirty) {
        const panel = active;
        const drawn = shown !== null;
        void compute(panel).then((effect) => {
          if (!effect || !drawn) return;
          panel.news = '正文变了，效果已按现在的样子重算';
          render(panel);
        });
        return;
      }
      // 撤销、重做过采纳：控件跟着回到那时的取值。
      const text = textNow();
      for (let one = active.adopted; one; one = one.previous) {
        if (one.after === text) break;
        if (one.before !== text) continue;
        active.undone = one;
        active.adopted = one.previous;
        active.inputs = rest(active);
        return render(active);
      }
      if (active.undone?.after === text) {
        active.adopted = active.undone;
        active.undone = null;
        active.inputs = rest(active);
      }
      render(active);
    },
    /** 样子里比两种画法用：换一种，正在看的效果当场重画。 */
    showDeleted(mode) {
      deleted = mode;
      if (shown) draw(shown.base, shown.text, shown.inputs);
    },
    /** 看效果时的文字（没在看为 null）：渲染预览用。 */
    shownText: () => shown?.text ?? null,
    state: () => (active ? { pending: active.pending, inputs: active.inputs, dirty: active.dirty, showing: shown !== null, adopted: active.adopted?.inputs ?? null } : null),
  };
}
