// 写的人换了哪几处（plugin/lib/text/spans.mjs）：核对、两笔合成一笔、照光标认是哪一处。
import assert from 'node:assert/strict';
import test from 'node:test';
import { compose, createTrail, fits, hunksOf, spanAt, spansOf } from '../plugin/lib/text/spans.mjs';
import { beats } from './support/pace.mjs';
import { random } from './support/random.mjs';

const apply = (text, list) => list.toReversed().reduce((now, [from, to, insert]) => now.slice(0, from) + insert + now.slice(to), text);
const bare = (list) => list.map(([from, to, insert]) => [from, to, insert.length]);
/** 随便改几处：[[从, 到, 换上的字]…]。 */
function edit(rng, text) {
  const cuts = Array.from({ length: 2 * (1 + rng.int(3)) }, () => rng.int(text.length + 1)).sort((a, b) => a - b);
  const out = [];
  for (let n = 0; n < cuts.length; n += 2) {
    const insert = 'xyz'.slice(0, rng.int(4));
    if (cuts[n + 1] > cuts[n] || insert) out.push([cuts[n], cuts[n + 1], insert]);
  }
  return out;
}

test('合成的一笔套到最早那份上正好是最后那份，一处一处连着改也一样', () => {
  let several = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const rng = random(seed);
    const first = 'abcabcaabbcc'.slice(0, 3 + rng.int(9));
    let [text, all] = [first, []];
    for (let n = 0; n < 5; n += 1) {
      const list = edit(rng, text);
      text = apply(text, list);
      all = compose(all, bare(list));
      if (all.length > 1) several += 1;
      assert.ok(all.length === 0 ? text === first : fits(first, text, all), `种子 ${seed}/${n} ${JSON.stringify([first, text, all])}`);
    }
    assert.deepEqual(spansOf(hunksOf(all)), all);
  }
  assert.ok(several > 3000);
});

test('接着写的算一处；上一句后面写了字、下一句删掉了，是两处', () => {
  assert.deepEqual(compose([[5, 5, 1]], [[6, 6, 1]]), [[5, 5, 2]]);
  assert.deepEqual(compose([[5, 6, 0]], [[4, 5, 0]]), [[4, 6, 0]]); // 一直退格
  assert.deepEqual(compose([[5, 8, 0]], [[5, 5, 2]]), [[5, 8, 2]]); // 删掉以后在原处写
  assert.deepEqual(compose([[5, 5, 1]], [[6, 9, 0]]), [[5, 5, 1], [5, 8, 0]]);
  assert.deepEqual(compose([[0, 0, 2]], [[1, 2, 0]]), [[0, 0, 1]]);
  assert.deepEqual(compose([[3, 3, 1]], [[3, 4, 0]]), []); // 写了又删掉
});

test('对不上、不合样子的不认', () => {
  assert.ok(fits('一二三', '一四三', [[1, 2, 1]]));
  for (const wrong of [undefined, [], [[1, 2, 2]], [[0, 1, 1]], [[1, 2]], [[1, 2, -1]], [[2, 1, 1]], [[1, 9, 1]], [[1, 2, 1], [0, 1, 1]], 's', [[1, 2, 1.5]]]) assert.equal(fits('一二三', '一四三', wrong), false, JSON.stringify(wrong));
});

test('前后有一样的字时照光标认：在第二个「好」后面打的「好」，不是第一个', () => {
  assert.deepEqual(spanAt('好好好', '好好好好', 2), [1, 1, 1]);
  assert.deepEqual(spanAt('好好好', '好好好好'), [3, 3, 1]);
  assert.deepEqual(spanAt('好好好', '好好', 1), [1, 2, 0]);
  assert.deepEqual(spanAt('甲乙丙', '甲丁丙', 2), [1, 2, 1]);
  assert.deepEqual(spanAt('甲乙丙', '甲丁丙', 0), [1, 2, 1]); // 光标对不上，照两头比
  for (let seed = 1; seed <= 1000; seed += 1) {
    const rng = random(seed);
    const before = 'aabbab'.slice(0, 1 + rng.int(6));
    const [[from, to, insert]] = [...edit(rng, before), [0, 0, 'a']];
    const after = apply(before, [[from, to, insert]]);
    if (before === after) continue;
    assert.ok(fits(before, after, [spanAt(before, after, from + insert.length)]));
    assert.ok(fits(before, after, [spanAt(before, after, rng.int(9))]));
  }
});

test('从上次交出去算起；中间掺进过别处的改动就说不准，交过这一次又从头算', () => {
  const trail = createTrail();
  trail.typed([[1, 1, 1]], () => '甲乙');
  trail.typed([[2, 2, 1]], () => assert.fail('不是头一笔，不用取'));
  assert.deepEqual(trail.take('1', '甲乙', '甲丙丁乙'), [[1, 1, 2]]);
  assert.deepEqual(trail.take('1', '甲乙', '甲丙丁乙'), [[1, 1, 2]]); // 重发
  trail.typed([[0, 0, 1]], () => '甲丙丁乙');
  assert.equal(trail.take('2', '甲丙丁乙', '戊甲丙丁乙别处的'), undefined);
  trail.typed([[0, 1, 0]], () => '戊甲丙丁乙别处的');
  assert.deepEqual(trail.take('3', '戊甲丙丁乙别处的', '甲丙丁乙别处的'), [[0, 1, 0]]);
  assert.equal(trail.take('4', '甲丙丁乙别处的', '甲'), undefined);
});

test('一批就超过上限的（整份换词）：不去合成，这一次说不准，下一次照旧', () => {
  const text = '甲乙'.repeat(20_000);
  const all = Array.from({ length: 20_000 }, (_, n) => [n * 2 + 1, n * 2 + 2, 1]);
  let trail;
  const took = beats(() => {
    trail = createTrail();
    trail.typed([[0, 0, 1]], () => text);
    trail.typed(all, () => assert.fail('不是头一笔，不用取'));
  }, 200);
  assert.ok(took < 200, `用了 ${took.toFixed(1)} 拍`);
  assert.equal(trail.take('1', text, `丙${text.replaceAll('甲', '丁')}`), undefined);
  trail.typed([[0, 1, 0]], () => '丙甲');
  assert.deepEqual(trail.take('2', '丙甲', '甲'), [[0, 1, 0]]);
});
