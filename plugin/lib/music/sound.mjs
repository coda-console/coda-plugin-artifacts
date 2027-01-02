// 一段录音 → 页面放得了的样子：16 位 PCM 的 WAV（整份工程一个采样率），和波形。放进这份文件的 made/，随时能清、能重做。
// 采样率对得上的 WAV 直接用（位数不是 16 的在这里换）；别的交给 afconvert。没有它的机器只放得了采样率对得上的 WAV。
// 回 { key, size, from, rate, channels, frames, peaks }，或 { problem: 'missing' | 'changed' | 'undecodable', say }。
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { BufferError } from '../errors.mjs';
import { madeKey, sourceOf } from '../matter.mjs';
import { AFCONVERT, convert, MEDIA_LIMITS, open, SAY, sniff, unfinished, wavInfo } from './media.mjs';
import { rateOf } from './sheet.mjs';

/** 做法变了就加一：原来做好的都不算了。 */
const BY = 1;
/** 波形一秒多少对：10 毫秒一对 [最低, 最高]，各 16 位，小端。几个声道合着算。 */
export const PEAKS = 100;

const problem = (say, kind = 'undecodable') => ({ problem: kind, say });

/** 一个样本换成 16 位的整数。 */
function reader({ bits, float }) {
  const whole = (x) => Math.max(-32_768, Math.min(32_767, Math.round(x)));
  if (float) return bits === 64 ? (bytes, at) => whole(bytes.readDoubleLE(at) * 32_768) : (bytes, at) => whole(bytes.readFloatLE(at) * 32_768);
  if (bits === 8) return (bytes, at) => (bytes[at] - 128) * 256;
  if (bits === 24) return (bytes, at) => whole(bytes.readIntLE(at, 3) / 256);
  if (bits === 32) return (bytes, at) => whole(bytes.readInt32LE(at) / 65_536);
  return (bytes, at) => bytes.readInt16LE(at);
}

function head({ rate, channels, bytes }) {
  const out = Buffer.alloc(44);
  out.write('RIFF', 0, 'latin1');
  out.writeUInt32LE(36 + bytes, 4);
  out.write('WAVEfmt ', 8, 'latin1');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * channels * 2, 28);
  out.writeUInt16LE(channels * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 'latin1');
  out.writeUInt32LE(bytes, 40);
  return out;
}

/** 流着过一遍：写成 16 位的 WAV，顺手数出波形。 */
async function through(path, info, { wav, peaks, signal }) {
  const { from, frames, channels, bits, rate } = info, align = (channels * bits) / 8, read = reader(info);
  const shape = Buffer.alloc(Math.ceil((frames * PEAKS) / rate) * 4), out = createWriteStream(wav);
  const done = finished(out, { signal });
  done.catch(() => {}); // 在下面等它；中途坏了先不算没人管
  out.write(head({ rate, channels, bytes: frames * channels * 2 }));
  let [n, left, low, high, slot, edge] = [0, Buffer.alloc(0), 32_767, -32_768, 0, Math.ceil(rate / PEAKS)];
  const put = () => {
    shape.writeInt16LE(low, slot * 4);
    shape.writeInt16LE(high, slot * 4 + 2);
    slot += 1;
    edge = Math.ceil(((slot + 1) * rate) / PEAKS);
    [low, high] = [32_767, -32_768];
  };
  for await (const chunk of createReadStream(path, { start: from, end: from + frames * align - 1, highWaterMark: 1 << 18, signal })) {
    const bytes = left.length > 0 ? Buffer.concat([left, chunk]) : chunk, count = Math.floor(bytes.length / align), to = Buffer.allocUnsafe(count * channels * 2);
    for (let i = 0; i < count; i += 1, n += 1) {
      if (n === edge) put();
      for (let c = 0; c < channels; c += 1) {
        const x = read(bytes, i * align + (c * bits) / 8);
        to.writeInt16LE(x, (i * channels + c) * 2);
        if (x < low) low = x;
        if (x > high) high = x;
      }
    }
    left = bytes.subarray(count * align);
    if (!out.write(to)) await Promise.race([once(out, 'drain', { signal }), done]);
  }
  if (n > 0) put();
  out.end();
  await done;
  await writeFile(peaks, shape);
}

