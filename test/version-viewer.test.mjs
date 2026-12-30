// 看旧版本的公用控制器（vendor/…/editor-kit/src/collab/version-viewer.ts）：不带界面，直接载入源码跑。
// 宿主是假的（support/versions-world.mjs）：每个回答什么时候到由用例定；最后一条接真的模块。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { baselineEnv, seedHistory } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';
import { fakeChrome, settle, versionsWorld } from './support/versions-world.mjs';
import { viaModule } from './support/view-host.mjs';

const load = editorSource();
const { createVersionViewer, versionTime, versionTitle } = await load('editor-kit/src/collab/version-viewer');
const { connectVersionViewer, reviewOf } = await load('editor-kit/src/collab/version-chrome');
const world = (options) => versionsWorld(createVersionViewer, options);

test('列这份文件的全部；上一版、下一版一版一版走，走到最新就是现在', async () => {
  const w = world({ scope: 'session' });
  for (const by of ['agent', 'owner', 'other', 'external']) w.commit(by, { a: by });
  await w.open();
  assert.deepEqual(w.state().versions.map(({ n, who }) => [n, who]), [[5, '别处'], [4, '你（别的会话）'], [3, '你'], [2, '助手'], [1, '初始版本']]);
  assert.deepEqual([w.state().viewing, w.state().hasOlder, w.state().hasNewer, w.screen()], [null, true, false, 'now']);
  await w.did(() => w.viewer.older());
  assert.deepEqual([w.state().viewing.n, w.state().hasNewer, w.screen(), w.state().content.a], [4, true, 4, 'other']);
  await w.did(() => w.viewer.show(1));
  assert.deepEqual([w.state().viewing.n, w.state().hasOlder], [1, false]);
  await w.did(() => w.viewer.older());
  assert.equal(w.state().viewing.n, 1, '到头了，不动');
  for (const n of [2, 3, 4]) {
    await w.did(() => w.viewer.newer());
    assert.equal(w.state().viewing.n, n);
  }
  await w.did(() => w.viewer.newer());
  assert.deepEqual([w.state().viewing, w.screen(), w.state().content], [null, 'now', null]);
  await w.did(() => w.viewer.show(5));
  assert.equal(w.state().viewing, null, '看最新那一版就是看现在的');
});

test('快速连点：停在最后点的那一版，慢到的回答不盖新的', async () => {
  const w = world();
  for (let n = 0; n < 6; n += 1) w.commit('agent', { a: String(n) });
  await w.open();
  for (let n = 0; n < 4; n += 1) void w.viewer.older();
  assert.equal(w.state().viewing.n, 3, '点了就算，不等内容');
  assert.equal(w.state().loading, true);
  assert.equal(w.state().canRestore, false, '还没看到就不能恢复');
  const waiting = w.waiting('read');
  assert.equal(waiting.length, 4);
  for (const one of waiting.reverse()) one.go();
  await settle();
  assert.deepEqual([w.state().viewing.n, w.screen(), w.state().loading], [3, 3, false]);
  // 点了上一版又马上看现在的：晚到的那一版不冒出来。
  void w.viewer.older();
  w.viewer.now();
  await w.idle();
  assert.deepEqual([w.state().viewing, w.screen()], [null, 'now']);
});

test('看着旧版本时来了新版本：还在看原来那一版，下一版变得可点', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  await w.open();
  await w.did(() => w.viewer.older());
  w.commit('agent', { a: '2' });
  w.commit('external', { a: '3' });
  await w.idle();
  assert.deepEqual([w.state().viewing.n, w.screen(), w.state().hasNewer], [1, 1, true]);
  await w.did(() => w.viewer.newer());
  assert.equal(w.state().viewing.n, 2, '原来的下一版是现在，来了新的就是一版旧的');
});

