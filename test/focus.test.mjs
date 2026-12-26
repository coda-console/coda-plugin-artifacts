// 焦点（plugin/lib/focus.mjs、artifact@1 的 focus 和 point、/focus 路由、事件流的 view）：
// 问到的是谁、在哪、选着什么、多久前；指着的几处什么时候没；先后随机跑，和一步一步数时间的笨办法比。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFocus, focusFor, MAX_SAY } from '../plugin/lib/focus.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { failure } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { failRead } from './support/faults.mjs';
import { readEvents, request, setup, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const lib = await loadLib();
const TEXT = '# 方案\n\n先发给一成的人，看一天。\n\n## 回滚\n\n由当天值班的人决定，不用再开会。\n\n| 步骤 | 谁 |\n| --- | --- |\n| 停新 | 值班 |\n';

/** 一个工作目录、三个会话，加一个工作目录不同的 far。`page(编号, 画面)`：开一个画面（连上事件流，能报、能断、能关）。
 * `unread`：文档以前打开过，模块重启后它的版本记录读不了（`env.undo()` 起读得了）。 */
async function start(t, { unread = false } = {}) {
  const { workspace, state } = await setup();
  const away = await setup();
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace), far: workspaceOf(away.workspace) };
  await writeFile(join(workspace, 'plan.md'), TEXT);
  let env = await startEnv({ lib, workspace, state, threads });
  let undo;
  if (unread) {
    const { id } = await env.buffer.open({ session: 's1', path: 'plan.md' });
    await env.buffer.close();
    undo = failRead(join(state, 'files', id, 'ops.jsonl'));
    t.after(undo);
    env = await startEnv({ lib, workspace, state, threads });
  }
  t.after(() => env.buffer.close().catch(() => {}));
  const doc = (await env.buffer.open({ session: 's1', path: 'plan.md' })).id;
  const page = async (id, view, session = 's1') => {
    let n = 0;
    let stream;
    const mine = {
      async connect(query = `&view=${view}`) {
        const controller = new AbortController();
        const response = await request(env.handler, 'GET', `/files/${id}/events?${query.slice(1)}`, undefined, { signal: controller.signal });
        assert.equal(response.status, 200);
        stream = readEvents(response, controller);
        return stream;
      },
      drop: async () => {
        stream.close();
        await waitFor(() => stream.ended);
      },
      say: (more = {}) => env.svc('POST', `/files/${id}/focus`, { view, n: (n += 1), session, visible: true, idle: 0, ...more }),
      get events() { return stream.events.filter((event) => event.type === 'focus'); },
    };
    await mine.connect();
    t.after(() => stream.close());
    return mine;
  };
  const lit = async (id = env.id) => (await env.svc('GET', `/files/${id}/focus`)).body.point;
  return { ...env, undo, workspace, doc, page, lit, person: (id, writes) => env.buffer.write(id, writes, { actor: 'person', session: 's1' }) };
}
const SEEING = { x: 0, y: 120, w: 820, h: 500, zoom: 0.8, ids: ['e3', 'e4'] };
const edit = (text) => [{ op: 'update', path: 'text/body', patch: { text } }];

test('问：看着哪、选着什么、多久前、是不是从这个会话开的；最近动过的在前', async (t) => {
  const env = await start(t);
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  const board = await env.page(env.id, 'v-board');
  assert.deepEqual(await env.call('focus', {}), { open: [] }, '还没报过，不知道看着哪');
  await board.say({ seeing: SEEING, selected: { ids: ['e4'] }, idle: 12_000 });
  const doc = await env.page(env.doc, 'v-doc', 's2');
  const at = TEXT.indexOf('由当天值班的人');
  await doc.say({ seeing: { from: 5, to: 9 }, selected: { text: makeAnchor(TEXT, at, at + 11) }, idle: 3000 });
  const { open } = await env.call('focus', {});
  assert.deepEqual(open, [
    { file: 'plan.md', version: 1, ago: 3, seeing: { from: 5, to: 9, heading: '回滚' }, selected: { quote: '由当天值班的人决定，不', from: 7, to: 7, where: open[0].selected.where } },
    { file: FILE, version: 1, ago: 12, here: true, seeing: SEEING, selected: { ids: ['e4'], where: open[1].selected.where } },
  ]);
  assert.match(open[0].selected.where, /第 7 行/);
  assert.match(open[1].selected.where, /^元素 e4（/);
  // 只问一份；从没打开过的答空的，出了工作目录的照旧报错。
  assert.deepEqual((await env.call('focus', { file: 'plan.md' }, 's2')).open.map(({ file, here }) => [file, here]), [['plan.md', true]]);
  assert.deepEqual(await env.call('focus', { file: 'other.md' }), { open: [] });
  assert.equal((await failure(() => env.call('focus', { file: '../plan.md' }))).code, 'outside_workspace');
  // 工作目录不同的会话什么也问不到，画面自报是它的会话也没用。
  await board.say({ session: 'far', seeing: SEEING });
  assert.deepEqual(await env.call('focus', {}, 'far'), { open: [] });
});

