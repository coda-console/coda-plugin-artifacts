// 真的图片适配器走成品格式那一套随机（同 image-random.test.mjs），再加上圈一块：蒙版的、反过来的、照片、小图只露一块。写到哪一步断了都行、外面换图、撤销重做、恢复，写进文件的都是照圈画的。
// IMAGE_AREA_SEEDS=从-到 换一段种子跑；换过的不查每种情形碰没碰到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { round } from './support/derived-rounds.mjs';
import { realPicture } from './support/image-real.mjs';

const [from, to] = (process.env.IMAGE_AREA_SEEDS ?? '1066001-1066080').split('-').map(Number), met = new Map(), seen = { pixels: 0, invert: 0, photo: 0, told: 0, small: 0, own: 0, moved: 0, hole: 0 };
/** 记着哪几次落盘时圈着什么；笨办法不看那几圈就该认不出来，不然等于没核对。 */
const counting = (seed) => {
  const kind = realPicture(seed, { rings: true, crops: seed % 3 === 0 }), { shows } = kind;
  return { ...kind, async shows(documents, bytes, outside) {
    const good = await shows(documents, bytes, outside), ringed = Object.entries(documents).filter(([, { area, hidden }]) => area && !hidden);
    if (!good || ringed.length === 0) return good;
    if (ringed.some(([, { area }]) => area.type === 'pixels')) seen.pixels += 1;
    if (ringed.some(([, { area }]) => area.invert)) seen.invert += 1;
    const small = ringed.filter(([, { kind, opacity }]) => kind === 'picture' && opacity !== 0);
    if (small.length > 0) {
      seen.small += 1;
      const mine = small.filter(([path, { area }]) => area.about[0].layer === path.slice(7));
      if (mine.length > 0) seen.own += 1;
      if (mine.some(([, { at, area }]) => String(at) !== String(area.about[0].was.slice(4)))) seen.moved += 1;
      seen.hole += !(await shows({ ...documents, ...Object.fromEntries(small.map(([path, data]) => [path, { ...data, area: undefined }])) }, bytes, outside));
    }
    if (!ringed.some(([path]) => path === 'layers/photo')) return good;
    seen.photo += 1;
    seen.told += !(await shows({ ...documents, 'layers/photo': { ...documents['layers/photo'], area: undefined } }, bytes, outside));
    return good;
  } };
};
for (let seed = from; seed <= to; seed += 1) {
  test(`真的图片，圈着随机：几条都成立，种子 ${seed}`, async () => {
    for (const [what, times] of (await round(seed, { picture: counting })).met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('真的图片，圈着随机：每种情形都碰到过', (t) => {
  t.diagnostic(JSON.stringify(seen));
  if (process.env.IMAGE_AREA_SEEDS) return;
  const wanted = [...['appendFile', 'copyFile', 'open', 'rename', 'rm', 'writeFile'].map((name) => `${name} 之前进程没了`), 'person', 'agent', 'restore', 'replace', '撤销重做', '恢复到换图以前'];
  assert.deepEqual(wanted.filter((what) => !met.has(what)), [], `有的情形一次也没碰到，等于没测：${JSON.stringify(Object.fromEntries(met))}`);
  assert.ok(seen.pixels > 30 && seen.invert > 20 && seen.photo > 30 && seen.told > seen.photo * 0.6 && seen.small > 30 && seen.own > 10 && seen.moved > 3 && seen.hole > seen.small * 0.5, JSON.stringify(seen));
});
