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
  after(node) {
    node.remove();
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node);
    node.parent = this.parent;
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
  const format = { name: 'markdown', extensions: ['.md'], typed: ['.md'], words: { file: '文档' }, home: { create: true } };
  const app = filesPage({
    container: host,
    phone: false,
    formats: [format],
    thumbs: async () => [],
    plan: async () => null, // 停手才问；机器慢时测试还没完就问到了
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

const { mountChrome } = await editorSource()('editor-kit/src/chrome/mount');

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
test('正在打开写在它自己那几行上：两份同时开各写各的，中途重画还写着，连点两下的等两次都完', async (t) => {
  const format = { name: 'markdown', extensions: ['.md'], typed: ['.md'], icon: '', words: { file: '文档', one: '这篇文档' }, home: { create: true, look: 'rows' } };
  const all = ['A', 'B', 'C'].flatMap((name) => rows(name).files);
  const asked = [];
  const { app, host } = page({ formats: [format], load: async () => ({ groups: [{ format: 'markdown', total: 3, files: all, aside: { total: 0, why: [], files: [] } }] }),
    pointed: { rows: () => [{ id: 'a', path: 'A.md', name: 'A', say: '第三季度' }], onChange: (run) => (asked.push(run), () => {}), watch() {} } });
  t.after(app.close);
  await app.refresh();
  const busy = () => host.querySelectorAll('[data-goes]').filter((node) => node.attributes['aria-busy']).map((node) => [node.className, node.dataset.goes, node.querySelector('.ca-files-going')?.text]);
  const heard = () => host.querySelector('.ca-files-heard').textContent;
  const note = () => host.all.find((node) => node.attributes.role === 'status' && node.className === 'ca-files-note');
  const written = (...names) => names.map(([kind, path]) => [`ca-files-${kind}`, path, '正在打开…']);
  assert.deepEqual(busy(), []);
  const first = app.opening('A.md', 'A');
  const again = app.opening('A.md', 'A');
  const other = app.opening('B.md', 'B');
  assert.deepEqual([busy(), heard(), 'hidden' in note().attributes || note().hidden], [written(['lead', 'A.md'], ['row', 'A.md'], ['row', 'B.md']), '正在打开 A、B…', true]);
  const old = host.querySelector('.ca-files-row');
  await app.refresh();
  asked[0]();
  assert.notEqual(host.querySelector('.ca-files-row'), old);
  assert.deepEqual(busy(), written(['lead', 'A.md'], ['row', 'A.md'], ['row', 'B.md']));
  first();
  assert.equal(busy().length, 3);
  again();
  assert.deepEqual([busy(), heard()], [written(['row', 'B.md']), '正在打开 B…']);
  other();
  assert.deepEqual([busy(), heard(), host.querySelectorAll('.ca-files-going').length], [[], '', 0]);
});
test('正在开的没有它那一行：写在搜索框下面，几份都写得下；列出来了就挪到行上，别的话说完了还写着', async (t) => {
  const format = { name: 'markdown', extensions: ['.md'], typed: ['.md'], icon: '', words: { file: '文档', one: '这篇文档' }, home: { create: true, look: 'rows' } };
  let files = [];
  const { app, host } = page({ formats: [format], load: async () => ({ groups: [{ format: 'markdown', total: files.length, files, aside: { total: 0, why: [], files: [] } }] }) });
  t.after(app.close);
  await app.refresh();
  const note = host.all.find((node) => node.attributes.role === 'status' && node.className === 'ca-files-note');
  const says = () => (note.hidden ? null : note.children[0].text);
  const made = app.opening('新的.md', '新的');
  assert.equal(says(), '正在打开 新的…');
  const pasted = app.opening('../别处/B.md', 'B');
  assert.equal(says(), '正在打开 新的、B…');
  app.say('插件还没回应，已经等了 3 秒。', { label: '再试一次', run() {} });
  assert.equal(says(), '插件还没回应，已经等了 3 秒。');
  app.say('');
  assert.equal(says(), '正在打开 新的、B…');
  files = [{ ...rows('新的').files[0] }];
  await app.refresh();
  assert.deepEqual([says(), host.querySelector('.ca-files-going')?.parent.parent.parent.dataset.goes], ['正在打开 B…', '新的.md']);
  made();
  pasted();
  assert.deepEqual([says(), host.querySelector('.ca-files-going')], [null, null]);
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
  const point = (on) => ({ phone: { kind: 'act', id: 'point', label: '指一处', on, tool: true, run() {} }, groups: [] });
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

test('正在做一件事的那一条：没说两种设备都换的，Mac 底边不变；说了的换上，不随收起藏；iPhone 上它的上方留着撤销重做', () => {
  const act = (id, label) => ({ kind: 'act', id, label, run() {} });
  const labels = (page, name) => page.all.filter((node) => node.dataset?.id && node.className?.includes('cc-b')).map((node) => node.dataset.id).filter((id) => name.includes(id));
  const { chrome, page } = chromePage();
  chrome.bottom({ phone: 'add', groups: [[act('text', '加字')]] });
  chrome.phoneMode({ groups: [[act('ratio', '比例')]], done() {} });
  assert.deepEqual(labels(page, ['text', 'ratio']), ['text']);
  chrome.phoneMode({ groups: [[act('ratio', '比例')]], done() {}, both: true });
  assert.deepEqual(labels(page, ['text', 'ratio']), ['ratio']);
  chrome.toggleTucked();
  const bar = page.all.find((node) => node.className?.split(' ').includes('cc-bar'));
  assert.ok(!bar.hidden && bar.classes['cc-stay'] !== false);
  chrome.phoneMode(null);
  assert.deepEqual(labels(page, ['text', 'ratio']), ['text']);
  chrome.destroy();

  const phone = chromePage(true);
  const undo = () => phone.page.all.find((node) => node.className?.split(' ').includes('cc-undo'));
  const back = [act('undo', '撤销'), { ...act('redo', '重做'), disabled: true }];
  phone.chrome.phoneMode({ groups: [[act('ratio', '比例')]], done() {}, both: true });
  assert.equal(undo().hidden, true, '没交就和从前一样，不摆');
  phone.chrome.phoneMode({ groups: [[act('ratio', '比例')]], done() {}, both: true, back });
  assert.equal(undo().hidden, false);
  phone.chrome.near({ anchor: () => null, content: () => noop, closed() {} });
  assert.equal(undo().hidden, true, '开着一层时让开');
  phone.chrome.destroy();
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

/** 收起的那几样：三块（iPhone 是右下那一颗）、收起那一颗、细条、来了新东西那一句。 */
function tuckPage({ touch = false, facts = { name: '露营', path: 'a.board.json', recent: [] }, stored, hint } = {}) {
  const kept = [];
  const asked = [];
  const more = { tucked: { get: () => stored === true, set: (next) => kept.push(next), ...(hint === undefined ? {} : { hint: () => { asked.push(1); return hint && asked.length === 1; } }) } };
  const { chrome, page, win, make } = chromePage(touch, 'canvas', facts, more);
  // 时钟自己拨。
  let clock = 1000;
  win.performance = { now: () => clock };
  // 那一句亮 5 秒：不真等，记下来到点了自己叫。
  const later = [];
  const real = setTimeout;
  win.setTimeout = (run, ms) => (ms === 5000 ? later.push(run) : real(run, ms));
  const tools = (on = false) => {
    const point = { kind: 'act', id: 'point', label: '指一处', text: true, on, tool: true, run() {} };
    return { phone: point, groups: [[point]] };
  };
  chrome.bottom(tools());
  chrome.assistant({ comments: { count: 2, replies: 1, ready: false }, tune: null });
  const byId = (id) => page.all.find((node) => node.attributes['data-id'] === id);
  const block = (name) => page.all.find((node) => node.className?.split(' ').includes(name));
  /** 左上、右上、底下那一条（iPhone 是右下那一颗）让开没有。 */
  const tucked = () => ['cc-tl', 'cc-tr', touch ? 'cc-plus' : 'cc-bar'].map((name) => block(name).classes['cc-tucked'] === true);
  const says = (text) => page.all.some((node) => node.textContent === text && node.parent && !node.parent.hidden);
  const key = (more2 = {}) => event(win, 'keydown', { key: '\\', metaKey: true, ...more2 });
  /** 收着时那一句现在的字；没有是 false。 */
  const words = () => !byId('news').hidden && byId('news').all.find((node) => node.className === 'cc-news-text').textContent;
  /** 细条上的蓝点在不在。 */
  const dot = () => byId('show').all.find((node) => node.className === 'cc-strip-dot').hidden === false;
  const tick = (ms) => (clock += ms);
  /** 在这个外框里换到另一份文件。 */
  const open = (path) => {
    facts.path = path;
    chrome.bottom(tools());
  };
  return { chrome, page, win, make, kept, asked, later, byId, block, tucked, says, words, dot, tick, open, key, bar: (on) => chrome.bottom(tools(on)) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const ALL = [true, true, true];
const NONE = [false, false, false];

test('收起：整套一起收、一起回来，记一个是或否；内容让位和压住多少一点不变', () => {
  const p = tuckPage();
  const covered = JSON.stringify(p.chrome.layout.get());
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.byId('tuck').textContent, p.chrome.state.get().tucked], [NONE, true, '收起', false]);
  assert.equal(p.byId('tuck').attributes.title, '收起 ⌘\\');
  p.byId('tuck').click();
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.chrome.state.get().tucked, p.kept], [ALL, false, true, [true]]);
  assert.equal(JSON.stringify(p.chrome.layout.get()), covered);
  p.byId('show').click();
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.chrome.state.get().tucked, p.kept], [NONE, true, false, [true, false]]);
  p.chrome.destroy();
});

test('收起：打开时照记着的摆，第一帧就是', () => {
  const p = tuckPage({ stored: true });
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.kept], [ALL, false, []]);
  p.chrome.destroy();
});

