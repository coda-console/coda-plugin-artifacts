// 「全部文件」这一页（plugin/view/host/files-page.mjs）里不碰界面的几样：时间怎么写、搜到的字、怎么分段、找回的一行怎么写。点和画在 scripts/harness-files.mjs。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { layoutOf, lostRow, marksOf, whenOf } from '../plugin/view/host/files-page.mjs';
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

test('图片排在最后，和白板同一套摆法、同样的张数；不能新建，没有标题；「最近」里照常混着排', () => {
  const image = FORMATS.find((one) => one.name === 'image');
  assert.deepEqual([image.home.look, image.home.create, image.home.untitled, image.words.file], ['cards', undefined, true, '图片']);
  const groups = [group('image', 9, 3), group('board', 9, 2), group('markdown', 9, 1), group('html', 9, 1)];
  const of = (layout) => [layout.kinds.map((one) => one.name), layout.sections.map((one) => [one.format.name, one.files.length, one.cut])];
  assert.deepEqual(of(layoutOf(groups))[0], ['board', 'markdown', 'html', 'image']);
  assert.deepEqual(of(layoutOf(groups))[1].at(-1), ['image', 2, true]);
  assert.deepEqual(of(layoutOf(groups, { wide: true }))[1].at(-1), ['image', 4, true]);
  assert.deepEqual(layoutOf(groups).recent.map((one) => one.path), ['image0', 'image1', 'image2']);
  assert.deepEqual(of(layoutOf(groups, { shown: 'image' }))[1], [['image', 9, false]]);
  assert.deepEqual(of(layoutOf([group('image', 3)])), [[], [['image', 3, false]]]);
});

test('找回的一行：还剩几天、三天以内标出来、一直留着；有同名的换个名字放；放好了能打开；过期的没有按钮', () => {
  const file = { path: 'docs/计划.md', left: 12 };
  const back = { text: '放回来', rename: false };
  const renamed = { text: '换个名字放', rename: true };
  assert.deepEqual(lostRow(file), { path: 'docs/计划.md', when: true, left: '还剩 12 天', act: back });
  assert.deepEqual([4, 3, 1].map((left) => lostRow({ ...file, left }).soon), [undefined, true, true]);
  assert.deepEqual(lostRow({ ...file, left: null }), { path: 'docs/计划.md', when: true, left: '一直留着', act: back });
  assert.deepEqual(lostRow({ ...file, taken: true }), { says: '那里已经有同名文件', bad: true, left: '还剩 12 天', act: renamed });
  assert.deepEqual(lostRow(file, { taken: true }).act, renamed, '点下去才发现有同名的');
  assert.deepEqual(lostRow({ ...file, taken: true }, { path: 'docs/计划 2.md' }), { path: 'docs/计划 2.md', says: '放回来了', act: { text: '打开', open: 'docs/计划 2.md' } });
  assert.deepEqual(lostRow(file, { expired: true }), { says: '已经过期，找不回了', over: true });
  assert.deepEqual([false, true].map((taken) => lostRow({ ...file, taken }, { problem: '写不进去', taken }).act), [{ text: '再试一次', rename: false }, { text: '再试一次', rename: true }]);
  assert.equal(lostRow(file, { problem: '写不进去' }).says, '没放成：写不进去');
});

test('这一页不写死哪一种格式，不拼 HTML', async () => {
  const source = await readFile(new URL('../plugin/view/host/files-page.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /白板|文档|markdown|board|innerHTML|insertAdjacentHTML/i);
});
