// 把模块要用的 OA 白板代码（单文件格式的解析与生成、db 文档的拆分与组合、规整、阅读顺序）从 vendor/open-artifacts/ 打包成
// plugin/lib/oa/board-core.mjs，供插件模块（缓冲层的格式转换，plugin/lib/board-format.mjs）在 Node 里直接 import。
// 1. 在 .cache/core-build/ 组装工作副本，做法与 build-editor.mjs 相同：vendor 里的包和 tsconfig.json，加 build/ 的
//    package.json、package-lock.json。vendor/open-artifacts/ 就是我们维护的源码（起点是上游 0.26.3，改动见 CHANGES.md），模块和编辑器用同一份。
// 2. 安装构建依赖（npm ci --ignore-scripts），把 @openartifactsai/* 链接到工作副本的 packages/。
// 3. 用 Vite 的库模式打成一个 ES 模块，不带 sourcemap、文件名固定，打完去掉空白、化简写法（名字不压，见 squeeze.mjs），开头写明来源与许可；附上 OA 的 LICENSE、NOTICE 和改动清单的摘要 CHANGES.md。
//    入口直接引各个源文件，不引包的 index（那样会带进整个白板核心）。阅读顺序要用 wasm-wb-geom（几何，wasm 字节内嵌、同步加载），
//    所以也附上 wasm-wb-geom 预编译 WASM 的第三方声明（vendor 里它旁边的 THIRD-PARTY-NOTICES.md）。
// 4. 另打两份给宿主页（plugin/view/host/capabilities/page.mjs，整页打开的网页）：page-frame.mjs 是隔离框的起跑、口子、防护，page-still.mjs 是静态样子，
//    用到才载入；后一份带着 DOMPurify，附上它的许可原文。和白板的卡片用同一份源码。page-why.mjs、page-tune.mjs 是问到「样子由谁决定」、描出动了哪几处时才送进框里的一段脚本文字。
//    comment-links.mjs 是批注气泡认链接的写法，模块收回话时照同一份认。
//    asks.mjs 是「请助手做」的词表和认词那几个纯函数，格式的适配器、批注和考题都读它。
//    front-matter.mjs 是「开头的元数据块到哪为止」那一条规则：模块、视图、方案的 Worker 都要，所以不放进大的那份。
//    board-rules.mjs 是元素的大小、角度、能不能转和缩、颜色名这些规则（下面的 RULES）：规整和白板都用这几个函数，方案的现成算法（plugin/lib/proposal/kits/board.mjs）
//    也问它们。它要跟着现成算法把源码送进 Worker，视图也直接载入，所以另出一份小的，写成一个自带全部内容的函数。
//    md-headings.mjs 是「Markdown 的标题在第几行、叫什么，`#…` 指哪一处」：模块截文档卡、文档编辑器停到那一处用同一份源码。带着 markdown-it 和它用的几个小库，
//    白板指着标题时才载入；压缩过，真正进了产物的每个包各附一份许可原文。
// 5. 接着跑 build-parse5.mjs：模块用的另一份打包代码（HTML 解析器），一起重建、一起核对。
// 可重复运行，产物逐字节相同。用法：node scripts/build-board-core.mjs
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { SQUEEZED, squeeze } from './squeeze.mjs';

const SOURCE_COMMIT = 'd1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954';
const CORE = 'packages/whiteboard-core/src';
const FRAME = 'packages/editor-kit/src/frame'; // 隔离框的引导脚本和指纹：模块往给出去的网页里加，页面用同一份源码

const root = fileURLToPath(new URL('..', import.meta.url));
const vendor = join(root, 'vendor', 'open-artifacts');
const work = join(root, '.cache', 'core-build');
const target = join(root, 'plugin', 'lib', 'oa');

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

