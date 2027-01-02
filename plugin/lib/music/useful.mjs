// 哪里没声：只看波形（sound.mjs 的 PEAKS）和谱（sheet.mjs）。页面问哪几个词摆出来、助手读到的 `quiet`，都从这里来，两边说得才一样。不引 node:。

/** 一格多长：十分之一秒。平均多响（loud.mjs）也照这个格子分。 */
export const CELLS = 10;
/** 波形一秒几个数（sound.mjs 的 PEAKS，测试核对）。 */
const TOPS = 100;
/** 比满幅低 50 分贝以下的当没声。 */
export const FLOOR = 10 ** (-50 / 20);
/** 第 `n` 格从第几帧起。 */
export const cellAt = (n, rate) => Math.ceil((n * rate) / CELLS);
/** `length` 帧一共几格。 */
export const cellsIn = (length, rate) => Math.ceil((length * CELLS) / rate);

/** 波形（一对一对的 [最低, 最高]，16 位）→ 每 10 毫秒最响多少，0 到 1。 */
export function topsOf(pairs) {
  const out = new Float32Array(pairs.length >> 1);
  for (let n = 0; n < out.length; n += 1) out[n] = Math.min(1, Math.max(-pairs[n * 2], pairs[n * 2 + 1]) / 32_767);
  return out;
}

/** 一片谱里第 from 到 to 帧最响多少。录音比这一片短的那一截没有声音。 */
function topIn(tops, rate, from, to) {
  let top = 0;
  for (let n = Math.max(0, Math.floor((from * TOPS) / rate)), end = Math.min(tops.length, Math.ceil((to * TOPS) / rate)); n < end; n += 1) if (tops[n] > top) top = tops[n];
  return top;
}

/** 低于 FLOOR 的格子连着够 `least` 秒的几段，[第几帧, 第几帧]。 */
function runs(cells, { rate, length }, least) {
  const out = [];
  for (let n = 0, from = -1; n <= cells.length; n += 1) {
    const still = n < cells.length && cells[n] < FLOOR;
    if (still && from < 0) from = n;
    if (still || from < 0) continue;
    const span = [cellAt(from, rate), Math.min(length, cellAt(n, rate))];
    if (span[1] - span[0] >= least * rate) out.push(span);
    from = -1;
  }
  return out;
}

/**
 * `sheet`：sheetOf 给的谱；`levels`：levelsOf 给的每条轨多响；`topsFor(录音)`：那一段的 {@link topsOf}，还没取到是 null。`least`：连着几秒才算。
 * 回 { tracks: Map(轨 → 没声的几段), all: 全部轨都没声的几段 }，都是现在的第几帧；有一段录音的波形还没到就是 null：说不准的时候不说有空白。
 * 放不出来的（音符、拉伸过的、录音丢了的）当有声，不据它说那里空着；静音的轨当没声。几条轨叠起来照各自最响的相加，只会少认，不会认错。
 */
export function quietOf(sheet, levels, topsFor, { least = 1 } = {}) {
  const { rate, length, lanes, lacks, frameAt } = sheet, count = cellsIn(length, rate);
  const tracks = new Map([...levels.keys()].map((track) => [track, new Float32Array(count)]));
  for (const { track, pieces } of lanes) {
    const level = levels.get(track) ?? 0, sum = tracks.get(track), row = new Float32Array(count);
    if (level === 0) continue;
    for (const { start, end, media, from } of pieces) {
      const tops = topsFor(media);
      if (!tops) return null;
      for (let n = Math.floor((start * CELLS) / rate); n < count && cellAt(n, rate) < end; n += 1) {
        const [a, b] = [Math.max(start, cellAt(n, rate)), Math.min(end, cellAt(n + 1, rate))];
        if (a < b) row[n] = Math.max(row[n], topIn(tops, rate, from + a - start, from + b - start));
      }
    }
    for (let n = 0; n < count; n += 1) sum[n] += row[n] * level;
  }
  for (const { track, span } of lacks) {
    if (!levels.get(track)) continue;
    tracks.get(track).fill(Infinity, Math.floor((frameAt(span[0]) * CELLS) / rate), Math.ceil((frameAt(span[1]) * CELLS) / rate));
  }
  const all = new Float32Array(count);
  for (const cells of tracks.values()) for (let n = 0; n < count; n += 1) all[n] += cells[n];
  return { tracks: new Map([...tracks].map(([track, cells]) => [track, runs(cells, sheet, least)])), all: runs(all, sheet, least) };
}
