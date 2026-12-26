// 网页上的批注和版本记录对得上：账写不成、写成之前进程没了、关着的时候文件被改，补出来的和当场跟的一字不差。
// 一直没有要挪的，账隔一阵才安静地记一次走到了第几版：打开时要补的有上限。白板的那几条在 board-follow-record.test.mjs。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { anchorOf, findAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { failRename } from './support/faults.mjs';
import { setup, waitFor } from './support/mock-coda.mjs';

const NAME = 'index.html';
const LINES = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']];
/** `long`：垫到四千字节以上，版本记录里只放引用。 */
const page = (lines = LINES, { src = 'camp.png', hero = 'hero', more = '', foot = '松果营地', long = false } = {}) => `<!doctype html>\n<html><head><title>露营</title></head>\n<body>\n<h1>周末去露营</h1>\n${more}<div class="${hero}"><img src="${src}" alt="${src}"></div>\n<section class="cards">\n${lines.map(([title, words]) => `  <div class="card"><h3>${title}</h3><p>${words}</p></div>\n`).join('')}</section>\n<div id="list"></div>\n${long ? `<p>${'垫一段很长的话。'.repeat(300)}</p>\n` : ''}<footer>${foot}</footer>\n</body></html>\n`;
const swap = (n, ...now) => LINES.with(n, now);

