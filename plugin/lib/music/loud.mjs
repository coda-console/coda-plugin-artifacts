// 助手的耳朵：每条轨、合起来，每十分之一秒多响，哪里顶了格，哪里叠超了。照页面放的那张谱，把转好的录音逐个样本过一遍；不是原软件导出的那个声音。
// 整首算一次，数放进这份文件的 made/：剪、挪、调音量以后重算，撤回原样又用得上旧的。只在助手读一段时间时才算，页面摆哪些词只问波形（useful.mjs）。
import { open, readFile, writeFile } from 'node:fs/promises';
import { madeKey } from '../matter.mjs';
import { project } from '../timeline/plan.mjs';
import { index } from './documents.mjs';
import { editsIn } from './say.mjs';
import { levelsOf, rateOf, sheetOf } from './sheet.mjs';
import { keepBusy, soundOf } from './sound.mjs';
import { cellAt, cellsIn, CELLS, FLOOR, quietOf, topsOf } from './useful.mjs';

/** 算法变了就加一：算过的都不算了。 */
const BY = 2;
const FULL = 32_767;
/** 连着这么多个样本都在顶上才算顶格：正好碰到一下的不算。 */
const STUCK = 3;
/** 同时开着几份录音。 */
const OPEN = 16;
/** 列得出的几段最多给这么多，别的只说还有几段。 */
const LISTED = 20;

/** 收几段。来的先后不一定照起点：收的时候只和刚收的那一段并（一段顶格是一个样本一个样本长起来的），取的时候排好再并一遍。隔不到一格的算挨着。 */
function marks(rate) {
  const got = [], near = rate / CELLS, close = (a, b) => b[0] - a[1] < near && a[0] - b[1] < near;
  const put = (list, [start, end]) => {
    const last = list.at(-1);
    if (last && close(last, [start, end])) [last[0], last[1]] = [Math.min(last[0], start), Math.max(last[1], end)];
    else list.push([start, end]);
    return list;
  };
  return { add: (start, end) => put(got, [start, end]), take: () => got.toSorted((a, b) => a[0] - b[0]).reduce(put, []) };
}

/** 转好的录音按段读：一次最多开着 OPEN 份。 */
function shelves(sounds, store) {
  const held = new Map();
  return {
    async read(media, from, frames) {
      const { key, from: head, channels, frames: all } = sounds.get(media);
      const count = Math.min(from + frames, all) - from;
      if (count <= 0) return { channels, data: new Int16Array(0) };
      let file = held.get(media);
      if (file) held.delete(media);
      else if (held.size >= OPEN) {
        const [[old, one]] = held;
        held.delete(old);
        await one.close();
      }
      held.set(media, file ??= await open(store.path(key)));
      const data = new Int16Array(count * channels);
      const { bytesRead } = await file.read(data, 0, data.byteLength, head + from * channels * 2);
      return { channels, data: data.subarray(0, bytesRead >> 1) };
    },
    close: () => Promise.all([...held.values()].map((file) => file.close())),
  };
}

/** 一格一格记着的：平方和、几个样本；没声的格子都是 0。 */
const tally = (cells, rate) => ({ sum: new Float64Array(cells), count: new Float64Array(cells), clipped: marks(rate), over: marks(rate) });

/** 一秒一秒地过：`left`、`right` 是叠好、乘好音量的，`heard` 是哪几帧有录音。 */
function put(into, { left, right, heard }, start, size, rate) {
  for (let n = Math.round((start * CELLS) / rate); cellAt(n, rate) < start + size; n += 1) {
    let [sum, count, top] = [0, 0, 0];
    for (let i = cellAt(n, rate) - start, end = Math.min(size, cellAt(n + 1, rate) - start), from = -1; i <= end; i += 1) {
      const l = i < end ? Math.abs(left[i]) : 0, r = i < end ? Math.abs(right[i]) : 0, high = l > r ? l : r;
      if (high > FULL + 1e-6) from = from < 0 ? i : from;
      else if (from >= 0) {
        into.over.add(start + from, start + i);
        from = -1;
      }
      if (i === end || heard[i] === 0) continue;
      sum += l * l + r * r;
      count += 2;
      if (high > top) top = high;
    }
    if (top >= FLOOR * FULL) [into.sum[n], into.count[n]] = [sum, count];
  }
}

