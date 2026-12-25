// 随机网页的笨办法模型：一棵自己的树，每个元素带一个记号；自己写成源码，边写边记每个记号的开始标签落在哪。改的是树，记号跟着树走。
// 判「认回来的是不是它」只靠这份记号表。**这里不许引被测的代码**（html/page.mjs、html/anchor.mjs、parse5、文字锚、比较差异）。
//
// 元素：{ mark, tag, attrs: [[名, 值]…], kids: [元素 | { text } | { comment } | { raw }], omit（能省结束标签时省掉） }。
// text 是已经写成源码的字（带实体）。能省结束标签的只在省了也不变样的地方省（见 closes）。
const VOID = new Set(['img', 'br', 'input']);
const WORDS = ['版本', '了解', '批注', '价格', '0', '更多', '好的', 'OK', '查看', '无'];
const CHARS = '改坏了能退回到以前样子人和助手一起写文件点哪里说哪拖动就看见效果留着每次记录随时比较两份不同再决定要要不要换掉它们abcdefg 123';
const CLASSES = ['card', 'btn', 'lead', 'row', 'box', 'cta', 'muted'];
const BLOCK = new Set(['p', 'div', 'ul', 'section', 'article', 'table', 'h1', 'h2', 'h3']);

export function modelOf(rng) {
  const { int, pick, next } = rng;
  let marks = 0;
  const el = (tag, attrs = [], kids = []) => ({ mark: (marks += 1), tag, attrs, kids, omit: ['li', 'p', 'td', 'tr'].includes(tag) && next() < 0.4 });
  const some = (p) => next() < p;
  const sentence = () => Array.from({ length: 14 + int(20) }, () => CHARS[int(CHARS.length)]).join('').trim() + ['', '。', ' &amp; 其他', '&nbsp;&copy;', ' &lt;b&gt;'][int(5)];
  const short = () => ({ text: pick(WORDS) });
  const long = () => ({ text: sentence() });
  const attrs = () => [...(some(0.6) ? [['class', pick(CLASSES)]] : []), ...(some(0.1) ? [['id', `k${int(1e6)}`]] : []), ...(some(0.15) ? [['data-x', String(int(4))]] : [])];
  const inline = () => (some(0.3) ? [long(), el('b', [], [short()]), long()] : some(0.5) ? [long()] : [short()]);
  const icon = () => el('svg', [['viewBox', '0 0 8 8']], [some(0.5) ? el('circle', [['r', '3']]) : el('g', [], [el('path', [['d', `M0 ${int(3)}`]])])]);
  const card = (title, body) => el('article', [['class', 'card']], [...(some(0.4) ? [icon()] : []), el('h3', [], [{ text: title }]), el('p', [], [{ text: body }]), el('button', [['class', 'btn']], [{ text: '了解' }])]);
  const copyOf = (node, seen = () => {}) => {
    if (!node.tag) return { ...node };
    const twin = { ...node, mark: (marks += 1), past: undefined, attrs: node.attrs.map((one) => [...one]), kids: [] };
    seen(node.mark, twin.mark);
    twin.kids = node.kids.map((kid) => copyOf(kid, seen));
    return twin;
  };
  function block(depth) {
    const kind = int(depth > 0 ? 13 : 7);
    if (kind === 0) return el(pick(['h1', 'h2', 'h3']), attrs(), [some(0.5) ? short() : long()]);
    if (kind <= 2) return el('p', attrs(), inline());
    if (kind === 3) return el('div', attrs(), [el('img', [['src', `${pick(['a', 'b', 'c'])}.png`]]), el('a', [['href', `#${int(3)}`]], [short()])]);
    if (kind === 4) return el('div', [], [some(0.5) ? el('button', [['class', 'btn']], [short()]) : el('input', [['type', pick(['text', 'email'])]])]);
    if (kind === 5) return el('div', [], []);
    if (kind === 6) return { comment: `<p class="card">${pick(WORDS)}</p>` };
    if (kind === 7) return el('ul', attrs(), Array.from({ length: 2 + int(4) }, () => el('li', [], some(0.4) ? [short()] : inline())));
    if (kind === 8) {
      const list = el('div', [['class', 'cards']], Array.from({ length: 2 + int(3) }, () => card(pick(WORDS), sentence())));
      return list;
    }
    if (kind === 9) { // 一字不差的几张
      const one = card(pick(WORDS), some(0.5) ? '一样。' : sentence());
      return el('div', attrs(), Array.from({ length: 2 + int(3) }, () => copyOf(one)));
    }
    if (kind === 10) return el('table', attrs(), Array.from({ length: 2 + int(2) }, () => el('tr', [], Array.from({ length: 2 }, () => el('td', [], [some(0.6) ? short() : long()])))));
    if (kind === 11) return el('template', [], [el('p', [], [short()])]);
    return el(pick(['section', 'div', 'div']), some(0.5) ? attrs() : [], Array.from({ length: 1 + int(4) }, () => block(depth - 1)));
  }
  const root = el('body', [], Array.from({ length: 4 + int(5) }, () => block(3)));
  const head = el('head', [], [el('title', [], [{ text: sentence() }]), el('style', [], [{ raw: `.card { padding: ${int(40)}px } /* <p> */` }])]);
  root.kids.push(el('script', [], [{ raw: "document.title += '<p class=\"card\">版本</p>'" }]));
  const page = el('html', [['lang', 'zh']], [head, root]);
  return { page, root, el, block, copyOf, sentence, rng, seen: new Set() };
}

