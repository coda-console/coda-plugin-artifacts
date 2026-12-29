// 外面同时改：同一张真图的两份登记一起写，外面还在换图（test/support/image-beside.mjs，核对写在那里）。BESIDE_SEEDS=从-到 换一段种子跑；换过的不查每种情形碰没碰到。IMAGE_MET=1 打出每种碰到几次。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/image-beside.mjs';

const [from, to] = (process.env.BESIDE_SEEDS ?? '1-80').split('-').map(Number);
const met = new Map();
let landings = 0;
for (let seed = from; seed <= to; seed += 1) {
  test(`两份登记一起写同一张图，种子 ${seed}`, async () => {
    const one = await round(seed);
    landings += one.landings;
    for (const [what, times] of one.met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('两份登记一起写：真的写进过文件，每种情形都碰到过', () => {
  assert.ok(landings > to - from);
  if (process.env.IMAGE_MET) console.log(Object.fromEntries([...met].sort()));
  if (process.env.BESIDE_SEEDS) return;
  const wanted = [
    '两边都在出图，一起放', '两边出图时外面换图', '出图途中换了底，也收下了', '换下的是外面的', '换下的是对方写的', '换下的是自己写的', '没写进去就被换掉，记了一笔', '头一张还欠着就被换掉',
    'person', 'agent', 'restore', 'replace', 'same', 'vanish', 'tear', 'crash', 'unloggable', ...['appendFile', 'open', 'rename', 'writeFile'].flatMap((name) => [`${name} 之前进程没了`, `${name} 之前外面换图`]),
  ];
  assert.deepEqual(wanted.filter((what) => !met.has(what)), [], '有的情形一次也没碰到，等于没测');
});