test('问：选中的字、格子和批注列表一样的键，长的截短；形状不对的不带', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'v1');
  const words = '人（编辑器）';
  await env.person(env.id, [{ op: 'update', path: 'elements/e4', patch: { text: `${words}${'很长的一段。'.repeat(40)}` } }]);
  const text = (await env.buffer.document(env.id, 'elements/e4')).text;
  await board.say({ seeing: SEEING, selected: { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 200) } });
  const [{ selected }] = (await env.call('focus', {})).open;
  assert.deepEqual([selected.ids, selected.part], [['e4'], 'text']);
  assert.ok(selected.quote.length <= 80 && selected.quote.startsWith(words), selected.quote);
  for (const more of [{ seeing: 'x', selected: { ids: [1, '../x'] } }, { seeing: { x: 1 }, selected: 7 }]) {
    await board.say(more);
    assert.deepEqual(Object.keys((await env.call('focus', {})).open[0]).sort(), ['ago', 'file', 'here', 'version']);
  }
  const many = Array.from({ length: 90 }, (_, i) => `n${i}`);
  await board.say({ seeing: { ...SEEING, ids: many }, selected: { ids: many } });
  const [{ seeing, selected: picked }] = (await env.call('focus', {})).open;
  assert.deepEqual([seeing.ids.length, seeing.more, picked.ids.length, picked.more], [40, 50, 40, 50]);
  // 画面只报了前一截，另说一共几个。
  await board.say({ seeing: { ...SEEING, ids: many, total: 2000 }, selected: { ids: many, total: 700 } });
  const [cut] = (await env.call('focus', {})).open;
  assert.deepEqual([cut.seeing.more, cut.selected.more], [1960, 660]);
  assert.match(cut.selected.where, /等 700 个$/);
});

test('问：报得太长时丢掉看得见的、照收选中的；选中的也收不下就说不知道，不拿更早选的来答', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'v1');
  const long = Array.from({ length: 900 }, (_, i) => `el_${String(i).padStart(17, '0')}`);
  const ask = async () => (await env.call('focus', {})).open[0];
  await board.say({ seeing: SEEING, selected: { ids: ['e3'] } });
  assert.deepEqual((await ask()).selected.ids, ['e3']);
  assert.equal((await board.say({ seeing: { ...SEEING, ids: long }, selected: { ids: ['e4'] } })).status, 200);
  assert.deepEqual([(await ask()).seeing, (await ask()).selected.ids], [undefined, ['e4']]);
  assert.equal((await board.say({ seeing: SEEING, selected: { ids: long } })).status, 200);
  assert.deepEqual([(await ask()).seeing, (await ask()).selected], [SEEING, { unknown: '选着东西，但太多，没报上来' }], '不能还是 e4');
  await board.say({ seeing: { ...SEEING, ids: long }, selected: { ids: long } });
  assert.deepEqual([(await ask()).seeing, Object.keys((await ask()).selected)], [undefined, ['unknown']]);
  await board.say({ seeing: SEEING });
  assert.equal((await ask()).selected, undefined, '取消了选中就是没选');
});

