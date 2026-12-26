// 采纳之后的撤销和再调，连同步和撤销栈都是真的（support/adopt-page.mjs）：边上的几种情况逐条写明，随机的见 view-adopt-random.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, core, LOOKUP, panel } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { hurry } from './support/rounds.mjs';

const note = (x, more = {}) => ({ type: 'note', x, y: 0, w: 160, h: 120, text: '便签', color: 'yellow', ...more });
const LONG = '长长的一行\n'.repeat(30);
const shape = (x, more = {}) => ({ type: 'shape', kind: 'rect', x, y: 2000, w: 200, h: 50, text: LONG, ...more });
const BOARD = { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400) };
// b 的横坐标乘上倍数：在采纳后的样子上再算就会叠上去。
const GAP = '(inputs, artifact) => [{ op: "update", path: "elements/b", patch: { x: artifact.docs["elements/b"].x * inputs.times } }]';
const patch = (id, fields) => ({ op: 'update', path: `elements/${id}`, patch: fields });
const change = (id, fields) => (elements) => elements.map((element) => (element.id === id ? { ...element, ...fields } : element));

test('别的窗口第一次采纳，白板到了、方案列表还没刷新：再调从采纳前算', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  const release = env.hold('/proposals');
  await env.window(2, [patch('b', { x: 400 })]);
  await waitFor(() => view.doc.value().content.elements.find(({ id }) => id === 'b').x === 400, '白板到了');
  await view.turn(3);
  assert.equal(view.effect()['elements/b'].x, 600);
  await view.adopt();
  assert.equal((await env.docs())['elements/b'].x, 600);
  release();
});

test('别的窗口采纳了另一档，这一页还停在自己采纳的那档、还没听说，人拨到的正是现在停的地方：留在人拨的那档，从采纳前算', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  const x = async () => (await env.docs())['elements/b'].x;
  await view.turn(2);
  await view.adopt();
  await view.quiet();
  assert.equal(await x(), 400);
  const release = env.hold('/proposals');
  await env.window(3, [patch('b', { x: 600 })]);
  await waitFor(() => view.docs()['elements/b'].x === 600, '白板到了');
  assert.deepEqual([view.state().inputs, view.state().adopted], [{ times: 2 }, { times: 2 }], '采纳的消息先到了，摆的不是要查的先后');
  await view.turn(2);
  assert.deepEqual([view.state().inputs, view.effect()?.['elements/b']?.x], [{ times: 2 }, 400]);
  release();
  await waitFor(() => view.state().last.inputs.times === 3, '听说了别的窗口采纳的');
  await view.quiet();
  assert.deepEqual([view.state().inputs, view.state().adopted, view.effect()['elements/b'].x], [{ times: 2 }, { times: 3 }, 400]);
  assert.equal(await x(), 600);
  await view.adopt();
  assert.equal(await x(), 400);
  view.undo();
  await view.quiet();
  assert.equal(await x(), 600);
});

test('别的窗口采纳后，方案列表和采纳记录都还没读到：先不画，读到了从采纳前算', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  const releases = [env.hold('/proposals'), env.hold('/adoptions')];
  await env.window(2, [patch('b', { x: 400 })]);
  await waitFor(() => view.doc.value().content.elements.find(({ id }) => id === 'b').x === 400, '白板到了');
  await view.turn(3, { patient: false });
  assert.equal(view.effect(), null);
  assert.match(view.state().problem, /还没读到/);
  for (const release of releases) release();
  await waitFor(() => view.effect(), '算出来');
  assert.equal(view.effect()['elements/b'].x, 600);
});

test('采纳写成后重读一直没回，人改了一笔又撤销：补进来的那一步在它原来的位置，能重做', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  view.edit(change('a', { text: '采纳之前改的' }));
  await view.quiet();
  t.after(hurry(150));
  await view.turn(2);
  view.cut();
  const release = env.hold('/commit');
  const adopting = view.adopt();
  await waitFor(async () => (await env.docs())['elements/b'].x === 400, '模块写成');
  const read = await view.resync();
  release();
  await adopting;
  assert.equal(view.doc.caughtUp(), false);
  view.edit(change('c', { text: '新打的字一' }));
  view.edit(change('c', { text: '新打的字二' }));
  view.undo();
  assert.equal(view.history().redoDepth, 1);
  read();
  await view.quiet();
  assert.equal(view.history().redoDepth, 1);
  const texts = async () => (await view.quiet(), Object.values(await env.docs()).flatMap((doc) => (doc.type ? [doc.type === 'note' ? [doc.text, doc.x] : doc.text] : [])));
  const landed = await texts();
  assert.deepEqual(landed, [['采纳之前改的', 0], ['便签', 400], ['新打的字一', 400]]);
  view.undo();
  assert.deepEqual(await texts(), [['采纳之前改的', 0], ['便签', 400], ['便签', 400]]);
  view.undo();
  assert.deepEqual(await texts(), [['采纳之前改的', 0], ['便签', 200], ['便签', 400]]);
  view.undo();
  assert.deepEqual(await texts(), [['便签', 0], ['便签', 200], ['便签', 400]]);
  for (let step = 0; step < 4; step += 1) view.redo();
  assert.deepEqual(await texts(), [['采纳之前改的', 0], ['便签', 400], ['新打的字二', 400]]);
  assert.equal(view.history().canRedo, false);
});

const NEW = `(inputs) => (inputs.times > 1 ? [{ op: "set", path: "elements/n", data: ${JSON.stringify(shape(0))} }] : [])`;
for (const edited of [false, true]) {
  test(`面板新建的长文字形状，编辑器按文字撑高${edited ? '、又随别的编辑存进了文件' : ''}：撤销后没了，重做又有`, async (t) => {
    const env = await adoptPage(t, { compute: NEW, elements: BOARD });
    const view = await env.open();
    await view.turn(2);
    await view.adopt();
    await view.quiet();
    assert.ok(view.shown().elements.find(({ id }) => id === 'n').h > 500);
    if (edited) {
      view.edit(change('a', { text: '改了别的' }));
      await view.quiet();
      assert.ok((await env.docs())['elements/n'].h > 500);
      view.undo();
    }
    view.undo();
    await view.quiet();
    assert.equal((await env.docs())['elements/n'], undefined);
    view.redo();
    await view.quiet();
    assert.equal((await env.docs())['elements/n'].text, LONG);
  });
}

for (const reload of [false, true]) {
  test(`采纳把形状改矮、撑高的又存进了文件${reload ? '，重新载入' : ''}：再调不叠加`, async (t) => {
    const compute = '(inputs, artifact) => [{ op: "update", path: "elements/s", patch: { h: 50, x: artifact.docs["elements/s"].x * inputs.times } }]';
    const env = await adoptPage(t, { compute, elements: { ...BOARD, 'elements/s': shape(100, { h: 60 }) } });
    let view = await env.open();
    await view.turn(2);
    await view.adopt();
    view.edit(change('a', { text: '改了别的' }));
    await view.quiet();
    assert.ok((await env.docs())['elements/s'].h > 500);
    if (reload) view = await env.open();
    await view.turn(3);
    assert.equal(view.effect()['elements/s'].x, 300);
    assert.equal(view.state().adopted.times, 2);
  });
}

