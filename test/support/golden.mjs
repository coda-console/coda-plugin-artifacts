// 基线（golden）：把完整结果存成 test/fixtures/baseline/<名字>.json，测试里整体比对（多一个字段、少一个字段、改一个字都会红）。
// - 文件缺了或缺这个键时失败，不会自动生成再通过。有意改基线时：UPDATE_BASELINE=1 node --test test/<文件>，看 git diff 再提交。
// - 比对前先过 normalize：只换随运行变化的值，规则很窄（见下）。别的值（含哈希、序号、版本号）原样比。
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../fixtures/baseline/', import.meta.url));
const UPDATE = process.env.UPDATE_BASELINE === '1';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const EPOCH = /^[0-9a-f]{16}$/;
const RANDOM_ID = /\b([tmdlo])-[0-9a-f]{12}\b/g;
/** 值是时间戳的字段名：值必须是 ISO 时间（不是就抛），换成 <AT>。 */
const TIME_KEYS = new Set(['at', 'first', 'editedAt']);

/**
 * 规整随运行变化的值，别的一概不动：
 * - 字段名为 at、first、editedAt 的字符串（必须是 ISO 时间）→ <AT>，`places` 里的 at 是一处的地址，不算；字段名为 epoch 的（16 位十六进制）→ <EPOCH>，log 的（版本记录编号，12 位）→ <LOG>；
 * - 字符串里形如 t-、m-、d-、l-、o- 加 12 位十六进制的随机编号（线程、批注、投递、信、提交）→ <t#1>、<m#1>…，同一个编号在一份结果里换成同一个占位，按第一次出现的先后编号；
 * - `exact`：{ 原文: 占位 }，字符串里的原文逐字换成占位（文件编号、工作目录路径这类每次运行不同、但调用方知道的值）。
 * 64 位的文档哈希、seq、rev、版本号都不碰。
 */
export function normalize(value, exact = {}) {
  const ids = new Map();
  const counts = { t: 0, m: 0, d: 0, l: 0, o: 0 };
  const text = (string) => {
    let out = string;
    for (const [from, to] of Object.entries(exact)) out = out.replaceAll(from, to);
    return out.replace(RANDOM_ID, (id, kind) => {
      if (!ids.has(id)) ids.set(id, `<${kind}#${++counts[kind]}>`);
      return ids.get(id);
    });
  };
  const walk = (item, key) => {
    if (typeof item === 'string') {
      if (TIME_KEYS.has(key)) {
        assert.match(item, ISO, `字段 ${key} 应为 ISO 时间`);
        return '<AT>';
      }
      if (key === 'log') {
        assert.match(item, /^[0-9a-f]{12}$/, '字段 log 应为 12 位十六进制');
        return '<LOG>';
      }
      if (key === 'epoch') {
        assert.match(item, EPOCH, '字段 epoch 应为 16 位十六进制');
        return '<EPOCH>';
      }
      return text(item);
    }
    if (Array.isArray(item)) return item.map((one) => walk(one, key === 'places' ? 'place' : undefined));
    if (typeof item === 'object' && item !== null) return Object.fromEntries(Object.entries(item).map(([name, one]) => [text(name), walk(one, key === 'place' ? undefined : name)]));
    return item;
  };
  return walk(JSON.parse(JSON.stringify(value ?? null)));
}

/**
 * 一份基线文件：`check(键, 实际结果, exact?)` 把结果规整后和文件里这个键的值整体比对。
 * UPDATE_BASELINE=1 时改为写入（合并进已有的键）。
 */
export function baseline(name) {
  const path = `${DIR}${name}.json`;
  let stored = null;
  return {
    async check(key, actual, exact = {}) {
      const value = normalize(actual, exact);
      if (UPDATE) {
        const current = stored ?? (await readFile(path, 'utf8').then(JSON.parse, () => ({})));
        stored = { ...current, [key]: value };
        await mkdir(DIR, { recursive: true });
        await writeFile(path, JSON.stringify(stored, null, 2) + '\n');
        return;
      }
      stored ??= await readFile(path, 'utf8').then(JSON.parse, () => assert.fail(`没有基线文件 ${path}：UPDATE_BASELINE=1 node --test 生成后看 git diff 再提交`));
      assert.ok(Object.hasOwn(stored, key), `基线 ${name}.json 里没有 ${key}：UPDATE_BASELINE=1 node --test 生成后看 git diff 再提交`);
      assert.deepStrictEqual(value, stored[key], `基线 ${name}.json 的 ${key} 变了`);
    },
  };
}
