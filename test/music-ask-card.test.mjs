// 「请助手做」接到音乐页面上的那一侧（music-editor/src/ask.ts、remarks.ts）：说的是谁、往外一圈、词什么时候重问、什么时候开不了、字跟着走、听法那一颗。
// 卡片背后、批注的草稿、一处叫什么、有没有用（lib/music/useful.mjs）都是真的；画面是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { code, piece } from './support/music-desk.mjs';

const memory = new Map();
globalThis.localStorage ??= { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value), removeItem: (key) => void memory.delete(key) };
// 画界面的（.tsx）不在 Node 里跑：只拿卡片背后的那几样。
const load = editorSource({
  'editor-kit/src/ask/react': ['ask', 'cover', 'shelf', 'model', 'table'].map((file) => `export * from '@openartifactsai/editor-kit/ask/${file}';`).join(''),
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
});
const { createMusicAsk, makeRoom, MOST, newWords } = await load('music-editor/src/ask');
const { createRemarks } = await load('music-editor/src/remarks');
const { newPicked } = await load('music-editor/src/picked');
const { anchorOf, newPlaces, peek } = await load('music-editor/src/places');
const { newScore } = await load('music-editor/src/score');

const SRC = 'a'.repeat(64), LOUD = new Float32Array(20_000).fill(0.5);
const at = (place) => anchorOf({ src: SRC, ...place });
const track = (...tracks) => at({ tracks });
const span = (start, end, key = 't0') => at({ parts: [{ time: { start, end }, track: key, clip: `${key}-1` }] });
/** 每分钟 120 拍，三十小节：三条轨，鼓、贝斯、人声，十小节一段。 */
const SONG = { length: 120, tracks: Object.fromEntries(['t0', 't1', 't2'].map((key) => [key, [[0, 40, '主歌'], [40, 80, '副歌'], [80, 120, '尾奏']].map(([from, to, name]) => [from, to, { in: from / 2, out: to / 2, name }])])) };
const TAKE = { single: true, unit: 's', length: 30, meter: [], tracks: { t0: [[0, 30, { in: 0, out: 30 }]] } };
let scopes = 0;

function setUp(t, shape = SONG, names = ['鼓', '贝斯', '人声']) {
  const made = piece(shape);
  names.forEach((name, n) => { const one = made.documents.get(`tracks/t${n}`); if (one) one.name = name; });
  made.score = newScore(code, made.documents, made.plan);
  const world = { ...made, tops: LOUD, arrived: 0, no: null, said: [], built: 0, asked: 0, wanted: [], opened: 0, hearing: {} };
  const picked = newPicked(() => {}), places = newPlaces(code, () => ({ plan: world.plan, score: world.score }));
  const words = newWords({
    code: { asksOn: (given) => { world.built += 1; const on = code.asksOn(given); return { ...on, useful: (id, places) => { world.asked += 1; return on.useful(id, places); } }; } }, now: () => ({ documents: world.documents, plan: world.plan }),
    waves: { of: (media) => { world.wanted.push(media); return world.tops && { levels: [world.tops] }; }, dead: () => false }, arrived: () => world.arrived,
  });
  const remarks = createRemarks({
    scope: `music-card-${(scopes += 1)}`, places, caps: { comments: null, agent: null, links: null, proposals: null, history: null }, alone: () => world.score.alone, hand: picked.hand,
    hearing: () => world.hearing, useful: words.useful, goTo() {}, recall() {}, opened() {}, openPanel() {}, preview() {}, notify: (text) => world.said.push(text),
  });
  t.after(() => remarks.stop());
  const { comments } = remarks;
  const ask = createMusicAsk({ comments, words, picked, places, score: () => world.score, file: () => '哼唱.wav', refusal: () => world.no, calm: () => true, opening: () => { world.opened += 1; }, hint: (text) => world.said.push(text) });
  const full = () => ask.store.getState().full, state = () => comments.store.getState();
  const text = (anchor) => state().drafts.find((one) => places.same(one.anchor, anchor))?.text ?? '';
  return Object.assign(world, {
    ask, comments, remarks, picked, words, full, state, text,
    choose(...anchors) { comments.picks.pick(anchors); ask.tick(); },
    write: (said) => { const { anchor, others } = full(); state().writeDraft(anchor, said, others); },
    rows: () => ask.rowsOf(full()).map(({ name, words: list }) => [name, ...list.map(({ id }) => id)]),
  });
}
const nameOf = ({ full }) => full().name;

