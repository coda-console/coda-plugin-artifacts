import assert from 'node:assert/strict';
import test from 'node:test';
import { filesPage } from '../plugin/view/host/files-page.mjs';
import { editorSource } from './support/editor.mjs';

// These checks exercise event handlers and state. Geometry, proper bubbling and
// React portals are covered by the browser harness.
class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; }
  children = [];
  dataset = {};
  attributes = {};
  style = {};
  value = '';
  classList = { add() {}, remove() {}, toggle() {} };
  setAttribute(k, v) {
    this.attributes[k] = v;
    if (k === 'data-id') this.dataset.id = v;
  }
  get firstElementChild() { return this.children[0]; }
  get isConnected() { return true; }
  get textContent() { return this.text; }
  set textContent(value) {
    this.text = value;
    this.replaceChildren();
  }
  get all() { return this.children.flatMap((node) => [node, ...node.all]); }

  removeAttribute(key) { delete this.attributes[key]; }
  hasAttribute(key) { return key in this.attributes; }
  getAttribute(key) { return this.attributes[key] ?? null; }
  contains(node) { return this === node || this.all.includes(node); }
  getBoundingClientRect() { return { x: 0, y: 0, width: this.offsetWidth, height: this.offsetHeight }; }

  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      this.children.push(node);
      node.parent = this;
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((node) => node !== this);
    this.parent = null;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  click() { this.dispatchEvent(new Event('click')); }

  matches(selector) {
    const data = /^\[data-([\w]+)(?:="(.*)")?\]$/.exec(selector);
    if (data) return data[2] === undefined ? data[1] in this.dataset : this.dataset[data[1]] === data[2];
    if (selector.startsWith('.')) return this.className?.split(' ').includes(selector.slice(1));
    return selector === this.tag;
  }
  querySelectorAll(query) {
    return this.all.filter((node) => query.split(', ').some((selector) => node.matches(selector)));
  }
  closest(query) {
    for (let node = this; node; node = node.parent) if (query.split(', ').some((selector) => selector === `[role="${node.attributes.role}"]`)) return node;
    return null;
  }
  querySelector(query) { return this.querySelectorAll(query)[0] ?? null; }
}
globalThis.document = Object.assign(new EventTarget(), {
  createElement: (tag) => new Element(tag),
  createElementNS: (_, tag) => new Element(tag),
  createTextNode: () => new Element('#text'),
});
const observers = new Set();
globalThis.ResizeObserver = class {
  nodes = new Set();
  constructor(run) { this.run = run; observers.add(this); }
  observe(node) { this.nodes.add(node); }
  unobserve(node) { this.nodes.delete(node); }
  disconnect() { this.nodes.clear(); }
};
const event = (node, type, props) => node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
const type = (node, value) => {
  node.value = value;
  event(node, 'input', { isComposing: false });
};
const turn = () => new Promise((resolve) => setImmediate(resolve));
const delayed = () => {
  let done;
  const wait = new Promise((resolve) => { done = resolve; });
  return { wait, done };
};
function page(options = {}) {
  const host = new Element('main');
  const opened = [];
  const format = { name: 'markdown', extensions: ['.md'], words: { file: '文档' }, home: { create: true, typed: ['.md'] } };
  const app = filesPage({
    container: host,
    phone: false,
    formats: [format],
    thumbs: async () => [],
    open: (path) => opened.push(path),
    ...options,
  });
  const field = host.all.find((node) => node.attributes.placeholder === '搜索');
  const add = host.all.find((node) => node.attributes['aria-haspopup'] === 'dialog');
  return { host, app, opened, field, add };
}
const rows = (name) => ({
  total: 1,
  files: [{ path: name + '.md', format: 'markdown', title: name, modifiedAt: '2026-12-24T01:01:00.000Z' }],
});

