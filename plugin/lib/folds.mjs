// 给助手看的文字里，把它读了也没用的大段（内嵌的图片、字体、整个贴进来的脚本库）折成一小截占位；助手写回来时原样带着，再换回原文。
// 折哪几段由格式说（formats/index.mjs 的 folds），这里只管折、展开和认占位。文件和版本记录里的永远是原文。
//
// - 占位是 `⟦省略:<内容 sha256 的前 12 位>:<多少字>字⟧`，同样的内容占位一样。
// - 换不回原文的占位一律不许写进文件（unfold 回答 missing）。例外：现在的文字里本来就有这几个字，那是人写的，原样留着。
import { createHash } from 'node:crypto';

const sha256 = (text) => createHash('sha256').update(text).digest('hex'); // 不从 files.mjs 拿：它引着格式表，格式又引这里
const OPEN = '⟦省略:';
const MARK = /⟦省略:[0-9a-f]{12}:\d+字⟧/g;
const LIKE = /⟦省略:[^⟧\n]{0,60}⟧?/g; // 长得像占位的：抄漏了、改过几个字的也算
export const FOLDED = '`⟦省略:…⟧` 是没给出的一大段（内嵌的图片、字体、脚本库），不是原文。edits 的 old、new 和 content 里原样带着它就会换回原文；删掉它就是删掉那一段；不要改它里面的字。';

const kept = new Map(); // 文字 → 折好的几段，最近用过的在后面
const KEPT = 2;
/** `text` 里折起来的几段：[{ start, end, mark }]，按先后。`find(text)` 回答 [{ start, end }]（按先后、不重叠）。 */
export function foldsOf(text, find) {
  if (!find) return [];
  const list = kept.get(text) ?? find(text).map(({ start, end }) => ({ start, end, mark: `${OPEN}${sha256(text.slice(start, end)).slice(0, 12)}:${end - start}字⟧` }));
  kept.delete(text);
  kept.set(text, list);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  return list;
}

/** `text` 从 `from` 到 `to`（不含），折起来的几段换成占位。 */
export function folded(text, folds, from = 0, to = text.length) {
  let out = '';
  let at = from;
  for (const { start, end, mark } of folds) {
    if (start < at || end > to) continue;
    out += text.slice(at, start) + mark;
    at = end;
  }
  return out + text.slice(at, to);
}

/**
 * 助手写来的几段文字，占位换回原文。`text`、`find`：现在的文字和它怎么折；`older()`：异步地一份一份给以前的文字（占位可能是从旧版本里抄来的）。
 * 回答 { texts }，或 { missing: 换不回去的那一个 }。
 */
export async function unfold(given, text, find, older) {
  if (!find || !given.some((one) => one.includes(OPEN))) return { texts: given };
  const known = new Map();
  const learn = (source) => {
    for (const { start, end, mark } of foldsOf(source, find)) if (!known.has(mark)) known.set(mark, source.slice(start, end));
  };
  const unknown = () => given.flatMap((one) => one.match(MARK) ?? []).some((mark) => !known.has(mark) && !text.includes(mark));
  learn(text);
  if (unknown()) {
    for await (const source of older()) {
      learn(source);
      if (!unknown()) break;
    }
  }
  let missing = null;
  const texts = given.map((one) => one.replace(LIKE, (like) => {
    if (known.has(like)) return known.get(like);
    if (!text.includes(like)) missing ??= like;
    return like;
  }));
  return missing === null ? { texts } : { missing };
}