test('⌘\\：收、放都行；别处用掉了、连发、组字时不管', async () => {
  const p = tuckPage();
  p.key();
  await settle();
  assert.deepEqual([p.tucked(), p.kept], [ALL, [true]]);
  p.key();
  await settle();
  assert.deepEqual(p.tucked(), NONE);
  for (const not of [{ repeat: true }, { isComposing: true }, { shiftKey: true }, { altKey: true }, { metaKey: false }]) p.key(not);
  await settle();
  assert.deepEqual(p.tucked(), NONE);
  // 晚一步才说用掉了的（网页框里、编辑器里）也算数。
  const used = new Event('keydown', { cancelable: true });
  Object.assign(used, { key: '\\', metaKey: true });
  p.win.dispatchEvent(used);
  used.preventDefault();
  await settle();
  assert.deepEqual(p.tucked(), NONE);
  p.chrome.toggleTucked();
  assert.deepEqual(p.tucked(), ALL);
  p.chrome.destroy();
});

test('Mac 上只有人收、人放：划了、点了空处都不动', () => {
  const p = tuckPage();
  p.chrome.motion.swiped();
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.kept], [NONE, true, []]);
  p.byId('tuck').click();
  p.chrome.motion.tapped();
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.kept], [ALL, false, [true]], '点内容不把它叫回来');
  p.chrome.destroy();
});

