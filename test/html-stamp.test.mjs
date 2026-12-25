// 给出去的那一份网页（plugin/lib/html/stamp.mjs）：开始标签带上编号，别的一个字不动，解析出来的树除了这个属性一模一样。
// 核对只用解析器本身：两份各解析一遍，从头到尾并着走。编号按开始标签在源码里的先后另数一遍，不问 pageOf。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { STAMP, stampPage } from '../plugin/lib/html/stamp.mjs';
import { parse } from '../plugin/lib/parse5/parse5.mjs';
import { CHANGES, change, modelOf, write } from './support/html-model.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 250);
const SEED = Number(process.env.SEED ?? 1);
const FORMATS = ['b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u'];

/** 从头到尾一个个节点；模板的内容算在模板里面。 */
function* nodes(root) {
  const stack = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const top = stack.pop();
    yield top;
    const kids = [...(top.node.childNodes ?? []), ...(top.node.content ? [top.node.content] : [])];
    for (const node of kids.reverse()) stack.push({ node, depth: top.depth + 1 });
  }
}
const show = ({ node, depth }) => JSON.stringify([depth, node.nodeName, node.namespaceURI, node.value, node.data, node.mode, node.name, node.publicId, node.systemId,
  node.attrs?.filter(({ name }) => name !== STAMP).map(({ prefix, name, value }) => [prefix, name, value])]);
const stampOf = (node) => node.attrs?.find(({ name }) => name === STAMP)?.value;

/** 核一份：回答没有加号的有几个（一样的格式标签没闭合、扎了堆）。`select`：里面有选择框，没有记号的不止这一种。 */
function check(text, what, { select = /<select/i.test(text) } = {}) {
  const stamped = stampPage(text);
  // 记号都摘掉就是原文：每一处都在开始标签的名字后面。只摘我们加的（值是编号，或给重名的让位的 ~…），按位置从前往后对。
  const [before, after] = [parse(text, { sourceCodeLocationInfo: true }), parse(stamped)].map((root) => [...nodes(root)]);
  const starts = [...new Set(before.filter(({ node }) => node.tagName && node.sourceCodeLocation).map(({ node }) => (node.sourceCodeLocation.startTag ?? node.sourceCodeLocation).startOffset))].sort((a, b) => a - b);
  const number = new Map(starts.map((start, n) => [start, n]));
  const names = new Map();
  let bare = '';
  let from = 0;
  for (const [n, start] of starts.entries()) {
    const name = /^<[^\t\n\f\r />]+/.exec(text.slice(start, start + 200))[0];
    names.set(n, name.slice(1).toLowerCase());
    const shift = from - bare.length; // 前面加了多少字
    bare += stamped.slice(from, start + shift + name.length);
    from = start + shift + name.length;
    const mark = / data-coda-n="(\d+|~\w+)"/y;
    mark.lastIndex = from;
    const found = mark.exec(stamped);
    if (found && (found[1][0] === '~' || Number(found[1]) === n)) from += found[0].length;
  }
  bare += stamped.slice(from);
  assert.equal(bare, text, `${what}：摘掉记号不是原文`);
  assert.equal(after.length, before.length, `${what}：节点数变了`);
  const without = new Set();
  for (const [at, one] of before.entries()) {
    assert.equal(show(after[at]), show(one), `${what}：第 ${at} 个节点变了`);
    const { node } = one;
    if (!node.tagName || !node.sourceCodeLocation) continue;
    const n = number.get((node.sourceCodeLocation.startTag ?? node.sourceCodeLocation).startOffset);
    const value = stampOf(after[at].node);
    if (value === String(n)) continue;
    assert.ok(value === undefined || value.startsWith('~') || (select && value === stampOf(node)), `${what}：第 ${n} 个开始标签带着 ${value}`);
    without.add(n);
  }
  // 只有一样的扎了堆的格式标签才许没有。
  for (const n of select ? [] : without) {
    assert.ok(FORMATS.includes(names.get(n)), `${what}：<${names.get(n)}> 没有记号`);
    assert.ok([...names.values()].filter((name) => name === names.get(n)).length > 3, `${what}：不到四个就没加记号`);
  }
  assert.equal(pageOf(text).elements.length, starts.length, `${what}：编号的个数`);
  return without.size;
}

