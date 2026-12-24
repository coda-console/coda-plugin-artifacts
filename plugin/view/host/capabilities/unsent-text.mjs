// 文档没交上的改动怎么补交（存在哪见 ../unsent.mjs，留底时记什么见 lib/text/sync.mjs 的 unsent）。
// 写入编号说写进去过的不管；剩下的在当时的底稿上重放，和现在的那份三方合并：各改各的就写进去；撞在同一处就不写，留给人看。
// 当时的底稿：现在的那份哈希一样就是它，不然按版本号取回来，哈希对得上才用（版本记录清空后版本号从头数）。
import { applyChanges, fromEditor, toEditor } from '../../../lib/text/sync.mjs';
import { dominantEol, lineDiff, lines } from '../../../lib/text/diff.mjs';
import { mergeInto } from '../../../lib/text/merge.mjs';
import { askLanded, recoveryId, untilAnswered } from '../unsent.mjs';

/** 没存上的（给人看）：改到的那几行整行给；当时的底稿不在了，就只有打进去的那几段。 */
function wordsOf(steps, before, after) {
  const said = before === undefined
    ? steps.flatMap(({ changes }) => changes.map(({ insert }) => insert))
    : lineDiff(lines(before), lines(after)).map(({ bs, be }) => lines(after).slice(bs, be).join('').replace(/\n+$/, ''));
  return said.filter((one) => one.trim());
}

/** `post(body)`：POST /files/<编号>/write；`read()`：取快照；`at(版本)`：GET /files/<编号>/history/<版本>。回答同 recoverBoard。 */
export function recoverText(entry, { path, post, read, at, session, signal, retryMs }) {
  const write = (writes, writeId) => post({ writes, session, origin: `unsent-${entry.id}`, writeId });
  const keep = (steps, why, ...texts) => ({ restored: 0, lost: 0, stuck: { ...entry, lost: undefined, stuck: { count: 1, words: wordsOf(steps, ...texts), ...(why ? { why } : {}) } } });
  return untilAnswered(async () => {
    const asked = await askLanded(entry, { write, probe: path });
    const landed = (step) => Boolean(asked.landed({ ...step, key: path }));
    const lost = (entry.lost ?? []).filter((step) => !landed(step)).length > 0 ? 1 : 0;
    const none = { restored: 0, lost, stuck: null };
    // 每次交的都是整份：后一步写进去了，前一步就在里面。
    const first = entry.steps.findLastIndex(landed) + 1;
    const left = entry.steps.slice(first);
    if (left.length === 0) return none;
    const document = (await read()).documents.find((one) => one.path === path);
    if (typeof document?.data?.text !== 'string') return keep(left);
    const raw = document.data.text;
    let base = null;
    if (entry.hash && document.sha256 === entry.hash) base = raw;
    else if (entry.hash && Number.isInteger(entry.version)) {
      const old = await at(entry.version).catch((error) => {
        if (error.code === 'unavailable') throw error;
        return null;
      });
      if (old?.hashes?.[path] === entry.hash) base = old.documents[path].text;
    }
    if (base === null) return keep(left);
    const sent = entry.steps.slice(0, first).reduce((text, { changes }) => applyChanges(text, changes), toEditor(base));
    const mine = left.reduce((text, { changes }) => applyChanges(text, changes), sent);
    const now = toEditor(raw);
    const merged = mergeInto(sent, mine, now);
    if (merged.conflicts.length > 0) return keep(left, null, sent, mine);
    if (merged.text === now) return none;
    try {
      await write([{ op: 'set', path, data: { text: fromEditor(raw, merged.text, dominantEol(raw) ?? dominantEol(base) ?? '\n') }, ifMatch: document.sha256 }], recoveryId(entry, asked.tried));
    } catch (error) {
      if (error.code === 'conflict' || error.code === 'unavailable') throw error;
      return keep(left, error.message, sent, mine);
    }
    return { ...none, restored: 1 };
  }, { signal, retryMs });
}
