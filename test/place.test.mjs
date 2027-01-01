// 一行地址怎么写、怎么读，写错了回什么；从一版走到另一版（lib/place.mjs）。白板接的是真的，别的几样用假格式。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { imagePlaces } from '../plugin/lib/formats/image-places.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { layerPart, partText } from '../plugin/lib/oa/board-core.mjs';
import { boxBlock, boxIn, bring, everyPlace, linesOf, quoteOf, readAt, walk, writeAt } from '../plugin/lib/place.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { askedOf, placesOf } from '../plugin/lib/where.mjs';
import { madeHistory } from './support/place-history.mjs';

const FILE = '图.board.json';
const svg = (...layers) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${layers.map(([id, more = '']) => `<g id="${id}"${more}><rect width="9" height="9"/></g>`).join('')}</svg>`).toString('base64')}`;
const note = (text, more = {}) => ({ type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text, ...more });
const TABLE = { type: 'table', x: 0, y: 400, head: true, cols: { c1: { at: 1, w: 120 }, c2: { at: 2, w: 120 } }, rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '12' } } };
const board = (more = {}) => new Map(Object.entries({
  n7: note('下周三之前交，下周三再看'), n8: note('另一张', { x: 400 }), e4: TABLE, e3: { type: 'image', x: 800, y: 0, w: 200, h: 100, src: svg(['天空'], ['a b/c'], ['藏', ' opacity="0"']) }, ...more,
}).flatMap(([id, data]) => (data ? [[`elements/${id}`, data]] : [])));
const DOCS = board();
const read = (at, documents = DOCS) => {
  const { v, other: _other, ...one } = readAt(at, [FILE]);
  return boardFormat.readPlace([{ ...one, ...(v === undefined ? {} : { v }) }], documents);
};
const line = (location, documents = DOCS, v = 7) => linesOf(boardFormat, { id: 't-b0d84b5315e1', location }, { file: FILE, v, documents });
const said = (code, message) => (error) => {
  assert.deepEqual([error.code, error.message], [code, message]);
  return true;
};

test('任务书里白板的每一种写法：读得出，再写一字不差', () => {
  for (const at of [
    '图.board.json@7#elements/n7', '图.board.json@7#elements/n7/text[0:3]「下周三」', '图.board.json@7#elements/n7/text[7:10]「下周三」',
    '图.board.json@7#elements/e4/rows/r2/c2', '图.board.json@7#elements/e4/rows/r2/c1[0:1]「三」', '图.board.json@7#elements/e3/layers/天空', '图.board.json@7#elements/e3/layers/a%20b%2Fc',
    '图.board.json@7#[520,640]', '图.board.json@7#[0,5000,300,200]', '图.board.json@7',
  ]) assert.equal(line(read(at).location)[0].at, at);
});

test('转义：文件名、路径、方括号里各换各的；版本取最后一个 @数字', () => {
  assert.equal(writeAt({ file: '发布 清单#2.md', v: 3 }), '发布%20清单%232.md@3');
  assert.equal(writeAt({ file: 'logo@2x.png', v: 3, path: ['layers', 'a.b[1](c),「d'] }), 'logo@2x.png@3#layers/a%2Eb%5B1]%28c%29%2C%E3%80%8Cd');
  assert.deepEqual(readAt('logo@2x.png@3#layers/title「标题」', ['logo@2x.png']), { v: 3, path: ['layers', 'title'], blocks: [], words: '标题' });
  assert.deepEqual(readAt('存档@7#text/body', ['存档@7']), { path: ['text', 'body'], blocks: [] }, '名字自己就像带着版本');
  assert.deepEqual(readAt('发布 清单#2.md@3#text/body[0:2]', ['发布 清单#2.md']), { v: 3, path: ['text', 'body'], blocks: ['0:2'] }, '没转义照原样写的也认');
  assert.equal(writeAt({ file: '计划.md', v: null }), '计划.md#', '不知道是第几版的整份');
  assert.deepEqual(readAt('计划.md#', ['计划.md']), { path: [], blocks: [] });
  assert.deepEqual(readAt(' 计划.md@2#text/body[0:2]「先把」\n', ['计划.md']), { v: 2, path: ['text', 'body'], blocks: ['0:2'], words: '先把' }, '前后带着空白');
  assert.deepEqual(readAt('a.md@2#x[1,2][Walking 1.3s]', ['a.md']).blocks, ['1,2', 'Walking 1.3s'], '方括号不止一个，原文一个一个给');
});

