// 网页的现成算法（plugin/lib/proposal/kits/html.mjs）：认哪里是样式、每种写法怎么改、几组改动怎么合。
import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, checkWrites, defaultInputs } from '../plugin/lib/proposal/schema.mjs';

const kitOf = (text) => htmlKit({ docs: { 'text/body': { text } } });
/** 对这份页面做一件事之后的全文。 */
const done = (text, action) => {
  const writes = action(kitOf(text));
  if (writes.length === 0) return text;
  assert.equal(writes.length, 1);
  assert.deepEqual([writes[0].op, writes[0].path], ['update', 'text/body']);
  return writes[0].patch.text;
};
const style = (css) => `<style>${css}</style>`;
/** 只给样式，回答改完的样式。 */
const css = (source, action) => done(style(source), action).slice('<style>'.length, -'</style>'.length);
const nothing = (text, action) => assert.deepEqual(action(kitOf(text)), []);
const wider = (kit) => kit.scale(['padding'], 2);

// ---- 哪里算样式 ----

test('只改 <style> 和带引号的 style 属性；长得像的地方一个字节不动', () => {
  const same = [
    '<!-- <style>.a { padding: 1px }</style> <p style="padding:1px"> -->',
    '<script>const s = "<style>.a{padding:1px}</style>"; // <p style="padding:1px"></script>',
    '<script><!--\ndocument.write("<script>x</script><p style=\'padding:1px\'>");\n--></script>',
    '<template><style>.a { padding: 1px }</style><template></template><p style="padding:1px"></p></template>',
    '<textarea><p style="padding:1px"></textarea>',
    '<title><p style="padding:1px"></title>',
    '<noscript><p style="padding:1px"></noscript>',
    '<p data-style="padding:1px" title=\'x style="padding:1px"\'>style="padding:1px"</p>',
    '<p style=padding:1px></p>',
    '<style type="text/template">.a { padding: 1px }</style>',
    '<svg><style>.a > b { padding: 1px } /* &amp; */</style></svg>',
    '<svg><![CDATA[<p style="padding:1px">]]></svg>',
    '<p style="padding:1px; content:&hellip;"></p>',
  ].join('\n');
  const page = `${same}\n<STYLE>.a { PADDING: 1px }</STYLE><p STYLE='padding:1px' style="padding:1px"></p><svg><style>.b { padding: 1px }</style></svg>`;
  assert.equal(done(page, wider), `${same}\n<STYLE>.a { PADDING: 2px }</STYLE><p STYLE='padding:2px' style="padding:1px"></p><svg><style>.b { padding: 2px }</style></svg>`);
});

test('style 属性里认得的实体照样改，原样留着', () => {
  const page = '<p style="font-family: &quot;A B&quot;; padding: 1px; background: url(a?x=1&y=2)">';
  assert.equal(done(page, wider), page.replace('1px', '2px'));
});

test('写进 style 属性的字和原属性一样转义：属性不提前收尾', () => {
  const cases = [
    ['<p style="padding: var(--p, 4px /* &quot;备&quot; */)">x</p>', (kit) => kit.scale('padding', 2, { vars: 'use' }), '<p style="padding: calc(var(--p, 4px /* &quot;备&quot; */) * 2)">x</p>'],
    ['<p style="width:var(--p,&quot;&quot;)">x</p>', (kit) => kit.scale('width', 2, { vars: 'use' }), '<p style="width:calc(var(--p,&quot;&quot;) * 2)">x</p>'],
    ['<p style="width:var(--p,&#34;&amp;amp;&#34;)">x</p>', (kit) => kit.scale('width', 2, { vars: 'use' }), '<p style="width:calc(var(--p,&quot;&amp;amp;&quot;) * 2)">x</p>'],
    ["<p style='width:var(--p,&#39;a&#39;)'>x</p>", (kit) => kit.scale('width', 2, { vars: 'use' }), "<p style='width:calc(var(--p,&#39;a&#39;) * 2)'>x</p>"],
    ["<p style='color: rgb(200 20 20 /* it&#39;s */)'>x</p>", (kit) => kit.recolor('#0044ff'), "<p style='color: rgb(20 68 200/* it&#39;s */)'>x</p>"],
  ];
  for (const [page, action, out] of cases) {
    const full = `<style>:root{--p:8px}</style>${page}`;
    const got = done(full, action);
    assert.equal(got, `<style>:root{--p:8px}</style>${out}`);
    // 浏览器眼里还是只有一个 style 属性，后面的字一个不少。
    const last = pageOf(got).elements.at(-1);
    assert.deepEqual(last.attrs.map(([name]) => name), ['style'], got);
  }
});

test('不带引号的地址、字符串里的花括号和分号不打乱结构', () => {
  const source = '.a{background:url(data:image/png;base64,AB}{;8px);content:"} 8px; {";padding:8px}.b{ padding : 8px }';
  assert.equal(css(source, wider), '.a{background:url(data:image/png;base64,AB}{;8px);content:"} 8px; {";padding:16px}.b{ padding : 16px }');
});

