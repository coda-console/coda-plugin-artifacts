// 检验白板的几份夹具（test/fixtures/formats/，浏览器测试台 scripts/harness-cards.mjs 照它走）：摆法、大卡的尺寸、长文档里记号的位置。
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';

const at = (name) => fileURLToPath(new URL(`fixtures/formats/${name}`, import.meta.url));
const read = (name) => readFile(at(name), 'utf8');
// 这两张指着的文件不在仓库里：一张本来就没有，软链接由测试台现建。
const ABSENT = ['没有这个文件.md', '指到外面.md'];

const elements = async (name) => {
  const text = await read(name);
  const { documents, url } = parseBoardText(text);
  assert.equal(boardText(documents, url), text, `${name} 打开会被改写`);
  return [...documents].filter(([path]) => path.startsWith('elements/')).map(([, data]) => data);
};

test('两块白板原样往返；检验白板上指着文件的都是 480×360 的大卡，地址指得到，谁也不压着谁', async () => {
  await elements('另一块.board.json');
  const all = await elements('检验.board.json');
  const links = all.filter((one) => one.type === 'link');
  assert.deepEqual(links.map((one) => one.href), ['说明.md', '小样.html', '另一块.board.json', ...ABSENT, '没人认.xyz']);
  for (const one of links) {
    assert.deepEqual([one.w, one.h], [480, 360], one.href);
    if (ABSENT.includes(one.href)) await assert.rejects(access(at(one.href)), one.href);
    else await access(at(one.href));
  }
  const boxes = all.filter((one) => one.w !== undefined);
  for (const [n, a] of boxes.entries()) {
    for (const b of boxes.slice(n + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.href ?? a.text} 压着 ${b.href ?? b.text}`);
    }
  }
});

test('说明.md 比一张卡画得下的长：开头的记号在 8000 字以内，末尾的记号和最后一节在以外', async () => {
  const body = (await read('说明.md')).replace(/^---\n[\s\S]*?\n---\n/, '');
  assert.ok(body.length > 9000, String(body.length));
  assert.ok(body.indexOf('开头的记号') >= 0 && body.indexOf('开头的记号') < 8000);
  assert.ok(body.indexOf('末尾的记号') > 8000);
  assert.ok(body.indexOf('## 最后一节') > 8000);
});

test('小样网页什么都不向外取（隔离框里取不到）', async () => {
  assert.doesNotMatch(await read('小样.html'), /https?:|\s(src|href)=/);
});
