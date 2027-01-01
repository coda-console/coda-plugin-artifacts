// 三维的可调面板接在页面上（model-editor/src/tune.ts、desk.ts 的 `cover`）：真的工具交出来、真的宿主那一头试算和采纳、真的 three 画着。
// 守三条：面板的效果不进手上的账；摆放同一时刻只有一只手；采纳的一定是眼前看着的。另有换了原件就停。
import assert from 'node:assert/strict';
import test from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { REPLACED } from '../plugin/lib/three-d/acts.mjs';
import * as edit from '../plugin/lib/three-d/edit.mjs';
import * as extent from '../plugin/lib/three-d/extent.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { threeD } from '../plugin/view/host/formats/three-d.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { random } from './fixtures/three-d/make.mjs';
import { dyed, dyesOf, numbersOf, typed } from '../vendor/open-artifacts/packages/model-editor/src/numbers.ts';
import { editorSource } from './support/editor.mjs';
import { waitFor as wait } from './support/mock-coda.mjs';
import { outlinesIn } from './support/three-d-bench.mjs';
import { built, editable, scramble } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';
import { drawn, fixture, room, unlike, world } from './support/three-d-world.mjs';

const load = editorSource({
  'editor-kit/src/collab/TuneDock': 'export const connectTuneDock = () => null;', // 界面那一头不在 Node 里跑
  'editor-kit/src/collab/comments': 'export const localDrafts = () => ({});',
});
const [{ createDesk }, { createPanels }, { handed, modelFormat, modelSource, WITHHELD }] = [await load('model-editor/src/desk'), await load('editor-kit/src/dials/index'), await load('model-editor/src/tune')];

const FILE = 'a.glb', SIZE = 10;
const controls = [{ id: 'up', kind: 'slider', label: '抬高', min: 0, max: 1, step: 0.01, value: 0 }, { id: 'red', kind: 'toggle', label: '染红', value: false }];
const waitFor = (check, what) => wait(check, what, 8000);
const near = (a, b, slack = 1e-4) => Math.abs(a - b) <= slack;

