// 名字（plugin/lib/names.mjs、text/title.mjs、formats/board-names.mjs）：标题怎么取、人打的名字存成什么。模块和视图用同一份。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardHeadTitle, boardText } from '../plugin/lib/board-format.mjs';
import { allFormats } from '../plugin/lib/formats/index.mjs';
import { planName, stemOf, tidyTitle } from '../plugin/lib/names.mjs';
import { headingFor, titleOfText } from '../plugin/lib/text/title.mjs';
import { FORMATS } from '../plugin/view/host/formats/index.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { loadTitle, markdown } from '../plugin/view/host/formats/markdown.mjs';
import { withImages } from './support/image-listed.mjs';
import { withMusic } from './support/music-listed.mjs';
import { withThreeD } from './support/three-d-listed.mjs';

withImages();
withThreeD();
withMusic();

const random = (seed) => (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};

test('文档的标题：第一个一级标题，没有一级的取第一个；跳过文件头和代码块；去掉强调、链接、图片、标签', () => {
  const cases = [
    ['# 计划\n\n正文', '计划'],
    ['没有标题\n', null],
    ['', null],
    ['---\ntitle: 不是这个\n# 也不是\n---\n\n# 真的\n', '真的'],
    ['```\n# 代码里的\n```\n# 真的\n', '真的'],
    ['## 二级在前\n\n# 一级\n', '一级'],
    ['正文\n\n### 只有三级\n\n## 二级\n', '只有三级'],
    ['标题写在上面\n======\n', '标题写在上面'],
    ['\uFEFF# 有 BOM\r\n正文\r\n', '有 BOM'],
    ['# **粗** 和 *斜* 和 `a_b` ~~删~~ ##\n', '粗 和 斜 和 a_b 删'],
    ['# [Open **it**](https://x.y/a_(b)) 与 ![图标](i.png)\n', 'Open it 与 图标'],
    ['# [![徽章](a.svg)](b) 项目 [参考][1]\n', '徽章 项目 参考'],
    ['# snake_case_name 和 __init__\n', 'snake_case_name 和 init'],
    ['# <b>大</b> &amp; \\*星\\* <https://a.b>\n', '大 & *星* https://a.b'],
    ['# ![](x.png)\n\n# 第二个\n', '第二个'],
    ['#没有空格\n', null],
    ['#\n\n## 有字\n', '有字'],
    ['# \u202e反着\u200b写\u0007\n', '反着写'],
  ];
  for (const [text, title] of cases) assert.equal(titleOfText(text), title, JSON.stringify(text));
  assert.equal(titleOfText(undefined), null);
  assert.equal(titleOfText(`${'字\n'.repeat(4000)}# 太靠后\n`), null);
});

test('标题限长，只当一行字', () => {
  const long = titleOfText(`# ${'长'.repeat(900)}\n`);
  assert.deepEqual([long.length, long.at(-1)], [200, '…']);
  assert.equal(tidyTitle(' 一\n\t二 '), '一 二');
  assert.equal(tidyTitle(`${'a'.repeat(198)}😀😀`).isWellFormed(), true);
  for (const value of [null, 3, {}, '', ' \u200b ']) assert.equal(tidyTitle(value), null);
});

test('标题再怪也很快算完', () => {
  const start = performance.now();
  for (const piece of ['*', '_', '[', '![', '`', '<', '**a', '__a ', '[a](', '\\', '&amp', '~~']) titleOfText(`# ${piece.repeat(4000)}\n`);
  assert.ok(performance.now() - start < 1500, `${performance.now() - start}`);
});

test('新文档的第一行读回来就是那个名字', () => {
  const next = random(7);
  const pool = ['a', 'B', '1', '字', ' ', '*', '_', '`', '#', '[', ']', '(', ')', '<', '>', '~', '&', '\\', 'amp;', '-', '=', '!', '.', '😀'];
  for (const name of ['会议记录', 'a_b_c', '*重点*', '# 井号', 'x #', '[链接](a)', '<b>', '&amp;', '`x`', '1. 列表']) assert.equal(titleOfText(headingFor(name)), name);
  assert.equal(headingFor('会议记录'), '# 会议记录\n');
  for (let n = 0; n < 5000; n++) {
    const name = tidyTitle(Array.from({ length: 1 + next(8) }, () => pool[next(pool.length)]).join(''));
    if (name) assert.equal(titleOfText(headingFor(name)), name, JSON.stringify(name));
  }
});