test('在指：左上、右上让开，底边留着，放下回到原样；这时按收起等于收起', () => {
  const p = tuckPage();
  p.chrome.motion.aside(true);
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.chrome.state.get().tucked], [[true, true, false], true, false]);
  p.chrome.motion.aside(false);
  assert.deepEqual(p.tucked(), NONE);
  p.chrome.motion.aside(true);
  p.byId('tuck').click();
  p.chrome.motion.aside(false);
  assert.deepEqual([p.tucked(), p.chrome.state.get().tucked, p.kept], [ALL, true, [true]]);
  p.chrome.destroy();
});

test('收着时：要人办的话只让左上自己出来、说完收回去；拿着工具时底下那一条留着', () => {
  const facts = { name: '露营', path: 'a.board.json', recent: [] };
  const p = tuckPage({ facts, stored: true });
  facts.problem = { text: '没存上', retry() {} };
  p.bar(false);
  assert.deepEqual(p.tucked(), [false, true, true]);
  delete facts.problem;
  p.bar(false);
  assert.deepEqual(p.tucked(), ALL);
  facts.problem = { text: '网上的素材没载入', standing: true };
  p.bar(false);
  assert.deepEqual(p.tucked(), ALL, '一直在的话不出来');
  p.bar(true);
  assert.deepEqual([p.tucked(), p.byId('show').hidden], [[true, true, false], true]);
  assert.equal(p.kept.length, 0, '冒出来、收回去都不改记着的');
  p.chrome.destroy();
});

