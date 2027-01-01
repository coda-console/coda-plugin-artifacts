// 拿真的模型在真的页面上点几张真照片（harness-image.mjs 跑）。不进走查清单：要自己给下好的三个文件和照片。
//   node scripts/harness-image.mjs --only=real --pick=/下好的三个文件/ --pick-photos=/照片/
// 文件名就是内容的 sha256（和模块存的一样）。照片是 cat、pug、fence、brick2 四张 .jpg。每张正着、横着、倒着各点一次，横竖认出来的该是同一块。
import assert from 'node:assert/strict';
import { copyFile, readFile } from 'node:fs/promises';
import { headOf } from '../plugin/lib/image/head.mjs';

/** 点哪儿，长边缩到 1200 的那张上的。`more`：圈上以后再加、减哪一处。 */
const PHOTOS = {
  cat: { name: '猫', at: [500, 420], more: [['减一块', [345, 540], '左眼']] },
  pug: { name: '狗', at: [330, 950], more: [['减一块', [615, 640], '耳朵'], ['加一块', [615, 640], '耳朵']] },
  fence: { name: '铁丝网后面的猫', at: [470, 370], more: [] },
  brick2: { name: '砖墙前的猫', at: [850, 350], more: [] },
};
const TURNS = [['正', 0], ['横', 1], ['倒', 2]];

export const pickRealSteps = ({ DESK, SESSION, photos, plugin, at, run, until, shot, visit, onPage, bar, click, press, said }) => {
  const RING = `${DESK}.ring`;
  const calm = () => until('算完了', () => run(`!${RING}.busy() && !${RING}.asking()`), 60_000);
  /** 手上这一圈照没裁的原图数：每隔 4 个点一处，在不在里面。 */
  const cells = (w, h) => run(`(() => { const G = ${RING}.ground(), { mask, invert } = ${RING}.ring(), plane = ${DESK}.plane(), out = []; const seat = new Map();
    for (let y = 1; y < plane.h; y += 2) for (let x = 1; x < plane.w; x += 2) { const at = G.photo([x, y]); if (!at) continue; const key = Math.floor(at[1] / 4) * ${Math.ceil(w / 4)} + Math.floor(at[0] / 4); if (seat.has(key)) continue; const [i, j] = G.toCells([x, y]).map(Math.floor), [u, v] = [i - mask.at[0], j - mask.at[1]]; seat.set(key, (u >= 0 && v >= 0 && u < mask.w && v < mask.h && mask.data[v * mask.w + u] >= 128) !== Boolean(invert)); }
    for (const [key, on] of seat) if (on) out.push(key); return out; })()`).then((all) => new Set(all));
  const alike = (a, b) => { let both = 0; for (const one of a) both += b.has(one); return both / (a.size + b.size - both); };

  return Object.entries(PHOTOS).map(([key, { name, at: spot, more }]) => ({
    id: `real-${key}`, title: `真模型点「${name}」：正着、横着、倒着是同一块`, skip: !photos,
    async run() {
      const file = `${key}.jpg`, notes = [], seen = [];
      await copyFile(`${photos}/${file}`, at(file));
      const { id } = await plugin.buffer.open({ session: SESSION, path: file });
      const { w, h } = headOf(await readFile(at(file))), k = Math.max(w, h) / 1200;
      for (const [word, turn] of TURNS) {
        await plugin.buffer.write(id, [turn ? { op: 'set', path: 'frame', data: { box: { at: [0, 0], size: [w, h], tilt: 0 }, pose: { turn }, pad: [0, 0, 0, 0] } } : { op: 'delete', path: 'frame' }], { actor: 'agent', session: SESSION }).catch((error) => { if (turn) throw error; });
        const t0 = Date.now();
        await visit(file);
        console.log(`    ${name} ${word}：打开 ${Date.now() - t0} 毫秒`);
        await bar('area');
        await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
        await said(true);
        const seat = (p) => run(`(() => { const G = ${RING}.ground(), { w, h } = ${DESK}.plane(); let best = null, far = 1e9; for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) { const at = G.photo([i, j]); if (!at) continue; const d = Math.hypot(at[0] - ${p[0] * k}, at[1] - ${p[1] * k}); if (d < far) { far = d; best = [i, j]; } } return best; })()`);
        const tap = async (p) => press(...await onPage(await seat(p)));
        const began = Date.now();
        await tap(spot);
        await until('圈上了', () => run(`${RING}.ring() !== null`), 60_000);
        notes.push(`${word} ${Date.now() - began} 毫秒`);
        await calm();
        assert.ok(!(await said()).some((one) => /没认出来|没做成/.test(one)), (await said()).join('／'));
        seen.push(await cells(w, h));
        await until('提示收了', () => run("document.querySelector('.ca-chrome .cc-hint:not([hidden])') === null"), 15_000);
        await shot(`页面-${name}-${word}`);
        if (turn) continue;
        for (const [n, [way, p, what]] of more.entries()) {
          await said(true);
          await click('.ca-chrome .cc-bar button', way);
          await until('亮着', () => run(`${RING}.mode() !== null`));
          await tap(p);
          const spoke = await until('办完', async () => (await said()).find((one) => /分不出来|没认出来|没做成|本来就|已经在/.test(one)) ?? ((await run(`${RING}.mode() === null && !${RING}.asking()`)) && '成了'), 60_000);
          notes.push(`${way}（${what}）${spoke}`);
          if (spoke !== '成了') await click('.ca-chrome .cc-bar button', way);
          await calm();
          await shot(`页面-${name}-再${n + 1}`);
        }
      }
      const same = seen.slice(1).map((one) => alike(seen[0], one));
      notes.push(`横、倒和正的交并比 ${same.map((v) => v.toFixed(4)).join('、')}，占 ${((seen[0].size * 1600) / (w * h)).toFixed(1)}%`);
      assert.ok(same.every((v) => v > 0.97), notes.join('；'));
      return notes.join('；');
    },
  }));
};
