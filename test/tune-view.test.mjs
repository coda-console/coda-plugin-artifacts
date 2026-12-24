// 参数页接真的模块和转发口（没有界面）：从点头到画面跟着变、采纳、撤销重做、就地改、断线、重启。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { ask, targetOf } from './support/live.mjs';
import { FEEL, tuneView } from './support/tune-view.mjs';

const panelOf = async (view, page) => {
  await view.propose();
  await waitFor(() => page.proposals.list().length === 1, '面板到了页面');
  return page.panels.open(page.proposals.list()[0].id);
};

test('点头、拖动画面跟着变、采纳、撤销、重做：拖动不写文件，采纳才写成一版', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  await waitFor(() => screen.values()?.gravity === 1800, '画面拿到文件里的值');
  const panel = await panelOf(view, page);
  const versions = (await view.versions(page)).length;

  panel.set({ gravity: 3000 });
  await waitFor(() => screen.values().gravity === 3000, '画面跟着变');
  assert.deepEqual(page.trying(), { gravity: 3000 });
  assert.equal(page.values().gravity, 1800, '清单上还是文件里的');
  assert.equal((await view.onDisk()).gravity, 1800);
  assert.equal((await view.versions(page)).length, versions, '拖动不成版本');

  panel.dismiss();
  await waitFor(() => screen.values().gravity === 1800, '收起后画面回去');
  assert.equal(page.trying(), null);

  panel.set({ gravity: 2400 });
  await waitFor(() => page.trying()?.gravity === 2400, '效果画上了');
  await panel.adopt();
  assert.equal(panel.stands(), true, JSON.stringify(panel.state()));
  assert.equal(page.values().gravity, 2400);
  assert.equal(page.trying(), null);
  await waitFor(async () => (await view.onDisk()).gravity === 2400, '写进文件');
  await waitFor(() => screen.values().gravity === 2400, '画面停在采纳了的值');

  assert.equal(page.params.canUndo(), true);
  assert.equal(page.params.undo(), true);
  await waitFor(async () => (await view.onDisk()).gravity === 1800, '撤销写回去');
  assert.equal(page.params.redo(), true);
  await waitFor(() => screen.values().gravity === 2400, '重做画面也跟着');
  await page.params.settled();
  assert.deepEqual(page.values(), { ...FEEL, gravity: 2400 });
});

test('就地改：写进文件、算一步能撤的；没变的不写，写不进的一处都不动', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  assert.equal(page.params.canUndo(), false);
  assert.equal(page.params.set({ jumpSpeed: 700 }), true);
  assert.equal(page.values().jumpSpeed, 700, '马上看到');
  await waitFor(async () => (await view.onDisk()).jumpSpeed === 700, '写进文件');
  assert.equal(page.params.set({ jumpSpeed: 700 }), false);
  assert.throws(() => page.params.set({ jumpSpeed: 1, shake: Number.NaN }), { code: 'invalid' });
  assert.equal(page.values().jumpSpeed, 700);
  page.params.undo();
  await waitFor(async () => (await view.onDisk()).jumpSpeed === 620, '撤销写回去');
  assert.equal(page.params.canUndo(), false);
  assert.deepEqual(await view.onDisk(), FEEL);
});

test('撤销只放回还停在自己值上的：助手后来改过的不动，整步都被改过的跳过', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  page.params.set({ gravity: 2000, shake: 5 });
  await page.params.settled();
  page.params.set({ jumpSpeed: 700 });
  await page.params.settled();
  await view.external({ ...FEEL, gravity: 2000, shake: 9, jumpSpeed: 999 });
  await waitFor(() => page.values().jumpSpeed === 999, '别处改的到了');
  assert.equal(page.params.undo(), true);
  assert.deepEqual(page.values(), { ...FEEL, gravity: 1800, shake: 9, jumpSpeed: 999 });
  assert.equal(page.params.canUndo(), false);
  assert.equal(page.params.undo(), false);
});

test('同时改的两页都看到一样的；一页改的另一页收得到', async (t) => {
  const view = await tuneView(t);
  const [one, two] = [await view.open(), await view.open()];
  one.params.set({ gravity: 1000 });
  two.params.set({ shake: 7 });
  await waitFor(() => one.values().shake === 7 && two.values().gravity === 1000, '两页对上');
  assert.deepEqual(one.values(), two.values());
});

