// 页面记看法的那一份（model-editor/src/look.ts）：停在哪要装得进宿主的 4,096 字。
import assert from 'node:assert/strict';
import test from 'node:test';
import { stow, unstow } from '../vendor/open-artifacts/packages/model-editor/src/look.ts';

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
