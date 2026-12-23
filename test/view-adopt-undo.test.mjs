// 采纳方案后的撤销：只退这一步改过、之后没再被改过的字段（whiteboard-core/src/history/board-diff.ts 的 withoutLaterChanges）。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const CORE = '../vendor/open-artifacts/packages/whiteboard-core/src/';
const { applyBoardDiff, diffAdoption, diffBoardContents, withoutLaterChanges } = await import(`${CORE}history/board-diff.ts`);
const { parseBoardContent } = await import(`${CORE}normalize.ts`);
hooks.deregister();

const note = (id, x, more = {}) => ({ id, type: 'note', x, y: 0, w: 160, h: 120, text: id, color: 'yellow', ...more });
const board = (...elements) => parseBoardContent({ elements });
const patch = (content, id, fields) => ({ ...content, elements: content.elements.map((e) => (e.id === id ? { ...e, ...fields } : e)) });
const without = (content, id) => ({ ...content, elements: content.elements.filter((e) => e.id !== id) });
const go = (diff, content, direction) => applyBoardDiff(content, withoutLaterChanges(diff, content, direction), direction);
const pick = (content, ...keys) => Object.fromEntries(content.elements.map((e) => [e.id, keys.map((key) => e[key])]));

test('之后没人动过：撤销回到采纳前，重做回到采纳后', () => {
  const before = board(note('a', 0), note('b', 200));
  const after = patch(patch(before, 'a', { x: 40 }), 'b', { x: 300, color: 'blue' });
  const diff = diffBoardContents(before, after);
  const undone = go(diff, after, 'backward');
  assert.deepEqual(pick(undone, 'x', 'color'), pick(before, 'x', 'color'));
  assert.deepEqual(pick(go(diff, undone, 'forward'), 'x', 'color'), pick(after, 'x', 'color'));
});

test('同一个字段之后又被改过：撤销留着后来的值，别的字段照退；重做也不盖掉它', () => {
  const before = board(note('a', 0), note('b', 200));
  const after = patch(patch(before, 'a', { x: 40, color: 'blue' }), 'b', { x: 300 });
  const diff = diffBoardContents(before, after);
  const later = patch(after, 'a', { x: 77 });
  const undone = go(diff, later, 'backward');
  assert.deepEqual(pick(undone, 'x', 'color'), { a: [77, 'yellow'], b: [200, 'yellow'] });
  assert.deepEqual(pick(go(diff, undone, 'forward'), 'x', 'color'), { a: [77, 'blue'], b: [300, 'yellow'] });
});

test('采纳新建的元素：没人动过就撤掉；之后有人写过字就留着', () => {
  const before = board(note('a', 0));
  const after = board(note('a', 0), note('n', 400));
  const diff = diffBoardContents(before, after);
  assert.deepEqual(go(diff, after, 'backward').elements.map((e) => e.id), ['a']);
  assert.deepEqual(pick(go(diff, patch(after, 'n', { text: '后来写的' }), 'backward'), 'text').n, ['后来写的']);
});

test('采纳删掉的元素：撤销放回来；采纳改过的元素后来被删了，撤销不把它救回来', () => {
  const before = board(note('a', 0), note('b', 200));
  const after = without(patch(before, 'a', { x: 40 }), 'b');
  const diff = diffBoardContents(before, after);
  assert.deepEqual(pick(go(diff, after, 'backward'), 'x'), { a: [0], b: [200] });
  assert.deepEqual(pick(go(diff, without(after, 'a'), 'backward'), 'x'), { b: [200] });
});

const row = (ids) => board(...[...ids].map((id, index) => note(id, index * 200)));
const arranged = (content, ids) => ({ ...content, elements: [...ids].map((id) => content.elements.find((e) => e.id === id)) });
const orderOf = (content) => content.elements.map((e) => e.id).join('');

// 采纳前 → 采纳后 → 后来 → 撤销应得。
for (const [before, after, later, undone, why] of [
  ['abc', 'bac', 'bac', 'abc', '之后没人动过'],
  ['abc', 'bac', 'cba', 'cab', '别人把第三个挪到最前'],
  ['abcdef', 'fabcde', 'fbcdea', 'bcdefa', '挪了一个到最前，别人又把另一个挪到最后'],
  ['abcdef', 'fedcba', 'fedcba', 'abcdef', '整个倒过来'],
  ['abcde', 'edcba', 'edcba', 'abcde', '整个倒过来，正中那个位置没变'],
  ['abcd', 'bacd', 'acbd', 'acbd', '挪过的那个后来又被别人挪了：留着别人的'],
  ['abc', 'cab', 'ca', 'ac', '邻居后来被删了'],
  ['abcd', 'adcb', 'abcd', 'abcd', '别人已经全放回去了：不再动'],
  ['abcdefg', 'defgabc', 'abdefgc', 'abcdefg', '挪了三个，别人放回去两个：剩下那个照退'],
]) {
  test(`采纳改了先后，撤销只放回真挪过的：${why}（${before} → ${after} → ${later}）`, () => {
    const was = row(before);
    const is = arranged(was, after);
    const diff = diffAdoption(was, is, new Set());
    const back = go(diff, arranged(was, later), 'back');
    assert.equal(orderOf(back), undone);
    if (later === after) assert.equal(orderOf(go(diff, back, 'forward')), after);
  });
}

test('采纳改了一个的字、挪了另一个：只有挪的那个算挪过；不重排别人的', () => {
  const was = row('abcd');
  const is = arranged(patch(was, 'c', { text: '改过' }), 'dabc');
  const diff = diffAdoption(was, is, new Set(['c']));
  assert.deepEqual([...diff.order.ids], ['d']);
  const back = go(diff, arranged(is, 'dcab'), 'back');
  assert.equal(back.elements.find((e) => e.id === 'c').text, 'c');
  assert.equal(orderOf(back), 'cabd'); // d 放回 b 的后面：c 后来被人挪了，不拿它当邻居
});

test('采纳一连串随机的先后、增减，之后没人动过：撤销、重做都一模一样', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const shuffled = (list) => list.map((one) => [random(1000), one]).sort((a, b) => a[0] - b[0]).map(([, one]) => one);
  for (let round = 0; round < 300; round += 1) {
    const all = [...'abcdefgh'];
    const was = row(shuffled(all).slice(0, 3 + random(5)));
    const is = arranged(row(all), shuffled(all).slice(0, 3 + random(5)));
    const common = { ...is, elements: is.elements.map((e) => was.elements.find((one) => one.id === e.id) ?? e) };
    const ids = new Set(all.filter((id) => orderOf(was).includes(id) !== orderOf(common).includes(id)));
    const diff = diffAdoption(was, common, ids);
    if (!diff) continue;
    const back = go(diff, common, 'back');
    assert.equal(orderOf(back), orderOf(was));
    assert.equal(orderOf(go(diff, back, 'forward')), orderOf(common));
  }
});