test('回车后改搜索词，旧回车不会打开新结果或同名的后一次结果', async (t) => {
  for (const last of ['B', 'A']) await t.test(last, async (t) => {
    const a = delayed();
    const b = delayed();
    const { app, field, opened } = page({ load: ({ query }) => query === 'A' ? a.wait : b.wait });
    t.after(app.close);
    type(field, 'A');
    event(field, 'keydown', { key: 'Enter' });
    type(field, 'B');
    if (last === 'A') type(field, 'A');
    a.done(rows('A'));
    b.done(rows('B'));
    await turn();
    assert.deepEqual(opened, []);
  });
});

test('新建响应保留后来写的表单，也刷新文件列表', async (t) => {
  for (const reopen of [true, false]) await t.test(reopen ? '重开' : '换名字', async (t) => {
    const response = delayed();
    let loads = 0;
    const { app, host, add, opened } = page({
      create: () => response.wait,
      load: async () => { loads += 1; return { groups: [] }; },
    });
    t.after(app.close);
    add.click();
    const name = () => host.all.find((node) => node.attributes['aria-label'] === '名字');
    type(name(), 'A');
    event(name(), 'keydown', { key: 'Enter' });
    if (reopen) {
      add.click();
      add.click();
    }
    type(name(), 'B');
    response.done({ path: 'A.md' });
    await turn();
    assert.equal(name()?.value, 'B');
    assert.deepEqual(opened, []);
    assert.equal(loads, 1);
  });
});
test('输入法的 Escape 保留搜索词', () => {
  const { app, field } = page({load: async () => ({groups:[]})});
  field.value = '候选';
  event(field, 'keydown', {key:'Escape',isComposing:true,keyCode:229});
  app.close();
  assert.equal(field.value, '候选');
});
test('输入法的回车、Escape 不提交名字，也不收新建那张表', async () => {
  const made = [];
  const { app, host, add } = page({ load: async () => ({ groups: [] }), create: async (what) => { made.push(what); return { path: 'x.md' }; } });
  add.click();
  const name = () => host.all.find((node) => node.attributes['aria-label'] === '名字');
  type(name(), '候选');
  for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
    event(name(), 'keydown', { key: 'Enter', ...composing });
    event(host.children[0], 'keydown', { key: 'Escape', ...composing });
  }
  await turn();
  assert.deepEqual([made, name()?.value], [[], '候选']);
  event(host.children[0], 'keydown', { key: 'Escape' });
  assert.equal(name(), undefined);
  app.close();
});
test('外框的层、块：组字时的 Escape 都不收', () => {
  const { chrome, win } = chromePage();
  chrome.block('tune', { content: () => () => {} });
  chrome.open('tune');
  chrome.near({ anchor: () => null, content: () => () => {}, closed() {} });
  for (const composing of [{ isComposing: true }, { keyCode: 229 }]) event(win, 'keydown', { key: 'Escape', ...composing });
  assert.deepEqual([chrome.state.get().layer, chrome.state.get().block], ['near', 'tune']);
  event(win, 'keydown', { key: 'Escape' });
  assert.equal(chrome.state.get().layer, null);
  chrome.destroy();
});
const { mountChrome } = await editorSource()('editor-kit/src/chrome/mount');
function chromePage(touch = false, surface = 'canvas', facts = { name: '', recent: [] }, more = {}) {
  const doc = new EventTarget();
  const win = new EventTarget();
  doc.defaultView = win;
  Object.assign(win, { performance, ResizeObserver, getSelection: () => null, Element, HTMLElement: Element, requestAnimationFrame: () => 0, getComputedStyle: () => ({ overflowY: 'auto' }), clearTimeout, setTimeout });
  const make = tag => {
    const e = new Element(tag);
    Object.assign(e, { ownerDocument: doc, clientWidth: 800, clientHeight: 650, offsetWidth: 35, offsetHeight: 30, scrollWidth: 35, scrollLeft: 0 });
    Object.assign(e.style, { setProperty() {}, removeProperty() {} });
    e.classes = {};
    e.classList = { add() {}, remove() {}, toggle: (name, on) => { e.classes[name] = on; } };
    return e;
  };
  doc.createElement = make;
  doc.createElementNS = (_, tag) => make(tag);
  doc.documentElement = make('html');
  const page = make('body'), content = make('article');
  page.append(content);
  const chrome = mountChrome({ page, content, surface, file:{get:()=>facts, subscribe:()=>()=>{}}, touch, ...more });
  return { chrome, page, win, content, make };
}
test('画笔开层时再点放下笔，收层后再点仍拿着笔', () => {
  const { chrome, page } = chromePage();
  let tool = 'select';
  const take = (next) => {
    tool = next;
    chrome.bottom(bar());
  };
  const bar = () => ({ phone: 'add', groups: [[{
    kind: 'open', id: 'pen', label: '画笔', on: tool === 'pen',
    rows: () => [], press: () => take('pen'), dismiss: () => take('select'),
  }]] });
  chrome.bottom(bar());
  const pen = page.all.find(e => e.attributes['data-opens'] === 'pen');
  pen.click();
  chrome.close();
  pen.click();
  assert.equal(tool, 'pen');
  pen.click();
  assert.equal(chrome.state.get().layer, null);
  chrome.destroy();
  assert.equal(tool, 'select');
});
test('画笔的层还开着、笔已经用单键换走：再点是拿起来，不是放下', () => {
  const { chrome, page } = chromePage();
  let tool = 'select';
  const take = (next) => {
    tool = next;
    chrome.bottom(bar());
  };
  const bar = () => ({ phone: 'add', groups: [[{
    kind: 'open', id: 'pen', label: '画笔', on: tool === 'pen', rows: () => [], dismiss: () => take('select'), ...(tool === 'pen' ? {} : { press: () => take('pen') }),
  }]] });
  chrome.bottom(bar());
  const pen = page.all.find((e) => e.attributes['data-opens'] === 'pen');
  pen.click();
  take('select');
  pen.click();
  assert.equal(tool, 'pen');
  assert.deepEqual(chrome.state.get().layer, { tool: 'pen' });
  chrome.destroy();
});
test('拿着形状时再点就是放下，不开层', () => {
  const { chrome, page } = chromePage();
  const done = [];
  chrome.bottom({ phone: 'add', groups: [[{ kind: 'open', id: 'shape', label: '形状', on: true, rows: () => [], toggleOff: () => done.push('放下') }]] });
  page.all.find((e) => e.attributes['data-opens'] === 'shape').click();
  assert.deepEqual([done, chrome.state.get().layer], [['放下'], null]);
  chrome.destroy();
});
test('框选区域尺寸改后，草稿跟到新锚', async () => {
  const load = editorSource();
  const { createComments } = await load('editor-kit/src/collab/comments');
  const { areaCommentDraft } = await load('whiteboard-editor/src/collab/comment-places');
  const source = x => areaCommentDraft({x:0,y:0,w:x,h:80},{x,y:0},[]);
  const old = source(80), next = source(140);
  // 空区域的 samePlace 没有元素 ID 可供匹配。
  const comments = createComments({ serialize: a => a.anchor, same: () => false });
  const { store } = comments;
  store.getState().setDraft(old);
  store.getState().writeDraft(old,'刚才写的');
  store.getState().resizeDraft(next);
  const state = store.getState();
  const index = comments.draftIndex(state.drafts,state.draft);
  assert.equal(state.drafts[index]?.text, '刚才写的');
  assert.equal(comments.draftIndex(state.drafts, old), -1);
});