test('原话：空白折成一个，长的写两头，里面有「」也读得对', () => {
  assert.equal(quoteOf('先把\n\n登录  做完'), '先把 登录 做完');
  assert.equal(quoteOf('一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰'), '一二三四五六七八九十甲乙丙丁…辛壬癸子丑寅卯辰');
  assert.equal(quoteOf(`${'一'.repeat(13)}😀${'二'.repeat(20)}`).includes('\uD83D…'), false, '不拆开表情');
  assert.equal(readAt('a.md@1#text/body[0:9]「他说「好」，再「看」」', ['a.md']).words, '他说「好」，再「看」');
});

test('原话里写着什么都读得回：像地址的、像穿进卡片的、带方括号和百分号的', () => {
  const end = ' >> a.md@2#乙';
  for (const words of [`甲」${end}`, `」${end}「登录`, `${'长'.repeat(20)}」${end}`, end, '「」', '」', '「', '#a@3', '%25[0:3]', 'x.md@1#text/body[0:2]「先把」']) {
    const one = { v: 3, path: ['text', 'body'], blocks: ['0:9'], words: quoteOf(words) };
    assert.deepEqual(readAt(writeAt({ file: 'a.md', ...one, words }), ['a.md']), one, words);
  }
  const text = `甲」${end}`, documents = new Map([['text/body', { text: `${text}\n` }]]);
  const { location } = markdownFormat.readPlace([{ short: text }], documents), how = { file: 'demo.md', v: 1, documents };
  const [{ at }] = linesOf(markdownFormat, { location }, how);
  assert.equal(at, `demo.md@1#text/body[0:${text.length}]「${text}」`);
  assert.deepEqual(markdownFormat.readPlace([readAt(at, ['demo.md'])], documents).location, location);
});

test('空地给多少就是多少：位置不取整，写成一行再读回来还是那一点、那一块', () => {
  assert.deepEqual(boardFormat.readPlace([{ short: [10, 20, 0.4, 10] }], DOCS).location, { x: 10, y: 20, w: 0.4, h: 10, ids: ['n7'] });
  for (const block of ['10,20,0.4,10', '-3.25,0.07,60,0.01', '10.4,20.6', '-0.5,7']) {
    const at = `${FILE}@7#[${block}]`, { location } = read(at);
    assert.deepEqual([location.x, location.y, location.w, location.h].filter((one) => one !== undefined), block.split(',').map(Number));
    assert.equal(line(location)[0].at, at);
  }
  assert.deepEqual(boxIn(boxBlock({ x: 1.234, y: 0, w: 0.001, h: 5 })), { x: 1.23, y: 0, w: 0.01, h: 5 }, '收到两位小数，再细也不写成没有宽的');
});

test('页面也载得了：自己和引着的都不引 node:', async () => {
  const seen = new Set();
  const look = async (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    for (const [, from] of (await readFile(url, 'utf8')).matchAll(/^import [^;]*?'([^']+)';/gm)) {
      assert.match(from, /^\.\.?\//, url.pathname);
      await look(new URL(from, url));
    }
  };
  await look(new URL('../plugin/lib/place.mjs', import.meta.url));
  assert.ok(seen.size > 2);
});

test('批注里的第几处：带不带轮次都认，从 1 数起', () => {
  assert.deepEqual(readAt('t-b0d84b5315e1:4', [FILE]), { thread: 't-b0d84b5315e1', nth: 4 });
  assert.deepEqual(readAt('t-b0d84b5315e1#2:4', [FILE]), { thread: 't-b0d84b5315e1', nth: 4 });
  for (const at of ['t-b0d84b5315e1', 't-b0d84b5315e1:0', 't-b0d84b5315e1#1']) assert.throws(() => readAt(at, [FILE]), said('invalid', '批注里的一处写 编号:第几处，从 1 数起，如 t-b0d84b5315e1:1'));
});

