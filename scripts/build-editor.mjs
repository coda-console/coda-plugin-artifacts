// 从 vendor/open-artifacts/ 的 OA 源码构建白板编辑器，输出替换 plugin/view/editor/。
// 1. 在 .cache/editor-build/ 组装工作副本：vendor 里的包和 tsconfig.json，加 build/ 的 package.json、package-lock.json。
//    vendor/open-artifacts/ 就是我们维护的源码（起点是上游 0.26.3，改动见 vendor/open-artifacts/CHANGES.md），直接构建，不打补丁。
// 2. 安装构建依赖（npm ci --ignore-scripts，版本见 build/package-lock.json），把 @openartifactsai/* 链接到工作副本的 packages/。
// 3. 照 OA 的 scripts/build.mjs 跑这个编辑器的 Vite 构建，产物放进 plugin/view/editor/，附上 OA 的 LICENSE、NOTICE 和改动清单 CHANGES.md，写 SOURCE.md。
//    第三方许可：构建时用一个只读的插件（LICENSES_CONFIG，包在编辑器的 vite.config.ts 外面）记下真正进了产物的 node_modules 包
//    （JS 模块有代码留下的，主线程和 Worker 都算；字体等资源按它的来源文件）和 Vite 注入的虚拟模块（算在 vite 名下，许可取
//    工作副本 node_modules/vite 里的，用到 modulepreload polyfill 就补上它的上游 es-module-shims 的声明），再加上产物里带着它自己许可注释的
//    Tailwind 样式。每个包的许可文件复制到 plugin/view/editor/licenses/，用到 wasm-wb-geom 就带上它预编译 WASM 的第三方声明，
//    并写 licenses/README.md 列出包、版本、许可。有模块认不出许可来源、或找不到许可文件，就构建失败。
//    每个 .js、.css 开头加一段许可证注释（LICENSE_BANNER，/*! 开头，压缩器和以后的工具都不删）：出处、Apache-2.0、已修改。
// 4. 写 workers.json：产物里 `new Worker(new URL(...))` 起的 Worker 脚本。插件视图里只有 blob 地址的 Worker 起得来，
//    宿主代码（view/host/shims.mjs）在编辑器加载前按这份清单取到脚本内容，改用 blob 地址起。
//    所以每个脚本必须是不依赖其他文件的经典脚本（Vite 的 Worker 默认打成 IIFE，wasm 内联）；不是就构建失败。
// 可重复运行：每次先清空工作副本；产物在工作副本里做完整后才替换 plugin/view/editor/，中途失败旧产物不动。用法：node scripts/build-editor.mjs
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const SOURCE_COMMIT = 'd1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954';
const EDITOR = 'packages/whiteboard-editor';
const OUT = 'dist/server/editors/whiteboard'; // 来自 EDITOR/vite.config.ts 的 outDir

const root = fileURLToPath(new URL('..', import.meta.url));
const vendor = join(root, 'vendor', 'open-artifacts');
const work = join(root, '.cache', 'editor-build');
const target = join(root, 'plugin', 'view', 'editor');

// 产物每个 .js、.css 开头的许可证注释。
const LICENSE_BANNER = `/*! Open Artifacts (https://github.com/openartifactsai/open-artifacts), Copyright 2026 Jim Liu 宝玉, Apache-2.0.
 * 已修改：Coda Artifacts 在上游 0.26.3（${SOURCE_COMMIT.slice(0, 7)}）之上改过，改动见 CHANGES.md；许可见 LICENSE、NOTICE。 */
`;

// 预编译 WASM 的第三方声明（静态文件，从 WASM 字节里认出的来源整理，见 CHANGES.md）。
const WASM_NOTICES = 'packages/wasm-wb-geom/THIRD-PARTY-NOTICES.md';

// Vite 的 modulepreload polyfill 的上游 es-module-shims 的许可原文（es-module-shims 2.8.4 的 LICENSE）。
const ES_MODULE_SHIMS_NOTICE = `
---------------------------------------

## es-module-shims
License: MIT
By: Guy Bedford
Repository: https://github.com/guybedford/es-module-shims
Note: Vite's modulepreload polyfill (vite/modulepreload-polyfill.js) is adapted from es-module-shims.

> MIT License
> -----------
>
> Copyright (C) 2018-2021 Guy Bedford
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`;

