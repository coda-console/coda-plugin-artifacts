// 编辑器加载前给不透明来源垫上的东西。先记下平台原本的表现（trace.native），再只在原本不能用时垫上：
// - localStorage、sessionStorage：沙箱里没有 allow-same-origin，取值就抛 SecurityError；OA 编辑器入口在 try 之外读它们。
//   换成只活在这一页内存里的实现（Coda 的视图本来也不保存站点数据）。只有写到一半的话（DRAFTS 开头的键：批注、「想怎么调」）
//   不放在这里：读写都直接走没交上的改动那一格（unsent.mjs 的 words），只有那一份，重新载入也还在；别的键照旧只活在这一页。
// - Worker（installWorkers，要先取文件，所以单独装）：插件视图里用插件文件的地址起不来 Worker（Mac、iPhone 上构造照常返回，随后报 error；
//   Chrome 同步抛 SecurityError），blob 地址的经典 Worker 都起得来（blob 模块 Worker 在 Chrome 里不行）。
//   编辑器的 Worker 脚本都是单文件经典脚本，所以先取到内容，用 blob 地址的经典 Worker 起。脚本在插件里用 brotli 压着（.js.br），页面解不开，
//   向模块取（lib/libs.mjs 的 own/）。

import { said } from './errors.mjs';
import { forReport } from './report-words.mjs';
import { SERVICE } from './service.mjs';
import { unsent } from './unsent.mjs';

/** 编辑器存草稿的键怎么开头（vendor/…/editor-kit/src/collab/comments.ts 的 localDrafts）。 */
const DRAFTS = 'ca-drafts:';

/** 内存里的 Storage，接口同 Web Storage（含 length、key）。 */
export function memoryStorage() {
  const items = new Map();
  return {
    get length() { return items.size; },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
    setItem: (key, value) => { items.set(String(key), String(value)); },
    removeItem: (key) => { items.delete(String(key)); },
    clear: () => { items.clear(); },
  };
}

/** 一样的 Storage，草稿那几个键读、写、删都直接走 `words`，这里不另存；列名字、数个数时草稿在前。 */
export function draftStorage(words, items = memoryStorage()) {
  const isDraft = (key) => String(key).startsWith(DRAFTS);
  const drafts = () => words.all().map(([key]) => key);
  return {
    get length() { return drafts().length + items.length; },
    key(index) {
      const names = drafts();
      return index < names.length ? names[index] ?? null : items.key(index - names.length);
    },
    getItem: (key) => (isDraft(key) ? words.read(String(key)) : items.getItem(key)),
    setItem(key, value) {
      if (isDraft(key)) words.write(String(key), String(value));
      else items.setItem(key, value);
    },
    removeItem(key) {
      if (isDraft(key)) words.write(String(key), null);
      else items.removeItem(key);
    },
    clear() {
      for (const key of drafts()) words.write(key, null);
      items.clear();
    },
  };
}

function probeStorage(name) {
  try {
    const storage = window[name];
    storage.setItem('coda-artifacts-probe', '1');
    storage.removeItem('coda-artifacts-probe');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forReport(error) };
  }
}

function shimStorage(trace, name, make = memoryStorage) {
  trace.native[name] = probeStorage(name);
  if (trace.native[name].ok) return;
  try {
    Object.defineProperty(window, name, { value: make(), configurable: true, enumerable: true });
    trace.shims.push(`${name}：内存实现`);
  } catch (error) {
    trace.shims.push(`${name}：垫不上（${forReport(error)}）`);
  }
}

/** 垫片之前的 Worker 构造函数（诊断用它测平台原本的表现）。 */
export const NativeWorker = globalThis.Worker; // 单元测试在 Node 里引用这个文件时没有它

/**
 * 编辑器的 Worker 改用 blob 地址起。`list` 是 editor/workers.json 的地址：构建脚本列出的 Worker 脚本，都是不依赖其他文件的经典脚本。
 * 编辑器加载前取到它们的内容（trace.workerScripts：真实地址 → Blob），各做一个 blob 地址；Worker 构造是同步的，所以要先取好。
 * 清单里每项是 { name, hash }：内容向模块要，记在编辑器起 Worker 时写的地址（清单旁边的 assets/<name>）名下。
 * 之后编辑器 `new Worker(<真实地址>, { type: 'module' })` 时换成这个 blob 地址的经典 Worker；清单外的地址照原样交给平台。
 * 每个 Worker（清单内外都算）记在 trace.workers：起法（via）、收到几条消息（messages）、出错信息（含构造时同步抛的错）。
 */
export async function installWorkers(trace, list) {
  const files = await (await fetch(list)).json();
  trace.workerScripts = new Map(await Promise.all(files.map(async ({ name, hash }) => {
    const from = `${SERVICE}files/libs/own/${hash}/${name}`;
    const failed = (why) => said(`取不到 Worker 脚本 ${from}：${why}`);
    const response = await fetch(from).catch(() => { throw failed('连不上插件'); });
    if (!response.ok) throw failed(`HTTP ${response.status}`);
    const script = await response.arrayBuffer().catch(() => { throw failed('读不全'); });
    return [new URL(`assets/${name}`, list).href, new Blob([script], { type: 'text/javascript' })];
  })));
  const blobs = new Map([...trace.workerScripts].map(([href, script]) => [href, URL.createObjectURL(script)]));
  function Worker(url, options) {
    const href = new URL(String(url), document.baseURI).href;
    const blob = blobs.get(href);
    const record = { url: href, name: options?.name ?? '', via: blob ? 'blob' : 'direct', messages: 0 };
    trace.workers.push(record);
    const { type: _type, ...classic } = options ?? {};
    let worker;
    try {
      worker = blob ? new NativeWorker(blob, classic) : new NativeWorker(url, options);
    } catch (error) {
      // 构造同步抛错（Chrome 对插件文件地址就这样）也是启动出错：先记下，再照原样抛给调用方。
      record.error = `构造时抛错：${forReport(error)}`;
      throw error;
    }
    worker.addEventListener('message', () => { record.messages += 1; });
    worker.addEventListener('error', (event) => { record.error = forReport(event); });
    return worker;
  }
  Worker.prototype = NativeWorker.prototype;
  window.Worker = Worker;
  trace.shims.push(`Worker：编辑器的 ${blobs.size} 个改用 blob 地址`);
}

/** 装上不用取文件的垫片（Worker 见 installWorkers）。 */
export function installShims(trace) {
  shimStorage(trace, 'localStorage', () => draftStorage(unsent.words));
  shimStorage(trace, 'sessionStorage');
}
