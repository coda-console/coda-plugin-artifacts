// 读出来的 `T` 交给公共时间线：没有改动时什么都不该动。
import assert from 'node:assert/strict';
import { materialOf, project } from '../../../plugin/lib/timeline/plan.mjs';
import { join } from '../../../plugin/lib/timeline/q.mjs';

/** 一个片段放几遍、每一遍在轴上哪一段。 */
export const turns = (t, clip) => materialOf(t, clip).passes.map(({ was }) => was);

/** 每个片段的各遍首尾相接铺满它的位置；轨上放着的正是这些片段；`toNow`、`toThen` 来回不变。 */
export function still(t) {
  const plan = project(t, []);
  const whole = t.length > 0 ? [[0, t.length]] : [];
  assert.equal(plan.length, t.length);
  assert.deepEqual(plan.toNow(whole), whole);
  if (t.length > 0) assert.deepEqual(plan.toThen(whole[0]), whole);
  assert.deepEqual([...plan.lanes.keys()], t.tracks.map((one) => one.key));
  let looped = 0; // 带循环的各片段一共几遍
  for (const [key, pieces] of plan.lanes) {
    const clips = t.clips.filter((one) => one.track === key);
    assert.deepEqual(new Set(pieces.map((piece) => piece.clip)), new Set(clips.map((one) => one.key)), `轨 ${key} 上的片段`);
    for (const { now, was } of pieces) {
      assert.deepEqual(now, was);
      assert.deepEqual(plan.toNow([was]), [was]);
      assert.deepEqual(plan.toThen(now), [now]);
    }
    for (const clip of clips) {
      const own = pieces.filter((piece) => piece.clip === clip.key).map((piece) => piece.now);
      assert.deepEqual(join(own), [clip.at], `片段 ${clip.key} 铺开的地方`);
      const passes = turns(t, clip);
      assert.deepEqual(passes, own, `片段 ${clip.key} 的各遍`);
      if (clip.loop) looped += passes.length;
    }
  }
  // 整份最多两万遍；末尾差一格多数出来的那一遍不算超。
  assert.ok(looped <= 20_000 + t.clips.length, `带循环的各片段一共 ${looped} 遍`);
}
