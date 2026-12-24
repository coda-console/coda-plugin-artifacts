// 看着面板效果时人拖了几样：记下拖前拖后画着的样子交给算法，只在拖的那几样还在放下的地方时带上。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, changeElements, panel, useBoard, useSelection } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';

const { arrangedOn, droppedOf, placesIn } = await editorSource()('whiteboard-editor/src/collab/arranged');

const at = (x, y, more) => ({ x, y, w: 100, h: 100, ...more });
const of = (entries) => new Map(Object.entries(entries));

test('挪了位置的才算拖的：改大小、转了角度、新出现的、没有位置的都不算；选着的一样都没动就不是人拖的', () => {
  const before = of({ a: at(0, 0), b: at(10, 0), c: at(20, 0), d: at(30, 0), arrow: {} });
  const now = of({ a: at(5, 0), b: at(10, 0, { w: 120 }), c: at(20, 9, { turn: 15 }), d: at(30, 7), e: at(1, 1), arrow: {} });
  assert.deepEqual(droppedOf(before, now, ['a']), { a: { x: 5, y: 0 }, d: { x: 30, y: 7 } });
  assert.equal(droppedOf(before, now, ['b']), null);
  assert.equal(droppedOf(before, now, []), null);
  assert.equal(droppedOf(before, before, ['a']), null);
});

test('整组对得上记过的某一处才带上；同样的两份回答同一个对象', () => {
  const arrangement = { before: { a: at(0, 0) }, after: { a: at(5, 0) }, places: [{ a: { x: 5, y: 0 }, b: { x: 1, y: 1 } }, { a: { x: 9, y: 0 }, b: { x: 1, y: 1 } }] };
  const docs = (a, b = { x: 1, y: 1 }) => ({ docs: { 'elements/a': a, ...(b ? { 'elements/b': b } : {}) }, boxes: {} });
  for (const [a, b, carried] of [[{ x: 5, y: 0 }, undefined, true], [{ x: 9, y: 0 }, undefined, true], [{ x: 7, y: 0 }, undefined, false], [{ x: 5, y: 0 }, null, false], [{ x: 5, y: 0 }, { x: 2, y: 1 }, false]]) {
    const artifact = docs(a, b);
    const made = arrangedOn(artifact, arrangement);
    assert.equal('arranged' in made, carried, JSON.stringify([a, b]));
    assert.equal(arrangedOn(artifact, arrangement), made);
  }
  const artifact = docs({ x: 5, y: 0 });
  assert.equal(arrangedOn(artifact, undefined), artifact);
  assert.notEqual(arrangedOn(artifact, { ...arrangement }), arrangedOn(artifact, arrangement), '换了一次拖动就是另一个对象');
  assert.equal(placesIn(['a', 'z'], artifact.docs), null);
  assert.deepEqual(placesIn(['a'], artifact.docs), { a: { x: 5, y: 0 } });
});

test('随机：和笨办法算的一样', () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    let state = seed * 7919;
    const random = (n) => (state = (state * 48271) % 2147483647) % n;
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const element = () => at(random(3), random(3), { w: 100 + random(2), turn: random(2) });
    const before = of(Object.fromEntries(ids.filter(() => random(5) > 0).map((id) => [id, element()])));
    const now = of(Object.fromEntries(ids.filter(() => random(5) > 0).map((id) => [id, random(2) && before.has(id) ? { ...before.get(id), x: random(3), y: random(3) } : element()])));
    const selected = ids.filter(() => random(3) === 0);
    const moved = [];
    for (const [id, is] of now) {
      const was = before.get(id);
      if (was && was.w === is.w && was.turn === is.turn && `${was.x},${was.y}` !== `${is.x},${is.y}`) moved.push([id, { x: is.x, y: is.y }]);
    }
    const want = moved.some(([id]) => selected.includes(id)) ? Object.fromEntries(moved) : null;
    assert.deepEqual(droppedOf(before, now, selected), want, `seed ${seed}`);

    const places = Array.from({ length: 1 + random(2) }, () => Object.fromEntries(ids.filter(() => random(3) === 0).map((id) => [id, { x: random(2), y: 0 }])));
    const docs = Object.fromEntries(ids.filter(() => random(5) > 0).map((id) => [`elements/${id}`, { x: random(2), y: 0 }]));
    const holds = places.some((one) => Object.keys(one).every((id) => docs[`elements/${id}`] && docs[`elements/${id}`].x === one[id].x));
    assert.equal('arranged' in arrangedOn({ docs, boxes: {} }, { before: {}, after: {}, places }), holds, `seed ${seed}`);
  }
});

// 带着拖过的样子算：e3 摆在放下处右边 100×几倍再加 7；没带就照现在的位置，不加。
const COMPUTE = `(inputs, artifact) => { const from = artifact.arranged ? artifact.arranged.after.e3 : artifact.boxes.e3; return [{ op: "update", path: "elements/e3", patch: { x: from.x + 100 * inputs.times + (artifact.arranged ? 7 : 0) } }]; }`;

test('真的面板：拖完按放下处重算；挪回去、撤销了就不带；采纳以后撤回采纳再调还认这次拖动', async (t) => {
  const env = await adoptPage(t, { compute: COMPUTE });
  const view = await env.open();
  const real = () => useBoard.getState().byId.get('e3').x;
  const move = (x) => changeElements((elements) => elements.map((element) => (element.id === 'e3' ? { ...element, x } : element)));
  const drawn = () => view.effect()?.['elements/e3']?.x;
  const start = real();
  await view.turn(2);
  assert.equal(drawn(), start + 200);

  const drop = async (x) => {
    const grab = panel.grabbed();
    useSelection.setState({ ids: ['e3'] });
    move(x);
    panel.open.dropped(grab);
    await view.quiet();
  };
  await drop(start + 1000);
  assert.equal(drawn(), start + 1207, '算法拿到了这次拖动');
  move(start + 40);
  await view.quiet();
  assert.equal(drawn(), start + 240, '又挪过了：那次拖动不作数');
  move(start + 1000);
  await view.quiet();
  assert.equal(drawn(), start + 1207, '挪回放下处又作数');

  await view.adopt();
  await view.quiet();
  assert.equal(real(), start + 1207);
  await view.turn(3);
  assert.equal(drawn(), start + 1307, '从放下处起算，拖动还带着');
  view.undo();
  await view.quiet();
  assert.equal(real(), start + 1000);
  await view.turn(4);
  assert.equal(drawn(), start + 1407, '撤回采纳以后还认这次拖动');

  panel.open.reset();
  await view.turn(5);
  assert.equal(drawn(), start + 1500, '还原以后那次拖动不带了');
  await drop(start + 900);
  assert.equal(drawn(), start + 1407);
  panel.forgetPanels([env.proposal]);
  await view.turn(6);
  assert.equal(drawn(), start + 1500, '记下的拖动跟着面板一起忘掉');
});