const busy = new Map(); // 哪一格正在做几段
/** 这一格有没有在做的：清 made/ 之前问（格式的 `busy`）。 */
export const soundBusy = (store) => busy.has(store.dir);
/** 这一格正用着，先别清；回一个放开的。 */
export function keepBusy({ dir }) {
  busy.set(dir, (busy.get(dir) ?? 0) + 1);
  return () => {
    const rest = busy.get(dir) - 1;
    if (rest > 0) busy.set(dir, rest);
    else busy.delete(dir);
  };
}

/** 做好的那一份的回答；没有、头不对的回 null。 */
async function held(store, key, peaks) {
  if (!(await store.has(key)) || !(await store.has(peaks))) return null;
  const path = store.path(key), { size } = await stat(path), info = wavInfo(sourceOf(path, key, size));
  if (info.problem || info.other) return null;
  return { key, size, from: info.from, rate: info.rate, channels: info.channels, frames: info.frames, peaks };
}

/**
 * `documents`：这份音乐的文档；`media`：哪一段录音（timeline.media 的键）。
 * `hand`：格式的 made 拿到的那一套（lib/hands.mjs）：`from`、`store`、`signal`、`beside`（工程旁边的录音凭它找，没给就一段都不读）。
 */
export async function soundOf(documents, media, hand, { afconvert = AFCONVERT, tmp = tmpdir(), limits = MEDIA_LIMITS } = {}) {
  const timeline = documents.get('timeline'), entry = typeof media === 'string' && Object.hasOwn(timeline?.media ?? {}, media) ? timeline.media[media] : null;
  if (typeof media !== 'string') throw new BufferError('invalid', 'media 应为录音的编号');
  if (!entry || entry.in === 'unread') return problem(SAY.lost, 'missing');
  const rate = rateOf(timeline.media), { store, signal } = hand;
  const key = madeKey({ how: 'sound', from: [media, rate], by: BY }), peaks = madeKey({ how: 'peaks', from: [media, rate], by: BY });
  const ready = await held(store, key, peaks);
  if (ready) return ready;
  const release = keepBusy(store);
  let room;
  try {
    room = await mkdtemp(join(tmp, 'music-'));
    const wrong = await hand.from(timeline.src, async (pathOf) => {
      const path = await pathOf(timeline.src);
      const one = await open({ source: sourceOf(path, timeline.src, (await stat(path)).size), media: entry, beside: hand.beside, into: room }, media);
      if (one.problem) return one;
      const kind = sniff(one), short = unfinished(one);
      if (short) return problem(short);
      let [from, info] = [one.path, kind === 'wav' ? wavInfo(one) : null];
      if (!info || info.other || info.rate !== rate) {
        // afconvert 看扩展名认格式，手上这份的名字不一定带。
        const input = join(room, `in.${kind}`);
        from = join(room, 'out.wav');
        await rm(input, { force: true });
        await symlink(resolve(one.path), input);
        const failed = await convert(input, from, { afconvert, signal, limits, rate });
        if (failed) return failed.say === SAY.noTool && kind === 'wav' ? problem(info.other ? SAY.noToolWav : SAY.noToolRate) : failed;
        info = wavInfo(sourceOf(from, '', (await stat(from)).size));
        if (info.problem || info.other) return problem(SAY.undecodable);
      }
      if (info.frames === 0) return problem(SAY.silent);
      if (info.frames * info.channels * 2 > limits.wav) return problem(SAY.long);
      await store.take([key, peaks], ([wav, shape]) => through(from, info, { wav, peaks: shape, signal }));
      return null;
    });
    return wrong ?? await held(store, key, peaks) ?? problem(SAY.undecodable);
  } finally {
    if (room) await rm(room, { recursive: true, force: true });
    release();
  }
}
