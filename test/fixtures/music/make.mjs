// 造样本：zip、project.xml、WAV。声音全是合成的单音。
// 直接运行（node test/fixtures/music/make.mjs）重造提交进来的 tone.mp3、tone-bare.mp3、tone.m4a：要 lame 和 afconvert。

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

// ---- zip ----

/**
 * 条目：{ name, data, method: 8 | 0, descriptor, zip64, mode（unix 权限位）, flags, packed（压着的那段另给）,
 *   size / crc（目录里故意写错）, localName（本地头里另写一个名字）, localExtra }。
 * `options`：{ zip64: 全部用大文件那套写法, comment, before: 前面垫的字节, order: 目录里的顺序 }。
 */
export function zip(entries, options = {}) {
  const parts = [];
  const central = [];
  let at = 0;
  const push = (bytes) => {
    parts.push(bytes);
    at += bytes.length;
  };
  if (options.before) push(options.before);
  for (const one of entries) {
    const data = Buffer.from(one.data ?? '');
    const method = one.method ?? 8;
    const packed = one.packed ?? (method === 8 ? deflateRawSync(data) : data);
    const name = Buffer.from(one.name, 'utf8');
    const localName = Buffer.from(one.localName ?? one.name, 'utf8');
    const flags = (one.flags ?? 0x800) | (one.descriptor ? 8 : 0);
    const big = one.zip64 ?? options.zip64 ?? false;
    const crc = one.crc ?? crc32(data);
    const size = one.size ?? data.length;
    const header = at;
    const localExtra = one.localExtra ?? Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(big ? 45 : 20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    if (!one.descriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(packed.length, 18);
      local.writeUInt32LE(size >>> 0, 22);
    }
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    push(Buffer.concat([local, localName, localExtra]));
    push(packed);
    if (one.descriptor) {
      const tail = Buffer.alloc(big ? 24 : 16);
      tail.writeUInt32LE(0x08074b50, 0);
      tail.writeUInt32LE(crc, 4);
      if (big) {
        tail.writeBigUInt64LE(BigInt(packed.length), 8);
        tail.writeBigUInt64LE(BigInt(size), 16);
      } else {
        tail.writeUInt32LE(packed.length, 8);
        tail.writeUInt32LE(size >>> 0, 12);
      }
      push(tail);
    }
    let extra = Buffer.alloc(0);
    if (big) {
      extra = Buffer.alloc(28);
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(size), 4);
      extra.writeBigUInt64LE(BigInt(packed.length), 12);
      extra.writeBigUInt64LE(BigInt(header), 20);
    }
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(((one.mode === undefined ? 0 : 3) << 8) | (big ? 45 : 20), 4);
    entry.writeUInt16LE(big ? 45 : 20, 6);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(big ? 0xffffffff : packed.length, 20);
    entry.writeUInt32LE(big ? 0xffffffff : size >>> 0, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt16LE(extra.length, 30);
    entry.writeUInt32LE(((one.mode ?? 0) << 16) >>> 0, 38);
    entry.writeUInt32LE(big ? 0xffffffff : header, 42);
    central.push(Buffer.concat([entry, name, extra]));
  }
  const from = at;
  const directory = Buffer.concat(options.order ? options.order.map((i) => central[i]) : central);
  push(directory);
  if (options.zip64) {
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(44n, 4);
    record.writeUInt16LE(45, 12);
    record.writeUInt16LE(45, 14);
    record.writeBigUInt64LE(BigInt(central.length), 24);
    record.writeBigUInt64LE(BigInt(central.length), 32);
    record.writeBigUInt64LE(BigInt(directory.length), 40);
    record.writeBigUInt64LE(BigInt(from), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(at), 8);
    locator.writeUInt32LE(1, 16);
    push(record);
    push(locator);
  }
  const comment = Buffer.from(options.comment ?? '');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(options.zip64 ? 0xffff : central.length, 8);
  end.writeUInt16LE(options.zip64 ? 0xffff : central.length, 10);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : directory.length, 12);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : from, 16);
  end.writeUInt16LE(comment.length, 20);
  push(Buffer.concat([end, comment]));
  return Buffer.concat(parts);
}

// ---- WAV ----

/** 16 位（或 `bits`）PCM。`frames` 帧的单音。`junk` 在 data 前面垫一块别的。 */
export function wav({ frames = 44100, rate = 44100, channels = 1, bits = 16, tag = 1, junk = 0, hz = 440 } = {}) {
  const align = (channels * bits) / 8;
  const data = Buffer.alloc(frames * align);
  if (bits === 16) for (let i = 0; i < frames; i += 1) for (let c = 0; c < channels; c += 1) data.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / rate)), i * align + c * 2);
  const format = Buffer.alloc(24);
  format.write('fmt ', 0);
  format.writeUInt32LE(16, 4);
  format.writeUInt16LE(tag, 8);
  format.writeUInt16LE(channels, 10);
  format.writeUInt32LE(rate, 12);
  format.writeUInt32LE(rate * align, 16);
  format.writeUInt16LE(align, 20);
  format.writeUInt16LE(bits, 22);
  const extra = Buffer.alloc(junk ? 8 + junk + (junk % 2) : 0);
  if (junk) {
    extra.write('JUNK', 0);
    extra.writeUInt32LE(junk, 4);
  }
  const head = Buffer.alloc(8);
  head.write('data', 0);
  head.writeUInt32LE(data.length, 4);
  const body = Buffer.concat([Buffer.from('WAVE'), format, extra, head, data]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0);
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

