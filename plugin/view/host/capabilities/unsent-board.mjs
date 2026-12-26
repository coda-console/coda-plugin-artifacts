// 白板（和参数文件）没交上的改动：留底时记什么、下次打开怎么补交（存在哪见 ../unsent.mjs）。
// 引擎（live-store）把没确认的写一处处交来，这里给每处配上「改之前是什么样」的摘要（was）：改字段的记那几个字段，整个换、删除的记整份，新建的记 null。
// 改动和改之前的样子都按写进文件的记（settled）：模块收下时会规整（标签去掉首尾空格、删掉的行连涂色一起去掉），
// 按编辑器手里的原样记，前一笔写进去了、后一笔还没发出去页面就没了时，后一笔拿它和模块那边比就会误报对不上。
// 「改之前」是编辑器给的 base，跟着页面听说的走：关了再开，和一直开着算得一样。页面听说过的别人的改动，人还没交上的那一笔照旧算后写的；没听说过的不盖。例外一种（docs/module-api.md 第 9 节的已知局限）：
// 前一批写成了没等到回答时，后一笔「改之前」记的是前一批写的样子，之后别处改了同一处，页面听说了也说对不上。
// 补交时：写入编号说写进去过的不管；剩下的一处处和现在比，还是改之前的样子才写，已经是改之后的样子就不用写，都不是就不碰，留给人看。
import { mergePatch } from '../../../lib/merge-patch.mjs';
import { askLanded, recoveryId, untilAnswered } from '../unsent.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const PROBE = 'elements/unsent-probe'; // 问编号时点的元素：没有这个元素

/** 键的先后不同也一样的 JSON。 */
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map((one) => canonical(one ?? null)).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};