test('撤销采纳只写它改过的：别的形状撑高的大小不写进文件', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: { ...BOARD, 'elements/s': shape(100) } });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  view.undo();
  await view.quiet();
  const docs = await env.docs();
  assert.deepEqual([docs['elements/b'].x, docs['elements/s'].h], [200, 50]);
});

test('采纳新贴的贴纸，它贴着的便签后来被别人挪了、贴纸跟着走：撤销后贴纸没了', async (t) => {
  const compute = '(inputs) => [{ op: "set", path: "elements/k", data: { type: "sticker", x: 40, y: 40, size: 48, art: "star", on: ["a", 0, 0, 40, 40] } }]';
  const env = await adoptPage(t, { compute, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  await env.others(patch('a', { x: 1000 }));
  await waitFor(() => view.shown().elements.find(({ id }) => id === 'k').x === 1040, '贴纸跟过去');
  view.undo();
  await view.quiet();
  assert.equal((await env.docs())['elements/k'], undefined);
});

test('采纳挪了一个的层级、改了它的字，别人后来只改它的字：撤销后层级退回，字留着', async (t) => {
  const compute = `(inputs) => [{ op: "update", path: "elements/c", patch: { text: "采纳的字" } }, { op: "update", path: "board/meta", patch: { order: ["c", "a", "b"] } }]`;
  const env = await adoptPage(t, { compute, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  await env.others(patch('c', { text: '别人后来的字' }));
  await view.quiet();
  view.undo();
  await view.quiet();
  const docs = await env.docs();
  assert.deepEqual([docs['board/meta'].order, docs['elements/c'].text], [['a', 'b', 'c'], '别人后来的字']);
  view.redo();
  await view.quiet();
  assert.deepEqual((await env.docs())['board/meta'].order, ['c', 'a', 'b']);
});

test('采纳挪了一个的层级，别人后来给另外两个换了先后：再调还是从采纳前算，别人的先后留着', async (t) => {
  const compute = `(inputs, artifact) => [{ op: "update", path: "elements/c", patch: { x: artifact.docs["elements/c"].x * inputs.times } }, { op: "update", path: "board/meta", patch: { order: ["c", ...artifact.docs["board/meta"].order.filter((id) => id !== "c")] } }]`;
  const env = await adoptPage(t, { compute, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  await env.others({ op: 'update', path: 'board/meta', patch: { order: ['c', 'b', 'a'] } });
  await view.quiet();
  await view.turn(3);
  await view.adopt();
  const docs = await env.docs();
  assert.deepEqual([docs['elements/c'].x, docs['board/meta'].order], [1200, ['c', 'b', 'a']]);
});

// ---------- 撤销栈：先占住位置，晚些放进去 ----------

for (const reload of [false, true]) {
  test(`先后采纳两次，第二次只多挪了层级，别人后来又挪了它${reload ? '，重新载入' : ''}：控件停在第二次的取值`, async (t) => {
    const compute = `(inputs, artifact) => {
      const order = artifact.docs["board/meta"].order.filter((id) => id !== "b");
      order.splice(inputs.times, 0, "b");
      return [{ op: "update", path: "elements/a", patch: { text: "改过" } }, { op: "update", path: "board/meta", patch: { order } }];
    }`;
    const env = await adoptPage(t, { compute, elements: { ...BOARD, 'elements/d': note(600), 'elements/e': note(800), 'elements/f': note(1000) } });
    let view = await env.open();
    for (const times of [2, 5]) {
      await view.turn(times);
      await view.adopt();
      await view.quiet();
    }
    await env.others({ op: 'update', path: 'board/meta', patch: { order: ['b', 'a', 'c', 'd', 'e', 'f'] } });
    if (reload) view = await env.open();
    await view.quiet();
    assert.deepEqual(view.state().adopted, { times: 5 });
  });
}

for (const by of ['自己撤销', '别人放回去']) {
  test(`采纳只把一个和邻居换了层级，${by}：控件回默认，再调从现在算、不多挪一次`, async (t) => {
    const compute = `(inputs, artifact) => {
      const order = artifact.docs["board/meta"].order.slice();
      const at = order.indexOf("b");
      order.splice(at, 1);
      order.splice(at + inputs.times, 0, "b");
      return [{ op: "update", path: "board/meta", patch: { order } }];
    }`;
    const env = await adoptPage(t, { compute, elements: { ...BOARD, 'elements/d': note(600), 'elements/e': note(800) } });
    const view = await env.open();
    await view.turn(1);
    await view.adopt();
    await view.quiet();
    assert.deepEqual(view.state().adopted, { times: 1 });
    if (by === '自己撤销') view.undo();
    else await env.others({ op: 'update', path: 'board/meta', patch: { order: ['a', 'b', 'c', 'd', 'e'] } });
    await view.quiet();
    assert.equal(view.state().adopted, null);
    if (by !== '自己撤销') {
      // 已经放回去了，撤销就不再动它。
      view.undo();
      await view.quiet();
      assert.deepEqual((await env.docs())['board/meta'].order, ['a', 'b', 'c', 'd', 'e']);
    }
    await view.turn(2);
    assert.deepEqual(view.effect()['board/meta'].order, ['a', 'c', 'd', 'b', 'e']);
  });
}

test('先后采纳三次，中间那次把一个元素调回了原样，最后一次在别的窗口：别人改那个元素不算动过采纳', async (t) => {
  const compute = `(inputs, artifact) => {
    const { b, c } = { b: artifact.docs["elements/b"], c: artifact.docs["elements/c"] };
    return [{ op: "update", path: "elements/b", patch: { color: inputs.times === 2 ? "blue" : "yellow" } }, { op: "update", path: "elements/c", patch: { x: c.x + inputs.times * 10 } }];
  }`;
  const env = await adoptPage(t, { compute, elements: BOARD });
  const view = await env.open();
  await env.window(2, [patch('b', { color: 'blue' }), patch('c', { x: 420 })]);
  await view.quiet();
  await view.turn(3);
  await view.adopt();
  await view.quiet();
  await env.window(4, [patch('c', { x: 440 })]);
  await view.quiet();
  assert.deepEqual(view.state().adopted, { times: 4 });
  await env.others(patch('b', { x: 5000 }));
  await view.quiet();
  assert.deepEqual(view.state().adopted, { times: 4 });
  await view.turn(5);
  assert.equal(view.effect()['elements/c'].x, 450);
});

test('采纳的字被别人改过：撤销、重做都不动它；别人又改回采纳的字，再撤销照样退回采纳前', async (t) => {
  const env = await adoptPage(t, { compute: "(inputs) => (inputs.times > 1 ? [{ op: 'update', path: 'elements/a', patch: { text: '采纳的字' } }] : [])", elements: BOARD });
  const view = await env.open();
  const words = async () => (await view.quiet(), (await env.docs())['elements/a'].text);
  await view.turn(2);
  await view.adopt();
  await view.quiet();
  await env.others(patch('a', { text: '别人写的' }));
  await view.quiet();
  view.undo();
  assert.equal(await words(), '别人写的');
  view.redo();
  assert.equal(await words(), '别人写的');
  await env.others(patch('a', { text: '采纳的字' }));
  await view.quiet();
  // 板上正是采纳写的样子，没有别人的内容会丢。
  view.undo();
  assert.equal(await words(), '便签');
});

test('占住的位置：之后做的、撤销的、重做的都不动；中间没动过就和平常记一步一样', () => {
  const made = (limit) => {
    const history = core.createCommandHistory(limit);
    const log = [];
    const step = (label) => ({ label, do: () => log.push(`+${label}`), undo: () => log.push(`-${label}`) });
    const undoAll = () => {
      log.length = 0;
      while (history.canUndo()) history.undo();
      return log.map((one) => one.slice(1)).join('');
    };
    return { history, step, undoAll };
  };
  const play = (script, limit) => {
    const { history, step, undoAll } = made(limit);
    const places = {};
    // 界面上的撤销、重做按钮只听通知：每一步之后，通知过的样子要和实际的一样。
    const state = () => [history.canUndo(), history.canRedo(), history.redoDepth()];
    let told = state();
    history.subscribe(() => { told = state(); });
    for (const [what, name] of script.split(' ').map((one) => [one[0], one.slice(1)])) {
      if (what === '.') history.seed(step(name));
      if (what === '[') places[name] = history.reserve();
      if (what === '{') places[name] = history.reserve(() => true); // 改动已经在白板上
      if (what === '!') places[name](null);
      if (what === ']') places[name](step(name));
      if (what === '<') history.undo();
      if (what === '>') history.redo();
      assert.deepEqual(told, state(), `${script}：${what}${name} 之后`);
    }
    return [undoAll(), history.waiting().map(({ label }) => label).join('')];
  };
  // 撤销到底的先后。
  assert.equal(play('.a [X ]X')[0], 'Xa');
  assert.equal(play('.a .b < [X ]X')[0], 'Xa'); // 平常：新动作清掉重做
  assert.equal(play('.a [X .b .c < ]X')[0], 'bXa');
  assert.equal(play('.a [X .b .c < ]X > ')[0], 'cbXa');
  assert.equal(play('.a .b [X < < ]X')[0], 'X'); // 撤过了那个位置：它还在白板上，算最后做的
  assert.equal(play('.a .b [X < < ]X > >')[0], 'baX');
  assert.equal(play('.a .b [X < .c ]X')[0], 'cXa');
  assert.equal(play('.a [X [Y .b ]X ]Y')[0], 'bYXa');
  assert.equal(play('.a [X [Y .b ]Y ]X')[0], 'bYXa');
  assert.equal(play('.a [X .b .c .d ]X', 3)[0], 'dcb'); // 到了步数上限，最早的先走
  assert.equal(play('[X .b ]X')[0], 'bX');
  // 改动已经在白板上：撤销等它有着落，不越过它退更早的。
  assert.deepEqual(play('.a {X < ]X'), ['a', 'Xa']);
  assert.equal(play('.a {X < < ]X')[1], 'Xa');
  assert.equal(play('.a {X < !X')[1], 'a'); // 不是它：照平常退
  assert.equal(play('.a {X !X')[0], 'a');
  assert.equal(play('.a {X < > ]X')[0], 'Xa'); // 重做取消了等着的撤销
  assert.equal(play('.a {X < .b ]X')[0], 'bXa'); // 之后又做了一步：那次撤销不算了
  assert.equal(play('.a {X < .b < ]X')[0], 'Xa');
  assert.equal(play('.a {X [Y < ]X ]Y')[0], 'Ya'); // 还没到白板上的照旧越过
  assert.equal(play('{X < < < > ]X')[0], 'X'); // 等着的不多过能撤的步数
  // 等着的时候上面又占了一个（堵着的另一次也要查）：重做照样取消；查清了照样退，不越过上面那个。
  assert.equal(play('.a {X < {Y > !Y ]X')[0], 'Xa');
  assert.equal(play('.a {X < {Y > ]X !Y')[0], 'Xa');
  assert.deepEqual(play('.a {X < {Y ]X !Y'), ['a', 'Xa']);
  assert.deepEqual(play('.a {X < {Y !Y ]X'), ['a', 'Xa']);
  assert.equal(play('.a {X < {Y ]X ]Y')[1], 'YXa');
  assert.equal(play('.a .b {X < {Y ]Y < ]X')[0], 'Xba'); // 上面那个成了一步：下面等着的不算了，不会多退
});

/* ---------- 几笔采纳重叠、改绑的贴纸、重读期间的先后 ---------- */

// `slow`：第一笔写成了、改动也到了这一页，回答却等第二笔的闸挂上了才出模块。扣住的只能是它自己的闸，不是后挂的那个。
for (const later of [false, true]) for (const slow of [false, true]) {
  test(`两块面板先后采纳，回执${later ? '倒着' : '按先后'}到${slow ? '，第一笔的出模块就晚了' : ''}：先撤掉后采纳的`, { timeout: 20_000 }, async (t) => {
    const set = (id, text) => `(inputs) => (inputs.times > 1 ? [{ op: "update", path: "elements/${id}", patch: { text: "${text}" } }] : [])`;
    const env = await adoptPage(t, { compute: set('a', '第一笔'), second: set('b', '第二笔'), elements: BOARD });
    const view = await env.open();
    const texts = async () => (await view.quiet(), [(await env.docs())['elements/a'].text, (await env.docs())['elements/b'].text]);
    const answers = [];
    const adoptions = [];
    const second = Promise.withResolvers();
    if (slow) env.linger(second.promise);
    for (const [id, text] of [['a', '第一笔'], ['b', '第二笔']]) {
      if (id === 'b') view.swap();
      await view.turn(2);
      answers.push(env.hold('/commit'));
      if (id === 'b') second.resolve();
      adoptions.push(view.adopt());
      await waitFor(() => view.shown().elements.find((one) => one.id === id).text === text, `${text}到了编辑器`);
      await env.sleep(20);
    }
    assert.equal(view.places(), 2);
    for (const [turn, index] of (later ? [1, 0] : [0, 1]).entries()) {
      answers[index]();
      await adoptions[index];
      assert.equal(view.places(), 1 - turn, '放一笔只到一笔');
    }
    assert.deepEqual(await texts(), ['第一笔', '第二笔']);
    view.undo();
    assert.deepEqual(await texts(), ['第一笔', '便签']);
    view.undo();
    assert.deepEqual(await texts(), ['便签', '便签']);
    view.redo();
    assert.deepEqual(await texts(), ['第一笔', '便签']);
  });
}

test('没采纳成（白板刚变、写不进去）：占的位置归还，不留在撤销栈里', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  view.cut();
  await env.others(patch('b', { x: 300 })); // 这一页没听到，依据对不上
  await view.adopt();
  assert.equal(view.places(), 0);
  assert.equal(view.history().canUndo, false);
});

test('采纳的取值在盘上读不出来了：照样算采纳过，控件回默认，再调从采纳前算', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  let view = await env.open();
  await view.turn(2);
  await view.adopt();
  await view.quiet();
  env.forget();
  view = await env.open();
  await view.quiet();
  assert.deepEqual([view.state().adopted, view.state().inputs, view.state().dirty], [{}, { times: 1 }, false]);
  assert.deepEqual([view.state().last.inputs, view.state().last.version], [{}, panel.useProposals.getState().version]);
  await view.turn(3);
  assert.equal(view.effect()['elements/b'].x, 600);
  await view.adopt();
  view.undo();
  await view.quiet();
  assert.equal((await env.docs())['elements/b'].x, 400);
  assert.deepEqual([view.state().adopted, view.state().inputs], [{}, { times: 1 }]);
});

/* ---------- 回答丢了，直到总时限：不确定写进去没有 ---------- */

/** 采纳 2 倍而回答都丢了；人先在 a 上改过一步。`stuck`：模块取面板等它。回答 { env, view, outage, xs(), known() }：known 等到弄清了。 */
async function unsure(t, commits, { lookups, stuck, bridge, ...more } = {}) {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD, ...more });
  const view = await env.open();
  view.edit(change('a', { text: '采纳之前改的' }));
  await view.quiet();
  await view.turn(2);
  const outage = env.outage(commits, { lookups, bridge });
  env.stick(stuck);
  await view.adopt();
  assert.equal(view.state().busy, false);
  return {
    env, view, outage,
    /** a 的字、b 和 c 的横坐标。 */
    now: async () => {
      await view.quiet();
      const docs = await env.docs();
      return [docs['elements/a'].text, docs['elements/b'].x, docs['elements/c'].x];
    },
    async known() {
      outage.over();
      await waitFor(() => view.places() === 0 && !(view.state().unsure > 0), '弄清了');
    },
  };
}
const MINE = '采纳之前改的';

test('采纳写成了、回执一直没拿到：查到之后和平常一样，撤销退的正是它，再调从采纳前算；没有重交', async (t) => {
  const { env, view, now, known } = await unsure(t, 'written');
  const sent = env.sent();
  await known();
  assert.deepEqual(await now(), [MINE, 400, 400]);
  assert.deepEqual([view.state().adopted, view.state().inputs, view.state().dirty, view.state().news], [{ times: 2 }, { times: 2 }, false, null]);
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
  view.redo();
  assert.deepEqual(await now(), [MINE, 400, 400]);
  await view.turn(3);
  assert.equal(view.effect()['elements/b'].x, 600);
  assert.equal(env.sent(), sent);
  view.undo();
  view.undo();
  assert.deepEqual(await now(), ['便签', 200, 400]);
});

test('采纳没写成、回执一直没拿到：查清了归还占位，说没写进去，再点一次照样采纳', async (t) => {
  const { env, view, now, known } = await unsure(t, 'never');
  assert.equal(view.places(), 1);
  assert.equal(view.state().problem, null);
  const sent = env.sent();
  await known();
  assert.equal(env.sent(), sent);
  assert.equal(view.state().news, '刚才那次没写进去，可以再点「采纳」');
  assert.equal(view.effect()['elements/b'].x, 400);
  assert.deepEqual(await now(), [MINE, 200, 400]);
  await view.adopt();
  assert.deepEqual(await now(), [MINE, 400, 400]);
  // 白板越过了没写成的那次的依据：再查最后一次。
  await waitFor(() => view.places() === 0, '补查有着落');
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
  view.undo();
  assert.deepEqual(await now(), ['便签', 200, 400]);
  assert.equal(view.history().canUndo, false);
});

test('不确定而回执暂时读不到：接着等；白板已经是采纳后的样子，这时再调也不叠加', async (t) => {
  const { view, now, known } = await unsure(t, 'written', { lookups: 'first' });
  await waitFor(() => view.effect() && Object.keys(view.effect()).length === 0, '效果和白板一样了');
  assert.equal(view.places(), 1);
  assert.equal(view.state().ready, false);
  await view.turn(3);
  assert.equal(view.effect()['elements/b'].x, 600);
  await known();
  // 人已经拨到别处：控件不动，效果照旧，只说一声。
  assert.deepEqual([view.state().inputs, view.state().adopted, view.state().dirty, view.state().news], [{ times: 3 }, { times: 2 }, true, '刚才那次已经写进去了']);
  await view.adopt();
  assert.deepEqual(await now(), [MINE, 600, 400]);
  view.undo();
  assert.deepEqual(await now(), [MINE, 400, 400]);
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
});

test('不确定而版本记录整个读不到：不拿采纳后的样子往上叠，说还没读到；读到了接着算，撤销那一步也在', async (t) => {
  const { view, now, known } = await unsure(t, 'written');
  await waitFor(() => view.doc.value().content.elements.find(({ id }) => id === 'b').x === 400, '白板跟上');
  await view.turn(3, { patient: false });
  assert.equal(view.effect(), null);
  assert.match(view.state().problem, /还没读到/);
  assert.equal(view.places(), 1);
  await known();
  await waitFor(() => view.effect(), '算出来');
  assert.equal(view.effect()['elements/b'].x, 600);
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
});

test('点了采纳马上又拨：控件锁着，写进去的是点的那一档；写完再拨是新的一次', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  const going = view.adopt();
  view.move({ times: 3 });
  assert.deepEqual([view.state().busy, view.state().inputs], [true, { times: 2 }]);
  await going;
  await view.quiet();
  assert.equal((await env.docs())['elements/b'].x, 400);
  view.move({ times: 3 });
  assert.deepEqual([view.state().inputs, view.state().dirty], [{ times: 3 }, true]);
});

for (const [commits, x] of [['written', 400], ['never', 200]]) {
  const went = commits === 'written' ? '写成了' : '没写成';
  test(`不确定（其实${went}）的时候接着改、撤销、重做：各步都在原来的位置`, async (t) => {
    const { view, now, known } = await unsure(t, commits);
    view.edit(change('c', { x: 900 }));
    view.edit(change('c', { x: 950 }));
    view.undo();
    view.redo();
    view.undo();
    assert.equal(view.history().redoDepth, 1);
    await known();
    assert.deepEqual(await now(), [MINE, x, 900]);
    // 没写成的，自己的改动一存白板就越过了它的依据：再查最后一次。
    await waitFor(() => view.places() === 0, '补查有着落');
    assert.equal(view.history().redoDepth, 1);
    view.undo();
    assert.deepEqual(await now(), [MINE, x, 400]);
    view.undo();
    assert.deepEqual(await now(), [commits === 'written' ? MINE : '便签', 200, 400]);
    while (view.history().canRedo) view.redo();
    assert.deepEqual(await now(), [MINE, x, 950]);
  });

  test(`不确定（其实${went}）的时候关掉面板，弄清了再打开；模块还重启过`, async (t) => {
    const { env, view, now, known } = await unsure(t, commits);
    view.swap(null);
    await env.restart();
    await known();
    view.swap(false);
    assert.deepEqual(await now(), [MINE, x, 400]);
    if (commits === 'written') {
      assert.deepEqual([view.state().inputs, view.state().dirty], [{ times: 2 }, false]);
      view.undo();
      assert.deepEqual(await now(), [MINE, 200, 400]);
    } else {
      assert.equal(view.state().news, '刚才那次没写进去，可以再点「采纳」');
      await view.adopt();
      assert.deepEqual(await now(), [MINE, 400, 400]);
    }
  });

  if (commits === 'never') {
    test('不确定（其实没写成）弄清以后，重开面板时版本记录一时读不到：「没写进去」那句还在，读到了也还在，拨一下才收', async (t) => {
      const { env, view, known } = await unsure(t, commits);
      view.swap(null);
      await known();
      const lost = '刚才那次没写进去，可以再点「采纳」';
      const release = env.hold(/\/(adoptions|operations\/[^/]+)$/, { before: true });
      view.swap(false);
      await waitFor(() => view.state().problem, '等不及了', 8000);
      assert.match(view.state().problem, /还没读到/);
      assert.equal(view.state().news, lost);
      release();
      await waitFor(() => view.state().problem === null && view.effect(), '读到了、算出来');
      assert.equal(view.state().news, lost);
      // 那句先说出来了，之后内容又变、效果重算：还在。
      view.edit(change('c', { x: 950 }));
      await view.quiet();
      await waitFor(() => view.idle() && view.effect(), '照新内容算过');
      assert.equal(view.state().news, lost);
      view.move({ times: 3 });
      assert.equal(view.state().news, null);
    });
  }

  test(`不确定（其实${went}）的时候又点一次采纳：只成一笔，一步退回`, async (t) => {
    const { view, now, outage, known } = await unsure(t, commits);
    outage.over(); // 第一笔还没查到，第二笔已经发了
    if (view.state().ready) await view.adopt();
    await known();
    assert.deepEqual(await now(), [MINE, 400, 400]);
    assert.deepEqual([view.state().adopted, view.state().dirty], [{ times: 2 }, false]);
    view.undo();
    assert.deepEqual(await now(), [MINE, 200, 400]);
    view.undo();
    assert.deepEqual(await now(), ['便签', 200, 400]);
    assert.equal(view.history().canUndo, false);
  });

  test(`两块面板先后采纳，先的那次不确定（其实${went}）：各退各的`, async (t) => {
    const second = '(inputs) => (inputs.times > 1 ? [{ op: "update", path: "elements/c", patch: { x: 1000 * inputs.times } }] : [])';
    const { env, view, outage, now, known } = await unsure(t, commits, { second });
    await waitFor(async () => view.doc.value().content.elements.find(({ id }) => id === 'b').x === x, '白板跟上');
    // 第一笔还查不到，第二笔正常写成。
    outage.over();
    const again = env.outage('through');
    view.swap();
    await view.turn(2);
    await view.adopt();
    assert.equal(view.places(), 1);
    again.over();
    await known();
    assert.deepEqual(await now(), [MINE, x, 2000]);
    view.undo();
    assert.deepEqual(await now(), [MINE, x, 400]);
    view.undo();
    assert.deepEqual(await now(), [commits === 'written' ? MINE : '便签', 200, 400]);
  });
}

test('替身断着线又换一种断法，放开后换的那次，提交的时限就是原来的：回执晚一点到，不会当成不确定', async (t) => {
  const { env, view } = await unsure(t, 'written');
  env.outage('through').over();
  await waitFor(() => view.places() === 0 && !(view.state().unsure > 0), '弄清了');
  const release = env.hold('/commit');
  await view.turn(3);
  const adopting = view.adopt();
  await waitFor(async () => (await env.docs())['elements/b'].x === 600, '写成了');
  await env.sleep(200); // 断线时缩到 40 毫秒
  assert.deepEqual([view.places(), view.state().unsure], [1, 0]);
  release();
  await adopting;
  assert.deepEqual([view.places(), view.state().adopted], [0, { times: 3 }]);
});

for (const [commits, went, left] of [['written', '写成了', [MINE, 400, 400]], ['never', '没写成', [MINE, 200, 400]]]) {
  test(`桥接层拿自己的 502 换掉了回执（其实${went}）：不当没写，查清了才收尾`, async (t) => {
    const { env, view, now, known } = await unsure(t, commits, { bridge: true });
    assert.deepEqual([view.places(), view.state().unsure, view.state().problem], [1, 1, null]);
    const sent = env.sent();
    await known();
    assert.equal(env.sent(), sent);
    assert.deepEqual(await now(), left);
    if (commits === 'never') {
      assert.equal(view.state().news, '刚才那次没写进去，可以再点「采纳」');
      await view.adopt();
      assert.deepEqual(await now(), [MINE, 400, 400]);
      // 白板越过了没写成的那次的依据：再查最后一次。
      await waitFor(() => view.places() === 0, '补查有着落');
    }
    view.undo();
    assert.deepEqual(await now(), [MINE, 200, 400]);
    view.undo();
    assert.deepEqual(await now(), ['便签', 200, 400]);
  });
}

test('模块写成之后、后面的步骤抛了没料到的错，回的是 internal：查到写成了，照样一步退回', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  await view.turn(2);
  let thrown = 0;
  const leave = await env.env.buffer.connect(env.id, {}, { send: ({ type }) => { if (type === 'change' && !thrown++) throw new Error('没料到'); }, end() {} });
  await view.adopt();
  leave();
  assert.equal(thrown, 1);
  await waitFor(() => view.places() === 0 && !(view.state().unsure > 0), '弄清了');
  await view.quiet();
  assert.deepEqual([view.state().adopted, view.state().problem, env.sent()], [{ times: 2 }, null, 1]);
  assert.equal((await env.docs())['elements/b'].x, 400);
  view.undo();
  await view.quiet();
  assert.equal((await env.docs())['elements/b'].x, 200);
});

