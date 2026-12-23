// 能点的样子：真编辑器、真同步核心、真的锚和三方合并，服务端和「助手」是页面里假的。
// 产品界面里只有产品自己的字；最上面那条虚线框里的按钮是预览用的。
import { undoDepth } from '@codemirror/commands';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import MarkdownIt from 'markdown-it';
import { follow, locate, makeAnchor } from '../../../../plugin/lib/text/anchor.mjs';
import { textHunks } from '../../../../plugin/lib/text/diff.mjs';
import { createSync } from '../../../../plugin/lib/text/sync.mjs';
import { Remote, createMarkdownEditor } from '../cm.mjs';
import { memoryServer } from '../server.mjs';
import { ALL, WEEKLY } from '../../../../test/support/markdown-examples.mjs';
import { createTune } from './tune.mjs';

const DOC = WEEKLY;

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
};
const svg = (d) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 24 24');
  node.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  node.append(path);
  return node;
};
const ICON = {
  comment: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 3V6a1 1 0 0 1 1-1z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M12 19V6M6.5 11L12 5.5 17.5 11',
};

// ---- 界面骨架 ----
const status = el('span', { class: 'status', role: 'status' }, '已保存');
const editTab = el('button', { type: 'button', 'aria-pressed': 'true', onclick: () => setPreview(false) }, '编辑');
const previewTab = el('button', { type: 'button', 'aria-pressed': 'false', onclick: () => setPreview(true) }, '预览');
const count = el('span', { class: 'count' });
const commentsButton = el('button', { type: 'button', class: 'icon', 'aria-label': '全部批注', title: '全部批注', onclick: () => toggleOverview() }, svg(ICON.comment), count);
const editorHost = el('div', { class: 'editor' });
const preview = el('article', { class: 'preview', hidden: true });
const card = el('div', { class: 'card', hidden: true, role: 'dialog', 'aria-label': '批注对话' });
const overview = el('div', { class: 'card overview', hidden: true, role: 'dialog', 'aria-label': '全部批注' });
const body = el('div', { class: 'body' }, editorHost, preview, card, overview);
const app = el('main', { class: 'app' },
  el('header', {}, el('div', { class: 'name' }, el('strong', {}, '发布周报'), status), el('div', { class: 'seg' }, editTab, previewTab), commentsButton),
  body);
// 看效果时删掉的内容怎么画，两种都留着比。
const DELETED = [['gap', '短线'], ['struck', '划线']];
const deletedButtons = DELETED.map(([mode, label]) => el('button', { type: 'button', 'aria-pressed': String(mode === 'gap'), onclick: () => showDeleted(mode) }, label));
function showDeleted(mode) {
  DELETED.forEach(([one], i) => deletedButtons[i].setAttribute('aria-pressed', String(one === mode)));
  tune.showDeleted(mode);
}
const demo = el('div', { class: 'demo' },
  el('span', {}, '预览工具'),
  el('button', { type: 'button', onclick: () => agentEdits() }, '让助手改一段'),
  el('button', { type: 'button', onclick: () => sameSentence() }, '让助手和我改同一句'),
  el('span', { class: 'group' }, el('span', {}, '删掉的内容'), ...deletedButtons));
document.body.append(demo, app);

// ---- 批注 ----
const anchorOn = (quote) => {
  const at = DOC.indexOf(quote);
  return makeAnchor(DOC, at, at + quote.length);
};
const threads = [
  { id: 'p1', quote: '发布周报 · 第 12 周', messages: [{ who: '我', when: '5 分钟前', text: '发给老板和发到群里要的不一样，能让我自己调吗？' }, { who: '助手', when: '刚刚', text: '做了一块面板：语气、详略、先说哪一段。拖一拖看看。' }] },
  { id: 't1', quote: '超时率到了百分之三', messages: [{ who: '我', when: '2 小时前', text: '这个数是哪天压的？附一下来源。' }, { who: '助手', when: '2 小时前', text: '12 月 18 日那次压测的结果，报告链接可以补在这一段后面。' }] },
  { id: 't2', quote: '和发布窗口重叠半小时', messages: [{ who: '我', when: '40 分钟前', text: '要不要跟支付渠道确认一下时间？' }] },
].map((thread) => ({ ...thread, anchor: anchorOn(thread.quote), at: null }));
threads.push({ id: 't3', quote: '预计能省两天人力', messages: [{ who: '我', when: '昨天', text: '这个估算有依据吗？' }], anchor: makeAnchor('这次改版预计能省两天人力。', 4, 12), at: null });
const open = () => threads.filter((thread) => !thread.resolved);

