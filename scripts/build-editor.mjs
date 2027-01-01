// 从 vendor/open-artifacts/ 的源码构建六个编辑器：白板（plugin/view/editor/）、文档（plugin/view/editor-markdown/）、网页（plugin/view/editor-html/）、参数页（plugin/view/editor-tune/）、图片（plugin/view/editor-image/）和三维（plugin/view/editor-model/）。
// 用法：node scripts/build-editor.mjs，总是六个一起。它们一次打包（build/bundle.mjs），都用到的代码只出一份，在 plugin/view/shared/。加一个编辑器：EDITORS 里加一行。
// 1. 在 .cache/editor-build/ 组装工作副本：vendor 里的包和 tsconfig.json，加 build/ 的 package.json、package-lock.json、bundle.mjs。
//    vendor/open-artifacts/ 就是我们维护的源码（起点是上游 0.26.3，改动见 vendor/open-artifacts/CHANGES.md），直接构建，不打补丁。
// 2. 安装构建依赖（npm ci --ignore-scripts，版本见 build/package-lock.json），把 @openartifactsai/* 链接到工作副本的 packages/。
//    再核对编译好的批注样式是不是照现在的源码出的，过期就构建失败。
// 3. 打包，做成一整套（DIRS 那几个目录）：
//    - 每个 .js、.css 开头加一段许可证注释（LICENSE_BANNER，/*! 开头，压缩器和以后的工具都不删）：出处、Apache-2.0、已修改；
//    - OA 的 LICENSE、NOTICE 和改动清单的摘要在 plugin/lib/oa/（build-board-core.mjs 放的），整个插件一份；
//    - 第三方许可原文在 plugin/view/licenses/，那里的 README.md 列出包、版本、许可、进了哪几个目录、原文在哪。按真正进了产物的 node_modules 包列
//      （JS 模块有代码留下的，主线程和 Worker 都算；字体等资源按它的来源文件；Vite 注入的虚拟模块算在 vite 名下，只留进了产物的那几段，见 viteLicense），
//      再加上 Tailwind 出的样式，用到 wasm-wb-geom 就带上它预编译 WASM 的第三方声明。有模块认不出许可来源、或找不到许可文件，就构建失败。
//    - 画图用的 Mermaid 不打包：vendor/mermaid/ 里压过的那份核对过散列，原样抄到 plugin/view/mermaid/，它带着的第三方包列进同一份许可清单。
// 4. 写 workers.json：产物里 `new Worker(new URL(...))` 起的 Worker 脚本。插件视图里只有 blob 地址的 Worker 起得来，
//    宿主代码（view/host/shims.mjs）在编辑器加载前按这份清单取到脚本内容，改用 blob 地址起。
//    所以每个脚本必须是不依赖其他文件的经典脚本（Vite 的 Worker 默认打成 IIFE，wasm 内联）；不是就构建失败。
//    核对过的脚本用 brotli 压成 .br 放（插件包有大小上限）。清单里每项是 { name, hash（内容的 SHA-256 前 12 位） }；页面解不开这种压法，
//    照 `libs/own/<hash>/<name>` 向模块取解开的（lib/libs.mjs），Mermaid 那份也一样。
// 5. 另抄几个 CodeMirror 的文件给单测（test/support/codemirror/，见 FIXTURES）。
// 可重复运行：每次先清空工作副本；这一套在工作副本里做完整后才换进 plugin/view/，中途失败旧产物不动。
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

const SOURCE_COMMIT = 'd1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954';
const root = fileURLToPath(new URL('..', import.meta.url));
const vendor = join(root, 'vendor', 'open-artifacts');

// 产物放在 plugin/view/ 下的哪里 → source：编辑器的包（packages/ 下）；what：SOURCE.md 里怎么称呼它。
const EDITORS = {
  editor: { source: 'whiteboard-editor', what: '白板编辑器' },
  'editor-markdown': { source: 'markdown-editor', what: '文档（Markdown）编辑器' },
  'editor-html': { source: 'html-editor', what: '网页（.html）编辑器' },
  'editor-tune': { source: 'tune-editor', what: '参数页（.tune）' },
  'editor-image': { source: 'image-editor', what: '图片编辑器' },
  'editor-model': { source: 'model-editor', what: '三维编辑器' },
};
/** plugin/view/ 下由这里出的目录，每次整套换掉。 */
const DIRS = [...Object.keys(EDITORS), 'shared', 'mermaid', 'fonts', 'licenses'];