test('说的是谁：整首、一条轨、几条轨、一个片段、一段时间、几处，各有各的叫法；说着的锚只剩位置', (t) => {
  const world = setUp(t);
  world.ask.open();
  assert.deepEqual([world.full().kind, nameOf(world), world.full().anchor, world.opened], ['whole', '整首', '', 1]);
  for (const [anchors, kind, name] of [
    [[track('t0')], 'track', '一条轨「鼓」'],
    [[track('t0', 't1')], 'track', '2 条轨「鼓、贝斯」'],
    [[at({ clip: 't2-1' })], 'time', /^片段「人声 · .+」$/],
    [[span(16, 32)], 'time', /^一段时间「鼓　第 5–8 小节」$/],
    [[at({ parts: [{ time: { start: 16, end: 32 } }] })], 'time', /^一段时间「第 5–8 小节」$/],
    [[track('t0'), track('t2')], 'track', /^一条轨「鼓」 等 2 处$/],
  ]) {
    world.choose(...anchors);
    assert.equal(world.full().kind, kind, name);
    if (typeof name === 'string') assert.equal(nameOf(world), name);
    else assert.match(nameOf(world), name);
    for (const one of [world.full().anchor, ...world.full().others ?? []]) assert.deepEqual(Object.keys(peek(one)).filter((key) => key === 'hear' || key === 'words'), []);
  }
});

test('单条录音：没点就是整条，叫它的文件名；点着整条的也是；圈一段往外是整条录音', (t) => {
  const world = setUp(t, TAKE);
  world.ask.open();
  assert.deepEqual([world.full().kind, nameOf(world), world.full().anchor], ['recording', '一条录音「哼唱.wav」', '']);
  world.choose(track('t0'));
  assert.deepEqual([nameOf(world), world.full().anchor, world.ask.host.outer(world.full())], ['一条录音「哼唱.wav」', '', null]);
  world.choose(span(3, 12));
  assert.deepEqual([world.full().kind, nameOf(world)], ['recording', '一段时间「3–12 秒」']);
  const { short, anchor } = world.ask.host.outer(world.full());
  assert.deepEqual([short, anchor], ['整条录音', '']);
});

test('往外一圈：一段时间 → 它在的那条轨 → 整首', (t) => {
  const world = setUp(t);
  world.choose(span(16, 32, 't1'));
  world.ask.open();
  const first = world.ask.host.outer(world.full());
  assert.deepEqual([first.short, first.name, first.kind], ['这条轨', '一条轨「贝斯」', 'track']);
  const second = world.ask.host.outer(first);
  assert.deepEqual([second.short, second.anchor, world.ask.host.outer(second)], ['整首', '', null]);
  world.choose(span(16, 32, 't1'), span(4, 8, 't0'));
  assert.equal(world.ask.host.outer(world.full()).short, '这几条轨');
});

test('出哪几行：整首三行和旋钮，没有「空得太久」；圈着一段只有「挑毛病」', (t) => {
  const world = setUp(t);
  world.ask.open();
  assert.deepEqual(world.rows().map(([, ...ids]) => ids), [['length.half', 'length.pick'], ['level.voice'], ['check.clip', 'check.jump']]);
  assert.deepEqual(world.ask.wholeOf(world.full()), ['dials']);
  world.choose(span(0, 32));
  assert.deepEqual([world.rows().map(([, ...ids]) => ids), world.ask.wholeOf(world.full())], [[['check.clip', 'check.jump']], []]);
  world.choose(span(0, 8));
  assert.deepEqual(world.rows().map(([, ...ids]) => ids), [['check.clip']]);
});

test('波形没到先不说有空白，到了就有；编排、波形都没变的不重算，每段波形头一回就都要了', (t) => {
  const world = setUp(t, TAKE);
  world.tops = null;
  world.ask.open();
  assert.equal(world.rows().flat().includes('check.empty'), false);
  const once = world.asked;
  for (let n = 0; n < 5; n += 1) world.rows();
  assert.deepEqual([world.built, world.asked, world.wanted.includes('m1')], [1, once, true], '卡片重画，一个词也不再算');
  world.tops = LOUD.slice();
  world.tops.fill(0, 1000, 1400);
  world.rows();
  assert.equal(world.rows().flat().includes('check.empty'), false, '还没说到了');
  world.arrived += 1;
  assert.equal(world.rows().flat().includes('check.empty'), true);
  assert.equal(world.built, 2);
  world.documents = new Map(world.documents);
  world.rows();
  assert.equal(world.built, 3);
});

test('开不了：说得出为什么，按了没反应；开着时变成这样的收起来，写了一半的字还在', (t) => {
  const world = setUp(t);
  world.no = '正在看旧版本，回到现在再改';
  world.ask.toggle();
  assert.deepEqual([world.ask.refusal(), world.full(), world.opened], [world.no, null, 0]);
  world.no = null;
  world.choose(track('t1'));
  world.ask.toggle();
  world.write('写到一半');
  world.no = '只能看';
  world.ask.tick();
  assert.deepEqual([world.full(), world.text(track('t1')), world.said], [null, '写到一半', []]);
});

