// 白板的多选：框、点、键盘怎么加减，几样怎么说一句。手势、选中、批注都是真的，外框和模块那边是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { anchorOn, boardComments, boardGestureCanceller, boardPlaces, connectMany, eraserPress, hitContext, installClipboard, installDrop, installKeyboard, manyIds, manyTargetAt, pickingBar, placeOn, redo, selectPress, startComments, startMany, startSayKeys, toolsPage, TOO_MANY, undo, useBoard, useCamera, useComments, useInteraction, useLookingBack, useMany, useSelection, useTool, wholeIds } from './support/tools-page.mjs';

const card = (x, y, more = {}) => ({ type: 'shape', kind: 'rounded', x, y, w: 100, h: 60, color: 'blue', text: '', ...more });
/** 一行四张卡片；下面一块区域，里面一张；一条直线、一条连着两张的箭头；锁着的一张。 */
const START = {
  a: card(0, 0), b: card(140, 0), c: card(280, 0, { text: '丙' }), d: card(420, 0),
  f: { type: 'container', x: 0, y: 200, w: 400, h: 240, color: 'blue', text: '区域' }, in: card(40, 280),
  line: { type: 'arrow', from: [0, 520], to: [200, 520], color: 'ink', head: 'end', dash: false },
  tie: { type: 'arrow', from: 'a', to: 'b', color: 'ink', head: 'end', dash: false },
  lock: card(600, 0, { locked: true }),
};

/** 模块那边：按编号认「同一句又交了一次」。`deaf`：建成了，回音丢了。 */
function moduleSide() {
  const world = { threads: [], deaf: false };
  world.capability = {
    list: async () => [...world.threads],
    onChange: () => () => {},
    async create({ operation, text, ...input }) {
      let made = world.threads.find((one) => one.operation === operation);
      if (!made) world.threads.push(made = { id: `t${world.threads.length + 1}`, ...input, operation, status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text, at: '' }] });
      if (world.deaf) throw new Error('没听到回音');
      return made;
    },
    sendToAgent: async (id) => world.threads.find((one) => one.id === id),
  };
  return world;
}