test('每个开始标签都带上编号，别处一个字不动；给算好的 pageOf 结果一样', () => {
  const text = '<!doctype html>\n<html lang=zh><head><title>a<b></title></head>\n<body><p class="x">字<br/>字<img src=a.png></p></body></html>';
  const stamped = '<!doctype html>\n<html data-coda-n="0" lang=zh><head data-coda-n="1"><title data-coda-n="2">a<b></title></head>\n<body data-coda-n="3"><p data-coda-n="4" class="x">字<br data-coda-n="5"/>字<img data-coda-n="6" src=a.png></p></body></html>';
  assert.equal(stampPage(text), stamped);
  assert.equal(stampPage(pageOf(text)), stamped);
  assert.equal(stampPage(''), '');
  assert.equal(stampPage('一句话'), '一句话');
});

test('写得不规矩的：树不变，记号都对', () => {
  const pages = {
    没闭合: '<ul><li>一<li>二<ul><li>三</ul><p>四<p>五<div>六',
    属性没引号: '<a href=x/y class=a>一</a><img src=a.png/><br/><input disabled value=>',
    引号里有大于号: '<p title="a > b" data-x=\'</p>\'>一</p><a href="?a=1&b>2">二</a>',
    大写: '<DIV CLASS=x><P>一</P><IMG SRC=a.png></DIV>',
    标签名后面怪: '<div/class=x>一</div><p\n id=a\n>二</p><b\t>三</b><i\f>四</i><u\r\nid=c>五</u>',
    表格里乱放: '<table><div>一</div><tr><b>二<td>三</b></td><p>四</table>五',
    表格外面的格子: '<td>一</td><tr>二</tr><p>三</p>',
    两个网页套着: '<html lang=a><body class=b><p>一</p><html id=c><body id=d><p>二</p>',
    先有字后有标签: '一<html lang=a><head><body class=b><p>二</p>',
    自己造的标签: '<my-card slot=a><x-é>一</x-é></my-card><image src=a.png>',
    脚本样式注释: '<style>p > b{}</style><script>const a = "<p>";</script><!-- <p> --><textarea><b></textarea><title><i></title><noscript><p>一</p></noscript><p>二</p>',
    模板: '<template id=t><li><b>一</b></li><template><tr><td>二</td></tr></template></template><p>三</p>',
    矢量和公式: '<svg viewBox="0 0 1 1"><linearGradient id=g /><path d=""/><foreignObject><p>一</p></foreignObject><title><b>二</b></title></svg><math><mi>x</mi><annotation-xml encoding="text/html"><p>三</p></annotation-xml></math>',
    矢量里跑出来: '<svg><p>一</p><path/></svg><svg><font color=red>二</font></svg>',
    交叉着写: '<b>一<p>二</b>三</p><a href=a>四<a href=b>五</a><nobr>六<nobr>七',
    写到一半: '<p>一<div class="没完',
    古怪的字: '<p>\u0000一</p><p title="\r\n&#13;">😀</p>\r\n<p>\ufeff二',
    选项: '<select><option>一<option>二<optgroup><option>三</select><form><form><input></form>',
    全是框: '<frameset><frame src=a><frame src=b></frameset>',
  };
  for (const [name, text] of Object.entries(pages)) assert.equal(check(text, name), 0, name);
});

test('网页自己有同名属性：我们的在前，算数；抄出去的那一份存回来再打开也一样', () => {
  const text = `<p ${STAMP}="9">一</p><P DATA-CODA-N=8>二</P>`;
  assert.equal(stampPage(text), `<p ${STAMP}="0" ${STAMP}="9">一</p><P ${STAMP}="1" DATA-CODA-N=8>二</P>`);
  assert.equal(check(text, '重名'), 0);
  assert.equal(check(stampPage('<div><p>一</p><b>二</b></div>'), '存回来的'), 0);
});

