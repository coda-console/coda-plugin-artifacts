// 采纳以后人又动过，再拨（editor-kit 的 dials/）：旋钮停在原处，拨的是「从停处到拨到处」这一段，落在现在的样子上。
// 真的工具、真的宿主、真的 three；图片的几行在 image-adopt-more.test.mjs，打乱了来的在 three-d-adopt-random.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { near, open } from './support/three-d-page.mjs';

const slider = (id, value = 0, min = 0, max = 2) => ({ id, kind: 'slider', label: id, min, max, step: 0.01, value });
const red = { id: 'red', kind: 'toggle', label: '染红', value: false };
/** 抬高、染红；放大；转：各是一块面板。 */
const UP = { controls: [slider('up'), red] };
const BIG = { controls: [slider('big', 1)], compute: ({ seat }) => `(inputs, artifact, kit) => kit.scale('${seat}', inputs.big)` };
const TURN = { controls: [slider('turn', 0, 0, 180)], compute: ({ seat }) => `(inputs, artifact, kit) => (inputs.turn ? kit.turn('${seat}', 'y', inputs.turn) : [])` };

/** 存着的这一件：抬了多少、转到几度、几倍、什么颜色。 */
const kept = async (it, part = it.seat) => {
  const { move = [0, 0, 0], rotate = [0, 0, 0], scale = 1, paint } = (await it.edited())[part] ?? {};
  return { move, up: move[1], turn: rotate[1], big: scale, color: paint?.[0]?.color };
};
/** 眼前盖着的这一件。 */
const seen = (it, part = it.seat) => {
  const { move = [0, 0, 0], rotate = [0, 0, 0], scale = 1, paint } = it.desk.shown().get(part);
  return { move, up: move[1], turn: rotate[1], big: scale, color: paint?.[0]?.color };
};
const all = (it) => JSON.stringify([...it.desk.shown()]);
/** 拨开再拨回停着的地方：和拨以前一模一样，采纳点不着。 */
async function awayAndBack(it, away) {
  const was = all(it), rest = it.panel.state().inputs;
  await it.dial(away);
  assert.notEqual(all(it), was, '拨开了');
  await it.dial(Object.fromEntries(Object.keys(away).map((id) => [id, rest[id]])));
  assert.equal(all(it), was, '拨回停处，和现在一模一样');
  assert.equal(it.panel.state().ready, false, '采纳点不着');
}

test('抬高 0.5 采纳，人再抬 0.3：旋钮停在 0.8，拨到 0.81 就是高 0.81，不叠', async (t) => {
  const it = await open(t, UP);
  await it.dial({ up: 0.5 });
  await it.adopt();
  await it.hand({ move: [0, 0.8, 0] });
  assert.equal(it.panel.state().inputs.up, 0.8);
  await awayAndBack(it, { up: 1.2 });
  await it.dial({ up: 0.81 });
  await it.adopt();
  assert.ok(near((await kept(it)).up, 0.81), JSON.stringify(await kept(it)));
});

test('抬高带染红采纳，人改成蓝：再拨高度，还是蓝', async (t) => {
  const it = await open(t, UP);
  await it.dial({ up: 0.5, red: true });
  await it.adopt();
  await it.hand({ paint: { 0: { color: '#2244cc' } } });
  await awayAndBack(it, { up: 1 });
  await it.dial({ up: 0.51 });
  assert.deepEqual([near(seen(it).up, 0.51), seen(it).color], [true, '#2244cc']);
  await it.adopt();
  const { up, color } = await kept(it);
  assert.deepEqual([near(up, 0.51), color], [true, '#2244cc']);
});

test('放大 1.2 采纳，人抬高 0.1：拨到 1.21，抬的那 0.1 还在', async (t) => {
  const it = await open(t, BIG);
  await it.dial({ big: 1.2 });
  await it.adopt();
  const { move } = await kept(it);
  assert.ok(move[1] > 0, '放大连带写了位置（底不动）');
  await it.hand({ move: [move[0], move[1] + 0.1, move[2]] });
  await awayAndBack(it, { big: 1.5 });
  await it.dial({ big: 1.21 });
  await it.adopt();
  const now = await kept(it);
  assert.ok(near(now.big, 1.21), JSON.stringify(now));
  assert.ok(near(now.up, move[1] * (0.21 / 0.2) + 0.1, 1e-3), `从 ${move[1]} 抬到 ${now.up}`);
});

