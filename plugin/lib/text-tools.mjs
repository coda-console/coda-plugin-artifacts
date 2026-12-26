// 助手读、写整份文字的文件（Markdown、网页）：协议 coda-artifacts/text@1（清单里的那一项和这里的 TEXT_PROTOCOL 一字不差，测试核对），由 tools.mjs 登记成工具。
// 和白板的工具一样经缓冲层、批注条目和改动告知。
//
// - 写法一，局部替换（edits）：原文恰好出现一次才换，全成或全不成（text/edits.mjs）。
// - 写法二，整份重写（content）：必须带读到的 hash，对不上不写。
// - 两种写法都是改已有内容：这个会话要把整份读过一遍（分段的接着读到底），并核对整份依据（docs/runtime.md 第 3 节）。读过或写成之后别人改过，
//   回 stale、不写；没有依据记录（没读到底过，或记录丢了）也回 stale（basis 为 null）、不写。别人没改过就不用再读。
// - 整份重写另要每一行都看到过（有一行太长读不出来的不算）；不够就不写，说清是哪几行。
// - 格式说了哪几段折起来的（folds，网页的内嵌图片、脚本库）：读的时候换成占位，算看过；写的时候换回原文，换不回的整批不写（lib/folds.mjs）。
// - 写进缓冲层时总带现在的 hash 作 ifMatch：同一会话同时的另一次调用让内容变了（自己的版本不算别人改过），就照新的内容重来。
// - 带操作编号重交：回答原来的结果（指纹按入参算，写出的整份每次不同）。
// - 这批改动碰到别的批注锚着的文字不拒绝，在结果里列出（touchedAnchors）；处理自己这一条批注时，它的锚跟到新文字上。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from './errors.mjs';
import { registeredFile } from './files.mjs';
import { documentAt, readHistory } from './history.mjs';
import { allFormats, formatOf } from './formats/index.mjs';
import { TEXT_PATH } from './formats/text-file.mjs';
import { parseItem } from './items.mjs';
import { createNotices } from './notice.mjs';
import { TEXT_KIND } from './protocols.mjs';
import { checkOperation, requestOf, runtimeFor, staleMessage, unchangedSince } from './runtime.mjs';
import { follow, isAnchor, locateLine as locate, modern, realign, touches } from './text/anchor.mjs';
import { bare, dominantEol, lines, offsets, unix, unixAt } from './text/diff.mjs';
import { applyEdits, lineAt, rewrite } from './text/edits.mjs';
import { spansOf } from './text/spans.mjs';
import { FOLDED, folded, foldsOf, unfold } from './folds.mjs';
import { cut, oneLine } from './text.mjs';

export { TEXT_KIND };
export const MAX_EDITS = 50;
const READ_LINES = 2000;
const READ_CHARS = 60_000;
const MAX_PAGED = 200; // 同时记着几个没读全的分段读
const ATTEMPTS = 3;
const LOOK_BACK = 20; // 找以前的换行写法、占位的原文时最多往回看几个版本
const UNREADABLE = { missing: 'not_found', bad_file: 'bad_file', read_failed: 'unavailable', outside_workspace: 'outside_workspace' };

// 入参的长度、条数、行号范围由下面的函数核对，声明里不重复写（工具定义算字节）。
const file = { type: 'string' };
const line = { type: 'integer' };

/** 清单 contributes.protocols 里的那一项（测试核对两处一字不差）。 */
export const TEXT_PROTOCOL = Object.freeze({
  name: TEXT_KIND,
  title: '文档',
  description: '会话工作目录里的 .md 文档、.html 网页。读写经插件的缓冲层，改动实时出现在打开它的视图里。批注和版本在协议 coda-artifacts/artifact@1。file 是相对会话工作目录的路径。先读技能 markdown 或 html。',
  spec: { type: 'object', properties: { name: { type: 'string', minLength: 1, title: '名称' } }, required: ['name'], additionalProperties: false },
  status: { type: 'object', properties: {}, additionalProperties: false },
  resource: { columns: ['name'], symbol: 'doc.text' },
  permissions: { use: { title: '读写会话工作目录里的 Markdown 文档和网页', sessions: true, operations: ['read', 'write'] } },
  operations: {
    read: {
      description: '读 .md、.html：带行号的原文和整份 hash；行号和制表符不是原文。from、to 读一段。',
      input: { type: 'object', properties: { file, from: line, to: line }, required: ['file'], additionalProperties: false },
      result: { type: 'object' },
      safe: true,
    },
    write: {
      description: '改 .md、.html，全成或全不成；先把整份读过一遍。edits（old 在全文恰好出现一次、不重叠）或 content（换掉整份，带 hash）选一。回 stale 读全再写。item 填条目编号。',
      input: {
        type: 'object',
        properties: {
          file,
          item: { type: 'string' },
          edits: { type: 'array', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' } }, required: ['old', 'new'] } },
          content: { type: 'string' },
          hash: { type: 'string' },
          operation: { type: 'string' },
        },
        required: ['file'],
        additionalProperties: false,
      },
      result: { type: 'object' },
    },
  },
});

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message) => new BufferError('invalid', message);

