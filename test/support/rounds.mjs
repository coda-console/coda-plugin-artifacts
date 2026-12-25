// 随机测试里和格式无关的几样（白板的 adopt-rounds.mjs、文档的 tune-rounds.mjs 都用）：固定种子的随机数、一轮接一轮地跑、
// 命令行上按起始种子和秒数跑、把等的时间缩短。
import { fileURLToPath } from 'node:url';
import { LIMITS } from '../../plugin/lib/proposal/schema.mjs';
import { removeTempDirs } from './mock-coda.mjs';

/** 「最多等 10 秒」的那几处：平常等不到头，别让它们拖着进程不退；`hurry` 让它们只等这么久（毫秒），回答恢复的函数。 */
const realTimeout = globalThis.setTimeout;
let longest = 10_000;
let pace = 1;
/**
 * 面板算法的时限（sandbox.mjs 的 pump）：它在另一个线程里真的要算，机器一忙 250 毫秒都不够，算法被停掉，采纳就落空。
 * 赶着跑（quicken）的随机测试考的是先后，不考快慢：这时反而放宽。别处也有等 250 毫秒的，所以还要看是谁在等。
 */
const SLACK = 20;
const computing = (run, wait) => (wait === LIMITS.computeMs || wait === LIMITS.firstComputeMs) && String(run).includes("failed('timeout'");
const waitOf = (run, wait) => (computing(run, wait) ? wait * (pace > 1 ? SLACK : 1) : (wait ?? 0) / pace);
globalThis.setTimeout = (run, wait, ...rest) => (wait === 10_000 ? realTimeout(run, longest, ...rest).unref() : realTimeout(run, waitOf(run, wait), ...rest));
/** 等的都按这个倍数缩短（攒一批、等停顿、过会儿再试），好多跑几轮。 */
export const quicken = (times) => (pace = times);
export function hurry(ms) {
  longest = ms;
  return () => (longest = 10_000);
}

/** 同一个种子出同一串：`random(n)` 是 0 到 n-1，`chance(百分之几)`，`pick(几个里挑一个)`。 */
export function rng(seed) {
  let state = (seed * 7919 + 17) % 2147483647;
  const random = (n) => (state = (state * 48271) % 2147483647) % n;
  return { random, chance: (percent) => random(100) < percent, pick: (list) => list[random(list.length)] };
}

/**
 * 从 `seed` 起跑到 `more(跑了几轮)` 说停。`round(t, seed)` 回答 { problems, log, tags }，`t.after` 登记的收尾每轮结束时做。
 * 回答 { rounds, failed: [{ seed, problems, log }], tags }。`done` 在每轮收尾之后做。
 */
export async function runRounds(round, seed, more, done = () => {}) {
  const failed = [];
  const tags = new Map();
  let count = 0;
  for (; more(count); count += 1) {
    const cleanups = [];
    let result;
    try {
      result = await round({ after: (run) => cleanups.unshift(run) }, seed + count);
    } catch (error) {
      result = { problems: [`出错：${error.stack}`], log: [], tags: [] };
    }
    for (const run of cleanups) await run();
    await done();
    for (const tag of result.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    if (result.problems.length > 0) failed.push({ seed: seed + count, ...result });
  }
  return { rounds: count, failed, tags };
}

/** 直接执行 `url` 那个文件时：`node <文件> <起始种子> <秒数> [等待缩短几倍]`。 */
export async function roundsCli(url, round) {
  if (process.argv[1] !== fileURLToPath(url)) return;
  const [seed, seconds, times = 10] = process.argv.slice(2).map(Number);
  quicken(times);
  const until = performance.now() + seconds * 1000;
  const { rounds, failed, tags } = await runRounds(round, seed, () => performance.now() < until, removeTempDirs);
  for (const { seed, problems, log } of failed) console.log(`✖ ${seed}\n  ${[...log, ...problems.map((one) => `→ ${one}`)].join('\n  ')}`);
  console.log(`从 ${seed} 起 ${rounds} 轮，${failed.length} 轮不对；${[...tags].map(([tag, times]) => `${tag} ${times}`).join('，')}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