/** 一页：打开一间小屋，助手交来一块面板（抬高坐面、把它染红），面板开着。 */
async function open(t, { table, compute } = {}) {
  const made = fixture(room(table && { table })), e = await env(t, { [FILE]: made.bytes });
  await e.open(FILE);
  const id = e.id(FILE), seat = made.find('椅子 1', '坐面'), bowl = made.find('碗'), asked = [], troubles = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const route = `/${String(url).replace('coda-view://service/', '').replace(/^files\//, '')}`;
    asked.push(route.split('/').at(-1));
    if (route.endsWith('/trouble')) troubles.push(JSON.parse(init.body).message);
    return e.ask(init.method ?? 'GET', route, init.body === undefined ? undefined : JSON.parse(init.body));
  };
  t.after(() => { globalThis.fetch = real; });
  const { parts: shown } = await e.call('read', { file: FILE });
  const offered = await e.call('propose', {
    file: FILE, at: shown[0].at, title: '摆一摆', controls,
    compute: compute?.({ seat, bowl }) ?? `(inputs, artifact, kit) => kit.merge(inputs.up ? kit.move('${seat}', [0, inputs.up, 0]) : [], inputs.red ? kit.paint('${seat}', 0, { color: '#CC2222' }) : [])`,
  });
  const link = createLink(), comments = connectComments({ id, session: 's1', link });
  const caps = await threeD.connect({ id, session: 's1', link, comments, history: { capability: { restore: async () => {} } }, reportAs: () => () => {}, spawn: nodeSpawn });
  const parts = caps.parts.capability, heard = [];
  const it = { covers: [], made, e, id, seat, bowl, parts, asked, troubles, heard, commits: () => asked.filter((one) => one === 'commit').length, acts: () => asked.filter((one) => one === 'act').length };
  it.page = await world(made.bytes, made);
  it.desk = createDesk({
    parts, edit, facts: () => (parts.table().get('model')?.src === it.src ? it.page.facts : null), refusal: () => null,
    wear: (...given) => it.page.wear(...given), nameOf: (part) => parts.table().get(part)?.name ?? part, say: (text) => heard.push(text), sent() {}, changed: () => it.shaded?.(),
  });
  const take = (event) => {
    comments.take(event);
    for (const one of [caps.parts, caps.proposals]) one.take(event);
  };
  take({ type: 'connection', connected: true });
  take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  const off = await e.buffer.connect(id, {}, { send: take, end() {} });
  await waitFor(() => parts.ready() && caps.proposals.capability.list().length > 0, '面板到了');
  it.src = parts.table().get('model').src;
  parts.onChange((event) => {
    if (event.said) heard.push(event.said);
    it.desk.refresh();
  });
  const source = modelSource(parts, it.desk), code = { edit, extent };
  const outlines = () => it.page.outlines();
  const { panels, shaded } = handed(createPanels(caps.proposals.capability, source, modelFormat({ code, desk: { cover: (docs) => (it.covers.push(docs), it.desk.cover(docs)) }, json: () => it.page.json, outlines, nameOf: (part) => parts.table().get(part).name }), () => {}, () => {}), it.desk);
  it.shaded = shaded;
  Object.assign(it, { panels, proposal: offered.proposal, panel: panels.open(offered.proposal, () => {}), host: caps.proposals.capability });
  t.after(() => {
    it.panel.close();
    panels.stop();
    off?.();
    for (const one of [caps.proposals, caps.parts, comments]) one.close();
  });
  Object.assign(it, {
    /** 拨到这样，等效果盖上。 */
    async dial(inputs) {
      for (const [control, value] of Object.entries(inputs)) it.panel.set(control, value);
      await it.calm();
    },
    calm: () => waitFor(() => !it.panel.state().busy && settled(it), '歇下来'),
    high: (part = seat) => Math.max(...it.page.points(it.page.part(part), true).map((p) => p.y)),
    color: (part = seat) => drawn(it.page.part(part).own[0])[0].look.color,
    picture: () => drawn(it.page.root),
    docs: () => e.documents(FILE),
    edited: async () => Object.fromEntries([...(await e.documents(FILE))].flatMap(([path, { move, rotate, scale, paint }]) => (move || rotate || scale !== undefined || paint ? [[path, JSON.parse(JSON.stringify({ move, rotate, scale, paint }))]] : []))),
    version: async () => (await e.buffer.snapshot(id)).version,
    /** 人拖：照按下那一刻的样子变。 */
    drag: (part, by) => it.desk.attempt(edit.dragged(it.desk.raw(), [part], { move: by }), it.desk.raw()),
  });
  await it.calm();
  return it;
}
/** 眼前拨着的数已经算过、画面也盖好了：连着几拍什么都不再变。 */
const last = new WeakMap();
function settled(it) {
  const now = JSON.stringify([it.panel.state().inputs, [...it.desk.shown().values()].map(({ move, paint }) => [move, paint]), it.asked.length]);
  const was = last.get(it);
  const same = was?.now === now ? was.same + 1 : 0;
  last.set(it, { now, same });
  return same >= 4;
}

test('面板试着的不进手上的账：按撤销、拖别的、换工具、看原来的，文件里从来没有它', async (t) => {
  const it = await open(t), { desk, seat, bowl } = it;
  const [was, plain, version] = [it.high(), it.color(), await it.version()];
  await it.dial({ up: 0.5, red: true });
  assert.deepEqual([near(it.high(), was + 0.5), it.color() === plain, desk.trying()], [true, false, false]);
  const bare = (table) => ['move', 'rotate', 'scale', 'paint'].filter((key) => table.get(seat)[key] !== undefined);
  assert.deepEqual([bare(desk.raw()), bare(desk.shown())], [[], ['move', 'paint']], '手上照着动的那张表里没有它，眼前的那张有');
  desk.settle();
  desk.drop();
  desk.undo();
  desk.peek(true);
  assert.deepEqual([near(it.high(), was), it.color()], [true, plain], '看原来的什么都不穿');
  desk.peek(false);
  desk.take('tool', () => {});
  desk.give('tool');
  await it.calm();
  assert.deepEqual([await it.version(), await it.edited(), it.acts()], [version, {}, 0]);
  // 拖别的一件：交的只有那一件。
  assert.equal(it.drag(bowl, [0, 0, 0.2]), null);
  desk.settle();
  await it.calm();
  assert.deepEqual(Object.keys(await it.edited()), [bowl]);
  assert.ok(near(it.high(), was + 0.5), '交完还盖着');
  // 拖的正是面板动着的那一件：从真的样子算，面板的高不混进去；面板试着的颜色也不混进去。
  desk.take('tool', () => desk.settle());
  assert.equal(it.drag(seat, [0, 0.1, 0]), null);
  desk.settle();
  desk.give('tool');
  await it.calm();
  const { [seat]: kept } = await it.edited();
  assert.ok(near(kept.move[1], 0.1) && kept.paint === undefined, JSON.stringify(kept));
  desk.undo();
  await waitFor(async () => !(seat in (await it.edited())), '撤的是人那一步');
  assert.equal(it.commits(), 0);
});