test('近处卡片更换持有者，旧的清理不能关掉新的', () => {
  const { chrome } = chromePage();
  const events = [];
  const show = name => chrome.near({
    anchor: () => null,
    content: () => {
      if (name === '批注') events.push('挂上 批注');
      return () => events.push('卸载 ' + name);
    },
    closed: () => events.push('关闭 ' + name),
  });
  const removeFind = show('查找');
  const removeComment = show('批注');
  assert.deepEqual(events, ['卸载 查找', '关闭 查找', '挂上 批注'], '前一个收完尾（还焦点、清高亮）才放新的');
  removeFind();
  assert.equal(chrome.state.get().layer, 'near');
  removeComment();
  assert.equal(chrome.state.get().layer, null);
  assert.deepEqual(events, ['卸载 查找', '关闭 查找', '挂上 批注', '卸载 批注']);
  chrome.destroy();
});
const noop = () => {};
test('看旧版本收起调节效果，从右上开批注先退出旧版本', () => {
  const { chrome, page } = chromePage();
  const events = [];
  chrome.assistant({ tune: {count: 1}, comments: {count: 1} });
  chrome.block('tune', { content: () => () => events.push('收调整') });
  chrome.block('comments', { content: () => { events.push('开批注'); return noop; } });
  chrome.open('tune');
  chrome.review({ label: '过去', compare: {on:false,toggle:noop}, restore:noop, leave: () => {
    events.push('回现在');
    chrome.review(null);
  } });
  assert.equal(chrome.state.get().block, null);
  page.all.find(e => e.attributes['data-opens'] === 'comments').click();
  assert.deepEqual(events, ['收调整', '回现在', '开批注']);
  chrome.destroy();
});
test('看旧版本那一条中间是一段字，不是按钮；两边的箭头和几颗动作还是按钮', () => {
  const { chrome, page } = chromePage();
  chrome.review({ label: '过去', prev: noop, compare: { on: false, toggle: noop }, restore: noop, leave: noop });
  const item = (id) => page.all.find((e) => e.attributes['data-id'] === id);
  assert.equal(item('version').tag, 'span');
  for (const id of ['prev', 'next', 'compare', 'restore', 'leave']) assert.equal(item(id).tag, 'button', id);
  chrome.destroy();
});
test('调整页签更新后，焦点留在同一页签', () => {
  const { chrome, page } = chromePage();
  const content = () => noop;
  const tabs = [{id:'a',label:'A'},{id:'b',label:'B'}];
  const put = current => chrome.block('tune', {content, tabs, current, pick: put});
  put('a');
  chrome.open('tune');
  const tab = () => page.all.find(e => e.attributes['data-id'] === 'b');
  tab().focus();
  tab().click();
  assert.ok(page.ownerDocument.activeElement === tab());
  chrome.destroy();
});
test('按着的滑杆被换掉：松手只发给它自己，四角也回来', async () => {
  const { chrome, page, make } = chromePage(true);
  chrome.block('tune', { content: () => noop });
  chrome.open('tune');
  const block = page.all.find((e) => e.dataset.block === 'tune');
  const slider = make('div');
  slider.setAttribute('role', 'slider');
  event(block, 'touchstart', { composedPath: () => [slider], touches: [1] });
  assert.equal(chrome.state.get().away, true);
  slider.dispatchEvent(new Event('touchend')); // 已经不在页面里，不往上传
  await new Promise((resolve) => setTimeout(resolve, 630));
  assert.equal(chrome.state.get().away, false);
  chrome.destroy();
});
/** iPhone 上挂一个外框，带一段正文：`finger` 在正文上按、拖、抬，`drag` 是划一下，`tap` 是点一下。 */
function phonePage(surface, facts = { name: '露营', path: 'a.md', recent: [] }) {
  const { chrome, page, content, make } = chromePage(true, surface, facts);
  const [scroller, body] = [make('article'), make('div')];
  scroller.append(body);
  content.append(scroller);
  Object.assign(scroller, { clientHeight: 600, scrollHeight: 2000, scrollTop: 100 });
  const finger = (kind, clientY = 5, target = body) => event(content, kind, { composedPath: () => [target, scroller, content], touches: [1], changedTouches: [{ identifier: 1, clientX: 5, clientY }] });
  const drag = () => { finger('touchstart'); finger('touchmove', 60); finger('touchend', 60); };
  const tap = (target) => { finger('touchstart', 5, target); finger('touchend', 5, target); };
  const scroll = () => {
    const moved = new Event('scroll');
    Object.defineProperty(moved, 'target', { value: scroller });
    content.dispatchEvent(moved);
  };
  return { chrome, page, body, make, drag, tap, finger, scroll, away: () => chrome.state.get().away, block: (name) => page.all.find((node) => node.className?.split(' ').includes(name)) };
}

