// 白板上的文件大卡，页面这一侧不碰页面的几样：取样子（editor-kit 的 face/desk.ts）、一张卡的一生（life.ts）、谁快进画面了（near.ts）、
// 发名额（白板编辑器的 services/live-slots.ts）、宿主给的 faces 能力。模块那一半在 faces.test.mjs，真的页面上的在测试台。
// 随机的两套按种子重放：FACE_SEEDS=起-止。
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFrames } from '../plugin/lib/frames.mjs';
import { allFormats } from '../plugin/lib/formats/index.mjs';
import { connectFaces } from '../plugin/view/host/capabilities/faces.mjs';
import { FORMATS } from '../plugin/view/host/formats/index.mjs';
import { editorSource } from './support/editor.mjs';
import { withImages } from './support/image-listed.mjs';
import { withMusic } from './support/music-listed.mjs';
import { withThreeD } from './support/three-d-listed.mjs';
import { random } from './support/random.mjs';
import { ticking } from './support/ticking.mjs';

const load = editorSource();
const { KEPT, RETRY_MS, SAME_TIME, SHARPEN_MS, STALE_MS, createDesk } = await load('editor-kit/src/face/desk');
const { SLOW_MS, createLife } = await load('editor-kit/src/face/life');
const { SPEND_MS, createPace } = await load('editor-kit/src/face/pace');
const { LEAVE_MS, createNear } = await load('editor-kit/src/face/near');
const { READY_MS, createSlots } = await load('whiteboard-editor/src/services/live-slots');
const [from, to] = (process.env.FACE_SEEDS ?? '1-60').split('-').map(Number);

const drawn = (rev, text = rev, more = {}) => ({ kind: 'drawn', rev, format: 'markdown', name: 'a.md', cut: false, data: { text }, ...more });
const failure = (code) => Object.assign(new Error(code), { code });

/** 一张桌子接着假宿主：问过的一条条留在 `asks` 里，由测试 `answer`、`refuse`。 */
function deskWith() {
  const time = ticking();
  const asks = [];
  const listeners = new Set();
  const host = {
    ask: (ask) => new Promise((answer, refuse) => asks.push({ ...ask, answer, refuse })),
    onStale: (run) => (listeners.add(run), () => listeners.delete(run)),
  };
  const desk = createDesk({ host, clock: time.clock });
  return { ...time, asks, desk, host, listeners, stale: (paths) => { for (const run of [...listeners]) run(paths); } };
}
const size = () => ({ width: 512, height: 384, dark: false });
/** 看着 `path`；`seen` 是最近一次听到的。 */
function eye(desk, path, at) {
  const mine = { heard: [], leave: null };
  mine.leave = desk.see({ path, ...(at === undefined ? {} : { at }) }, size, (seen) => mine.heard.push(seen.lost ? '没人答' : seen.old ? '旧了' : seen.face?.rev ?? seen.problem?.code));
  return mine;
}

test('同一份同一处只取一次，几张合用；别的处另取；走掉一张不影响，最后一张走了才掐', async () => {
  const { desk, asks, settle } = deskWith();
  const [a, b, c] = [eye(desk, 'a.md'), eye(desk, 'a.md'), eye(desk, 'a.md', '标题')];
  assert.deepEqual(asks.map(({ path, at, width }) => [path, at, width]), [['a.md', undefined, 512], ['a.md', '标题', 512]]);
  a.leave();
  assert.equal(asks[0].signal.aborted, false);
  asks[0].answer(drawn('r1'));
  c.leave();
  assert.equal(asks[1].signal.aborted, true);
  asks[1].answer(drawn('晚到'));
  await settle();
  assert.deepEqual([a.heard, b.heard, c.heard], [[], ['r1'], []]);
  // 手上有、没旧：再来一张当场就有，不去取。
  assert.deepEqual([eye(desk, 'a.md').heard, asks.length], [['r1'], 2]);
});

test(`同时最多 ${SAME_TIME} 个请求；掐掉的让出位置，不等它回来`, async () => {
  const { desk, asks, settle } = deskWith();
  const eyes = Array.from({ length: 9 }, (_, n) => eye(desk, `${n}.md`));
  assert.deepEqual([asks.length, desk.count().waiting], [SAME_TIME, 3]);
  eyes[0].leave();
  eyes[8].leave();
  assert.deepEqual([asks.length, desk.count().waiting], [SAME_TIME + 1, 1]);
  asks[1].answer(drawn('r'));
  await settle();
  assert.deepEqual([asks.length, desk.count().waiting], [SAME_TIME + 2, 0]);
});

test('说旧了：路上的当场作废；看着的过一会儿重取，再说不往后推；没人看的回来看时才取，不先给旧的', async () => {
  const { desk, asks, stale, pass, settle } = deskWith();
  const a = eye(desk, 'a.md');
  stale(['a.md', '别的.md']);
  assert.equal(asks[0].signal.aborted, true);
  asks[0].answer(drawn('旧的'));
  await pass(STALE_MS - 100);
  stale(['a.md']);
  assert.equal(asks.length, 1);
  await pass(100);
  assert.deepEqual([asks.length, a.heard], [2, ['旧了', '旧了']], '从头一次说起算');
  asks[1].answer(drawn('r2'));
  await settle();
  a.leave();
  stale(['a.md']);
  await pass(STALE_MS * 3);
  assert.equal(asks.length, 2);
  const b = eye(desk, 'a.md');
  assert.deepEqual([b.heard, asks.length, asks[2].have], [[], 3, 'r2']);
  asks[2].answer({ kind: 'same', rev: 'r2' });
  await settle();
  assert.deepEqual(b.heard, ['r2']);
});

