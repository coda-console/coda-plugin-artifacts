// 不进仓库的公开样本：按地址取到 .cache/music/，sha256 对不上的不留。用法：node test/fixtures/music/fetch.mjs
// canon：Bitwig 5.1.6 导出，带录音（仓库是 Apache-2.0 和 MIT 两份许可，录音出自谁没另写、没核实）。
// lens：别的仓库作者手写的，不是导出来的（MIT），只当小文件用。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raw = (repo, commit, path) => `https://raw.githubusercontent.com/${repo}/${commit}/${path}`;
/** 名字 → 地址、sha256。 */
export const REMOTE = Object.freeze({
  canon: [raw('bkbkb-net/dawproject', 'f7d3ff3e63088c3a219845004fb667c2bc5fc557', 'assets/tests/canon.dawproject'), 'ca106382d181b88268a4ae39d1e524a11167facd8b69d147125f8fd736a57f89'],
  lens: [raw('ShivamHimatsingka/PluginLens', 'de5f9d54046b56663af651e3825be732620e2f08', 'Tests/Fixtures/sample.dawproject'), '1d5481b115fc4470e2780c025efce172bd05b2f01176e1d530db4432fbc59fb8'],
});

export const CACHE = new URL('../../../.cache/music/', import.meta.url);
/** 取过、对得上的回路径，没有回 null。 */
export function cached(name) {
  const path = new URL(`${name}.dawproject`, CACHE);
  if (!existsSync(path)) return null;
  return createHash('sha256').update(readFileSync(path)).digest('hex') === REMOTE[name][1] ? fileURLToPath(path) : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(CACHE, { recursive: true });
  let missed = 0;
  for (const [name, [url, sha]] of Object.entries(REMOTE)) {
    if (cached(name)) continue;
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const bytes = Buffer.from(await answer.arrayBuffer());
      const got = createHash('sha256').update(bytes).digest('hex');
      if (got !== sha) throw new Error(`sha256 对不上：${got}`);
      const path = fileURLToPath(new URL(`${name}.dawproject`, CACHE));
      writeFileSync(`${path}.part`, bytes);
      renameSync(`${path}.part`, path);
      console.log('取到', name, bytes.length);
    } catch (error) {
      missed += 1;
      console.log('没取到', name, error.message);
    }
  }
  process.exitCode = missed ? 1 : 0;
}
