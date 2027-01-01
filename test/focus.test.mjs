// 焦点（plugin/lib/focus.mjs、artifact@1 的 focus 和 point、/focus 路由、事件流的 view）：
// 问到的是谁、在哪、选着什么、多久前；指着的几处什么时候没；先后随机跑，和一步一步数时间的笨办法比。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFocus, focusFor, MAX_SAY } from '../plugin/lib/focus.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { failure } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { clocked, spot } from './support/focus-clock.mjs';
import { failRead } from './support/faults.mjs';
import { readEvents, request, setup, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const lib = await loadLib();
const TEXT = '# 方案\n\n先发给一成的人，看一天。\n\n## 回滚\n\n由当天值班的人决定，不用再开会。\n\n| 步骤 | 谁 |\n| --- | --- |\n| 停新 | 值班 |\n';

/** 一个工作目录、三个会话，加一个工作目录不同的 far。`page(编号, 画面)`：开一个画面（连上事件流，能报、能断、能关）。 */
async function start(t) {
  const { workspace, state } = await setup();
  const away = await setup();
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace), far: workspaceOf(away.workspace) };
  await writeFile(join(workspace, 'plan.md'), TEXT);
  const env = await startEnv({ lib, workspace, state, threads });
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
  return { ...env, workspace, doc, page, lit, person: (id, writes) => env.buffer.write(id, writes, { actor: 'person', session: 's1' }) };
}
const SEEING = { x: 0, y: 120, w: 820, h: 500, zoom: 0.8, ids: ['e3', 'e4'] };
const edit = (text) => [{ op: 'update', path: 'text/body', patch: { text } }];

test('问：看着哪、选着什么、多久前、是不是从这个会话开的；最近动过的在前', async (t) => {
  const env = await start(t);
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  const board = await env.page(env.id, 'v-board');
  assert.deepEqual(await env.call('focus', {}), { open: [] }, '还没报过，不知道看着哪');
  await board.say({ version: 1, seeing: SEEING, selected: { ids: ['e4'] }, idle: 12_000 });
  const doc = await env.page(env.doc, 'v-doc', 's2');
  const at = TEXT.indexOf('由当天值班的人');
  await doc.say({ version: 1, seeing: { from: 5, to: 9 }, selected: { text: makeAnchor(TEXT, at, at + 11) }, idle: 3000 });
  const { open } = await env.call('focus', {});
  assert.deepEqual(open, [
    { file: 'plan.md', version: 1, ago: 3, seeing: { from: 5, to: 9, heading: '回滚' }, selected: { places: [{ at: 'plan.md@1#text/body[27:38]「由当天值班的人决定，不」', note: '第 7 行' }] } },
    { file: FILE, version: 1, ago: 12, here: true, seeing: SEEING, selected: { places: [{ at: `${FILE}@1#elements/e4`, note: '形状「缓冲层」' }] } },
  ]);
  // 只问一份；从没打开过的答空的，出了工作目录的照旧报错。
  assert.deepEqual((await env.call('focus', { file: 'plan.md' }, 's2')).open.map(({ file, here }) => [file, here]), [['plan.md', true]]);
  assert.deepEqual(await env.call('focus', { file: 'other.md' }), { open: [] });
  assert.equal((await failure(() => env.call('focus', { file: '../plan.md' }))).code, 'outside_workspace');
  // 工作目录不同的会话什么也问不到，画面自报是它的会话也没用。
  await board.say({ session: 'far', seeing: SEEING });
  assert.deepEqual(await env.call('focus', {}, 'far'), { open: [] });
});

test('问：选中的字和批注列表一个样子，长的原话只留两头；说不准照的是第几版时只给原话；形状不对的不带', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'v1');
  const words = '人（编辑器）';
  await env.person(env.id, [{ op: 'update', path: 'elements/e4', patch: { text: `${words}${'很长的一段。'.repeat(40)}` } }]);
  const text = (await env.buffer.document(env.id, 'elements/e4')).text;
  await board.say({ seeing: SEEING, selected: { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 200) } });
  const picked = async () => (await env.call('focus', {})).open[0].selected;
  const [bare] = (await picked()).places;
  assert.ok(bare.at === undefined && bare.note.startsWith(`elements/e4/text「${words}`) && bare.note.length < 80, bare.note);
  await board.say({ version: 2, seeing: SEEING, selected: { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 200) } });
  const [{ at }] = (await picked()).places;
  assert.ok(at.startsWith(`${FILE}@2#elements/e4/text[0:200]「${words}`) && at.length < 110, at);
  for (const more of [{ seeing: 'x', selected: { ids: [1, '../x'] } }, { seeing: { x: 1 }, selected: 7 }]) {
    await board.say(more);
    assert.deepEqual(Object.keys((await env.call('focus', {})).open[0]).sort(), ['ago', 'file', 'here']);
  }
  const many = Array.from({ length: 90 }, (_, i) => `n${i}`);
  await board.say({ seeing: { ...SEEING, ids: many }, selected: { ids: many } });
  const [{ seeing, selected }] = (await env.call('focus', {})).open;
  assert.deepEqual([seeing.ids.length, seeing.more, selected.places.length, selected.total], [40, 50, 40, 90]);
  // 画面只报了前一截，另说一共几个。
  await board.say({ seeing: { ...SEEING, ids: many, total: 2000 }, selected: { ids: many, total: 700 }, version: 1 });
  const [cut] = (await env.call('focus', {})).open;
  assert.deepEqual([cut.seeing.more, cut.selected.places.length, cut.selected.total], [1960, 40, 700]);
});