test('换行、缩进、大小写、!important、注释原样留着', () => {
  const source = '\r\n.a {\r\n\tPadding /* a */ : /* b */ 8PX /* c */ ! important ;\r\n\tmargin: 1px/* 2px */4px\r\n}\r\n';
  assert.equal(css(source, (kit) => kit.scale(['padding', 'margin'], 2)), source.replace('8PX', '16PX').replace('1px/* 2px */4px', '2px/* 2px */8px'));
});

// ---- 默认取值 ----

test('没有要变的就回答空改动：原来怎么写的都不规整', () => {
  const page = style(':root { --c: #FFF; --g: .50em } .a { padding: 1.50rem; line-height: 1.50; color: RGB(1,2,3); margin: +0px }') + '<p>字</p>';
  nothing(page, (kit) => kit.scale(['padding', 'margin', 'gap', 'font-size'], 1));
  nothing(page, (kit) => kit.leading(1));
  nothing(page, (kit) => kit.recolor((color) => color, { grays: true }));
  nothing(page, (kit) => kit.recolor((color) => color.hex, { grays: true }));
  nothing(page, (kit) => kit.recolor(() => null));
  nothing(page, (kit) => kit.set(':root', '--c', '#ffffff'));
  nothing(page, (kit) => kit.set('.a', 'color', '#010203'));
  nothing(page, (kit) => kit.set('.a', 'padding', '1.5rem'));
  nothing(page, (kit) => kit.replace('字', '字'));
  nothing(page, (kit) => kit.merge());
  nothing(page, (kit) => kit.merge([], []));
});

// ---- 读 ----

test('vars() 和 rules() 回答名字、现值、在哪条规则里', () => {
  const page = `${style(':root { --g: 8px } @media (max-width: 600px) { :root { --g: 4px } } .a { padding: var(--g) !important; & .b { margin: var(--g) } }')}<p class="x" style="--h: 1px">`;
  const kit = kitOf(page);
  assert.deepEqual(kit.vars(), [
    { name: '--g', value: '8px', selector: ':root', uses: 2 },
    { name: '--g', value: '4px', selector: ':root', at: ['@media (max-width:600px)'], uses: 2 },
    { name: '--h', value: '1px', selector: null, element: '<p class="x" style="--h: 1px">', uses: 0 },
  ]);
  assert.deepEqual(kit.rules('.a'), [{ selector: '.a', declarations: [{ prop: 'padding', value: 'var(--g)', important: true }] }]);
  assert.deepEqual(kit.rules(['.a', '& .b']), [{ selector: ['.a', '& .b'], declarations: [{ prop: 'margin', value: 'var(--g)' }] }]);
  assert.equal(kit.rules().length, 5);
  assert.equal(kit.text(), page);
});

// ---- set ----

test('set 改赢着的那一处：后写的、!important 的、没分层的', () => {
  const to = (source) => css(source, (kit) => kit.set('.a', 'color', 'red'));
  assert.equal(to('.a{color:blue;color:green}'), '.a{color:blue;color:red}');
  assert.equal(to('.a{color:blue!important;color:green}'), '.a{color:red!important;color:green}');
  assert.equal(to('.a{color:blue}.a{color:green}'), '.a{color:blue}.a{color:red}');
  assert.equal(to('.a{color:blue}@layer x{.a{color:green}}'), '.a{color:red}@layer x{.a{color:green}}');
  assert.equal(to('@layer y, x; @layer x{.a{color:blue}} @layer y{.a{color:green}}'), '@layer y, x; @layer x{.a{color:red}} @layer y{.a{color:green}}');
  assert.equal(to('@layer y, x; @layer x{.a{color:blue !important}} @layer y{.a{color:green !important}}'), '@layer y, x; @layer x{.a{color:blue !important}} @layer y{.a{color:red !important}}');
});

test('set 没有这条声明就在规则末尾同一行补一条', () => {
  const to = (source) => css(source, (kit) => kit.set('.a', 'gap', '4px'));
  assert.equal(to('.a{color:red}'), '.a{color:red; gap: 4px}');
  assert.equal(to('.a{color:red;}'), '.a{color:red; gap: 4px;}');
  assert.equal(to('.a {\n  color: red\n}'), '.a {\n  color: red; gap: 4px\n}');
  assert.equal(to('.a {\r\n  color: red /* x */\r\n}'), '.a {\r\n  color: red; gap: 4px /* x */\r\n}');
  assert.equal(to('.a{}'), '.a{ gap: 4px;}');
  assert.equal(to('.a{color:red;&:hover{color:blue}}'), '.a{color:red; gap: 4px;&:hover{color:blue}}');
  assert.equal(to('.a{color:red'), '.a{color:red; gap: 4px');
  assert.throws(() => to('.a{color:rgb(0,0,0'), /没写完整/);
});