async function site(t, content = page(), { from, idleMs = 60_000 } = {}) {
  const env = from ?? await setup();
  const file = join(env.workspace, NAME);
  if (!from) await writeFile(file, content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  const { id } = await buffer.open({ session: 's1', path: NAME });
  const book = join(env.state, 'files', id, 'comments.json');
  const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
  return {
    workspace: env.workspace, state: env.state, mock: env.mock, file, buffer, comments, id, book, now,
    write: (text) => buffer.write(id, [{ op: 'set', path: 'text/body', data: { text } }], { actor: 'person', session: 's1' }),
    saved: async () => JSON.parse(await readFile(book, 'utf8')),
    version: async () => (await buffer.snapshot(id)).version,
    anchors: async () => (await comments.list(id)).threads.map((one) => one.location),
    /** 对第 `times` 个 `tag` 说一句。`how`：框里的手另外说的（seen、view），或里面哪几个字（from、to）。 */
    async on(tag, times = 1, how = () => ({})) {
      const text = await now();
      const one = pageOf(text).byTag.get(tag)[times - 1];
      return comments.create(id, { anchor: '', label: tag, location: anchorOf(text, one.n, how(one)), text: '改一下' });
    },
    /** 这一条现在认到哪：[把握, 它的标签, 它的字]。 */
    async points({ id: thread }) {
      const { sure, element, part } = findAnchor(await now(), (await comments.thread(id, thread)).location);
      return [sure, element?.tag ?? null, part ? (await now()).slice(part.start, part.end) : element?.words ?? null];
    },
  };
}
const again = async (t, env, options = {}) => {
  await env.buffer.close();
  return site(t, null, { from: env, ...options });
};
const quietly = async (t, run) => {
  const warned = [];
  const mock = t.mock.method(console, 'warn', (line) => warned.push(line));
  try {
    await run();
  } finally {
    mock.mock.restore();
  }
  return warned;
};
const few = ({ tagEnd }) => ({ from: tagEnd, to: tagEnd + 2 });
const EMPTY = () => ({ view: { wide: 1200, of: [900, 400], at: [0.8, 0.2], empty: true, beside: { tag: 'h3', words: '只待一天' } } });
const DRAWN = () => ({ seen: { words: '还剩 3 个名额', trail: [['p', 0, 1]] } });
/** 各种锚各留一条：一张卡片、里面几个字、图片、空白处、脚本画出来的，再有一条已经关掉的。 */
async function everyKind(env) {
  const made = {
    card: await env.on('div', 3), few: await env.on('p', 2, few), image: await env.on('img'), empty: await env.on('section', 1, EMPTY), drawn: await env.on('div', 5, DRAWN), closed: await env.on('h3', 2),
  };
  await env.comments.setResolved(env.id, made.closed.id, true);
  return made;
}
/** 同一串改动走两遍：一遍账照常写；一遍说完以后账一直写不成，最后进程没了、重开。两边记的一字不差。 */
async function twice(t, content, steps) {
  const run = async (broken) => {
    const env = await site(t, content);
    await everyKind(env);
    const fixed = broken ? failRename(env.book) : null;
    try {
      for (const step of steps) await env.write(step);
      await env.anchors();
    } finally {
      fixed?.();
    }
    const last = broken ? await again(t, env) : env;
    return last.anchors();
  };
  const plain = await run(false);
  let mended;
  const warned = await quietly(t, async () => (mended = await run(true)));
  assert.match(warned.join('\n'), /批注挪过的位置没写进账/, '那一遍账真的没写成');
  assert.deepEqual(mended, plain);
  return plain;
}

test('存下的锚都说得出在哪份文档里：元素、几个字、图片、空白处、脚本画的、整页的空白处', () => {
  const text = page();
  const at = (tag, how = {}, nth = 0) => anchorOf(text, pageOf(text).byTag.get(tag)[nth].n, how);
  const kinds = [at('div'), at('p', few(pageOf(text).byTag.get('p')[0])), at('img'), at('section', EMPTY()), at('div', DRAWN(), 4), at('body', EMPTY()), { whole: true, view: EMPTY().view }];
  for (const location of kinds) assert.deepEqual(htmlFormat.anchorPaths({ location }), ['text/body'], JSON.stringify(location).slice(0, 80));
  assert.deepEqual(htmlFormat.anchorPaths({ location: {} }), []);
});

test('账写不成、又出了几版、进程没了：重开照版本记录一版一版补，和当场跟的一字不差；各种锚都跟着', async (t) => {
  const steps = [
    page([['新来的', '插在前面'], ...swap(1, '只待一整天', '午餐和一段步道')], { src: 'lake.png' }),
    page([['新来的', '插在前面'], ...swap(1, '待一整天', '晚饭和一段步道')], { src: 'lake.png', hero: 'banner', foot: '周末开放' }),
    page([['新来的', '插在前面'], ...swap(1, '睡在山顶', '晚饭和一堆篝火')], { src: 'lake.png', hero: 'banner', more: '<div class="hero"><img src="camp.jpg" alt="营地"></div>\n' }),
  ];
  const [, , image, empty] = await twice(t, page(), steps);
  assert.deepEqual(image.element.attrs.find(([name]) => name === 'src'), ['src', 'lake.png'], '没有字的图片也跟着换了凭据');
  assert.equal(empty.view.empty, true);
  await twice(t, page(), [page([LINES[0], LINES[2]]), page([LINES[0], LINES[2]], { foot: '周末开放' }), page()]); // 删掉、改别处、放回来
  await twice(t, page(LINES, { long: true }), [page(swap(1, '只待一整天', '晚饭和一段步道'), { long: true, src: 'lake.png' }), page(swap(1, '待到天亮', '晚饭和篝火'), { long: true, src: 'hill.png' })]); // 记录里只有引用
});

test('关着的时候文件里改了：打开时跟上，和开着时改的一字不差', async (t) => {
  for (const long of [false, true]) {
    const after = page([['新来的', '插在前面'], ...swap(1, '只待一整天', '晚饭和一段步道')], { long, src: 'lake.png' });
    const live = await site(t, page(LINES, { long }));
    await everyKind(live);
    await live.write(after);
    const away = await site(t, page(LINES, { long }));
    const made = await everyKind(away);
    await away.buffer.flush(away.id);
    await away.buffer.close();
    await writeFile(away.file, after);
    const next = await site(t, null, { from: away });
    assert.deepEqual(await next.anchors(), await live.anchors());
    assert.equal((await next.points(made.image))[1], 'img');
    assert.equal((await next.points(made.card))[2].includes('只待一整天'), true);
    assert.equal((await next.saved()).followed, await next.version());
  }
});

test('一直没有要挪的：二十版才安静地记一次走到第几版，不涨 rev、不推事件；进程没了照样补齐', async (t) => {
  const env = await site(t);
  const one = await env.on('h3', 2);
  const { rev, followed: from } = await env.saved();
  const events = [];
  const stop = await env.buffer.connect(env.id, {}, { send: (event) => events.push(event.type), end() {} });
  t.after(stop);
  const seen = [];
  for (let n = 1; n <= 45; n += 1) {
    await env.write(page(LINES, { foot: `第 ${n} 次改` }));
    assert.equal((await env.comments.list(env.id)).rev, rev);
    seen.push((await env.saved()).followed - from);
  }
  assert.deepEqual([...new Set(seen)], [0, 20, 40]);
  assert.deepEqual([seen[18], seen[19], (await env.saved()).rev, events.includes('comments')], [0, 20, rev, false]);
  // 进程没了：另起一套，从记下的那一版往后补。
  const cold = createComments({ host: env.mock.host, state: env.state, buffer: { version: env.buffer.version, onCommit() {}, onRelease() {}, publish() {} } });
  assert.deepEqual((await cold.list(env.id)).threads.map((thread) => thread.location), await env.anchors());
  assert.equal((await env.saved()).followed - from, 40, '只是打开看看，不写盘');
  assert.equal((await env.points(one))[0], 'exact');
});

test('空闲释放之前把走到第几版记下来；整个关掉的时候不写，留给下一个进程照记录补', async (t) => {
  const env = await site(t, page(), { idleMs: 30 });
  await env.on('h3', 2);
  const { rev, followed } = await env.saved();
  await env.write(page(LINES, { foot: '改一次' }));
  await waitFor(async () => (await env.saved()).followed === followed + 1, '释放之前写了');
  await waitFor(async () => env.buffer.loaded().length === 0, '放掉了');
  assert.equal((await env.saved()).rev, rev);
  const next = await again(t, env);
  await next.write(page(swap(0, '两天两夜', '营地'), { foot: '再改' }));
  await next.anchors();
  const before = await readFile(next.book, 'utf8');
  await next.buffer.close();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await readFile(next.book, 'utf8'), before);
});

