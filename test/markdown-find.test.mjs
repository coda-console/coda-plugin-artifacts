// 文档里找字（markdown-editor/src/find.ts）：哪几处算、停在第几处。页面上怎么标、怎么滚在测试台里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { createFinder, placesOf } = await editorSource()('markdown-editor/src/find');

/** 一种看法：正文是一串字，`top` 是眼前第几个字。 */
function sheet(text, top = 0) {
  const one = { text, top, places: [], at: null, went: [] };
  return Object.assign(one, {
    seek(words) {
      one.places = placesOf(one.text, words);
      return one.places.map(([from]) => from);
    },
    go(n, sight) {
      one.at = one.places[n]?.[0] ?? null;
      if (sight) one.went.push(one.at);
    },
    sight: () => one.top,
  });
}
const world = (text, top) => {
  const w = { sheet: sheet(text, top), told: 0 };
  w.finder = createFinder(() => w.sheet, () => ({ top: 0, bottom: 100 }), () => void (w.told += 1));
  return w;
};

test('不分大小写，一串空白当一个，记号照字面', () => {
  assert.deepEqual(placesOf('Ab aB', 'AB'), [[0, 2], [3, 5]]);
  assert.deepEqual(placesOf('a  b\na\nb', 'a b'), [[0, 4], [5, 8]]);
  assert.deepEqual(placesOf('a.c abc (x)', ' a.c '), [[0, 3]]);
  assert.deepEqual(placesOf('a-b [x]{2}|$^\\/', '[x]{2}|$^\\/'), [[4, 15]]);
  assert.deepEqual([placesOf('甲乙', ''), placesOf('甲 乙', '  ')], [[], []]);
});

test('随机：和一处一处比过去的笨办法一样', () => {
  for (let seed = 1; seed <= 4000; seed += 1) {
    const rng = random(seed);
    const chars = ['a', 'A', 'b', '甲', '.', '*', '-', '\n'];
    const make = (size) => Array.from({ length: size }, () => rng.pick(chars)).join('');
    const [text, words] = [make(rng.int(30)), make(1 + rng.int(3)).replaceAll('\n', 'b')];
    const wanted = [];
    for (let at = 0; at + words.length <= text.length;) {
      if (text.slice(at, at + words.length).toLowerCase() === words.toLowerCase()) {
        wanted.push([at, at + words.length]);
        at += words.length;
      } else at += 1;
    }
    assert.deepEqual(placesOf(text, words), wanted, `种子 ${seed} ${JSON.stringify([text, words])}`);
  }
});

test('从眼前往下数第一处；接着打字从同一个地方找；前后走到头绕回来', () => {
  const w = world('甲乙 甲丙 甲乙 甲乙', 2);
  assert.deepEqual(w.finder.look('甲'), { at: 2, total: 4 });
  assert.deepEqual(w.finder.look('甲乙'), { at: 2, total: 3 });
  assert.equal(w.sheet.at, 6);
  assert.deepEqual(w.finder.step(1), { at: 3, total: 3 });
  assert.deepEqual(w.finder.step(1), { at: 1, total: 3 });
  assert.deepEqual(w.finder.step(-1), { at: 3, total: 3 });
  assert.deepEqual(w.finder.look('丁'), { at: 0, total: 0 });
  assert.deepEqual(w.finder.step(1), { at: 0, total: 0 });
  assert.equal(w.finder.close(), null);
  assert.deepEqual(w.sheet.places, [], '收起时标着的都去掉');
});

test('正文变了再找一遍：停在原来那一处附近，不滚；换了看法从眼前重新找，前一种里的标记收掉', () => {
  const w = world('甲 甲 甲');
  w.finder.again();
  assert.equal(w.told, 0, '没在找字就不管');
  w.finder.look('甲');
  w.finder.step(1);
  const went = w.sheet.went.length;
  w.sheet.text = '乙 甲 甲 甲 甲';
  w.finder.again();
  assert.deepEqual([w.finder.now(), w.sheet.at, w.sheet.went.length, w.told], [{ at: 1, total: 4 }, 2, went, 1]);
  const before = w.sheet;
  w.sheet = sheet('**甲** 甲', 4);
  w.finder.again();
  assert.deepEqual([before.places, w.finder.now(), w.finder.close()], [[], { at: 2, total: 2 }, 6]);
});