test('问：报得太长时丢掉看得见的、照收选中的；选中的也收不下就说不知道，不拿更早选的来答', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'v1');
  const long = Array.from({ length: 900 }, (_, i) => `el_${String(i).padStart(17, '0')}`);
  const ask = async () => (await env.call('focus', {})).open[0];
  await board.say({ version: 1, seeing: SEEING, selected: { ids: ['e3'] } });
  assert.equal((await ask()).selected.places[0].at, `${FILE}@1#elements/e3`);
  assert.equal((await board.say({ version: 1, seeing: { ...SEEING, ids: long }, selected: { ids: ['e4'] } })).status, 200);
  assert.deepEqual([(await ask()).seeing, (await ask()).selected.places[0].at], [undefined, `${FILE}@1#elements/e4`]);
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
  assert.deepEqual([old.old, old.version, old.seeing.heading, old.selected.places[0].note], [true, 1, '回滚', '第 11 行']);
  await env.svc('POST', `/files/${env.doc}/focus`, { view: 'v1', n: 99, gone: true });
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  await doc.say({ seeing: { from: 1, to: 3 } }); // n 比 99 小：路上耽搁了的旧的一次
  assert.deepEqual(await env.call('focus', {}), { open: [] });
  await doc.drop();
  await doc.say({ seeing: { from: 1, to: 3 } });
  assert.deepEqual(await env.call('focus', {}), { open: [] }, '流断了以后晚到的也不算');
});

test('问：看着的位置只照画面说的那一版解释，连着、断开都一样；画面报了新的一版才换', async (t) => {
  const env = await start(t);
  const at = TEXT.indexOf('由当天');
  const seen = { version: 1, seeing: { from: 5, to: 7 }, selected: { text: makeAnchor(TEXT, at, at + 9) } };
  const told = async () => {
    const { away = false, version, seeing, selected } = (await env.call('focus', {})).open[0];
    return [away, version, seeing.heading, selected.places[0].note];
  };
  const doc = await env.page(env.doc, 'v1');
  await doc.say(seen);
  // 助手改了，画面还没换上：版本、标题、行号都还是第 1 版的。
  const more = TEXT.replace('## 回滚', '## 准备\n\n备份。\n\n通知。\n\n## 回滚');
  await env.person(env.doc, edit(more));
  assert.deepEqual(await told(), [false, 1, '回滚', '第 7 行']);
  // 画面还没换上就断了，断开以后文件又变了，连回来还没重报：都一样。
  await doc.drop();
  await waitFor(async () => (await told())[0]);
  assert.deepEqual(await told(), [true, 1, '回滚', '第 7 行']);
  await env.person(env.doc, edit(TEXT.replace('## 回滚', '## 撤回来')));
  assert.deepEqual(await told(), [true, 1, '回滚', '第 7 行']);
  await doc.connect();
  assert.deepEqual(await told(), [false, 1, '回滚', '第 7 行']);
  // 画面报了它手上的那一版：同样的行号，说的是另一节。
  await doc.say({ ...seen, version: 2 });
  assert.deepEqual(await told(), [false, 2, '准备', '第 13 行']);
  await doc.say({ ...seen, version: 3 });
  assert.deepEqual(await told(), [false, 3, '撤回来', '第 7 行']);
});

test('问：画面说的那一版读不出，只留行号和原话，不拿现在的来说', async (t) => {
  const env = await start(t);
  const at = TEXT.indexOf('由当天');
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ version: 1, seeing: { from: 5, to: 7 }, selected: { text: makeAnchor(TEXT, at, at + 9) } });
  await doc.drop();
  await env.person(env.doc, edit(`# 前言\n\n${TEXT}`));
  const undo = failRead(join(env.state, 'files', env.doc, 'ops.jsonl'));
  t.after(undo);
  const [{ version, seeing, selected }] = (await env.call('focus', {})).open;
  assert.deepEqual([version, seeing, selected], [1, { from: 5, to: 7 }, { places: [{ note: '「由当天值班的人决定」' }] }]);
});

test('问：画面说不准自己是第几版，只留行号、编号和原话，不写版本，不拿现在的来配', async (t) => {
  const env = await start(t);
  const at = TEXT.indexOf('由当天');
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ idle: 2000, seeing: { from: 5, to: 7 }, selected: { text: makeAnchor(TEXT, at, at + 9) } });
  const bare = [{ file: 'plan.md', ago: 2, here: true, seeing: { from: 5, to: 7 }, selected: { places: [{ note: '「由当天值班的人决定」' }] } }];
  assert.deepEqual((await env.call('focus', {})).open, bare);
  await doc.drop();
  const [{ away, ago: _, ...rest }] = (await env.call('focus', {})).open;
  assert.deepEqual([away, rest], [true, (({ ago: __, ...one }) => one)(bare[0])]);
  const board = await env.page(env.id, 'v2');
  await board.say({ seeing: SEEING, selected: { ids: ['e4'] } });
  const [{ version, selected }] = (await env.call('focus', { file: FILE })).open;
  assert.deepEqual([version, selected], [undefined, { places: [{ note: 'elements/e4' }] }]);
});

