// 「调整」里这一次拨动了的，点「采纳」一定写进文件：规则里原来没有那条声明、采纳补上以后同一行又被人加了东西，一样要写到。
// 实在写不进去的，不记成已采纳，面板说是哪一样。真的面板、真的采纳、真的文件。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { FILE, webPage } from './support/tune-web.mjs';

const { panelBody } = await editorSource()('editor-kit/src/tune/body');

const slider = (id, label, value) => ({ id, kind: 'slider', label, min: 0, max: 48, step: 1, unit: 'px', value });
const PROPS = { radius: ['border-radius', '圆角', 0], size: ['font-size', '字号', 16], gap: ['margin', '外边距', 8] };
/** 几个滑块各管 `.card` 的一个属性。 */
const panelOf = (...ids) => ({
  at: '甲', controls: ids.map((id) => slider(id, PROPS[id][1], PROPS[id][2])),
  compute: `function (inputs, artifact, kit) { return kit.merge(${ids.map((id) => `kit.set('.card', '${PROPS[id][0]}', inputs.${id} + 'px')`).join(', ')}); }`,
  start: `function (artifact, kit) { return { ${ids.map((id) => `${id}: kit.number('.card', '${PROPS[id][0]}')`).join(', ')} }; }`,
});
const page = (css, body = '<p class="card">甲</p>') => `<!doctype html>\n<meta charset="utf-8">\n<style>\n${css}\n</style>\n${body}\n`;
const card = (text) => text.match(/<style>\n([^]*?)\n<\/style>/)[1];

async function open(t, content, panel) {
  const env = await webPage(t, { content, panels: [panel] });
  const window = await env.open();
  const control = window.panel();
  await waitFor(() => Object.keys(control.state().measured ?? {}).length > 0, '控件照现在的内容停好');
  /** 拨、等算好、采纳、等记下。 */
  const adopt = async (values) => {
    const before = control.state().last?.version;
    for (const [id, value] of Object.entries(values)) control.set(id, value);
    await waitFor(() => control.state().ready, '算好').catch((error) => { throw new Error(`${error.message} ${JSON.stringify(control.state())}`); });
    control.adopt();
    await waitFor(() => !control.state().busy && control.state().last?.version !== before, '采纳完');
  };
  /** 别的程序改了文件。 */
  const outside = async (change) => {
    await env.env.buffer.flush(env.id); // 先落盘：还没落盘时照着内存里那份改，改回磁盘上的样子就看不出来
    const next = change(await env.stored());
    await writeFile(join(env.env.workspace, FILE), next);
    await waitFor(async () => (await env.stored()) === next, '认进来');
  };
  const note = () => panelBody({
    proposal: { id: '', thread: '', presets: [], ...panel }, state: control.state(), stands: true, restChanges: false, version: 1, canEdit: true, unsure: '', enabled: () => true,
  }).note?.text;
  return { env, control, adopt, outside, note };
}

for (const [name, css] of Object.entries({ 一条声明一行: '.card {\n  color: #333;\n  font-size: 16px;\n}', 一条规则一行: '.card { color: #333; font-size: 16px }' })) {
  test(`规则里原来没写圆角，两个滑块只拨圆角：写进文件（${name}）`, async (t) => {
    const { env, adopt } = await open(t, page(css), panelOf('radius', 'size'));
    await adopt({ radius: 12 });
    assert.match(card(await env.stored()), /border-radius: 12px/);
    assert.match(card(await env.stored()), /font-size: 16px/);
  });
}

test('拨两个、一个原来没写：两样都写进文件，没拨的不动', async (t) => {
  const { env, control, adopt } = await open(t, page('.card { margin: 8px; font-size: 16px }'), panelOf('size', 'radius', 'gap'));
  await adopt({ size: 20, radius: 12 });
  assert.equal(card(await env.stored()), '.card { margin: 8px; font-size: 20px; border-radius: 12px }');
  assert.deepEqual(control.state().adopted, { size: 20, radius: 12, gap: 8 });
});

test('采纳补上的那一条后面人又加了一条：再拨还改得动，不多出一条', async (t) => {
  const { env, adopt, outside } = await open(t, page('.card { color: #333; font-size: 16px }'), panelOf('size', 'radius'));
  await adopt({ size: 18, radius: 12 });
  await outside((text) => text.replace('border-radius: 12px', 'border-radius: 12px; margin: 8px'));
  await adopt({ radius: 20 });
  assert.equal(card(await env.stored()), '.card { color: #333; font-size: 18px; border-radius: 20px; margin: 8px }');
});

for (const [name, css] of Object.entries({ 一条声明一行: '.card {\n  color: #333;\n  font-size: 16px;\n}', 一条规则一行: '.card { color: #333; font-size: 16px }' })) {
  test(`采纳补上的声明被人删了：没再动它就不补回来，再拨它就补回来（${name}）`, async (t) => {
    const { env, adopt, outside } = await open(t, page(css), panelOf('radius', 'size'));
    await adopt({ radius: 12 });
    await outside((text) => text.replace(/(;\n\s*border-radius: 12px;?|;? border-radius: 12px;?|\n\s*border-radius: 12px;)/, ''));
    assert.doesNotMatch(await env.stored(), /border-radius/);
    await adopt({ size: 20 });
    assert.doesNotMatch(await env.stored(), /border-radius/, '没再动过的不补');
    assert.match(await env.stored(), /font-size: 20px/);
    await adopt({ radius: 7 });
    assert.match(await env.stored(), /border-radius: 7px/);
    assert.match(await env.stored(), /font-size: 20px/);
  });
}

// 圆角写进行内 style 里（现成算法添不了，面板自己改整份文字）：空的 style="" 里没有可接的地方，这一样写不进去。
const INLINE = {
  at: '甲', controls: [slider('radius', '圆角', 0), slider('size', '字号', 16), slider('gap', '外边距', 8)],
  compute: `function (inputs, artifact, kit) {
    var text = artifact.docs['text/body'].text;
    var next = text.replace('style=""', 'style="border-radius: ' + inputs.radius + 'px"').replace(/font-size: \\d+px/, 'font-size: ' + inputs.size + 'px');
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }`,
  start: `function (artifact, kit) { return { radius: 0, size: kit.number('.card', 'font-size'), gap: 8 }; }`,
};

// （第三个滑块不拨：全拨过的整份照算出来的写，不走「挑哪些写」。）
test('写不进去的那一样不记成已采纳，面板说是哪一样；别的照写', async (t) => {
  const { env, control, adopt, note } = await open(t, page('.card { font-size: 16px }', '<p class="card" style="">甲</p>'), INLINE);
  await adopt({ radius: 12, size: 20 });
  assert.equal(await env.stored(), page('.card { font-size: 20px }', '<p class="card" style="">甲</p>'));
  assert.equal(control.state().adopted.radius, 0, '没写进去的不记');
  assert.equal(control.state().adopted.size, 20);
  await waitFor(() => control.state().missed?.includes('radius'), '再算一遍仍然说得出');
  assert.match(note(), /有 1 样写不进去：圆角/);
  await waitFor(() => !control.state().ready, '没有别的可写了，点不了采纳');
});
