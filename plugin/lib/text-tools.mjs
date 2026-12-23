// 助手读、写 Markdown 的函数。和白板的工具（tools.mjs）一样经缓冲层、批注条目和改动告知，但现在还没进清单、没登记成工具
// （没有界面时 .md 也还没登记）；TEXT_PROTOCOL 是以后要加进清单的声明，登记时照 tools.mjs 的写法接：
// host.tools.handle(TEXT_KIND, 'read' | 'write', …) 里调 createTextTools 回答的两个函数。
//
// - 写法一，局部替换（edits）：原文恰好出现一次才换，全成或全不成（text/edits.mjs）。
// - 写法二，整份重写（content）：必须带读到的 hash，对不上不写。
// - 两种写法都核对整份依据（docs/runtime.md 第 3 节）：这个会话读全（分段的合起来读全）或写成之后别人改过，回 stale、不写。
//   没有依据记录（没读全过，或记录丢了）也回 stale（basis 为 null）、不写：两种写法都是改已有内容。
// - 写进缓冲层时总带现在的 hash 作 ifMatch：同一会话同时的另一次调用让内容变了（自己的版本不算别人改过），就照新的内容重来。
// - 带操作编号重交：回答原来的结果（指纹按入参算，写出的整份每次不同）。
// - 这批改动碰到别的批注锚着的文字不拒绝，在结果里列出（touchedAnchors）；处理自己这一条批注时，它的锚跟到新文字上。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from './errors.mjs';
import { registeredFile } from './files.mjs';
import { readHistory } from './history.mjs';
import { TEXT_PATH, markdownFormat } from './formats/markdown.mjs';
import { parseItem } from './items.mjs';
import { createNotices } from './notice.mjs';
import { checkOperation, requestOf, runtimeFor, staleMessage, unchangedSince } from './runtime.mjs';
import { follow, isAnchor, locate, touches } from './text/anchor.mjs';
import { bare, lines } from './text/diff.mjs';
import { applyEdits, lineAt, rewrite } from './text/edits.mjs';
import { cut, oneLine } from './text.mjs';

export const TEXT_KIND = 'coda-artifacts/text@1';
export const MAX_EDITS = 50;
const READ_LINES = 2000;
const READ_CHARS = 60_000;
const MAX_PAGED = 200; // 同时记着几个没读全的分段读
const ATTEMPTS = 3;
const UNREADABLE = { missing: 'not_found', bad_file: 'bad_file', read_failed: 'unavailable', outside_workspace: 'outside_workspace' };

const file = { type: 'string', minLength: 1 };
const line = { type: 'integer', minimum: 1 };