test('提交到了模块，卡在取面板（还没进队列）：查回执等着它，写成了照样一步退回，不先说没写进去', async (t) => {
  const gate = Promise.withResolvers();
  const { env, view, now, known, outage } = await unsure(t, 'slow', { stuck: gate.promise });
  outage.over();
  await env.sleep(700); // 头一次查的回答够来几遍了
  assert.deepEqual([view.places(), view.state().unsure, view.state().news], [1, 1, null]);
  gate.resolve();
  await known();
  assert.deepEqual([view.state().adopted, view.state().dirty], [{ times: 2 }, false]);
  assert.deepEqual(await now(), [MINE, 400, 400]);
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
});

test('提交堵在路上，查过说没写进去之后才落进去：补上撤销的那一步', async (t) => {
  const { view, outage, now, known } = await unsure(t, 'late');
  await known();
  assert.equal(view.history().canUndo, true);
  assert.equal(view.state().news, '刚才那次没写进去，可以再点「采纳」');
  await outage.deliver();
  await waitFor(() => view.state().adopted?.times === 2 && !view.state().dirty && view.places() === 0, '认出来了');
  assert.deepEqual(await now(), [MINE, 400, 400]);
  view.undo();
  assert.deepEqual(await now(), [MINE, 200, 400]);
});

