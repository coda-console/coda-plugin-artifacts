// 网页的元素锚，随机的：随机造页面、随机改，和只按记号跟踪的笨办法（support/html-model.mjs，不引被测的代码）比。
// 报「准的」必须全对，错挂到别人身上的一个都不许标成准的；推的、猜的给出错的比例。
import assert from 'node:assert/strict';
import test from 'node:test';
import { GRADES, anchorOf, findAnchor, followPlace } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { unixAt } from '../plugin/lib/text/diff.mjs';
import { spansOf } from '../plugin/lib/text/spans.mjs';
import { CHANGES, change, modelOf, judge, write } from './support/html-model.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 250);
const SEED = Number(process.env.SEED ?? 1);
const styleOf = (rng) => ({ pretty: rng.next() < 0.6, crlf: rng.next() < 0.2, quote: rng.next() < 0.8 ? '"' : "'" });

/** 跟一步，看记下的锚在新的这份里认到谁、几分把握。`spans`：知道只换了哪几段的，照版本记录里那样记（换行一律当 \n）。 */
function follow(location, before, after, spans) {
  const [old, now] = [unixAt(before), unixAt(after)];
  const s = spans && spansOf(spans.map((one) => ({ oldStart: old(one.oldStart), oldEnd: old(one.oldEnd), newStart: now(one.newStart), newEnd: now(one.newEnd) })));
  const got = followPlace(location, before, after, s ? { s, actor: 'agent' } : {});
  return { ...findAnchor(after, got.location), location: got.location };
}

function tally() {
  const [right, wrong] = [1, 2].map(() => ({ exact: 0, likely: 0, guess: 0, gone: 0 }));
  let both = 0;
  return {
    right, wrong,
    /**
     * 有两处都说得通还报准的。本来该降把握，只剩一种降不了：抄了一份、又把原来那份的字整段换掉或删掉了，和「内容没动、旁边新写了一块」
     * 写出来一个字不差，这时跟着内容没变的那块。这样的极少，超过万分之五就是别的情形漏了。
     */
    twofold(found, places) {
      if (found.sure === 'exact' && new Set(places).size > 1) both += 1;
    },
    few: () => assert.ok(both <= 10 + 0.0005 * right.exact, `两处都说得通却报准的有 ${both} 个`),
    add(found, places) {
      const ok = found.element ? places.includes(found.element.start) : places.length === 0;
      (ok ? right : wrong)[found.sure] += 1;
      return ok;
    },
    line: (name) => `${name}：${['exact', 'likely', 'guess', 'gone'].map((sure, n) => `${['准的', '推的', '猜的', '没了'][n]} ${right[sure] + wrong[sure]}（错 ${wrong[sure]}）`).join('，')}；两处都说得通却报准的 ${both}`,
  };
}

/** 一轮：造一页，改几处。`changesOf(rng)` 给这一轮的改法。`steps`：接着改几次，一次给一份。 */
function* rounds(kind, changesOf, { steps = 1, restyle = true } = {}) {
  for (let n = 0; n < ROUNDS; n += 1) {
    const seed = kind * 100_000_000 + SEED * 100_000 + n;
    const rng = random(seed);
    const model = modelOf(rng);
    const style = styleOf(rng);
    let before = write(model.page, style);
    const story = [];
    for (let step = 0; step < steps; step += 1) {
      const copies = [];
      const did = [];
      let [region, moved] = [null, undefined];
      for (const name of changesOf(rng)) {
        const made = change(model, name);
        if (made) (did.push(name), copies.push(...made.copies), region = made.parent, moved = made.moved);
      }
      const after = write(model.page, restyle && rng.next() < 0.15 ? styleOf(rng) : style);
      if (after.text !== before.text || steps > 1) story.push({ seed, rng, before, after, copies, did, region, moved });
      before = after;
    }
    if (story.length > 0) yield steps === 1 ? story[0] : story;
  }
}
const some = (rng) => Array.from({ length: 1 + rng.int(3) }, () => rng.pick(CHANGES));
const indexOf = (view, mark) => pageOf(view.text).starts.get(view.at.get(mark)).n;
const explain = ({ seed, did, before, after }, mark, found, places) => `错挂成准的：种子 ${seed}，${did}，记号 ${mark}，应在 ${places}\n${before.text.slice(...before.spans.get(mark))}\n→\n${after.text.slice(found.element.start, found.element.end)}`;

