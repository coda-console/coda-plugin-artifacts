// 画面上指的一处存成锚、再交回画面，和它怎么说（plugin/lib/html/anchor.mjs 的 anchorFrom、targetOf，say.mjs，formats/html.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { anchorFrom, anchorOf, findAnchor, followPlace, targetOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { labelOf } from '../plugin/lib/html/say.mjs';
import { random } from './support/random.mjs';

const PAGE = `<!doctype html>
<html>
<body>
<h1>小店</h1>
<section class="prices">
  <h2>定价</h2>
  <div class="cards">
    <article><h3>个人版</h3><p>随时能退</p><div class="foot"><i></i></div></article>
    <article><h3>团队版</h3><p>共用账单</p><button>购买</button></article>
  </div>
</section>
<section id="join"><h2>报名</h2><p>名额有限</p><button>立即报名</button></section>
<div class="tail"><button>回到顶部</button></div>
<div id="app"></div>
</body>
</html>
`;
const docs = (text) => new Map([[TEXT_PATH, { text }]]);
/** 说给助手的那几样里写地址说不出的一句。 */
const said = (location, text) => htmlFormat.tell(location, docs(text)).note;
/** 同上，这一处还得是准的、还在的。 */
const surely = (location, text) => {
  const { sure, gone } = htmlFormat.tell(location, new Map([['text/body', { text }]]));
  assert.deepEqual([sure, gone], [undefined, undefined], said(location, text));
  return said(location, text);
};
const told = (location, text) => htmlFormat.tell(location, docs(text));
const nth = (text, needle) => pageOf(text).elements.find((one) => one.start === text.indexOf(needle)).n;
const rect = { x: 0, y: 0, width: 900, height: 400 };
/** 框里的手说的一句：指中了 `needle` 开头的那一样。 */
const pointed = (text, needle, own = {}) => {
  const n = nth(text, needle);
  const { tag, words } = pageOf(text).elements[n];
  return { n, tag, words, drawn: false, rect, size: [900, 400], wide: 1200, spot: [0.78, 0.4], ...own };
};
const near = { tag: 'button', words: '立即报名' };
const blank = (needle, own) => pointed(PAGE, needle, { empty: true, beside: near, ...own });

test('空处：说哪一节、在它的哪里、旁边最近的是谁、当时多宽、源码第几行；短的只说哪一节', () => {
  const join = anchorFrom(PAGE, blank('<section id'));
  assert.deepEqual(join.view, { wide: 1200, of: [900, 400], at: [0.78, 0.4], empty: true, beside: near });
  assert.equal(join.element.seen, undefined);
  assert.deepEqual([told(join, PAGE).near.path, said(join, PAGE)], [['dom', 'n15'], '点的是里面空着的一处，从左 78%、从上 40%；第 12 行 <section>']);
  assert.equal(labelOf(PAGE, join), '「报名」这一节的空白处');
});

test('空处：一排卡片不拿第一张的标题当名字，往外找；没有标题的说标签和行号；整页的大标题不是哪一节的名字', () => {
  const cards = anchorFrom(PAGE, blank('<div class="cards"', { beside: undefined }));
  assert.equal(surely(cards, PAGE), '点的是里面空着的一处，从左 78%、从上 40%；第 7 行 <div>');
  assert.equal(labelOf(PAGE, cards), '「定价」这一节的空白处');
  assert.equal(labelOf(PAGE, anchorFrom(PAGE, blank('<article'))), '「个人版」这一节的空白处');
  assert.equal(labelOf(PAGE, anchorFrom(PAGE, blank('<div class="foot"'))), '「个人版」这一节的空白处');
  const flat = '<body><h1>店</h1><h2>甲</h2><div><p>一</p></div><h2>乙</h2><div class="b"><p>二</p></div></body>';
  assert.equal(labelOf(flat, anchorFrom(flat, pointed(flat, '<div class="b"', { empty: true }))), '「乙」这一节的空白处');
  const bare = '<body>\n<div class="tail"><button>回到顶部</button></div></body>';
  const tail = anchorFrom(bare, pointed(bare, '<div', { empty: true, beside: { tag: 'div', words: '' } }));
  assert.equal(surely(tail, bare), '点的是里面空着的一处，从左 78%、从上 40%；第 2 行 <div>');
  assert.equal(labelOf(bare, tail), '第 2 行 <div> 的空白处');
  const page = anchorFrom(PAGE, blank('<body'));
  assert.equal(surely(page, PAGE), '点的是里面空着的一处，从左 78%、从上 40%；第 3 行 <body>');
  assert.equal(labelOf(PAGE, page), '整页的空白处');
});

