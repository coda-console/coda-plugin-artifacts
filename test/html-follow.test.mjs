// 网页上存下的批注，文件每变一次都跟着走：助手直接改文件、人在别处改、经工具改、没开着的时候被改。真的模块，只有宿主是假的。
import assert from 'node:assert/strict';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { anchorOf, findAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { samplePage } from '../scripts/html-sample.mjs';
import { CHANGES, change, judge, modelOf, write } from './support/html-model.mjs';
import { setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const NAME = 'index.html';
const card = ([title, body]) => `  <div class="card"><h3>${title}</h3><p>${body}</p></div>\n`;
const pageWith = (cards, more = '') => `<!doctype html>\n<title>露营</title>\n<h1>周末去露营</h1>\n<section class="cards">\n${cards.map(card).join('')}</section>\n${more}<footer>松果营地，周末开放。</footer>\n`;
const CARDS = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']];

async function start(t, content) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  await main.activate(env.mock.coda);
  const { buffer, comments } = main;
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: NAME });
  const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
  const swapFile = async (text) => {
    await writeFile(`${file}.new`, text);
    await rename(`${file}.new`, file);
  };
  return {
    ...env, id, buffer, comments, now,
    /** 直接换文件（助手用自己的工具改、人在别的编辑器里存），再核对一次盘上的。 */
    async outside(text) {
      await buffer.flush(id);
      await swapFile(text);
      await buffer.snapshot(id, { checkDisk: true });
      assert.equal(await now(), text);
    },
    /** 没开着的时候换了文件，再打开。 */
    async away(text) {
      await buffer.close();
      await swapFile(text);
      await main.activate(env.mock.coda);
      const again = main.buffer;
      t.after(() => again.close().catch(() => {}));
      assert.equal((await again.open({ session: 's1', path: NAME })).id, id);
    },
    person: (text) => buffer.write(id, [{ op: 'set', path: 'text/body', data: { text } }], { actor: 'person', session: 's1' }),
    tool: (input) => env.mock.invoke(TEXT_KIND, 'write', { file: NAME, ...input }, 's1'),
    read: () => env.mock.invoke(TEXT_KIND, 'read', { file: NAME }, 's1'),
    async on(tag, times = 1, options = () => ({})) {
      const text = await now();
      const one = pageOf(text).byTag.get(tag)[times - 1];
      return comments.create(id, { anchor: '', label: tag, location: anchorOf(text, one.n, options(one)), text: '改一下' });
    },
    /** 账上这一条现在指着什么：[把握, 它的字]。 */
    async points({ id: thread }) {
      const { location } = await main.comments.thread(id, thread);
      const text = (await main.buffer.snapshot(id)).documents[0].data.text;
      const { sure, element, part } = findAnchor(text, location);
      return [sure, part ? text.slice(part.start, part.end) : element?.words ?? null];
    },
    rev: async () => (await main.comments.list(id)).rev,
  };
}
const renamed = (name, words = CARDS[1][1]) => CARDS.with(1, [name, words]);

test('直接改文件：一版一版改到和留话时全不一样，还指着那一张；每一版单看都认得出', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const [one, few, closed] = [await env.on('h3', 2), await env.on('p', 2, ({ tagEnd }) => ({ from: tagEnd, to: tagEnd + 2 })), await env.on('h3', 2)];
  assert.deepEqual(await env.points(few), ['exact', '午餐']);
  await env.comments.setResolved(env.id, closed.id, true);
  for (const [name, words] of [['只待一整天', '午餐和一段步道'], ['待一整天', '晚饭和一段步道'], ['玩一整天', '晚饭和一条小溪'], ['玩一整晚', '晚饭和一堆篝火'], ['睡在山顶', '晚饭和一堆篝火']]) await env.outside(pageWith(renamed(name, words)));
  assert.deepEqual([await env.points(one), await env.points(closed)].map(([sure, words]) => [sure === 'gone' || sure === 'exact', words]), [[false, '睡在山顶'], [false, '睡在山顶']]);
  assert.notEqual((await env.points(few))[0], 'gone');
});

test('名字整个换掉、别处一个没动：说「可能是这一处」，不说没了，也不说准', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const one = await env.on('h3', 2);
  await env.outside(pageWith(renamed('看星星去')));
  assert.deepEqual(await env.points(one), ['guess', '看星星去']);
  await env.outside(pageWith(renamed('看月亮去')));
  assert.deepEqual(await env.points(one), ['guess', '看月亮去'], '猜的接着是猜的');
});