test('面板正染着、正抬着的那一件，人改它的粗糙、填它的位置：交的只有人动的那一项', async (t) => {
  const it = await open(t), { desk, seat, page, parts } = it, sent = [];
  const act = parts.act;
  parts.act = (action) => (sent.push(action.set), act(action));
  await it.dial({ up: 0.5, red: true });
  // 和页面走的是同一条：色块照眼前的画（带着面板染的），交的是人改的那一项。
  assert.equal(desk.attempt(dyed(edit, dyesOf(page.facts, desk.now(), [seat], 0).on, { rough: 0.25 })), null);
  desk.settle();
  await it.calm();
  desk.take('box', () => desk.settle());
  const seen = { low: page.lowest, center: (part) => page.center([part]), above: { [seat]: page.above(seat) } };
  const was = numbersOf(edit, desk.raw(), [seat], seen).place;
  assert.equal(desk.attempt(typed(edit, desk.raw(), [seat], { place: [null, was[1] + 0.2, null] }, seen)), null);
  desk.settle();
  desk.give('box');
  await it.calm();
  assert.deepEqual(sent.map((set) => [Object.keys(set), Object.keys(set[seat])]), [[[seat], ['paint.0.rough']], [[seat], ['move.1']]]);
  assert.ok(near(sent[1][seat]['move.1'], 0.2), `填的是高 0.2，不带面板的 0.5：${sent[1][seat]['move.1']}`);
  // 挑的正好和面板染的一个颜色：眼前看不出变，也是人改的一笔。
  assert.equal(desk.attempt(dyed(edit, dyesOf(page.facts, desk.now(), [seat], 0).on, { color: '#CC2222' })), null);
  desk.settle();
  await it.calm();
  assert.deepEqual(sent[2], { [seat]: { 'paint.0.color': '#cc2222' } });
  assert.equal(it.commits(), 0);
});

test('面板算出来放不回文件的：人看到一句，助手那头听到是哪一件、为什么；不盖、不写', async (t) => {
  const it = await open(t, { table: { scale: [1, 3, 1] }, compute: ({ bowl }) => `(inputs, artifact, kit) => (inputs.up ? kit.set('${bowl}', { rotate: [0, 0, 40] }) : [])` });
  const [still, version] = [it.picture(), await it.version()];
  await it.dial({ up: 0.5 });
  await waitFor(() => it.panel.state().problem, '说了为什么');
  assert.match(it.panel.state().problem, /模型收不下这次改动/);
  await waitFor(() => it.troubles.length > 0, '报给助手');
  assert.match(it.troubles[0], /碗（.*歪着缩/);
  assert.equal(unlike(it.picture(), still, SIZE), null);
  it.panel.adopt();
  await it.calm();
  assert.deepEqual([it.commits(), await it.version()], [0, version]);
});