/** 省掉结束标签也不变样：后面紧接着能把它关掉的东西。 */
function closes(node, parent, after) {
  if (!node.omit) return false;
  if (after && !after.tag) return false;
  if (!after) return ['li', 'td', 'tr'].includes(node.tag) || (node.tag === 'p' && ['div', 'section', 'article', 'body'].includes(parent.tag));
  return node.tag === 'p' ? BLOCK.has(after.tag) : after.tag === node.tag;
}

/** 写成源码：{ text, at: 记号 → 开始标签的位置, spans: 记号 → [起, 止], shells: 记号 → 这层壳的标签、属性和直接装着哪几个记号 }。style：{ pretty, crlf, quote }。 */
export function write(page, { pretty = false, crlf = false, quote = '"' } = {}) {
  let out = '<!doctype html>\n';
  const at = new Map();
  const spans = new Map();
  const shells = new Map();
  const solid = (node) => node.kids.some((kid) => kid.text !== undefined || kid.raw !== undefined || ['b', 'a'].includes(kid.tag));
  // 里面一个元素都没有的壳（空的 div）：光看它自己认不出是哪个，连同外层和左右的邻居一起记。
  const beside = (node, parent) => [parent?.mark, ...[-1, 1].map((step) => parent?.kids[parent.kids.indexOf(node) + step]?.mark)];
  const put = (node, parent, after, depth) => {
    if (node.text !== undefined) return void (out += node.text);
    if (node.raw !== undefined) return void (out += node.raw);
    if (node.comment !== undefined) return void (out += `<!-- ${node.comment} -->`);
    const start = out.length;
    at.set(node.mark, start);
    shells.set(node.mark, JSON.stringify([node.tag, node.attrs, node.kids.map((kid) => kid.mark ?? kid), node.kids.some((kid) => kid.tag) ? 0 : beside(node, parent)]));
    out += `<${node.tag}${node.attrs.map(([name, value]) => ` ${name}=${quote}${value}${quote}`).join('')}>`;
    if (VOID.has(node.tag)) return void spans.set(node.mark, [start, out.length]);
    const lines = pretty && !solid(node) && node.kids.length > 0;
    node.kids.forEach((kid, n) => {
      if (lines) out += `\n${'  '.repeat(depth + 1)}`;
      put(kid, node, node.kids[n + 1], depth + 1);
    });
    if (lines) out += `\n${'  '.repeat(depth)}`;
    if (!closes(node, parent ?? node, after)) out += `</${node.tag}>`;
    spans.set(node.mark, [start, out.length]);
  };
  put(page, null, null, 0);
  if (!crlf) return { text: out, at, spans, shells };
  // 换行变成两个字：位置跟着挪。
  const breaks = [...out.matchAll(/\n/g)].map((found) => found.index);
  const shifted = (position) => position + breaks.filter((one) => one < position).length;
  return { text: out.replaceAll('\n', '\r\n'), at: new Map([...at].map(([mark, start]) => [mark, shifted(start)])), spans: new Map([...spans].map(([mark, [a, b]]) => [mark, [shifted(a), shifted(b)]])), shells };
}

