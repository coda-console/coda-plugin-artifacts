// 「清掉网页记住的东西」那一行（plugin/view/host/forget.mjs）：什么时候有、点着的时候、没清成、撤销。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createForget } from '../plugin/view/host/forget.mjs';

function desk(clear) {
  const watchers = new Set();
  const kept = { has: false, any: () => kept.has, onChange: (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); }, clear };
  const [rows, said, stop] = [[], [], new AbortController()];
  const forget = createForget({ kept, signal: stop.signal, changed: () => rows.push(forget.row()), tell: (...one) => said.push(one) });
  return { kept, forget, rows, said, stop, watchers, set(has) { kept.has = has; for (const watcher of watchers) watcher(); } };
}

test('记着东西才有这一行；点着的时候再点没用；清掉了说一声，带「撤销」', async () => {
  let cleared = 0;
  let undone = 0;
  const one = desk(async () => { cleared += 1; one.set(false); return async () => { undone += 1; }; });
  assert.equal(one.forget.row(), undefined);
  one.set(true);
  const { go, busy } = one.forget.row();
  assert.equal(busy, false);
  await Promise.all([go(), go()]);
  assert.deepEqual([cleared, one.forget.row(), one.rows.some((row) => row?.busy)], [1, undefined, true]);
  const [[text, act]] = one.said;
  assert.deepEqual([text, act.label], ['网页记住的东西清掉了', '撤销']);
  act.run();
  assert.equal(undone, 1);
  one.stop.abort();
  assert.equal(one.watchers.size, 0);
});

test('清掉了、可是撤不回来了（kept.clear 回答 null）：说清楚，不带「撤销」', async () => {
  const one = desk(async () => { one.set(false); return null; });
  one.set(true);
  await one.forget.row().go();
  assert.deepEqual([one.said, one.forget.row()], [[['网页记住的东西清掉了，这次撤不回来']], undefined]);
});

test('没清成：说一声，那一行还在、还能点', async () => {
  const one = desk(async () => { throw new Error('连不上'); });
  one.set(true);
  await one.forget.row().go();
  assert.deepEqual([one.said, one.forget.row().busy], [[['没清掉，再点一次']], false]);
});

test('撤销：撤不回来的说一句；没撤成的带着「撤销」再说一次；页面关了什么都不说', async () => {
  const answers = [async () => { throw new Error('不让'); }, async () => false];
  const one = desk(async () => () => answers.shift()());
  one.set(true);
  await one.forget.row().go();
  await one.said[0][1].run();
  assert.deepEqual([one.said[1][0], one.said[1][1].label], ['没撤回来，再点一次', '撤销']);
  await one.said[1][1].run();
  assert.deepEqual(one.said[2], ['撤不回来了，清掉的那一份已经不在了']);
  answers.push(async () => false);
  one.stop.abort();
  await one.said[0][1].run();
  assert.equal(one.said.length, 3);
});
