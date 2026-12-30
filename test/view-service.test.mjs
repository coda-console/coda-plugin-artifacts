// 视图调模块的那一层（view/host/service.mjs 的 call）：单次时限和外面的中止。
import assert from 'node:assert/strict';
import test from 'node:test';
import { asBytes, call, exchange } from '../plugin/view/host/service.mjs';

/** 换掉 fetch；`answer(init)` 给回答。 */
function answering(t, answer) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => answer(init);
  t.after(() => (globalThis.fetch = real));
}
/** 一直没有回答，中止了才以中止的理由失败（和浏览器一样）。 */
const hang = ({ signal }) => new Promise((_, reject) => {
  if (signal?.aborted) reject(signal.reason);
  signal?.addEventListener('abort', () => reject(signal.reason));
});
const failed = (run) => run.then(() => assert.fail('应当失败'), (error) => error);

test('到点没有回答：中止，按结果不明失败，认得出是到了时限', async (t) => {
  answering(t, hang);
  const error = await failed(call('files/x', {}, { limit: 30 }));
  assert.deepEqual([error.code, error.unknown, error.timedOut], ['unavailable', true, true]);
  assert.match(error.message, /0\.03 秒没有回答/);
});

test('回答的头到了、正文停在半路：同样算在时限里；取字节的、断在半路的也一样', async (t) => {
  answering(t, ({ signal }) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"a":'));
      signal.addEventListener('abort', () => controller.error(signal.reason));
    },
  })));
  for (const run of [() => call('files/x', undefined, { limit: 30 }), () => exchange('files/x', undefined, { limit: 30, read: asBytes })]) {
    const error = await failed(run());
    assert.deepEqual([error.code, error.unknown, error.timedOut], ['unavailable', true, true]);
  }
  answering(t, () => new Response(new ReadableStream({ pull: (controller) => controller.error(new TypeError('terminated')) })));
  const error = await failed(exchange('files/x', undefined, { limit: 5000, read: asBytes }));
  assert.deepEqual([error.code, error.unknown, error.timedOut], ['unavailable', true, undefined]);
  answering(t, () => new Response(new Uint8Array([7, 8])));
  assert.deepEqual(await exchange('files/x', new Uint8Array([1]), { limit: 5000, read: asBytes }), new Uint8Array([7, 8]));
});

test('外面中止的：马上失败，不当成到了时限；一开始就中止了的也是', async (t) => {
  answering(t, hang);
  const outer = new AbortController();
  const waiting = failed(call('files/x', {}, { signal: outer.signal, limit: 5000 }));
  const began = performance.now();
  outer.abort();
  for (const error of [await waiting, await failed(call('files/x', {}, { signal: outer.signal, limit: 5000 }))]) {
    assert.deepEqual([error.code, error.unknown, error.timedOut], ['unavailable', true, undefined]);
  }
  assert.ok(performance.now() - began < 2000);
});

test('按时回答的照常；模块说不行的原样；办完了不留着外面那个中止', async (t) => {
  answering(t, () => new Response('{"a":1}'));
  const outer = new AbortController();
  const left = new Set();
  const { signal } = outer;
  const [add, remove] = [signal.addEventListener.bind(signal), signal.removeEventListener.bind(signal)];
  signal.addEventListener = (type, listener) => (left.add(listener), add(type, listener));
  signal.removeEventListener = (type, listener) => (left.delete(listener), remove(type, listener));
  assert.deepEqual(await call('files/x', undefined, { signal, limit: 5000 }), { a: 1 });
  answering(t, () => new Response('{"error":{"code":"invalid","message":"不行"}}', { status: 400 }));
  const error = await failed(call('files/x', {}, { signal, limit: 5000 }));
  assert.deepEqual([error.code, error.unknown, error.timedOut], ['invalid', false, undefined]);
  assert.equal(left.size, 0);
});