test('断线时改了文件：重新连上后全部带着手上的核对，卡片是新的；没变的只换票', async () => {
  const { desk, asks, stale, settle } = deskWith();
  const [a, b] = [eye(desk, 'a.md'), eye(desk, 'b.html')];
  asks[0].answer(drawn('a1'));
  asks[1].answer(drawn('b1', '', { format: 'html', run: { key: 'k', ticket: 't1' } }));
  await settle();
  stale(null);
  assert.deepEqual(asks.slice(2).map(({ path, have }) => [path, have]), [['a.md', 'a1'], ['b.html', 'b1']], '马上，不等');
  asks[2].answer(drawn('a2'));
  asks[3].answer({ kind: 'same', rev: 'b1', run: { key: 'k', ticket: 't2' } });
  await settle();
  assert.deepEqual([a.heard, b.heard], [['a1', '旧了', 'a2'], ['b1', '旧了', 'b1']]);
  let held;
  desk.see({ path: 'b.html' }, size, ({ face }) => { held = face; });
  assert.deepEqual([held.run.ticket, held.data], ['t2', { text: '' }]);
});

test('眼下取不到：留着手上的，隔 1、3、10 秒再要；没人答的等下次连上；手上没有却说没变的再要一次', async () => {
  const { desk, asks, stale, pass, settle } = deskWith();
  const a = eye(desk, 'a.md');
  for (const [n, code] of ['no_workspace', 'unavailable', 'unavailable', 'unavailable'].entries()) {
    asks[n].refuse(failure(code));
    const wait = RETRY_MS[Math.min(n, 2)];
    await pass(wait - 1);
    assert.equal(asks.length, n + 1);
    await pass(1);
    assert.equal(asks.length, n + 2);
  }
  asks[4].answer({ kind: 'same', rev: '谁说的' });
  await pass(RETRY_MS[2]);
  asks[5].answer(drawn('r1'));
  await settle();
  stale(null);
  asks[6].refuse(failure('not_found'));
  await pass(60_000);
  assert.deepEqual([a.heard, asks.length], [['r1', '旧了', '没人答'], 7], '也不再问');
  const b = eye(desk, 'b.md');
  asks[7].refuse(failure('not_found'));
  await settle();
  assert.deepEqual(b.heard, ['没人答']);
  stale(null);
  asks[9].answer(drawn('b1'));
  await settle();
  assert.deepEqual(b.heard, ['没人答', '没人答', 'b1']);
});

test(`没人看的最多留最近 ${KEPT} 份，挤掉的再来要整份取`, async () => {
  const { desk, asks, settle } = deskWith();
  for (let n = 0; n < KEPT + 2; n += 1) {
    const one = eye(desk, `${n}.md`);
    asks[n].answer(drawn(`r${n}`));
    await settle();
    one.leave();
  }
  assert.equal(desk.count().kept, KEPT);
  eye(desk, '0.md');
  eye(desk, `${KEPT + 1}.md`);
  assert.deepEqual([asks.length, asks.at(-1).path, asks.at(-1).have], [KEPT + 3, '0.md', undefined]);
});

/* ---- 一张卡的一生 ---- */

/** 假画布：`layers` 是现在放在上面的，画的是什么记在 `root.text`。 */
function stageWith() {
  const layers = [];
  let made = 0;
  let open = 0;
  return {
    layers,
    counts: () => ({ made, open }),
    stage: {
      add(how) {
        made += 1;
        const layer = { root: { text: null, append(picture) { this.text = picture.url; } }, dark: how.dark };
        return { root: layer.root, show: () => layers.push(layer), remove: () => { const at = layers.indexOf(layer); if (at >= 0) layers.splice(at, 1); } };
      },
    },
    paint: (root, data) => {
      root.text = data.text;
      open += 1;
      return { close: () => { open -= 1; } };
    },
  };
}
const given = (path, more = {}) => ({ place: path === undefined ? undefined : { path }, near: true, plain: false, ...size(), ...more });

function lifeWith() {
  const env = deskWith();
  const board = stageWith();
  const said = [];
  const loads = [];
  const jobs = [];
  const pictures = [];
  let held = false, queued = false;
  const life = createLife({
    desk: env.desk, stage: board.stage, clock: env.clock, pace: (job) => (queued ? jobs.push(job) : job()), runs: new Set(['html']), tell: (look) => said.push(look),
    picture: (url) => new Promise((done, fail) => pictures.push({ url, done: () => done({ url }), fail: () => fail(new Error('取不到')) })),
    draws: (format) => (format === 'markdown' ? (held ? new Promise((done) => loads.push(() => done(board.paint))) : Promise.resolve(board.paint)) : undefined),
  });
  return { ...env, ...board, said, life, loads, jobs, pictures, hold: (on) => { held = on; }, queue: (on) => { queued = on; }, on: () => board.layers.map(({ root }) => root.text) };
}

test('新的画好才换掉旧的；画法还没载入好时又旧了，晚到的那一版不画', async () => {
  const { life, asks, settle, stale, pass, on, hold, loads, said } = lifeWith();
  life.set(given('a.md'));
  asks[0].answer(drawn('r1', '一'));
  await settle();
  assert.deepEqual([on(), said.at(-1)], [['一'], { state: 'still', rev: 'r1' }]);
  hold(true);
  stale(['a.md']);
  await pass(STALE_MS);
  asks[1].answer(drawn('r2', '二'));
  await settle();
  assert.deepEqual([on(), said.at(-1).rev], [['一'], 'r1'], '还没画好，旧的留着，也不说换了');
  stale(['a.md']);
  await pass(STALE_MS);
  asks[2].answer(drawn('r3', '三'));
  await settle();
  loads[1]();
  await settle();
  assert.deepEqual([on(), said.at(-1).rev], [['三'], 'r3']);
  loads[0]();
  await settle();
  assert.deepEqual(on(), ['三']);
});

test('排着队等画时又旧了、走了：轮到它什么也不画', async () => {
  const { life, asks, settle, stale, pass, on, queue, jobs, counts } = lifeWith();
  queue(true);
  life.set(given('a.md'));
  await settle();
  asks[0].answer(drawn('1'));
  await settle();
  assert.equal(jobs.length, 1);
  stale(['a.md']);
  await pass(STALE_MS);
  asks[1].answer(drawn('2'));
  await settle();
  for (const job of jobs.splice(0)) job();
  assert.deepEqual([on(), counts()], [['2'], { made: 1, open: 1 }]);
  stale(['a.md']);
  await pass(STALE_MS);
  asks[2].answer(drawn('3'));
  await settle();
  life.close();
  for (const job of jobs.splice(0)) job();
  assert.deepEqual([on(), counts()], [[], { made: 1, open: 0 }]);
});

