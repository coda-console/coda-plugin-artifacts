// 视图自己算的 SHA-256 和模块算的一样：对不上的话，撤销会被当成「别处也改了」。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { documentHash } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/view/host/sha256.mjs';
import { random } from './support/random.mjs';

test('和 node 的一样：补齐的每一种长度、中文、表情、半个字符', () => {
  const theirs = (text) => createHash('sha256').update(text).digest('hex');
  for (let length = 0; length < 200; length += 1) assert.equal(sha256('a'.repeat(length)), theirs('a'.repeat(length)), `${length} 个字节`);
  const { int } = random(1);
  for (let n = 0; n < 300; n += 1) {
    const text = String.fromCharCode(...Array.from({ length: int(300) }, () => int(65_536)));
    assert.equal(sha256(text), theirs(text));
  }
  assert.equal(sha256('参'.repeat(30_000)), theirs('参'.repeat(30_000)));
});

test('一个参数的文档，和模块的 documentHash 一样', () => {
  for (const value of [0, -1.5, 1e21, 1e-7, 0.1 + 0.2, '', '字"\n\\', '\ud800', true, false]) assert.equal(sha256(JSON.stringify({ value })), documentHash({ value }));
});