// 包在编辑器的 vite.config.ts 外面的配置：多一个插件，记下产物里每段代码、每个资源的许可来源，写进 BUNDLED_PACKAGES：
// packages：node_modules 包（名字 → 目录），Vite 注入的虚拟模块（\0vite/*.js，以及 Vite 内置的 @rollup/plugin-commonjs 的
// \0commonjsHelpers.js，它的许可在 Vite 的 LICENSE.md 里）算在 vite 名下；
// oa：OA 自己的包（packages/ 下的目录名）；polyfill：产物里有 Vite 的 modulepreload polyfill；unknown：认不出来源的模块。
const LICENSES_CONFIG = 'vite.licenses.config.mjs';
const BUNDLED_PACKAGES = 'bundled-packages.json';
const licensesConfig = `import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './${EDITOR}/vite.config.ts';
const out = new URL('./${BUNDLED_PACKAGES}', import.meta.url);
const oaPackages = fileURLToPath(new URL('./packages/', import.meta.url));
const read = () => { try { return JSON.parse(readFileSync(out, 'utf8')); } catch { return { packages: {}, oa: [], polyfill: false, unknown: [] }; } };
const note = (found, id) => {
  const path = id.replace(/^\\0/, '').replace(/\\?.*$/, '');
  const m = /^(.*\\/node_modules\\/((?:@[^/]+\\/)?[^/]+))\\//.exec(path);
  if (m) found.packages[m[2]] = m[1];
  else if (path.startsWith(oaPackages)) { const dir = path.slice(oaPackages.length).split('/')[0]; if (!found.oa.includes(dir)) found.oa.push(dir); }
  else if (/^vite\\/[\\w-]+\\.js$/.test(path) || path === 'commonjsHelpers.js') { found.packages.vite = ${JSON.stringify(join(work, 'node_modules', 'vite'))}; if (path === 'vite/modulepreload-polyfill.js') found.polyfill = true; }
  else if (!found.unknown.includes(id)) found.unknown.push(id);
};
const record = () => {
  let root = process.cwd();
  return {
  name: 'coda-artifacts-bundled-packages',
  configResolved(config) { root = config.root; },
  generateBundle(_, bundle) {
    const found = read();
    for (const item of Object.values(bundle)) {
      if (item.type === 'chunk') { for (const [id, info] of Object.entries(item.modules)) if (info.renderedLength > 0) note(found, id); }
      else for (const file of item.originalFileNames ?? []) note(found, resolve(root, file));
    }
    writeFileSync(out, JSON.stringify(found, null, 2));
  },
  };
};
const worker = base.worker ?? {};
export default { ...base, plugins: [...(base.plugins ?? []), record()], worker: { ...worker, plugins: () => [...(typeof worker.plugins === 'function' ? worker.plugins() : worker.plugins ?? []), record()] } };
`;

const run = (command, args) => execFileSync(command, args, { cwd: work, stdio: 'inherit' });

await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
await cp(join(vendor, 'packages'), join(work, 'packages'), { recursive: true });
await cp(join(vendor, 'tsconfig.json'), join(work, 'tsconfig.json'));
await cp(join(root, 'build', 'package.json'), join(work, 'package.json'));
await cp(join(root, 'build', 'package-lock.json'), join(work, 'package-lock.json'));


run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
await mkdir(join(work, 'node_modules', '@openartifactsai'), { recursive: true });
for (const dir of await readdir(join(work, 'packages'))) {
  const { name } = JSON.parse(await readFile(join(work, 'packages', dir, 'package.json'), 'utf8'));
  await symlink(join('..', '..', 'packages', dir), join(work, 'node_modules', name));
}

await writeFile(join(work, LICENSES_CONFIG), licensesConfig);
run(process.execPath, [join(work, 'node_modules/vite/bin/vite.js'), 'build', '--config', LICENSES_CONFIG, '--logLevel', 'warn']);