test('写错了回什么', () => {
  for (const [at, code, message] of [
    ['图.board.json@7#elements/n7/text[3:6]「下周三」', 'invalid', '对不上：写的是「下周三」，第 7 版那里是「之前交」。照原样抄，或者只写原文'],
    ['图.board.json@7#elements/n7/text[2,5)「下周三」', 'invalid', '字的范围写 [起:止]，如 [2:5]'],
    ['图.board.json@7#elements/n7/text[2,5]', 'invalid', '字的范围写 [起:止]，如 [2:5]'],
    ['图.board.json@7#elements/n7/text[5:5]', 'invalid', '字的范围写 [起:止]，如 [2:5]'],
    ['图.board.json@7#elements/n7/text[2:99]', 'invalid', '[2:99] 出了头：第 7 版那里一共 12 个字'],
    ['图.board.json#elements/n7/text「下周三」', 'invalid', '「下周三」有 2 处，多带几个字'],
    ['图.board.json#elements/n7/text「下周五」', 'not_found', '现在这一版那里没有「下周五」'],
    ['图.board.json@7#elements/n9', 'not_found', '第 7 版里没有 elements/n9'],
    ['图.board.json@7#elements/e4/rows/r9/c2', 'not_found', '第 7 版里没有 elements/e4/rows/r9/c2'],
    ['图.board.json@7#elements/e3/layers/海', 'not_found', '第 7 版里没有 elements/e3/layers/海'],
    ['图.board.json@7#elements/n7「下周三」', 'invalid', '整样东西不带方括号和原话。指上面的字写 elements/n7/text[起:止]「原话」'],
    ['图.board.json@7#elements/n7.color', 'invalid', '这一版还指不到「.color」这样的一处，只指到它所在的那一样'],
    ['图.board.json@7#elements/n7/text[0:3][12.4s]', 'invalid', '这一版一处只收一个方括号，写了 2 个：[0:3][12.4s]'],
    ['图.board.json@7#[1,2,0,5]', 'invalid', '空地上写 [x,y] 是一点，[x,y,宽,高] 是一块（宽高大于 0）'],
    ['图.board.json@7#elements/c1 >> 登录.html@4#dom/n18「登录」', 'invalid', '这一版还指不进卡片里，单独打开那份再指'],
    ['图.board.json@7#elements/n7/text[0:3]「下周三」 >> 登录.html@4#dom/n18', 'invalid', '原话要整段放在「」里，后面别再写字'],
    ['图.board.json@7#elements/n7/text[0:3]「下周三', 'invalid', '原话要整段放在「」里，后面别再写字'],
    ['n9', 'not_found', '没有这样东西：n9。写元素编号，或照抄给过的地址'],
  ]) assert.throws(() => read(at), said(code, message), at);
});

test('可以省的：没写版本、只写数字、只写原话、不写哪几个字；短写', () => {
  assert.equal(line(read('图.board.json#elements/n7/text「周三之」').location)[0].at, '图.board.json@7#elements/n7/text[1:4]「周三之」');
  assert.equal(line(read('图.board.json@7#elements/n7/text[1:4]').location)[0].at, '图.board.json@7#elements/n7/text[1:4]「周三之」', '写出那几个字，让助手自己看一眼');
  assert.equal(line(read('图.board.json@7#elements/n8/text').location)[0].at, '图.board.json@7#elements/n8/text[0:3]「另一张」');
  assert.equal(line(read('n7').location)[0].at, '图.board.json@7#elements/n7');
  assert.equal(line(read('e3/layers/a b/c').location)[0].at, '图.board.json@7#elements/e3/layers/a%20b%2Fc');
  assert.equal(line(boardFormat.readPlace([{ short: [0, 5000, 300, 200] }], DOCS).location)[0].at, '图.board.json@7#[0,5000,300,200]');
});