test('set 的属性后面还有盖住它的简写时，在后面补一条', () => {
  assert.equal(css('.a{padding-left:2px;padding:8px}', (kit) => kit.set('.a', 'padding-left', '4px')), '.a{padding-left:2px;padding:8px; padding-left: 4px}');
  assert.equal(css('.a{padding:8px !important}', (kit) => kit.set('.a', 'padding-left', '4px')), '.a{padding:8px !important; padding-left: 4px !important}');
});

test('set 认嵌套和 @ 条件，名字对不上时说清楚', () => {
  const source = '.a { & .b { color: red } }\n@media print { .c { color: red } }\n.d > .e, .f { color: red }';
  assert.equal(css(source, (kit) => kit.set(['.a', '& .b'], 'color', 'blue')), source.replace('& .b { color: red', '& .b { color: blue'));
  assert.equal(css(source, (kit) => kit.set('.c', 'color', 'blue', { at: '@media print' })), source.replace('.c { color: red', '.c { color: blue'));
  assert.equal(css(source, (kit) => kit.set('.d>.e,.f', 'color', 'blue')), source.replace('.f { color: red', '.f { color: blue'));
  const kit = kitOf(style(source));
  assert.throws(() => kit.set('.c', 'color', 'blue'), /只写在 @media print 里/);
  assert.throws(() => kit.set('.f', 'color', 'blue'), /只出现在「\.d > \.e, \.f」里/);
  assert.throws(() => kit.set('.z', 'color', 'blue'), /没有「\.z」这条规则（现有：.*& \.b.*create: true/);
  assert.throws(() => kit.set('.a', 'color', 'blue', { force: true }), /不认识的选项/);
});

test('set 带 create 才添规则，添在最后一个能接着写的 <style> 末尾', () => {
  const page = '<style>.a{}</style>\n<style>\n  .b { color: red }\n</style>\n<style media="print">.p{}</style><p>';
  assert.equal(done(page, (kit) => kit.set('.z', 'gap', '4px', { create: true })), page.replace('color: red }', 'color: red } .z { gap: 4px; }'));
  assert.equal(done(page, (kit) => kit.merge(kit.set('.z', 'gap', '4px', { create: true }), kit.set('.z', 'color', 'red', { create: true }))), page.replace('color: red }', 'color: red } .z { color: red; gap: 4px; }'));
  assert.equal(done(page, (kit) => kit.set('.z', 'gap', '4px', { create: true, at: '@media (min-width: 1px)' })), page.replace('color: red }', 'color: red } @media (min-width:1px) { .z { gap: 4px; } }'));
  assert.equal(css('', (kit) => kit.set('.z', 'gap', 4, { create: true })), ' .z { gap: 4; }');
  assert.throws(() => kitOf('<p style="a:b">').set('.z', 'gap', '4px', { create: true }), /没有能接着写的 <style>/);
  assert.throws(() => kitOf(style('.a{} /* 没合上')).set('.z', 'gap', '4px', { create: true }), /没有能接着写的/);
  assert.throws(() => kitOf(style('.a{} .b')).set('.z', 'gap', '4px', { create: true }), /没有能接着写的/);
  for (const bad of ['.z{', 'a;b', '@media x', 'a<b', '.z /*', ['.a', '.b']]) assert.throws(() => kitOf(page).set(bad, 'gap', '4px', { create: true }), /添不了|选择器/);
});

test('set 的值带不出这条声明', () => {
  const kit = kitOf(style('.a{color:red}'));
  for (const bad of ['red}', 'red; x: y', 'a{b}', 'red !important', '1px)', '(1px', '"x', 'x/*', '</style>', 'a<b', 'a&b', 'a\nb', 'x\\', 'url(x', '', '  ']) {
    assert.throws(() => kit.set('.a', 'content', bad), /值/, JSON.stringify(bad));
  }
  assert.throws(() => kit.set('.a', 'a:b', '1'), /属性名/);
  for (const good of ['"} ; {"', 'url(data:x;base64,AA==)', 'calc((1px + 2px) * 3)', '[a] 1fr', 'a\\;']) assert.doesNotThrow(() => kit.set('.a', 'content', good), good);
  assert.equal(css('.a{z-index:1;width:0}', (one) => one.merge(one.set('.a', 'z-index', 3), one.set('.a', 'width', `${0.1 + 0.2}px`))), '.a{z-index:3;width:0.3px}');
});

test('set 换掉的值里夹着的注释接在后面', () => {
  assert.equal(css('.a{margin:1px /* 左 */ 2px}', (kit) => kit.set('.a', 'margin', '0')), '.a{margin:0 /* 左 */}');
});

// ---- scale ----

