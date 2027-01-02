// 「请助手做」接到文档上要答的三问：说着的是哪一类、外面一圈是什么、一个词眼下有没有用。纯函数，只看正文，页面和单测读同一份。
// 词的编号在 editor-kit 的 ask/doc.ts；每个词怎么做在技能 markdown 的 references/asks.md，那里改到多少和这里的线是一起定的。
//
// 一处是正文里的一段 { from, to }（UTF-16 下标，正文的换行已经统一成 \n）；几处是它的列表，空的是整篇。
// 类从位置认：正好罩住一整节的就是一节，别处不另记「现在选的是一节」。
import { frontMatterEnd } from '../oa/front-matter.mjs';
import { headings, plainOf } from '../text/title.mjs';

/** 连着这么多段没有标题，才值得加小标题。 */
const MANY = 5;
/** 选着的字有这么多，才说得上「短一点」。 */
const LONG = 20;
/** 非拉丁字母的字占到这么多，才值得翻成英文。 */
const FOREIGN = 0.1;
/** 正文里引的数有这么多位，才当它引的是表里的。 */
const DIGITS = 3;
/** 灰着的那句里，一列的名字最多几个字。 */
const NAME = 6;

const DRAWN = new Set(['mermaid']);
const MARKS = /^[\s#>|*_`~\-:]*$/;
const IMAGE = /!\[[^\]]*\](?:\(|\[)|<img\b/i;
const ONLY_IMAGE = /^(?:\[?!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])(?:\]\([^)]*\))?\s*|<img\b[^>]*>\s*)+$/i;
const TOTAL = /^(?:合计|总计|总和|总数|共计|累计|total|grand total|sum)(?![a-z])/i;
const PART = /^(?:小计|subtotal)(?![a-z])/i;
const BRIEF = /^(?:摘要|概要|提要|tl\s*;?\s*dr)/i;
const TURNS = /^(?:flowchart|graph|stateDiagram(?:-v2)?|classDiagram|erDiagram)(?![\w-])/;

const letters = (text) => /[\p{L}\p{N}]/u.test(text);
/** 标题里的序号（一、 1. （一））不算它的名字。 */
const unnumbered = (title) => title.replace(/^(?:第?\s*[\d一二三四五六七八九十]{1,3}\s*(?:章|节|部分|[、.．)）])|[（(][\d一二三四五六七八九十]{1,3}[)）])\s*/, '');

// ---- 正文分块 ----

/** 一行表格拆成格：{ from, to, text }。代码里的竖线照样是分格的，转义过的不是（和画表的一样）。 */
function cellsOf(row, at) {
  const bars = [-1];
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === '\\') i += 1;
    else if (row[i] === '|') bars.push(i);
  }
  const cells = bars.map((bar, n) => ({ from: bar + 1, to: bars[n + 1] ?? row.length }));
  const blank = ({ from, to }) => row.slice(from, to).trim() === '';
  if (cells.length > 1 && blank(cells[0])) cells.shift(); // 两头的竖线外面不是格子
  if (cells.length > 1 && blank(cells.at(-1))) cells.pop();
  return cells.map(({ from, to }) => ({ from: at + from, to: at + to, text: plainOf(row.slice(from, to)).trim() }));
}
const RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/**
 * 正文分成一块块：{ kind, from, to }，`kind` 是 heading、table、fence、text。段落照空行分；挨着段落没空行的围栏、表也各算一块。
 * 标题多 level、title；表多 rows（头一行是表头，别的是数据，分隔的那行不在里头）；围栏多 lang、code（里头那几行在哪）。
 */