test('摆放只有一只手：拿起工具，面板的摆放先收、颜色还在，按下手柄那一刻画面一动不动；放下工具画回来', async (t) => {
  const it = await open(t), { desk, seat } = it;
  const was = it.high();
  await it.dial({ up: 0.5, red: true });
  const red = it.color();
  desk.take('tool', () => {});
  assert.deepEqual([near(it.high(), was), it.color()], [true, red]);
  const still = it.picture();
  assert.equal(it.drag(seat, [0, 0, 0]), null);
  assert.equal(unlike(it.picture(), still, 0), null, '按下去还没拖');
  assert.equal(it.drag(seat, [0, 0.2, 0]), null);
  assert.ok(near(it.high(), was + 0.2), '从眼前的样子起，拖多少是多少');
  desk.drop();
  // 别人改了文件，面板跟着重算：不是人拨的，工具不放下，摆放还收着。
  await it.e.ask('POST', `/files/${it.id}/act`, { session: 's2', writeId: 'w-other', stack: 'other', src: (await it.docs()).get('model').src, do: 'put', set: { [seat]: { 'move.1': 0.1 } } });
  await waitFor(() => it.parts.edits().has(seat), '别人那一笔到了');
  await waitFor(() => near(it.covers.at(-1)?.[seat]?.move[1], 0.6), '面板照别人改过的重算了');
  assert.deepEqual([near(it.high(), was + 0.1), desk.withheld(), it.color()], [true, true, red]);
  desk.give('tool');
  assert.ok(near(it.high(), was + 0.6), '画回来');
});

test('再拨面板的摆放，先收起工具：没交的照交，再画面板的；只换颜色不收', async (t) => {
  const it = await open(t), { desk, seat } = it;
  const was = it.high();
  await it.dial({ up: 0.5 });
  const away = [];
  desk.take('tool', () => {
    away.push('收');
    desk.settle();
  });
  it.drag(seat, [0, 0, 0.1]);
  desk.settle();
  await it.calm();
  await it.dial({ red: true });
  assert.deepEqual([away, near(it.high(), was)], [[], true], '只换颜色');
  it.drag(seat, [0, 0, 0.25]);
  await it.dial({ up: 0.7 });
  await waitFor(() => near(it.high(), was + 0.7), '面板的画出来了');
  assert.deepEqual([away, desk.withheld()], [['收'], false]);
  let kept;
  await waitFor(async () => near((kept = (await it.edited())[seat]).move[2], 0.35), '没交的交了');
  assert.ok(near(kept.move[1], 0) && kept.paint === undefined, `没带上面板的：${JSON.stringify(kept)}`);
});

test('采纳的是眼前看着的：收着的时候点「采纳」只画出来，再点才写；写进去的重新打开和眼前一样', async (t) => {
  const it = await open(t), { desk, panel } = it;
  const was = it.high();
  await it.dial({ up: 0.5, red: true });
  const version = await it.version();
  for (const [hide, what] of [[() => desk.take('tool', () => desk.give('tool')), '拿着工具'], [() => desk.peek(true), '看原来的']]) {
    hide();
    assert.deepEqual([near(it.high(), was), panel.state().news], [true, WITHHELD], what);
    panel.adopt();
    await it.calm();
    assert.deepEqual([near(it.high(), was + 0.5), it.commits(), await it.version(), panel.state().news === WITHHELD], [true, 0, version, false], what);
  }
  const seen = it.picture();
  panel.adopt();
  await waitFor(async () => (await it.version()) > version, '写进去了');
  await it.calm();
  assert.equal(unlike(it.picture(), seen, SIZE), null, '写完画面没变');
  await it.e.buffer.flush(it.id);
  const again = await world(await it.e.disk(FILE));
  assert.equal(unlike(drawn(again.root), seen, SIZE), null, '文件重新打开');
  // 采纳完再撤一步：整块退回去。
  desk.undo();
  await waitFor(async () => Object.keys(await it.edited()).length === 0, '撤得掉');
});

test('手上没交的先交，采纳的是交完以后眼前的那份', async (t) => {
  const it = await open(t), { desk, seat, bowl } = it;
  await it.dial({ up: 0.5 });
  it.drag(bowl, [0.1, 0, 0]);
  const version = await it.version();
  it.panel.adopt();
  await waitFor(async () => (await it.version()) >= version + 2, '两笔都写进去了');
  const now = await it.edited();
  assert.ok(near(now[seat].move[1], 0.5) && near(now[bowl].move[0], 0.1), JSON.stringify(now));
  assert.deepEqual([it.acts(), it.commits()], [1, 1]);
  assert.equal(desk.trying(), false);
});