let clock = 1000;
async function many(t, elements = START, options = {}) {
  useComments.setState({ adding: false, open: null, drafts: [] });
  const w = await toolsPage(t, elements, { canComment: true, ...options });
  useBoard.setState({ revealed: true });
  useLookingBack.setState({ on: false });
  const world = moduleSide();
  await boardComments.start(world.capability);
  const stop = connectMany();
  t.after(() => { stop(); boardComments.stop(); useLookingBack.setState({ on: false }); });
  const picks = boardComments.picks;
  const sample = (type, [x, y], { pointer = 'mouse', ...more } = {}) => {
    const { camera } = useCamera.getState();
    const screen = { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
    const event = Object.assign(new Event(type), { pointerType: pointer, pointerId: 1, isPrimary: true, button: 0, buttons: 1, clientX: screen.x, clientY: screen.y, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...more });
    Object.defineProperty(event, 'timeStamp', { value: (clock += 700) });
    return { event, screen, board: { x, y }, target: null, node: null };
  };
  const drag = (from, to, more) => {
    const gesture = selectPress(sample('pointerdown', from, more));
    gesture?.move?.(sample('pointermove', [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], more));
    gesture?.move?.(sample('pointermove', to, more));
    gesture?.up?.(sample('pointerup', to, more));
  };
  /** 按住拖到这儿、还没松手，和画布一样：谁叫一声取消，松手就送不到了。 */
  const hold = (from, to, more) => {
    let active = selectPress(sample('pointerdown', from, more));
    active.move(sample('pointermove', to, more));
    boardGestureCanceller.current = () => { const gone = active; active = null; gone?.cancel?.(); };
    return () => { const left = active; active = null; left?.up?.(sample('pointerup', to, more)); };
  };
  t.after(() => { boardGestureCanceller.current = null; });
  const bar = () => pickingBar(picks, useComments.getState().adding);
  return {
    ...w, world, picks, drag, hold, sample,
    tap: (at, more) => selectPress(sample('pointerdown', at, more))?.up?.(sample('pointerup', at, more)),
    ids: () => [...useSelection.getState().ids],
    column: () => [...manyIds()],
    bar: () => bar() && [bar().said, ...bar().acts.map((one) => one.label), `[${bar().go.label}]`].join(' '),
    press: (label) => [...bar().acts, bar().go].find((one) => one.label === label).run(),
    open: () => { const { open } = useComments.getState(); return open && [open.places.flatMap((one) => wholeIds(one.anchor) ?? ['?']).join('+'), open.text]; },
    type: (text) => useComments.getState().writeWords(useComments.getState().open.id, text),
    send: () => { const { open } = useComments.getState(); return boardComments.create(open.anchor, open.text, { draft: open.id }); },
    toasts: () => w.toasts().splice(0),
  };
}
/** 一条批注说着哪几样：几样的照卡片上一处一行读回来，只说一样的看它记着的是谁。 */
const about = (thread) => {
  const places = boardComments.placesOf(thread);
  return places.length > 1 ? places.flatMap((one) => wholeIds(one.anchor) ?? ['?']) : [...thread.location.ids];
};
const A = [50, 30], B = [190, 30], C = [330, 30], D = [470, 30], BLANK = [800, 400], INSIDE = [300, 400], TITLE = [20, 188];

test('从空白处拖一个框：碰到就算，连着的箭头也算；锁着的不算；什么也没框到就都放开；⇧ 只加不减', async (t) => {
  const w = await many(t);
  w.drag([-40, 100], [260, -20]);
  assert.deepEqual(w.ids().sort(), ['a', 'b', 'tie']);
  w.drag([560, 90], [380, 10], { shiftKey: true });
  assert.deepEqual(w.ids().sort(), ['a', 'b', 'd', 'tie']);
  w.drag([-40, 100], [90, -20], { shiftKey: true });
  assert.deepEqual(w.ids().sort(), ['a', 'b', 'd', 'tie'], '框到选过的，一样也没去掉');
  w.tap(BLANK, { shiftKey: true });
  assert.equal(w.ids().length, 4, '按着 ⇧ 点空白什么也不做');
  w.drag([720, 90], [380, 10]);
  assert.deepEqual(w.ids(), ['d'], '锁着的不算');
  w.drag([800, 300], [900, 400]);
  assert.deepEqual(w.ids(), []);
  w.tap(A);
  w.tap(BLANK);
  assert.deepEqual(w.ids(), []);
});

test('区域：里面空着的地方拖是框选，点一下是选中它；框要整个包住它才算；底下没东西也不会选中外面那块', async (t) => {
  const w = await many(t);
  const before = JSON.stringify(w.here());
  w.drag(INSIDE, [30, 260]);
  assert.deepEqual(w.ids(), ['in']);
  w.drag(INSIDE, [250, 300]);
  assert.deepEqual(w.ids(), []);
  w.tap(INSIDE);
  assert.deepEqual(w.ids(), ['f']);
  w.drag(INSIDE, [30, 260]);
  assert.deepEqual(w.ids(), ['in'], '选中以后拖里面的空白也是框，不挪它');
  w.drag([460, 400], [300, 420]);
  assert.deepEqual(w.ids(), [], '碰到它的边也不算');
  w.drag([-60, 170], [460, 480]);
  assert.deepEqual(w.ids().sort(), ['f', 'in']);
  assert.equal(JSON.stringify(w.here()), before, '什么也没挪');
  // 选着区域、拖它里面的空白、什么也没框到：多半是想挪它。
  w.tap(INSIDE);
  w.chrome.hints.length = 0;
  w.drag(INSIDE, [250, 300]);
  assert.deepEqual(w.chrome.hints.map(({ text }) => text), ['挪这块区域，拖它的标题']);
});

test('从东西上起手拖照旧是挪；⇧ 点加减、⇧ 从东西上拖不变成框', async (t) => {
  const w = await many(t);
  w.drag(A, [50, 130]);
  assert.notEqual(w.here().a.y, 0);
  assert.deepEqual(w.ids(), ['a']);
  w.tap(B, { shiftKey: true });
  w.tap(C, { shiftKey: true });
  w.tap(B, { shiftKey: true });
  assert.deepEqual(w.ids(), ['a', 'c']);
  w.drag(C, [330, 230], { shiftKey: true });
  assert.notEqual(w.here().c.y, 0);
});

test('⇧ 在同一样上快点两下是加上又去掉，不当双击：不打开、不进去打字；⇧ 点完紧接着平常点一下也不算', async (t) => {
  const w = await many(t);
  const soon = (at, more) => { clock -= 600; w.tap(at, more); }; // 离上一次松手 100 毫秒
  const typing = () => useSelection.getState().editing?.id ?? null;
  w.tap(A);
  w.tap(C, { shiftKey: true });
  assert.deepEqual(w.ids(), ['a', 'c']);
  soon(C, { shiftKey: true });
  assert.deepEqual([w.ids(), typing()], [['a'], null]);
  soon(C, { shiftKey: true });
  assert.deepEqual([w.ids(), typing()], [['a', 'c'], null]);
  soon(C);
  assert.deepEqual([w.ids(), typing()], [['c'], null], '前一下按着 ⇧');
  soon(C);
  assert.equal(typing(), 'c', '两下都没按 ⇧ 才是双击');
});

test('多选里：点一下加上、再点去掉，从哪儿拖都是框、只加不减，点空白什么也不做，什么也不挪', async (t) => {
  const w = await many(t);
  const before = JSON.stringify(w.here());
  startMany();
  assert.equal(w.bar(), '点一下加上，再点去掉 说一句 [完成]');
  for (const at of [A, B, A, D]) w.tap(at);
  assert.deepEqual(w.ids(), ['b', 'd']);
  w.drag(A, [330, 40]);
  assert.deepEqual(w.ids().sort(), ['a', 'b', 'c', 'd', 'tie']);
  w.tap(BLANK);
  w.tap(D);
  assert.equal(w.bar(), '已选 4 处 说一句 [完成]');
  w.tap([650, 30]);
  assert.ok(w.ids().includes('lock'), '锁着的点得上，能对它说');
  w.tap([100, 520]);
  w.tap(INSIDE);
  w.tap([300, 428]);
  assert.equal(w.ids().includes('f'), false, '区域里空着的地方也是空白，挨着边框也一样');
  w.tap(TITLE);
  assert.deepEqual([w.ids().includes('line'), w.ids().includes('f')], [true, true], '线加得上；区域点标题');
  assert.deepEqual(w.toasts(), []);
  assert.equal(JSON.stringify(w.here()), before);
  w.press('完成');
  assert.deepEqual([w.bar(), w.ids().length], [null, 7], '几样还选着');
});

test('整组一起加、一起去', async (t) => {
  const w = await many(t, { ...START, g1: card(0, 700, { groups: ['g'] }), g2: card(140, 700, { groups: ['g'] }) });
  startMany();
  w.tap(A);
  w.tap([50, 730]);
  assert.deepEqual(w.ids(), ['a', 'g1', 'g2']);
  w.tap([190, 730]);
  assert.deepEqual(w.ids(), ['a']);
  w.press('说一句');
  startMany();
  w.tap([50, 730]);
  w.tap(A);
  assert.deepEqual(w.open(), ['g1+g2', '']);
  w.tap([50, 730]);
  assert.deepEqual([w.open(), w.toasts()], [['g1+g2', ''], ['至少留一处']], '去掉整组就一处也不剩了');
});

test('多选里点蓝勾就是去掉：伸在外面的一半、压着旁边那样的一半都算；勾外面是旁边那样；手指在空处点偏一点也算', async (t) => {
  const w = await many(t, { ...START, side: card(104, -100, { w: 30, h: 160 }) });
  const at = (x, y, pointer = 'mouse') => manyTargetAt(hitContext(), { x, y }, pointer, manyIds());
  startMany();
  w.tap(A);
  w.tap(D);
  assert.deepEqual([at(528, -8), at(538, -12), at(538, -12, 'touch')], [{ id: 'd', on: true }, undefined, { id: 'd', on: true }], '勾在右上角，中心在角上');
  w.tap([528, -8]);
  assert.deepEqual(w.ids(), ['a']);
  assert.deepEqual([at(107, -5), at(114, -12), at(114, -12, 'touch')], [{ id: 'a', on: true }, { id: 'side', on: false }, { id: 'side', on: false }], '勾压着旁边那样；离开勾一点就是旁边那样，手指也一样');
  w.tap([114, -12], { pointer: 'touch' });
  w.tap([107, -5]);
  assert.deepEqual(w.ids(), ['side']);
  w.tap([100, 520]);
  assert.deepEqual(at(108, 512), { id: 'line', on: true }, '箭头的勾在线的中间');
});

test('加号、减号说的就是点下去会怎样：一组里先去掉过一个，留下的那个上是加号；随机点两百下都对得上', async (t) => {
  const w = await many(t, { ...START, g1: card(0, 700, { groups: ['g'] }), g2: card(140, 700, { groups: ['g'] }) });
  const at = (point, pointer) => manyTargetAt(hitContext(), { x: point[0], y: point[1] }, pointer, manyIds());
  startMany();
  w.tap([50, 730]);
  assert.deepEqual(at([50, 730], 'mouse'), { id: 'g1', on: true });
  w.picks.drop(w.picks.places()[1].id);
  assert.deepEqual([w.ids(), at([50, 730], 'mouse')], [['g1'], { id: 'g1', on: false }]);
  w.tap([50, 730]);
  assert.deepEqual(w.ids(), ['g1', 'g2'], '把缺的加回来');
  const { next: r } = random(7), count = { on: 0, off: 0, none: 0, half: 0 };
  for (let n = 0; n < 200; n += 1) {
    const loose = r() < 0.5 ? 'g1' : 'g2';
    if (w.ids().includes('g1') && w.ids().includes('g2') && r() < 0.3) w.picks.drop(w.picks.places().find((one) => wholeIds(one.anchor)[0] === loose).id);
    const pointer = r() < 0.5 ? 'mouse' : 'touch';
    const [id] = [...w.ids(), 'g1'].sort(() => r() - 0.5);
    const box = useBoard.getState().byId.get(id);
    const point = r() < 0.5 && box.w ? [box.x + box.w + r() * 40 - 20, box.y + r() * 40 - 20] : [r() * 700 - 50, r() < 0.4 ? 690 + r() * 80 : r() * 600 - 30];
    const before = w.ids(), said = at(point, pointer);
    if (before.some((one) => /^g/.test(one)) && !(before.includes('g1') && before.includes('g2')) && /^g/.test(said?.id)) count.half += 1;
    w.tap(point, { pointer });
    const after = w.ids();
    if (!said) assert.deepEqual(after, before, `${point}`);
    else assert.deepEqual([after.includes(said.id), after.length < before.length], [!said.on, said.on], `${point}：${JSON.stringify(said)}`);
    count[said ? (said.on ? 'on' : 'off') : 'none'] += 1;
  }
  assert.ok(Object.values(count).every((one) => one >= 5), JSON.stringify(count));
});

test('编在一组的三样被别人删了一样：剩下的两样都在才是减号；再去掉一样就是加号，点下去只补还在的，加减号和点下去对得上', async (t) => {
  const trio = Object.fromEntries([1, 2, 3].map((n) => [`g${n}`, card(n * 140 - 140, 700, { groups: ['g'] })]));
  for (const way of ['从底边进来', '从卡片进来']) {
    const w = await many(t, { ...START, ...trio });
    const said = () => manyTargetAt(hitContext(), { x: 50, y: 730 }, 'mouse', manyIds());
    if (way === '从卡片进来') {
      w.picks.pick([placeOn('d')]);
      w.picks.say();
      w.type('先写半句');
    } else w.tap(D);
    startMany();
    w.tap([50, 730]);
    assert.deepEqual([[...manyIds()], said()], [['d', 'g1', 'g2', 'g3'], { id: 'g1', on: true }], way);
    await w.agent({ op: 'delete', id: 'g2' });
    await w.arrived();
    assert.deepEqual([[...manyIds()], said()], [['d', 'g1', 'g3'], { id: 'g1', on: true }], `${way}：没了的不算缺`);
    w.picks.drop(w.picks.places().at(-1).id);
    assert.deepEqual([[...manyIds()], said()], [['d', 'g1'], { id: 'g1', on: false }], way);
    w.tap([50, 730]);
    assert.deepEqual([[...manyIds()], said()], [['d', 'g1', 'g3'], { id: 'g1', on: true }], way);
    w.tap([50, 730]);
    assert.deepEqual([[...manyIds()], said()], [['d'], { id: 'g1', on: false }], way);
    // 列里只剩一样已经没了的（那句话留着的头一处）：整组照样加得上，那一处让开。
    if (way === '从卡片进来') {
      await w.agent({ op: 'delete', id: 'd' });
      await w.arrived();
      assert.deepEqual([[...manyIds()], said()], [['d'], { id: 'g1', on: false }]);
      w.tap([50, 730]);
      assert.deepEqual([[...manyIds()], said(), wholeIds(useComments.getState().open.anchor)], [['g1', 'g3'], { id: 'g1', on: true }, ['g1', 'g3']]);
    }
  }
});

test('写到一半再指一处：加、去掉头一样，字还在；交出去是一条，几样都点得出名', async (t) => {
  const w = await many(t);
  w.drag([-40, 100], [118, -20]);
  w.picks.begin();
  w.tap(D);
  w.press('说一句');
  assert.deepEqual([w.open(), w.bar()], [['a+d+tie', ''], null], '箭头照旧排在最后：旧版把标记钉在头一样上');
  w.type('把这几样');
  startMany();
  assert.equal(w.bar(), '已选 3 处 [完成]');
  assert.deepEqual(w.ids(), [], '加减的是那句话说的，原来选中的不留着');
  w.tap(C);
  w.tap(A);
  // 框的时候先不算，松手才算。
  const band = selectPress(w.sample('pointerdown', [260, 100]));
  band.move(w.sample('pointermove', [200, -20]));
  assert.deepEqual([useMany.getState().framed, w.open()[0]], [['b'], 'd+tie+c']);
  band.cancel();
  assert.deepEqual([useMany.getState().framed, w.open()[0]], [[], 'd+tie+c']);
  w.drag([260, 100], [200, -20]);
  w.press('完成');
  assert.deepEqual(w.open(), ['d+tie+c+b', '把这几样']);
  assert.equal(await w.send(), true);
  const [thread] = w.world.threads;
  assert.deepEqual([about(thread), thread.places, thread.messages[0].text], [['d', 'c', 'b', 'tie'], undefined, '把这几样']);
});

test('在说整样的才能再指；对着空处、一格、整块写的，点多选是另选几样，那句话搁着', async (t) => {
  const w = await many(t);
  boardComments.composeWhole();
  w.type('整块板');
  startMany();
  assert.deepEqual([w.bar(), w.open()], ['点一下加上，再点去掉 说一句 [完成]', null]);
  w.tap(A);
  w.press('完成');
  assert.deepEqual([w.ids(), useComments.getState().drafts.map((one) => one.text)], [['a'], ['整块板']]);
});

test('换工具、进批注模式、看旧版本就不再加减；看旧版本时进不来；进来时放下别的工具', async (t) => {
  const w = await many(t);
  const leave = { 换工具: () => useTool.getState().pick({ tool: 'note' }), 批注模式: () => useTool.getState().setCommentMode(true), 旧版本: () => useLookingBack.setState({ on: true }) };
  for (const [name, run] of Object.entries(leave)) {
    startMany();
    assert.equal(useMany.getState().on, true, name);
    run();
    assert.deepEqual([useMany.getState().on, useComments.getState().adding], [false, false], name);
  }
  startMany();
  assert.equal(useMany.getState().on, false, '看旧版本时');
  useLookingBack.setState({ on: false });
  useTool.getState().setCommentMode(false);
  useTool.getState().pick({ tool: 'pen' });
  startMany();
  assert.deepEqual([useMany.getState().on, useTool.getState().tool], [true, 'select']);
});

test('手指：拖一下照旧是挪画面；按住空白再拖出一个框，松手就在多选里，接着拖也是框', async (t) => {
  const w = await many(t, START, { platform: 'ios' });
  const { camera } = useCamera.getState();
  w.drag([800, 300], [700, 200], { pointer: 'touch' });
  assert.notEqual(useCamera.getState().camera.x, camera.x);
  assert.equal(useMany.getState().on, false);
  const hold = selectPress(w.sample('pointerdown', [90, 100], { pointer: 'touch' }));
  await waitFor(() => useInteraction.getState().holdRing, '按住了');
  for (const at of [[80, 60], [60, 20]]) hold.move(w.sample('pointermove', at, { pointer: 'touch' }));
  hold.up(w.sample('pointerup', [60, 20], { pointer: 'touch' }));
  assert.deepEqual([w.ids(), useMany.getState().on], [['a'], true]);
  w.drag([520, 90], [300, -10], { pointer: 'touch' });
  assert.deepEqual(w.ids().sort(), ['a', 'c', 'd']);
});

test('键盘：Tab 逐样走只挪焦点，回车加减，⌘A 全加，删除、⌘D、⌘G 先不管用', async (t) => {
  const w = await many(t);
  const withDocument = (run) => {
    globalThis.document = Object.assign(new EventTarget(), { activeElement: null });
    try { return run(); } finally { delete globalThis.document; }
  };
  const uninstall = withDocument(installKeyboard);
  t.after(() => withDocument(uninstall));
  const press = (key, more = {}) => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false, ...more }));
  startMany();
  press('Tab');
  const first = useMany.getState().focus;
  assert.ok(first);
  assert.deepEqual(w.ids(), [], '走过不选');
  press('Enter');
  press('Tab');
  const second = useMany.getState().focus;
  assert.notEqual(second, first);
  press('Enter');
  assert.deepEqual(w.ids(), [first, second]);
  press('Enter');
  assert.deepEqual(w.ids(), [first]);
  const before = JSON.stringify(w.here());
  press('Backspace');
  press('Delete');
  press('d', { metaKey: true });
  press('g', { metaKey: true });
  assert.deepEqual([JSON.stringify(w.here()), w.ids()], [before, [first]]);
  press('a', { metaKey: true });
  assert.deepEqual(w.ids().sort(), Object.keys(START).filter((id) => id !== 'lock').sort());
  assert.equal(w.picks.escape(), true);
  assert.deepEqual([useMany.getState().on, w.ids().length], [false, 8], '先退多选（页面上由外框接这一下）');
  press('Escape');
  assert.deepEqual(w.ids(), [], '再放开选中的');
});

