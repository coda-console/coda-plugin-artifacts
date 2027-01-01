// 按段读的假格式（ranged: true）：和 derived-format.mjs 的假图片一样认、一样画，可拿到的是「大小、摘要、按段读」，文件做得大，
// 公共层哪一处整份读进内存都看得出来。`world`：parsed（每回认的是哪一份：它说的摘要、那个路径上实际的摘要）、gate（给了的话认到一半停在它上面）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { derivedFormat, paint } from './derived-format.mjs';

/** 超过这么大的，整份读进内存就算犯规。 */
export const BIG = 100_000;
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** 外面来的一份大图。 */
export const big = (what) => Buffer.concat([Buffer.from(`PIC\n${what}\n`), Buffer.alloc(3 * BIG, what), Buffer.from('\nEND')]);
/** 这几层画出来的那一份大图。 */
export const painted = (documents) => Buffer.concat([paint(documents).subarray(0, -4), Buffer.alloc(3 * BIG, 'p'), Buffer.from('\nEND')]);

// 分段算，不算整份读。
async function actually(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function checkSource(source) {
  assert.ok(!Buffer.isBuffer(source), '给的是整份字节');
  assert.deepEqual([typeof source.path, typeof source.hash, typeof source.size, typeof source.read], ['string', 'string', 'number', 'function']);
}

export const rangedDesk = () => {
  const desk = {
    calls: [], gate: null,
    go() {
      desk.gate = null;
    },
    async render(documents, { to, source, signal }) {
      desk.calls.push(documents);
      for (const { key } of documents.values()) {
        if (!key) continue;
        const original = await source(key);
        checkSource(original);
        assert.equal(original.hash, key);
        assert.equal(original.read(0, 4).toString(), 'PIC\n');
      }
      await desk.gate?.(signal);
      signal.throwIfAborted();
      const bytes = painted(documents);
      await writeFile(to, bytes);
      return { hash: sha(bytes) };
    },
  };
  return desk;
};

export function rangedFormat(desk, world) {
  const flat = new Map(); // 原图编号 → 认它认出来的那几份
  const check = (source) => {
    checkSource(source);
    if (source.read(0, 4).toString() !== 'PIC\n' || source.read(source.size - 4, 4).toString() !== '\nEND') throw new BufferError('bad_file', '不是一张完整的图');
    const documents = new Map([['canvas', { w: source.size, h: 1 }], ['layers/base', { kind: 'photo', at: 'm', key: source.hash }]]);
    flat.set(source.hash, new Map(documents));
    return { documents, context: undefined };
  };
  return Object.freeze({
    ...derivedFormat(desk),
    ranged: true,
    parse(source, options) {
      checkSource(source);
      world.signals.push(options?.signal);
      if (!world.gate) {
        world.parsed.push({ hash: source.hash, path: source.path });
        return check(source);
      }
      // 慢的那种：停一停再读，和起进程转一遍一样，读到的是停完以后那个路径上的东西。
      return world.gate(source, options).then(async () => {
        world.parsed.push({ hash: source.hash, path: source.path, actual: await actually(source.path) });
        return check(source);
      });
    },
    untouched: (documents) => isDeepStrictEqual(documents, flat.get(documents.get('layers/base')?.key)),
    factsFit(documents, source) {
      checkSource(source);
      assert.equal(source.hash, documents.get('layers/base')?.key);
      return undefined;
    },
  });
}

export const world = () => ({ parsed: [], signals: [], gate: null });