test('几样整的合得成一条，几个字、一格的一次一个；已经认得的几处也这样合', () => {
  const both = boardFormat.readPlace([{ short: 'n7' }, { path: ['elements', 'n8'], blocks: [], v: 7 }], DOCS);
  assert.deepEqual([both.location.ids, both.location.picked], [['n7', 'n8'], true]);
  assert.deepEqual(line(both.location).map(({ at }) => at), ['图.board.json@7#elements/n7', '图.board.json@7#elements/n8'], '一样算一处');
  assert.deepEqual(boardFormat.readPlace([{ location: { ids: ['n7'] } }, { location: { ids: ['n8'] } }], DOCS), both);
  const words = read('图.board.json@7#elements/n7/text[0:3]');
  assert.deepEqual(boardFormat.readPlace([{ location: words.location }], DOCS), words);
  assert.throws(() => boardFormat.readPlace([{ short: 'n8' }, { location: words.location }], DOCS), { code: 'invalid' });
});

test('半个表情补全，记下的原话也是补全的', () => {
  const { location } = read('图.board.json@7#elements/n7/text[1:2]', board({ n7: note('😀好') }));
  assert.deepEqual([location.text.start, location.text.quote, location.text.said], [0, '😀', '😀']);
});

test('标题和画面上写的一样', () => {
  assert.equal(read('图.board.json@7#elements/n7/text[0:3]').label, '便签「下周三之前…」里的「下周三」');
  assert.equal(read('图.board.json@7#elements/e4/rows/r2/c2').label, '表格的「三月 · 收入」');
  assert.equal(read('图.board.json@7#elements/e3/layers/天空').label, '图片 · 天空');
  assert.deepEqual(read('图.board.json@7'), { anchor: '', label: '整块白板', location: {} });
});

test('没了的留在原位；当初的地址照位置自己记着的写，不用读那一版', () => {
  const picked = boardFormat.readPlace([{ short: 'n7' }, { short: 'n8' }], DOCS).location;
  const first = linesOf(boardFormat, { location: picked }, { file: FILE, v: 7 }).map(({ at }) => at);
  assert.deepEqual(linesOf(boardFormat, { id: 't-b0d84b5315e1', location: picked }, { file: FILE, v: 8, documents: board({ n7: null }), first }), [
    { at: '图.board.json@7#elements/n7', gone: true }, { at: '图.board.json@8#elements/n8', note: '便签「另一张」' },
  ]);
  const { location } = read('图.board.json@7#elements/n7/text[0:3]');
  assert.deepEqual(linesOf(boardFormat, { location }, { file: FILE, v: 7 }), [{ at: '图.board.json@7#elements/n7/text[0:3]「下周三」' }]);
  assert.deepEqual(line(location, board({ n7: null })), [{ note: '原来说的是「下周三」', gone: true }], '没记当初地址的不给 at');
});

test('说不准的不给地址：写成 编号:第几处，猜的只写在 note 里', () => {
  const location = { ids: ['e3'], part: layerPart('天空') };
  assert.deepEqual(line(location, board({ e3: { ...DOCS.get('elements/e3'), src: svg(['天空'], ['天空']) } })), [{ at: 't-b0d84b5315e1:1', note: '说不准；现在有 2 层都叫这个编号', sure: 'guess' }]);
  assert.equal(line({ ids: ['e3'], part: layerPart('藏') })[0].note, '这一层现在藏着');
});

test('一行写不尽的：批注里的指回去；还没说话的给最近的写得出的一处，写明差在哪', () => {
  const circle = { tell: () => ({ docs: [], moves: false, near: { path: ['layers', 'photo'], blocks: ['1,2,30,40'] }, note: '手画的圈，只是外框' }) };
  assert.deepEqual(linesOf(circle, { id: 't-b0d84b5315e1', location: {}, places: [{}] }, { file: 'a.jpg', v: 3 }).map(({ at }) => at), ['t-b0d84b5315e1:1', 't-b0d84b5315e1:2']);
  assert.deepEqual(linesOf(circle, { location: {} }, { file: 'a.jpg', v: 3 }), [{ at: 'a.jpg@3#layers/photo[1,2,30,40]', note: '手画的圈，只是外框' }]);
  assert.equal(everyPlace(circle, { location: {}, places: [{}, {}] }).length, 3);
});

// ---- 走过几版 ----

const asked = (at) => readAt(at, [FILE]);
const history = (texts, options) => madeHistory(texts.map((text) => board({ n7: text === null ? null : note(text) })), options);
const now = async (at, past) => {
  const { location, told } = await bring(boardFormat, asked(at), { file: FILE, history: past });
  return linesOf(boardFormat, { location }, { file: FILE, v: past.head, documents: await past.at(past.head), sures: [told.sure] })[0];
};

