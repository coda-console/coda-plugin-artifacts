// 锚上的原话（said）和「改掉了」（lost）：跟着锚走，认回的条件，发布过的旧锚不受影响。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carry, isAnchor, makeAnchor, SAID, saidBefore, saying } from '../plugin/lib/text/anchor.mjs';
import { anchorIn, changeOf, drift, placeOf } from '../plugin/lib/text/drift.mjs';

const make = (text, words, nth = 1) => {
  let start = -1;
  for (let i = 0; i < nth; i += 1) start = text.indexOf(words, start + 1);
  return saying(makeAnchor(text, start, start + words.length), words);
};
const step = (anchor, before, after) => drift(anchor, changeOf(before, after)).anchor;
const words = (text, anchor) => {
  const found = placeOf(text, anchor);
  return found && text.slice(found.start, found.end);
};

test('原话跟着锚走；改写过的认得出原来说的是什么', () => {
  const a = make('我们打算下周三发版', '下周三');
  const next = step(a, '我们打算下周三发版', '我们打算尽快发版');
  assert.equal(words('我们打算尽快发版', next), '尽快');
  assert.equal(next.said, '下周三');
  assert.equal(saidBefore(next, '尽快'), '下周三');
  assert.equal(saidBefore(next, '下周三'), null);
  assert.equal(step(a, '我们打算下周三发版', '附注\n我们打算下周三发版').said, '下周三');
});

test('没记过原话的锚，锚里的引文就是原话：现在的字不一样就带上；换锚之前先把引文记下，不把挪过去的字记成原话', () => {
  const [v1, v2] = ['我们打算下周三发版', '我们打算尽快发版'];
  const old = makeAnchor(v1, 4, 7);
  assert.equal(saidBefore(old, '下周三'), null);
  assert.equal(saidBefore(old, '尽快'), '下周三');
  const next = step(old, v1, v2);
  assert.equal(next.said, '下周三');
  assert.equal(saidBefore(next, '尽快'), '下周三');
  assert.equal(saidBefore(step(next, v2, v1), '下周三'), null, '改回去就不说了');
  const lost = step(old, v1, '我们打算发版');
  assert.deepEqual([lost.lost, lost.said], [true, '下周三']);
  // 只照现在的字重认（不知道改之前）：认到改过的那句上，记的还是引文。
  const sentence = '开头先放一句铺垫的话。我们打算在下周三晚上发版，先发给内部的人。结尾再放一句收束的话。';
  const changed = sentence.replace('下周三晚上', '下周四晚上');
  const at = sentence.indexOf('我们');
  const whole = makeAnchor(sentence, at, sentence.indexOf('。结尾再'));
  const again = anchorIn(changed, whole);
  assert.notEqual(again, null);
  assert.equal(again.said, whole.quote);
  assert.equal(saidBefore(again, changed.slice(again.start, again.start + again.quote.length)), whole.quote);
});

test('超长又没记过原话的：原话是开头加末尾；两头和长度都没变就是一样（换行写法不同也是），变了换锚时记下全文', () => {
  const long = `${'甲'.repeat(700)}\n${'乙'.repeat(700)}`;
  const before = `开头\n${long}\n结尾`;
  const old = makeAnchor(before, 3, 3 + long.length);
  assert.ok(old.tail !== undefined && old.said === undefined);
  assert.equal(saidBefore(old, long), null);
  const crlf = before.replaceAll('\n', '\r\n');
  assert.equal(saidBefore(makeAnchor(crlf, 4, 4 + long.length + 1), long), null);
  const changed = `${long.slice(0, -1)}丙`;
  assert.equal(saidBefore(old, changed), `${old.quote}…${old.tail}`);
  const next = step(old, before, before.replace(long, changed));
  assert.ok(next.saidMore !== undefined);
  assert.equal(saidBefore(next, changed), next.said);
  assert.equal(saidBefore(step(next, before.replace(long, changed), before), long), null, '改回去就不说了');
  // 页面换锚时手上没有原来的全文：短的照引文记，超长的不记（记开头加末尾的话，以后原样改回来也认不出是一样的）。
  assert.equal(carry(old, makeAnchor('别的字', 0, 3)).said, undefined);
  assert.equal(carry(old, makeAnchor('别的字', 0, 3), '对不上两头的').said, undefined);
  assert.equal(carry(makeAnchor('我们打算下周三发版', 4, 7), makeAnchor('别的字', 0, 3)).said, '下周三');
});