test('问：正试着面板的效果，回答里写明画面不是任何一版；说得出是第几版的不写', async (t) => {
  const env = await start(t);
  const doc = await env.page(env.doc, 'v1');
  await doc.say({ idle: 2000, trying: '长短', seeing: null, selected: null });
  assert.deepEqual((await env.call('focus', {})).open, [{ file: 'plan.md', ago: 2, here: true, trying: '长短', note: '正在试「长短」的效果，画面不是任何一版' }]);
  await doc.say({ idle: 0, seeing: { from: 1, to: 3 }, selected: null, version: 1 });
  assert.equal('note' in (await env.call('focus', {})).open[0], false);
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
  assert.deepEqual(await env.call('point', { file: FILE, at: ['e3'], say: '是这个吗？' }), { file: FILE, shown: false, places: [{ at: `${FILE}@1#elements/e3`, note: '形状「文件」' }], message: '没有画面开着这份文件，没亮。在回复里用话说清是哪一处。' });
  assert.equal(await env.lit(), null);
  const a = await env.page(env.id, 'a');
  const b = await env.page(env.id, 'b', 's2');
  await b.say({ visible: false });
  await a.say({ old: true });
  assert.deepEqual(await env.call('point', { file: FILE, at: ['e3', 'e4', 'e3'], say: '是\n这两个 **吗**？' }), { file: FILE, shown: true, places: [{ at: `${FILE}@1#elements/e3`, note: '形状「文件」' }, { at: `${FILE}@1#elements/e4`, note: '形状「缓冲层」' }], views: [{ here: true, old: true }, { away: true }] });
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
  await refused({ at: Array.from({ length: 11 }, (_, i) => `x${i}`) }, 'invalid', /最多 10 处/);
  await refused({ at: [''] }, 'invalid', /at/);
  await refused({ at: ['e3'], say: '字'.repeat(MAX_SAY + 1) }, 'invalid', /最多 40 字，现在 41 字/);
  await refused({ file: 'plan.md', at: '值班' }, 'invalid', /出现 2 次/);
  await refused({ file: 'plan.md', at: '没有这句话呀' }, 'not_found', /没有这句话/);
  assert.deepEqual(await env.lit(), before);
  await env.call('point', { file: FILE, at: ['e3'], say: '😀'.repeat(MAX_SAY) });
  assert.equal([...(await env.lit()).say].length, MAX_SAY);
});

test('指：地址、旧一版的地址、批注的第几处、短写可以混着给，一一对应；没了的标出来，亮剩下的；写错一个整批不亮', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  await env.page(env.doc, 'b');
  const read = async (file) => (await env.call('threads', { file })).threads.at(-1);
  await env.comments.create(env.doc, { anchor: '', label: '一处', location: { text: makeAnchor(TEXT, TEXT.indexOf('先发给'), TEXT.indexOf('先发给') + 8) }, text: '看看' });
  const { id, places: [{ at: old }] } = await read('plan.md');
  const { v: first } = /@(?<v>\d+)#/.exec(old).groups;
  await env.person(env.doc, edit(TEXT.replace('# 方案', '# 方案（第二稿）')));
  const said = await env.call('point', { file: 'plan.md', at: [old, `${id}:1`, '由当天值班的人决定'] });
  assert.equal(said.places.length, 3, '指着同一处的也各答一项');
  assert.equal(said.places[0].at, said.places[1].at);
  assert.match(said.places[0].at, new RegExp(`^plan\\.md@${Number(first) + 1}#text/body\\[\\d+:\\d+\\]「先发给一成的人，」$`));
  assert.equal((await env.lit(env.doc)).spots.length, 2, '指着同一处的只亮一次');
  // 交回来的原样再给，还是这几处。
  assert.deepEqual((await env.call('point', { file: 'plan.md', at: said.places.slice(1).map((one) => one.at) })).places, said.places.slice(1));

  const was = await env.lit(env.doc);
  for (const [at, code, words] of [
    [`${id}:2`, 'not_found', /只说着 1 处，没有第 2 处/], ['t-000000000000:1', 'not_found', /./], [old.replace(/@\d+/, '@99'), 'not_found', /没有第 99 版，现在是第 \d+ 版/],
    [old.replace('plan.md', 'other.md'), 'invalid', /地址说的是「other\.md」，file 给的是「plan\.md」/], ['没有这句话呀', 'not_found', /没有这句话呀/],
  ]) {
    const error = await failure(() => env.call('point', { file: 'plan.md', at: [old, at] }));
    assert.deepEqual([error.code, words.test(error.message), /一处都没亮$/.test(error.message)], [code, true, true], `${at} → ${error.code} ${error.message}`);
    assert.deepEqual(await env.lit(env.doc), was, '原来亮着的不动');
  }

  // 一处没了：标出来、当初的地址照给，别的照亮；都没了就不亮。
  await env.person(env.doc, edit(TEXT.replace('先发给一成的人，看一天。\n\n', '')));
  const left = await env.call('point', { file: 'plan.md', at: [old, `${id}:1`, '由当天值班的人决定'] });
  assert.deepEqual(left.places.map(({ at, gone = false }, n) => [n < 2 ? at === old : at !== old, gone]), [[true, true], [true, true], [true, false]]);
  assert.deepEqual([left.shown, (await env.lit(env.doc)).spots.length], [true, 1]);
  const none = await env.call('point', { file: 'plan.md', at: `${id}:1` });
  assert.deepEqual([none.shown, none.places.length, none.places[0].gone, /没了/.test(none.message)], [false, 1, true, true]);

  // 白板：元素 id、旧一版的地址、一个点混着给；别人删了的标出来。
  const { places: [{ at: e3 }] } = await env.call('point', { file: FILE, at: 'e3' });
  await env.person(env.id, [{ op: 'delete', path: 'elements/e3' }]);
  const mixed = await env.call('point', { file: FILE, at: [e3, 'e4', `${FILE}#[700,20]`] });
  assert.deepEqual(mixed.places.map(({ at, gone = false }) => [at.replace(/@\d+/, ''), gone]), [[`${FILE}#elements/e3`, true], [`${FILE}#elements/e4`, false], [`${FILE}#[700,20]`, false]]);
});