test(`选了超过 ${MOST} 处：开不了，说选了几处；开着的收起来、说一声；少一处又开得了`, (t) => {
  const world = setUp(t), many = Array.from({ length: MOST + 1 }, (_, n) => span(n, n + 1));
  const hold = (anchors) => world.picked.hand.write(anchors.map((anchor, n) => ({ id: String(n), anchor })));
  hold(many);
  assert.equal(world.ask.refusal(), `选了 ${MOST + 1} 处，一次最多说 ${MOST} 处`);
  hold(many.slice(1));
  world.ask.open();
  assert.equal(world.full().others.length, MOST - 1);
  hold(many);
  world.ask.tick();
  assert.deepEqual([world.full(), world.said], [null, [`选了 ${MOST + 1} 处，一次最多说 ${MOST} 处`]]);
});

test('开着卡片换一处：字跟着走；挑外面一圈，选着的也换过去', (t) => {
  const world = setUp(t);
  world.choose(span(16, 32));
  world.ask.open();
  world.write('先这样');
  world.choose(track('t1'));
  assert.deepEqual([world.text(span(16, 32)), world.text(track('t1'))], ['', '先这样']);
  const { anchor } = world.ask.host.outer(world.full());
  world.ask.host.select(anchor);
  world.ask.tick();
  assert.deepEqual([nameOf(world), world.picked.anchors()], ['整首', []]);
});

test('「说一句」开着时点另一处：说的换成它，字跟着；没开着、不能改的时候都不换', (t) => {
  const world = setUp(t);
  assert.equal(world.ask.turnTo(track('t2')), false);
  world.state().setDraft(track('t1'));
  world.state().writeDraft(world.state().open.anchor, '先这样');
  assert.equal(world.ask.turnTo(track('t2')), true);
  assert.deepEqual([peek(world.state().open.anchor).tracks, world.text(track('t2'))], [['t2'], '先这样']);
  world.no = '只能看';
  assert.equal(world.ask.turnTo(track('t0')), false);
});

test('循环着、独听着时开卡片：写着听法；去掉就不写，换一处又写上；整首的没处可记', (t) => {
  const world = setUp(t);
  world.hearing = code.hearing(world.plan, { loop: [16, 32], solo: ['t2'] });
  const on = (anchor) => { const said = { anchor }; world.remarks.hold(said); return said; };
  const one = on(track('t0'));
  assert.match(world.remarks.heardFor(one), /循环着.*只听着人声/);
  world.remarks.unheard();
  assert.equal(world.remarks.heardFor(one), '');
  assert.notEqual(world.remarks.heardFor(on(track('t1'))), '');
  assert.equal(world.remarks.heardFor(on('')), '');
});

test('底下那张卡片盖多高：手机和窄窗算，宽窗不算；差一点的不重摆；说着的那处露出来', (t) => {
  const none = class { observe() {} unobserve() {} disconnect() {} }, kept = [globalThis.ResizeObserver, globalThis.window];
  t.after(() => { [globalThis.ResizeObserver, globalThis.window] = kept; });
  [globalThis.ResizeObserver, globalThis.window] = [none, {}];
  let full = null, top = null; // 卡片的上边在哪，没有卡片是 null
  const log = [], ask = { store: { getState: () => ({ full }) } };
  const card = { getBoundingClientRect: () => ({ top }) }, content = { ownerDocument: { querySelector: () => (top === null ? null : card) }, getBoundingClientRect: () => ({ bottom: 800 }) };
  const look = (room) => { log.length = 0; room.look(); return [room.covers(), ...log]; };
  const open = (touch, wide) => makeRoom({ ask, chrome: { layout: { get: () => ({ wide }) } }, content, touch, again: () => log.push('摆'), expose: (said) => log.push(said.anchor) });
  for (const [touch, wide, covers] of [[true, false, true], [false, false, true], [false, true, false]]) {
    [full, top] = [null, null];
    const room = open(touch, wide);
    assert.deepEqual(look(room), [0], '没开着');
    [full, top] = [{ anchor: '甲' }, 500];
    assert.deepEqual(look(room), covers ? [300, '摆', '甲'] : [0]);
    top = 490;
    assert.deepEqual(look(room), covers ? [300] : [0], '差十点');
    top = 450;
    assert.deepEqual(look(room), covers ? [350, '摆', '甲'] : [0]);
    full = { anchor: '乙' };
    assert.deepEqual(look(room), covers ? [350, '乙'] : [0], '说的换了');
    full = { anchor: '' };
    assert.deepEqual(look(room), covers ? [350] : [0], '整首的没有哪儿要露');
    full = null;
    assert.deepEqual(look(room), covers ? [0, '摆'] : [0]);
    room.stop();
  }
});
