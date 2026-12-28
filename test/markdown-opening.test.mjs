// 打开一份文档停在预览还是编辑（vendor/…/markdown-editor/src/opening.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryStorage } from '../plugin/view/host/shims.mjs';
import { editorSource } from './support/editor.mjs';

const { openingMode, rememberMode, unwritten } = await editorSource()('markdown-editor/src/opening');

test('除了标题什么都没写的才算还没写', () => {
  for (const text of ['', ' \n\n', '# 标题', '# 标题\n\n', '\n## 标题\n', '#', '标题\n===\n', '标题\n---', '---\ntags: 甲\n---\n', '---\ntags: 甲\n---\n# 标题\n', '# 标题\r\n\r\n']) assert.ok(unwritten(text), JSON.stringify(text));
  for (const text of ['一句话', '# 标题\n\n一句话', '#标签', '# 一\n\n## 二\n', '- 一项\n---', '> 引用\n===', '1. 一\n---', '![图](a.png)', '---', '- [ ] ']) assert.ok(!unwritten(text), JSON.stringify(text));
});

test('没切过的照内容定；人切过的照人的来，只管这一份', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => (before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage));
  Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true });
  assert.deepEqual([openingMode('甲', '# 甲\n'), openingMode('乙', '写了的')], ['edit', 'preview']);
  rememberMode('甲', 'preview');
  rememberMode('乙', 'edit');
  assert.deepEqual([openingMode('甲', ''), openingMode('乙', '写了的'), openingMode('丙', '')], ['preview', 'edit', 'edit']);
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('不让用'); }, configurable: true });
  rememberMode('甲', 'edit');
  assert.equal(openingMode('甲', ''), 'edit');
});