/** 一份内容的摘要（106 位，不是安全用途：视图不是安全上下文，没有 crypto.subtle）。不存在的为 null。 */
export function digest(value) {
  if (value === undefined) return null;
  const text = canonical(value);
  const hash = (seed) => {
    let a = 0xdeadbeef ^ seed;
    let b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  return `${hash(0)}.${hash(7)}`;
}

/** 补丁落到的每一处（[键…]），分到最里面一层：表格里涂一格就只算那一格。 */
const spots = (patch, keys = []) => Object.entries(patch).flatMap(([key, value]) => (isObject(value) && Object.keys(value).length > 0 ? spots(value, [...keys, key]) : [[...keys, key]]));
/** 那一处的值；半路上就不是对象了的，算停下的那个值（补丁写进去会把它换掉）。 */
const at = (data, keys) => keys.reduce((value, key) => (isObject(value) ? value[key] : value), data);

/** 一条写要动的几处现在各是什么样：[[键…], 摘要]。整个换、删除、新建只有一处，键是空的。 */
export function marksOf(write, base) {
  if (write.op !== 'update') return [[[], digest(base)]];
  return spots(write.patch).map((keys) => [keys, digest(at(base, keys))]);
}

/** 一处改动照写进文件的样子记：{ write, base, was }。`settle(write, base)` 是编辑器给的，没给、规整不了的照原样。 */
export function settled({ write, base, settle }) {
  let form = { write, base };
  try {
    form = settle?.(write, base) ?? form;
  } catch {
    // 照原样
  }
  return { ...form, was: marksOf(form.write, form.base) };
}

/** 写了之后的样子；没有为 undefined。 */
export const applied = (write, data) => (write.op === 'delete' ? undefined : write.op === 'set' ? write.data : mergePatch(data, write.patch));

/** 一处改动和现在（`data`，没有为 undefined）比：'done' 已经是改之后的样子，'write' 还是改之前的样子（`was`），'clash' 都不是。 */
export function compare({ write, was }, data) {
  if (write.op === 'update' && data === undefined) return 'clash';
  const after = applied(write, data);
  let done = true;
  for (const [keys, mark] of was) {
    const now = digest(at(data, keys));
    if (now === digest(at(after, keys))) continue;
    done = false;
    if (now !== mark) return 'clash';
  }
  return done ? 'done' : 'write';
}

/** 写了之后这几处的摘要，形状同 marksOf。 */
const marksAfter = (write) => (write.op === 'update'
  ? spots(write.patch).map((keys) => [keys, digest(at(write.patch, keys) ?? undefined)])
  : [[[], digest(applied(write))]]);
/** 一个文档的这几步走完又回到了走之前（写了、没得到回答，人又撤回去的）：都没写进去的话，没有要补的。 */
function comesBack(steps) {
  const [first] = steps;
  const places = (was) => JSON.stringify(was.map(([keys]) => keys));
  return steps.length > 1 && steps.every(({ was }) => places(was) === places(first.was)) && JSON.stringify(marksAfter(steps.at(-1).write)) === JSON.stringify(first.was);
}

/**
 * 算出该怎么补：`snapshot` 是现在的文档，`landed(step)` 是写进去过的那一批的回执（没有为 null）。
 * `dropUndone`：一步都没写进去、人又改回原样了的文档就不提了；不给就照样比，别处后来改过便算对不上。
 * 回答 { writes, paths, clashed（对不上的那几步） }。
 */
export function plan(entry, snapshot, landed, { dropUndone = false } = {}) {
  const held = new Map(snapshot.documents.map((doc) => [doc.path, doc]));
  const now = new Map(); // 路径 → 补上前面几步之后的样子
  const clashed = new Set();
  const writes = [];
  const paths = new Set();
  const nothing = new Set();
  if (dropUndone) for (const [key, steps] of Map.groupBy(entry.steps, (step) => step.key)) if (!steps.some(landed) && comesBack(steps)) nothing.add(key);
  for (const step of entry.steps) {
    const { key } = step;
    if (landed(step) || clashed.has(key) || nothing.has(key)) continue;
    const { write, was } = step;
    const data = now.has(key) ? now.get(key) : held.get(key)?.data;
    const verdict = compare({ write, was }, data);
    if (verdict === 'done') continue;
    if (verdict === 'clash') {
      clashed.add(key);
      continue;
    }
    now.set(key, applied(write, data));
    writes.push(paths.has(key) ? write : { ...write, ifMatch: held.get(key)?.sha256 ?? null });
    paths.add(key);
  }
  return { writes: writes.filter((write) => !clashed.has(write.path)), paths: [...paths].filter((key) => !clashed.has(key)), clashed: entry.steps.filter((step) => clashed.has(step.key) && !landed(step)) };
}

/** 对不上的几处里能给人看的字（便签、文字、标题），按先后。 */
function wordsOf(steps) {
  const last = new Map();
  for (const { key, write } of steps) {
    const { text, title } = write.data ?? write.patch ?? {};
    if (typeof (text ?? title) === 'string') last.set(key, text ?? title);
    else if (!last.has(key)) last.set(key, null);
  }
  return [...last.values()].filter((one) => one?.trim());
}

/**
 * 补交上次留下的一条。`post(body)` 是 POST /files/<编号>/write，`read()` 是取快照。
 * `probe`、`words(steps)`：格式自己的「问编号时点的文档」（要是合法的路径）和给人看的字，不给就照白板的；`dropUndone` 见 plan。
 * 回答 { restored, lost, stuck }；连不上、一直抢不过别人的写就回答 null，留到下次。
 */
export function recoverBoard(entry, { post, read, session, signal, retryMs, probe = PROBE, words = wordsOf, dropUndone }) {
  const write = (writes, writeId) => post({ writes, session, origin: `unsent-${entry.id}`, writeId });
  const places = (steps) => new Set(steps.map((step) => step.key)).size;
  return untilAnswered(async () => {
    const { landed, tried } = await askLanded(entry, { write, probe });
    const lost = places((entry.lost ?? []).filter((one) => !landed(one)));
    const { writes, paths, clashed } = plan(entry, await read(), landed, { dropUndone });
    let restored = paths.length;
    let refused = [];
    let why = null;
    if (writes.length > 0) {
      try {
        await write(writes, recoveryId(entry, tried));
      } catch (error) {
        if (error.code === 'conflict' || error.code === 'unavailable') throw error;
        restored = 0;
        refused = entry.steps.filter((step) => paths.includes(step.key) && !landed(step));
        why = error.message;
      }
    }
    const left = entry.steps.filter((step) => clashed.includes(step) || refused.includes(step));
    return { restored, lost, stuck: left.length > 0 ? { ...entry, steps: left, lost: undefined, stuck: { count: places(left), words: words(left), ...(why ? { why } : {}) } } : null };
  }, { signal, retryMs });
}
