// 「这一层」的拨杆拨到一半：松手、撤销、换层、按 Esc、系统收走、那一层没了，已经拨到的算不算、手上余下的算不算（image-editor/src/dials.ts）。
// 桌面、控件的单子都是真的，图层是假的一份（会撤销）。控件怎么报（editor-kit 的 TuneControls）照它的样子写在 `finger` 里：
// 取消和松手它都只说一声「松了」；被别的事打断以后手还按着，它照旧报数。真的指针在 scripts/image-steps-tone.mjs 里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDials, createFingers, escaped } from '../vendor/open-artifacts/packages/image-editor/src/dials.ts';
import { knobsOf } from '../vendor/open-artifacts/packages/image-editor/src/knobs.ts';
import { open, PIC } from './support/picture-desk.mjs';

const TONE = (light) => ({ kind: 'adjust', name: '调色', by: 'person', place: { in: null, ord: '7' }, adjust: { type: 'tone', light, contrast: 0, warm: 0, saturation: 0 } });

/** 一张图，两层调色，外加模块那样的撤销。上一步是把 `one` 的明暗从 0 拨到 10。 */
function page() {
  const it = open({ w: 1600, h: 1200 }, null, { one: TONE(0), two: TONE(0), pic: PIC([10, 10], [40, 30]) });
  const { desk, capability, put, docs, acts } = it, past = [], act = capability.act, held = [];
  capability.steps = () => ({ undo: past.length > 0 ? {} : null, redo: null });
  capability.act = (action) => {
    if (action.do !== 'undo') {
      past.push(docs());
      return act(action);
    }
    acts.push(action);
    const was = past.pop();
    for (const path of new Set([...was.keys(), ...docs().keys()])) if (was.get(path) !== docs().get(path)) put(path, was.get(path));
    return Promise.resolve({ version: 3 });
  };
  desk.hold({ picked: { id: 'one', p: null } });
  void desk.act({ do: 'set', layer: 'one', set: { 'adjust.light': 10 } });
  acts.length = 0;
  const knob = (id, item = 'adjust.light') => knobsOf(desk.still(id) ?? TONE(0), null, 1600).find(({ control }) => control.id === item);
  const fingers = createFingers(desk, (on) => held.push(on));
  let count = 0;
  /** 按着 `id` 那一层的一根，拨到几个数。 */
  function finger(id, item) {
    const dials = createDials({ desk, id, pressing: fingers.pressing }), pointerId = count += 1;
    let gone = false;
    return {
      down(value) { fingers.seen({ pointerId }); dials.hold(true); dials.input(knob(id, item), value); },
      to(value) { if (gone) return; fingers.seen({ pointerId }); dials.input(knob(id, item), value); },
      up: () => dials.hold(false),
      /** 系统收走了：我们先听见，控件自己那一声在后，往后它不再报数。 */
      cancel() { gone = true; fingers.lost({ pointerId }); dials.hold(false); },
    };
  }
  return { ...it, finger, held, light: (id = 'one') => docs().get(`layers/${id}`)?.adjust.light, dos: () => acts.map(({ do: what }) => what) };
}
/** 手离开以后什么都不留：不忙、外框回来了，再拨一下照常是一步。 */
function clean(it, id = 'one') {
  assert.deepEqual([it.desk.trial(), it.desk.busy(), it.desk.holding(), it.held.at(-1)], [null, false, false, false]);
  const [was, next] = [it.dos().length, it.finger(id)];
  next.down(77);
  next.up();
  assert.deepEqual([it.light(id), it.dos().length], [77, was + 1]);
}

test('松手：拨到这里的算一步，拨着的时候一步都没写', () => {
  const it = page(), hand = it.finger('one');
  hand.down(20);
  hand.to(35);
  assert.deepEqual([it.dos(), it.desk.layer('one').adjust.light, it.desk.trial().held, it.held], [[], 35, true, [true]]);
  hand.up();
  assert.deepEqual([it.dos(), it.light(), it.held], [['set'], 35, [true, false]]);
  clean(it);
});

