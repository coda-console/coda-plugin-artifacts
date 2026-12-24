// 给 Node 补一个浏览器样子的 Worker：收 blob 地址，里头用 lib/node-spawn.mjs 跑。视图的 shims.mjs 载入时就记下平台的 Worker，所以要最先引用这一份。
import { resolveObjectURL } from 'node:buffer';
import { nodeSpawn } from '../../plugin/lib/node-spawn.mjs';

globalThis.Worker ??= class {
  #waiting = [];
  #worker = null;
  #stopped = false;
  onmessage = null;
  onerror = null;
  constructor(url) {
    resolveObjectURL(url).text().then((source) => {
      if (this.#stopped) return;
      this.#worker = nodeSpawn(source);
      this.#worker.onmessage = (event) => this.onmessage?.(event);
      this.#worker.onerror = (event) => this.onerror?.(event);
      for (const message of this.#waiting.splice(0)) this.#worker.postMessage(message);
    });
  }
  postMessage(message) {
    if (this.#worker) this.#worker.postMessage(message);
    else this.#waiting.push(message);
  }
  terminate() {
    this.#stopped = true;
    return this.#worker?.terminate();
  }
};
