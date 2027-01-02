#!/usr/bin/env node
// 按 references/asks.md 的写法算出要写的改动：node kit.mjs <试跑用的那份> '<kit 的写法>'
// 第一个是 artifact_read 带 ids 时回答里的 `trial`。打印两段：头一行是 artifact_write 的 `writes`（ifMatch 已经填好），后面是每件改了什么、改完多大。
// 只算，不写文件。
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(realpathSync(fileURLToPath(import.meta.url))), load = (path) => import(pathToFileURL(join(here, path)).href);
const [{ kitOf, open, told }, { applyWrites }, { documentHash }] = await Promise.all(['try-proposal.mjs', '../../../lib/proposal/apply.mjs', '../../../lib/buffer.mjs'].map(load));
const [trial, code, ...more] = process.argv.slice(2);
try {
  if (!code || more.length > 0) throw new Error("用法：node kit.mjs <trial 那个路径> 'kit.scale(12, 1.15)'，写法整个用单引号括起来");
  const opened = open(await readFile(trial, 'utf8')), kit = kitOf(opened);
  const writes = kit.settle(new Function('kit', `'use strict'; return (${code}\n);`)(kit));
  if (!Array.isArray(writes)) throw new Error('写法要回一组改动：kit.paint、kit.scale 这些，几样用 [...甲, ...乙] 拼起来');
  const { changed } = applyWrites(opened.documents, writes, { isPath: (path) => opened.documents.has(path) });
  console.log(JSON.stringify(writes.map((one) => ({ ...one, ifMatch: documentHash(opened.documents.get(one.path)) }))));
  console.log(changed.size === 0 ? '和现在的样子一样，没有要写的' : told(opened, new Map([...opened.documents, ...changed]), [...changed.keys()]));
} catch (error) {
  console.error(`出错：${error.message}`);
  process.exitCode = 1;
}