test('列批注：一条说着的太多时只列前 12 处，另说还有几处；读这一条才全给，按第几处指得到后面的', async (t) => {
  const env = await start(t);
  await env.page(env.id, 'a');
  const ids = Array.from({ length: 15 }, (_, n) => `many-${n}`);
  await env.person(env.id, ids.map((id, n) => ({ op: 'set', path: `elements/${id}`, data: { type: 'note', x: n * 300, y: 3000, w: 260, h: 220, color: 'yellow', text: `第 ${n} 张` } })));
  const { id } = await env.comments.create(env.id, { anchor: '', label: '十五样', location: { ids }, text: '都改一改' });
  const listed = (await env.call('threads', { file: FILE })).threads.find((one) => one.id === id), { thread } = await env.call('threads', { file: FILE, thread: id });
  assert.deepEqual([listed.places.length, listed.more, thread.places.length, thread.more], [12, 3, 15, undefined]);
  assert.deepEqual(thread.places.slice(0, 12).map(({ firstAt: _, ...one }) => one), listed.places);
  assert.deepEqual((await env.call('point', { file: FILE, at: `${id}:15` })).places.map((one) => one.at), [thread.places[14].at]);
});

test('问到的选着哪几处，照抄去指就是那几处；问和指都不往盘上写', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'a'), doc = await env.page(env.doc, 'b');
  await env.person(env.doc, edit(`${TEXT}又一行。\n`)); // 有了版本记录才有得比
  const { version } = await env.buffer.snapshot(env.id), at = TEXT.lastIndexOf('值班');
  await board.say({ version, selected: { ids: ['e4', 'e5'] } });
  await doc.say({ version: (await env.buffer.snapshot(env.doc)).version, selected: { text: makeAnchor(TEXT, at, at + 2) } });
  await env.comments.create(env.id, { anchor: '', label: '一处', location: { ids: ['e4'] }, text: '看看' });
  await env.call('read', { file: FILE });
  await env.mock.invoke(TEXT_KIND, 'read', { file: 'plan.md' }, 's1');
  await Promise.all([env.id, env.doc].map((id) => env.buffer.flush(id)));
  const kept = async () => Promise.all([[env.id, 'comments.json'], [env.id, 'ops.jsonl'], [env.doc, 'ops.jsonl'], [env.id, 'runtime.json'], [env.doc, 'runtime.json']].map((path) => readFile(join(env.state, 'files', ...path), 'utf8').catch(() => null)));
  const before = await kept();
  const { open } = await env.call('focus', {});
  const chosen = (name) => open.find((one) => one.file === name).selected.places;
  assert.deepEqual([chosen(FILE).length, chosen('plan.md').length], [2, 1]);
  for (const name of [FILE, 'plan.md']) {
    const { places } = await env.call('point', { file: name, at: chosen(name).map((one) => one.at) });
    assert.deepEqual(places, chosen(name));
  }
  assert.match(chosen('plan.md')[0].at, /「值班」$/, '一样的字有两处，照地址指得准是哪一处');
  assert.equal((await env.lit(env.doc)).spots[0].location.text.start, at);
  assert.deepEqual(before.map((one) => one === null), [false, false, false, false, false]);
  assert.deepEqual(await kept(), before);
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

