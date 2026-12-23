// 首页的搜索框：打的字正好是一个文件的完整相对路径时，第一行就是它，按回车打开的也是它（view/host/entry.mjs）。
import assert from 'node:assert/strict';
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { entryPage } from './support/entry-page.mjs';
import { setup } from './support/mock-coda.mjs';

/** 根目录的 README.md 最旧，子目录里的都比它新。 */
async function start(t, more = []) {
  const env = await setup();
  for (const [minute, path] of ['README.md', 'docs/README.md', 'docs/notes.md', ...more].entries()) {
    const file = join(env.workspace, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'x\n');
    const at = new Date(Date.UTC(2026, 0, 1, 0, minute));
    await utimes(file, at, at);
  }
  return { ...env, page: await entryPage(t, env) };
}
const many = Array.from({ length: 60 }, (_, n) => `many/${n}/README.md`);

test('打的是完整的相对路径：那个文件排第一，回车打开它，别的照原来的先后', async (t) => {
  const { page } = await start(t);
  await page.type('README.md');
  assert.deepEqual(page.rows(), [{ path: 'README.md', words: 'README' }, { path: 'docs/README.md', words: 'README' }]);
  assert.equal(await page.enter(), 'README.md');
});

test('还没搜完就按回车：等它搜完，打开的还是打的那个', async (t) => {
  const { page } = await start(t);
  const gate = Promise.withResolvers();
  page.gate = gate.promise;
  await page.type('README.md', { wait: false });
  const opening = page.enter();
  gate.resolve();
  assert.equal(await opening, 'README.md');
});

// 每种写法：打的字 → 第一行（也就是回车打开的）。
for (const [name, typed, first] of [
  ['带引号', '"README.md"', 'README.md'],
  ['两头有空白', '  README.md ', 'README.md'],
  ['./ 开头', './README.md', './README.md'],
  ['带目录', 'docs/README.md', 'docs/README.md'],
  ['只差大小写', 'readme.md', 'readme.md'],
  ['不带扩展名：不是路径，照搜到的先后', 'README', 'docs/README.md'],
]) {
  test(`回车打开的就是第一行：${name}`, async (t) => {
    const { page } = await start(t);
    await page.type(typed);
    assert.equal(page.rows()[0].path, first);
    assert.equal(new Set(page.rows().map((row) => row.path)).size, page.rows().length, '同一个文件列了两行');
    assert.equal(await page.enter(), first);
  });
}

test('更深的目录里有同样结尾、更新的文件：打的 docs/README.md 还是排第一，回车打开它', async (t) => {
  const { page } = await start(t, ['old/docs/README.md']);
  await page.type('docs/README.md');
  assert.deepEqual(page.rows().map((row) => row.path), ['docs/README.md', 'old/docs/README.md']);
  assert.equal(await page.enter(), 'docs/README.md');
});

for (const [name, scheme] of [['绝对路径', ''], ['file:// 地址', 'file://']]) {
  test(`${name}：第一行、回车都是它`, async (t) => {
    const { page, workspace } = await start(t);
    const path = join(workspace, 'README.md');
    await page.type(scheme + path);
    assert.equal(page.rows()[0].path, path);
    assert.equal(await page.enter(), path);
  });
}

test('文件多到列不全，打的那个没列进来：给「打开 …」一行，排第一', async (t) => {
  const { page } = await start(t, many);
  await page.type('README.md');
  assert.equal(page.rows().length, 51);
  assert.deepEqual(page.rows()[0], { path: 'README.md', words: '打开 README.md' });
  assert.equal(await page.enter(), 'README.md');
});
