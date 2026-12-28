// 撤销和重做的随机测试（test/support/steps-rounds.mjs）。STEPS_SEEDS=从-到 换一段种子跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { pictures } from './support/derived-env.mjs';
import { photo } from './support/derived-format.mjs';
import { pictureMoves, pictureWorld, round } from './support/steps-rounds.mjs';

const [from, to] = (process.env.STEPS_SEEDS ?? '1-60').split('-').map(Number);
const total = {};
for (let seed = from; seed <= to; seed += 1) {
  test(`随机撤销：种子 ${seed}`, async (t) => {
    const env = await pictures({ first: photo(`原图 ${seed}`), clones: seed % 2 === 0 });
    env.start();
    await env.open();
    t.after(async () => {
      await env.buffer.close().catch(() => {});
      env.unregister();
    });
    for (const [name, count] of Object.entries(await round(seed, pictureWorld(env, { runtimeFor, photo }), pictureMoves))) total[name] = (total[name] ?? 0) + count;
  });
}
test('随机撤销：这些种子每一样都碰到了', (t) => {
  t.diagnostic(JSON.stringify(total));
  for (const name of ['undo', 'redo', 'partial', 'passed', 'again', 'invalid', 'unfit', 'kinds', 'clean']) assert.ok(total[name] > 0, `一次都没有：${name}`);
});