test('一样东西：有一边超过 200 才说点在它的哪里；短的说它是什么', () => {
  const small = anchorFrom(PAGE, pointed(PAGE, '<button>立即', { size: [200, 40] }));
  assert.deepEqual([surely(small, PAGE), told(small, PAGE).words], ['第 12 行 <button>', '立即报名']);
  assert.equal(labelOf(PAGE, small), '按钮「立即报名」');
  const big = anchorFrom(PAGE, pointed(PAGE, '<article', { size: [201, 100] }));
  assert.equal(surely(big, PAGE), '第 8 行 <article>；点在从左 78%、从上 40% 处');
  const ring = anchorFrom(PAGE, pointed(PAGE, '<article', { spot: undefined }));
  assert.deepEqual(ring.view, { wide: 1200, of: [900, 400] });
  assert.doesNotMatch(said(ring, PAGE), /点在/);
});

test('空处：一模一样的几块、模板抄出来的几份，说是第几个', () => {
  const twice = '<body><div class="slot"><button>选</button></div><div class="slot"><button>选</button></div></body>';
  const second = anchorFrom(twice, { ...pointed(twice, '<div', { empty: true }), n: 3 });
  assert.deepEqual([told(second, twice).sure, said(second, twice)], ['likely', '点的是里面空着的一处，从左 78%、从上 40%；第 1 行 <div>']);
  const copied = anchorFrom(PAGE, blank('<section id', { copy: [0, 4], words: '报名' }));
  assert.equal(surely(copied, PAGE), '点的是里面空着的一处，从左 78%、从上 40%；它在画面上有 4 份，指的是第 1 份「报名」；第 12 行 <section>');
});

test('存下来再交回画面：同一处、同一点；标签对不上的不存', () => {
  const trail = [['ul', 0, 1], ['li', 2, 5]];
  for (const own of [{}, { spot: undefined }, { empty: true }, { drawn: true, trail, words: '第三行', near: [1, '甲 乙'] }, { copy: [1, 3], near: [0, ''] }]) {
    const at = pointed(PAGE, '<div id="app"', own);
    const { sure, at: back } = targetOf(PAGE, anchorFrom(PAGE, at));
    assert.equal(sure, 'exact');
    const { n, words, copy, near: row, spot, empty } = at;
    const seen = at.trail || copy ? { words, ...(at.trail ? { trail } : {}), ...(copy ? { copy } : {}), near: row } : {};
    assert.deepEqual(back, { n, ...seen, ...(spot ? { spot } : {}), ...(empty ? { empty } : {}) });
  }
  assert.equal(anchorFrom(PAGE, { ...pointed(PAGE, '<section'), tag: 'div' }), null);
  assert.equal(anchorFrom(PAGE, { ...pointed(PAGE, '<section'), n: 999 }), null);
});

test('脚本画的、模板抄出好几份的：说得出是哪一样、第几份；抄出来的仍跟着源码里那个元素走', () => {
  const drawn = anchorFrom(PAGE, pointed(PAGE, '<div id="app"', { trail: [['li', 0, 3]], words: '第一行', size: [90, 20] }));
  assert.equal(surely(drawn, PAGE), '是脚本画的「第一行」；装着它的 <div> 在第 14 行');
  assert.equal(labelOf(PAGE, drawn), '列表项「第一行」');
  const inside = anchorFrom(PAGE, pointed(PAGE, '<div id="app"', { trail: [['ul', 0, 1]], words: '第一行 第二行', empty: true }));
  assert.equal(surely(inside, PAGE), '是脚本画的「第一行 第二行」里空着的一处，从左 78%、从上 40%；装着它的 <div> 在第 14 行');
  assert.equal(labelOf(PAGE, inside), '「第一行 第二行」的空白处');
  const copied = anchorFrom(PAGE, pointed(PAGE, '<button>购买', { copy: [1, 3], words: '购买', near: [1, '团队版'], size: [60, 20] }));
  assert.equal(surely(copied, PAGE), '它在画面上有 3 份，指的是第 2 份「购买」；第 9 行 <button>');
  const step = (at, next) => htmlFormat.follow(at, { path: TEXT_PATH, before: { text: PAGE }, after: { text: next } });
  assert.deepEqual([step(drawn, `${PAGE} `).touched, step(drawn, `${PAGE} `).rough], [true, true], '脚本画的：哪里改了都算碰到');
  assert.equal(step(copied, PAGE.replace('小店', '大店')).touched, false);
});