test('别人删了：还没说的少几样说一声；写着的那句去掉那一处、字还在；删到只剩一样就是它自己', async (t) => {
  const w = await many(t);
  startMany();
  for (const at of [A, B, C]) w.tap(at);
  await w.agent({ op: 'delete', id: 'b' });
  await w.arrived();
  assert.deepEqual([w.ids(), w.toasts(), w.bar()], [['a', 'c'], ['有 1 处已经没了'], '已选 2 处 说一句 [完成]']);
  w.press('说一句');
  w.type('排齐');
  await w.agent({ op: 'delete', id: 'a' });
  await w.arrived();
  assert.deepEqual([w.open(), w.toasts()], [['c', '排齐'], ['有 1 处已经没了']]);
  assert.equal(useComments.getState().open.anchor.anchor, boardPlaces.now(placeOn('c')).anchor, '和直接对它说的一个写法');
  startMany();
  w.tap(D);
  w.press('完成');
  await w.agent({ op: 'delete', id: 'c' }, { op: 'delete', id: 'd' });
  await w.arrived();
  assert.deepEqual([w.open(), w.toasts()], [['c', '排齐'], ['有 1 处已经没了']], '一起没了：留着头一处，字还在');
});

test('说着的几样一起没了：留着头一处，字还在，那一行还叫得出是谁', async (t) => {
  const w = await many(t);
  startMany();
  for (const at of [C, B]) w.tap(at);
  w.press('说一句');
  w.type('两样都换掉');
  await w.agent({ op: 'delete', id: 'b' }, { op: 'delete', id: 'c' });
  await w.arrived();
  const [first] = useComments.getState().open.places;
  assert.deepEqual([w.open(), w.toasts()], [['c', '两样都换掉'], ['有 1 处已经没了']]);
  assert.deepEqual([boardPlaces.gone(first.anchor), boardComments.adapter.label(first.anchor)], [true, '形状 "丙"']);
  assert.equal(await w.send(), true);
  assert.deepEqual(about(w.world.threads[0]), ['c']);
});