test('问：断开的标 away，两条流交叠时不算断开；人关掉的当场没；晚到的旧的一次不算；在看旧版本按那一版说', async (t) => {
  const env = await start(t);
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ seeing: { from: 1, to: 3 }, visible: false });
  const away = async () => (await env.call('focus', {})).open.map((one) => one.away ?? false);
  assert.deepEqual(await away(), [true], '页面不在眼前');
  await doc.say({ seeing: { from: 1, to: 3 } });
  assert.deepEqual(await away(), [false]);
  // 重连：新的一条先来、旧的一条后断。
  const controller = new AbortController();
  const second = readEvents(await request(env.handler, 'GET', `/files/${env.doc}/events?view=v1`, undefined, { signal: controller.signal }), controller);
  await doc.drop();
  assert.deepEqual(await away(), [false]);
  second.close();
  await waitFor(() => second.ended);
  assert.deepEqual(await away(), [true]);
  await doc.connect();
  assert.deepEqual(await away(), [false]);
  await env.person(env.doc, edit(`${TEXT}\n## 新的\n`));
  await doc.say({ version: 1, old: true, seeing: { from: 5, to: 9 }, selected: { text: makeAnchor(TEXT, TEXT.indexOf('停新'), TEXT.indexOf('停新') + 2) } });
  const [old] = (await env.call('focus', {})).open;
  assert.deepEqual([old.old, old.version, old.seeing.heading, old.selected.from], [true, 1, '回滚', 11]);
  await env.svc('POST', `/files/${env.doc}/focus`, { view: 'v1', n: 99, gone: true });
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  await doc.say({ seeing: { from: 1, to: 3 } }); // n 比 99 小：路上耽搁了的旧的一次
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  await doc.drop();
  await doc.say({ seeing: { from: 1, to: 3 } });
  assert.deepEqual(await env.call('focus', {}), { open: [] }, '流断了以后晚到的也不算');
});

test('问：断开的画面照断开那一刻的那一版说在哪一节、选中的在哪；连着的照现在的', async (t) => {
  const env = await start(t);
  const at = TEXT.indexOf('由当天');
  const seen = { version: 1, seeing: { from: 5, to: 7 }, selected: { text: makeAnchor(TEXT, at, at + 9) } };
  const ask = async () => (await env.call('focus', {})).open[0];
  const doc = await env.page(env.doc, 'v1');
  await doc.say(seen);
  await doc.drop();
  await waitFor(async () => (await ask()).away);
  assert.deepEqual([(await ask()).version, (await ask()).seeing.heading], [1, '回滚']);
  const more = TEXT.replace('## 回滚', '## 准备\n\n备份。\n\n通知。\n\n## 回滚');
  await env.person(env.doc, edit(more));
  const cut = await ask();
  assert.deepEqual([cut.version, cut.seeing.heading, cut.selected.from], [1, '回滚', 7]);
  assert.match(cut.selected.where, /第 7 行/);
  // 连回来、还没重报：行号还是那时的，仍照那一版说；报了就照现在的。
  await doc.connect();
  assert.equal((await ask()).seeing.heading, '回滚');
  await doc.say({ ...seen, version: 2, seeing: { from: 5, to: 7 } });
  assert.deepEqual([(await ask()).seeing.heading, (await ask()).selected.from], ['准备', 13]);

  // 报完以后，趁还连着改了标题：屏幕上已经是新的，报来的版本号没跟上。
  await env.person(env.doc, edit(TEXT.replace('## 回滚', '## 撤回来')));
  const live = await ask();
  assert.deepEqual([live.away ?? false, live.seeing.heading], [false, '撤回来']);
  await doc.drop();
  await waitFor(async () => (await ask()).away);
  await env.person(env.doc, edit(more));
  const later = await ask();
  assert.deepEqual([later.version, later.seeing.heading, later.selected.from], [3, '撤回来', 7]);
});