test('造出来的页面：解析器认出的开始标签和模型写下的一个不多、一个不少', () => {
  for (const { seed, before, after } of rounds(0, some)) {
    for (const { text, at } of [before, after]) assert.deepEqual(pageOf(text).elements.map((one) => one.start), [...at.values()].sort((a, b) => a - b), `种子 ${seed}\n${text}`);
  }
});

test('没改过的页面，每个元素建了锚再认回来就是它自己，都是准的；location 不超长', () => {
  for (const { seed, before } of rounds(1, some)) {
    for (const [mark, start] of before.at) {
      const location = anchorOf(before.text, indexOf(before, mark));
      assert.ok(JSON.stringify(location).length <= 4096);
      const found = findAnchor(before.text, location);
      assert.deepEqual([found.sure, found.element.start], ['exact', start], `种子 ${seed}，记号 ${mark}`);
    }
  }
});

test('只有锚、没有旧文字：随机改 1～3 处，报准的全对', (t) => {
  const total = tally();
  const still = { all: 0, exact: 0 };
  for (const round of rounds(2, some)) {
    const { before, after, copies } = round;
    const placesOf = judge(before, after, copies);
    for (const mark of before.at.keys()) {
      const found = findAnchor(after.text, anchorOf(before.text, indexOf(before, mark)));
      const places = placesOf(mark);
      if (!total.add(found, places) && found.sure === 'exact') assert.fail(explain(round, mark, found, places));
      total.twofold(found, places);
      if (after.at.has(mark) && before.text.slice(...before.spans.get(mark)) === after.text.slice(...after.spans.get(mark))) {
        still.all += 1;
        if (found.sure === 'exact') still.exact += 1;
      }
    }
  }
  total.few();
  t.diagnostic(total.line('只凭锚'));
  t.diagnostic(`自己一个字没变的 ${still.all} 个里，报准的 ${(100 * still.exact / still.all).toFixed(1)}%`);
  assert.ok(total.right.exact > 20 * ROUNDS);
  assert.ok(total.wrong.likely < 0.04 * (total.right.likely + total.wrong.likely));
});

test('跟着版本一版一版走：报准的全对；中间哪一版拿不准，只有原来那个锚自己又说得准了才会变回准的', (t) => {
  const total = tally();
  for (const story of rounds(3, some, { steps: 4 })) {
    const held = new Map([...story[0].before.at.keys()].map((mark) => {
      const location = anchorOf(story[0].before.text, indexOf(story[0].before, mark));
      return [mark, { mark, first: location, location, sure: 'exact' }];
    }));
    for (const round of story) {
      const { before, after, copies } = round;
      const markAt = new Map([...after.at].map(([mark, start]) => [start, mark]));
      if (before.text === after.text) { // 一字不差的几个互相换了位置：文件没变，记号按位置重新对上
        for (const one of held.values()) one.mark = markAt.get(before.at.get(one.mark));
        continue;
      }
      const placesOf = judge(before, after, copies);
      for (const [key, one] of held) {
        const found = follow(one.location, before.text, after.text);
        const places = placesOf(one.mark);
        const ok = total.add(found, places);
        if (!ok && found.sure === 'exact') assert.fail(explain(round, one.mark, found, places));
        total.twofold(found, places);
        assert.ok(GRADES.indexOf(found.sure) >= GRADES.indexOf(one.sure) || found.location === one.first, '记的已经不是原来那个锚，还越认越准了');
        assert.ok(JSON.stringify(found.location).length <= 4096);
        // 认对了的接着跟；跟到的是抄出来的那份，记号就换成它的。
        const now = ok && found.element ? markAt.get(found.element.start) : null;
        if (now === null || found.sure === 'guess') held.delete(key);
        else held.set(key, { mark: now, first: one.first, location: found.location, sure: found.sure });
      }
    }
  }
  total.few();
  t.diagnostic(total.line('一版一版跟'));
});

