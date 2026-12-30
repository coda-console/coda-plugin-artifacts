// 把一组改动套到文档上、求两份文档之间的改动。合并规则和缓冲层一致：同一个 mergePatch，一批里后一条看得到前一条，
// update、delete 不存在的文档不算数；锁按这一批开始时的现状判断。只认文档路径，不认识里面有什么。
import { mergePatch } from '../merge-patch.mjs';
import { entriesOf, equal, isPlainObject } from './values.mjs';

/**
 * 把 `writes` 套到 `docs`（路径 → 文档，Map 或普通对象）上，不改传进来的东西。回答：
 * - changed：Map(路径 → 写后的文档，删掉的为 null)，只含和原来不一样的路径；
 * - skippedLocked：锁着（`isLocked(path, data)`）、本来会被改到而没改的路径，排序；
 * - problems：没套上的改动 [{ path, op, message }]（写法不对、`isPath` 不认的路径、改或删不存在的文档）。
 *
 * 有空的那份的（`blankOf(path)`，格式适配器的同名成员）：没有这份时照空的合并，写完和空的一样就是没有，和缓冲层一致。不给就没有这回事。
 * 一样不一样由 `settled(path, data)`（格式适配器的同名成员）归一之后比；不给就按原样比。
 */
export function applyWrites(docs, writes, { isPath = (path) => typeof path === 'string' && path !== '', isLocked, settled = (path, data) => data, blankOf } = {}) {
  const unchanged = (path, a, b) => equal(settled(path, a), settled(path, b));
  const original = new Map(entriesOf(docs));
  const next = new Map(); // 路径 → 到这一条为止的样子
  const skipped = new Set();
  const problems = [];
  const before = (path) => original.get(path) ?? null;
  for (const write of Array.isArray(writes) ? writes : []) {
    const { op, path } = write ?? {};
    const problem = (message) => problems.push({ path, op, message });
    if (!['set', 'update', 'delete'].includes(op)) problem(`不认识的写法：${op}`);
    else if (!isPath(path)) problem(`不认识的路径：${path}`);
    else if (op === 'set' && !isPlainObject(write.data)) problem(`${path}：set 的 data 应为对象`);
    else if (op === 'update' && !isPlainObject(write.patch)) problem(`${path}：update 的 patch 应为对象`);
    else {
      const blank = blankOf?.(path), current = (next.has(path) ? next.get(path) : before(path)) ?? blank ?? null;
      if (op !== 'set' && current === null) {
        problem(`${path}：没有这个文档，${op === 'delete' ? '删不了' : '改不了'}`);
        continue;
      }
      const whole = op === 'set' ? structuredClone(write.data) : op === 'update' ? mergePatch(current, structuredClone(write.patch)) : null;
      const after = blank !== undefined && equal(whole, blank) ? null : whole;
      if (isLocked && before(path) !== null && isLocked(path, before(path))) {
        if (!unchanged(path, before(path), after)) skipped.add(path);
        continue;
      }
      next.set(path, after);
    }
  }
  const changed = new Map();
  for (const [path, data] of next) if (!unchanged(path, before(path), data)) changed.set(path, data === null ? null : structuredClone(data));
  return { changed, skippedLocked: [...skipped].sort(), problems };
}

// 从 from 到 to 的合并补丁；补丁表达不了的（值为 null、套回去对不上）回答 undefined。
function patchBetween(from, to) {
  const patch = {};
  for (const key of Object.keys(from)) if (!Object.prototype.hasOwnProperty.call(to, key)) patch[key] = null;
  for (const [key, value] of Object.entries(to)) {
    const old = from[key];
    if (Object.prototype.hasOwnProperty.call(from, key) && equal(old, value)) continue;
    patch[key] = isPlainObject(old) && isPlainObject(value) ? patchBetween(old, value) : value;
    if (patch[key] === undefined) return undefined;
  }
  return equal(mergePatch(from, patch), to) ? patch : undefined;
}

/**
 * 从文档 `from` 变到 `to`（都是路径 → 文档，Map 或普通对象）要写的改动：套回 `from` 正好等于 `to`。
 * 能用合并补丁表达的用 update，表达不了的整份 set。按路径排序。
 */
export function diffWrites(from, to) {
  const before = new Map(entriesOf(from));
  const after = new Map(entriesOf(to));
  const writes = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const old = before.get(path) ?? null;
    const now = after.get(path) ?? null;
    if (equal(old, now)) continue;
    if (now === null) writes.push({ op: 'delete', path });
    else {
      const patch = isPlainObject(old) && isPlainObject(now) ? patchBetween(old, now) : undefined;
      writes.push(patch === undefined ? { op: 'set', path, data: structuredClone(now) } : { op: 'update', path, patch: structuredClone(patch) });
    }
  }
  return writes;
}
