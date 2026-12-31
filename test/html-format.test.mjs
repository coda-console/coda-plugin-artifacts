// 网页格式：按结构认元素的锚（plugin/lib/html/）和格式适配器（plugin/lib/formats/html.mjs）。随机的在 html-anchor-random.test.mjs。
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';
import { anchorAround, anchorOf, findAnchor, followPlace } from '../plugin/lib/html/anchor.mjs';
import { spansOf } from '../plugin/lib/text/spans.mjs';
import { headings, pageOf } from '../plugin/lib/html/page.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { applyEdits } from '../plugin/lib/text/edits.mjs';
import { random } from './support/random.mjs';

const card = (title, body) => `    <article class="card">\n      <h3>${title}</h3>\n      <p>${body}</p>\n      <button class="btn">了解</button>\n    </article>\n`;
const pageWith = (...cards) => `<!doctype html>\n<html lang="zh">\n<head>\n  <title>定价方案</title>\n  <style>.card { padding: 8px } /* <h1>假的</h1> */</style>\n</head>\n<body>\n  <h1>选一个方案</h1>\n  <div class="cards">\n${cards.join('')}  </div>\n  <a class="cta" href="#buy">立即购买</a>\n  <div id="app"></div>\n  <script>app.innerHTML = '<h2>假的</h2>'; const rows = ['季度报表'];</script>\n</body>\n</html>\n`;
const THREE = [card('个人版', '一个人用，随时能退。'), card('团队版', '十个人以内，共用一份账单。'), card('企业版', '人数不限，另配专人答疑。')];
const PAGE = pageWith(...THREE);
const nth = (text, needle, times = 1) => {
  let at = -1;
  for (let i = 0; i < times; i += 1) at = text.indexOf(needle, at + 1);
  assert.ok(at >= 0, needle);
  return pageOf(text).elements.find((one) => one.start === at).n;
};
const anchorAt = (text, needle, times, options) => anchorOf(text, nth(text, needle, times), options);
const nthStart = (text, needle, times) => pageOf(text).elements[nth(text, needle, times)].start;
/** 脚本画出来的一段。 */
const drew = (words) => ({ words, trail: [['p', 0, 1]] });
const docs = (text) => new Map([[TEXT_PATH, { text }]]);
/** 跟一步，看记下的锚在新的这份里认到谁。`pieces`：知道换了哪几段时给（这几份都是 LF 的）。 */
function follow(location, before, after, pieces) {
  const got = followPlace(location, before, after, pieces && { s: spansOf(pieces), actor: 'agent' });
  return { ...findAnchor(after, got.location), location: got.location, touched: got.touched };
}
const told = (location, text) => htmlFormat.tell(location, docs(text));
/** 说给助手的那几样里写地址说不出的一句。 */
const said = (location, text) => told(location, text).note;
/** 同上，这一处还得是准的、还在的。 */
const surely = (location, text) => {
  const { sure, gone } = htmlFormat.tell(location, new Map([['text/body', { text }]]));
  assert.deepEqual([sure, gone], [undefined, undefined], said(location, text));
  return said(location, text);
};
const saidFrom = (found) => [found.sure, found.element && found.element.words];

test('登记：.html、.htm 是网页，收可调面板，列在「全部文件」里但不能新建', async () => {
  assert.equal(formatOf('a/index.html'), htmlFormat);
  assert.equal(formatOf('b.htm'), htmlFormat);
  assert.deepEqual([htmlFormat.typed, htmlFormat.home.blank, htmlFormat.home.thumb], [['.html', '.htm'], undefined, undefined]);
  // 助手交面板时核对的、页面里算效果用的是同一份现成算法。
  const { html } = await import('../plugin/view/host/formats/html.mjs');
  assert.equal(htmlFormat.kit, htmlKit);
  assert.equal((await html.proposal()).kit, htmlKit);
  assert.ok(html.capabilities.includes('proposals'));
});

