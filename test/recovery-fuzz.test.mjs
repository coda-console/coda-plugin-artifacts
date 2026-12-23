// 重启恢复的随机测试（做法和模型见 support/recovery-fuzz.mjs）。种子固定，失败时打出动作序列，照种子能单独重放。
import assert from 'node:assert/strict';
import test from 'node:test';
import { runSeeds } from './support/recovery-fuzz.mjs';

const describe = ({ seed, violations, trace }) => `种子 ${seed}\n${violations.slice(0, 3).join('\n')}\n${trace.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}`;

test('随机的写入、写回失败、记录追加失败或写一半、外部原地或换掉地改、换回旧字节、只动时间戳、退出重启、同号重交：写进去的不悄悄丢，外部的改动不悄悄盖掉，面板上的采纳和回执一致', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { failed, stats } = await runSeeds(1, 70);
  assert.deepEqual(failed.slice(0, 3).map(describe), []);
  // 该跑到的都跑到了，不是空过。
  assert.ok(stats.restarts > 350 && stats.commits > 80 && stats.adoptions > 40 && stats.tears > 60 && stats.restoredAfterWrite > 8 && stats.restoredBeforeWrite > 3 && stats.nudged > 3 && stats.exact > stats.loose * 2, JSON.stringify(stats));
});

test('混进两个助手会话和依据记录丢失：没有一次改动按旧依据写进去，没读过的会话改不了已有内容', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { failed, stats } = await runSeeds(1, 60, { agent: true });
  assert.deepEqual(failed.slice(0, 3).map(describe), []);
  assert.ok(stats.lost > 60 && stats.agentModified > 60 && stats.agentRefused > 150 && stats.agentCreated > 50, JSON.stringify(stats));
});
