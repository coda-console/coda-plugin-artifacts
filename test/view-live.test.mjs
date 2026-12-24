// live 能力推取值、收回的那一段（capabilities/live.mjs）：模块是假的，回不回答由测试定。真模块的在 tune-view.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectLive } from '../plugin/view/host/capabilities/live.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

/** `answer(what, body)`：回答 true 是好了，'refuse' 是 503，'hang' 一直不回答（中止才失败）。sent 是收到的 [哪一个, 先后号, 取值]。 */
function live(t, answer, { limitMs = 40, retryMs = [4000] } = {}) {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, { body, signal }) => {
    const what = String(url).split('/').at(-1);
    const given = JSON.parse(body);
    sent.push([what, given.turn, given.values?.g]);
    const how = answer(what, given);
    if (how === 'hang') await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    if (how === 'refuse') return new Response(JSON.stringify({ error: { code: 'unavailable', message: '不通' } }), { status: 503 });
    return new Response(JSON.stringify({ pages: 1, released: true }));
  };
  const one = connectLive({ id: 'f', limitMs, retryMs });
  t.after(() => {
    one.close();
    globalThis.fetch = real;
  });
  return { ...one.outward, sent, draw: (g) => one.outward.drawn({ docs: {}, changes: { 'keys/g': { value: g } }, version: 1 }) };
}

test('推取值的请求挂住了：收回当场就发，不等它；先后号一直往上', async (t) => {
  const it = live(t, (what) => (what === 'values' ? 'hang' : true), { limitMs: 60_000 });
  it.draw(1);
  it.draw(2);
  await sleep(5);
  assert.deepEqual(it.sent, [['values', 1, 1]]);
  const began = Date.now();
  it.cleared();
  await waitFor(() => it.sent.length === 2, '收回发出去了');
  assert.ok(Date.now() - began < 3000, '没有先等再试');
  assert.deepEqual(it.sent[1], ['release', 2, undefined]);
  await sleep(20);
  assert.equal(it.sent.length, 2, '收好了就不再发');
});

test('没送到、正等着再试的时候收回：也当场就发；收回自己没送到，隔一会儿再送', async (t) => {
  let refused = 0;
  const it = live(t, (what) => (what === 'values' || (refused += 1) < 3 ? 'refuse' : true), { retryMs: [1200] });
  it.draw(1);
  await sleep(5);
  const began = Date.now();
  it.cleared();
  await waitFor(() => it.sent.length >= 2, '收回发出去了');
  assert.ok(Date.now() - began < 1000, '没有先等再试');
  assert.equal(it.sent[1][0], 'release');
  await waitFor(() => it.sent.length === 4, '送到为止');
  assert.deepEqual(it.sent.slice(1).map(([what, turn]) => [what, turn]), [['release', 2], ['release', 3], ['release', 4]]);
});

test('一直不回答：到时限就放弃这一次，接着发最新的', async (t) => {
  let hung = 0;
  const it = live(t, () => ((hung += 1) === 1 ? 'hang' : true), { retryMs: [1] });
  it.draw(1);
  it.draw(2);
  it.draw(3);
  await waitFor(() => it.sent.length === 2, '又发了');
  assert.deepEqual(it.sent, [['values', 1, 1], ['values', 2, 3]]);
});
