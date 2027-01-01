// 网页上一样东西的样子由哪条声明决定：源码这一侧（lib/html/why.mjs）的记号、对位、写成话，和编辑器发出一句时怎么带上（html-editor/src/looks.ts）。
// 谁赢、带动几处要真的浏览器，在 scripts/harness-why.mjs（手写样张）和 why-rulers.mjs（两把尺）里。
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_LOOK } from '../plugin/lib/html/look.mjs';
import { askAbout, colorWords, lookWords, sourcesOf } from '../plugin/lib/html/why.mjs';
import { WHY_SCRIPT } from '../plugin/lib/oa/page-why.mjs';
import { editorSource } from './support/editor.mjs';
import { LANDING } from './support/html-examples.mjs';
import { random } from './support/random.mjs';

const MARK = /--coda-(\d+):(?:!important)?;/g;

/** 只认得「选择器{属性:值;…}」和 @import 的假浏览器：够验怎么对位。 */
class CSSStyleRule { constructor(selectorText, body) { Object.assign(this, { selectorText, style: styleOf(body) }); } }
class CSSImportRule {}
function styleOf(body) {
  const all = new Map();
  for (const one of body.split(';')) {
    const [prop, ...value] = one.split(':');
    all.delete(prop.trim()); // 写重的，浏览器留最后一条、排在后一条的位置
    if (value.length > 0) all.set(prop.trim(), value.join(':').replace('!important', '').trim());
  }
  const style = [...all.keys()];
  style.getPropertyValue = (prop) => all.get(prop);
  return style;
}
const parse = (css) => {
  const rules = [...css.matchAll(/@import[^;]*;|([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => (selector === undefined ? new CSSImportRule() : new CSSStyleRule(selector.trim(), body)));
  const out = new Map();
  let next = 0;
  for (const rule of rules) {
    if (rule instanceof CSSImportRule) continue;
    const [of, value] = [new Map(), new Map()];
    let k = null;
    for (const prop of rule.style) {
      const mark = /^--coda-(\d+)$/.exec(prop);
      if (mark) k = Number(mark[1]);
      else {
        of.set(prop, k);
        value.set(prop, rule.style.getPropertyValue(prop));
      }
    }
    out.set(String(next++), { selector: rule.selectorText, of, value });
  }
  return out;
};

const { WAIT_MS, createLooks } = await editorSource()('html-editor/src/looks');

test('送进框的那一段压缩后不超过 20 KB，里面没有 eval', () => {
  const size = Buffer.byteLength(WHY_SCRIPT);
  assert.ok(size > 5000 && size <= 20 * 1024, `${size} 字节`);
  assert.ok(!/\beval\(|new Function/.test(WHY_SCRIPT) && !WHY_SCRIPT.includes('</script'));
});

test('记号：每条声明前面一个，去掉就是原文；写坏的、注释里的、字符串里的不插；几个 <style>、写在标签上的各归各的', () => {
  const { next: rng, pick } = random(20261225);
  const decl = () => pick(['color: red', 'color:#123 !important', 'background: url("a;b}c") no-repeat', '--x: { a: b }', 'margin : 0 auto', 'width: calc(1px + (2px * 3))', 'COLOR: Blue ! important', 'content: "\\"}"', '/* color: red; */ top: 1px', 'bad', ': red', '1a: b', 'font: 12px/1.5 "A;B"', 'color: var(--a, red)', '']);
  const body = () => Array.from({ length: Math.floor(rng() * 5) }, decl).join(pick([';', ';\n  ', '; /* } */ ']));
  const rule = (deep = 0) => pick([
    () => `${pick(['.a', 'p > b', 'a[href="}"]', '.x, .y:hover'])} {${body()}${deep < 2 && rng() < 0.4 ? `; ${rule(deep + 1)} ${body()}` : ''}}`,
    () => `@media (min-width: 1px) { ${rule(deep + 1)} ${rule(deep + 1)} }`, () => '/* .c { color: red } */', () => '@import "x.css";', () => '@keyframes k { from { color: red } }',
  ])();
  let marks = 0;
  for (let round = 0; round < 300; round += 1) {
    const styles = [0, 1].map(() => Array.from({ length: 4 }, () => rule()).join(pick(['\n', ' ', '\r\n'])));
    const tag = pick(['color: red; top: 1px', 'color:&quot;x&quot;;left:2px', 'bad; color : blue !important']);
    const text = `<!doctype html><style>${styles[0]}</style><p style="${tag}">一</p><style>${styles[1]}</style>`;
    const { sheets, tags, page } = sourcesOf(text);
    assert.equal(sheets.size, 2);
    [...sheets.values()].forEach(({ css, decls }, i) => {
      assert.equal(css.replace(MARK, ''), styles[i], text);
      const seen = [...css.matchAll(MARK)];
      assert.deepEqual(seen.map(([, k]) => Number(k)), decls.map((_, k) => k));
      seen.forEach((one, k) => {
        assert.ok(css.slice(one.index + one[0].length).startsWith(decls[k].prop), text);
        assert.equal(one[0].includes('!important'), decls[k].important);
        assert.equal(text.slice(decls[k].start, decls[k].start + decls[k].prop.length), decls[k].prop);
      });
      marks += seen.length;
    });
    for (const [n, { decls }] of tags) assert.ok(page.elements[n].tag === 'p' && decls.every(({ start }) => start > page.elements[n].start && start < page.elements[n].tagEnd), text);
  }
  assert.ok(marks > 1000);
  assert.ok([...sourcesOf(LANDING).sheets.values()].every(({ decls }) => decls.length > 5));
});

const PAGE = `<!doctype html><html><head>
<style>@import "a.css";
.a { color: red; color: var(--x) }
.a { color: blue !important }</style></head><body>
<p class="a" style="top: 1px; color: &quot;x&quot;">一</p><i fill="red">二</i></body></html>`;
const { explain, raw } = askAbout(PAGE, parse);
const from = (more) => ({ in: 'sheet', rule: [2, [0]], selector: '.a', prop: 'color', value: 'var(--x)', long: ['color', 'var(--x)'], ...more });
const fact = (by, more = {}, unread = []) => explain({ unread, found: [{ prop: 'color', now: 'rgb(1, 2, 3)', by, up: 0, vars: [], later: [], ...more }] })[0];

test('对回源码：行号、原文、改的时候用的地址；@import 不占号；同名的认浏览器留下的那一条', () => {
  assert.deepEqual(fact(from()).by, { at: 'style', line: 3, prop: 'color', value: 'var(--x)', css: 'color: var(--x)', selector: '.a', address: { path: 'text/body', rule: ['.a'], at: [], prop: 'color' } });
  const second = fact(from({ rule: [2, [1]], value: 'blue', long: ['color', 'blue'], reach: { blocks: 1, seen: 1, names: ['一'] } }));
  assert.deepEqual([second.by.line, second.by.css, second.by.reach.blocks, second.sure], [4, 'color: blue !important', 1, 'exact']);
  assert.deepEqual(raw, []);
  const tag = fact({ in: 'tag', n: 4, whole: 'top: 1px; color: "x"', prop: 'top', value: '1px', long: ['top', '1px'] }).by;
  assert.deepEqual([tag.at, tag.line, tag.css, tag.address.element.element.tag], ['tag', 5, 'top: 1px', 'p']);
  assert.deepEqual([fact({ in: 'attr', n: 5, prop: 'fill', value: 'red', long: ['fill', 'red'] }).by].map(({ at, line, css }) => [at, line, css]), [['attr', 5, 'fill="red"']]);
  assert.equal(explain({ found: null, unread: [] }), null);
});

test('对不上的不给行号、不给地址，说是脚本写的，把握降成猜的', () => {
  for (const by of [from({ selector: '.b' }), from({ long: ['color', 'green'] }), from({ rule: [2, [7]] }), from({ rule: [9, [0]] }), from({ in: 'script', rule: [-1, [0]] }),
    { in: 'tag', n: 4, whole: 'top: 2px', prop: 'top', value: '2px', long: ['top', '2px'] }, { in: 'tag', n: -1, whole: 'top: 1px', prop: 'top', value: '1px', long: ['top', '1px'] }]) {
    const got = fact(by);
    assert.deepEqual([got.by.at, got.by.line, got.by.address, got.sure], ['script', undefined, undefined, 'guess'], JSON.stringify(by));
  }
  assert.equal(fact(from(), { vars: [{ name: '--x', value: '1', by: from({ selector: '.b' }), later: [], vars: [] }] }).sure, 'guess', '变量那条对不上也算');
  assert.equal(fact(from(), {}, ['a.css']).sure, 'guess');
  assert.equal(fact(from(), { moving: true }).sure, 'guess');
  assert.equal(fact(from(), { tested: true }).sure, 'likely');
  assert.equal(fact({ in: 'file', href: 'a.css', selector: '.z', prop: 'color', value: 'red', long: ['color', 'red'], rule: [-1, [0]] }, { unsure: true }).by.line, undefined);
});

test('写成话：只说字色、底色、字号和悬停，一行，不超过 600 字；网页里的字加引号、截短', () => {
  assert.deepEqual(['rgb(75, 85, 99)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.5)', 'color(srgb 1 0 0)'].map(colorWords), ['#4b5563', '透明', '#000000（50% 不透明）', 'color(srgb 1 0 0)']);
  const reach = { blocks: 28, seen: 14, names: ['收起', '归位', '全部'] };
  const facts = explain({ unread: [], found: [
    { prop: 'color', now: 'rgb(1, 2, 3)', by: from({ reach: { ...reach, blocks: 2, names: ['收起', '归位'] } }), up: 2, later: [{ when: [':hover'], by: from({ rule: [2, [1]], long: ['color', 'blue'] }) }, { when: ['@media print'], by: from() }],
      vars: [{ name: '--x', value: 'red', by: from({ reach }), later: [], vars: [] }] },
    { prop: 'background-color', now: 'rgba(0, 0, 0, 0)', by: null, up: 0, vars: [], later: [] }, { prop: 'background-image', now: 'none', by: null, up: 0, vars: [], later: [] },
    { prop: 'width', now: '1px', by: from(), up: 0, vars: [], later: [{ when: [':hover'], by: from() }] },
    { prop: 'font-size', now: '14px', by: null, up: 0, vars: [], later: [], failed: from() },
  ] });
  assert.equal(lookWords(facts), '字色 #010203：跟着外面第 2 层：第 3 行「.a」的「color: var(--x)」，改它动 2 处（收起、归位）；--x 在第 3 行「.a」的「color: var(--x)」，改它动 28 处（现在看得见 14 处）。'
    + '底色 透明：没有写。字号 14px：第 3 行「.a」的「color: var(--x)」代进去不成立，没算数；没有写，是浏览器自己的。鼠标指着时：字色换成第 4 行「.a」的「color: blue !important」。');
  const long = (more = {}) => ({ in: 'script', selector: `.${'长\n'.repeat(200)}`, prop: 'color', value: '值 '.repeat(2000), long: ['color', '1'], reach: { blocks: 9, seen: 9, names: ['名'.repeat(99), '字', '号'] }, ...more });
  for (const n of [1, 2, 3, 4]) for (const unread of [[], ['很长的地址/'.repeat(99)]]) {
    const found = ['color', 'background-color', 'background-image', 'font-size'].slice(0, n).map((prop) => ({ prop, now: 'x'.repeat(999), by: long(), up: 9, later: [{ when: [':hover'], by: long() }], vars: [1, 2, 3].map((k) => ({ name: `--${k}`.padEnd(300, 'v'), value: '', by: long(), later: [], vars: [] })), rest: long(), failed: long() }));
    const words = lookWords(explain({ found, unread }), unread);
    assert.ok(words.length > 100 && words.length <= MAX_LOOK && !/[\n\r]/.test(words), `${n} ${words.length}`);
  }
  assert.equal(lookWords([]), '');
  const near = (up, prop = 'color', now = 'red') => lookWords(explain({ unread: [], found: [{ prop, now, by: from({ reach: { blocks: 1, seen: 1, names: ['一'] } }), up, vars: [], later: [] }] }));
  assert.match(near(0), /只动这一处/);
  assert.match(near(2), /改它那一整块都跟着变/);
  assert.equal(near(0, 'background-image', 'none'), '', '没有底图不用说');
  assert.match(lookWords(explain({ unread: [], found: [{ prop: 'color', now: 'red', by: from({ when: [':hover'] }), up: 0, vars: [], later: [], rest: null }] })), /这是鼠标指着它时的样子，平时没有另写/);
  assert.match(lookWords(explain({ unread: ['a.css'], found: [{ prop: 'color', now: 'red', by: null, up: 0, vars: [], later: [] }] }), ['a.css']), /有样式表读不到（a\.css），上面的是猜的。$/);
});

/* ---- 发出一句时带上 ---- */

/** 假的一页：每次问都停在 `waiting` 里，等着放。 */
function fakePage() {
  const page = { version: 1, waiting: [], asked: [], listeners: [] };
  return Object.assign(page, {
    file: () => ({ text: '', version: page.version }),
    on: (kind, listener) => (page.listeners.push(listener), () => {}),
    why: (anchor) => { page.asked.push(anchor); return new Promise((done, fail) => page.waiting.push({ done, fail })); },
    write() { page.version += 1; for (const listener of page.listeners) listener(); },
    answer: (n, words, version = page.version) => page.waiting[n].done(words === null ? null : { version, words, facts: [], unread: [] }),
  });
}
const settled = () => new Promise((done) => setImmediate(done));

test('留话框一开就问，发出时答案到了就带；没到最多再等三百毫秒，不带也不报错', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = fakePage();
  const looks = createLooks(page);
  looks.ahead('甲');
  page.answer(0, '一');
  await settled();
  assert.deepEqual(await looks.take('甲'), { version: 1, text: '一' });
  assert.deepEqual(page.asked, ['甲'], '发的时候不另问');

  looks.ahead('乙');
  let got = '还没有';
  void looks.take('乙').then((one) => { got = one; });
  t.mock.timers.tick(WAIT_MS - 1);
  await settled();
  assert.equal(got, '还没有');
  t.mock.timers.tick(1);
  await settled();
  assert.equal(got, undefined);

  for (const spoil of [(n) => page.answer(n, null), (n) => page.answer(n, ''), (n) => page.waiting[n].fail(new Error('坏了')), (n) => page.waiting[n].done({ words: '没说第几版' })]) {
    const n = page.waiting.length;
    looks.ahead('丙');
    spoil(n);
    assert.equal(await looks.take('丙'), undefined);
  }
  const n = page.waiting.length;
  const other = looks.take('丁'); // 没先问过的，这时才问
  page.answer(n, '四');
  assert.deepEqual(await other, { version: 1, text: '四' });
});

test('留话框开着时文件换了一版：重问，旧的那几句不会记到新的一版上', async () => {
  const page = fakePage();
  const looks = createLooks(page);
  looks.ahead('甲');
  page.answer(0, '旧');
  await settled();
  page.write();
  assert.deepEqual(page.asked, ['甲', '甲']);
  page.answer(1, '新');
  assert.deepEqual(await looks.take('甲'), { version: 2, text: '新' });
  looks.ahead('甲');
  page.answer(2, '又旧了', 1); // 答的是上一版
  assert.equal(await looks.take('甲'), undefined);
});