test('写了一半的那句（锚在编辑器手上）和存下的一样跟：名字整个换掉也说得出可能是哪一处', () => {
  const [before, after] = [pageWith(CARDS), pageWith(renamed('看星星去'))];
  const anchor = JSON.stringify(anchorOf(before, pageOf(before).byTag.get('h3')[1].n));
  const { sure, at } = pageTools.target(after, pageTools.follow(anchor, before, after));
  assert.deepEqual([sure, at?.n], ['guess', pageOf(after).byTag.get('h3')[1].n]);
});

test('整张删掉：记一笔没了，不挂到旁边长得像的上；放回来还是准的', async (t) => {
  const same = ['甲线营地', '乙线营地', '丙线营地'].map((name) => [name, `${name}的说明`]);
  const env = await start(t, pageWith(same));
  const one = await env.on('h3', 2);
  const rev = await env.rev();
  await env.outside(pageWith(same.toSpliced(1, 1)));
  assert.deepEqual(await env.points(one), ['gone', null]);
  assert.equal(await env.rev(), rev + 1, '记一笔');
  await env.outside(pageWith(same.toSpliced(1, 1), '<p>又加了一段</p>\n'));
  assert.equal(await env.rev(), rev + 1, '没了的不再改账');
  await env.outside(pageWith(same));
  assert.deepEqual(await env.points(one), ['exact', '乙线营地']);
  const back = await env.rev();
  await env.outside(pageWith(same.with(1, ['乙线营地二', same[1][1]])));
  assert.equal((await env.points(one))[0], 'likely');
  await env.outside(pageWith(same));
  assert.deepEqual(await env.points(one), ['exact', '乙线营地'], '改了又改回去');
  assert.equal(await env.rev(), back);
});

test('旧的还认得出的不改账：别处插几行、改几个字，写多少版都一样', async (t) => {
  const env = await start(t, pageWith(CARDS));
  await env.on('h3', 2);
  const rev = await env.rev();
  for (let n = 1; n <= 4; n += 1) await env.outside(pageWith(CARDS, `<p>又加了 ${n} 段</p>\n`.repeat(n)));
  await env.person(pageWith(CARDS.with(0, ['三天两夜', '换了'])));
  assert.equal(await env.rev(), rev);
});

test('没开着的时候被改：再打开时一样跟上，网页大到记录里只存引用也一样', async (t) => {
  for (const more of ['', `<p>${'很长的一段说明。'.repeat(2000)}</p>\n`]) {
    const env = await start(t, pageWith(CARDS, more));
    const one = await env.on('h3', 2);
    await env.away(pageWith(renamed('看星星去'), more));
    assert.deepEqual(await env.points(one), ['guess', '看星星去'], `${more.length} 字`);
  }
});

test('助手经工具改：知道换了哪几段，自己的、别人的都还是准的，账上存的也是', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const [mine, other] = [await env.on('h3', 2), await env.on('p', 2)];
  await env.comments.send(env.id, mine.id, { session: 's1' });
  await env.read();
  const done = await env.tool({ item: mine.id, edits: [{ old: '只待一天', new: '看星星去' }, { old: '午餐和一段步道', new: '帐篷、望远镜' }] });
  assert.deepEqual([done.anchor.places.length, done.anchor.places[0].sure, done.anchor.places[0].gone], [1, undefined, undefined]);
  assert.deepEqual([await env.points(mine), await env.points(other)], [['exact', '看星星去'], ['exact', '帐篷、望远镜']]);
});

test('助手只改了标题：账上先凭两份文字跟过一步，知道换了哪几段的盖过它，仍是准的', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const [mine, other] = [await env.on('h3', 2), await env.on('h3', 2)];
  await env.comments.send(env.id, mine.id, { session: 's1' });
  await env.read();
  await env.tool({ item: mine.id, edits: [{ old: '只待一天', new: '看星星去' }] });
  assert.deepEqual([await env.points(mine), await env.points(other)], [['exact', '看星星去'], ['exact', '看星星去']]);
});