test('旧了：等画法、等画的那一份都不画了，画着的留着；核对说没变，没画过的重新排上', async () => {
  for (const waiting of ['画法', '队']) {
    const { life, asks, settle, stale, on, hold, loads, queue, jobs, said, counts } = lifeWith();
    const go = async () => {
      for (const load of loads.splice(0)) load();
      await settle();
      for (const job of jobs.splice(0)) job();
    };
    hold(waiting === '画法');
    queue(waiting === '队');
    life.set(given('a.md'));
    asks[0].answer(drawn('1'));
    await settle();
    stale(['a.md']);
    await go();
    assert.deepEqual([on(), counts().made, said.some(({ state }) => state === 'still')], [[], 0, false], `${waiting}：头一次`);
    stale(null);
    assert.equal(asks[1].have, '1');
    asks[1].answer({ kind: 'same', rev: '1' });
    await settle();
    await go();
    assert.deepEqual([on(), said.at(-1)], [['1'], { state: 'still', rev: '1' }], `${waiting}：没变，补上`);

    stale(null);
    asks[2].answer(drawn('2'));
    await settle();
    stale(['a.md']);
    await go();
    assert.deepEqual([on(), said.at(-1).rev, counts().made], [['1'], '1', 1], `${waiting}：画着的留着`);
    stale(null);
    asks[3].answer({ kind: 'same', rev: '2' });
    await settle();
    await go();
    assert.deepEqual([on(), said.at(-1).rev, counts().open], [['2'], '2', 1], waiting);
  }
});

test('旧了、还没核对：没画过的换深浅也不画；画着的照样换深浅；移开再回来等核对完；没人答就只写文件名', async () => {
  const { life, asks, settle, stale, pass, on, layers, queue, jobs, said } = lifeWith();
  queue(true);
  const go = async () => { await settle(); for (const job of jobs.splice(0)) job(); };
  life.set(given('a.md'));
  asks[0].answer(drawn('1'));
  await settle();
  stale(['a.md']);
  life.set(given('a.md', { dark: true }));
  await go();
  assert.deepEqual(on(), []);
  await pass(STALE_MS);
  asks[1].answer({ kind: 'same', rev: '1' });
  await go();
  assert.deepEqual([on(), layers[0].dark], [['1'], true]);
  stale(['a.md']);
  life.set(given('a.md', { dark: false }));
  await go();
  assert.deepEqual([on(), layers[0].dark], [['1'], false]);
  life.set(given('a.md', { near: false }));
  life.set(given('a.md'));
  await go();
  assert.deepEqual([on(), said.at(-1).state, asks.length], [[], 'wait', 3], '知道旧了的不先画出来');
  asks[2].answer(drawn('2'));
  await go();
  assert.deepEqual(on(), ['2']);
  stale(null);
  asks[3].refuse(failure('not_found'));
  await go();
  assert.deepEqual(on(), ['2'], '没人答：画着的留着');
  life.set(given('a.md', { near: false }));
  life.set(given('a.md'));
  asks[4].refuse(failure('not_found'));
  await go();
  assert.deepEqual([on(), said.at(-1).state], [[], 'name']);
});

test(`几张一起要画：一帧只画到 ${SPEND_MS} 毫秒，剩下的下一帧接着；画错一张不挡别的`, (t) => {
  t.mock.method(console, 'error', () => {});
  let now = 0;
  const frames = [], done = [];
  const pace = createPace({ frame: (run) => frames.push(run), now: () => now });
  const job = (name, ms) => pace(() => { now += ms; done.push(name); if (name === 'bad') throw new Error('画不了'); });
  const frame = () => { assert.equal(frames.length, 1); done.length = 0; frames.shift()(); return done.join(); };
  assert.equal(pace.calm(), Infinity, '还没画过：不用等');
  for (const [name, ms] of [['a', 3], ['bad', 3], ['c', 3], ['d', 20], ['e', 0], ['f', 0]]) job(name, ms);
  assert.equal(frame(), 'a,bad,c');
  now += 500;
  assert.equal(pace.calm(), 0, '后面还有等着的：不算闲着');
  assert.equal(frame(), 'd');
  assert.equal(frame(), 'e,f');
  assert.equal(frames.length, 0);
  now += 150;
  assert.equal(pace.calm(), 150);
  job('g', 1);
  assert.equal(frame(), 'g');
});

test('走了、换了地址、太窄或看旧版本：画的收掉，晚到的不挂上来', async () => {
  const { life, asks, settle, on, said, counts, desk } = lifeWith();
  const shown = () => [on(), said.at(-1)?.state, counts().open, desk.count().watched];
  life.set(given('a.md'));
  asks[0].answer(drawn('r1', '一'));
  await settle();
  life.set(given('b.md'));
  assert.deepEqual(shown(), [[], 'wait', 0, 1]);
  life.set(given('c.md'));
  asks[1].answer(drawn('b1', 'b'));
  asks[2].answer(drawn('c1', 'c'));
  await settle();
  assert.deepEqual(shown(), [['c'], 'still', 1, 1]);
  life.set(given('c.md', { plain: true }));
  assert.deepEqual(shown(), [[], 'name', 0, 0]);
  life.set(given('c.md'));
  await settle();
  assert.deepEqual([shown(), asks.length], [[['c'], 'still', 1, 1], 3], '没旧，直接用');
  life.set(given('c.md', { near: false }));
  assert.deepEqual(shown(), [[], 'wait', 0, 0]);
  life.set(given(undefined));
  assert.equal(said.at(-1).state, 'name');
});

test('看不到里面的说为什么；三百毫秒还没到才说正在载入；深浅换了重画；不会画的只写文件名', async () => {
  const { life, asks, settle, pass, on, said, stale, layers } = lifeWith();
  life.set(given('a.md'));
  await pass(SLOW_MS - 1);
  assert.equal(said.length, 0);
  await pass(1);
  assert.deepEqual(said, [{ state: 'wait', slow: true }]);
  asks[0].answer(drawn('r1', '一'));
  await settle();
  life.set(given('a.md', { dark: true }));
  await settle();
  assert.deepEqual([on(), layers[0].dark, asks.length], [['一'], true, 1]);
  stale(null);
  asks[1].answer({ kind: 'none', problem: { code: 'not_found', message: '没有这个文件：a.md' } });
  await settle();
  assert.deepEqual([on(), said.at(-1)], [[], { state: 'none', why: '没有这个文件：a.md' }]);
});

