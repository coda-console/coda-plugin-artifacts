// 一件离它底下那样东西还有多远：直着往下落，先碰到谁。只在后台进程里算：要照三角形比，外框答不准（棋盘带边框，格子比边低）。
// 它的下表面和别的件的上表面各铺在一张格子上（格子正好盖住它），一格一格比，最小的那个差就是能落多少。

/** 格子一边几格。 */
const CELLS = 160;
/** 比它那一格的底面高出身高的这么多成，就是它旁边、头上的东西，不是底下的。矮的嵌进来一点照样算：本来就拼在一起。 */
const SUNK = 0.1;

/** 一片网格（世界坐标）占的框。 */
function boxOf({ position, prim: { indices } }) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const v of indices) {
    for (let k = 0; k < 3; k += 1) {
      const at = position[v * 3 + k];
      if (at < box[k]) box[k] = at;
      if (at > box[k + 3]) box[k + 3] = at;
    }
  }
  return box;
}

/**
 * 每片网格各归哪一件、占哪儿，先排好，问几件都用它。`items`：scene.mjs 的 itemsOf；`partOf(节点号)` → 哪一件。
 */
export function laidOut(items, partOf) {
  return items.map((item) => ({ item, part: partOf(item.node), box: boxOf(item) }));
}

/**
 * 一件（`mine`：它和它底下几件的编号）直着往下还能落多少 → { gap, on }；它自己没有面的回 null。
 * `gap`：模型坐标，正的是悬着，负的是嵌进去了；`on`：先碰到哪一件，底下什么都没有的是 null，这时量到别的件里最低的那一处（当它是地）。
 * 没得比的回 null：整个模型就这一件，或底下什么都没有、它自己又是最低的。`spent()`：过了时限就抛，隔一阵问一次。
 */
export function underOf(laid, mine, spent = () => {}) {
  const own = laid.filter(({ part }) => mine.has(part)), rest = laid.filter(({ part }) => !mine.has(part));
  if (own.length === 0 || rest.length === 0) return null;
  const box = own.reduce((sum, one) => sum.map((v, k) => (k < 3 ? Math.min(v, one.box[k]) : Math.max(v, one.box[k]))), own[0].box);
  const [left, low, back, right, high, front] = box;
  const wide = (right - left) / CELLS || 1e-9, deep = (front - back) / CELLS || 1e-9;
  const below = new Float64Array(CELLS * CELLS).fill(Infinity), top = new Float64Array(CELLS * CELLS).fill(-Infinity), whose = new Array(CELLS * CELLS).fill(null);

  /** 一片网格的三角形盖住哪几格，各在多高。 */
  function cover({ position: p, prim: { indices } }, put) {
    for (let n = 0; n + 2 < indices.length; n += 3) {
      if (n % 60_000 === 0) spent();
      const a = indices[n] * 3, b = indices[n + 1] * 3, c = indices[n + 2] * 3;
      const ax = p[a], bx = p[b], cx = p[c], az = p[a + 2], bz = p[b + 2], cz = p[c + 2];
      const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - left) / wide - 0.5)), x1 = Math.min(CELLS - 1, Math.floor((Math.max(ax, bx, cx) - left) / wide - 0.5));
      if (x0 > x1) continue;
      const z0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - back) / deep - 0.5)), z1 = Math.min(CELLS - 1, Math.floor((Math.max(az, bz, cz) - back) / deep - 0.5));
      if (z0 > z1) continue;
      const flat = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (!flat) continue; // 竖着的面，从上往下看是一条线
      for (let i = x0; i <= x1; i += 1) {
        for (let j = z0; j <= z1; j += 1) {
          const x = left + (i + 0.5) * wide, z = back + (j + 0.5) * deep;
          const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / flat, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / flat;
          if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) put(i * CELLS + j, u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1]);
        }
      }
    }
  }
  for (const { item } of own) {
    cover(item, (cell, y) => {
      if (y < below[cell]) below[cell] = y;
    });
  }
  const sunk = (high - low) * SUNK;
  for (const { item, part, box: at } of rest) {
    if (at[3] < left || at[0] > right || at[5] < back || at[2] > front || at[1] > high) continue;
    cover(item, (cell, y) => {
      if (y <= below[cell] + sunk && y > top[cell]) {
        top[cell] = y;
        whose[cell] = part;
      }
    });
  }
  let gap = Infinity, on = null;
  for (let cell = 0; cell < top.length; cell += 1) {
    const d = below[cell] - top[cell];
    if (below[cell] < Infinity && d < gap) [gap, on] = [d, whose[cell]];
  }
  if (gap < Infinity) return { gap, on };
  const ground = low - Math.min(...rest.map(({ box: at }) => at[1]));
  return ground >= 0 ? { gap: ground, on: null } : null;
}
