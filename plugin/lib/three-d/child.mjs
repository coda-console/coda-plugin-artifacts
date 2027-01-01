// 三维画图的进程（desk.mjs 起它；收发、盯内存、自退在 ../desk/worker.mjs）：`node child.mjs three 1500 [闲多少毫秒就退]`，第二个数是内存上限（MB）。
// 标准输入一行一件活，标准输出一行一句回话。像素只走文件。从不碰用户的文件：原件只读，画好的写到 `to`。
import { createHash } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setImmediate as breathe } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { say, serve } from '../desk/worker.mjs';
import { picture } from './draw/picture.mjs';
import { factsOf, put } from './edit.mjs';
import { readGlb, writeGlb } from './glb.mjs';

const [, limit, idle = '30000'] = process.argv.slice(2);
/** 画完一张、收过垃圾还占着这么多 MB 就退，下一张从干净的开始。 */
const FULL = 1100;
setFlagsFromString('--expose-gc');
const sweep = runInNewContext('gc');

class Stopped extends Error {}
let now = null; // 手上这件：{ id, stopped, files }

/** 让一下（喊停进得来），报做到几成：模块照它知道这一件没停住。 */
async function tick(at) {
  say({ id: now.id, at: Math.round(at * 1000) / 1000 });
  await breathe();
  if (now.stopped) throw new Stopped();
}
function drop() {
  for (const path of now?.files ?? []) {
    try {
      unlinkSync(path);
    } catch {
      // 还没写出来
    }
  }
}

/** 原件放回改动以后的那份字节。`edits`：路径 → 改的那几样。 */
function changed(bytes, edits) {
  const read = readGlb(bytes);
  if (read.problem) return bytes; // 坏文件照原样交给画图那边说
  const table = factsOf(read.json);
  for (const [path, edit] of Object.entries(edits)) {
    if (!table.has(path)) throw Object.assign(new Error(`改过的那一件这份原件里没有：${path}`), { code: 'bad_file' });
    table.set(path, { ...table.get(path), ...edit });
  }
  return writeGlb(bytes, put(read.json, table));
}

const work = {
  /** 画一眼。`src`：原件在哪；`key`：它的哈希；`view`：见 draw/picture.mjs；小图另给多大、`as`、`bare`；`edits`：改过的几件。→ { w, h }。 */
  async look({ src, key, view, width, height, as = 'png', bare, edits, to }) {
    let bytes;
    try {
      bytes = readFileSync(src);
    } catch (error) {
      throw Object.assign(new Error(`原件读不了（${error.code}）`), { code: 'bad_file' });
    }
    if (createHash('sha256').update(bytes).digest('hex') !== key) throw Object.assign(new Error('原件和编号对不上'), { code: 'bad_file' });
    const made = await picture(edits ? changed(bytes, edits) : bytes, view, { tick, width, height, bare });
    const { createCanvas, ImageData } = createRequire(import.meta.url)('@napi-rs/canvas');
    const paper = createCanvas(made.width, made.height);
    paper.getContext('2d').putImageData(new ImageData(made.data, made.width, made.height), 0, 0);
    const encoded = await paper.encode(as);
    await tick(1);
    now.files.push(to);
    writeFileSync(to, encoded);
    return { w: made.width, h: made.height };
  },
};

/** 做一件，回答 { ok, … }。 */
async function run(job) {
  now = { id: job.id, stopped: false, files: [] };
  try {
    if (!Object.hasOwn(work, job.do)) throw new Error(`不会做：${job.do}`);
    return { ok: true, ...await work[job.do](job) };
  } catch (error) {
    drop();
    if (error instanceof Stopped) return { ok: false, code: 'stopped', why: '取消了' };
    // 要不到那么大一块内存，和超了上限是一回事。
    const code = ['bad_file', 'too_large'].includes(error.code) ? error.code : error instanceof RangeError && /allocation|typed array length/i.test(error.message) ? 'too_large' : 'failed';
    return { ok: false, code, why: String(error.message) };
  } finally {
    now = null;
  }
}

const cancel = (id) => {
  if (now?.id === id) now.stopped = true;
};
await serve({ limit, idle, sweep, run, full: FULL, cancel, leaving: drop });
