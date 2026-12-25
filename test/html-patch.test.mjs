// 两份网页就地换（plugin/lib/html/patch.mjs）：给出的几处换上去，和把后一份重新解析一模一样；反过来的几处换回来，和前一份一模一样；换不了的回答 null。
// 核对只用解析器：把前一份加好记号解析成树，照着 { n, gap | name } 自己换，再和后一份的树从头比到尾。
import assert from 'node:assert/strict';
import test from 'node:test';
import { patchOf } from '../plugin/lib/html/patch.mjs';
import { STAMP, stampPage } from '../plugin/lib/html/stamp.mjs';
import { parse } from '../plugin/lib/parse5/parse5.mjs';
import { CHANGES, change, modelOf, write } from './support/html-model.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 300);
const SEED = Number(process.env.SEED ?? 1);

const stampOf = (node) => node.attrs?.find(({ name }) => name === STAMP)?.value;
const isNumber = (value) => value !== undefined && /^\d+$/.test(value);
function* nodes(node, depth = 0) {
  yield { node, depth };
  for (const kid of [...(node.childNodes ?? []), ...(node.content ? [node.content] : [])]) yield* nodes(kid, depth + 1);
}
const show = (root) => [...nodes(root)].map(({ node, depth }) => JSON.stringify([depth, node.nodeName, node.namespaceURI, node.value, node.data,
  node.attrs?.filter(({ name }) => name !== STAMP).map(({ prefix, name, value }) => `${prefix ?? ''}:${name}=${value}`).sort()])).join('\n');

/** 照框里的规矩换：编号只有一份、原来的对得上才换。 */
function put(root, changes) {
  const found = new Map();
  for (const { node } of nodes(root)) if (isNumber(stampOf(node))) found.set(stampOf(node), [...(found.get(stampOf(node)) ?? []), node]);
  for (const one of changes) {
    const [node, more] = found.get(String(one.n)) ?? [];
    assert.ok(node && !more, `编号 ${one.n} 要正好一份`);
    assert.equal(node.tagName, one.tag);
    if ('name' in one) {
      const at = node.attrs.findIndex(({ prefix, name }) => (prefix ? `${prefix}:${name}` : name) === one.name);
      assert.equal(at < 0 ? null : node.attrs[at].value, one.from);
      if (one.to === null) node.attrs.splice(at, 1);
      else if (at < 0) node.attrs.push({ name: one.name, value: one.to });
      else node.attrs[at].value = one.to;
      continue;
    }
    const walls = [-1, ...node.childNodes.flatMap((kid, i) => (kid.nodeName === '#comment' || isNumber(stampOf(kid)) ? [i] : [])), node.childNodes.length];
    const words = node.childNodes.map((kid, i) => [kid, i]).filter(([kid, i]) => kid.nodeName === '#text' && i > walls[one.gap] && i < walls[one.gap + 1]);
    assert.ok(words.length <= 1 && walls.length > one.gap + 1);
    assert.equal(words[0]?.[0].value ?? '', one.from);
    if (words.length === 0) node.childNodes.splice(walls[one.gap + 1], 0, { nodeName: '#text', value: one.to });
    else if (one.to === '') node.childNodes.splice(words[0][1], 1);
    else words[0][0].value = one.to;
  }
}

/** 核一对；回答换不换得了。 */
function check(before, after) {
  const there = patchOf(before, after);
  const back = patchOf(after, before);
  assert.equal(there === null, back === null, '去得了就回得来');
  if (there === null) return null;
  const root = parse(stampPage(before));
  put(root, there);
  assert.equal(show(root), show(parse(after)));
  put(root, back);
  assert.equal(show(root), show(parse(before)));
  return there;
}

const PAGE = '<!doctype html>\n<html lang="zh"><head><title>一页</title><style>:root{--a:1px}\n.x{color:red}</style></head><body class="p"><h1 id="t">标题 <b>重</b> 尾</h1><!-- c --><p style="margin:0">字</p><svg viewBox="0 0 1 1"><text x="1">图</text></svg></body></html>';
const swap = (from, to, page = PAGE) => {
  assert.ok(page.includes(from));
  return page.replace(from, () => to);
};

test('一样的没有要换的', () => assert.deepEqual(patchOf(PAGE, PAGE), []));

test('样式块、字、属性各换一处', () => {
  assert.deepEqual(check(PAGE, swap('1px', '20px')), [{ n: 3, tag: 'style', gap: 0, from: ':root{--a:1px}\n.x{color:red}', to: ':root{--a:20px}\n.x{color:red}' }]);
  assert.deepEqual(check(PAGE, swap(' 尾', ' 变了 &amp; 尾')), [{ n: 5, tag: 'h1', gap: 1, from: ' 尾', to: ' 变了 & 尾' }]);
  assert.deepEqual(check(PAGE, swap('class="p"', 'class="p q"')), [{ n: 4, tag: 'body', name: 'class', from: 'p', to: 'p q' }]);
  assert.deepEqual(check(PAGE, swap(' style="margin:0"', '')), [{ n: 7, tag: 'p', name: 'style', from: 'margin:0', to: null }]);
});

test('好几处一起换，字从没有到有、从有到没有', () => {
  assert.equal(check(PAGE, swap('字', '', swap('重</b> 尾', '重</b>', swap('1px', '3px')))).length, 3);
  assert.equal(check(PAGE, swap('viewBox="0 0 1 1"', 'viewBox="0 0 2 2"', swap('图', '画', swap('x="1"', 'x="2" y="3"')))).length, 4);
});

