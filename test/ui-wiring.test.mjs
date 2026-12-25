import assert from 'node:assert/strict';
import test from 'node:test';
import { filesPage } from '../plugin/view/host/files-page.mjs';
import { initialSwipe, swipe } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/swipe.ts';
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
/** `node` 的尺寸变了。 */
const resized = (node) => { for (const one of [...observers]) if (one.nodes.has(node)) one.run([]); };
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
test('程序滚到开头保持滑动隐藏', () => {
  let state = {...initialSwipe, hidden:true, top:50};
  state = swipe('scroll', state, {type:'scroll',top:0,max:900,t:1000});
  assert.equal(state.hidden, true);
});
const { mountChrome } = await editorSource()('editor-kit/src/chrome/mount');
function chromePage(touch = false, surface = 'canvas', facts = { name: '', recent: [] }) {
  const doc = new EventTarget();
  const win = new EventTarget();
  doc.defaultView = win;
  Object.assign(win, { performance, ResizeObserver, Element, HTMLElement: Element, requestAnimationFrame: () => 0, getComputedStyle: () => ({ overflowY: 'auto' }), clearTimeout, setTimeout });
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
  const chrome = mountChrome({ page, content, surface, file:{get:()=>facts, subscribe:()=>()=>{}}, touch });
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
test('四角藏着时内容变短、框变高、字被拿掉一截：滚不出来就自己回来，还能滚就不动', () => {
  for (const how of ['内容变短', '框变高', '换了里面的']) {
    const { chrome, content, make } = chromePage(true, 'scroll');
    const [scroller, body] = [make('article'), make('div')];
    scroller.append(body);
    content.append(scroller);
    Object.assign(scroller, { clientHeight: 600, scrollHeight: 2000, scrollTop: 100 });
    const finger = (kind) => event(content, kind, { composedPath: () => [body, scroller, content], touches: [1], changedTouches: [{ identifier: 1, clientX: 5, clientY: 5 }] });
    const scroll = (top) => {
      scroller.scrollTop = top;
      const moved = new Event('scroll');
      Object.defineProperty(moved, 'target', { value: scroller });
      content.dispatchEvent(moved);
    };
    scroll(100);
    finger('touchstart');
    scroll(140);
    assert.equal(chrome.state.get().away, true);
    scroller.scrollHeight = 900;
    resized(body);
    assert.equal(chrome.state.get().away, true, `${how}：还能滚，不动`);
    if (how === '框变高') {
      scroller.clientHeight = 890;
      resized(scroller);
    } else if (how === '内容变短') {
      scroller.scrollHeight = 600;
      resized(body);
    } else {
      const next = make('div');
      scroller.replaceChildren(next);
      resized(body); // 拿掉的那个说一声
      scroller.scrollHeight = 600;
      resized(next);
    }
    assert.equal(chrome.state.get().away, false, how);
    assert.ok([...observers].every((one) => !one.nodes.has(body)), '回来以后不再看着');
    chrome.destroy();
  }
});
test('点一下以后程序滚不藏四角；拖过再抬手、浏览器取消掉的那一下以后照样藏', () => {
  for (const [how, lift, y, hides] of [['原地点一下', 'touchend', 5, false], ['拖过再抬手', 'touchend', -60, true], ['浏览器接管', 'touchcancel', 5, true]]) {
    const { chrome, content, make } = chromePage(true, 'scroll');
    const [scroller, body] = [make('article'), make('div')];
    scroller.append(body);
    content.append(scroller);
    Object.assign(scroller, { clientHeight: 600, scrollHeight: 2000, scrollTop: 100 });
    const finger = (kind, clientY) => event(content, kind, { composedPath: () => [body, scroller, content], touches: [1], changedTouches: [{ identifier: 1, clientX: 5, clientY }] });
    const scroll = (top) => {
      scroller.scrollTop = top;
      const moved = new Event('scroll');
      Object.defineProperty(moved, 'target', { value: scroller });
      content.dispatchEvent(moved);
    };
    // 不让那一下算成「点空白」来回换：按在按钮上。
    body.closest = () => body;
    scroll(100);
    finger('touchstart', 5);
    finger(lift, y);
    scroll(300);
    assert.equal(chrome.state.get().away, hides, how);
    chrome.destroy();
  }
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
