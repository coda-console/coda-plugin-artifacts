// 换到别的文件再回来停在哪（vendor/…/markdown-editor/src/whereabouts.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { comeBack, createWhereabouts, stayOf } from '../vendor/open-artifacts/packages/markdown-editor/src/whereabouts.ts';

const doc = (from, to) => Array.from({ length: to - from + 1 }, (_, n) => `第 ${from + n} 段\n`).join('\n');
/** 回来时摆的是哪一行、多高。 */
const spot = (places, scope, text) => {
  const found = places.back(scope, text);
  return found && [text.slice(found.at).split('\n')[0], found.y];
};

test('换到别的文件再回来：眼前头一行摆回原来那么高，各份记各份的', () => {
  const places = createWhereabouts();
  const text = doc(1, 50);
  assert.equal(places.back('甲', text), null, '没来过从头看起');
  places.leave('甲', text, 41.5, (at) => (at === text.indexOf('第 21 段') ? -12 : 999));
  places.leave('乙', text, 12, () => 30); // 空行：认下面头一个有字的
  assert.deepEqual(spot(places, '甲', text), ['第 21 段', -12]);
  assert.deepEqual(spot(places, '乙', text), ['第 7 段', 30]);
  places.leave('甲', text, 1, () => 0);
  assert.equal(places.back('甲', text), null, '回到顶上再离开，下次也在顶上');
  places.leave('丙', '一\n\n\n', 3, () => 5); // 下面没有字了：认上面最后一个
  assert.deepEqual(spot(places, '丙', '一\n\n\n'), ['一', 5]);
  places.leave('丁', '\n\n\n', 3, () => 5);
  assert.equal(places.back('丁', '\n\n\n'), null);
});

test('离开时上面多了、少了几行：跟着那一行的字走；那一行被改了按行号；短了停在末尾', () => {
  const places = createWhereabouts();
  const text = doc(1, 50);
  places.leave('甲', text, 41, () => 0);
  assert.deepEqual(spot(places, '甲', `新的一段\n\n${text}`), ['第 21 段', 0]);
  assert.deepEqual(spot(places, '甲', doc(6, 50)), ['第 21 段', 0]);
  assert.deepEqual(spot(places, '甲', text.replace('第 21 段', '改过了')), ['改过了', 0]);
  assert.deepEqual(spot(places, '甲', '只剩一行'), ['只剩一行', 0]);
  // 同样的字有好几处：认离得最近的。
  const same = Array.from({ length: 40 }, () => '- 待办').join('\n');
  places.leave('乙', same, 20, () => 0);
  assert.equal(places.back('乙', same).at, 19 * 5);
});

test('写给宿主记着的：第几行、写着什么、离顶上几成屏高；换了大小的屏幕上摆在一样的几成', () => {
  const text = doc(1, 50);
  const sheet = (tall, line, y) => {
    const put = [];
    return { put: (at, to) => put.push([text.slice(at).split('\n')[0], to]), done: put, reading: () => line, box: () => ({ top: 40 + y, bottom: 0, left: 0, right: 0 }), scroller: { clientHeight: tall, getBoundingClientRect: () => ({ top: 40 }) } };
  };
  const stay = stayOf(text, sheet(800, 41.5, 200), null);
  assert.deepEqual(stay, { row: 40, words: '第 21 段', y: 0.25 });
  const phone = sheet(400, 1, 0);
  comeBack(stay, text, phone);
  assert.deepEqual(phone.done, [['第 21 段', 40 + 100]]);
  assert.deepEqual(stayOf(text, sheet(800, 1, 0), null), {}, '在最顶上：说得出，没有哪一行');
  assert.equal(stayOf(text, sheet(0, 41, 0), null), null, '收着的说不出');
  for (const bad of [{}, { row: -1, y: 0 }, { row: 1.5, y: 0 }, { row: 3 }, { row: 3, words: 1, y: 'x' }]) comeBack(bad, text, phone);
  assert.equal(phone.done.length, 1, '写坏了的不动');
  // 很长的一行只记开头，认的时候也只比开头。
  const long = `头\n\n${'长'.repeat(500)}\n\n${'短'.repeat(500)}`;
  const one = stayOf(long, sheet(800, 5, 0), null);
  assert.ok(JSON.stringify(one).length < 200);
  const back = [];
  comeBack(one, `新的\n\n${long}`, { put: (at) => back.push(at), scroller: phone.scroller });
  assert.equal(`新的\n\n${long}`[back[0]], '短');
});
