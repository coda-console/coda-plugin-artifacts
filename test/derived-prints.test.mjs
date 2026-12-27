// 从版本记录里认出「这份字节是照哪一版写的」（history.mjs 的 prints）。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { tempDir } from './support/mock-coda.mjs';

const at = '2026-12-28T00:00:00.000Z';
const batch = (v, n = 1) => Array.from({ length: n }, (_, i) => ({ at, actor: 'person', session: 's1', op: 'set', path: `elements/e${i}`, before: null, after: { id: `e${i}`, v }, v, b: `b${v}`, i, n, blobs: 1 }));
const written = (hash, v) => ({ type: 'written', at, hash, v });
const writing = (hash, v, more) => ({ type: 'writing', at, v, hash, ...more });
const nothing = { type: 'disk', at, changes: {} };

async function printsOf(lines) {
  const state = await tempDir();
  const path = join(state, 'files', 'f1', 'ops.jsonl');
  await mkdir(dirname(path), { recursive: true });
  if (lines) await writeFile(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  return Object.fromEntries((await readHistory(state, 'f1', boardFormat)).prints);
}

test('写回标记和「打算写」说过的字节都认得；没写成的、标记没记上的、后来又写过别的也还认得', async () => {
  assert.deepEqual(await printsOf(null), {});
  assert.deepEqual(await printsOf([
    ...batch(1), written('平图', 1),
    ...batch(2), writing('二', 2, { pixels: '像素二' }), written('二', 2),
    ...batch(3), writing('三', 3), nothing,
    ...batch(4), writing('四', 4),
    ...batch(5), written('五', 5),
  ]), { 平图: 1, 二: 2, 三: 3, 四: 4, 五: 5 });
});

test('几版写出来一样：认最新的那一版，和行的先后无关', async () => {
  assert.deepEqual(await printsOf([...batch(1), written('同', 1), ...batch(2), writing('同', 2), nothing, ...batch(3), written('别', 3), written('同', 1)]), { 同: 2, 别: 3 });
});

test('只写进了一部分的追加不算数；那一版自己缺了也照样说得出是哪一版：不许当成没见过', async () => {
  assert.deepEqual(await printsOf([
    ...batch(1), written('一', 1),
    { ...written('半', 1), a: 'x', an: 2 },
    ...batch(2, 2).slice(0, 1), writing('二', 2),
  ]), { 一: 1, 二: 2 });
});