test('没写 <body>、没写 <tbody>：不说成脚本画的；一个对得上的标签都没有时锚的是整份，不出错', () => {
  const body = [['body', 0, 1]];
  const loose = '<h1>店</h1>\n<p>一段</p>\n';
  const at = { ...pointed(loose, '<p', { empty: true }), n: -1, tag: 'html', trail: body, words: '店 一段', drawn: true };
  const place = anchorFrom(loose, at);
  assert.deepEqual(place, { whole: true, view: { wide: 1200, of: [900, 400], at: [0.78, 0.4], empty: true } });
  assert.deepEqual([surely(place, loose), told(place, loose).near], ['点的是里面空着的一处，从左 78%、从上 40%', { path: [] }]);
  assert.equal(labelOf(loose, place), '整页的空白处');
  assert.deepEqual(targetOf(loose, place), { sure: 'exact', at: { n: -1, trail: body, spot: [0.78, 0.4], empty: true } });
  assert.deepEqual(told(place, loose).docs, [TEXT_PATH]);
  const drawn = anchorFrom(loose, { ...at, trail: [...body, ['div', 0, 1]], words: '弹出来的' });
  assert.equal(surely(drawn, loose), '是脚本画的「弹出来的」里空着的一处，从左 78%、从上 40%');
  assert.deepEqual(targetOf(loose, drawn).at.trail, [...body, ['div', 0, 1]]);
  assert.deepEqual(told({ whole: true }, loose).path, [], '说整份的批注照旧');
  assert.deepEqual(targetOf(loose, { whole: true }), { sure: 'exact', at: null });
  const half = '<html><p>一</p></html>';
  const top = anchorFrom(half, { ...pointed(half, '<html', { empty: true }), trail: body });
  assert.deepEqual([top.element.tag, top.element.seen, labelOf(half, top)], ['html', undefined, '整页的空白处']);
  const table = '<table><tr><td>1</td></tr></table>';
  assert.equal(anchorFrom(table, pointed(table, '<table', { trail: [['tbody', 0, 1]] })).element.seen, undefined);
  assert.ok(anchorFrom('<table></table>', pointed('<table></table>', '<table', { trail: [['tbody', 0, 1]] })).element.seen);
});

test('跟着改动走：点在哪原样留着；整块删掉就是没了，不挪到长得一样的另一块上', () => {
  const two = PAGE.replace('<div class="tail">', '<section id="again"><h2>报名</h2><p>名额有限</p><button>立即报名</button></section>\n<div class="tail">');
  const place = anchorFrom(two, { ...pointed(two, '<section id="join"', { empty: true, beside: near }) });
  const added = two.replace('<h1>', '<p>新的</p>\n<h1>').replace('名额有限', '名额不多');
  const moved = followPlace(place, two, added);
  assert.equal(findAnchor(added, moved.location).sure, 'likely', '旁边还有一块和它原来一字不差的：靠 id 分得开，不说准');
  assert.deepEqual(moved.location.view, place.view);
  assert.deepEqual([told(moved.location, added).sure, said(moved.location, added)], ['likely', '点的是里面空着的一处，从左 78%、从上 40%；第 13 行 <section>']);
  const without = added.replace(/<section id="join">.*?<\/section>\n/, '');
  const gone = followPlace(moved.location, added, without);
  assert.notEqual(findAnchor(without, gone.location).sure, 'exact');
  const cut = PAGE.replace(/<section id="join">.*?<\/section>\n/, '');
  const alone = anchorFrom(PAGE, blank('<section id'));
  assert.equal(findAnchor(cut, alone).sure, 'gone');
  assert.equal(targetOf(cut, alone).at, null);
  assert.deepEqual([told(alone, cut).gone, said(alone, cut)], [true, '点的是里面空着的一处，从左 78%、从上 40%；原来是 <section>「报名名额有限立即报名」']);
  assert.equal(labelOf(cut, alone), '第 12 行 <section> 的空白处');
});

