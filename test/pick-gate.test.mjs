// 点选没下好时（image-editor/src/pick-gate.ts）：出哪一张小卡、底边写什么、点一下是什么。
// 前半的状态由测试说，把先后各摆死；后半接真的下载服务，下载全在本机。每一处都一起核三样（pick-desk.mjs 的 sees）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fakePick, HOW, pickDesk } from './support/pick-desk.mjs';
import { pickWorld } from './support/pick-world.mjs';
import { waitFor } from './support/mock-coda.mjs';

const sees = (card, bar, tap) => ({ card, bar, tap });
const START = sees(null, HOW, 'ask');
const OFF = sees(null, '下载点选', 'off');
const READY = sees(null, HOW, 'ready');
const files = (...list) => list.map(([name, size]) => Object.assign(new Blob([]), { name })).map((file, index) => Object.defineProperty(file, 'size', { value: list[index][1] }));

function open(t, state, options) {
  const it = fakePick();
  if (state) it.say(state);
  return { ...it, ...{ page: pickDesk(t, it.pick, options) } };
}

test('没下过：点一下出小卡，贴着那一点；叉掉以后就是 0.3.7 的样子，底边多一颗', async (t) => {
  const { page, asked } = open(t, 'absent');
  assert.deepEqual(page.sees, START);
  const tap = page.tap([10, 20]);
  assert.deepEqual([page.sees, page.spot, page.look().size], [sees('absent', HOW, 'ask'), [20, 40], 60e6]);
  page.press.close();
  await tap.done;
  assert.deepEqual([tap.end, page.sees, page.said, asked], [false, OFF, [], []]);
});

test('底边的「下载点选」：小卡摆在底边上面；按别处收掉，还是「先不下」；下好以后那一颗没了', async (t) => {
  const { page, say, asked } = open(t, 'absent');
  page.tap();
  page.press.close();
  page.gate.offer()();
  assert.deepEqual(page.sees, sees('absent·底边', '下载点选', 'off'));
  page.press.outside();
  assert.deepEqual(page.sees, OFF);
  page.gate.offer()();
  page.press.start();
  assert.deepEqual([page.look().busy, asked], [true, ['start']]);
  say('loading', { got: 1e6 });
  assert.deepEqual([page.sees, page.look().busy], [sees('loading·底边', HOW, 'ask'), false]);
  say('ready');
  assert.deepEqual([page.sees, page.said], [READY, []]);
});

test('下好了：等着的那一点补做；拖了、点了别处的不补，缩到角上；又点一下回到那处，补后点的', async (t) => {
  const { page, say } = open(t, 'loading');
  assert.deepEqual(page.sees, START, '别的页面在下：什么都不出');
  const first = page.tap([10, 20]);
  assert.deepEqual(page.sees, sees('loading', HOW, 'ask'));
  first.drop();
  await first.done;
  assert.deepEqual([first.end, page.sees], [false, sees('角上', HOW, 'ask')]);
  const second = page.tap([30, 40]);
  assert.deepEqual([page.sees, page.spot], [sees('loading', HOW, 'ask'), [60, 80]]);
  const third = page.tap([50, 60]); // 前一下还没作废，后一下先来
  second.drop();
  await second.done;
  assert.deepEqual([second.end, third.end, page.spot, page.sees.card], [false, null, [100, 120], 'loading']);
  say('ready');
  await third.done;
  assert.deepEqual([third.end, page.sees, page.said], [true, READY, []]);
});

test('缩在角上的下好了：收掉，不出声；从角上取消：停的是整件事', async (t) => {
  for (const how of ['ready', 'cancel']) {
    const { page, say, asked } = open(t, 'loading');
    page.tap().drop();
    if (how === 'ready') {
      say('ready');
      assert.deepEqual([page.sees, page.said], [READY, []]);
      continue;
    }
    page.press.close();
    assert.deepEqual([asked, page.sees], [['stop'], OFF]);
    say('absent', { got: 20e6 });
    assert.deepEqual([page.sees, page.said], [OFF, []]);
  }
});