test('超过 50 样：整片都选着就说这一片，夹着没选的不开卡片、说一声；写着的那句话加不过 50', async (t) => {
  const grid = Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`n${n}`, card((n % 10) * 140, Math.floor(n / 10) * 100)]));
  const w = await many(t, grid);
  startMany();
  w.drag([-50, -50], [1500, 700]);
  assert.equal(w.ids().length, 60);
  const whole = anchorOn(w.ids());
  assert.ok(whole.anchor && !whole.location?.ids?.length || whole.location.w > 0, JSON.stringify(whole));
  w.press('说一句');
  assert.ok(useComments.getState().open, '整片选着的说得了');
  useComments.getState().setDraft(null);
  startMany();
  w.tap([190, 130]);
  assert.equal(w.ids().length, 59);
  w.press('说一句');
  assert.deepEqual([w.open(), w.toasts()], [null, [TOO_MANY]]);
  assert.equal(anchorOn(w.ids()), 'full');
  w.press('完成');
  useSelection.getState().select(w.ids().slice(0, 50));
  w.picks.say();
  startMany();
  w.tap([1310, 530]);
  assert.deepEqual([w.open()[0].split('+').length, w.toasts()], [50, [TOO_MANY]]);
});

test('看得见、点得中的每一样都收：线、连着的箭头、贴着的、区域、锁着的', async (t) => {
  const w = await many(t, { ...START, s: { type: 'sticker', x: 120, y: 40, w: 48, h: 48, art: 'heart' }, x: { type: 'text', x: 600, y: 300, text: '一段字', color: 'ink' } });
  for (const id of Object.keys(w.here())) {
    startMany(true);
    useSelection.getState().clear();
    assert.equal(w.picks.add([placeOn(id)]), 'added', id);
    assert.equal(w.picks.say(), true, id);
    assert.deepEqual([w.open()[0], typeof useComments.getState().open.anchor.anchor], [id, 'string'], id);
    useComments.getState().setDraft(null);
  }
  assert.deepEqual(w.toasts(), []);
});