function blocksOf(text) {
  const lines = [];
  for (let at = 0; at <= text.length;) {
    const end = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at);
    lines.push({ from: at, to: end, text: text.slice(at, end) });
    at = end + 1;
  }
  const titles = new Map(headings(text).titles.map((one) => [one.line - 1, one]));
  const start = frontMatterEnd(text), found = [];
  let open = null;
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    if (line.from < start) continue;
    const title = titles.get(n), fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`{]*)/.exec(line.text);
    if (title) {
      const last = /^ {0,3}#/.test(line.text) ? n : n + 1; // 底下画线的标题占两行
      found.push({ kind: 'heading', from: line.from, to: lines[last].to, level: title.level, title: plainOf(title.text).trim() });
      [open, n] = [null, last];
    } else if (fence) {
      let last = n + 1;
      while (last < lines.length && !(lines[last].text.trimStart().startsWith(fence[1]) && lines[last].text.trim().replace(/^(`+|~+)/, '') === '')) last += 1;
      const code = last > n + 1 ? { from: lines[n + 1].from, to: lines[last - 1].to } : { from: line.to, to: line.to };
      last = Math.min(last, lines.length - 1);
      found.push({ kind: 'fence', from: line.from, to: lines[last].to, lang: fence[2].toLowerCase(), code });
      [open, n] = [null, last];
    } else if (line.text.trim() === '') open = null;
    else if (open === null && line.text.includes('|') && RULE.test(lines[n + 1]?.text ?? '') && cellsOf(line.text, 0).length === cellsOf(lines[n + 1].text, 0).length) {
      let last = n + 1;
      while (lines[last + 1] && lines[last + 1].text.trim() !== '' && !titles.has(last + 1) && !/^ {0,3}(?:`{3,}|~{3,}|>|[-*+] )/.test(lines[last + 1].text)) last += 1;
      found.push({ kind: 'table', from: line.from, to: lines[last].to, rows: [line, ...lines.slice(n + 2, last + 1)].map((row) => cellsOf(row.text, row.from)) });
      n = last;
    } else if (open) open.to = line.to;
    else found.push((open = { kind: 'text', from: line.from, to: line.to }));
  }
  return found;
}

const isDiagram = (block) => block.kind === 'fence' && DRAWN.has(block.lang);
const inside = (place, block) => block.from <= place.from && place.to <= block.to;
const touches = (place, block) => place.from < block.to && block.from < place.to;
/** 去掉两头的空白；什么都不剩是 `null`。 */
function trimmed(text, { from, to }) {
  const words = text.slice(from, to);
  const start = from + words.length - words.trimStart().length;
  return words.trim() === '' ? null : { from: start, to: start + words.trim().length };
}
/** 两处是同一样：差的只是两头的空白和记号（预览里选不中 `## `、表两边的竖线）。 */
const matches = (text, a, b) => [[a.from, b.from], [a.to, b.to]].every(([x, y]) => MARKS.test(text.slice(Math.min(x, y), Math.max(x, y))));

/** 一节：标题起，到下一个同级或更高的标题之前。 */
function sectionsOf(text, blocks) {
  return blocks.flatMap((head, n) => {
    if (head.kind !== 'heading') return [];
    const next = blocks.slice(n + 1).find((one) => one.kind === 'heading' && one.level <= head.level);
    return [{ ...trimmed(text, { from: head.from, to: next?.from ?? text.length }), head }];
  });
}
const bodyOf = (text) => trimmed(text, { from: frontMatterEnd(text), to: text.length });

/** 一处是什么：{ kind, block（它在的、它就是的那一块）, section（它就是的那一节） }。 */
function spotOf(text, place, blocks) {
  const at = trimmed(text, place);
  if (!at || !letters(text.slice(at.from, at.to))) return { kind: 'blank' };
  if (at.to <= frontMatterEnd(text)) return { kind: 'data' };
  const body = bodyOf(text);
  const block = blocks.find((one) => inside(at, one));
  if (block?.kind === 'fence') {
    if (!isDiagram(block)) return { kind: 'code', block };
    return { kind: matches(text, at, block) || matches(text, at, block.code) ? 'diagram' : 'node', block };
  }
  if (block?.kind === 'heading') return { kind: 'words', block };
  if (block?.kind === 'table' && matches(text, at, block)) return { kind: 'table', block };
  if (ONLY_IMAGE.test(text.slice(at.from, at.to))) return { kind: 'image', block };
  if (body && matches(text, at, body)) return { kind: 'whole' };
  const section = sectionsOf(text, blocks).find((one) => matches(text, at, one));
  return section ? { kind: 'section', section } : { kind: 'words', block };
}

/**
 * 说着的是词表里的哪一类：whole、section、words、table、diagram。没有词的几样各叫各的：图里的一格 node、代码块 code、插图 image、
 * 开头的元数据 data、空着的一格 blank。说着几处的，几处是同一类才是那一类，不然是 mixed。
 */
export function kindOf(places, text) {
  if (places.length === 0) return 'whole';
  const blocks = blocksOf(text), [first, ...rest] = places.map((one) => spotOf(text, one, blocks).kind);
  return rest.every((kind) => kind === first) ? first : 'mixed';
}

const cut = (words, most) => ([...words].length > most ? `${[...words].slice(0, most).join('')}…` : words);
/** 它在的最里头那一节。 */
const around = (text, place, blocks) => sectionsOf(text, blocks).findLast((one) => inside(place, one)) ?? null;

/** 卡片上怎么叫它。 */
export function nameOf(places, text) {
  const [place] = places;
  if (!place) return '整篇';
  const blocks = blocksOf(text), { kind, block, section } = spotOf(text, place, blocks);
  const words = cut(plainOf(text.slice(place.from, place.to).replace(/^[\s#>]+/, '').replace(/\s+/g, ' ')).trim(), 12);
  const under = () => around(text, place, blocks)?.head.title;
  const titled = (what, title) => (title ? `${what}「${cut(title, 12)}」` : what);
  const name = {
    whole: () => '整篇', section: () => titled('一节', section.head.title), table: () => titled('一张表', under()), diagram: () => titled('一张图', under()),
    node: () => titled('图里的', words), code: () => '一段代码', image: () => '一张插图', data: () => '开头的元数据', blank: () => '空着的一格',
    words: () => titled(block?.kind === 'heading' ? '标题' : '一段字', words),
  }[kind]();
  return places.length > 1 ? `${name} 等 ${places.length} 处` : name;
}

/** 外面一圈：{ kind, place }，整篇的 `place` 是 `null`。已经是整篇、说着几处的回答 `null`。一节外面就是整篇。 */
export function outer(places, text) {
  if (places.length !== 1) return null;
  const [place] = places, blocks = blocksOf(text), { kind } = spotOf(text, place, blocks);
  if (kind === 'whole') return null;
  const whole = { kind: 'whole', place: null };
  if (kind === 'section') return whole;
  const at = trimmed(text, place) ?? place;
  const holder = blocks.find((one) => inside(at, one));
  if (holder && ((holder.kind === 'table' && kind !== 'table') || kind === 'node')) return { kind: holder.kind === 'table' ? 'table' : 'diagram', place: { from: holder.from, to: holder.to } };
  const section = around(text, at, blocks), body = bodyOf(text);
  if (!section || (body && matches(text, section, body))) return whole;
  return { kind: 'section', place: { from: section.from, to: section.to } };
}

/** 光标停着的这一行是标题的话，标题的那几个字；不是是 `null`。 */
export function titleAt(position, text) {
  const head = blocksOf(text).find((one) => one.kind === 'heading' && one.from <= position && position <= one.to);
  return head ? trimmed(text, { from: head.from + /^[\s#]*/.exec(text.slice(head.from, head.to))[0].length, to: text.indexOf('\n', head.from) < 0 ? head.to : Math.min(head.to, text.indexOf('\n', head.from)) }) : null;
}

// ---- 表里的数 ----

/** 钱的记号、数、单位。 */
const NUMBER = /^(?:[¥￥$€£]|rmb|usd)?\s*([-+−]?)\s*(\d{1,3}(?:[,，]\d{3})+|\d+)(\.\d+)?\s*(%|％|‰|[\p{L}/²³]{0,4})$/iu;
/** 几月几日、几点、哪一年：是数，不是量。 */
const DATE = /^\d{1,4}\s*(?:年|月|日|号|点|时|[-/.:：]\s*\d)/;
/** 表头叫这些的，数加起来没有意义。 */
const NEVER = /^(?:#|№|no\.?|id)$|序号|编号|号码|学号|工号|排名|名次|日期|时间|年份|年度|月份|电话|手机|邮编|版本|单价|均价|平均|[率比]$|占比|比例|百分/i;
const NOT_COUNT = /^(?:#|№|no\.?|id)$|序号|编号|号码|学号|工号|日期|时间|年份|年度|月份|电话|手机|邮编|版本/i;

/** 一格里的数：{ value（去掉千分位的字）, unit }；不是数是 `null`。 */
function numberIn(words) {
  if (DATE.test(words)) return null;
  const found = NUMBER.exec(words);
  return found ? { value: `${found[2].replace(/[,，]/g, '')}${found[3] ?? ''}`, unit: found[4] } : null;
}
/** 一列：叫什么，数据行里哪几格是数。合计、小计的行和列不算在里头。 */
function columnsOf({ rows: [head, ...rows] }) {
  const named = (row, what) => row.some(({ text }) => what.test(text));
  const data = rows.filter((row) => !named(row, TOTAL) && !named(row, PART));
  const columns = head.map(({ text }, n) => {
    const numbers = data.map((row) => numberIn(row[n]?.text ?? '')), have = numbers.filter(Boolean);
    const inOrder = n === 0 && have.length > 1 && have.every(({ value }, i) => i === 0 || Number(value) - Number(have[i - 1].value) === 1);
    return { title: text, n, have, lacks: numbers.length - have.length, inOrder };
  }).filter(({ title }) => !TOTAL.test(title) && !PART.test(title));
  return { data, columns, summed: { row: rows.some((row) => named(row, TOTAL)), any: rows.some((row) => named(row, TOTAL) || named(row, PART)) || named(head, TOTAL) || named(head, PART) } };
}
/** 量得出来的一列：不是序号、日期、号码。 */
const counts = ({ title, inOrder }) => !NOT_COUNT.test(title) && !inOrder;
/** 加得起来的一列：百分比、单价不加，单位不一样的也不加。 */
const adds = (column) => counts(column) && !NEVER.test(column.title) && !column.have.some(({ unit }) => /[%％‰]/.test(unit)) && new Set(column.have.map(({ unit }) => unit).filter(Boolean)).size < 2;
/** 有格格是数的一列就行；没有，可有过半是数的，说差哪一步；都没有是不出。 */
function full(columns) {
  if (columns.some(({ have, lacks }) => have.length > 0 && lacks === 0)) return true;
  const [near] = columns.filter(({ have, lacks }) => have.length > lacks).sort((a, b) => a.lacks - b.lacks);
  return near ? `${near.title ? `「${cut(near.title, NAME)}」列` : `第 ${near.n + 1} 列`}还有 ${near.lacks} 格不是数` : false;
}

// ---- 一个词有没有用 ----

const foreign = (text) => {
  const all = text.match(/\p{L}/gu) ?? [];
  return all.length > 0 && all.filter((one) => !/\p{Script=Latin}/u.test(one)).length >= all.length * FOREIGN;
};
const isProse = (text, one) => one.kind === 'text' && letters(text.slice(one.from, one.to)) && !ONLY_IMAGE.test(text.slice(one.from, one.to));

/** 每个词问的是一处：`text` 正文，`at` 说着的那一段，`own` 那几个字，`blocks` 全篇的块，`block` 它在的那一块。没列在这里的有字就出。 */
const WHEN = {
  'order.heads': ({ blocks }) => {
    let run = 0;
    return blocks.some(({ kind }) => (run = kind === 'heading' ? 0 : run + 1) >= MANY);
  },
  'order.brief': ({ text, blocks }) => {
    const first = blocks.find((one) => isProse(text, one));
    return !blocks.some(({ kind, title }) => kind === 'heading' && BRIEF.test(unnumbered(title))) && !(first && BRIEF.test(plainOf(text.slice(first.from, first.to).replace(/^[\s>]+/, '')).trim()));
  },
  'line.short': ({ own }) => [...own.replace(/\s/g, '')].length >= LONG,
  'form.english': ({ own }) => foreign(own),
  'copy.english': ({ own }) => foreign(own),
  'add.draw': ({ text, at, blocks }) => !blocks.some((one) => touches(at, one) && (isDiagram(one) || (one.kind !== 'fence' && IMAGE.test(text.slice(one.from, one.to))))),
  'grid.total': ({ block }) => {
    const { columns, summed } = columnsOf(block);
    return !summed.row && full(columns.filter(adds));
  },
  'grid.chart': ({ block }) => {
    const { data, columns } = columnsOf(block);
    return data.length >= 2 && full(columns.filter(counts));
  },
  'grid.sums': ({ text, block, blocks }) => {
    const { columns, summed } = columnsOf(block);
    if (summed.any) return true;
    const long = (value) => value.replace('.', '').length >= DIGITS;
    const own = new Set(columns.filter(counts).flatMap(({ have }) => have.map(({ value }) => value)).filter(long));
    return blocks.some((one) => one.kind === 'text' && (text.slice(one.from, one.to).match(/\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []).some((found) => own.has(found.replace(/[,，]/g, ''))));
  },
  'chart.turn': ({ text, block }) => {
    const code = text.slice(block.code.from, block.code.to).replace(/^\s*---\n[\s\S]*?\n\s*---\s*\n/, '');
    return TURNS.test(code.split('\n').map((line) => line.trim()).find((line) => line !== '' && !line.startsWith('%%')) ?? '');
  },
  'chart.match': ({ text, blocks }) => blocks.some((one) => isProse(text, one)),
  // 旋钮拨的是一句句话：标题、表里的字、整节只有表和图的没有得拨。
  dials: ({ text, at, blocks }) => !blocks.some((one) => one.kind === 'table' && inside(at, one)) && blocks.some((one) => touches(at, one) && isProse(text, one)),
};
/** 换成条目、表格、图：表格里的字不行，标题也不行（一行标题换不成一张表）。 */
const reshapes = ({ at, block, blocks }) => block?.kind !== 'heading' && !blocks.some((one) => one.kind === 'table' && touches(at, one));
for (const id of ['form.list', 'form.table', 'form.diagram']) WHEN[id] = reshapes;

/**
 * `id`：词的编号（`order.heads`），两颗整的是 `see`、`dials`。`places`：说着哪几处，空的是整篇。`text`：现在的正文。
 * 回答 `true` 出、`false` 不出；差一步就用得上的说一小句（editor-kit 的 ask/table.ts 的 `Useful`）。说着几处的，每一处都用得上才算。
 */
export function useful(id, places, text) {
  const blocks = blocksOf(text), when = Object.hasOwn(WHEN, id) ? WHEN[id] : () => true;
  const body = bodyOf(text);
  if (!body || !letters(text.slice(body.from, body.to))) return false;
  let said = true;
  for (const place of places.length > 0 ? places : [body]) {
    const at = trimmed(text, place);
    if (!at || !letters(text.slice(at.from, at.to))) return false;
    const block = blocks.find((one) => inside(at, one));
    if (id.startsWith('grid.') && block?.kind !== 'table') return false;
    if (id.startsWith('chart.') && !(block && isDiagram(block))) return false;
    const answer = when({ text, at, own: text.slice(at.from, at.to), blocks, block });
    if (answer === false) return false;
    if (answer !== true) said = answer;
  }
  return said;
}
