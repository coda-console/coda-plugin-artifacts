// 采纳以后人又动过，再拨，图片的几行（规矩同 three-d-adopt-more.test.mjs，公共的一层在 editor-kit 的 dials/）：真的工具、真的宿主，画布不在。
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './support/image-panel-page.mjs';

const TITLE = { kind: 'text', name: '标题', at: [100, 100], text: { t: '海边的早晨', size: 60, weight: 700, color: '#ffffff', align: 'left', line: 1.2 } };
const TONE = { kind: 'adjust', name: '调色', adjust: { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 } };
const slider = (id, value, min, max) => ({ id, kind: 'slider', label: id, min, max, step: 1, value });
/** 调字号，字的正中不动：连带写了位置。 */
const SIZE = {
  layers: { title: TITLE }, controls: [slider('size', 60, 20, 200)],
  compute: "(inputs, artifact, kit) => { const at = kit.get('title', 'at'), size = kit.get('title', 'text.size'), by = Math.round((size - inputs.size) * 2.5); return inputs.size === size ? [] : kit.set('title', { 'text.size': inputs.size, at: [at[0] + by, at[1]] }); }",
};
/** 字放大到百分之几，正中不动。 */
const TIMES = {
  layers: { title: TITLE }, controls: [slider('times', 100, 50, 300)],
  compute: "(inputs, artifact, kit) => { const at = kit.get('title', 'at'), size = kit.get('title', 'text.size'), to = Math.round((size * inputs.times) / 100); return to === size ? [] : kit.set('title', { 'text.size': to, at: [at[0] + Math.round((size - to) * 2.5), at[1]] }); }",
};
const LIGHT = { layers: { tone: TONE, title: TITLE }, controls: [slider('light', 0, -100, 100), slider('down', 0, 0, 100)], compute: "(inputs, artifact, kit) => kit.merge(inputs.light ? kit.set('tone', { 'adjust.light': inputs.light }) : [], inputs.down ? kit.set('title', { at: [kit.get('title', 'at')[0], kit.get('title', 'at')[1] + inputs.down] }) : [])" };
/** 拨开再拨回停着的地方：和拨以前一模一样，采纳点不着。 */
async function awayAndBack(it, away) {
  const now = () => JSON.stringify([...it.seen()]), was = now(), rest = it.panel.state().inputs;
  await it.dial(away);
  assert.notEqual(now(), was, '拨开了');
  await it.dial(Object.fromEntries(Object.keys(away).map((id) => [id, rest[id]])));
  assert.equal(now(), was, '拨回停处，和现在一模一样');
  assert.equal(it.panel.state().ready, false, '采纳点不着');
}

test('放大字号带着位置变，采纳以后人挪过：再放大一点，挪的那一段不丢，字号不叠', async (t) => {
  const it = await open(t, TIMES);
  await it.dial({ times: 150 });
  await it.adopt();
  assert.deepEqual([(await it.kept('title')).at, (await it.kept('title')).text.size], [[25, 100], 90]);
  await it.act({ do: 'move', layer: 'title', to: [300, 220] });
  await awayAndBack(it, { times: 120 });
  await it.dial({ times: 160 });
  await it.adopt();
  const { at, text } = await it.kept('title');
  assert.deepEqual([at, text.size], [[285, 220], 96]);
});

test('调字号带着位置变，谁也没动：拨开再拨回，和现在一模一样；人另改了字号的，旋钮跟过去', async (t) => {
  const it = await open(t, SIZE);
  await it.dial({ size: 80 });
  await it.adopt();
  await awayAndBack(it, { size: 90 });
  it.panel.reset(); // 拨过的旋钮停在人放的地方，放开了才跟
  await it.act({ do: 'set', layer: 'title', set: { 'text.size': 120 } });
  assert.equal(it.panel.state().inputs.size, 120);
  await awayAndBack(it, { size: 60 });
  await it.dial({ size: 124 });
  assert.deepEqual([it.at('title').at, it.at('title').text.size], [[40, 100], 124]);
});

test('提亮、往下挪采纳，人改了颜色、又挪、又提亮：拨一根，别的都留着', async (t) => {
  const it = await open(t, LIGHT);
  await it.dial({ light: 20, down: 30 });
  await it.adopt();
  await it.act({ do: 'set', layer: 'title', set: { 'text.color': '#ff0000' } });
  await it.act({ do: 'move', layer: 'title', to: [140, 150] });
  await it.act({ do: 'set', layer: 'tone', set: { 'adjust.light': 50 } });
  assert.equal(it.panel.state().inputs.light, 50);
  await awayAndBack(it, { light: 0, down: 90 });
  await it.dial({ down: 31 });
  assert.deepEqual([it.at('title').at, it.at('title').text.color, it.at('tone').adjust.light], [[140, 151], '#ff0000', 50]);
  await it.dial({ light: 51 });
  await it.adopt();
  assert.equal((await it.kept('tone')).adjust.light, 51);
  assert.deepEqual([(await it.kept('title')).at, (await it.kept('title')).text.color], [[140, 151], '#ff0000']);
});

test('撤了当没采纳过，重做了又算：人撤掉以后自己挪的不退', async (t) => {
  const it = await open(t, LIGHT);
  await it.dial({ light: 20, down: 30 });
  await it.adopt();
  await it.undo();
  assert.deepEqual([it.panel.state().adopted, it.panel.state().inputs], [null, { light: 0, down: 0 }]);
  await it.redo();
  await it.act({ do: 'move', layer: 'title', to: [100, 170] });
  await awayAndBack(it, { down: 0 });
  await it.dial({ down: 31 });
  assert.deepEqual(it.at('title').at, [100, 171]);
  it.panel.reset();
  await it.undo();
  await it.undo();
  await it.act({ do: 'move', layer: 'title', to: [100, 150] });
  assert.deepEqual([it.panel.state().adopted, it.panel.state().inputs], [null, { light: 0, down: 0 }], '不认成采纳还在');
  await it.dial({ down: 10 });
  assert.deepEqual(it.at('title').at, [100, 160]);
});
