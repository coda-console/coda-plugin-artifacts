// 列表里网页叫什么（plugin/lib/html/title-head.mjs）：只看开头，答案和整份解析的 title.mjs 一样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { titleOfHead } from '../plugin/lib/html/title-head.mjs';
import { titleOfPage } from '../plugin/lib/html/title.mjs';

const same = (text, want) => {
  assert.equal(titleOfHead(text) ?? '', want, text);
  assert.equal(titleOfPage(text), want, text);
};

test('先 <title>，没有就第一个大标题；不在网页上的不算', () => {
  same('<!doctype html><title>报价页</title><h1>大标题</h1>', '报价页');
  same('<h1 class="a > b">第一个 <em>大</em>标题</h1><h1>第二个</h1>', '第一个 大标题');
  same('<title>  </title><h1></h1><h1>有字的</h1>', '有字的');
  same('<!-- <title>注释里的</title> --><script>const a = "<title>脚本里的</title>";</script><style>/* <h1>样式</h1> */</style><title>真的</title>', '真的');
  same('<body><svg><title>图标</title></svg><template><h1>模板</h1></template><h1>正文</h1>', '正文');
  same('<title>a &amp; b &#x4e2d;&#25991; &mdash; c</title>', 'a & b 中文 — c');
  same('<header>头</header><h1>不是 header</h1>', '不是 header');
  same('<p>没有标题</p>', '');
  same(`<title>${'长'.repeat(200)}</title>`, `${'长'.repeat(79)}…`);
});

test('断在半截的开头：没写完的标题不算，断在注释、脚本里的跳到末尾', () => {
  for (const text of ['<title>写到一', '<!-- <title>注释</title>', '<script>x("<title>假的</title>")', '<title', '']) assert.equal(titleOfHead(text), null, text);
  assert.equal(titleOfHead('<title>有</title><script>没写完'), '有');
});

test('标题里的看不见的字、换行收拾成一行；怪写法不会卡住', () => {
  assert.equal(titleOfHead('<title>a\u202e\nb&#0;</title>'), 'a b�');
  // 没写完的标签、没闭合的注释一长串：一份几毫秒，列几百份也不拖。取三次里最快的，机器忙的时候别冤枉它。
  const quickest = (text) => Math.min(...[0, 1, 2].map(() => { const from = performance.now(); titleOfHead(text); return performance.now() - from; }));
  for (const piece of ['<h1 ', '<h1>', '<h1>&a', '<!--', '<!-->', '<script ', '<script>', '<h1 "', '<h1 a="', '<svg>', '<title>', '<title ', '</', '<a ', '<']) {
    const took = quickest(piece.repeat(Math.ceil(16_384 / piece.length)));
    assert.ok(took < 15, `${piece} ${took}`);
  }
});

test('写得怪的，和整份解析说的一样：属性里的标签不算，引号只在等号后面才算，注释的几种结尾', () => {
  same('<p title="<title>假的</title>">字</p><title>真的</title>', '真的');
  same(`<p it's>字</p><h1 it's>大标题</h1>`, '大标题');
  same('<!--><title>真的</title>', '真的');
  same('<!-- 一句 --!><h1>真的</h1>', '真的');
  same('<h1>三 < 五 <!-- 不算 -->和<!x> 六</h1>', '三 < 五 和 六');
  same('<textarea><title>假的</title></textarea><h1>正文</h1>', '正文');
});