test('最坏的情形：几项都很长、都要转义，整个 location 仍不超过 4096 字；该舍的按次序舍，留下的一字不差', () => {
  const { next, pick } = random(20261225);
  const nasty = ['"', '\\', '\u0001', '\uD83D', '字', '<', 'é', ' a'];
  const long = (most) => { // 三成全是最占地方的那种字
    const worst = next() < 0.3;
    return Array.from({ length: Math.floor(next() * most) }, () => (worst ? '\u0001' : pick(nasty))).join('');
  };
  const text = `<div id='${long(500)}' ${Array.from({ length: 30 }, (_, i) => `data-${'a'.repeat(30)}${i}='x"\\${'\u0001'.repeat(90)}'`).join(' ')}><p title='${'"'.repeat(900)}'>${'\\"'.repeat(900)}</p>${`<p>${'\u0001"'.repeat(60)}</p>`.repeat(9)}</div>`;
  const { elements } = pageOf(text);
  const dropped = { beside: 0, near: 0, trail: 0 };
  let longest = 0;
  for (let round = 0; round < 1500; round += 1) {
    const one = pick(elements);
    const words = long(400);
    const drawn = next() < 0.7;
    const at = {
      n: one.n, tag: one.tag, words, drawn, rect, wide: 1e9 * next(), size: [1e12 * next(), 3.3333333], spot: [next() * 3 - 1, next()], empty: next() < 0.7 ? true : undefined,
      beside: { tag: long(90), words: long(400) }, ...(drawn ? { trail: Array.from({ length: Math.floor(next() * 40) }, () => [pick(['div', 'my-very-long-element-name-indeed', 'x']), 12345 * next(), 99999]) } : {}),
      copy: next() < 0.5 ? [3, 9] : undefined, near: next() < 0.8 ? [3, long(400)] : undefined,
    };
    const place = anchorFrom(text, at);
    longest = Math.max(longest, JSON.stringify(place).length);
    // 说不准的、猜过的、又删掉了，几笔都记上，还放得下。
    if (round % 50 === 0 && place.element) {
      const unsure = { ...place, ...anchorOf(text, one.n, { seen: place.element.seen, view: place.view, sure: 'guess' }) };
      unsure.element = { ...unsure.element, sure: 'likely', doubt: ['z'.repeat(12), 'z'.repeat(12)] };
      const { location: lost } = followPlace(unsure, text, '<title>都删了</title>');
      assert.equal(lost.element.gone.length, 5);
      longest = Math.max(longest, JSON.stringify(lost).length);
    }
    const { seen } = place.element;
    if (at.empty && !place.view.beside) dropped.beside += 1;
    if (seen) {
      assert.ok(words.startsWith(seen.words) && seen.words.length >= Math.min(119, words.length), '字存满，结尾的空格也在');
      if (at.near?.[1] && seen.near[1] === '') {
        dropped.near += 1;
        assert.equal(seen.near[0], 0);
        assert.equal(place.view.beside, undefined, '先舍旁边的');
      }
      if (at.trail?.length > 0 && seen.trail.length === 0) {
        dropped.trail += 1;
        assert.equal(targetOf(text, place).at, null, '没有路了就说找不到，不指着装着它的那一层');
      }
    }
    assert.ok(place.view.at.every((value) => value >= 0 && value <= 1));
    assert.equal(findAnchor(text, place).element?.n, one.n);
    const { location } = followPlace(place, text, `${text}<!-- 后面 -->`);
    assert.deepEqual([location.view, location.element.seen], [place.view, seen]);
    longest = Math.max(longest, JSON.stringify(location).length);
  }
  assert.ok(longest <= 4090 && longest > 3000, `最长 ${longest}`);
  assert.ok(Object.values(dropped).every((times) => times > 0), JSON.stringify(dropped));
  assert.deepEqual(anchorOf(text, 0).view, undefined);
});
