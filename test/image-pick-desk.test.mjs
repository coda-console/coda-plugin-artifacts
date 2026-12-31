// 点选在台面上的先后（desk.mjs 的 pick）：进程是假的，什么时候答由测试定。真的进程在 image-pick-child.test.mjs。
import assert from 'node:assert/strict';
import { readdir, stat, truncate, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { SEEN_BYTES } from '../plugin/lib/image/pick.mjs';
import { clockOf } from './support/desk-world.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { tempDir, waitFor } from './support/mock-coda.mjs';

const PATHS = { encoder: `/models/${'e'.repeat(64)}`, decoder: `/models/${'d'.repeat(64)}`, runtime: `/models/${'a'.repeat(64)}` };
const POINT = { on: [[100, 100]], not: [] };
const FOUND = { of: [4, 4], box: [0, 0, 8, 8], share: 0.01 };

/** `heard`：进程们听到的；`next(干什么的)` 等到下一句那样的话。答法见 `done`。 */
async function world({ paths = PATHS, clock } = {}) {
  const heard = [], verified = [], stopped = [], store = shelfAt(await tempDir()); // stopped：喊过停的那几件
  let taken = 0;
  const host = {
    async spawn(command, args) {
      const stdout = Object.assign(new EventEmitter(), { resume() {} });
      let finish;
      const exited = new Promise((resolve) => (finish = resolve)), kill = () => (stdout.emit('end'), finish({ code: null }));
      const write = (text) => {
        const it = JSON.parse(text);
        if (it.cancel !== undefined) return void stopped.push(it.cancel);
        const reply = async (body) => (stdout.emit('data', Buffer.from(`${JSON.stringify({ id: it.id, ok: true, ...body })}\n`)), flush());
        heard.push({
          ...it, lane: args[1], reply, die: kill,
          /** 照真进程的样子做完：该写的文件写上，再回话。 */
          async done(more = {}) {
            if (it.do === 'small') await writeFile(it.to, 'small');
            if (it.shrink) await writeFile(it.shrink, 'small');
            if (it.do === 'tiles') for (const { to } of it.tiles) await writeFile(to, 'tile');
            if (it.keep) await writeFile(it.keep, Buffer.alloc(SEEN_BYTES));
            if (it.do === 'pick') for (const to of [it.to ?? []].flat()) await writeFile(to, 'mask');
            const body = it.do === 'pick' ? (it.points ? { found: FOUND } : {}) : it.do === 'tiles' ? { tiles: it.tiles.map(() => ({ w: 1, h: 1 })) } : {};
            await reply({ ...body, ...more });
          },
        });
      };
      return { stdout, stderr: { resume() {} }, stdin: { on() {}, end: kill, write }, exited, kill };
    },
  };
  const models = paths === 'none' ? null : { paths: async () => (typeof paths === 'function' ? paths() : paths), verify: async (name) => verified.push(name) };
  const desk = deskFor(host, { models, ...(clock && { clock }) });
  const canvas = (letter = 'a') => ({ v: 1, w: 3000, h: 2000, src: letter.repeat(64), kind: 'jpeg', space: 'srgb' });
  const source = async (key) => `/matter/${key}`;
  const pick = (letter, more) => desk.pick({ canvas: canvas(letter), source, store, slot: 'f pick', ...more });
  const next = async (what) => {
    await waitFor(() => heard.slice(taken).some((one) => !what || one.do === what), `听到 ${what}`, 5000);
    const at = heard.findIndex((one, i) => i >= taken && (!what || one.do === what));
    taken = at + 1;
    return heard[at];
  };
  /** 什么都不会再来了才算数：等几轮读盘。每一轮真读一次盘：线程池忙的时候跟着慢，不会先数完。 */
  const quiet = async () => {
    for (let i = 0; i < 20; i++) {
      await stat(import.meta.filename);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return heard.length - taken;
  };
  return { desk, heard, verified, stopped, store, canvas, source, pick, next, quiet };
}
/** 做一张照片的看图和一次点选，留下缓存。 */
async function seen(w, letter, points = POINT) {
  const asked = w.pick(letter, { points });
  (await w.next('small')).done();
  await (await w.next('pick')).done();
  return asked;
}
const settled = (promise) => promise.then((value) => ({ value }), (error) => ({ code: error instanceof DOMException ? error.name : error.code, message: error.message }));

test('没下载：什么进程都不起，抛 need_model', async () => {
  for (const paths of [null, 'none']) { // 没下载，和根本没有下载这回事
    const w = await world({ paths });
    const got = await settled(w.pick('a', { points: POINT }));
    assert.equal(got.code, 'need_model');
    assert.match(got.message, /60 MB.*「下载」.*polygon/);
    assert.equal(w.heard.length, 0);
  }
});

test('按下先看图、再点：看过的照片直接点，不再缩图看图；同一处第二次现成就答', async () => {
  const w = await world();
  const warm = w.pick('a', { points: null, slot: 'f see' });
  await (await w.next('small')).done();
  const look = await w.next('pick');
  assert.deepEqual([look.see, look.points, look.to, Boolean(look.keep), look.lane], [null, null, null, true, 'pick']);
  await look.done();
  assert.deepEqual(await warm, {});

  const click = w.pick('a', { points: POINT });
  const ask = await w.next('pick');
  assert.deepEqual([Boolean(ask.see), ask.small, ask.keep, ask.points, ask.size], [true, null, null, POINT, [3000, 2000]]);
  await ask.done();
  const answer = await click;
  assert.deepEqual(answer.found, FOUND);

  assert.deepEqual(await w.pick('a', { points: POINT }), answer);
  assert.deepEqual(await w.pick('a', { points: null }), {});
  assert.equal(await w.quiet(), 0);
  await w.desk.close();
});

test('连着点：手上那一下做完，排着的只留最新一下', async () => {
  const w = await world();
  await seen(w, 'a');
  const spot = (x) => ({ points: { on: [[x, x]], not: [] } });
  const one = settled(w.pick('a', spot(1)));
  const first = await w.next('pick');
  const two = settled(w.pick('a', spot(2)));
  await w.quiet();
  const three = settled(w.pick('a', spot(3)));
  assert.equal((await two).message, '有更新的一份了，这一份没做');
  await first.done();
  assert.deepEqual((await one).value.found, FOUND);
  const third = await w.next('pick');
  assert.deepEqual(third.points.on, [[3, 3]]);
  await third.done();
  assert.deepEqual((await three).value.found, FOUND);
  assert.equal(await w.quiet(), 0);
  await w.desk.close();
});

test('几种大小都要：一件活、一次问出来，各写各的；同一处再要现成就答，认出几张就是几张；和不带 every 的不混，占同一格', async () => {
  const w = await world();
  await seen(w, 'a');
  const asked = w.pick('a', { points: POINT, every: true });
  const ask = await w.next('pick');
  assert.deepEqual([ask.every, ask.to.length, new Set(ask.to).size, ask.points], [true, 3, 3, POINT], '不带 every 记着的那一份不拿来当答案');
  const two = [FOUND, { ...FOUND, box: [8, 8, 8, 8] }];
  await ask.done({ found: two });
  const { found } = await asked;
  assert.deepEqual(found.map(({ key, ...one }) => one), two);
  assert.equal(new Set(found.map(({ key }) => key)).size, 2);
  for (const { key } of found) assert.ok(await w.store.has(key));
  assert.deepEqual((await w.pick('a', { points: POINT, every: true })).found, found);
  assert.deepEqual((await w.pick('a', { points: POINT })).found, FOUND);
  assert.equal(await w.quiet(), 0);

  const spot = (x, more) => settled(w.pick('a', { points: { on: [[x, x]], not: [] }, ...more }));
  const first = spot(1, { every: true }), doing = await w.next('pick'), old = spot(2, { every: true });
  await w.quiet();
  const last = spot(3);
  assert.equal((await old).message, '有更新的一份了，这一份没做');
  await doing.done({ found: [] });
  assert.deepEqual((await first).value.found, []);
  await (await w.next('pick')).done();
  assert.deepEqual((await last).value.found, FOUND);
  assert.deepEqual((await w.pick('a', { points: { on: [[1, 1]], not: [] }, every: true })).found, [], '一张没有也记着');
  assert.equal(await w.quiet(), 0);
  await w.desk.close();
});

test('换了照片：前一张还在缩图，后一张（现成看过的）先进了队；缩图后到的那一下不做，不反过来顶掉后点的', async () => {
  const w = await world();
  await seen(w, 'b');
  const old = settled(w.pick('a', { points: POINT }));
  const shrink = await w.next('small'); // a 的缩图拖着
  const now = settled(w.pick('b', { points: { on: [[9, 9]], not: [] } }));
  const click = await w.next('pick');
  await shrink.done();
  assert.equal((await old).message, '有更新的一份了，这一份没做');
  await click.done();
  assert.deepEqual((await now).value.found, FOUND);
  assert.equal(await w.quiet(), 0, 'a 的那一下没送给点选进程');
  await w.desk.close();
});

test('进程做着做着没了：这一下说没做成；再点起一个新的做成', async () => {
  const w = await world();
  await seen(w, 'a');
  const spot = { points: { on: [[7, 7]], not: [] } };
  const one = settled(w.pick('a', spot));
  (await w.next('pick')).die();
  assert.equal((await one).code, 'unavailable');
  const again = w.pick('a', spot);
  await (await w.next('pick')).done();
  assert.deepEqual((await again).found, FOUND);
  await w.desk.close();
});

test('看过的结果长短不对（写到一半）：当没看过，重缩重看', async () => {
  const w = await world();
  const warm = w.pick('a', { points: null });
  await (await w.next('small')).done();
  const look = await w.next('pick');
  await look.done();
  await warm;
  const cut = [];
  for (const name of await readdir(w.store.dir)) if ((await stat(w.store.path(name))).size === SEEN_BYTES) cut.push(await truncate(w.store.path(name), 100));
  assert.equal(cut.length, 1);
  const click = w.pick('a', { points: POINT });
  const ask = await w.next('pick');
  assert.deepEqual([ask.see, Boolean(ask.keep), Boolean(ask.small)], [null, true, true]);
  await ask.done();
  assert.deepEqual((await click).found, FOUND);
  await w.desk.close();
});

test('进程说模型对不上：叫下载那边核一遍，抛 need_model，蒙版和看图结果都不留', async () => {
  const w = await world();
  const click = settled(w.pick('a', { points: POINT }));
  await (await w.next('small')).done();
  const ask = await w.next('pick');
  await writeFile(ask.keep, Buffer.alloc(SEEN_BYTES));
  await writeFile(ask.to, 'mask');
  await ask.reply({ bad: 'model' });
  const got = await click;
  assert.equal(got.code, 'need_model');
  assert.match(got.message, /坏了/);
  assert.deepEqual(w.verified, ['pick']);
  assert.equal((await readdir(w.store.dir)).length, 1, '只剩缩图');
  await w.desk.close();
});

test('进程说缩图坏了：删掉，再点重缩', async () => {
  const w = await world();
  const click = settled(w.pick('a', { points: POINT }));
  await (await w.next('small')).done();
  await (await w.next('pick')).reply({ bad: 'small' });
  assert.equal((await click).code, 'unavailable');
  assert.deepEqual(w.verified, []);
  const again = w.pick('a', { points: POINT });
  await (await w.next('small')).done();
  await (await w.next('pick')).done();
  assert.deepEqual((await again).found, FOUND);
  await w.desk.close();
});

test('不要了：问的人立刻有话；手上那一下做完照存，再点现成就答', async () => {
  const w = await world(), stop = new AbortController();
  await seen(w, 'a');
  const spot = { points: { on: [[5, 5]], not: [] } };
  const one = settled(w.pick('a', { ...spot, signal: stop.signal }));
  const ask = await w.next('pick');
  stop.abort();
  assert.equal((await one).code, 'AbortError');
  await ask.done();
  await w.quiet();
  assert.deepEqual((await w.pick('a', spot)).found, FOUND);
  assert.equal(await w.quiet(), 0);
  await w.desk.close();
});

test('打开照片头一回切块，顺手把给点选看的缩图做了；做过的不再做，点的时候也不用现缩', async () => {
  const w = await world();
  const tiles = (tile) => w.desk.tiles({ canvas: w.canvas('a'), source: w.source, store: w.store, n: 4, tiles: [tile] });
  const first = tiles([0, 0]);
  const cut = await w.next('tiles');
  assert.ok(cut.shrink);
  await cut.done();
  await first;
  const second = tiles([1, 0]);
  const again = await w.next('tiles');
  assert.equal(again.shrink, undefined);
  await again.done();
  await second;
  const click = w.pick('a', { points: POINT });
  const ask = await w.next('pick');
  assert.equal(await w.heard.filter((one) => one.do === 'small').length, 0);
  await ask.done();
  await click;
  await w.desk.close();
});

test('顺手做的缩图没写成：切好的照样交，点的时候再缩；切块自己没做成的照实说', async () => {
  const w = await world();
  const tiles = (tile) => settled(w.desk.tiles({ canvas: w.canvas('a'), source: w.source, store: w.store, n: 4, tiles: [tile] }));
  const first = tiles([0, 0]), cut = await w.next('tiles');
  await writeFile(cut.tiles[0].to, 'tile');
  await cut.reply({ tiles: [{ w: 1, h: 1 }] }); // 缩图那份没写出来
  const { value } = await first;
  assert.deepEqual([value.tiles.length, await w.store.has(value.tiles[0].key)], [1, true]);
  const second = tiles([1, 0]), again = await w.next('tiles');
  assert.ok(again.shrink); // 还缺着，下一趟接着顺手做
  await again.reply({ ok: false, code: 'failed', why: '盘满了' });
  assert.deepEqual(await second, { code: 'unavailable', message: '没做成，原图没动' });
  const click = w.pick('a', { points: POINT });
  await (await w.next('small')).done();
  await (await w.next('pick')).done();
  assert.deepEqual((await click).found, FOUND);
  await w.desk.close();
});

test('正在写回一张大图：点一下不等它写完，缺缩图的现缩也不排在后面', async () => {
  const w = await world(), big = { ...w.canvas('a'), w: 8000, h: 6000, kind: 'png' }; // 这么大的 PNG 缩图也要走重的那条
  const writing = settled(w.desk.out({ documents: new Map([['canvas', big], ['layers/photo', { px: big.src, name: '照片' }]]), to: '/out/a', source: w.source }));
  const out = await w.next();
  const click = w.desk.pick({ canvas: big, source: w.source, store: w.store, points: POINT, slot: 'f pick' });
  const shrink = await w.next('small');
  await shrink.done();
  await (await w.next('pick')).done();
  assert.deepEqual((await click).found, FOUND);
  assert.deepEqual([out.do, out.lane, shrink.lane], ['out', 'heavy', 'heavy']); // 同一档的进程，两条队
  await w.desk.close();
  await writing;
});

test('点选没下好（或一时读不出下没下好）：切块照切，不顺手做缩图；下好以后头一回点补那一趟', async () => {
  let now = () => null;
  const w = await world({ paths: () => now() });
  const tiles = (x) => w.desk.tiles({ canvas: w.canvas('a'), source: w.source, store: w.store, n: 4, tiles: [[x, 0]] });
  for (const [x, say] of [[0, () => null], [1, () => { throw new Error('一时读不出'); }]]) {
    now = say;
    const cut = tiles(x), job = await w.next('tiles');
    assert.equal(job.shrink, undefined);
    await job.done();
    await cut;
  }
  const none = await world({ paths: 'none' });
  const cut = none.desk.tiles({ canvas: none.canvas('a'), source: none.source, store: none.store, n: 4, tiles: [[0, 0]] }), job = await none.next('tiles');
  assert.equal(job.shrink, undefined);
  await job.done();
  await cut;
  now = () => PATHS;
  const click = w.pick('a', { points: POINT });
  await (await w.next('small')).done();
  await (await w.next('pick')).done();
  assert.deepEqual((await click).found, FOUND);
  await w.desk.close();
  await none.desk.close();
});

test('头一回看图要跑编码器，给 60 秒；看过的照片点一下给 20 秒', async () => {
  const clock = clockOf(), w = await world({ clock });
  /** 问一下、进程不答：过 `fine` 毫秒没人喊停，再过 `more` 毫秒喊了；不听喊就停进程，问的人听到没做成。 */
  const limit = async (asked, fine, more) => {
    const done = settled(asked), job = await w.next('pick'), before = w.stopped.length;
    await clock.advance(fine);
    assert.equal(w.stopped.length, before, `${fine} 毫秒还在等`);
    await clock.advance(more);
    assert.deepEqual(w.stopped.slice(before), [job.id]);
    await clock.advance(30_000);
    assert.equal((await done).code, 'unavailable');
  };
  const first = w.pick('a', { points: POINT });
  await (await w.next('small')).done();
  await limit(first, 59_000, 2_000);
  const again = w.pick('a', { points: null });
  await (await w.next('pick')).done();
  await again;
  const click = w.pick('a', { points: POINT });
  await limit(click, 19_000, 2_000);
  await w.desk.close();
});
