// 录音：认是什么、数有多长、转成 WAV、打开工程里指着的一段。
// 时长只认转好那份 WAV 的帧数（本来就是能直接数的 WAV，数它自己的）。
// 打不开的回 { problem: 'missing' | 'changed' | 'undecodable', say }。

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, openSync, readSync, statSync } from 'node:fs';
import { mkdtemp, realpath, rename, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { chunksOf, entriesOf, PackError } from './pack.mjs';

export const AFCONVERT = '/usr/bin/afconvert';

export const MEDIA_LIMITS = Object.freeze({
  bytes: 500 * 1024 * 1024, // 一份录音
  wav: 2 * 1024 * 1024 * 1024, // 转出来的
  time: 180_000, // 转一份最多多少毫秒
});

export const SAY = Object.freeze({
  noTool: '这台机器上没有 afconvert（macOS 自带的转码工具），打不开 .mp3、.m4a；.wav 能打开',
  noToolWav: '这台机器上没有 afconvert（macOS 自带的转码工具），这种写法的 .wav 打不开',
  noToolRate: '这台机器上没有 afconvert（macOS 自带的转码工具），这条录音的采样率和别的不一样，放不了',
  undecodable: '解不开这条录音（可能坏了，或没写完）',
  truncated: '录音没写完（文件比它自己写的短）',
  silent: '录音里没有声音',
  long: '录音太长',
  lost: '录音不见了',
  broken: '录音坏了',
  outside: '录音在工作目录外面，没有读',
  big: '录音超过 500 MB',
  unknown: '认不出是什么录音',
});

const problem = (say, kind = 'undecodable') => ({ problem: kind, say });

/** `source.read` 可能给得比要的少。 */
const at = (source, from, length) => {
  const bytes = source.read(from, Math.max(0, Math.min(length, source.size - from)));
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
};

/** 看开头认是哪一种：'wav' | 'mp3' | 'm4a' | null。 */
export function sniff(source) {
  const head = at(source, 0, 12);
  const word = (from) => head.toString('latin1', from, from + 4);
  if (head.length >= 12 && (word(0) === 'RIFF' || word(0) === 'RF64') && word(8) === 'WAVE') return 'wav';
  if (head.length >= 12 && word(4) === 'ftyp') return 'm4a';
  if (head.length >= 10 && head.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (head.length >= 4 && frameOf(head, 0)) return 'mp3';
  return null;
}

/**
 * WAV 的头：{ rate, channels, bits, float, from, bytes, frames }。`bytes` 按文件里真有的数。
 * 能直接数帧的只有不压的 PCM；别的回 { other: true }，交给 afconvert。
 */
export function wavInfo(source) {
  const head = at(source, 0, 12);
  if (head.length < 12 || head.toString('latin1', 8, 12) !== 'WAVE') return problem('不是 .wav 文件');
  if (head.toString('latin1', 0, 4) !== 'RIFF') return { other: true };
  let format = null;
  for (let from = 12, n = 0; from + 8 <= source.size && n < 1000; n += 1) {
    const chunk = at(source, from, 8);
    // 手上只有开头一截（包里的条目）时，走到头就不往下认了。
    if (chunk.length < 8) return { other: true };
    const name = chunk.toString('latin1', 0, 4);
    const length = chunk.readUInt32LE(4);
    if (name === 'fmt ') {
      const body = at(source, from + 8, Math.min(length, 40));
      if (body.length < 16) return problem(SAY.truncated);
      let tag = body.readUInt16LE(0);
      if (tag === 0xfffe && body.length >= 26) tag = body.readUInt16LE(24);
      format = { tag, channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), align: body.readUInt16LE(12), bits: body.readUInt16LE(14) };
    } else if (name === 'data') {
      if (format === null) return { other: true };
      const { tag, channels, rate, align, bits } = format;
      if (!((tag === 1 && [8, 16, 24, 32].includes(bits)) || (tag === 3 && [32, 64].includes(bits)))) return { other: true };
      if (!(channels >= 1 && channels <= 64 && rate >= 1000 && rate <= 768_000 && align === (channels * bits) / 8)) return problem(SAY.undecodable);
      if (from + 8 + length > source.size) return problem(SAY.truncated);
      // 边录边写的常把长度留成 0。
      if (length === 0 && source.size > from + 8) return problem(SAY.truncated);
      return { rate, channels, bits, float: tag === 3, from: from + 8, bytes: length, frames: Math.floor(length / align) };
    }
    from += 8 + length + (length % 2);
  }
  return problem(SAY.truncated);
}

const BITRATES = [null, [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** from 处是不是一个第三层的帧头。 */
function frameOf(bytes, from) {
  if (from + 4 > bytes.length || bytes[from] !== 0xff || (bytes[from + 1] & 0xe0) !== 0xe0) return null;
  const version = (bytes[from + 1] >> 3) & 3;
  const layer = (bytes[from + 1] >> 1) & 3;
  const bitrate = bytes[from + 2] >> 4;
  const rate = (bytes[from + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || rate === 3) return null;
  return { version, mono: bytes[from + 3] >> 6 === 3, kbps: BITRATES[version === 3 ? 1 : 2][bitrate - 1], rate: RATES[version][rate] };
}

/** mp3 开头那帧里写了总字节数、文件却短了一截的，是没写完。没写总数的看不出来。 */
function mp3Short(source) {
  let from = 0;
  const tag = at(source, 0, 10);
  if (tag.toString('latin1', 0, 3) === 'ID3') from = 10 + ((tag[6] & 127) << 21) + ((tag[7] & 127) << 14) + ((tag[8] & 127) << 7) + (tag[9] & 127) + (tag[5] & 0x10 ? 10 : 0);
  if (from >= source.size) return true;
  const head = at(source, from, 200);
  const frame = frameOf(head, 0);
  if (!frame) return false;
  const side = frame.version === 3 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17;
  const word = head.toString('latin1', 4 + side, 8 + side);
  if ((word !== 'Xing' && word !== 'Info') || head.length < 8 + side + 12) return false;
  const flags = head.readUInt32BE(8 + side);
  if (!(flags & 2)) return false;
  const bytes = head.readUInt32BE(12 + side + (flags & 1 ? 4 : 0));
  // 总字节数从这一帧算起；末尾可能另有标签，只会更长。
  return source.size - from < bytes - 4;
}

/** m4a 顶上那层盒子：有一个超出文件的、没有 moov 的，都是没写完。 */
function m4aShort(source) {
  let moov = false;
  let from = 0;
  for (let n = 0; from < source.size && n < 10_000; n += 1) {
    const head = at(source, from, 16);
    if (head.length < 8) return true;
    let length = head.readUInt32BE(0);
    if (length === 1) length = head.length < 16 ? Infinity : Number(head.readBigUInt64BE(8));
    else if (length === 0) length = source.size - from;
    if (!(length >= 8) || from + length > source.size) return true;
    moov ||= head.toString('latin1', 4, 8) === 'moov';
    from += length;
  }
  return !moov;
}

/** 工作区里的一份录音（整份读得着）有没有写完，不解码能看出来的部分。回一句话或 null。 */
export function unfinished(source) {
  const kind = sniff(source);
  if (kind === null) return SAY.unknown;
  if (kind === 'wav') return wavInfo(source).say ?? null;
  return (kind === 'mp3' ? mp3Short(source) : m4aShort(source)) ? SAY.truncated : null;
}

/** 转成 16 位 PCM 的 WAV，声道照原来的；采样率也照原来的，给了 `rate` 就换成它。回 null 是好了，否则是问题。 */
export async function convert(input, output, { afconvert = AFCONVERT, signal, limits = MEDIA_LIMITS, rate } = {}) {
  let big = false;
  const stop = new AbortController();
  const watch = setInterval(() => {
    try {
      if (statSync(output).size > limits.wav) {
        big = true;
        stop.abort();
      }
    } catch {
      // 还没开始写。
    }
  }, 200);
  try {
    return await new Promise((done, fail) => {
      execFile(afconvert, ['-f', 'WAVE', '-d', rate === undefined ? 'LEI16' : `LEI16@${rate}`, ...(rate === undefined ? [] : ['-r', '127']), input, output], { timeout: limits.time, killSignal: 'SIGKILL', signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal }, (error) => {
        if (!error) done(null);
        else if (signal?.aborted) fail(error);
        else if (big) done(problem(SAY.long));
        else if (error.code === 'ENOENT') done(problem(SAY.noTool));
        else done(problem(SAY.undecodable));
      });
    });
  } finally {
    clearInterval(watch);
  }
}

export const fileSource = (path, hash, size) => ({
  path,
  hash,
  size,
  read(from, length) {
    const fd = openSync(path, 'r');
    try {
      const bytes = Buffer.alloc(length);
      return bytes.subarray(0, readSync(fd, bytes, 0, length, from));
    } finally {
      closeSync(fd);
    }
  },
});

/**
 * 一份录音（Source）有多长：{ kind, frames, rate, channels } 或问题。
 * `ext` 是它扩展名；内容不是这一种的不收。要转的转到临时目录里数完就删。
 */
export async function measure(source, ext, { tmp = tmpdir(), afconvert = AFCONVERT, signal, limits = MEDIA_LIMITS } = {}) {
  const kind = sniff(source);
  if (kind === null) return problem(`内容不是 .${ext} 录音`);
  if (kind !== ext) return problem(`扩展名是 .${ext}，内容却是 .${kind}`);
  if (kind === 'wav') {
    const info = wavInfo(source);
    if (info.problem) return info;
    if (!info.other) return info.frames > 0 ? { kind, frames: info.frames, rate: info.rate, channels: info.channels } : problem(SAY.silent);
  } else if (kind === 'mp3' ? mp3Short(source) : m4aShort(source)) return problem(SAY.truncated);

  const room = await mkdtemp(join(tmp, 'music-'));
  try {
    // afconvert 看扩展名认格式，手上这份的名字不一定带。
    const input = join(room, `in.${kind}`);
    await symlink(resolve(source.path), input);
    const output = join(room, 'out.wav');
    const failed = await convert(input, output, { afconvert, signal, limits });
    if (failed) return failed.say === SAY.noTool && kind === 'wav' ? problem(SAY.noToolWav) : failed;
    const { size } = await stat(output);
    if (size > limits.wav) return problem(SAY.long);
    const info = wavInfo(fileSource(output, '', size));
    if (info.problem || info.other) return problem(SAY.undecodable);
    return info.frames > 0 ? { kind, frames: info.frames, rate: info.rate, channels: info.channels } : problem(SAY.silent);
  } finally {
    await rm(room, { recursive: true, force: true });
  }
}

/** 包里的一个条目：流着解，算摘要；给了 `to` 同时写出来。头 64 KB 留着认格式。 */
export async function unpack(source, entry, { to } = {}) {
  const hash = createHash('sha256');
  const head = [];
  let held = 0;
  const through = async function* () {
    for await (const chunk of chunksOf(source, entry)) {
      hash.update(chunk);
      if (held < 65_536) {
        head.push(chunk.subarray(0, 65_536 - held));
        held += Math.min(chunk.length, 65_536 - held);
      }
      yield chunk;
    }
  };
  if (to) await pipeline(Readable.from(through()), createWriteStream(to));
  else for await (const chunk of through()) void chunk;
  return { hash: hash.digest('hex'), head: Buffer.concat(head) };
}

/** 外链照工程目录找；解开链接以后还得在工作区里。没给工作区的一律不读。 */
export async function outside(path, { dir, root }) {
  if (!dir || !root) return { lack: SAY.outside };
  try {
    const real = await realpath(resolve(dir, path));
    const base = await realpath(root);
    if (!real.startsWith(base.endsWith(sep) ? base : base + sep)) return { lack: SAY.outside };
    const info = await stat(real);
    if (!info.isFile()) return { lack: SAY.lost };
    if (info.size > MEDIA_LIMITS.bytes) return { lack: SAY.big };
    return { real, size: info.size };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EACCES', 'EPERM', 'ERR_INVALID_ARG_VALUE'].includes(error.code)) return { lack: SAY.lost };
    throw error;
  }
}

export async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * 打开一段录音。`ref` 是 { source: 工程或录音原件, media: timeline.media 里的那一项, dir, root, into }，
 * `expected` 是它的摘要。回 Source，或 { problem: 'missing' | 'changed' | 'undecodable', say }。
 * 包里的解到 `into`（调的人给的目录）里，名字是摘要；解到一半的不留。
 */
export async function open({ source, media, dir, root, into }, expected) {
  if (media.in === 'self') return source.hash === expected ? source : problem('录音换过了', 'changed');
  // 认的时候就没读到的：键不是摘要，不能拿去拼文件名。
  if (media.in === 'unread') return problem(SAY.lost, 'missing');
  if (media.in === 'outside') {
    const found = await outside(media.path, { dir, root });
    if (found.lack) return problem(found.lack, 'missing');
    if (await hashFile(found.real) !== expected) return problem('录音换过了', 'changed');
    return fileSource(found.real, expected, found.size);
  }
  const to = join(into, expected);
  // 同一段可能同时有两处在要：各解各的，谁后到谁换上。
  const part = `${to}.${randomUUID()}.part`;
  try {
    const entry = entriesOf(source).get(media.path);
    if (!entry) return problem(SAY.lost, 'missing');
    const { hash } = await unpack(source, entry, { to: part });
    if (hash !== expected) {
      await rm(part, { force: true });
      return problem('录音换过了', 'changed');
    }
    await rename(part, to);
    return fileSource(to, hash, entry.size);
  } catch (error) {
    await rm(part, { force: true });
    if (error instanceof PackError) return problem(error.message);
    throw error;
  }
}