/** 从卡片进来的：给说着 a 的那句话加。 */
const fromCard = (w) => {
  w.picks.pick([placeOn('a')]);
  w.picks.say();
  w.type('先写半句');
  startMany();
  assert.deepEqual([w.picks.fromCard(), w.ids(), w.open()], [true, [], ['a', '先写半句']]);
};
/** 从底边进来的：给选着的 a 加。 */
const fromBar = (w) => {
  w.tap(A);
  startMany();
  assert.deepEqual([w.picks.fromCard(), w.ids()], [false, ['a']]);
};
/** 只有一行四张；`FRAME` 框到 b、c。 */
const ROW = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, START[id]]));
const FRAME = [[122, -15], [400, 80]];

test('框着还没松手，加减停了（Esc、换工具、看旧版本、开了别的批注）：那个框作废，松手后两列都不变', async (t) => {
  const outs = {
    Esc: (w) => assert.equal(w.picks.escape(), true),
    拿起别的工具: () => useTool.getState().pick({ tool: 'hand' }),
    看旧版本: () => useLookingBack.setState({ on: true }),
    开了别的批注: () => useComments.getState().setActive('t1'),
  };
  for (const [out, leave] of Object.entries(outs)) {
    await t.test(`${out}，从卡片进来的`, async (t) => {
      const w = await many(t, ROW);
      fromCard(w);
      const release = w.hold(...FRAME);
      assert.deepEqual(useMany.getState().framed, ['b', 'c']);
      leave(w);
      assert.deepEqual([useMany.getState().on, useMany.getState().framed, useSelection.getState().marquee], [false, [], null]);
      release();
      assert.deepEqual([w.ids(), useComments.getState().drafts.map((one) => [wholeIds(one.anchor), one.text])], [[], [[['a'], '先写半句']]]);
    });
    await t.test(`${out}，从底边进来的`, async (t) => {
      const w = await many(t, ROW);
      fromBar(w);
      const release = w.hold(...FRAME);
      assert.deepEqual(w.ids(), ['a', 'b', 'c'], '当场就亮');
      leave(w);
      release();
      assert.deepEqual([useMany.getState().on, w.ids(), useSelection.getState().marquee, w.open()], [false, ['a'], null, null]);
    });
  }
});

test('没进多选，从空白拖框拖到一半作废：选中退回原来的几样，拖着的时候被别人删了的不带回来', async (t) => {
  const w = await many(t, ROW);
  w.tap(A);
  w.tap(D, { shiftKey: true });
  const release = w.hold(...FRAME);
  assert.deepEqual(w.ids(), ['b', 'c']);
  await w.agent({ op: 'delete', id: 'd' });
  await w.arrived();
  boardGestureCanceller.current();
  release();
  assert.deepEqual([w.ids(), useSelection.getState().marquee], [['a'], null]);
});

test('框着的几样里有一样松手前被别人删了：那句话里看得见的几样和存下的是同一份', async (t) => {
  const w = await many(t, ROW);
  fromCard(w);
  const release = w.hold(...FRAME);
  await w.agent({ op: 'delete', id: 'b' });
  await w.arrived();
  release();
  const { open } = useComments.getState();
  assert.deepEqual([open.places.flatMap((one) => wholeIds(one.anchor)), wholeIds(open.anchor)], [['a', 'c'], ['a', 'c']]);
  assert.deepEqual(w.bar(), '已选 2 处 [完成]');
  // 从底边进来的：没了的不留在选中里，接着拖、作废都不再带出来。
  w.press('完成');
  useComments.getState().setDraft(null);
  w.tap(A);
  w.tap(C, { shiftKey: true });
  startMany();
  const stopped = w.hold([400, -15], [480, 80]);
  await w.agent({ op: 'delete', id: 'c' });
  await w.arrived();
  assert.deepEqual(w.ids(), ['a', 'd']);
  boardGestureCanceller.current();
  stopped();
  assert.deepEqual(w.ids(), ['a']);
});