/* ---- 交像素的（图片） ---- */

const pixels = (rev, url = rev) => ({ kind: 'pixels', rev, format: 'image', name: 'a.png', cut: false, url, width: 1, height: 1 });
const at = (path, width, more = {}) => given(path, { width, height: width / 2, ...more });

test('图片：解开了才换上去，换新的一张时旧的留着；深浅换了不重取', async () => {
  const { life, asks, pictures, settle, pass, stale, on, said, counts } = lifeWith();
  life.set(at('a.png', 512));
  asks[0].answer(pixels('r1', 'u1'));
  await settle();
  assert.deepEqual([on(), said.at(-1)?.state, pictures.map(({ url }) => url)], [[], undefined, ['u1']]);
  pictures[0].done();
  await settle();
  assert.deepEqual([on(), said.at(-1)], [['u1'], { state: 'still', rev: 'r1' }]);
  life.set(at('a.png', 512, { dark: true }));
  await settle();
  assert.deepEqual([pictures.length, asks.length], [1, 1]);
  stale(['a.png']);
  await pass(STALE_MS);
  asks[1].answer(pixels('r2', 'u2'));
  await settle();
  assert.deepEqual([on(), said.at(-1).rev], [['u1'], 'r1'], '还没解开，旧的留着');
  pictures[1].done();
  await settle();
  assert.deepEqual([on(), said.at(-1).rev, counts().made], [['u2'], 'r2', 2]);
});

test('图片：要得大了停稳了换一张清楚的，不往小换；几步放大只要最后那一档', async () => {
  const { life, asks, pictures, settle, pass } = lifeWith();
  life.set(at('a.png', 512));
  asks[0].answer(pixels('512'));
  await settle();
  pictures[0].done();
  await settle();
  life.set(at('a.png', 1024));
  await pass(SHARPEN_MS - 1);
  life.set(at('a.png', 2048));
  await pass(SHARPEN_MS - 1);
  assert.equal(asks.length, 1, '还在变，不要');
  await pass(1);
  assert.deepEqual(asks.slice(1).map(({ width, height, have }) => [width, height, have]), [[2048, 1024, '512']]);
  asks[1].answer(pixels('2048'));
  await settle();
  pictures[1].done();
  await settle();
  life.set(at('a.png', 256));
  await pass(SHARPEN_MS * 3);
  assert.equal(asks.length, 2, '小了不重取');
});

test('图片：还在路上就放大了的，回来接着要；缩回去的不要了', async () => {
  const { life, asks, settle, pass } = lifeWith();
  life.set(at('a.png', 512));
  life.set(at('a.png', 2048));
  await pass(SHARPEN_MS);
  assert.equal(asks.length, 1);
  asks[0].answer(pixels('512'));
  await settle();
  await pass(SHARPEN_MS);
  assert.deepEqual(asks.map(({ width }) => width), [512, 2048]);
  asks[1].answer(pixels('2048'));
  await settle();
  const other = lifeWith();
  other.life.set(at('a.png', 512));
  other.asks[0].answer(pixels('512'));
  await other.settle();
  other.life.set(at('a.png', 1024));
  await other.pass(SHARPEN_MS - 1);
  other.life.set(at('a.png', 512));
  await other.pass(SHARPEN_MS * 2);
  assert.equal(other.asks.length, 1);
});

test('图片：几张卡看着同一张，按最大的那张要；先前留着的小样被大卡看到也换清楚的', async () => {
  const { desk, asks, settle, pass, stale } = deskWith();
  const see = (width) => desk.see({ path: 'a.png' }, () => ({ width, height: width, dark: false }), () => {});
  const small = see(256), large = see(1024);
  asks[0].answer(pixels('256'));
  await settle();
  await pass(SHARPEN_MS);
  asks[1].answer(pixels('1024'));
  await settle();
  stale(['a.png']);
  await pass(STALE_MS);
  assert.deepEqual(asks.map(({ width }) => width), [256, 1024, 1024]);
  asks[2].answer(pixels('1024'));
  await settle();
  small();
  large();
  see(2048);
  assert.equal(asks.length, 3, '先用留着的');
  await pass(SHARPEN_MS);
  assert.deepEqual(asks.map(({ width }) => width), [256, 1024, 1024, 2048]);
});

test('图片：地址取不到的不带手上那一版再要一次，还不行只写文件名；之后换了新的照样画', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { life, asks, pictures, settle, pass, stale, on, said } = lifeWith();
  life.set(at('a.png', 512));
  asks[0].answer(pixels('r1', 'u1'));
  await settle();
  pictures[0].fail();
  await settle();
  assert.deepEqual([asks.length, asks[1].have, on(), said.at(-1)?.state], [2, undefined, [], undefined]);
  asks[1].answer(pixels('r1', 'u1b'));
  await settle();
  pictures[1].fail();
  await settle();
  assert.deepEqual([asks.length, on(), said.at(-1)], [2, [], { state: 'name' }]);
  stale(['a.png']);
  await pass(STALE_MS);
  asks[2].answer(pixels('r2', 'u2'));
  await settle();
  pictures[2].done();
  await settle();
  assert.deepEqual([on(), said.at(-1)], [['u2'], { state: 'still', rev: 'r2' }]);
});