test('批注那里来的、夹在一条中间的那一版也看得了；列表不知道的先再读一遍', async () => {
  const w = world();
  w.commit('owner', { a: '1' });
  w.commit('owner', { a: '2' }, { joins: true });
  w.commit('agent', { a: '3' });
  await w.open();
  assert.deepEqual(w.state().versions.map(({ n }) => n), [4, 3, 1]);
  await w.did(() => w.viewer.show(2));
  assert.deepEqual([w.state().viewing.n, w.state().viewing.who, w.state().content.a], [2, '你', '1']);
  await w.did(() => w.viewer.newer());
  assert.equal(w.state().viewing.n, 3);
  w.quiet = true;
  w.commit('agent', { a: '4' });
  await w.did(() => w.viewer.show(4));
  assert.deepEqual([w.state().viewing.n, w.state().hasNewer], [4, true], '手里的列表说 4 是最新的：再读一遍，已经不是了');
  w.commit('agent', { a: '5' });
  w.commit('agent', { a: '6' });
  void w.viewer.show(6);
  await w.did(() => w.viewer.older());
  assert.equal(w.state().viewing?.n, 5, '列表还不知道的那一版往旧的走，不是回到现在');
});

test('和现在比：换一版看还开着，现在的变了跟着变，回到现在就关', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  w.commit('agent', { b: '1' });
  await w.open();
  w.viewer.compare();
  assert.equal(w.state().comparing, false, '在看现在的，没得比');
  await w.did(() => w.viewer.older());
  assert.deepEqual([w.state().comparing, w.state().differences], [false, ['b']], '不开也知道哪里不一样');
  w.viewer.compare();
  await w.did(() => w.viewer.older());
  assert.deepEqual([w.state().comparing, w.state().differences], [true, ['a', 'b']]);
  w.type({ c: '人打的' });
  assert.deepEqual(w.state().differences, ['a', 'b', 'c']);
  w.viewer.now();
  assert.deepEqual([w.state().comparing, w.state().differences, w.listening()], [false, [], 1], '只剩听版本的那一个');
});

test('读不出来：一句人话，画面上不留别的版本，能接着翻', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  w.commit('agent', { a: '2' });
  await w.open();
  await w.did(() => w.viewer.older());
  w.lose(1);
  await w.did(() => w.viewer.older());
  assert.deepEqual([w.state().viewing.n, w.state().error, w.state().content, w.screen(), w.state().canRestore], [1, '这一版已经没有了', null, 'none', false]);
  await w.did(() => w.viewer.newer());
  assert.deepEqual([w.state().error, w.screen(), w.state().canRestore], [null, 2, true]);
});

test('回到这一版：先把没存的存完再写，成功后看现在的；已经一样就这么说', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  w.commit('agent', { a: '2' });
  await w.open();
  w.type({ b: '还没存' });
  await w.did(() => w.viewer.show(2));
  assert.equal(await w.did(() => w.viewer.restore()), true);
  assert.deepEqual(w.file(), { a: '1' });
  assert.deepEqual(w.log().slice(-2).map(({ by, files }) => [by, files]), [['owner', { a: '2', b: '还没存' }], ['owner', { a: '1' }]], '没存的那几个字先成了一版，找得回来');
  assert.deepEqual([w.state().viewing, w.screen()], [null, 'now']);
  assert.match(w.said().at(-1).title, /^已回到 .+ 那一版$/);
  assert.match(w.state().versions[0].what, /^回到 .+ 那一版$/);
  await w.did(() => w.viewer.show(2));
  await w.did(() => w.viewer.restore());
  assert.equal(w.said().at(-1).title, '文档已经和这一版一样');
});

test('回到这一版：没存完、点的那一刻别处又改了、写的那一刻才对不上，都不写，说明白，留在这一版', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  w.commit('agent', { a: '2' });
  await w.open();
  await w.did(() => w.viewer.show(2));
  w.type({ b: '存不进去' });
  w.stuck = '还有字没存上';
  const refused = async (why, before = w.log().length) => {
    assert.equal(await w.did(() => w.viewer.restore()), false);
    assert.deepEqual(w.said().at(-1), { title: '没能回到这一版', description: why });
    assert.equal(w.log().slice(before).some(({ restoredFrom }) => restoredFrom), false);
    assert.deepEqual([w.state().viewing.n, w.screen(), w.state().restoring, w.state().canRestore], [2, 2, false, true]);
  };
  await refused('还有字没存上');
  w.stuck = null;
  const moved = '刚才又有新的改动，所以没有写。再看一眼，还要恢复就再点一次。';
  w.quiet = true; // 通知还没到
  w.commit('agent', { c: '别处刚改' });
  await refused(moved);
  w.beforeRestore = () => w.commit('external', { d: '更晚的一处' });
  await refused(moved);
  w.beforeRestore = null;
  assert.equal(await w.did(() => w.viewer.restore()), true, '看到了再点就写');
  assert.deepEqual(w.file(), { a: '1' });
});

