// 带各类链接的白板经模块读写（走打包产物 plugin/lib/oa/board-core.mjs）：打得开、写回去一字不丢。
// 模块遇到会丢掉的元素整份不载入，所以链接卡上的新写法必须在打包产物里也认得。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';
import { BOARD_FILE_FORMAT, BOARD_FILE_VERSION } from '../plugin/lib/oa/board-core.mjs';

const items = [
  { id: 'e1', type: 'link', x: 0, y: 0, href: 'coda://threads/00000000-0000-4000-8000-000000000001', title: '那个会话' },
  { id: 'e2', type: 'link', x: 0, y: 200, href: '../docs/plan.md#L3', title: '计划' },
  { id: 'e3', type: 'link', x: 0, y: 400, href: 'mailto:someone@example.com', title: '邮箱' },
  { id: 'e4', type: 'note', x: 400, y: 0, w: 200, h: 200, text: '[邮件](mailto:someone@example.com) 和 [计划](docs/plan.md)', color: 'yellow' },
  { id: 'e5', type: 'image', x: 400, y: 300, w: 100, h: 100, src: 'data:image/png;base64,iVBORw0KGgo=', href: 'a.board.json#element=e1' },
  { id: 'e6', type: 'arrow', from: 'e1', to: 'e4' },
];

test('链接卡、文字、图片上的链接载得进、写回去原样', () => {
  const parsed = parseBoardText(JSON.stringify({ format: BOARD_FILE_FORMAT, version: BOARD_FILE_VERSION, title: 't', items }));
  const written = JSON.parse(boardText(parsed.documents, parsed.url)).items;
  const by = new Map(written.map((one) => [one.id, one]));
  assert.deepEqual([...by.keys()].sort(), items.map((one) => one.id).sort());
  for (const one of items) {
    if (one.href !== undefined) assert.equal(by.get(one.id).href, one.href, one.id);
    if (one.text !== undefined) assert.equal(by.get(one.id).text, one.text, one.id);
  }
});