// ---- 装饰：批注底色、冲突、助手刚改过的行 ----
const setMarks = StateEffect.define();
const addFlash = StateEffect.define();
const clearFlash = StateEffect.define();

class VersionBar extends WidgetType {
  constructor(id, side, label) {
    super();
    Object.assign(this, { id, side, label });
  }
  eq(other) {
    return other.id === this.id && other.side === this.side && other.label === this.label;
  }
  toDOM() {
    const action = this.side === 'mine' ? '留这份' : '留那份';
    const button = el('button', { type: 'button', onclick: () => sync.resolve(this.id, this.side) }, action);
    return el('div', { class: `version ${this.side}` }, el('span', {}, this.label), button);
  }
  ignoreEvent() {
    return true;
  }
}

// 冲突段里两份各在哪：结果里两份按固定顺序挨着放。
function partsOf(text, conflict) {
  const slice = text.slice(conflict.from, conflict.to);
  const parts = [];
  for (const side of ['mine', 'theirs']) {
    const wanted = conflict[side].replace(/\n$/, '');
    if (wanted === '') continue;
    const at = slice.indexOf(wanted);
    if (at >= 0) parts.push({ side, from: conflict.from + at, to: conflict.from + at + wanted.length });
  }
  return parts.sort((a, b) => a.from - b.from);
}

const marks = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setMarks)) continue;
      const { comments, conflicts } = effect.value;
      const { doc } = tr.state;
      const out = [];
      for (const one of comments) out.push(Decoration.mark({ class: 'mark-comment', attributes: { 'data-thread': one.id } }).range(one.from, one.to));
      for (const conflict of conflicts) {
        const parts = partsOf(doc.toString(), conflict);
        const only = parts.length === 1 ? parts[0].side : null;
        if (only) {
          const gone = only === 'mine' ? 'theirs' : 'mine';
          out.push(Decoration.widget({ widget: new VersionBar(conflict.id, gone, gone === 'mine' ? '我删掉了下面这段' : '助手删掉了下面这段'), block: true, side: -2 }).range(doc.lineAt(parts[0].from).from));
        }
        for (const part of parts) {
          out.push(Decoration.widget({ widget: new VersionBar(conflict.id, part.side, part.side === 'mine' ? '我改的' : '助手改的'), block: true, side: -1 }).range(doc.lineAt(part.from).from));
          for (let at = doc.lineAt(part.from); ; at = doc.line(at.number + 1)) {
            out.push(Decoration.line({ class: `conflict ${part.side}` }).range(at.from));
            if (at.to >= part.to || at.number === doc.lines) break;
          }
        }
      }
      next = Decoration.set(out, true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const flash = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(addFlash)) next = next.update({ add: effect.value.lines.map((from) => Decoration.line({ class: 'fresh', flash: effect.value.id }).range(from)), sort: true });
      if (effect.is(clearFlash)) next = next.update({ filter: (from, to, value) => value.spec.flash !== effect.value });
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// 助手改到的行短暂上底色。只加装饰，不动光标和滚动。
let flashes = 0;
const flashAgent = EditorView.updateListener.of((update) => {
  const lines = new Set();
  for (const tr of update.transactions) {
    if (tr.annotation(Remote)?.actor !== 'agent') continue;
    tr.changes.iterChanges((fromA, toA, from, to) => {
      for (let line = update.state.doc.lineAt(from); ; line = update.state.doc.line(line.number + 1)) {
        if (line.length > 0) lines.add(line.from);
        if (line.to >= to || line.number === update.state.doc.lines) break;
      }
    });
  }
  if (lines.size === 0) return;
  flashes += 1;
  const id = flashes;
  queueMicrotask(() => {
    update.view.dispatch({ effects: addFlash.of({ id, lines: [...lines] }) });
    setTimeout(() => update.view.dispatch({ effects: clearFlash.of(id) }), 3200);
  });
});