test('放大 1.2 采纳，谁也没动：拨到 1.3 再拨回 1.2，和现在一模一样', async (t) => {
  const it = await open(t, BIG);
  await it.dial({ big: 1.2 });
  await it.adopt();
  await awayAndBack(it, { big: 1.3 });
});

test('转 45 度采纳，人再转 30：拨到 46 是 76 度', async (t) => {
  const it = await open(t, TURN);
  await it.dial({ turn: 45 });
  await it.adopt();
  await it.hand({ rotate: [0, 75, 0] });
  assert.equal(it.panel.state().inputs.turn, 45, '旋钮停在原处');
  await awayAndBack(it, { turn: 60 });
  await it.dial({ turn: 46 });
  await it.adopt();
  assert.ok(near((await kept(it)).turn, 76, 1e-2), JSON.stringify(await kept(it)));
});

test('采纳了又撤掉：当没采纳过；人后来自己抬的不退，旋钮从头拨', async (t) => {
  const it = await open(t, UP);
  await it.dial({ up: 0.5 });
  await it.adopt();
  await it.undo();
  assert.deepEqual([it.panel.state().adopted, it.panel.state().inputs.up], [null, 0]);
  await it.dial({ up: 0.2 });
  assert.ok(near(seen(it).up, 0.2));
  it.panel.reset();
  await it.hand({ move: [0, 0.3, 0] });
  assert.deepEqual([it.panel.state().adopted, it.panel.state().inputs.up], [null, 0], '不认成采纳还在');
  await it.dial({ up: 0.1 });
  assert.ok(near(seen(it).up, 0.4), `从抬了 0.3 的现在起再抬 0.1：${seen(it).up}`);
  await it.adopt();
  assert.ok(near((await kept(it)).up, 0.4));
});

test('采纳、撤、重做，人再抬 0.3：和没撤过一样，拨到 0.81 就是高 0.81', async (t) => {
  const it = await open(t, UP);
  await it.dial({ up: 0.5 });
  await it.adopt();
  await it.undo();
  await it.redo();
  await it.hand({ move: [0, 0.8, 0] });
  assert.equal(it.panel.state().inputs.up, 0.8);
  await awayAndBack(it, { up: 0.1 });
  await it.dial({ up: 0.81 });
  await it.adopt();
  assert.ok(near((await kept(it)).up, 0.81));
});

test('采纳两次，撤掉后一次：照没撤的那一次接着拨', async (t) => {
  const it = await open(t, TURN);
  await it.dial({ turn: 45 });
  await it.adopt();
  await it.hand({ rotate: [0, 75, 0] });
  await it.dial({ turn: 50 });
  await it.adopt();
  assert.ok(near((await kept(it)).turn, 80, 1e-2));
  await it.undo();
  assert.deepEqual([near((await kept(it)).turn, 75, 1e-2), it.panel.state().inputs.turn], [true, 45]);
  await it.dial({ turn: 46 });
  await it.adopt();
  assert.ok(near((await kept(it)).turn, 76, 1e-2), JSON.stringify(await kept(it)));
});

test('采纳以后算出来的不合规矩：照样是那句中文，画面不动', async (t) => {
  const it = await open(t, { controls: [slider('up')], compute: ({ seat }) => `(inputs, artifact, kit) => (inputs.up > 1 ? [{ op: 'set', path: '${seat}', data: { ...artifact.docs['${seat}'], looks: '红' } }] : inputs.up ? kit.move('${seat}', [0, inputs.up, 0]) : [])` });
  await it.dial({ up: 0.5 });
  await it.adopt();
  const was = all(it);
  await it.dial({ up: 1.5 });
  assert.match(it.panel.state().problem ?? '没说', /模型收不下这次改动/);
  assert.deepEqual([all(it) === was, it.panel.state().ready], [true, false]);
  await it.dial({ up: 0.6 });
  assert.ok(near(seen(it).up, 0.6));
});
