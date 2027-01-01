// 页面记看法的那一份（model-editor/src/look.ts）：停在哪要装得进宿主的 4,096 字。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { carriedOwn, newBorrow, stow, unstow } from '../vendor/open-artifacts/packages/model-editor/src/look.ts';
import * as parts from '../plugin/lib/three-d/parts.mjs';
import * as shown from '../plugin/lib/three-d/shown.mjs';
import * as view from '../plugin/lib/three-d/view.mjs';
import { builder } from './fixtures/three-d/make.mjs';

test('停在哪：眼前的和放着的各藏、只看 200 件也装得下；号只写数字，认不出的当没有', () => {
  const ids = Array.from({ length: 200 }, (_, n) => `parts/${99_000 + n}`);
  const shown = { hidden: ids.slice(0, 100), solo: ids.slice(100) };
  const turn = { yaw: -2.0943951023931953, pitch: 0.3141592653589793, dist: 11.02297265026257, target: [-0.0899197207131806, 2.2032570765995922, 0.4958905068840084] };
  const moment = { clip: 'Walking', time: 12.34 };
  const stay = { turn, ...moment, old: 12345, parts: true, src: 'a'.repeat(16), ...stow(shown), mine: { turn, turned: true, ...moment, ...stow(shown) } };
  assert.ok(JSON.stringify(stay).length <= 4096, String(JSON.stringify(stay).length));
  assert.deepEqual(unstow(stow(shown)), shown);
  assert.deepEqual(unstow({ hidden: ['parts/3'], solo: 'x' }), { hidden: [], solo: [] });
});

const code = { parts, shown, view };
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 三段没名字的动画和两件东西。`order`：三段在文件里的先后；`spare`：前面多垫一个节点，号全往后挪一个。 */
function table(order, src, spare = false) {
  const b = builder();
  const before = spare ? [b.node({ name: '垫的' })] : [];
  const base = b.node({ name: '底座', mesh: b.mesh([b.shape([2, 2, 2], 12)]), translation: [-3, 0, 0] });
  const mover = b.node({ name: '动件', mesh: b.mesh([b.shape([1, 1, 1], 4)]) });
  b.roots(...before, base, mover);
  const input = b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR', { min: [0], max: [2] });
  const ways = [[2, 0, 0], [0, 2, 0], [0, 0, 2]].map((to) => b.accessor(new Float32Array([0, 0, 0, ...to]), 5126, 'VEC3'));
  const { json, bin } = b.finish();
  json.animations = order.map((k) => ({ samplers: [{ input, output: ways[k] }], channels: [{ sampler: 0, target: { node: mover, path: 'translation' } }] }));
  return parts.tableOf(json, { src, bin, hash });
}

test('换了文件，放着的那一份整份换：段的叫法、照哪一份原件说的、藏着的号；认不出的是空串，没记时刻的不多出来', () => {
  const [old, next] = [table([0, 1, 2], 'a'.repeat(64)), table([2, 0, 1], 'b'.repeat(64), true)];
  const idOf = (at, name) => [...at].find(([path, data]) => path !== 'model' && data.name === name)[0];
  assert.notEqual(idOf(old, '底座'), idOf(next, '底座'), '前提不成立：号没换');
  const found = parts.matchParts(old, next);
  const turn = { yaw: 1, pitch: 0, dist: 5, target: [0, 0, 0] };
  const carry = (own, before = old, after = next) => {
    const borrow = newBorrow();
    borrow.put(own);
    borrow.carry((one) => carriedOwn(code, one, before, after, found));
    return borrow.own();
  };
  const own = { turn, turned: true, shown: { hidden: [idOf(old, '底座')], solo: [] }, src: 'a'.repeat(16), clip: '第2段', time: 1.2 };
  assert.deepEqual(carry(own), { ...own, shown: { hidden: [idOf(next, '底座')], solo: [] }, src: 'b'.repeat(16), clip: '第3段' });
  // 它记的原件不是从前那张表的：号认不了。
  assert.equal(carry({ ...own, src: 'c'.repeat(16) }).clip, '');
  // 那一段在新的一份里没有了。
  const without = table([2, 0], 'b'.repeat(64), true);
  assert.equal(carry(own, old, without).clip, '');
  const { clip: _clip, time: _time, ...still } = own;
  const kept = carry(still);
  assert.ok(!('clip' in kept) && !('time' in kept), JSON.stringify(kept));
  assert.equal(kept.src, 'b'.repeat(16));
});