test('恢复一部分：别的不动，还在看这一版；写的时候点别的不算、换去看别的就留在那里', async () => {
  const w = world();
  w.commit('agent', { a: '1', b: '1' });
  w.commit('agent', { a: '2', b: '2' });
  await w.open();
  await w.did(() => w.viewer.show(2));
  assert.equal(await w.did(() => w.viewer.restorePart(['a'])), true);
  assert.deepEqual(w.file(), { a: '1', b: '2' });
  assert.deepEqual([w.state().viewing.n, w.state().differences, w.said().at(-1).title], [2, ['b'], '恢复了 1 处']);
  const first = w.viewer.restore();
  assert.equal(await w.viewer.restore(), false, '一次只写一件');
  void w.viewer.show(1);
  await w.idle();
  assert.equal(await first, true);
  assert.deepEqual([w.file(), w.state().viewing.n], [{ a: '1', b: '1' }, 1]);
});

test('看着时历史关了、换了文件：收掉画面，不再听，晚到的回答不认、不说话', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  w.commit('agent', { a: '2' });
  await w.open();
  await w.did(() => w.viewer.show(2));
  const writing = w.viewer.restore();
  void w.viewer.older();
  w.viewer.stop();
  const closed = { available: false, versions: [], viewing: null, hasOlder: false, hasNewer: false, content: null, loading: false, error: null, canRestore: false, restoring: false, comparing: false, differences: [] };
  assert.deepEqual(w.state(), closed);
  assert.deepEqual([w.screen(), w.listening()], ['now', 0]);
  await w.idle();
  assert.equal(await writing, false);
  assert.deepEqual([w.state(), w.screen(), w.said(), w.file()], [closed, 'now', [], { a: '2' }]);
  await w.open();
  w.viewer.start(w.history);
  await w.idle();
  assert.equal(w.listening(), 1, '再开一次，原来那个不听了');
  w.viewer.start(null);
  assert.deepEqual([w.state().available, w.listening()], [false, 0]);
});

test('接到外框：列表和底边那一条照着控制器来，每颗都点得动，拆掉就收走', async () => {
  const w = world();
  const chrome = fakeChrome();
  const off = connectVersionViewer(chrome, w.viewer);
  assert.deepEqual([chrome.bar, chrome.list, chrome.hands], [null, null, 0], '还没有东西就不交');
  w.commit('owner', { a: '1' });
  w.commit('owner', { a: '2' }, { joins: true });
  w.commit('agent', { a: '3' });
  w.commit('agent', { a: '3' });
  await w.open();
  assert.deepEqual(chrome.list.rows.map(({ id, who }) => [id, who]), [['5', '助手'], ['4', '助手'], ['3', '你'], ['1', '初始版本']]);
  assert.deepEqual([chrome.list.current, chrome.bar, 'what' in chrome.list.rows[0]], [null, null, false]);
  const { at } = w.state().versions[2];
  await w.did(() => chrome.list.view('3'));
  assert.deepEqual([w.screen(), chrome.list.current, chrome.bar.label], [3, '3', `${versionTime(at)} 你改的`]);
  await w.did(() => chrome.bar.prev());
  assert.deepEqual([w.screen(), chrome.bar.prev], [1, undefined], '没有上一版就不给');
  await w.did(() => chrome.bar.next());
  await w.did(() => chrome.bar.next());
  assert.deepEqual([w.screen(), chrome.bar.compare.on, chrome.bar.compare.disabled], [4, false, true], '和现在一样，没得比');
  await w.did(() => w.viewer.show(2));
  assert.deepEqual([w.screen(), chrome.list.current], [2, '3'], '夹在一条中间的，亮着包着它的那一行');
  assert.equal(chrome.bar.compare.disabled, false);
  chrome.bar.compare.toggle();
  assert.equal(chrome.bar.compare.on, true);
  await w.did(() => chrome.bar.restore());
  assert.deepEqual([w.file(), chrome.bar, chrome.list.current], [{ a: '1' }, null, null]);
  assert.equal(chrome.list.rows[0].what, `回到 ${versionTime(at)} 那一版`, '夹在一条中间的，说那一条的时间');
  await w.did(() => chrome.list.view('4'));
  chrome.bar.leave();
  assert.deepEqual([w.screen(), chrome.bar], ['now', null]);
  await w.did(() => chrome.list.view('4'));
  chrome.list.view('6');
  assert.deepEqual([w.screen(), w.waiting('list').length], ['now', 0], '点第一行就是看现在的，不用问宿主');

  // 点开名字那一层时重读一遍：漏掉的通知补上。
  w.quiet = true;
  w.commit('agent', { a: '漏了' });
  chrome.open('name');
  await w.idle();
  assert.equal(chrome.list.rows[0].id, '7');
  chrome.open({ tool: 'x' });
  assert.equal(w.waiting('list').length, 0, '别的层不读');

  w.lose(1);
  await w.did(() => chrome.list.view('1'));
  assert.equal(chrome.bar.note, '读不出来');
  assert.equal(chrome.bar.compare.disabled, true);
  await w.did(() => chrome.bar.restore());
  assert.deepEqual(w.said().at(-1), { title: '没能回到这一版', description: '这一版已经没有了' }, '那一颗不会灰，点了要说为什么');
  void chrome.bar.next();
  await chrome.bar.restore();
  assert.match(w.said().at(-1).description, /还在读/);
  await w.idle();

  const { hands } = chrome;
  w.type({ z: '1' });
  await w.did(() => w.viewer.refresh());
  assert.equal(chrome.hands, hands, '没变就不重交');
  off();
  assert.deepEqual([chrome.bar, chrome.list, chrome.listening()], [null, null, 0]);
  await w.did(() => w.viewer.older());
  assert.equal(chrome.bar, null, '拆掉以后不再交');
  w.viewer.stop();
});