test('没下下来：说为什么；再试；缩在角上时没成，还拿着圈就在底边上面说，没拿着只说一句', async (t) => {
  const { page, say, asked } = open(t, 'failed');
  const tap = page.tap();
  assert.deepEqual([page.sees, page.look().why], [sees('failed', HOW, 'ask'), '连不上，或者半路断了']);
  page.press.start();
  say('loading');
  assert.deepEqual([asked, page.sees.card, tap.end], [['start'], 'loading', null]);
  tap.drop();
  say('failed');
  assert.deepEqual(page.sees, sees('failed·底边', HOW, 'ask'));
  page.press.start();
  say('loading');
  page.hand.set({ tool: null });
  assert.equal(page.sees.card, '角上');
  say('failed');
  assert.deepEqual([page.sees, page.said], [START, ['点选没下下来：连不上，或者半路断了']]);
});

test('放下「圈一块」：在下的照样下，别的小卡收掉，都不算「先不下」', (t) => {
  for (const [state, card] of [['absent', null], ['failed', null], ['loading', '角上']]) {
    const { page, asked } = open(t, state);
    const tap = page.tap();
    page.hand.set({ tool: null });
    assert.deepEqual([page.sees, asked], [sees(card, HOW, 'ask'), []], state);
    assert.ok(tap);
  }
});

test('Esc：没下过的是叉掉，正在下的缩到角上；没有小卡、只剩角上那条时不管', (t) => {
  for (const [state, after] of [['absent', OFF], ['failed', OFF], ['loading', sees('角上', HOW, 'ask')]]) {
    const { page, asked } = open(t, state);
    assert.equal(page.gate.escape(), false);
    page.tap();
    assert.equal(page.gate.escape(), true);
    assert.deepEqual([page.sees, asked, page.gate.escape()], [after, [], false], state);
  }
});

test('按了下载、还没听到开始就去拖了：听到了缩在角上；没叫成的收掉，说一句', async (t) => {
  const one = open(t, 'absent');
  const tap = one.page.tap();
  one.page.press.start();
  tap.drop();
  assert.equal(one.page.sees.card, null);
  one.say('loading');
  assert.equal(one.page.sees.card, '角上');
  const two = open(t, 'absent');
  two.answers.start = async () => { throw new Error('连不上插件'); };
  const other = two.page.tap();
  two.page.press.start();
  await two.page.let();
  assert.deepEqual([two.page.said, two.page.look().busy, two.page.sees.card, other.end], [['没开始下：连不上插件'], false, 'absent', null], '小卡还在，能再按');
});

test('取消没停成：还在下，角上那条回来；其实停了的，不回来', async (t) => {
  const { page, say, answers } = open(t, 'loading');
  answers.stop = async () => { throw new Error('连不上插件'); };
  page.tap();
  page.press.close();
  await page.let();
  assert.equal(page.sees.card, '角上');
  page.press.close();
  say('absent');
  await page.let();
  assert.deepEqual(page.sees, OFF);
});

test('还没听到到哪一步：点一下先等着，听到了再出对的那张；等过时限说用不了，不当成没下', async (t) => {
  for (const [state, after] of [['absent', sees('absent', HOW, 'ask')], ['loading', sees('loading', HOW, 'ask')], ['ready', READY]]) {
    const { page, say } = open(t);
    const tap = page.tap();
    assert.deepEqual([page.sees, tap.end], [START, null]);
    say(state);
    await page.let();
    assert.deepEqual([page.sees, tap.end, page.said], [after, state === 'ready' ? true : null, []], state);
  }
  const { page, say } = open(t, null, { patience: 5 });
  const tap = page.tap();
  await tap.done;
  assert.deepEqual([tap.end, page.sees, page.said], [false, START, ['点选这会儿用不了，先拖个框']]);
  say('absent');
  assert.deepEqual(page.sees, START, '晚到的只记下，不自己弹出来');
});