test('挪过却没写成的：挪的那时就涨 rev、推事件；下一版没有要挪的也补写，不再涨、不再推', async (t) => {
  const env = await site(t);
  const one = await env.on('h3', 2);
  const { rev } = await env.saved();
  const events = [];
  const stop = await env.buffer.connect(env.id, {}, { send: (event) => event.type === 'comments' && events.push(event.rev), end() {} });
  const broken = async (text) => {
    const fixed = failRename(env.book);
    const warned = await quietly(t, async () => {
      await env.write(text);
      await env.anchors();
    });
    fixed();
    assert.match(warned.join('\n'), /批注挪过的位置没写进账/);
  };
  const without = (foot) => page([LINES[0], LINES[2]], { foot });
  await broken(without('删掉一张'));
  await broken(without('又改了别处'));
  const held = await env.anchors();
  assert.notDeepEqual((await env.saved()).threads[0].location, held[0]);
  assert.deepEqual(events, [rev + 1], '没写成，页面照样知道挪了');
  assert.equal((await env.comments.list(env.id)).rev, rev + 1);
  await env.write(without('再改别处'));
  assert.deepEqual(await env.anchors(), held);
  const now = await env.saved();
  assert.deepEqual([now.threads[0].location, now.rev, now.followed, events], [held[0], rev + 1, await env.version(), [rev + 1]]);
  stop();
  assert.equal((await env.points(one))[0], 'gone');
});

test('安静地记一次没写成：批注照样在、照样跟，只留一句警告，下一版再试', async (t) => {
  const env = await site(t);
  await env.on('h3', 2);
  for (let n = 1; n < 20; n += 1) await env.write(page(LINES, { foot: `${n}` }));
  await env.anchors();
  const { followed } = await env.saved();
  const fixed = failRename(env.book);
  const warned = await quietly(t, async () => {
    await env.write(page(LINES, { foot: '第二十次' }));
    assert.equal((await env.anchors()).length, 1);
  });
  fixed();
  assert.match(warned.join('\n'), /第几版没记下/);
  assert.equal((await env.saved()).followed, followed);
  await env.write(page(LINES, { foot: '再一次' }));
  await env.anchors();
  assert.equal((await env.saved()).followed, followed + 21);
});
