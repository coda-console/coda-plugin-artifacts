// 批注里哪些字点得开（editor-kit/src/collab/cds/comment-links.ts）：`[字](地址)` 和裸的 http、https、coda 地址。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { commentLink } = await editorSource()('editor-kit/src/collab/cds/comment-links');
const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';

test('写成链接的和裸地址都认，裸地址在中文标点前断开', () => {
  const table = [
    ['[看这里](https://example.com/a)', '看这里', 'https://example.com/a'],
    [`[那个会话](${THREAD})`, '那个会话', THREAD],
    ['[计划](docs/plan.md#L3)', '计划', 'docs/plan.md#L3'],
    ['[小节](#结论)', '小节', '#结论'],
    ['[带说明](<a b.md> "标题")', '带说明', 'a b.md'],
    ['https://example.com/a。然后', 'https://example.com/a', 'https://example.com/a'],
    ['https://example.com/a）', 'https://example.com/a', 'https://example.com/a'],
    ['https://example.com/x(1)).', 'https://example.com/x(1)', 'https://example.com/x(1)'],
    ['https://example.com/中文，好', 'https://example.com/中文', 'https://example.com/中文'],
    [`${THREAD}，看一下`, THREAD, THREAD],
  ];
  for (const [found, words, href] of table) {
    const link = commentLink(found);
    assert.deepEqual([link?.words, link?.href], [words, href], found);
    assert.ok(link.title, found);
  }
});

test('打不开的留原文', () => {
  for (const found of ['[x](javascript:alert(1))', '[x](../上一层.md)', '[x](/etc/passwd)', '[x](data:text/html,1)', 'www.example.com', 'ftp://example.com/a', 'readme.md', '![图](a.png)']) {
    assert.equal(commentLink(found), undefined, found);
  }
});