test('人在这里写（不经文件）也跟；账上有一条是坏的，别的照样跟', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const text = await env.now();
  const at = anchorOf(text, pageOf(text).byTag.get('h3')[1].n);
  await env.comments.create(env.id, { anchor: '', label: '坏的', location: { ...at, element: { ...at.element, attrs: null } }, text: '坏的' });
  const one = await env.on('h3', 2);
  await env.person(pageWith(renamed('看星星去')));
  assert.deepEqual(await env.points(one), ['guess', '看星星去']);
});

test('恢复这一样：放回去的那一张、它里面的、隔壁的批注都还指着原来那一处', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const old = await env.now();
  await env.person(pageWith([CARDS[0], ['只待一天', '午餐，再走一段很长很长的步道'], CARDS[2]], '<p>新加的一段</p>\n'));
  const [title, body, next] = [await env.on('h3', 2), await env.on('p', 2), await env.on('p', 3)];
  const back = pageTools.putBack(old, await env.now(), pageOf(old).byTag.get('div')[1].n);
  assert.equal(back.how, 'write');
  await env.person(back.text);
  assert.ok((await env.now()).includes('新加的一段'), '别处照现在的');
  const all = [await env.points(title), await env.points(body), await env.points(next)];
  assert.deepEqual(all.map(([, words]) => words), ['只待一天', '午餐和一段步道', '帐篷、手工和星星']);
  for (const [sure] of [all[0], all[2]]) assert.ok(sure === 'exact' || sure === 'likely', '没换过字的不说「可能」');
  assert.notEqual(all[1][0], 'gone');
});

test('不归它管的回答 null：指着整页的、别的文档、删了和新建的', () => {
  const page = pageWith(CARDS);
  const change = { path: 'text/body', before: { text: page }, after: { text: page.replace('只待一天', '看星星去') } };
  const at = anchorOf(page, pageOf(page).byTag.get('h3')[1].n);
  assert.ok(htmlFormat.followAnchor(at, [change]));
  assert.equal(htmlFormat.followAnchor({ whole: true }, [change]), null);
  assert.equal(htmlFormat.followAnchor(at, [{ ...change, path: 'text/other' }]), null);
  assert.equal(htmlFormat.followAnchor(at, [{ ...change, before: null }]), null);
  assert.equal(htmlFormat.followAnchor(at, [{ ...change, after: null }]), null);
});

/** 从第一版的第 `nth` 个标题走过每一版：[把握, 它的字, 换没换锚, 是第几个标题]。 */
function through(nth, versions, options = () => ({})) {
  const pages = versions.map((cards) => pageWith(cards));
  const one = pageOf(pages[0]).byTag.get('h3')[nth - 1];
  let location = anchorOf(pages[0], one.n, options(one));
  return pages.slice(1).map((page, n) => {
    const next = htmlFormat.followAnchor(location, [{ path: 'text/body', before: { text: pages[n] }, after: { text: page } }]);
    location = next ?? location;
    const { sure, element } = findAnchor(page, location);
    return [sure, element?.words ?? null, next !== null, element && pageOf(page).byTag.get('h3').indexOf(element) + 1];
  });
}

test('一模一样的删掉一个，剩下的接着改：一直说可能是它，不说没了', () => {
  const [twin, other] = [['丙线营地', '晚饭和一段步道'], ['版本', '乙的说明']];
  assert.deepEqual(through(1, [[twin, other, twin], [other, twin], [['版本', '一样。'], twin], [['版本', '一样。'], ['丙线营地', '甲的说明']]]).map(([sure, words]) => [sure, words]), [['guess', '丙线营地'], ['guess', '丙线营地'], ['guess', '丙线营地']]);
});

test('改来改去，中间旁边那张变得像它、最后和旁边那张同名：还是原来那一张，不认到旁边', () => {
  const last = ['乙线营地', '一样。'];
  const steps = through(2, [
    [['乙线营地', '甲的说明'], ['丙线营地', '一样。'], ['乙线营地', '午餐和一段步道']],
    [['乙线营地', '甲的说明'], ['丙线营地', '乙的说明'], ['乙线营地', '午餐和一段步道']],
    [['乙线营地', '甲的说明'], ['丙线营地', '乙的说明'], last],
    [['甲线营地', '甲的说明'], ['丙线营地', '乙的说明'], last],
    [['甲线营地', '甲的说明'], ['甲线营地', '乙的说明'], last],
  ]);
  assert.deepEqual(steps.map(([sure, words, , nth]) => [sure, words, nth]), [...Array(3).fill(['likely', '丙线营地', 2]), ['guess', '甲线营地', 2]]);
});

