// 「请助手做」接到三维页面上的那一侧（model-editor/src/ask.ts）：说的是谁、词灰不灰、什么时候开不了、收了以后字还在不在。
// 卡片背后、批注的草稿、有没有用（lib/three-d/useful.mjs）都是真的；画面、选着的那一列是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { labelsOf } from '../plugin/lib/three-d/parts.mjs';
import { writeShown } from '../plugin/lib/three-d/shown.mjs';
import { kindOf, useful } from '../plugin/lib/three-d/useful.mjs';
import * as view from '../plugin/lib/three-d/view.mjs';
import { editorSource } from './support/editor.mjs';

// 画界面的（.tsx）不在 Node 里跑：只拿卡片背后的那几样。
const KIT = '@openartifactsai/editor-kit/ask';
const load = editorSource({
  'runtime/src/index': 'const none = () => null; export const adoptLegacyBrowserStorage = async () => {}; export const useCapability = async () => null; export { none as isArtifactError, none as connectShell, none as installedRuntime };',
  'editor-kit/src/ask/react': ['ask', 'cover', 'shelf', 'model', 'table'].map((file) => `export * from '${KIT}/${file}';`).join(''),
});
const { createComments } = await load('editor-kit/src/collab/comments');
const { createAsk } = await load('editor-kit/src/ask/ask');
const { createModelAsk } = await load('model-editor/src/ask');
const { ASKS, MOST, createRemarks, peek } = await load('model-editor/src/remarks');

const SRC = 'a'.repeat(64);
const at = (part, more = {}) => JSON.stringify({ part, src: 'a'.repeat(16), ...more });
/** 一份零件表：十四件摆一排，零号带花纹。 */
const table = (over = false) => new Map([
  ['model', { name: '', ...(over ? { over: true } : {}) }],
  ...Array.from({ length: 14 }, (_, n) => [`parts/${n}`, { name: `件 ${n}`, up: null, looks: [{ color: '#a05030', rough: 0.5, metal: 0, ...(n === 0 ? { pic: true } : {}) }] }]),
]);

function setUp() {
  const world = { docs: table(), hand: [], no: null, said: [], asked: [], opened: 0 };
  const comments = createComments({
    notify: () => {}, parse: (anchor) => anchor, serialize: (anchor) => anchor, label: () => '一件', canComment: () => true, canSendToAgent: () => true,
    same: (a, b) => peek(a)?.part === peek(b)?.part,
    many: { most: MOST, more: () => true, takes: () => true, other: true, hand: { read: () => world.hand, write: (places) => { world.hand = places; } } },
  });
  const choose = (...anchors) => { world.hand = anchors.map((anchor, n) => ({ id: String(n), anchor })); };
  const ask = createModelAsk({
    comments, code: { ask: { kindOf, useful: (id, ...rest) => { world.asked.push(id); return useful(id, ...rest); } } },
    picked: { hand: { read: () => world.hand }, clear: () => { world.hand = []; } },
    docs: () => world.docs, nameOf: (part) => world.docs.get(part)?.name ?? null, refusal: () => world.no, calm: () => true, opening: () => { world.opened += 1; }, hint: (text) => world.said.push(text),
  });
  const full = () => ask.store.getState().full;
  const text = (anchor) => comments.store.getState().drafts.find((one) => peek(one.anchor)?.part === peek(anchor)?.part)?.text ?? '';
  return Object.assign(world, { comments, choose, ask, full, text, write: (words) => { const { anchor, others } = full(); comments.store.getState().writeDraft(anchor, words, others); } });
}
const wordsOf = ({ ask, full }) => ask.rowsOf(full()).flatMap(({ words }) => words);

test('说的是谁：没选是整个模型，一件叫它的名字，几件说头一件和件数；从哪看、哪一刻不写进去', () => {
  const world = setUp();
  world.ask.open();
  assert.deepEqual([world.full().kind, world.full().name, world.full().anchor, world.opened], ['whole', '整个模型', '', 1]);
  world.choose(at('parts/1', { point: [1, 2, 3], turn: { yaw: 1, pitch: 0 }, time: 2 }));
  world.ask.tick();
  assert.deepEqual([world.full().kind, world.full().name], ['part', '件 1']);
  assert.deepEqual(Object.keys(JSON.parse(world.full().anchor)).sort(), ['part', 'point', 'src']);
  world.choose(at('parts/1'), at('parts/2'));
  world.ask.tick();
  assert.deepEqual([world.full().kind, world.full().name, world.full().others.map((one) => peek(one).part)], ['parts', '件 1 等 2 件', ['parts/2']]);
});

test('没选时只有「颜色」一行，两颗整的都在；件数太多时词都不出，两颗整的还在', () => {
  const world = setUp();
  world.ask.open();
  const shown = () => [world.ask.rowsOf(world.full()).map(({ name }) => name), world.ask.wholeOf(world.full())];
  assert.deepEqual(shown(), [['color'], ['see', 'dials']]);
  world.docs = table(true);
  assert.deepEqual(shown(), [[], ['see', 'dials']]);
});

