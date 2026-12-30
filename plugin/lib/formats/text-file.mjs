// 整份文字的格式共用的部分（Markdown、网页）：读字节、BOM、大小上限、校验、规整、合并、存差异、按行记的附注和摘要、两版比较、整份的和锚在一段文字上的批注。
// 接口见 formats/index.mjs。每种格式自己带「标题怎么认」（headings）；锚比一段文字更细的，另盖掉这里的几个锚函数。
//
// - 工作目录里那份文件的整份文字是唯一的真相，不转成块或别的模型。一个文档 text/body，内容 { text }。
// - 读了不改再写回逐字节一样：换行符（LF、CRLF、混用）、末尾换行、制表符、行尾空格都在 text 里原样放着。
//   开头的 BOM 记在 context 里（文件的属性，不是文字的一部分；叠了几个就记几个），写回时接上，text 开头永远没有它。不是 UTF-8 的拒绝打开。
// - 外部程序改了文件而内存里也有没写回的改动：按行、按词三方合并；同一处两边都改了以文件为准并记冲突（内存那份整个记在冲突记录里，
//   它写进来时也已经是一个版本）。
import { BufferError } from '../errors.mjs';
import { fits, isAnchor, modern, saidBefore } from '../text/anchor.mjs';
import { bare, diff, lines, unix } from '../text/diff.mjs';
import { anchorIn, changeOf, drift, placeOf } from '../text/drift.mjs';
import { BOM, findOnce, lineAt } from '../text/edits.mjs';
import { merge3 } from '../text/merge.mjs';
import { splices } from '../text/splices.mjs';
import { cut, oneLine } from '../text.mjs';

export const TEXT_PATH = 'text/body';
/** 整份文件最多多少字节（UTF-8）。每个版本按内容哈希存一整份，再大就不划算了。格式可以自己另定（maxBytes）。 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

const NOTE_LINES = 400; // 一个版本的记录里最多记多少行的指纹，超过只记个数
const NOTE_HEADINGS = 8;
const COMPARE_LINES = 200;
const COMPARE_CHARS = 12_000;
const LINE_CHARS = 500;
const OUTLINE = 60;
const QUOTE_CHARS = 80; // 批注列表里一条引文最多这么长
const QUOTE_TAIL = 20;

/** 一条批注最多说几处（places.mjs）。 */
export const MANY_PLACES = 12;

export const textOf = (data) => (typeof data?.text === 'string' ? data.text : null);
export const body = (documents) => textOf(documents.get(TEXT_PATH));
const rows = (text) => lines(text).map(bare);

const nameOf = (outline, row) => (outline.at[row] >= 0 ? oneLine(outline.titles[outline.at[row]].text, 60) : '');

// 行的指纹（FNV-1a 加长度）：版本记录里只记指纹，合并几版时能把「改了又改」的中间样子抵掉。
function fingerprint(line) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < line.length; i += 1) hash = Math.imul(hash ^ line.charCodeAt(i), 0x01000193);
  return `${(hash >>> 0).toString(36)}.${line.length}`;
}

/** 两份文字按行比：[{ at（旧、新两边的起始行下标）, removed: [行], added: [行] }]。行不带换行符。 */
function lineChanges(before, after) {
  const a = rows(before);
  const b = rows(after);
  return diff(a, b).map((hunk) => ({ as: hunk.as, bs: hunk.bs, removed: a.slice(hunk.as, hunk.ae), added: b.slice(hunk.bs, hunk.be) }));
}

// 几版各自记的增删合起来的净改动：后一版删掉前一版加的（或加回前一版删的）互相抵掉。
function netNotes(notes) {
  const removed = new Map(); // 指纹 → [标题…]
  const added = new Map();
  let moreRemoved = 0;
  let moreAdded = 0;
  const take = (map, key) => {
    const list = map.get(key);
    if (!list) return false;
    list.pop();
    if (list.length === 0) map.delete(key);
    return true;
  };
  const put = (map, key, title) => (map.get(key) ?? map.set(key, []).get(key)).push(title);
  const titles = new Set();
  for (const note of notes) {
    if (note.more) {
      moreRemoved += note.more.removed;
      moreAdded += note.more.added;
      for (const title of note.headings) titles.add(title);
      continue;
    }
    for (const [key, at] of note.removed) if (!take(added, key)) put(removed, key, note.headings[at]);
    for (const [key, at] of note.added) if (!take(removed, key)) put(added, key, note.headings[at]);
  }
  for (const map of [removed, added]) for (const list of map.values()) for (const title of list) titles.add(title);
  const count = (map) => [...map.values()].reduce((sum, list) => sum + list.length, 0);
  return { lines: { added: count(added) + moreAdded, removed: count(removed) + moreRemoved }, headings: [...titles].filter(Boolean) };
}