/** 整页的全部元素：[{ node, parent }]。 */
export function all(page) {
  const found = [];
  const walk = (node, parent) => {
    if (!node.tag) return;
    found.push({ node, parent });
    for (const kid of node.kids) walk(kid, node);
  };
  walk(page, null);
  return found;
}

const FREE = new Set(['body', 'section', 'div', 'article']); // 里面放什么块都行的
/**
 * 随机改一处。回答 { name, copies: [[原来的记号, 抄出来的记号, 整块抄的那一块的记号]…], parent（改动都在它里面，给只换一段的改法用）, moved?（对调的两个、或搬走的一个：给分两段换的改法用） }；这次没改成回答 null。
 * `root`：body；只在它里面改。
 */
export function change(model, name) {
  const { page, root, el, block, copyOf, sentence, rng: { int, pick, next } } = model;
  // 新写的一块和页面上有过的整块一字不差，等于抄了一份（那是 copy 管的）：插入时避开。
  const sized = (node) => { const { text } = write(node); return text.length > 80 ? text : null; };
  for (const { node } of all(root)) model.seen.add(sized(node));
  model.seen.delete(null);
  const every = all(root).filter(({ node }) => node !== root && node.tag !== 'script');
  const blocks = every.filter(({ node, parent }) => FREE.has(parent.tag) && (BLOCK.has(node.tag) || FREE.has(node.tag)));
  const cards = every.filter(({ node, parent }) => blocks.some((one) => one.node === node) || ['li', 'tr'].includes(node.tag) || parent.tag === 'svg');
  const spot = (parent) => parent.kids.filter((kid) => kid.tag !== 'script').length;
  const homes = [root, ...every.map(({ node }) => node).filter((node) => ['section', 'div'].includes(node.tag))];
  const done = (parent, copies = []) => ({ name, copies, parent: parent.mark });
  if (name === 'insert') {
    const home = pick(homes);
    let fresh = block(1);
    while (all(fresh).some(({ node }) => model.seen.has(sized(node)))) fresh = block(1);
    home.kids.splice(int(spot(home) + 1), 0, fresh);
    return done(home);
  }
  if (cards.length === 0) return null;
  if (name === 'delete') {
    const { node, parent } = pick(cards);
    parent.kids.splice(parent.kids.indexOf(node), 1);
    return done(parent);
  }
  if (name === 'copy') {
    const { node, parent } = pick(cards);
    const copies = [];
    const twin = copyOf(node, (from, to) => copies.push([from, to, node.mark]));
    const home = next() < 0.6 || !blocks.some((one) => one.node === node) ? parent : pick(homes);
    home.kids.splice(home === parent && next() < 0.6 ? parent.kids.indexOf(node) + int(2) : int(spot(home) + 1), 0, twin);
    return done(home, copies);
  }
  if (name === 'swap') {
    const { parent } = pick(cards);
    const kids = parent.kids.filter((kid) => kid.tag && kid.tag !== 'script');
    if (kids.length < 2) return null;
    const [a, b] = [pick(kids), pick(kids)];
    if (a === b || (['ul', 'table'].includes(parent.tag) && a.tag !== b.tag)) return null;
    if (write(a).text === write(b).text) return null; // 一字不差的两个对调：文件没变，不是改动
    const [i, j] = [parent.kids.indexOf(a), parent.kids.indexOf(b)];
    [parent.kids[i], parent.kids[j]] = [b, a];
    return { ...done(parent), moved: [a.mark, b.mark] };
  }
  if (blocks.length === 0) return null;
  if (name === 'move') {
    const { node, parent } = pick(blocks);
    const own = new Set(all(node).map((one) => one.node));
    const home = pick(homes.filter((one) => !own.has(one)));
    parent.kids.splice(parent.kids.indexOf(node), 1);
    home.kids.splice(int(spot(home) + 1), 0, node);
    return { ...done(root), moved: [node.mark] };
  }
  if (name === 'wrap') { // 外面包一层，常常和它自己的标签一模一样
    const { node, parent } = pick(blocks);
    const outer = next() < 0.5 && FREE.has(node.tag) ? el(node.tag, node.attrs.filter(([key]) => key !== 'id').map((one) => [...one]), [node]) : el('div', [], [node]);
    parent.kids.splice(parent.kids.indexOf(node), 1, outer);
    return done(parent);
  }
  if (name === 'line') { // 里面包一层：原来的在外面，新的在里面
    const holders = blocks.filter(({ node }) => ['div', 'section'].includes(node.tag) && node.kids.length > 0);
    if (holders.length === 0) return null;
    const { node } = pick(holders);
    node.kids = [el(node.tag, next() < 0.6 ? node.attrs.filter(([key]) => key !== 'id').map((one) => [...one]) : [], node.kids)];
    return done(node);
  }
  if (name === 'unwrap') {
    const holders = blocks.filter(({ node }) => ['div', 'section'].includes(node.tag));
    if (holders.length === 0) return null;
    const { node, parent } = pick(holders);
    parent.kids.splice(parent.kids.indexOf(node), 1, ...node.kids);
    return done(parent);
  }
  if (name === 'retag') { // 换一层壳：旧的那层没了；换了又换回来的还是原来那层
    const holders = blocks.filter(({ node }) => ['div', 'section'].includes(node.tag));
    if (holders.length === 0) return null;
    const { node, parent } = pick(holders);
    const other = el(node.tag === 'div' ? 'section' : 'div', node.attrs, node.kids);
    other.mark = node.past ?? other.mark;
    other.past = node.mark;
    parent.kids.splice(parent.kids.indexOf(node), 1, other);
    return done(parent);
  }
  if (name === 'text') {
    const holders = every.filter(({ node }) => node.kids.some((kid) => kid.text !== undefined));
    if (holders.length === 0) return null;
    const { node } = pick(holders);
    const kid = pick(node.kids.filter((one) => one.text !== undefined));
    const old = kid.text;
    kid.text = next() < 0.4 ? sentence() : next() < 0.5 && old.length > 6 ? old.slice(0, 3) + sentence().slice(0, 3) + old.slice(5) : `${old}${pick(WORDS)}`;
    return old === kid.text ? null : done(node);
  }
  if (name === 'attrs') {
    const { node, parent } = pick(every.filter(({ node: one }) => !['svg', 'g', 'path', 'circle'].includes(one.tag)));
    if (next() < 0.5) node.attrs = [...node.attrs.filter(([key]) => key !== 'style'), ['style', `margin:${int(90)}px`]];
    else node.attrs = [...node.attrs.filter(([key]) => key !== 'class'), ['class', `${pick(CLASSES)} ${pick(CLASSES)}`]];
    return done(parent);
  }
  throw new Error(`没有这种改法：${name}`);
}
export const CHANGES = ['insert', 'delete', 'copy', 'swap', 'move', 'wrap', 'line', 'unwrap', 'retag', 'text', 'attrs'];