test('scale 只乘带长度单位的数', () => {
  const to = (value, factor = 2) => css(`.a{padding:${value}}`, (kit) => kit.scale('padding', factor)).slice('.a{padding:'.length, -1);
  assert.equal(to('8px 12px 0 auto'), '16px 24px 0 auto');
  assert.equal(to('-4px .5em 50% 3 2fr 10deg'), '-8px 1em 50% 3 2fr 10deg');
  assert.equal(to('calc(100% - 32px * 2)'), 'calc(100% - 64px * 2)');
  assert.equal(to('clamp(1rem, 2vw, 3rem)'), 'clamp(2rem, 4vw, 6rem)');
  assert.equal(to('max(1px, env(safe-area-inset-top, 2px))'), 'max(2px, env(safe-area-inset-top, 4px))');
  assert.equal(to('.5rem', 1.5), '.75rem');
  assert.equal(to('1px', 1 / 3), '0.333px');
  assert.equal(to('0.001em', 1.5), '0.0015em');
  assert.equal(to('0px 0.0em'), '0px 0.0em');
});

test('scale 认长属性：padding-left、row-gap、四个角；圆角里「满」的不缩', () => {
  const source = '.a{padding-left:2px;row-gap:2px;column-gap:2px;border-top-left-radius:2px;border-radius:9999px 4px 50%;max-width:2px;width:999px}';
  assert.equal(css(source, (kit) => kit.scale(['padding', 'gap', 'border-radius', 'width'], 2)),
    '.a{padding-left:4px;row-gap:4px;column-gap:4px;border-top-left-radius:4px;border-radius:9999px 8px 50%;max-width:2px;width:1998px}');
});

test('scale(font-size) 连 font 简写里的字号一起，不动字重和行距', () => {
  const source = '.a{font:italic 600 14px/1.5 system-ui}.b{font:bold 1rem "A 2px"}.c{font:inherit}.d{font-size:12px}';
  assert.equal(css(source, (kit) => kit.scale(['font-size'], 2)), '.a{font:italic 600 28px/1.5 system-ui}.b{font:bold 2rem "A 2px"}.c{font:inherit}.d{font-size:24px}');
  const named = ':root{--w:600;--fs:14px}.a{font:var(--w) var(--fs) serif}';
  assert.equal(css(named, (kit) => kit.scale(['font-size'], 2)), named.replace('14px', '28px'));
});

test('scale 默认各处都缩，{ at }、{ in } 收窄；@font-face 不动，@keyframes 算', () => {
  const source = '@font-face{size:1px;padding:1px}.a{padding:1px}@media print{.a{padding:1px}}.b{padding:1px}@keyframes k{from{padding:1px}}';
  assert.equal(css(source, (kit) => kit.scale('padding', 2)), '@font-face{size:1px;padding:1px}.a{padding:2px}@media print{.a{padding:2px}}.b{padding:2px}@keyframes k{from{padding:2px}}');
  assert.equal(css(source, (kit) => kit.scale('padding', 2, '.a')), source.replace('.a{padding:1px}@media print{.a{padding:1px}}', '.a{padding:2px}@media print{.a{padding:2px}}'));
  assert.equal(css(source, (kit) => kit.scale('padding', 2, { in: ['.a', '.b'], at: '@media print' })), source.replace('print{.a{padding:1px', 'print{.a{padding:2px'));
  const page = `${style('.a{padding:1px}')}<p class="a" style="padding:1px">`;
  assert.equal(done(page, (kit) => kit.scale('padding', 2, '.a')), page.replace('.a{padding:1px}', '.a{padding:2px}'));
  assert.throws(() => kitOf(page).scale('padding', 2, '.z'), /没有「\.z」/);
  assert.throws(() => kitOf(page).scale('padding', 2, { at: '@media print' }), /没有 @media print/);
  assert.throws(() => kitOf(page).scale('padding', -1), /倍数/);
});

// ---- 变量 ----

test('碰到 var()：默认改变量定义处，各处定义一起改、只改一次', () => {
  const source = ':root{--g:8px}@media (prefers-color-scheme:dark){:root{--g:6px}}.a{padding:var(--g)}.b{margin:var(--g, 3px)}';
  assert.equal(css(source, (kit) => kit.scale(['padding', 'margin'], 2)), source.replace('6px', '12px').replace('8px', '16px'));
});

test('变量套变量不会缩两遍；没有定义的缩回退值；颜色变量放过', () => {
  const source = ':root{--u:2px;--g:calc(var(--u) * 2 + 1px);--c:#333;--n:2}.a{padding:var(--g) var(--u);margin:var(--no, 3px)}.b{border:1px solid var(--c);padding:calc(var(--u) * var(--n))}';
  assert.equal(css(source, (kit) => kit.scale(['padding', 'margin', 'border'], 2)),
    source.replace('--u:2px', '--u:4px').replace('+ 1px', '+ 2px').replace('3px', '6px').replace('border:1px', 'border:2px'));
});

