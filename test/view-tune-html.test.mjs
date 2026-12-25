// 网页的可调面板在视图里的行为（html-editor/src/panel.ts）：拖着看、网页自己变了、采纳、断线、几块面板、跑不起来和换不了现成画面的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { CANNOT, IDLE, panelsOn, tuneMarks, webPage } from './support/tune-web.mjs';

const PAGE = `<!doctype html>\n<meta charset="utf-8">\n<style>\n  :root { --accent: #3b6cf6; }\n  .card { padding: 20px; color: var(--accent); }\n</style>\n<h1>标题</h1>\n<div class="card">内容</div>\n`;
const SIZE = {
  at: '内容',
  controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value: 20 }],
  compute: `function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }`,
  start: `function (artifact, kit) { return { pad: kit.number('.card', 'padding') }; }`,
};
const padded = (px, page = PAGE) => page.replace(/padding: \d+px/, `padding: ${px}px`);
const ready = (panel, what) => waitFor(() => panel.state().ready, what ?? '效果算好');

test('拖着看：画面跟着变，文件一个字不动，网页不重来；拨回原处就收掉', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await ready(panel);
  await waitFor(() => page.seen() === padded(32), '画上');
  assert.equal(await env.stored(), PAGE);
  panel.set('pad', 20);
  await waitFor(() => page.seen() === PAGE, '收掉');
  assert.equal(panel.state().ready, false);
  assert.equal(page.started(), 1);
});

test('算得快、画得慢：只画最新的一档，不一档一档补', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE], frame: { patchMs: 120 } });
  const page = await env.open();
  const panel = page.panel();
  for (let px = 21; px <= 40; px += 1) {
    panel.set('pad', px);
    await new Promise((next) => setTimeout(next, 8));
  }
  await waitFor(() => page.seen() === padded(40), '停在最后一档');
  await ready(panel);
  assert.ok(page.drawn.length < 8, `画了 ${page.drawn.length - 1} 次`);
});

test('拖着的时候助手改了别处：画面是新的文件加拨着的那一档', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await waitFor(() => page.seen() === padded(32), '画上');
  await env.agent('<h1>标题</h1>', '<h1>新标题</h1>');
  const changed = PAGE.replace('标题', '新标题');
  await waitFor(() => page.seen() === padded(32, changed), '新文件上接着画');
  assert.equal(panel.state().inputs.pad, 32);
  assert.equal(await env.stored(), changed);
});

test('网页整页重来、点开的画面换了一个框：效果还在', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await waitFor(() => page.seen() === padded(32), '画上');
  page.view.again();
  await waitFor(() => page.started() === 2 && page.seen() === padded(32), '新的框上画回来');
  // 结构变了的改动自己会整页重来。
  await env.agent('<h1>标题</h1>', '<h1>标题</h1>\n<p>副题</p>');
  const changed = PAGE.replace('<h1>标题</h1>', '<h1>标题</h1>\n<p>副题</p>');
  await waitFor(() => page.started() === 3 && page.seen() === padded(32, changed), '重来以后画回来');
});

test('看旧版本：效果收掉、采纳不可点；一动控件回到现在，效果又画上', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const first = page.version();
  await env.agent('<h1>标题</h1>', '<h1>新标题</h1>');
  const changed = PAGE.replace('标题', '新标题');
  await waitFor(() => page.seen() === changed, '新的一版');
  const panel = page.panel();
  panel.set('pad', 32);
  await ready(panel);
  await page.old.look(first);
  await waitFor(() => page.seen() === PAGE, '旧版本，不带效果');
  assert.equal(panel.state().ready, false);
  panel.adopt();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await env.stored(), changed, '看着旧版本不写');
  panel.set('pad', 40);
  await waitFor(() => page.seen() === padded(40, changed), '回到现在');
  assert.equal(page.old.get().n, null);
});

test('换了文件再回来：控件停在拨到的那一档，效果照现在的文件画上', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  page.panel().set('pad', 32);
  await waitFor(() => page.seen() === padded(32), '画上');
  await env.agent('<h1>标题</h1>', '<h1>新标题</h1>');
  const again = await env.open({ kept: page.kept });
  const panel = again.panel();
  assert.equal(panel.state().inputs.pad, 32);
  await waitFor(() => again.seen() === padded(32, PAGE.replace('标题', '新标题')), '回来画上');
  await ready(panel);
  // 没拨过的回来还是现读的样子。
  const fresh = await env.open();
  assert.equal(fresh.panel().state().inputs.pad, 20);
});

test('采纳：写进去的就是看到的那一份，画面不闪回改之前', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await ready(panel);
  await waitFor(() => page.seen() === padded(32), '画上');
  panel.adopt();
  await env.onDisk(padded(32));
  await waitFor(() => page.adopted() && !panel.state().busy, '记下采纳');
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(page.drawn, [PAGE, padded(32)]);
  assert.equal(page.view.state().trial, 'none');
  assert.equal(panel.state().inputs.pad, 32);
  assert.equal(panel.stands(), true);
  assert.equal(page.started(), 1);
});