test('只给一个会话的：别的会话看不见、收不掉；亮了多久、断开多久都只算这个会话的画面', () => {
  const { focus, step } = clocked();
  let n = 0;
  const say = (view, session, more) => focus.report('f', { view, n: (n += 1), session, visible: true, ...more });
  const leave = focus.connect('f', 'a');
  focus.connect('f', 'b');
  say('a', 's1', { visible: false });
  say('b', 's2');
  const point = () => focus.point('f', { session: 's1', only: 's1', say: null, spots: [spot('x')] });
  assert.deepEqual(point().map((view) => view.session), ['s1']);
  assert.deepEqual([focus.current('f', 's1').point.over, focus.current('f', 's2').point, focus.unpoint('f', 's2')], [false, null, 'none']);
  step(500_000); // 露着的是别的会话的画面，这一处没人看见过
  say('a', 's1');
  step(29_999);
  assert.ok(focus.current('f', 's1').point);
  step(1);
  assert.equal(focus.current('f', 's1').point, null);
  point();
  leave();
  step(3000);
  say('b', 's2'); // 别的会话的画面连着、还在报，都不算这边还开着
  step(1999);
  assert.ok(focus.current('f', 's1').point);
  step(1);
  assert.equal(focus.current('f', 's1').point, null);
  // 一份文件还是只有一处，后指的顶掉先指的；顶掉的那一处这边从没见过，不用说「本会话」。
  focus.connect('f', 'a');
  point();
  focus.point('f', { session: 's2', only: 's2', say: null, spots: [spot('y')] });
  assert.deepEqual([focus.current('f', 's1').point, focus.current('f', 's2').point.over], [null, false]);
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

test('网页：看着哪说成源码的行和哪一节，选着的和批注列表一样的键；指着的跟着元素走，改了哪一处收哪一处', async (t) => {
  const env = await start(t);
  const page = '<!doctype html>\n<body>\n<h1>周末</h1>\n<p>先报名，名额二十个，满了就不再收。</p>\n<h2>日程</h2>\n<p>周六<b>上午</b>到营地，自己带水和帐篷。</p>\n</body>\n';
  await writeFile(join(env.workspace, 'a.html'), page);
  const { id } = await env.buffer.open({ session: 's1', path: 'a.html' });
  const view = await env.page(id, 'v-page');
  const { location } = htmlFormat.readPlace([{ short: '周六' }], new Map([['text/body', { text: page }]]));
  await view.say({ version: 1, seeing: { from: 5, to: 6 }, selected: location });
  const [one] = (await env.call('focus', {})).open;
  assert.deepEqual(one.seeing, { from: 5, to: 6, heading: '日程' });
  assert.match(one.selected.places[0].at, /^a\.html@1#dom\/n\d+\[3:5\]「周六」$/);
  assert.match(one.selected.places[0].note, /^第 6 行/);
  await view.say({ version: 1, selected: { whole: true, view: { at: [0.5, 0.5], of: [700, 900], wide: 700, empty: true } } });
  assert.equal((await env.call('focus', {})).open[0].selected.places[0].note, '点的是里面空着的一处，从左 50%、从上 50%');
  // 画面明说选着整份的照说；认不出的不说。
  for (const selected of [{ whole: true }, { whole: true, view: 3 }]) {
    await view.say({ version: 1, selected });
    assert.deepEqual((await env.call('focus', {})).open[0].selected, { places: [{ at: 'a.html@1' }] }, JSON.stringify(selected));
  }
  for (const selected of [{ element: { tag: 'p' } }, { text: 1 }]) {
    await view.say({ version: 1, selected });
    assert.equal((await env.call('focus', {})).open[0].selected, undefined, JSON.stringify(selected));
  }
  for (const [now, why] of [[{ old: true }, '人在看旧版本'], [{ trying: '圆角' }, '正套着「圆角」的效果'], [{ blank: '网页没在跑' }, '网页没在跑']]) {
    await view.say(now);
    const { shown, views, message } = await env.call('point', { file: 'a.html', at: '先报名' });
    assert.deepEqual([shown, views], [false, [{ here: true, ...now }]]);
    assert.ok(message.startsWith(`没亮：${why}，`), message);
  }
  assert.ok(await env.lit(id), '还记着，画得出来了就亮');
  await view.say({});
  const lit = await env.call('point', { file: 'a.html', at: ['先报名', '自己带水'] });
  assert.equal(lit.shown, true);
  assert.match(lit.message, /^没打开的页签、折着的、被脚本拿掉的圈不出来/, '网页亮了也提醒一句');
  await env.person(id, edit(page.replace('<h1>', '<p>先看这里</p>\n<h1>')));
  assert.equal((await env.lit(id)).spots.length, 2, '没碰到的跟着挪');
  await env.person(id, edit(page.replace('先报名', '先交钱')));
  assert.deepEqual((await env.lit(id)).spots.map((spot) => spot.label), ['「自己带水」']);
});

// ---- 开着、没在眼前的 ----

/** 一页：眼前是 `front`，名单里还有 `beside`。`turn(file)`：换到名单里另一份；`fetch()`：取到了指着的那一处，露着就画出来、随这一次报说一声；`dots()`：该亮点的几份。 */
function paged(real, key, session, list, front) {
  let n = 0;
  let turns = 0;
  let leave = null;
  let visible = true;
  let got = null; // 取到了的那一处
  const saw = () => (got !== null && visible ? { saw: got } : {});
  const one = {
    front: null, list: [...list],
    left: [], // 走的那几次：{ list, until }
    say(more = {}) {
      visible = more.visible ?? true;
      real.focus.report(one.front, { view: `${key}${turns}`, n: (n += 1), session, visible, beside: one.list.filter((id) => id !== one.front), ...saw(), ...more });
    },
    fetch() {
      got = real.focus.current(one.front, session, `${key}${turns}`).point?.id ?? null;
      one.say({ visible });
      return got;
    },
    turn(file, more) {
      if (turns > 0) one.left.push({ list: [...one.list], until: real.now() + 3000 });
      if (one.front !== null) {
        real.focus.report(one.front, { view: `${key}${turns}`, n: (n += 1), gone: true, beside: one.list, ...saw() });
        leave();
      } else if (turns > 0) real.focus.home({ view: `${key}-h`, session, files: one.list, gone: true });
      turns += 1;
      got = null;
      one.front = file;
      if (file === null) return one.dots();
      if (!one.list.includes(file)) one.list.push(file);
      leave = real.focus.connect(file, `${key}${turns}`);
      one.say(more);
      return one.dots();
    },
    drop: () => leave(),
    dots: () => (one.front === null ? real.focus.home({ view: `${key}-h`, session, files: one.list }) : real.focus.current(one.front, session, `${key}${turns}`)).beside,
  };
  one.turn(front);
  return one;
}
const lone = (id) => [spot(id)];

test('指着开着、没在眼前的：存着，名单里有它的画面亮点；换过去看到了就灭，再换走不重新亮', () => {
  const real = clocked();
  const a = paged(real, 'a', 's1', ['f', 'g', 'h'], 'f');
  assert.deepEqual([real.focus.point('g', { session: 's1', say: '看这里', spots: lone('x') }), real.focus.held('g'), real.focus.held('nope')], [[], true, false]);
  assert.deepEqual(real.told.map(([id]) => id).filter((id) => id === 'f').length, 1, '眼前那份的事件流里说一声');
  assert.deepEqual(a.dots(), ['g']);
  real.focus.point('g', { session: 's1', say: null, spots: lone('y') }); // 按文件各留最后一处
  real.focus.point('h', { session: 's1', say: null, spots: lone('z') });
  assert.deepEqual([a.dots(), real.focus.current('g').point.spots[0].anchor], [['g', 'h'], '#y']);
  real.step(600_000); // 一直没点过去：页面开着就留着
  assert.deepEqual(a.dots(), ['g', 'h']);
  assert.deepEqual(a.turn('g'), ['h']);
  assert.ok(a.fetch(), '到了还亮着');
  assert.deepEqual(a.turn('f'), ['h'], '看过了，不再亮');
  real.step(5000);
  assert.equal(real.focus.current('g').point, null, '看过的照现在的规矩收');
  assert.deepEqual(a.dots(), ['h']);
  assert.deepEqual(real.focus.opened('s1').map(({ id, front }) => [id, front === true]), [['f', true], ['g', false], ['h', false]]);
  assert.deepEqual(real.focus.opened('s2'), []);
});

test('在眼前亮满时限收掉：一直没画出来、没看过的，名单里有它的别的页也来取一次把点灭了；看过的点早灭了，不用说', () => {
  for (const seen of [false, true]) {
    const real = clocked();
    const a = paged(real, 'a', 's1', ['f', 'g'], 'f');
    const b = paged(real, 'b', 's1', ['g'], 'g');
    real.focus.point('g', { session: 's1', say: null, spots: lone('x') });
    if (seen) b.fetch();
    assert.deepEqual(a.dots(), seen ? [] : ['g']);
    real.told.length = 0;
    real.step(29_999);
    assert.deepEqual([real.told, real.focus.current('g').point === null], [[], false]);
    real.step(1);
    assert.deepEqual([real.told.map(([id]) => id), real.focus.current('g').point, a.dots()], [seen ? ['g'] : ['g', 'f'], null, []]);
  }
});

for (const order of ['先指后换走', '先换走后指']) {
  for (const [visible, got] of [[true, true], [true, false], [false, true]]) {
    test(`${order}，那一刻页面${visible ? '露着' : '没露着'}，那一处${got ? '取到了' : '还没取到'}：没看到过的才亮点`, () => {
      const real = clocked();
      const a = paged(real, 'a', 's1', ['f', 'g'], 'f');
      a.turn('g', { visible });
      const point = () => real.focus.point('g', { session: 's1', say: null, spots: lone('x') });
      if (order === '先指后换走') assert.equal(point().length, 1);
      if (got) a.fetch();
      a.turn('f');
      if (order === '先换走后指') assert.equal(point().length, 0);
      const seen = order === '先指后换走' && visible && got;
      assert.deepEqual(a.dots(), seen ? [] : ['g']);
      real.step(5000);
      assert.equal(real.focus.current('g').point === null, seen);
    });
  }
}

test('页面都走了、从名单里去掉了，过一会儿收；人收掉、内容改了当场灭；只给一个会话的别的会话不亮', () => {
  const real = clocked();
  const a = paged(real, 'a', 's1', ['f', 'g'], 'f');
  const b = paged(real, 'b', 's2', ['h', 'g'], 'h');
  const point = (more) => real.focus.point('g', { session: 's1', say: null, spots: lone('x'), ...more });
  /** 做这一下，哪几份的画面听到要来取。 */
  const heard = (run) => {
    real.told.length = 0;
    run();
    return [...new Set(real.told.map(([id]) => id))].toSorted();
  };
  assert.deepEqual(heard(() => point()), ['f', 'g', 'h']);
  assert.deepEqual([a.dots(), b.dots()], [['g'], ['g']]);
  assert.deepEqual(heard(() => real.change('g', ['x'])), ['f', 'g', 'h']);
  assert.deepEqual([a.dots(), b.dots(), real.focus.current('g').point], [[], [], null]);
  point();
  assert.deepEqual(heard(() => {
    const leave = real.focus.connect('g', 'c1');
    real.focus.report('g', { view: 'c1', n: 1, session: 's3', visible: true, saw: real.focus.current('g', 's3', 'c1').point.id });
    real.focus.report('g', { view: 'c1', n: 2, gone: true });
    leave();
  }).filter((id) => id !== 'g'), ['f', 'h'], '别的页看到了，也来取一次把点灭了');
  assert.deepEqual([a.dots(), b.dots()], [[], []]);
  real.focus.clear('g', real.focus.current('g').point.id);
  point();
  real.focus.clear('g', real.focus.current('g').point.id);
  assert.deepEqual([a.dots(), b.dots()], [[], []]);
  point({ only: 's1' });
  assert.deepEqual([a.dots(), b.dots(), real.focus.held('g', 's3')], [['g'], [], false]);
  a.list = ['f'];
  a.say();
  real.step(4999);
  assert.ok(real.focus.current('g', 's1').point);
  real.step(1);
  assert.equal(real.focus.current('g', 's1').point, null, '名单里有它的只剩别的会话的');
  a.list = ['f', 'g'];
  a.say();
  point({ only: 's1' });
  a.drop();
  real.step(3000);
  real.focus.connect('f', 'a1');
  assert.ok(real.focus.current('g', 's1').point, '平常的重连不算走了');
  real.step(100_000);
  assert.ok(real.focus.current('g', 's1').point);
});

test('停在首页的隔几秒来问一次，也算开着；不来问了、说走了就不算', () => {
  const real = clocked();
  const a = paged(real, 'a', 's1', ['f', 'g'], null);
  a.dots();
  real.focus.point('g', { session: 's1', say: null, spots: lone('x') });
  for (let n = 0; n < 5; n += 1) {
    real.step(4000);
    assert.deepEqual(a.dots(), ['g']);
  }
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'f' }, { id: 'g' }]);
  real.step(5000); // 不来问了
  assert.deepEqual([real.focus.held('g'), real.focus.opened('s1')], [false, []]);
  real.step(5000);
  assert.equal(real.focus.current('g').point, null);
  a.dots();
  a.turn('f');
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'f', front: true }, { id: 'g' }]);
  real.step(3000);
  assert.equal(real.waiting.size, 0);
});