// 单测不装依赖：撤销历史用的几个文件从同一份锁定的依赖里原样抄一份给它。
const FIXTURES_DIR = 'test/support/codemirror';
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

由 \`scripts/build-editor.mjs\` 从文档编辑器锁定的依赖里原样抄来，不要手改。只给单测用（\`test/support/headless-markdown.mjs\`、\`test/support/markdown-tools.mjs\`），不进插件。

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

/** 许可原文叫什么：包名加内容的散列。 */
export const licenseName = (name, text, ext = 'txt') => `${name.replace(/^@/, '').replace('/', '__')}-${createHash('sha256').update(text).digest('hex').slice(0, 8)}.${ext}`;

// 文档里画图用的 Mermaid（见 vendor/mermaid/README.md）：解开后的散列，和发布的那一份一样。
const MERMAID_SHA256 = '581ed7d74bd9048d0e3a91363927d72ef22942d7722546b27f7cc29e35390eb8';
const mermaid = join(root, 'vendor', 'mermaid');
async function copyMermaid(stage) {
  const packed = await readFile(join(mermaid, 'mermaid.js.br'));
  if (createHash('sha256').update(brotliDecompressSync(packed)).digest('hex') !== MERMAID_SHA256) throw new Error('vendor/mermaid/mermaid.js.br 解开后和记着的散列对不上');
  await mkdir(join(stage, 'mermaid'), { recursive: true });
  await writeFile(join(stage, 'mermaid', 'mermaid.js.br'), packed);
}

/** 把 `from` 里的 `names` 几个目录换进 `to`，要么全换、要么一个都不换：中途哪个没换成，已经换了的退回去。 */
export async function swap(from, to, names) {
  const undo = [];
  const old = (name) => join(to, `${name}.bak-${process.pid}`);
  try {
    for (const name of names) {
      const had = await rename(join(to, name), old(name)).then(() => true, (error) => (error.code === 'ENOENT' ? false : Promise.reject(error)));
      if (had) undo.push(() => rename(old(name), join(to, name)));
      await rename(join(from, name), join(to, name));
      undo.push(() => rename(join(to, name), join(from, name)));
    }
  } catch (error) {
    for (const back of undo.reverse()) await back();
    throw error;
  }
  for (const name of names) await rm(old(name), { recursive: true, force: true });
}

/** 产物里的 .js、.css：[从 `stage` 数起的路径]。 */
async function codeIn(stage) {
  return (await readdir(stage, { recursive: true })).filter((name) => /\.(js|css)$/.test(name)).sort();
}

/** 第三方许可：原文和清单放进 `stage`/licenses/。`bundled` 是 bundle.mjs 记下的。 */
async function writeLicenses(work, stage, { packages, oa, polyfill, unknown }) {
  if (unknown.length > 0) throw new Error(`产物里有认不出许可来源的模块：${unknown.join('、')}`);
  // Tailwind 生成的样式不是模块：样式文件都是它出的；作为字符串在 JS 里的，从它自带的许可注释认出来。
  for (const name of await codeIn(stage)) {
    if (!name.endsWith('.css') && !(await readFile(join(stage, name), 'utf8')).includes('tailwindcss v')) continue;
    const one = (packages.tailwindcss ??= { dir: join(work, 'node_modules', 'tailwindcss'), into: [] });
    const [into] = name.split('/');
    if (!one.into.includes(into)) one.into.push(into);
  }
  const dir = join(stage, 'licenses');
  await mkdir(dir, { recursive: true });
  const rows = [];
  const keep = async (name, text, ext) => {
    const copy = licenseName(name, text, ext);
    await writeFile(join(dir, copy), text);
    return `[${copy}](${copy})`;
  };
  const places = (into) => DIRS.filter((one) => into.includes(one)).map((one) => `\`${one}/\``).join('、');
  for (const name of Object.keys(packages).sort()) {
    const { dir: from, into } = packages[name];
    const meta = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'));
    const entries = await readdir(from);
    const file = entries.find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry)) ?? entries.find((entry) => /^licen[cs]e-mit(\.(md|txt))?$/i.test(entry));
    if (!file) throw new Error(`产物里有 ${name} 的代码或资源，但找不到它的许可文件`);
    let text = await readFile(join(from, file), 'utf8');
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
    rows.push(`| \`${name}\` | ${meta.version} | ${meta.license}${note} | ${places(into)} | ${await keep(name, text)} |`);
  }
  // 我们自己的包里只有 wasm-wb-geom 带着第三方代码（预编译的 WASM），声明见它旁边的 THIRD-PARTY-NOTICES.md。
  if (oa['wasm-wb-geom']) {
    const link = await keep('wasm-wb-geom__THIRD-PARTY-NOTICES', await readFile(join(vendor, WASM_NOTICES), 'utf8'), 'md');
    rows.push(`| \`@openartifactsai/wasm-wb-geom\` 里预编译的 WASM：Rust 标准库、wasm-bindgen 等 | 见原文 | MIT OR Apache-2.0 | ${places(oa['wasm-wb-geom'])} | ${link} |`);
  }
  const copies = new Map(); // 原文 → 留的那一份：Mermaid 带着的几十个包里内容一样的很多
  for (const { name, version, license, file } of JSON.parse(await readFile(join(mermaid, 'packages.json'), 'utf8'))) {
    const text = await readFile(join(mermaid, 'licenses', file), 'utf8');
    if (!copies.has(text)) copies.set(text, await keep(name, text));
    rows.push(`| \`${name}\` | ${version} | ${license} | \`mermaid/\` | ${copies.get(text)} |`);
  }
  await writeFile(join(dir, 'README.md'), `# 第三方许可

几个编辑器的产物里带着下面这些第三方包的代码或资源（字体），包括 Vite 注入的代码和预编译 WASM 里的第三方代码。「在哪」是 \`plugin/view/\` 下的哪几个目录，\`shared/\` 是几个编辑器都用到的，\`mermaid/\` 是画图用的 Mermaid 和它自己打包的那些（清单见仓库的 \`vendor/mermaid/\`）。原文就在本目录，由 \`scripts/build-editor.mjs\` 按构建时真正进了产物的包复制；文件名末尾是内容的散列。

Open Artifacts 本身的许可、声明和改动见 \`plugin/lib/oa/\` 的 \`LICENSE\`、\`NOTICE\`、\`CHANGES.md\`。

| 包 | 版本 | 许可 | 在哪 | 原文 |
| --- | --- | --- | --- | --- |
${rows.join('\n')}
`);
}

