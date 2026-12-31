// 手按着时画多粗（stage.ts）：隔 1、2、4 点里最细的、一帧 24 毫秒内算得完的那一档；挑定了就不来回跳。
import assert from 'node:assert/strict';
import test from 'node:test';
import { frame, imageWorld, openPage, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';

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

test('等圈的蒙版：没到时一格也不算，等了多久都不进估时；到了接着照原来那么粗', async (t) => {
  let now = 0, spent = [];
  t.mock.method(performance, 'now', () => Math.floor(now));
  const it = await imageWorld(t, { 'a.png': picture(SIDE, SIDE, { seed: 3 }) }), { layers, again, id } = await it.open('a.png');
  await it.buffer.write(id, [{ op: 'set', path: 'layers/tone', data: TONE }], { actor: 'agent', session: 's1' });
  await again();
  const { core } = layers.code;
  const render = (scene, get, x, y, w, h, step = 1) => {
    now += w * h * (20 / SIDE ** 2) + 0.05; // 整个算一遍 20 毫秒：不用隔点
    spent.push(step);
    return core.render(scene, get, x, y, w, h, step);
  };
  let release, asked = 0;
  const { key: px } = await layers.upload(new Blob([await greyPng({ at: [0, 0], w: 17, h: 17, data: new Uint8Array(17 * 17).fill(200) }, [0, 0, 17, 17])]), { as: 'mask' });
  const slow = async (key, more) => {
    if (key === px) {
      asked += 1;
      await new Promise((done) => { release = done; });
    }
    return layers.bytes(key, more);
  };
  const page = openPage({ ...layers, docs: layers.docs, bytes: slow, code: { ...layers.code, core: { ...core, render } } });
  t.after(() => page.stop());
  await page.settled();
  const drag = async (i) => {
    spent = [];
    page.desk.attempt('tone', { 'adjust.light': i }, true);
    await frame();
    return spent;
  };
  for (let i = 1; i <= 8; i += 1) await drag(i);
  assert.deepEqual(await drag(9), Array(CELLS).fill(1), '圈上以前不隔点');
  await frame();
  spent = [];
  await page.desk.act({ do: 'set', layer: 'tone', set: { area: { type: 'pixels', px, of: [17, 17], box: [0, 0, SIDE, SIDE], feather: 0 } } });
  await until(() => asked > 0, '没去取蒙版');
  for (let i = 10; i < 16; i += 1) {
    now += 400;
    assert.deepEqual([...spent, ...await drag(i)], [], '蒙版没到，旧的照画，不拿少了一层的来算');
  }
  release();
  await until(() => spent.length > 0, '蒙版到了，画面没跟上');
  assert.deepEqual(spent, Array(CELLS).fill(1), '到了的头一帧就和原来一样细');
  for (let i = 16; i < 20; i += 1) assert.deepEqual(await drag(i), Array(CELLS).fill(1));
  assert.equal(asked, 1);
});