// 带行号的一段：最多 READ_LINES 行、READ_CHARS 字，给不完时说下一段从哪读。
// `find`：哪几段折起来。折起来的一段跨了几行，这几行给成一行，行号是头一行的；从它中间的行读起，这一段就不折，给原文。
function numbered(text, from = 1, to = undefined, find = undefined) {
  if (!Number.isInteger(from) || from < 1 || (to !== undefined && (!Number.isInteger(to) || to < from))) throw invalid('from、to 是行号（从 1 起），to 不小于 from');
  const all = lines(text);
  const end = Math.min(to ?? all.length, all.length);
  const starts = offsets(all);
  const inside = starts[from - 1] ?? text.length;
  const folds = foldsOf(text, find);
  let next = folds.findIndex((one) => one.start >= inside);
  if (next < 0) next = folds.length;
  let some = false;
  const out = [];
  const long = []; // 太长、只给了开头的行号
  let chars = 0;
  let last = from - 1;
  for (let n = from; n <= end && out.length < READ_LINES; n = last + 1) {
    let stop = n; // 这一行连同折起来的，到第几行为止
    const first = next;
    for (; next < folds.length && folds[next].start < starts[stop]; next += 1) while (stop < all.length && starts[stop] <= folds[next].end) stop += 1;
    let row = bare(folded(text, folds.slice(first, next), starts[n - 1], starts[stop]));
    if (row.length > READ_CHARS) {
      row = `${cut(row, READ_CHARS)}…（这一行太长，截断了）`;
      long.push(n);
    }
    if (out.length > 0 && chars + row.length > READ_CHARS) break;
    chars += row.length;
    out.push(`${n}\t${row}`);
    some ||= next > first;
    last = stop;
  }
  return { part: { totalLines: all.length, from, to: last, text: out.join('\n'), ...(long.length > 0 || last < end ? { truncated: true, ...(last < end ? { next: last + 1 } : {}) } : {}), ...(some ? { folded: FOLDED } : {}) }, long };
}

// 读过的几段（按起始行排好）之外，1～total 里还有哪些行没读：[[起, 止]…]。
function unread(ranges, total) {
  const gaps = [];
  let next = 1;
  for (const [from, to] of ranges) {
    if (from > next) gaps.push([next, Math.min(from - 1, total)]);
    next = Math.max(next, to + 1);
  }
  gaps.push([next, total]);
  return gaps.filter(([from, to]) => from <= to);
}

const spans = (gaps) => `${gaps.slice(0, 5).map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join('、')}${gaps.length > 5 ? ' 等' : ''}`;

// 挪锚时一律把 Windows 换行当 \n 看，和页面上一样；改动段、换的那几处的位置跟着换算。
function asSeen(before, { text: after, hunks, pieces }) {
  const [was, now] = [unix(before), unix(after)];
  if (was === before && now === after) return { before, after, hunks, pieces };
  const [old, fresh] = [unixAt(before), unixAt(after)];
  const seen = (list) => list?.map((one) => ({ ...one, oldStart: old(one.oldStart), oldEnd: old(one.oldEnd), newStart: fresh(one.newStart), newEnd: fresh(one.newEnd) }));
  return { before: was, after: now, hunks: seen(hunks), pieces: seen(pieces) };
}

/** 换的是哪几处，随写入记进版本记录（text/spans.mjs）；整份重写说不出，不带。 */
const spansIn = (before, next) => (next.pieces ? { s: spansOf(asSeen(before, next).pieces) } : {});

