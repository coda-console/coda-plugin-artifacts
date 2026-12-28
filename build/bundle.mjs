// 几个编辑器一次打包。scripts/build-editor.mjs 把它抄进工作副本、在那里跑（vite、tailwind 都从那里的 node_modules 取），不单独用。
// 用法：node bundle.mjs '<JSON>'，{ editors: { <plugin/view/ 下的目录名>: <packages/ 下的包名> }, out: 产物放哪 }。
// 出来的 out/ 和 plugin/view/ 一个摆法：各编辑器自己的 JS、CSS 在 <目录名>/assets/（用到才取、从它自己包里起头的那几块也在），几个编辑器都用到的 JS 在 shared/，字体在 fonts/，入口页在 <包名>/index.html；
// Worker 是单文件经典脚本，留在白板自己的 editor/assets/。
// 另写 bundled.json：packages：进了产物的 node_modules 包（名字 → { dir: 它在哪, into: 进了哪几个目录 }），Vite 注入的虚拟模块（\0vite/*.js，以及 Vite 内置的
// @rollup/plugin-commonjs 的 \0commonjsHelpers.js，它的许可在 Vite 的 LICENSE.md 里）算在 vite 名下；oa：我们自己的包（packages/ 下的目录名 → 进了哪几个目录）；
// polyfill：产物里有 Vite 的 modulepreload polyfill；unknown：认不出来源的模块。
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';

const { editors, out } = JSON.parse(process.argv[2]);
const packages = fileURLToPath(new URL('./packages/', import.meta.url));
const vite = fileURLToPath(new URL('./node_modules/vite', import.meta.url));
const found = { packages: {}, oa: {}, polyfill: false, unknown: [] };

/** 模块 `id` 有代码（或资源）进了产物里的 `file`。 */
function note(id, file) {
  const path = id.replace(/^\0/, '').replace(/\?.*$/, '');
  const [place] = file.split('/');
  const add = (into) => { if (!into.includes(place)) into.push(place); };
  const from = (name, dir) => add((found.packages[name] ??= { dir, into: [] }).into);
  const installed = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(path);
  if (installed) from(installed[2], installed[1]);
  else if (path.startsWith(packages)) {
    add(found.oa[path.slice(packages.length).split('/')[0]] ??= []);
  } else if (/^vite\/[\w-]+\.js$/.test(path) || path === 'commonjsHelpers.js') {
    from('vite', vite);
    if (path === 'vite/modulepreload-polyfill.js') found.polyfill = true;
  } else if (!found.unknown.includes(id)) found.unknown.push(id);
}

const styles = {}; // 编辑器的目录名 → 它引的样式文件，照先后
const record = {
  name: 'coda-artifacts-bundled-packages',
  generateBundle(_, bundle) {
    for (const item of Object.values(bundle)) {
      if (item.type !== 'chunk') {
        for (const file of item.originalFileNames ?? []) note(resolve(packages, file), item.fileName);
        continue;
      }
      for (const [id, info] of Object.entries(item.modules)) if (info.renderedLength > 0) note(id, item.fileName);
      const own = Object.keys(item.modules).filter((id) => id.endsWith('.css'));
      if (own.length === 0) continue;
      if (!item.isEntry) throw new Error(`${item.fileName} 带着自己的样式（${own.join('、')}）：样式要由编辑器的入口引，外壳才开关得了`);
      styles[item.name] = own;
    }
  },
};

/** 用到才取的一块：从哪个编辑器自己的包里起头，就是哪个编辑器的。 */
const ownerOf = (chunk) => Object.entries(editors).find(([, name]) => chunk.facadeModuleId?.startsWith(join(packages, name, '/')))?.[0];

const onwarn = (warning, warn) => {
  // Base UI 的模块写着 "use client"，在只有客户端的产物里没有意义。
  if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
};
const isFont = (name) => /\.woff2?$/.test(name);
const common = { base: './', configFile: false, logLevel: 'warn' };
const target = { emptyOutDir: true, target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 3000 };

await build({
  ...common,
  root: packages,
  plugins: [tailwindcss(), record],
  build: {
    ...target,
    outDir: out,
    rollupOptions: {
      input: Object.fromEntries(Object.entries(editors).map(([view, name]) => [view, join(packages, name, 'index.html')])),
      output: {
        entryFileNames: '[name]/assets/index-[hash].js',
        chunkFileNames: (chunk) => (ownerOf(chunk) ? `${ownerOf(chunk)}/assets/[name]-[hash].js` : 'shared/[name]-[hash].js'),
        assetFileNames({ names: [name] }) {
          if (isFont(name)) return 'fonts/[name]-[hash][extname]';
          const view = name.replace(/\.css$/, '');
          return Object.hasOwn(editors, view) ? `${view}/assets/index-[hash][extname]` : 'shared/[name]-[hash][extname]';
        },
      },
      onwarn,
    },
  },
  worker: { plugins: () => [record], rollupOptions: { output: { entryFileNames: 'editor/assets/[name]-[hash].js' } } },
});

// 样式不许串：一起打包时，Tailwind 从几个编辑器共同的上一层扫类名，别的编辑器用的类就会混进来（ui/src/styles.css 的 source(none) 管着）。
// 所以每份样式再单独出一遍，和一起打包的比，差一个字节都不行。字体的地址两边一样写。
for (const [view, own] of Object.entries(styles)) {
  const ENTRY = '\0styles';
  const [{ output }] = [await build({
    ...common,
    logLevel: 'error', // 该提醒的上面已经说过
    root: join(packages, editors[view]),
    plugins: [tailwindcss(), {
      name: 'coda-artifacts-styles-alone',
      resolveId: (id) => (id === ENTRY ? ENTRY : null),
      load: (id) => (id === ENTRY ? own.map((file) => `import ${JSON.stringify(file)};`).join('\n') : null),
    }],
    build: {
      ...target, write: false, outDir: out,
      rollupOptions: { input: { [view]: ENTRY }, output: { assetFileNames: ({ names: [name] }) => (isFont(name) ? 'fonts/[name]-[hash][extname]' : `${view}/assets/index-[hash][extname]`) }, onwarn },
    },
  })].flat();
  const alone = output.find((item) => item.fileName.endsWith('.css'));
  const dir = join(out, view, 'assets');
  const [together] = (await readdir(dir)).filter((name) => name.endsWith('.css'));
  if (String(alone.source) !== await readFile(join(dir, together), 'utf8')) throw new Error(`${view} 的样式和单独出的不一样：多半是扫到了别的编辑器的类名，看 packages/ui/src/styles.css 的 source(none)`);
}

await writeFile(new URL('./bundled.json', import.meta.url), JSON.stringify(found, null, 2));