/** 提交堵在路上、查过一次说没有；人先在 a 上改过一步。`arrived()`：迟到的改动已经在这一页的白板上（一到就回答，这时查回执还没有回答）。 */
async function lateCommit(t) {
  const made = await unsure(t, 'late');
  await made.known();
  const { env, view, outage } = made;
  assert.deepEqual([view.places(), view.history().canUndo, view.state().news], [0, true, '刚才那次没写进去，可以再点「采纳」']);
  return {
    ...made,
    deliver: async () => assert.equal(await outage.deliver(), true, '迟到的提交该写得进去'),
    async arrived() {
      const until = performance.now() + 3000;
      while (view.docs()['elements/b'].x !== 400) {
        assert.ok(performance.now() < until, '迟到的改动没到这一页');
        await new Promise(setImmediate);
      }
    },
    /** 撤销栈正好是「自己改的、采纳」：从采纳撤销过（`undone`）或没撤销过开始，撤销、重做、撤销到底都对。 */
    async inOrder({ undone = false } = {}) {
      await waitFor(() => view.places() === 0, '有了着落');
      const { now } = made;
      if (!undone) {
        assert.deepEqual(await now(), [MINE, 400, 400]);
        view.undo();
      }
      assert.deepEqual(await now(), [MINE, 200, 400]);
      view.redo();
      assert.deepEqual(await now(), [MINE, 400, 400]);
      view.undo();
      view.undo();
      assert.deepEqual(await now(), ['便签', 200, 400]);
      assert.deepEqual([view.history().canUndo, view.history().redoDepth], [false, 2]);
      view.redo();
      view.redo();
      assert.deepEqual(await now(), [MINE, 400, 400]);
    },
    sent: env.sent(),
  };
}