test('图片：头一回取不到、补取到了；以后还是这一版又有一回取不到，照样再补取一次', async () => {
  const { life, asks, pictures, settle, on, said } = lifeWith();
  const near = (yes) => life.set(at('a.png', 512, { near: yes }));
  near(true);
  asks[0].answer(pixels('r1', 'u1'));
  await settle();
  pictures[0].fail();
  await settle();
  asks[1].answer(pixels('r1', 'u2'));
  await settle();
  pictures[1].done();
  await settle();
  assert.deepEqual([on(), said.at(-1)], [['u2'], { state: 'still', rev: 'r1' }]);
  near(false); // 滑走，再滑回来：手上那一版还在，地址已经过期了
  near(true);
  await settle();
  const asked = asks.length;
  pictures[2].fail();
  await settle();
  asks.at(-1).answer(pixels('r1', 'u3'));
  await settle();
  pictures[3].done();
  await settle();
  assert.deepEqual([asks.length, on(), said.at(-1)], [asked + 1, ['u3'], { state: 'still', rev: 'r1' }]);
});

test('图片：新的一张取不到时旧的还画着；走了、看旧版本的什么都不取', async () => {
  const { life, asks, pictures, settle, pass, stale, on, said } = lifeWith();
  life.set(at('a.png', 512));
  asks[0].answer(pixels('r1'));
  await settle();
  pictures[0].done();
  await settle();
  stale(['a.png']);
  await pass(STALE_MS);
  asks[1].answer(pixels('r2'));
  await settle();
  pictures[1].fail();
  await settle();
  assert.deepEqual([on(), said.at(-1).rev, asks.length], [['r1'], 'r1', 3]);
  life.set(at('a.png', 512, { plain: true }));
  asks[2].answer(pixels('r2'));
  await settle();
  assert.deepEqual([on(), said.at(-1), pictures.length], [[], { state: 'name' }, 2]);
  const old = lifeWith();
  old.life.set(at('a.png', 512, { plain: true }));
  await old.settle();
  assert.deepEqual([old.asks.length, old.said.at(-1)], [0, { state: 'name' }]);
});

test('网页交出去画：核对过没变、还是那张票的不当成新的；票换了才说一声', async () => {
  const { life, asks, settle, said, stale, layers } = lifeWith();
  const page = (ticket) => ({ ...drawn('h1', ''), format: 'html', run: { key: 'k', ticket } });
  life.set(given('a.html'));
  asks[0].answer(page('t1'));
  await settle();
  const first = said.at(-1);
  assert.deepEqual([first.state, first.page.run.ticket, layers.length], ['still', 't1', 0]);
  stale(null);
  asks[1].answer({ kind: 'same', rev: 'h1', run: { key: 'k', ticket: 't1' } });
  await settle();
  assert.equal(said.at(-1), first);
  stale(null);
  asks[2].answer({ kind: 'same', rev: 'h1', run: { key: 'k', ticket: 't2' } });
  await settle();
  assert.equal(said.at(-1).page.run.ticket, 't2');
});

test('进来马上说，离开满一秒才说；其间回来的当没走过', async () => {
  const { clock, pass, left } = ticking();
  let hear;
  const on = new Set();
  const near = createNear({ clock, observer: (run) => ((hear = run), { observe: (node) => on.add(node), unobserve: (node) => on.delete(node), disconnect: () => on.clear() }) });
  const said = [];
  const node = {};
  const move = (isIntersecting) => hear([{ target: node, isIntersecting }]);
  const stop = near.watch(node, (now) => said.push(now));
  move(false);
  move(true);
  move(false);
  await pass(LEAVE_MS - 1);
  move(true);
  await pass(LEAVE_MS);
  assert.deepEqual(said, [true]);
  move(false);
  await pass(LEAVE_MS);
  assert.deepEqual(said, [true, false]);
  move(true);
  move(false);
  stop();
  await pass(LEAVE_MS);
  assert.deepEqual([said.length, on.size, left()], [3, 0, 0]);
});

/* ---- 随机：卡片一生 ---- */

/**
 * 几张卡随机地看见、离开、改文件、删了又建、换地址、窄了宽了、换深浅、断线、连回来；模块的回答、「旧了」、画法的载入都随机拖延，
 * 掐掉的照样会回来。画的那一刻核对：最近一次「旧了」之后问到过、说现在就是这一份的才画（画着的那一份换深浅除外）。一直核对：同时不超过上限、同一处不会同时问两次、每张卡上最多一层。停稳以后：看得见的画着的就是现在那一份，
 * 看不见的什么都没有，订阅和看得见的卡一样多；都收掉以后一个订阅、一个计时器都不剩。
 */