test('带花纹的件：「更鲜」不出，打字打出来也不算它；不带花纹的那件点得动', () => {
  const world = setUp();
  world.choose(at('parts/0'));
  world.ask.open();
  const vivid = ASKS.all.find(({ id }) => id === 'color.vivid');
  assert.deepEqual([wordsOf(world).includes(vivid), world.ask.fits(vivid, world.full())], [false, false]);
  assert.deepEqual(world.ask.read('颜色更鲜，颜色更暗。', world.full()).lit.map(({ id }) => id), ['color.darker']);
  world.choose(at('parts/1'));
  world.ask.tick();
  assert.ok(world.ask.fits(vivid, world.full()) && wordsOf(world).some(({ id }) => id === vivid.id));
});

test('一份表、一组选着的，每个词只算一次；表换了、选着的换了才重算', () => {
  const world = setUp();
  world.choose(at('parts/1'));
  world.ask.open();
  wordsOf(world);
  const once = world.asked.length;
  for (let n = 0; n < 5; n += 1) wordsOf(world);
  assert.equal(world.asked.length, once);
  assert.equal(new Set(world.asked).size, once);
  world.docs = table();
  wordsOf(world);
  assert.equal(world.asked.length, once * 2);
});

test('开不了：说得出为什么，按了没反应；开着时变成这样的收起来，写了一半的字还在', () => {
  const world = setUp();
  world.no = '正在看旧版本，回到现在再改';
  world.ask.toggle();
  assert.deepEqual([world.ask.refusal(), world.full(), world.opened], [world.no, null, 0]);
  world.no = null;
  world.choose(at('parts/1'));
  world.ask.toggle();
  world.write('写到一半');
  world.no = '只能看';
  world.ask.tick();
  assert.deepEqual([world.full(), world.text(at('parts/1')), world.said], [null, '写到一半', []]);
});

test(`选了超过 ${MOST} 件：钮写着选了几件，开着的收起来、说一声；少一件又开得了`, () => {
  const world = setUp();
  const many = Array.from({ length: MOST + 1 }, (_, n) => at(`parts/${n}`));
  world.choose(...many);
  assert.equal(world.ask.refusal(), `选了 ${MOST + 1} 件，一次最多说 ${MOST} 件`);
  world.choose(...many.slice(1));
  world.ask.open();
  assert.equal(world.full().name, `件 1 等 ${MOST} 件`);
  world.choose(...many);
  world.ask.tick();
  assert.deepEqual([world.full(), world.said], [null, [`选了 ${MOST + 1} 件，一次最多说 ${MOST} 件`]]);
});

test('开着卡片换一件：字跟着走；同一件上换个点还是一份', () => {
  const world = setUp();
  world.choose(at('parts/1'));
  world.ask.open();
  world.write('先这样');
  world.choose(at('parts/2', { point: [0, 0, 0] }));
  world.ask.tick();
  assert.deepEqual([world.text(at('parts/1')), world.text(at('parts/2'))], ['', '先这样']);
  world.choose(at('parts/2', { point: [1, 0, 0] }));
  world.ask.tick();
  assert.deepEqual([world.text(at('parts/2')), world.full().anchor], ['先这样', at2([1, 0, 0])]);
});
const at2 = (point) => JSON.stringify({ part: 'parts/2', point, src: 'a'.repeat(16) });

test('「说一句」开着时点另一件：说的换成它；没开着、说的是整个模型、不能改的时候都不换', () => {
  const world = setUp();
  const state = () => world.comments.store.getState();
  assert.equal(world.ask.turnTo(at('parts/2')), false);
  state().setDraft(at('parts/1'));
  state().writeDraft(at('parts/1'), '先这样');
  assert.equal(world.ask.turnTo(at('parts/2')), true);
  assert.deepEqual([peek(state().open.anchor).part, world.text(at('parts/2'))], ['parts/2', '先这样']);
  world.no = '只能看';
  assert.equal(world.ask.turnTo(at('parts/3')), false);
});

/* ---- 停着动画时，卡片写着会带上哪一刻 ---- */