test('改了没送到：一直留着，通了自己送；回答丢了也不会写两遍', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const versions = (await view.versions(page)).length;
  const restore = view.net.lose('/write');
  page.params.set({ gravity: 1500 });
  await waitFor(async () => (await view.onDisk()).gravity === 1500, '写进去了，回答丢了');
  restore();
  await waitFor(() => page.params.caughtUp(), '对上了');
  assert.equal(page.values().gravity, 1500);
  view.net.offline = true;
  view.net.drop();
  page.params.set({ gravity: 1600 });
  page.params.set({ gravity: 1700 });
  await sleep(50);
  assert.equal(page.params.caughtUp(), false);
  view.net.offline = false;
  await waitFor(async () => (await view.onDisk()).gravity === 1700, '自己送到');
  await waitFor(() => page.params.caughtUp(), '对上了');
  assert.ok((await view.versions(page)).length >= versions + 1);
});

test('拖得快：一次只有一个在路上，回来后只发最新的', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  const sent = () => view.net.calls.filter(({ route }) => route.endsWith('/live/values')).map(({ body }) => body.values.gravity);
  const release = view.net.hold('/live/values');
  for (const gravity of [2000, 2100, 2200, 2300]) {
    panel.set({ gravity });
    await waitFor(() => page.trying()?.gravity === gravity, '算出来');
  }
  assert.deepEqual(sent(), [2000]);
  release();
  await waitFor(() => screen.values().gravity === 2300, '最新的到了');
  assert.deepEqual(sent(), [2000, 2300]);
  // 收起也排在同一处：晚到的取值不会把收起了的又放出来
  const again = view.net.hold('/live/values');
  panel.set({ gravity: 2500 });
  await waitFor(() => page.trying()?.gravity === 2500, '算出来');
  panel.dismiss();
  await sleep(30);
  assert.equal(view.net.calls.filter(({ route }) => route.endsWith('/live/release')).length, 0, '取值还在路上，先不收');
  again();
  await waitFor(() => screen.values().gravity === 1800, '最后停在文件里的');
  await sleep(50);
  assert.equal(screen.values().gravity, 1800);
});

test('文件变了：效果按新的重算再推，别的参数跟着新的走', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  panel.set({ gravity: 3000 });
  await waitFor(() => screen.values().gravity === 3000, '试着');
  await view.external({ ...FEEL, jumpSpeed: 900 });
  await waitFor(() => screen.values().jumpSpeed === 900 && screen.values().gravity === 3000, '重算了再推');
  assert.deepEqual(page.trying(), { gravity: 3000 });
  assert.equal(page.values().jumpSpeed, 900);
});

test('断线再连、模块重启：开着的面板自己再发一次；没在试的不发', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  panel.set({ gravity: 3000 });
  await waitFor(() => screen.values().gravity === 3000, '试着');
  view.net.drop();
  await waitFor(() => screen.values().gravity === 1800, '断了，模块收回');
  await waitFor(() => screen.values().gravity === 3000, '连上又发了');
  panel.dismiss();
  await waitFor(() => screen.values().gravity === 1800, '收起');
  const count = view.net.calls.length;
  view.net.drop();
  await waitFor(() => view.net.calls.slice(count).some(({ route }) => route.includes('/events')), '重连');
  await sleep(100);
  assert.equal(view.net.calls.slice(count).filter(({ route }) => /live\/(values|release)/.test(route)).length, 0);
});

test('一时送不到（503）：隔一会儿再送，不用人再拖一下', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  const back = view.net.refuse('/live/values');
  panel.set({ gravity: 3000 });
  await waitFor(() => view.net.calls.filter(({ route }) => route.endsWith('/live/values')).length >= 2, '试过两次');
  back();
  await waitFor(() => screen.values().gravity === 3000, '通了就到');
});