test('问：断开那一刻的那一版读不出，只留行号和原话，不拿现在的来说', async (t) => {
  const env = await start(t);
  const at = TEXT.indexOf('由当天');
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ version: 1, seeing: { from: 5, to: 7 }, selected: { text: makeAnchor(TEXT, at, at + 9) } });
  await doc.drop();
  await env.person(env.doc, edit(`# 前言\n\n${TEXT}`));
  const undo = failRead(join(env.state, 'files', env.doc, 'ops.jsonl'));
  t.after(undo);
  const [{ seeing, selected }] = (await env.call('focus', {})).open;
  assert.deepEqual([seeing, selected], [{ from: 5, to: 7 }, { quote: '由当天值班的人决定' }]);
});

test('问：断开那一刻是第几版都不知道（版本记录那时读不了），只留行号，版本说不知道', async (t) => {
  const env = await start(t, { unread: true });
  const now = async () => (await env.buffer.snapshot(env.doc)).documents.find((one) => one.path === 'text/body').data.text;
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ version: 1, seeing: { from: 5, to: 7 } });
  await doc.drop();
  await writeFile(join(env.workspace, 'plan.md'), `# 前言\n\n${TEXT}`);
  await waitFor(async () => (await now()).startsWith('# 前言'));
  env.undo();
  assert.deepEqual(focusFor(env.buffer).views(env.doc)[0].cut, { version: null });
  const [{ version, seeing }] = (await env.call('focus', {})).open;
  assert.deepEqual([version, seeing], [null, { from: 5, to: 7 }]);
});

test('问：哪份文件的登记信息一时读不出，说读不出，不说成没有画面开着', async (t) => {
  const env = await start(t);
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ seeing: { from: 1, to: 3 } });
  const undo = failRead(join(env.state, 'files', env.doc, 'meta.json'));
  t.after(undo);
  for (const input of [{}, { file: 'plan.md' }]) assert.equal((await failure(() => env.call('focus', input))).code, 'unavailable', JSON.stringify(input));
  undo();
  assert.equal((await env.call('focus', {})).open.length, 1);
});

test('旧版插件的画面不带 view：事件流照旧，指不到它；画面的编号不像样就拒绝', async (t) => {
  const env = await start(t);
  const old = await env.page(env.id, 'v0');
  await old.drop();
  const stream = await old.connect('&since=0&epoch=x');
  await waitFor(() => stream.events[0]?.type === 'reset');
  await env.person(env.id, [{ op: 'update', path: 'elements/e3', patch: { text: '改了' } }]);
  await waitFor(() => stream.events.some((event) => event.type === 'change'));
  assert.equal((await request(env.handler, 'GET', `/files/${env.id}/events?view=${'x'.repeat(65)}`)).status, 400);
  for (const body of [{ n: 1 }, { view: 'a b', n: 1 }, { view: 'v', n: 'x' }]) assert.equal((await env.svc('POST', `/files/${env.id}/focus`, body)).status, 400);
  assert.equal((await env.svc('POST', '/files/0123456789abcdef01234567/focus', { view: 'v', n: 1 })).status, 404);
  // 另起一套，只有旧画面开着。
  const fresh = await start(t);
  const only = await request(fresh.handler, 'GET', `/files/${fresh.id}/events`);
  assert.equal((await fresh.call('point', { file: FILE, at: 'e3' })).shown, false);
  await only.body.cancel();
});

test('指：没有画面开着就不亮；开着的都亮，事件只带 rev，内容去取；人收掉一份别的也收', async (t) => {
  const env = await start(t);
  assert.deepEqual(await env.call('point', { file: FILE, at: ['e3'], say: '是这个吗？' }), { file: FILE, shown: false, message: '没有画面开着这份文件，没亮。在回复里用话说清是哪一处。' });
  assert.equal(await env.lit(), null);
  const a = await env.page(env.id, 'a');
  const b = await env.page(env.id, 'b', 's2');
  await b.say({ visible: false });
  await a.say({ old: true });
  assert.deepEqual(await env.call('point', { file: FILE, at: ['e3', 'e4', 'e3'], say: '是\n这两个 **吗**？' }), { file: FILE, shown: true, views: [{ here: true, old: true }, { away: true }] });
  const point = await env.lit();
  assert.deepEqual([point.say, point.session, point.over, point.spots.map((spot) => spot.location.ids)], ['是 这两个 **吗**？', 's1', false, [['e3'], ['e4']]]);
  await waitFor(() => a.events.length === 1 && b.events.length === 1);
  assert.deepEqual(Object.keys(a.events[0]).sort(), ['epoch', 'rev', 'seq', 'type']);
  // 原样再指一次：还是那一份，不另推。
  await env.call('point', { file: FILE, at: ['e3', 'e4'], say: '是 这两个 **吗**？' });
  assert.equal((await env.lit()).id, point.id);
  await env.svc('POST', `/files/${env.id}/focus/clear`, { point: 'p-别的' });
  assert.equal((await env.lit()).id, point.id);
  await env.svc('POST', `/files/${env.id}/focus/clear`, { point: point.id });
  assert.equal(await env.lit(), null);
  await waitFor(() => a.events.length === 2 && b.events.length === 2);
});

