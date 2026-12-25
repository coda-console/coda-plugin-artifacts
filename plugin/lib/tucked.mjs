// 外框哪几块收着（左上、右上、底边，docs/module-api.md 第 9 节）：按格式、按 Mac／iPhone 各记各的，存在状态目录的 tucked.json。
// { v: 1, <格式>: { mac?: { file?: true, assistant?: true, bar?: true }, ios?: {…} } }
// 读不出、结构不对就当什么都没收着，下一次写出时整份换掉。
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './files.mjs';

export const TUCKED_FILE = 'tucked.json';
export const DEVICES = Object.freeze(['mac', 'ios']);
export const PARTS = Object.freeze(['file', 'assistant', 'bar']);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** 只认那三块、值为 true 的；别的丢掉。 */
export const cleanTucked = (value) => Object.fromEntries(PARTS.filter((part) => isObject(value) && value[part] === true).map((part) => [part, true]));

export function createTucked(state) {
  // 用到时才拼：只用来读写内容的服务（测试里的）可以不给状态目录。
  const path = () => join(state, TUCKED_FILE);
  // 读改写排成一队：Mac 和 iPhone 同时写各自那一格，不互相盖掉。
  let queue = Promise.resolve();
  const inTurn = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
  const read = async () => {
    try {
      const stored = JSON.parse(await readFile(path(), 'utf8'));
      return isObject(stored) && stored.v === 1 ? stored : { v: 1 };
    } catch {
      return { v: 1 };
    }
  };
  return {
    get: (format, device) => inTurn(async () => cleanTucked((await read())[format]?.[device])),
    set: (format, device, tucked) => inTurn(async () => {
      const stored = await read();
      stored[format] = { ...(isObject(stored[format]) ? stored[format] : {}), [device]: cleanTucked(tucked) };
      await mkdir(state, { recursive: true });
      await writeAtomic(path(), `${JSON.stringify(stored, null, 2)}\n`);
    }),
  };
}
