// 网页上的「一处」：说两次改动碰没碰到同一处时，按它切（proposal/reach.mjs 的 asSeen）。纯函数，不引 node: 模块。
// - 样式里是一条声明（`<style>` 里的和写在 style 属性里的都算）；同一条规则里别的声明是别处。
// - 正文是两个标签之间的那段字；标签是它自己（改属性）。
// - 样式、脚本里声明以外的地方，只算改到的那几个字：多出一条规则，不算碰了整段样式。
import { htmlKit } from '../proposal/kits/html.mjs';
import { tagsIn } from './scan.mjs';

/** 整份网页的文字 → 问它：`[from, to)` 换成 `text`，碰的是哪一段，回答 [从, 到]。 */
export function unitsOf(page) {
  const decls = htmlKit({ docs: { 'text/body': { text: page } } }).sources();
  const parts = []; // 照先后、不重叠；它们之间的就是正文的字
  for (const { start, end, inner } of tagsIn(page)) {
    if (!inner) parts.push({ start, end });
    else parts.push({ start, end: inner[0] }, { start: inner[0], end: inner[1], raw: true }, { start: inner[1], end });
  }
  return ({ from, to, text }) => {
    // 正好插在声明末尾的，补的若是下一条（`;` 开头）就不算它。
    const hit = (one) => (from === to ? one.start < from && (from < one.end || (from === one.end && !/^\s*;/.test(text))) : one.start < to && one.end > from);
    const mine = decls.filter(hit);
    if (mine.length > 0) return [Math.min(from, ...mine.map(({ start }) => start)), Math.max(to, ...mine.map(({ end }) => end))];
    const over = parts.filter(({ start, end }) => (from === to ? start < from && from < end : start < to && end > from));
    if (over.some(({ raw }) => raw)) return [from, to];
    if (over.length > 0) return [Math.min(from, over[0].start), Math.max(to, over.at(-1).end)];
    return [parts.findLast(({ end }) => end <= from)?.end ?? 0, parts.find(({ start }) => start >= to)?.start ?? page.length];
  };
}
