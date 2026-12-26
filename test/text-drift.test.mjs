// 批注的位置照版本记录推（plugin/lib/text/drift.mjs）：平移、认回来、恢复到以前一版、什么时候标「推的」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fits, makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { anchorIn, changeOf, drift, placeOf, segments, slide } from '../plugin/lib/text/drift.mjs';
import { random } from './support/random.mjs';

const on = (text, quote, from = 0) => {
  const start = text.indexOf(quote, from);
  assert.ok(start >= 0, quote);
  return saying(makeAnchor(text, start, start + quote.length), quote);
};
const says = (text, anchor) => {
  const at = placeOf(text, anchor);
  return at && text.slice(at.start, at.end);
};
/** 一版一版走过去。 */
const walk = (anchor, ...texts) => texts.slice(1).reduce((one, text, n) => drift(one, changeOf(texts[n], text)).anchor, anchor);
const DOC = '# 说明\n\n先看首页有没有红点。每周五填一次周报。\n\n- 预算三万以内不用批\n- 遇到报错先重启\n';

test('改动在外面：只有起点变；没动过的原样回来，不算碰到', () => {
  const anchor = on(DOC, '遇到报错先重启');
  const after = `附注。\n${DOC}`;
  const moved = drift(anchor, changeOf(DOC, after));
  assert.deepEqual(moved, { anchor: { ...anchor, prefix: moved.anchor.prefix, start: anchor.start + 4 }, touched: false });
  assert.equal(drift(anchor, changeOf(DOC, DOC)).anchor, anchor);
  const tail = drift(on(DOC, '说明'), changeOf(DOC, `${DOC}又一行\n`));
  assert.equal(tail.touched, false);
});

test('改动在里面：跟着伸缩；整段换掉的跟到换成的字；没了记 lost，引文留着没之前的样子', () => {
  const anchor = on(DOC, '每周五填一次周报');
  const next = DOC.replace('周五', '周一');
  assert.deepEqual([says(next, walk(anchor, DOC, next)), drift(anchor, changeOf(DOC, next)).touched], ['每周一填一次周报', true]);
  const gone = DOC.replace('每周五填一次周报。', '');
  const { anchor: lost, touched } = drift(anchor, changeOf(DOC, gone));
  assert.deepEqual([lost.lost, lost.quote, lost.said, touched, says(gone, lost)], [true, '每周五填一次周报', '每周五填一次周报', true, null]);
  const same = drift(lost, changeOf(gone, `${gone}又一行\n`));
  assert.deepEqual([same.anchor, same.touched], [lost, false], '早就没了，别处的改动不算碰到');
});

test('没了以后：原样只回来一份就认回来；两份、只像不是的不认；太短的不认', () => {
  const quote = '每周五填一次周报';
  const gone = DOC.replace(`${quote}。`, '');
  const lost = walk(on(DOC, quote), DOC, gone);
  assert.equal(says(`${gone}${quote}\n`, walk(lost, gone, `${gone}${quote}\n`)), quote);
  for (const more of [`${quote}\n${quote}\n`, '每周六填一次周报\n']) assert.equal(walk(lost, gone, gone + more).lost, true, more);
  const short = '一：批\n二：可\n';
  const cut = '二：可\n';
  assert.equal(walk(on(short, '批'), short, cut, `${cut}另批\n`).lost, true);
});

test('整份恢复到以前某一版：用那一版的位置，哪怕同样的话有好几处', () => {
  const twice = '甲：再看一遍说明。\n乙：再看一遍说明。\n丙：先发。\n';
  const second = on(twice, '再看一遍说明', 10);
  const [other, cut] = ['丙：先发。\n甲：再看一遍说明。\n', '丙：先发。\n'];
  const back = walk(second, twice, other, cut, twice);
  assert.equal(placeOf(twice, back)?.start, second.start);
  assert.ok(back.at.was.length <= 4);
});

test('写的人说得准就用他的：同样的字删哪一份、哪一句改写成了哪几句', () => {
  const before = '再看一遍。再看一遍。\n';
  const after = '再看一遍。\n';
  const first = on(before, '再看一遍');
  assert.equal(drift(first, changeOf(before, after, { s: [[0, 5, 0]], actor: 'person' })).anchor.lost, true);
  assert.equal(placeOf(after, drift(first, changeOf(before, after, { s: [[5, 10, 0]], actor: 'person' })).anchor)?.start, 0);
  const [one, other] = ['每周五填一次周报。', '出差的票统一订。库存低了要说。'];
  const text = `${one}\n尾巴\n`;
  const next = `${other}\n尾巴\n`;
  const { anchor } = drift(on(text, one), changeOf(text, next, { s: [[0, one.length, other.length]], actor: 'agent' }));
  assert.deepEqual([says(next, anchor)?.replace(/。$/, ''), anchor.at?.soft], [other.replace(/。$/, ''), undefined], '助手把一句整个换成两句');
});

test('标「推的」：比两份文字换算来的标；写的人说得准的、凭自己那一句认准的不标；推过的一直带着，认准了才去掉', () => {
  const quote = '每周五填一次周报';
  const next = DOC.replace(quote, '每周一交周报');
  const soft = walk(on(DOC, quote), DOC, next);
  assert.equal(soft.at.soft, true);
  const at = DOC.indexOf(quote);
  assert.equal(drift(on(DOC, quote), changeOf(DOC, next, { s: [[at, at + quote.length, 6]], actor: 'person' })).anchor.at?.soft, undefined);
  const later = `附注。\n${next}`;
  assert.equal(walk(soft, next, later).at.soft, true);
  // 挪到别的行去了：那一句改前改后都只有一份，是它。
  const moved = later.replace('每周一交周报。', '').replace('尾', '') + '每周一交周报。\n';
  assert.deepEqual([says(moved, walk(soft, next, later, moved)), walk(soft, next, later, moved).at.soft], ['每周一交周报', undefined]);
});

