// 把 HTML 解析器 parse5（MIT，连它用的 entities，BSD-2-Clause）打成一个文件 plugin/lib/parse5/parse5.mjs：插件运行时没有 node_modules。
// 只要解析和源码位置，不要写回（serialize 不进来）。产物不引 node: 模块，视图里也能用。
// 1. 在 .cache/parse5-build/ 按 build/parse5/ 的 package.json、package-lock.json 装依赖（npm ci --include=dev --ignore-scripts，前面的构建把 NODE_ENV 设成 production 也要装全；npm 的缓存里有就不用联网）。
// 2. 用 Vite 的库模式打成一个 ES 模块，不带 sourcemap、文件名固定，打完去掉空白、化简写法（名字不压，见 squeeze.mjs），开头写明来源、版本和许可；真正进了产物的每个包，许可原文放进 licenses/，README.md 列出来。
// 可重复运行，产物逐字节相同。用法：node scripts/build-parse5.mjs。build-board-core.mjs 跑完会接着跑它：两份都是模块用的，核对产物时一起重建。
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { SQUEEZED, squeeze } from './squeeze.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const work = join(root, '.cache', 'parse5-build');
const target = join(root, 'plugin', 'lib', 'parse5');

await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
for (const name of ['package.json', 'package-lock.json']) await cp(join(root, 'build', 'parse5', name), join(work, name));
execFileSync('npm', ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: work, stdio: 'inherit' });

const entry = join(work, 'parse5.js');
await writeFile(entry, "export { parse } from 'parse5';\n");
const used = new Set(); // 真有代码进了产物的包
const { build, transformWithEsbuild } = await import(pathToFileURL(join(work, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
const out = join(work, 'dist');
await build({
  configFile: false,
  root: work,
  logLevel: 'warn',
  plugins: [{
    name: 'used-packages',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        for (const [id, { renderedLength }] of Object.entries(chunk.modules ?? {})) {
          if (id === entry || renderedLength === 0) continue;
          const name = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*\/node_modules\/)/.exec(id)?.[1];
          if (!name) throw new Error(`认不出来源的代码：${id}`);
          used.add(name);
        }
      }
    },
  }],
  build: {
    outDir: out,
    emptyOutDir: true,
    copyPublicDir: false,
    minify: false,
    sourcemap: false,
    target: 'es2022',
    lib: { entry, formats: ['es'], fileName: () => 'parse5.mjs' },
  },
});

const code = await readFile(join(out, 'parse5.mjs'), 'utf8');
const left = [...code.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map(([, spec]) => spec);
if (left.length > 0) throw new Error(`打包结果还引用了别的模块：${left.join('、')}`);
await mkdir(join(out, 'licenses'));
const rows = [];
for (const name of [...used].sort()) {
  const from = join(work, 'node_modules', name);
  const { version, license } = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'));
  const file = `${name.replace('/', '__')}-LICENSE`;
  await cp(join(from, 'LICENSE'), join(out, 'licenses', file));
  rows.push({ name, version, license, file });
}
const banner = `// 由 scripts/build-parse5.mjs 从 npm 上的包打成，没有改过代码，不要手改：${rows.map(({ name, version, license }) => `${name} ${version}（${license}）`).join('、')}。许可原文在同目录的 licenses/。`;
const squeezed = `${banner}\n${SQUEEZED}\n${await squeeze(transformWithEsbuild, code, 'parse5.mjs')}`;
await writeFile(join(out, 'parse5.mjs'), squeezed);
await writeFile(join(out, 'README.md'), `# HTML 解析器

\`parse5.mjs\` 是 [parse5](https://github.com/inikulin/parse5) 的解析部分，由 \`scripts/build-parse5.mjs\` 打成一个文件，没有改过代码，不要手改。版本锁在 \`build/parse5/package-lock.json\`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
${rows.map(({ name, version, license, file }) => `| \`${name}\` | ${version} | ${license} | \`licenses/${file}\` |`).join('\n')}
`);
// 全部做好才替换：中途失败旧产物不动。
const backup = `${target}.bak-${process.pid}`;
const backedUp = await rename(target, backup).then(() => true, (error) => {
  if (error.code !== 'ENOENT') throw error;
  return false;
});
try {
  await rename(out, target);
} catch (error) {
  if (backedUp) await rename(backup, target);
  throw error;
}
if (backedUp) await rm(backup, { recursive: true });
console.log(`已打包到 ${join(target, 'parse5.mjs')}（${Math.round(squeezed.length / 1024)} KiB，${rows.map(({ name, version }) => `${name} ${version}`).join('、')}）`);
