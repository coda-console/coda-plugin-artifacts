// 恢复这一样：看着旧版本，把其中一个元素换回那时的样子，别处一个字节不动。纯函数，不引 node: 模块。
//
// 照旧的那份给它建锚，在现在的这份里认（anchor.mjs）：准的、推的，反过来认也是它，才换；猜的、没了的不换。换完再解析一遍核对：
// 它就是那时的样子，再认一次还是它，它外面的一样没变。源码里没写结束标签的，换到别处可能把后面的吃进去，核对不过就不换。
import { dominantEol } from '../text/diff.mjs';
import { anchorOf, findAnchor } from './anchor.mjs';
import { pageOf } from './page.mjs';
import { isPageTag } from './say.mjs';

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

/**
 * 旧的 `old` 里第 `n` 个开始标签的那一样，放回 `now`。回答
 * - `{ how: 'write', text, was }`：整份新的文字；`was` 是现在这份里被换掉的那一段；
 * - `{ how: 'same' }` 和现在的一样；`{ how: 'whole' }` 是整页，不这样换；`{ how: 'unsure' }` 认不准。
 */
export function putBack(old, now, n) {
  const then = pageOf(old).elements[n];
  if (!then) return { how: 'unsure' };
  if (isPageTag(then.tag) || then.tag === 'head') return { how: 'whole' };
  const anchor = anchorOf(old, n);
  const { sure, element } = findAnchor(now, anchor);
  if (!element || (sure !== 'exact' && sure !== 'likely')) return { how: 'unsure' };
  if (element.hash === then.hash) return { how: 'same' };
  // 反过来也要认到它：那一样其实删掉了、剩下长得像的隔壁时，隔壁在旧的那份里认到的是它自己。
  if (findAnchor(old, anchorOf(now, element.n)).element !== then) return { how: 'unsure' };
  const eol = dominantEol(now) ?? '\n';
  const piece = old.slice(then.start, then.end).replace(/\r\n|\r|\n/g, eol);
  const text = now.slice(0, element.start) + piece + now.slice(element.end);
  const page = pageOf(text);
  const put = page.starts.get(element.start);
  if (put?.hash !== then.hash || put.end !== element.start + piece.length || !intact(pageOf(now), page, element, put)) return { how: 'unsure' };
  if (findAnchor(text, anchor).element !== put) return { how: 'unsure' }; // 换完再认却认到了别处：里外几层长得一样，说不准该换哪一层
  return { how: 'write', text, was: now.slice(element.start, element.end) };
}