test('指：两个会话轮流指，只亮后来的，收掉以后先前那份不回来；助手只收得掉自己指的', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  await env.call('point', { file: FILE, at: 'e3' }, 's1');
  await env.call('point', { file: FILE, at: 'e4' }, 's2');
  const point = await env.lit();
  assert.deepEqual([point.session, point.over, point.say], ['s2', true, null]);
  assert.deepEqual(await env.call('point', { file: FILE, at: [] }, 's1'), { file: FILE, cleared: false, message: '现在亮着的是别的会话指的，没动。' });
  assert.deepEqual(await env.call('point', { file: FILE, at: [] }, 's2'), { file: FILE, cleared: true });
  assert.equal(await env.lit(), null);
  assert.deepEqual(await env.call('point', { file: FILE, at: [] }, 's2'), { file: FILE, cleared: false });
});

test('指：有一处找不到就整个不亮，原来亮着的不动；太多、太长、不像样的拒绝', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  await env.page(env.doc, 'b');
  await env.call('point', { file: FILE, at: 'e3' });
  const before = await env.lit();
  const refused = async (input, code, words) => {
    const error = await failure(() => env.call('point', { file: FILE, ...input }));
    assert.deepEqual([error.code, words.test(error.message)], [code, true], `${JSON.stringify(input)} → ${error.code} ${error.message}`);
  };
  await refused({ at: ['e3', 'nope'] }, 'not_found', /nope.*一处都没亮/);
  await refused({ at: Array.from({ length: 11 }, (_, i) => `x${i}`) }, 'invalid', /最多 10 个/);
  await refused({ at: [''] }, 'invalid', /at/);
  await refused({ at: ['e3'], say: '字'.repeat(MAX_SAY + 1) }, 'invalid', /最多 40 字，现在 41 字/);
  await refused({ file: 'plan.md', at: '值班' }, 'invalid', /出现 2 次/);
  await refused({ file: 'plan.md', at: '没有这句话呀' }, 'not_found', /没有这句话/);
  assert.deepEqual(await env.lit(), before);
  await env.call('point', { file: FILE, at: ['e3'], say: '😀'.repeat(MAX_SAY) });
  assert.equal([...(await env.lit()).say].length, MAX_SAY);
});

test('指着的哪一处被改了就收掉哪一处，人改、助手改、外部改都算；没碰到的跟着挪', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  const doc = await env.page(env.doc, 'b');
  await env.call('point', { file: FILE, at: ['e3', 'e4', 'e5'] });
  await env.person(env.id, [{ op: 'update', path: 'elements/e3', patch: { x: 999 } }]);
  assert.deepEqual((await env.lit()).spots.map((spot) => spot.location.ids[0]), ['e4', 'e5']);
  const { elements } = await env.call('read', { file: FILE });
  await env.call('write', { file: FILE, writes: [{ op: 'delete', path: 'elements/e4', ifMatch: elements.find((one) => one.id === 'e4').hash }] });
  assert.deepEqual((await env.lit()).spots.map((spot) => spot.location.ids[0]), ['e5']);
  await env.person(env.id, [{ op: 'update', path: 'elements/e8', patch: { text: '别处' } }]);
  assert.equal((await env.lit()).spots.length, 1);
  await env.person(env.id, [{ op: 'delete', path: 'elements/e5' }]);
  assert.equal(await env.lit(), null);

  await env.call('point', { file: 'plan.md', at: ['先发给一成的人', '由当天值班的人决定'], say: '改这两句' });
  const [, late] = (await env.lit(env.doc)).spots;
  const longer = TEXT.replace('# 方案', '# 方案（第二稿）');
  await env.person(env.doc, edit(longer));
  const moved = await env.lit(env.doc);
  assert.equal(moved.spots.length, 2);
  assert.equal(moved.spots[1].location.text.start, late.location.text.start + 5);
  await waitFor(() => doc.events.length === 1); // 只是挪了，不另推
  await env.person(env.doc, edit(longer.replace('一成', '两成')));
  assert.deepEqual((await env.lit(env.doc)).spots.map((spot) => spot.location.text.quote), ['由当天值班的人决定']);
  await waitFor(() => doc.events.length === 2);
  await writeFile(join(env.workspace, 'plan.md'), longer.replace('一成', '两成').replace('值班的人决定', '负责人决定'));
  await env.buffer.snapshot(env.doc, { checkDisk: true });
  await waitFor(async () => (await env.lit(env.doc)) === null);
});

