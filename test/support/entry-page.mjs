// 首页（view/host/entry.mjs）的测试页：DOM 换成够它用的几样替身，/files 接到真的 boards 服务。
import { boardsHandler } from '../../plugin/lib/boards.mjs';
import { chooseFile } from '../../plugin/view/host/entry.mjs';
import { SAMPLE, request, waitFor } from './mock-coda.mjs';

class Element {
  constructor(tag = 'div') {
    Object.assign(this, { tag, dataset: {}, children: [], parts: new Map(), listeners: new Map(), value: '', textContent: '', hidden: false });
  }

  get childElementCount() { return this.children.length; }

  get firstChild() { return this.children[0] ?? null; }

  append(...items) { this.children.push(...items); }

  replaceChildren(...items) { this.children = items; }

  /** 按类名要的：没有就现给一个；按标签名要的：找孩子里的第一个。 */
  querySelector(selector) {
    if (selector.startsWith('.')) return this.parts.get(selector) ?? this.parts.set(selector, new Element()).get(selector);
    for (const child of this.children) {
      const found = child.tag === selector ? child : child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  closest(selector) { return this.tag === selector ? this : null; }

  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }

  fire(type, event = {}) { for (const listener of this.listeners.get(type) ?? []) listener({ target: this, ...event }); }

  focus() {}

  blur() {}
}

/** `env`：mock-coda 的 setup。回答 { type(字), enter(), rows(), opened }：rows 是列出来的各行 { path, words }，opened 是交给 open 的路径。 */
export async function entryPage(t, { mock, state }) {
  const entry = new Element();
  const real = [globalThis.document, globalThis.fetch];
  const handler = boardsHandler(mock.host, SAMPLE, state);
  const page = { opened: [], asked: [], gate: null };
  globalThis.document = { getElementById: () => entry, createElement: (tag) => new Element(tag), activeElement: null };
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    page.asked.push(body.query);
    await page.gate;
    return request(handler, 'POST', `/${String(url).split('/').at(-1)}`, body);
  };
  const stop = new AbortController();
  t.after(() => {
    stop.abort();
    [globalThis.document, globalThis.fetch] = real;
  });
  const list = entry.querySelector('.ca-entry-list');
  const input = entry.querySelector('.ca-entry-path');
  // 点一行：事件冒到列表上。
  const { replaceChildren } = list;
  list.replaceChildren = (...items) => {
    replaceChildren.call(list, ...items);
    for (const { firstChild: button } of items) button.click = () => list.fire('click', { target: button });
  };
  chooseFile({ session: 's1', open: async (path) => (page.opened.push(path), path), signal: stop.signal });
  await waitFor(() => list.childElementCount > 0, '列出来');
  return Object.assign(page, {
    rows: () => list.children.map(({ firstChild: { dataset, parts } }) => ({ path: dataset.path, words: parts.get('.ca-entry-name').textContent })),
    /** 打字；`wait`：等搜完。 */
    async type(text, { wait = true } = {}) {
      const before = page.asked.length;
      input.value = text;
      input.fire('input');
      if (!wait) return;
      await waitFor(() => page.asked.length > before && page.asked.at(-1) === text.trim(), '搜过');
      await waitFor(() => entry.querySelector('.ca-entry-hint').textContent !== '正在找工作目录里的文件…');
      await new Promise((resolve) => setTimeout(resolve, 30));
    },
    async enter() {
      input.fire('keydown', { key: 'Enter' });
      await waitFor(() => page.opened.length > 0, '打开了');
      return page.opened.at(-1);
    },
  });
}