test('点采纳的当口同一条声明被改了：这次不写，画面是改过的文件加拨着的那一档，再点一次才写', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await ready(panel);
  const release = env.net.holdBefore('/commit');
  panel.adopt();
  await waitFor(() => panel.state().busy, '在写');
  await env.agent('padding: 20px', 'padding: 24px');
  release();
  await waitFor(() => !panel.state().busy && panel.state().news !== null, '说一句');
  assert.equal(await env.stored(), padded(24), '助手改的还在');
  await waitFor(() => page.seen() === padded(32), '拨着的那一档');
  await ready(panel);
  assert.match(panel.state().news, /网页刚变了|已按现在的样子重算/);
  panel.adopt();
  await env.onDisk(padded(32));
});

for (const commits of ['written', 'never']) {
  const written = commits === 'written';
  test(`采纳的当口断线（其实${written ? '写成了' : '没送到'}）：先记着不确定，连上查明，画面始终是拨着的那一档`, async (t) => {
    const env = await webPage(t, { content: PAGE, panels: [SIZE] });
    const page = await env.open();
    const panel = page.panel();
    panel.set('pad', 32);
    await ready(panel);
    await waitFor(() => page.seen() === padded(32), '画上');
    const cut = env.net.outage(commits);
    page.deafen();
    panel.adopt();
    await waitFor(() => panel.state().unsure === 1, '记着不确定');
    assert.equal(page.seen(), padded(32));
    cut.over();
    page.hear();
    await waitFor(() => panel.state().unsure === 0, '弄清了', 15_000);
    assert.equal(await env.stored(), written ? padded(32) : PAGE);
    if (written) {
      await waitFor(() => page.adopted() && page.view.state().trial === 'none', '记下采纳');
      assert.equal(panel.state().news, null);
    } else {
      assert.equal(panel.state().news, '刚才那次没写进去，可以再点「采纳」');
      await ready(panel);
      panel.adopt();
      await env.onDisk(padded(32));
    }
    assert.deepEqual(page.drawn, [PAGE, padded(32)], '画面没闪');
  });
}

test('两块面板管同一个颜色：采纳了一块，另一块停到新的值上', async (t) => {
  const accent = (title) => ({
    at: '内容', title,
    controls: [{ id: 'accent', kind: 'color', label: '主色', value: '#3b6cf6', swatches: [{ value: '#3b6cf6', label: '原样' }, { value: '#1f9d6b', label: '绿' }] }],
    compute: `function (inputs, artifact, kit) { return kit.set(':root', '--accent', inputs.accent); }`,
    start: `function (artifact, kit) { return { accent: kit.value(':root', '--accent') }; }`,
  });
  const env = await webPage(t, { content: PAGE, panels: [accent('甲'), accent('乙')] });
  const page = await env.open();
  const green = PAGE.replace('#3b6cf6', '#1f9d6b');
  const first = page.panel(0);
  first.set('accent', '#1f9d6b');
  await ready(first);
  first.adopt();
  await env.onDisk(green);
  await waitFor(() => page.adopted(0) && !first.state().busy, '记下采纳');
  const second = page.panel(1);
  await waitFor(() => second.state().inputs.accent === '#1f9d6b', '停到新的值上');
  assert.equal(second.state().ready, false);
  assert.equal(page.seen(), green);
  second.set('accent', '#3b6cf6');
  await waitFor(() => page.seen() === PAGE, '照样能拨回去');
});

test('上次卡住了、没在跑：不画效果，说一句，采纳不可点；仍要运行以后画上', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE], frame: { held: () => true } });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await waitFor(() => panel.state().news === IDLE, '说一句');
  assert.deepEqual([panel.state().ready, page.seen()], [false, null]);
  panel.adopt();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await env.stored(), PAGE);
  page.view.again();
  await waitFor(() => page.seen() === padded(32), '跑起来就画上');
  await ready(panel);
  assert.equal(panel.state().news, null);
});

test('换不了现成画面的那一档：照实说一句，采纳照样能点', async (t) => {
  // 画布上的样式属性改了，浏览器不会照着重画一遍，只能整页重来。
  const drawn = PAGE + '<canvas style="width: 100px"></canvas>\n';
  const wide = {
    at: '内容',
    controls: [{ id: 'wide', kind: 'toggle', label: '画布放宽', value: false }],
    compute: `function (inputs, artifact, kit) { return inputs.wide ? kit.scale(['width'], 2) : []; }`,
  };
  const env = await webPage(t, { content: drawn, panels: [wide] });
  const page = await env.open();
  const panel = page.panel();
  panel.set('wide', true);
  await waitFor(() => panel.state().news === CANNOT, '说一句');
  assert.equal(panel.state().ready, true);
  assert.equal(page.seen(), drawn, '画面还是文件现在的样子');
  assert.equal(page.started(), 1, '不为了试着看整页重来');
  const after = drawn.replace('width: 100px', 'width: 200px');
  panel.adopt();
  await env.onDisk(after);
  await waitFor(() => page.started() === 2 && page.seen() === after, '写进去以后整页换上');
  assert.equal(panel.state().news, null);
});

