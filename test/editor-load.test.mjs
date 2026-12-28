// 载入编辑器时哪样没取到（plugin/view/host/editor-load.mjs）：插进去的撤掉、记着的忘掉，人再点开就从头取；没取到脚本的另外记下，由外壳重新载入。
// 真的浏览器里（同一页再点开、共用块没取到）见 scripts/html-steps-load.mjs 的 load-broken。
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const VIEW = 'coda-view://view/view/';
const HTML = `<!doctype html><head>
<script type="module" crossorigin src="./assets/index-1.js"></script>
<link rel="modulepreload" crossorigin href="../shared/a-1.js">
<link rel="modulepreload" crossorigin href="../shared/b-1.js">
<link rel="stylesheet" crossorigin href="./assets/index-1.css">
</head>`;
const FORMAT = { name: 'markdown', editor: { page: './editor-markdown/index.html', global: 'codaMarkdown' } };
const resolve = (path) => new URL(path, VIEW).href;
const turn = () => new Promise((done) => setImmediate(done));

let head; // 页面 <head> 里现在有的
let pages; // 每次取入口页的回答，用完了照好的给
let asked; // 取过什么：[地址, 怎么取]
let copies = 0;
const NAMES = ['document', 'window', 'fetch', 'DOMParser'];
const before = Object.fromEntries(NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));

beforeEach(() => {
  head = [];
  pages = [];
  asked = [];
  const node = (tag) => {
    const one = new EventTarget();
    Object.assign(one, { tag, remove: () => { head = head.filter((other) => other !== one); } });
    // 真的节点上 onload、onerror 就是监听。
    for (const type of ['load', 'error']) one.addEventListener(type, () => one[`on${type}`]?.());
    return one;
  };
  const attributes = (text) => Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
  const values = {
    document: { createElement: node, head: { append: (one) => head.push(one) } },
    window: { codaMarkdown: { mount() {} } },
    fetch: async (url, how) => { asked.push([url, how]); return pages.shift()?.(url) ?? new Response(HTML); },
    // 只认这几处要的查法：标签名加 rel 或 type。
    DOMParser: class {
      parseFromString(html) {
        return { querySelectorAll(what) {
          const [, tag, name, value] = /^(\w+)\[(\w+)="([^"]+)"\]/.exec(what);
          return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].map(([text]) => attributes(text)).filter((one) => one[name] === value).map((one) => ({ getAttribute: (key) => one[key] ?? null }));
        } };
      }
    },
  };
  for (const name of NAMES) Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
});
afterEach(() => {
  for (const name of NAMES) {
    if (before[name]) Object.defineProperty(globalThis, name, before[name]);
    else delete globalThis[name];
  }
});

/** 一页新的：「脚本没取到过」记在模块里，一页一份。 */
const fresh = () => import(`../plugin/view/host/editor-load.mjs?page=${copies += 1}`);
const find = (part) => head.find((one) => (one.href ?? one.src).includes(part));
const answer = (part, type) => find(part).dispatchEvent(new Event(type));

test('样式、共用的几块、入口一起插进来，都到了才算载入；只载入一次', async () => {
  const { editorStore, scriptsFailed } = await fresh();
  const store = editorStore(resolve);
  const own = store.of(FORMAT);
  store.use(own);
  const loading = own.load();
  await turn();
  assert.deepEqual(head.map((one) => [one.rel ?? one.type, one.href ?? one.src, one.crossOrigin]), [
    ['stylesheet', `${VIEW}editor-markdown/assets/index-1.css`, ''],
    ['modulepreload', `${VIEW}shared/a-1.js`, ''], ['modulepreload', `${VIEW}shared/b-1.js`, ''],
    ['module', `${VIEW}editor-markdown/assets/index-1.js`, ''],
  ]);
  answer('index-1.js', 'load');
  assert.equal(await Promise.race([loading.then(() => '好了'), turn().then(() => '还在等')]), '还在等', '样式没到就算好了');
  answer('index-1.css', 'load');
  assert.equal(await loading, globalThis.window.codaMarkdown);
  assert.equal(store.of(FORMAT).load(), loading);
  assert.equal(head.length, 4);
  assert.equal(scriptsFailed(), false);
});

test('入口页没取到、样式没取到：抛错，插进去的都撤掉，再点开从头取就好；不用重新载入', async () => {
  const { editorStore, scriptsFailed } = await fresh();
  const store = editorStore(resolve);
  pages = [() => new Response('', { status: 503 })];
  await assert.rejects(store.of(FORMAT).load(), /入口页没取到：HTTP 503/);
  assert.equal(head.length, 0);
  // 客户端没拿到文件时 fetch 自己抛错：不把浏览器的话给人看。
  pages = [() => Promise.reject(new TypeError('Load failed'))];
  await assert.rejects(store.of(FORMAT).load(), { message: '编辑器的入口页没取到', ours: true });

  const second = store.of(FORMAT).load();
  await turn();
  answer('index-1.css', 'error');
  await assert.rejects(second, /样式载入失败：.*index-1\.css/);
  assert.equal(head.length, 0);
  assert.equal(scriptsFailed(), false);

  const third = store.of(FORMAT).load();
  await turn();
  for (const part of ['index-1.css', 'index-1.js']) answer(part, 'load');
  assert.ok(await third);
});

test('脚本没取到：撤掉、忘掉，另外记下这一页要重新载入', async () => {
  const { editorStore, scriptsFailed } = await fresh();
  const store = editorStore(resolve);
  const first = store.of(FORMAT);
  const loading = first.load();
  await turn();
  const script = find('index-1.js');
  answer('index-1.css', 'error'); // 样式先没取到，已经算失败、撤掉了；脚本后来也没取到，照样要记下
  await assert.rejects(loading, /样式载入失败/);
  assert.equal(scriptsFailed(), false);
  script.dispatchEvent(new Event('error'));
  assert.equal(scriptsFailed(), true);
  // WebKit 留着没取到的回答，得要一次新的，重新载入以后才会真的去取。
  assert.deepEqual(asked.filter(([, how]) => how?.cache === 'reload').map(([url]) => url), ['shared/a-1.js', 'shared/b-1.js', 'editor-markdown/assets/index-1.js'].map((path) => VIEW + path));
  assert.equal(head.length, 0);
  assert.notEqual(store.of(FORMAT), first);
});

test('Worker 脚本没取到也忘掉，再点开重取；取到了只取一次', async () => {
  const { editorStore } = await fresh();
  const store = editorStore(resolve);
  let runs = 0;
  const run = async () => { if ((runs += 1) === 1) throw new Error('没取到'); return '好'; };
  await assert.rejects(store.of(FORMAT).workers(run), /没取到/);
  assert.equal(await store.of(FORMAT).workers(run), '好');
  assert.equal(await store.of(FORMAT).workers(run), '好');
  assert.equal(runs, 2);
});

test('样式只让正用着的生效，迟到的也是', async () => {
  const { editorStore } = await fresh();
  const store = editorStore(resolve);
  const own = store.of(FORMAT);
  store.use(own);
  const loading = own.load();
  await turn();
  assert.equal(find('index-1.css').media, 'all');
  store.use(null);
  const style = find('index-1.css');
  assert.equal(style.media, 'not all');
  style.sheet = { media: { mediaText: 'all' } };
  for (const part of ['index-1.css', 'index-1.js']) answer(part, 'load');
  await loading;
  assert.equal(style.sheet.media.mediaText, 'not all');
  store.use(own);
  assert.equal(style.sheet.media.mediaText, 'all');
});