test('指着几个字：里面那一句整个换掉，跟到换上的那句，说是推的；换掉的只剩标签，说没了，元素还在', () => {
  const page = pageWith(CARDS);
  const one = pageOf(page).byTag.get('h3')[1];
  const at = anchorOf(page, one.n, { from: one.tagEnd, to: one.tagEnd + 2 });
  const to = (text) => [text, htmlFormat.followAnchor(at, [{ path: 'text/body', before: { text: page }, after: { text } }])];
  const [swapped, there] = to(page.replace('只待一天', '看星星去'));
  assert.deepEqual([there.element.part, there.text.quote, there.element.words, findAnchor(swapped, there).sure], [true, '看星星去', '看星星去', 'likely']);
  const [empty, gone] = to(page.replace('只待一天', ''));
  const { sure, element, part } = findAnchor(empty, gone);
  assert.deepEqual([gone.element.part, gone.text.quote, gone.text.lost, element?.tag, part], [true, '只待', true, 'h3', null], `说是「${sure}」`);
  assert.match(htmlFormat.describeAnchor({ location: gone }, new Map([['text/body', { text: empty }]])), /「只待」/);
  const back = htmlFormat.followAnchor(gone, [{ path: 'text/body', before: { text: empty }, after: { text: page } }]);
  assert.deepEqual([findAnchor(page, back).sure, back.text.quote, back.text.start], ['exact', '只待', one.tagEnd], '放回来又认得');
});

test('指着几个字：跟的是字，元素就是现在装着它们的那个——挪到别的元素里、外面包一层、整张换位置都跟着；只在前面加几行不告诉页面', async (t) => {
  const env = await start(t, pageWith(CARDS));
  const few = await env.on('p', 2, ({ tagEnd }) => ({ from: tagEnd, to: tagEnd + 2 }));
  const holder = async () => (await env.comments.thread(env.id, few.id)).location.element.tag;
  const rev = await env.rev();
  await env.person(pageWith(CARDS).replace('<h1>', '<p>先看这里。</p>\n<h1>'));
  assert.deepEqual([await env.points(few), await env.rev()], [['exact', '午餐'], rev]);
  await env.person(pageWith(CARDS).replace('午餐和一段步道', '<b>午餐</b>和一段步道'));
  assert.deepEqual([await env.points(few), await holder()], [['exact', '午餐'], 'b']);
  await env.outside(pageWith([CARDS[1], CARDS[2], CARDS[0]]));
  assert.deepEqual([await env.points(few), await holder()], [['exact', '午餐'], 'p']);
  await env.outside(pageWith([['只待一天', ''], CARDS[2], CARDS[0]], '<h2>午餐和一段步道</h2>\n'));
  assert.deepEqual([await env.points(few), await holder()], [['exact', '午餐'], 'h2']);
});

test('指着几个字：别处的字改了不算碰到它，装着它的标签换了样子算；Windows 换行的网页一样跟', () => {
  const page = pageWith(CARDS);
  const one = pageOf(page).byTag.get('p')[1];
  const at = anchorOf(page, one.n, { from: one.tagEnd, to: one.tagEnd + 2 });
  const touched = (text) => htmlFormat.anchorTouched(at, { text: page }, { text }, {}).touched;
  assert.deepEqual([page.replace('一段步道', '一条小溪'), page.replace('<p>午餐', '<p class="lead">午餐'), page.replace('午餐', '晚餐')].map(touched), [false, true, true]);
  const [crlf, next] = [page, page.replace('<h1>', '<p>新加的</p>\n<h1>').replace('午餐和', '丰盛的午餐和')].map((text) => text.replaceAll('\n', '\r\n'));
  const own = pageOf(crlf).byTag.get('p')[1];
  // 记录里的段照 \n 算，和原文差着每行一个字：不能拿来就用。
  const moved = htmlFormat.followAnchor(anchorOf(crlf, own.n, { from: own.tagEnd, to: own.tagEnd + 2 }), [{ path: 'text/body', before: { text: crlf }, after: { text: next }, s: [[37, 37, 11], [150, 150, 3]], actor: 'person' }]);
  const { sure, part } = findAnchor(next, moved);
  assert.deepEqual([sure, next.slice(part.start, part.end)], ['exact', '午餐']);
});