test('一样的格式标签没闭合、扎了堆：加号会让解析器多补几层，所以不加；好好闭合的、分在各个格子里的都加', () => {
  assert.equal(check('<p><b><b><b><b><b>一<p>二', '五层'), 5);
  assert.equal(check(`<p><b ${STAMP}=1><b ${STAMP}=1><b ${STAMP}=1><b ${STAMP}=1>一<p>二`, '五层，自己有同名属性'), 4);
  assert.doesNotMatch(stampPage(`<p><b ${STAMP}=1><b ${STAMP}=1><b ${STAMP}=1><b ${STAMP}=1>一<p>二`), /<b data-coda-n="\d/, '网页自己写的不能冒充编号');
  assert.equal(check('<p><b><b><b>一<p>二', '三层'), 0);
  assert.equal(check('<p><b><b class=x><b class=y><b id=z>一<p>二', '各不一样'), 0);
  assert.equal(check('<p><b>一</b><b>二</b><b>三</b><b>四</b><b>五</b>', '一个挨一个'), 0);
  assert.equal(check(`<table>${'<tr><td><font size=2>一<td><font size=2>二</font>'.repeat(5)}</table>`, '每格一个没闭合的'), 0);
  assert.equal(check('<p><b>一<p><b>二<p><b>三<p><b>四<p><i>五</i>', '每段一个没闭合的'), 4);
  assert.equal(check('<table><td><b><b><object></td><td><b><b>一</table><p>二', '盒子没收尾，格式漏到下一格'), 4);
  assert.equal(check(`${`<b>${'<div>'.repeat(10)}一</b>`.repeat(4)}<p>二`, '交叉着写，写了结束标签还往后补'), 4);
});

// 选择框里除了选项的标签，解析器照旧标准丢掉，浏览器照新标准留下：下面几份在两种浏览器里核过，加号的都加了会多补几层，或加进了文字里。
test('选择框：配得整齐的照常加；里面留下的格式标签算进扎堆的个数；配不上的宁可不加', () => {
  const marks = (text) => [...stampPage(text).matchAll(/<([^\s/>]+) data-coda-n="\d+"/g)].map(([, tag]) => tag).join(' ');
  const menu = '<select><button><selectedcontent></selectedcontent></button><option><svg><title>图</title><path/></svg><b>一</b></option><option><b>二</b><img src=a></option><hr><option>三</select>';
  assert.equal(marks(`<p><b>粗</b>${menu}<b>粗</b></p>`), 'p b select option option hr option b');
  assert.equal(marks('<select><option>一<option>二</select><b>三</b>'), 'select option option b');
  assert.equal(marks('<p><b><b><b><select><option><b>一</b></select>二<p>三'), 'p select option p', '里面还有一个，一共四个');
  assert.equal(marks('<p><b><b><select><option><b>一</b></select>二<p>三'), 'p b b select option p');
  assert.equal(marks('<button><strike><select><strike><strike><input><strike><button>'), 'button select input button', '里面的没收尾，漏到外面');
  assert.equal(marks('<p>一</p><select><title><input></title></select><p>二</p>'), 'p', '浏览器把 <title> 里的当文字');
  assert.equal(marks('<p>一</p><select><svg><select><style><i></select><p>二</p>'), 'p');
  assert.equal(marks('<p>一</p><select><option><b>二</option></select>三<svg></b><textarea><title><hr>'), 'p select option', '浏览器这时已经出了 SVG，后面是文字');
  assert.equal(marks('<select><script>"<title>"</script><!-- <title> --><option title="<title>">一</select><p>二</p>'), 'select script option p');
});

// 乱拼的标签：一多半是格式标签、表格、模板、盒子，结束标签想起来才写，写的也不一定配得上。
const TAGS = ['p', 'div', 'table', 'tr', 'td', 'th', 'caption', 'template', 'object', 'marquee', 'svg', 'math', 'foreignObject', 'a', 'li', 'ul', 'select', 'option', 'button', 'h1', 'form', 'br', 'input', 'title', 'mi', 'html', 'body', 'head', 'section', 'pre', 'textarea', 'style', 'iframe', 'image', 'desc'];
function soup(rng) {
  const formats = Array.from({ length: 1 + rng.int(3) }, () => rng.pick(FORMATS));
  const share = 0.3 + 0.5 * rng.next();
  const kinds = Array.from({ length: 2 + rng.int(8) }, () => rng.pick(TAGS));
  const [close, neat] = [rng.next(), rng.next()];
  const open = [];
  let out = rng.next() < 0.5 ? '<!doctype html>' : '';
  for (let n = 4 + rng.int(60); n > 0; n -= 1) {
    if (rng.next() < 0.6 * close) {
      const tag = open.length > 0 && rng.next() < 0.3 + 0.7 * neat ? open.pop() : rng.pick([...formats, ...kinds]);
      out += `</${tag}>`;
    } else {
      const tag = rng.next() < share ? rng.pick(formats) : rng.pick(kinds);
      open.push(tag);
      out += `<${rng.next() < 0.1 ? tag.toUpperCase() : tag}${rng.next() < 0.15 ? rng.pick([' class=x', ' class="x"', ' id=a class=x', ' class=x id=a', ` ${STAMP}=1`, ` ${STAMP}=2 class=x`, '/', ' title="a>b"']) : ''}>`;
    }
    if (rng.next() < 0.4) out += rng.pick(['字', ' ', 'x\n', '<!--b-->']);
  }
  return out;
}

test('随机乱拼的网页：树不变，记号都对', () => {
  let without = 0;
  for (let n = 0; n < ROUNDS * 12; n += 1) {
    const text = soup(random(SEED * 1_000_000 + n));
    if (check(text, `第 ${n} 份 ${text}`) > 0) without += 1;
  }
  assert.ok(without > ROUNDS / 10, `扎堆的只造出 ${without} 份`);
});

test('随机造的页面，改过几处：树不变，每个都有记号', () => {
  for (let n = 0; n < ROUNDS; n += 1) {
    const rng = random(SEED * 2_000_000 + n);
    const model = modelOf(rng);
    for (let step = 0; step < 3; step += 1) {
      const { text } = write(model.page, { pretty: rng.next() < 0.6, crlf: rng.next() < 0.2, quote: rng.pick(['"', "'"]) });
      assert.equal(check(text, `第 ${n} 份第 ${step} 版`), 0);
      change(model, rng.pick(CHANGES));
    }
  }
});

test('2 MB 的页面：已经解析好的，加记号不到 150 毫秒', () => {
  const card = '<div class="card wide"><h3>一张卡片的标题</h3>\n  <p>一段说明，写了几十个字，中间有一处 <b>加粗</b>，后面接着还有一些字，凑成平常的长短。</p>\n  <img src="pics/a.png" alt="图"></div>\n';
  const text = `<!doctype html><body>${card.repeat(2 ** 21 / card.length)}`;
  const deep = pageOf(`${'<b>'.repeat(3000)}${'<p><i>一'.repeat(3000)}`);
  // 平常二十来毫秒，机器忙的时候慢好几倍：够快一次就算，一直不够快才是真的慢。
  const quickest = (one) => {
    let best = Infinity;
    for (let n = 0; n < 60 && best >= 150; n += 1) {
      const from = performance.now();
      stampPage(one);
      best = Math.min(best, performance.now() - from);
    }
    return best;
  };
  const [flat, nested] = [quickest(pageOf(text)), quickest(deep)];
  assert.ok(flat < 150, `用了 ${flat} 毫秒`);
  assert.ok(nested < 150, `一层套一层的用了 ${nested} 毫秒`);
});
