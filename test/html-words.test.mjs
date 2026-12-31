// 网页里选中的几个字落在源码的哪一段（plugin/lib/html/words.mjs），两个锚是不是同一处（anchor.mjs 的 samePlace）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { kindOf, labelOf } from '../plugin/lib/html/say.mjs';
import { fewIn, plainOf, wordsIn } from '../plugin/lib/html/words.mjs';
import { pageTools, locationOf } from '../plugin/view/host/capabilities/page-comments.mjs';
import { random } from './support/random.mjs';

const PAGE = '<!doctype html><html><body>\n<p id="a">周日<b>下午</b>回，走 A&amp;B，<!-- 藏 -->再走 A&nbsp;&amp;&nbsp;B</p>\n<p>周日回</p><p>周日回</p>\n<div id="app"></div></body></html>';
const of = (text, needle, own = {}) => {
  const { n, tag, words } = pageOf(text).elements.find((one) => one.start === text.indexOf(needle));
  return { n, tag, words, drawn: false, rect: { x: 0, y: 0, width: 300, height: 40 }, size: [300, 40], wide: 700, ...own };
};
const cut = (text, at, words, before = '', after = '') => {
  const found = wordsIn(text, at, { text: words, before, after });
  return found && text.slice(found.start, found.end);
};

test('选中的几个字：中间隔着标签、写成实体、空白不一样、样式变了大小写，都认得出；几处一样的靠前后的字分，分不清、没有的不猜', () => {
  const p = of(PAGE, '<p id');
  assert.equal(cut(PAGE, p, '日 下午回'), '日<b>下午</b>回');
  assert.equal(cut(PAGE, p, '下午'), '下午');
  assert.equal(cut(PAGE, p, 'a&b', '走 ', '，再'), 'A&amp;B');
  assert.equal(cut(PAGE, p, 'A & B', '再走 ', ''), 'A&nbsp;&amp;&nbsp;B');
  assert.equal(cut(PAGE, p, 'A&B'), null, '两处一样，前后没说');
  assert.equal(cut(PAGE, p, '藏'), null, '注释不是看得见的字');
  assert.equal(cut(PAGE, of(PAGE, '<div id', { trail: [['b', 0, 1]] }), '脚本写的'), null);
  assert.equal(cut(PAGE, { ...p, tag: 'h1' }, '下午'), null, '画面是旧的一份');
  const loose = '<p>没写 body 的一页</p><p>第二段</p>';
  assert.equal(cut(loose, { n: -1, tag: 'html', trail: [['body', 0, 1]] }, '一页第二段'), '一页</p><p>第二段');
});

test('选中几个字的锚：叫那几个字，不露出标签；那几个字改没了，最多说「可能是这一处」；同一段字再选一次是同一处', () => {
  const p = of(PAGE, '<p id');
  const anchor = pageTools.words(PAGE, p, { text: '周日下午回', before: '', after: '，走' });
  assert.equal(locationOf(anchor).element.part, true);
  assert.equal(pageTools.label(PAGE, anchor), '「周日下午回」');
  assert.equal(labelOf(PAGE, { ...locationOf(anchor), text: { ...locationOf(anchor).text, quote: '周日<b cla', tail: 's>下午</b>回' } }), '「周日…s>下午回」');
  assert.equal(pageTools.target(PAGE, anchor).sure, 'exact');
  const next = PAGE.replace('周日<b>下午</b>回，', '');
  assert.equal(pageTools.target(next, pageTools.follow(anchor, PAGE, next)).sure, 'likely');
  assert.equal(pageTools.words(PAGE, p, { text: '没有的字', before: '', after: '' }), null);
  assert.equal(pageTools.same(PAGE, anchor, pageTools.words(PAGE, p, { text: '周日 下午回', before: '', after: '，走 A' })), true);
  assert.equal(pageTools.same(PAGE, anchor, pageTools.words(PAGE, p, { text: '下午', before: '周日', after: '回' })), false);
  assert.equal(pageTools.same(PAGE, anchor, pageTools.anchor(PAGE, p)), false, '整段和里面几个字是两处');
});

test('几个字的批注说得出描哪几个字；字没了、脚本画出来的、说整段的，只说得出整样', () => {
  const p = of(PAGE, '<p id');
  const few = (own, words) => pageTools.target(PAGE, pageTools.words(PAGE, { ...p, ...own }, { text: words, before: '', after: '' })).at.few;
  assert.deepEqual(few({}, '日 下午回'), [1, '日下午回']);
  assert.deepEqual(few({}, '回，走 a&b'), [4, '回，走A&B'], '照网页里写的大小写');
  assert.equal(pageTools.target(PAGE, pageTools.anchor(PAGE, p)).at.few, undefined);
  const next = PAGE.replace('周日<b>下午</b>回，', '');
  const gone = pageTools.target(next, pageTools.follow(pageTools.words(PAGE, p, { text: '周日下午回', before: '', after: '，走' }), PAGE, next)).at;
  assert.deepEqual([gone.n, gone.few], [p.n, undefined]);
  assert.equal(pageTools.target(PAGE, pageTools.anchor(PAGE, of(PAGE, '<div id', { trail: [['b', 0, 1]] }))).at.few, undefined);
});

test('列表、导航、页头、页脚叫得出名字，后面照旧带上字', () => {
  assert.deepEqual(['ul', 'ol', 'dl', 'nav', 'header', 'footer'].map((tag) => kindOf(tag, '')), ['列表', '列表', '列表', '导航', '页头', '页脚']);
  assert.deepEqual([kindOf('ul', '带水 带伞'), kindOf('div', ''), kindOf('section', '')], ['列表「带水 带伞」', '<div>', '<section>']);
});

