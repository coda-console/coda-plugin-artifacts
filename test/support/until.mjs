// 等一件真要办的事办完：写盘、编解码、线程里的活。
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';

/** 平常几十圈就到；过了一分钟，就是真的不会来了。 */
const MOST_MS = 60_000;

export const frame = () => new Promise((done) => setImmediate(() => setImmediate(done)));

/**
 * 等到 `ok()`，每圈先做一遍 `step`。
 * 照钟点认输，不数圈：记账的一笔要等磁盘真写下去，盘被别的重活压住时那一下能有好几秒，这边的圈却照样飞快，数到几万也只过了三四秒。
 */
export async function until(ok, what, step = () => {}) {
  for (const began = performance.now(); !ok();) {
    assert.ok(performance.now() - began < MOST_MS, what);
    await step();
    await stat(import.meta.filename);
    await frame();
  }
}