test('按撤销：拨到这里的先算一步再退掉，回到没拨之前，上一步还在；手还按着也不再动，松手不多写', () => {
  const it = page(), hand = it.finger('one');
  hand.down(20);
  hand.to(35);
  it.desk.undo();
  assert.deepEqual([it.dos(), it.light()], [['set', 'undo'], 10]);
  hand.to(60);
  assert.equal(it.desk.trial(), null, '余下的不算');
  assert.equal(it.desk.layer('one').adjust.light, 10);
  hand.up();
  assert.deepEqual([it.dos(), it.light()], [['set', 'undo'], 10]);
  clean(it);
});

for (const [what, away] of Object.entries({
  换一层: ({ desk }) => desk.hold({ picked: { id: 'two', p: null } }),
  放下: ({ desk }) => desk.hold({}),
  按了别的钮: ({ desk }) => void desk.act({ do: 'set', layer: 'pic', set: { opacity: 0.5 } }),
})) {
  test(`${what}：拨到这里的算一步，写在按下的那一层；余下的不算`, () => {
    const it = page(), hand = it.finger('one');
    hand.down(20);
    hand.to(35);
    away(it);
    const after = it.dos();
    assert.deepEqual([it.light(), after[0], it.acts[0].layer], [35, 'set', 'one']);
    hand.to(60);
    hand.up();
    assert.deepEqual([it.light('one'), it.light('two'), it.dos(), it.desk.trial()], [35, 0, after, null]);
    clean(it);
  });
}

for (const [what, end] of Object.entries({
  按Esc: (it) => assert.equal(escaped(it.desk), true),
  系统收走这根手指: (it, hand) => hand.cancel(),
})) {
  test(`${what}：不要这一下，一步都没写，选中的还选着`, () => {
    const it = page(), hand = it.finger('one');
    hand.down(20);
    hand.to(35);
    end(it, hand);
    assert.deepEqual([it.dos(), it.light(), it.desk.layer('one').adjust.light, it.desk.hand.get().picked?.id], [[], 10, 10, 'one']);
    hand.to(60);
    hand.up();
    assert.deepEqual([it.dos(), it.light(), it.desk.trial()], [[], 10, null]);
    clean(it);
  });
}
test('两根手指各按一根：后来的接过去，前一根拨到的算一步；系统收走的是前一根，后来的那一下不受影响', () => {
  const it = page(), [first, second] = [it.finger('one'), it.finger('one', 'adjust.contrast')];
  first.down(20);
  second.down(30);
  assert.deepEqual([it.dos(), it.light()], [['set'], 20]);
  first.cancel();
  assert.deepEqual(it.desk.trial()?.set, { 'adjust.contrast': 30 });
  second.up();
  assert.deepEqual([it.dos(), it.docs().get('layers/one').adjust.contrast], [['set', 'set'], 30]);
  clean(it);
});
test('没按着时按 Esc：照旧放下选中的；再按就没什么可放的', () => {
  const it = page();
  assert.deepEqual([escaped(it.desk), it.desk.hand.get().picked, escaped(it.desk)], [true, null, false]);
});

test('那一层被别处删了：这一下没了，不写也不乱说；同一个编号又回来的是另一层，也不接着动', () => {
  const it = page(), hand = it.finger('one');
  hand.down(20);
  hand.to(35);
  it.put('layers/one', null);
  hand.to(40);
  it.put('layers/one', TONE(5));
  hand.to(60);
  hand.up();
  assert.deepEqual([it.dos(), it.said, it.light(), it.desk.trial()], [[], [], 5, null]);
  clean(it);
});

test('按着没动、回到原处：一步都不多', () => {
  const it = page(), hand = it.finger('one');
  hand.down(20);
  hand.to(10);
  hand.up();
  assert.deepEqual(it.dos(), []);
  clean(it);
});

test('键盘拨的不是手上的一下：停下来才算一步，撤销先算完再退', () => {
  const it = page(), keys = it.finger('one');
  keys.to(11);
  keys.to(12);
  assert.deepEqual([it.dos(), it.desk.trial().held, it.held], [[], false, []]);
  it.desk.undo();
  assert.deepEqual([it.dos(), it.light()], [['set', 'undo'], 10]);
});
