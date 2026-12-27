// 成品格式的随机测试（test/support/derived-rounds.mjs）。DERIVED_SEEDS=从-到 换一段种子跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/derived-rounds.mjs';

const [from, to] = (process.env.DERIVED_SEEDS ?? '1-20').split('-').map(Number);
let landings = 0;
// 一颗种子一条：时限按条算，机器忙的时候一颗要好几秒。
for (let seed = from; seed <= to; seed += 1) test(`随机：五条都成立，种子 ${seed}`, async () => { landings += (await round(seed)).landings; });
test('随机：这些种子真的写进过文件', () => assert.ok(landings > to - from));