test('记着下好了、模块却说没有：事件先到、后到、不来，都是「没下过」那张；再下好补上', async (t) => {
  for (const order of ['before', 'after', 'never']) {
    const { page, say, asked } = open(t, 'ready');
    if (order === 'before') say('absent');
    page.gate.gone();
    assert.equal(page.gate.way(), 'ask', order);
    const tap = page.tap();
    if (order === 'after') say('absent', { got: 40e6 });
    assert.deepEqual(page.sees, sees('absent', HOW, 'ask'), order);
    page.press.start();
    say('loading');
    say('ready');
    await tap.done;
    assert.deepEqual([tap.end, page.sees, asked], [true, READY, ['start']], order);
  }
});

test('先前说过先不下，别处下好了，模块又说没有：那句不算了，点一下还是出小卡', (t) => {
  const { page, say } = open(t, 'absent');
  page.tap();
  page.press.close();
  say('ready');
  page.gate.gone();
  assert.deepEqual(page.sees, START);
  page.tap();
  assert.deepEqual(page.sees, sees('absent', HOW, 'ask'));
});

test('接连说下好了又说没有：第二回就说用不了，不来回转圈', async (t) => {
  const { page, say } = open(t, 'ready');
  let rounds = 0;
  while (rounds < 5) { // pick.ts 的走法：下好了就去认，409 就再来一遍。这里头没有计时器，不封顶的话写坏了会占死主线程，--test-timeout 也停不下来
    rounds += 1;
    page.gate.gone();
    const tap = page.tap();
    say('ready');
    await tap.done;
    if (!tap.end) break;
  }
  assert.deepEqual([rounds, page.said, page.sees.card], [2, ['点选这会儿用不了，先拖个框'], null]);
});

test('模块说没有、下载又没动静：过时限说用不了，按钮不一直灰着', async (t) => {
  const { page } = open(t, 'ready', { patience: 5 });
  page.gate.gone();
  page.tap();
  page.press.start();
  await waitFor(() => page.said.length > 0, '说一句');
  assert.deepEqual([page.said, page.look().busy], [['点选这会儿用不了，先拖个框'], false]);
});

test('自己挑文件：还差的列出来，交对的划掉，不对的说是哪个、别的照交；别处开始下了就换回去', async (t) => {
  const { page, say, asked, answers } = open(t, 'failed');
  const tap = page.tap();
  page.press.byHand();
  assert.deepEqual([page.sees.card, page.look().files.map(({ name }) => name)], ['files', ['a.onnx', 'b.onnx']]);
  answers.file = async (blob) => {
    if (blob.name === '装的.onnx') throw Object.assign(new Error('不是'), { code: 'invalid' });
    return { accepted: blob.name };
  };
  page.press.choose(files(['照片.jpg', 123], ['装的.onnx', 40e6], ['b.onnx', 20e6]));
  assert.equal(page.look().busy, true);
  await page.let();
  assert.deepEqual([asked, page.look().said, page.look().busy], [['file', 'file'], '这不是要的文件：照片.jpg、装的.onnx', false], '一看大小就不对的不交');
  say('absent', { got: 20e6, files: [{ name: 'a.onnx', size: 40e6, done: false, url: '' }, { name: 'b.onnx', size: 20e6, done: true, url: '' }] });
  assert.deepEqual([page.sees.card, page.look().files.map(({ done }) => done)], ['files', [false, true]]);
  say('loading');
  assert.equal(page.sees.card, 'loading');
  say('failed');
  assert.equal(page.sees.card, 'failed');
  page.press.byHand();
  say('ready');
  await tap.done;
  assert.deepEqual([tap.end, page.sees], [true, READY]);
});

test('自己挑文件交到一半叉掉：后面的不交了；磁盘写不进：说原因，也不接着交', async (t) => {
  for (const how of ['close', 'full']) {
    const { page, asked, answers } = open(t, 'failed');
    page.tap();
    page.press.byHand();
    answers.file = async () => {
      if (how === 'full') throw Object.assign(new Error('没收下：磁盘满了'), { code: 'write_failed' });
      return {};
    };
    page.press.choose(files(['a.onnx', 40e6], ['b.onnx', 20e6]));
    if (how === 'close') page.press.close();
    await page.let();
    assert.deepEqual(asked, ['file'], how);
    if (how === 'full') assert.equal(page.look().said, '没收下：磁盘满了');
    else assert.deepEqual(page.sees, OFF);
  }
});

