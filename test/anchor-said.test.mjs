// 锚上的原话（said）和「改掉了」（lost）：跟着锚走，认回的条件，发布过的旧锚不受影响。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { follow, isAnchor, locate, makeAnchor, SAID, saidBefore, saying, step } from '../plugin/lib/text/anchor.mjs';

const make = (text, words, nth = 1) => {
  let start = -1;
  for (let i = 0; i < nth; i += 1) start = text.indexOf(words, start + 1);
  return saying(makeAnchor(text, start, start + words.length), words);
};
const words = (text, anchor) => {
  const found = locate(text, anchor);
  return found && text.slice(found.start, found.end);
};

test('原话跟着锚走；改写过的认得出原来说的是什么', () => {
  const a = make('我们打算下周三发版', '下周三');
  const next = step(a, '我们打算下周三发版', '我们打算尽快发版');
  assert.equal(words('我们打算尽快发版', next), '尽快');
  assert.equal(next.said, '下周三');
  assert.equal(saidBefore(next, '尽快'), '下周三');
  assert.equal(saidBefore(next, '下周三'), null);
  assert.equal(follow(a, '我们打算下周三发版', '附注\n我们打算下周三发版').anchor.said, '下周三');
  // 从前的批注没记原话：换锚以后也不补。
  const old = makeAnchor('我们打算下周三发版', 4, 7);
  assert.equal(step(old, '我们打算下周三发版', '我们打算尽快发版').said, undefined);
  assert.equal(saidBefore(old, '别的'), null);
});

test('很长的原话只记开头，后面改了照样认得出；引文加原话放得进批注的位置', () => {
  const long = `${'甲'.repeat(700)}${'乙'.repeat(700)}`;
  const a = make(`开头\n${long}\n结尾`, long);
  assert.ok(a.said.length <= SAID && a.saidMore);
  assert.ok(JSON.stringify({ text: { ...a, lost: true }, part: 'rows/r000000000/c000000000' }).length < 4096);
  assert.equal(saidBefore(a, long), null);
  assert.equal(saidBefore(a, `${long.slice(0, -1)}丙`), a.said);
});

test('白板的锚不另记当初的前后文', () => {
  assert.equal(step(make('我们打算下周三发版', '下周三'), '我们打算下周三发版', '我们打算尽快发版').home, undefined);
});

test('认不出的记成改掉了；以后别处写进同样的字不认过去', () => {
  const a = make('待定', '待定');
  const lost = step(a, '待定', '');
  assert.equal(lost.lost, true);
  assert.equal(lost.said, '待定');
  assert.equal(words('暂不待定', lost), null);
  assert.equal(step(lost, '', '暂不待定'), null);
  // 改回原样认回来。
  const back = step(lost, '暂不待定', '待定');
  assert.equal(back.lost, undefined);
  assert.equal(words('待定', back), '待定');
});

test('认回要前后文一字不差：「还不好说」里的「好」不算', () => {
  const a = { ...make('好', '好'), lost: true };
  assert.equal(words('还不好说', a), null);
  assert.equal(words('好', a), '好');
  const inside = { ...make('甲方周三交稿', '周三'), lost: true };
  assert.equal(words('甲方周三交稿\n乙', inside), '周三');
  assert.equal(words('甲方周三要交稿', inside), null);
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

test('两行对调不认错行；整段没了不记改掉了', () => {
  const before = '一：同意\n二：同意';
  const after = '二：同意\n一：同意';
  const a = make(before, '同意', 2);
  const next = step(a, before, after) ?? a;
  assert.equal(locate(after, next).start, after.indexOf('同意'));
  assert.equal(step(a, before, null), null);
  assert.equal(step(a, null, before), null);
});

test('多出来的字段不碍旧算法认它是锚', () => {
  assert.equal(isAnchor({ quote: 'a', prefix: '', suffix: '', start: 0, said: 'a', lost: true, saidMore: '1:x' }), true);
});

test('同一行里有两处一样的字：改这一行别的地方，不算改掉了', () => {
  const before = '同意方案，不同意预算';
  const after = '同意方案，不同意这次的预算';
  const next = step(make(before, '同意'), before, after) ?? make(before, '同意');
  assert.equal(next.lost, undefined);
  assert.equal(locate(after, next).start, 0);
});

test('记的锚在改前的字里就认不出、改后也没有：记成改掉了，原话带着', () => {
  const next = step(make('下周三交', '下周三'), '完全换过', '又换了一版');
  assert.equal(next.lost, true);
  assert.equal(next.said, '下周三');
});

test('引文是整段开头的那个换行：按行比对时不把它当成上一行的，不会算出负的位置', () => {
  const [before, after] = ['\n甲甲', '甲甲\n\n\n\n甲'];
  const next = step(makeAnchor(before, 0, 2), before, after);
  assert.ok(next.lost || locate(after, next).start >= 0);
});

test('引文末尾带着换行（改写带来的），那一行挪到了全文最后：没有那个换行了，照样跟过去', () => {
  const [before, after] = ['二：同意\n三：再议', '一：同意\n一：同意\n二：同意'];
  const next = step(makeAnchor(before, 1, 5), before, after);
  assert.equal(words(after, next), '：同意');
  assert.equal(locate(after, next).start, after.length - 3);
});