test('iPhone 文档：划了藏、不自己回来；点空处出来，再点不藏；链接、刹车、长按不算', async () => {
  const p = phonePage('scroll');
  assert.equal(p.away(), false);
  p.drag();
  assert.equal(p.away(), true);
  await new Promise((resolve) => setTimeout(resolve, 650));
  assert.equal(p.away(), true, '停下来不自己回来');
  const link = p.make('a');
  link.closest = () => link;
  p.tap(link);
  assert.equal(p.away(), true, '链接不是空处');
  p.scroll();
  p.tap();
  assert.equal(p.away(), true, '惯性滚着时按一下是刹车');
  await new Promise((resolve) => setTimeout(resolve, 170));
  p.finger('touchstart');
  await new Promise((resolve) => setTimeout(resolve, 520));
  p.finger('touchend');
  assert.equal(p.away(), true, '长按不算点');
  p.tap();
  assert.equal(p.away(), false);
  p.tap();
  assert.equal(p.away(), false, '点空处只管出来');
  p.chrome.destroy();
});

test('iPhone：开着一层时点空处，收层的同一下四角也出来', () => {
  const p = phonePage('scroll');
  p.chrome.block('tune', { content: () => () => {} });
  p.chrome.near({ anchor: () => null, content: () => () => {}, closed() {} });
  assert.equal(p.chrome.state.get().layer, 'near');
  p.drag();
  event(p.page.ownerDocument, 'pointerdown', { composedPath: () => [p.body] });
  p.tap();
  assert.deepEqual([p.chrome.state.get().layer, p.away()], [null, false]);
  p.chrome.destroy();
});