/**
 * 判官：回答 (mark) → 这个记号改完在哪，算对的位置，一个都没有就是真的没了。只看记号和写出来的源码。
 * 写出来一字不差、谁也分不出的几种情形按同一个道理算：
 * - 外面有一层记号还在、源码一个字没变：里面的都原地没动（把一字不差的几张卡片互相换过位置，文件里看不出来）；
 * - 拆掉一层壳、又原样包回去（或里面包一层一样的、再整个挪走，原处剩个空壳；或里面的东西整个搬进另一个一样的壳）：装着原来那些东西的、一样的壳就是它；
 * - 它的源码前后两份里都只有一处，而且从文件开头到它为止、或从它到文件末尾一个字没变：就是没动（删了又碰巧写回一样的一块、拆了又包回去）；
 * - 抄了一份、又把原来那份改了或删了：和「原来那份挪过去、原处新写一份」分不出来，抄出来的那份也算对。
 */
export function judge(before, after, copies) {
  const source = (from, one) => from.text.slice(...from.spans.get(one)).replace(/\s+|<\/(?:li|p|td|tr)>/g, '').replaceAll("'", '"'); // 空白、省没省结束标签、单双引号都不算
  const known = new Map();
  const intact = (one) => known.get(one) ?? known.set(one, after.at.has(one) && source(before, one) === source(after, one)).get(one);
  const within = ([a, b], [from, to]) => a >= from && b <= to;
  const orders = [before, after].map((view) => [...view.at.values()].sort((a, b) => a - b));
  const fresh = new Map(); // 壳的样子（标签、属性、装着哪几个）→ 这一轮才变成这样的记号
  for (const [one, shell] of after.shells) if (before.shells.get(one) !== shell) (fresh.get(shell) ?? fresh.set(shell, []).get(shell)).push(one);
  // 整块抄的那一块里，原来有、又变了样的是哪些。
  const changed = new Map();
  for (const [one, , block] of copies) if (before.at.has(one) && !intact(one)) (changed.get(block) ?? changed.set(block, []).get(block)).push(before.spans.get(one));
  const solid = [...before.spans].filter(([one]) => intact(one)).sort((a, b) => a[1][0] - b[1][0]);
  let [head, tail] = [0, 0]; // 两份文字开头、末尾各有多少字一样
  while (head < before.text.length && before.text[head] === after.text[head]) head += 1;
  while (tail < before.text.length && before.text[before.text.length - 1 - tail] === after.text[after.text.length - 1 - tail]) tail += 1;
  const once = (text, piece) => text.indexOf(piece) === text.lastIndexOf(piece);
  const starts = new Set(after.at.values());
  return (mark) => {
    const span = before.spans.get(mark);
    const places = [];
    const own = before.text.slice(...span);
    const still = span[1] < head ? span[0] : span[0] > before.text.length - tail ? span[0] + after.text.length - before.text.length : -1;
    if (starts.has(still) && once(before.text, own) && once(after.text, own)) places.push(still);
    const outer = solid.find(([one, wide]) => one !== mark && within(span, wide))?.[0]; // 最外面的那一层
    if (outer !== undefined) places.push(orders[1][orders[1].indexOf(after.at.get(outer)) + orders[0].indexOf(span[0]) - orders[0].indexOf(before.at.get(outer))]);
    else if (after.at.has(mark)) places.push(after.at.get(mark));
    if (!intact(mark)) {
      // 原来的壳换了属性、里面又包了一层老样子的：和「外面包了一层新样子的」分不出来。
      const tagOf = (from) => JSON.parse(from.shells.get(mark)).slice(0, 2).join('|');
      const sameTag = after.at.has(mark) && tagOf(before) === tagOf(after);
      for (const one of fresh.get(before.shells.get(mark)) ?? []) if (!(sameTag && within(after.spans.get(one), after.spans.get(mark)))) places.push(after.at.get(one));
    }
    const kin = new Set([mark]); // 它自己和抄出来的（再抄一遍的也算）
    for (const [from, to, block] of copies) if (kin.has(from) && changed.get(block)?.some((wide) => within(span, wide))) kin.add(to);
    for (const one of kin) if (one !== mark && after.at.has(one)) places.push(after.at.get(one));
    return places;
  };
}
