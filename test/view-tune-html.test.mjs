// 网页的可调面板在视图里的行为（html-editor/src/panel.ts）：拖着看、网页自己变了、采纳、断线、几块面板、跑不起来和换不了现成画面的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { CANNOT, IDLE, pageWide, panelSource, panelsOn, slidersShown, tuneMarks, webPage } from './support/tune-web.mjs';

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

test('画得慢时点采纳：等画面跟上才写', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [SIZE], frame: { patchMs: 200 } });
  const page = await env.open();
  const panel = page.panel();
  panel.set('pad', 32);
  await ready(panel);
  assert.equal(page.seen(), PAGE, '还没画上');
  panel.adopt();
  await waitFor(async () => (await env.stored()) === padded(32), '写进去');
  assert.equal(page.seen(), padded(32));
});

test('不带 start、默认取值就改网页的面板：打开就看到效果，只看不写；内容变过以后不再自己画', async (t) => {
  const eager = (value) => ({
    at: '内容',
    controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value }],
    compute: `function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }`,
  });
  const env = await webPage(t, { content: PAGE, panels: [eager(32), eager(20)] });
  const page = await env.open();
  const panel = page.panel();
  await waitFor(() => page.seen() === padded(32), '打开就画上');
  await ready(panel);
  assert.equal(await env.stored(), PAGE);
  // 默认取值什么都不改的那一块：打开什么都不碰。
  const quiet = page.panel(1);
  await waitFor(() => page.seen() === PAGE, '收掉上一块的效果');
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual([quiet.state().dirty, quiet.state().ready], [false, false]);
  // 别人改的（助手自己后来写的不算“内容又变过”）。
  await env.person(PAGE.replace('标题', '新标题'));
  const again = await env.open();
  const late = again.panel();
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual([late.state().ready, again.seen()], [false, PAGE.replace('标题', '新标题')]);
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
  await waitFor(() => env.net.calls.some((path) => path.endsWith('/commit')), '交出去了'); // 只等「在写」不够：那时还没交，助手的改动会先到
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
  const opened = [];
  const source = panelSource(() => page.listed(), pageTools, () => page.file(), (id) => opened.push(id));
  assert.deepEqual([source.of(anchorOf('div')), source.of(anchorOf('h1')), source.of(anchorOf('style')), source.of('')], [onCard[0], third, null, null]);
  source.open(third);
  assert.deepEqual(opened, [third]);
  assert.deepEqual(tuneMarks(page.listed(), pageTools, PAGE).map((one) => one.id), order.filter((id) => id === onCard[0] || id === third));
  const panel = page.shelf.open(onCard[0]);
  panel.set('pad', 32);
  await ready(panel);
  panel.adopt();
  await env.onDisk(padded(32));
  await waitFor(() => page.listed().find((one) => one.id === onCard[0]).adopted, '记下采纳');
  assert.deepEqual(tuneMarks(page.listed(), pageTools, page.file()).map((one) => one.id), order.filter((id) => id === onCard[1] || id === third));
  // 同一样上有两块：问归哪块，没采纳的排在采纳过的前面（清单里先后反着给）；只有采纳过的那块也认
  const [done, waiting] = [onCard[0], onCard[1]].map((id) => page.listed().find((one) => one.id === id));
  const of = (list) => panelSource(() => list, pageTools, () => page.file(), () => {}).of(anchorOf('div'));
  assert.deepEqual([of([done, waiting]), of([done])], [waiting.id, done.id]);
});

test('面板指的是几个字：角上的标记画在那一样上，不跟着那几个字走', async (t) => {
  const content = '<style>.card { padding: 20px; }</style>\n<div class="card">名额二十个，满了就不再收。</div>\n';
  const env = await webPage(t, { content, panels: [{ ...SIZE, at: '名额二十个' }] });
  const page = await env.open();
  const [panel] = page.listed();
  assert.ok(pageTools.target(content, panel.anchor).at.few, '前提：这个锚说的是里面几个字');
  const [mark] = tuneMarks(page.listed(), pageTools, content);
  assert.deepEqual([mark.id, mark.at.few], [panel.id, undefined]);
});