/** 批注那一路是真的（model-editor/src/remarks.ts），动画停在 `world.time`；交出去的记在 `world.sent`。 */
async function timed(t) {
  const clips = [{ name: 'Walking', label: 'Walking', seconds: 2, tracks: 1 }], eye = { yaw: 0, pitch: 0, dist: 3, target: [0, 0, 0] };
  const docs = new Map([['model', { name: '', src: SRC, clips }], ...['甲', '乙'].map((name, n) => [`parts/${n}`, { name, up: null, looks: [] }])]);
  const world = { time: null, hand: [], sent: [] };
  const comments = {
    list: async () => [], onChange: () => () => {},
    sendToAgent: async () => ({ ok: true }),
    create: async ({ anchor, places, text, ...rest }) => { world.sent.push([anchor, ...(places ?? []).map((one) => one.anchor)]); return { id: `t${world.sent.length}`, anchor, places, status: 'open', label: '', messages: [{ id: 'm', text, at: '1', author: { kind: 'person', name: '我' } }], ...rest }; },
  };
  const remarks = createRemarks({
    scope: `card-${Math.random()}`, code: { view, parts: { labelsOf }, shown: { writeShown }, ask: { useful } },
    stage: { world: () => ({ model: docs.get('model'), part: () => undefined }), eye: { now: () => eye }, timed: () => world.time !== null, clip: () => 0, time: () => world.time },
    caps: { comments, agent: { status: async () => ({ available: true, name: '助手' }), onStatus: () => () => {} }, links: null, history: null, proposals: null, docs: () => docs }, openPanel() {}, preview() {}, goTo() {}, shown: () => ({ hidden: [], solo: [] }), shows: () => true,
    hand: { read: () => world.hand, write: (places) => { world.hand = places; } }, acts: () => [], opened() {}, closed() {}, table: () => docs, notify() {},
  });
  t.after(() => remarks.comments.stop());
  await new Promise((done) => setImmediate(done));
  const desk = createAsk({ comments: remarks.comments, table: ASKS, whole: '整个模型', now: () => null, of: () => null, select() {}, calm: () => true });
  const said = (...parts) => { const [anchor, ...others] = parts.map((part) => JSON.stringify({ part, src: SRC.slice(0, 16) })); return { anchor, others }; };
  /** 照卡片那样交：`typed` 先写进框里（有草稿），不然就是直接点「帮我看看」那样的（没有）。回来的是每一处带着的。 */
  return Object.assign(world, { remarks, said, async send({ anchor, others }, text, { send = true, typed = true } = {}) {
    const before = world.sent.length;
    if (typed) remarks.comments.store.getState().writeDraft(anchor, text, others);
    await desk.submit({ kind: 'part', name: '甲', anchor, others }, text, { send });
    assert.equal(world.sent.length, before + 1, `${text} 没交出去`);
    return world.sent.at(-1).map((one) => { const { part, clip, time } = JSON.parse(one); return [part, clip, time]; });
  } });
}
const WAYS = [{}, { typed: false }, { send: false }];

test('大号卡片写着的那一刻，就是交出去带着的；没停着动画、说的是整个模型的不写', async (t) => {
  const world = await timed(t), two = world.said('parts/0', 'parts/1');
  world.remarks.hold(two);
  assert.equal(world.remarks.momentFor(two), '');
  world.time = 0.8;
  assert.equal(world.remarks.momentFor(two), 'Walking 0.8 秒');
  assert.equal(world.remarks.momentFor({ anchor: '' }), '');
  for (const way of WAYS) assert.deepEqual(await world.send(two, '抬高', way), [['parts/0', 'Walking', 0.8], ['parts/1', 'Walking', 0.8]], JSON.stringify(way));
});

test('先「说一句」写了一半再开大号、又拖了时间条：写着的还是说那句时的那一刻，交出去、先记下都是它', async (t) => {
  for (const way of [{ typed: false }, { typed: false, send: false }]) {
    const world = await timed(t), one = world.said('parts/1'), { store } = world.remarks.comments;
    world.time = 0.8;
    const { part, src } = JSON.parse(one.anchor);
    store.getState().setDraft(JSON.stringify({ part, src, turn: { yaw: 0, pitch: 0, dist: 3, target: [0, 0, 0] }, clip: 'Walking', time: 0.8 }));
    store.getState().writeDraft(store.getState().draft, '抬高');
    store.getState().setDraft(null);
    world.time = 1.2;
    world.remarks.hold(one);
    assert.equal(world.remarks.momentFor(one), 'Walking 0.8 秒');
    assert.deepEqual(await world.send(one, '抬高', way), [['parts/1', 'Walking', 0.8]], JSON.stringify(way));
  }
});

test('大号卡片上按 × 去掉那一刻：每一处都不带，又拖了时间条也不带；换了说的、重开，又带上', async (t) => {
  const world = await timed(t), two = world.said('parts/0', 'parts/1'), one = world.said('parts/1');
  world.time = 0.8;
  world.remarks.hold(two);
  world.remarks.timeless();
  assert.equal(world.remarks.momentFor(two), '');
  world.time = 1.2;
  assert.equal(world.remarks.momentFor(two), '');
  for (const way of WAYS) assert.deepEqual(await world.send(two, '整段都是', way), [['parts/0', undefined, undefined], ['parts/1', undefined, undefined]], JSON.stringify(way));
  world.remarks.hold(one);
  assert.equal(world.remarks.momentFor(one), 'Walking 1.2 秒');
});
