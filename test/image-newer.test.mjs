// 新版 → 旧版 → 新版，两头都是真的图片适配器（test/support/image-later.mjs，核对写在那里）。IMAGE_NEWER_SEEDS=从-到 换一段种子跑；换过的不查每种情形碰没碰到。IMAGE_MET=1 打出每种碰到几次。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/image-later.mjs';

const [from, to] = (process.env.IMAGE_NEWER_SEEDS ?? '1-60').split('-').map(Number);
const met = new Map();
for (let seed = from; seed <= to; seed += 1) {
  test(`真的图片，新 → 旧 → 新，种子 ${seed}`, async () => {
    for (const [what, times] of (await round(seed)).met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('真的图片，新 → 旧 → 新：每种情形都碰到过', () => {
  if (process.env.IMAGE_MET) console.log(Object.fromEntries([...met].sort()));
  if (process.env.IMAGE_NEWER_SEEDS) return;
  const wanted = [
    ...['层的 kind', 'adjust.type', 'area.type', '层上的新键', 'canvas.v', '新路径', '没见过的混合'].map((name) => `新版写了${name}`), '认不得的只在历史里', '还欠着没写进文件',
    ...['人的动作', '撤销重做', '整份写', '助手写', '采纳', '恢复', '传图', '回批注', '在图上开批注', '外面换图', '外面换回以前的', '读不了的', '删掉放回', '重启', '空闲放掉', '看认不得的版本', '看认得的版本'].map((what) => `旧版：${what}`),
    '换回来接着欠的写', '换回来文件已经换过',
  ];
  assert.deepEqual(wanted.filter((what) => !met.has(what)), [], '有的情形一次也没碰到，等于没测');
});