test('多选里按 ⌘K 就是按底下那颗「说一句」「完成」：从卡片进来回到卡片，从底边进来说选着的几样，一样没选什么也不做', async (t) => {
  const w = await many(t, ROW);
  t.after(startSayKeys());
  const command = () => {
    const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false });
    globalThis.window.dispatchEvent(key);
    return key.defaultPrevented;
  };
  const now = () => [useComments.getState().adding, useComments.getState().listOpen, w.open()];
  fromCard(w);
  const { id } = useComments.getState().open;
  w.tap(B);
  assert.equal(command(), true);
  assert.deepEqual([...now(), useComments.getState().open.id === id], [false, false, ['a+b', '先写半句'], true]);
  useComments.getState().setDraft(null);
  startMany();
  assert.equal(command(), true);
  assert.deepEqual(now(), [true, false, null], '那颗是灰的');
  w.tap(C);
  w.tap(D);
  command();
  assert.deepEqual([...now(), w.ids()], [false, false, ['c+d', ''], ['c', 'd']]);
  // 正拖着框的时候按：框作废，说的是框以前选着的。
  useComments.getState().setDraft(null);
  startMany();
  const release = w.hold([-15, -15], [80, 80]);
  command();
  release();
  assert.deepEqual([w.open(), w.ids()], [['c+d', ''], ['c', 'd']]);
});

/** 剪贴板、拖文件、键盘都接上：回答发事件的几样。 */
function hands(t) {
  const page = Object.assign(new EventTarget(), { activeElement: null, getSelection: () => null, visibilityState: 'visible' });
  const withDocument = (run) => {
    globalThis.document = page;
    try { return run(); } finally { delete globalThis.document; }
  };
  const lit = new Set();
  const surface = Object.assign(new EventTarget(), { classList: { toggle: (name, on) => (on ? lit.add(name) : lit.delete(name)) }, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const stops = withDocument(() => [installClipboard(), installDrop(surface), installKeyboard()]);
  t.after(() => withDocument(() => stops.forEach((stop) => stop())));
  const clip = (type, from = {}) => {
    const data = { ...from };
    const event = Object.assign(new Event(type, { cancelable: true }), { clipboardData: { files: [], setData: (kind, text) => { data[kind] = text; }, getData: (kind) => data[kind] ?? '' } });
    page.dispatchEvent(event);
    return data;
  };
  const key = (name, more = {}) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false, ...more });
    withDocument(() => window.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const drag = () => {
    const dataTransfer = { types: ['Files'], files: [], dropEffect: '' };
    for (const type of ['dragenter', 'dragover']) surface.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { dataTransfer }));
    const said = [lit.size > 0, dataTransfer.dropEffect];
    surface.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer, clientX: 0, clientY: 0 }));
    return said;
  };
  return { clip, key, drag };
}

test('多选里只改选着的是哪几样：剪切、粘贴、拖文件、撤销重做、别的每个键都不改白板；复制照旧；退出来都管用', async (t) => {
  const w = await many(t, ROW);
  const { clip, key, drag } = hands(t);
  const board = () => JSON.stringify(w.here());
  // 留一步可撤的、一步可重做的。
  w.tap(D);
  key('ArrowRight');
  w.tap(C);
  key('Backspace');
  undo();
  const start = board();
  assert.equal(w.here().d.x, 421);
  const inert = (where, column) => {
    const same = (what) => assert.deepEqual([board(), w.column(), useMany.getState().on, w.toasts()], [start, column, true, []], `${where}：${what}`);
    const copied = clip('copy');
    assert.match(copied['text/html'], /./, `${where}：复制照旧`);
    clip('cut');
    same('剪切');
    clip('paste', { 'text/plain': '一段字' });
    same('粘贴一段字');
    clip('paste', copied);
    same('粘贴元素');
    assert.deepEqual(drag(), [false, 'none'], `${where}：拖着经过时不亮、放不下`);
    same('拖文件');
    undo();
    redo();
    same('撤销、重做');
    for (const metaKey of [false, true]) for (const shiftKey of [false, true]) for (const altKey of [false, true]) {
      for (const name of ['z', 'x', 'v', 'd', 'g', 'b', 'i', 'l', '[', ']', 'Backspace', 'Delete', 'F2', 'ArrowLeft', 'ArrowUp', 'Enter', 'ContextMenu']) {
        key(name, { metaKey, shiftKey, altKey });
        window.dispatchEvent(Object.assign(new Event('keyup'), { key: name, code: name }));
        same(`${metaKey ? '⌘' : ''}${shiftKey ? '⇧' : ''}${altKey ? '⌥' : ''}${name}`);
      }
    }
    return copied;
  };
  useSelection.getState().clear();
  w.tap(A);
  startMany();
  w.tap(B);
  const copied = inert('从底边进来', ['a', 'b']);
  w.press('完成');
  const count = () => Object.keys(w.here()).length;
  clip('paste', copied);
  await waitFor(() => count() === 6, '贴出来两样');
  assert.deepEqual(w.ids().length, 2);
  clip('cut');
  assert.equal(count(), 4);
  undo();
  assert.equal(count(), 6);
  undo();
  assert.equal(board(), start, '多选里按过的，一步也没多记');
  assert.deepEqual(drag(), [true, 'copy']);
  // 从卡片进来：选中是空的，拷的是画面上打着勾的那几样。
  useSelection.getState().clear();
  w.tap(A);
  startMany();
  w.tap(C);
  w.press('说一句');
  w.type('这两样');
  startMany();
  assert.deepEqual([w.picks.fromCard(), w.ids()], [true, ['a', 'c'].slice(0, w.ids().length)]);
  const said = inert('从卡片进来', ['a', 'c']);
  assert.deepEqual(['出发', '丙'].map((word) => said['text/plain'].includes(word)), [false, true]);
  w.press('完成');
  useComments.getState().setDraft(null);
  clip('paste', said);
  await waitFor(() => count() === 6, '贴出来那两样');
});

test('多选里笔的橡皮端擦不掉笔迹；退出来照擦', async (t) => {
  const w = await many(t, { ...ROW, ink: { type: 'stroke', x: 0, y: 600, points: [0, 0, 100, 0], color: 'ink', width: 4 } });
  const pen = { pointer: 'pen', button: 5, buttons: 32 };
  const sweep = () => {
    const gesture = eraserPress(w.sample('pointerdown', [50, 570], pen));
    gesture?.move?.(w.sample('pointermove', [50, 630], pen));
    gesture?.up?.(w.sample('pointerup', [50, 630], pen));
  };
  w.tap(A);
  startMany();
  w.tap(B);
  sweep();
  assert.deepEqual([Boolean(w.here().ink), w.column()], [true, ['a', 'b']], '多选里扫过去，笔迹还在、选着的几样不变');
  w.press('完成');
  sweep();
  assert.equal(w.here().ink, undefined, '退出多选照擦');
});