// 批注列表里的原话：短的整段给，长的给两头。
function brief(anchor) {
  const flat = (anchor.tail === undefined ? anchor.quote : `${anchor.quote}…${anchor.tail}`).replace(/\s+/g, ' ').trim();
  if (flat.length <= QUOTE_CHARS) return flat;
  const tail = flat.slice(-QUOTE_TAIL);
  return `${cut(flat, QUOTE_CHARS - QUOTE_TAIL)}…${/^[\uDC00-\uDFFF]/.test(tail) ? tail.slice(1) : tail}`;
}

/** 账上（或画面报来）的锚在原文的哪里。行号、摘句都照这里的 `text`（换行统一成 \n）算。 */
function seek(source, record) {
  const [text, anchor] = [unix(source), modern(source, record)];
  return { text, anchor, found: placeOf(text, anchor) };
}

/** 批注锚的位置描述。 */
function where({ text, anchor, found }) {
  const quote = oneLine(anchor.tail === undefined ? anchor.quote : `${anchor.quote}…${anchor.tail}`, 60);
  const lost = `原文已经改过或删掉，定不到位置；${anchor.said === undefined ? `原引文「${quote}」` : `原来说的是「${oneLine(anchor.said, 60)}」`}`;
  if (!found) return lost;
  const first = lineAt(text, found.start);
  const last = lineAt(text, found.end - 1);
  const said = saidBefore(anchor, text.slice(found.start, found.end));
  const place = `第 ${first === last ? first : `${first}–${last}`} 行「${oneLine(text.slice(found.start, found.end), 60)}」`;
  // 只凭相近的字猜的：原来那段可能已经删了，这一句是长得像的隔壁。先照实说没了，再说是猜的，和助手当场收到的回答一致。
  if (found.how === 'fuzzy') return `${lost}；凭相近的字猜，可能是${place}，不一定是它`;
  return `${place}${said === null ? '' : `（原来说的是「${oneLine(said, 60)}」）`}${found.soft ? '；位置是照改动推的，不一定是它' : ''}`;
}

/** briefAnchor 说一处已经没了。 */
export const GONE = Object.freeze({ where: '已经没了', gone: true });

const worked = new WeakMap(); // 一次改动只比一遍，很多条批注共用
/** 锚跟着一次改动走一步（drift.mjs）。文字照 \n 算；从前照 \r\n 记的，对着改之前的原文换过来。 */
function step(record, change) {
  let words = worked.get(change);
  if (!words) worked.set(change, (words = changeOf(unix(textOf(change.before) ?? ''), unix(textOf(change.after) ?? ''), change)));
  return drift(fits(words.before, record) ? record : modern(textOf(change.before) ?? '', record), words);
}

/**
 * 整份文字的格式共用的成员。`headings(text)` → { at: [每一行属于哪个标题，没有为 -1], titles: [{ line, level, text }] }；
 * `file`：这种文件叫什么（labels.file）；`maxBytes`：最多多少字节；`tooLarge(bytes)`：文件太大没打开时抛的错误。
 */
