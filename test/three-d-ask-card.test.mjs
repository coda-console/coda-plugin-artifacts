// 「请助手做」接到三维页面上的那一侧（model-editor/src/ask.ts）：说的是谁、词灰不灰、什么时候开不了、收了以后字还在不在。
// 卡片背后、批注的草稿、有没有用（lib/three-d/useful.mjs）都是真的；画面、选着的那一列是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { kindOf, useful } from '../plugin/lib/three-d/useful.mjs';
import { editorSource } from './support/editor.mjs';

// 画界面的（.tsx）不在 Node 里跑：只拿卡片背后的那几样。
const KIT = '@openartifactsai/editor-kit/ask';
const load = editorSource({
  'runtime/src/index': 'const none = () => null; export { none as useCapability, none as isArtifactError, none as adoptLegacyBrowserStorage, none as connectShell, none as installedRuntime };',
  'editor-kit/src/ask/react': ['ask', 'cover', 'shelf', 'model', 'table'].map((file) => `export * from '${KIT}/${file}';`).join(''),
});
const { createComments } = await load('editor-kit/src/collab/comments');
const { createModelAsk } = await load('model-editor/src/ask');
const { MOST, peek } = await load('model-editor/src/remarks');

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

test('没选时只有「颜色」一行', () => {
  const world = setUp();
  world.ask.open();
  assert.deepEqual(world.ask.rowsOf(world.full()).map(({ name }) => name), ['color']);
});

test('带花纹的件：「更鲜」摆着、灰的，打字打出来也不算它；不带花纹的那件点得动', () => {
  const world = setUp();
  world.choose(at('parts/0'));
  world.ask.open();
  const vivid = wordsOf(world).find(({ id }) => id === 'color.vivid');
  assert.deepEqual([world.ask.idle(vivid, world.full()), world.ask.fits(vivid, world.full())], [true, false]);
  assert.deepEqual(world.ask.read('颜色更鲜，颜色更暗。', world.full()).lit.map(({ id }) => id), ['color.darker']);
  world.choose(at('parts/1'));
  world.ask.tick();
  assert.equal(world.ask.fits(vivid, world.full()), true);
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