test('接到外框：点了「回到这一版」，没写完之前那一条一直说在恢复；写成、没写成都换回来', async () => {
  const w = world();
  const chrome = fakeChrome();
  const off = connectVersionViewer(chrome, w.viewer);
  w.commit('agent', { a: '1' });
  w.commit('agent', { a: '2' });
  await w.open();
  await w.did(() => w.viewer.older());
  assert.equal(chrome.bar.restoring, false);
  // 先存没存的、再重读列表、再写：这几步里哪一步都可能很久，一步一步放行，中间都得看得出在做。
  w.type({ z: '没存' });
  w.stuck = '存不进去';
  chrome.bar.restore();
  assert.equal(chrome.bar.restoring, true, '点下去就该看得出来');
  await w.idle();
  assert.deepEqual([chrome.bar.restoring, w.said().at(-1)], [false, { title: '没能回到这一版', description: '存不进去' }]);
  w.stuck = null;
  chrome.bar.restore();
  const waited = new Set();
  while (w.state().restoring) {
    const [one] = ['save', 'restore', 'list'].flatMap((kind) => w.waiting(kind));
    assert.equal(chrome.bar.restoring, true, `等 ${one.kind} 的回答时`);
    waited.add(one.kind);
    one.go();
    await settle();
  }
  assert.deepEqual([...waited], ['save', 'list', 'restore']);
  await w.idle();
  assert.equal(chrome.bar, null, '写成了就回到现在');
  off();
});

test('接到外框：没有历史、关掉文件，两样都收走', async () => {
  const w = world();
  w.commit('agent', { a: '1' });
  const chrome = fakeChrome();
  await w.open();
  const off = connectVersionViewer(chrome, w.viewer);
  assert.equal(chrome.list.rows.length, 2, '接上时已经有的，马上交');
  await w.did(() => chrome.list.view('1'));
  w.viewer.stop();
  assert.deepEqual([chrome.bar, chrome.list], [null, null]);
  off();
});

test('列表读了两遍、早问的后到：不拿旧的盖新的', async () => {
  const w = world({ scope: null });
  w.commit('agent', { a: '1' });
  await w.open();
  await w.did(() => w.viewer.show(1));
  w.slow = true;
  w.quiet = true;
  void w.viewer.refresh();
  const [early] = w.waiting('list');
  early.go(); // 宿主答了，还在路上
  w.commit('owner', { a: '2' });
  const writing = w.viewer.restore();
  await settle();
  const late = w.waiting('list').find((one) => one !== early);
  late.go();
  late.go();
  await settle();
  assert.equal(w.state().versions[0].n, 3);
  early.go();
  await settle();
  assert.equal(w.state().versions[0].n, 3, '早问的那遍不算了');
  await w.idle();
  assert.equal(await writing, true);
});

