// 编辑器加载前给不透明来源垫上的东西。先记下平台原本的表现（trace.native），再只在原本不能用时垫上：
// - localStorage、sessionStorage：沙箱里没有 allow-same-origin，取值就抛 SecurityError；OA 编辑器入口在 try 之外读它们。
//   换成只活在这一页内存里的实现（Coda 的视图本来也不保存站点数据）。
// - Worker（installWorkers，要先取文件，所以单独装）：插件视图里用插件文件的地址起不来 Worker（Mac、iPhone 上构造照常返回，随后报 error；
//   Chrome 同步抛 SecurityError），blob 地址的经典 Worker 都起得来（blob 模块 Worker 在 Chrome 里不行）。
//   编辑器的 Worker 脚本都是单文件经典脚本，所以先取到内容，用 blob 地址的经典 Worker 起。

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

function shimStorage(trace, name) {
  trace.native[name] = probeStorage(name);
  if (trace.native[name].ok) return;
  try {
    Object.defineProperty(window, name, { value: memoryStorage(), configurable: true, enumerable: true });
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
  shimStorage(trace, 'localStorage');
  shimStorage(trace, 'sessionStorage');
}
