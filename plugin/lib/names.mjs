// 名字：标题怎么收拾、文件名去掉扩展名叫什么、人打的名字会存成哪个文件。纯函数，不引 node: 模块：模块和视图用同一份。
// 这里只看字面；文件夹在不在、有没有同名的由模块查（home.mjs）。

const TITLE_MAX = 200; // 标题只当一行字放，再长的截掉
const FILE_NAME_BYTES = 255 - 17; // 写回时的临时文件名还要多 17 个字符（files.mjs 的 tempPathOf）

/** 这个文件名太长：建得出来，之后的改动也写不回去。 */
export const tooLong = (name) => new TextEncoder().encode(name).length > FILE_NAME_BYTES;

// 文件里的标题不可信：控制字符、零宽字符、改变文字方向的字符会让一行字显示成别的样子。拼表情用的连接符（U+200D）和 U+200C 留着。
const HIDDEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/** 标题收拾成一行：折掉空白和看不见的字符，截到 TITLE_MAX 字；不是字符串、收拾完是空的回答 null。 */
export function tidyTitle(value) {
  if (typeof value !== 'string') return null;
  const flat = value.slice(0, 4 * TITLE_MAX).replace(HIDDEN, '').replace(/\s+/g, ' ').trim().toWellFormed();
  return (flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : flat) || null;
}

const typedEnd = (text, { typed }) => typed.filter((one) => text.toLowerCase().endsWith(one)).sort((a, b) => b.length - a.length)[0];

/** `name` 去掉这种格式的扩展名，连同多打的（`x.json.board.json` → `x`）。`format` 只用到 typed（小写，带点）。 */
export function stemOf(format, name) {
  for (let end; (end = typedEnd(name, format)); ) name = name.slice(0, -end.length);
  return name;
}

/** 比较名字用：不分大小写，不分拆开写和合起来写的重音（macOS 的文件名可能是拆开的）。 */
export const folded = (text) => text.normalize('NFC').toLowerCase();

/**
 * 人打的名字会存成什么。`wanted`：选着的那种格式；`formats`：全部格式，每种要有 name、extensions、typed。
 * 回答 { format（名字）, forced（扩展名写明了是哪一种）, dir, stem, path } 或 { format, forced, reason }；什么都没打时两样都没有。
 */
export function planName(text, wanted, formats) {
  let rest = String(text ?? '').trim();
  rest = (/^(["'`])(.*)\1$/s.exec(rest)?.[2] ?? rest).trim().replace(/^(?:\.\/)+/, '');
  if (!rest) return { format: wanted, forced: false };
  const said = formats.map((one) => ({ one, end: typedEnd(rest, one) })).filter(({ end }) => end).sort((a, b) => b.end.length - a.end.length)[0]?.one;
  const format = said ?? formats.find((one) => one.name === wanted);
  const answer = { format: format.name, forced: Boolean(said) };
  const refuse = (reason) => ({ ...answer, reason });
  const parts = stemOf(format, rest).split('/');
  if (/^[/~\\]|^[a-z]:[\\/]/i.test(rest) || parts.includes('..')) return refuse('只能建在这个工作目录里');
  const stem = parts.pop().trim();
  const dirs = parts.map((part) => part.trim()).filter((part) => part && part !== '.');
  if (!stem || [stem, ...dirs].some((part) => part.startsWith('.') || /[\\:\u0000-\u001f\u007f]/.test(part)) || !rest.isWellFormed()) return refuse('名字不能是空的，也不能带冒号、反斜线或以点开头');
  const name = stem + format.extensions[0];
  if (tooLong(name)) return refuse('名字太长了');
  const dir = dirs.join('/');
  return { ...answer, dir, stem, path: dir ? `${dir}/${name}` : name };
}
