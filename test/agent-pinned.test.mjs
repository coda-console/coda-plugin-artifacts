// 助手的写入要照现在这一版换算的格式（agent.pinned）：换算时拿得到文件名和版本号，排队落下的时候得还是那一版。用三维的格式包一层。
import assert from 'node:assert/strict';
import test from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';

function two() {
  const b = builder(), mesh = b.mesh([b.shape([1, 1, 1], 4)], 'box');
  b.roots(b.node({ name: '左', mesh }), b.node({ name: '右', mesh, translation: [2, 0, 0] }));
  const { json, bin } = b.finish();
  return glb(json, bin);
}

for (const pinned of [true, false]) {
  test(`${pinned ? '照哪一版换算的就落在哪一版：换算完别的改动先落了，这一批不写' : '没要求的照旧：自己会话先落的不算别人动过'}`, async (t) => {
    const asked = [];
    let between;
    const { agent } = threeDFormat;
    const format = { ...threeDFormat, agent: { ...agent, ...(pinned ? { pinned } : {}), async check(writes, documents, more) {
      asked.push([more.file, more.v, typeof more.spot]);
      const made = await agent.check(writes, documents, more), first = between;
      between = undefined;
      await first?.();
      return made;
    } } };
    const e = await env(t, { 'a.glb': two() }, { format });
    await e.open('a.glb');
    const { parts } = await e.call('read', { file: 'a.glb' });
    const shift = (k, x) => e.call('write', { file: 'a.glb', writes: [{ op: 'update', path: `parts/${/#parts\/(\d+)/.exec(parts[k].at)[1]}`, patch: { move: [x, 0, 0] }, ifMatch: parts[k].hash }] });
    between = () => shift(0, 5);
    const late = shift(1, 9);
    const { written, stale } = await late;
    assert.deepEqual([written, stale], pinned ? [false, true] : [true, undefined]);
    assert.deepEqual(asked, [['a.glb', 1, 'function'], ['a.glb', 1, 'function']]);
    assert.equal((await e.buffer.snapshot(e.id('a.glb'))).version, pinned ? 2 : 3);
  });
}