// ---- 编辑器、假服务端、同步核心 ----
const server = memoryServer(DOC, { delay: () => 150 });
let sync = null;
let shown = DOC; // 批注锚现在对着的那份文字
let openThread = null;
const { view, editor } = createMarkdownEditor({
  parent: editorHost,
  doc: DOC,
  extensions: [marks, flash, flashAgent, EditorView.updateListener.of((update) => {
    if (update.docChanged) {
      // 人自己打的（含撤销、留哪一份）和别处来的分开；采纳本身不算打字。
      const mine = update.transactions.some((tr) => tr.docChanged && !tr.annotation(Remote) && !tr.isUserEvent('input.tune') && !tr.isUserEvent('undo') && !tr.isUserEvent('redo'));
      queueMicrotask(() => tune?.changed({ mine }));
    }
    if (update.docChanged || update.geometryChanged) refresh();
  })],
  onEdit: () => sync.edited(),
  onComposed: () => sync.composed(),
});
const LABEL = { saved: '已保存', unsaved: '正在保存…', saving: '正在保存…', offline: '连不上，稍后再存', error: '没存上', missing: '文件不在了' };
sync = createSync({
  editor, transport: server.transport('page'), initial: server.now(), origin: 'page',
  onChange: (state) => {
    status.textContent = LABEL[state.status];
    refresh();
  },
});
server.subscribe((event) => sync.remote(event));

const tune = createTune({
  view, host: editorHost,
  comments: () => open().filter((thread) => thread.at),
  conflicts: () => sync.conflicts(),
  onShown: () => {
    body.classList.toggle('tuning', tune?.shownText() !== null);
    if (!preview.hidden) render();
  },
  onLeave: (position) => {
    closeCards();
    view.dispatch({ selection: { anchor: position } });
    view.focus();
  },
});
tune.add('p1', ALL);

const pins = el('div', { class: 'pins' });
view.scrollDOM.append(pins);

let queued = false;
function refresh() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    if (view.composing || view.compositionStarted) return;
    const text = view.state.doc.toString();
    const hunks = text === shown ? [] : textHunks(shown, text);
    for (const thread of threads) {
      // 原来定得着的跟着改动走；脱锚的每次都再找一遍（撤销回来就接上）。
      const moved = text === shown ? null : follow(thread.anchor, shown, text, hunks);
      if (moved) thread.anchor = moved.anchor;
      thread.at = moved ?? locate(text, thread.anchor);
    }
    shown = text;
    const comments = open().filter((thread) => thread.at).map((thread) => ({ id: thread.id, from: thread.at.start, to: thread.at.end }));
    view.dispatch({ effects: setMarks.of({ comments, conflicts: sync.conflicts() }) });
    count.textContent = String(open().length || '');
    view.requestMeasure({ read: placePins, write: drawPins, key: 'pins' });
    if (!preview.hidden) render();
  }, 0);
}

// 图钉放在右边留白里，对着锚那一段的最后一行；同一行的往下错开。
function placePins() {
  const box = view.scrollDOM.getBoundingClientRect();
  const taken = [];
  return open().filter((thread) => thread.at).map((thread) => {
    const coords = view.coordsAtPos(thread.at.end, -1);
    // 视口外的行没有排版，用估的高度，滚到了会重放。
    let top = coords ? coords.top - box.top + view.scrollDOM.scrollTop : view.lineBlockAt(thread.at.end).top;
    while (taken.some((other) => Math.abs(other - top) < 26)) top += 26;
    taken.push(top);
    return { thread, top };
  });
}
function drawPins(placed) {
  pins.replaceChildren(...placed.map(({ thread, top }) => el('button', {
    type: 'button', class: `pin${openThread === thread.id ? ' on' : ''}`, style: `top:${Math.round(top - 2)}px`, 'aria-label': `批注：${thread.messages[0].text}`,
    onclick: () => showThread(thread.id),
  }, el('span', { class: `avatar ${thread.messages[0].who === '助手' ? 'ai' : ''}` }, thread.messages[0].who.slice(0, 1)))));
}
view.scrollDOM.addEventListener('scroll', () => {
  view.requestMeasure({ read: placePins, write: drawPins, key: 'pins' });
  if (openThread) placeCard();
});

