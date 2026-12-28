// 从 vendor/open-artifacts/ 的源码构建四个编辑器：白板（输出替换 plugin/view/editor/）、文档（plugin/view/editor-markdown/）、网页（plugin/view/editor-html/）和参数页（plugin/view/editor-tune/）。
// 用法：node scripts/build-editor.mjs [board|markdown|html|tune]，不给就都构建（几份互不相干，同时跑）。下面的步骤每个编辑器各走一遍，差别都在 EDITORS 里；
// 路径以白板为例。
// 1. 在 .cache/editor-build/ 组装工作副本：vendor 里的包和 tsconfig.json，加 build/ 的 package.json、package-lock.json（文档的是 build/markdown/，网页的是 build/html/，参数页的是 build/tune/，各锁各的）。
//    vendor/open-artifacts/ 就是我们维护的源码（起点是上游 0.26.3，改动见 vendor/open-artifacts/CHANGES.md），直接构建，不打补丁。
// 2. 安装构建依赖（npm ci --ignore-scripts，版本见 build/package-lock.json），把 @openartifactsai/* 链接到工作副本的 packages/。
//    再核对编译好的批注样式是不是照现在的源码出的，过期就构建失败。
// 3. 照 OA 的 scripts/build.mjs 跑这个编辑器的 Vite 构建，产物放进 plugin/view/editor/，写 SOURCE.md。
//    插件目录有 10 MiB 的上限，几个编辑器一样的东西整个插件只放一份：
//    - OA 的 LICENSE、NOTICE 和改动清单的摘要在 plugin/lib/oa/（build-board-core.mjs 放的）；
//    - 字体在 plugin/view/fonts/，样式里的地址改成指过去（takeFonts）；
//    - 第三方许可原文在 plugin/view/licenses/，文件名带内容的散列：版本不一样、内容不同的各留各的，谁也盖不掉谁。
//    共用的两个目录只往里添（share）；四个都构建成了，才清掉没人用的（prune）：只构建一个时不知道别的还用着哪些。
//    第三方许可：构建时用一个只读的插件（LICENSES_CONFIG，包在编辑器的 vite.config.ts 外面）记下真正进了产物的 node_modules 包
//    （JS 模块有代码留下的，主线程和 Worker 都算；字体等资源按它的来源文件）和 Vite 注入的虚拟模块（算在 vite 名下，许可取
//    工作副本 node_modules/vite 里的，只留进了产物的那几段，用到 modulepreload polyfill 就补上它的上游 es-module-shims 的声明，见 viteLicense），再加上产物里带着它自己许可注释的
//    Tailwind 样式。每个包的许可文件放进共用的那个目录，用到 wasm-wb-geom 就带上它预编译 WASM 的第三方声明，
//    并在编辑器自己的 licenses/README.md 里列出包、版本、许可、原文在哪。有模块认不出许可来源、或找不到许可文件，就构建失败。
//    每个 .js、.css 开头加一段许可证注释（LICENSE_BANNER，/*! 开头，压缩器和以后的工具都不删）：出处、Apache-2.0、已修改。
// 4. 写 workers.json：产物里 `new Worker(new URL(...))` 起的 Worker 脚本。插件视图里只有 blob 地址的 Worker 起得来，
//    宿主代码（view/host/shims.mjs）在编辑器加载前按这份清单取到脚本内容，改用 blob 地址起。
//    所以每个脚本必须是不依赖其他文件的经典脚本（Vite 的 Worker 默认打成 IIFE，wasm 内联）；不是就构建失败。
// 5. 文档的另抄几个 CodeMirror 的文件给单测（test/support/codemirror/，见 FIXTURES）。
// 可重复运行：每次先清空工作副本；产物在工作副本里做完整后才替换 plugin/view/editor/，中途失败旧产物不动。
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const SOURCE_COMMIT = 'd1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954';
const root = fileURLToPath(new URL('..', import.meta.url));
const vendor = join(root, 'vendor', 'open-artifacts');