test('第 1 题：换词、前面加一句，地址跟过来，原来说的是什么写在 note 里', async () => {
  const past = history(['下周三之前交', '下周四之前交', '先对一遍。下周四之前交']);
  assert.deepEqual(await now('图.board.json@1#elements/n7/text[0:3]「下周三」', past), { at: '图.board.json@3#elements/n7/text[5:8]「下周四」', note: '位置是照改动推的；原来说的是「下周三」', sure: 'likely' });
});

test('缺哪一版说哪一版，不说没了；版本写大了、文件写成别的，照实说', async () => {
  const texts = ['下周三交', '下周三交。', '下周三交。。', '下周三交。。。'];
  const at = '图.board.json@1#elements/n7/text[0:3]「下周三」';
  const fails = (options, code, message, one = at) => assert.rejects(now(one, history(texts, options)), said(code, message));
  await fails({ lost: [1, 2] }, 'not_found', '第 1 版的记录已经不在了，最早留着第 3 版，不知道它现在在哪。重新读一次，拿新的地址');
  await fails({ lost: [2] }, 'not_found', '第 2 版的记录已经不在了，或者读不出来，不知道它现在在哪。重新读一次，拿新的地址');
  await fails({ broken: [3] }, 'not_found', '第 3 版的记录已经不在了，或者读不出来，不知道它现在在哪。重新读一次，拿新的地址');
  await fails({}, 'not_found', '没有第 12 版，现在是第 4 版', '图.board.json@12#elements/n7');
  await fails({}, 'invalid', '地址说的是「登录.html」，file 给的是「图.board.json」', '登录.html@4#dom/n18「登录」');
  const { location } = read(at.replace('@1', '@7'), board({ n7: note(texts[0]) }));
  assert.deepEqual(await walk(boardFormat, location, { from: 1, to: 4, history: history(texts, { lost: [3] }) }), { location, touched: [], missing: 3 });
});

test('那一版的内容读不出来：只有说着整样东西的还认得，带方括号的答不知道，不照现在的内容读', async () => {
  const unknown = said('not_found', '第 1 版的记录已经不在了，或者读不出来，不知道它现在在哪。重新读一次，拿新的地址');
  // 第 2 版照片整张换过。第 1 版读不出来：旧照片上的坐标安不到新照片上。
  const photo = (src) => new Map([['canvas', { src: src.repeat(64), w: 60, h: 40 }], ['layers/photo', { kind: 'photo', name: '照片' }]]);
  const shot = (at) => bring(imagePlaces, readAt(at, ['x.png']), { file: 'x.png', history: madeHistory([photo('a'), photo('b')], { broken: [1] }) });
  for (const at of ['x.png@1#layers/photo[10,20]', 'x.png@1#layers/photo[1,2,3,4]']) await assert.rejects(shot(at), unknown, at);
  assert.deepEqual(linesOf(imagePlaces, { location: (await shot('x.png@1#layers/photo')).location }, { file: 'x.png', v: 2 }), [{ at: 'x.png@2#layers/photo' }]);
  const blank = (at) => now(at, history(['甲', '乙'], { broken: [1] }));
  for (const at of ['图.board.json@1#[520,640]', '图.board.json@1#[0,5000,300,200]', '图.board.json@1#elements/n7/text[0:1]']) await assert.rejects(blank(at), unknown, at);
  assert.equal((await blank('图.board.json@1#elements/n7')).at, '图.board.json@2#elements/n7');
});

test('当初第几版说不出：说着整样东西的照给当初的地址，不带版本号', async () => {
  const { location } = read('图.board.json#elements/n7');
  const placed = { id: 't-b0d84b5315e1', location, first: { base: null, location } };
  assert.deepEqual((await placesOf(boardFormat, placed, { file: FILE, v: null, history: async () => null }, { firsts: true })).map(({ firstAt }) => firstAt), ['图.board.json#elements/n7']);
});