for (const [what, gone] of [
  ['原来的批注删了', async (env) => (await env.discard(), [])],
  ['面板换成了新的', async (env) => [(await env.renew()).proposal]],
]) {
  test(`说没写进去之后提交才落进去，面板列表刷新前${what}：撤销退的照样是采纳，不给没了的面板留状态`, async (t) => {
    const { env, view, deliver, arrived, inOrder } = await lateCommit(t);
    const list = env.hold('/proposals', { before: true });
    await deliver();
    await arrived();
    const left = await gone(env);
    list();
    await waitFor(() => view.listed().join() === left.join(), '列表刷新了');
    view.swap(null);
    await inOrder();
    assert.ok(!view.kept().includes(env.proposal), '没了的面板还留着状态');
  });
}

for (const [what, gone] of [
  ['批注删了', (env) => env.discard()],
  ['面板换成了新的', (env) => env.renew()],
]) {
  test(`采纳过的面板，${what}：它的采纳不再留着；迟到的试算也不给它写回任何东西`, async (t) => {
    const env = await adoptPage(t, { compute: GAP, elements: BOARD });
    const view = await env.open();
    await view.turn(2);
    await view.adopt();
    await view.quiet();
    const { book } = panel.open.deps;
    assert.equal(book.of(env.proposal).length, 1);
    // 重新打开：试算压着，到面板没了之后才有回答。
    view.swap(null);
    const { proposals } = globalThis.__adoptPage.session;
    const { compute } = proposals;
    const gate = Promise.withResolvers();
    let tried = 0;
    proposals.compute = async (...given) => {
      const effect = await compute(...given);
      tried += 1;
      await gate.promise;
      return effect;
    };
    view.swap(false);
    await waitFor(() => tried > 0, '开始试算');
    await gone(env);
    await waitFor(() => !view.listed().includes(env.proposal), '列表刷新了');
    assert.equal(book.of(env.proposal).length, 0);
    view.swap(null);
    const kept = () => panel.useProposals.getState().panels[env.proposal];
    await env.sleep(500); // 等试算的时限过了
    const before = kept();
    gate.resolve();
    await env.sleep(100);
    assert.equal(kept(), before);
    assert.equal(book.of(env.proposal).length, 0);
  });
}

