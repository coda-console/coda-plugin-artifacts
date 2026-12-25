// 看旧版本时和现在比：旧的那份里哪几样和现在不一样，画面上描得出的一样一样列，描不出的（样式、脚本、别的看不见的、现在才有的）数个数。纯函数，不引 node: 模块。
//
// 从外往里一层层对：指纹一样的整块不看，不一样的只往不一样的那几个孩子里走，停在最里面说得清的一层：
// - 自己的属性或自己直接写着的字变了，就是它（一段话里只改了加粗的那几个字，也算这一段）；
// - 现在没有了的，是它；现在才有的描不出来（旧的这份里没有），只数个数；
// - 孩子怎么配：先对一样的，剩下的按标签、id、class 对，再剩下的个数、标签都一样才按次序对，别的就是「没有了」和「现在才有的」。
import { diff, lines } from '../text/diff.mjs';
import { flat, pageOf } from './page.mjs';
import { withoutComments } from './scan.mjs';

const SHELL = new Set(['html', 'head', 'body']); // 自己不画什么，里面的当成直接在页面上
const STYLE = new Set(['style']);
const SCRIPT = new Set(['script', 'template']); // 模板要脚本抄出来才看得见
const OTHER = new Set(['title', 'meta', 'base', 'link', 'noscript']);
const WHOLE = new Set(['svg', 'math', 'select', 'video', 'audio', 'picture', 'object']); // 里面不分

const attr = (one, name) => one.attrs.find(([key]) => key === name)?.[1];
const isSheet = (one) => one.tag === 'link' && /\bstylesheet\b/i.test(attr(one, 'rel') ?? '');
const isSeen = (one) => !(STYLE.has(one.tag) || SCRIPT.has(one.tag) || OTHER.has(one.tag));
const attrsOf = (one) => one.attrs.map(([name, value]) => `${name}=${value}`).sort().join('\0');
const nameOf = (one) => `${one.tag}#${attr(one, 'id') ?? ''}.${attr(one, 'class') ?? ''}`;

const WORDS = new Set(['textarea', 'iframe', 'xmp', 'noembed', 'noframes', 'plaintext']); // 里面全是字，写着 `<!--` 也是字

/** 自己直接写着的字：孩子之间的空当，注释不算。 */
function ownWords(text, one) {
  let at = one.tagEnd;
  const end = one.endTag?.start ?? Math.max(one.tagEnd, one.end);
  const parts = [];
  for (const kid of [...one.kids].sort((a, b) => a.start - b.start)) {
    if (kid.start >= at) parts.push(text.slice(at, Math.min(kid.start, end)));
    at = Math.max(at, kid.end);
  }
  if (at < end) parts.push(text.slice(at, end));
  return parts.map((part) => flat(WORDS.has(one.tag) ? part : withoutComments(part))).filter(Boolean).join('\0');
}

/** 直接在页面上的几样：`<html>`、`<body>` 这几层拆开。 */
function onPage(page) {
  const out = [];
  const open = (list) => {
    for (const one of list) {
      if (SHELL.has(one.tag)) open(one.kids);
      else if (isSeen(one)) out.push(one);
    }
  };
  open(page.elements.filter((one) => one.parent === null));
  return out;
}

/** 两串东西按 `key` 对：回答配上的几对，和各自剩下的几段（两边对着的一起给）。 */
function pair(a, b, key) {
  const pairs = [];
  const left = [];
  let [i, j] = [0, 0];
  const same = (end) => {
    for (; i < end; i += 1, j += 1) pairs.push([a[i], b[j]]);
  };
  for (const { as, ae, bs, be } of diff(a.map(key), b.map(key))) {
    same(as);
    left.push([a.slice(as, ae), b.slice(bs, be)]);
    [i, j] = [ae, be];
  }
  same(a.length);
  return { pairs, left };
}

/** 看不见的那几种，一种一共几处不一样：把同一种的接起来一行一行比，挨着的几行算一处。 */
function places(old, now, wanted) {
  const rows = (page) => {
    let seen = 0; // 装在同一种里面的已经算过了（模板里套模板）
    return page.elements.filter((one) => one.start >= seen && wanted(one) && (seen = one.end)).flatMap((one) => [...lines(page.text.slice(one.start, one.end)), '\0']).map(flat);
  };
  const [a, b] = [rows(old), rows(now)];
  return a.join('\n') === b.join('\n') ? 0 : diff(a, b).length;
}

/**
 * `{ parts: [第几个开始标签……（旧的那份里的，按先后）], added（现在才有的几样）, styles, scripts, others（各几处） }`。两份一样时全是空的；不一样时至少有一项不空。
 */
export function compare(before, after) {
  const [old, now] = [pageOf(before), pageOf(after)];
  const parts = [];
  let added = 0;
  const todo = [[onPage(old), onPage(now)]]; // 还没对的几层，两边各一串。排着做，不递归：套几万层的也比得完
  const into = (one, other) => {
    if (one.hash === other.hash) return;
    const mine = ownWords(before, one);
    if (WHOLE.has(one.tag) || mine !== '' || attrsOf(one) !== attrsOf(other) || mine !== ownWords(after, other)) return void parts.push(one);
    todo.push([one.kids.filter(isSeen), other.kids.filter(isSeen)]);
  };
  while (todo.length > 0) {
    const { left } = pair(...todo.pop(), (one) => one.hash);
    for (const [was, is] of left) {
      const named = pair(was, is, nameOf);
      for (const [one, other] of named.pairs) into(one, other);
      for (const [gone, fresh] of named.left) {
        if (gone.length === fresh.length && gone.every((one, i) => one.tag === fresh[i].tag)) gone.forEach((one, i) => into(one, fresh[i]));
        else {
          for (const one of gone) parts.push(one);
          added += fresh.length;
        }
      }
    }
  }
  const found = {
    parts: parts.map(({ n }) => n).sort((a, b) => a - b), added,
    styles: places(old, now, (one) => STYLE.has(one.tag) || isSheet(one)), scripts: places(old, now, (one) => SCRIPT.has(one.tag)),
    others: places(old, now, (one) => OTHER.has(one.tag) && !isSheet(one)),
  };
  // `<body>` 自己的属性、直接写在上面的字，和说不出是哪一样的（注释、解析器补的壳）：不能当成一样。
  const shells = (page) => page.elements.filter((one) => SHELL.has(one.tag)).map((one) => `${one.tag}\0${attrsOf(one)}\0${one.tag === 'head' ? '' : ownWords(page.text, one)}`).join('\n');
  if (shells(old) !== shells(now)) found.others += 1;
  if (before !== after && !found.parts.length && !added && !found.styles && !found.scripts && !found.others) found.others = 1;
  return found;
}

/** 点中的是第 `n` 样：它在描出来的哪一样里面（最里面的那一样）就是那一样，不然就是它自己。 */
export function partAt(text, n, parts) {
  const wanted = new Set(parts);
  for (let one = pageOf(text).elements[n]; one; one = one.parent) if (wanted.has(one.n)) return one.n;
  return n;
}
