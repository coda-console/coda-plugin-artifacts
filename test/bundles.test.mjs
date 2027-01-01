// 随包的两份大打包产物（白板代码、HTML 解析器）：构建时去了空白、化简了写法，给安装包腾地方。
// 守三件事：两份加起来不超过线；开头的来源与许可一行不少；名字没压，报错时还认得出是哪一个函数、哪一个类。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decomposeBoard } from '../plugin/lib/oa/board-core.mjs';
import { parse } from '../plugin/lib/parse5/parse5.mjs';

const BOARD = new URL('../plugin/lib/oa/board-core.mjs', import.meta.url);
const PARSE5 = new URL('../plugin/lib/parse5/parse5.mjs', import.meta.url);
const HEADS = {
  [BOARD]: [
    '// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954），',
    '// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。',
    '// 内嵌的 wasm-wb-geom WASM 里有 Rust 标准库、wasm-bindgen 等第三方代码，声明见同目录的 wasm-wb-geom__THIRD-PARTY-NOTICES.md。',
  ],
  [PARSE5]: ['// 由 scripts/build-parse5.mjs 从 npm 上的包打成，没有改过代码，不要手改：entities 9.0.0（BSD-2-Clause）、parse5 8.1.1（MIT）。许可原文在同目录的 licenses/。'],
};

test('两份合计不超过 935 KiB', async () => {
  const sizes = await Promise.all([BOARD, PARSE5].map(async (file) => (await readFile(file)).length));
  const total = (sizes[0] + sizes[1]) / 1024;
  assert.ok(total <= 935, `两份合计 ${total.toFixed(1)} KiB`);
});

test('开头的说明一行不少、次序不变，后面添一句构建时去了空白', async () => {
  for (const file of [BOARD, PARSE5]) {
    const lines = (await readFile(file, 'utf8')).split('\n');
    const head = HEADS[file];
    assert.deepEqual(lines.slice(0, head.length), head);
    assert.equal(lines[head.length], '// 构建时去了空白。');
  }
});

test('名字没压：报错的调用栈里认得出函数和类', () => {
  assert.throws(() => decomposeBoard(null), (error) => /\bdecomposeBoard\b/.test(error.stack));
  assert.throws(() => parse(null), (error) => /\bTokenizer\b/.test(error.stack));
});
