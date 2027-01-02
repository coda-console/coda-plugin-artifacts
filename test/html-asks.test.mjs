// 「请助手做」在网页上：三问（lib/html/useful.mjs）的每一支。说着的那几处用页面和批注造锚的同一套函数造。
import assert from 'node:assert/strict';
import test from 'node:test';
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
  assert.equal(useful('layout.more', PAGE, [at('li')]), true);
  assert.equal(useful('layout.more', PAGE, [at('li', 2)]), false); // 类不一样
  assert.equal(useful('layout.more', PAGE, [at('section')]), false);
  assert.equal(useful('layout.more', PAGE, [at('li'), at('li', 1)]), false);
  assert.equal(useful('layout.more', PAGE, [blank('li')]), false);
  assert.equal(useful('layout.more', PAGE, []), false);
});

test('用不用得上：字句要这一块里有字，说法要每一处都有字', () => {
  assert.equal(useful('text.trim', PAGE, [at('section')]), true);
  assert.equal(useful('text.plain', PAGE, [at('li', 2)]), false);
  assert.equal(useful('line.short', PAGE, [at('button')]), true);
  assert.equal(useful('line.plain', PAGE, [at('input')]), true);
  assert.equal(useful('line.pick', PAGE, [at('button', 1)]), false); // 只有图标的按钮
  assert.equal(useful('line.short', PAGE, [at('h2'), at('button', 1)]), false);
  assert.equal(useful('line.short', PAGE, [phrase('一页一页')]), true);
  assert.equal(useful('line.short', PAGE, [drawn('footer', 'button', '下一页')]), true);
});

test('用不用得上：换成深色看底色，点不动的要有链接按钮，别的一直用得上', () => {
  const dark = (head, body = '') => useful('color.dark', `<!doctype html><html><head><style>${head}</style></head><body ${body}><p>字</p></body></html>`, []);
  assert.equal(useful('color.dark', PAGE, []), true);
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
  assert.equal(useful('check.dead', PAGE, []), true);
  assert.equal(useful('check.dead', '<p>只有字</p>', []), false);
  assert.equal(useful('check.dead', '<div role="button">点我</div>', []), true);
  for (const id of ['see', 'dials', 'layout.fit', 'layout.pick', 'color.pick', 'check.typo', 'check.faint']) assert.equal(useful(id, '<p></p>', []), true, id);
});
