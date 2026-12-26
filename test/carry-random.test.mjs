// 接着用上一份的记录，随机走：几个检出各写各的、互相接来接去，对错照场地自己的流水（support/carry-world.mjs）。
// 多跑：CARRY_ROUNDS=<轮数>；复现一轮：CARRY_SEED=<种子> CARRY_ROUNDS=1。
import assert from 'node:assert/strict';
import test from 'node:test';
import { carryRound } from './support/carry-world.mjs';

const ROUNDS = Number(process.env.CARRY_ROUNDS ?? 30);
const FIRST = Number(process.env.CARRY_SEED ?? 1);

test(`随机 ${ROUNDS} 轮：错接一次也没有，漏接只有说得出来的那一种`, async (t) => {
  t.mock.method(console, 'warn', () => {}); // 故意断在半路的会报
  const sum = { missed: {} };
  let next = FIRST;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < FIRST + ROUNDS) {
      const { missed, ...counts } = await carryRound(next++);
      for (const [key, n] of Object.entries(counts)) sum[key] = (sum[key] ?? 0) + n;
      for (const [key, n] of Object.entries(missed)) sum.missed[key] = (sum.missed[key] ?? 0) + n;
    }
  }));
  t.diagnostic(JSON.stringify(sum));
  assert.deepEqual(Object.keys(sum.missed).filter((why) => !['没走完的没带', '绕回更早的样子'].includes(why)), []);
  if (ROUNDS < 30) return;
  for (const [key, n] of Object.entries(sum)) if (key !== 'missed') assert.ok(n > 0, `「${key}」一次也没走到`);
});
