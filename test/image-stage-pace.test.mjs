// 手按着时画多粗（stage.ts）：隔 1、2、4 点里最细的、一帧 24 毫秒内算得完的那一档。估的要和真要算的点数对得上。
import assert from 'node:assert/strict';
import test from 'node:test';
import { frame, imageWorld, openPage } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

const TONE = { kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord: '5' }, adjust: { type: 'tone', light: 5, contrast: 0, warm: 0, saturation: 0 } };
// 四格整的，加最右边一列只有 13 点宽的；它离中间最远，每一帧都最后算。
const [W, H] = [4 * 256 + 13, 256];
const pointsAt = (step) => (4 * Math.ceil(256 / step) + Math.ceil(13 / step)) * Math.ceil(H / step);

test('边上有一列很窄的格子，估的也和真要算的对得上：挑的是 24 毫秒里算得完的最细一档', async (t) => {
  // 钟是假的，只有合成才走，算一个点走 `each` 毫秒：快慢不看机器。
  let now = 0, each = 0, spent = [];
  t.mock.method(performance, 'now', () => now);
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: 3 }) }), { layers, again, id } = await it.open('a.png');
  await it.buffer.write(id, [{ op: 'set', path: 'layers/tone', data: TONE }], { actor: 'agent', session: 's1' });
  await again();
  const { core } = layers.code;
  const render = (scene, get, x, y, w, h, step = 1) => {
    now += w * h * each;
    spent.push([w * h, step]);
    return core.render(scene, get, x, y, w, h, step);
  };
  const seen = [];
  // 不隔点整个算一遍要这么多毫秒：正好在换档的两边。
  for (const [whole, step] of [[23, 1], [25, 2], [24 * pointsAt(1) / pointsAt(2) - 1, 2], [24 * pointsAt(1) / pointsAt(2) + 1, 4]]) {
    each = whole / pointsAt(1);
    const page = openPage({ ...layers, docs: layers.docs, code: { ...layers.code, core: { ...core, render } } });
    await page.settled();
    for (let i = 1; i <= 12; i += 1) {
      spent = [];
      page.desk.attempt('tone', { 'adjust.light': i * 4 }, true);
      await frame();
      if (i <= 6) continue; // 头几下还在量这台机器有多快
      assert.equal(spent.length, 5, '一下重算眼前的五格');
      const used = spent.reduce((sum, [points]) => sum + points, 0);
      assert.equal(used, pointsAt(spent[0][1]), '真算的点数');
      seen.push([Math.round(whole), spent[0][1], step]);
    }
    page.stop();
  }
  assert.deepEqual(seen.map(([whole, got]) => [whole, got]), seen.map(([whole, , want]) => [whole, want]), '[不隔点要几毫秒, 隔几点]');
});