test('两个锚是不是同一处：点在它哪里不管；空处的两点要挨着；整页的、脚本画的各是各的', () => {
  const at = (needle, own) => pageTools.anchor(PAGE, of(PAGE, needle, own));
  const same = (a, b) => pageTools.same(PAGE, a, b);
  assert.equal(same(at('<p id', { spot: [0.1, 0.1] }), at('<p id', { spot: [0.9, 0.9] })), true);
  assert.equal(same(at('<p id', { spot: [0.1, 0.1], empty: true }), at('<p id', { spot: [0.13, 0.2], empty: true })), true);
  assert.equal(same(at('<p id', { spot: [0.1, 0.1], empty: true }), at('<p id', { spot: [0.5, 0.1], empty: true })), false);
  assert.equal(same(at('<p id', { spot: [0.1, 0.1], empty: true }), at('<p id', { spot: [0.1, 0.1] })), false);
  assert.equal(same(at('<div id', { trail: [['b', 0, 2]] }), at('<div id', { trail: [['b', 1, 2]] })), false);
  assert.equal(same(at('<p>周日回'), at('<p id')), false);
  assert.equal(same('', at('<p id')), false);
  assert.equal(same('', ''), true);
  const loose = (spot) => pageTools.anchor('<p>一</p>', { n: -1, tag: 'html', words: '一', trail: [['body', 0, 1]], spot, empty: true, size: [700, 700], wide: 700 });
  assert.equal(pageTools.same('<p>一</p>', loose([0.5, 0.5]), loose([0.5, 0.51])), true);
  assert.equal(pageTools.same('<p>一</p>', loose([0.5, 0.5]), loose([0.5, 0.9])), false);
});

test('随机的网页、随机选一段：找到的正好是写的时候记下的那一段；回答说不清的，确实有两处一样', () => {
  let [clear, vague] = [0, 0];
  for (let seed = 1; seed <= 400; seed += 1) {
    const { next } = random(seed);
    const pick = (all) => all[Math.floor(next() * all.length)];
    let source = '<body><p>';
    const seen = []; // 看得见的字，一个一个：[字, 源码里从, 到]
    const put = (char, code = char) => {
      seen.push([char, source.length, source.length + code.length]);
      source += code;
    };
    const open = [];
    for (let i = 0; i < 40; i += 1) {
      const kind = next();
      if (kind < 0.6) put(pick(['甲', '乙', 'a', 'B', '😀', ' ']));
      else if (kind < 0.7) put(...pick([['&', '&amp;'], ['<', '&lt;'], ['\u00a0', '&nbsp;'], ['乙', '&#20057;'], ['\n', '\n  ']]));
      else if (kind < 0.8) source += pick(['<!-- 甲乙 -->', '<br>', '<script>"甲"</script>', '<i></i>']);
      else if (open.length > 0 && next() < 0.5) source += `</${open.pop()}>`;
      else {
        open.push(pick(['b', 'span']));
        source += `<${open.at(-1)} title="甲">`;
      }
    }
    while (open.length > 0) source += `</${open.pop()}>`;
    source += '</p><p>甲乙</p></body>';
    const [from, to] = [Math.floor(next() * seen.length), Math.floor(next() * seen.length)].sort((a, b) => a - b);
    const chosen = seen.slice(from, to + 1).map((one, i) => [...one, from + i]).filter(([char]) => /\S/.test(char));
    if (chosen.length === 0) continue;
    const bareTo = (end) => seen.slice(0, end).map(([char]) => char).join('').replace(/\s/g, '');
    const page = pageOf(source);
    assert.deepEqual(fewIn(page, page.elements.find(({ tag }) => tag === 'p'), { start: chosen[0][1], end: chosen.at(-1)[2] }), [bareTo(from).length, bareTo(to + 1).slice(bareTo(from).length)], `种子 ${seed}：${source}`);
    const said = (a, b) => seen.slice(a, b).map(([char]) => char).join('');
    const picked = { text: said(from, to + 1).replace(/\s+/g, ' ').trim(), before: said(0, from).replace(/\s+/g, ' ').slice(-1), after: said(to + 1).replace(/\s+/g, ' ').slice(0, 1) };
    const found = wordsIn(source, { n: 1, tag: 'p' }, picked);
    if (found) {
      clear += 1;
      assert.deepEqual(found, { start: chosen[0][1], end: chosen.at(-1)[2] }, `种子 ${seed}：${source}`);
      const read = plainOf(source.slice(found.start, found.end)).replace(/\s/g, '');
      if (!source.slice(found.start, found.end).includes('<script')) assert.equal(read, picked.text.replace(/\s/g, ''), `种子 ${seed}`);
    } else {
      vague += 1;
      const bare = (text) => text.replace(/\s/g, '').toLowerCase();
      const [all, want] = [bare(said(0)), bare(picked.text)];
      const fits = [...all].map((_, i) => i).filter((i) => all.startsWith(want, i) && all.slice(0, i).endsWith(bare(picked.before)) && all.startsWith(bare(picked.after), i + want.length));
      assert.ok(fits.length > 1, `种子 ${seed}：说不清，可只有一处`);
    }
  }
  assert.ok(clear > 250 && vague > 0, `${clear} 处说得清，${vague} 处说不清`);
});