// source：编辑器的包；out：它的 vite.config.ts 的 outDir；build：依赖清单和锁文件所在；view：产物放在 plugin/view/ 下的哪里；其余是写进产物的话。
const EDITORS = {
  board: {
    source: 'packages/whiteboard-editor', out: 'dist/server/editors/whiteboard', cache: 'editor-build', build: 'build', view: 'editor',
    about: '本目录是 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）白板编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。源码在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。',
    locked: '（按上游 package-lock.json 锁版本）', like: '，与上游 `scripts/build.mjs` 构建编辑器的方式相同', again: '',
    extras: '第三方代码和字体的许可原文（含 Inter 字体的 OFL-1.1、Vite 注入的代码、预编译 WASM 里的 Rust 标准库和 wasm-bindgen）',
    carried: '第三方包的代码或资源（字体），包括 Vite 注入的代码和预编译 WASM 里的第三方代码。',
  },
  markdown: {
    source: 'packages/markdown-editor', out: 'dist/server/editors/markdown', cache: 'editor-build-markdown', build: 'build/markdown', view: 'editor-markdown',
    about: '本目录是文档（Markdown）编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。编辑器是 Coda Artifacts 写的，和白板编辑器共用 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的公共包，那些包在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。',
    locked: '', like: '', again: ' markdown',
    extras: '第三方代码的许可原文',
    carried: '第三方包的代码，包括 Vite 注入的代码。',
    fixtures: 'test/support/codemirror',
  },
  html: {
    source: 'packages/html-editor', out: 'dist/server/editors/html', cache: 'editor-build-html', build: 'build/html', view: 'editor-html',
    about: '本目录是网页（.html）编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。编辑器是 Coda Artifacts 写的，和白板、文档编辑器共用 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的公共包，那些包在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。',
    locked: '', like: '', again: ' html',
    extras: '第三方代码的许可原文',
    carried: '第三方包的代码，包括 Vite 注入的代码。',
  },
  tune: {
    source: 'packages/tune-editor', out: 'dist/server/editors/tune', cache: 'editor-build-tune', build: 'build/tune', view: 'editor-tune',
    about: '本目录是参数页（.tune）的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。编辑器是 Coda Artifacts 写的，和白板编辑器共用 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的公共包，那些包在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。',
    locked: '', like: '', again: ' tune',
    extras: '第三方代码的许可原文',
    carried: '第三方包的代码，包括 Vite 注入的代码。',
  },
};

// 单测不装依赖：撤销历史用的几个文件从同一份锁定的依赖里原样抄一份给它（markdown 的 fixtures）。
const FIXTURES = [['@codemirror/state', 'dist/index.js', 'state.mjs'], ['@codemirror/commands', 'dist/index.js', 'commands.mjs'], ['@marijn/find-cluster-break', 'src/index.js', 'find-cluster-break.mjs'],
  ['@lezer/common', 'dist/index.js', 'lezer-common.mjs'], ['@lezer/highlight', 'dist/index.js', 'lezer-highlight.mjs'], ['@lezer/markdown', 'dist/index.js', 'lezer-markdown.mjs']];
async function copyFixtures(work, dir) {
  const rows = [];
  await mkdir(dir, { recursive: true });
  for (const [name, file, copy] of FIXTURES) {
    const from = join(work, 'node_modules', name);
    const { version, license } = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'));
    await cp(join(from, file), join(dir, copy));
    await cp(join(from, 'LICENSE'), join(dir, copy.replace('.mjs', '.LICENSE')));
    rows.push(`| \`${copy}\` | \`${name}\` ${version} 的 \`${file}\` | ${license} |`);
  }
  await writeFile(join(dir, 'README.md'), `# 单测用的 CodeMirror

由 \`scripts/build-editor.mjs markdown\` 从文档编辑器锁定的依赖里原样抄来，不要手改。只给单测用（\`test/support/headless-markdown.mjs\`、\`test/support/markdown-tools.mjs\`），不进插件。

| 文件 | 出处 | 许可（同名的 .LICENSE） |
| --- | --- | --- |
${rows.join('\n')}
`);
}

