// 整个插件只放一份的东西。几个编辑器共用的代码、字体和许可（plugin/view/shared/、fonts/、licenses/）：产物里指着的都在、没有多余的、各编辑器不再自己带一份；
// 改动清单包里只带摘要（plugin/lib/oa/CHANGES.md）；
// 构建脚本把一套产物换进来的那一步：要么全换、要么一个都不换。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { licenseName, swap } from '../scripts/build-editor.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

const VIEW = join(PLUGIN, 'view');
const EDITORS = ['editor', 'editor-markdown', 'editor-html', 'editor-tune', 'editor-image', 'editor-model'];
const list = async (dir) => (await readdir(dir)).sort();

test('六个编辑器的样式都指着共用的七个字体，一个不多一个不少；自己的目录里没有字体', async () => {
  const fonts = (await list(join(VIEW, 'fonts'))).map((name) => `fonts/${name}`);
  assert.equal(fonts.length, 7);
  for (const editor of EDITORS) {
    const files = await readdir(join(VIEW, editor), { recursive: true });
    assert.deepEqual(files.filter((name) => /\.(woff2?|ttf|otf)$/.test(name)), [], editor);
    const css = files.filter((name) => name.endsWith('.css'));
    assert.equal(css.length, 1, editor);
    const text = await readFile(join(VIEW, editor, css[0]), 'utf8');
    const used = [...text.matchAll(/url\(([^)]*\.woff2)\)/g)].map(([, url]) => normalize(join(editor, 'assets', url)));
    assert.deepEqual(used.sort(), fonts, editor);
  }
});