test('很长的原话只记开头，后面改了照样认得出；引文加原话放得进批注的位置', () => {
  const long = `${'甲'.repeat(700)}${'乙'.repeat(700)}`;
  const a = make(`开头\n${long}\n结尾`, long);
  assert.ok(a.said.length <= SAID && a.saidMore);
  assert.ok(JSON.stringify({ text: { ...a, lost: true }, part: 'rows/r000000000/c000000000' }).length < 4096);
  assert.equal(saidBefore(a, long), null);
  assert.equal(saidBefore(a, `${long.slice(0, -1)}丙`), a.said);
});

test('认不出的记成改掉了；以后别处写进同样的字不认过去', () => {
  const a = make('待定', '待定');
  const lost = step(a, '待定', '');
  assert.equal(lost.lost, true);
  assert.equal(lost.said, '待定');
  assert.equal(words('暂不待定', lost), null);
  assert.equal(step(lost, '', '暂不待定').lost, true);
  // 恢复到那一版认回来。
  const back = step(lost, '暂不待定', '待定');
  assert.equal(back.lost, undefined);
  assert.equal(words('待定', back), '待定');
});

test('跟过一次改写以后丢了，撤销回到最初认原话', () => {
  const v1 = '前面下周三后面';
  const v2 = '前面尽快后面';
  const a = make(v1, '下周三');
  const followed = step(a, v1, v2);
  const lost = step(followed, v2, '前面后面');
  assert.equal(lost.lost, true);
  const back = step(lost, '前面后面', v1);
  assert.equal(words(v1, back), '下周三');
  assert.equal(back.lost, undefined);
});

test('两行对调不认错行', () => {
  const before = '一：同意\n二：同意';
  const after = '二：同意\n一：同意';
  const a = make(before, '同意', 2);
  assert.equal(placeOf(after, step(a, before, after)).start, after.indexOf('同意'));
});

test('多出来的字段不碍旧算法认它是锚', () => {
  assert.equal(isAnchor({ quote: 'a', prefix: '', suffix: '', start: 0, said: 'a', lost: true, saidMore: '1:x' }), true);
});

test('同一行里有两处一样的字：改这一行别的地方，不算改掉了', () => {
  const before = '同意方案，不同意预算';
  const after = '同意方案，不同意这次的预算';
  const next = step(make(before, '同意'), before, after);
  assert.equal(next.lost, undefined);
  assert.equal(placeOf(after, next).start, 0);
});

test('记的锚在改前的字里就认不出、改后也没有：记成改掉了，原话带着', () => {
  const next = step(make('下周三交', '下周三'), '完全换过', '又换了一版');
  assert.equal(next.lost, true);
  assert.equal(next.said, '下周三');
});

test('引文是整段开头的那个换行：按行比对时不把它当成上一行的，不会算出负的位置', () => {
  const [before, after] = ['\n甲甲', '甲甲\n\n\n\n甲'];
  const next = step(makeAnchor(before, 0, 2), before, after);
  assert.ok(next.lost || placeOf(after, next).start >= 0);
});

test('引文末尾带着换行（改写带来的），那一行挪到了全文最后：没有那个换行了，照样跟过去', () => {
  const [before, after] = ['二：同意\n三：再议', '一：同意\n一：同意\n二：同意'];
  const next = step(makeAnchor(before, 1, 5), before, after);
  assert.equal(words(after, next), '：同意');
  assert.equal(placeOf(after, next).start, after.length - 3);
});