test('太远的剩下一次比完：每一版都算说不清碰没碰到，标「推的」；答案只看活的多少', async () => {
  const texts = Array.from({ length: 30 }, (_, n) => `${'垫一句。'.repeat(n)}下周三之前交`);
  const past = history(texts);
  const { location } = read('图.board.json@1#elements/n7/text[0:3]', await past.at(1));
  const near = await walk(boardFormat, location, { from: 1, to: 30, history: past });
  assert.deepEqual([near.sure, near.touched], [undefined, []]);
  const far = await walk(boardFormat, location, { from: 1, to: 30, history: past, far: 200 });
  assert.equal(far.sure, 'likely');
  assert.ok(far.touched.length > 10 && far.touched.every(({ rough, path }) => rough && path === 'elements/n7'));
  assert.equal(far.touched.at(-1).v, 30);
  assert.equal(far.location.text.start, near.location.text.start);
  assert.deepEqual(await walk(boardFormat, location, { from: 1, to: 30, history: past, far: 200 }), far);
});

test('要看整份的格式，每一步拿得到改动两边的全部文档，倒着走也对调', async () => {
  const seen = [];
  const chairs = { tell: () => ({ docs: ['elements/n7'], moves: true, wide: true }), follow: (location, { before, after, documents }) => {
    seen.push([before.text, documents.before.get('elements/n7').text, after.text, documents.after.get('elements/n7').text]);
    return { location, touched: true, rough: true };
  } };
  const past = history(['甲', '乙', '丙']);
  assert.deepEqual((await walk(chairs, {}, { from: 1, to: 3, history: past })).touched, [2, 3].map((v) => ({ v, path: 'elements/n7', rough: true })));
  await walk(chairs, {}, { from: 3, to: 1, history: past });
  assert.deepEqual(seen.splice(0).map((one) => one.join('')), ['甲甲乙乙', '乙乙丙丙', '丙丙乙乙', '乙乙甲甲']);
  // 头一步就过了线，剩下的合成一步，两边的整份也是头尾那两版的。
  const long = history(['甲', '乙', '丙', '丁']);
  await walk(chairs, {}, { from: 1, to: 4, history: long, far: 0 });
  await walk(chairs, {}, { from: 4, to: 1, history: long, far: 0 });
  assert.deepEqual(seen.map((one) => one.join('')), ['甲甲乙乙', '乙乙丁丁', '丁丁丙丙', '丙丙甲甲']);
});

test('格式里出的错照抛，不当成记录不在了', async () => {
  const bad = { ...boardFormat, follow: () => { throw new TypeError('写坏了'); } };
  await assert.rejects(walk(bad, { ids: ['n7'] }, { from: 1, to: 2, history: history(['甲', '乙']) }), TypeError);
});

test('重认：正好对得上的原样，认得出换了记法的是新的，认不出的说 missed、不说没了', () => {
  const text = '下周三之前交';
  const location = { ids: ['n7'], part: 'text', text: saying(makeAnchor(text, 0, 3), '下周三') };
  const again = (after) => boardFormat.follow(location, { path: 'elements/n7', after: note(after) });
  assert.equal(again(text).location, location);
  const moved = again(`先看一眼。${text}`);
  assert.deepEqual([moved.location.text.start, moved.touched, moved.missed], [5, false, undefined]);
  assert.deepEqual(again('都不一样'), { location, touched: false, missed: true });
});

test('一模一样的话不止一份、又挪了的，说得出光看字分不清', () => {
  const lines = (...all) => note(all.join('\n'));
  const far = '垫'.repeat(40);
  const before = lines(far, '同意', far, far, '同意', far);
  const text = partText(normalizedElement('n7', before), 'text');
  const location = { ids: ['n7'], part: 'text', text: makeAnchor(text, text.lastIndexOf('同意'), text.lastIndexOf('同意') + 2) };
  const step = (after) => boardFormat.follow(location, { path: 'elements/n7', before, after }).twins;
  assert.equal(step(lines('先', far, '同意', far, far, '同意', far)), true);
  assert.equal(step(lines(far, '同意', far, far, '同意', far, '后')), undefined, '没挪、本来就不止一份');
});