test('iPhone 画布：点到的是不是空处由编辑器说；划了、点了的接口', () => {
  const p = phonePage('canvas');
  p.drag();
  p.tap();
  assert.equal(p.away(), true, '外框自己不认画布上的点');
  p.chrome.motion.tapped();
  assert.equal(p.away(), false);
  p.chrome.motion.swiped();
  assert.equal(p.away(), true);
  p.chrome.destroy();
});

test('iPhone：正用着工具那一颗不藏，放下了一起出来；打字那一排收掉、换了文件也出来', () => {
  const facts = { name: '露营', path: 'a.md', recent: [] };
  const p = phonePage('canvas', facts);
  const point = (on) => ({ phone: { kind: 'act', id: 'point', label: '指一处', on, run() {} }, groups: [] });
  p.chrome.bottom(point(true));
  p.drag();
  assert.deepEqual([p.away(), p.block('cc-plus').classes['cc-stay']], [true, true]);
  p.chrome.bottom(point(false));
  assert.deepEqual([p.away(), p.block('cc-plus').classes['cc-stay']], [false, false]);
  p.drag();
  p.chrome.phoneMode({ groups: [[{ kind: 'act', id: 'bold', label: '加粗', run() {} }]], done() {} });
  assert.equal(p.away(), true, '拿起工具不叫四角');
  p.chrome.phoneMode(null);
  assert.equal(p.away(), false);
  p.drag();
  facts.path = 'b.md';
  p.chrome.bottom(point(false));
  assert.equal(p.away(), false, '换了文件时看得见');
  p.chrome.destroy();
});