test('vars: "use" 只在用的那一处套 calc；几个值的变量改不了用处', () => {
  const source = ':root{--g:8px;--two:4px 8px;--c:red}.a{padding:var(--g) 2px;border:1px solid var(--c)}.b{margin:var(--two)}';
  assert.equal(css(source, (kit) => kit.scale(['padding', 'border'], 1.5, { vars: 'use' })), source.replace('var(--g) 2px', 'calc(var(--g) * 1.5) 3px').replace('border:1px', 'border:1.5px'));
  assert.throws(() => kitOf(style(source)).scale('margin', 2, { vars: 'use' }), /--two 不是单个的量/);
  assert.throws(() => kitOf(style(source)).scale('margin', 2, { vars: 'x' }), /define 或 use/);
  assert.equal(css(source, (kit) => kit.scale('margin', 2, { vars: 'define' })), source.replace('--two:4px 8px', '--two:8px 16px'));
});

test('给了范围：只改范围里的定义；定义在范围外就改用处', () => {
  const source = ':root{--g:8px}.a{padding:var(--g)}.b{--g:2px;padding:var(--g)}.c{padding:var(--g)}';
  assert.equal(css(source, (kit) => kit.scale('padding', 2, '.a')), source.replace('.a{padding:var(--g)}', '.a{padding:calc(var(--g) * 2)}'));
  assert.equal(css(source, (kit) => kit.scale('padding', 2, '.b')), source.replace('--g:2px', '--g:4px'));
  assert.equal(css(source, (kit) => kit.scale('padding', 2, { in: '.a', vars: 'define' })), source.replace('--g:8px', '--g:16px').replace('--g:2px', '--g:4px'));
});

// ---- leading ----

test('leading：无单位和百分比只动超出 1 倍的部分', () => {
  const source = '.a{line-height:1.5}.b{line-height:150%}.c{line-height:24px}.d{line-height:1}.e{line-height:.9}.f{line-height:normal}.g{font:14px/1.6 serif}.h{line-height:calc(1.2 * 1)}';
  assert.equal(css(source, (kit) => kit.leading(1.2)), '.a{line-height:1.6}.b{line-height:160%}.c{line-height:28.8px}.d{line-height:1}.e{line-height:.9}.f{line-height:normal}.g{font:14px/1.72 serif}.h{line-height:calc(1.2 * 1)}');
  assert.equal(css(':root{--lh:1.5}.a{line-height:var(--lh)}', (kit) => kit.leading(2)), ':root{--lh:2}.a{line-height:var(--lh)}');
  assert.equal(css(':root{--lh:1.5}.a{line-height:var(--lh)}', (kit) => kit.leading(2, '.a')), ':root{--lh:1.5}.a{line-height:calc(1 + (var(--lh) - 1) * 2)}');
});

// ---- recolor ----

const PAINT = '#2468ac';
const paint = (source, options) => css(source, (kit) => kit.recolor(() => PAINT, options));

test('recolor 认各种写法，按原写法写回', () => {
  assert.equal(paint('.a{color:#E33}'), '.a{color:#2468AC}');
  assert.equal(paint('.a{color:#e33c;background:#ee333380}'), '.a{color:#2468accc;background:#2468ac80}');
  assert.equal(paint('.a{color:rgb(230,60,60);outline-color:rgba(230, 60, 60, .5)}'), '.a{color:rgb(36, 104, 172);outline-color:rgba(36, 104, 172, .5)}');
  assert.equal(paint('.a{color:rgb(230 60 60 / 50%)}'), '.a{color:rgb(36 104 172 / 50%)}');
  assert.equal(paint('.a{color:hsl(0, 80%, 50%);fill:hsl(0.5turn 80% 50%)}'), '.a{color:hsl(210, 65.4%, 40.8%);fill:hsl(0.583turn 65.4% 40.8%)}');
  assert.equal(paint('.a{color:Tomato;border:1px solid red}'), '.a{color:#2468ac;border:1px solid #2468ac}');
});

test('recolor 认渐变、light-dark、color-mix 里的颜色和变量里的颜色', () => {
  assert.equal(paint(':root{--a:#e33;--b:red;--s:0 1px 3px rgb(230,60,60)}'), ':root{--a:#2468ac;--b:#2468ac;--s:0 1px 3px rgb(36, 104, 172)}');
  assert.equal(paint('.a{background:linear-gradient(90deg, red, #e33 50%, transparent);color:light-dark(red, #e33)}'),
    '.a{background:linear-gradient(90deg, #2468ac, #2468ac 50%, transparent);color:light-dark(#2468ac, #2468ac)}');
  assert.equal(paint('.a{color:color-mix(in srgb, red 20%, var(--x, #e33))}'), '.a{color:color-mix(in srgb, #2468ac 20%, var(--x, #2468ac))}');
});