// 产物先在 Vite 的输出目录里做完整（加许可注释、许可文件、workers.json、SOURCE.md 等），全部成功后再替换 plugin/view/editor/。
const stage = join(work, OUT);
const assets = join(stage, 'assets');
for (const name of await readdir(assets)) {
  if (!name.endsWith('.js') && !name.endsWith('.css')) continue;
  await writeFile(join(assets, name), LICENSE_BANNER + (await readFile(join(assets, name), 'utf8')));
}
// 第三方许可（见文件头第 3 步）。Tailwind 生成的样式不是模块（在 CSS 里，或作为字符串在 JS 里），从产物里它自带的许可注释认出来。
const { packages: bundled, oa, polyfill, unknown } = JSON.parse(await readFile(join(work, BUNDLED_PACKAGES), 'utf8'));
if (unknown.length > 0) throw new Error(`产物里有认不出许可来源的模块：${unknown.join('、')}`);
for (const name of await readdir(assets)) {
  if (/\.(css|js)$/.test(name) && (await readFile(join(assets, name), 'utf8')).includes('tailwindcss v')) bundled.tailwindcss = join(work, 'node_modules', 'tailwindcss');
}
const licenseRows = [];
await mkdir(join(stage, 'licenses'), { recursive: true });
for (const name of Object.keys(bundled).sort()) {
  const dir = bundled[name];
  const meta = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const file = (await readdir(dir)).find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry));
  if (!file) throw new Error(`产物里有 ${name} 的代码或资源，但找不到它的许可文件`);
  const copy = `${name.replace(/^@/, '').replace('/', '__')}.txt`;
  let text = await readFile(join(dir, file), 'utf8');
  let note = '';
  // Vite 的 modulepreload polyfill 改编自 es-module-shims，Vite 的许可文件里没有它的声明，补在后面。
  if (name === 'vite' && polyfill && !text.includes('es-module-shims')) {
    text += ES_MODULE_SHIMS_NOTICE;
    note = '（末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明）';
  }
  await writeFile(join(stage, 'licenses', copy), text);
  licenseRows.push(`| \`${name}\` | ${meta.version} | ${meta.license}${note} | [${copy}](${copy}) |`);
}
// OA 自己的包里只有 wasm-wb-geom 带着第三方代码（预编译的 WASM），声明见它旁边的 THIRD-PARTY-NOTICES.md。
if (oa.includes('wasm-wb-geom')) {
  await cp(join(vendor, WASM_NOTICES), join(stage, 'licenses', 'wasm-wb-geom__THIRD-PARTY-NOTICES.md'));
  licenseRows.push('| `@openartifactsai/wasm-wb-geom` 里预编译的 WASM：Rust 标准库、wasm-bindgen 等 | 见原文 | MIT OR Apache-2.0 | [wasm-wb-geom__THIRD-PARTY-NOTICES.md](wasm-wb-geom__THIRD-PARTY-NOTICES.md) |');
}
await writeFile(join(stage, 'licenses', 'README.md'), `# 第三方许可

编辑器产物（\`plugin/view/editor/assets/\`）里带着下面这些第三方包的代码或资源（字体），包括 Vite 注入的代码和预编译 WASM 里的第三方代码。每个包的许可原文在同目录的文件里，由 \`scripts/build-editor.mjs\` 按构建时真正进了产物的包复制。

Open Artifacts 本身的许可见上一级的 \`LICENSE\`、\`NOTICE\`，改动见 \`CHANGES.md\`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
${licenseRows.join('\n')}
`);
const workers = new Set();
for (const name of await readdir(assets)) {
  if (!name.endsWith('.js')) continue;
  for (const [, file] of (await readFile(join(assets, name), 'utf8')).matchAll(/new Worker\(new URL\(""\+new URL\("([^"]+)",import\.meta\.url\)/g)) workers.add(file);
}
for (const file of workers) {
  const source = (await readFile(join(assets, file), 'utf8')).slice(LICENSE_BANNER.length);
  if (!source.startsWith('(function(){') || source.includes('import.meta')) throw new Error(`Worker 脚本 assets/${file} 不是单文件经典脚本，不能用 blob 地址起`);
}
await writeFile(join(stage, 'workers.json'), JSON.stringify([...workers].sort().map((file) => `assets/${file}`), null, 2) + '\n');
await cp(join(vendor, 'LICENSE'), join(stage, 'LICENSE'));
await cp(join(vendor, 'NOTICE'), join(stage, 'NOTICE'));
await cp(join(vendor, 'CHANGES.md'), join(stage, 'CHANGES.md'));
await writeFile(join(stage, 'SOURCE.md'), `# 来源

本目录是 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）白板编辑器的构建产物，由 \`scripts/build-editor.mjs\` 从本仓库的源码构建，不要手改。源码在上游之上改过，改动见 \`CHANGES.md\`。

| 项 | 值 |
| --- | --- |
| 源码 | \`vendor/open-artifacts/\`：起点是上游 Release 0.26.3（提交 \`${SOURCE_COMMIT}\`），之后由本仓库直接修改，见 \`vendor/open-artifacts/SOURCE.md\` |
| 改动 | \`CHANGES.md\`（即 \`vendor/open-artifacts/CHANGES.md\`） |
| 构建依赖 | \`build/package.json\`、\`build/package-lock.json\`（按上游 package-lock.json 锁版本） |
| 构建 | \`${EDITOR}/vite.config.ts\`，与上游 \`scripts/build.mjs\` 构建编辑器的方式相同 |

- \`workers.json\` 是构建脚本列出的 Worker 脚本，宿主代码据此改用 blob 地址起 Worker。
- \`LICENSE\`、\`NOTICE\` 取自 OA 根目录，\`CHANGES.md\` 是改动清单；\`licenses/\` 是产物里第三方代码和字体的许可原文（含 Inter 字体的 OFL-1.1、Vite 注入的代码、预编译 WASM 里的 Rust 标准库和 wasm-bindgen），清单见 \`licenses/README.md\`；\`assets/\` 下每个 .js、.css 开头有一段 \`/*!\` 许可证注释。
- 重新生成：\`node scripts/build-editor.mjs\`。
`);
// 全部做完才替换旧产物：上面任何一步失败，plugin/view/editor/ 保持原样。
const backup = `${target}.bak-${process.pid}`;
let backedUp = false;
try {
  await rename(target, backup);
  backedUp = true;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  await rename(stage, target);
} catch (error) {
  if (backedUp) await rename(backup, target);
  throw error;
}
if (backedUp) await rm(backup, { recursive: true });
console.log(`已构建到 ${target}（起点 OA ${SOURCE_COMMIT.slice(0, 8)}，改动见 CHANGES.md，Worker ${workers.size} 个）`);
