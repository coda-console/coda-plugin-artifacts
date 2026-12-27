// JSONL 追加工具（plugin/lib/jsonl.mjs）：排队不交错、失败截回、半行补分隔、只有 ENOENT 算长度 0、坏行容错、只读最近若干行。
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { append, readLines, readTail } from '../plugin/lib/jsonl.mjs';
import { failSync } from './support/faults.mjs';
import { tempDir } from './support/mock-coda.mjs';

const fsp = createRequire(import.meta.url)('node:fs/promises');

test('同一个文件的追加排队：并发的几批各自连在一起，不交错；回答追加后的长度', async () => {
  const path = join(await tempDir(), 'log.jsonl');
  const batches = Array.from({ length: 20 }, (_, b) => Array.from({ length: 30 }, (_, i) => ({ b, i, pad: 'x'.repeat(2000) })));
  const sizes = await Promise.all(batches.map((batch) => append(path, batch)));
  const { values, skipped } = await readLines(path);
  assert.equal(skipped, 0);
  assert.equal(values.length, 600);
  for (let start = 0; start < values.length; start += 30) {
    const run = values.slice(start, start + 30);
    assert.ok(run.every((value, i) => value.b === run[0].b && value.i === i), `第 ${start / 30} 批连在一起`);
  }
  assert.deepEqual([...sizes].sort((a, b) => a - b), sizes, '长度只往前走');
  assert.equal(sizes.at(-1), (await stat(path)).size);
});

test('追加写了一半失败：截回原来的长度，文件和追加前一样', async (t) => {
  const path = join(await tempDir(), 'log.jsonl');
  await append(path, [{ n: 1 }]);
  const before = await readFile(path, 'utf8');
  const real = fsp.appendFile;
  fsp.appendFile = async (file, text) => {
    await real(file, text.slice(0, 7)); // 写下一点就失败（磁盘满）
    throw Object.assign(new Error('磁盘满了'), { code: 'ENOSPC' });
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.appendFile = real;
    syncBuiltinESMExports();
  });
  await assert.rejects(append(path, [{ n: 2 }, { n: 3 }]), { code: 'ENOSPC' });
  assert.equal(await readFile(path, 'utf8'), before);
  fsp.appendFile = real;
  syncBuiltinESMExports();
  await append(path, [{ n: 4 }]);
  assert.deepEqual((await readLines(path)).values, [{ n: 1 }, { n: 4 }]);
});

test('停在半行（意外退出、截不回）：下一次追加先补「#」和换行，残行读不成 JSON（JSON 写完只差换行的也不算）', async () => {
  const path = join(await tempDir(), 'log.jsonl');
  await writeFile(path, '{"n":1}\n{"n":2}'); // 第二行写完了 JSON、只差换行
  assert.deepEqual(await readLines(path), { values: [{ n: 1 }], skipped: 0 }, '没有换行的最后一段不算');
  await append(path, [{ n: 3 }]);
  assert.equal(await readFile(path, 'utf8'), '{"n":1}\n{"n":2}#\n{"n":3}\n');
  assert.deepEqual(await readLines(path), { values: [{ n: 1 }, { n: 3 }], skipped: 1 });
});

test('取不到原长度（不是文件不在）：不追加、直接抛出；文件不在算长度 0', async () => {
  const dir = await tempDir();
  await writeFile(join(dir, 'plain'), '');
  await assert.rejects(append(join(dir, 'plain', 'log.jsonl'), [{ n: 1 }]), { code: 'ENOTDIR' });
  assert.equal(await append(join(dir, 'new.jsonl'), [{ n: 1 }]), '{"n":1}\n'.length);
});

test('坏行跳过并计数，不让整个文件读不了；文件不在时为空', async () => {
  const dir = await tempDir();
  const path = join(dir, 'log.jsonl');
  await writeFile(path, '{"n":1}\n不是 JSON\n#\n\n{"n":2}\n{"n":');
  assert.deepEqual(await readLines(path), { values: [{ n: 1 }, { n: 2 }], skipped: 1 });
  assert.deepEqual(await readLines(join(dir, 'none.jsonl')), { values: [], skipped: 0 });
  assert.deepEqual(await readTail(join(dir, 'none.jsonl'), 5), { values: [], skipped: 0 });
});

test('只读最近若干行：从文件尾往前读，跨块、半行、坏行都对', async () => {
  const path = join(await tempDir(), 'log.jsonl');
  // 每行约 1 KB、共 300 行：比一块（64 KiB）大得多。
  await append(path, Array.from({ length: 300 }, (_, n) => ({ n, pad: 'x'.repeat(1000) })));
  assert.deepEqual((await readTail(path, 3)).values.map((value) => value.n), [297, 298, 299]);
  assert.deepEqual((await readTail(path, 100)).values.map((value) => value.n), Array.from({ length: 100 }, (_, i) => 200 + i));
  assert.equal((await readTail(path, 1000)).values.length, 300, '不够就全给');
  await appendFile(path, '坏行\n{"n":"半行');
  assert.deepEqual(await readTail(path, 2).then(({ values, skipped }) => [values.map((value) => value.n), skipped]), [[299], 1]);
});

test('要真落盘的追加：落不了就和没追加一样，截回去、抛出；不要的不去落', async (t) => {
  const path = join(await tempDir(), 'log.jsonl');
  await append(path, [{ n: 1 }], { durable: true });
  const before = await readFile(path, 'utf8');
  const restore = failSync(path);
  t.after(restore);
  await assert.rejects(append(path, [{ n: 2 }], { durable: true }), { code: 'EIO' });
  assert.equal(await readFile(path, 'utf8'), before);
  await append(path, [{ n: 3 }]);
  assert.equal(restore.state.count, 1);
  restore();
  await append(path, [{ n: 4 }], { durable: true });
  assert.deepEqual((await readLines(path)).values, [{ n: 1 }, { n: 3 }, { n: 4 }]);
});