/** 以后加进清单 contributes.protocols 的那一项（另需 spec、status、resource，照白板的写法）。 */
export const TEXT_PROTOCOL = Object.freeze({
  name: TEXT_KIND,
  title: '文档',
  description: '会话工作目录里的 .md 文档。读写经插件的缓冲层，改动实时出现在打开它的视图里。批注和版本在协议 coda-artifacts/artifact@1。file 是相对会话工作目录的路径。',
  permissions: { use: { title: '读写会话工作目录里的 Markdown 文档', sessions: true, operations: ['read', 'write'] } },
  operations: {
    read: {
      description: '读 Markdown：带行号的原文和整份的 hash。from、to 只读一段（行号，含两端）。行号和它后面的制表符不是原文。',
      input: { type: 'object', properties: { file, from: line, to: line }, required: ['file'], additionalProperties: false },
      result: { type: 'object' },
      safe: true,
    },
    write: {
      description: '改 Markdown，全成或全不成。edits：几条 old→new，old 在文件里恰好出现一次、互不重叠；或用 content 整份重写，要带 read 的 hash。读后别人改过回 stale，读全再写。item：条目编号。operation：同号重交不重写。',
      input: {
        type: 'object',
        properties: {
          file,
          item: { type: 'string', minLength: 1 },
          edits: { type: 'array', minItems: 1, maxItems: MAX_EDITS, items: { type: 'object', properties: { old: { type: 'string', minLength: 1 }, new: { type: 'string' } }, required: ['old', 'new'], additionalProperties: false } },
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
function numbered(text, from = 1, to = undefined) {
  if (!Number.isInteger(from) || from < 1 || (to !== undefined && (!Number.isInteger(to) || to < from))) throw invalid('from、to 是行号（从 1 起），to 不小于 from');
  const all = lines(text).map(bare);
  const end = Math.min(to ?? all.length, all.length);
  const out = [];
  let chars = 0;
  let last = from - 1;
  let clipped = false;
  for (let n = from; n <= end && out.length < READ_LINES; n += 1) {
    let row = all[n - 1];
    if (row.length > READ_CHARS) {
      row = `${cut(row, READ_CHARS)}…（这一行太长，截断了）`;
      clipped = true;
    }
    if (out.length > 0 && chars + row.length > READ_CHARS) break;
    chars += row.length;
    out.push(`${n}\t${row}`);
    last = n;
  }
  return { totalLines: all.length, from, to: last, text: out.join('\n'), ...(clipped || last < end ? { truncated: true, ...(last < end ? { next: last + 1 } : {}) } : {}) };
}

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
  const paged = new Map(); // 文件编号 + 会话 → { version, ranges }：这一版分段读过哪些行
  // 这次读完之后，版本 version 是不是整份都读过了：各段合起来从第 1 行连到末行才算。
  function readWhole(key, version, { from, to, totalLines }) {
    const before = paged.get(key);
    const ranges = [...(before?.version === version ? before.ranges : []), [from, to]].sort((a, b) => a[0] - b[0]);
    let end = 0;
    for (const [start, last] of ranges) if (start <= end + 1) end = Math.max(end, last);
    paged.delete(key);
    if (end >= totalLines) return true;
    paged.set(key, { version, ranges });
    while (paged.size > MAX_PAGED) paged.delete(paged.keys().next().value);
    return false;
  }
  const open = (input, session) => buffer.open({ session, path: input.file, only: markdownFormat });
  // 现在的整份文字（先以磁盘为准）：{ text, hash, version, problem }。
  const current = async (id) => {
    const { documents, problem, version } = await buffer.snapshot(id, { checkDisk: true });
    const doc = documents.find((one) => one.path === TEXT_PATH);
    return { text: doc?.data.text ?? '', hash: doc?.sha256 ?? null, version, problem };
  };

  // 锚只在还停在读到它时的样子才改（期间人挪过就不动）。改不成不影响已经写成的内容，回答 false。
  async function saveAnchor(id, threadId, before, next) {
    try {
      const thread = await comments.thread(id, threadId);
      if (isDeepStrictEqual(thread.location?.text, before)) await comments.move(id, threadId, thread.anchor, { ...thread.location, text: next });
      return true;
    } catch (error) {
      console.warn(`批注 ${threadId} 的锚没更新：${error.message}`);
      return false;
    }
  }

  // 写成之后处理锚：自己这条批注的跟到新文字上；别的批注没被碰到的顺着改动挪位置（引文不变），被碰到的不动它，在结果里说。
  async function moveAnchors(id, threads, before, { text: after, hunks }, own) {
    const touched = [];
    let mine = null;
    for (const thread of threads) {
      const anchor = thread.location?.text;
      const isOwn = thread.id === own;
      // 已经关掉的批注不说也不挪：打开时照样按引文重新定位。
      if (!isAnchor(anchor) || (!isOwn && thread.status !== 'open')) continue;
      const found = locate(before, anchor);
      if (!found) continue;
      const hit = touches(hunks, found);
      const quote = oneLine(before.slice(found.start, found.end), 80);
      if (!isOwn && hit) {
        const now = locate(after, anchor);
        touched.push({ thread: thread.id, quote, ...(now ? { status: 'changed', line: lineAt(after, now.start) } : { status: 'detached' }) });
        continue;
      }
      // 别人的锚本来就只是凭前后文、模糊匹配找到的：不把这个猜测存下来。
      if (!isOwn && found.how === 'fuzzy') continue;
      const moved = follow(anchor, before, after, hunks);
      if (isOwn) mine = moved ? { status: hit ? 'followed' : 'kept', line: lineAt(after, moved.start), quote: oneLine(after.slice(moved.start, moved.end), 80) } : { status: 'detached', quote };
      // 别人的锚只是位置提示变了（前面插了几行）就不写：引文和前后文还认得出，省得每条批注都改一次账。
      const same = moved && ['quote', 'tail', 'prefix', 'suffix'].every((key) => moved.anchor[key] === anchor[key]);
      if (!moved || (same && (!isOwn || moved.anchor.start === anchor.start))) continue;
      if ((await saveAnchor(id, thread.id, anchor, moved.anchor)) || !isOwn) continue;
      // 没记上，账上还是原来的引文：按它现在找不找得到如实说，不能说跟过去了。
      const now = locate(after, anchor);
      mine = now ? { status: 'kept', line: lineAt(after, now.start), quote: oneLine(after.slice(now.start, now.end), 80) } : { status: 'detached', quote };
    }
    return { ...(mine ? { anchor: mine } : {}), ...(touched.length > 0 ? { touchedAnchors: touched } : {}) };
  }

  return {
    async read(input, session) {
      const meta = await open(input, session);
      const { text, hash, version, problem } = await current(meta.id);
      const part = numbered(text, input.from, input.to);
      if (readWhole(`${meta.id}\0${session}`, version, part)) await runtime.read(meta.id, session, version);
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
        // 依据不成立（或没有记录：文本的写都是改已有内容）的先按 stale 回（原文对不上多半也是因为它）。真正的判定在 agentWrite 里和写入一起做。
        try {
          await unchangedSince(await runtime.basisOf(meta.id, session), session)({ version, history: () => readHistory(state, meta.id, markdownFormat) });
        } catch (error) {
          if (error.code !== 'stale') throw error;
          error.streak = runtime.staleAgain(meta.id, session);
          return staled(error);
        }
        if (content !== undefined && input.hash !== hash) return refuse(hash, '文件和你读到的不一样，整份没写。重新读，在现在的内容上改。');
        const next = content !== undefined ? rewrite(text, content) : applyEdits(text, edits);
        if (next.failures) return refuse(hash, `整批没写。${next.failures.map(describeFailure).join('；')}。`, { failures: next.failures });
        if (next.text === text) return refuse(hash, '改完和现在一样，没有写。');
        // 批注账读不了时照常写（和白板一样），只是没有锚可处理。
        const threads = await comments.list(meta.id).then((all) => all.threads, () => []);
        let result;
        try {
          result = await comments.agentWrite(meta.id, [{ op: 'set', path: TEXT_PATH, data: { text: next.text }, ifMatch: hash }], options);
        } catch (error) {
          if (error.code === 'stale') return staled(error); // 整份依据的 stale 不重试
          if (error.code !== 'conflict') throw error;
          if (attempt < ATTEMPTS) continue;
          return refuse((await current(meta.id)).hash, `文件一直在变，试了 ${ATTEMPTS} 次都没写成。过一会儿重新读了再改。`);
        }
        // 同一编号的另一次调用先写成了：回来的是它的结果，锚已经由它处理。
        if (result.receipt.replayed) return written(result);
        const anchors = await moveAnchors(meta.id, threads, text, next, result.item ? parseItem(result.item).thread : null);
        return written(result, anchors);
      }
    },
  };
}
