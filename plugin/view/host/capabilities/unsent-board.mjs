// 白板没交上的改动：留底时记什么、下次打开怎么补交（存在哪见 ../unsent.mjs）。
// 引擎（live-store）把没确认的写一处处交来，这里给每处配上「改之前是什么样」的摘要（was）：改字段的记那几个字段，整个换、删除的记整份，新建的记 null。
// 补交时：写入编号说写进去过的不管；剩下的一处处和现在比，还是改之前的样子才写，已经是改之后的样子就不用写，都不是就不碰，留给人看。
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

/** 补丁落到的每一处：[[键…], 补丁里的值]。`base` 在那里不是对象的，整个算一处。 */
function leaves(patch, base, keys = []) {
  return Object.entries(patch).flatMap(([key, value]) => {
    const under = isObject(base) ? base[key] : undefined;
    return isObject(value) && isObject(under) ? leaves(value, under, [...keys, key]) : [[[...keys, key], value]];
  });
}
const at = (data, keys) => keys.reduce((value, key) => (isObject(value) ? value[key] : undefined), data);

/** 一条写要动的几处现在各是什么样：[[键…], 摘要]。整个换、删除、新建只有一处，键是空的。 */
export function marksOf(write, base) {
  if (write.op !== 'update') return [[[], digest(base)]];
  return leaves(write.patch, base).map(([keys]) => [keys, digest(at(base, keys))]);
}

/** 一条写过之后那几处是什么样（形状同 marksOf）：结果不明的那批可能已经写成了这样。 */
export function marksAfter(write) {
  if (write.op !== 'update') return [[[], digest(write.op === 'set' ? write.data : undefined)]];
  return leaves(write.patch, write.patch).map(([keys, value]) => [keys, value === null ? null : digest(value)]);
}

const merge = (base, patch) => {
  const next = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = isObject(value) ? merge(next[key], value) : value;
  }
  return next;
};
/** 写了之后的样子；没有为 undefined。 */
export const applied = (write, data) => (write.op === 'delete' ? undefined : write.op === 'set' ? write.data : merge(data, write.patch));

/** 一处改动和现在（`data`，没有为 undefined）比：'done' 已经是改之后的样子，'write' 还是改之前的样子，'clash' 都不是。`also`：另外几份也算改之前的摘要。 */
export function compare({ write, was }, data, also = []) {
  if (write.op !== 'update') {
    if (digest(applied(write, data)) === digest(data)) return 'done';
    const now = digest(data);
    return now === was[0][1] || also.some((marks) => marks.some(([keys, mark]) => keys.length === 0 && mark === now)) ? 'write' : 'clash';
  }
  if (data === undefined) return 'clash';
  const after = applied(write, data);
  let done = true;
  for (const [keys, mark] of was) {
    const now = digest(at(data, keys));
    if (now === digest(at(after, keys))) continue;
    done = false;
    const name = JSON.stringify(keys);
    if (now !== mark && !also.some((marks) => marks.some(([others, other]) => JSON.stringify(others) === name && other === now))) return 'clash';
  }
  return done ? 'done' : 'write';
}

/**
 * 那个元素现在还是自己写进去的样子。回执里的「现在」是问编号时的（同一编号再问，模块交回的还是头一次的回答），快照是后取的，
 * 之间别人可能改过，所以都要和快照对得上。从版本记录里认出来的回执带 `wrote`（当时写出的）：快照里就是它，别处后来写过也不相干。
 * 对不上 `wrote` 的（大字段的哈希见 buffer.mjs）再看：那个元素和「现在」一样，写成的那一版还就是快照的版本。
 */
function stillMine(receipt, key, snapshot, held) {
  const hash = held.get(key)?.sha256 ?? null;
  if (receipt.wrote?.[key] === hash) return true;
  return receipt.hashes[key] === hash && (!receipt.recorded || (receipt.version === receipt.current && receipt.current === snapshot.version));
}

/** 写进去过、之后没人再动过的那几步。最后一步写出的样子现在还在才算；更早的要和后一步紧挨着，中间谁都没写过别的。 */
function undisturbed(steps, snapshot, held, landed) {
  const mine = new Set();
  const later = new Map(); // 路径 → 后一步写成的版本；后一步不算的为 null
  for (const step of steps.toReversed()) {
    const { key } = step;
    const receipt = landed(step);
    if (!receipt) continue;
    const next = later.get(key);
    const still = later.has(key) ? next !== null && next - receipt.version <= 1 : stillMine(receipt, key, snapshot, held);
    if (still) mine.add(step);
    later.set(key, still ? receipt.version : null);
  }
  return mine;
}

/**
 * 算出该怎么补：`snapshot` 是现在的文档，`landed(step)` 是写进去过的那一批的回执（没有为 null）。
 * 回答 { writes, paths, clashed（对不上的那几步） }。
 */
export function plan(entry, snapshot, landed) {
  const held = new Map(snapshot.documents.map((doc) => [doc.path, doc]));
  // 路径 → 留底那一页会看到的样子。它记的「改之前」里有自己刚写的原话，模块写出时会规整（标签去掉首尾空格、补上默认字段），
  // 所以写进去过、之后没人再动过的，在现在的样子上照原话再写一遍，后面几步拿这个比：自己写的那几处对得上，别处被别人改过的照样对不上。
  const now = new Map();
  const mine = undisturbed(entry.steps, snapshot, held, landed);
  const clashed = new Set();
  const writes = [];
  const paths = new Set();
  for (const step of entry.steps) {
    const { key } = step;
    const data = now.has(key) ? now.get(key) : held.get(key)?.data;
    if (landed(step)) {
      if (mine.has(step)) now.set(key, applied(step.write, data));
      continue;
    }
    if (clashed.has(key)) continue;
    const maybe = (step.maybe ?? []).filter((one) => landed({ key, after: one.after })).map((one) => one.marks);
    const verdict = compare(step, data, maybe);
    if (verdict === 'done') continue;
    if (verdict === 'clash') {
      clashed.add(key);
      continue;
    }
    now.set(key, applied(step.write, data));
    writes.push(paths.has(key) ? step.write : { ...step.write, ifMatch: held.get(key)?.sha256 ?? null });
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
 * 回答 { restored, lost, stuck }；连不上、一直抢不过别人的写就回答 null，留到下次。
 */
export function recoverBoard(entry, { post, read, session, signal, retryMs }) {
  const write = (writes, writeId) => post({ writes, session, origin: `unsent-${entry.id}`, writeId });
  const places = (steps) => new Set(steps.map((step) => step.key)).size;
  return untilAnswered(async () => {
    const { landed, tried } = await askLanded(entry, { write, probe: PROBE });
    const lost = places((entry.lost ?? []).filter((one) => !landed(one)));
    const { writes, paths, clashed } = plan(entry, await read(), landed);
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
    return { restored, lost, stuck: left.length > 0 ? { ...entry, steps: left, lost: undefined, stuck: { count: places(left), words: wordsOf(left), ...(why ? { why } : {}) } } : null };
  }, { signal, retryMs });
}