const message = (one) => el('div', { class: 'message' },
  el('span', { class: `avatar ${one.who === '助手' ? 'ai' : ''}` }, one.who.slice(0, 1)),
  el('div', {}, el('p', { class: 'who' }, el('b', {}, one.who), el('time', {}, one.when)), el('p', {}, one.text)));

function showThread(id) {
  const thread = threads.find((one) => one.id === id);
  overview.hidden = true;
  openThread = id;
  const input = el('input', { placeholder: '回复', 'aria-label': '回复' });
  const form = el('form', {
    onsubmit: (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      thread.messages.push({ who: '我', when: '刚刚', text: input.value.trim() });
      showThread(id);
    },
  }, input, el('button', { type: 'submit', class: 'icon', 'aria-label': '发送' }, svg(ICON.send)));
  const panel = tune.open(id);
  const talk = thread.messages.map(message);
  // 面板长在助手那句话下面。
  if (panel) talk.splice(1 + thread.messages.findLastIndex((one) => one.who === '助手') || talk.length, 0, panel);
  card.classList.toggle('with-panel', panel !== null);
  card.replaceChildren(
    el('div', { class: 'card-head' },
      el('span', { class: 'quote' }, thread.at ? thread.quote : '原文已改动'),
      el('button', { type: 'button', class: 'icon', 'aria-label': '标记为已解决', title: '标记为已解决', onclick: () => { thread.resolved = true; closeCards(); refresh(); } }, svg(ICON.check)),
      el('button', { type: 'button', class: 'icon', 'aria-label': '关闭', onclick: closeCards }, svg(ICON.close))),
    ...(thread.at ? [] : [el('blockquote', {}, thread.quote)]),
    ...talk,
    form);
  card.hidden = false;
  placeCard();
  refresh();
}
// 气泡贴在那段字下面，放不下就放上面；脱锚的放在正中偏上。
function placeCard() {
  const thread = threads.find((one) => one.id === openThread);
  if (!thread) return;
  const box = body.getBoundingClientRect();
  const width = Math.min(330, box.width - 24);
  card.style.width = `${width}px`;
  // 带面板的气泡不贴着那段字（会挡住要看效果的正文）：宽屏靠右，窄屏贴底。
  if (card.classList.contains('with-panel')) {
    const wide = box.width >= 900;
    card.style.width = wide ? '340px' : box.width < 560 ? `${box.width - 16}px` : '340px';
    card.style.left = wide || box.width >= 560 ? 'auto' : '8px';
    card.style.right = wide || box.width >= 560 ? '12px' : 'auto';
    card.style.top = wide ? '12px' : 'auto';
    card.style.bottom = wide ? 'auto' : '8px';
    body.style.setProperty('--sheet', wide ? '0px' : `${card.offsetHeight + 16}px`);
    return;
  }
  card.style.right = card.style.bottom = 'auto';
  const coords = thread.at && preview.hidden ? view.coordsAtPos(thread.at.end, -1) : null;
  let left = (box.width - width) / 2;
  let top = 24;
  if (coords) {
    left = Math.max(12, Math.min(coords.right - box.left - width / 2, box.width - width - 12));
    top = coords.bottom - box.top + 8;
    if (top + card.offsetHeight > box.height - 8) top = Math.max(8, coords.top - box.top - card.offsetHeight - 8);
  }
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}
function closeCards() {
  tune.close();
  body.style.removeProperty('--sheet');
  openThread = null;
  card.hidden = true;
  overview.hidden = true;
  refresh();
}

function toggleOverview() {
  if (!overview.hidden) return closeCards();
  closeCards();
  const list = open().map((thread) => el('button', {
    type: 'button', class: 'row',
    onclick: () => {
      if (thread.at && preview.hidden) view.dispatch({ effects: EditorView.scrollIntoView(thread.at.start, { y: 'center' }) });
      setTimeout(() => showThread(thread.id), 30);
    },
  },
    el('span', { class: `avatar ${thread.messages[0].who === '助手' ? 'ai' : ''}` }, thread.messages[0].who.slice(0, 1)),
    el('span', {},
      el('span', { class: 'quote' }, thread.quote),
      el('span', { class: 'first' }, thread.messages[0].text),
      thread.at ? null : el('span', { class: 'detached' }, '原文已改动'))));
  overview.replaceChildren(
    el('div', { class: 'card-head' }, el('b', {}, '批注'), el('button', { type: 'button', class: 'icon', 'aria-label': '关闭', onclick: closeCards }, svg(ICON.close))),
    ...(list.length ? list : [el('p', { class: 'empty' }, '没有未解决的批注')]));
  overview.hidden = false;
}