async function cardLives(seed) {
  const rand = random(seed).next;
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const { clock, pass, left } = ticking();
  const PATHS = ['a.md', 'b.md', 'c.html', 'd.md'];
  const files = new Map(PATHS.map((path) => [path, 1]));
  let version = 1;
  let online = true;
  let quiet = false; // 停稳阶段：不再出错
  const listeners = new Set();
  const asked = new Set();
  const confirmed = new Map(); // 哪一处 → 最近一次「旧了」之后问到的是哪一版
  const olds = new Map(); // 路径 → 说过几次旧了
  const tellOld = (paths) => {
    for (const path of paths ?? PATHS) olds.set(path, (olds.get(path) ?? 0) + 1);
    for (const key of [...confirmed.keys()]) if ((paths ?? PATHS).includes(key.split('#')[0])) confirmed.delete(key);
    for (const run of [...listeners]) run(paths);
  };
  const soon = (most, run) => clock.setTimeout(run, Math.floor(rand() * most));
  const going = new Map();
  const oops = [];
  const host = {
    onStale: (run) => (listeners.add(run), () => listeners.delete(run)),
    ask({ path, at, have, signal }) {
      const key = `${path}#${at}`;
      going.set(key, (going.get(key) ?? 0) + 1);
      if (going.get(key) > 1) oops.push(`同时问了两次 ${key}`);
      const since = olds.get(path);
      let counted = true;
      const end = () => { if (counted) going.set(key, going.get(key) - 1); counted = false; };
      signal.addEventListener('abort', end, { once: true });
      return new Promise((answer, refuse) => {
        soon(400, () => {
          if (!online) return soon(200, () => { end(); refuse(failure('unavailable')); });
          asked.add(path);
          const now = files.get(path);
          const rev = `${key}@${now}`;
          const run = path.endsWith('.html') ? { run: { key: rev, ticket: `票${rev}` } } : {};
          const face = now === null ? { kind: 'none', problem: { code: 'not_found', message: `没有 ${path}` } }
            : have === rev ? { kind: 'same', rev, ...run }
              : { ...drawn(rev, rev), format: path.endsWith('.html') ? 'html' : 'markdown', ...run };
          soon(quiet ? 100 : 1500, () => {
            end();
            if (!signal.aborted && since === olds.get(path)) confirmed.set(key, now === null ? null : rev);
            answer(face);
          });
        });
      });
    },
  };
  const change = (path, to) => {
    files.set(path, to);
    soon(1200, () => { if (online && asked.has(path)) tellOld([path]); });
  };
  const connect = () => {
    online = true;
    tellOld(null);
  };
  const desk = createDesk({ host, clock });
  const cards = Array.from({ length: 9 }, () => {
    const board = stageWith();
    const card = { ...board, look: { state: 'wait' }, at: { place: { path: pick(PATHS) }, near: false, plain: false, ...size() } };
    const paint = (root, data) => {
      const [key] = data.text.split('@');
      if (confirmed.get(key) !== data.text && board.layers[0]?.root.text !== data.text) oops.push(`画了知道旧了的 ${data.text}`);
      return board.paint(root, data);
    };
    card.life = createLife({
      picture: () => Promise.reject(new Error('这一套没有图')), desk, stage: board.stage, clock, pace: (job) => soon(quiet ? 20 : 200, job), runs: new Set(['html']), tell: (look) => { card.look = look; },
      draws: () => new Promise((done) => soon(quiet ? 50 : 600, () => done(paint))),
    });
    card.set = (more) => { card.at = { ...card.at, ...more }; card.life.set(card.at); };
    card.set({});
    return card;
  });
  const check = () => {
    if (desk.count().asking > SAME_TIME) oops.push('超过了同时的上限');
    for (const { layers } of cards) if (layers.length > 1) oops.push('一张卡上有两层');
  };
  for (let step = 0; step < 70; step += 1) {
    const card = pick(cards);
    const what = rand();
    if (what < 0.35) card.set({ near: !card.at.near });
    else if (what < 0.55) change(pick(PATHS), (version += 1));
    else if (what < 0.6) change(pick(PATHS), null);
    else if (what < 0.72) card.set({ place: rand() < 0.1 ? undefined : { path: pick(PATHS), ...(rand() < 0.4 ? { at: pick(['一', '二']) } : {}) } });
    else if (what < 0.8) card.set({ plain: !card.at.plain });
    else if (what < 0.86) card.set({ dark: !card.at.dark });
    else if (what < 0.92) online = false;
    else connect();
    if (rand() < 0.6) await pass(Math.floor(rand() * 700));
    check();
  }
  quiet = true;
  connect();
  await pass(30_000);
  check();
  const now = cards.map(({ at, look, layers }) => {
    const { place, near, plain } = at;
    const drawnOn = layers.map(({ root, dark }) => [root.text, dark]);
    if (plain || !place) return [[look.state, drawnOn], ['name', []]];
    if (!near) return [[look.state, drawnOn], ['wait', []]];
    const rev = `${place.path}#${place.at}@${files.get(place.path)}`;
    if (files.get(place.path) === null) return [[look.state, look.why, drawnOn], ['none', `没有 ${place.path}`, []]];
    if (place.path.endsWith('.html')) return [[look.state, look.rev, look.page?.data.text, look.page?.run.ticket, drawnOn], ['still', rev, rev, `票${rev}`, []]];
    return [[look.state, look.rev, drawnOn], ['still', rev, [[rev, at.dark]]]];
  });
  const said = `种子 ${seed}`;
  assert.deepEqual(oops, [], said);
  assert.deepEqual(now.map(([is]) => is), now.map(([, want]) => want), said);
  const near = cards.filter(({ at }) => at.near && !at.plain && at.place).length;
  assert.deepEqual([desk.count().asking, desk.count().waiting, desk.count().watched], [0, 0, near], said);
  assert.deepEqual(cards.map(({ counts, layers }) => counts().open - layers.length), cards.map(() => 0), `${said}：画过的都收了`);
  for (const { life } of cards) life.close();
  assert.equal(desk.count().watched, 0, said);
  desk.close();
  await pass(5000);
  assert.deepEqual([listeners.size, left(), cards.flatMap(({ layers }) => layers).length], [0, 0, 0], said);
}

test('随机：卡片一生，停稳后每张画的都是现在那一份，没有多余的', async () => {
  for (let seed = from; seed <= to; seed += 1) await cardLives(seed);
});

/* ---- 名额 ---- */

function slotsWith(most, far = () => 0) {
  const time = ticking();
  let now = new Set();
  const slots = createSlots({ most, far, clock: time.clock, tell: (next) => { now = next; } });
  return { ...time, slots, on: () => [...now.keys()].sort().join('') };
}

test('名额：满一会儿才发，离中间近的先；没空位的等着；有人走了轮到下一张', async () => {
  const at = { a: 5, b: 1, c: 9, d: 3 };
  const { slots, pass, on } = slotsWith(2, (id) => at[id]);
  for (const id of 'abcd') slots.offer(id, id);
  slots.offer('e', 'e');
  await pass(READY_MS - 1);
  slots.withdraw('e');
  assert.equal(on(), '');
  await pass(1);
  assert.equal(on().length, 2);
  for (const id of 'abcd') slots.withdraw(id);
  for (const id of 'ab') slots.offer(id, id);
  await pass(READY_MS);
  assert.equal(on(), 'ab');
  for (const id of 'cd') slots.offer(id, id);
  await pass(READY_MS);
  assert.equal(on(), 'ab', '正在跑的不抢');
  slots.withdraw('b');
  assert.equal(on(), 'ad', 'd 比 c 近');
});