test('六个编辑器都用到的代码只有 shared/ 里一份：入口页预先载入的就是入口静态引的那几块，没有没人引的；用到才载入的只有列着的那几块', async () => {
  const chunks = (await list(join(VIEW, 'shared'))).filter((name) => name.endsWith('.js'));
  const importsOf = async (file) => [...(await readFile(join(VIEW, file), 'utf8')).matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[^"';()]*?from\s*)?["'](\.[^"']+)["']/g)].map(([, to]) => normalize(join(file, '..', to)));
  const used = new Set();
  const entries = new Map();
  for (const editor of EDITORS) {
    const html = await readFile(join(VIEW, editor, 'index.html'), 'utf8');
    const [entry] = [...html.matchAll(/<script type="module"[^>]* src="([^"]+)"/g)].map(([, src]) => normalize(join(editor, src)));
    entries.set(editor, entry);
    const ahead = [...html.matchAll(/<link rel="modulepreload"[^>]* href="([^"]+)"/g)].map(([, href]) => normalize(join(editor, href)));
    const needs = new Set();
    const walk = async (file) => { for (const one of await importsOf(file)) if (!needs.has(one)) { needs.add(one); await walk(one); } };
    await walk(entry);
    assert.ok(needs.size >= 1, editor);
    assert.deepEqual([...ahead].sort(), [...needs].sort(), editor);
    for (const one of needs) used.add(one);
  }
  // 用到才取的那几块（白板大卡里画文档、画白板的）：从上面这些里面 import() 过去的，它们自己引的也得已经在了。
  // 只有一个编辑器用的那块在它自己的目录里，可以引它自己的入口。
  const later = new Set();
  const follow = async (file) => {
    for (const [, to] of (await readFile(join(VIEW, file), 'utf8')).matchAll(/\bimport\(["'`](\.[^"'`]+)["'`]\)/g)) {
      const one = normalize(join(dirname(file), to));
      if (used.has(one) || later.has(one)) continue;
      later.add(one);
      for (const need of await importsOf(one)) assert.ok(used.has(need) || need === entries.get(one.split('/')[0]), `${one} 引的 ${need} 编辑器自己也要用，不多取`);
      await follow(one);
    }
  };
  for (const one of [...used]) await follow(one);
  for (const editor of EDITORS) for (const name of (await list(join(VIEW, editor, 'assets'))).filter((name) => name.endsWith('.js'))) await follow(join(editor, 'assets', name));
  assert.deepEqual([...later].map((name) => name.replace(/-[\w-]{8}\.js$/, '')).sort(), ['editor/assets/board-face', 'shared/figures', 'shared/markdown', 'shared/mermaid']);
  assert.deepEqual([...used, ...later].filter((name) => name.startsWith('shared/')).sort(), chunks.map((name) => `shared/${name}`));
});

test('许可清单整个插件一份：指着的原文都在，文件名对得上内容，没有没人列的；每个包写着进了哪几个目录', async () => {
  const files = (await list(join(VIEW, 'licenses'))).filter((name) => name !== 'README.md');
  const rows = (await readFile(join(VIEW, 'licenses', 'README.md'), 'utf8')).split('\n').filter((line) => /^\| `/.test(line));
  const used = new Set();
  const places = new Map();
  for (const row of rows) {
    const [, pack, where, name, link] = /^\| `([^`]+)`.*\| ([^|]+) \| \[([^\]]+)\]\(([^)]+)\) \|$/.exec(row);
    assert.equal(link, name);
    const [, kept, ext] = /^(.+)-[0-9a-f]{8}\.(\w+)$/.exec(name);
    assert.equal(name, licenseName(kept, await readFile(join(VIEW, 'licenses', name), 'utf8'), ext));
    used.add(name);
    const dirs = [...where.matchAll(/`([^`]+)\/`/g)].map(([, dir]) => dir);
    assert.ok(dirs.length > 0 && dirs.every((dir) => [...EDITORS, 'shared', 'fonts', 'mermaid'].includes(dir)), pack);
    places.set(pack, dirs);
  }
  assert.deepEqual(files, [...used].sort());
  assert.deepEqual(['react', 'markdown-it', '@fontsource-variable/inter', '@openartifactsai/wasm-wb-geom'].map((name) => places.get(name)), [['shared'], ['shared'], ['fonts'], ['editor']]);
  assert.deepEqual(['mermaid', 'langium', 'chevrotain', 'katex', 'heap'].map((name) => places.get(name)), Array(5).fill(['mermaid']));
  assert.deepEqual(places.get('tailwindcss'), [...EDITORS, 'shared'], '样式都是它出的');
  for (const editor of EDITORS) assert.deepEqual((await list(join(VIEW, editor))).filter((name) => name === 'licenses'), [], editor);
  for (const name of ['LICENSE', 'NOTICE', 'CHANGES.md']) await readFile(join(PLUGIN, 'lib', 'oa', name)); // 编辑器的说明和许可注释指着这三份
});

test('画图用的 Mermaid 只放压过的一份，和 vendor/ 里的一样，解开就是发布的那一份', async () => {
  assert.deepEqual(await list(join(VIEW, 'mermaid')), ['mermaid.js.br']);
  const [packed, source] = await Promise.all([join(VIEW, 'mermaid'), join(PLUGIN, '..', 'vendor', 'mermaid')].map((dir) => readFile(join(dir, 'mermaid.js.br'))));
  assert.ok(packed.equals(source));
  const readme = await readFile(join(PLUGIN, '..', 'vendor', 'mermaid', 'README.md'), 'utf8');
  assert.ok(readme.includes(createHash('sha256').update(brotliDecompressSync(packed)).digest('hex')));
});

test('包里的改动清单是摘要：仓库全文开头那一段，一个字不差，再指到全文；产物指着它的地方都还在', async () => {
  const full = await readFile(join(PLUGIN, '..', 'vendor', 'open-artifacts', 'CHANGES.md'), 'utf8');
  const packed = await readFile(join(PLUGIN, 'lib', 'oa', 'CHANGES.md'), 'utf8');
  const head = full.slice(0, full.indexOf('\n## ')).trimEnd();
  assert.ok(packed.startsWith(`${head}\n`));
  assert.match(packed.slice(head.length), /全文在公开仓库 .*vendor\/open-artifacts\/CHANGES\.md/);
  assert.ok(Buffer.byteLength(packed) < 4096, '开头那一段长了，改动要记在按日期的小节里');
  for (const words of ['d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954', 'Apache-2.0', '// 已修改（Coda Artifacts）']) assert.ok(packed.includes(words), words);
  for (const dir of [...EDITORS.map((editor) => `${editor}/assets`), 'shared']) {
    const names = (await readdir(join(VIEW, dir))).filter((file) => /\.(js|css)$/.test(file));
    assert.ok(names.length > 0, dir);
    for (const name of names) {
      assert.match((await readFile(join(VIEW, dir, name), 'utf8')).slice(0, 400), /^\/\*! Open Artifacts[\s\S]*已修改[\s\S]*plugin\/lib\/oa\/ 的 LICENSE、NOTICE、CHANGES\.md/, `${dir}/${name}`);
    }
  }
});

const put = async (dir, files) => {
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
};
const read = async (dir) => Object.fromEntries(await Promise.all((await list(dir)).map(async (name) => [name, await readFile(join(dir, name), 'utf8')])));

test('同一个包的许可换了内容，文件名跟着换', () => {
  const [old, next] = [licenseName('@a/b', '2024'), licenseName('@a/b', '2026')];
  assert.match(old, /^a__b-[0-9a-f]{8}\.txt$/);
  assert.notEqual(old, next);
  assert.equal(licenseName('@a/b', '2024'), old);
});

test('一套产物要么全换、要么一个都不换：中途哪个没换成，换过的退回去；没人用的旧文件跟着旧目录走', async () => {
  const dir = await tempDir();
  const [from, to] = [join(dir, 'from'), join(dir, 'to')];
  const fill = async (root, word, names) => { for (const name of names) await put(join(root, name), { file: `${word} ${name}`, [word]: '' }); };
  await fill(from, '新', ['a', 'b']);
  await fill(to, '旧', ['a', 'c', 'host']);
  await assert.rejects(swap(from, to, ['a', 'b', 'c']), { code: 'ENOENT' }); // 新的里没有 c
  assert.deepEqual([await list(from), await list(to)], [['a', 'b'], ['a', 'c', 'host']]);
  for (const [root, word, name] of [[from, '新', 'a'], [from, '新', 'b'], [to, '旧', 'a'], [to, '旧', 'c']]) assert.deepEqual(await read(join(root, name)), { file: `${word} ${name}`, [word]: '' });
  await fill(from, '新', ['c']);
  await swap(from, to, ['a', 'b', 'c']);
  assert.deepEqual([await list(from), await list(to)], [[], ['a', 'b', 'c', 'host']]);
  assert.deepEqual(await read(join(to, 'c')), { file: '新 c', 新: '' });
  assert.deepEqual(await read(join(to, 'host')), { file: '旧 host', 旧: '' });
});
