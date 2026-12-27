// 整个插件只放一份的东西。几个编辑器共用的字体和许可原文（plugin/view/fonts/、plugin/view/licenses/）：产物里指着的都在、没有多余的、各编辑器不再自己带一份；
// 改动清单包里只带摘要（plugin/lib/oa/CHANGES.md）；
// 构建脚本放共用文件的那几步：只添不删，内容不同的各留各的，没人用的才清。
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import test from 'node:test';
import { licenseName, prune, share, takeFonts } from '../scripts/build-editor.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

const VIEW = join(PLUGIN, 'view');
const EDITORS = ['editor', 'editor-markdown', 'editor-html', 'editor-tune'];
const list = async (dir) => (await readdir(dir)).sort();

test('四个编辑器的样式都指着共用的七个字体，一个不多一个不少；自己的目录里没有字体', async () => {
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

test('各编辑器的许可清单指着的原文都在，文件名对得上内容；共用目录里没有没人列的', async () => {
  const used = new Set();
  for (const editor of EDITORS) {
    assert.deepEqual(await list(join(VIEW, editor, 'licenses')), ['README.md'], editor);
    const rows = (await readFile(join(VIEW, editor, 'licenses', 'README.md'), 'utf8')).split('\n').filter((line) => /^\| `/.test(line));
    assert.ok(rows.length >= 10, editor);
    for (const row of rows) {
      const [, name, link] = /\[([^\]]+)\]\(([^)]+)\) \|$/.exec(row);
      assert.equal(normalize(join(editor, 'licenses', link)), `licenses/${name}`);
      const [, kept, ext] = /^(.+)-[0-9a-f]{8}\.(\w+)$/.exec(name);
      assert.equal(name, licenseName(kept, await readFile(join(VIEW, 'licenses', name), 'utf8'), ext));
      used.add(name);
    }
  }
  assert.deepEqual(await list(join(VIEW, 'licenses')), [...used].sort());
  for (const name of ['LICENSE', 'NOTICE', 'CHANGES.md']) await readFile(join(PLUGIN, 'lib', 'oa', name)); // 编辑器的说明和许可注释指着这三份
});

test('包里的改动清单是摘要：仓库全文开头那一段，一个字不差，再指到全文；产物指着它的地方都还在', async () => {
  const full = await readFile(join(PLUGIN, '..', 'vendor', 'open-artifacts', 'CHANGES.md'), 'utf8');
  const packed = await readFile(join(PLUGIN, 'lib', 'oa', 'CHANGES.md'), 'utf8');
  const head = full.slice(0, full.indexOf('\n## ')).trimEnd();
  assert.ok(packed.startsWith(`${head}\n`));
  assert.match(packed.slice(head.length), /全文在公开仓库 .*vendor\/open-artifacts\/CHANGES\.md/);
  assert.ok(Buffer.byteLength(packed) < 4096, '开头那一段长了，改动要记在按日期的小节里');
  for (const words of ['d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954', 'Apache-2.0', '// 已修改（Coda Artifacts）']) assert.ok(packed.includes(words), words);
  for (const editor of EDITORS) {
    const assets = join(VIEW, editor, 'assets');
    for (const name of (await readdir(assets)).filter((file) => /\.(js|css)$/.test(file))) {
      assert.match((await readFile(join(assets, name), 'utf8')).slice(0, 400), /^\/\*! Open Artifacts[\s\S]*已修改[\s\S]*plugin\/lib\/oa\/ 的 LICENSE、NOTICE、CHANGES\.md/, `${editor}/${name}`);
    }
  }
});

const put = async (dir, files) => {
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
};
const read = async (dir) => Object.fromEntries(await Promise.all((await list(dir)).map(async (name) => [name, await readFile(join(dir, name), 'utf8')])));

test('挪字体：地址改成共用目录的，别的字节不动；没有字体什么都不做；别处还提到字体就报错', async () => {
  const dir = await tempDir();
  const assets = await put(join(dir, 'assets'), { 'a.css': 'x{src:url(./i-1.woff2)format("woff2")}y{background:url(./p.png)}', 'a.js': 'let a = 1', 'i-1.woff2': '字体' });
  await takeFonts(assets, join(dir, 'fonts'));
  assert.deepEqual(await read(assets), { 'a.css': 'x{src:url(../../fonts/i-1.woff2)format("woff2")}y{background:url(./p.png)}', 'a.js': 'let a = 1' });
  assert.deepEqual(await read(join(dir, 'fonts')), { 'i-1.woff2': '字体' });
  await takeFonts(assets, join(dir, 'none'));
  await assert.rejects(readdir(join(dir, 'none')), { code: 'ENOENT' });
  for (const files of [{ 'a.js': 'new URL("i-1.woff2", import.meta.url)' }, { 'a.css': 'x{src:url("./i-1.woff2")}' }]) {
    const bad = await put(join(await tempDir(), 'assets'), { ...files, 'i-1.woff2': '字体' });
    await assert.rejects(takeFonts(bad, join(bad, '..', 'fonts')), /i-1\.woff2/);
    assert.ok((await list(bad)).includes('i-1.woff2'), '报错时字体没挪走');
  }
});

test('同一个包锁了两个版本、许可内容不同：各留各的；内容一样是同一份', async () => {
  const [old, next] = [licenseName('@a/b', '2024'), licenseName('@a/b', '2026')];
  assert.match(old, /^a__b-[0-9a-f]{8}\.txt$/);
  assert.notEqual(old, next);
  assert.equal(licenseName('@a/b', '2024'), old);
  const dir = await tempDir();
  const to = join(dir, 'licenses');
  await Promise.all([share(await put(join(dir, 'one'), { [old]: '2024', same: '一样' }), to), share(await put(join(dir, 'two'), { [next]: '2026', same: '一样' }), to)]);
  assert.deepEqual(await read(to), { [old]: '2024', [next]: '2026', same: '一样' });
});

test('放共用文件只添不删，被改坏的换回来；清理只清没人用的；什么都没有时不建目录', async () => {
  const dir = await tempDir();
  const to = await put(join(dir, 'fonts'), { others: '别的编辑器在用', broken: '改坏了' });
  assert.deepEqual((await share(await put(join(dir, 'mine'), { broken: '好的', mine: '新的' }), to)).sort(), ['broken', 'mine']);
  assert.deepEqual(await read(to), { others: '别的编辑器在用', broken: '好的', mine: '新的' });
  await prune(to, new Set(['others', 'mine']));
  assert.deepEqual(await list(to), ['mine', 'others']);
  assert.deepEqual(await share(join(dir, '没有'), join(dir, 'no')), []);
  await assert.rejects(readdir(join(dir, 'no')), { code: 'ENOENT' });
});
