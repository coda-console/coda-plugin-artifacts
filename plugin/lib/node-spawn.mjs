// 在 Node 里起跑方案的 Worker（给试跑脚本和测试用）：在 worker_threads 外面套一层，样子和浏览器的 Worker 一样。
// 这只是换个线程跑、超时能停掉，不是安全边界；隔离靠视图里浏览器的 Worker。
import { Worker } from 'node:worker_threads';

// 补上浏览器 Worker 全局里脚本要用的三样。
const PRELUDE = `(() => {
  const { parentPort } = require('node:worker_threads');
  globalThis.self = globalThis;
  self.postMessage = (message) => parentPort.postMessage(message);
  self.addEventListener = (type, listener) => { if (type === 'message') parentPort.on('message', (data) => listener({ data })); };
})();
`;

/** createRunner 的 spawn。 */
export function nodeSpawn(source) {
  const worker = new Worker(PRELUDE + source, { eval: true, env: {}, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  let stopped = false;
  const adapter = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => worker.postMessage(message),
    terminate() {
      stopped = true;
      return worker.terminate();
    },
  };
  worker.on('message', (data) => adapter.onmessage?.({ data }));
  worker.on('error', (error) => adapter.onerror?.({ message: error.message }));
  worker.on('exit', (code) => !stopped && adapter.onerror?.({ message: `Worker 退出了（${code}）` }));
  return adapter;
}
