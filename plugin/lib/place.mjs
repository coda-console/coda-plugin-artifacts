// 一处怎么写成一行地址、怎么读回来、怎么从一版走到另一版。通用的都在这里，不认识哪种文件；格式只答三件：readPlace、follow、tell（见 formats/index.mjs）。
// 不引 node: 模块，页面也能用。
//
// 一行地址：`文件@第几版#路径[里面的一块]「原话」`。
// - 字的范围写 [起:止]，到「止」前面一个字为止；数是 JS 字符串的下标，换行按 \n。点写 [x,y]，块写 [x,y,宽,高]。
// - 原话给人看，也拿来核对：数字写偏了，那里的字就和原话对不上。空白折成一个空格，长的只写两头。
//   它只在最后：`#` 右边从头一个「 到末尾全是它（路径、方括号里的「 都转义），里头照原样写，写着什么都不用转义。
// - 地址只在交出去时现写，不存。写不成一行的用 `t-…:第几处` 指回批注里存着的那份。
import { BufferError } from './errors.mjs';
import { hunksOf, spansOf } from './text/spans.mjs';

const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
/** 报错里怎么叫这一版；没写是第几版的，照的就是现在。 */
export const inVersion = (v) => (v === undefined ? '现在这一版' : `第 ${v} 版`);

// ---- 转义 ----