const NESTED = `<!doctype html>
<meta charset="utf-8">
<style>.card { padding: 20px; }</style>
<body>
<section id="all">
  <div class="card" id="a"><h3>两天一夜</h3><p id="p">营地、晚餐和<em>篝火</em></p></div>
  <div class="card" id="b"><h3>只待一天</h3><p>午餐和一段步道</p></div>
</section>
<div id="stage"></div>
</body>
`;
/** NESTED 里第几个某种元素上的锚；`trail` 给的话指的是脚本画在它里面的一样。 */
const spotAt = (tag, nth = 0, more = {}) => pageTools.anchor(NESTED, { n: pageOf(NESTED).byTag.get(tag)[nth].n, tag, wide: 700, size: [100, 20], ...more });
const [BODY, SECTION, CARD_A, CARD_B, STAGE, H3, P, EM] = [spotAt('body'), spotAt('section'), spotAt('div', 0), spotAt('div', 1), spotAt('div', 2), spotAt('h3'), spotAt('p'), spotAt('em')];
/** P 里面那几个字上的锚：面板多半是这么提的。 */
const WORDS = (() => {
  const { n } = pageOf(NESTED).byTag.get('p')[0];
  const from = NESTED.indexOf('营地、晚餐');
  return JSON.stringify(anchorOf(NESTED, n, { from, to: from + 5 }));
})();
const SCRIPTED = spotAt('div', 0, { trail: [['span', 1, 1]], words: '画出来的' });
const related = (a, b) => pageTools.relation(NESTED, a, b);

test('两处在源码里的关系：同一个、套着、在里面、在前在后；几个字的按所在元素算', () => {
  assert.deepEqual([related(CARD_A, P), related(P, CARD_A), related(H3, P), related(P, H3), related(P, P)], ['around', 'inside', 'before', 'after', 'same']);
  assert.deepEqual([related(WORDS, P), related(P, WORDS), related(CARD_A, WORDS), related(WORDS, CARD_A), related(EM, WORDS)], ['same', 'same', 'around', 'inside', 'inside']);
});

test('两处的关系说不出来的：整页、认不准的、猜的；html 和 body 不算套着；脚本画出来的只答得出在谁里面', () => {
  assert.deepEqual([related(BODY, P), related(P, BODY)], [null, 'inside']);
  assert.deepEqual([related('', P), related(P, JSON.stringify({ whole: true }))], [null, null]);
  const elsewhere = pageTools.anchor('<body><ul><li>别的网页上的一条很长的话</li></ul></body>\n', { n: 2, tag: 'li', wide: 700, size: [10, 10] });
  const guessed = JSON.stringify({ ...JSON.parse(P), element: { ...JSON.parse(P).element, sure: 'guess' } });
  assert.deepEqual([related(elsewhere, CARD_A), related(guessed, CARD_A), related(CARD_A, guessed)], [null, null, null]);
  assert.deepEqual([related(SCRIPTED, CARD_A), related(CARD_A, SCRIPTED), related(SCRIPTED, SECTION), related(SCRIPTED, BODY)], ['inside', 'around', 'inside', 'inside']);
  assert.deepEqual([related(SCRIPTED, CARD_B), related(SCRIPTED, SCRIPTED), related(BODY, SCRIPTED), related(P, SCRIPTED)], [null, null, null, null]);
});

test('选中归哪块面板管：同一样；没有是套着它的最近一圈；再没有是里面在文件里最靠前的那一样', () => {
  const shelf = (...list) => list.map(([id, anchor, adopted = false]) => ({ id, anchor, adopted }));
  const on = (panels, anchor) => panelsOn(panels, pageTools, NESTED, anchor).map((panel) => panel.id);
  const all = shelf(['段', P], ['卡甲', CARD_A], ['节', SECTION], ['页', BODY], ['台', STAGE]);
  // 同一样盖过套着的
  assert.deepEqual([on(all, P), on(all, CARD_A)], [['段'], ['卡甲']]);
  // 最近一圈：清单里先后反着给，也还是近的那个
  assert.deepEqual([on(all, EM), on(all, H3), on(all, CARD_B)], [['段'], ['卡甲'], ['节']]);
  assert.deepEqual(on(shelf(['节', SECTION], ['卡甲', CARD_A]), EM), ['卡甲']);
  // 套着的和里面的都有：认套着的
  assert.deepEqual(on(shelf(['段', P], ['节', SECTION]), CARD_A), ['节']);
  // 整页的不算套着；选中整页本身时它是同一样
  assert.deepEqual([on(shelf(['页', BODY]), P), on(shelf(['页', BODY]), BODY), on(shelf(['段', P], ['页', BODY]), CARD_B)], [[], ['页'], []]);
  // 里面的：按文件里的先后，不按清单；嵌套的外面那个在先
  assert.deepEqual(on(shelf(['乙', CARD_B], ['段', P]), SECTION), ['段']);
  assert.deepEqual(on(shelf(['段', P], ['乙', CARD_B], ['卡甲', CARD_A]), SECTION), ['卡甲']);
  assert.deepEqual(on(shelf(['台', STAGE], ['段', P], ['节', SECTION]), BODY), ['节']);
  // 同一样上两块：都回，按清单先后；问归哪块时没采纳的在前
  const twice = shelf(['乙', CARD_B], ['旧', WORDS, true], ['新', P]);
  assert.deepEqual(on(twice, CARD_A), ['旧', '新']);
  assert.equal(panelSource(() => twice, pageTools, () => NESTED, () => {}).of(CARD_A), '新');
  // 一样面板都没有、整页的选中
  assert.deepEqual([on([], P), on(all, '')], [[], []]);
});

