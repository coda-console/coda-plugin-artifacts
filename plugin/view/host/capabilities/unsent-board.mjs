// 白板没交上的改动：留底时记什么、下次打开怎么补交（存在哪见 ../unsent.mjs）。
// 引擎（live-store）把没确认的写一处处交来，这里给每处配上「改之前是什么样」的摘要（was）：改字段的记那几个字段，整个换、删除的记整份，新建的记 null。
// 补交时：写入编号说写进去过的不管；剩下的一处处和现在比，还是改之前的样子才写，已经是改之后的样子就不用写，都不是就不碰，留给人看。
import { settled } from '../../../lib/formats/board-paths.mjs';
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

/** 去掉关掉、清空的字段以后的样子；不存在的照样不存在。 */
const trimmed = (path = '', data) => settled(path, data); // 没有路径的（不是元素）原样

/**
 * 一条写要动的几处现在各是什么样：[[键…], 摘要]。整个换、删除、新建只有一处，键是空的。
 * 关掉、清空的字段和没有这个字段是一回事（模块写出时省掉或补上，见 board-paths.mjs 的 settled），记和比都按去掉以后的算。
 */
export function marksOf(write, base) {
  const plain = trimmed(write.path, base);
  if (write.op !== 'update') return [[[], digest(plain)]];
  return leaves(write.patch, base).map(([keys]) => [keys, digest(at(plain, keys))]);
}

/** 一条写过之后那几处是什么样（形状同 marksOf）：结果不明的那批可能已经写成了这样。 */
export function marksAfter(write) {
  if (write.op !== 'update') return [[[], digest(write.op === 'set' ? write.data : undefined)]];
  return leaves(write.patch, write.patch).map(([keys, value]) => [keys, value === null ? null : digest(value)]);
}

/**
 * 排在一批后面的几步记的「改之前」，这一批写进去以后换成模块写出的样子。头一回记的是页面上打的样子，模块写出的是规整过的
 * （多出默认字段），不换的话补交时对不上。`batch`：这一批的写；`receipt`：它的回执。
 * 只换整个写下去的（set）：那时文件里就是这一批给的内容。重启后认出来的回执是现在的内容，那个元素后来被人写过的（和 wrote 对不上）不换。
 */
export function rebase(steps, batch, receipt) {
  const sets = new Map(batch.filter((write) => write.op === 'set' && (!receipt.recorded || receipt.wrote?.[write.path] === receipt.hashes[write.path])).map((write) => [write.path, write.data]));
  return steps.map((step) => {
    if (!sets.has(step.key)) return step;
    const plain = (data) => trimmed(step.key, data);
    const was = step.was.map(([keys, mark]) => [keys, mark === digest(at(plain(sets.get(step.key)), keys)) ? digest(at(plain(receipt.documents[step.key] ?? undefined), keys)) : mark]);
    return { ...step, was };
  });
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

/**
 * 一处改动和现在（`data`，没有为 undefined）比：'done' 已经是改之后的样子，'write' 还是改之前的样子，'clash' 都不是。`also`：另外几份也算改之前的摘要。
 * `mine`：现在的样子就是自己写成的那几处（键的列表，空的是整份），落在里面的不用和摘要比。
 */
export function compare({ write, was }, data, also = [], mine = []) {
  const own = (keys) => mine.some((one) => one.length <= keys.length && one.every((key, i) => key === keys[i]));
  const plain = (value) => trimmed(write.path, value);
  if (write.op !== 'update') {
    if (digest(plain(applied(write, data))) === digest(plain(data))) return 'done';
    // 原样的摘要也认：没归过就记下的底子、结果不明那批写了什么（marksAfter）。
    const now = [digest(data), digest(plain(data))];
    return own([]) || now.includes(was[0][1]) || also.some((marks) => marks.some(([keys, mark]) => keys.length === 0 && now.includes(mark))) ? 'write' : 'clash';
  }
  if (data === undefined) return 'clash';
  const after = applied(write, data);
  let done = true;
  for (const [keys, mark] of was) {
    const now = [digest(at(data, keys)), digest(at(plain(data), keys))];
    if (now[1] === digest(at(plain(after), keys))) continue;
    done = false;
    const name = JSON.stringify(keys);
    if (!now.includes(mark) && !own(keys) && !also.some((marks) => marks.some(([others, other]) => JSON.stringify(others) === name && now.includes(other)))) return 'clash';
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

/**
 * 算出该怎么补：`snapshot` 是现在的文档，`landed(step)` 是写进去过的那一批的回执（没有为 null）。
 * 回答 { writes, paths, clashed（对不上的那几步） }。
 */
export function plan(entry, snapshot, landed) {
  const held = new Map(snapshot.documents.map((doc) => [doc.path, doc]));
  const now = new Map(); // 路径 → 补到这里之后的样子
  // 路径 → 自己写进去以后没人再动过的那几处（键的列表）。回执里有整个元素，别的字段可能是别人在这一批落地之前改的，所以只算这一批写的；
  // 新建、整个换的是空键，算整份。
  const mine = new Map();
  const clashed = new Set();
  const writes = [];
  const paths = new Set();
  for (const step of entry.steps) {
    const { key } = step;
    const receipt = landed(step);
    if (receipt) {
      if (stillMine(receipt, key, snapshot, held)) mine.set(key, [...(mine.get(key) ?? []), ...step.was.map(([keys]) => keys)]);
      continue;
    }
    if (clashed.has(key)) continue;
    const data = now.has(key) ? now.get(key) : held.get(key)?.data;
    const maybe = (step.maybe ?? []).filter((one) => landed({ key, after: one.after })).map((one) => one.marks);
    const verdict = compare(step, data, maybe, mine.get(key));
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
