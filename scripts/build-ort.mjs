// 打出跑模型的两个脚本 plugin/lib/ort/：插件运行时没有 node_modules。wasm 本体（约 15 MB）不打进插件，和模型一起由人点了才下（plugin/lib/models.mjs）。
// - ort.mjs：onnxruntime-web 的 Node 版连同 onnxruntime-common 打成一份。用的一方给它 `env.wasm.wasmBinary`（下好的那个文件的字节）。
// - ort-wasm-simd-threaded.mjs：wasm 的胶水脚本，原样抄。ort.mjs 按这个名字在自己旁边找它，几个线程各载一份。
// 1. 在 .cache/ort-build/ 按 build/ort/ 的 package.json、package-lock.json 装依赖（npm ci --include=dev --ignore-scripts；npm 的缓存里有就不用联网）。
// 2. 用 esbuild 打包（它不改写 import.meta.url）。许可原文 build/ort/LICENSE 抄自上游 v1.31.1 的 LICENSE（npm 的包里没带）。
// 可重复运行，产物逐字节相同。用法：node scripts/build-ort.mjs。换版本时 lib/models.mjs 里 wasm 的地址、字节数、sha256 一起换。
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const work = join(root, '.cache', 'ort-build');
const target = join(root, 'plugin', 'lib', 'ort');

await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
for (const name of ['package.json', 'package-lock.json']) await cp(join(root, 'build', 'ort', name), join(work, name));
execFileSync('npm', ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: work, stdio: 'inherit' });

const { version } = JSON.parse(await readFile(join(work, 'node_modules', 'onnxruntime-web', 'package.json'), 'utf8'));
const out = join(work, 'dist');
await mkdir(out);
const { build } = await import(pathToFileURL(join(work, 'node_modules', 'esbuild', 'lib', 'main.js')).href);
const made = await build({
  absWorkingDir: work,
  stdin: { contents: "export * from 'onnxruntime-web';\n", resolveDir: work, sourcefile: 'entry.js' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'inline',
  banner: { js: `// 由 scripts/build-ort.mjs 从 npm 上的 onnxruntime-web ${version}（含 onnxruntime-common，MIT，Copyright (c) Microsoft Corporation）打成，没有改过代码，不要手改。许可原文在同目录的 LICENSE。` },
  outfile: join(out, 'ort.mjs'),
  metafile: true,
  logLevel: 'warning',
});
const used = new Set();
for (const path of Object.keys(made.metafile.inputs)) {
  const name = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*\/node_modules\/)/.exec(path)?.[1];
  if (name) used.add(name);
  else if (path !== 'entry.js') throw new Error(`认不出来源的代码：${path}`);
}
const expected = ['onnxruntime-common', 'onnxruntime-web'];
if ([...used].sort().join() !== expected.join()) throw new Error(`打进来的包变了，许可要重新核对：${[...used].join('、')}`);
// 产物里那些 sourceMappingURL 指着没带的文件，去掉。
const code = (await readFile(join(out, 'ort.mjs'), 'utf8')).replace(/^\/\/# sourceMappingURL=.*\n/gm, '');
await writeFile(join(out, 'ort.mjs'), code);
await cp(join(work, 'node_modules', 'onnxruntime-web', 'dist', 'ort-wasm-simd-threaded.mjs'), join(out, 'ort-wasm-simd-threaded.mjs'));
await cp(join(root, 'build', 'ort', 'LICENSE'), join(out, 'LICENSE'));
await writeFile(join(out, 'README.md'), `# 跑模型的两个脚本

由 \`scripts/build-ort.mjs\` 从 npm 上的 [onnxruntime-web](https://github.com/microsoft/onnxruntime) ${version} 打成，没有改过代码，不要手改。版本锁在 \`build/ort/package-lock.json\`。

| 文件 | 出处 | 许可 |
| --- | --- | --- |
| \`ort.mjs\` | \`onnxruntime-web\` 的 Node 版连同 \`onnxruntime-common\` | MIT，\`LICENSE\` |
| \`ort-wasm-simd-threaded.mjs\` | \`onnxruntime-web\` 的 \`dist/\` 里同名的文件，原样 | MIT，\`LICENSE\` |

wasm 本体不在这里：人点了才下（\`lib/models.mjs\`，同一版的 npm 包在公开镜像上的文件），它里面带着的第三方代码和声明见上游 v${version} 的 \`ThirdPartyNotices.txt\`。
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
console.log(`已打包到 ${target}（onnxruntime-web ${version}）`);
