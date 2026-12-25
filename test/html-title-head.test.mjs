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
  const began = performance.now();
  for (const text of ['<h1 '.repeat(4000), '<h1>'.repeat(4000), '<!--'.repeat(4000), '<script '.repeat(2000), '<h1 "'.repeat(3000), '<svg>'.repeat(3000)]) titleOfHead(text);
  assert.ok(performance.now() - began < 1500, `${performance.now() - began}`);
});
