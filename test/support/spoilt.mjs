// 图片编辑器的一份源码改坏几处再载入：看测试抓不抓得到。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tempDir } from './mock-coda.mjs';

/** 换掉几处字的一份：相对的引用照原来的地方找。 */
export async function spoilt(file, name, ...swaps) {
  const at = new URL(`../../vendor/open-artifacts/packages/image-editor/src/${file}`, import.meta.url);
  let code = await readFile(at, 'utf8');
  for (const [from, to] of swaps) {
    assert.equal(code.split(from).length, 2, `${file} 里要正好有一处「${from}」`);
    code = code.replace(from, () => to);
  }
  const path = join(await tempDir(), file);
  await writeFile(path, code.replace(/(from ')(\.[^']+)(')/g, (_, a, link, z) => a + new URL(link, at).href + z));
  return (await import(pathToFileURL(path).href))[name];
}