/** 对调、搬走的分成两段换（助手一次给两条替换就是这样）；写出来对不上（缩进、省掉的结束标签跟着变了）回答 null。 */
function twoSpans({ before, after, moved, did }) {
  if (!moved) return null;
  const places = (view) => moved.map((mark) => view.spans.get(mark)).sort((x, y) => x[0] - y[0]);
  const [from, to] = [places(before), places(after)];
  const pairs = did[0] === 'swap' ? from.map((span, n) => [span, to[n]]) : [];
  if (did[0] === 'move') { // 搬走：一处删掉，一处插进来。两处的位置各按另一边的长短换算
    const [[out], [into]] = [from, to];
    const size = into[1] - into[0];
    if (size !== out[1] - out[0]) return null;
    const spot = into[0] <= out[0] ? into[0] : into[0] + size;
    const cut = into[0] <= out[0] ? out[0] + size : out[0];
    pairs.push([out, [cut, cut]], [[spot, spot], into]);
  }
  pairs.sort(([[x]], [[y]]) => x - y);
  let [text, at] = ['', 0];
  for (const [[a, b], [c, d]] of pairs) {
    text += before.text.slice(at, a) + after.text.slice(c, d);
    at = b;
  }
  if (text + before.text.slice(at) !== after.text) return null;
  return pairs.map(([[a, b], [c, d]]) => ({ oldStart: a, oldEnd: b, newStart: c, newEnd: d }));
}

test('知道只换了哪一段（助手的局部替换）：报准的全对，两头随便多带少带几个字都一样', (t) => {
  const total = tally();
  let apart = 0;
  for (const round of rounds(4, (rng) => [rng.pick(CHANGES)], { restyle: false })) {
    const { rng, before, after, copies, region } = round;
    // 换掉的一段：动到的那个元素整个，再从两头随便去掉一些没变的字（助手写的 old 从哪断开都可能）。
    let [[a, b], [c, d]] = [before.spans.get(region), after.spans.get(region)];
    const cutBy = (same) => (rng.next() < 0.3 ? 0 : rng.next() < 0.5 ? same : rng.int(same + 1));
    let same = 0;
    while (a + same < b && c + same < d && before.text[a + same] === after.text[c + same]) same += 1;
    const head = cutBy(same);
    [a, c, same] = [a + head, c + head, 0];
    while (b - same > a && d - same > c && before.text[b - same - 1] === after.text[d - same - 1]) same += 1;
    const tail = cutBy(same);
    const spans = [{ oldStart: a, oldEnd: b - tail, newStart: c, newEnd: d - tail }];
    assert.equal(before.text.slice(0, a) + after.text.slice(c, d - tail) + before.text.slice(b - tail), after.text);
    const judged = judge(before, after, copies);
    // 整个在换掉的那段外面的，一个字没动：位置加上前面多出来的字数就是它。换掉的只在它里面、两个标签都没动到的，也还是它。
    const placesOf = (mark) => {
      const [from, to] = before.spans.get(mark);
      if (to <= a) return [from];
      if (from >= b - tail) return [from + after.text.length - before.text.length];
      const end = `</${/^\w+/.exec(before.text.slice(from + 1))[0]}>`;
      const inside = before.text.indexOf('>', from) < a && to - end.length >= b - tail && before.text.slice(from, to).endsWith(end);
      return inside ? [from, ...judged(mark)] : judged(mark);
    };
    const two = rng.next() < 0.7 ? twoSpans(round) : null;
    if (two) apart += 1;
    for (const mark of before.at.keys()) {
      const found = follow(anchorOf(before.text, indexOf(before, mark)), before.text, after.text, two ?? spans);
      const places = two ? judged(mark) : placesOf(mark);
      total.twofold(found, places);
      if (!total.add(found, places) && found.sure === 'exact') assert.fail(`${JSON.stringify(two ?? spans)}\n${explain(round, mark, found, places)}`);
    }
  }
  assert.ok(apart > 0.02 * ROUNDS, `分两段换的只有 ${apart} 轮`);
  t.diagnostic(`${total.line('知道换了哪段')}；分两段换的 ${apart} 轮`);
  assert.ok(total.right.exact > 20 * ROUNDS);
});