view.contentDOM.addEventListener('click', (event) => {
  const mark = event.target.closest?.('.mark-comment');
  if (mark) showThread(mark.dataset.thread);
  else if (openThread || !overview.hidden) closeCards();
});
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && (openThread || !overview.hidden)) closeCards();
});

// ---- 预览 ----
const renderer = new MarkdownIt({ html: false, linkify: false });
function render() {
  preview.innerHTML = renderer.render(tune.shownText() ?? view.state.doc.toString());
}
preview.addEventListener('click', (event) => {
  if (event.target.closest('a')) event.preventDefault();
});
function setPreview(on) {
  if (!card.classList.contains('with-panel')) closeCards();
  preview.hidden = !on;
  editorHost.hidden = on;
  editTab.setAttribute('aria-pressed', String(!on));
  previewTab.setAttribute('aria-pressed', String(on));
  if (on) render();
  else refresh();
}

// ---- 预览工具：假的助手 ----
const EDITS = [
  ['订单查询补了联合索引。', '订单查询补了联合索引，慢查询告警清零。'],
  ['目录里。', '目录里，链接见频道置顶。'],
  ['连接池上限从 50 调到 200。', '连接池上限从 50 调到 200，并加了监控。'],
];
let extra = 0;
function agentEdits() {
  closeCards();
  server.edit((text) => {
    const next = EDITS.find(([find]) => text.includes(find));
    if (next) return text.replace(next[0], () => next[1]);
    extra += 1;
    return `${text.replace(/\n*$/, '\n')}复盘第 ${extra} 项线上告警。\n`;
  });
}
// 每一对两边改的是同一个词（改同一句里不同的词会直接合上，不成冲突）。先用没挂批注的句子：第一下就把批注改脱锚不好看。
const PAIRS = [
  ['冻结代码', '封版', '锁分支'],
  ['半小时', '一小时', '四十分钟'],
  ['团队网盘', '部门网盘', '项目网盘'],
  ['连接池太小', '连接数不够', '连接池上限太低'],
];
function sameSentence() {
  closeCards();
  if (!preview.hidden) setPreview(false);
  const text = view.state.doc.toString();
  const unresolved = sync.conflicts();
  const saved = sync.base().text;
  const free = (at) => at >= 0 && !unresolved.some((one) => at >= one.from && at < one.to);
  let pair = PAIRS.find(([find]) => free(text.indexOf(find)) && saved.includes(find));
  if (!pair) {
    // 上面几句都改过了：挑最后一行没在冲突里的正文，两边各在末尾接一句。
    const line = text.split('\n').reverse().find((one) => one.trim() && !one.startsWith('#') && free(text.lastIndexOf(one)) && saved.includes(one));
    if (!line) return;
    pair = [line, `${line}（周三前）`, `${line}（待确认）`];
  }
  const [find, mine, theirs] = pair;
  const at = text.lastIndexOf(find);
  view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) });
  // 我这边像打字一样改一处，助手同时在服务端改同一处。
  view.dispatch({ changes: { from: at, to: at + find.length, insert: mine }, userEvent: 'input' });
  server.edit((current) => {
    const there = current.lastIndexOf(find);
    return current.slice(0, there) + theirs + current.slice(there + find.length);
  });
}

// ---- 开场：放一处冲突和一处刚改过的行 ----
function seed() {
  const text = view.state.doc.toString();
  const at = text.indexOf('周四上午发布');
  view.dispatch({ changes: { from: at, to: at + 2, insert: '周三' } });
  server.edit((current) => current.replace('周四上午发布', '周五上午发布'));
  sync.flush();
}
seed();
refresh();
// 一打开就停在带面板的那条批注上。
requestAnimationFrame(() => showThread('p1'));

// 给截图和检查用。
window.demo = { view, sync, server, tune, showDeleted, undoDepth: () => undoDepth(view.state), showThread, toggleOverview, setPreview, closeCards, agentEdits, sameSentence };