test('自己挑文件：点名字在浏览器里打开；打不开照实说', async (t) => {
  const opened = [];
  const { page } = open(t, 'failed', { links: { open: async (target) => { opened.push(target); return { notice: '没打开' }; } } });
  page.press.visit('https://example.com/a.onnx');
  await page.let();
  assert.deepEqual([opened, page.said], [[{ kind: 'web', url: 'https://example.com/a.onnx' }], ['没打开']]);
});

test('底边只在「点一下是什么」变了时重画：进度来一百条，不重画一百回', (t) => {
  const { page, say } = open(t, 'loading');
  page.tap();
  const before = page.changes;
  for (let got = 0; got < 100; got += 1) say('loading', { got });
  assert.equal(page.changes, before);
  say('ready');
  assert.equal(page.changes, before + 1);
});

/* ---- 接真的下载服务 ---- */

const SIZE = 200_000, HALF = 100_000;
/** 一个页面：真的能力、真的门。 */
function page(t, w, options) {
  const wire = w.page();
  return Object.assign(pickDesk(t, wire.pick, options), { wire, got: () => wire.pick.now()?.got });
}
const until = (one, card, tap, name) => waitFor(() => one.sees.card === card && one.sees.tap === tap, name);

test('从头下好：没下过 → 正在下（进度跟着走）→ 当场补上', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  const tap = one.tap();
  one.press.start();
  await waitFor(() => one.look()?.kind === 'loading' && one.look().got === HALF, '一半');
  assert.deepEqual(one.sees, sees('loading', HOW, 'ask'));
  w.server.held[0].finish();
  await tap.done;
  assert.deepEqual([tap.end, one.sees, one.said], [true, READY, []]);
});

test('断了：没下下来，说原因；再试从断处接着，那一点还补得上', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { status: 404 } : n === 2 ? { send: HALF, hold: true } : {}));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  const tap = one.tap();
  one.press.start();
  await until(one, 'failed', 'ask', '没成');
  assert.equal(one.look().why, '服务器没给这个文件');
  one.press.start();
  await w.partAt(0, HALF);
  await waitFor(() => w.server.held.length === 1, '挂着');
  w.server.held[0].drop();
  await tap.done;
  assert.deepEqual([tap.end, one.sees], [true, READY]);
  assert.ok(w.server.seen.includes(`/0/0 bytes=${HALF}-`), '从断处接');
});

test('取消再接着：半截留着，从那里接；期间底边是「下载点选」', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  const tap = one.tap();
  one.press.start();
  await w.partAt(0, HALF);
  await waitFor(() => one.look()?.kind === 'loading', '在下');
  one.press.close();
  await tap.done;
  assert.deepEqual([tap.end, one.sees], [false, OFF]);
  await waitFor(() => one.wire.pick.now().state === 'absent', '停了');
  assert.deepEqual([one.sees, one.got()], [OFF, HALF]);
  one.gate.offer()();
  assert.deepEqual(one.sees, sees('absent·底边', '下载点选', 'off'));
  one.press.start();
  await until(one, null, 'ready', '下好');
  assert.ok(w.server.seen.includes(`/0/0 bytes=${HALF}-`));
  assert.deepEqual(one.sees, READY);
});

