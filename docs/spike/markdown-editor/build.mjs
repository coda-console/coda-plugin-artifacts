// 装固定版本的依赖（只从 npm 官方源，装在 .cache/ 里）并打包。
//   node docs/spike/markdown-editor/build.mjs <输出目录>
// 输出目录里得到 harness.html（验证页）。装过了就不再装（NPM 离线时也能重打）。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const cache = resolve(here, '../../../.cache/markdown-editor');
const out = process.argv[2];
if (!out) throw new Error('用法：node build.mjs <输出目录>');
mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });
const stale = () => !existsSync(join(cache, 'node_modules/esbuild')) || !existsSync(join(cache, 'package-lock.json')) || readFileSync(join(cache, 'package-lock.json'), 'utf8') !== readFileSync(join(here, 'package-lock.json'), 'utf8');
if (stale()) {
  for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(here, name), join(cache, name));
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/'], { cwd: cache, stdio: 'inherit' });
}
const esbuild = createRequire(join(cache, 'package.json'))('esbuild');

/** 打成一段可以直接放进 <script> 的代码。 */
export async function bundle(entry) {
  const result = await esbuild.build({
    entryPoints: [join(here, entry)], bundle: true, minify: true, format: 'iife', write: false,
    nodePaths: [join(cache, 'node_modules')], target: ['safari16', 'chrome110'], charset: 'utf8', legalComments: 'inline',
    // 样子里的面板用的是白板那个 React 组件（vendor 里的源码）；它只从 ui 包里要一个判断输入法的函数。
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    alias: { '@openartifactsai/ui': resolve(here, '../../../vendor/open-artifacts/packages/ui/src/keys.ts') },
  });
  return result.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1');
}

// 验证页带一条只许内联的内容安全策略；样子不带，免得挡住嵌它的那一方注进来的脚本。
const strict = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;
const page = (title, style, script, policy = '') => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${policy}
<title>${title}</title><style>${style}</style></head><body><script>${script}</script></body></html>
`;

writeFileSync(join(out, 'harness.html'), page('验证页', 'body{margin:0;font:15px/1.6 system-ui}.cm-editor{height:600px}', await bundle('harness.mjs'), strict));
if (existsSync(join(here, 'prototype/main.mjs'))) {
  writeFileSync(join(out, 'prototype.html'), page('文档', readFileSync(join(here, 'prototype/style.css'), 'utf8'), await bundle('prototype/main.mjs')));
}