test('名额：「换它跑」收回最久没点过的那张，点一下只起一次；跑死过的不自动发，点了才给', async () => {
  const { slots, pass, on } = slotsWith(2);
  for (const id of 'abc') slots.offer(id, id);
  await pass(READY_MS);
  assert.equal(on(), 'ab');
  slots.touch('a');
  assert.equal(slots.run('c'), true);
  assert.equal(on(), 'ac');
  slots.run('c');
  assert.equal(on(), 'ac');
  slots.refuse('a', '别的一份');
  assert.equal(on(), 'ac');
  slots.refuse('a', 'a');
  assert.deepEqual([on(), slots.refused('a')], ['bc', true], '让出来的给等着的');
  slots.withdraw('b');
  assert.equal(on(), 'c', '跑死过的不自动补上');
  slots.run('a');
  assert.deepEqual([on(), slots.spend('a', 'a'), slots.spend('c', 'c')], ['ac', true, false]);
  slots.refuse('a', 'a');
  slots.offer('a', '改过的');
  assert.deepEqual([on(), slots.spend('a', '改过的')], ['ac', false], '内容换了又算新的');
  assert.equal(slots.run('没有的'), false);
  slots.offer('d', 'd');
  slots.unlimited();
  await pass(READY_MS);
  assert.equal(on(), 'acd');
});

test('名额：停着的来排不占位子，等着的那张照样拿到；人点了马上给，换成没停的又算新的，换成停着的让出来', async () => {
  const { slots, pass, on } = slotsWith(1);
  slots.offer('a', 'a', true);
  slots.offer('b', 'b');
  await pass(READY_MS);
  assert.deepEqual([on(), slots.refused('a', 'a')], ['b', true]);
  slots.withdraw('b');
  assert.equal(on(), '', '空着也不自动发给停着的');
  slots.offer('a', 'a');
  assert.equal(slots.refused('a'), true, '同一份再报一次，还是停着的');
  slots.run('a');
  assert.deepEqual([on(), slots.refused('a'), slots.spend('a', 'a')], ['a', false, true]);
  slots.offer('c', 'c');
  await pass(READY_MS);
  assert.equal(on(), 'a');
  slots.offer('a', '停着的另一份', true);
  assert.deepEqual([on(), slots.refused('a')], ['c', true]);
  slots.withdraw('c');
  slots.offer('a', '改过的');
  assert.equal(on(), 'a');
});

test('点一次「仍要运行」只管那一份内容的那一次起跑：换成另一份也卡死过的，照样先拦下', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'slots-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const [good, bad] = ['goodpage', 'badpage1'];
  await writeFile(join(state, 'cards.json'), JSON.stringify({ v: 1, runs: {}, stuck: { [good]: 0, [bad]: 0 } }));
  const frames = createFrames({ state, now: () => 0 });
  const { slots, pass, on } = slotsWith(4);
  let turn = 0;
  // 卡片拿到名额就这样去起跑（FileCard 把许可交给 PageFrame，它交给 start.ts）。
  const start = (key) => frames.start({ key, run: 'window01', turn: (turn += 1), watching: [], force: slots.spend('a', key) });
  slots.offer('a', good);
  await pass(READY_MS);
  assert.deepEqual(await start(good), { go: false });
  slots.refuse('a', good);
  slots.run('a');
  assert.deepEqual([on(), await start(good)], ['a', { go: true }]);
  await frames.watch({ run: 'window01', turn: (turn += 1), watching: [] });
  // 新的一份：卡片先挂上新的网页、再报「换了内容」，两种先后都不能沿用。
  assert.equal(slots.spend('a', bad), false);
  slots.offer('a', bad);
  assert.equal(on(), 'a', '名额还在');
  assert.deepEqual([slots.spend('a', bad), await start(bad)], [false, { go: false }]);
  slots.refuse('a', bad);
  slots.run('a');
  assert.deepEqual(await start(bad), { go: true }, '人对这一份点了才跑');
});

test('「仍要运行」的许可：交出去就用掉，重挂不再带；还没交就换了内容、让出名额、又被拦下，都作废', async () => {
  const { slots, pass } = slotsWith(1);
  const again = async (id, key) => {
    slots.offer(id, key);
    await pass(READY_MS);
    slots.refuse(id, key);
    assert.equal(slots.refused(id, key), true);
    slots.run(id);
    assert.equal(slots.refused(id, key), false);
  };
  await again('a', '一');
  assert.deepEqual([slots.spend('a', '一'), slots.spend('a', '一')], [true, false]);
  await again('a', '二');
  slots.offer('a', '三');
  slots.offer('a', '二');
  assert.equal(slots.spend('a', '二'), false, '换走又换回来');
  await again('a', '四');
  slots.offer('b', 'b');
  await pass(READY_MS);
  slots.run('b');
  slots.run('a');
  assert.equal(slots.spend('a', '四'), false, '名额让给了别的卡，再点「换它跑」是普通的');
  await again('a', '五');
  slots.refuse('a', '五');
  assert.equal(slots.spend('a', '五'), false);
  slots.offer('a', '六');
  assert.equal(slots.refused('a', '五'), false, '拦下的是那一份，不是这张卡');
});