// 产物每个 .js、.css 开头的许可证注释。
const LICENSE_BANNER = `/*! Open Artifacts (https://github.com/openartifactsai/open-artifacts), Copyright 2026 Jim Liu 宝玉, Apache-2.0.
 * 已修改：Coda Artifacts 在上游 0.26.3（${SOURCE_COMMIT.slice(0, 7)}）之上改过，许可、声明和改动见 plugin/lib/oa/ 的 LICENSE、NOTICE、CHANGES.md。 */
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

// Vite 的许可文件里九成多是它这个工具自己的依赖，代码不进产物。只留 Vite 自己的，和 commonjsHelpers.js 的来源 @rollup/plugin-commonjs 那一段；哪段找不到就构建失败。
function viteLicense(text) {
  const core = text.split('\n# Licenses of bundled dependencies\n')[0];
  const commonjs = text.split(/\n-{20,}\n/).map((part) => part.trim()).find((part) => /^## .*@rollup\/plugin-commonjs/.test(part));
  if (core === text || !core.startsWith('# Vite core license') || !commonjs) throw new Error('Vite 的许可文件换了写法，认不出要留的几段');
  return `${core.trim()}\n\n# Bundled dependencies in this build\n\n${commonjs}\n`;
}

// ---- 几个编辑器共用的文件 ----

/** plugin/view/ 下共用的目录。 */
const SHARED = ['fonts', 'licenses'];
const FONT = /\.(woff2?|ttf|otf)$/;

/** 许可原文在共用目录里叫什么：包名加内容的散列。内容一样的是同一个文件，不一样的各是各的。 */
export const licenseName = (name, text, ext = 'txt') => `${name.replace(/^@/, '').replace('/', '__')}-${createHash('sha256').update(text).digest('hex').slice(0, 8)}.${ext}`;

/** 把 `assets` 里的字体挪进 `fonts`，样式里的地址改成指着编辑器目录旁边的 fonts/。别处还提到字体（脚本里拼的地址）就构建失败：那种地址没人改，会取不到。 */
export async function takeFonts(assets, fonts) {
  const names = await readdir(assets);
  const taken = names.filter((name) => FONT.test(name));
  if (taken.length === 0) return;
  await mkdir(fonts, { recursive: true });
  for (const name of names) {
    if (!/\.(css|js)$/.test(name)) continue;
    const before = await readFile(join(assets, name), 'utf8');
    let text = before;
    if (name.endsWith('.css')) for (const font of taken) text = text.replaceAll(`url(./${font})`, `url(../../fonts/${font})`);
    const left = taken.find((font) => text.replaceAll(`url(../../fonts/${font})`, '').includes(font));
    if (left) throw new Error(`${name} 里提到字体 ${left} 的地方改不了地址`);
    if (text !== before) await writeFile(join(assets, name), text);
  }
  for (const name of taken) await rename(join(assets, name), join(fonts, name));
}

/** 把 `from` 里的文件放进共用目录 `to`，只添不删，回答文件名。一样的不碰；同名内容不同的换成这次的（名字带内容的散列，不同就是那份被改坏了）。 */
export async function share(from, to) {
  const names = await readdir(from).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
  if (names.length > 0) await mkdir(to, { recursive: true });
  for (const name of names) {
    const had = await readFile(join(to, name)).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (!had?.equals(await readFile(join(from, name)))) await rename(join(from, name), join(to, name));
  }
  return names;
}

/** 清掉共用目录里 `used` 之外的。 */
export async function prune(dir, used) {
  for (const name of await readdir(dir)) if (!used.has(name)) await rm(join(dir, name), { recursive: true });
}

