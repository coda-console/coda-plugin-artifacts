// 一条批注说着几处，随机走：每一处都和单独开成一条的一字不差（support/many-world.mjs）。
// 多跑：MANY_ROUNDS=<轮数>；复现一轮：MANY_SEED=<种子> MANY_ROUNDS=1。
import assert from 'node:assert/strict';
import test from 'node:test';
import { manyRound } from './support/many-world.mjs';

const ROUNDS = Number(process.env.MANY_ROUNDS ?? 25);
const FIRST = Number(process.env.MANY_SEED ?? 1);

for (const [kind, what] of [['md', '文档'], ['html', '网页']]) {
  test(`${what}随机 ${ROUNDS} 轮：改、删、搬、外面改、账写不成、停掉重开、旧版来回、接着用、找回，每一处都和单开的一样`, async (t) => {
    t.mock.method(console, 'warn', () => {}); // 故意写不成的会报
    const sum = {};
    let next = FIRST;
    await Promise.all(Array.from({ length: 5 }, async () => {
      while (next < FIRST + ROUNDS) for (const [key, n] of Object.entries(await manyRound(kind, next++))) sum[key] = (sum[key] ?? 0) + n;
    }));
    t.diagnostic(`${ROUNDS} 轮 ${JSON.stringify(sum)}`);
    if (ROUNDS < 25) return;
    // 「从空白拖走」少见，几十轮里常碰不到；many-places.test.mjs 里有固定的一条。文档没有空白处的点，走不到。
    for (const [key, n] of Object.entries(sum)) assert.ok(n > 0 || (key === '交出后从空白拖走的' && (kind === 'md' || ROUNDS < 500)), `「${key}」一次也没走到`);
  });
}