const eolOf = (text) => {
  const crlf = text.split('\r\n').length - 1;
  const all = text.split('\n').length - 1;
  return crlf === 0 ? 'lf' : crlf === all ? 'crlf' : 'mixed';
};

function describeFailure({ index, reason, count, lines: at, nearest, with: other }) {
  if (reason === 'empty') return `第 ${index} 条：old 是空的`;
  if (reason === 'same') return `第 ${index} 条：old 和 new 一样`;
  if (reason === 'overlap') return `第 ${index} 条和第 ${other} 条改的地方重叠`;
  if (reason === 'ambiguous') return `第 ${index} 条：原文出现了 ${count} 次（第 ${at.join('、')} 行），多带几个字让它只出现一次`;
  return `第 ${index} 条：没找到原文${nearest ? `；最像的在第 ${nearest.line} 行：「${oneLine(nearest.text, 120)}」` : ''}`;
}

/** `buffer`：缓冲层；`comments`：批注。回答 { read(input, session), write(input, session) }；失败抛 BufferError。 */
export function createTextTools({ host, buffer, comments }) {
  const state = host.stateDir;
  const notices = createNotices({ state, buffer, comments, toolName: host.toolName });
  const runtime = runtimeFor(buffer, state);
  const paged = new Map(); // 文件编号 + 会话 → { version, ranges, long }：这一版分段读过哪些行、哪些行太长没读出来
  const keyOf = (id, session) => `${id}\0${session}`;
  // 记下这次读到的一段。回答 { all（各段合起来从第 1 行连到末行）, whole（而且没有读不出来的行） }。
  function readPart(key, version, { from, to, totalLines }, long) {
    const before = paged.get(key)?.version === version ? paged.get(key) : null;
    const ranges = [...(before?.ranges ?? []), [from, to]].sort((a, b) => a[0] - b[0]);
    const unreadable = new Set([...(before?.long ?? []), ...long]);
    const all = unread(ranges, totalLines).length === 0;
    paged.delete(key);
    if (!all || unreadable.size > 0) paged.set(key, { version, ranges, long: unreadable });
    while (paged.size > MAX_PAGED) paged.delete(paged.keys().next().value);
    return { all, whole: all && unreadable.size === 0 };
  }
  // 没看全却要整份重写时的回答：还差哪几行，或哪一行读不出来。
  // `since`：依据记录。没有记录时两种写法都写不成；有记录、只是没看全时拦的只是整份重写。
  function notSeen(key, version, text, since) {
    const read = paged.get(key)?.version === version ? paged.get(key) : null;
    if (read?.long.size > 0) return `整份没写：第 ${[...read.long].slice(0, 5).join('、')} 行太长，读不全，这份文档不能整份重写。用 edits 改要改的地方（同样要先读到末尾）。`;
    const gaps = unread(read?.ranges ?? [], lines(text).length);
    const missing = gaps.length > 0 ? `还差第 ${spans(gaps)} 行没读` : '这个会话还没读过它';
    const need = since === null ? '改已有内容前要把整份读过一遍（edits 和 content 一样）' : '整份重写要先看全现在这一版';
    return `整份没写：${need}，${missing}（用 from、to 接着读到底再写）。`;
  }
  const open = (input, session) => buffer.open({ session, path: input.file, only: allFormats().filter((format) => format.wholeText) });
  // 现在的整份文字（先以磁盘为准）：{ text, hash, version, problem }。
  const current = async (id) => {
    const { documents, problem, version } = await buffer.snapshot(id, { checkDisk: true });
    const doc = documents.find((one) => one.path === TEXT_PATH);
    return { text: doc?.data.text ?? '', hash: doc?.sha256 ?? null, version, problem };
  };

  // 最近几个版本的文字，从新到旧。
  async function* earlier({ id, path }) {
    const history = await readHistory(state, id, formatOf(path));
    for (const { v } of history.versions.slice(-LOOK_BACK).reverse()) yield (await documentAt(state, id, v, TEXT_PATH, history))?.text ?? '';
  }
  // 现在的文字里一个换行也没有（删到只剩一行）时，新写的行用这份文件以前的换行写法：往回找最近一个有换行的版本。
  async function usualEol(meta, text) {
    if (dominantEol(text) !== null) return undefined;
    try {
      for await (const old of earlier(meta)) {
        const eol = dominantEol(old);
        if (eol !== null) return eol;
      }
    } catch (error) {
      console.warn(`查不到这份文档以前的换行写法：${error.message}`);
    }
    return undefined;
  }

  // 锚只在还停在读到它时的样子才改（期间人挪过就不动）。存不上就抛错。
  async function saveAnchor(id, threadId, before, next) {
    const thread = await comments.thread(id, threadId);
    if (isDeepStrictEqual(thread.location?.text, before)) await comments.move(id, threadId, thread.anchor, { ...thread.location, text: next });
  }

  // 写成之后处理锚：自己这条批注的跟到新文字上；别的批注没被碰到的顺着改动挪位置（引文不变），被碰到的不动它，在结果里说。
  // 正文这时已经写进去了：一条批注处理出错（新位置存不上也算）不能让这次写入变成失败，别的照常处理，出错的在结果里列出（anchorFailures）并记日志。
  async function moveAnchors({ id, path }, threads, source, next, own) {
    const format = formatOf(path);
    const { before, after, hunks, pieces } = asSeen(source, next);
    const touched = [];
    const failures = [];
    let mine = null;
    // 锚不只是一段文字的（网页的元素）：到哪去了由格式答，存不存照它说的。
    const moveOther = async (thread, isOwn, moved) => {
      const { touched: hit, quote, now, location, renew } = moved;
      if (!isOwn && hit) touched.push({ thread: thread.id, quote, ...(now ? { status: 'changed', line: now.line, ...(now.sure ? { sure: now.sure } : {}) } : { status: 'detached' }) });
      if (isOwn) mine = now ? { status: hit ? 'followed' : 'kept', ...now } : { status: 'detached', quote };
      if (!location) return;
      // 账那边已经先跟过一步（comments.mjs，凭两份文字认的）；这里知道换了哪几段，认得更准的盖过它。
      const followed = format.followAnchor?.(thread.location, [{ path: TEXT_PATH, before: { text: source }, after: { text: next.text } }], { own: isOwn }) ?? null;
      if (!(isOwn || renew || (followed && !now.sure)) || isDeepStrictEqual(location, followed ?? thread.location)) return;
      try {
        await comments.move(id, thread.id, thread.anchor, location, undefined, followed ?? thread.location);
      } catch (error) {
        if (error.code === 'conflict') return; // 期间人挪过：不动
        if (isOwn && renew) mine = { status: 'detached', quote }; // 没记上，旧的锚又认不准了：不能说跟过去了
        throw error;
      }
    };
    const move = async (thread) => {
      const stored = thread.location?.text;
      const isOwn = thread.id === own;
      // 已经关掉的批注不说也不挪：打开时照样按引文重新定位。
      if (!isAnchor(stored) || (!isOwn && thread.status !== 'open')) return;
      // 这种格式自己答的，照文件的原文算（换的那几处的位置也是原文里的）。
      const other = format.moveAnchor?.(thread.location, source, next.text, next.pieces);
      if (other !== undefined) return other === null ? undefined : moveOther(thread, isOwn, other);
      const anchor = modern(source, stored);
      const found = locate(before, anchor);
      if (!found) return;
      const hit = touches(hunks, found);
      const quote = oneLine(before.slice(found.start, found.end), 80);
      const moved = follow(anchor, before, after, hunks, pieces);
      // 只凭账上的锚在新文字里找会认到隔壁长得像的一句上：这次的改动知道，删掉了就说没了；还在的，找到的得是那一处。
      const stays = () => {
        const now = moved && locate(after, anchor);
        return now && now.start < moved.end && now.end > moved.start ? now : null;
      };
      if (!isOwn && hit) {
        const now = stays();
        touched.push({ thread: thread.id, quote, ...(now ? { status: 'changed', line: lineAt(after, now.start) } : { status: 'detached' }) });
        return;
      }
      // 本来就只是凭相近的字猜的（原来那段可能早删了，猜到的是隔壁）：不把猜测存下来，这次正好改到那里也一样。自己这条照实说没了，和信里说的一样。
      if (found.how === 'fuzzy') {
        if (isOwn) mine = { status: 'detached', quote: oneLine(anchor.quote, 80) };
        return;
      }
      if (isOwn) mine = moved ? { status: hit ? 'followed' : 'kept', line: lineAt(after, moved.start), quote: oneLine(after.slice(moved.start, moved.end), 80) } : { status: 'detached', quote };
      // 整份重写时重复的句子可能对错了行：拿不准就不替别人挪，锚照旧。
      if (!isOwn && moved && realign(before, after, found, moved)?.start !== moved.start) return;
      // 别人的锚只是位置提示变了（前面插了几行）就不写：引文和前后文还认得出，省得每条批注都改一次账。
      const same = moved && ['quote', 'tail', 'prefix', 'suffix'].every((key) => moved.anchor[key] === anchor[key]);
      if (!moved || (same && (!isOwn || moved.anchor.start === anchor.start))) return;
      try {
        await saveAnchor(id, thread.id, stored, moved.anchor);
      } catch (error) {
        if (isOwn) {
          // 没记上，账上还是原来的引文：按它现在找不找得到如实说，不能说跟过去了。
          const now = stays();
          mine = now ? { status: 'kept', line: lineAt(after, now.start), quote: oneLine(after.slice(now.start, now.end), 80) } : { status: 'detached', quote };
        }
        throw error;
      }
    };
    for (const thread of threads) {
      try {
        await move(thread);
      } catch (error) {
        console.warn(`正文写成了，批注 ${thread.id} 的锚没处理成：${error.stack ?? error.message}`);
        failures.push({ thread: thread.id, message: error.message });
      }
    }
    return { ...(mine ? { anchor: mine } : {}), ...(touched.length > 0 ? { touchedAnchors: touched } : {}), ...(failures.length > 0 ? { anchorFailures: failures } : {}) };
  }

  return {
    async read(input, session) {
      const meta = await open(input, session);
      const { text, hash, version, problem } = await current(meta.id);
      const { part, long } = numbered(text, input.from, input.to, formatOf(meta.path).folds);
      // 各段读全了就记依据；还要每一行都读得出来，才算看全过（整份重写用）。
      // 读到末尾却有读不出来的行：依据前进到了这一版，以前的「看全过」对它不算数了。两样一笔记下。
      const { all, whole } = readPart(keyOf(meta.id, session), version, part, long);
      if (all) await runtime.read(meta.id, session, version, { whole });
      return {
        file: meta.path,
        hash,
        version,
        eol: eolOf(text),
        finalNewline: text.endsWith('\n'),
        ...part,
        ...(problem ? { problem } : {}),
        ...(await notices.afterCall(meta.id, { session, upTo: version })),
      };
    },

    async write(input, session) {
      const { edits, content } = input;
      if ((edits === undefined) === (content === undefined)) throw invalid('edits（局部替换）和 content（整份重写）给一个');
      if (content !== undefined && (typeof content !== 'string' || typeof input.hash !== 'string')) throw invalid('整份重写要给 content（字符串）和读到的 hash');
      if (edits !== undefined && !(Array.isArray(edits) && edits.length > 0 && edits.length <= MAX_EDITS && edits.every((one) => isObject(one) && typeof one.old === 'string' && typeof one.new === 'string'))) {
        throw invalid(`edits 是 1～${MAX_EDITS} 条 { old, new }`);
      }
      // 给了 item：和白板一样，登记、载入之前先核对（文件还没登记过就不可能有条目）。
      if (input.item !== undefined) {
        parseItem(input.item);
        const known = await registeredFile(host, state, { session, path: input.file }).catch((error) => {
          if (error.code !== 'not_found') throw error;
          throw new BufferError('not_found', `没有这个条目：${input.item}（${input.file} 还没有任何条目）`);
        });
        // 受理过的编号是重交：条目后来怎样了都回答原来的结果。
        if (!(input.operation !== undefined && await buffer.operation(known.id, checkOperation(input.operation)))) await comments.checkItem(known.id, input.item);
      }
      if (input.operation !== undefined) checkOperation(input.operation);
      const meta = await open(input, session);
      const refuse = async (hash, message, extra = {}) => ({ written: false, message, hash, ...extra, ...(await notices.afterCall(meta.id, { session, item: input.item ?? null })) });
      const options = {
        session,
        item: input.item,
        operation: input.operation,
        request: requestOf({ actor: 'agent', session, edits: edits ?? null, content: content ?? null, hash: content === undefined ? null : input.hash, item: input.item ?? null }),
      };
      const recorded = async () => input.operation !== undefined && Boolean(await buffer.operation(meta.id, input.operation));
      // 写成了的回答。
      const written = async ({ receipt, item, inferred, notice }, anchors = {}) => ({
        written: true,
        seq: receipt.seq,
        hash: receipt.hashes[TEXT_PATH],
        version: receipt.version,
        operation: receipt.record.operation,
        ...(item ? { item, ...(inferred ? { inferred: true } : {}) } : {}),
        ...(notice ? { notice } : {}),
        ...anchors,
        ...(await notices.afterCall(meta.id, { session, item })),
      });
      const staled = async (error) => ({
        written: false,
        stale: true,
        message: staleMessage(error),
        basis: error.basis === null ? null : { kind: 'artifact', version: error.basis },
        version: error.current,
        hash: (await current(meta.id)).hash,
        ...(await notices.afterCall(meta.id, { session, item: input.item ?? null, since: error.basis, upTo: error.current })),
      });
      for (let attempt = 1; ; attempt += 1) {
        const { text, hash, version, problem } = await current(meta.id);
        if (UNREADABLE[problem?.code]) throw new BufferError(UNREADABLE[problem.code], `文件现在读不了，什么也没写：${problem.message}`);
        // 写过的编号：现在的内容已经带着那次改动，不能再按它对原文，直接回原来的结果。
        if (await recorded()) return written(await comments.agentWrite(meta.id, [], options));
        // 整份重写而没看全过。连依据记录都没有时先说它：还差哪几行比「没有记录」说得清。
        const unseen = content !== undefined && !(await runtime.hasSeenWhole(meta.id, session));
        const since = await runtime.basisOf(meta.id, session);
        if (unseen && since === null) return refuse(hash, notSeen(keyOf(meta.id, session), version, text, since));
        // 依据不成立（或没有记录：文本的写都是改已有内容）的先按 stale 回（原文对不上多半也是因为它）。真正的判定在 agentWrite 里和写入一起做。
        try {
          await unchangedSince(since, session)({ version, history: () => readHistory(state, meta.id, formatOf(meta.path)) });
        } catch (error) {
          if (error.code !== 'stale') throw error;
          error.streak = runtime.staleAgain(meta.id, session);
          return staled(error);
        }
        if (unseen) return refuse(hash, notSeen(keyOf(meta.id, session), version, text, since));
        if (content !== undefined && input.hash !== hash) return refuse(hash, '文件和你读到的不一样，整份没写。重新读，在现在的内容上改。');
        const usual = await usualEol(meta, text);
        const { texts, missing } = await unfold(content !== undefined ? [content] : edits.flatMap((one) => [one.old, one.new]), text, formatOf(meta.path).folds, () => earlier(meta));
        if (missing) return refuse(hash, `整批没写。「${missing}」是读的时候给的占位，换不回原文：照读到的一字不差地带着，或不要带它。`);
        const next = content !== undefined ? rewrite(text, texts[0], usual) : applyEdits(text, edits.map((one, k) => ({ old: texts[2 * k], new: texts[2 * k + 1] })), usual);
        if (next.failures) return refuse(hash, `整批没写。${next.failures.map(describeFailure).join('；')}。`, { failures: next.failures });
        if (next.text === text) return refuse(hash, '改完和现在一样，没有写。');
        // 批注账读不了时照常写（和白板一样），只是没有锚可处理。
        const threads = await comments.list(meta.id).then((all) => all.threads, () => []);
        let result;
        try {
          result = await comments.agentWrite(meta.id, [{ op: 'set', path: TEXT_PATH, data: { text: next.text }, ifMatch: hash, ...spansIn(text, next) }], options);
        } catch (error) {
          if (error.code === 'stale') return staled(error); // 整份依据的 stale 不重试
          if (error.code !== 'conflict') throw error;
          if (attempt < ATTEMPTS) continue;
          return refuse((await current(meta.id)).hash, `文件一直在变，试了 ${ATTEMPTS} 次都没写成。过一会儿重新读了再改。`);
        }
        // 同一编号的另一次调用先写成了：回来的是它的结果，锚已经由它处理。
        if (result.receipt.replayed) return written(result);
        const anchors = await moveAnchors(meta, threads, text, next, result.item ? parseItem(result.item).thread : null);
        return written(result, anchors);
      }
    },
  };
}