/** Worker 脚本的清单（见文件头第 4 步），写进白板的目录。 */
async function writeWorkers(stage) {
  const workers = new Set();
  for (const name of await codeIn(stage)) {
    for (const [, file] of (await readFile(join(stage, name), 'utf8')).matchAll(/new Worker\(new URL\(""\+new URL\("([^"]+)",import\.meta\.url\)/g)) {
      if (!name.startsWith('editor/')) throw new Error(`${name} 里起了 Worker：只有白板的外壳会先把 Worker 脚本取好`);
      workers.add(file);
    }
  }
  const list = [];
  for (const file of [...workers].sort()) {
    const path = join(stage, 'editor', 'assets', file);
    const whole = await readFile(path, 'utf8');
    const source = whole.slice(LICENSE_BANNER.length);
    if (!source.startsWith('(function(){') || source.includes('import.meta')) throw new Error(`Worker 脚本 assets/${file} 不是单文件经典脚本，不能用 blob 地址起`);
    const bytes = Buffer.from(whole);
    await writeFile(`${path}.br`, brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
    list.push({ name: file, hash: createHash('sha256').update(bytes).digest('hex').slice(0, 12) });
    await rm(path);
  }
  await writeFile(join(stage, 'editor', 'workers.json'), JSON.stringify(list, null, 2) + '\n');
  return workers.size;
}

const sourceText = (what, view, source) => `# 来源

本目录是${what}的构建产物，由 \`scripts/build-editor.mjs\` 从本仓库的源码构建，不要手改。${view === 'editor' ? '白板编辑器来自' : '里面用到'} [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的代码，在上游之上改过，改动见 \`plugin/lib/oa/CHANGES.md\`。

| 项 | 值 |
| --- | --- |
| 源码 | \`vendor/open-artifacts/packages/\`${source ? `，入口 \`${source}/\`` : ''}：起点是上游 Release 0.26.3（提交 \`${SOURCE_COMMIT}\`），之后由本仓库直接修改，见 \`vendor/open-artifacts/SOURCE.md\` |
| 改动 | 全文在仓库的 \`vendor/open-artifacts/CHANGES.md\`；插件里只带摘要 \`plugin/lib/oa/CHANGES.md\` |
| 构建依赖 | \`build/package.json\`、\`build/package-lock.json\` |
| 打包 | \`build/bundle.mjs\`：几个编辑器一次打包，都用到的 JS 在 \`plugin/view/shared/\` |

${view === 'editor' ? `- \`workers.json\` 是构建脚本列出的 Worker 脚本（名字和内容哈希），用 brotli 压着放（\`.js.br\`）；宿主代码据此向模块取解开的，改用 blob 地址起 Worker。
` : ''}- 整个插件只放一份的：OA 的 \`LICENSE\`、\`NOTICE\` 在 \`plugin/lib/oa/\`；字体在 \`plugin/view/fonts/\`；第三方代码的许可原文和清单在 \`plugin/view/licenses/\`，见那里的 \`README.md\`。
- 每个 .js、.css 开头有一段 \`/*!\` 许可证注释。
- 重新生成：\`node scripts/build-editor.mjs\`。
`;

async function main() {
  const work = join(root, '.cache', 'editor-build');
  const stage = join(work, 'dist');
  const run = (command, args) => new Promise((resolve, reject) => {
    spawn(command, args, { cwd: work, stdio: 'inherit' }).once('error', reject)
      .once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} 的退出码是 ${code}`))));
  });

  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await cp(join(vendor, 'packages'), join(work, 'packages'), { recursive: true });
  await cp(join(vendor, 'tsconfig.json'), join(work, 'tsconfig.json'));
  for (const name of ['package.json', 'package-lock.json', 'bundle.mjs']) await cp(join(root, 'build', name), join(work, name));

  await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  await mkdir(join(work, 'node_modules', '@openartifactsai'), { recursive: true });
  for (const dir of await readdir(join(work, 'packages'))) {
    const { name } = JSON.parse(await readFile(join(work, 'packages', dir, 'package.json'), 'utf8'));
    await symlink(join('..', '..', 'packages', dir), join(work, 'node_modules', name));
  }

  // 批注和调整面板的样式是编译好、一起提交的一份（comments-css.ts）。改了样式、合了分支却没重出，界面上就悄悄少几条，所以过期就构建失败。
  await run(process.execPath, [join(work, 'packages/editor-kit/scripts/build-comments-css.mjs'), '--check']);
  await run(process.execPath, [join(work, 'bundle.mjs'), JSON.stringify({ editors: Object.fromEntries(Object.entries(EDITORS).map(([view, { source }]) => [view, source])), out: stage })]);

  for (const name of await codeIn(stage)) await writeFile(join(stage, name), LICENSE_BANNER + (await readFile(join(stage, name), 'utf8')));
  for (const [view, { source, what }] of Object.entries(EDITORS)) {
    // 入口页打包时在 <包名>/ 下，和 <view>/ 同一层：挪过来，指着自己目录的写短。
    await writeFile(join(stage, view, 'index.html'), (await readFile(join(stage, source, 'index.html'), 'utf8')).replaceAll(`"../${view}/`, '"./'));
    await rm(join(stage, source), { recursive: true });
    await writeFile(join(stage, view, 'SOURCE.md'), sourceText(what, view, source));
  }
  await writeFile(join(stage, 'shared', 'SOURCE.md'), sourceText('几个编辑器都用到的那部分代码', 'shared', null));
  await copyMermaid(stage);
  await writeLicenses(work, stage, JSON.parse(await readFile(join(work, 'bundled.json'), 'utf8')));
  const workers = await writeWorkers(stage);
  const extra = (await readdir(stage)).filter((name) => !DIRS.includes(name));
  if (extra.length > 0) throw new Error(`产物里多出来没地方放的：${extra.join('、')}`);

  await swap(stage, join(root, 'plugin', 'view'), DIRS);
  await copyFixtures(work, join(root, FIXTURES_DIR));
  console.log(`已构建到 plugin/view/ 的 ${DIRS.join('、')}（起点 OA ${SOURCE_COMMIT.slice(0, 8)}，改动见 vendor/open-artifacts/CHANGES.md，Worker ${workers} 个）`);
}
// 单测只引用上面几个函数，不构建。
if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) await main();