test('一模一样的行多了、少了：说不清哪行是它，标「推的」', () => {
  const row = '- 预算三万以内不用批\n';
  const twice = DOC.replace(row, row + row);
  assert.equal(walk(on(DOC, '三万'), DOC, twice).at.soft, true);
  assert.equal(walk(on(twice, '三万'), twice, DOC).at.soft, true);
  assert.equal(walk(on(twice, '三万'), twice, `${twice}尾巴\n`).at?.soft, undefined);
  // 一份在两处改了几个字、别处又添了一份：还是一样多，说得清。
  const line = '周五上线以后要再观察三天才算完。\n';
  const other = line.replace('五', '六').replace('三', '五');
  assert.equal(walk(on(`开头。\n${line}`, '周五上线'), `开头。\n${line}中间一行。\n${line}末尾。\n`, `开头。\n${line}中间一行。\n${other}末尾。\n${line}`).at?.soft, undefined);
});

test('删掉一句、挨着的一句开头是同样的字：删的是它，不是隔壁那几个字', () => {
  const before = '# 发布\n\n可以发布了。可以发布了吗。\n';
  assert.equal(walk(on(before, '可以发布了'), before, '# 发布\n\n可以发布了吗。\n').lost, true);
});

test('只换了半个词：没换的那半个不算换掉的', () => {
  const [before, after] = ['Check the log first.\n', 'Check ⟦a⟧he log first.\n'];
  assert.equal(says(after, walk(on(before, 'he log'), before, after)), 'he log');
});

test('照一份文字换锚：对得上的原样回来，别处多了字的重新建，认不出的 null，原话都带着', () => {
  const anchor = on(DOC, '每周五填一次周报');
  assert.equal(anchorIn(DOC, anchor), anchor);
  const next = `附注。\n${DOC.replace('红点', '红色的点')}`;
  const made = anchorIn(next, anchor);
  assert.ok(fits(next, made) && made.said === anchor.said);
  assert.equal(anchorIn('全不相干。\n', anchor), null);
});

test('记的太长也放得进批注的位置', () => {
  const long = `${'"'.repeat(900)}甲`;
  const texts = Array.from({ length: 8 }, (_, n) => `${n}：${long}${'"'.repeat(n)}乙\n尾巴\n`);
  const anchor = walk(on(texts[0], texts[0].slice(0, -4)), ...texts, '尾巴\n');
  assert.ok(JSON.stringify({ text: anchor }).length < 4096, `${JSON.stringify({ text: anchor }).length}`);
});

test('随机：比出来的几处套回去正好是新文字；平移不会跑到外头', () => {
  const r = random(31);
  const words = ['甲', '乙', '。', '，', '\n', ' ', 'word', '| ', '😀', '再看一遍'];
  const some = (n) => Array.from({ length: n }, () => r.pick(words)).join('');
  for (let round = 0; round < 600; round += 1) {
    const before = some(r.int(40));
    let after = before;
    for (let n = 1 + r.int(4); n > 0; n -= 1) {
      const [a, b] = [r.int(after.length + 1), r.int(after.length + 1)].sort((x, y) => x - y);
      after = after.slice(0, a) + some(r.int(5)) + after.slice(r.int(3) === 0 ? b : a);
    }
    let [out, at] = ['', 0];
    for (const one of segments(before, after)) {
      out += before.slice(at, one.oldStart) + after.slice(one.newStart, one.newEnd);
      assert.equal(out.length, one.newEnd, JSON.stringify([before, after]));
      at = one.oldEnd;
    }
    assert.equal(out + before.slice(at), after, JSON.stringify([before, after]));
    if (before.length < 2) continue;
    const start = r.int(before.length - 1);
    const there = slide(before, after, { start, end: start + 1 + r.int(before.length - start - 1) });
    assert.ok(there === null || (there.start >= 0 && there.end > there.start && there.end <= after.length));
  }
});

test('几千行每行都改了：一行对一行地推，不把整份圈成一段，行数也变了一样', () => {
  const rows = (n, word) => Array.from({ length: n }, (_, i) => `- 第 ${i} 件事，${word}开始。\n`).join('');
  const [before, after] = [rows(6000, '三点'), rows(6000, '三点半')];
  const quote = '第 4321 件事';
  assert.equal(says(after, walk(on(before, quote), before, after)), quote);
  assert.equal(says(after, walk(on(before, '三点', before.indexOf(quote)), before, after)), '三点');
  const more = rows(6003, '四点整');
  assert.equal(says(more, walk(on(before, quote), before, more)), quote);
  const { start, length = 0, quote: words } = walk(on(before, '三点开始', before.indexOf(quote)), before, more);
  assert.ok(more.slice(start - 14, start + 6).includes(quote) && words.length + length < 10, words);
});

test('整份写成一行、一行特别长：只看它前后几千字，照样跟得住，也认得回来', () => {
  const page = Array.from({ length: 3000 }, (_, i) => `第 ${i} 件事三点开始。`).join('');
  const quote = '第 2000 件事';
  const anchor = on(page, quote);
  assert.equal(says(`新${page}`, walk(anchor, page, `新${page}`)), quote);
  const cut = page.replace(`${quote}三点开始。`, '');
  const lost = walk(anchor, page, cut);
  assert.equal(lost.lost, true);
  assert.ok(JSON.stringify(lost).length < 3600);
  assert.equal(says(page, walk(lost, cut, page)), quote);
});