test('随机：名额，同时跑的从不超过上限；有空位时看得见的不会一直等着；没人点就不抢', async () => {
  for (let seed = from; seed <= to; seed += 1) {
    const rand = random(seed).next;
    const most = 1 + Math.floor(rand() * 4);
    const { clock, pass, left } = ticking();
    const cards = new Map(Array.from('abcdefghij', (id) => [id, { x: rand() * 3000, near: false, key: 1, stopped: null, refused: false, forced: null }]));
    let camera = 0;
    let on = new Set();
    let most_ = 0;
    const slots = createSlots({ most, clock, far: (id) => Math.abs(cards.get(id).x - camera), tell: (next) => { on = next; most_ = Math.max(most_, next.size); } });
    /** 看得见的来，走了的走。 */
    const look = () => {
      for (const [id, card] of cards) {
        const near = Math.abs(card.x - camera) < 700;
        if (near && !card.near) {
          slots.offer(id, `${id}${card.key}`, card.stopped === card.key);
          card.refused = card.stopped === card.key;
        }
        if (!near && card.near) {
          slots.withdraw(id);
          Object.assign(card, { refused: false, forced: null });
        }
        card.near = near;
      }
    };
    look();
    for (let step = 0; step < 120; step += 1) {
      const said = `种子 ${seed} 第 ${step} 步`;
      const id = [...cards.keys()][Math.floor(rand() * cards.size)];
      const card = cards.get(id);
      const before = new Set(on);
      const what = rand();
      let took = false; // 人点了，或那一张自己不行了：可以少掉一张
      if (what < 0.5) {
        camera = Math.max(0, Math.min(3000, camera + (rand() - 0.5) * 1500));
        look();
      } else if (what < 0.7) {
        const [was, held] = [on.has(id), card.refused];
        if (card.near) Object.assign(card, { refused: false, stopped: card.stopped === card.key ? null : card.stopped });
        assert.equal(slots.run(id), card.near, said);
        if (card.near && !was) card.forced = held ? card.key : null;
        if (card.near) assert.ok(on.has(id), `${said}：点了就给`);
        took = true;
      } else if (what < 0.8) slots.touch(id);
      else if (what < 0.9 && card.near) {
        slots.refuse(id, `${id}${card.key}`);
        Object.assign(card, { refused: true, forced: null, stopped: rand() < 0.5 ? card.key : card.stopped });
        took = true;
      } else if (card.near) {
        // 改过，或者改回停着的那一份。
        card.key = card.stopped !== null && rand() < 0.3 ? card.stopped : card.key + 1;
        const [same, stopped] = [slots.refused(id, `${id}${card.key}`), card.stopped === card.key];
        slots.offer(id, `${id}${card.key}`, stopped);
        card.refused = stopped || same;
        if (stopped) Object.assign(card, { forced: null });
        took = stopped;
      }
      // 起跑（或重挂）的时候来问：许可只给点过的那一份，只给一次；名额没了的作废。
      for (const [one, held] of cards) if (!on.has(one)) held.forced = null;
      const asks = [...on][Math.floor(rand() * on.size)];
      if (asks !== undefined && rand() < 0.5) {
        const asked = cards.get(asks);
        assert.equal(slots.spend(asks, `${asks}${asked.key + 1}`), false, said);
        assert.equal(slots.spend(asks, `${asks}${asked.key}`), asked.forced === asked.key, `${said}：${asks} 的许可`);
        asked.forced = null;
      }
      if (!took) for (const one of before) if (cards.get(one).near) assert.ok(on.has(one), `${said}：${one} 看得见又没人点，不该被抢`);
      if (rand() < 0.6) await pass(Math.floor(rand() * 400));
      if (rand() < 0.3) {
        await pass(READY_MS);
        const waiting = [...cards].filter(([one, { near, refused }]) => near && !refused && !on.has(one));
        assert.ok(on.size === most || waiting.length === 0, `${said}：有空位，还有等着的`);
      }
      for (const one of on) assert.ok(cards.get(one).near, `${said}：走了的还占着`);
    }
    assert.ok(most_ <= most, `种子 ${seed}：同时跑了 ${most_} 张，最多 ${most}`);
    slots.close();
    assert.equal(left(), 0);
  }
});

/* ---- 宿主 ---- */

test('宿主：每次连上都说全部旧了；带纪元以外的「旧了」照交；像素的票换成地址；错误带着码', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const sent = [];
  let answer = { kind: 'pixels', rev: 'p-512', format: 'image', name: 'a.png', cut: false, ticket: 'T', width: 512, height: 384 };
  globalThis.fetch = async (url, { body }) => {
    sent.push([String(url), JSON.parse(body)]);
    return answer.error ? new Response(JSON.stringify(answer), { status: 409 }) : new Response(JSON.stringify(answer));
  };
  const { capability, take, close } = connectFaces({ id: 'f1', session: 's1', view: 'v1', formatOf: () => ({ name: 'html', face: true }) });
  const heard = [];
  const off = capability.onStale((paths) => heard.push(paths));
  take({ type: 'connection', connected: true });
  take({ type: 'face', paths: ['a.md'] });
  take({ type: 'connection', connected: false });
  take({ type: 'connection', connected: true });
  assert.deepEqual(heard, [null, ['a.md'], null]);
  const face = await capability.ask({ path: 'a.png', ...size(), signal: new AbortController().signal });
  assert.deepEqual(sent, [['coda-view://service/files/files/f1/face', { session: 's1', view: 'v1', path: 'a.png', width: 512, height: 384, dark: false }]]);
  assert.deepEqual([face.url, 'ticket' in face], ['coda-view://service/files/files/f1/faces/T/look.webp', false]);
  answer = { error: { code: 'no_workspace', message: '还没好' } };
  await assert.rejects(capability.ask({ path: 'a.png', ...size(), signal: new AbortController().signal }), { code: 'no_workspace', message: '还没好' });
  off();
  take({ type: 'face', paths: ['b.md'] });
  assert.equal(heard.length, 3);
  close();
});

test('「看里面」和模块对得上：哪几种格式交得出样子，两边说的一样', (t) => {
  t.after(withImages());
  t.after(withThreeD());
  t.after(withMusic());
  const module = new Map(allFormats().map((format) => [format.name, typeof format.face === 'function']));
  assert.deepEqual(new Map(FORMATS.map(({ name, face }) => [name, face === true])), new Map(FORMATS.map(({ name }) => [name, module.get(name)])));
});

test('「只能看」和模块对得上：页面说不写的那几种，就是模块说整种写不了的', (t) => {
  t.after(withImages());
  t.after(withThreeD());
  t.after(withMusic());
  // `instead` 是助手写不了时说的话；收人的动作（act）的那几种，页面照样写。
  const module = new Map(allFormats().map((format) => [format.name, Boolean(format.instead) && !format.act]));
  assert.deepEqual(new Map(FORMATS.map(({ name, viewOnly }) => [name, viewOnly === true])), new Map(FORMATS.map(({ name }) => [name, module.get(name)])));
});

test('图标和大小：每种格式都有首页那个图标，只有图片和三维放上白板直接是大卡（交像素的那几种也要看得到里面）', () => {
  for (const one of FORMATS) assert.ok(/^M[\d\s.a-zA-Z-]+$/.test(one.icon), `${one.name} 的图标`);
  assert.deepEqual(FORMATS.filter((one) => one.pixels).map((one) => [one.name, one.face]), [['image', true], ['three-d', true]]);
});