test('先后随机：两个会话几页各自换、回首页、藏起来、断开、去掉，助手到处指：亮点和笨办法一样', () => {
  let dots = 0;
  const met = { seen: 0, unseen: 0 }; // 看过的几处；露着、没取到就换走的几次
  for (let seed = 1; seed <= 300; seed += 1) {
    const { pick, next } = random(seed);
    const real = clocked();
    const FILES = ['f', 'g', 'h', 'k'];
    const pages = [['a', 's1'], ['b', 's1'], ['c', 's2']].map(([key, session]) => ({ session, visible: true, got: null, page: paged(real, key, session, [pick(FILES), pick(FILES)].filter((one, n, all) => all.indexOf(one) === n), null) }));
    for (const { page } of pages) page.turn(page.list[0]);
    const points = new Map(); // 文件 → { only, seen, empty }
    /** 笨办法：在眼前露着、那一处也取到了才是看过；名单里有它（没看过时）或眼前是它的画面都没有，满五秒收。 */
    const held = (id, point) => pages.some(({ session, page }) => (!point.only || session === point.only) && (page.front === id || (!point.seen && page.list.includes(id))));
    const settle = () => {
      for (const [id, point] of points) {
        if (!point.seen && pages.some((one) => one.page.front === id && one.visible && one.got === point.id)) { point.seen = true; met.seen += 1; }
        if (held(id, point)) point.empty = 0;
      }
    };
    for (let i = 0; i < 40; i += 1) {
      const one = pick(pages);
      const file = pick(FILES);
      const kind = pick(['turn', 'turn', 'turn', 'home', 'hide', 'point', 'point', 'point', 'fetch', 'fetch', 'fetch', 'off', 'wait']);
      const waiting = points.get(one.page.front);
      if (['turn', 'home'].includes(kind) && one.visible && waiting && !waiting.seen && kind + one.page.front !== `turn${file}`) met.unseen += 1;
      if (kind === 'turn' && one.page.front !== file) {
        one.page.turn(file, { visible: one.visible });
        one.got = null;
      } else if (kind === 'home' && one.page.front !== null) {
        one.page.turn(null);
        one.got = null;
      } else if (kind === 'fetch' && one.page.front !== null) one.got = one.page.fetch();
      else if (kind === 'hide' && one.page.front !== null) {
        one.visible = !one.visible;
        one.page.say({ visible: one.visible });
      } else if (kind === 'off' && one.page.list.length > 1 && one.page.front !== file) {
        one.page.list = one.page.list.filter((id) => id !== file);
        if (one.page.front === null) one.page.dots();
        else one.page.say({ visible: one.visible });
      } else if (kind === 'point') {
        const only = next() < 0.3 ? 's1' : undefined;
        real.focus.point(file, { session: 's1', only, say: String(i), spots: lone('x') });
        if (pages.some(({ session, page }) => (!only || session === only) && (page.list.includes(file) || page.left.some((was) => real.now() < was.until && was.list.includes(file))))) points.set(file, { id: real.focus.current(file, 's1').point.id, only, seen: false, empty: 0 });
      } else if (kind === 'wait') {
        for (let s = 0; s < pick([1, 3, 7]); s += 1) {
          real.step(1000);
          for (const { page } of pages) if (page.front === null) page.dots();
          for (const [id, point] of points) point.empty = held(id, point) ? 0 : point.empty + 1;
        }
      }
      settle();
      // 收没收只在说得准的时候比：刚好卡在五秒前后的，断开的先后差着不到一秒。
      for (const [id, point] of [...points]) if (real.focus.current(id, 's1').point === null) {
        assert.ok(point.empty >= 4, `${seed}/${i} ${kind} ${id} 收早了`);
        points.delete(id);
      } else assert.ok(point.empty <= 6, `${seed}/${i} ${kind} ${id} 没收`);
      for (const { session, page } of pages) {
        const want = page.list.filter((id) => id !== page.front && points.has(id) && !points.get(id).seen && (!points.get(id).only || session === points.get(id).only));
        assert.deepEqual(page.dots().toSorted(), want.toSorted(), `${seed}/${i} ${kind}`);
        dots += want.length;
      }
    }
    real.step(60_000);
  }
  assert.ok(dots > 3000, `亮过 ${dots} 次`);
  assert.ok(met.seen > 300 && met.unseen > 300, JSON.stringify(met));
});