// ---- project.xml ----

export const xml = (body, version = '1.0') => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Project version="${version}">\n<Application name="make" version="1"/>\n${body}\n</Project>\n`;

export const transport = (bpm = 120, meter = [4, 4]) => `<Transport><Tempo unit="bpm" value="${bpm}" id="tempo"/><TimeSignature numerator="${meter[0]}" denominator="${meter[1]}" id="meter"/></Transport>`;

/** 一条轨：{ id, name, type, role, volume, mute, inside（子轨）, channel（通道里另加的）, attrs } */
export function track({ id, name = id, type = 'audio', role = 'regular', volume = 1, mute = false, unit = 'linear', inside = '', channel = '', channelAttrs = '', attrs = '' }) {
  const ident = id === undefined ? '' : ` id="${id}"`;
  return `<Track contentType="${type}"${ident} name="${name}" ${attrs}><Channel role="${role}" ${channelAttrs}${id === undefined ? '' : ` id="${id}-ch"`}>${channel}<Mute value="${mute}"${id === undefined ? '' : ` id="${id}-mute"`}/><Volume unit="${unit}" value="${volume}"${id === undefined ? '' : ` id="${id}-vol"`}/></Channel>${inside}</Track>`;
}

export const audio = (path, seconds, { external, rate = 44100, channels = 1 } = {}) =>
  `<Audio channels="${channels}" sampleRate="${rate}" duration="${seconds}"><File path="${path}"${external ? ' external="true"' : ''}/></Audio>`;

export const warps = (content, points, { unit = 'beats', contentUnit = 'seconds' } = {}) =>
  `<Warps timeUnit="${unit}" contentTimeUnit="${contentUnit}">${content}${points.map(([time, at]) => `<Warp time="${time}" contentTime="${at}"/>`).join('')}</Warps>`;

export const clip = (attrs, inside = '') => `<Clip ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}>${inside}</Clip>`;

export const lane = (id, clips, extra = '') => `<Lanes track="${id}"><Clips>${clips}</Clips>${extra}</Lanes>`;

export const project = ({ tracks = '', lanes = '', unit = 'beats', bpm = 120, after = '', scenes = '' } = {}) =>
  xml(`${transport(bpm)}<Structure>${tracks}</Structure><Arrangement id="arr"><Lanes timeUnit="${unit}">${lanes}</Lanes>${after}</Arrangement>${scenes}`);

export const daw = (text, files = {}, options) => zip([{ name: 'project.xml', data: text }, ...Object.entries(files).map(([name, data]) => ({ name, data }))], options);

// ---- Source ----

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---- 数遍数 ----

/** 只凭 `T` 里的几项数出循环的每一遍在编排里的起止（整段一个速度）：每一遍的界从片段开头算，算完归到六位；素材那一侧不舍入。 */
export const passes = ({ tempo }, { at: [start, end], in: first, loop, stretch }) => {
  const each = stretch ?? 60 / tempo[0][1]; // 编排走一拍，素材走几秒
  const out = [];
  for (let n = 0, from = start; from < end; n += 1) {
    const used = loop[1] - first + n * (loop[1] - loop[0]);
    const to = Math.min(end, Math.round((start + used / each) * 1e6) / 1e6);
    out.push([from, to]);
    from = to;
  }
  return out;
};

/** 一个临时目录，`put` 把字节写进去、回 Source。 */
export function room() {
  const dir = mkdtempSync(join(tmpdir(), 'music-test-'));
  let n = 0;
  const source = (path, bytes = readFileSync(path)) => ({
    path,
    hash: sha(bytes),
    size: bytes.length,
    read(at, length) {
      const fd = openSync(path, 'r');
      try {
        const out = Buffer.alloc(length);
        return out.subarray(0, readSync(fd, out, 0, length, at));
      } finally {
        closeSync(fd);
      }
    },
  });
  return {
    dir,
    source,
    put(bytes, name = `${(n += 1)}.bin`) {
      const path = join(dir, name);
      writeFileSync(path, bytes);
      return source(path, Buffer.from(bytes));
    },
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

// ---- 提交进来的三份录音 ----

export const TONE = Object.freeze({ frames: 30_000, rate: 44100, channels: 1 });

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = (name) => fileURLToPath(new URL(name, import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'music-make-'));
  const plain = join(dir, 'tone.wav');
  writeFileSync(plain, wav(TONE));
  execFileSync('lame', ['--quiet', '-b', '64', plain, here('tone.mp3')]);
  // -t：不写开头那个记总帧数的标签。
  execFileSync('lame', ['--quiet', '-t', '-b', '64', plain, here('tone-bare.mp3')]);
  execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '64000', plain, here('tone.m4a')]);
  rmSync(dir, { recursive: true, force: true });
}
