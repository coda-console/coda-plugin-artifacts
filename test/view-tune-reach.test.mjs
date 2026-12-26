// 「调整」里只拨了一个控件，点「采纳」：没拨的控件管着的声明，人手改过的不许被带回去。网页常一行写好几条声明、整份挤成一行，
// 一样要按声明认。真的面板、真的采纳、真的文件，写进去的那一份逐字比。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { FILE, webPage } from './support/tune-web.mjs';

const slider = (id, label) => ({ id, kind: 'slider', label, min: 4, max: 48, step: 1, value: 16 });
const PANEL = {
  at: '甲', controls: [slider('gap', '卡片间距'), slider('pad', '留白')],
  compute: `function (inputs, artifact, kit) {
    const px = (one, prop, value) => kit.set(one, prop, value + 'px');
    return kit.merge(px('.a', 'margin', inputs.gap), px('.b', 'margin', inputs.gap), px('.a', 'padding', inputs.pad), px('.b', 'padding', inputs.pad));
  }`,
  start: `function (artifact, kit) { return { gap: kit.number('.a', 'margin'), pad: kit.number('.a', 'padding') }; }`,
};

// 乙的外边距 40px 是人改的：控件「卡片间距」停在甲的 16px 上。
const HEAD = '<!doctype html>\n<meta charset="utf-8">\n';
const BODY = '<p class="a">甲</p>\n<p class="b">乙</p>\n';
const PAGES = {
  '一条声明一行': (pad) => `${HEAD}<style>\n.a {\n  margin: 16px;\n  padding: ${pad}px;\n}\n.b {\n  margin: 40px;\n  padding: ${pad}px;\n}\n</style>\n${BODY}`,
  '一条规则一行': (pad) => `${HEAD}<style>\n.a { margin: 16px; padding: ${pad}px }\n.b { margin: 40px; padding: ${pad}px }\n</style>\n${BODY}`,
  '整份挤成一行，末尾没有换行': (pad) => `<!doctype html><meta charset="utf-8"><style>.a{margin:16px;padding:${pad}px}.b{margin:40px;padding:${pad}px}</style><p class="a">甲</p><p class="b">乙</p>`,
  '带 BOM、换行是 CRLF': (pad) => `\uFEFF${HEAD}<style>\n.a { margin: 16px; padding: ${pad}px }\n.b { margin: 40px; padding: ${pad}px }\n</style>\n${BODY}`.replaceAll('\n', '\r\n'),
};

for (const [name, page] of Object.entries(PAGES)) {
  test(`只拨「留白」再采纳，别的字节一个不动：${name}`, async (t) => {
    const env = await webPage(t, { content: page(16), panels: [PANEL] });
    const panel = (await env.open()).panel();
    await waitFor(() => panel.state().inputs.gap === 16, '控件照现在的内容停好');
    panel.set('pad', 24);
    await waitFor(() => panel.state().ready, '算好');
    panel.adopt();
    await waitFor(async () => (await env.stored()).includes('24px'), '写进去');
    // 内存里那份不带 BOM（模块另记着），写回文件时补上。
    assert.equal(await env.stored(), page(24).replace(/^\uFEFF/, ''));
    await env.env.buffer.flush(env.id);
    assert.equal(await readFile(join(env.env.workspace, FILE), 'utf8'), page(24));
  });
}

// 采纳过一次以后，人在同一行里改了没拨的那个值，再拨、再采纳：这时算的底是「把上一次采纳退掉」的那一份，和现在的不是同一份。
for (const name of ['一条规则一行', '整份挤成一行，末尾没有换行']) {
  test(`采纳过、人又改了同一行，再采纳一次：${name}`, async (t) => {
    const page = PAGES[name];
    const env = await webPage(t, { content: page(16), panels: [PANEL] });
    const panel = (await env.open()).panel();
    const adopt = async (value) => {
      panel.set('pad', value);
      await waitFor(() => panel.state().ready, '算好');
      panel.adopt();
      await waitFor(async () => (await env.stored()).includes(`${value}px`), '写进去');
    };
    await waitFor(() => panel.state().inputs.gap === 16, '控件照现在的内容停好');
    await adopt(24);
    assert.equal(await env.stored(), page(24));
    const edited = (text) => text.replace('margin:40px', 'margin:44px').replace('margin: 40px', 'margin: 44px');
    await env.person(edited(page(24)));
    await waitFor(() => panel.state().inputs.pad === 24 && !panel.state().ready, '看见人改过的');
    await adopt(32);
    assert.equal(await env.stored(), edited(page(32)));
  });
}
