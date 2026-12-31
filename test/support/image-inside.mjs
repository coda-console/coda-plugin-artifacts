// 算图进程（plugin/lib/image/child.mjs）的几样活，搬到本进程里做：解码、合成、存回去都是产品那几份，只是不起进程、不写盘。真起进程的在 image-child.test.mjs。
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { parse } from '../../plugin/lib/image/head.mjs';
import { exifOf, pngOf, riff, webpOf, withParts } from './image-files.mjs';
import { make } from '../../plugin/lib/image/png.mjs';
import { another } from './image-world.mjs';

/** 载入一份：回 { out, look }，都照 { docs, pieces } 问，回 { bytes, marks（报过的几成）, … }。`changes`、`using` 见 another。 */
export async function inside(changes = [], using = {}) {
  const { work, hold } = await another('child.mjs', [
    ["const sweep = runInNewContext('gc');", 'const sweep = () => {};'],
    ['function say(...lines) {', 'function say(...lines) { for (const { at } of lines) now.marks.push(at); }\nfunction unused(...lines) {'],
    ['  now.files.push(to);\n  writeFileSync(to, bytes);', '  now.made = bytes;'],
    ...changes,
  ], using, { until: '// ---- 一件接一件 ----', more: 'export const hold = (one) => { now = one; };\nexport { work };\n' });
  const run = (what) => async (ask) => {
    const job = { stopped: false, files: [], made: null, marks: [] };
    hold(job);
    const said = await work[what]({ id: 0, to: '', ...ask, docs: JSON.parse(JSON.stringify(Object.fromEntries(ask.documents))) });
    return { ...said, bytes: job.made, marks: job.marks };
  };
  return { out: run('out'), look: run('look') };
}

const dir = mkdtempSync(join(tmpdir(), 'image-inside-'));
after(() => rmSync(dir, { recursive: true, force: true }));
/** 一张图开成文档，原料放好：{ documents, pieces, canvas }。 */
export function opened(bytes) {
  const { documents } = parse(bytes), canvas = documents.get('canvas'), path = join(dir, createHash('sha256').update(bytes).digest('hex'));
  writeFileSync(path, bytes);
  return { documents, canvas, pieces: { [canvas.src]: path } };
}

/** 一张蒙版写成文件，写法和页面交上来的一样：{ px, path }。 */
export function maskFile(r, { w, h, data }) {
  const bytes = pngOf({ w, h, bits: 8, type: 0, samples: data }, r), px = createHash('sha256').update(bytes).digest('hex'), path = join(dir, px);
  writeFileSync(path, bytes);
  return { px, path };
}

/** 一块像素存成哪种都行，拍摄信息写着朝哪边（`turn` 是 0 就不带）。 */
export async function fileOf(kind, { w, h, data }, turn, quality = 95) {
  const exif = turn ? exifOf({ turn }) : null;
  if (kind === 'png') return make({ w, h, data }, { shot: exif?.subarray(6) });
  const plain = await webpOf({ w, h, data }, kind === 'webp' ? 100 : quality, kind);
  if (!exif) return plain;
  if (kind === 'jpeg') return withParts(plain, [[0xe1, exif]]);
  const parts = [];
  for (let at = 12; at < plain.length; at += 8 + plain.readUInt32LE(at + 4) + (plain.readUInt32LE(at + 4) & 1)) parts.push([plain.toString('latin1', at, at + 4), plain.subarray(at + 8, at + 8 + plain.readUInt32LE(at + 4))]);
  const wide = Buffer.alloc(10);
  wide[0] = 0x08;
  wide.writeUIntLE(w - 1, 4, 3);
  wide.writeUIntLE(h - 1, 7, 3);
  return riff([['VP8X', wide], ...parts.filter(([name]) => name === 'VP8L'), ['EXIF', exif]]);
}