test('多选开着时，剪掉的那几样再贴回来照样是挪回去：多选里按 ⌘X 不算数', async (t) => {
  const w = await many(t, { ...ROW, go: { type: 'link', x: 0, y: 600, href: '#element=d', title: '去那一样' } });
  const { clip } = hands(t);
  w.tap(D);
  const cut = clip('cut');
  assert.equal(w.here().d, undefined);
  w.tap(A);
  startMany();
  clip('cut');
  w.press('完成');
  clip('paste', cut);
  const others = () => Object.keys(w.here()).filter((id) => !['a', 'b', 'c', 'go'].includes(id));
  await waitFor(() => others().length === 1, '贴回来了');
  assert.equal(w.here().go.href, `#element=${others()[0]}`, '指着它的链接跟过去了：是挪回去，不是新拷的一份');
});

test('随机对照：人看到的那一列和写的字，等于最后存下、交出去的', async (t) => {
  const count = {};
  const first = Number(process.env.MANY_SEED ?? 1);
  const rounds = Number(process.env.MANY_ROUNDS ?? 600);
  const w = await many(t);
  for (let seed = first; seed < first + rounds; seed += 1) {
    const r = random(seed);
    // 每轮从头来：画面上几样都在，没选、没写着的。
    useComments.setState({ adding: false, open: null, drafts: [] });
    useLookingBack.setState({ on: false });
    useSelection.getState().clear();
    w.world.threads.length = 0;
    w.world.deaf = false;
    const list = Object.keys(START).map((id) => ({ id, ...START[id] }));
    const put = (elements) => useBoard.setState({ board: { title: '', content: { elements } }, byId: new Map(elements.map((one) => [one.id, one])), order: new Map(elements.map((one, n) => [one.id, n])) });
    put(structuredClone(list));
    // 人那边的账：选着的、写着的几份（每份几样、什么字）、正在加减没有、哪份开着。
    const mine = { hand: [], notes: [], open: null, adding: false };
    const there = () => useBoard.getState().board.content.elements.map((one) => one.id);
    // 存的、交的是还在的那几样；一样也不在了，留着打头的。
    const saved = (ids) => { const left = ids.filter((id) => there().includes(id)); return (left.length > 0 ? left : ids.slice(0, 1)).sort(); };
    const column = () => (mine.adding && mine.open ? mine.open.ids : mine.hand);
    /** 加上新的几样：列里原来那样已经没了（全没了留着打头的），这时让开。 */
    const joined = (own, more) => (more.length > 0 ? [...own.filter((id) => there().includes(id)), ...more] : own);
    const setColumn = (ids) => { if (mine.adding && mine.open) mine.open.ids = ids; else mine.hand = ids; };
    const spots = { a: A, b: B, c: C, d: D, in: [90, 310] };
    let serial = 0;
    /** 白板一变，说着两处以上的就把没了的去掉；全没了留打头的。 */
    const sweep = (left) => { for (const one of new Set([...mine.notes, ...(mine.open ? [mine.open] : [])])) if (one.ids.length > 1) one.ids = one.ids.some((id) => left.includes(id)) ? one.ids.filter((id) => left.includes(id)) : one.ids.slice(0, 1); };
    const moves = {
      点一样: () => {
        const id = r.pick(Object.keys(spots).filter((one) => there().includes(one)));
        if (!id) return false;
        const own = column();
        if (mine.adding) {
          if (own.includes(id)) { if (!(mine.open && own.length === 1)) setColumn(own.filter((one) => one !== id)); } else setColumn(joined(own, [id]));
        } else mine.hand = [id];
        w.tap(spots[id]);
      },
      '⇧点': () => {
        const id = r.pick(Object.keys(spots).filter((one) => there().includes(one)));
        if (!id || mine.adding) return false;
        mine.hand = mine.hand.includes(id) ? mine.hand.filter((one) => one !== id) : [...mine.hand, id];
        w.tap(spots[id], { shiftKey: true });
      },
      框: () => {
        // 一行里连着的几张，箭头 tie 在 a、b 之间。
        const from = r.int(4), to = from + r.int(4 - from);
        const hit = ['a', 'b', 'c', 'd'].slice(from, to + 1).filter((id) => there().includes(id));
        if (['tie', 'a', 'b'].every((id) => there().includes(id)) && from <= 1) hit.push('tie');
        const shiftKey = !mine.adding && r.int(2) === 0;
        const keep = mine.adding ? column() : shiftKey ? mine.hand : [];
        const next = joined(keep, hit.filter((id) => !keep.includes(id)));
        w.drag([from * 140 - 15, 90], [to * 140 + 115, -30], { shiftKey });
        setColumn(next);
      },
      多选: () => {
        if (mine.open && mine.open.ids.length === 0) return false;
        mine.adding = true;
        if (mine.open) mine.hand = [];
        startMany();
      },
      完成: () => { if (!mine.adding) return false; mine.adding = false; w.press('完成'); },
      说一句: () => {
        if (mine.open || column().length === 0) return false;
        // 箭头排在最后。
        const ids = [...mine.hand.filter((id) => id !== 'tie'), ...mine.hand.filter((id) => id === 'tie')];
        const same = mine.notes.find((one) => saved(one.ids).join() === [...ids].sort().join());
        mine.open = same ?? { ids, text: '', serial: (serial += 1) };
        mine.adding = false;
        w.picks.say();
      },
      写: () => {
        if (!mine.open) return false;
        mine.open.text = `第${mine.open.serial}份${r.int(1000)}`;
        if (!mine.notes.includes(mine.open)) mine.notes.push(mine.open);
        w.type(mine.open.text);
      },
      放下: () => { if (!mine.open || mine.adding) return false; mine.open = null; useComments.getState().setDraft(null); },
      换一份: () => {
        if (mine.adding || mine.notes.length === 0) return false;
        const next = r.pick(mine.notes);
        const own = useComments.getState().drafts.find((one) => one.text === next.text);
        assert.ok(own, `第 ${next.serial} 份找不着了`);
        mine.open = next;
        useComments.getState().openDraft(own.id);
      },
      卡片上去掉头一处: () => {
        if (!mine.open || mine.adding) return false;
        const { places } = useComments.getState().open;
        if (mine.open.ids.length > 1) mine.open.ids = mine.open.ids.slice(1);
        w.picks.drop(places[0].id);
      },
      别人删: () => {
        // 一回删一样，或者把说着的几样一起删了。
        const all = mine.open && r.int(4) === 0 ? mine.open.ids : [r.pick(there())];
        if (there().length < 4 + all.length) return false;
        // 白板改了：选着的由同步那边收，写着的由批注那边收。
        mine.hand = mine.hand.filter((one) => !all.includes(one));
        sweep(there().filter((one) => !all.includes(one)));
        const left = useBoard.getState().board.content.elements.filter((one) => !all.includes(one.id));
        useSelection.getState().prune((one) => !all.includes(one));
        put(left);
      },
      别人挪: () => {
        const elements = useBoard.getState().board.content.elements.map((one) => (one.id === 'lock' || one.id === 'in' ? { ...one, x: one.x + r.int(5) } : { ...one, color: r.pick(['blue', 'green', 'pink']) }));
        sweep(there());
        put(elements);
      },
      看旧版本: () => { useLookingBack.setState({ on: true }); mine.adding = false; startMany(); assert.equal(useMany.getState().on, false); useLookingBack.setState({ on: false }); },
      没听到回音: async () => {
        if (!mine.open?.text || mine.adding) return false;
        w.world.deaf = true;
        await w.send();
        w.world.deaf = false;
        // 当场又改一处再交：交成的是改过的那几处。
        if (r.int(2) && mine.open.ids.length > 1) moves.卡片上去掉头一处();
        await moves.交();
      },
      交: async () => {
        if (!mine.open?.text || mine.adding) return false;
        const note = mine.open;
        assert.equal(await w.send(), true);
        const last = w.world.threads.at(-1);
        assert.deepEqual([about(last).sort(), last.messages[0].text], [saved(note.ids), note.text], `种子 ${seed}：交出去的`);
        mine.notes = mine.notes.filter((one) => one !== note);
        mine.open = null;
      },
    };
    const log = [];
    for (let step = 0; step < 60; step += 1) {
      const name = r.pick(Object.keys(moves));
      if ((await moves[name]()) === false) continue;
      log.push(name);
      count[name] = (count[name] ?? 0) + 1;
      const say = `种子 ${seed}：${log.join('、')}`;
      const { open, adding } = useComments.getState();
      assert.equal(adding, mine.adding, `${say}（在不在多选）`);
      assert.deepEqual([...w.column()].sort(), [...(mine.open ? mine.open.ids : mine.hand)].sort(), `${say}（那一列）`);
      assert.deepEqual(w.ids().sort(), [...mine.hand].sort(), `${say}（选中的）`);
      assert.deepEqual(open && [wholeIds(open.anchor), open.text], mine.open && [wholeIds(open.anchor), mine.open.text], `${say}（开着的）`);
      if (mine.open) assert.deepEqual([...wholeIds(open.anchor)].sort(), saved(mine.open.ids), `${say}（要存的那几样）`);
      const kept = useComments.getState().drafts.map((one) => [wholeIds(one.anchor).sort().join(), one.text]).sort();
      assert.deepEqual(kept, mine.notes.map((one) => [saved(one.ids).join(), one.text]).sort(), `${say}（没写完的几份）`);
      // 几样都对上了；谁排在头一个，照人在画面上看到的。
      mine.hand = w.ids();
      if (mine.open) mine.open.ids = open.places.flatMap((one) => wholeIds(one.anchor));
    }
  }
  if (process.env.MANY_ROUNDS) console.log(JSON.stringify(count));
  for (const [name, least] of Object.entries({ 点一样: 100, 框: 100, 多选: 60, 完成: 30, 说一句: 60, 写: 60, 换一份: 60, 别人删: 100, 卡片上去掉头一处: 40, 没听到回音: 20, 交: 20 })) {
    assert.ok((count[name] ?? 0) >= least * rounds / 300, `${name} 只有 ${count[name] ?? 0} 次`);
  }
});