// ---- 时间：假的钟，一步一步走 ----

/** 假的缓冲层和钟。`step(ms)` 往前走，到点的计时器照先后跑。 */
function clocked() {
  let at = 1_000_000;
  let serial = 0;
  const waiting = new Map();
  let commit = null;
  const told = [];
  const focus = createFocus({
    buffer: { publish: (id, event) => told.push([id, event]), onCommit: (listener) => ((commit = listener), () => {}) },
    now: () => at,
    timers: { setTimeout: (run, ms) => (waiting.set((serial += 1), { at: at + ms, run }), serial), clearTimeout: (key) => waiting.delete(key) },
    limits: { away: 20_000, grace: 5000, lit: 30_000 },
  });
  const format = { anchorPaths: ({ location }) => location.ids.map((id) => `elements/${id}`) };
  return {
    focus, told, waiting,
    now: () => at,
    change: (id, ids) => commit({ id, format, changes: ids.map((one) => ({ path: `elements/${one}`, before: { v: 0 }, after: { v: 1 } })) }),
    step(ms) {
      const until = at + ms;
      for (;;) {
        const [next] = [...waiting].filter(([, one]) => one.at <= until).sort(([a, x], [b, y]) => x.at - y.at || a - b);
        if (!next) break;
        waiting.delete(next[0]);
        at = Math.max(at, next[1].at);
        next[1].run();
      }
      at = until;
    },
  };
}
const spot = (id) => ({ anchor: `#${id}`, label: id, location: { ids: [id] } });

test('亮满时限就收，页面不在眼前、看着旧版本、套着效果的时间都不算；最后一个画面断开满时限也收', () => {
  const { focus, step } = clocked();
  let n = 0;
  const say = (more) => focus.report('f', { view: 'a', n: (n += 1), visible: true, ...more });
  const leave = focus.connect('f', 'a');
  say({});
  focus.point('f', { session: 's1', say: null, spots: [spot('x')] });
  step(20_000);
  say({ visible: false });
  step(500_000);
  say({ old: true });
  step(500_000);
  say({ trying: '松紧' });
  step(500_000);
  say({});
  step(9999);
  assert.ok(focus.current('f').point);
  step(1);
  assert.equal(focus.current('f').point, null);
  focus.point('f', { session: 's1', say: null, spots: [spot('x')] });
  leave();
  step(4999);
  assert.ok(focus.current('f').point);
  const again = focus.connect('f', 'a');
  step(10_000);
  assert.ok(focus.current('f').point, '平常的重连不算断开');
  again();
  again();
  step(5000);
  assert.equal(focus.current('f').point, null);
  assert.equal(focus.list().length, 1);
  step(15_000);
  assert.deepEqual(focus.list(), []);
});

