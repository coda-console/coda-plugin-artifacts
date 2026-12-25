// 随机地采纳、改动、撤销、再调，拿模型核对（怎么核对见 support/adopt-rounds.mjs；迟到的提交和别的动作混着来的见 support/adopt-late-rounds.mjs）。种子是固定的；挑出来的毛病另在 view-adopt-cases.test.mjs 里写成一条。
import assert from 'node:assert/strict';
import test from 'node:test';
import { lateRounds } from './support/adopt-late-rounds.mjs';
import { rounds } from './support/adopt-rounds.mjs';
import { quicken } from './support/rounds.mjs';

test('随机 24 轮：撤销回到采纳前、重做回到撤销前，再调总从采纳前算，自己的步数不少', { timeout: 180_000 }, async () => {
  quicken(10);
  const { failed } = await rounds(1, (count) => count < 24);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
});

test('随机 24 轮，采纳的回答都丢到总时限、其实没写成：占的位置归还，不留空步，不重交，再点一次照样成', { timeout: 180_000 }, async () => {
  quicken(10);
  const { failed, tags } = await rounds(1, (count) => count < 24, 'lost');
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
  assert.ok(tags.get('不确定（没写成）') > 0);
});

test('随机 40 轮，都在重连：重读期间两页各自新建、调先后，谁的也不丢，先前发起的 flush() 总会结束', { timeout: 180_000 }, async () => {
  quicken(10);
  const { failed, tags } = await rounds(1, (count) => count < 40, 'waiting');
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
  // 这几种都走到了，才算查过。
  for (const tag of ['没听说时新建', '重读时别人也调先后', '重读时别人也调先后（一样的）', '不确定（写成了）']) assert.ok(tags.get(tag) > 0, `没走到：${tag}`);
});

test('随机 60 轮，迟到的提交和删批注、换面板、断线、别人改、撤销重做混着来：采纳的改动在白板上时，撤销不退更早的编辑', { timeout: 180_000 }, async () => {
  quicken(10);
  const { failed, tags } = await lateRounds(1, (count) => count < 60);
  assert.deepEqual(failed, []);
  for (const tag of ['迟到的写进去了', '迟到的写进去了（断着）', '迟到的没写进去', '「没有」还在路上', '列表刷新前删批注', '列表刷新前换面板', '撤销等着']) assert.ok(tags.get(tag) > 0, `没走到：${tag}`);
});
