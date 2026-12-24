// 编辑器加载前给不透明来源垫上的东西。先记下平台原本的表现（trace.native），再只在原本不能用时垫上：
// - localStorage、sessionStorage：沙箱里没有 allow-same-origin，取值就抛 SecurityError；OA 编辑器入口在 try 之外读它们。
//   换成只活在这一页内存里的实现（Coda 的视图本来也不保存站点数据）。只有写到一半的话（DRAFTS 开头的键：批注、「想怎么调」）
//   另交一份给没交上的改动那一格（unsent.mjs 的 words），编辑器载入前从它取回来，重新载入也还在；别的键照旧只活在这一页。
// - Worker（installWorkers，要先取文件，所以单独装）：插件视图里用插件文件的地址起不来 Worker（Mac、iPhone 上构造照常返回，随后报 error；
//   Chrome 同步抛 SecurityError），blob 地址的经典 Worker 都起得来（blob 模块 Worker 在 Chrome 里不行）。
//   编辑器的 Worker 脚本都是单文件经典脚本，所以先取到内容，用 blob 地址的经典 Worker 起。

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

/** 一样的 Storage，草稿那几个键多一份底：先从 `words` 取回来，写、删的时候也告诉它。 */
export function draftStorage(words, items = memoryStorage()) {
  for (const [key, text] of words.all()) items.setItem(key, text);
  const tell = (key) => { if (String(key).startsWith(DRAFTS)) words.write(String(key), items.getItem(key)); };
  return {
    get length() { return items.length; },
    key: items.key,
    getItem: items.getItem,
    setItem(key, value) {
      items.setItem(key, value);
      tell(key);
    },
    removeItem(key) {
      items.removeItem(key);
      tell(key);
    },
    clear() {
      const keys = Array.from({ length: items.length }, (_, n) => items.key(n));
      items.clear();
      for (const key of keys) tell(key);
    },
  };
}

const describe = (error) => `${error?.name ?? 'Error'}: ${error?.message ?? error}`;

function probeStorage(name) {
  try {
    const storage = window[name];
    storage.setItem('coda-artifacts-probe', '1');
    storage.removeItem('coda-artifacts-probe');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describe(error) };
  }
}

function shimStorage(trace, name, make = memoryStorage) {
  trace.native[name] = probeStorage(name);
  if (trace.native[name].ok) return;
  try {
    Object.defineProperty(window, name, { value: make(), configurable: true, enumerable: true });
    trace.shims.push(`${name}：内存实现`);
  } catch (error) {
    trace.shims.push(`${name}：垫不上（${describe(error)}）`);
  }
}

/** 垫片之前的 Worker 构造函数（诊断用它测平台原本的表现）。 */
export const NativeWorker = globalThis.Worker; // 单元测试在 Node 里引用这个文件时没有它

/**
 * 编辑器的 Worker 改用 blob 地址起。`list` 是 editor/workers.json 的地址：构建脚本列出的 Worker 脚本，都是不依赖其他文件的经典脚本。
 * 编辑器加载前取到它们的内容（trace.workerScripts：真实地址 → Blob），各做一个 blob 地址；Worker 构造是同步的，所以要先取好。
 * 之后编辑器 `new Worker(<真实地址>, { type: 'module' })` 时换成这个 blob 地址的经典 Worker；清单外的地址照原样交给平台。
 * 每个 Worker（清单内外都算）记在 trace.workers：起法（via）、收到几条消息（messages）、出错信息（含构造时同步抛的错）。
 */
export async function installWorkers(trace, list) {
  const files = await (await fetch(list)).json();
  trace.workerScripts = new Map(await Promise.all(files.map(async (file) => {
    const href = new URL(file, list).href;
    const response = await fetch(href);
    if (!response.ok) throw new Error(`取不到 Worker 脚本 ${href}：HTTP ${response.status}`);
    return [href, await response.blob()];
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
      record.error = `构造时抛错：${describe(error)}`;
      throw error;
    }
    worker.addEventListener('message', () => { record.messages += 1; });
    worker.addEventListener('error', (event) => { record.error = event.message || '加载或运行出错'; });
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