test('收着时光标走到标题、粗体里：那几颗亮着不是拿着工具，底下那一条不出来；iPhone 右下那一颗亮着也一样', () => {
  const run = () => {};
  const marks = (on) => ({ phone: { kind: 'act', id: 'edit', label: '编辑', text: true, on, run }, groups: [[
    { kind: 'open', id: 'heading', label: '标题', on, unroll: true, rows: () => [] }, { kind: 'act', id: 'bold', label: '粗体', on, run },
  ]] });
  const p = tuckPage({ stored: true });
  for (const on of [false, true, false]) {
    p.chrome.bottom(marks(on));
    assert.deepEqual([p.tucked(), p.byId('show').hidden], [ALL, false]);
  }
  p.chrome.destroy();
  const phone = tuckPage({ touch: true });
  const stays = () => phone.block('cc-plus').classes['cc-stay'];
  phone.chrome.bottom(marks(true));
  assert.equal(stays(), false);
  phone.bar(true);
  assert.equal(stays(), true, '正指着：不跟着滑动藏');
  phone.chrome.destroy();
});

test('收着重开：批注的清单第一次真的到手就是起点，那一次不算新事；随后、过后回的都说', () => {
  const p = tuckPage({ stored: true });
  const say = (replies, ready) => p.chrome.assistant({ comments: { count: replies, replies, ready }, tune: null });
  say(0, false);
  p.chrome.block('comments', { content: () => () => {} });
  p.tick(10000);
  say(0, false);
  say(3, true);
  assert.equal(p.words(), false, '刚到手：早就答过的三句');
  p.tick(100);
  say(4, true);
  assert.equal(p.words(), '助手回了一句', '紧接着回的');
  p.tick(60000);
  say(5, true);
  assert.equal(p.words(), '助手回了 2 句', '过后回的');
  p.chrome.destroy();
});

test('收着时在这个外框里换到另一份文件：那一份早就答过的不和上一份比，之后回的照样说', () => {
  const p = tuckPage({ stored: true });
  const say = (replies, ready = true) => p.chrome.assistant({ comments: { count: replies, replies, ready }, tune: null });
  p.chrome.block('comments', { content: () => () => {} });
  say(1);
  say(2);
  assert.equal(p.words(), '助手回了一句');
  // 换过去那一刻手上还是上一份的数。
  p.open('b.md');
  assert.deepEqual([p.words(), p.dot()], [false, false]);
  say(0, false);
  say(5);
  assert.equal(p.words(), false, '这一份早就有的');
  p.tick(100);
  say(6);
  assert.equal(p.words(), '助手回了一句');
  // 中间没交过「没到手」也一样。
  p.open('c.md');
  say(9);
  assert.equal(p.words(), false);
  say(10);
  assert.equal(p.words(), '助手回了一句');
  p.chrome.destroy();
});

test('收着重开、调整的清单来得比批注慢：早就有的两块不算新事，紧接着、过后给的才算', () => {
  const p = tuckPage({ stored: true });
  const say = (tune) => p.chrome.assistant({ comments: { count: 1, replies: 1, ready: true }, tune });
  p.chrome.block('comments', { content: () => () => {} });
  say({ count: 0, fresh: false, ready: false });
  p.tick(10000);
  say({ count: 2, fresh: true, ready: true });
  assert.equal(p.words(), false, '早就有的两块');
  p.tick(100);
  say({ count: 3, fresh: true, ready: true });
  assert.equal(p.words(), '助手给了一块新的调整');
  p.tick(60000);
  say({ count: 4, fresh: true, ready: true });
  assert.equal(p.words(), '助手给了 2 块新的调整');
  p.chrome.destroy();
});

test('收着时回复和调整各等各的：一样一直取不到，另一样照样说；晚到的那一次不算新事', () => {
  const p = tuckPage({ stored: true });
  const [never, two, three] = [{ count: 0, fresh: false, ready: false }, { count: 2, fresh: true, ready: true }, { count: 3, fresh: true, ready: true }];
  const say = (replies, tune) => p.chrome.assistant({ comments: { count: replies, replies, ready: true }, tune });
  p.chrome.block('comments', { content: () => () => {} });
  say(1, never);
  say(2, never);
  assert.equal(p.words(), '助手回了一句');
  say(2, two);
  assert.equal(p.words(), '助手回了一句', '这时才到手的两块不算进去');
  p.tick(100);
  say(2, three);
  assert.equal(p.words(), '助手回了 1 句、给了 1 块调整');
  p.chrome.destroy();
  // 反过来：批注一直取不到，给了调整照样说；这一页还没接上「调整」（null）也是没到手。
  const q = tuckPage({ stored: true });
  const give = (tune) => q.chrome.assistant({ comments: { count: 0, replies: 0, ready: false }, tune });
  give(null);
  give(two);
  assert.equal(q.words(), false, '刚接上，早就有的两块');
  q.tick(100);
  give(three);
  assert.equal(q.words(), '助手给了一块新的调整');
  q.chrome.destroy();
});

