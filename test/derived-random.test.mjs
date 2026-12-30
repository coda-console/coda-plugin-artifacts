// 成品格式的随机测试（test/support/derived-rounds.mjs）。DERIVED_SEEDS=从-到 换一段种子跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/derived-rounds.mjs';

const [from, to] = (process.env.DERIVED_SEEDS ?? '1-40').split('-').map(Number);
let landings = 0;
// 一颗种子一条：时限按条算，机器忙的时候一颗要好几秒。
for (let seed = from; seed <= to; seed += 1) test(`随机：几条都成立，种子 ${seed}`, async () => { landings += (await round(seed)).landings; });
test('随机：这些种子真的写进过文件', () => assert.ok(landings > to - from));

// 种子 458 停手的时候，后台的写回正把记录写到一半：这一刀还没落完，得等它落了再看进程停没停。
test('随机：停下的那一刀落得慢，也认得出进程停了，重开过再核对', () => round(458, { tearMs: 30 }));
// 种子 1024106 的记录坏到一版都不剩，外面又换上一张：从头记起的第 1 版，不能写时复制时照样先欠着。
test('随机：记录全坏了，从头记起的那张还没人改过，欠着不算没留下', () => round(1_024_106));
