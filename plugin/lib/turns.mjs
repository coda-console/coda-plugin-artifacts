// 一份文件的记录目录可以整本换掉（carry.mjs，docs/module-api.md 第 17 节）。换之前读进内存的东西换完就作废，写回去会把新换上的盖掉。
// 每个目录数着换过几回：读的时候记下是第几回，写的时候带上，对不上就不写。
//
// 只拦写盘的那一下，不等谁的队列做完：批注的队列里有等着载入的任务，换正好在载入里做，互相等会卡死。
import { BufferError } from './errors.mjs';

const dirs = new Map(); // 目录 → { turn, writing: Set<Promise>, swap: Promise | null }

const REPLACED = Symbol('replaced');
/** 这次没写，是因为记录换过了：重新读、照新的再来一次就好。 */
export const isReplaced = (error) => error?.[REPLACED] === true;
const replaced = () => Object.assign(new BufferError('unavailable', '这份文件的记录刚换过，再试一次'), { [REPLACED]: true });

function placeOf(dir) {
  if (!dirs.has(dir)) dirs.set(dir, { turn: 0, writing: new Set(), swap: null });
  return dirs.get(dir);
}

/** 换过几回。读进内存之前记下，和读到的放在一起。 */
export const turnOf = (dir) => dirs.get(dir)?.turn ?? 0;

/**
 * 正在换就等它换完（换成没换成都算完）。下面 writeIn、swapIn 直接写这一句，不叫它：没人在换时它们一次都不能让出，
 * 不然同一拍里来的另一个会挤进「等完」和「登记、上锁」之间。
 */
export const swapped = async (dir) => {
  while (dirs.get(dir)?.swap) await dirs.get(dir).swap;
};

/**
 * 写这个目录里的一样东西。`turn`：要写的内容照的是第几回；对不上，或正在换，抛 isReplaced 认得的错，`write` 不会开始。
 * `turn` 为 null 的是不照着旧内容写的（往后追加、登记）：正在换就等换完，写进新的那本。
 */
export async function writeIn(dir, turn, write) {
  while (turn === null && dirs.get(dir)?.swap) await dirs.get(dir).swap;
  const place = placeOf(dir);
  if (turn !== null && (place.swap || place.turn !== turn)) throw replaced();
  const run = (async () => write())(); // 上面核对完到登记之间没有等待
  const done = run.then(() => {}, () => {});
  place.writing.add(done);
  try {
    return await run;
  } finally {
    place.writing.delete(done);
    if (place.turn === 0 && place.writing.size === 0 && !place.swap && dirs.get(dir) === place) dirs.delete(dir);
  }
}

const lines = new Map(); // 路径 → 最后排上的那一件
/**
 * 同一个路径的一件做完再做下一件：记录目录（接走、放回来、清掉，lost.mjs），或磁盘上的文件（写回，buffer.mjs、derived.mjs）。
 * `task` 里不能再给同一个路径排。
 */
export function inLine(path, task) {
  const run = (lines.get(path) ?? Promise.resolve()).then(task);
  const tail = run.then(() => {}, () => {});
  lines.set(path, tail);
  tail.then(() => lines.get(path) === tail && lines.delete(path));
  return run;
}

/**
 * 换掉这个目录：先拦住新的写，等正在写的落完，再做 `swap(flip)`。换上的那一刻（和改名在同一步里，中间没有等待）叫 flip()：
 * 以前读到的从这时起作废。没叫就是没换成，读到的照样算数。同一个目录一次只换一个。
 */
export async function swapIn(dir, swap) {
  while (dirs.get(dir)?.swap) await dirs.get(dir).swap;
  const place = placeOf(dir);
  const { promise, resolve } = Promise.withResolvers();
  place.swap = promise;
  try {
    while (place.writing.size > 0) await Promise.all(place.writing);
    return await swap(() => { place.turn += 1; });
  } finally {
    place.swap = null;
    resolve();
  }
}
