// JSONL 文件（一行一个 JSON）：排队追加、崩溃安全、容错读取。ops.jsonl、deliveries.jsonl 都用这里，第八块评审定下的规则只在这里实现：
// - 同一个文件的追加排成一队（按路径，整个进程一份），一次追加的几行连在一起写，不和别的追加交错。
// - 追加前先取原长度：只有文件不在算 0；别的 stat 错误直接抛出、不追加（不知道原长度，失败时就没法截回去）。
// - 追加失败就截回原长度；截不回时文件可能停在半行。
// - 文件停在半行（进程意外退出、追加失败又没截回）：下一次追加先写「#」和换行，残行读不成 JSON，新记录也不会接在它后面
//   （只补换行的话，JSON 已经写完、只差换行的残行会被补成一行完整的记录）。
// - 读：只认以换行结尾的行（最后一段没有换行的，即使是完整的 JSON 也不算）；读不成 JSON 的行跳过并计数（「#」分隔行不计），
//   不让整个文件读不了。
import { appendFile, open, readFile, stat, truncate } from 'node:fs/promises';

const queues = new Map(); // 路径 → 排在最后的追加
const CHUNK = 65_536;

/**
 * 追加 `values`（每个一行），排在同一文件之前的追加之后。回答追加后的文件长度（字节）。
 * `durable`：等系统说真的落了盘才回答（macOS 上连磁盘自己的缓存也刷，Node 替我们用的 F_FULLFSYNC）；落不了和没追加上一样，截回、抛出。
 */
export function append(path, values, { durable = false } = {}) {
  const run = (queues.get(path) ?? Promise.resolve()).then(() => appendNow(path, values, durable));
  const tail = run.then(() => {}, () => {});
  queues.set(path, tail);
  tail.then(() => queues.get(path) === tail && queues.delete(path));
  return run;
}

async function appendNow(path, values, durable) {
  const size = await stat(path).then((info) => info.size, (error) => (error.code === 'ENOENT' ? 0 : Promise.reject(error)));
  if (values.length === 0) return size;
  const text = (size > 0 && (await endsMidLine(path, size)) ? '#\n' : '') + values.map((value) => JSON.stringify(value) + '\n').join('');
  try {
    await appendFile(path, text);
    if (durable) await settle(path);
  } catch (error) {
    await truncate(path, size).catch(() => {}); // 截不回：停在半行，下一次追加先补分隔
    throw error;
  }
  return size + Buffer.byteLength(text);
}

/** 写过的内容真的落盘。 */
export async function settle(path) {
  const handle = await open(path, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function endsMidLine(path, size) {
  const handle = await open(path, 'r');
  try {
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    await handle.close();
  }
}

function parse(lines) {
  const values = [];
  let skipped = 0;
  for (const line of lines) {
    if (line === '' || line === '#') continue;
    try {
      values.push(JSON.parse(line));
    } catch {
      skipped += 1;
    }
  }
  return { values, skipped };
}

/** 全部写完的行：{ values, skipped（读不成 JSON 跳过的行数） }。文件不在时为空。 */
export async function readLines(path) {
  const text = await readFile(path, 'utf8').catch((error) => (error.code === 'ENOENT' ? '' : Promise.reject(error)));
  return parse(text.slice(0, text.lastIndexOf('\n') + 1).split('\n'));
}

/**
 * 最后 `count` 行写完的行（从文件尾往前按块读，读够就停，不随文件变大而变慢）：{ values（按文件里的先后）, skipped }。
 * 跳过的坏行也占行数。
 */
export async function readTail(path, count) {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') return { values: [], skipped: 0 };
    throw error;
  }
  try {
    const { size } = await handle.stat();
    const chunks = [];
    let end = size;
    let newlines = 0;
    let complete = null; // 最后一个换行的位置（之后的半行不算）
    // 要 count 行完整的行，就要找到 count + 1 个换行（最前面那个之前的是更早的行），或读到文件头。
    while (end > 0) {
      const start = Math.max(0, end - CHUNK);
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      chunks.unshift(chunk);
      for (let i = chunk.length - 1; i >= 0; i -= 1) {
        if (chunk[i] !== 0x0a) continue;
        complete ??= start + i;
        newlines += 1;
      }
      end = start;
      if (complete !== null && newlines > count) break;
    }
    if (complete === null) return { values: [], skipped: 0 };
    const text = Buffer.concat(chunks).subarray(0, complete - end + 1).toString('utf8');
    const lines = text.split('\n').slice(0, -1);
    if (end > 0) lines.shift(); // 读到的第一段是更早一行的后半截
    return parse(lines.slice(-count));
  } finally {
    await handle.close();
  }
}
