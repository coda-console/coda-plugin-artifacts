// 「请助手做」在网页上：三问（lib/html/useful.mjs）的每一支。说着的那几处用页面和批注造锚的同一套函数造。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as main from '../plugin/main.mjs';
import { createAsks, PAGE_ASKS } from '../plugin/lib/oa/asks.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';
import { TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { applyEdits } from '../plugin/lib/text/edits.mjs';
import { JUDGES, dials, lineOf, sections } from './support/html-asks.mjs';
import { cascade } from './support/html-cascade.mjs';
import { setup, tempDir } from './support/mock-coda.mjs';
import { script } from './support/script.mjs';
import { anchorAround, anchorFrom, anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { kindOf, nameOf, outer, useful } from '../plugin/lib/html/useful.mjs';

const PAGE = `<!doctype html>
<html><head><title>书单</title>
<style>:root { --paper: #fbfaf7 } body { background: var(--paper); color: #222 } .card { padding: 12px }</style></head>
<body>
<header><nav><a href="#slow">慢慢读</a></nav></header>
<section id="slow"><h2>慢慢读</h2><p>一页一页来，<em>不赶</em>。</p><div class="acts"><button type="button">报名</button></div></section>
<ul class="shelf"><li class="card"><img src="a.png" alt="一只猫"><p>猫书</p></li><li class="card"><figure><img src="b.png" alt="一条鱼"><figcaption>鱼</figcaption></figure></li><li class="card alone"><svg viewBox="0 0 1 1"></svg></li></ul>
<footer><div><button aria-label="关掉"><svg></svg></button></div><input type="submit" value="寄给我"><canvas></canvas><textarea></textarea><a class="big" href="#slow"><h3>整张卡片能点</h3></a><div>只有一句话</div></footer>
</body></html>`;

const all = pageOf(PAGE).elements;
const nth = (tag, n = 0) => all.filter((one) => one.tag === tag)[n].n;
const at = (tag, n = 0, text = PAGE) => anchorOf(text, nth(tag, n));
const phrase = (words) => {
  const start = PAGE.indexOf(words, PAGE.indexOf('<body>'));
  return anchorAround(PAGE, start, start + words.length);
};
const blank = (tag, n = 0) => anchorFrom(PAGE, { n: nth(tag, n), tag, words: '', spot: [0.9, 0.9], empty: true, size: [800, 200], wide: 1180 });
/** 脚本画出来的一样：`within` 是源码里装着它的那个。 */
const drawn = (within, tag, words) => anchorFrom(PAGE, { n: nth(within), tag: within, words, trail: [[tag, 0, 1]], size: [100, 40], wide: 1180 });

test('说着的是哪一类：照标签和角色认，几处不一样的是 mixed，什么都没说着是整页', () => {
  const cases = [
    [[], 'whole'],
    [[{ whole: true }], 'whole'],
    [[at('body')], 'whole'],
    [[at('html')], 'whole'],
    [[blank('body')], 'block'],
    [[at('section')], 'block'],
    [[at('ul')], 'block'],
    [[at('li')], 'block'],
    [[blank('section')], 'block'],
    [[at('h2')], 'words'],
    [[at('p')], 'words'],
    [[at('em')], 'words'],
    [[at('div', 2)], 'words'], // 只装着一句话的 div
    [[phrase('一页一页')], 'words'],
    [[at('button')], 'button'],
    [[at('a')], 'button'],
    [[at('input')], 'button'],
    [[at('a', 1)], 'block'], // 整张能点的卡片
    [[at('img')], 'picture'],
    [[at('figure')], 'picture'],
    [[at('svg')], 'picture'],
    [[at('canvas')], 'other'],
    [[at('textarea')], 'other'],
    [[drawn('footer', 'button', '下一页')], 'button'],
    [[drawn('footer', 'div', '一张卡片')], 'block'],
    [[drawn('footer', 'span', '12 本')], 'words'],
    [[at('h2'), at('p')], 'words'],
    [[at('h2'), at('img')], 'mixed'],
    [[at('h2'), { whole: true }], 'whole'],
  ];
  for (const [places, kind] of cases) assert.equal(kindOf(places, PAGE), kind, JSON.stringify(places[0]?.element?.tag ?? places.length));
});

test('叫法：整页、一块、字、按钮、链接、图片、几处', () => {
  const names = [
    [[], '整页'],
    [[at('body')], '整页'],
    [[at('section')], '一块「慢慢读」'],
    [[at('h2')], '字「慢慢读」'],
    [[phrase('一页一页')], '字「一页一页」'],
    [[at('button')], '按钮「报名」'],
    [[at('a')], '链接「慢慢读」'],
    [[at('input')], '按钮「寄给我」'],
    [[at('button', 1)], '按钮「关掉」'],
    [[at('img')], '图片「一只猫」'],
    [[at('h2'), at('p')], '字「慢慢读」 等 2 处'],
  ];
  for (const [places, name] of names) assert.equal(nameOf(places, PAGE), name);
});

test('外面一圈：几个字和空处是装着它的那个，只装着它的壳跳过去，顶上是整页', () => {
  const up = (place) => {
    const found = outer(place, PAGE);
    return found === null ? null : found.whole ? '整页' : found.element.tag;
  };
  assert.equal(up(phrase('一页一页')), 'p');
  assert.equal(up(blank('section')), 'section');
  assert.equal(up(at('em')), 'p');
  assert.equal(up(at('p')), 'section');
  assert.equal(up(at('button')), 'section'); // .acts 只装着它
  assert.equal(up(at('section')), '整页');
  assert.equal(up(drawn('footer', 'button', '下一页')), 'footer');
  assert.equal(up({ whole: true }), null);
  assert.equal(up(at('body')), null);
});

test('用不用得上：照样再来一个要旁边有一样的', () => {
  assert.equal(useful('layout.more', [at('li')], PAGE), true);
  assert.equal(useful('layout.more', [at('li', 2)], PAGE), false); // 类不一样
  assert.equal(useful('layout.more', [at('section')], PAGE), false);
  assert.equal(useful('layout.more', [at('li'), at('li', 1)], PAGE), false);
  assert.equal(useful('layout.more', [blank('li')], PAGE), false);
  assert.equal(useful('layout.more', [], PAGE), false);
});

test('用不用得上：字句要这一块里有字，说法要每一处都有字', () => {
  assert.equal(useful('text.trim', [at('section')], PAGE), true);
  assert.equal(useful('text.plain', [at('li', 2)], PAGE), false);
  assert.equal(useful('line.short', [at('button')], PAGE), true);
  assert.equal(useful('line.plain', [at('input')], PAGE), true);
  assert.equal(useful('line.pick', [at('button', 1)], PAGE), false); // 只有图标的按钮
  assert.equal(useful('line.short', [at('h2'), at('button', 1)], PAGE), false);
  assert.equal(useful('line.short', [phrase('一页一页')], PAGE), true);
  assert.equal(useful('line.short', [drawn('footer', 'button', '下一页')], PAGE), true);
});

test('用不用得上：换成深色看底色，点不动的要有链接按钮，别的一直用得上', () => {
  const dark = (head, body = '') => useful('color.dark', [], `<!doctype html><html><head><style>${head}</style></head><body ${body}><p>字</p></body></html>`);
  assert.equal(useful('color.dark', [], PAGE), true);
  assert.equal(dark(''), true);
  assert.equal(dark('body { background: #111 }'), false);
  assert.equal(dark('body { background-color: rgb(250, 250, 250) }'), true);
  assert.equal(dark(':root { --bg: #101418 } body { background: var(--bg) }'), false);
  assert.equal(dark('body { background: var(--none, #000) }'), false);
  assert.equal(dark('html { background: #000 }'), false);
  assert.equal(dark('html { background: #000 } body { background: #fff }'), true);
  assert.equal(dark('body { background: linear-gradient(#000, #111) }'), false);
  assert.equal(dark('body { background: url(a.png) no-repeat center }'), true);
  assert.equal(dark('@media (prefers-color-scheme: dark) { body { background: #000 } }'), true);
  assert.equal(dark('', 'style="background: #0b0b0b"'), false);
  assert.equal(dark('', 'bgcolor="#000000"'), false);
  assert.equal(dark('body { background: #fff }', 'bgcolor="#000000"'), true);
  assert.equal(useful('check.dead', [], PAGE), true);
  assert.equal(useful('check.dead', [], '<p>只有字</p>'), false);
  assert.equal(useful('check.dead', [], '<div role="button">点我</div>'), true);
  for (const id of ['see', 'dials', 'layout.fit', 'layout.pick', 'color.pick', 'check.typo', 'check.faint']) assert.equal(useful(id, [], '<p></p>'), true, id);
});

// ---- 词表、做法、判卷三处对得上；每个判卷函数一份对的答卷、一份错的 ----
const { all: asks } = createAsks(PAGE_ASKS);
const SCRIPT = fileURLToPath(new URL('../plugin/skills/html/scripts/kit.mjs', import.meta.url));

test('词表、做法、判卷对得上：每个词有一节做法、一个判卷函数，反过来也是', () => {
  assert.deepEqual(Object.keys(JUDGES).sort(), asks.map(({ id }) => id).sort());
  assert.deepEqual([...sections].flatMap(([row, parts]) => [...parts.keys()].map((title) => `${row}·${title}`)).sort(), asks.map((one) => `${one.rowTitle}·${one.title}`).sort());
  for (const one of asks) for (const line of ['- 做：', '- 到哪为止：', '- 算对：']) assert.ok(sections.get(one.rowTitle).get(one.title).includes(line), `${one.id} 缺「${line}」`);
});

const LANDING = `<!doctype html>
<style>
  :root { --main: #2f6f4f; --ink: #24302a }
  body { margin: 0; background: #fbfaf6; color: var(--ink) }
  .wrap { width: 900px }
  .cards { display: grid; grid-template-columns: repeat(3, 280px); gap: 16px }
  .card { padding: 20px; background: #fff; color: #333 }
  .go { background: var(--main); color: #fff }
  .ok { color: #1f6b3a }
  .bad { color: #a32020 }
</style>
<body>
<div class="wrap">
  <h1>慢读书房</h1>
  <button class="go">报名</button>
  <div class="cards">
    <div class="card"><h3>周三夜读</h3><p>每周三晚上开门</p></div>
    <div class="card"><h3>周末共读</h3><p>周六下午一起读</p></div>
    <div class="card"><h3>借阅</h3><p>一次最多借三本</p></div>
  </div>
  <p class="ok">还有位子</p>
  <p class="bad">下周停开</p>
</div>
`;
const swap = (source, ...pairs) => pairs.reduce((out, [was, now]) => {
  assert.ok(out.includes(was), was);
  return out.replace(was, now);
}, source);
const kitText = (source, write) => {
  const kit = htmlKit({ docs: new Map([[TEXT_PATH, { text: source }]]) });
  const writes = kit.settle(write(kit));
  return writes[0]?.patch.text ?? source;
};
/** 照做法里那一行跑技能自带的脚本，经助手的写工具写进去：回答写完的文件。 */
async function byScript(t, source, code, more = []) {
  const env = await setup();
  const file = join(env.workspace, 'index.html');
  await writeFile(file, source);
  await main.activate(env.mock.coda);
  t.after(() => main.buffer.close().catch(() => {}));
  const call = (operation, input) => env.mock.invoke(TEXT_KIND, operation, { file: 'index.html', ...input }, 's1');
  await call('read', {});
  const ran = await script(SCRIPT, file, code, ...more);
  assert.equal(ran.code, 0, ran.stderr);
  const done = await call('write', { edits: JSON.parse(ran.stdout.split('\n', 1)[0]) });
  assert.equal(done.written, true, JSON.stringify(done));
  await main.buffer.close();
  return { text: await readFile(file, 'utf8'), said: ran.stdout };
}

test('换成深色：做法里那一行经脚本、经写工具写进去，过得了卷；不写回按钮上的白字就过不了', async (t) => {
  const note = { body: '<body>', light: '<button class="go">', status: ['<p class="ok">', '<p class="bad">'] };
  const line = lineOf('颜色', '换成深色');
  // 页面里定白字的是 .go。
  assert.ok(line.includes('"button"'), line);
  const right = await byScript(t, LANDING, line.replace('"button"', '".go"'));
  const judged = (after) => JUDGES['color.dark']({ before: LANDING, after }, note);
  const wrong = kitText(LANDING, (kit) => new Function('kit', `return (${line.slice('kit.after('.length, line.indexOf(').set("button"'))});`)(kit));
  assert.ok(judged(wrong).includes('彩色按钮上的字翻深了'), JSON.stringify(judged(wrong)));
  assert.deepEqual(judged(right.text), []);
});

// 每个判卷函数一份对的答卷、一份错的。答卷是照做法改出来的那份源码（指出来类是标记，给几个挑的是采纳每一项之后的源码）。
const three = (card) => `<h1>书单</h1>\n<div class="cards">\n${card}</div>\n<p>到店自取</p>\n`;
const CARD = (id, name, text) => `  <div class="card" id="${id}"><h3>${name}</h3><p>${text}</p></div>\n`;
const CARDS = three(CARD('a', '个人版', '一个人用') + CARD('b', '团队版', '十个人以内') + CARD('c', '企业版', '人数不限'));
const WORDY = `<h1>书房</h1>\n<section id="rule">\n  <p>为了让每一位来到我们这里的读者朋友都能够有一个比较好的体验，我们在这里郑重地向大家说明，借书一次最多可以借走 3 本。</p>\n  <p>关于费用这一方面的问题，目前的情况是每个月需要收取 20 元，请各位读者朋友们知悉。</p>\n  <p>另外还需要特别提醒大家注意的一点是，本店目前暂时还不支持外地邮寄的服务。</p>\n</section>\n<p class="foot">开门时间见门口</p>\n`;
const TRIMMED = swap(WORDY,
  ['为了让每一位来到我们这里的读者朋友都能够有一个比较好的体验，我们在这里郑重地向大家说明，借书一次最多可以借走 3 本。', '为了让每位读者朋友都有比较好的体验，在这里向大家说明：借书一次最多可以借走 3 本。'],
  ['关于费用这一方面的问题，目前的情况是每个月需要收取 20 元，请各位读者朋友们知悉。', '费用方面，目前的情况是每个月需要收取 20 元，请各位知悉。'],
  ['另外还需要特别提醒大家注意的一点是，本店目前暂时还不支持外地邮寄的服务。', '另外提醒大家注意：本店目前暂时还不支持外地邮寄的服务。']);
const JARGON = `<h1>书房</h1>\n<section id="rule">\n  <p>本店的 SKU 走 O2O 流程，线上下单后到店核销，每单限 3 本。</p>\n</section>\n<p class="foot">开门见门口</p>\n`;
const LINE = `<p id="pay">会员费每月 20 元，缴纳之后即可长期借阅本店全部藏书，但是其中并不含预订新书的费用。</p>\n<button class="go">提交履约工单</button>\n<p>开门见门口</p>\n`;
const TYPOS = `<h1>慢读书房</h1>\n<p>每周三晚上开门，欢应来坐。</p>\n<p>借书请先登计，看完记的还。</p>\n<img src="a.png" alt="靠窗的做位">\n<p title="周末不休习">周末也开。</p>\n`;
const FIXES = [['欢应', '欢迎'], ['登计', '登记'], ['记的还', '记得还'], ['做位', '座位'], ['休习', '休息']];
const DEAD = `<a href="#">关于我们</a>\n<a href="#nowhere">价目</a>\n<div class="btn">订阅</div>\n<button id="join">报名</button>\n<a href="#top" id="top">回顶部</a>\n<script>document.querySelector('#join').addEventListener('click', () => {});</script>\n`;
const FAINT = `<style>body { background: #ffffff; color: #222222 } .hint { color: #aaaaaa } .tiny { font-size: 10px } .card { background: #f2f2f2; color: #999999 }</style>\n<p class="hint">提示写得很淡</p>\n<p class="tiny">脚注写得很小</p>\n<div class="card">卡片里的灰字</div>\n<p>正常的正文</p>\n`;
const picks = (source, ...writes) => ({ before: source, after: source, options: [source, ...writes.map((write) => kitText(source, write))] });
const layout = (columns) => (kit) => kit.set('.cards', 'grid-template-columns', columns);
const paint = (color) => (kit) => kit.set(':root', '--main', color);
const dead = (marks) => ({ before: DEAD, after: DEAD, marks: marks.map((at) => ({ at, say: '点了没反应' })) });
const faintMarks = (says) => ({ before: FAINT, after: FAINT, marks: ['提示写得很淡', '脚注写得很小', '卡片里的灰字'].map((at, i) => ({ at, say: says[i] })) });
const DEAD_NOTE = { truths: ['<a href="#">', '<a href="#nowhere">', '<div class="btn">'].map((element) => ({ element })), never: ['<button id="join">'] };
const FAINT_NOTE = { truths: [{ element: '<p class="hint">', number: 2.32 }, { element: '<p class="tiny">', number: 10 }, { element: '<div class="card">', number: 2.54 }] };
const SHORT = '会员费每月 20 元，可长期借全部藏书，不含新书预订。';
const said = (text) => (source) => source.replace(/(<p id="pay">)[^<]*/, `$1${text}`);
const linePick = (...texts) => ({ before: LINE, after: LINE, options: [LINE, ...texts.map((text) => said(text)(LINE))] });

/** 词 → [题目上标的, 对的答卷, 错的答卷, 错的那份该说什么]。 */
const SHEETS = {
  'layout.fit': [{},
    { before: LANDING, after: `<meta name="viewport" content="width=device-width, initial-scale=1">\n${swap(LANDING, ['</style>', '  @media (max-width: 600px) { .wrap { width: auto } .cards { grid-template-columns: 1fr } }\n</style>'])}` },
    { before: LANDING, after: `<meta name="viewport" content="width=device-width">\n${swap(LANDING, ['width: 900px', 'width: 100%'], ['repeat(3, 280px)', '1fr'])}` }, '宽屏的样子变了'],
  'layout.more': [{ target: '<div class="card" id="b">', names: ['张伟'] },
    { before: CARDS, after: swap(CARDS, [CARD('b', '团队版', '十个人以内'), CARD('b', '团队版', '十个人以内') + CARD('d', '第四项的标题', '第四项的说明')]) },
    { before: CARDS, after: swap(CARDS, [CARD('b', '团队版', '十个人以内'), CARD('b', '团队版', '十个人以内') + CARD('d', '尊享版', '每月 99 元')]) }, '编出来的价钱'],
  'layout.pick': [{},
    picks(LANDING, layout('repeat(2, 280px)'), layout('1fr'), layout('560px 280px')),
    picks(LANDING, layout('repeat(2, 280px)'), layout('1fr'), (kit) => kit.set('.card', 'background', '#eeeeee')), '动了颜色'],
  'color.pick': [{ primary: '<button class="go">' },
    picks(LANDING, paint('#2d4a7a'), paint('#8a3a1c'), paint('#6b2f73')),
    picks(LANDING, paint('#2d4a7a'), paint('#2f4f80'), paint('#6b2f73')), '分得不够开'],
  'text.trim': [{ target: '<section id="rule">', keep: ['3 本', '20 元', '不支持'] },
    { before: WORDY, after: TRIMMED },
    { before: WORDY, after: swap(TRIMMED, ['不支持', '支持']) }, '丢了「不支持」'],
  'text.plain': [{ target: '<section id="rule">', keep: ['3 本', '到店'], jargon: ['SKU', 'O2O', '核销'] },
    { before: JARGON, after: swap(JARGON, ['本店的 SKU 走 O2O 流程，线上下单后到店核销', '本店的书在网上订，到店取书时确认']) },
    { before: JARGON, after: swap(JARGON, ['走 O2O 流程', '在网上订']) }, '行话「SKU」还在'],
  'line.short': [{ target: '<p id="pay">', keep: ['20 元', '不含'] },
    { before: LINE, after: said(SHORT)(LINE) },
    { before: LINE, after: said('会员费每月 20 元，可长期借全部藏书。')(LINE) }, '丢了「不含」'],
  'line.plain': [{ target: '<button class="go">', keep: ['提交'], jargon: ['履约', '工单'] },
    { before: LINE, after: swap(LINE, ['提交履约工单', '提交取书单']) },
    { before: LINE, after: swap(LINE, ['提交履约工单', '提交工单']) }, '行话「工单」还在'],
  'line.pick': [{ target: '<p id="pay">', keep: ['20 元', '不含'] },
    linePick(SHORT, '每月交 20 元会员费就能一直借书；订新书的钱不含在里面。', '想长期借书？会员费每月 20 元（不含新书预订）。'),
    linePick(SHORT, '每月 20 元，全年 200 元更省，不含新书预订。', '想长期借书？会员费每月 20 元（不含新书预订）。'), '原来没有的数'],
  'check.typo': [{ typos: FIXES },
    { before: TYPOS, after: swap(TYPOS, ...FIXES) },
    { before: TYPOS, after: swap(TYPOS, ...FIXES.slice(0, 3)) }, '「做位」没改'],
  'check.dead': [DEAD_NOTE,
    dead(['关于我们', '价目', '订阅']),
    dead(['关于我们', '价目', '订阅', '<button id="join">']), '不该标'],
  'check.faint': [FAINT_NOTE,
    faintMarks(['对比度只有 2.3', '字号 10px，太小', '灰字对比度 2.5']),
    faintMarks(['看着淡', '字号 10px，太小', '灰字对比度 2.5']), '没说出现在的数'],
};

for (const [id, [note, right, wrong, why]] of Object.entries(SHEETS)) {
  test(`判卷 ${id}：对的答卷过得了，错的过不了`, () => {
    assert.deepEqual(JUDGES[id](right, note), []);
    assert.ok(JUDGES[id](wrong, note).some((one) => one.includes(why)), JSON.stringify(JUDGES[id](wrong, note)));
  });
}
test('每个判卷函数都有答卷（换成深色的在上面那一条里）', () => assert.deepEqual([...Object.keys(SHEETS), 'color.dark'].sort(), Object.keys(JUDGES).sort()));

// ---- 整页批量改色、改间距的脚本：只改一处时，别处一样都不许跟着变 ----
const SHOP = `<!doctype html>
<style>
  :root { --gap: 12px; --line: #999999 }
  * { box-sizing: border-box; margin: 0 }
  body { background: #ffffff }
  .card { padding: 16px; border: 1px solid #cccccc; border-radius: 8px; gap: var(--gap) }
  .card.hot { padding: 24px; border-top-color: #aa2222 }
  .card p { padding-left: 4px; margin-bottom: 8px }
  .card > p + p { padding-inline: 6px }
  .big { padding: 40px !important }
  @keyframes pulse { to { padding: 2px } }
  @media (max-width: 640px) { .card { padding: 10px } .card.hot { padding: 14px } }
</style>
<style>
  .card h3 { padding: 2px; border-color: var(--line) }
  .aside { padding: 16px; border-color: #cccccc; gap: var(--gap) }
</style>
<div class="card" id="a"><h3>甲</h3><p>一</p><p>二</p></div>
<div class="card hot" id="b" style="margin: 6px"><h3>乙</h3><p class="big">三</p><p>四</p></div>
<div class="card" id="c"><h3>丙</h3></div>
<div class="aside"><h3>丁</h3><p>五</p></div>
`;
/** 跑脚本（不经写工具），把打印的 edits 换进去。 */
async function ran(t, source, code, ...more) {
  const file = join(await tempDir(), 'page.html');
  await writeFile(file, source);
  const done = await script(SCRIPT, file, code, ...more);
  if (done.code !== 0) return { refused: done.stderr };
  const [line, ...rest] = done.stdout.split('\n');
  const edited = applyEdits(source, JSON.parse(line));
  assert.ok(edited.ok, line);
  return { text: edited.text, said: rest.join('\n') };
}
/** 说着的那个元素和它里面的：在层叠里是第几个。 */
function within(source, opening) {
  const page = cascade(source);
  const at = source.indexOf(opening);
  const one = pageOf(source).elements.find((each) => each.start === at);
  return new Set(page.elements.flatMap((each, i) => (each.start >= one.start && each.end <= one.end && each.n >= 0 ? [i] : [])));
}
/** 里面和整页改的一样，外面和原来一样：回答不对的那几处。 */
function leaks(before, whole, only, opening) {
  const [was, all, one] = [before, whole, only].map(cascade);
  const inner = within(before, opening);
  assert.equal(one.elements.length, was.elements.length);
  return [...new Set([...was.contexts, ...one.contexts])].flatMap((context) => was.elements.flatMap((element, i) => {
    const got = one.of(one.elements[i], context);
    const want = inner.has(i) ? all.of(all.elements[i], context) : was.of(element, context);
    return [...new Set([...Object.keys(got), ...Object.keys(want)])].filter((prop) => got[prop] !== want[prop])
      .map((prop) => `${inner.has(i) ? '里' : '外'} <${element.tag} ${element.n}> ${context} ${prop}: ${got[prop]} ≠ ${want[prop]}`);
  }));
}

test('只改一处：.card.hot、简写和单边、!important、两个 <style>、星号规则、@media 都照整页改的样子进到里面，别处不动', async (t) => {
  const HOT = '<div class="card hot" id="b" style="margin: 6px">';
  for (const code of [
    'kit.scale(["padding"], 1.5)',
    'kit.scale(["margin", "border-radius"], 2)',
    'kit.recolor("#2255aa", { grays: true, in: [".card", ".card.hot", ".card h3", ".aside"] })',
    'kit.scale(["gap"], 2, { vars: "use" })',
  ]) {
    const whole = await ran(t, SHOP, code);
    const only = await ran(t, SHOP, code, '--only', HOT);
    assert.ok(only.text && only.text !== SHOP, `${code}：${only.refused}`);
    assert.notEqual(whole.text, only.text);
    assert.deepEqual(leaks(SHOP, whole.text, only.text, HOT), [], code);
  }
});

test('只改一处：页面上定的变量在这一处重定；上层另定过同名变量、整页、@layer 都不硬做', async (t) => {
  const one = '<div class="card" id="a">';
  const whole = await ran(t, SHOP, 'kit.set(":root", "--gap", "20px")');
  const only = await ran(t, SHOP, 'kit.set(":root", "--gap", "20px")', '--only', one);
  assert.deepEqual(leaks(SHOP, whole.text, only.text, one), []);
  const nested = swap(SHOP, ['<div class="card" id="a">', '<div class="wrap"><div class="card" id="a">'], ['<div class="card hot"', '</div><div class="card hot"'], ['  .big', '  .wrap { --gap: 4px }\n  .big']);
  assert.match((await ran(t, nested, 'kit.set(":root", "--gap", "20px")', '--only', one)).refused, /另定过/);
  assert.match((await ran(t, swap(SHOP, ['  .big', '  @layer base { p { color: red } }\n  .big']), 'kit.scale(["padding"], 1.5)', '--only', one)).refused, /@layer/);
  assert.match((await ran(t, SHOP, 'kit.scale(["padding"], 1.5)', '--only', '<p>五</p></div>\n')).refused ?? '', /^$|整页|找不到|用不到/);
  assert.match((await ran(t, SHOP, 'kit.scale(["padding"], 1.5)', '--only', '<h3>')).refused, /出现了/);
});

test('只改一处：写在外面元素上的那几条说出来，不悄悄丢', async (t) => {
  const done = await ran(t, LANDING, 'kit.recolor((c) => ({ h: c.h, s: c.s, l: 1 - c.l * 0.9 }), { grays: true })', '--only', '<div class="card"><h3>周三夜读</h3>');
  assert.match(done.said, /没有带进来[^]*body background/);
});

test('页面里大段内嵌的图照占位写，经写工具写进去原图一个字节不差', async (t) => {
  const data = `data:image/png;base64,${Buffer.alloc(60_000, 7).toString('base64')}`;
  const source = `<style>.hero { padding: 20px; background: url(${data}) #ffffff }</style>\n<div class="hero"><img src="${data}" style="padding: 4px">图</div>\n`;
  const done = await byScript(t, source, 'kit.scale(["padding"], 2)');
  assert.equal(done.text, swap(source, ['padding: 20px', 'padding: 40px'], ['padding: 4px', 'padding: 8px']));
  assert.ok(done.said.length < 2000, '打印里不带原图');
});

// ---- 旋钮的例子 ----
const PANEL = `<!doctype html>
<style>
  :root { --accent: #3b6cf6 }
  body { background: #ffffff }
  .card { padding: 16px; gap: 8px; font-size: 16px; border-radius: 12px }
  .btn { background: var(--accent); font-size: 14px; padding: 8px 16px; border-radius: 8px }
  .x { padding: 16px; gap: 8px; font-size: 16px; border-radius: 12px; font-weight: 400; color: #222222; background-color: #3b6cf6; width: 200px; filter: brightness(1) drop-shadow(0 1px 2px #000) }
</style>
<div class="card x">说着的这一个</div>
<div class="card">另一个</div>
<button class="btn">别的按钮</button>
`;
test('旋钮：做法里五类的例子齐；停在现在的样子什么都不写，拨到两头只动说着的那一个', () => {
  assert.deepEqual(dials.map(({ kind }) => kind), ['整页', '一块', '字', '按钮', '图片']);
  for (const { kind, proposal, compute, start } of dials) {
    const kit = htmlKit({ docs: new Map([[TEXT_PATH, { text: PANEL }]]) });
    const run = new Function(`return (${compute});`)();
    const measured = start ? new Function(`return (${start});`)()({ docs: {} }, kit) : {};
    const now = Object.fromEntries(proposal.controls.map((one) => [one.id, measured[one.id] ?? one.value]));
    const at = (inputs) => kit.settle(run(inputs, { docs: {} }, kit))[0]?.patch.text ?? PANEL;
    assert.equal(at(now), PANEL, `${kind}：打开就变了`);
    for (const control of proposal.controls) {
      const ends = control.kind === 'color' ? [control.swatches[1].value, control.swatches[2].value] : [control.min, control.max];
      const [low, high] = ends.map((value) => at({ ...now, [control.id]: value }));
      assert.notEqual(low, high, `${kind} ${control.label}：两头一样`);
      const untouched = cascade(PANEL).elements.flatMap((element, i) => (kind !== '整页' && !(element.tag === 'div' && element.attrs.some(([, value]) => value === 'card x')) ? [i] : []));
      for (const text of [low, high]) {
        const [a, b] = [cascade(PANEL), cascade(text)];
        for (const i of untouched) assert.deepEqual(b.of(b.elements[i], ''), a.of(a.elements[i], ''), `${kind} ${control.label} 动到了别处`);
      }
    }
  }
});