test('新写的一条指着几个字，交到时网页刚又变了：从它照的那一版起跟过来，同样的字有好几处也不串', async (t) => {
  const same = CARDS.map(([name]) => [name, '同一句说明']);
  const env = await start(t, pageWith(same));
  const old = await env.now();
  const one = pageOf(old).byTag.get('p')[1];
  const location = anchorOf(old, one.n, { from: one.tagEnd, to: one.tagEnd + 2 });
  await env.person(pageWith([['新的一张', '同一句说明'], ...same]));
  const { id } = await env.comments.create(env.id, { anchor: '', label: '字', location, text: '改一下' });
  const { text, element } = (await env.comments.thread(env.id, id)).location;
  assert.deepEqual([text.start, element.part], [pageOf(await env.now()).byTag.get('p')[2].tagEnd, true]);
});

test('页面上：前面多了几行，指着几个字的先跟着平移，同样的字有好几处也不串', () => {
  const same = CARDS.map(([name]) => [name, '同一句说明']);
  const [before, after] = [pageWith(same), pageWith([['新的一张', '同一句说明'], ...same])];
  const one = pageOf(before).byTag.get('p')[1];
  const anchor = JSON.stringify(anchorOf(before, one.n, { from: one.tagEnd, to: one.tagEnd + 2 }));
  assert.equal(pageTools.target(after, pageTools.kept(anchor, before, after)).at.n, pageOf(after).byTag.get('p')[2].n);
  const done = pageTools.kept(anchor, before, after);
  assert.equal(pageTools.kept(done, before, after), done, '已经照改完的记了，不再挪一次');
});

// 随机里碰上过的几类，各写一个最小的。
const small = (inside) => `<!doctype html>\n<body>\n<p>开头这一段一直没有变过。</p>\n${inside}\n<p>结尾这一段也一直没有变过。</p>\n</body>\n`;
/** 留话在 `pick` 那一个上，一版一版跟：最后说的把握，指着的那一样的源码。 */
function after(pick, ...pages) {
  const texts = pages.map(small);
  let location = anchorOf(texts[0], pageOf(texts[0]).starts.get(texts[0].indexOf(pick)).n);
  for (let n = 1; n < texts.length; n += 1) location = followed(location, texts[n - 1], texts[n]);
  const { sure, element } = findAnchor(texts.at(-1), location);
  return [sure, element && texts.at(-1).slice(element.start, element.end)];
}

test('壳换了标签，里面的一样没少，旁边又新写一块像它的：不说多半是新写的那一块', () => {
  const [sure, source] = after('<div class="card"', '<div class="card"><img src="b.png"><a href="#0">查看</a></div>', '<div class="lead"><img src="b.png"><a href="#2">价格</a></div><section class="card"><img src="b.png"><a href="#0">查看</a></section>');
  assert.ok(sure === 'guess' || sure === 'gone', `说是「${sure}」：${source}`);
});

test('外面一层壳拆了，同时里面也改了几个字：指着原来装在里面的那一块，算对', () => {
  const inner = (words) => `<div class="lead"><h3>周末去露营</h3><p>${words}</p></div>`;
  const [sure, source] = after('<div><div class="lead">', `<div>${inner('周六上午十点集合出发')}</div>`, inner('周六上午九点集合出发'));
  assert.ok(['likely', 'guess'].includes(sure) && source === inner('周六上午九点集合出发'), `说是「${sure}」：${source}`);
});

test('一模一样的两块删掉一块：剩下那块和留话时一字不差，文件里分不出是谁，说准的也算对', () => {
  const [item, other] = ['<li>两天一夜，<b>帐篷</b>自己带。</li>', '<li>只待一天</li>'];
  const [, source] = after('<b>', `<ul>${item}${item}${other}</ul>`, `<ul>${item}${other}</ul>`);
  assert.equal(source, '<b>帐篷</b>');
});

test('删掉一块，原处写上一块抄来的、只差两个字的：只说可能是，不说多半是', () => {
  const box = (words, src) => `<div><img src="${src}.png"><a href="#1">${words}</a></div>`;
  const [sure, source] = after('<a href="#1">了解更多', `${box('了解更多', 'b')}${box('价格更多', 'a')}`, `${box('价格更多', 'a')}${box('价格更多', 'a')}`);
  assert.ok(sure === 'guess' || sure === 'gone', `说是「${sure}」：${source}`);
});