test('恢复出来的那一版写着回到哪一版；那一版可能已经不在历史里的，不说几点', async () => {
  const viewer = createVersionViewer({ load: async () => ({}), show() {}, hide() {}, differences: () => [] });
  const at = new Date(2026, 11, 24, 9, 5).toISOString();
  const version = (n, more) => ({ n, first: at, at, author: { kind: 'person', id: 'owner', name: '我' }, files: [], ...more });
  viewer.start({ list: async () => ({ versions: [version(60, { restoredFrom: 50 }), version(55, { restoredFrom: 10 }), version(50)], notices: [], canRestore: true }), onChange: () => () => {} });
  await viewer.refresh();
  assert.deepEqual(viewer.store.getState().versions.map(({ what }) => what), [`回到 ${versionTime(at)} 那一版`, '回到以前的一版', '']);
  viewer.stop();
});

test('编辑器给第一版起了名字（图片的「原图」）：只换第一版的，后来别处换的照旧；没起名字的照旧', async () => {
  for (const [origin, words] of [['原图', ['别处', '你', '原图']], [undefined, ['别处', '你', '别处']]]) {
    const w = world({ first: 'external', origin });
    w.commit('owner', { a: '1' });
    w.commit('external', { a: '2' });
    await w.open();
    assert.deepEqual(w.state().versions.map(({ who }) => who), words);
    await w.did(() => w.viewer.show(1));
    assert.equal(w.state().viewing.who, words[2]);
  }
  assert.match(versionTitle({ n: 1, at: '2026-12-24T01:00:00.000Z', who: '原图' }), / 原图$/, '不写成「原图改的」');
});

test('话：几点、谁', () => {
  const today = new Date(2026, 11, 24, 12);
  const at = (...when) => new Date(...when).toISOString();
  assert.equal(versionTitle({ n: 2, at: at(2026, 11, 24, 9, 5), who: '你' }, today), '9:05 你改的');
  assert.equal(versionTitle({ n: 2, at: at(2026, 11, 23, 22, 31), who: '别处' }, today), '12月23日 22:31 别处改的');
  assert.equal(versionTitle({ n: 2, at: at(2025, 0, 2, 3, 4), who: '助手（别的会话）' }, today), '2025年1月2日 3:04 助手（别的会话）改的');
  assert.equal(versionTitle({ n: 7, at: '', who: '' }), '第 7 版');
});

const [from, to] = (process.env.VERSION_VIEWER_SEEDS ?? '1-1500').split('-').map(Number);
test(`随机 ${from}–${to}：看、翻、比、恢复、打字、别处同时在改，回答先后乱到`, async (t) => {
  const total = { restored: 0, parts: 0, refused: 0, viewed: 0 };
  for (let seed = from; seed <= to; seed += 1) {
    const rng = random(seed);
    const w = world({ scope: rng.pick(['session', 'all', null]) });
    const trail = [];
    const chrome = fakeChrome();
    const off = connectVersionViewer(chrome, w.viewer);
    /** 外框手里的和控制器说的一样。 */
    const matches = () => {
      const { versions, viewing, hasOlder, hasNewer, comparing } = w.state();
      assert.deepEqual(chrome.list?.rows.map(({ id }) => Number(id)) ?? [], versions.map(({ n }) => n));
      assert.deepEqual(chrome.bar && [chrome.bar.label.startsWith(versionTitle(viewing)), 'prev' in chrome.bar, 'next' in chrome.bar, chrome.bar.compare.on], viewing && [true, hasOlder, hasNewer, comparing]);
      // 列表还不知道的那一版，没有哪一行可亮。
      const row = viewing && versions.findLast(({ n }) => n >= viewing.n);
      assert.equal(chrome.list?.current ?? null, row ? String(row.n) : null);
      if (chrome.bar) assert.equal(chrome.bar.restoring, w.state().restoring, '正在写的时候那一条得看得出来');
    };
    try {
      for (let n = rng.int(5); n >= 0; n -= 1) w.commit(rng.pick(['agent', 'owner', 'other']), w.somewhere(rng));
      await w.open();
      w.slow = rng.next() < 0.5;
      for (let n = 0; n < 40; n += 1) {
        const did = await w.random(rng);
        trail.push(did);
        await settle();
        w.check();
        matches();
      }
      await w.idle();
      w.check({ quiet: true });
      matches();
      w.viewer.stop();
      assert.deepEqual([chrome.bar, chrome.list], [null, null]);
      off();
      assert.deepEqual([w.listening(), w.screen()], [0, 'now']);
    } catch (error) {
      error.message = `种子 ${seed}：${error.message}\n  ${trail.join('；')}`;
      throw new Error(error.message);
    }
    for (const key of Object.keys(total)) total[key] += w.counts[key];
  }
  t.diagnostic(`停下来核对过画面 ${total.viewed} 次，整版恢复 ${total.restored} 次、恢复一部分 ${total.parts} 次，对不上没写 ${total.refused} 次`);
  assert.ok(to - from < 100 || Object.values(total).every((n) => n > 0), '各种情形都走到了');
});