test('圈着的一块空地：说出里面现在有什么，太多的只点前几样；挪走了、删了跟着变；一个点什么都不说', () => {
  const area = { x: 0, y: 3000, w: 2000, h: 300, ids: ['早就删了'] };
  const many = (count) => new Map([...DOCS, ...Array.from({ length: count }, (_, n) => [`elements/m${n}`, note(`第 ${n} 张`, { x: n * 280, y: 3010 })])]);
  assert.deepEqual(line(area), [{ at: `${FILE}@7#[0,3000,2000,300]`, note: '区域，里面没有东西' }]);
  assert.equal(line(area, many(2))[0].note, '区域 · 2 个元素：便签「第 0 张」（m0）、便签「第 1 张」（m1）');
  const [{ note: long }] = line(area, many(7));
  assert.ok(long.startsWith('区域 · 7 个元素：') && long.endsWith('便签「第 5 张」（m5）……') && !long.includes('m6'), long);
  assert.equal(line({ x: 5, y: 5 })[0].note, undefined);
  assert.equal('note' in boardFormat.tell(area), false, '不给内容就不说');
});

test('网页里的一处，读不到内容时留着原话：整个元素的、里面几个字的、脚本画的、没有字的', () => {
  const page = '<div>周末 去露营</div>\n<div></div>\n';
  const at = (n, more) => linesOf(htmlFormat, { id: 't-b0d84b5315e1', location: anchorOf(page, n, more) }, { file: '页.html', v: null });
  const from = page.indexOf('露营'), pointer = 't-b0d84b5315e1:1';
  assert.deepEqual(at(0), [{ at: pointer, note: '上次记的是「周末 去露营」' }]);
  assert.deepEqual(at(0, { from, to: from + 2 }), [{ at: pointer, note: '上次记的是「露营」' }]);
  assert.deepEqual(at(1, { seen: { words: '还剩 3 个', trail: [['p', 0, 1]] } }), [{ at: pointer, note: '上次记的是「还剩 3 个」' }]);
  assert.deepEqual(at(1), [{ at: pointer, note: '上次记的是 <div>' }]);
});

test('有多准由走版本的带出来、一行由 linesOf 写：从账上走过来和拿旧地址走过来一字不差', async () => {
  const documents = new Map([['text/body', { text: '目标文字\n' }]]);
  const { location } = markdownFormat.readPlace([{ short: '目标文字' }], documents);
  const big = { text: '目标文字\n', padding: 'x'.repeat(5_100_000) }; // 走这么两步就算太远，后面的一次比完
  const past = { head: 4, first: 1, lacks: () => null, at: async () => documents, read: (value) => value, * steps() { for (let v = 2; v <= 4; v += 1) yield { v, path: 'text/body', before: big, after: big }; } };
  const current = { file: 'n.md', v: 4, documents, history: async () => past };
  const [book] = await placesOf(markdownFormat, { id: 't-b0d84b5315e1', followed: 1, location }, current);
  const [{ line: address }] = await askedOf(markdownFormat, ['n.md@1#text/body[0:4]「目标文字」'], current, { names: ['n.md'] });
  assert.equal(book.sure, 'likely');
  assert.match(book.note, /^位置是照改动推的；第 1 行/);
  assert.deepEqual(book, address);
});

test('说不出是第几版时：照内容跟的不写地址，指回批注里那一处，说明里带原话；照编号认的照旧写不带版本的', () => {
  const unversioned = (format, thread, file, documents) => linesOf(format, thread, { file, v: null, documents });
  for (const [format, file, text] of [[htmlFormat, 'p.html', '<p>目标文字</p>'], [markdownFormat, 'n.md', '目标文字\n']]) {
    const documents = new Map([['text/body', { text }]]);
    const { location } = format.readPlace([{ short: '目标文字' }], documents);
    const [numbered] = unversioned(format, { id: 't-b0d84b5315e1', location }, file, documents);
    assert.equal(numbered.at, 't-b0d84b5315e1:1', file);
    assert.match(numbered.note, /说的是「目标文字」/);
    const [bare] = unversioned(format, { location }, file, documents);
    assert.equal(bare.at, undefined, file);
    assert.match(bare.note, /说的是「目标文字」/);
  }
  assert.deepEqual(unversioned(boardFormat, { id: 't-b0d84b5315e1', location: { ids: ['n8'] } }, FILE, DOCS).map(({ at }) => at), [`${FILE}#elements/n8`]);
});