for (const [when, answered] of [['查回执还没有回答', false], ['查清之后', true]]) {
  test(`说没写进去之后提交才落进去，改动到了、面板列表还没刷新，${when}按一次撤销：退的是采纳，更早的编辑不动`, async (t) => {
    const { env, view, deliver, arrived, inOrder } = await lateCommit(t);
    t.after(env.hold('/proposals', { before: true }));
    const lookup = answered ? () => {} : env.hold(LOOKUP);
    await deliver();
    await arrived();
    if (answered) await waitFor(() => view.places() === 0, '查清了');
    view.undo();
    if (!answered) {
      await env.sleep(100);
      assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x], [MINE, 400], '结果出来之前什么都不退');
    }
    lookup();
    await waitFor(() => view.docs()['elements/b'].x === 200, '退掉采纳');
    await inOrder({ undone: true });
  });
}

test('迟到的提交一直没来、别人改了白板：查一次就了结，不多一步撤销，不再说一遍，也不再查', async (t) => {
  const { env, view, now, outage } = await lateCommit(t);
  const [asked, seen] = [env.asked(), view.watch()];
  await env.others(patch('c', { x: 900 }));
  await waitFor(() => env.asked() > asked && view.places() === 0, '查过了');
  await env.others(patch('c', { x: 901 }));
  assert.deepEqual(await now(), [MINE, 200, 901]);
  assert.equal(await outage.deliver(), false, '依据变了，再到也写不进去');
  await env.sleep(100);
  assert.equal(env.asked(), asked + 1);
  assert.deepEqual(seen.filter(([, , unsure]) => unsure > 0), []);
  assert.deepEqual(seen.filter(([news]) => /没写进去/.test(news)), []);
  assert.deepEqual([view.history().canUndo, view.history().redoDepth, view.places()], [true, 0, 0]);
  view.undo();
  assert.deepEqual(await now(), ['便签', 200, 901]);
  assert.equal(view.history().canUndo, false);
});

test('说「没有」的时候白板早就变过了：不用再等，也不再查', async (t) => {
  const { env, view, known } = await unsure(t, 'late');
  await env.others(patch('c', { x: 900 }));
  await known();
  const asked = env.asked();
  await env.others(patch('c', { x: 901 }));
  await view.quiet();
  assert.equal(env.asked(), asked);
});

test('查回执的「没有」还在路上，提交落了进去、改动先到：不当没写进去，撤销退的是采纳', async (t) => {
  const { env, view, outage } = await unsure(t, 'late', { lookups: false });
  // 前几次查还没到总时限就问过了也无妨：扣住的是模块已经答了「没有」、还没到这一页的那一次。
  const lookup = env.hold(LOOKUP);
  await waitFor(() => env.asked() > 0, '查了');
  await env.sleep(50);
  assert.equal(await outage.deliver(), true);
  await waitFor(() => view.docs()['elements/b'].x === 400, '改动到了');
  assert.equal(view.places(), 1);
  const seen = view.watch();
  lookup();
  await waitFor(() => view.places() === 0 && !(view.state().unsure > 0), '弄清了');
  await view.quiet();
  assert.deepEqual(seen.filter(([news]) => /没写进去/.test(news)), []);
  view.undo();
  await view.quiet();
  assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x], [MINE, 200]);
});

test('断线时迟到的提交落了进去：重连、重读时版本跳着走，照样认得', async (t) => {
  const { env, view, deliver, arrived, inOrder } = await lateCommit(t);
  t.after(env.hold('/proposals', { before: true }));
  view.cut();
  await deliver();
  await env.others(patch('c', { y: 77 }));
  (await view.resync())();
  await arrived();
  view.undo();
  await waitFor(() => view.docs()['elements/b'].x === 200, '退掉采纳');
  await inOrder({ undone: true });
});

