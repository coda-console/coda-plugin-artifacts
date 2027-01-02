// 从版本记录里拼出来、要交出去的一版：给人看的、拿来比的、拿来认位置的，都从这里拿，不直接叫 history.mjs 的 stateAt、documentAt。
// 记录里的表可能是从前的认法认的（格式的 stale 说了算）：和现在认的比就是两把尺子，所以先照留底的原件重认。只换交出去的这一份，记录不动。
// 原件没留着、读不成了的，原样交出去：认不出的由用的一方说「说不准」。没有老认法这回事的格式（没有 stale），一个字节都不多读。
// 只为写回、恢复、对账的，要的就是记录里的原样，照旧叫 stateAt（test/past.test.mjs 列着都有谁）。
import { BufferError } from './errors.mjs';
import { checkVersion, compactStateAt, documentAt, readHistory, stateAt } from './history.mjs';
import { matterFor } from './matter.mjs';

/**
 * `documents` 用着的那张原图认出来的一份（format.parse 的回答）。`read`（可缺）：手上认过的一份，正是它就不再读。
 * `original(编号)` 取留着的那份原件（没有、坏了为 null），`recognize(原件)` 认它：怎么取、怎么认各家不同（按段读的不整份读）。没留着、坏了抛 missing_pieces。
 */
export async function originOf(format, documents, { read, original, recognize }) {
  const base = format.baseOf?.(documents) ?? null;
  if (read && (base === null || base === format.baseOf(read.documents))) return read;
  const bytes = await original(base);
  if (bytes === null) throw new BufferError('missing_pieces', `原${format.labels.base ?? '图'}不在了，或者坏了：${base}`, { say: format.originals?.gone ?? `那一版的原${format.labels.base ?? '图'}不在了，或者坏了` });
  return recognize(bytes);
}

/** 认法变了的（格式说了算）照原图认出来的那一份重认，改的几样照旧；不用重认的原样。 */
export const renewed = (format, documents, origin) => format.refresh?.(documents, origin.documents) ?? documents;

const origins = new WeakMap(); // 一次调用读出来的版本记录 → Map(原件编号 → 认出来的一份，没有为 null)：同一份原件只解析一遍

/** 已经拼好的一版（`history`：拼它用的那份记录）→ 交得出去的样子。 */
export async function handed(state, id, documents, history) {
  const { format } = history;
  if (!format.stale?.(documents)) return documents;
  let known = origins.get(history);
  if (!known) origins.set(history, known = new Map());
  const base = format.baseOf(documents);
  if (!known.has(base)) {
    known.set(base, originOf(format, documents, { original: (key) => matterFor(state).read(id, key), recognize: (bytes) => format.parse(bytes) }).catch((error) => {
      if (error.code === 'missing_pieces' || error.code === 'bad_file') return null;
      throw error; // 只是这一次没读成：不当成没留着
    }));
  }
  const origin = await known.get(base);
  return origin === null ? documents : renewed(format, documents, origin);
}

/** 版本 v 之后的全部文档（路径 → 文档）。读不出来照 stateAt 抛。 */
export async function pastAt(state, id, v, history) {
  history ??= await readHistory(state, id);
  return handed(state, id, await stateAt(state, id, v, history), history);
}

/** 版本 v 之后 `path` 这一个文档，没有为 null。老认法的才取整份一起重认；别的只解它自己用到的大段内容，别的文档的坏了不连累它。 */
export async function pastDocumentAt(state, id, v, path, history) {
  history ??= await readHistory(state, id);
  const old = history.format.stale?.(await compactStateAt(state, id, v, history)); // 没有老认法这回事的，这一眼也不看
  return old ? (await pastAt(state, id, v, history)).get(path) ?? null : documentAt(state, id, v, path, history);
}

/** 画面说的那一版的全部文档：位置是在它上面量的，只能配它。没说是哪一版（null）、没有这一版、读不出都是 null。 */
export async function shownAt(state, id, version) {
  if (version === null) return null;
  try {
    const history = await readHistory(state, id);
    checkVersion(history, version);
    return await pastAt(state, id, version, history);
  } catch {
    return null;
  }
}