test('触摸取消和卸载面板都释放滑杆', async () => {
  const { chrome, win } = chromePage(true);
  chrome.block('tune', {content: () => noop});
  chrome.open('tune');
  chrome.motion.hold(true);
  win.dispatchEvent(new Event('touchcancel'));
  await new Promise(resolve => setTimeout(resolve, 630));
  assert.equal(chrome.state.get().away, false);
  chrome.motion.hold(true);
  chrome.close();
  await new Promise(resolve => setTimeout(resolve, 630));
  assert.equal(chrome.state.get().away, false);
  chrome.destroy();
});

test('底边上方那一句：带一颗按钮，同一句再交不换节点，撤掉连按钮一起拿走', () => {
  const { chrome, page } = chromePage();
  const done = [];
  const box = () => page.all.find((node) => node.className?.includes('cc-notice'));
  const action = () => box().all.find((node) => node.attributes['data-id'] === 'anyway');
  assert.equal(box().hidden, true);
  const note = () => ({ text: '上次运行时卡住了', act: { kind: 'act', id: 'anyway', label: '仍要运行', run: () => done.push('跑') } });
  chrome.notice(note());
  assert.equal(box().hidden, false);
  assert.equal(box().children[0].textContent, '上次运行时卡住了');
  const first = action();
  first.click();
  chrome.notice(note());
  assert.equal(action(), first);
  assert.deepEqual(done, ['跑']);
  chrome.notice({ text: '更新 Coda 后，就能在这里运行' });
  assert.equal(action(), undefined);
  assert.equal(box().hidden, false);
  chrome.notice(null);
  assert.equal(box().hidden, true);
  chrome.destroy();
});
test('名字旁那一句：要人办的不跟着滑动藏，一直在的跟着藏', () => {
  const stays = (problem) => {
    const { chrome, page } = chromePage(true, 'canvas', { name: '露营', path: 'a.board.json', recent: [], problem });
    const corner = page.all.find((node) => node.className?.includes('cc-tl'));
    const value = corner.classes['cc-stay'];
    chrome.destroy();
    return value;
  };
  assert.equal(stays({ text: '没存上' }), true);
  assert.equal(stays({ text: '网上的素材没载入', standing: true }), false);
  assert.equal(stays(undefined), false);
});

/** 收起的那几样：三块、三颗收起钮、三条小条。 */
function tuckPage({ touch = false, facts = { name: '露营', path: 'a.board.json', recent: [] }, stored } = {}) {
  const kept = [];
  const more = stored === undefined ? {} : { tucked: { get: () => stored, set: (next) => kept.push(next) } };
  const { chrome, page, make } = chromePage(touch, 'canvas', facts, more);
  const tools = () => ({ phone: 'add', groups: [[{ kind: 'act', id: 'pen', label: '画笔', on: false, run() {} }]] });
  chrome.bottom(tools());
  chrome.assistant({ comments: { count: 2 }, tune: { count: 1, fresh: false } });
  const byId = (id) => page.all.find((node) => node.attributes['data-id'] === id);
  const block = (name) => page.all.find((node) => node.className?.split(' ').includes(name));
  const tucked = () => ['cc-tl', 'cc-tr', touch ? 'cc-plus' : 'cc-bar'].map((name) => block(name).classes['cc-tucked'] === true);
  const strips = () => ['file', 'assistant', 'bar'].map((part) => !byId(`show-${part}`).hidden);
  return { chrome, page, make, kept, byId, block, tucked, strips, redraw: (next = tools()) => chrome.bottom(next) };
}

