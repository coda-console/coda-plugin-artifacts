// 恢复这一样：看着旧版本，把其中一个元素换回那时的样子，别处一个字节不动。纯函数，不引 node: 模块。
//
// 换错一处就盖掉了别处现在的内容，所以宁可说分不清。两种认法说的是同一样才换：
// - 照旧的那份给它建锚，在现在的这份里认（anchor.mjs）：准的、推的，反过来认也是它；
// - 照它在哪、和谁挨着（tie.mjs）：正着反着也都是它。字再像也不够：一张删了、隔壁那张改了几个字，看上去就是它。
// 到哪为止说不准的（没写结束标签、里面又装着东西）一律说分不清：前后两份里说的未必是同一段。
// 换完再解析一遍核对：它就是那时的样子，再认一次还是它，它外面的一样没变。源码里没写结束标签的，换到别处可能把后面的吃进去，核对不过就不换。
import { dominantEol } from '../text/diff.mjs';
import { anchorOf, findAnchor } from './anchor.mjs';
import { pageOf } from './page.mjs';
import { isPageTag } from './say.mjs';
import { isBounded, movedOut, tie } from './tie.mjs';

/** 换上去以后，外面的元素还是不是那些：换掉的一段之前、之后的几个标签和里面原样，它们自己各在原来那一层里。 */
function intact(was, now, one, put) {
  const grown = put.end - one.end;
  const outside = (page, start, end) => page.elements.filter((each) => each.end <= start || each.start >= end || (each.start < start && each.end >= end));
  const [a, b] = [outside(was, one.start, one.end), outside(now, put.start, put.end)];
  const moved = (at) => (at >= one.end ? at + grown : at);
  return a.length === b.length && a.every((each, i) => {
    const other = b[i];
    return each.tag === other.tag && other.start === moved(each.start) && other.tagEnd === moved(each.tagEnd) && other.end === moved(each.end)
      && (each.parent ? moved(each.parent.start) === other.parent?.start : other.parent === null);
  });
}

/** 没字、没属性，里面也没有一样还是原来的：只剩一个空壳子，没有什么可认。 */
const isBlank = (then, now) => then.words === '' && then.attrs.length === 0 && !then.kids.some(({ hash }) => now.kids.some((kid) => kid.hash === hash));
/**
 * 多包了一层、拆了一层时，写着一样的里外两层，认到的可能是隔壁那一层：
 * 里面有一样，装着的比它自己更像原来的；属性换到了隔壁那一层；或者只装着、只装在一个同名的里头，前后不一样（开始标签一字没改的不用看）。
 */
function isOffByOne(then, now) {
  const shared = (a, b) => a.kids.filter(({ hash }) => b.kids.some((kid) => kid.hash === hash)).length;
  const own = shared(then, now);
  if (now.kids.some((kid) => shared(then, kid) > own) || then.kids.some((kid) => kid.hash === now.hash || shared(kid, now) > own)) return true;
  const wears = (one, attrs) => Boolean(one) && attrs.length > 0 && String(one.attrs) === String(attrs);
  if (String(then.attrs) !== String(now.attrs) && (wears(now.parent, then.attrs) || wears(then.parent, now.attrs) || now.kids.some((kid) => wears(kid, then.attrs)))) return true;
  const inner = (one) => one.kids.length === 1 && one.kids[0].tag === one.tag;
  const outer = (one) => one.parent?.kids.length === 1 && one.parent.tag === one.tag;
  return inner(then) !== inner(now) || (outer(then) !== outer(now) && String(then.attrs) !== String(now.attrs));
}

/**
 * 旧的 `old` 里第 `n` 个开始标签的那一样，放回 `now`。回答
 * - `{ how: 'write', text, was }`：整份新的文字；`was` 是现在这份里被换掉的那一段；
 * - `{ how: 'same' }` 和现在的一样；`{ how: 'whole' }` 是整页，不这样换；
 * - `{ how: 'gone' }` 现在没有它了；`{ how: 'unsure' }` 分不清现在哪一样是它；`{ how: 'tangled' }` 认得出，换上去却会动到它外面的。
 */
export function putBack(old, now, n) {
  const [before, after] = [pageOf(old), pageOf(now)];
  const then = before.elements[n];
  if (!then) return { how: 'unsure' };
  if (isPageTag(then.tag) || then.tag === 'head') return { how: 'whole' };
  const anchor = anchorOf(old, n);
  const { sure, element } = findAnchor(now, anchor);
  const known = sure === 'exact' || sure === 'likely';
  if (known && element.hash === then.hash) return { how: 'same' };
  if (!after.byTag.has(then.tag)) return { how: 'gone' }; // 整份换过了，连一个同名的都没有
  const [forth, back] = [tie(before, after), tie(after, before)];
  const place = forth(then);
  if (place === 'gone') {
    // 位置上没有了，字还认得出一样：那一样得本来就是别的，才说没了；不然可能是挪走了。
    const other = element && back(element);
    return { how: !element || (typeof other === 'object' && other !== then) ? 'gone' : 'unsure' };
  }
  if (!known || place !== element || back(element) !== then || findAnchor(old, anchorOf(now, element.n)).element !== then) return { how: 'unsure' };
  if (isBlank(then, element) || isOffByOne(then, element) || !isBounded(before, then) || !isBounded(after, element)) return { how: 'unsure' };
  if (movedOut(before, after, then, element)) return { how: 'unsure' }; // 里面有一样挪到外面去了：放回去就成了两份
  const eol = dominantEol(now) ?? '\n';
  const piece = old.slice(then.start, then.end).replace(/\r\n|\r|\n/g, eol);
  const text = now.slice(0, element.start) + piece + now.slice(element.end);
  const page = pageOf(text);
  const put = page.starts.get(element.start);
  if (put?.hash !== then.hash || put.end !== element.start + piece.length || !intact(after, page, element, put)) return { how: 'tangled' };
  if (findAnchor(text, anchor).element !== put) return { how: 'unsure' }; // 换完再认却认到了别处：里外几层长得一样，说不准该换哪一层
  return { how: 'write', text, was: now.slice(element.start, element.end) };
}