// ---- 随机：和只按记号跟踪的笨办法比 ----

// 平常跑这三颗：6 有一字不差的几张卡片删了又抄回来、和指到别的上说「可能是」的，11 有壳换了标签、旁边又新写一块像它的，都在前 20 轮里。给了 SEED 就只跑那一颗。
const RUNS = process.env.SEED ? [[Number(process.env.SEED), Number(process.env.ROUNDS ?? 60)]] : [[1, Number(process.env.ROUNDS ?? 60)], [6, 20], [11, 20]];
const followed = (location, before, after) => htmlFormat.followAnchor(location, [{ path: 'text/body', before: { text: before }, after: { text: after } }]) ?? location;

/** 一个元素里面写着什么：外面那对标签、空白、省没省结束标签都不算。 */
const insideOf = (source) => source.replace(/^<[^>]*>/, '').replace(/<\/[a-z0-9]+>$/, '').replace(/\s+|<\/(?:li|p|td|tr)>/g, '');

/** 改之前，`other` 是不是 `mark` 外面或里面的一层壳：一个套着另一个，里面写着的有一半以上一样。 */
function shellOf({ text, spans }, mark, other) {
  if (!spans.has(other)) return false;
  const [mine, found] = [mark, other].map((one) => spans.get(one));
  if (!(found[0] >= mine[0] && found[1] <= mine[1]) && !(mine[0] >= found[0] && mine[1] <= found[1])) return false;
  const [a, b] = [mine, found].map((span) => insideOf(text.slice(...span)).length).sort((x, y) => x - y);
  return a >= b / 2;
}

/** 一页改八次，中间有时退回上一步；每个元素一条批注。回答各种说法的次数。 */
function walk(follow, seed, rounds) {
  const count = { there: 0, lost: 0, wrong: 0, deleted: 0, clung: 0, beside: 0, mistaken: 0, guessed: 0, raised: 0 };
  for (let round = 0; round < rounds; round += 1) {
    const rng = random(700_000_000 + seed * 100_000 + round);
    const model = modelOf(rng);
    const style = { pretty: rng.next() < 0.6 };
    const past = [];
    let before = write(model.page, style);
    let held = [...before.at].map(([mark, start]) => ({ mark, was: before.text.slice(...before.spans.get(mark)), firm: insideOf(before.text.slice(...before.spans.get(mark))), location: anchorOf(before.text, pageOf(before.text).starts.get(start).n) }));
    for (let step = 0; step < 8; step += 1) {
      const copies = [];
      if (past.length > 0 && rng.next() < 0.2) {
        model.page = past.pop();
        [, model.root] = model.page.kids;
      } else {
        past.push(structuredClone(model.page));
        for (let n = 1 + rng.int(2); n > 0; n -= 1) copies.push(...(change(model, rng.pick(CHANGES))?.copies ?? []));
      }
      const after = write(model.page, style);
      if (after.text === before.text) break;
      const placesOf = judge(before, after, copies);
      held = held.filter((one) => {
        // 上一步还对着的，这一步才算它的：前面已经跟错、说不准的，后面错多少步都是那一次。
        const { sure: then, element: at } = findAnchor(before.text, one.location);
        const right = at !== null && at.start === before.at.get(one.mark);
        const places = new Set(before.at.has(one.mark) ? placesOf(one.mark) : after.at.has(one.mark) ? [after.at.get(one.mark)] : []);
        if (places.size > 1) return false; // 两处都说得通
        one.location = follow(one.location, before.text, after.text);
        assert.ok(JSON.stringify(one.location).length <= 4096);
        const { sure, element } = findAnchor(after.text, one.location);
        const [place] = places;
        // 猜的没有新凭据不会升：升回去的，指着的和猜之前那一处一字不差。
        const words = element && insideOf(after.text.slice(element.start, element.end));
        if (then === 'guess') count.guessed += 1;
        if (then === 'guess' && (sure === 'exact' || sure === 'likely') && words !== one.firm) count.raised += 1;
        if (sure === 'exact' || sure === 'likely') one.firm = words;
        if (place === undefined) {
          count.deleted += 1;
          if (sure !== 'gone') count.clung += 1;
          // 真的没了：认到的那一个和它一字不差（文件里分不出是谁）、或只是它外面里面多一层少一层的壳，都算对：壳没了，装着的东西还在那里。
          // 同一步里面也改了几个字的，字对不上，看改之前：那一个原来就是它外面、里面的一层，装着的有一半以上一样（shellOf）。
          if (sure !== 'gone' && right) {
            const [mine, found] = [before.text.slice(...before.spans.get(one.mark)), after.text.slice(element.start, element.end)].map(insideOf);
            if (!mine.includes(found) && !found.includes(mine) && !shellOf(before, one.mark, [...after.at].find(([, start]) => start === element.start)[0])) {
              // 指到别的上了：说「可能是」的单独计数，说「多半是」「准的」一次都不许。
              count.beside += 1;
              if (sure !== 'guess') count.mistaken += 1;
            }
          }
        } else {
          count.there += 1;
          if (sure === 'gone') count.lost += 1;
          if (after.at.get(one.mark) !== place) one.mark = [...after.at].find(([, start]) => start === place)[0];
        }
        // 说准的只许错在一种上：那里和留话时一字不差（原来的没了，抄出来的那份还在），文件里分不出来。
        if (sure === 'exact' && element.start !== place) {
          count.wrong += 1;
          const bare = (text) => text.replace(/\s+|<\/(?:li|p|td|tr)>/g, '');
          assert.equal(bare(after.text.slice(element.start, element.end)), bare(one.was), `种子 ${seed}，第 ${round} 轮第 ${step} 步`);
        }
        return true;
      });
      before = after;
    }
  }
  return count;
}

