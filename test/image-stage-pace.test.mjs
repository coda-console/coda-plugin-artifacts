// 手按着时画多粗（stage.ts）：隔 1、2、4 点里最细的、一帧 24 毫秒内算得完的那一档；挑定了就不来回跳。
import assert from 'node:assert/strict';
import test from 'node:test';
import { frame, imageWorld, openPage } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

const TONE = { kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord: '5' }, adjust: { type: 'tone', light: 5, contrast: 0, warm: 0, saturation: 0 } };
const SIDE = 4 * 256 + 13, CELLS = 25; // 右边一列、底下一排只有 13 点宽：点少，又离中间最远，每一帧都最后算

test('钟一毫秒才走一格，边上又有很窄的格子：挑的是 24 毫秒里算得完的最细一档，连着二十帧不变', async (t) => {
  // 假钟只有合成才走：一个点 `each` 毫秒，一格另加 0.05；里面照实累加，读出来只有整毫秒，和系统 WebKit 一样。
  let now = 0, each = 0, spent = [];
  t.mock.method(performance, 'now', () => Math.floor(now));
  const it = await imageWorld(t, { 'a.png': picture(SIDE, SIDE, { seed: 3 }) }), { layers, again, id } = await it.open('a.png');
  await it.buffer.write(id, [{ op: 'set', path: 'layers/tone', data: TONE }], { actor: 'agent', session: 's1' });
  await again();
  const { core } = layers.code;
  const render = (scene, get, x, y, w, h, step = 1) => {
    now += w * h * each + 0.05;
    spent.push(step);
    return core.render(scene, get, x, y, w, h, step);
  };
  const got = [], want = [];
  // 不隔点整个算一遍要这么多毫秒：20、27 在「隔不隔」的两边，80、110 在「隔 2 还是隔 4」的两边。
  for (const [whole, step] of [[20, 1], [27, 2], [80, 2], [110, 4]]) {
    each = whole / SIDE ** 2;
    const page = openPage({ ...layers, docs: layers.docs, code: { ...layers.code, core: { ...core, render } } });
    await page.settled();
    const steps = [];
    for (let i = 1; i <= 26; i += 1) {
      spent = [];
      page.desk.attempt('tone', { 'adjust.light': i * 3 }, true);
      await frame();
      assert.deepEqual(spent, Array(CELLS).fill(spent[0]), '一下重算眼前每一格，都一样粗');
      if (i > 6) steps.push(spent[0]); // 头几下还在量这台机器有多快
    }
    page.stop();
    got.push(`${whole}：${steps.join('')}`);
    want.push(`${whole}：${String(step).repeat(20)}`);
  }
  assert.deepEqual(got, want);
});
