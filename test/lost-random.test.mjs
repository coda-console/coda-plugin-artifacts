// 找回，随机走：接来接去、放回、提交、归档、从外面改以后，没列出来的一定还在别处看得到（support/lost-world.mjs）。
// 多跑：LOST_ROUNDS=<轮数>；复现一轮：LOST_SEED=<种子> LOST_ROUNDS=1。
import assert from 'node:assert/strict';
import test from 'node:test';
import { lostRound } from './support/lost-world.mjs';

const ROUNDS = Number(process.env.LOST_ROUNDS ?? 30); // 平时每次检查都跑，几秒的事；改了规矩先跑 LOST_ROUNDS=100 以上
const FIRST = Number(process.env.LOST_SEED ?? 1);
const UNTIL = process.env.LOST_ROUNDS ? Infinity : 30_000; // 机器忙时到点就不再开新的一轮

test(`随机 ${ROUNDS} 轮：没列出来的，都装在一份列着的、或现在打得开的里`, async (t) => {
  const start = performance.now();
  const sum = {};
  let next = FIRST;
  let done = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < FIRST + ROUNDS && performance.now() - start < UNTIL) {
      for (const [key, n] of Object.entries(await lostRound(next++))) sum[key] = (sum[key] ?? 0) + n;
      done += 1;
    }
  }));
  t.diagnostic(`${done} 轮 ${JSON.stringify(sum)}`);
  assert.ok(done > 0);
  if (done < 100) return; // 轮数少时有的情形碰不上
  for (const [key, n] of Object.entries(sum)) assert.ok(n > 0, `「${key}」一次也没走到`);
});