for (const [seed, rounds] of RUNS) {
  test(`随便改、随便退，每个元素上都有一条：还在的几乎不说没了，准的不错，真删了的也不多挂（种子 ${seed}，${rounds} 轮）`, (t) => {
    const [kept, moved] = [walk((location) => location, seed, rounds), walk(followed, seed, rounds)];
    const rate = ({ lost, there }) => lost / there;
    const line = (name, all) => `${name}：还在的 ${all.there} 次，说没了 ${(100 * rate(all)).toFixed(2)}%；删掉的 ${all.deleted} 次，还说有的 ${all.clung}，其中指到别的上、说「可能是」的 ${all.beside - all.mistaken}；准的错 ${all.wrong}`;
    t.diagnostic(line('不跟', kept));
    t.diagnostic(line('跟', moved));
    assert.equal(moved.mistaken, 0, `删掉的认到了别的上，还说准的、多半是，${moved.mistaken} 次`);
    assert.ok(moved.beside <= 3, `删掉的认到了别的上、说「可能是」，${moved.beside} 次`);
    assert.ok(moved.guessed > 10 * rounds);
    assert.equal(moved.raised, 0, `猜的没有凭据就升上去 ${moved.raised} 次`);
    // 和不跟的比，只求明显少：不跟的丢多少看这颗种子碰上几次大改，有的本来就少（种子 3 只有 2.8%）。
    assert.ok(rate(moved) < 0.03 && rate(moved) < 0.7 * rate(kept), line('跟', moved));
    assert.ok(moved.clung <= kept.clung + 0.06 * kept.deleted, line('跟', moved));
    assert.ok(moved.wrong <= kept.wrong + 2, line('跟', moved));
  });
}

test('页面先照同一套算法跟：和模块存下的一模一样，不换的照旧', () => {
  const page = (h3, p) => samplePage({ cards: [['两天一夜', '营地'], [h3, p], ['带上孩子', '帐篷']] });
  const [before, after] = [page('只待一天', '午餐和一段步道'), page('玩一整晚', '午餐和一段步道')];
  const n = [...before.slice(0, before.indexOf('<h3>只待一天')).matchAll(/<[a-z][^>]*>/g)].length;
  const anchor = pageTools.anchor(before, { n, tag: 'h3', words: '只待一天', size: [300, 40], wide: 700 });
  assert.equal(pageTools.target(after, anchor).sure, 'gone');
  const next = pageTools.kept(anchor, before, after);
  assert.deepEqual(JSON.parse(next), followed(JSON.parse(anchor), before, after));
  assert.notEqual(pageTools.target(after, next).sure, 'gone');
  assert.equal(pageTools.kept(anchor, before, before.replace('两天一夜', '三天两夜')), anchor);
  assert.equal(pageTools.kept('', before, after), '');
});