test('收着时断线重连：断着的时候点和那一句的账不动，接上来多出的都是新的', () => {
  const p = tuckPage({ stored: true });
  const say = (replies, count, ready = true) => p.chrome.assistant({ comments: { count: replies, replies, ready }, tune: { count, fresh: false, ready } });
  p.chrome.block('comments', { content: () => () => {} });
  say(1, 1);
  say(2, 1);
  p.later.at(-1)();
  assert.deepEqual([p.words(), p.dot()], [false, true]);
  say(0, 0, false);
  assert.deepEqual([p.words(), p.dot()], [false, true], '断着：点还在');
  say(2, 1);
  assert.deepEqual([p.words(), p.dot()], [false, true], '接上、没有多的：不重说');
  say(0, 0, false);
  say(4, 2);
  assert.equal(p.words(), '助手回了 3 句、给了 1 块调整');
  // 放着的时候断的，收起来以后才接上。
  p.chrome.toggleTucked();
  say(0, 0, false);
  p.chrome.toggleTucked();
  assert.equal(p.words(), false);
  say(5, 2);
  assert.equal(p.words(), '助手回了一句');
  p.chrome.destroy();
});

test('收着时来了新东西：细条变成一句，点它整套回来；过一会儿缩回细条带个点', () => {
  const p = tuckPage({ stored: true });
  p.chrome.block('comments', { content: () => () => {} });
  p.chrome.assistant({ comments: { count: 2, replies: 2 }, tune: { count: 0, fresh: false } });
  assert.equal(p.byId('news').hidden, true, '到手那一次不算新事');
  p.chrome.assistant({ comments: { count: 2, replies: 3 }, tune: { count: 0, fresh: false } });
  const words = () => p.byId('news').all.find((node) => node.className === 'cc-news-text').textContent;
  assert.deepEqual([p.byId('news').hidden, p.byId('show').hidden, words()], [false, true, '助手回了一句']);
  p.chrome.assistant({ comments: { count: 2, replies: 3 }, tune: { count: 1, fresh: true } });
  assert.equal(words(), '助手回了 1 句、给了 1 块调整', '又来一样：说总数');
  p.later.at(-1)();
  const dot = () => p.byId('show').all.find((node) => node.className === 'cc-strip-dot').hidden;
  assert.deepEqual([p.byId('news').hidden, p.byId('show').hidden, dot()], [true, false, false]);
  p.chrome.assistant({ comments: { count: 2, replies: 4 }, tune: { count: 1, fresh: true } });
  p.byId('news').click();
  assert.deepEqual([p.tucked(), p.byId('news').hidden, p.chrome.state.get().block, p.kept], [NONE, true, 'comments', [false]]);
  p.byId('tuck').click();
  assert.equal(dot(), true, '看过了');
  p.chrome.destroy();
});

test('收着时点「看看」：只回了一句就开那一条，说的是总数就开全部批注；给了新的调整停在那一页', () => {
  const p = tuckPage({ stored: true });
  const opened = [];
  const picked = [];
  p.chrome.block('comments', { content: () => () => {} });
  p.chrome.block('tune', { tabs: [{ id: '色', label: '色' }, { id: '字', label: '字', fresh: true }], pick: (id) => picked.push(id), content: () => () => {} });
  let whole = false;
  const say = (replies, tune = 0) => p.chrome.assistant({ comments: { count: 2, replies, latest: () => (opened.push(1), !whole) }, tune: { count: tune, fresh: false } });
  say(2);
  const see = () => {
    p.byId('news').click();
    const block = p.chrome.state.get().block;
    const out = [opened.splice(0).length, block, picked.splice(0).join()];
    assert.deepEqual(p.tucked(), NONE);
    p.chrome.close();
    p.byId('tuck').click();
    return out;
  };
  say(3);
  assert.deepEqual(see(), [1, null, ''], '一句：和点标记一样，不开整列');
  whole = true;
  say(4);
  assert.deepEqual(see(), [1, 'comments', ''], '整份的批注没有气泡：开全部批注');
  whole = false;
  say(6);
  assert.deepEqual(see(), [0, 'comments', ''], '两句');
  say(7, 1);
  assert.deepEqual(see(), [0, 'comments', ''], '一句加一块调整');
  say(7, 2);
  assert.deepEqual(see(), [0, 'tune', '字'], '一块新的调整');
  p.chrome.destroy();
});

