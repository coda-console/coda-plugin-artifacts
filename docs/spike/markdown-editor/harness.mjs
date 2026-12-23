// 验证页的入口：真编辑器接同步核心和页面里的假服务端，把开关和读数挂在 window.h 上给 verify.mjs（和 wk.swift）用。
import { redo, undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { merge3 } from '../../../plugin/lib/text/merge.mjs';
import { changesBetween, createSync, fromEditor } from '../../../plugin/lib/text/sync.mjs';
import { createMarkdownEditor } from './cm.mjs';
import { memoryServer } from './server.mjs';

let current = null;

function start(raw, { delay = 30, idleMs = 200, maxMs = 1000, undoRemote = false, ignoreComposing = false, synced = true } = {}) {
  current?.sync?.dispose();
  current?.view.destroy();
  const server = memoryServer(raw, { delay: () => delay });
  const seen = { composition: [], applied: 0 };
  let sync = null;
  const { view, editor } = createMarkdownEditor({
    parent: document.body, doc: raw, undoRemote,
    onEdit: () => sync?.edited(),
    onComposed: () => sync?.composed(),
  });
  for (const type of ['compositionstart', 'compositionend']) view.contentDOM.addEventListener(type, () => seen.composition.push(type));
  if (synced) {
    const guarded = {
      ...editor,
      // ignoreComposing 只做反面对照：让同步核心以为没在组字。
      composing: () => !ignoreComposing && editor.composing(),
      apply: (changes, meta) => {
        seen.applied += 1;
        editor.apply(changes, meta);
      },
    };
    sync = createSync({ editor: guarded, transport: server.transport('page'), initial: server.now(), origin: 'page', idleMs, maxMs });
    server.subscribe((event) => sync.remote(event));
  }
  current = { view, editor, server, sync, seen };
  view.focus();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];

window.h = {
  start,
  sleep,
  text: () => current.view.state.doc.toString(),
  server: () => current.server.now().text,
  state: () => current.sync.state(),
  selection: () => [current.view.state.selection.main.anchor, current.view.state.selection.main.head],
  select: (anchor, head = anchor) => current.view.dispatch({ selection: { anchor, head } }),
  composing: () => current.editor.composing(),
  composition: () => current.seen.composition,
  applied: () => current.seen.applied,
  /** 远端改动：把第一处 `find` 换成 `replace`。经服务端的事件到同步核心。 */
  agent(find, replace, actor = 'agent') {
    current.server.edit((text) => {
      if (!text.includes(find)) throw new Error(`没有「${find}」`);
      return text.replace(find, () => replace);
    }, actor);
  },
  /** 不经同步核心，直接把远端改动套进编辑器。 */
  direct(from, to, insert) {
    current.editor.apply([{ from, to, insert }], { actor: 'agent' });
  },
  undo: () => undo(current.view),
  redo: () => redo(current.view),
  undoDepth: () => undoDepth(current.view.state),
  /** 等到同步核心说都存好了、两边一样。 */
  async saved(timeout = 8000) {
    const until = performance.now() + timeout;
    while (performance.now() < until) {
      if (current.sync.state().status === 'saved' && current.view.state.doc.toString() === current.server.now().text.replace(/\r\n?/g, '\n')) {
        await sleep(120);
        if (current.sync.state().status === 'saved') return true;
      }
      await sleep(30);
    }
    return false;
  },
  /** 视口最上面那一行是第几行、它离视口顶多远。 */
  top() {
    const block = current.view.lineBlockAtHeight(current.view.scrollDOM.scrollTop);
    return { line: current.view.state.doc.lineAt(block.from).text, offset: Math.round(current.view.scrollDOM.scrollTop - block.top), scrollTop: Math.round(current.view.scrollDOM.scrollTop) };
  },
  scrollTo(position) {
    current.view.dispatch({ effects: EditorView.scrollIntoView(position, { y: 'start' }) });
  },
  // ---- 大文件的耗时 ----
  /** 开始记每个按键：handled 是按键到 DOM 改完且排过版的时间，frame 是到下一帧的时间。 */
  watchKeys() {
    const samples = { handled: [], frame: [] };
    let started = 0;
    addEventListener('keydown', () => (started = performance.now()), true);
    current.view.contentDOM.addEventListener('input', () => {}, true);
    const observer = new MutationObserver(() => {
      if (!started) return;
      const at = started;
      started = 0;
      void current.view.contentDOM.offsetHeight;
      samples.handled.push(performance.now() - at);
      requestAnimationFrame(() => setTimeout(() => samples.frame.push(performance.now() - at)));
    });
    observer.observe(current.view.contentDOM, { subtree: true, childList: true, characterData: true });
    current.samples = samples;
  },
  keyTimes() {
    const sum = (values) => ({ count: values.length, median: Number(percentile(values, 0.5).toFixed(1)), p95: Number(percentile(values, 0.95).toFixed(1)), max: Number(Math.max(...values).toFixed(1)) });
    return { handled: sum(current.samples.handled), frame: sum(current.samples.frame) };
  },
  /** 同步核心在主线程上做的几件事各要多久（毫秒，跑 5 次取中位数）。 */
  syncTimes(raw) {
    const local = raw.replace(/\r\n?/g, '\n');
    const middle = local.indexOf('\n', local.length >> 1) + 1;
    const mine = `${local.slice(0, middle)}人加的一句。${local.slice(middle)}`;
    const theirs = `${local.slice(0, middle >> 1)}助手加的一句。${local.slice(middle >> 1)}`;
    const time = (run) => {
      const values = [];
      for (let i = 0; i < 5; i += 1) {
        const at = performance.now();
        run();
        values.push(performance.now() - at);
      }
      return Number(percentile(values, 0.5).toFixed(1));
    };
    return {
      text: time(() => current.view.state.doc.toString()),
      fromEditor: time(() => fromEditor(raw, mine)),
      merge3: time(() => merge3(local, mine, theirs)),
      changesBetween: time(() => changesBetween(mine, merge3(local, mine, theirs).text)),
    };
  },
};
