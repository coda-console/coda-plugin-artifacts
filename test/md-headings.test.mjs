// 标题在第几行、叫什么，只有一份规则（vendor 的 editor-kit/src/paper/headings.ts）：白板上的文档卡从哪一行起，和整篇打开停在哪一行，对每种写法都要一样。
// 表里的行号是照写法数出来的，不是问那个函数问来的。画出来的标题和它对不对得上，在浏览器里比（scripts/harness-markdown.mjs 的 headings-drawn）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { headingsOf } from '../plugin/lib/oa/md-headings.mjs';
import { lines } from '../plugin/lib/text/diff.mjs';
import { editorSource } from './support/editor.mjs';
import { HEADING_WAYS, pieced } from './support/heading-ways.mjs';
import { random } from './support/random.mjs';

const { lineOfPlace } = await editorSource({
  'editor-kit/src/paper/index': 'export const DRAWERS = {}, drawPaper = () => { throw new Error("找标题不用把整篇画一遍"); };',
  'editor-kit/src/paper/headings': `export * from ${JSON.stringify(new URL('../plugin/lib/oa/md-headings.mjs', import.meta.url).href)};`,
  'markdown-editor/src/sheet': 'export const FOUND_AT = 0, railIn = null;',
})('markdown-editor/src/preview');

const faceOf = async (text, at) => (await markdownFormat.face({ text, at })).data.text;
const slice = (text, line, end) => lines(text).slice(line - 1, end === undefined ? undefined : end - 1).join('');

for (const { name, text, at, line, end } of HEADING_WAYS) {
  test(`文档卡和整篇停在同一处：${name}`, async () => {
    const [face, whole] = [await faceOf(text, at), lineOfPlace(text, at)];
    if (line === undefined) {
      assert.equal(whole, undefined);
      assert.equal(face, text, '没有这一处就从头显示');
    } else {
      assert.equal(whole, line);
      assert.equal(face, slice(text, line, end));
    }
  });
}

test('随机拼的文档：每个标题的行号、级别、字，两边都对得上', async () => {
  for (let seed = 1; seed <= Number(process.env.HEADING_SEEDS ?? 150); seed++) {
    const { text, titles } = pieced(seed);
    assert.deepEqual(headingsOf(text), titles.map(({ line, level, text: words, top }) => ({ line, level, text: words, top })), `种子 ${seed}\n${text}`);
    for (const { at, line, end } of titles) {
      assert.equal(lineOfPlace(text, at), line, `种子 ${seed} #${at}`);
      const face = await faceOf(text, at);
      const wanted = slice(text, line, end);
      assert.ok(wanted.length > 8000 ? wanted.startsWith(face) : face === wanted, `种子 ${seed} #${at}`);
    }
  }
});

test('重名很多时编的号和一个个找的一样', async () => {
  const { headingIds } = await editorSource()('protocol/src/link-target');
  for (let seed = 1; seed <= 200; seed++) {
    const { int, pick } = random(seed);
    const titles = Array.from({ length: 60 }, () => pick(['甲', '甲-1', '甲 2', '乙', '乙-1-1', '!']) + (int(5) === 0 ? '-1' : ''));
    const taken = new Set();
    const plainly = titles.map((title) => {
      const base = title.replace('!', '').replace(' ', '-').replace(/^-/, '');
      let id = base;
      for (let n = 1; base && taken.has(id); n++) id = `${base}-${n}`;
      taken.add(id);
      return id;
    });
    assert.deepEqual(headingIds(titles), plainly, `种子 ${seed}`);
  }
  let asked = 0;
  const has = Set.prototype.has;
  Set.prototype.has = function (value) {
    asked += 1;
    return has.call(this, value);
  };
  try {
    headingIds(Array.from({ length: 20_000 }, () => '甲'));
  } finally {
    Set.prototype.has = has;
  }
  assert.ok(asked < 100_000, `问了 ${asked} 次`);
});

test('刁钻的 HTML 不拖慢：没收尾的标签、引号、注释，成片的标题', () => {
  const many = 40_000;
  for (const [name, text] of Object.entries({
    没收尾的标签: '<div>\n' + '<a '.repeat(many),
    没收尾的引号: '<div>\n' + '<a b="'.repeat(many),
    没收尾的属性: '<div>\n<a ' + "b='c'd = e/".repeat(many),
    没收尾的脚本: '<div>\n' + '<script></script'.repeat(many),
    没收尾的注释: '<div>\n' + '<!-- '.repeat(many),
    成片的标题: '<div>\n' + '<h2>甲</h2>\n'.repeat(many),
  })) {
    let work = 0;
    const exec = RegExp.prototype.exec;
    // 不看花了多少毫秒，看找了多少次、一共走过多少字。
    RegExp.prototype.exec = function (words) {
      const from = this.lastIndex;
      const found = exec.call(this, words);
      if (this.global) work += (found ? this.lastIndex : words.length) - from;
      return found;
    };
    try {
      const found = headingsOf(text);
      assert.equal(found.length, name === '成片的标题' ? many : 0, name);
      if (name === '成片的标题') assert.equal(found.at(-1).line, many + 1);
    } finally {
      RegExp.prototype.exec = exec;
    }
    assert.ok(work < text.length * 20, `${name}：${text.length} 字走了 ${work}`);
  }
});
