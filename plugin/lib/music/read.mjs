// `read(source, ext)`：.dawproject、单条录音 → 三种文档。只读，不写用户的文件。
// 原件是 Source（{ path, hash, size, read(at, length) }），按段取，整份不进内存。
// 读不了回 { documents: 空, problem: 一句给人看的话 }，不抛。

import { hashOf, sourceOf } from '../matter.mjs';
import { CLOSED, DawError, readProject } from './daw.mjs';
import { documentsOf, index } from './documents.mjs';
import { measure, MEDIA_LIMITS, near, SAY, sniff, unfinished, unpack, wavInfo } from './media.mjs';
import { bytesOf, entriesOf, PackError } from './pack.mjs';
import { readSingle } from './single.mjs';
import { parseXml, XML_LIMITS, XmlError } from './xml.mjs';

export { index };

export const LIMITS = Object.freeze({ bytes: 500 * 1024 * 1024 }); // 一份文件
export const EXTENSIONS = Object.freeze(['dawproject', 'mp3', 'wav', 'm4a']);

const cannot = (problem) => ({ documents: new Map(), problem });

const known = (entry) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined));

/** 包里、外面的一份录音：摘要，.wav 另数帧。同一份只读一遍（`seen`）。 */
async function mediaOf(source, entries, ref, options, seen) {
  const meta = { seconds: ref.seconds, rate: ref.rate, channels: ref.channels };
  const once = (key, work) => {
    if (!seen.has(key)) seen.set(key, work());
    return seen.get(key);
  };
  /** .wav 数得出实际多长。 */
  const measured = (found, info) => {
    if (info.other) return found;
    if (info.problem) return { ...found, lacks: [info.say] };
    return { ...found, seconds: info.frames / info.rate, rate: info.rate, channels: info.channels, frames: info.frames };
  };
  if (ref.external) {
    const found = await near(options.beside, ref.path);
    if (found.lack) return { lack: found.lack };
    const probed = await once(`x:${found.path}`, async () => {
      try {
        const file = sourceOf(found.path, await hashOf(found.path), found.size);
        const kind = sniff(file), say = kind === null ? SAY.unknown : unfinished(file);
        return { hash: file.hash, info: kind === 'wav' ? wavInfo(file) : { other: true }, say };
      } catch (error) {
        if (error.code === undefined) throw error;
        return { lack: SAY.lost };
      }
    });
    if (probed.lack) return { lack: probed.lack };
    const entry = measured({ hash: probed.hash, in: 'outside', path: ref.path, size: found.size, ...meta }, probed.info);
    return known(probed.say ? { ...entry, lacks: [probed.say] } : entry);
  }
  const name = ref.path.replace(/^(\.\/)+/, '');
  const entry = entries.get(name);
  if (!entry) return { lack: SAY.lost };
  if (entry.size > MEDIA_LIMITS.bytes) return { lack: SAY.big };
  const probed = await once(`p:${name}`, async () => {
    // 只跟这一条有关的毛病（加了密、认不得的压法、大小、校验、压缩流、条目头）只标它，工程照开。
    let unpacked;
    try {
      unpacked = await unpack(source, entry);
    } catch (error) {
      if (error instanceof PackError) return { lack: SAY[error.kind] ?? SAY.broken };
      throw error;
    }
    const { hash, head } = unpacked;
    // 压着的条目没法跳着读：只看开头认得出的。
    const held = { size: entry.size, read: (at, length) => head.subarray(at, at + length) };
    const kind = sniff(held);
    return { hash, kind, info: kind === 'wav' ? wavInfo(held) : { other: true } };
  });
  if (probed.lack) return { lack: probed.lack };
  const out = measured({ hash: probed.hash, in: 'pack', path: name, size: entry.size, ...meta }, probed.info);
  return known(probed.kind === null ? { ...out, lacks: [SAY.unknown] } : out);
}

async function readDaw(source, options) {
  const head = source.read(0, 4);
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) return cannot('不是 .dawproject 工程（它应该是一个 zip）');
  const entries = entriesOf(source);
  const entry = entries.get('project.xml');
  if (!entry) return cannot('包里没有 project.xml，不是 .dawproject 工程');
  const project = readProject(parseXml(bytesOf(source, entry, XML_LIMITS.bytes), XML_LIMITS, CLOSED));
  const media = new Map();
  const seen = new Map();
  for (const [name, ref] of project.refs) {
    options.signal?.throwIfAborted();
    media.set(name, await mediaOf(source, entries, ref, options, seen));
  }
  return { documents: documentsOf(project, source.hash, media) };
}

/**
 * `ext`：扩展名（带不带点都行）。选项：
 * `beside` 找工程旁边的文件（缓冲层给的，files.mjs 的 besideOf；不给就一段外链的录音都不读）、
 * `tmp` 转码放哪、`afconvert` 转码工具、`signal`。
 * 回 { documents: Map<文档路径, 数据>, problem? }。
 */
export async function read(source, ext, options = {}) {
  const kind = String(ext).replace(/^\./, '').toLowerCase();
  if (!EXTENSIONS.includes(kind)) return cannot(`认不得 .${kind} 文件`);
  if (source.size > LIMITS.bytes) return cannot('文件超过 500 MB');
  try {
    if (kind === 'dawproject') return await readDaw(source, options);
    const measured = await measure(source, kind, options);
    if (measured.problem) return cannot(measured.say);
    const { project, media } = readSingle(source, measured);
    return { documents: documentsOf(project, source.hash, media) };
  } catch (error) {
    if (error instanceof PackError || error instanceof XmlError || error instanceof DawError) return cannot(error.message);
    throw error;
  }
}