test('管整个网页的面板角上什么都不画：锚在 html、body 上的；脚本在里面画出来的一块不算，普通批注照画', async (t) => {
  const content = '<!doctype html>\n<html lang="zh">\n<head><style>.card { padding: 20px; }</style></head>\n<body class="page">\n<div class="card">内容</div>\n</body>\n</html>\n';
  const panels = [['整页', '<body class="page">'], ['根', '<html lang="zh">'], ['卡片', '内容']].map(([title, at]) => ({ ...SIZE, title, at }));
  const env = await webPage(t, { content, panels });
  const page = await env.open();
  const by = Object.fromEntries(page.listed().map((panel) => [panel.title, panel]));
  assert.deepEqual(tuneMarks(page.listed(), pageTools, content).map((mark) => mark.id), [by['卡片'].id]);
  const asks = (id, anchor) => pageWide(page.listed(), pageTools, content, { id, anchor });
  assert.deepEqual([by['整页'], by['根'], by['卡片']].map(({ thread, anchor }) => asks(thread, anchor)), [true, true, false]);
  assert.equal(asks('没有面板的一条', by['整页'].anchor), false, '整页上的普通批注照画');
  const { n } = pageOf(content).byTag.get('body')[0];
  const drawn = pageTools.anchor(content, { n, tag: 'body', wide: 700, size: [100, 20], words: '画出来的', trail: [['div', 1, 2]] });
  assert.deepEqual([drawn, by['整页'].anchor, ''].map((anchor) => pageTools.wholePage(content, anchor)), [false, true, true]);
});

test('角上的小滑杆什么时候画：眼睛开着或正在指；看旧版本时不画', () => {
  const shown = (old, hidden, pointing) => slidersShown({ old, hidden, pointing });
  assert.deepEqual([shown(null, false, false), shown(null, true, false), shown(null, true, true), shown(null, false, true)], [true, false, true, true]);
  assert.deepEqual([shown(3, false, false), shown(3, true, true)], [false, false]);
});