const hex = (char) => (char < '\x80' ? `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(char));
const FILE = /[%#>\s\p{Cc}]/gu;
const STEP = /[%#>\s\p{Cc}[「.,()/]/gu;
const BLOCK = /[%[\]「>\p{Cc}]/gu;
const plain = (text) => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (bytes) => {
  try {
    return decodeURIComponent(bytes);
  } catch {
    return bytes;
  }
});

// ---- 原话 ----

const HEAD = 14;
const TAIL = 8;
const QUOTE = 24;
const flat = (text) => text.replace(/\s+/g, ' ');
/** 地址里怎么写这几个字：空白折成一个空格，超过 24 个字的写头 14 个、`…`、尾 8 个，不拆开表情。 */
export function quoteOf(words) {
  const all = flat(words);
  if (all.length <= QUOTE) return all;
  return `${all.slice(0, HEAD).replace(/[\uD800-\uDBFF]$/, '')}…${all.slice(-TAIL).replace(/^[\uDC00-\uDFFF]/, '')}`;
}
/** 那里的字 `here` 是不是写着的 `words`：写全的照写全的比，缩写过的照缩写比。 */
export const sameWords = (here, words) => quoteOf(here) === words || flat(here) === flat(words);

/** `words` 在 `text` 里的每一处 [{ start, end }]；写的人折过空白，一个空格对得上一串空白。 */
function everyWords(text, words) {
  if (words === '') return [];
  const like = new RegExp(flat(words).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+'), 'g');
  const found = [];
  for (let one = like.exec(text); one; one = like.exec(text)) {
    found.push({ start: one.index, end: one.index + one[0].length });
    like.lastIndex = one.index + Math.max(1, /^\s*/.exec(one[0])[0].length); // 叠着的也算一处；同一串空白不算两处
  }
  return found;
}

// ---- 方括号里的三种：字的范围、一点、一块 ----

const NUMBER = '\\s*(-?\\d+(?:\\.\\d+)?)\\s*';
const POINT = new RegExp(`^${NUMBER},${NUMBER}$`);
const BOX = new RegExp(`^${NUMBER},${NUMBER},${NUMBER},${NUMBER}$`);
const SPAN_WRITTEN = '字的范围写 [起:止]，如 [2:5]';
const short = (number) => String(Math.round(number * 100) / 100 || 0);
/** 宽、高：再细也不写成 0，写成 0 读回来就不是一块了。 */
const wide = (number) => short(Math.max(0.01, number));

export const spanBlock = ({ start, end }) => `${start}:${end}`;
export const pointBlock = ({ x, y }) => `${short(x)},${short(y)}`;
export const boxBlock = ({ x, y, w, h }) => [short(x), short(y), wide(w), wide(h)].join(',');
/** 是一点回答 { x, y }，不是回答 null。 */
export function pointIn(block) {
  const [, x, y] = POINT.exec(block) ?? [];
  return x === undefined ? null : { x: Number(x), y: Number(y) };
}
/** 是一块（宽高大于 0）回答 { x, y, w, h }，不是回答 null。 */
export function boxIn(block) {
  const [x, y, w, h] = (BOX.exec(block) ?? []).slice(1).map(Number);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
/** 只收一个方括号的地方用：没有是 undefined，多了抛错。 */
export function oneBlock(blocks) {
  if (blocks.length > 1) throw invalid(`这一版一处只收一个方括号，写了 ${blocks.length} 个：${blocks.map((one) => `[${one}]`).join('')}`);
  return blocks[0];
}

/**
 * 地址说的是 `text` 里的哪几个字：{ start, end }；方括号和原话都没写回答 null。
 * 带着数字的拿原话核，对不上不收；只写原话的要恰好出现一次；只写数字的收（没得核）。`v`：照的是第几版，报错里用。
 */
export function spanIn(text, { blocks, words, v }) {
  const block = oneBlock(blocks);
  if (block === undefined) {
    if (words === undefined) return null;
    const found = everyWords(text, words);
    if (found.length === 1) return found[0];
    if (found.length > 1) throw invalid(`「${words}」有 ${found.length} 处，多带几个字`);
    throw absent(`${inVersion(v)}那里没有「${words}」${words.includes('…') ? '。缩写过的原话要带上 [起:止]' : ''}`);
  }
  const [, from, to] = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(block) ?? [];
  const [start, end] = [Number(from), Number(to)];
  if (from === undefined || start >= end) throw invalid(SPAN_WRITTEN);
  if (end > text.length) throw invalid(`[${start}:${end}] 出了头：${inVersion(v)}那里一共 ${text.length} 个字`);
  const here = text.slice(start, end);
  if (words !== undefined && !sameWords(here, words)) throw invalid(`对不上：写的是「${words}」，${inVersion(v)}那里是「${quoteOf(here)}」。照原样抄，或者只写原文`);
  return { start, end };
}

// ---- 一行地址 ----

/** 写成一行。`path` 是一段一段没转义的，[] 是整份；`v` 是 null 或不给，就不带 `@第几版`；`words` 是没截过的原话。 */
export function writeAt({ file, v, path = [], blocks = [], words }) {
  const inside = path.map((step) => step.replace(STEP, hex)).join('/') + blocks.map((one) => `[${one.replace(BLOCK, hex)}]`).join('');
  const version = Number.isInteger(v) ? `@${v}` : '';
  return `${file.replace(FILE, hex)}${version}${inside || !version ? `#${inside}` : ''}${words ? `「${quoteOf(words)}」` : ''}`;
}

/** `#` 右边那一截 → { path, blocks, words? }。 */
function insideOf(text) {
  const quoted = text.indexOf('「');
  const [head, tail] = quoted < 0 ? [text, ''] : [text.slice(0, quoted), text.slice(quoted)];
  // 穿进引用的：外面那张卡片整样指，不带原话，所以拆段的 ` >> ` 只会在原话前面。
  if (/\s>>\s/.test(head)) throw invalid('这一版还指不进卡片里，单独打开那份再指');
  if (tail && !tail.endsWith('」')) throw invalid('原话要整段放在「」里，后面别再写字');
  const [, steps, written] = /^([^[]*)((?:\[[^[\]]*\])*)$/.exec(head) ?? [];
  if (steps === undefined) throw invalid(SPAN_WRITTEN);
  const more = /[.(),].*$/.exec(steps);
  if (more) throw invalid(`这一版还指不到「${more[0]}」这样的一处，只指到它所在的那一样`);
  return {
    path: steps === '' ? [] : steps.split('/').map(plain),
    blocks: [...written.matchAll(/\[([^[\]]*)\]/g)].map(([, one]) => plain(one)),
    ...(tail ? { words: tail.slice(1, -1) } : {}),
  };
}

const VERSION = /^(?:@(\d+))?(?:#([^]*))?$/;
/** 是这份文件的地址：{ v?, inside }，不是回答 null。`names`：这份文件的几种叫法，照地址的写法、照原样写都认。 */
function ownAddress(at, names) {
  for (const name of names) {
    for (const written of new Set([name.replace(FILE, hex), name])) {
      const rest = at.startsWith(written) ? at.slice(written.length) : '';
      const [, v, inside] = (rest && VERSION.exec(rest)) || [];
      if (v !== undefined || inside !== undefined) return { v, inside };
    }
  }
  const [, file, v, inside] = /^([^#]*?)(?:@(\d+))?(?:#([^]*))?$/.exec(at) ?? [];
  return file && (v !== undefined || inside !== undefined) && names.includes(plain(file)) ? { v, inside } : null;
}
/** 像一行地址、说的却是别的文件：那份文件叫什么。 */
const OTHER = /^([^\s#]+?\.[A-Za-z0-9]{1,12})(?:@\d+(?:#[^]*)?|#(?:$|\[|(?:elements|text|dom|layers|keys)\/)[^]*)$/;

/**
 * 助手写的一处 → 三种之一。`names`：这份文件的几种叫法（对外的名字、只写文件名的）。写错了抛 invalid，说清哪里不对。
 * - { thread, nth }：批注里的第几处，从 1 数起；
 * - { v?, path, blocks, words? }：这份文件里的一处；
 * - { short, other? }：手写的短写（元素编号、一小段原文、四个数的数组），由格式认。`other`：它像是另一份文件的地址，先当短写找，找不到再说。
 */
export function readAt(at, names) {
  if (typeof at !== 'string') return { short: at };
  const line = at.trim();
  const [, thread, nth] = /^(t-[0-9a-f]{12})(?:#\d+)?(?::(\d+))?$/.exec(line) ?? [];
  if (thread) {
    if (!(Number(nth) >= 1)) throw invalid(`批注里的一处写 编号:第几处，从 1 数起，如 ${thread}:1`);
    return { thread, nth: Number(nth) };
  }
  const own = ownAddress(line, names);
  if (own) return { ...(own.v === undefined ? {} : { v: Number(own.v) }), ...insideOf(own.inside ?? '') };
  const other = OTHER.exec(line)?.[1];
  return { short: at, ...(other ? { other: plain(other) } : {}) };
}

// ---- 从一版走到另一版 ----
//
// `history`（调用的人给，这里不碰盘）：
// - head、first：最新的、最早留着的是第几版；lacks(low, high)：第 low 到第 high 版里头一个缺了记录的是第几版，都在是 null；
// - steps(low, high, paths) → 第 low 版以后、到第 high 版为止，这些文档（不给就是全部）的改动，按先后 [{ v, path, before, after, s?, actor? }]，内容可以只是引用；
// - read(内容或引用) → 内容；at(v) → 第 v 版的全部文档（路径 → 文档）。这两样读不出来就抛错。

/**
 * 走多远：一步一步比过的字（改前加改后）到了这么多，剩下的一次比完。照活的多少算，不看钟表：同一个地址机器忙和闲答得一样。
 * 数是照最慢的格式（网页，时间几乎都花在解析上）定的：平常的改动两到四秒走完，整页每一行都换过的也走得完。
 * 2027-01 在 Apple M4 上量的，算处理器时间，每种走三遍取最快，都是每百万字：平常的网页 0.19 秒，满页一模一样的卡片 0.42 秒；
 * 整页每行都改写，二十万字的 0.49 秒，两百万字的 1.05 秒；文档不到 0.02 秒。照这些数，走满一趟平常两到四秒，整页改写五到十秒。
 * 过线以后剩下的还要比一次，所以最多再加一步的时间。
 */
export const FAR = 10_000_000;
/** 每比过这么多字让出一次。 */
const REST = 1_000_000;
const breathe = () => new Promise((done) => { setTimeout(done, 0); });
/** 一份内容里一共有多少个字。 */
function sizeOf(value) {
  if (typeof value === 'string') return value.length;
  return typeof value === 'object' && value !== null ? Object.values(value).reduce((sum, one) => sum + sizeOf(one), 0) : 0;
}
/** 一次改动照走的方向摆好；倒着走的前后对调，「换了哪几处」也照改完的那份数。`from`、`to`：两边各是第几版。 */
const facing = ({ v, path, before, after, s, actor }, back) => {
  if (!back) return { v, path, before, after, s, actor, from: v - 1, to: v };
  const turned = s && spansOf(hunksOf(s).map((one) => ({ oldStart: one.newStart, oldEnd: one.newEnd, newStart: one.oldStart, newEnd: one.oldEnd })));
  return { v, path, before: after, after: before, s: turned, actor, from: v, to: v - 1 };
};

/**
 * 看整份的一处（tell 答了 wide）跟一步：不论这一版改了几份、改的是哪几份，只叫一次 follow；`path` 给它 docs 里头一个，前后给整份。
 * `documents`：{ before, after }，改动两边的全部文档。
 */
export const wholeStep = (path, documents) => ({ path, before: documents.before.get(path) ?? null, after: documents.after.get(path) ?? null, documents });

/**
 * 一处从第 `from` 版走到第 `to` 版（可以倒着走）：{ location, touched, sure?, missing? }。
 * - touched：碰到过它的改动，按走的先后 [{ v, path, rough? }]；`rough`：只知道那份文档变了，说不清碰没碰到它；
 * - missing：第几版的记录不在了、读不出来。有它就是「不知道」：location 停在走得到的地方，不能当成现在的，更不能说没了；
 * - sure 是 likely：太远了，后面几版是一次比完的。
 * 声明了 `direct` 的格式从第 `from` 版一步比到第 `to` 版：不标 sure；中间哪几版改过只说得出文档变了，每一版都是 rough。
 * 还在不在、叫什么，拿走到的 location 问 tell。`far` 只有测试给。
 */
export async function walk(format, location, { from, to, history, far = FAR }) {
  const { docs, wide } = format.tell(location);
  const [low, high] = from <= to ? [from, to] : [to, from];
  const gap = low < high ? history.lacks(low + 1, high) : null;
  if (gap !== null) return { location, touched: [], missing: gap };
  // 看整份的：哪一份变了都算一步，一版一步。
  const changed = history.steps(low, high, wide ? undefined : docs);
  const each = wide ? [...new Map([...changed].map(({ v }) => [v, { v, path: docs[0] }])).values()] : [...changed];
  const steps = each.map((one) => facing(one, from > to));
  if (from > to) steps.reverse();

  let lacking;
  const load = (v, read) => read().catch((error) => {
    lacking ??= v;
    console.warn(`第 ${v} 版的内容读不出来：${error.message}`);
  });
  let [spent, rested] = [0, 0];
  let answer;
  /** 照 `one` 走一步；有一边读不出来就不走，记下缺哪一版。 */
  const go = async ({ v, path, s, actor, ...one }) => {
    let change;
    if (wide) {
      const documents = { before: await load(v, async () => history.at(one.from)), after: await load(v, async () => history.at(one.to)) };
      if (lacking !== undefined) return false;
      change = wholeStep(path, documents);
    } else {
      change = { path, before: await load(v, async () => history.read(one.before)), after: await load(v, async () => history.read(one.after)), ...(s ? { s, actor } : {}) };
      if (lacking !== undefined) return false;
    }
    spent += sizeOf(change.before) + sizeOf(change.after) + (wide ? [...change.documents.before.values(), ...change.documents.after.values()].reduce((sum, each) => sum + sizeOf(each), 0) : 0);
    answer = format.follow(location, change);
    location = answer.location;
    if (spent - rested > REST) {
      rested = spent;
      await breathe();
    }
    return true;
  };

  const touched = [];
  for (let n = 0; n < steps.length; n += 1) {
    const { v, path } = steps[n];
    // 声明了 direct 的格式，位置记在原件上，两端直接比就是准的：从头一步起就一次比完，不标推的。
    if (format.direct || (spent > far && n < steps.length - 1)) {
      const rest = steps.slice(n);
      for (const each of new Set(rest.map((one) => one.path))) {
        const own = rest.filter((one) => one.path === each);
        const { after, to: end, v: last } = own.at(-1);
        if (!await go({ v: last, path: each, before: own[0].before, from: own[0].from, after, to: end })) return { location, touched, missing: lacking };
      }
      return { location, touched: [...touched, ...rest.map((one) => ({ v: one.v, path: one.path, rough: true }))], ...(format.direct ? {} : { sure: 'likely' }) };
    }
    if (!await go(steps[n])) return { location, touched, missing: lacking };
    if (answer.touched) touched.push({ v, path, ...(answer.rough ? { rough: true } : {}) });
  }
  return { location, touched };
}

/** 从那时到现在缺着第 `v` 版：照内容跟的，不知道现在在哪。拿旧地址来的、账上读的（where.mjs）说同一句。 */
export const lostAt = (v, { first }) => `第 ${v} 版的记录已经不在了，${v < first ? `最早留着第 ${first} 版` : '或者读不出来'}，不知道它现在在哪`;
const lost = (v, history) => absent(`${lostAt(v, history)}。重新读一次，拿新的地址`);
const versionAt = async (v, history) => {
  try {
    return await history.at(v);
  } catch (error) {
    console.warn(`第 ${v} 版的内容读不出来：${error.message}`);
    throw lost(v, history);
  }
};

/**
 * 助手写的一处（{@link readAt} 读出来的，不是 `t-…:n` 的那两种）到现在：{ location, told, touched }，`told` 是 tell 照现在的内容答的。
 * 照写明的那一版核过，再一版一版走过来；没写版本的、短写，照现在的内容认。写错了、对不上、记录不在了都抛 BufferError；没了的不抛，`told.gone` 是 true。
 * 「现在」是手上的第 `v` 版和它的内容 `documents`（没给就是记录里最新的）。记录里比它新的当没看见：写明的版本比手上这一版新，就是没有那一版。
 */
export async function bring(format, asked, { file, history, v: at = history.head, documents: held }) {
  const { v, other, ...one } = asked;
  if (v !== undefined && (v < 1 || v > at)) throw absent(`没有第 ${v} 版，现在是第 ${at} 版`);
  const from = v ?? at;
  const lack = from === at ? null : history.lacks(from, at);
  const current = held ?? await versionAt(at, history);
  // 那一版拿不到：说着整样东西、照编号认的，照现在的内容认也还是它。方括号里的（一点、一块、几个字）要那一版的内容才作数，照内容跟的也是：不知道。
  const then = from === at ? undefined : await history.at(from).catch(() => null);
  if (then === null && one.blocks?.length) throw lost(lack ?? from, history);
  const documents = then ?? current;
  let location;
  try {
    ({ location } = format.readPlace([{ ...one, ...(v === undefined ? {} : { v }) }], documents));
  } catch (error) {
    if (then === null) throw lost(lack ?? from, history);
    if (other && error.code === 'not_found') throw invalid(`地址说的是「${other}」，file 给的是「${file}」`);
    throw error;
  }
  const { moves } = format.tell(location);
  if (moves && (then === null || lack !== null)) throw lost(lack ?? from, history);
  const { missing, sure, ...walked } = await walk(format, location, { from, to: at, history });
  if (missing !== undefined && moves) throw lost(missing, history);
  const told = format.tell(walked.location, current);
  return { ...walked, told: sure && !told.gone && !told.sure ? { ...told, sure } : told };
}

// ---- 交出去 ----

/** tell 答的这一处说的是不是整份：路径空着，又没说是里头哪一处。写不尽的（没有路径）、没了的都不是。 */
export const isWhole = ({ path, blocks = [] }) => path?.length === 0 && blocks.length === 0;

/** 说不出是第几版（`v` 是 null）又照内容跟的：一行地址离了版本号照抄会照另一份内容读，不写。`told`：tell 答的。 */
export const isAdrift = (v, { moves }) => v === null && moves;

/** 一条批注说着的每一处，「第几处」就照这个次序数：头一处，再是 `places`；一处是几样合成的（白板选中几样）拆成一样一处。没了的留在原位。 */
export const everyPlace = (format, { location, places = [] }) => [location, ...places].flatMap((one) => format.tell(one).each ?? [one]);

/**
 * 交给助手的每一处：[{ at?, note?, gone?, sure? }]，次序同 {@link everyPlace}。
 * `thread`：{ id?, location, places? }，还没说话的（焦点）没有 id。`documents`：第 `v` 版的全部文档；不给就照位置自己记着的写，不核在不在。
 * `first`：当初的地址，一处一行（同样由这里写），没了的那项拿它当 `at`。`sures`：走版本走出来的有多准，一处一项。
 * 一行写不尽的、说不准的写 `编号:第几处`；没有编号的，写不尽的给最近的写得出的一处，说不准的不给 `at`。
 * `v` 是 null（说不出是第几版）时照内容跟的也这么写：离了版本号照着找不着。说明里带上原话。
 */
export function linesOf(format, thread, { file, v, documents, first = [], sures = [] }) {
  return everyPlace(format, thread).map((location, n) => {
    const told = format.tell(location, documents);
    const { path, blocks, words, note, gone, near } = told;
    const sure = told.sure ?? (gone ? undefined : sures[n]); // tell 自己说的在先
    const line = (one) => writeAt({ file, v, ...one });
    const pointer = thread.id === undefined ? undefined : `${thread.id}:${n + 1}`;
    const guess = sure === 'guess';
    const adrift = isAdrift(v, told);
    const at = gone ? first[n] : !guess && !adrift && path ? line({ path, blocks, words }) : pointer ?? (guess || adrift || !near ? undefined : line(near));
    const said = [
      guess ? `说不准${words ? `，可能是「${quoteOf(words)}」` : ''}` : sure === 'likely' ? '位置是照改动推的' : '',
      note,
      adrift && !gone && !guess && words && !note?.includes(quoteOf(words)) ? `说的是「${quoteOf(words)}」` : '',
    ].filter(Boolean).join('；');
    return { ...(at === undefined ? {} : { at }), ...(said ? { note: said } : {}), ...(gone ? { gone } : {}), ...(sure ? { sure } : {}) };
  });
}
