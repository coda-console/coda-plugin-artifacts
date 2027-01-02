// 「请助手做」在白板上问的三句：说着的是哪一类、外面一圈是什么、一个词眼下有没有用。纯函数，只看文档，不看画面量出来的大小：页面和模块问同一份，答得一样。
// 词的编号在 editor-kit 的 ask/board.ts；每个词怎么做在技能 board 的 references/asks.md，那里做得了什么和这里的线是一起定的。
//
// `spot`：说着的是哪儿，就是批注存下的 `location`：`{}` 是整块白板；`ids` 是哪几样；带 `part` 的是里头几个字、一格、插图一层；带 `w` 的是圈的一块；只有 `x`、`y` 的是一处空地。
// `documents`：白板的文档，路径 → 元素（Map）。
import { boardKit } from '../proposal/kits/board.mjs';

const NOTES = ['note', 'shape', 'text'];
/** 排得整齐的：箭头、分区、笔迹、贴纸不算。 */
const BLOCKS = [...NOTES, 'table', 'image', 'link', 'html', 'timer'];
const PICTURE = /^data:image\/(png|jpe?g|webp)[;,]/i;

const at = (documents, id) => documents.get(`elements/${id}`);
const locked = (element) => element.locked === true;
/** 看得到的字有几个：加粗的星号、链接的地址、空白不算。 */
const long = ({ text }) => (typeof text === 'string' ? [...text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|\s/g, '')].length : 0);
/** 有字的便签、形状、文字：表里数的「张、件」都是它。 */
const written = (element) => NOTES.includes(element.type) && long(element) > 0;
const inTable = ({ type, rows }) => type === 'table' && Object.values(rows ?? {}).some((row) => Object.entries(row ?? {}).some(([key, cell]) => key !== 'at' && String(cell ?? '').trim() !== ''));

/** 词表里的哪一类（`BoardKind`）。没有词的回它自己是什么：几个字 `words`、圈的一块 `area`、空地 `point`、没了的 `gone`，别的是元素的类型。 */
export function kindOf(spot, documents) {
  const { ids, part, w, x } = spot ?? {};
  if (typeof part === 'string') return 'words';
  if (w !== undefined) return 'area';
  if (!Array.isArray(ids) || ids.length === 0) return x === undefined ? 'whole' : 'point';
  if (ids.length > 1) return 'several';
  const type = at(documents, ids[0])?.type;
  return type === undefined ? 'gone' : NOTES.includes(type) ? 'note' : type === 'container' ? 'frame' : type === 'image' ? 'picture' : type;
}

/**
 * 外面一圈，写法和 `spot` 一样：几个字的外面是那一样东西；都在一个分区里的是那个分区（分区套着分区的取最里头那个）；别的是整块白板。已经是整块的没有，回 `null`。
 */
export function outer(spot, documents) {
  const kind = kindOf(spot, documents);
  if (kind === 'whole') return null;
  const ids = spot.ids ?? [];
  if (kind === 'words') return at(documents, ids[0]) ? { ids: [ids[0]] } : {};
  const mine = ids.filter((id) => at(documents, id) && at(documents, id).type !== 'arrow');
  if (mine.length === 0) return {};
  const kit = boardKit({ docs: documents });
  const size = (id) => { const { w, h } = kit.box(id); return w * h; };
  const [inmost] = kit.ids('container').sort((a, b) => size(a) - size(b)).filter((id) => { const inside = new Set(kit.members(id)); return mine.every((one) => inside.has(one)); });
  return inmost === undefined ? {} : { ids: [inmost] };
}

/** 说着的这些元素：整块是全部，分区是里面的，别的就是点着的那几样。 */
function scopeOf(kind, spot, documents) {
  if (kind === 'whole') return [...documents].flatMap(([path, element]) => (path.startsWith('elements/') ? [element] : []));
  const ids = kind === 'frame' ? boardKit({ docs: documents }).members(spot.ids[0]) : spot.ids ?? [];
  return ids.flatMap((id) => at(documents, id) ?? []);
}

const count = (list, is) => list.filter(is).length;
const open = (is) => (element) => is(element) && !locked(element);
/** 锁着的改不了、删不了、挪不了，要动它的词数的时候不算它；只看它、照它写新的词算。 */
const WORDS = {
  'tidy.sort': (list) => count(list, open(written)) >= 6,
  'tidy.dedupe': (list) => count(list, open(written)) >= 3,
  'tidy.align': (list) => count(list, open(({ type }) => BLOCKS.includes(type))) >= 3,
  'tidy.merge': (list) => count(list, open(written)) >= 2,
  'tidy.grid': (list) => count(list, written) >= 3,
  'clear.link': (list) => count(list, written) >= 2,
  'clear.flow': (list) => count(list, open(written)) >= 3,
  'clear.brief': (list) => count(list, written) >= 3,
  'line.short': ([one]) => !locked(one) && long(one) >= 20,
  'line.plain': ([one]) => !locked(one) && long(one) >= 10,
  'line.pick': ([one]) => !locked(one) && long(one) > 0,
  'think.more': (list) => list.some(written),
  'think.split': ([one]) => !locked(one) && long(one) >= 20,
  'photo.redraw': ([{ src }]) => PICTURE.test(src ?? ''),
  'photo.text': ([{ src }]) => PICTURE.test(src ?? ''),
  'check.clash': (list) => count(list, written) >= 3,
  'check.loose': (list) => list.some(({ type }) => type === 'arrow'),
  'copy.doc': (list) => list.some((one) => written(one) || inTable(one)),
  'copy.todo': (list) => list.some((one) => written(one) || inTable(one)),
  see: (list) => list.length > 0,
  dials: (list) => list.some(open(({ type }) => NOTES.includes(type))) || count(list, open(({ type }) => type !== 'arrow')) >= 2,
};

/** `id`：词的编号（`tidy.sort`），两颗整的是 `see`、`dials`。回 `true` 出、`false` 不出；白板没有差一步的。这一类有没有这个词写在表里，不在这儿问。 */
export function useful(id, spot, documents) {
  const kind = kindOf(spot, documents), list = scopeOf(kind, spot, documents);
  return list.length > 0 && Object.hasOwn(WORDS, id) && WORDS[id](list);
}