// 笨办法：画面上该是「现在的文件加上拨过的那几样」；那一份换不了现成画面就是文件现在的样子；看着旧版本就是那一版。
// 事情的先后随机排，一串两三件连着发（算到一半文件变了、当场换还没答就整页重来、采纳在路上），串尾停稳了对一次。
const DRAWN = `${PAGE}<canvas style="width: 100px"></canvas>\n`;
const BOTH = {
  at: '内容',
  controls: [SIZE.controls[0], { id: 'wide', kind: 'toggle', label: '画布放宽', value: false }],
  compute: `function (inputs, artifact, kit) {
    const wide = kit.text().includes('width: 200px');
    return kit.merge(kit.set('.card', 'padding', inputs.pad + 'px'), inputs.wide === wide ? [] : kit.scale(['width'], inputs.wide ? 2 : 0.5));
  }`,
  start: `function (artifact, kit) { return { pad: kit.number('.card', 'padding'), wide: kit.text().includes('width: 200px') }; }`,
};
for (let seed = 1; seed <= 12; seed += 1) {
  test(`随机先后（种子 ${seed}）：画面总是现在的文件加拨着的那一档`, async (t) => {
    const rng = random(seed);
    const frame = { patchMs: 2 };
    const env = await webPage(t, { content: DRAWN, panels: [BOTH], frame });
    let page = await env.open();
    let panel = page.panel();
    const first = page.version();
    let file = DRAWN;
    let held = {}; // 拨过、还没采纳的
    let looking = false;
    let edits = 0;
    const done = [];
    const applied = (held) => {
      const out = held.pad === undefined ? file : padded(held.pad, file);
      return held.wide === undefined ? out : out.replace(/width: \d+px/, `width: ${held.wide ? 200 : 100}px`);
    };
    const width = (text) => /width: \d+px/.exec(text)[0];
    // 画布的宽要变时，换不换得成看框里装着的是哪一份底子：换得成就画出来，换不成就停在文件上、标着换不了。
    const right = () => {
      const seen = page.seen();
      if (looking) return seen === DRAWN;
      return seen === applied(held) || (seen === file && width(applied(held)) !== width(file) && page.view.state().trial === 'cannot');
    };
    /** 停稳：连着 150 毫秒都是该有的样子、画面没落后（比当场换和算一次都长）。 */
    const same = async () => {
      let since = null;
      const settled = () => {
        if (!right() || page.file() !== file || (!looking && page.view.state().behind)) since = null;
        else since ??= performance.now();
        return since !== null && performance.now() - since >= 150;
      };
      await waitFor(settled, '停稳').catch(() => assert.fail(`种子 ${seed} 没停到该有的样子：${done.join(' → ')}\n画面：${page.seen()}\n拨过的：${JSON.stringify(held)}\n${JSON.stringify(page.view.state())} ${JSON.stringify(panel.state())}\n文件：${file}`));
    };
    const edit = async (old, next) => {
      await env.agent(old, next);
      file = file.replace(old, next);
    };
    const steps = {
      async drag() {
        looking = false;
        held = { ...held, pad: 8 + rng.int(41) };
        panel.set('pad', held.pad);
      },
      async widen() {
        looking = false;
        held = { ...held, wide: rng.int(2) === 1 };
        panel.set('wide', held.wide);
      },
      async title() {
        edits += 1;
        await edit(/<h1>[^<]*<\/h1>/.exec(file)[0], `<h1>标题 ${edits}</h1>`);
      },
      /** 结构变了：网页整页重来。 */
      async grow() {
        edits += 1;
        await edit('</h1>', `</h1>\n<p>第 ${edits} 段</p>`);
      },
      async same() {
        const px = 8 + rng.int(41);
        if (file !== padded(px, file)) await edit(/padding: \d+px/.exec(file)[0], `padding: ${px}px`);
      },
      async reload() {
        page.view.again();
      },
      async old() {
        looking = true;
        void page.old.look(first);
      },
      async back() {
        looking = false;
        void page.old.look(null);
      },
      async reopen() {
        looking = false;
        page = await env.open({ kept: page.kept });
        panel = page.panel();
      },
      /** 放在一串的最后：写成了没有看文件。赶上文件刚变，可以不写，但不能写成别的、盖掉别人的。 */
      async adopt() {
        if (looking) return;
        for (let i = 0; i < 30 && !panel.state().ready; i += 1) await new Promise((next) => setTimeout(next, 10));
        if (!panel.state().ready) return;
        const after = applied(held);
        panel.adopt();
        // 画面没跟上时它先等画面，写进去要晚一点；最多看半秒。
        for (let i = 0; i < 50 && (await env.stored()) === file; i += 1) await new Promise((next) => setTimeout(next, 10));
        await waitFor(() => !panel.state().busy, `种子 ${seed} 采纳没了结：${done.join(' → ')}`);
        const stored = await env.stored();
        assert.ok(stored === file || stored === after, `种子 ${seed} 写成了别的：${done.join(' → ')}\n${stored}`);
        if (stored !== file) [file, held] = [stored, {}];
      },
    };
    const names = ['drag', 'drag', 'drag', 'widen', 'title', 'grow', 'same', 'reload', 'old', 'back', 'reopen'];
    for (let round = 0; round < 9; round += 1) {
      frame.patchMs = rng.pick([2, 2, 15, 40]);
      const burst = Array.from({ length: 1 + rng.int(3) }, () => rng.pick(names));
      if (rng.int(3) === 0) burst.push('adopt');
      for (const name of burst) {
        done.push(name);
        await steps[name]();
        if (rng.int(2)) await new Promise((next) => setTimeout(next, rng.int(12)));
      }
      done.push('｜');
      await same();
    }
  });
}