/** 一条轨上的一行：顺着往后取，和认顶格的那几个样本连到哪。 */
function follower({ pieces }, files, clipped) {
  let at = 0, runs = [];
  return async function add(start, size, { left, right, heard }, level) {
    let any = false;
    for (; at < pieces.length && pieces[at].start < start + size; at += 1) {
      const { start: first, end, media, from } = pieces[at], a = Math.max(first, start), b = Math.min(end, start + size);
      // 剪口在录音开头以前的那几帧没有声音。
      const skip = Math.max(0, -(from + a - first)), { channels, data } = await files.read(media, from + a - first + skip, b - a - skip);
      if (a === first) runs = Array(channels).fill(0);
      any ||= data.length > 0;
      for (let i = 0, frame = a + skip, to = frame - start; i < data.length; i += channels, frame += 1, to += 1) {
        const l = Math.max(-FULL, data[i]), r = channels === 1 ? l : Math.max(-FULL, data[i + 1]);
        left[to] += l * level;
        right[to] += r * level;
        heard[to] = 1;
        for (let c = 0; c < channels; c += 1) {
          const x = data[i + c];
          if (x >= FULL || x <= -FULL) {
            if ((runs[c] += 1) >= STUCK) clipped.add(frame + 1 - runs[c], frame + 1);
          } else runs[c] = 0;
        }
      }
      if (end > start + size) break; // 这一片下一秒接着放
    }
    return any;
  };
}

/** 整首过一遍。一次一秒，中间让出去：别的事插得进来。 */
async function scan({ rate, length, lanes }, levels, files, signal) {
  const cells = cellsIn(length, rate), room = () => ({ left: new Float64Array(rate), right: new Float64Array(rate), heard: new Uint8Array(rate) });
  const clear = ({ left, right, heard }) => [left, right, heard].forEach((one) => one.fill(0));
  const tracks = new Map([...levels].filter(([track, level]) => level > 0 && lanes.some((one) => one.track === track)).map(([track, level]) => {
    const into = tally(cells, rate);
    return [track, { into, level, rows: lanes.filter((one) => one.track === track).map((row) => follower(row, files, into.clipped)) }];
  }));
  const mix = tally(cells, rate), [one, all] = [room(), room()];
  for (let start = 0; start < length; start += rate) {
    signal?.throwIfAborted();
    const size = Math.min(rate, length - start);
    clear(all);
    for (const { into, level, rows } of tracks.values()) {
      clear(one);
      let any = false;
      for (const row of rows) any = await row(start, size, one, level) || any;
      if (!any) continue;
      put(into, one, start, size, rate);
      for (let i = 0; i < size; i += 1) {
        all.left[i] += one.left[i];
        all.right[i] += one.right[i];
        all.heard[i] |= one.heard[i];
      }
    }
    put(mix, all, start, size, rate);
  }
  for (const { into } of tracks.values()) for (const [start, end] of into.clipped.take()) mix.clipped.add(start, end);
  return { tracks: [...tracks].map(([track, { into }]) => [track, into]), mix };
}

const packed = ({ sum, count, clipped, over }) => ({ sum: Buffer.from(sum.buffer).toString('base64'), count: Buffer.from(count.buffer).toString('base64'), clipped: clipped.take(), over: over.take() });
const numbers = (text) => new Float64Array(new Uint8Array(Buffer.from(text, 'base64')).buffer);
const opened = ({ sum, count, clipped, over }) => ({ sum: numbers(sum), count: numbers(count), clipped, over });

/**
 * 这份音乐现在每一处多响。`hand`、`options` 同 sound.mjs 的 soundOf。回：
 * { sheet（lacks 里连着取不到的录音）, tracks: Map(轨 → 数), mix: 数 }，一份「数」是 { sum, count, clipped, over, quiet }：前两样一格一个，后三样是现在的第几帧到第几帧。
 * 静音着的、一段放得出的录音都没有的轨不在 tracks 里。
 */