for (const [how, before] of [
  ['编辑器重读白板', (view) => view.reread()],
  ['自己写同一个元素的回执', (view) => view.edit(change('b', { text: '自己后来改的' }))],
]) {
  test(`事件流还没到，迟到的改动先随${how}到了白板：这时按撤销也不退更早的编辑`, async (t) => {
    const { env, view, deliver, arrived } = await lateCommit(t);
    t.after(env.hold('/proposals', { before: true }));
    view.cut('stream');
    await deliver();
    await before(view);
    await arrived();
    view.undo();
    assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x], [MINE, 400]);
    (await view.resync())(); // 流续上了
    await waitFor(() => view.docs()['elements/b'].x === 200, '退掉采纳');
    assert.equal(view.docs()['elements/a'].text, MINE);
    view.redo();
    assert.equal(view.docs()['elements/b'].x, 400);
    assert.equal(view.docs()['elements/a'].text, MINE);
  });
}

test('平常的采纳也一样：改动先到、回执还没到时按撤销，等回执到了退的是采纳', async (t) => {
  const env = await adoptPage(t, { compute: GAP, elements: BOARD });
  const view = await env.open();
  view.edit(change('a', { text: MINE }));
  await view.quiet();
  await view.turn(2);
  const answer = env.hold('/commit');
  const adopting = view.adopt();
  await waitFor(() => view.docs()['elements/b'].x === 400, '改动到了');
  assert.equal(view.history().canUndo, true);
  view.undo();
  assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x], [MINE, 400]);
  answer();
  await adopting;
  await view.quiet();
  assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x, view.state().adopted], [MINE, 200, null]);
  view.redo();
  await view.quiet();
  assert.deepEqual([view.docs()['elements/b'].x, view.state().adopted], [400, { times: 2 }]);
});

for (const [what, edited] of [['之前改过一步', true], ['撤销栈原本是空的', false]]) {
  test(`等回执的时候，撤销、重做按钮跟着亮、灭（${what}）：按了撤销能用重做取消，再按一次撤销就等到退掉采纳`, async (t) => {
    const env = await adoptPage(t, { compute: GAP, elements: BOARD });
    const view = await env.open();
    if (edited) view.edit(change('a', { text: MINE }));
    await view.quiet();
    await view.turn(2);
    const buttons = () => [view.history().canUndo, view.history().canRedo];
    assert.deepEqual(buttons(), [edited, false]);
    const answer = env.hold('/commit');
    const adopting = view.adopt();
    await waitFor(() => view.docs()['elements/b'].x === 400, '改动到了');
    await waitFor(() => view.history().canUndo, '撤销亮了');
    assert.deepEqual(buttons(), [true, false]);
    view.undo();
    assert.deepEqual(buttons(), [true, true]);
    view.redo();
    assert.deepEqual(buttons(), [true, false]);
    view.undo();
    assert.equal(view.docs()['elements/b'].x, 400);
    answer();
    await adopting;
    await view.quiet();
    assert.deepEqual([view.docs()['elements/a'].text, view.docs()['elements/b'].x], [edited ? MINE : '便签', 200]);
    assert.deepEqual([...buttons(), view.history().redoDepth], [edited, true, 1]);
  });
}

const host = (x) => note(x, { w: 300, h: 300 });
const star = (on, x = 40) => ({ type: 'sticker', x, y: 40, size: 48, art: 'star', on: [on, 0, 0, x, 40] });
const HOSTS = { 'elements/a': host(0), 'elements/b': host(0) };

test('采纳新建的贴纸，别人原地改绑到另一个元素：撤销留着它', async (t) => {
  const env = await adoptPage(t, { compute: `(inputs) => (inputs.times > 1 ? [{ op: "set", path: "elements/k", data: ${JSON.stringify(star('a'))} }] : [])`, elements: HOSTS });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  await env.others(patch('k', { on: ['b', 0, 0, 40, 40] }));
  await view.quiet();
  view.undo();
  await view.quiet();
  assert.equal((await env.docs())['elements/k']?.on[0], 'b');
});

test('采纳挪了贴纸，宿主后来被别人挪走、贴纸跟着走：撤销退回采纳前贴的地方，还跟着宿主', async (t) => {
  const compute = `(inputs, artifact) => {
    const x = 40 + inputs.times * 10;
    return [{ op: "update", path: "elements/s", patch: { x, on: ["a", 0, 0, x, 40] } }];
  }`;
  const env = await adoptPage(t, { compute, elements: { ...BOARD, 'elements/s': { type: 'sticker', x: 40, y: 40, size: 48, art: 'star', on: ['a', 0, 0, 40, 40] } } });
  const view = await env.open();
  await view.turn(3);
  await view.adopt();
  await env.others(patch('a', { x: 5000 }));
  await view.quiet();
  const at = () => view.shown().elements.find(({ id }) => id === 's').x;
  assert.equal(at(), 5070);
  view.undo();
  await view.quiet();
  assert.equal(at(), 5040);
  view.redo();
  await view.quiet();
  assert.equal(at(), 5070);
});

test('采纳把宿主和贴纸一起挪了，宿主后来被别人挪了竖向：撤销后贴纸还在宿主上原来的地方', async (t) => {
  const compute = `(inputs, artifact) => {
    const x = 1000 * inputs.times;
    return [{ op: "update", path: "elements/a", patch: { x } }, { op: "update", path: "elements/s", patch: { x: x + 90, on: ["a", x, 0, x + 90, 40] } }];
  }`;
  const env = await adoptPage(t, { compute, elements: { ...BOARD, 'elements/s': { type: 'sticker', x: 40, y: 40, size: 48, art: 'star', on: ['a', 0, 0, 40, 40] } } });
  const view = await env.open();
  await view.turn(3);
  await view.adopt();
  await env.others(patch('a', { y: 700 }));
  await view.quiet();
  const at = () => ['a', 's'].map((one) => view.shown().elements.find(({ id }) => id === one)).map(({ x, y }) => [x, y]);
  assert.deepEqual(at(), [[3000, 700], [3090, 740]]);
  view.undo();
  await view.quiet();
  assert.deepEqual(at(), [[0, 700], [40, 740]]);
  view.redo();
  await view.quiet();
  assert.deepEqual(at(), [[3000, 700], [3090, 740]]);
});

test('采纳挪了贴纸，别人原地改绑：撤销不把它挪回去', async (t) => {
  const env = await adoptPage(t, { compute: `(inputs) => (inputs.times > 1 ? [{ op: "update", path: "elements/k", patch: { x: 140, on: ["a", 0, 0, 140, 40] } }] : [])`, elements: { ...HOSTS, 'elements/k': star('a') } });
  const view = await env.open();
  await view.turn(2);
  await view.adopt();
  await env.others(patch('k', { on: ['b', 0, 0, 140, 40] }));
  await view.quiet();
  view.undo();
  await view.quiet();
  const { x, on } = (await env.docs())['elements/k'];
  assert.deepEqual([x, on], [140, ['b', 0, 0, 140, 40]]);
});