test('那一句缩回以后点带蓝点的细条，和点「看看」一样；没有蓝点的细条、⌘\\ 只展开', async () => {
  const p = tuckPage({ stored: true });
  const opened = [];
  const picked = [];
  p.chrome.block('comments', { content: () => () => {} });
  p.chrome.block('tune', { tabs: [{ id: '色', label: '色' }, { id: '字', label: '字', fresh: true }], pick: (id) => picked.push(id), content: () => () => {} });
  const say = (replies, tune = 0) => p.chrome.assistant({ comments: { count: 2, replies, ready: true, latest: () => (opened.push(1), true) }, tune: { count: tune, fresh: false, ready: true } });
  /** 点开以后开的是什么；随后关掉、再收起。 */
  const after = () => {
    const out = [opened.splice(0).length, p.chrome.state.get().block, picked.splice(0).join()];
    assert.deepEqual(p.tucked(), NONE);
    p.chrome.close();
    p.byId('tuck').click();
    return out;
  };
  const press = () => {
    p.later.splice(0).at(-1)?.();
    assert.equal(p.byId('show').hidden, false, '缩回细条了');
    p.byId('show').click();
    return after();
  };
  say(2);
  say(3);
  assert.equal(p.dot(), true);
  assert.deepEqual(press(), [1, null, ''], '只回了一句：开那一条');
  say(5);
  assert.deepEqual(press(), [0, 'comments', ''], '说的是总数：开整列');
  say(5, 1);
  assert.deepEqual(press(), [0, 'tune', '字'], '只给了一块新的调整：停在那一页');
  say(6, 2);
  assert.deepEqual(press(), [0, 'comments', ''], '一句加一块');
  assert.equal(p.dot(), false);
  assert.deepEqual(press(), [0, null, ''], '没有蓝点：照常展开');
  // ⌘\ 只展开，不带人去看。
  say(7, 2);
  p.later.splice(0).at(-1)?.();
  assert.equal(p.dot(), true);
  p.key();
  await settle();
  assert.deepEqual(after(), [0, null, '']);
  p.chrome.destroy();
});

test('窄窗里面板停在底下：收起、展开内容的高度都不变，挪的只有面板和细条', (t) => {
  for (const stored of [false, true]) {
    const p = tuckPage({ stored });
    t.after(() => p.chrome.destroy());
    p.page.clientWidth = 560;
    const content = p.page.all.find((node) => node.tag === 'article');
    const root = p.block('ca-chrome');
    const vars = {};
    root.style.setProperty = (name, value) => (vars[name] = value);
    p.chrome.block('comments', { content: () => () => {} });
    p.chrome.open('comments');
    const panel = p.block('cc-block');
    /** 内容的高、面板离底边、细条垫在多高上面、开着的是哪一块。 */
    const look = () => [content.style.height, panel.style.bottom, vars['--cc-under'], p.chrome.state.get().block];
    const flip = () => p.chrome.toggleTucked();
    if (stored) flip();
    const open = look();
    assert.equal(p.chrome.layout.get().dock, 'bottom');
    assert.match(open[0], /calc/);
    assert.equal(open[1], 'calc(64px + env(safe-area-inset-bottom, 0px))');
    flip();
    const shut = look();
    assert.deepEqual([shut[0], shut[3]], [open[0], 'comments'], stored ? '收着打开的面板' : '收起');
    assert.deepEqual([shut[1], shut[2]], ['calc(0px + env(safe-area-inset-bottom, 0px))', `${Number.parseInt(open[2], 10) - 64}px`], '面板落到最底下，细条跟着');
    flip();
    assert.deepEqual(look(), open);
  }
});

test('iPhone 文档：快划的最后一段只在抬手时报到，只算划——露着的划得掉，藏着的划不出来；短短一点才算点', (t) => {
  const p = phonePage('scroll');
  t.after(() => p.chrome.destroy());
  const flick = () => {
    p.finger('touchstart', 100);
    p.finger('touchmove', 96);
    p.finger('touchend', 82);
  };
  flick();
  assert.equal(p.away(), true, '原来露着');
  flick();
  assert.equal(p.away(), true, '原来藏着');
  p.tap(p.body);
  assert.equal(p.away(), false);
});