test('模块重启：没点过的不用再点，试着的连上后再发', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  await view.connectGame(page);
  const panel = await panelOf(view, page);
  panel.set({ gravity: 3000 });
  await waitFor(() => page.live.state().trying === true, '试着');
  const count = view.net.calls.length;
  await view.restart();
  await waitFor(() => view.net.calls.slice(count).some(({ route, body }) => route.endsWith('/live/values') && body.values.gravity === 3000), '又发了一次', 10_000);
  await waitFor(() => page.live.state()?.listening === true && page.live.state().allowed.includes(view.game.port), '点过的头还在');
  assert.deepEqual(page.values(), FEEL);
});

test('关掉这一页：试着的收回，还没送出去的改动送一次', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  panel.set({ gravity: 3000 });
  await waitFor(() => screen.values().gravity === 3000, '试着');
  const release = view.net.hold('/write');
  page.params.set({ shake: 4 });
  page.params.set({ jumpSpeed: 640 }); // 前一批还在路上
  page.close();
  release();
  await waitFor(() => screen.values().gravity === 1800, '收回了');
  await waitFor(async () => (await view.onDisk()).jumpSpeed === 640, '最后那处也写进去了');
  assert.equal((await view.onDisk()).shake, 4);
});

test('不接：忘掉在等的那个，画面看不到游戏；再点一次链接还能重新问', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const link = `/__tune/open?file=${view.id}&port=${view.game.port}`;
  await ask(view.livePort, link);
  await waitFor(() => page.live.state().pending.includes(view.game.port), '在等点头');
  await page.live.deny(view.game.port);
  const { pending, allowed, current } = page.live.state();
  assert.deepEqual({ pending, allowed, current }, { pending: [], allowed: [], current: null });
  assert.equal(await targetOf(view.livePort), null);
  assert.equal(view.game.requests.length, 0, '没点头就转过去了');
  await ask(view.livePort, link);
  await waitFor(() => page.live.state().pending.includes(view.game.port), '又问了');
});

test('画面关了、重新载入：状态都从事件流来', async (t) => {
  const view = await tuneView(t);
  const [page, other] = [await view.open(), await view.open()];
  const screen = await view.connectGame(page);
  await waitFor(() => other.live.state().pages === 1, '另一页也看得到');
  assert.equal(await page.live.reload(), 1);
  await waitFor(() => screen.events.some(({ event }) => event === 'reload'), '画面收到重新载入');
  screen.close();
  await waitFor(() => page.live.state().pages === 0, '画面关了');
  assert.equal(page.live.state().current, view.game.port);
  assert.equal(await page.live.reload(), 0);
});

test('画面的状态不占事件流的位置：重连还从文件的位置续，不重取快照；每次都带着这个视图的编号', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  page.params.set({ gravity: 2000 });
  await page.params.settled();
  const position = { ...page.sync.position };
  const screen = await view.connectGame(page);
  screen.close();
  await waitFor(() => page.live.state().pages === 0, '画面关了');
  assert.ok(page.events.filter(({ type }) => type === 'live').length >= 3);
  assert.deepEqual(page.sync.position, position);
  const from = view.net.calls.length;
  view.net.drop();
  await waitFor(() => view.net.calls.slice(from).some(({ route }) => route.includes('/events')), '重连');
  await view.external({ ...FEEL, gravity: 2222 });
  await waitFor(() => page.values().gravity === 2222, '续上了');
  assert.equal(page.sync.resets, 0);
  const streams = view.net.calls.filter(({ route }) => route.includes('/events?')).map(({ route }) => new URLSearchParams(route.split('?')[1]));
  assert.equal(new Set(streams.map((query) => query.get('live'))).size, 1);
  assert.match(streams[0].get('live'), /^view-/);
  assert.equal(streams.at(-1).get('since'), String(position.seq));
});

test('清单照文件里的先后；助手新加的接在最后，重开照文件里的', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  assert.deepEqual(page.params.entries().map(([name]) => name), Object.keys(FEEL));
  await view.external({ first: 1, ...FEEL });
  await waitFor(() => 'first' in page.values(), '助手加的到了');
  assert.deepEqual(page.params.entries().map(([name]) => name), [...Object.keys(FEEL), 'first']);
  const again = await view.open();
  assert.deepEqual(again.params.entries().map(([name]) => name), ['first', ...Object.keys(FEEL)]);
});
