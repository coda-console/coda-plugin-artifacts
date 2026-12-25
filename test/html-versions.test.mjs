// 看网页的旧版本：和现在比（lib/html/compare.mjs）、恢复这一样（lib/html/put-back.mjs）。随机的那几个和只按记号跟踪的笨办法（support/html-model.mjs）比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { compare } from '../plugin/lib/html/compare.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { putBack } from '../plugin/lib/html/put-back.mjs';
import { CHANGES, all, change, judge, modelOf, write } from './support/html-model.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 250);
const SEED = Number(process.env.SEED ?? 1);

const page = (body, head = '<title>题</title><style>\n.a { color: red }\n.b { color: blue }\n</style>') => `<!doctype html>\n<html><head>${head}</head><body>\n${body}\n<script>\nlet n = 1;\ndraw(n);\n</script>\n</body></html>\n`;
const CARDS = page('<h1>露营</h1>\n<div class="cards"><article><h3>轻装</h3><p>两天一夜，自己带水。</p></article><article><h3>家庭</h3><p>营地有热水和厨房。</p></article></div>\n<p>先到<b>先得</b>。</p>');
const at = (text, needle) => pageOf(text).elements.find((one) => one.start === text.indexOf(needle)).n;
const shown = (before, after) => {
  const { parts, ...rest } = compare(before, after);
  const page = pageOf(before);
  return { parts: parts.map((n) => before.slice(page.elements[n].start, page.elements[n].end)), ...Object.fromEntries(Object.entries(rest).filter(([, n]) => n > 0)) };
};

