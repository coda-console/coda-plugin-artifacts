// 正看着旧版本时点开「调整」：先回到现在，网页结构不一样就要整页重来，这时画面还是旧版本。等现在的那一份换上来再带，编号照画面上的算。
// 网页能力、服务、面板的锚都是真的；框是假的，帧由这里一帧一帧放：真的整页重来要几百毫秒，等稳只等四五帧，画面换上来以前早就等稳了。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { webPage } from './support/tune-web.mjs';

const { panelArrival } = await editorSource()('html-editor/src/arrive');

const OLD = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { padding: 20px; }\n</style>\n<h1>标题</h1>\n<div class="card">内容</div>\n<footer>页脚</footer>\n<p>版权</p>\n';
const SIZE = {
  at: '内容',
  controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value: 20 }],
  compute: "function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }",
  start: "function (artifact, kit) { return { pad: kit.number('.card', 'padding') }; }",
};

test('等现在的那一份换上来再滚，只滚一回，滚到的是面板说的那一样', { timeout: 30_000 }, async (t) => {
  const env = await webPage(t, { content: OLD, panels: [SIZE] });
  const open = await env.open();
  const first = open.version();
  await env.agent('<h1>标题</h1>', '<h1>标题</h1>\n<p>副题</p>');
  await waitFor(() => open.seen()?.includes('副题'), '新的一版');
  const now = open.file();
  await open.old.look(first);
  await waitFor(() => open.seen() === OLD, '旧版本');
  assert.deepEqual([open.view.shown().text === OLD, open.view.shown().trial], [true, false], '旧版本不算试着看');
  const { anchor } = open.listed()[0];
  assert.notEqual(pageTools.target(now, anchor).at.n, pageTools.target(OLD, anchor).at.n, '两份里编号不一样，才分得出照哪一份');

  let current = null;
  const queue = [];
  const frames = (n) => {
    for (; n > 0; n -= 1) for (const run of queue.splice(0)) run();
  };
  const went = [];
  const arrival = panelArrival({
    layout: { get: () => ({ dock: 'right', covered: { bottom: 0 } }) },
    page: {
      on: (kind, listener) => (kind === 'shown' ? open.onShown(listener) : () => {}),
      box: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), file: () => ({ text: open.file() }), shown: () => open.view.shown(),
      reveal: async ({ n }) => {
        const { text } = open.view.shown();
        const { tag, attrs } = pageOf(text).elements[n];
        went.push([text === now ? '现在的' : '旧版本', tag, attrs.find(([name]) => name === 'class')?.[1]]);
        return true;
      },
    },
    pointing: { get: () => ({ picked: null }), subscribe: () => () => {} }, old: open.old, comments: { store: { subscribe: () => () => {} } },
    current: () => current,
    targetOf: ({ text }, id) => (id === 'panel' ? pageTools.target(text, anchor).at : null),
    frame: (run) => void queue.push(run),
  });
  t.after(arrival.stop);
  open.old.now(); // 外框先离开旧版本
  current = 'panel';
  arrival.look();
  arrival.drawn('panel');
  frames(40);
  assert.deepEqual([open.view.shown().text === OLD, went], [true, []], '画面还是旧版本：先不滚');
  await waitFor(() => open.view.shown().text === now, '回到现在');
  frames(40);
  assert.deepEqual(went, [['现在的', 'div', 'card']]);
});