test('recolor 不动不是颜色的同名字样、灰、透明、currentColor、认不出的', () => {
  const source = '.a{font-family:Tan, serif;animation-name:red;content:"#e33 red";background:url(#e33) url("red.png");--f:"x", tan;--l:red, serif}'
    + '.b{color:currentColor;border-color:transparent;fill:#fff;stroke:#111;caret-color:gray;outline-color:rgba(230,60,60,0)}'
    + '.c{color:oklch(60% 0.2 30);background:rgb(var(--r), 0, 0);width:100px}';
  assert.equal(paint(source), source);
  assert.equal(paint('.a{color:#fff}', { grays: true }), '.a{color:#2468ac}');
});

test('换色函数拿到现在的颜色，回答 { h, s, l } 或不动', () => {
  const seen = [];
  const out = css('.a{color:#ff0000;background:rgba(0,255,0,.5)}', (kit) => kit.recolor((color) => {
    seen.push([color.hex, Math.round(color.h), color.a, color.prop]);
    return color.prop === 'color' ? { h: color.h + 240, s: color.s, l: color.l } : null;
  }));
  assert.equal(out, '.a{color:#0000ff;background:rgba(0,255,0,.5)}');
  assert.deepEqual(seen, [['#ff0000', 0, 1, 'color'], ['#00ff0080', 120, 0.5, 'background']]);
  assert.throws(() => kitOf(style('.a{color:red}')).recolor(() => 'nope'), /换色函数回答的颜色/);
});

test('recolor 目标色：换色相；给了 from 只换同一色系，和 from 一样的换成它本身', () => {
  const source = ':root{--a:#3b6cf6;--light:#dbe4fe;--red:#e33;--ink:#111;--soft:rgba(59,108,246,.2)}';
  assert.equal(css(source, (kit) => kit.recolor('#1f9d6b', { from: '#3b6cf6' })), ':root{--a:#1f9d6b;--light:#dbfef0;--red:#e33;--ink:#111;--soft:rgba(31, 157, 107, .2)}');
  const all = css(source, (kit) => kit.recolor('#1f9d6b'));
  assert.ok(!all.includes('#e33') && !all.includes('#3b6cf6') && all.includes('--ink:#111'));
  assert.throws(() => kitOf(style(source)).recolor('x'), /目标色/);
});

test('recolor 给了范围不顺着变量走，vars: "define" 才改定义', () => {
  const source = ':root{--a:#e33}.a{color:var(--a);background:#e33}.b{color:#e33}';
  assert.equal(css(source, (kit) => kit.recolor(() => PAINT, { in: '.a' })), source.replace('background:#e33', 'background:#2468ac'));
  assert.equal(css(source, (kit) => kit.recolor(() => PAINT, { in: '.a', vars: 'define' })), source.replace('background:#e33', 'background:#2468ac').replace('--a:#e33', '--a:#2468ac'));
});

// ---- 对比度 ----

test('contrast 配得出对才回答', () => {
  const kit = kitOf(style(':root{--bg:#000;--w:#fff}.a{color:var(--w);background:var(--bg)}.b{color:#fff}.c{color:#fff;background:url(x.png) #000}.d{color:#fff;background:linear-gradient(red,blue)}'
    + '.e{color:#fff;background-color:rgba(0,0,0,.5)}.f{color:#fff;background:var(--x)}.theme{--bg2:#000}:root{--bg2:#111}.g{color:#fff;background:var(--bg2)}.h{color:#fff;background:var(--no, #000)}'));
  assert.equal(Math.round(kit.contrast('.a')), 21);
  assert.equal(Math.round(kit.contrast('.h')), 21);
  for (const one of ['.b', '.c', '.d', '.e', '.f', '.g', '.zzz']) assert.equal(kit.contrast(one), null, one);
  assert.equal(Math.round(kit.contrast('#000', 'white') * 10) / 10, 21);
  assert.equal(kit.contrast('#000', 'rgba(0,0,0,.1)'), null);
});

test('readable 和 legible 把字色挪到够 4.5，本来够的不动', () => {
  const kit = kitOf(style(''));
  assert.equal(kit.readable('#000', '#fff'), '#000');
  assert.equal(kit.readable('#fff', 'url(x)'), null);
  for (const bg of ['#ffffff', '#000000', '#777777', '#3b6cf6', '#ffcc00']) {
    for (const fg of ['#ffffff', '#888888', '#3b6cf6', '#000000']) assert.ok(kit.contrast(kit.readable(fg, bg), bg) >= 4.5, `${fg} / ${bg}`);
  }
  const source = '.a{color:#fff;background:#ffcc00}.b{color:#000;background:#fff}.c{color:#999}';
  const fixed = css(source, (one) => one.merge(one.legible('.a'), one.legible('.b'), one.legible('.c')));
  assert.notEqual(fixed, source);
  assert.ok(kitOf(style(fixed)).contrast('.a') >= 4.5);
  assert.equal(fixed.slice(fixed.indexOf('.b')), source.slice(source.indexOf('.b')));
});

