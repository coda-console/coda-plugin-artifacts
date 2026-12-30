// 真的图片适配器走成品格式那一套随机（同 image-random.test.mjs），再加上裁、加边、垫底：外面换图、拿回旧的成品、写到哪一步断了都行、撤销重做、恢复，写进文件的都是裁好的样子。
// IMAGE_CUT_SEEDS=从-到 换一段种子跑；换过的不查每种情形碰没碰到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/derived-rounds.mjs';
import { realPicture } from './support/image-real.mjs';

const [from, to] = (process.env.IMAGE_CUT_SEEDS ?? '1012601-1012700').split('-').map(Number), met = new Map(), sizes = { cut: 0, plain: 0, told: 0 };
/** 记着哪几次落盘时是裁过的；笨办法不看那一份就该认不出来，不然等于没核对。 */
const counting = (seed) => {
  const kind = realPicture(seed, { crops: true }), { shows } = kind;
  return { ...kind, async shows(documents, bytes, outside) {
    const good = await shows(documents, bytes, outside);
    if (good) sizes[documents.frame ? 'cut' : 'plain']++;
    const { frame, ...rest } = documents;
    if (good && frame) sizes.told += !(await shows(rest, bytes, outside));
    return good;
  } };
};
for (let seed = from; seed <= to; seed += 1) {
  test(`真的图片，裁着随机：几条都成立，种子 ${seed}`, async () => {
    for (const [what, times] of (await round(seed, { picture: counting })).met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('真的图片，裁着随机：每种情形都碰到过', () => {
  if (process.env.IMAGE_CUT_SEEDS) return;
  const wanted = [...['appendFile', 'copyFile', 'open', 'rename', 'rm', 'writeFile'].map((name) => `${name} 之前进程没了`), 'person', 'agent', 'restore', 'replace', '撤销重做', '外面换回我们写过的', '恢复到换图以前'];
  assert.deepEqual(wanted.filter((what) => !met.has(what)), [], `有的情形一次也没碰到，等于没测：${JSON.stringify(Object.fromEntries(met))}`);
  assert.ok(sizes.cut > 30 && sizes.plain > 30 && sizes.told > sizes.cut * 0.8, JSON.stringify(sizes));
});