test('接真的模块：列全部、看一版、回到那一版、只恢复一处，文件跟着变', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  await seedHistory(env);
  const history = connectHistory({ id: env.id, session: 's1' });
  t.after(() => history.close());
  const said = [];
  let shown = 'now';
  const text = async (id) => (await env.buffer.snapshot(env.id)).documents.find(({ path }) => path === `elements/${id}`)?.data.text;
  const viewer = createVersionViewer({
    load: async (capability, n) => Object.fromEntries(await Promise.all(Object.keys(await capability.files(n)).map(async (path) => [path, JSON.parse(await capability.read(n, path))]))),
    show: (content, n) => { shown = n; },
    hide: () => { shown = 'now'; },
    differences: () => [],
    restorePart: async (paths, { restore }) => `恢复了 ${(await restore(paths)).changed.length} 处`,
    notify: (one) => said.push(one.title),
  });
  viewer.start(history.capability);
  await viewer.refresh();
  const { versions } = viewer.store.getState();
  assert.deepEqual(versions.map(({ n, who }) => [n, who]), [[9, '别处'], [8, '你'], [6, '助手'], [5, '助手'], [4, '你（别的会话）'], [3, '你'], [1, '别处']]);
  await viewer.show(4);
  assert.deepEqual([shown, viewer.store.getState().content['db/elements/e3'].text], [4, '人改的文件']);
  assert.equal(await text('e5'), 'agent 改的编辑器');
  assert.equal(await viewer.restorePart(['db/elements/e5']), true);
  assert.notEqual(await text('e5'), 'agent 改的编辑器');
  assert.equal(await text('e2'), '数据流（外部改）', '别处没动');
  await viewer.show(1);
  assert.equal(await viewer.restore(), true);
  assert.notEqual(await text('e3'), '人改的文件');
  assert.deepEqual([shown, said[0]], ['now', '恢复了 1 处']);
  await viewer.refresh();
  assert.match(viewer.store.getState().versions[0].what, /^回到 .+ 那一版$/);
  viewer.stop();
});

test('画面上亮不出来的那种不一样：开着「和现在比」时写在哪一版后面，换一版跟着变，关掉就没有', async () => {
  const w = versionsWorld((editor) => createVersionViewer({ ...editor, unlit: (differences) => (differences.includes('框') ? '框不一样' : null) }));
  w.commit('agent', { a: '1' });
  w.commit('agent', { 框: '裁过' });
  w.commit('agent', { a: '2' });
  await w.open();
  const label = () => (({ label: title, note }) => (note === undefined ? title : `${title}，${note}`))(reviewOf(w.viewer));
  await w.did(() => w.viewer.show(3));
  assert.match(label(), /助手改的$/, '没开着比，不说');
  w.viewer.compare();
  assert.match(label(), /助手改的$/, '这一版的框和现在一样');
  await w.did(() => w.viewer.show(2));
  assert.match(label(), /助手改的，框不一样$/);
  await w.did(() => w.viewer.show(1));
  assert.match(label(), /初始版本，框不一样$/);
  void w.viewer.show(3);
  assert.doesNotMatch(label(), /框不一样/, '换了一版、还没读到：上一版的话不留着');
  await w.idle();
  await w.did(() => w.viewer.show(1));
  w.type({ 框: '裁过' });
  assert.match(label(), /框不一样$/);
  w.type({ 框: undefined });
  assert.doesNotMatch(label(), /框不一样/, '现在的改回去了，跟着没有');
  w.type({ 框: '又裁了' });
  assert.match(label(), /框不一样$/);
  w.viewer.compare();
  assert.doesNotMatch(label(), /框不一样/);
  w.viewer.now();
  assert.equal(reviewOf(w.viewer), null);
});