test('断线快满时来指：断开的时限从新指的那一刻重新算，原样再指一次也是', () => {
  const { focus, step } = clocked();
  focus.connect('f', 'a')();
  step(4000);
  assert.equal(focus.point('f', { session: 's1', say: null, spots: [spot('x')] }).length, 1);
  step(4999);
  assert.ok(focus.current('f').point, '说亮了，就等得到人连回来');
  step(1);
  assert.equal(focus.current('f').point, null);
  focus.connect('f', 'a')();
  focus.point('f', { session: 's1', say: null, spots: [spot('x')] });
  step(4000);
  focus.point('f', { session: 's1', say: null, spots: [spot('x')] });
  step(4999);
  assert.ok(focus.current('f').point);
  step(1);
  assert.equal(focus.current('f').point, null);
});

test('亮了快满时限时原样再指一次：从这时起再亮满一整段', () => {
  const { focus, step } = clocked();
  focus.connect('f', 'a');
  focus.report('f', { view: 'a', n: 1, visible: true });
  focus.point('f', { session: 's1', say: null, spots: [spot('x')] });
  step(29_000);
  const { id } = focus.current('f').point;
  assert.equal(focus.point('f', { session: 's1', say: null, spots: [spot('x')] }).length, 1);
  step(29_999);
  assert.equal(focus.current('f').point?.id, id);
  step(1);
  assert.equal(focus.current('f').point, null);
});

/** 笨办法：什么都照字面记着，每过一秒把规矩从头数一遍。 */
function naive() {
  const views = new Map();
  let point = null;
  let empty = 0; // 一个画面都没连着，连着几秒了
  const alive = (view) => view.streams > 0;
  return {
    connect: (key) => {
      const view = views.get(key) ?? views.set(key, { streams: 0, off: 0, visible: false, report: null }).get(key);
      view.streams += 1;
      view.off = 0;
      view.gone = false;
      empty = 0;
    },
    drop(key) {
      const view = views.get(key);
      view.streams -= 1;
      if (view.gone) view.off = 15; // 关掉的只再记 5 秒
    },
    report(key, report) {
      const view = views.get(key) ?? views.set(key, { streams: 0, off: 0 }).get(key);
      Object.assign(view, { ...report, report, idle: 0, gone: false, off: 0 });
      empty = 0;
    },
    gone: (key) => Object.assign(views.get(key) ?? {}, { gone: true, report: null, visible: false, off: 15 }),
    point(session, ids) {
      const open = [...views.values()].filter((view) => !view.gone && (alive(view) || view.off < 5));
      if (open.length > 0) {
        const same = `${session} ${ids}`;
        if (point?.same !== same) point = { session, ids: [...ids], lit: 0, same };
        point.lit = 0;
        empty = 0;
      }
      return open.length;
    },
    again: (session, ids) => point?.same === `${session} ${ids}`,
    unpoint: (session) => (point === null ? 'none' : point.session !== session ? 'other' : ((point = null), 'cleared')),
    clear: () => (point = null),
    change(ids) {
      if (!point) return;
      point.ids = point.ids.filter((id) => !ids.includes(id));
      point.same = `${point.session} ${point.ids}`;
      if (point.ids.length === 0) point = null;
    },
    second() {
      if (point && [...views.values()].some((view) => alive(view) && view.visible && !view.old && !view.trying)) point.lit += 1;
      empty = [...views.values()].some(alive) ? 0 : empty + 1;
      if (point && (point.lit >= 30 || empty >= 5)) point = null;
      for (const [key, view] of views) {
        if (view.report) view.idle += 1;
        if (alive(view)) view.off = view.gone ? 15 : 0;
        else if ((view.off += 1) >= 20) views.delete(key);
      }
    },
    state: () => ({
      point: point && { session: point.session, ids: point.ids },
      views: [...views].filter(([, view]) => view.report).map(([key, view]) => [key, !alive(view) || !view.visible, view.idle]).sort(),
    }),
  };
}

