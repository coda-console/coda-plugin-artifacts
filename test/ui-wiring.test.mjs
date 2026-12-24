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
    if (selector.startsWith('[data-')) return selector.slice(6, -1) in this.dataset;
    if (selector.startsWith('.')) return this.className?.split(' ').includes(selector.slice(1));
    return selector === this.tag;
  }
  querySelectorAll(query) {
    return this.all.filter((node) => query.split(', ').some((selector) => node.matches(selector)));
  }
  querySelector(query) { return this.querySelectorAll(query)[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new Element(tag),
  createElementNS: (_, tag) => new Element(tag),
  createTextNode: () => new Element('#text'),
};
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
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
test('程序滚到开头保持滑动隐藏', () => {
  let state = {...initialSwipe, hidden:true, top:50};
  state = swipe('scroll', state, {type:'scroll',top:0,max:900,t:1000});
  assert.equal(state.hidden, true);
});
const { mountChrome } = await editorSource()('editor-kit/src/chrome/mount');
function chromePage(touch = false) {
  const doc = new EventTarget();
  const win = new EventTarget();
  doc.defaultView = win;
  Object.assign(win, { performance, ResizeObserver, Element, HTMLElement: Element, getComputedStyle: () => ({}), clearTimeout, setTimeout });
  const make = tag => {
    const e = new Element(tag);
    Object.assign(e, { ownerDocument: doc, clientWidth: 800, clientHeight: 650, offsetWidth: 35, offsetHeight: 30, scrollWidth: 35, scrollLeft: 0 });
    Object.assign(e.style, { setProperty() {}, removeProperty() {} });
    return e;
  };
  doc.createElement = make;
  doc.createElementNS = (_, tag) => make(tag);
  const page = make('body'), content = make('article');
  page.append(content);
  const chrome = mountChrome({ page, content, surface:'canvas', file:{get:()=>({name:'',recent:[]}), subscribe:()=>()=>{}}, touch });
  return { chrome, page, win };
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
    content: () => () => events.push('卸载 ' + name),
    closed: () => events.push('关闭 ' + name),
  });
  const removeFind = show('查找');
  const removeComment = show('批注');
  assert.deepEqual(events, ['卸载 查找', '关闭 查找']);
  removeFind();
  assert.equal(chrome.state.get().layer, 'near');
  removeComment();
  assert.equal(chrome.state.get().layer, null);
  assert.deepEqual(events, ['卸载 查找', '关闭 查找', '卸载 批注']);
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