test('收起：三块各收各的，交给宿主记；内容让位和压住多少一点不变', () => {
  const p = tuckPage({ stored: {} });
  const covered = JSON.stringify(p.chrome.layout.get());
  assert.ok(Object.values(p.chrome.layout.get().covered).some((value) => value > 0), '这个场面里本来就压着内容');
  assert.deepEqual([p.tucked(), p.strips()], [[false, false, false], [false, false, false]]);
  for (const part of ['file', 'assistant', 'bar']) p.byId(`tuck-${part}`).click();
  assert.deepEqual([p.tucked(), p.strips()], [[true, true, true], [true, true, true]]);
  assert.equal(JSON.stringify(p.chrome.layout.get()), covered);
  assert.deepEqual(p.kept.at(-1), { file: true, assistant: true, bar: true });
  p.byId('show-assistant').click();
  assert.deepEqual(p.tucked(), [true, false, true]);
  assert.deepEqual(p.kept.at(-1), { file: true, bar: true });
  p.chrome.destroy();
});

test('收起：打开时照记着的摆，第一帧就是', () => {
  const p = tuckPage({ stored: { assistant: true } });
  assert.deepEqual([p.tucked(), p.strips()], [[false, true, false], [false, true, false]]);
  assert.equal(p.kept.length, 0);
  p.chrome.destroy();
});

test('收着时：要人办的话让左上自己出来、说完收回去；一直在的只让小条变色', () => {
  const facts = { name: '露营', path: 'a.board.json', recent: [] };
  const p = tuckPage({ facts, stored: { file: true } });
  facts.problem = { text: '没存上', retry() {} };
  p.redraw();
  assert.deepEqual([p.tucked()[0], p.strips()[0], p.byId('tuck-file').parent.hidden], [false, false, true]);
  delete facts.problem;
  p.redraw();
  assert.deepEqual([p.tucked()[0], p.strips()[0]], [true, true]);
  facts.problem = { text: '网上的素材没载入', standing: true };
  p.redraw();
  assert.deepEqual([p.tucked()[0], p.strips()[0], p.byId('show-file').classes['cc-warn']], [true, true, true]);
  assert.equal(p.kept.length, 0, '冒出来、收回去都不改记着的');
  p.chrome.destroy();
});

test('收着时：拿着工具小条亮强调色；有没看过的调整、数变了，右上的小条带点', async () => {
  const p = tuckPage({ stored: { assistant: true, bar: true } });
  assert.equal(p.byId('show-bar').classes['cc-accent'], false);
  p.redraw({ phone: 'add', groups: [[{ kind: 'act', id: 'pen', label: '画笔', on: true, run() {} }]] });
  assert.equal(p.byId('show-bar').classes['cc-accent'], true);
  const dot = () => !p.byId('show-assistant').all.find((node) => node.className === 'cc-dot').hidden;
  p.chrome.assistant({ comments: { count: 2 }, tune: { count: 1, fresh: true } });
  assert.equal(dot(), true);
  p.chrome.block('comments', { content: () => () => {} });
  p.chrome.assistant({ comments: { count: 3 }, tune: { count: 1, fresh: false } });
  assert.equal(dot(), false, '数还在长的时候不算新事');
  await new Promise((resolve) => setTimeout(resolve, 1600));
  p.chrome.assistant({ comments: { count: 3 }, tune: { count: 1, fresh: false } });
  assert.equal(dot(), false);
  p.chrome.assistant({ comments: { count: 4 }, tune: { count: 1, fresh: false } });
  assert.equal(dot(), true);
  p.byId('show-assistant').click();
  p.byId('tuck-assistant').click();
  assert.equal(dot(), false, '看过了');
  p.chrome.destroy();
});