test('网页的代码不引 node: 模块，也没有 Buffer：视图里照样能用；只有读旁边文件的 beside.mjs 归模块用', async () => {
  const dirs = ['html', 'parse5', 'text'];
  for (const dir of dirs) {
    const at = new URL(`../plugin/lib/${dir}/`, import.meta.url);
    for (const name of (await readdir(at)).filter((one) => one.endsWith('.mjs') && one !== 'beside.mjs')) {
      const code = await readFile(new URL(name, at), 'utf8');
      assert.doesNotMatch(code, /from '(?:node:|\.\.\/errors)|\bBuffer\.(?:from|byteLength|alloc)|\bprocess\.env/, `${dir}/${name}`);
    }
  }
});

test('标题：认 <title> 和 <h1>～<h6>；注释、脚本、样式、模板、SVG 里的不算；每一行归到前面最近的标题', () => {
  const text = '<title>  网页\n 标题 </title>\n<!-- <h1>注释</h1> -->\n<style>/* <h1>样式</h1> */</style>\n<template><h2>模板</h2></template>\n<svg><title>图标</title></svg>\n<h1>第一<b>章</b> &amp; 其他</h1>\n<p>正文</p>\n<h3></h3>\n<h6>小节\n<script>"<h2>脚本</h2>"</script>';
  const { titles, at } = headings(text);
  assert.deepEqual(titles, [{ line: 1, level: 0, text: '网页 标题' }, { line: 7, level: 1, text: '第一章 & 其他' }, { line: 10, level: 6, text: '小节' }]);
  assert.deepEqual(at, [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2]);
  assert.deepEqual(headings(''), { at: [], titles: [] });
  const outline = htmlFormat.versionForAgent(docs(PAGE), {});
  assert.deepEqual(outline.outline.map((one) => [one.level, one.text]), [[0, '定价方案'], [1, '选一个方案'], [3, '个人版'], [3, '团队版'], [3, '企业版']]);
});

test('读字节：太大的不打开，说清去哪看；BOM、CRLF、没配好的标签写回一字不差；不是 UTF-8 的拒绝', () => {
  assert.throws(() => htmlFormat.parse('x'.repeat(8 * 1024 * 1024 + 1)), (error) => error.code === 'bad_file' && /这个网页有 8.1 MB，最大 8 MB，没有打开。.*Coda 自带的预览/.test(error.message));
  for (const text of ['\uFEFF<p>a\r\n<b>b</p>c</b>\r\n', '', '没有标签', '<div><div>']) {
    const { documents, context } = htmlFormat.parse(text);
    assert.equal(htmlFormat.serialize(documents, context), text);
    for (const { n } of pageOf(documents.get(TEXT_PATH).text).elements) assert.equal(findAnchor(documents.get(TEXT_PATH).text, anchorOf(documents.get(TEXT_PATH).text, n)).sure, 'exact');
  }
  assert.throws(() => htmlFormat.decode(new Uint8Array([0xff, 0xfe, 0x3c, 0])), { code: 'bad_file' });
});

test('几万层的嵌套读得完；同一份文字只解析一次', () => {
  const deep = `${'<div>'.repeat(20_000)}底${'</div>'.repeat(20_000)}`;
  assert.equal(pageOf(deep).elements.length, 20_000);
  assert.equal(pageOf(deep), pageOf(deep));
});

test('准的：前面插几行、别处改字、整份换缩进都还是它；锚记得下它在哪一行、有哪些字', () => {
  const cta = anchorAt(PAGE, '<a class="cta"');
  assert.deepEqual([cta.element.tag, cta.element.words, cta.element.line], ['a', '立即购买', 26]);
  const second = anchorAt(PAGE, '<button', 2);
  for (const next of [PAGE.replace('  <h1>', '  <p>新的一段</p>\n  <h1>'), PAGE.replace('随时能退', '七天能退'), PAGE.replace(/^ +/gm, '')]) {
    const found = findAnchor(next, second);
    assert.deepEqual([found.sure, found.element.parent.words.slice(0, 3)], ['exact', '团队版']);
  }
  assert.deepEqual([surely(second, PAGE), told(second, PAGE).words], ['第 18 行 <button>', '了解']);
  assert.deepEqual([surely(anchorAt(PAGE, '<article', 2), PAGE), told(anchorAt(PAGE, '<article', 2), PAGE).words], ['第 15–19 行 <article>', '团队版 十个人以内，共用一份账单。 了解']);
});

test('一模一样的几个：记下有几个、第几个；个数没变按第几个认，是推的；少了一个就说不准，不挂成准的', () => {
  const same = card('版本', '一样。');
  const page = pageWith(same, same, same);
  const second = anchorAt(page, '<article', 2);
  assert.deepEqual(second.element.same, [3, 2]);
  assert.equal(findAnchor(page, second).sure, 'exact');
  assert.match(said(second, page), /；一模一样的有 3 个，这是第 2 个$/);
  const above = page.replace('选一个方案', '挑一个');
  assert.equal(findAnchor(above, second).sure, 'exact', '装着它们的那一块原样还在');
  const beside = page.replace('  </div>\n  <a', `${card('新的', '刚加的一张，别的不动。')}  </div>\n  <a`);
  const kept = findAnchor(beside, second);
  assert.deepEqual([kept.sure, kept.twins, kept.element.start], ['likely', { count: 3, index: 2 }, page.indexOf('<article', page.indexOf('<article') + 1)]);
  const fewer = pageWith(same, same);
  assert.equal(follow(second, page, fewer).sure, 'guess', '删的是哪一张，两份文字都一样');
  assert.deepEqual([told(second, fewer).sure, said(second, fewer).split('；')[0]], ['guess', '第 15–19 行 <article>']);
  assert.equal(findAnchor(fewer, anchorAt(page, '<article', 3)).sure, 'guess');
});

test('一字不差的几张卡片删掉第一张：知道删的是哪一段，后面两张是准的；删掉的那张不认到顶上来的', () => {
  const same = card('版本', '一样。');
  const [page, fewer] = [pageWith(same, same, same), pageWith(same, same)];
  const at = page.indexOf(same);
  const spans = [{ oldStart: at, oldEnd: at + same.length, newStart: at, newEnd: at }];
  const [first, second] = [1, 2].map((n) => follow(anchorAt(page, '<article', n), page, fewer, spans));
  assert.deepEqual([second.sure, second.element.start], ['exact', fewer.indexOf('<article')]);
  assert.notEqual(first.sure, 'exact');
});

const swapped = (a, b) => {
  const row = (x, y) => `<table><tr><td>${x}</td><td>${y}</td></tr></table>`;
  const { text, pieces } = applyEdits(row(a, b), [{ old: a, new: b }, { old: b, new: a }]);
  assert.equal(text, row(b, a));
  for (const times of [1, 2]) assert.notEqual(follow(anchorAt(row(a, b), '<td', times), row(a, b), text, pieces).sure, 'exact');
};

test('两格长句子对调、写的人说了换哪两处：够长、全文只此一份的原话，搬到哪就认到哪，是准的', () => {
  const [a, b] = ['这一段字够长，全文只有一份。', '另一段字也够长，也只有一份。'];
  const row = (x, y) => `<table><tr><td>${x}</td><td>${y}</td></tr></table>`;
  const { text, pieces } = applyEdits(row(a, b), [{ old: a, new: b }, { old: b, new: a }]);
  assert.equal(text, row(b, a));
  for (const [times, words] of [[1, a], [2, b]]) {
    const found = follow(anchorAt(row(a, b), '<td', times), row(a, b), text, pieces);
    assert.deepEqual([found.sure, found.element.start, found.element.words], ['exact', nthStart(text, '<td', 3 - times), words]);
  }
});

test('两个格子、两张卡片对调了里面的字：分不清是改了字还是换了位置，不说准', () => {
  swapped('12', '34');
  const rows = (x, y) => `<table><tr><td>${x}</td><td>无</td></tr><tr><td>${y}</td><td>无</td></tr></table>`; // 对调的是外面那一行，里面这格的字一样
  const { text, pieces } = applyEdits(rows('甲', '乙'), [{ old: '甲', new: '乙' }, { old: '乙', new: '甲' }]);
  assert.notEqual(follow(anchorAt(rows('甲', '乙'), '<td', 2), rows('甲', '乙'), text, pieces).sure, 'exact');
});

test('抄一份、再改原来那份：没改的那份和它一字不差，也只说是推的', () => {
  const copied = pageWith(card('团队版（推荐）', '十个人以内，共用一份账单。'), THREE[1], THREE[2]);
  const page = pageWith(THREE[1], THREE[2]);
  for (const tag of ['<article', '<h3', '<p', '<button']) assert.notEqual(findAnchor(copied, anchorAt(page, tag)).sure, 'exact', tag);
  assert.equal(findAnchor(pageWith(THREE[0], THREE[1], THREE[2]), anchorAt(page, '<article')).sure, 'exact', '新加一张不像的不碍事');
});

test('applyEdits 回答的 pieces：照它把旧文字里那几段换掉，正好是新文字；CRLF、好几条、挨着的都对', () => {
  const rng = random(7);
  for (let round = 0; round < 300; round += 1) {
    const lines = Array.from({ length: 12 }, (_, n) => `<p>第 ${n} 行 ${rng.int(1000)}</p>`);
    const text = lines.join(round % 2 ? '\r\n' : '\n');
    const picked = lines.filter(() => rng.next() < 0.4);
    if (picked.length === 0) continue;
    const edits = picked.map((old) => ({ old, new: ['', '<b>短</b>', `${old}\n<i>多一行</i>`][rng.int(3)] })).sort(() => rng.next() - 0.5);
    const done = applyEdits(text, edits);
    assert.equal(done.ok, true);
    assert.equal(done.pieces.length, edits.length);
    let [out, at] = ['', 0];
    for (const span of done.pieces) {
      assert.ok(span.oldStart >= at, '从前到后，不重叠');
      out += text.slice(at, span.oldStart);
      assert.equal(out.length, span.newStart);
      out += done.text.slice(span.newStart, span.newEnd);
      at = span.oldEnd;
    }
    assert.equal(out + text.slice(at), done.text);
  }
});

test('表格里插了放不下的标签（解析时挪到表格外面）：里面一样的格子不会数错一个', () => {
  const page = `<p>前面</p><table><tr>${'<td>一样</td>'.repeat(6)}<td>这一格的字够长，全文独一份</td></tr></table>`;
  const at = page.indexOf('<td>') + 2 * '<td>一样</td>'.length;
  const next = `${page.slice(0, at)}<div><b>放不下</b></div>${page.slice(at)}`;
  for (let times = 1; times <= 6; times += 1) {
    const found = findAnchor(next, anchorAt(page, '<td', times));
    const want = pageOf(next).byTag.get('td')[times - 1];
    assert.ok(found.sure !== 'exact' || found.element === want, `第 ${times} 格`);
  }
});

test('改了自己：字、属性、标签都还像的是推的；内容全换掉、整个删掉的是没了，不挂到隔壁', () => {
  const title = anchorAt(PAGE, '<h3', 2);
  assert.deepEqual(saidFrom(findAnchor(PAGE.replace('团队版', '团队版本'), title)), ['likely', '团队版本']);
  const changed = PAGE.replace('<article class="card">\n      <h3>团队版', '<article class="card hot">\n      <h3>团队版');
  assert.deepEqual([told(anchorAt(PAGE, '<article', 2), changed).sure, said(anchorAt(PAGE, '<article', 2), changed)], ['likely', '第 15–19 行 <article>']);
  const gone = pageWith(THREE[0], THREE[2]);
  const article = anchorAt(PAGE, '<article', 2);
  assert.equal(findAnchor(gone, article).sure, 'gone');
  assert.deepEqual([told(article, gone).gone, said(article, gone)], [true, '原来是 <article>「团队版 十个人以内，共用一份账单。 了解」']);
  assert.equal(findAnchor(gone, anchorAt(PAGE, '<button', 2)).element, null, '一样的按钮在别的卡片里还有，不认过去');
});

test('外面多包一层、里面多包一层一模一样的，写出来分不清：不说准', () => {
  const [before, after] = ['<main><div class="box"><p>这一段字够长，全文独一份。</p></div></main>', '<main><div class="box"><div class="box"><p>这一段字够长，全文独一份。</p></div></div></main>'];
  const box = anchorAt(before, '<div');
  assert.notEqual(findAnchor(after, box).sure, 'exact');
  assert.equal(findAnchor(after, anchorAt(before, '<p')).sure, 'exact');
});

test('拿不准过的，后面的版本不会越认越准', () => {
  const same = card('版本', '一样。');
  const page = pageWith(same, same);
  const more = page.replace('  </div>\n  <a', `${card('新的', '刚加的一张，别的不动。')}  </div>\n  <a`);
  const start = anchorAt(page, '<article', 2);
  const first = follow(start, page, more);
  assert.deepEqual([first.sure, first.location === start], ['likely', true], '旧的锚自己也只认得出是推的：账不重写');
  const next = follow(first.location, more, more.replace('立即购买', '马上购买'));
  assert.deepEqual([next.sure, next.touched], ['likely', false]);
});

test('只选中几个字：锚在包住它的最里面那个元素上，记着是一段；那几个字没了也还说得出在哪个元素里', () => {
  const at = PAGE.indexOf('共用一份账单');
  const location = anchorAround(PAGE, at, at + 6);
  assert.deepEqual([location.element.tag, location.element.part, location.text.quote], ['p', true, '共用一份账单']);
  assert.deepEqual([surely(location, PAGE), told(location, PAGE).words], ['第 17 行，在 <p> 里', '共用一份账单']);
  const lost = PAGE.replace('共用一份账单', '账单各付各的');
  assert.deepEqual([told(location, lost).gone, said(location, lost)], [true, '原来说的是「共用一份账单」；装着它的 <p> 还在，第 17 行']);
  assert.equal(anchorAround('前面的字<p>x</p>', 0, 2), null);
});

test('脚本画出来的：锚在最近的带记号的祖先上，记着看见的字；说清源码里有没有这几个字', () => {
  const drawn = anchorAt(PAGE, '<div id="app"', 1, { seen: drew('立即 下单') });
  assert.deepEqual(drawn.element.seen, { words: '立即 下单', trail: [['p', 0, 1]] });
  assert.equal(surely(drawn, PAGE), '是脚本画的「立即 下单」；装着它的 <div> 在第 27 行');
  assert.equal(surely(anchorAt(PAGE, '<div id="app"', 1, { seen: drew('季度报表') }), PAGE), '是脚本画的「季度报表」；装着它的 <div> 在第 27 行');
  assert.equal(surely(anchorAt(PAGE, '<div id="app"', 1, { seen: drew('') }), PAGE), '是脚本画的一块；装着它的 <div> 在第 27 行');
  assert.deepEqual([told(drawn, '<p>整份换掉了</p>').gone, said(drawn, '<p>整份换掉了</p>')], [true, '是脚本画的「立即 下单」']);
  const step = htmlFormat.follow(drawn, { path: TEXT_PATH, before: { text: PAGE }, after: { text: `${PAGE} ` } });
  assert.deepEqual([step.touched, step.rough], [true, true], '不知道出自哪段源码：任何改动都算');
});

test('锚的长度有上限：属性、字、标签名再长，location 的 JSON 也不超过 4096 字', () => {
  const long = '很长的"引号"\\'.repeat(3000);
  const text = `<div id="${'i'.repeat(500)}" class='${long}' ${Array.from({ length: 60 }, (_, n) => `data-attr-${n}='${long.slice(0, 200)}'`).join(' ')}><p title='${long}'>${long}</p>${`<p>${long.slice(0, 90)}</p>`.repeat(40)}</div><${'x'.repeat(3000)}>${long}`;
  for (const { n } of pageOf(text).elements) {
    for (const options of [{}, { seen: drew(long) }, { sure: 'likely' }]) {
      const location = anchorOf(text, n, options);
      assert.ok(JSON.stringify(location).length <= 4096, `第 ${n} 个：${JSON.stringify(location).length}`);
      assert.equal(findAnchor(text, location).element?.n, n);
    }
  }
  assert.throws(() => anchorOf(text, 99_999), RangeError);
});

test('跟一步：改到它里面、改掉它才算碰到；跟到新的样子上。只有文字锚的和文档一样算', () => {
  const location = anchorAt(PAGE, '<article', 2);
  const step = (at, before, after) => htmlFormat.follow(at, { path: TEXT_PATH, before: { text: before }, after: { text: after } });
  const moved = PAGE.replace('  <h1>', '  <p>新的一段</p>\n  <h1>');
  const first = step(location, PAGE, moved);
  assert.deepEqual([first.touched, first.location === location], [false, true], '只是挪了行：旧的锚还认得准，账不重写');
  const inside = moved.replace('共用一份', '各付一份');
  const second = step(first.location, moved, inside);
  assert.equal(second.touched, true);
  assert.equal(findAnchor(inside, second.location).element.start, inside.indexOf('<article', inside.indexOf('<article') + 1));
  assert.equal(step(second.location, inside, pageWith(THREE[0], THREE[2])).touched, true);
  const outside = 'TITLE<p>x</p>';
  const plain = { text: makeAnchor(outside, 0, 5) };
  assert.equal(step(plain, outside, 'TITLE<p>y</p>').touched, false);
  assert.equal(step(plain, outside, 'TITTLE<p>x</p>').touched, true);
  assert.equal(step({ whole: true }, 'a', 'b').touched, true);
  assert.deepEqual([location, { whole: true }, {}].map((at) => htmlFormat.tell(at).docs), [[TEXT_PATH], [TEXT_PATH], []]);
  assert.deepEqual(told({ whole: true }, PAGE).path, []);
});

test('助手给的原文片段要恰好出现一次，锚在包住它的最里面那个元素上', () => {
  const read = (...snippets) => htmlFormat.readPlace(snippets.map((short) => ({ short })), docs(PAGE));
  const made = read('>立即购买<');
  assert.deepEqual([made.anchor, made.location.element.tag, made.location.element.part, made.places], ['', 'a', true, undefined]);
  const two = read('<a class="cta" href="#buy">立即购买</a>', '个人版');
  assert.deepEqual([two.location.element.tag, two.location.element.part, two.places.length], ['a', undefined, 1]);
  assert.match(two.label, /等 2 处$/);
  assert.throws(() => read('了解'), { code: 'invalid' });
  assert.throws(() => read('没有这句'), { code: 'not_found' });
});
