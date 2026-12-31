// 成品格式的随机测试（test/support/derived-rounds.mjs）。DERIVED_SEEDS=从-到 换一段种子跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/derived-rounds.mjs';

// 1065001 起掺进只能看的图（第 12 条）。
const ranges = (process.env.DERIVED_SEEDS ?? '1-40,1065001-1065040').split(',').map((range) => range.split('-').map(Number));
let landings = 0, count = 0, mixed = 0;
const met = new Map();
// 一颗种子一条：时限按条算，机器忙的时候一颗要好几秒。
for (const [from, to] of ranges) for (let seed = from; seed <= to; seed += 1) {
  test(`随机：几条都成立，种子 ${seed}`, async () => {
    const answer = await round(seed);
    landings += answer.landings;
    count += 1;
    if (seed < 1_065_001) return;
    mixed += 1;
    for (const [what, times] of answer.met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('随机：这些种子真的写进过文件', () => assert.ok(landings >= count));
test('随机：掺了只能看的那些种子，每种情形都碰到过', (t) => {
  if (mixed === 0) return;
  const wanted = ['外面换上只能看的', '说着只能看', '只能看时写不进', '跨原图恢复：能改 → 只能看', '跨原图恢复：只能看 → 能改', '跨原图恢复：能改 → 能改', '只能看时恢复，记录写不进', '把只能看的原图放回去', '停手时只能看'];
  t.diagnostic(`${mixed} 颗：${wanted.map((what) => `${what} ${met.get(what) ?? 0}`).join('，')}`);
  if (mixed >= 40) assert.deepEqual(wanted.filter((what) => !met.has(what)), []);
});

// 种子 458 停手的时候，后台的写回正把记录写到一半：这一刀还没落完，得等它落了再看进程停没停。
test('随机：停下的那一刀落得慢，也认得出进程停了，重开过再核对', () => round(458, { tearMs: 30 }));
// 种子 1024106 的记录坏到一版都不剩，外面又换上一张：从头记起的第 1 版，不能写时复制时照样先欠着。
test('随机：记录全坏了，从头记起的那张还没人改过，欠着不算没留下', () => round(1_024_106));
