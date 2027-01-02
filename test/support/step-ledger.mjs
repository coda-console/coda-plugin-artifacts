// 采纳还在不在的笨办法：一步一步记每一项归谁、退没退。两份 adopt-random 走真的页面时用它对，steps-standing 直接喂版本记录时也用它对。
const text = JSON.stringify;

/**
 * 旁边那本流水：每一项归哪一步写的，每次采纳改过的每一项退没退。撤、重做只倒还归那一步的；恢复、撤、重做把一项带回从前某一版，它退没退就照那一版。
 * `docs` 是比内容用的；`real` 是照存着的真编号的同一些文档，在不在照它记（同一段采纳两回，是编号不同的两份）。多半就是一样的，不给。
 * 一次采纳：改过的项全退了就不在，一项没退就在，退了一部分的照内容认（全回到了采纳前才算不在）。
 */
export function stepLedger({ itemsOf, putItem }, version, docs, real = docs) {
  const keysIn = (a, b) => Object.keys({ ...a, ...b }).flatMap((path) => {
    const [x, y] = [a, b].map((all) => itemsOf(path, all[path]));
    return [...new Set([...x.keys(), ...y.keys()])].filter((item) => text(x.get(item)) !== text(y.get(item))).map((item) => ({ key: `${path} ${item}`, path, item, was: x.get(item), now: y.get(item) }));
  });
  const at = (all, { path, item }) => text(itemsOf(path, all[path]).get(item));
  const adoptions = [], owner = new Map(), versions = [{ version, docs, real, gone: [] }];
  let [now, gone, done, undone, count] = [docs, [], [], [], 0];
  const keep = (v, after, stored) => {
    now = after;
    versions.push({ version: v, docs: after, real: stored, gone: structuredClone(gone) });
  };
  /** 带回 `to` 那一版：`hits` 说哪几次采纳的哪几项归这一步管；其中哪一项到了那一版的样子，退没退就照那一版（那时还没有它，就是退了）。 */
  const back = (to, stored, hits) => adoptions.forEach((one, n) => {
    for (const change of one.items) if (hits(change, n) && at(stored, change) === at(to.real, change)) gone[n].set(change.key, to.gone[n]?.get(change.key) ?? true);
  });
  /** 都退了 false，一项没退 true，退了一部分 undefined。 */
  const all = (n) => { const known = [...gone[n].values()]; return known.every(Boolean) ? false : known.some(Boolean) ? undefined : true; };
  /** 第 n 次连着它停在上面的几次 → 每一项头一次改它之前什么样。 */
  const under = (n) => [...adoptions.keys()].filter((m) => m === n || (m < n && stands(m, adoptions[n].before)));
  const stands = (n, here = now) => all(n) ?? under(n).flatMap((m) => adoptions[m].changes).filter((change, k, list) => list.findIndex(({ key }) => key === change.key) === k).some((change) => at(here, change) !== text(change.was));
  return {
    get now() { return now; }, versions, all, count: () => adoptions.length,
    /** 最近一次采纳；它之前的那一版。 */
    latest: () => adoptions.at(-1), before: () => adoptions.at(-1).ref,
    /** 还在的里头最晚的那一次，和它停在上面的几次。 */
    last() {
      const n = [...adoptions.keys()].findLast((one) => stands(one));
      return n === undefined ? { adopt: null, on: [] } : { adopt: adoptions[n].adopt, on: under(n).map((m) => adoptions[m]) };
    },
    tip: (act) => (act === 'undo' ? done : undone).at(-1),
    /** 手上新的一步（`ours` 不是的是别的会话的，进不了这条栈）。`to`：是恢复的话，恢复到了哪一版。 */
    write(v, after, { adopt, to, ours = true, real: stored = after } = {}) {
      const id = (count += 1), before = now, changes = keysIn(before, after).map((change) => ({ ...change, from: owner.get(change.key), to: id })), step = { id, adopt, changes, ref: versions.at(-1) };
      for (const { key } of changes) owner.set(key, id);
      const was = versions.at(-1).real;
      if (to) back(to, stored, ({ path }) => text(was[path]) !== text(stored[path])); // 它放回去的那几份
      if (adopt) {
        const items = keysIn(was, stored);
        adoptions.push({ adopt, before, after, changes, items, ref: step.ref });
        gone.push(new Map(items.map(({ key }) => [key, false])));
      }
      if (ours) [done, undone] = [[...done, step], []];
      keep(v, after, stored);
    },
    /** 撤、重做最上面那一步，文档该是什么样：{ step, landed, want }。 */
    turned(act) {
      const step = this.tip(act), landed = step.changes.filter((change) => owner.get(change.key) === change.to && at(now, change) === text(change.now)), want = structuredClone(now);
      for (const { path, item, was } of landed) want[path] = putItem(path, want[path], item, was);
      return { step, landed, want };
    },
    turn(act, v, after, { step, landed }, stored = after) {
      const [from, to] = act === 'undo' ? [done, undone] : [undone, done], id = (count += 1), ref = versions.at(-1);
      from.pop();
      if (landed.length === 0) return;
      for (const { key, from: whose } of landed) owner.set(key, whose);
      const had = versions[versions.indexOf(step.ref) + 1]; // 那一步做完时
      back(step.ref, stored, ({ key }, n) => had.gone[n] && had.gone[n].get(key) !== (step.ref.gone[n]?.get(key) ?? true)); // 那一步翻过的
      to.push({ id, adopt: step.adopt, changes: landed.map(({ was, now: is, from: whose, to: mine, ...more }) => ({ ...more, was: is, now: was, from: mine, to: whose })), ref });
      keep(v, after, stored);
    },
    /** 重新载入的一页另起一栈：从前的几步撤不着。 */
    anew() { [done, undone] = [[], []]; },
  };
}