test('给助手的回答：开着、没在眼前的说亮了个点；都没开着的说人开过哪几份', async (t) => {
  const env = await start(t);
  const board = await env.page(env.id, 'v-1');
  await board.say({ beside: [env.doc] });
  const { rev, beside } = (await env.svc('GET', `/files/${env.id}/focus?session=s1&view=v-1`)).body;
  assert.deepEqual([Number.isInteger(rev), beside], [true, []]);
  const answer = await env.call('point', { file: 'plan.md', at: '先发给一成的人' });
  assert.deepEqual(answer, { file: 'plan.md', shown: false, places: [{ at: 'plan.md@1#text/body[6:13]「先发给一成的人」', note: '第 3 行' }], message: '人开过它，这会儿没在眼前，已经给它亮了个点：点过去就到你指的那一处。' });
  await waitFor(() => board.events.length === 1);
  assert.deepEqual((await env.svc('GET', `/files/${env.id}/focus?session=s1&view=v-1`)).body.beside, [env.doc]);
  assert.match((await env.call('point', { file: 'plan.md', at: '先发给一成的人', work: true })).message, /^人开过它，这会儿没在眼前。框记着了/);
  await writeFile(join(env.workspace, 'other.md'), '# 别的\n\n没开着。\n');
  assert.deepEqual(await env.call('point', { file: 'other.md', at: '没开着' }), {
    file: 'other.md', shown: false, places: [{ at: 'other.md@1#text/body[6:9]「没开着」', note: '第 3 行' }], message: `没有画面开着这份文件，没亮。人开过「${FILE}」（在眼前）、「plan.md」。在回复里用话说清是哪一处，给这份文件的链接。`,
  });
  assert.equal((await env.call('point', { file: 'other.md', at: '没开着' }, 's3')).message, '没有画面开着这份文件，没亮。在回复里用话说清是哪一处。');
  const undo = failRead(join(env.state, 'files', env.doc, 'meta.json'));
  t.after(undo);
  assert.match((await env.call('point', { file: 'other.md', at: '没开着' })).message, /人开过「[^」]+」（在眼前）、名字一时读不出的一份。/, '读不出名字的也算开着');
  undo();
  // 停在首页的走 /home。
  assert.deepEqual((await env.svc('POST', '/home', { view: 'h-1', session: 's1', files: [env.doc] })).body, { beside: [env.doc] });
  await env.svc('POST', '/home', { view: 'h-1', gone: true });
});