test('「收起」那一格长在各自那一块里：右上的在最左、别的在最右；地方先留好，底边按没长出时居中', () => {
  const p = tuckPage({ stored: {} });
  const grow = (part) => p.byId(`tuck-${part}`).parent;
  assert.equal(grow('file').parent, p.block('cc-tl'));
  assert.equal(p.block('cc-tl').children.at(-1), grow('file'));
  assert.equal(p.block('cc-tr').children[0], grow('assistant'));
  p.redraw({ phone: 'add', groups: [[{ kind: 'act', id: 'other', label: '别的', on: false, run() {} }]] });
  assert.equal(p.block('cc-bar').children.at(-1), grow('bar'), '重画一条以后还在最后');
  // 分隔线在格子和原有按钮之间。
  assert.deepEqual(['file', 'assistant', 'bar'].map((part) => grow(part).children.indexOf(p.byId(`tuck-${part}`))), [1, 0, 1]);

  const place = (node, box) => Object.assign(node, box);
  place(p.block('cc-tl'), { offsetLeft: 8 });
  place(p.block('cc-tr'), { offsetLeft: 640, offsetWidth: 152 });
  for (const part of ['file', 'assistant', 'bar']) grow(part).offsetWidth = 0;
  place(p.block('cc-bar'), { offsetWidth: 400 });
  p.redraw();
  const main = p.block('cc-tl-main');
  // 右上左沿 640，先减它那一格 37 和边距 8，再减左上自己的位置 8 和那一格 37。
  assert.equal(main.style.maxWidth, '550px');
  assert.equal(p.block('cc-bar').style.left, '200px');
  // 长到一半和长完，算出来的都一样。
  place(p.block('cc-tr'), { offsetLeft: 603, offsetWidth: 189 });
  grow('assistant').offsetWidth = 37;
  place(p.block('cc-bar'), { offsetWidth: 437 });
  grow('bar').offsetWidth = 37;
  p.redraw();
  assert.deepEqual([main.style.maxWidth, p.block('cc-bar').style.left], ['550px', '200px']);
  // 窄到居中时右边放不下那一格：一开始就靠左让出来（800 - 8 - 730 - 37），长出来时不再挪。
  for (const grown of [0, 37]) {
    place(p.block('cc-bar'), { offsetWidth: 730 + grown });
    grow('bar').offsetWidth = grown;
    p.redraw();
    assert.equal(p.block('cc-bar').style.left, '25px', `长出 ${grown}`);
  }
  p.chrome.destroy();
});

test('鼠标停在那一块上 0.2 秒才长出「收起」，走开 0.3 秒收回；键盘走到当场长', async () => {
  const p = tuckPage({ stored: {} });
  const shown = () => ['file', 'assistant', 'bar'].map((part) => p.byId(`tuck-${part}`).parent.classes['cc-show'] === true);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const tl = p.block('cc-tl');
  event(tl, 'pointerenter', { pointerType: 'mouse' });
  await wait(120);
  assert.deepEqual(shown(), [false, false, false]);
  await wait(130);
  assert.deepEqual(shown(), [true, false, false]);
  event(tl, 'pointerleave', { pointerType: 'mouse' });
  await wait(200);
  assert.deepEqual(shown(), [true, false, false]);
  await wait(150);
  assert.deepEqual(shown(), [false, false, false]);
  p.block('cc-tr').dispatchEvent(new Event('focusin'));
  assert.deepEqual(shown(), [false, true, false]);
  p.block('cc-tr').dispatchEvent(new Event('focusout'));
  assert.deepEqual(shown(), [false, false, false]);
  p.chrome.destroy();
});

test('iPhone 上没有收起：记着的不读不写，页面里没有那一格和那一截', () => {
  let read = 0;
  const { chrome, page } = chromePage(true, 'canvas', { name: '露营', path: 'a.board.json', recent: [] }, { tucked: { get: () => { read += 1; return { file: true, assistant: true, bar: true }; }, set: () => assert.fail('不该记') } });
  chrome.bottom({ phone: 'add', groups: [[{ kind: 'act', id: 'pen', label: '画笔', on: false, run() {} }]] });
  chrome.assistant({ comments: { count: 2 }, tune: null });
  assert.equal(read, 0);
  assert.deepEqual(page.all.filter((node) => node.attributes['data-tuck'] !== undefined), []);
  assert.ok(page.all.filter((node) => node.className?.includes('cc-float')).every((node) => node.classes['cc-tucked'] !== true));
  chrome.destroy();
});