// `startComments` 停掉时整个批注的一套都换新的，这份文件里拿着的就成了旧的：放在最后，不停它。
test('批注模式和加减不同时开着：加减一开始批注模式就让开，写着的那句话留着接着加', async (t) => {
  const mode = () => [useTool.getState().commentMode, useMany.getState().on, useComments.getState().adding];
  const orders = { 批注先接上: false, 加减先接上: true };
  for (const [name, first] of Object.entries(orders)) {
    await t.test(name, async (t) => {
      let w;
      if (first) { w = await many(t, ROW); startComments(); } else { startComments(); w = await many(t, ROW); }
      const writing = () => {
        useTool.getState().setCommentMode(true);
        w.picks.pick([placeOn('a')]);
        w.picks.say();
        w.type('先写半句');
        assert.deepEqual([w.open(), mode()], [['a', '先写半句'], [true, false, false]]);
      };
      // 卡片上的「再指一处」、底边的「多选」。
      for (const [way, go] of Object.entries({ 再指一处: () => w.picks.begin(), 多选: () => startMany() })) {
        writing();
        const { id } = useComments.getState().open;
        go();
        assert.deepEqual([mode(), w.open()], [[false, true, true], ['a', '先写半句']], way);
        w.tap(B);
        w.drag(...FRAME);
        assert.equal(w.picks.escape(), true);
        assert.deepEqual([mode(), w.open(), useComments.getState().open.id === id], [[false, false, false], ['a+b+c', '先写半句'], true], `${way}，回到卡片`);
        useComments.getState().setDraft(null);
        useComments.setState({ drafts: [] });
      }
      // 没写着话：给选着的几样加减。
      useSelection.getState().clear();
      w.tap(D);
      useTool.getState().setCommentMode(true);
      startMany();
      assert.deepEqual([mode(), w.picks.fromCard(), w.ids()], [[false, true, true], false, ['d']]);
      // 正在加减时进批注模式：加减退出来。
      useTool.getState().setCommentMode(true);
      assert.deepEqual(mode(), [true, false, false]);
      // 不是为了加减而离开的，没发的那句照旧收起来。
      writing();
      useTool.getState().setCommentMode(false);
      assert.deepEqual([w.open(), useComments.getState().drafts.map((one) => one.text)], [null, ['先写半句']]);
    });
  }
});