test('收着时看旧版本：左上、右上自己出来，⌘\\ 照旧能收，记着的不动；退出以后还是收着', async () => {
  const p = tuckPage({ stored: true });
  const noop = () => {};
  const old = () => p.chrome.review({ label: '过去', compare: { on: false, toggle: noop }, restore: noop, leave: noop });
  const shown = () => [p.tucked()[0], p.tucked()[1], p.byId('show').hidden];
  const press = async () => { p.key(); await settle(); };
  old();
  assert.deepEqual(shown(), [false, false, true], '两角出来，细条不出');
  // 换一版、和现在比：还是看旧版本，收放过的不翻回来。
  await press();
  old();
  assert.deepEqual(shown(), [true, true, true]);
  await press();
  assert.deepEqual(shown(), [false, false, true]);
  p.chrome.review(null);
  assert.deepEqual([p.tucked(), p.byId('show').hidden, p.kept], [ALL, false, []]);
  // 放着进去的照平时：⌘\ 收起是记着的。
  await press();
  old();
  assert.deepEqual([shown(), p.kept], [[false, false, true], [false]]);
  await press();
  assert.deepEqual([shown(), p.kept], [[true, true, true], [false, true]]);
  p.chrome.review(null);
  assert.deepEqual(p.tucked(), ALL);
  p.chrome.destroy();
});

test('iPhone：右下那一颗后面接着「收起」，按了和划一下同一个藏着；那句话只说一次', () => {
  const p = tuckPage({ touch: true, stored: true, hint: true });
  assert.equal(p.byId('tuck').parent.parent, p.block('cc-plus'));
  assert.deepEqual([p.byId('show'), p.byId('news')], [undefined, undefined], '没有细条');
  assert.deepEqual([p.tucked()[0], p.chrome.state.get().away], [false, false], '记着的 Mac 那一个不照着摆');
  p.byId('tuck').click();
  assert.deepEqual([p.chrome.state.get().away, p.chrome.state.get().tucked, p.says('点空白处就回来')], [true, true, true]);
  p.chrome.motion.tapped();
  assert.deepEqual([p.chrome.state.get().away, p.chrome.state.get().tucked], [false, false]);
  p.byId('tuck').click();
  assert.deepEqual([p.chrome.state.get().away, p.asked.length, p.kept], [true, 2, []]);
  p.chrome.destroy();
});

test('iPhone 指着时按「收起」：随后放下不把四角叫回来；划掉的照旧放下就回来', () => {
  const p = tuckPage({ touch: true, hint: false });
  p.bar(true);
  p.byId('tuck').click();
  assert.equal(p.chrome.state.get().tucked, true);
  p.bar(false);
  assert.deepEqual([p.chrome.state.get().away, p.says('点空白处就回来')], [true, false]);
  p.chrome.motion.tapped();
  p.bar(true);
  p.chrome.motion.swiped();
  assert.equal(p.chrome.state.get().tucked, false, '划掉的不算按了收起');
  p.bar(false);
  assert.equal(p.chrome.state.get().away, false);
  p.chrome.destroy();
});

test('开着的几份列在名字那一层最上面：点一份换过去，× 从名单里去掉，眼前这份只收层；有要看的名字旁亮点', () => {
  const calls = [];
  const row = (id, more = {}) => ({ id, name: `名${id}`, path: `${id}.md`, icon: 'M1 1h2', ...more });
  const facts = { name: '名a', path: 'a.md', recent: [{ name: '别的', path: 'z.md' }], open: (path) => calls.push(['open', path]), off: (id) => calls.push(['off', id]), browse() {}, news: true, opened: [row('a', { here: true }), row('b', { dot: true })] };
  const { chrome, page } = chromePage(false, 'canvas', facts);
  const name = page.all.find((e) => e.attributes['data-opens'] === 'name');
  const dots = () => page.all.filter((e) => e.className === 'cc-dot' && !e.hidden).length;
  assert.equal(dots(), 1);
  name.click();
  assert.equal(dots(), 2);
  const layer = page.all.find((e) => e.dataset?.layer === 'name');
  assert.equal(layer.children[0].textContent, '开着的几份');
  const of = (id, path) => page.all.find((e) => e.attributes['data-id'] === id && e.attributes['data-path'] === path);
  assert.equal(of('off', 'b.md').attributes['aria-label'], '从名单里去掉「名b」');
  assert.equal(of('opened', 'a.md').attributes['aria-current'], 'true');
  of('off', 'b.md').click();
  assert.equal(chrome.state.get().layer, 'name', '去掉以后层还开着');
  of('opened', 'a.md').click();
  assert.equal(chrome.state.get().layer, null);
  name.click();
  of('opened', 'b.md').click();
  assert.deepEqual(calls, [['off', 'b'], ['open', 'b.md']]);
  chrome.destroy();
});