test('先换色再压对比度：after 上的 legible 带着前面的改动', () => {
  const source = ':root{--a:#1d4ed8}.btn{color:#fff;background:var(--a)}';
  const out = css(source, (kit) => kit.after(kit.set(':root', '--a', '#fde047')).legible('.btn'));
  assert.ok(out.includes('--a:#fde047') && !out.includes('color:#fff;'));
  assert.ok(kitOf(style(out)).contrast('.btn') >= 4.5);
  // 前面改过、这一步没什么可改时，前面的不能丢。
  assert.equal(css(source, (kit) => kit.after(kit.set(':root', '--a', '#000')).legible('.btn')), source.replace('#1d4ed8', '#000'));
});

// ---- 正文的字 ----

test('replace 只换标签之间看得见的字', () => {
  const page = '<style>.a::after{content:"发布"}</style><title>发布</title><script>"发布"</script><!--发布--><template>发布</template><p title="发布">今天发布&amp;上线</p>';
  assert.equal(done(page, (kit) => kit.replace('发布', '发版')), page.replace('今天发布', '今天发版'));
  assert.equal(done(page, (kit) => kit.replace('发布&上线', 'a < b & c')), page.replace('发布&amp;上线', 'a &lt; b &amp; c'));
  assert.equal(done(page, (kit) => kit.replace('&amp;上', '和上')), page.replace('&amp;上', '和上'));
  assert.throws(() => kitOf(page).replace('amp', 'x'), /找不到/);
  assert.throws(() => kitOf('<p>发布</p><p>发布</p>').replace('发布', 'x'), /出现 2 次/);
  assert.throws(() => kitOf('<p>发<b>布</b></p>').replace('发布', 'x'), /找不到/);
});

test('replace 认 CRLF；wording 成组换，现在是哪种认哪种', () => {
  assert.equal(done('<p>甲\r\n乙</p>', (kit) => kit.replace('甲\n乙', '丙\n丁')), '<p>丙\r\n丁</p>');
  const page = '<h1>离线模式下周发</h1><p>风险不大。</p>';
  const sets = [{ 官方: '离线模式下周发布', 口语: '离线模式下周发' }, { 官方: '风险可控。', 口语: '风险不大。' }];
  assert.equal(done(page, (kit) => kit.wording(sets, '官方')), '<h1>离线模式下周发布</h1><p>风险可控。</p>');
  nothing(page, (kit) => kit.wording(sets, '口语'));
  assert.throws(() => kitOf(page).wording({ a: '没有这句', b: '也没有' }, 'a'), /找不到/);
  nothing(page, (kit) => kit.wording({ a: '没有这句', b: '也没有' }, 'a', { skip: true }));
  assert.throws(() => kitOf(page).wording(sets, '别的'), /没有 "别的" 这一种/);
});

// ---- 组合 ----

test('不相交的改动合得起来；一样的只算一次', () => {
  const source = ':root{--c:#e33}.a{border:1px solid red;padding:4px}';
  const out = css(source, (kit) => kit.merge(kit.scale(['border', 'padding'], 2), kit.recolor(() => PAINT), kit.scale('padding', 2), kit.set('.a', 'gap', '1px'), kit.set('.a', 'gap', '1px')));
  assert.equal(out, ':root{--c:#2468ac}.a{border:2px solid #2468ac;padding:8px; gap: 1px}');
});

test('碰到同一处而没有确定答案的报错', () => {
  const kit = kitOf(style(':root{--g:8px}.a{padding:var(--g);margin:var(--g);color:red}.b{padding-left:2px}'));
  assert.throws(() => kit.merge(kit.scale('padding', 2), kit.scale('margin', 3)), /压在一起/);
  assert.throws(() => kit.merge(kit.set(':root', '--g', '2px'), kit.scale('padding', 2)), /压在一起/);
  assert.throws(() => kit.merge(kit.set('.a', 'color', 'blue'), kit.recolor(() => PAINT)), /压在一起/);
  assert.throws(() => kit.merge(kit.set('.a', 'gap', '1px'), kit.set('.a', 'gap', '2px')), /值不一样/);
  assert.throws(() => kit.merge(kit.scale('padding-left', 2), kit.set('.b', 'padding', '1px')), /盖住/);
  assert.throws(() => kit.merge(kit.set('.a', 'border-top', '0'), kit.set('.a', 'border-color', 'red')), /谁盖谁/);
  assert.throws(() => kitOf('<p>甲乙丙</p>').merge(kitOf('<p>甲乙丙</p>').replace('甲', 'x')), /kit 回答的改动/);
  const text = kitOf('<p>甲乙丙</p>');
  assert.throws(() => text.merge(text.replace('甲乙', 'x'), text.replace('乙丙', 'y')), /压在一起/);
});

test('补的几条声明和 merge 的参数顺序无关，简写在前', () => {
  const both = (order) => css('.a{color:red}', (kit) => kit.merge(...order.map(([prop, value]) => kit.set('.a', prop, value))));
  const list = [['padding-left', '1px'], ['padding', '2px'], ['font', '1px serif'], ['line-height', '2']];
  assert.equal(both(list), both([...list].reverse()));
  assert.equal(both(list), '.a{color:red; font: 1px serif; padding: 2px; line-height: 2; padding-left: 1px}');
});