test('换行、空字符照浏览器读到的给', () => {
  const page = '<style>a{}\r\nb{}</style><p>x</p>';
  assert.deepEqual(patchOf(page, page.replace('b{}', 'b{c:d}\r\0'))[0], { n: 0, tag: 'style', gap: 0, from: 'a{}\nb{}', to: 'a{}\nb{c:d}\n\ufffd' });
  assert.deepEqual(patchOf(page, page.replace('\r\n', '\n')), []);
});

test('换不了的', () => {
  const no = (from, to, page) => assert.equal(check(page ?? PAGE, swap(from, to, page)), null, `${from} → ${to}`);
  no('<p style="margin:0">字</p>', '<p style="margin:0">字</p><p>多</p>'); // 多一个
  no('<b>重</b>', '<i>重</i>'); // 换了标签
  no('<b>重</b> 尾', '重<b></b> 尾</h1><h1>'); // 换了嵌套
  no(' c ', ' d '); // 注释
  no('<!doctype html>', '');
  no('.x{color:red}', '.x{color:red}</style><style>'); // 样式块提前收了尾
  no(' id="t"', ' id="t" onclick="go()"');
  no('<h1 id', '<h1 data-coda-n="7" id');
  const more = '<body><script>go()</script><p data-v="1">a</p><template><p>b</p></template><textarea>c</textarea><link href="d.css"><noscript>e</noscript><canvas width="6"></canvas><video src="f"></video>';
  no('go()', 'stop()', more);
  no('data-v="1"', 'data-v="2"', more); // 有脚本在读
  no('<p>b', '<p>改', more);
  no('c</textarea>', '改</textarea>', more);
  no('d.css', 'e.css', more);
  no('>e<', '>改<', more);
  no('width="6"', 'width="7"', more);
  no('src="f"', 'src="g"', more);
  no('字 <b>', '字 <i>', '<p><b>字 <b>里</b></p><p>后</p>');
});

test('套得比浏览器肯建的还深的：不就地换字', () => {
  const nested = (depth) => `<!doctype html><body>${'<div>'.repeat(depth - 2)}<p>字</p>`; // html、body 算两层
  const change = (depth) => patchOf(nested(depth), nested(depth).replace('字', '词'));
  assert.equal(change(512).length, 1);
  assert.equal(change(513), null);
});

test('一个开始标签变出几个元素的、加不了编号的，动到它们就换不了，动别处照样换', () => {
  const page = '<div><b class="k"><p>一</p>二</div><p>三</p>'; // 没闭合的 <b> 会往后补
  assert.equal(check(page, swap('class="k"', 'class="j"', page)), null);
  assert.equal(check(page, swap('一', '改', page)).length, 1);
  const crowd = `<p>前${'<i>'.repeat(5)}字</p><p>后</p>`;
  assert.equal(check(crowd, swap('字', '改', crowd)), null);
  assert.equal(check(crowd, swap('后', '改', crowd)), null); // 补出来的格式标签包着它，格式标签没有编号
  assert.equal(check(crowd, swap('前', '改', crowd)).length, 1);
});

test('表格外面的东西被挪了位置，先后对不上的不换', () => {
  assert.equal(patchOf('<table><div>a</div><tr><td>b</table>', '<div>a</div><table><tr><td>b</table>'), null);
});

test('随机改样式、属性、字：换过去、换回来都和重新解析一样；改了结构的不会说换得了', () => {
  let [can, cannot] = [0, 0];
  for (let round = 0; round < ROUNDS; round += 1) {
    const rng = random(SEED * 1_000_003 + round);
    const { int, pick, next } = rng;
    const model = modelOf(rng);
    const style = { pretty: next() < 0.5, crlf: next() < 0.2, quote: pick(['"', "'"]) };
    const before = write(model.page, style).text;
    const all = [];
    const walk = (node, still) => {
      if (!node.tag) return;
      all.push({ node, still: still || node.tag === 'template' || node.tag === 'script' });
      for (const kid of node.kids) walk(kid, still || node.tag === 'template');
    };
    walk(model.page, false);
    let still = false;
    for (let i = 0; i < 1 + int(4); i += 1) {
      const one = pick(all);
      const { node } = one;
      const words = node.kids.filter((kid) => kid.text !== undefined || kid.raw !== undefined);
      still ||= one.still;
      if (words.length > 0 && next() < 0.6) {
        const kid = pick(words);
        if (kid.raw !== undefined) kid.raw = kid.raw.replace(/\d+|版本/, () => String(int(1000)));
        else kid.text = `改${int(1000)}${pick(['', ' &lt;b&gt;', '&nbsp;'])}`;
      } else {
        const name = pick(['class', 'style', 'title', 'lang']);
        const at = node.attrs.findIndex(([each]) => each === name);
        if (at >= 0 && next() < 0.4) node.attrs.splice(at, 1);
        else if (at >= 0) node.attrs[at][1] = `v${int(99)}`;
        else node.attrs.push([name, `v${int(99)}`]);
      }
    }
    const after = write(model.page, style).text;
    if (check(before, after) === null) {
      assert.ok(still, `第 ${round} 轮本来换得了`);
      cannot += 1;
    } else can += 1;
    change(model, pick(CHANGES));
    check(after, write(model.page, style).text); // 换得了的话，换过去要一样
  }
  assert.ok(can > ROUNDS / 2, `换得了 ${can}，换不了 ${cannot}`);
});