/** 底边交了「请助手做」的一页。`told` 是它点了几下。 */
function askPage(touch, ask = {}) {
  const made = chromePage(touch), told = [];
  const { chrome, page } = made;
  const groups = [[{ kind: 'act', id: 'text', label: '加字', text: true, run() {} }], [{ kind: 'act', id: 'undo', label: '撤销', icon: 'undo', text: true, run() {} }, { kind: 'act', id: 'redo', label: '重做', icon: 'redo', run() {} }]];
  const draw = (more = ask) => chrome.bottom({ phone: 'add', groups, ...(more && { ask: { on: false, toggle: () => told.push(1), ...more } }) });
  const of = (name) => page.all.find((node) => node.className?.split(' ').includes(name));
  const ids = (name) => (of(name) ? of(name).all.map((node) => node.attributes['data-id']).filter((id) => id && id !== 'tuck') : []);
  Object.assign(of('cc-ask'), { offsetLeft: 16 }); // 假页面不排版，挨着的两颗在哪自己给
  Object.assign(of('cc-plus'), { offsetLeft: 700 });
  draw();
  return { ...made, told, draw, of, ids, byId: (id) => page.all.find((node) => node.attributes['data-id'] === id) };
}

test('「请助手做」由外框摆：Mac 在底边最左；iPhone 在左下、不进 ＋，和右下那颗同在同不在；没交的什么都没有', () => {
  const mac = askPage(false);
  assert.deepEqual([mac.ids('cc-bar'), mac.of('cc-ask').hidden], [['ask', 'text', 'undo', 'redo'], true]);
  mac.draw(null);
  assert.deepEqual(mac.ids('cc-bar'), ['text', 'undo', 'redo']);
  mac.chrome.destroy();

  const phone = askPage(true);
  const both = () => [phone.of('cc-plus').hidden, phone.of('cc-ask').hidden];
  assert.deepEqual([both(), phone.ids('cc-ask')], [[false, false], ['ask']]);
  phone.of('cc-plus').all.find((node) => node.tagName === 'button' || node.attributes['data-id'] === 'add').click();
  assert.equal(phone.chrome.state.get().layer, 'add');
  assert.ok(!phone.ids('cc-layer').includes('ask') && phone.ids('cc-layer').includes('text'), phone.ids('cc-layer').join());
  phone.chrome.close();
  phone.chrome.phoneMode({ groups: [], done() {} });
  assert.deepEqual(both(), [true, true], '底下换成别的一条');
  phone.chrome.phoneMode(null);
  assert.deepEqual(both(), [false, false]);
  phone.draw(null);
  assert.deepEqual([both(), phone.content.attributes['data-ca-ask']], [[false, true], undefined]);
  phone.chrome.destroy();
});

test('「请助手做」：点了照做；现在不能用的灰着，点了说为什么、不照做；iPhone 刚改了东西，撤销、重做只剩图标', () => {
  for (const touch of [false, true]) {
    const p = askPage(touch);
    p.byId('ask').click();
    assert.equal(p.told.length, 1);
    p.draw({ why: '选了 13 件，一次最多说 12 件' });
    assert.equal(p.byId('ask').attributes['aria-disabled'], 'true');
    p.byId('ask').click();
    assert.equal(p.told.length, 1);
    assert.ok(p.page.all.some((node) => node.textContent === '选了 13 件，一次最多说 12 件' && !node.parent?.hidden), '说了为什么');
    p.draw();
    assert.equal(p.byId('ask').attributes['aria-disabled'], undefined);
    if (touch) {
      const words = () => { p.chrome.changed(); return p.of('cc-undo').all.filter((node) => node.className === 'cc-text').map((node) => node.textContent); };
      assert.deepEqual(words(), []);
      assert.deepEqual([p.of('cc-undo').hidden, p.ids('cc-undo').length > 0], [false, true]);
      p.draw(null);
      assert.deepEqual(words(), ['撤销', '重做'], '没有「请助手做」的照旧带字');
    }
    p.chrome.destroy();
  }
});