test('先后随机：两个会话轮流指、几个画面断开又回来、关掉、改动、过一会儿，每一步都和笨办法一样', () => {
  let points = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int, pick, next } = random(seed);
    const real = clocked();
    const model = naive();
    const streams = []; // { key, leave }
    const n = new Map();
    const steps = [];
    let known = null; // 上次取到的编号
    for (let i = 0; i < 60; i += 1) {
      const key = pick(['a', 'b', 'c']);
      const session = pick(['s1', 's2']);
      const kind = pick(['connect', 'connect', 'drop', 'report', 'report', 'late', 'gone', 'point', 'point', 'unpoint', 'clear', 'stale', 'change', 'wait', 'wait', 'wait']);
      steps.push(kind);
      const told = real.told.length;
      const before = JSON.stringify(model.state().point);
      if (kind === 'connect') {
        streams.push({ key, leave: real.focus.connect('f', key) });
        model.connect(key);
      } else if (kind === 'drop' && streams.length > 0) {
        const [one] = streams.splice(int(streams.length), 1);
        one.leave();
        if (next() < 0.3) one.leave();
        model.drop(one.key);
      } else if (kind === 'report') {
        const report = { visible: next() < 0.7, old: next() < 0.2, trying: next() < 0.2 ? '松紧' : null };
        n.set(key, (n.get(key) ?? 0) + 1);
        real.focus.report('f', { view: key, n: n.get(key), session, ...report });
        model.report(key, report);
      } else if (kind === 'late' && n.has(key) && real.focus.list().some((file) => file.views.length > 0)) {
        // 晚到的旧的一次：这个画面还记着时不算数。
        if (model.state().views.some(([one]) => one === key)) real.focus.report('f', { view: key, n: n.get(key), session, visible: true });
      } else if (kind === 'gone' && n.has(key) && model.state().views.some(([one]) => one === key)) {
        n.set(key, n.get(key) + 1);
        real.focus.report('f', { view: key, n: n.get(key), gone: true });
        model.gone(key);
      } else if (kind === 'point') {
        const ids = [...new Set([pick(['x', 'y', 'z']), pick(['x', 'y', 'z'])])];
        const again = model.again(session, ids);
        const was = real.focus.current('f').point?.id;
        const open = real.focus.point('f', { session, say: null, spots: ids.map(spot) });
        assert.equal(open.length, model.point(session, ids), `${seed}/${i} 开着几个`);
        if (again && open.length > 0) assert.equal(real.focus.current('f').point.id, was, `${seed}/${i} 原样再指`);
        points += open.length > 0;
      } else if (kind === 'unpoint') {
        assert.equal(real.focus.unpoint('f', session), model.unpoint(session), `${seed}/${i}`);
      } else if (kind === 'clear') {
        real.focus.clear('f', real.focus.current('f').point?.id);
        model.clear();
      } else if (kind === 'stale' && known && known !== real.focus.current('f').point?.id) {
        real.focus.clear('f', known); // 收的是早已换掉的那一份：不动
      } else if (kind === 'change') {
        const ids = [pick(['x', 'y', 'z', 'w'])];
        real.change('f', ids);
        model.change(ids);
      } else if (kind === 'wait') {
        const seconds = pick([1, 2, 4, 6, 12, 25]);
        for (let s = 0; s < seconds; s += 1) {
          real.step(1000);
          model.second();
        }
      }
      const now = real.focus.current('f').point;
      const state = model.state();
      assert.deepEqual(now && { session: now.session, ids: now.spots.map((one) => one.location.ids[0]) }, state.point, `${seed}/${i} ${steps.join(' ')}`);
      const views = (real.focus.list().find((file) => file.id === 'f')?.views ?? []).map((view) => [view.away, Math.round((real.now() - view.at) / 1000)]);
      assert.deepEqual(views.map(String).sort(), state.views.map(([, away, idle]) => String([away, idle])).sort(), `${seed}/${i} ${steps.join(' ')}`);
      if (JSON.stringify(state.point) !== before) assert.ok(real.told.length > told, `${seed}/${i} 变了要推事件`);
      if (now) known = now.id;
    }
    for (const { leave } of streams) leave();
    real.step(60_000);
    assert.deepEqual([real.focus.list(), real.focus.current('f').point, real.waiting.size], [[], null, 0], `${seed} 收干净`);
  }
  assert.ok(points > 2000, `指成了 ${points} 次`);
});

test('路由和工具用同一份', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  await env.call('point', { file: FILE, at: 'e3' });
  assert.ok(focusFor(env.buffer).current(env.id).point);
});