// 包在编辑器的 vite.config.ts 外面的配置：多一个插件，记下产物里每段代码、每个资源的许可来源，写进 BUNDLED_PACKAGES：
// packages：node_modules 包（名字 → 目录），Vite 注入的虚拟模块（\0vite/*.js，以及 Vite 内置的 @rollup/plugin-commonjs 的
// \0commonjsHelpers.js，它的许可在 Vite 的 LICENSE.md 里）算在 vite 名下；
// oa：OA 自己的包（packages/ 下的目录名）；polyfill：产物里有 Vite 的 modulepreload polyfill；unknown：认不出来源的模块。
const LICENSES_CONFIG = 'vite.licenses.config.mjs';
const BUNDLED_PACKAGES = 'bundled-packages.json';
const licensesConfig = (EDITOR, work) => `import { readFileSync, writeFileSync } from 'node:fs';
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

async function buildEditor({ source: EDITOR, out, cache, build, view, about, locked, like, again, extras, carried, fixtures }) {
  const work = join(root, '.cache', cache);
  const target = join(root, 'plugin', 'view', view);
  const shared = join(work, 'shared'); // 这个编辑器要的共用文件，先在这里做完整
  const run = (command, args) => new Promise((resolve, reject) => {
    spawn(command, args, { cwd: work, stdio: 'inherit' }).once('error', reject)
      .once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} 的退出码是 ${code}`))));
  });

  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await cp(join(vendor, 'packages'), join(work, 'packages'), { recursive: true });
  await cp(join(vendor, 'tsconfig.json'), join(work, 'tsconfig.json'));
  await cp(join(root, build, 'package.json'), join(work, 'package.json'));
  await cp(join(root, build, 'package-lock.json'), join(work, 'package-lock.json'));

  await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  await mkdir(join(work, 'node_modules', '@openartifactsai'), { recursive: true });
  for (const dir of await readdir(join(work, 'packages'))) {
    const { name } = JSON.parse(await readFile(join(work, 'packages', dir, 'package.json'), 'utf8'));
    await symlink(join('..', '..', 'packages', dir), join(work, 'node_modules', name));
  }

  // 批注和调整面板的样式是编译好、一起提交的一份（comments-css.ts）。改了样式、合了分支却没重出，界面上就悄悄少几条，所以过期就构建失败。
  await run(process.execPath, [join(work, 'packages/editor-kit/scripts/build-comments-css.mjs'), '--check']);

  await writeFile(join(work, LICENSES_CONFIG), licensesConfig(EDITOR, work));
  await run(process.execPath, [join(work, 'node_modules/vite/bin/vite.js'), 'build', '--config', LICENSES_CONFIG, '--logLevel', 'warn']);

  // 产物先在 Vite 的输出目录里做完整（加许可注释、许可清单、workers.json、SOURCE.md 等），共用的在 shared 里，全部成功后再放进 plugin/view/。
  const stage = join(work, out);
  const assets = join(stage, 'assets');
  await takeFonts(assets, join(shared, 'fonts'));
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
  await mkdir(join(shared, 'licenses'), { recursive: true });
  /** 放一份许可原文，回答清单里指着它的链接。 */
  const keep = async (name, text, ext) => {
    const copy = licenseName(name, text, ext);
    await writeFile(join(shared, 'licenses', copy), text);
    return `[${copy}](../../licenses/${copy})`;
  };
  for (const name of Object.keys(bundled).sort()) {
    const dir = bundled[name];
    const meta = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    const entries = await readdir(dir);
    const file = entries.find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry)) ?? entries.find((entry) => /^licen[cs]e-mit(\.(md|txt))?$/i.test(entry));
    if (!file) throw new Error(`产物里有 ${name} 的代码或资源，但找不到它的许可文件`);
    let text = await readFile(join(dir, file), 'utf8');
    let note = '';
    if (name === 'vite') {
      text = viteLicense(text);
      note = '（只留进了产物的几段）';
    }
    // Vite 的 modulepreload polyfill 改编自 es-module-shims，Vite 的许可文件里没有它的声明，补在后面。
    if (name === 'vite' && polyfill && !text.includes('es-module-shims')) {
      text += ES_MODULE_SHIMS_NOTICE;
      note = '（只留进了产物的几段，末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明）';
    }
    licenseRows.push(`| \`${name}\` | ${meta.version} | ${meta.license}${note} | ${await keep(name, text)} |`);
  }
  // OA 自己的包里只有 wasm-wb-geom 带着第三方代码（预编译的 WASM），声明见它旁边的 THIRD-PARTY-NOTICES.md。
  if (oa.includes('wasm-wb-geom')) {
    const link = await keep('wasm-wb-geom__THIRD-PARTY-NOTICES', await readFile(join(vendor, WASM_NOTICES), 'utf8'), 'md');
    licenseRows.push(`| \`@openartifactsai/wasm-wb-geom\` 里预编译的 WASM：Rust 标准库、wasm-bindgen 等 | 见原文 | MIT OR Apache-2.0 | ${link} |`);
  }
  await writeFile(join(stage, 'licenses', 'README.md'), `# 第三方许可

编辑器产物（\`plugin/view/${view}/assets/\`，字体在 \`plugin/view/fonts/\`）里带着下面这些${carried}许可原文在 \`plugin/view/licenses/\`，几个编辑器共用一份，由 \`scripts/build-editor.mjs\` 按构建时真正进了产物的包复制；文件名末尾是内容的散列。

Open Artifacts 本身的许可、声明和改动见 \`plugin/lib/oa/\` 的 \`LICENSE\`、\`NOTICE\`、\`CHANGES.md\`。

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
  if (workers.size > 0) await writeFile(join(stage, 'workers.json'), JSON.stringify([...workers].sort().map((file) => `assets/${file}`), null, 2) + '\n');
  await writeFile(join(stage, 'SOURCE.md'), `# 来源

${about}

| 项 | 值 |
| --- | --- |
| 源码 | \`vendor/open-artifacts/\`：起点是上游 Release 0.26.3（提交 \`${SOURCE_COMMIT}\`），之后由本仓库直接修改，见 \`vendor/open-artifacts/SOURCE.md\` |
| 改动 | 全文在仓库的 \`vendor/open-artifacts/CHANGES.md\`；插件里只带摘要 \`plugin/lib/oa/CHANGES.md\` |
| 构建依赖 | \`${build}/package.json\`、\`${build}/package-lock.json\`${locked} |
| 构建 | \`${EDITOR}/vite.config.ts\`${like} |

${workers.size > 0 ? `- \`workers.json\` 是构建脚本列出的 Worker 脚本，宿主代码据此改用 blob 地址起 Worker。
` : ''}- OA 的 \`LICENSE\`、\`NOTICE\` 在 \`plugin/lib/oa/\`；字体在 \`plugin/view/fonts/\`；产物里${extras}在 \`plugin/view/licenses/\`，清单见 \`licenses/README.md\`。这几样整个插件只放一份。
- \`assets/\` 下每个 .js、.css 开头有一段 \`/*!\` 许可证注释。
- 重新生成：\`node scripts/build-editor.mjs${again}\`。
`);
  // 全部做完才动 plugin/：上面任何一步失败，旧产物保持原样。共用的先放进去（只添），编辑器目录换过来时要的都在了。
  const used = {};
  for (const kind of SHARED) used[kind] = await share(join(shared, kind), join(root, 'plugin', 'view', kind));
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
  if (fixtures) await copyFixtures(work, join(root, fixtures));
  console.log(`已构建到 ${target}（起点 OA ${SOURCE_COMMIT.slice(0, 8)}，改动见 vendor/open-artifacts/CHANGES.md，Worker ${workers.size} 个）`);
  return used;
}

async function main(wanted) {
  if (wanted && !Object.hasOwn(EDITORS, wanted)) throw new Error(`没有这个编辑器：${wanted}（${Object.keys(EDITORS).join('、')}）`);
  const done = await Promise.allSettled((wanted ? [wanted] : Object.keys(EDITORS)).map((name) => buildEditor(EDITORS[name])));
  for (const one of done) if (one.status === 'rejected') throw one.reason;
  if (wanted) return;
  for (const kind of SHARED) await prune(join(root, 'plugin', 'view', kind), new Set(done.flatMap((one) => one.value[kind])));
}
// 单测只引用上面几个函数，不构建。
if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) await main(process.argv[2]);
