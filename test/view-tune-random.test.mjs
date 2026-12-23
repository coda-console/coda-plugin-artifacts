// 文档面板随机地采纳、改动、撤销、再调，拿模型核对（怎么核对见 support/tune-rounds.mjs）。种子是固定的；挑出来的毛病另在
// text-origin.test.mjs、markdown-merge.test.mjs 里写成一条。
import assert from 'node:assert/strict';
import test from 'node:test';
import { quicken } from './support/rounds.mjs';
import { rounds } from './support/tune-rounds.mjs';

test('随机 24 轮：撤销回到采纳前、重做回到撤销前，再调总从采纳前算', { timeout: 60_000 }, async () => {
  quicken(10);
  const { failed } = await rounds(1, (count) => count < 24);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
});