test('两页同时开着，一页取消：那一页换回头一张，不弹话，没当成「先不下」；接着点下载还补得上', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  const [one, two] = [page(t, w), page(t, w)];
  await waitFor(() => one.wire.pick.now() && two.wire.pick.now(), '头一条');
  one.tap();
  const waiting = two.tap([3, 4]);
  one.press.start();
  await until(two, 'loading', 'ask', '那一页也在下');
  await w.partAt(0, HALF);
  one.press.close();
  await until(two, 'absent', 'ask', '那一页换回头一张');
  assert.deepEqual([one.sees, two.sees, two.said, waiting.end], [OFF, sees('absent', HOW, 'ask'), [], null]);
  two.press.start();
  await waiting.done;
  assert.equal(waiting.end, true);
  await waitFor(() => one.sees.tap === 'ready', '先前说不下的那一页也用得了');
  assert.deepEqual([one.sees, two.sees], [READY, READY]);
});

test('别人在下时打开：什么都不出；点了一下才出「正在下载」', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  await w.models().start('thing');
  await w.partAt(0, HALF);
  const late = page(t, w);
  await waitFor(() => late.got() === HALF, '听到进度');
  assert.deepEqual(late.sees, START);
  const tap = late.tap();
  assert.deepEqual(late.sees, sees('loading', HOW, 'ask'));
  w.server.held[0].finish();
  await tap.done;
  assert.equal(tap.end, true);
});

test('下了多少变小（换一个地址从头来）：照它画', async (t) => {
  const w = await pickWorld(t, { mirrors: 2 });
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : { status: 404 }));
  w.server.rule('/1/0', () => ({ noRange: true, send: 1000, hold: true }));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  one.tap();
  one.press.start();
  await waitFor(() => one.look()?.got === HALF, '一半');
  w.server.held[0].drop();
  await waitFor(() => one.look()?.got <= 1000, '变小了');
  assert.deepEqual(one.sees, sees('loading', HOW, 'ask'));
});

test('模块重启：断着的时候照旧，接回来先是「没下过」、半截还在，那一点还等着；再下接着补', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  const tap = one.tap();
  one.press.start();
  await waitFor(() => one.look()?.got === HALF, '一半');
  one.wire.cut();
  assert.deepEqual(one.sees, sees('loading', HOW, 'ask'));
  await w.restart();
  await until(one, 'absent', 'ask', '接回来');
  assert.deepEqual([one.got(), tap.end, one.said], [HALF, null, []]);
  one.press.start();
  await tap.done;
  assert.deepEqual([tap.end, one.sees], [true, READY]);
});

test('自己挑的几份交齐了就是下好，那一点补上', async (t) => {
  const w = await pickWorld(t, { sizes: [3000, 2000, 1000] });
  w.server.rule('/0/0', () => ({ status: 404 }));
  const one = page(t, w);
  await waitFor(() => one.wire.pick.now(), '头一条');
  const tap = one.tap();
  one.press.start();
  await until(one, 'failed', 'ask', '没成');
  one.press.byHand();
  one.press.choose([new File([w.bodies[1]], '第二份'), new File([Buffer.alloc(3000)], '假的'), new File([w.bodies[0]], '第一份')]);
  await waitFor(() => one.look() && !one.look().busy, '收完');
  assert.equal(one.look().said, '这不是要的文件：假的');
  one.press.choose([new File([w.bodies[2]], '第三份')]);
  await tap.done;
  assert.deepEqual([tap.end, one.sees], [true, READY]);
});

test('开着裁剪：缩在角上的那一条收着，下载照走；出来又在，数是现在的；裁剪时下好了，出来什么都没有', async (t) => {
  let crop = false;
  const { page, say, asked } = open(t, 'absent', { cropping: () => crop });
  const tap = page.tap();
  page.press.start();
  say('loading', { got: 1e6 });
  tap.drop();
  await tap.done;
  assert.equal(page.sees.card, '角上');
  crop = true;
  page.gate.tick();
  assert.equal(page.sees.card, null);
  say('loading', { got: 2e6 });
  assert.equal(page.sees.card, null, '来了一条事件又冒出来');
  crop = false;
  page.gate.tick();
  assert.deepEqual([page.sees.card, page.look().got, asked], ['角上', 2e6, ['start']]);
  crop = true;
  page.gate.tick();
  say('ready');
  crop = false;
  page.gate.tick();
  assert.deepEqual(page.sees, READY);
});