const { build, parseAst, transformWithEsbuild } = await import(pathToFileURL(join(work, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);

// 送进网页里跑的五段，各打成一段自带全部内容、压缩过的脚本文字，算出来是同名的那个函数：
// - frame/inside.ts，收 boot.ts 的 HandLine：模块经 withBoot 的 hand 加进给出去的网页，每份都带着，不超过 34 KB（test/page-serve.test.mjs 核对）；
// - frame/inside-few.ts：描到里面几个字时页面才送进去；
// - frame/inside-band.ts：开始指一处时页面才送进去，管拖着圈一片；
// - frame/inside-why.ts：问到「样子由谁决定」时页面才送进去，不超过 20 KB（test/html-why.test.mjs 核对）。inside-dom.ts 里它用不着的不带（那里标着 #__PURE__）；
// - frame/inside-tune.ts：调整面板要描出动了哪几处时页面才送进去。
// 全局的名字压缩时缩不短，用得最多的两个从外层函数传进去，各写成两个字符。
// 构建不查类型，少引入一个函数也照样打得出来，到网页里一跑才停：这里找叫着却没定义的名字。压缩时只有自己的名字会缩短，所以不分在哪一层定义的也不会认错。
// 语言自带的不用写；用到新的浏览器名字时加进这张表（$w、$d 见下）。
const BROWSER = new Set('$w $d ShadowRoot Node CharacterData Element DocumentFragment Document Range MutationObserver CSSStyleSheet HTMLElement SVGElement HTMLInputElement HTMLTextAreaElement scrollY location matchMedia CSS KeyframeEffect'.split(' '));
function strangers(code) {
  const own = new Set();
  const used = new Set();
  const visit = (node, into) => {
    if (Array.isArray(node)) return node.forEach((one) => visit(one, into));
    if (typeof node?.type !== 'string') return;
    if (node.type === 'Identifier') return void into.add(node.name);
    if (node.type === 'MetaProperty' || node.type === 'BreakStatement' || node.type === 'ContinueStatement') return;
    for (const [key, value] of Object.entries(node)) {
      if ((key === 'property' || key === 'key') && !node.computed || key === 'label') continue;
      visit(value, key === 'params' || key === 'param' || (key === 'id' && node.type !== 'Identifier') ? own : into);
    }
  };
  visit(parseAst(code), used);
  return [...used].filter((name) => !own.has(name) && !(name in globalThis) && !BROWSER.has(name));
}
async function scriptOf(file, name) {
  const [{ output }] = [await build({ configFile: false, root: work, logLevel: 'warn', define: { window: '$w', document: '$d' }, build: { write: false, minify: 'esbuild', target: 'es2022', lib: { entry: join(work, FRAME, file), formats: ['iife'], name: '__hand', fileName: () => 'hand.js' } } })].flat();
  const missing = strangers(output[0].code);
  if (missing.length > 0) throw new Error(`${file} 里叫着没定义的名字：${missing.join('、')}`);
  return JSON.stringify(`(function($w,$d){${output[0].code.trim()}\nreturn typeof __hand==='function'?__hand:__hand.${name};})(window,document)`);
}
await writeFile(join(work, 'hand-script.ts'), `export const HAND_SCRIPT = ${await scriptOf('inside.ts', 'inside')};\n`);

// 方案的现成算法问的规则：来源文件 → 名字。大的那份也导出同一张单子，测试拿两份互相核对。
const RULES = {
  'element-frame.ts': ['frameSize', 'keptCoordinate', 'keptFrame', 'keptSize', 'keptStrokeWidth', 'keptWrap'],
  'schema.ts': ['INK_COLOR_NAMES', 'NOTE_COLORS', 'TEXT_SIZE_PIXEL_RANGE', 'containerTitleBandHeight', 'isResizableElement', 'isRotatableElement', 'normalizeBoardTextSize', 'normalizeTurnDegrees', 'shownTurn', 'textStyleForSize'],
  'stroke-widths.ts': ['strokeWidestFactor'],
  'table.ts': ['tableTotalHeight', 'tableWidth'],
};
const RULES_ENTRY = Object.entries(RULES).map(([file, names]) => `export { ${names.join(', ')} } from './${CORE}/${file}';\n`).join('');
const rulesEntry = join(work, 'board-rules.ts');
await writeFile(rulesEntry, RULES_ENTRY);

const entry = join(work, 'board-core.ts');
await writeFile(entry, `export { BOARD_FILE_FORMAT, BOARD_FILE_VERSION, boardFileJsonReplacer, buildBoardFile, htmlTitleTagFor, parseBoardFile } from './${CORE}/board-file.ts';
export { BOARD_META_PATH, composeBoard, decomposeBoard, toStoredElement } from './${CORE}/codec.ts';
export { normalizeElement, parseBoardContent } from './${CORE}/normalize.ts';
export { ELEMENT_ID_PATTERN, ELEMENT_TYPES, MAX_BOARD_ELEMENTS, MAX_SYNC_RECORD_BYTES, isBoxElement } from './${CORE}/schema.ts';
export { orderElementsForReading } from './${CORE}/reading-order.ts';
export { MAX_ANCHOR_ITEMS, areaAnchorFor, areaCommentLabel, areaLocationFor, commentAnchorMembers, commentAreaCover, encodeCommentAnchor, encodeItemsAnchor, normalizeCommentLabelText } from './${CORE}/comment-anchors.ts';
export { ANCHOR_KIND_LABELS } from './${CORE}/anchors.ts';
export { normalizeImageSource } from './${CORE}/image-source.ts';
export { followedStickers } from './${CORE}/sticker-follow.ts';
export { FLUSH_STYLE, bootScript, withBoot } from './${FRAME}/boot.ts';
export { pageKey, wholeKey } from './${FRAME}/key.ts';
export { HAND_SCRIPT } from './hand-script.ts';
export { cellName, partCell, partText, textParts } from './${CORE}/text/part-text.ts';
export { partLabel, quotedWords } from './${CORE}/text/part-label.ts';
export { elementLayers, layerDrawn, layerPart, onlyLayer, partLayer } from './${CORE}/drawn-svg/layer-part.ts';
export { drawingLayerName } from './${CORE}/drawn-svg/layers.ts';
export { DRAWING_STYLES } from './${CORE}/schema.ts';
export { arrowBoundsBox, elementBounds } from './${CORE}/geometry.ts';
export { indexElementsById } from './${CORE}/arrows/layout.ts';
export { OUTSIDE_CLAIM_JOIN_PX, claimItemsBounds, claimRectGap, unionClaimBoxes } from './${CORE}/claims.ts';
export { fragmentLine } from './packages/protocol/src/link-target.ts';
${RULES_ENTRY}`);

const banner = `// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 ${SOURCE_COMMIT}），
// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。
// 内嵌的 wasm-wb-geom WASM 里有 Rust 标准库、wasm-bindgen 等第三方代码，声明见同目录的 wasm-wb-geom__THIRD-PARTY-NOTICES.md。`;
const out = join(work, 'dist');
await build({
  configFile: false,
  root: work,
  logLevel: 'warn',
  build: {
    outDir: out,
    emptyOutDir: true,
    copyPublicDir: false,
    minify: false,
    sourcemap: false,
    target: 'es2022',
    lib: { entry, formats: ['es'], fileName: () => 'board-core.mjs' },
  },
});

for (const [file, from] of [['page-frame', join(FRAME, 'host.ts')], ['page-still', join(FRAME, 'still.ts')], ['front-matter', 'packages/editor-kit/src/paper/front-matter.ts'], ['asks', 'packages/editor-kit/src/ask/index.ts'], ['comment-links', 'packages/editor-kit/src/collab/cds/comment-links.ts']]) {
  await build({
    configFile: false, root: work, logLevel: 'warn',
    build: { outDir: out, emptyOutDir: false, copyPublicDir: false, minify: false, sourcemap: false, target: 'es2022', lib: { entry: join(work, from), formats: ['es'], fileName: () => `${file}.mjs` } },
  });
}

// 开头的来源与许可注释自己加（Vite 库模式下 rollup 的 output.banner 没有写进产物）。
// 外引在打出来的原样上查：那条正则认行首的 import、export，去了空白以后不一定还在行首。
const checked = async (file) => {
  const code = await readFile(join(out, file), 'utf8');
  const bare = [...code.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map(([, spec]) => spec);
  if (bare.length > 0) throw new Error(`${file} 还引用了别的模块：${bare.join('、')}`);
  return code;
};
const bundle = `${banner}\n${SQUEEZED}\n${await squeeze(transformWithEsbuild, await checked('board-core.mjs'), 'board-core.mjs')}`;
const origin = banner.split('\n').slice(0, 2).join('\n');
// boardRules 的源码会原样送进 Worker（那里没有浏览器的东西，也引不到别的模块），所以整包写在函数里面。
{
  const [{ output }] = [await build({ configFile: false, root: work, logLevel: 'warn', build: { write: false, minify: 'esbuild', target: 'es2022', lib: { entry: rulesEntry, formats: ['iife'], name: '__rules', fileName: () => 'rules.js' } } })].flat();
  const missing = strangers(output[0].code);
  if (missing.length > 0) throw new Error(`board-rules.ts 里叫着没定义的名字：${missing.join('、')}`);
  await writeFile(join(out, 'board-rules.mjs'), `${origin}\nexport function boardRules() {\n${output[0].code.trim()}\nreturn __rules;\n}\n`);
}
// md-headings.mjs：库模式出 ES 模块时不去空白，所以打成一个算出来的值，再把名字导出去。
{
  const used = new Set(); // 真有代码进了产物的包
  const [{ output }] = [await build({
    configFile: false, root: work, logLevel: 'warn',
    plugins: [{
      name: 'used-packages',
      generateBundle(_, chunks) {
        for (const { modules = {} } of Object.values(chunks)) {
          for (const [id, { renderedLength }] of Object.entries(modules)) {
            const name = renderedLength > 0 && /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*\/node_modules\/)/.exec(id)?.[1];
            if (name) used.add(name);
          }
        }
      },
    }],
    build: { write: false, minify: 'esbuild', target: 'es2022', lib: { entry: join(work, 'packages/editor-kit/src/paper/headings.ts'), formats: ['iife'], name: '__headings', fileName: () => 'headings.js' } },
  })].flat();
  const missing = strangers(output[0].code);
  if (missing.length > 0) throw new Error(`paper/headings.ts 里叫着没定义的名字：${missing.join('、')}`);
  const rows = [];
  for (const name of [...used].sort()) {
    const from = join(work, 'node_modules', name);
    const { version, license } = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'));
    const [file, ...others] = (await readdir(from)).filter((one) => /^licen[cs]e/i.test(one));
    if (!file || others.length > 0) throw new Error(`${name} 的许可原文该是哪一份：${[file, ...others].join('、')}`);
    await cp(join(from, file), join(out, `${name.replace('/', '__')}__LICENSE`));
    rows.push(`${name} ${version}（${license}）`);
  }
  await writeFile(join(out, 'md-headings.mjs'), `${origin}\n// 内含 ${rows.join('、')}，没有改过，许可原文见同目录的 <包名>__LICENSE。\n${output[0].code.trim()}\nexport const { headingsOf, placeOf } = __headings;\n`);
}
await writeFile(join(out, 'page-few.mjs'), `${origin}\nexport const FEW_SCRIPT = ${await scriptOf('inside-few.ts', 'few')};\n`);
await writeFile(join(out, 'page-band.mjs'), `${origin}\nexport const BAND_SCRIPT = ${await scriptOf('inside-band.ts', 'band')};\n`);
await writeFile(join(out, 'page-tune.mjs'), `${origin}\nexport const TUNE_SCRIPT = ${await scriptOf('inside-tune.ts', 'tune')};\n`);
await writeFile(join(out, 'page-why.mjs'), `${origin}\nexport const WHY_SCRIPT = ${await scriptOf('inside-why.ts', 'why')};\n`);
for (const [file, more] of [['page-frame.mjs', ''], ['front-matter.mjs', ''], ['asks.mjs', ''], ['comment-links.mjs', ''], ['page-still.mjs', '\n// 内含 DOMPurify（MPL-2.0 或 Apache-2.0，Copyright Cure53 和其他贡献者），没有改过，许可原文见同目录的 dompurify__LICENSE。']]) await writeFile(join(out, file), `${origin}${more}\n${await checked(file)}`);
await cp(join(work, 'node_modules', 'dompurify', 'LICENSE'), join(out, 'dompurify__LICENSE'));
// 先在 Vite 的输出目录里放齐产物和许可文件，全部成功后再替换 plugin/lib/oa/：中途失败旧产物不动。
await writeFile(join(out, 'board-core.mjs'), bundle);
await cp(join(vendor, 'LICENSE'), join(out, 'LICENSE'));
await cp(join(vendor, 'NOTICE'), join(out, 'NOTICE'));
// 改动清单包里只放一页摘要：全文是改源码的流水账，装的人用不上，插件目录又有 10 MiB 的上限。取全文第一个小节之前那一段（起点、许可、改过的文件怎么标），指到全文。
const changes = await readFile(join(vendor, 'CHANGES.md'), 'utf8');
const firstSection = changes.indexOf('\n## ');
if (firstSection < 0) throw new Error('vendor/open-artifacts/CHANGES.md 里找不到第一个小节，切不出摘要');
await writeFile(join(out, 'CHANGES.md'), `${changes.slice(0, firstSection).trimEnd()}

这一份是摘要。逐次改了哪些文件、为什么，全文在公开仓库 [coda-console/coda-plugin-artifacts](https://github.com/coda-console/coda-plugin-artifacts) 的 \`vendor/open-artifacts/CHANGES.md\`。
`);
await cp(join(vendor, 'packages', 'wasm-wb-geom', 'THIRD-PARTY-NOTICES.md'), join(out, 'wasm-wb-geom__THIRD-PARTY-NOTICES.md'));
const backup = `${target}.bak-${process.pid}`;
let backedUp = false;
try {
  await rename(target, backup);
  backedUp = true;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  await rename(out, target);
} catch (error) {
  if (backedUp) await rename(backup, target);
  throw error;
}
if (backedUp) await rm(backup, { recursive: true });
console.log(`已打包到 ${join(target, 'board-core.mjs')}（${Math.round(bundle.length / 1024)} KiB，起点 OA ${SOURCE_COMMIT.slice(0, 8)}，改动见 CHANGES.md）`);
await import('./build-parse5.mjs');
