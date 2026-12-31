// 参数页接真的模块和转发口（没有界面）：从点头到画面跟着变、采纳、撤销重做、就地改、断线、重启。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf, request, sleep, waitFor } from './support/mock-coda.mjs';
import { ask, targetOf } from './support/live.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { random } from './support/random.mjs';
import { editor, FEEL, tuneView } from './support/tune-view.mjs';

const { createTuneVersions } = await editor('tune-editor/src/old-version');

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

test('采纳了，助手刚改过同一个参数、这一页还没听说，人撤销：不盖助手的，说一句；「已保存」照样回得来', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const panel = await panelOf(view, page);
  const said = [];
  page.params.onChange((event) => event.said && said.push(event.said));
  panel.set({ gravity: 2400 });
  await waitFor(() => page.trying()?.gravity === 2400, '效果画上了');
  await panel.adopt();
  await waitFor(() => page.params.caughtUp(), '都到了');
  view.net.refuse('/events');
  view.net.drop();
  await view.agent({ gravity: 3000 });
  assert.equal(page.values().gravity, 2400, '还没听说');
  assert.equal(page.params.undo(), true);
  await waitFor(() => said.length > 0, '说了一句');
  assert.match(said[0], /刚才别处也改了/);
  assert.equal((await view.now()).gravity, 3000);
  assert.equal(page.params.canUndo(), false);
  view.net.allow();
  await waitFor(() => page.values().gravity === 3000, '听说了', 15_000);
  const state = saveState();
  await waitFor(() => page.events.some((event) => event.type === 'saved' && event.seq >= page.sync.position.seq), '写回了');
  for (const event of page.events) state.take(event);
  assert.deepEqual([state.text(), state.unsaved()], ['已保存', null]);
  assert.equal((await view.onDisk()).gravity, 3000);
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
  // 取值还挂在路上就收起：不等它，画面当场回去；它晚到了也不会把收起了的又放出来
  const again = view.net.hold('/live/values');
  panel.set({ gravity: 2500 });
  await waitFor(() => page.trying()?.gravity === 2500, '算出来');
  await waitFor(() => sent().at(-1) === 2500, '发出去了，挂着');
  panel.dismiss();
  await waitFor(() => screen.values().gravity === 1800, '画面回到文件里的');
  again();
  await sleep(50);
  assert.equal(screen.values().gravity, 1800);
  assert.equal(page.live.state().trying, false);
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
  assert.equal(new Set(streams.map((query) => query.get('view'))).size, 1);
  assert.match(streams[0].get('view'), /^v-/);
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

const last = (screen, event) => screen.events.filter((one) => one.event === event).at(-1)?.data;
const post = (view, key, body) => ask(view.livePort, `/__tune/report?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ applied: null, failed: null, tuned: true, hidden: false, missing: [], ...body }) });

test('旧的行批注：当作整份上的列出来，回、改、处理、重开都不丢它说的是哪几个，能删；页面和助手都开不出新的', async (t) => {
  const view = await tuneView(t);
  const old = { keys: ['gravity', 'shake'], from: '主角' };
  const { thread: made } = await (await request(view.mock.services.get('files'), 'POST', `/files/${view.id}/comments/create`, { anchor: '', label: 'gravity、shake', location: old, text: '太重', session: 's1' })).json();
  const page = await view.open();
  const listed = async () => (await page.comments.list()).map(({ anchor, location, status }) => ({ anchor, location, status }));
  assert.deepEqual(await listed(), [{ anchor: '', location: old, status: 'open' }]);
  assert.equal((await page.comments.reply(made.id, '再说一句')).messages.length, 2);
  await page.comments.edit(made.id, made.messages[0].id, '太重了');
  await page.comments.setResolved(made.id, true);
  assert.deepEqual(await listed(), [{ anchor: '', location: old, status: 'resolved' }]);
  await page.comments.setResolved(made.id, false);
  const ask = (operation, input) => view.mock.invoke(kindOf(operation), operation, { file: 'feel.tune', ...input }, 's1');
  assert.deepEqual((await ask('threads', {})).threads.map((one) => one.places.map(({ at }) => at.split('#keys/')[1])), [old.keys], '助手也还读得到说的是哪几个');
  await ask('reply', { thread: made.id, text: '改好了' });
  await ask('resolve', { thread: made.id });
  assert.deepEqual(await listed(), [{ anchor: '', location: old, status: 'resolved' }]);

  // 旧页面的写法交来，也只记成整份的。
  const fresh = await page.comments.create({ anchor: JSON.stringify(old), label: 'gravity、shake', location: old, text: '再来一条' });
  assert.deepEqual([fresh.anchor, fresh.location], ['', {}]);
  await view.propose({ at: ['gravity'] });
  const news = (await ask('threads', { status: 'all' })).threads.filter((one) => one.id !== made.id);
  assert.deepEqual(news.map((one) => one.places.map(({ at }) => at.replace(/@\d+/, ''))), [['feel.tune'], ['feel.tune']]);
  await page.comments.remove(made.id);
  assert.equal((await listed()).length, 2);
});

test('在画面里选：点到的只告诉按的那一页；关掉那一页就不等了', async (t) => {
  const view = await tuneView(t);
  const [one, two] = [await view.open(), await view.open()];
  const screen = await view.connectGame(one);
  await waitFor(() => last(screen, 'screen'), '画面拿到编号');
  const { key } = last(screen, 'screen');
  assert.equal((await post(view, key, { parts: [{ name: '主角', keys: ['gravity', '不存在的'] }] })).status, 204);
  await waitFor(() => two.live.state().screens[0]?.parts.length === 1, '两页都看到登记的');
  const got = { one: [], two: [] };
  one.live.onPicked((parts) => got.one.push(parts));
  two.live.onPicked((parts) => got.two.push(parts));
  await one.live.pick();
  assert.equal(one.live.state().pickingBy, one.live.view);
  await waitFor(() => last(screen, 'pick'), '画面收到要选了');
  const { n } = last(screen, 'pick');
  assert.equal((await post(view, key, { hit: { n, names: ['主角'] } })).status, 204);
  await waitFor(() => got.one.length === 1, '按的那页收到');
  assert.deepEqual(got.one[0].map((part) => part.name), ['主角']);
  await waitFor(() => one.live.state().pickingBy === null && two.live.state().pickingBy === null, '不等了');
  assert.deepEqual(got.two, []);
  await one.live.pick();
  one.close();
  await waitFor(() => two.live.state().pickingBy === null, '关掉就不等了');
  assert.equal(got.one.length, 1);
});

test('弹成浮窗：要用的都带在 args 里，每次一张新票；浮窗说的话只有弹出它的那一页听得到，停着的取值接着用', async (t) => {
  const view = await tuneView(t);
  const [page, other] = [await view.open(), await view.open()];
  const panel = await panelOf(view, page);
  assert.deepEqual(page.panels.carry(), { proposal: panel.proposal().id, inputs: null }, '没动过就不带取值');
  panel.set({ gravity: 3000 });
  const asked = [];
  t.after(() => { delete globalThis.coda; });
  globalThis.coda = { open: async (target) => void asked.push(target) };
  await page.live.float(page.panels.carry());
  await page.live.float(page.panels.carry());
  const { args, ...target } = asked[0];
  assert.deepEqual(target, { view: 'float', presentation: 'float' });
  assert.ok(Math.abs(Date.now() - args.at) < 5000);
  assert.deepEqual({ ...args, at: 0, ticket: '' }, { session: 's1', path: 'feel.tune', to: 's1', home: page.live.view, ticket: '', at: 0, proposal: panel.proposal().id, inputs: { gravity: 3000 } }, '只带拨过的');
  assert.notEqual(asked[0].args.ticket, asked[1].args.ticket);
  globalThis.coda.open = async () => Promise.reject(new Error('不认得 float'));
  await assert.rejects(page.live.float(page.panels.carry()));

  const heard = { page: [], other: [] };
  page.live.onHome((message) => heard.page.push(message));
  other.live.onHome((message) => heard.other.push(message));
  const home = async (body) => (await request(view.mock.services.get('files'), 'POST', `/files/${view.id}/live/home`, body)).json();
  const { proposal } = args;
  assert.deepEqual(await home({ view: page.live.view, act: 'keep', proposal, inputs: { gravity: 2500, crisp: 0.5, 别的: 1 } }), { there: true });
  await waitFor(() => heard.page.length === 1, '那一页听到了');
  assert.deepEqual(heard, { page: [{ act: 'keep', proposal, inputs: { gravity: 2500, crisp: 0.5, 别的: 1 } }], other: [] });

  // 正开着：照着摆；没开：下次打开时摆，只认自己有的控件。
  page.panels.bring({ proposal, inputs: { gravity: 2600 } });
  assert.deepEqual(panel.state().inputs, { gravity: 2600, crisp: 0 });
  panel.close();
  page.panels.bring(heard.page[0]);
  const again = page.panels.open(proposal);
  assert.deepEqual(again.state().inputs, { gravity: 2500, crisp: 0.5 });
  await waitFor(() => page.trying()?.gravity === 2500, '效果跟着算出来');
  again.close();
  page.panels.bring({ proposal, inputs: null });
  assert.deepEqual(page.panels.open(proposal).state().inputs, { gravity: 1800, crisp: 0 }, '浮窗里还原了，这里也停回原处');
  await waitFor(() => page.trying() === null, '效果没了');

  // 撤销的步子跟着来回：页内改的带得出去，浮窗里采纳的回来退得了。
  page.params.set({ jumpSpeed: 700 });
  const taken = [];
  globalThis.coda.open = async (to) => void taken.push(to);
  await page.live.float({ ...page.panels.carry(), steps: await page.params.steps() });
  const float = await view.open();
  float.params.merge(structuredClone(taken[0].args.steps));
  await waitFor(() => float.proposals.list().length === 1, '面板到了那一页');
  const there = float.panels.open(proposal);
  there.set({ gravity: 3000 });
  await waitFor(() => there.state().ready, '算好了');
  await there.adopt();
  assert.equal(float.params.undoes(), proposal);
  await home({ view: page.live.view, act: 'keep', proposal, inputs: null, steps: await float.params.steps() });
  await waitFor(() => heard.page.length === 2, '带回来了');
  page.params.merge(heard.page[1].steps);
  assert.equal(page.params.undoes(), proposal);
  const value = (name) => Object.fromEntries(page.params.entries())[name];
  await waitFor(() => value('gravity') === 3000, '采纳的到了');
  page.params.undo();
  assert.deepEqual([value('gravity'), value('jumpSpeed'), page.params.undoes()], [1800, 700, null]);
  page.params.undo();
  assert.deepEqual([value('jumpSpeed'), page.params.canUndo()], [620, false]);

  page.close();
  await waitFor(async () => (await home({ view: page.live.view, act: 'panel' })).there === false, '那一页关了，照实说');
});

test('回到旧的一版：没人动过就写成；点下去以后助手又改了，不盖它，说得出来，再点一次才写', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  await view.agent({ gravity: 900 });
  await waitFor(() => page.values().gravity === 900, '助手改的到了');
  const said = [];
  const { viewer, open, close } = createTuneVersions();
  t.after(close);
  open({
    now: (name) => page.values()[name], names: () => Object.keys(page.values()), onNow: (listener) => page.params.onChange(listener), settle: page.params.settled,
    set: (name, value) => page.params.set({ [name]: value }), show() {}, hide() {}, say: (text) => said.push(text),
  }, page.history);
  await waitFor(() => viewer.store.getState().versions.length === 2, '列表读到了');
  const first = viewer.store.getState().versions.at(-1).n;

  await viewer.show(first);
  const letGo = view.net.hold('/restore'); // 核对过了，正要写的时候
  const going = viewer.restore();
  await waitFor(() => view.net.calls.some(({ route }) => route.includes('/restore')), '恢复交出去了');
  await view.agent({ shake: 7 });
  letGo();
  assert.equal(await going, false);
  assert.deepEqual([(await view.now()).gravity, (await view.now()).shake], [900, 7], '助手后来改的没被盖掉');
  assert.match(said.at(-1), /^没能回到这一版：刚才又有新的改动/);
  assert.equal(viewer.store.getState().viewing.n, first, '还停在这一版');

  await waitFor(() => viewer.store.getState().versions[0].n > 2, '列表跟上');
  assert.equal(await viewer.restore(), true, said.at(-1));
  assert.deepEqual([(await view.now()).gravity, (await view.now()).shake], [1800, 2]);
  assert.equal(viewer.store.getState().viewing, null, '回到现在');
});

test('随机：请求有快有慢、有的早不等了才到，拖动和收起随便来：最后画面上就是面板现在的样子', { timeout: 60_000 }, async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const screen = await view.connectGame(page);
  const panel = await panelOf(view, page);
  let overtaken = 0;
  for (let seed = 1; seed <= 25; seed += 1) {
    const { int } = random(seed);
    const going = new Set();
    view.net.delay = (route) => {
      if (!/live\/(values|release)$/.test(route)) return null;
      const one = sleep(int(3) === 0 ? 20 + int(40) : int(4));
      going.add(one);
      one.then(() => going.delete(one));
      return one;
    };
    let want = null;
    for (let act = 0; act < 14; act += 1) {
      if (int(3) > 0) {
        want = 700 + 50 * int(50);
        panel.set({ gravity: want });
      } else {
        want = null;
        panel.dismiss();
      }
      await sleep(int(8));
    }
    overtaken += going.size;
    await waitFor(() => going.size === 0, '都到了');
    await waitFor(() => screen.values().gravity === (want ?? FEEL.gravity), `种子 ${seed}：画面停在 ${want}`);
    await sleep(15);
    assert.equal(screen.values().gravity, want ?? FEEL.gravity, `种子 ${seed}`);
    assert.equal(page.live.state().trying, want !== null && want !== FEEL.gravity, `种子 ${seed}`);
  }
  assert.ok(overtaken > 0, '没碰上晚到的');
});
