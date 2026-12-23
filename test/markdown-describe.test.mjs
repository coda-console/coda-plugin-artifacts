// 版本列表里文档的一版说成一句话（markdown-editor/src/chrome/describe.ts），拿模块真算出来的摘要核对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { TEXT_PATH, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { editorSource } from './support/editor.mjs';

const { describeVersion } = await editorSource()('markdown-editor/src/chrome/describe');
/** 一串正文依次存成几版，合成列表上的一条，再说成一句话。 */
const said = (...texts) => {
  const notes = texts.slice(1).map((text, n) => markdownFormat.annotate(TEXT_PATH, { text: texts[n] }, { text }));
  const op = texts[0] === texts.at(-1) ? [] : [{ path: TEXT_PATH, op: 'edited' }];
  return describeVersion({ files: op }, markdownFormat.summarize(op, notes));
};

test('一版改了什么：几行、在哪一节、几节；改回来的、只动顺序的、新建、删掉、恢复的', () => {
  assert.equal(said('甲\n', '甲\n乙\n丙\n'), '加了 2 行');
  assert.equal(said('甲\n乙\n', '甲\n'), '删了 1 行');
  assert.equal(said('# 一\n甲\n', '# 一\n乙\n'), '「一」改了 1 行');
  assert.equal(said('# 一\n甲\n# 二\n丙\n', '# 一\n乙\n# 二\n丁\n'), '改了「一」「二」');
  assert.equal(said('# 一\n甲\n# 二\n丙\n# 三\n戊\n', '# 一\n乙\n# 二\n丁\n# 三\n己\n'), '改了「一」等 3 节');
  assert.equal(said('甲\n', '乙\n', '甲\n'), '改了又改回来');
  assert.equal(said('甲\n乙\n', '乙\n甲\n'), '只动了顺序或换行');
  assert.equal(said('# **特别**长的一个标题😀还没有完呢\n甲\n', '# **特别**长的一个标题😀还没有完呢\n乙\n'), '「特别长的一个标题😀还没有…」改了 1 行');
  const many = Array.from({ length: 12 }, (_, n) => `# 第 ${n} 节\n`);
  assert.equal(said(many.map((one) => `${one}甲\n`).join(''), many.map((one, n) => `${one}乙${n}\n`).join('')), '改了「第 0 节」等 12 节');
  assert.equal(describeVersion({ files: [{ path: 'text/body', op: 'added' }] }, { changed: true }), '新建');
  assert.equal(describeVersion({ files: [{ path: 'text/body', op: 'deleted' }] }, undefined), '删掉了文件');
  assert.equal(describeVersion({ files: [{ path: 'text/body', op: 'edited' }], restoredFrom: 3 }, { changed: true, lines: { added: 1, removed: 0 } }), '');
  assert.equal(describeVersion({ files: [{ path: 'text/body', op: 'edited' }] }, { changed: true }), '', '没记下摘要的不瞎说');
});