test('CRLF 的网页：效果和采纳都不动别的换行；状态没变时回的是同一个对象', async (t) => {
  const crlf = PAGE.replaceAll('\n', '\r\n');
  const env = await webPage(t, { content: crlf, panels: [SIZE] });
  const page = await env.open();
  const panel = page.panel();
  assert.equal(panel.state(), panel.state());
  panel.set('pad', 32);
  await ready(panel);
  await waitFor(() => page.seen() === padded(32, crlf), '画上');
  assert.equal(panel.state(), panel.state());
  panel.adopt();
  await env.onDisk(padded(32, crlf));
});

test('选中的东西归哪块面板管、角上的小标记：按是不是同一样东西认，一样东西只画一个，采纳过的不画', async (t) => {
  const title = { ...SIZE, at: '标题' };
  const env = await webPage(t, { content: PAGE, panels: [SIZE, SIZE, title] });
  const page = await env.open();
  const anchorOf = (tag) => pageTools.anchor(PAGE, { n: pageOf(PAGE).byTag.get(tag)[0].n, tag, wide: 700, size: [100, 20] });
  const [first, second, third] = env.made.map((one) => one.proposal);
  // 按清单的先后回。
  const order = page.listed().map((one) => one.id);
  const onCard = order.filter((id) => id === first || id === second);
  assert.equal(onCard.length, 2);
  assert.deepEqual(panelsOn(page.listed(), pageTools, PAGE, anchorOf('div')).map((one) => one.id), onCard);
  assert.deepEqual(panelsOn(page.listed(), pageTools, PAGE, anchorOf('h1')).map((one) => one.id), [third]);
  assert.deepEqual(panelsOn(page.listed(), pageTools, PAGE, anchorOf('style')), []);
  assert.deepEqual(panelsOn(page.listed(), pageTools, PAGE, ''), []);
  assert.deepEqual(tuneMarks(page.listed(), pageTools, PAGE).map((one) => one.id), order.filter((id) => id === onCard[0] || id === third));
  const panel = page.shelf.open(onCard[0]);
  panel.set('pad', 32);
  await ready(panel);
  panel.adopt();
  await env.onDisk(padded(32));
  await waitFor(() => page.listed().find((one) => one.id === onCard[0]).adopted, '记下采纳');
  assert.deepEqual(tuneMarks(page.listed(), pageTools, page.file()).map((one) => one.id), order.filter((id) => id === onCard[1] || id === third));
});

// 笨办法：画面上该是「现在的文件加上拨着的那一档」；看着旧版本就是那一版。事情的先后随机排，每步停稳了对一次。
for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
  test(`随机先后（种子 ${seed}）：画面总是现在的文件加拨着的那一档`, async (t) => {
    const rng = random(seed);
    const env = await webPage(t, { content: PAGE, panels: [SIZE] });
    let page = await env.open();
    let panel = page.panel();
    const first = page.version();
    let file = PAGE;
    let setting = null; // 拨着的那一档
    let looking = false;
    let edits = 0;
    const done = [];
    const wanted = () => (looking ? PAGE : setting === null ? file : padded(setting, file));
    const same = async () => {
      await waitFor(() => page.seen() === wanted() && page.file() === file, `种子 ${seed}：${done.join(' → ')}\n画面：${page.seen()}\n应为：${wanted()}`);
    };
    const steps = {
      async drag() {
        looking = false;
        // 连着拨几下，只停在最后一下上。
        for (let i = rng.int(3); i >= 0; i -= 1) {
          setting = 8 + rng.int(41);
          panel.set('pad', setting);
          if (i > 0 && rng.int(2)) await new Promise((next) => setTimeout(next, rng.int(4)));
        }
      },
      async title() {
        edits += 1;
        const next = file.replace(/<h1>[^<]*<\/h1>/, `<h1>标题 ${edits}</h1>`);
        await env.agent(/<h1>[^<]*<\/h1>/.exec(file)[0], `<h1>标题 ${edits}</h1>`);
        file = next;
      },
      async same() {
        const px = 8 + rng.int(41);
        if (file === padded(px, file)) return;
        await env.agent(/padding: \d+px/.exec(file)[0], `padding: ${px}px`);
        file = padded(px, file);
      },
      async reload() {
        page.view.again();
      },
      async old() {
        looking = true;
        await page.old.look(first);
      },
      async back() {
        looking = false;
        await page.old.look(null);
      },
      async reopen() {
        looking = false;
        page = await env.open({ kept: page.kept });
        panel = page.panel();
      },
      async adopt() {
        if (looking || setting === null || file === padded(setting, file)) return;
        await ready(panel);
        panel.adopt();
        file = padded(setting, file);
        await env.onDisk(file);
        await waitFor(() => !panel.state().busy, '写完');
        setting = null;
      },
    };
    const names = ['drag', 'drag', 'drag', 'title', 'same', 'reload', 'old', 'back', 'reopen', 'adopt', 'adopt'];
    for (let i = 0; i < 14; i += 1) {
      const name = names[rng.int(names.length)];
      done.push(name);
      await steps[name]();
      await same();
    }
  });
}