test('换了原件：面板停下、说那一句，效果收掉，再拨、采纳都不起作用，文件不动', async (t) => {
  const it = await open(t), { panel } = it;
  await it.dial({ up: 0.5, red: true });
  assert.equal(panel.ended(), null);
  const other = fixture(room({ table: { translation: [0, 1.2, 0] } }));
  await it.e.replace(FILE, other.bytes);
  await waitFor(() => it.parts.table().get('model').src !== it.src, '换过的到了');
  [it.page, it.src] = [await world(other.bytes, other), it.parts.table().get('model').src];
  it.desk.refresh();
  const [bare, version] = [drawn((await world(other.bytes, other)).root), await it.version()];
  assert.deepEqual([panel.ended(), unlike(it.picture(), bare, SIZE)], [REPLACED, null]);
  panel.set('up', 0.8);
  panel.adopt();
  // 别人随后交的一笔都到了，还是没有面板的那一笔。
  await it.e.ask('POST', `/files/${it.id}/act`, { session: 's2', writeId: 'w-after', stack: 'other', src: it.src, do: 'put', set: { [other.find('碗')]: { 'move.2': 0.3 } } });
  await waitFor(() => it.parts.version() > version, '别人那一笔到了');
  await it.calm();
  assert.deepEqual([it.commits(), await it.version(), Object.keys(await it.edited()), it.covers.at(-1)], [0, version + 1, [other.find('碗')], null]);
});

test('开着面板、收起来，不多出一版', async (t) => {
  const it = await open(t);
  it.drag(it.seat, [0, 0.1, 0]);
  it.desk.settle();
  await waitFor(async () => it.seat in (await it.edited()), '改过的一份');
  const version = await it.version();
  it.panel.close();
  it.panel = it.panels.open(it.proposal, () => {});
  await it.calm();
  assert.equal(await it.version(), version);
});

test('页面量的外形和模块量的一样：随便一棵树，连着骨骼的、摆多份的都算；改动穿在身上也是静止的样子', async () => {
  let tried = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const made = built(editable(seed)), page = await world(made.bytes, made), size = edit.sizeOf(made.table.get('model')) || 1;
    const raw = scramble(made.table, random(seed));
    try { page.wear(edit.nowOf(raw), edit.editsByPath(raw)); } catch { /* 这一份摆不上：照原样量 */ }
    const [mine, theirs] = [page.outlines(), await outlinesIn(made.bytes, made.table)];
    assert.equal(page.outlines(), mine, '量过就是那一份');
    assert.deepEqual(Object.keys(mine).sort(), Object.keys(theirs).sort(), `种子 ${seed}`);
    for (const on of [made.table, raw]) {
      const [a, b] = [mine, theirs].map((shapes) => extent.extentsIn(on, new Map(Object.entries(shapes)), Object.keys(theirs)));
      for (const [part, box] of b) for (let k = 0; k < 6; k += 1) {
        const [x, y] = [a.get(part)[k], box[k]];
        assert.ok(near(x, y, 2e-4 * size), `种子 ${seed} ${part} [${k}]：${x} ${y}`);
        tried += 1;
      }
    }
  }
  assert.ok(tried > 1000, String(tried));
});

test('一件切成哪几项：模块、宿主、编辑器交出去的是同一份，认的那半不算', () => {
  const data = { name: '椅子', looks: [{ color: '#a05030', rough: 0.5, metal: 0 }], move: [0.5, 0, 0] };
  assert.equal(threeDFormat.items, edit.dialItems);
  assert.match(String(threeD.connect), /items: edit\.dialItems,/);
  const mine = modelFormat({ code: { edit }, desk: {}, json: () => null, outlines: () => ({}), nameOf: () => '' });
  assert.deepEqual([mine.itemsOf, mine.putItem], [edit.dialItems.itemsOf, edit.dialItems.putItem]);
  assert.deepEqual([...edit.dialItems.itemsOf('parts/0', data).keys()], ['move.0', 'move.1', 'move.2', 'rotate', 'scale', 'paint.0.color', 'paint.0.rough', 'paint.0.metal']);
});
