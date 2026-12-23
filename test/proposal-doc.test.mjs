// 给助手看的面板说明（skills/board/references/tweak-panel.md）：要短，kit 的每个方法都要讲到，照抄的写法真的能跑。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { PLUGIN } from './support/mock-coda.mjs';

const text = await readFile(join(PLUGIN, 'skills', 'board', 'references', 'tweak-panel.md'), 'utf8');

test('说明不超过 170 行，kit 的每个方法都讲到了', () => {
  assert.ok(text.trimEnd().split('\n').length <= 170);
  for (const name of Object.keys(boardKit({ docs: {} }))) assert.match(text, new RegExp(`\\b${name}\\(`), `没讲到 kit.${name}`);
});

test('「照抄的写法」每一段都能跑', () => {
  const block = /## 照抄的写法\n\n```js\n([\s\S]*?)\n```/.exec(text)[1];
  const snippets = block.split('\n\n');
  assert.equal(snippets.length, 4);
  const shape = (x, y) => ({ type: 'shape', kind: 'rect', x, y, w: 100, h: 80, color: 'blue', text: '' });
  const docs = {
    'board/meta': { v: 1, title: 't', order: ['s1', 'a', 'b', 'c', 't1'] },
    'elements/s1': { type: 'container', x: -20, y: -20, w: 400, h: 140, color: 'white', text: '区' },
    'elements/a': shape(0, 0),
    'elements/b': shape(120, 0),
    'elements/c': shape(240, 0),
    'elements/t1': { type: 'text', x: 0, y: 200, text: '标题', size: 'large', color: 'ink' },
  };
  const scope = { kit: boardKit({ docs }), artifact: { docs }, notes: ['a', 'b', 'c'], mainIds: ['a'], sideIds: ['b', 'c'], inputs: { tidy: 0.5, shape: 'arch', gap: 16, bend: 0.5, big: 1 } };
  for (const snippet of snippets) {
    const writes = new Function(...Object.keys(scope), snippet)(...Object.values(scope));
    assert.ok(writes.length > 0, snippet);
  }
});