test('after 接着改：新加的声明和新的值都看得见', () => {
  const source = ':root{--x:1px}.a{color:red}';
  const out = css(source, (kit) => {
    const first = kit.set('.a', 'padding', '4px');
    const next = kit.after(first);
    assert.deepEqual(next.rules('.a')[0].declarations.map((one) => one.prop), ['color', 'padding']);
    return next.after(next.scale('padding', 2)).set('.a', 'padding', '10px');
  });
  assert.equal(out, ':root{--x:1px}.a{color:red; padding: 10px}');
  const kit = kitOf(style(source));
  const one = kit.set('.a', 'color', 'blue');
  assert.throws(() => kit.merge(one, kit.after(kit.set(':root', '--x', '2px')).scale('--x', 3)), /同一份页面/);
  assert.deepEqual(kit.merge(one, kit.after(one).scale('--x', 2)), kit.after(one).scale('--x', 2));
  // 改回原样就是空改动。
  assert.deepEqual(kit.after(one).set('.a', 'color', 'red'), []);
});

test('ladder 按轻重用掉几步；settle 把直接拼在一起的几组按处合并', () => {
  const source = '.a{padding:1px;margin:1px}';
  assert.equal(css(source, (kit) => kit.ladder([kit.scale('padding', 2), kit.scale('margin', 2)], 0.5)), '.a{padding:2px;margin:1px}');
  nothing(style(source), (kit) => kit.ladder([kit.scale('padding', 2)], 0));
  assert.equal(css(source, (kit) => kit.settle([...kit.scale('padding', 2), ...kit.scale('margin', 2)])), '.a{padding:2px;margin:2px}');
  assert.equal(kitOf('').clamp(9, 0, 1), 1);
});

// ---- 隔离运行 ----

test('在隔离运行里跑：默认取值零改动，改动过得了核对，直接拼的两组不互相盖', async (t) => {
  const page = `${style(':root{--g:8px;--a:#3b6cf6}.card{padding:var(--g);color:#fff;background:var(--a);line-height:1.5}')}<p style="margin:4px">字</p>`;
  const proposal = checkProposal({
    title: 't',
    controls: [{ id: 'air', kind: 'slider', label: '疏密', min: 0.5, max: 2, step: 0.1, value: 1 }],
    compute: 'function (inputs, artifact, kit) { return [...kit.scale(["padding"], inputs.air), ...kit.scale(["margin"], inputs.air), ...kit.leading(inputs.air)]; }',
  });
  const runner = createRunner({ spawn: nodeSpawn, kit: htmlKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal, artifact: { docs: { 'text/body': { text: page } } } });
  assert.deepEqual((await runner.run(defaultInputs(proposal))).writes, []);
  const result = await runner.run({ air: 2 });
  assert.equal(result.ok, true, result.message);
  const [write] = checkWrites(result.writes);
  assert.ok(write.patch.text.includes('--g:16px') && write.patch.text.includes('margin:8px') && write.patch.text.includes('line-height:2'));
});

// ---- 量现状 ----

test('value() 和 number()：现在生效的值，var() 解开；认不出的回答 null', () => {
  const kit = kitOf(style([
    ':root { --accent: #3b6cf6; --gap: 12px; --loop: var(--loop) }',
    '.a { padding: var(--gap) 4px; margin: 8px; margin: 16px /* 后写的赢 */; color: var(--missing, red) }',
    '.b { font: 600 15px/1.4 system-ui; width: 50%; height: 2rem; top: var(--loop); order: 3 }',
    '@media (max-width: 600px) { .a { padding: 2px } }',
  ].join('\n')) + '<p style="gap: 7px">');
  assert.equal(kit.value(':root', '--accent'), '#3b6cf6');
  assert.equal(kit.value('.a', 'padding'), '12px 4px');
  assert.equal(kit.number('.a', 'padding'), 12);
  assert.equal(kit.number('.a', 'margin'), 16);
  assert.equal(kit.value('.a', 'color'), 'red');
  assert.equal(kit.number('.a', 'padding', { at: '@media (max-width: 600px)' }), 2);
  assert.equal(kit.number('.b', 'font-size'), 15);
  assert.equal(kit.number('.b', 'line-height'), 1.4);
  assert.equal(kit.number('.b', 'order'), 3);
  // 不是像素或无单位的数、绕圈的变量、没有这条、没有这条规则。
  for (const [selector, prop] of [['.b', 'width'], ['.b', 'height'], ['.b', 'top'], ['.b', 'left'], ['.c', 'margin']]) assert.equal(kit.number(selector, prop), null, `${selector} ${prop}`);
  assert.equal(kit.value('.b', 'top'), null);
});