test('刚换走、新画面还没报名单的那一会儿来指：认它开着，记下，新画面一报就亮；真走了的过一会儿收', () => {
  for (const from of ['f', null]) {
    const real = clocked();
    const point = (id) => real.focus.point(id, { session: 's1', say: null, spots: lone('x') });
    if (from) {
      const leave = real.focus.connect('f', 'a1');
      real.focus.report('f', { view: 'a1', n: 1, session: 's1', visible: true, beside: ['g', 'h'] });
      real.focus.report('f', { view: 'a1', n: 2, gone: true, beside: ['f', 'g', 'h'] });
      leave();
    } else {
      real.focus.home({ view: 'h1', session: 's1', files: ['f', 'g', 'h'] });
      real.focus.home({ view: 'h1', session: 's1', files: ['f', 'g', 'h'], gone: true });
    }
    real.focus.connect('g', 'a2'); // 连上了，还没报
    real.step(800);
    assert.deepEqual([real.focus.held('f'), real.focus.held('h'), point('f'), point('h')], [true, true, [], []]);
    real.focus.report('g', { view: 'a2', n: 1, session: 's1', visible: true, beside: ['f', 'h'] });
    assert.deepEqual(real.focus.current('g', 's1', 'a2').beside, ['f', 'h']);
    real.focus.report('g', { view: 'a2', n: 2, session: 's1', visible: true, beside: ['h'] });
    real.step(3000);
    assert.equal(real.focus.held('f'), false);
    real.step(3000);
    assert.deepEqual([real.focus.current('f').point, real.focus.current('h').point !== null], [null, true]);
    // 开了就走，来不及报自己露着：走的时候说画出来过，也算看过；说的是别的一处不算。
    for (const [view, saw, dots] of [['a3', 'p-别的', ['h']], ['a4', real.focus.current('h').point.id, []]]) {
      const leave = real.focus.connect('h', view);
      real.focus.report('h', { view, n: 1, gone: true, saw });
      leave();
      assert.deepEqual(real.focus.current('g', 's1', 'a2').beside, dots);
    }
  }
});

test('看过、换走以后，又原样指了同一处：说亮了就真的亮；还在眼前的不重来一遍', () => {
  const spots = [{ anchor: 'x', label: '第一段', location: {} }];
  const focus = createFocus({ buffer: { publish() {}, onCommit: () => () => {} }, now: () => 1e6, timers: { setTimeout: () => ({}), clearTimeout() {} } });
  const show = (id, view, beside, more) => focus.report(id, { view, n: 1, session: 's', visible: true, idle: 0, beside, ...more });
  const point = () => focus.point('A', { session: 's', say: '看这里', spots });
  const leave = focus.connect('A', 'va');
  show('A', 'va', ['B']);
  point();
  const id = focus.current('A', 's', 'va').point.id;
  assert.equal(point().length, 1);
  assert.equal(focus.current('A', 's', 'va').point.id, id, '还是那一处');
  focus.report('A', { view: 'va', n: 2, session: 's', visible: true, beside: ['B'], saw: id });
  focus.report('A', { view: 'va', n: 3, gone: true, beside: ['A', 'B'] });
  leave();
  focus.connect('B', 'vb');
  show('B', 'vb', ['A']);
  assert.deepEqual(focus.current('B', 's', 'vb').beside, [], '看过的');
  assert.deepEqual([point(), focus.held('A')], [[], true]);
  assert.deepEqual(focus.current('B', 's', 'vb').beside, ['A']);
});