test('白板的标题：只看开头一截；没有、不是字符串、坏文件是 null；多带的 .json 去掉', () => {
  const file = (title) => boardText(new Map([['board/meta', { v: 1, title, order: [] }]]));
  assert.equal(boardHeadTitle(file('项目 "讨论" {一}')), '项目 "讨论" {一}');
  assert.equal(boardHeadTitle(`${file('很大').slice(0, 90)}`), '很大');
  assert.equal(boardHeadTitle('{"items":[{"title":"元素的"}],"title":"后写的"}'), '后写的');
  assert.equal(boardHeadTitle('{"items":[{"title":"元素的"}'), null);
  assert.equal(boardHeadTitle('{"note":"\\"title\\": \\"假的\\"","title":"真的","items":['), '真的');
  for (const text of ['', '坏的', 'null', '[]', '{"title":3}', '{"title":"  "}']) assert.equal(boardHeadTitle(text), null, text);
  assert.equal(boardHeadTitle(file('两种接口.json')), '两种接口');
});

test('左上角的名字和列表里的是同一个；没有标题用文件名，多打的扩展名不显示', async () => {
  await loadTitle();
  const snapshot = (path, data) => ({ type: 'snapshot', documents: [{ path, data }] });
  assert.equal(markdown.nameOf('docs/a.md', markdown.titleOf(snapshot('text/body', { text: '# 计划 **二**\n' }))), '计划 二');
  assert.equal(markdown.nameOf('docs/a.md', markdown.titleOf(snapshot('text/body', { text: '没有标题' }))), 'a');
  assert.equal(markdown.nameOf(''), '文档');
  assert.equal(markdown.titleOf({ type: 'change', changes: { 'text/body': { text: '# 改了\n' } } }), '改了');
  assert.equal(markdown.titleOf({ type: 'change', changes: { 'text/body': null } }), null);
  assert.equal(markdown.titleOf({ type: 'change', changes: { 别的: {} } }), undefined);
  assert.equal(board.nameOf('接口.json.board.json', undefined), '接口');
  assert.equal(board.nameOf('x.board.json', '接口.json'), '接口');
});

test('两侧的格式说明对得上：打的扩展名一致，都带登记的那个；首页不列的格式也有', () => {
  assert.deepEqual(FORMATS.map(({ name, typed }) => [name, typed]), allFormats().map(({ name, typed }) => [name, typed]));
  for (const { extensions, typed } of allFormats()) {
    for (const extension of extensions) assert.ok(typed.includes(extension));
    for (const one of typed) assert.equal(one, one.toLowerCase());
  }
  assert.deepEqual(allFormats().filter((one) => !one.home).map(({ name, typed }) => [name, typed]), [['tune', ['.tune']], ['music', ['.dawproject', '.mp3', '.wav', '.m4a']]]);
});

test('新建时打的每一种名字存成什么', () => {
  const plan = (text, wanted = 'board') => planName(text, wanted, FORMATS);
  const lands = {
    登录流程: ['board', '登录流程.board.json'], '登录流程.json': ['board', '登录流程.board.json'], '登录流程.board': ['board', '登录流程.board.json'],
    '登录流程.board.json': ['board', '登录流程.board.json'], 'a.json.board.json': ['board', 'a.board.json'], 'A.JSON': ['board', 'A.board.json'],
    '会议.md': ['markdown', '会议.md'], '会议.MD': ['markdown', '会议.md'], '会议.markdown': ['markdown', '会议.md'], 'docs/会议.md': ['markdown', 'docs/会议.md'],
    ' ./docs/ 草图 ': ['board', 'docs/草图.board.json'], '"v1.2"': ['board', 'v1.2.board.json'], 'docs//a': ['board', 'docs/a.board.json'],
    '猫.PNG': ['image', '猫.jpg'], 'x.tune': ['tune', 'x.tune'], 'docs/手感.TUNE': ['tune', 'docs/手感.tune'],
  };
  for (const [text, [format, path]] of Object.entries(lands)) assert.deepEqual([plan(text).format, plan(text).path], [format, path], text);
  assert.deepEqual([plan('会议', 'markdown').path, plan('会议.json', 'markdown').path], ['会议.md', '会议.board.json']);
  assert.deepEqual([plan('会议').forced, plan('会议.md').forced], [false, true]);
  assert.deepEqual(plan('  '), { format: 'board', forced: false });
  for (const text of ['/etc/x', '~/x', '../x', 'a/../../x', 'a/../x', '\\\\x', 'C:/x', 'C:\\x']) assert.match(plan(text).reason, /只能建在这个工作目录里/, text);
  for (const text of ['.json', '.md', '.隐藏', 'a/', '.git/x', 'a:b', 'a\\b', 'a\0b', 'a\nb', '\ud800']) assert.match(plan(text).reason ?? '', /名字不能/, JSON.stringify(text));
  assert.equal(plan('长'.repeat(90)).reason, '名字太长了');
  assert.equal(stemOf({ typed: ['.md'] }, 'v1.md.txt'), 'v1.md.txt');
});
