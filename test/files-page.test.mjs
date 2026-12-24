// 「全部文件」这一页（plugin/view/host/files-page.mjs）里不碰界面的几样：时间怎么写、搜到的字、怎么分段。点和画在 scripts/harness-files.mjs。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { layoutOf, marksOf, whenOf } from '../plugin/view/host/files-page.mjs';
import { FORMATS } from '../plugin/view/host/formats/index.mjs';

test('时间按看的人的时区写：今天写几点，昨天，几月几日，去年的带上年', () => {
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  const when = (...at) => whenOf(new Date(...at).toISOString(), now);
  assert.deepEqual([when(2026, 11, 24, 0, 5), when(2026, 11, 23, 23, 59), when(2026, 11, 23, 0, 0), when(2026, 11, 22, 23, 59), when(2026, 0, 2), when(2025, 11, 31), when(2026, 11, 25, 9)], ['00:05', '昨天', '昨天', '12月22日', '1月2日', '2025年12月31日', '12月25日']);
});

test('搜到的字：几个词各自标，拼起来还是原文，特殊字符照字面', () => {
  const hits = (text, query) => marksOf(text, query).map(({ text: part, hit }) => (hit ? `[${part}]` : part)).join('');
  assert.equal(hits('docs/README.md', 'readme DOCS'), '[docs]/[README].md');
  assert.equal(hits('a.b*c', '.b*'), 'a[.b*]c');
  assert.equal(hits('没有', ' '), '没有');
  assert.equal(hits('', 'x'), '');
});

const files = (format, n, day = 1) => Array.from({ length: n }, (_, at) => ({ path: `${format}${at}`, format, title: 'x', modifiedAt: new Date(Date.UTC(2026, 0, day, 0, n - at)).toISOString() }));
const group = (format, n, day) => ({ format, total: n, files: files(format, Math.min(50, n), day), aside: { total: 0, why: [], files: [] } });
const plain = { ...FORMATS[1], name: 'plain' };

test('两种时缩略图两行、文字六行（宽的都是八个）；看一种时全列；没有的不占地方', () => {
  const groups = [group('board', 9), group('markdown', 60)];
  const sizes = (layout) => layout.sections.map((one) => [one.format.name, one.total, one.files.length, one.cut]);
  assert.deepEqual(sizes(layoutOf(groups)), [['board', 9, 4, true], ['markdown', 60, 6, true]]);
  assert.deepEqual(sizes(layoutOf(groups, { wide: true })), [['board', 9, 8, true], ['markdown', 60, 8, true]]);
  assert.deepEqual(sizes(layoutOf(groups, { shown: 'markdown' })), [['markdown', 60, 50, true]]);
  assert.deepEqual(layoutOf(groups).recent, []);
  const one = layoutOf([group('board', 2)], { shown: 'markdown' });
  assert.deepEqual([one.kinds, one.shown, sizes(one)], [[], null, [['board', 2, 2, false]]]);
});

test('三种以上：最上面是各种混在一起最近的三个，每段少列些', () => {
  const layout = layoutOf([group('board', 9, 1), group('markdown', 9, 3), group('plain', 9, 2)], { formats: [...FORMATS, plain] });
  assert.deepEqual([layout.recent.map((one) => one.path), layout.sections.map((one) => one.files.length)], [['markdown0', 'markdown1', 'markdown2'], [2, 3, 3]]);
});

test('这一页不写死哪一种格式，不拼 HTML', async () => {
  const source = await readFile(new URL('../plugin/view/host/files-page.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /白板|文档|markdown|board|innerHTML|insertAdjacentHTML/i);
});
