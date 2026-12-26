// 人有没有把外框（左上、右上、底边整套）收起（docs/module-api.md 第 9 节；只有 Mac 能收）：按格式记，存在状态目录的 tucked.json。
// { v: 1, <格式>: true, hinted: true }（`hinted`：iPhone 上「点空白处就回来」说过了，不分格式）
// 没有这个文件、内容坏了就当没收着，下一次写出时整份换掉。一时读不出（打开的文件太多、没权限）的不能这样写：
// 会把别的格式、说没说过一起丢掉。那一次不记，抛 unavailable；只是问的，当没收着。
// 每次带着页面的编号和第几次（page、turn）：页面等不到回答会接着说下一次、或把这一次再说一遍。同一页同一种格式，听到过后面的，早的不写；
// 同一次写成过，也不再写，不然会盖掉其间别的窗口记的。两个窗口之间照旧后到的算。
// 说到第几次、写成了没有只记在内存里（最近 MOST 页，同 cards.mjs），模块重启就忘了：那时才到的会照写。
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { writeAtomic } from './files.mjs';

export const TUCKED_FILE = 'tucked.json';
const MOST = 200;
const PAGE = /^[0-9a-z]{8,32}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createTucked(state) {
  // 用到时才拼：只用来读写内容的服务（测试里的）可以不给状态目录。
  const path = () => join(state, TUCKED_FILE);
  // 读改写排成一队：两种格式同时写各自那一格，不互相盖掉。
  let queue = Promise.resolve();
  const heard = new Map(); // 页面编号 → { 格式: { turn（听到过的最后是第几次）, written（那一次写成了没有） } }
  const inTurn = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
  const read = async () => {
    try {
      const stored = JSON.parse(await readFile(path(), 'utf8'));
      return isObject(stored) && stored.v === 1 ? stored : { v: 1 };
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return { v: 1 };
      throw new BufferError('unavailable', '收没收起的记录一时读不出，这次没记');
    }
  };
  const glance = () => read().catch(() => ({ v: 1 }));
  const write = async (stored) => {
    await mkdir(state, { recursive: true });
    await writeAtomic(path(), `${JSON.stringify(stored, null, 2)}\n`);
  };
  return {
    get: (format) => inTurn(async () => (await glance())[format] === true),
    /** `page`、`turn`：哪一页的第几次；都不带（旧的页面）就照写。 */
    async set(format, tucked, { page, turn } = {}) {
      const numbered = page !== undefined || turn !== undefined;
      if (numbered && (typeof page !== 'string' || !PAGE.test(page))) throw new BufferError('invalid', 'page 应为 8～32 个小写字母或数字');
      if (numbered && !(Number.isSafeInteger(turn) && turn > 0)) throw new BufferError('invalid', 'turn 应为从 1 往上加的序号');
      return inTurn(async () => {
        const mine = { turn, written: false };
        if (numbered) {
          const last = heard.get(page)?.[format];
          if (last && (turn < last.turn || (turn === last.turn && last.written))) return;
          const turns = { ...heard.get(page), [format]: mine };
          heard.delete(page);
          heard.set(page, turns);
          if (heard.size > MOST) heard.delete(heard.keys().next().value);
        }
        const stored = await read();
        stored[format] = tucked === true;
        await write(stored);
        mine.written = true;
      });
    },
    hinted: () => inTurn(async () => (await glance()).hinted === true),
    said: () => inTurn(async () => write({ ...(await read()), hinted: true })),
  };
}