export const textMembers = ({
  headings, file, maxBytes = MAX_FILE_BYTES,
  tooLarge = (bytes) => new BufferError('bad_file', `这个文件有 ${Math.ceil(bytes / 1024)} KB，超过 ${maxBytes / 1024} KB，没有打开`),
}) => ({
  wholeText: true, // 助手用 text@1 读写它（text-tools.mjs）
  manyPlaces: MANY_PLACES,
  // documentBytes 按 { text } 的 JSON 算：控制字符转义后最多长 6 倍。文字本身的上限在 validate、parse 里。
  limits: { entities: 1, documentBytes: 6 * maxBytes + 64 },
  isPath: (path) => path === TEXT_PATH,
  isPersisted: (path) => path === TEXT_PATH,
  partialReads: true, // 写到一半的文件也是合法的文字：缓冲层要等它静下来才敢认（buffer.mjs）
  entityId: () => null,
  countEntities: () => 0,

  /** 文件的字节 → 文字（缓冲层读文件时用）：不是 UTF-8 的抛 bad_file，免得按替换字符读进来、写回时把原文件改坏。 */
  decode(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
      throw new BufferError('bad_file', `这个文件不是 UTF-8 编码${utf16 ? '（看起来是 UTF-16）' : ''}，没有打开，原文件不动。请先另存为 UTF-8`);
    }
  },
  parse(text) {
    let boms = 0;
    while (text[boms] === BOM) boms += 1;
    const content = text.slice(boms);
    // 和 validate 量同一样东西（不算 BOM）：正好卡在上限的文件，写回之后还要能读回来。
    const bytes = Buffer.byteLength(content);
    if (bytes > maxBytes) throw tooLarge(bytes);
    return { documents: new Map([[TEXT_PATH, { text: content }]]), context: { boms } };
  },
  serialize: (documents, context) => BOM.repeat(context?.boms ?? 0) + (body(documents) ?? ''),

  validate(path, data, before = null) {
    if (typeof data.text !== 'string') return `${path}：text 要是字符串`;
    if (!data.text.isWellFormed()) return `${path}：文字里有不成对的代理字符，写进文件会变样`;
    // 已经超了的（外部改动合进来超限，写回停着），不变大的改动收下：不然要一次删到上限以内才删得动。
    const bytes = Buffer.byteLength(data.text);
    if (bytes > maxBytes && !(typeof before?.text === 'string' && bytes <= Buffer.byteLength(before.text))) return `${file}超过 ${maxBytes / 1024 ** 2} MB`;
    return undefined;
  },
  // 写进来的文字开头带 BOM：文件原来的 BOM 已经记在 context 里，这里去掉新带进来的，内存和写出再读回的一致。
  normalize(documents) {
    const text = body(documents);
    return new Map(text?.startsWith(BOM) ? [[TEXT_PATH, { text: text.replace(/^\uFEFF+/, '') }]] : []);
  },

  merge(path, base, mine, theirs) {
    if (textOf(mine) === null || textOf(theirs) === null) return null; // 一边没有这个文档：以文件为准并记冲突
    const merged = merge3(textOf(base) ?? '', mine.text, theirs.text, { conflict: 'theirs' });
    return { value: { text: merged.text }, conflict: merged.conflicts.length > 0 };
  },
  mergeIncoming: (path, current, incoming) => incoming,
  /** 写的人说的「换了哪几处」（text/spans.mjs）是哪两份字之间的：换行一律当 \n。 */
  wordsChanged: (path, before, after) => (textOf(before) === null || textOf(after) === null ? null : [unix(before.text), unix(after.text)]),
  /** 版本记录把改过的全文存成和上一版的差异（可选成员，blobs.mjs）。 */
  diffText: splices,

  /**
   * 缓冲层记版本时调用（可选成员）：这一行改动值得随版本记录记下的东西。版本列表的摘要要它：summarize 拿不到文字（大段内容在记录里只是哈希）。
   * `before`、`after`：改之前、之后的文档（没有为 null；旧内容读不出来时是 undefined，这时不记）。
   */
  annotate(path, before, after) {
    if (before === undefined || after === undefined) return undefined;
    const old = textOf(before) ?? '';
    const now = textOf(after) ?? '';
    const outlines = [headings(old), headings(now)];
    const titles = [];
    const indexOf = (title) => (titles.includes(title) ? titles.indexOf(title) : titles.push(title) - 1);
    const removed = [];
    const added = [];
    for (const change of lineChanges(old, now)) {
      change.removed.forEach((line, k) => removed.push([fingerprint(line), indexOf(nameOf(outlines[0], change.as + k))]));
      change.added.forEach((line, k) => added.push([fingerprint(line), indexOf(nameOf(outlines[1], change.bs + k))]));
    }
    if (removed.length + added.length > NOTE_LINES) return { more: { removed: removed.length, added: added.length }, headings: titles.slice(0, NOTE_HEADINGS) };
    return { removed, added, headings: titles };
  },

  /**
   * 版本列表上一条的摘要：{ changed, lines?: { added, removed }, headings?: [标题], moreHeadings? }。
   * `notes`：这一条里各版本 annotate 记下的东西（按先后）；没有（改动告知只给路径）就只说改没改。
   */
  summarize(changes, notes = []) {
    const changed = changes.length > 0;
    if (notes.length === 0) return { changed };
    const net = netNotes(notes);
    return {
      changed,
      lines: net.lines,
      headings: net.headings.slice(0, NOTE_HEADINGS),
      ...(net.headings.length > NOTE_HEADINGS ? { moreHeadings: net.headings.length - NOTE_HEADINGS } : {}),
    };
  },

  versionForAgent(documents, { full }) {
    const text = body(documents);
    if (full || text === null) return { text };
    const { titles } = headings(text);
    return { lines: lines(text).length, bytes: Buffer.byteLength(text), outline: titles.slice(0, OUTLINE), ...(titles.length > OUTLINE ? { truncated: true } : {}) };
  },

  /** { added, removed（行数）, hunks: [{ from（旧版起始行号）, to（新版起始行号）, heading?, removed: [行], added: [行] }], truncated?, note? }。 */
  compareForAgent(before, after) {
    const old = body(before) ?? '';
    const now = body(after) ?? '';
    const changes = lineChanges(old, now);
    const outline = headings(now);
    const total = { added: 0, removed: 0 };
    const hunks = [];
    let room = COMPARE_CHARS;
    let shown = 0;
    let truncated = false;
    for (const change of changes) {
      total.added += change.added.length;
      total.removed += change.removed.length;
      const take = (list) => {
        const out = [];
        for (const line of list) {
          if (shown >= COMPARE_LINES || room <= 0) {
            truncated = true;
            break;
          }
          const short = line.length > LINE_CHARS ? `${cut(line, LINE_CHARS)}…` : line;
          if (short !== line) truncated = true;
          shown += 1;
          room -= short.length;
          out.push(short);
        }
        return out;
      };
      if (shown >= COMPARE_LINES || room <= 0) {
        truncated = true;
        continue;
      }
      const heading = nameOf(outline, Math.min(change.bs, outline.at.length - 1));
      hunks.push({ from: change.as + 1, to: change.bs + 1, ...(heading ? { heading } : {}), removed: take(change.removed), added: take(change.added) });
    }
    return {
      ...total,
      hunks,
      ...(truncated ? { truncated: true, message: '差异太长，只列了前面一部分（长行也截断了）；要看全，分别读两版（versions 带 version 和 full）' } : {}),
      ...(changes.length === 0 && old !== now ? { note: '只有换行符或末尾换行不同' } : {}),
    };
  },

  // 整份的批注和锚在一段文字上的都在这一个文档里；后一种碰没碰到由下面的 anchorTouched 再细分。
  anchorPaths: (thread) => (thread.location?.whole === true || isAnchor(thread.location?.text) ? [TEXT_PATH] : []),
  /** 这一条批注指着的东西会不会挪：指着一段话的才会。 */
  tracksAnchor: (location) => isAnchor(location?.text),
  /** 这一版改动碰没碰到锚着的那段话，以及锚跟到新文字上的样子。整份的批注回答 undefined：按文档判断。 */
  anchorTouched(location, before, after, by) {
    if (!isAnchor(location?.text)) return undefined;
    const { anchor, touched } = step(location.text, { before, after, ...by });
    return { touched, location: { ...location, text: anchor } };
  },
  /** 指着一段话的批注在这份文字的第几行、那几个字是什么：{ line, quote, sure? }（sure 是 likely 的照改动推的，多半对）；没了、只能凭相近的字猜的回答 null。 */
  placeOf(location, source) {
    const { text, found } = seek(source, location.text);
    if (!found || found.how === 'fuzzy') return null;
    return { line: lineAt(text, found.start), quote: oneLine(text.slice(found.start, found.end), 80), ...(location.text.at?.soft ? { sure: 'likely' } : {}) };
  },
  /** 位置换成照这份文字记的：本来就是的原样回来，认不出回答 null。 */
  anchorIn(location, data) {
    const source = textOf(data) ?? '';
    if (fits(unix(source), location.text)) return location;
    const text = anchorIn(unix(source), modern(source, location.text));
    return text && { ...location, text };
  },
  anchorText: (location, data) => (isAnchor(location?.text) ? unix(textOf(data) ?? '') : null),
  /** 文件变了，指着一段话的批注位置该记成什么样；不用动回答 null。 */
  followAnchor(location, changes) {
    const change = changes.find((one) => one.path === TEXT_PATH);
    if (!change || !isAnchor(location?.text)) return null;
    const { anchor } = step(location.text, change);
    return anchor === location.text ? null : { ...location, text: anchor };
  },
  anchorSummary: (thread) => (isAnchor(thread.location?.text) ? { quote: brief(thread.location.text) } : {}),
  /** 人的焦点：`seeing` 是画面上露着的行 { from, to }，`selected` 是选中的那段 { text: 锚 }。 */
  focusForAgent({ seeing, selected }, documents) {
    const text = documents && body(documents);
    const answer = {};
    const { from, to } = seeing ?? {};
    if (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from) {
      const outline = typeof text === 'string' ? headings(text) : null;
      const heading = outline ? nameOf(outline, Math.min(from, outline.at.length) - 1) : '';
      answer.seeing = { from, to, ...(heading ? { heading } : {}) };
    }
    if (isAnchor(selected?.text)) {
      const place = typeof text === 'string' ? seek(text, selected.text) : null;
      const line = (at) => lineAt(place.text, at);
      answer.selected = {
        quote: brief(selected.text),
        ...(place?.found ? { from: line(place.found.start), to: line(Math.max(place.found.start, place.found.end - 1)) } : {}),
        ...(place ? { where: where(place) } : {}),
      };
    }
    return answer;
  },
  describeAnchor(thread, documents) {
    const text = body(documents) ?? '';
    return isAnchor(thread.location?.text) ? where(seek(text, thread.location.text)) : `整份${file}（共 ${lines(text).length} 行）`;
  },
  briefAnchor(thread, documents) {
    if (!isAnchor(thread.location?.text)) return { where: `整份${file}`, gone: false };
    const { text, found } = seek(body(documents) ?? '', thread.location.text);
    if (!found || found.how === 'fuzzy') return GONE; // 只凭相近的字猜的，和 placeOf 一样当没了
    const [first, last] = [lineAt(text, found.start), lineAt(text, found.end - 1)];
    return { where: `${found.soft ? '多半是' : ''}第 ${first === last ? first : `${first}–${last}`} 行`, gone: false };
  },
});

/** 助手给的原文片段（propose 的 at）在文里的位置：[{ start, end }]，每个都要恰好出现一次。找不到、出现多次直接抛错（写明哪一处、在哪几行）。 */
export function placesOf(text, snippets) {
  return snippets.map((snippet) => {
    const found = findOnce(text, snippet);
    const said = `「${oneLine(snippet, 60)}」`;
    if (found.reason === 'ambiguous') throw new BufferError('invalid', `at 里的${said}在文里出现 ${found.count} 次（第 ${found.lines.join('、')} 行），多带几个字，要恰好一次。什么都没记`);
    if (found.reason) {
      const near = found.nearest ? `最像的是第 ${found.nearest.line} 行「${oneLine(found.nearest.text, 60)}」。` : '';
      throw new BufferError('not_found', `at 里的原文找不到：${said}。${near}先读一下现在的全文，什么都没记`);
    }
    return found;
  });
}
/** 标签写第一处的原文，和一共几处。 */
export const placesLabel = (text, places) => `「${oneLine(text.slice(places[0].start, places[0].end), 32)}」${places.length > 1 ? ` 等 ${places.length} 处` : ''}`;