const order = async (env) => (await env.docs())['board/meta'].order;
const LAYER = '(inputs) => (inputs.times > 1 ? [{ op: "update", path: "board/meta", patch: { order: ["c", "a", "b"] } }] : [])';
const without = (id) => (elements) => elements.filter((one) => one.id !== id);
const add = (id, x) => (elements) => [...elements, core.normalizeElement({ id, ...note(x) })];
for (const [name, edit, during, settled] of [
  ['在最上面新建', add('new', 600), ['c', 'a', 'b', 'new'], ['c', 'a', 'b', 'new']],
  ['删掉一个', without('a'), ['c', 'b'], ['c', 'b']],
  // 真动了先后的：读到之前不发，读到了只挪自己动过的那个。
  ['把一个挪到最上面', (elements) => [...without('a')(elements), elements.find(({ id }) => id === 'a')], ['c', 'a', 'b'], ['c', 'b', 'a']],
  ['一次新建两个，编号倒着', (elements) => add('m1', 800)(add('m2', 600)(elements)), ['c', 'a', 'b', 'm1', 'm2'], ['c', 'a', 'b', 'm2', 'm1']],
]) {
  test(`采纳换了先后、这一页还在重读，人${name}：采纳的先后留着`, async (t) => {
    const env = await adoptPage(t, { compute: LAYER, elements: BOARD });
    const view = await env.open();
    t.after(hurry(150));
    await view.turn(2);
    view.cut();
    const release = env.hold('/commit');
    const adopting = view.adopt();
    await waitFor(async () => (await order(env)).join() === 'c,a,b', '模块写成');
    const read = await view.resync();
    release();
    await adopting;
    view.edit(edit);
    await env.sleep(700); // 攒一批、发出去的时间都过了
    assert.deepEqual(await order(env), during);
    read();
    await view.quiet();
    assert.deepEqual(await order(env), settled);
    view.undo(); // 自己的那一步
    await view.quiet();
    view.undo(); // 采纳
    await view.quiet();
    assert.deepEqual(await order(env), ['a', 'b', 'c']);
  });
}

/** 删掉 e3 的采纳：白板连带删掉箭头 e6，模块再改绘制顺序，面板交的改动里没有那一处；版本详情一直读不到，顺序只能由编辑器自己规整出来。 */
async function removal(t) {
  const env = await adoptPage(t, { compute: '(inputs) => (inputs.times > 1 ? [{ op: "delete", path: "elements/e3" }] : [])' });
  const view = await env.open();
  const before = await order(env);
  await view.turn(2);
  assert.deepEqual(Object.keys(view.effect()).sort(), ['elements/e3', 'elements/e6']);
  env.block(/\/history\/\d+$/);
  return { env, view, before, after: before.filter((id) => id !== 'e3' && id !== 'e6') };
}

test('采纳连带改了绘制顺序、版本详情读不到：拨回默认再采纳，回到原来的层级', async (t) => {
  const { env, view, before, after } = await removal(t);
  await view.adopt();
  await view.quiet();
  assert.deepEqual(await order(env), after);
  await view.turn(1);
  await view.adopt();
  await view.quiet();
  assert.deepEqual(await order(env), before);
});

test('采纳连带改了绘制顺序、版本详情读不到，回执到时还有一笔无关的编辑没存完：撤销那一步不等它', async (t) => {
  const { env, view, before, after } = await removal(t);
  const receipt = env.hold('/commit');
  const adopting = view.adopt();
  await waitFor(() => !view.docs()['elements/e3'], '采纳到了这一页');
  const save = env.hold('/write', { before: true });
  view.edit(change('e4', { x: 700 }));
  receipt();
  await waitFor(() => view.places() === 0, '撤销那一步放进去', 3000);
  assert.ok(view.doc.getSnapshot().pending > 0, '那笔编辑还没存完');
  save();
  await adopting;
  await view.quiet();
  assert.deepEqual(await order(env), after);
  view.undo();
  view.undo();
  await view.quiet();
  assert.deepEqual(await order(env), before);
  assert.ok((await env.docs())['elements/e3']);
});

test('别人换了先后、这一页还没听到，人在最上面新建：不把先后盖回去', async (t) => {
  const env = await adoptPage(t, { compute: LAYER, elements: BOARD });
  const view = await env.open();
  view.cut();
  await env.others({ op: 'update', path: 'board/meta', patch: { order: ['b', 'c', 'a'] } });
  view.edit(add('new', 600));
  await waitFor(async () => (await env.docs())['elements/new'], '写进去');
  assert.deepEqual(await order(env), ['b', 'c', 'a', 'new']);
});

test('在别人换过的先后上重做自己的调整：只挪自己动过的，最上面的还在最上面', () => {
  const list = (text) => [...text];
  for (const [base, mine, theirs, want] of [
    ['abc', 'abcn', 'bca', 'bcan'], // 新建在最上面
    ['abcd', 'acdb', 'dabc', 'dacb'], // 挪到最上面
    ['abcd', 'dabc', 'bacd', 'dbac'], // 挪到最下面
    ['abcde', 'acdbe', 'eabcd', 'eacdb'], // 挪到中间：跟着没动过的邻居
    ['abcd', 'acd', 'dabc', 'dac'], // 删掉的不带回来
    ['abc', 'cab', 'abcx', 'cabx'], // 别人新加的留着
    ['abc', 'abc', 'cba', 'cba'],
  ]) assert.equal(core.rebaseOrder(list(base), list(mine), list(theirs)).join(''), want, `${base} → ${mine}，现在 ${theirs}`);
  assert.equal(core.orderImplied(['a', 'x', 'b'], ['a', 'b', 'm', 'n']), true);
  assert.equal(core.orderImplied(['a', 'b'], ['a', 'b', 'n', 'm']), false);
  assert.equal(core.orderImplied(['a', 'b'], ['b', 'a']), false);
});

test('撤销栈：几个占位不管按什么顺序填、中间撤销重做过几步，都保持先后；不要的占位不留痕迹', () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const fill of orders) for (const missing of [null, 0, 1, 2]) for (const between of ['', 'u', 'ur', 'us', 'uur']) for (const at of [0, 1, 2]) {
    const history = core.createCommandHistory();
    const step = (label) => ({ label, do() {}, undo() {} });
    history.seed(step('x'));
    history.seed(step('y'));
    const places = [0, 1, 2].map(() => history.reserve());
    fill.forEach((index, turn) => {
      if (turn === at) for (const one of between) one === 'u' ? history.undo() : one === 'r' ? history.redo() : history.seed(step('s'));
      places[index](index === missing ? null : step(String(index)));
    });
    const labels = [];
    while (history.canUndo()) (history.undo(), labels.unshift(history.waiting().at(-1).label));
    const kept = labels.filter((label) => label >= '0' && label <= '9');
    assert.deepEqual(kept, [...kept].sort(), `${fill} 缺 ${missing} 中间 ${between}@${at}：${labels}`);
    if (at === 0) assert.equal(kept.length, missing === null ? 3 : 2);
    if (at === 0 && between === 'us') assert.equal(labels.at(-1), 's');
  }
});
