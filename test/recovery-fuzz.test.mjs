// 重启恢复的随机测试（做法和模型见 support/recovery-fuzz.mjs）。种子固定，失败时打出动作序列，照种子能单独重放
// （`runSequence(种子, { format })`）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { runSeeds } from './support/recovery-fuzz.mjs';

const describe = ({ seed, violations, trace }) => `种子 ${seed}\n${violations.slice(0, 3).join('\n')}\n${trace.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}`;

for (const [name, format, count] of [['白板', 'board', 50], ['Markdown', 'markdown', 40]]) {
  test(`${name}：随机的写入、没写进文件、记录追加失败或写一半、外部改文件或只动时间戳、退出重启、同号重交和同一写入编号重发：写进去的不悄悄丢也不写两遍，外部的改动不悄悄盖掉，面板上的采纳和回执一致`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { failed, stats } = await runSeeds(1, count, { format });
    assert.deepEqual(failed.slice(0, 3).map(describe), []);
    // 该跑到的都跑到了，不是空过。kept、refused、presumed：问过而且模型有定论的写入编号；same：两次重启前后对过回答的。
    assert.ok(stats.restarts > 6 * count && stats.commits > count && stats.adoptions > count / 2 && stats.tears > count / 2 && stats.restoredAfterWrite > count / 8 && stats.restoredBeforeWrite > count / 16 && stats.nudged > count / 16
      && stats.exact > stats.loose * 2 && stats.kept > 3 * count && stats.refused > count / 2 && stats.presumed > count / 25 && stats.same > count / 8
      && stats.either < stats.kept + stats.refused + stats.presumed, JSON.stringify(stats));
  });
}

for (const [name, format, count] of [['白板', 'board', 60], ['Markdown', 'markdown', 60]]) {
  test(`${name}：混进两个助手会话和依据记录丢失：没有一次改动按旧依据写进去，没读过的会话改不了已有内容`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { failed, stats } = await runSeeds(1, count, { format, agent: true });
    assert.deepEqual(failed.slice(0, 3).map(describe), []);
    assert.ok(stats.lost > count && stats.agentModified > count / 2 && stats.agentRefused > 2 * count, JSON.stringify(stats));
    // 白板有只新建的；Markdown 有整份重写和只读了一段的。
    assert.ok(format === 'board' ? stats.agentCreated > count / 2 : stats.agentRewrites > count / 8 && stats.partial > count, JSON.stringify(stats));
  });
}
