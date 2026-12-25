// 人有没有把外框（左上、右上、底边整套）收起（docs/module-api.md 第 9 节；只有 Mac 能收）：按格式记，存在状态目录的 tucked.json。
// { v: 1, <格式>: true, hinted: true }（`hinted`：iPhone 上「点空白处就回来」说过了，不分格式）
// 读不出、结构不对就当没收着，下一次写出时整份换掉。
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './files.mjs';

export const TUCKED_FILE = 'tucked.json';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createTucked(state) {
  // 用到时才拼：只用来读写内容的服务（测试里的）可以不给状态目录。
  const path = () => join(state, TUCKED_FILE);
  // 读改写排成一队：两种格式同时写各自那一格，不互相盖掉。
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
  const write = async (stored) => {
    await mkdir(state, { recursive: true });
    await writeAtomic(path(), `${JSON.stringify(stored, null, 2)}\n`);
  };
  return {
    get: (format) => inTurn(async () => (await read())[format] === true),
    set: (format, tucked) => inTurn(async () => {
      const stored = await read();
      stored[format] = tucked === true;
      await write(stored);
    }),
    hinted: () => inTurn(async () => (await read()).hinted === true),
    said: () => inTurn(async () => write({ ...(await read()), hinted: true })),
  };
}