test('和现在比：描的是最里面说得清的一样；一段话里只改了加粗的字也算这一段', () => {
  assert.deepEqual(shown(CARDS, CARDS), { parts: [] });
  assert.deepEqual(shown(CARDS, CARDS.replace('自己带水', '有水')), { parts: ['<p>两天一夜，自己带水。</p>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('先得', '有位')), { parts: ['<p>先到<b>先得</b>。</p>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<article><h3>家庭', '<article class="on"><h3>家庭')), { parts: ['<article><h3>家庭</h3><p>营地有热水和厨房。</p></article>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<h1>', '<h1 >\n').replace('<div class="cards">', '<div class="cards">\n  ')), { parts: [], others: 1 }, '只动了空白：画面上没有哪一样变了，也不说成一样');
});

test('和现在比：现在没了的描出来，现在才有的数个数；看不见的各数各的，挨着的几行算一处', () => {
  assert.deepEqual(shown(CARDS, CARDS.replace(/<article><h3>轻装.*?<\/article>/, '')), { parts: ['<article><h3>轻装</h3><p>两天一夜，自己带水。</p></article>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<p>先到', '<h2>报名</h2><p>先到')), { parts: [], added: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('red', 'green').replace('blue', 'black')), { parts: [], styles: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('red', 'green').replace('let n = 1', 'let n = 2')), { parts: [], styles: 1, scripts: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('let n = 1;', 'let n = 1;\nlet m = 2;').replace('draw(n);', 'draw(n);\ndraw(m);')), { parts: [], scripts: 2 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<title>题', '<title>新题')), { parts: [], others: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<body>', '<body class="dark">')), { parts: [], others: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<style>', '<link rel="stylesheet" href="a.css"><style>')), { parts: [], styles: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<script>', '<!-- 记一句 --><script>')), { parts: [], others: 1 });
  assert.deepEqual(shown('没有标签的一段字', '没有标签的一句话'), { parts: [], others: 1 });
  assert.deepEqual(shown('', '<p>新的</p>'), { parts: [], added: 1 });
});

const back = (old, now, needle) => putBack(old, now, at(old, needle));

test('恢复这一样：只换那一段，别处一个字节不动；现在的换行写法照旧', () => {
  const now = CARDS.replace('两天一夜，自己带水。', '两天一夜，水管够。').replace('<h1>露营', '<h1>秋天露营');
  assert.deepEqual(back(CARDS, now, '<p>两天'), { how: 'write', text: CARDS.replace('<h1>露营', '<h1>秋天露营'), was: '<p>两天一夜，水管够。</p>' });
  assert.equal(back(CARDS, now, '<p>营地').how, 'same');
  const long = CARDS.replace('<p>两天', '<p>\n两天');
  assert.equal(back(long, now.replaceAll('\n', '\r\n'), '<p>\n两天').text, long.replace('<h1>露营', '<h1>秋天露营').replaceAll('\n', '\r\n'));
});

test('恢复这一样：整页、body 不给；没了的、猜的不换；没写结束标签、换上去会吃进后面的不换', () => {
  assert.equal(back(CARDS, CARDS.replace('露营', '出海'), '<body>').how, 'whole');
  assert.equal(back(CARDS, CARDS.replace('露营', '出海'), '<html>').how, 'whole');
  assert.equal(back(CARDS, CARDS.replace(/<div class="cards">.*?<\/div>/, ''), '<p>两天').how, 'unsure');
  assert.equal(putBack(CARDS, CARDS, 9999).how, 'unsure');
  const open = '<!doctype html><body><p id="a">第一段原来的字在这里<div>隔开</div></body>';
  const next = '<!doctype html><body><p id="a">第一段改过的字在这里</p>后面还有字<div>隔开</div></body>';
  assert.equal(back(open, next, '<p id="a">').how, 'unsure', '没有结束标签的那一段会把后面的字也吃进去');
  const nested = '<!doctype html><body><a href="1"><h3 id="a"><a href="2">原来的字</h3><p>末尾</p></body>';
  assert.equal(back(nested, nested.replace('<a href="2">原来', '现在'), '<h3').how, 'unsure', '链接里套着链接：换上去，外面那一个就提前结束了');
});

test('写得不规矩的网页也答得出，不抛错：表格里直接写表单的、注释没写完的', () => {
  const table = '<!doctype html><body><table><form action="/a"><tr><td id="a">两天一夜</td></tr></form></table></body>';
  const next = table.replace('/a', '/b').replace('两天', '三天');
  for (const one of pageOf(table).elements) {
    assert.ok(one.end >= one.tagEnd, one.tag);
    putBack(table, next, one.n);
  }
  assert.equal(back(table, next, '<td').text, table.replace('/a', '/b'));
  for (const one of pageOf('<!doctype html><body><template><p><!--').elements) assert.equal(putBack('<!doctype html><body><template><p><!--', CARDS, one.n).how === 'write', false);
});

/** 一轮：造一页，改一处或几处。 */
function* rounds(kind, count) {
  for (let n = 0; n < ROUNDS; n += 1) {
    const seed = kind * 100_000_000 + SEED * 100_000 + n;
    const rng = random(seed);
    const model = modelOf(rng);
    const style = { pretty: rng.next() < 0.6, crlf: rng.next() < 0.2, quote: rng.next() < 0.8 ? '"' : "'" };
    const before = write(model.page, style);
    const parents = new Map(all(model.page).map(({ node, parent }) => [node.mark, parent?.mark ?? null]));
    const did = [];
    for (let i = 0; i < count(rng); i += 1) {
      const name = rng.pick(CHANGES);
      const made = change(model, name);
      if (made) did.push({ ...made, name });
    }
    const after = write(model.page, style);
    if (did.length > 0) yield { seed, before, after, did, parents };
  }
}

test('随机：文件不一样就说得出不一样；动过的那一样，它自己、它外面或里面的一样总有一个被描出来，没动过的不描', () => {
  let [seen, none] = [0, 0];
  for (const { seed, before, after, did } of rounds(1, () => 1)) {
    const found = compare(before.text, after.text);
    const about = `种子 ${seed}，${did[0].name}\n${before.text}\n→\n${after.text}`;
    if (before.text === after.text) {
      assert.deepEqual(found, { parts: [], added: 0, styles: 0, scripts: 0, others: 0 }, about);
      continue;
    }
    const { elements } = pageOf(before.text);
    const told = found.parts.length + found.added + found.styles + found.scripts + found.others;
    assert.ok(told > 0, about);
    const spans = found.parts.map((n) => [elements[n].start, elements[n].end]);
    const squeezed = (from, mark) => from.text.slice(...from.spans.get(mark)).replace(/\s+|<\/(?:li|p|td|tr)>/g, '');
    if (['text', 'attrs'].includes(did[0].name)) {
      const changed = [...before.spans].filter(([mark]) => after.spans.has(mark) && squeezed(before, mark) !== squeezed(after, mark));
      if (changed.length === 0) continue;
      // 真变了的几样一层套一层，最里面的那一样就是改到的。
      const [, [start, end]] = changed.reduce((a, b) => (b[1][1] - b[1][0] < a[1][1] - a[1][0] ? b : a));
      if (found.scripts > 0 && spans.length === 0) { none += 1; continue; } // 改在 <template> 里
      assert.ok(spans.some(([a, b]) => a <= start && b >= end), `改到的没描\n${about}`);
      assert.equal(spans.length, 1, `只改了一处却描了 ${spans.length} 样\n${about}`);
      seen += 1;
    }
    if (did[0].name === 'insert') assert.ok(found.parts.length <= 1 && (found.added > 0 || found.scripts + found.others > 0), about); // 加的也可能是注释、模板
  }
  assert.ok(seen > ROUNDS / 20 && none < seen, `${seen}、${none}`);
});

test('随机：换回去的那一样就是那时的样子，别处一个字节不动；换错地方的极少，拿不准的不换', (t) => {
  const count = { write: 0, wrong: 0, same: 0, unsure: 0, whole: 0 };
  for (const { seed, before, after, did } of rounds(2, (rng) => 1 + rng.int(3))) {
    if (before.text === after.text) continue;
    const old = pageOf(before.text);
    const placesOf = judge(before, after, did.flatMap((one) => one.copies));
    for (const [mark, start] of before.at) {
      const { n, end, hash } = old.starts.get(start);
      const found = putBack(before.text, after.text, n);
      count[found.how] += 1;
      if (found.how !== 'write') continue;
      const about = `种子 ${seed}，${did.map((one) => one.name)}，记号 ${mark}\n${before.text.slice(start, end)}\n→\n${after.text}`;
      // 笨办法：从结果里把那一段拿掉、放回原来的，要一个字节不差就是现在这份。
      const piece = before.text.slice(start, end);
      const spots = [...after.text.matchAll(/</g)].map((one) => one.index).filter((from) => found.text === after.text.slice(0, from) + piece + after.text.slice(from + found.was.length) && after.text.startsWith(found.was, from));
      assert.ok(spots.length > 0, `别处也动了\n${about}`);
      assert.ok(pageOf(found.text).byHash.get(hash)?.length > 0, about);
      assert.equal(pageOf(found.text).elements.length, pageOf(after.text).elements.length - pageOf(found.was).elements.filter((one) => one.start < found.was.length).length + pageOf(piece).elements.length, about);
      // 外面多包了一层一模一样的壳：换掉外面那层，和「拆掉多包的那层」写出来一个字不差，不算换错。
      const bare = (text) => text.replace(/\s+/g, '');
      if (!spots.some((from) => placesOf(mark).includes(from)) && !bare(found.was).includes(bare(piece))) count.wrong += 1;
      // 再问一次：已经一样了。
      if (spots.length === 1) assert.ok(['same', 'unsure'].includes(putBack(before.text, found.text, n).how), about);
    }
  }
  t.diagnostic(JSON.stringify(count));
  assert.ok(count.write > ROUNDS && count.wrong < 0.025 * count.write);
});