export async function loudOf(documents, hand, options = {}) {
  const t = index(documents), plan = project(t, editsIn(documents)), levels = levelsOf(documents), media = documents.get('timeline').media ?? {}, { store, signal } = hand;
  const release = keepBusy(store);
  try {
    const rate = rateOf(media), sounds = new Map(), wrong = new Map();
    const clips = new Map(t.clips.map((clip) => [clip.key, clip]));
    // 用得着的才转，一段一段来：afconvert 一份就占满一个核。
    for (const { track, pieces } of sheetOf(t, plan, rate).lanes) {
      if (!levels.get(track)) continue;
      for (const { media: key } of pieces) {
        if (sounds.has(key) || wrong.has(key)) continue;
        const got = await soundOf(documents, key, hand, options);
        if (got.problem) wrong.set(key, got.say);
        else sounds.set(key, got);
      }
    }
    // 没读到的录音，认的时候就说过为什么，和页面说的是同一句。
    const sheet = sheetOf(t, plan, rate, ({ key, media: of }) => (wrong.has(of) ? (of.startsWith('unread:') && clips.get(key).lacks?.at(-1)) || wrong.get(of) : null));
    const key = madeKey({ how: 'loud', from: [JSON.stringify([rate, sheet.length, sheet.lanes, sheet.lacks, [...levels]])], by: BY });
    if (!(await store.has(key))) {
      const files = shelves(sounds, store), tops = new Map();
      try {
        for (const [one, { peaks }] of sounds) {
          const bytes = await readFile(store.path(peaks));
          tops.set(one, topsOf(new Int16Array(new Uint8Array(bytes).buffer)));
        }
        const { tracks, mix } = await scan(sheet, levels, files, signal), quiet = quietOf(sheet, levels, (one) => tops.get(one));
        const made = { tracks: tracks.map(([track, into]) => [track, { ...packed(into), quiet: quiet.tracks.get(track) }]), mix: { ...packed(mix), quiet: quiet.all } };
        await store.take([key], ([path]) => writeFile(path, JSON.stringify(made)));
      } finally {
        await files.close();
      }
    }
    const { tracks, mix } = JSON.parse(await readFile(store.path(key), 'utf8'));
    return { sheet, tracks: new Map(tracks.map(([track, one]) => [track, { ...opened(one), quiet: one.quiet }])), mix: { ...opened(mix), quiet: mix.quiet } };
  } finally {
    release();
  }
}

/** 有声的那几格的均方根，dBFS，一位小数；切在格子中间的照占多少算。全没声是 null。 */
function meanIn({ sum, count }, [start, end], rate) {
  let [all, n] = [0, 0];
  for (let i = Math.floor((start * CELLS) / rate); i < sum.length && cellAt(i, rate) < end; i += 1) {
    const [a, b] = [cellAt(i, rate), cellAt(i + 1, rate)], part = Math.max(0, Math.min(b, end) - Math.max(a, start)) / (b - a);
    all += sum[i] * part;
    n += count[i] * part;
  }
  return n === 0 ? null : Math.round(10 * Math.log10(all / n / FULL ** 2) * 10) / 10 + 0;
}

/**
 * 一段时间里的数，说给助手的样子。`one`：loudOf 给的一份；`span`：现在的哪一段；`alone`：单条录音，没有「叠超了」这回事。
 * 段的两头和 `now` 同一个单位，两位小数，能直接拼进地址：顶格的往外取，没声的往里取。
 */
export function loudIn(one, sheet, span, { alone = false } = {}) {
  const { rate, frameAt, timeAt } = sheet, [start, end] = span.map(frameAt), out = { mean: meanIn(one, [start, end], rate) };
  const wide = (x, up) => (up ? Math.ceil(x * 100 - 1e-6) : Math.floor(x * 100 + 1e-6)) / 100;
  let more = 0;
  const listed = (list, { least = 0, inward = false } = {}) => {
    const cut = list.flatMap(([a, b]) => {
      const [from, to] = [Math.max(a, start), Math.min(b, end)];
      if (to <= from || to - from < least * rate) return [];
      const two = [Math.max(span[0], wide(timeAt(from), inward)), Math.min(span[1], wide(to >= end ? span[1] : timeAt(to), !inward))];
      return two[0] < two[1] ? [two] : [];
    });
    more += Math.max(0, cut.length - LISTED);
    return cut.slice(0, LISTED);
  };
  out.clipped = listed(one.clipped);
  if (!alone) out.over = listed(one.over);
  out.quiet = listed(one.quiet, { least: 1, inward: true });
  return more > 0 ? { ...out, more } : out;
}
