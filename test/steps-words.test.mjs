// 撤不了时说的「那一样不在了」，叫法问格式（labels.entity）：图片的话照旧是「那一层」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { ledgerFor } from '../plugin/lib/steps.mjs';

const layer = { kind: 'text', text: '甲', at: [0, 0] };

test('要动的那一样没了：量词照格式的叫法', async () => {
  const image = imageFormatOn({});
  for (const [format, said] of [[image, '那一层已经不在了'], [{ ...image, labels: { ...image.labels, entity: '零件' } }, '那一件已经不在了']]) {
    // 改了一项、加了一整份、换了种类：三条路各说一回。
    for (const [before, after] of [[layer, { ...layer, at: [1, 1] }], [null, layer], [layer, { ...layer, kind: 'image' }]]) {
      const ledger = ledgerFor(format);
      ledger.follow([{ v: 1, b: 'b1', n: 1, actor: 'user', stack: 's', path: 'layers/a', before, after }]);
      const { skipped } = await ledger.back('s', false, new Map(), async (value) => value);
      assert.deepEqual(skipped.map((one) => one.why), [said]);
    }
  }
});
