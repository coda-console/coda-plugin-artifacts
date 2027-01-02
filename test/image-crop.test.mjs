// 图片的裁剪那一份（frame）：收不收、按项撤、说成哪句话、版本里看得见、和别人同时改。几何另在 image-frame.test.mjs。
// 固定的几条写死了文档该是什么样；随机的和笨办法比（support/steps-rounds.mjs）。CROP_SEEDS=从-到 换一段种子跑；几千颗用 scripts/steps-many.mjs --only=crop。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import { tilted } from '../plugin/lib/image/frame.mjs';
import * as items from '../plugin/lib/image/items.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { ahead } from '../plugin/view/host/capabilities/layers.mjs';
import { editorSource } from './support/editor.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { request } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { cropMoves, everyKind, imageMoves, imageWorld, round } from './support/steps-rounds.mjs';

const { sayOf, sayOne } = items;
const { adoptionOf, follow, ownChange, stands, startOf } = (await editorSource()('image-editor/src/changes')).changesOf({ doc, items });
const TEXT = { t: '周末', size: 20, weight: 500, color: '#ffffff', align: 'left', line: 1.3 };
const BOX = { at: [5, 5], size: [40, 30], tilt: 0 }, OTHER = { at: [10, 0], size: [30, 40], tilt: 0 };
const QUAD = [[5, 3], [45, 5], [43, 33], [6, 34]];
const png = (w, h, seed = 1) => pngOf({ w, h, bits: 8, type: 6, samples: (({ int }) => Array.from({ length: w * h * 4 }, () => int(256)))(random(seed)) }, random(seed));
/** 不起进程的算图：写回交一张随文档变的小图。 */
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(60, 40, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  convert: () => assert.fail('不用转'), busy: () => false, close: async () => {},
});

async function world(t, more = {}) {
  const env = await imageEnv(t, { '图.png': png(60, 40) }, { desk: plainDesk(), ...more });
  await env.open();
  let serial = 0;
  const srcNow = async () => (await env.documents()).get('canvas').src;
  /** 人的一个动作：`as` 是哪个标签页。 */
  const act = async (action, as = 'a') => {
    const answer = await env.ask('POST', `/files/${env.id}/act`, { session: 's1', origin: `p-${as}`, stack: `s-${as}`, src: await srcNow(), writeId: `w-${serial += 1}`, ...action });
    return { status: answer.status, ...await answer.json() };
  };
  return Object.assign(env, {
    srcNow, act,
    crop: async (set, as) => {
      const answer = await act({ do: 'frame', set }, as);
      assert.equal(answer.status, 200, JSON.stringify(answer.error));
      return answer;
    },
    /** 退、重做：没有一项退不成。 */
    back: async (as, what = 'undo') => {
      const answer = await act({ do: what }, as);
      assert.deepEqual([answer.status, answer.undone?.done, answer.undone?.skipped], [200, true, []], JSON.stringify(answer));
      return answer;
    },
    agent: (...writes) => env.buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false }),
    frame: async () => (await env.documents()).get('frame'),
    history: () => readHistory(env.state, env.id, env.format),
    says: async () => groupVersions(await readHistory(env.state, env.id, env.format)).map(({ say }) => say),
    /** `unsaved`：明知道有没写进文件的，关的时候那一声不算出错。 */
    async reopen({ unsaved = false } = {}) {
      await env.buffer.close().catch((error) => { if (!unsaved) throw error; });
      env.buffer = createBuffer({ host: env.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
      t.after(() => env.buffer.close().catch(() => {}));
      const handler = filesHandler(env.buffer, createComments({ host: env.host, state: env.state, buffer: env.buffer }), env.state);
      env.ask = (method, route, body) => request(handler, method, route, body);
      env.documents = async () => new Map((await env.buffer.snapshot(env.id)).documents.map(({ path, data }) => [path, data]));
      await env.buffer.open({ session: 's1', path: env.path });
      return env.buffer.snapshot(env.id);
    },
  });
}
const words = (layer) => ({ do: 'add', layer, data: { kind: 'text', name: '周末', at: [9, 20], text: TEXT } });

/* ---- 收不收 ---- */

test('六项各自收什么；不收的那一句说得明白', () => {
  const why = (data) => doc.problemOf('frame', data);
  const far = 200_000;
  for (const good of [
    {}, { box: BOX }, { box: { at: [-far, far], size: [16, far], tilt: -45 } }, { box: { ...BOX, tilt: 12.3 } }, { box: { ...BOX, quad: QUAD } }, { box: { ...BOX, quad: [[0, 0], [24, 0], [24, 25], [0, 25]] } },
    { pose: { turn: 0, mirror: true } }, { pose: { turn: 3 } }, { pad: [0, far, 1, 0] }, { round: 0 }, { round: 100 }, { size: { w: 1 } }, { size: { h: 1_000_000 } }, { fill: '#00ff0a' }, { fill: 'blur' },
    { box: BOX, pose: { turn: 1 }, pad: [1, 2, 3, 4], round: 5, size: { w: 9 }, fill: 'blur' },
  ]) assert.equal(why(good), undefined, JSON.stringify(good));
  for (const [data, say] of [
    [null, /^应为一个对象/], [[], /^应为一个对象/], [{ crop: 1 }, /^不认识的一项：crop$/], [{ box: { at: [0, 0], size: [20, 20] } }, /^box 缺 tilt$/], [{ box: { ...BOX, turn: 1 } }, /不认识的一项：turn/],
    [{ box: { ...BOX, at: [0.5, 0] } }, /^box at .*整数/], [{ box: { ...BOX, at: [far + 1, 0] } }, /200000/], [{ box: { ...BOX, size: [15, 40] } }, /^box size 应为 16～200000 的整数$/],
    [{ box: { ...BOX, tilt: 45.1 } }, /-45～45/], [{ box: { ...BOX, tilt: 1.25 } }, /一位小数/], [{ box: { ...BOX, tilt: '1' } }, /一位小数/],
    [{ box: { ...BOX, quad: QUAD.slice(1) } }, /应为四个点/], [{ box: { ...BOX, quad: [[0, 0], [9, 0.5], [9, 9], [0, 9]] } }, /第 2 个点/],
    [{ box: { ...BOX, quad: [QUAD[0], QUAD[2], QUAD[1], QUAD[3]] } }, /打结/], [{ box: { ...BOX, quad: [[0, 0], [100, 0], [20, 20], [0, 100]] } }, /瘪进去/],
    [{ box: { ...BOX, quad: QUAD.toReversed() } }, /写反了/], [{ box: { ...BOX, quad: [[0, 0], [23, 0], [23, 50], [0, 50]] } }, /太小/], [{ box: { ...BOX, quad: [[0, 0], [100, 0], [200, 1], [0, 90]] } }, /太窄/],
    [{ box: { ...BOX, quad: [[0, 0], [0, 0], [90, 90], [0, 90]] } }, /太小/],
    [{ box: { quad: QUAD } }, /^box 有 quad 的只有两种写法：只写 quad.*at、size、tilt 也都写上/], [{ box: { quad: QUAD, at: [0, 0], size: null, tilt: 0 } }, /只有两种写法/], [{ box: { quad: QUAD.toReversed() } }, /^box quad 的四个点写反了/], [{ box: { quad: 1 } }, /缺 at/],
    [{ pose: {} }, /^pose 缺 turn$/], [{ pose: { turn: 4 } }, /0～3/], [{ pose: { turn: 1, mirror: false } }, /只在是 true 时才写/], [{ pad: [1, 2, 3] }, /上、右、下、左/], [{ pad: [-1, 0, 0, 0] }, /上、右、下、左/],
    [{ round: 101 }, /0～100/], [{ size: { w: 1, h: 1 } }, /w、h 只写一样.*写 null/], [{ size: {} }, /要写 w 或 h/], [{ size: { w: 0 } }, /1～1000000/], [{ size: 9 }, /对象/], [{ fill: '#FFF' }, /#rrggbb.*"blur"/], [{ fill: 'red' }, /"blur"/],
  ]) assert.match(why(data) ?? '收了', say, JSON.stringify(data));
  assert.deepEqual([doc.isPath('frame'), doc.idOf('frame'), doc.isPath('frame/a'), doc.known('frame', { box: BOX }), doc.known('frame', { box: 1 })], [true, null, false, true, false]);
  assert.deepEqual([doc.blankOf('frame'), doc.blankOf('canvas'), doc.blankOf('layers/a')], [{}, undefined, undefined]);
});

/** 拿最笨的办法说四个点是哪一种：两条对边碰上了就是打结；有一个点在另外三个围的三角里，就是瘪进去。 */
function kindOfQuad(v) {
  const side = (a, b, p) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  const crossing = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  if (crossing(...v) || crossing(v[1], v[2], v[3], v[0])) return '打结';
  const inside = (p, [a, b, c]) => new Set([side(a, b, p), side(b, c, p), side(c, a, p)]).size === 1;
  return v.some((p, i) => inside(p, v.filter((_, k) => k !== i))) ? '瘪进去' : side(v[0], v[1], v[2]) < 0 ? '写反' : '正';
}
test('四个点随便放：打结、瘪进去、写反，和拿最笨的办法认出来的一样；收下的都拉得正', () => {
  const { int } = random(1006800), met = {};
  for (let i = 0; i < 20_000; i += 1) {
    const v = Array.from({ length: 4 }, () => [int(400), int(400)]);
    const bends = v.map((p, k) => { const [q, r] = [v[(k + 1) % 4], v[(k + 2) % 4]]; return Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); });
    if (Math.min(...bends) <= 576 || v.some((p, k) => Math.hypot(p[0] - v[(k + 1) % 4][0], p[1] - v[(k + 1) % 4][1]) < 24)) continue; // 太小的另考
    const said = doc.problemOf('frame', { box: { ...BOX, quad: v } }) ?? '正', want = kindOfQuad(v);
    assert.ok(said.includes(want), `${JSON.stringify(v)}：说「${said}」，其实是${want}`);
    met[want] = (met[want] ?? 0) + 1;
  }
  assert.ok(['打结', '瘪进去', '写反', '正'].every((one) => met[one] > 200), JSON.stringify(met));
});

test('框里几乎没有照片的不收，人、助手、采纳问的是同一处；别的几项不受它管', async (t) => {
  const env = await world(t), off = { at: [57, 0], size: [16, 21], tilt: 0 }; // 露着 3 × 21
  const { error } = await env.act({ do: 'frame', set: { box: off } });
  assert.deepEqual([error.code, /几乎没有照片/.test(error.message)], ['invalid', true]);
  await assert.rejects(env.agent({ op: 'set', path: 'frame', data: { box: off } }), { code: 'invalid', message: error.message });
  await assert.rejects(env.agent({ op: 'update', path: 'frame', patch: { box: { ...BOX, at: [900, 900], quad: QUAD } } }), { code: 'invalid', message: /拉正以后那张图/ });
  // 四个角整个在照片外面：框在四个角里也不收；挪回照片上的收。
  const beyond = { at: [0, 0], size: [30, 30], tilt: 0, quad: [[100, 0], [140, 0], [140, 30], [100, 30]] };
  for (const refused of [(await env.act({ do: 'frame', set: { box: beyond } })).error, await env.agent({ op: 'set', path: 'frame', data: { box: beyond } }).catch((caught) => caught)]) assert.deepEqual([refused?.code, /几乎没有照片/.test(refused?.message)], ['invalid', true]);
  assert.equal(await env.frame(), undefined);
  await env.crop({ box: { ...beyond, at: [-80, 0] } });
  await env.crop({ box: { ...off, size: [16, 22] } }); // 露着 66
  const { version, log } = await env.buffer.snapshot(env.id);
  await assert.rejects(runtimeFor(env.buffer, env.state).commit(env.id, { session: 's1', stack: 's-a', basis: { kind: 'artifact', version, log }, operation: 'op-1', proposal: 'p1', inputs: {}, writes: [{ op: 'update', path: 'frame', patch: { box: off } }] },
    { comments: { exclusive: (_id, run) => run() }, proposals: { get: async () => ({ title: '面板', session: 's1' }), adopted: async () => {} } }), { code: 'invalid', message: error.message });
  await env.crop({ pad: [200_000, 200_000, 200_000, 200_000], round: 100, size: { w: 1_000_000 }, fill: 'blur', pose: { turn: 2, mirror: true } });
  for (const action of [{ do: 'frame' }, { do: 'frame', set: {} }, { do: 'frame', set: { crop: null } }, { do: 'frame', set: { round: 101 } }]) assert.equal((await env.act(action)).error?.code, 'invalid', JSON.stringify(action));
});

test('框落没落在照片上，框变了、底图变了才查：早就在外面的不拦着改别的；底图退回小的那张、框是照大的画的，拦下', async (t) => {
  const env = await world(t), was = await env.documents(), off = { box: { ...BOX, at: [900, 900] } }, { format } = env;
  const at = (frame, canvas = {}) => new Map([...was, ['canvas', { ...was.get('canvas'), ...canvas }], ['frame', frame]]);
  const asked = (after, before) => format.normalize(after, ['frame'], before);
  assert.equal(asked(at({ ...off, round: 3 }), at(off)).size, 0);
  assert.equal(asked(at(off, { w: 2000, h: 2000 }), was).size, 0);
  assert.throws(() => asked(at(off), at(off, { w: 2000, h: 2000 })), { code: 'invalid', message: /几乎没有照片/ });
});

test('撤了裁剪以后，有人恢复到换底图以前的小图：重做时框落在外面，整步不退，图一点不动，说得出为什么', async (t) => {
  const env = await world(t, { clones: true }); // 退回去要用旧的那张：不能写时复制的磁盘上，没人改过就被换掉的留不住
  await writeFile(env.file, png(200, 200, 7));
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await env.crop({ box: { at: [150, 150], size: [40, 40], tilt: 0 }, round: 4 });
  await env.back();
  await env.buffer.restore(env.id, { version: 1, actor: 'agent', session: 's1' });
  const was = await env.documents(), { status, undone } = await env.act({ do: 'redo' });
  assert.deepEqual([was.get('canvas').w, status, undone.done, undone.skipped.map(({ layer, item }) => [layer, item])], [60, 200, false, [['frame', 'box'], ['frame', 'round']]]);
  assert.match(undone.skipped[0].why, /几乎没有照片/);
  assert.deepEqual(await env.documents(), was);
});

test('贴着边的最小的框：尺子拨到哪都收，不拿「收好的」又说几乎没有照片', async (t) => {
  const env = await world(t), at = { w: 60, h: 40 };
  for (const corner of [[0, 0], [44, 24], [20, 0]]) for (const tilt of [2, 5, -20, 45]) {
    const from = { at: corner, size: [16, 16], tilt: 0 };
    await env.crop({ box: tilted(at, { box: from }, tilt) ?? { ...from, tilt } });
  }
});

/* ---- 账：没有这份和一项都没有是一回事 ---- */

test('人裁 → 助手改大小 → 人撤：只退掉框', async (t) => {
  const env = await world(t);
  await env.crop({ box: BOX });
  await env.agent({ op: 'update', path: 'frame', patch: { size: { w: 1080 } } });
  assert.deepEqual(await env.frame(), { box: BOX, size: { w: 1080 } });
  await env.back();
  assert.deepEqual(await env.frame(), { size: { w: 1080 } });
  await env.back('a', 'redo');
  assert.deepEqual(await env.frame(), { box: BOX, size: { w: 1080 } });
});

test('撤到一项都不剩就是去掉，再重做回来；重启以后也一样', async (t) => {
  const env = await world(t);
  await env.crop({ box: BOX });
  await env.crop({ round: 9 });
  for (const after of [{ box: BOX }, undefined]) {
    await env.back();
    assert.deepEqual(await env.frame(), after);
  }
  assert.equal((await env.documents()).has('frame'), false);
  await env.reopen();
  for (const after of [{ box: BOX }, { box: BOX, round: 9 }]) {
    await env.back('a', 'redo');
    assert.deepEqual(await env.frame(), after);
  }
  // 拨回原样写 null：剩空了也是去掉，撤回来是原来的。
  await env.crop({ box: null, round: null });
  assert.equal((await env.documents()).has('frame'), false);
  await env.back();
  assert.deepEqual(await env.frame(), { box: BOX, round: 9 });
});

test('一步里去掉了最后一项、又放上另一项：撤的时候接着空的算，不留下后来那项', async (t) => {
  const env = await world(t);
  await env.crop({ round: 9 });
  await env.crop({ round: null, fill: 'blur', pad: [1, 2, 3, 4] });
  assert.deepEqual(await env.frame(), { fill: 'blur', pad: [1, 2, 3, 4] });
  await env.back();
  assert.deepEqual(await env.frame(), { round: 9 });
  await env.back('a', 'redo');
  assert.deepEqual(await env.frame(), { fill: 'blur', pad: [1, 2, 3, 4] });
});

test('写一份空的、去掉本来就没有的：什么都没发生，不算一步；没有这份时按项改也收', async (t) => {
  const env = await world(t), { head } = await env.history();
  for (const run of [() => env.agent({ op: 'set', path: 'frame', data: {} }), () => env.agent({ op: 'update', path: 'frame', patch: { box: null } }), () => env.crop({ box: null, size: null })]) await run();
  assert.deepEqual([(await env.history()).head, (await env.documents()).has('frame')], [head, false]);
  assert.equal((await env.act({ do: 'undo' })).undone.done, false);
  await env.agent({ op: 'update', path: 'frame', patch: { fill: '#ffffff' } });
  assert.deepEqual(await env.frame(), { fill: '#ffffff' });
  await env.agent({ op: 'set', path: 'frame', data: {} });
  assert.equal((await env.documents()).has('frame'), false);
});

/* ---- 几种先后 ---- */

test('人正拖着框、助手写了框：松手时人的算数，撤销退回助手的', async (t) => {
  const env = await world(t);
  await env.agent({ op: 'set', path: 'frame', data: { box: OTHER } });
  await env.crop({ box: BOX });
  assert.deepEqual(await env.frame(), { box: BOX });
  await env.back();
  assert.deepEqual(await env.frame(), { box: OTHER });
});

test('人先裁了，助手照「还没有」写的第一次才到：回冲突，人的框一个数不动', async (t) => {
  const env = await world(t);
  await env.crop({ box: BOX });
  for (const write of [{ op: 'set', data: { box: OTHER } }, { op: 'update', patch: { fill: 'blur' } }]) {
    await assert.rejects(env.agent({ path: 'frame', ifMatch: null, ...write }), (error) => error.code === 'conflict' && error.paths[0].path === 'frame');
  }
  assert.deepEqual(await env.frame(), { box: BOX });
  // 撤到去掉以后，「还没有」又对得上了。
  await env.back();
  await env.agent({ op: 'set', path: 'frame', ifMatch: null, data: { fill: 'blur' } });
  assert.deepEqual(await env.frame(), { fill: 'blur' });
});

for (const order of [['裁', '字'], ['字', '裁']]) {
  test(`两个标签同一刻，先${order[0]}后${order[1]}：各撤各的`, async (t) => {
    const env = await world(t), run = { 裁: () => env.act({ do: 'frame', set: { box: BOX, pose: { turn: 1 } } }, 'a'), 字: () => env.act(words('a'), 'b') };
    const both = await Promise.all(order.map((one) => run[one]()));
    assert.deepEqual(both.map(({ status }) => status), [200, 200]);
    assert.deepEqual([await env.frame(), (await env.documents()).get('layers/a').at], [{ box: BOX, pose: { turn: 1 } }, [9, 20]]);
    await env.back('a');
    assert.deepEqual([await env.frame(), (await env.documents()).has('layers/a')], [undefined, true]);
    await env.back('a', 'redo');
    await env.back('b');
    assert.deepEqual([await env.frame(), (await env.documents()).has('layers/a')], [{ box: BOX, pose: { turn: 1 } }, false]);
  });
}

test('打长一个字带着挪多少：加到那一刻的位置上；别人刚挪了这层、改了框，两样都留下；撤一次字和位置一起回来', async (t) => {
  const env = await world(t), layer = async () => (await env.documents()).get('layers/a');
  await env.act(words('a'));
  await env.crop({ box: BOX }, 'b');
  await env.act({ do: 'move', layer: 'a', to: [100, 200] }, 'b');
  const longer = await env.act({ do: 'set', layer: 'a', set: { 'text.t': '周末见' }, offset: [-7, 3] });
  assert.deepEqual([longer.status, (await layer()).at, (await layer()).text.t, await env.frame(), longer.steps.undo.say], [200, [93, 203], '周末见', { box: BOX }, '改了「周末见」的字']);
  await env.back();
  assert.deepEqual([(await layer()).at, (await layer()).text.t], [[100, 200], '周末']);
  // 加完出界的整个不收，字也不改；写法不对的、调色、位置写了两样的也不收。
  await env.act({ do: 'move', layer: 'a', to: [199_999, 0] }, 'b');
  const refused = await env.act({ do: 'set', layer: 'a', set: { 'text.t': '周末见' }, offset: [2, 0] });
  assert.deepEqual([refused.error.code, /at .*200000/.test(refused.error.message), (await layer()).text.t], ['invalid', true, '周末']);
  await env.act({ do: 'add', layer: 'tone', data: { kind: 'adjust', name: '调', adjust: { type: 'invert' } } });
  for (const action of [
    { layer: 'a', set: { 'text.t': '好' }, offset: [0.5, 0] }, { layer: 'a', set: { 'text.t': '好' }, offset: [null, 0] }, { layer: 'a', set: { 'text.t': '好' }, offset: 3 }, { layer: 'a', set: { at: [1, 1] }, offset: [1, 1] },
    { layer: 'tone', set: { opacity: 0.5 }, offset: [1, 1] },
  ]) assert.equal((await env.act({ do: 'set', ...action })).error?.code, 'invalid', JSON.stringify(action));
});

test('裁剪没收下、后面的字收下了：字照原来的数放着，和没裁一样', async (t) => {
  const env = await world(t);
  assert.equal((await env.act({ do: 'frame', set: { box: { at: [900, 900], size: [20, 20], tilt: 0 } } })).status, 400);
  assert.equal((await env.act(words('a'))).status, 200);
  assert.deepEqual([(await env.documents()).get('layers/a').at, await env.frame()], [[9, 20], undefined]);
});

test('页面先画的和模块收下的一样：裁剪、带着挪多少的', async (t) => {
  const env = await world(t);
  await env.act(words('a'));
  for (const action of [
    { do: 'frame', set: { box: BOX, fill: 'blur' } }, { do: 'frame', set: { box: null, round: 3 } }, { do: 'set', layer: 'a', set: { 'text.size': 30 }, offset: [4, -4] }, { do: 'frame', set: { fill: null, round: null } },
  ]) {
    const before = await env.documents(), seen = ahead(action, before, doc);
    assert.equal((await env.act(action)).status, 200);
    const after = await env.documents(), drawn = new Map(before);
    for (const [path, data] of Object.entries(seen)) data === null ? drawn.delete(path) : drawn.set(path, data);
    assert.deepEqual(new Map([...drawn].sort()), new Map([...after].sort()), JSON.stringify(action));
  }
});

/* ---- 说成一句话 ---- */

test('改了哪几样说成一句：十种，去掉的说去掉了；几样都有的挑最前面三样', () => {
  const say = (was, now) => sayOne('frame', was, now), tilted = { ...BOX, tilt: 2 }, straight = { ...BOX, quad: QUAD };
  for (const [was, now, want] of [
    [null, { box: BOX }, '裁了'], [{ box: BOX }, { box: OTHER }, '裁了'], [{ box: BOX }, { box: tilted }, '摆平了'], [{ box: BOX }, { box: { ...OTHER, tilt: 1 } }, '裁了，摆平了'], [{ box: BOX }, { box: straight }, '拉正了'],
    [null, { pose: { turn: 1 } }, '右转了'], [null, { pose: { turn: 3 } }, '左转了'], [{ pose: { turn: 3 } }, null, '右转了'], [null, { pose: { turn: 2 } }, '右转了'], [null, { pose: { turn: 0, mirror: true } }, '翻了'],
    [null, { pose: { turn: 2, mirror: true } }, '翻了'], [{ pose: { turn: 1 } }, { pose: { turn: 3, mirror: true } }, '翻了'], [{ pose: { turn: 1, mirror: true } }, { pose: { turn: 2, mirror: true } }, '右转了'],
    [null, { pad: [1, 1, 1, 1] }, '加了边'], [null, { fill: 'blur' }, '换了底色'], [null, { round: 9 }, '改了圆角'], [null, { size: { w: 9 } }, '改了大小'],
    [{ box: straight }, { box: BOX }, '不拉正了'], [{ box: straight }, null, '不拉正了'], [{ pad: [1, 1, 1, 1] }, null, '去掉了边'], [{ pad: [1, 0, 0, 0] }, { pad: [0, 0, 0, 0] }, '去掉了边'], [{ pad: [1, 1, 1, 1] }, { pad: [0, 0, 2, 0] }, '加了边'],
    [{ fill: 'blur' }, { round: 3 }, '去掉了底色，改了圆角'], [{ round: 3 }, { round: 0 }, '去掉了圆角'], [{ size: { w: 9 } }, null, '改了大小'], [{ box: BOX }, null, '裁了'],
    [null, { size: { w: 9 }, round: 9, fill: 'blur', pad: [1, 1, 1, 1], pose: { turn: 1 } }, '右转了，加了边，换了底色'], [{ round: 9 }, { round: 9 }, ''],
  ]) assert.equal(say(was, now), want, JSON.stringify([was, now]));
  // 八种朝向到八种朝向：照说的一步一步按过去，到得了那里。两处一句话说不全的：转半圈说成「右转了」，还差一下；「翻了」没说是左右还是上下，差半圈。
  const poses = [0, 1, 2, 3].flatMap((turn) => [{ turn }, { turn, mirror: true }]), press = ([t, m], one) => ({ 右转了: [t + 1, m], 左转了: [t + 3, m], 翻了: [4 - t, !m] })[one];
  for (const was of poses) for (const now of poses) {
    const said = say({ pose: was }, { pose: now }).split('，').filter(Boolean), [t, m] = said.reduce(press, [was.turn, was.mirror === true]);
    const off = (now.turn - t + 8) % 4, half = (now.turn - was.turn + 4) % 4 === 2;
    assert.ok(m === (now.mirror === true) && (off === 0 || (m !== (was.mirror === true) ? off === 2 && said.length === 1 : half && off === 1)), `${JSON.stringify([was, now])}：${said}`);
  }
  // 和图层在一批里：裁剪说在前头，不数进「还有几层」。
  const layer = (name, at = [0, 0]) => ({ kind: 'text', name, at, text: TEXT }), all = (...pairs) => sayOf(new Map(pairs.map(([path, was]) => [path, was])), new Map(pairs.map(([path, , now]) => [path, now])));
  assert.equal(all(['layers/a', null, layer('甲')], ['frame', null, { box: BOX }]), '裁了，加了「甲」');
  assert.equal(all(['layers/a', null, layer('甲')], ['frame', null, { box: BOX }], ['layers/b', layer('乙'), null]), '裁了，加了「甲」，还有 1 层');
  assert.equal(all(['frame', null, { box: { ...BOX, tilt: 1, quad: QUAD }, pad: [1, 1, 1, 1] }], ['layers/a', null, layer('甲')]), '摆平了，拉正了，加了「甲」');
});

/* ---- 内存、版本、外面换图、换回旧版 ---- */

test('写裁剪不问存不存得回去：图已经顶到头了，裁、加边、去掉、撤、重做、恢复都收；加一层照样问', async (t) => {
  const asked = [], full = { now: false };
  const env = await world(t, { adapt: (format) => ({ ...format, roomFor: (documents) => (asked.push([...documents.keys()]), full.now ? '存不回去了' : undefined) }) });
  await env.act(words('a'));
  [full.now, asked.length] = [true, 0];
  const { head } = await env.history();
  await env.crop({ box: BOX });
  await env.crop({ pad: [200_000, 0, 0, 200_000] });
  await env.crop({ box: null, pad: null });
  for (const what of ['undo', 'undo', 'redo', 'undo', 'undo']) await env.back('a', what);
  await env.buffer.restore(env.id, { version: head + 2, actor: 'person', session: 's1', stack: 's-a' });
  assert.deepEqual([await env.frame(), asked], [{ box: BOX, pad: [200_000, 0, 0, 200_000] }, []]);
  assert.equal((await env.act(words('b'))).error?.code, 'too_large');
  assert.equal(doc.lighter({ round: 1 }, { box: BOX }, 'frame') && doc.lighter(null, { box: BOX }, 'frame'), true);
});

test('旧版本、比较、恢复里都看得见裁剪，单独一行，不当图层', async (t) => {
  const env = await world(t);
  await env.act(words('a'));
  const plain = (await env.history()).head;
  await env.crop({ box: BOX, fill: 'blur' });
  await env.crop({ box: OTHER });
  const history = await env.history(), at = (v) => stateAt(env.state, env.id, v, history), { format } = env;
  assert.deepEqual(format.versionForAgent(await at(plain + 1), {}).frame, { box: BOX, fill: 'blur' });
  assert.deepEqual([format.versionForAgent(await at(plain), {}).frame, format.versionForAgent(await at(plain + 1), { full: true }).layers.map(({ id }) => id)], [undefined, ['photo', 'a']]);
  assert.deepEqual(format.compareForAgent(await at(plain + 1), await at(plain + 2)), { added: [], removed: [], changed: [], frame: { box: { before: BOX, after: OTHER } } });
  assert.deepEqual(format.compareForAgent(await at(plain), await at(plain + 1)).frame, { box: { before: null, after: BOX }, fill: { before: null, after: 'blur' } });
  assert.equal('frame' in format.compareForAgent(await at(plain - 1), await at(plain)), false);
  assert.deepEqual(format.compareForAgent(new Map([...await at(plain), ['frame', { warp: 1 }]]), await at(plain)), { added: [], removed: [], changed: [], frame: { unknown: true } });
  assert.deepEqual(format.versionForAgent(new Map([...await at(plain), ['frame', { warp: 1 }]]), {}).frame, { unknown: true });
  await env.buffer.restore(env.id, { version: plain, actor: 'person', session: 's1', stack: 's-a' });
  assert.equal(await env.frame(), undefined);
  await env.back();
  assert.deepEqual(await env.frame(), { box: OTHER, fill: 'blur' });
  assert.deepEqual((await env.says()).slice(0, 2), ['撤了：回到第 2 版', '裁了，换了底色，加了「周末」']); // 挨着的几步合成一条，裁剪说在前头
});

test('外面换图：拿回写过的那张，框和层一起回来；同样大小的另一张当新的底图，框没了', async (t) => {
  const env = await world(t), check = () => env.buffer.snapshot(env.id, { checkDisk: true });
  await env.act(words('a'));
  await env.crop({ box: BOX, round: 5 });
  await env.buffer.flush(env.id);
  const [made, was] = [await env.disk(), await env.documents()];
  await env.crop({ box: OTHER, round: null });
  await env.act({ do: 'remove', layer: 'a' });
  await env.buffer.flush(env.id);
  await writeFile(env.file, made);
  await check();
  assert.deepEqual(await env.documents(), was);
  await writeFile(env.file, png(60, 40, 77));
  await check();
  assert.deepEqual([...(await env.documents()).keys()], ['canvas', 'layers/photo']);
  assert.notEqual(await env.srcNow(), was.get('canvas').src);
  assert.equal((await env.act({ do: 'undo' })).undone.done, false);
});

for (const landed of [true, false]) {
  test(`${landed ? '写进文件了' : '记上了、还没写进文件'}再换回不认识裁剪的旧版：只能看，磁盘上一个字节没动；换回来照旧改得动、撤得掉`, async (t) => {
    const env = await world(t), { format } = env;
    const older = { ...format, isPath: (path) => path !== 'frame' && format.isPath(path), newer: (entries) => entries.some(({ path }) => path === 'frame') || format.newer(entries) };
    if (landed) {
      await env.crop({ box: BOX });
      await env.buffer.flush(env.id);
    } else {
      env.desk.out = () => Promise.reject(new Error('进程没了'));
      await env.crop({ box: BOX });
      await env.buffer.flush(env.id).catch(() => {});
    }
    const [disk, versions] = [await env.disk(), (await env.history()).head];
    env.edition(older);
    const { problem } = await env.reopen({ unsaved: !landed });
    assert.equal(problem?.code, 'read_only', JSON.stringify(problem));
    assert.equal((await env.act({ do: 'hide', layer: 'photo', hidden: true })).error?.code, 'read_only');
    await env.buffer.close().catch((error) => assert.ok(!landed, error.message)); // 没写进去的，关的时候会说一声
    assert.deepEqual(await env.disk(), disk);
    env.edition(format);
    Object.assign(env.desk, plainDesk());
    await env.reopen({ unsaved: !landed });
    assert.deepEqual([await env.frame(), (await env.history()).head], [{ box: BOX }, versions]);
    await env.buffer.flush(env.id);
    const caught = await env.disk();
    assert[landed ? 'deepEqual' : 'notDeepEqual'](caught, disk, '没写进去的补上了，写过的不重写');
    await env.crop({ round: 4 });
    await env.back();
    await env.back();
    assert.equal(await env.frame(), undefined);
    await env.buffer.flush(env.id);
    assert.notDeepEqual(await env.disk(), caught);
    await env.buffer.close();
  });
}

/* ---- 页面记着采纳改了哪几处 ---- */

test('采纳过的裁剪按六项退，和模块一样；框连四个点是一整项；没有和一项都没有一样', () => {
  const own = { version: 1, inputs: { n: 9 } }, docs = (frame) => (frame ? { canvas: { w: 1 }, frame } : { canvas: { w: 1 } }), straight = { ...BOX, quad: QUAD };
  const first = ownChange(own, docs(), docs({ box: straight, round: 9 }));
  assert.deepEqual(first.pairs.map(({ path, item }) => [path, item]), [['frame', 'box'], ['frame', 'round']]);
  assert.deepEqual([stands(first, docs({ box: straight, round: 9, fill: 'blur' })), stands(first, docs({ box: BOX, round: 9 })), stands(first, docs({ round: 9 })), stands(first, docs())], [true, true, true, false], '人动过其中一项还算在，两项全回去了才不算');
  const back = (adoption, frame) => startOf(adoption, { docs: docs(frame), boxes: {} }).docs;
  assert.deepEqual(back(first, { box: straight, round: 9, fill: 'blur' }), docs({ fill: 'blur' }), '采纳以后人加的留着');
  assert.deepEqual(back(first, { box: straight, round: 9 }), docs(), '退空了就是没有');
  assert.deepEqual(back(first), docs(), '早就去掉了的，退回去也是没有');
  // 改过一样大小的框、去掉最后一项又放上另一项：整个框一起回来，不拼。
  const swapped = ownChange(own, docs({ box: BOX }), docs({ pad: [1, 2, 3, 4] }));
  assert.deepEqual(back(swapped, { pad: [1, 2, 3, 4] }), docs({ box: BOX }));
  assert.deepEqual(back(ownChange(own, docs({ box: straight }), docs({ box: { ...OTHER, quad: QUAD } })), { box: { ...OTHER, quad: QUAD } }), docs({ box: straight }));
  // 连着采纳两次，退到第一次之前。
  const second = adoptionOf(own, docs({ box: straight, round: 9 }), docs({ box: BOX, round: 9 }), first);
  assert.deepEqual(back(second, { box: BOX, round: 9 }), docs());
  assert.deepEqual(follow({ controls: [{ id: 'n', type: 'number', min: 0, max: 100 }] }, first, docs({ box: straight, round: 40 })), { n: 40 });
});

/* ---- 随机 ---- */

const kindsOf = { undo: 0, redo: 0, frame: 0, gone: 0, born: 0, fresh: 0, swapped: 0, others: 0, agent: 0, adopt: 0, moved: 0, off: 0 };
/** 数数，另守一条：写裁剪的没有被拒的；撤销、重做它也没有，除了底图在中间换过、框落到了新的这张外面。 */
function counted(world, met) {
  const now = async () => (await world.documents()).get('frame'), keys = (data) => Object.keys(data ?? {});
  const never = (error, writes) => {
    if (/^frame：/.test(error.message) || writes.every(({ path, do: what }) => path === 'frame' || what === 'frame')) throw new Error(`写裁剪被拒了：${error.message} ${JSON.stringify(writes)}`);
    throw error;
  };
  const bases = new Set();
  /** 笨办法：格子一个一个数。歪的、拉正的在哪张上都够。 */
  const fits = (documents) => {
    const { w, h } = documents.get('canvas'), box = documents.get('frame')?.box;
    if (!box || box.tilt || box.quad) return true;
    let inside = 0;
    for (let x = 0; x < w; x += 1) for (let y = 0; y < h; y += 1) inside += x >= box.at[0] && y >= box.at[1] && x < box.at[0] + box.size[0] && y < box.at[1] + box.size[1];
    return inside >= 64;
  };
  return {
    ...world, fits,
    async act(tab, action, more) {
      const was = await now();
      bases.add((await world.documents()).get('canvas').src);
      const answer = await world.act(tab, action, more).catch((error) => never(error, [action]));
      const is = await now(), changed = JSON.stringify(was) !== JSON.stringify(is);
      bases.add((await world.documents()).get('canvas').src);
      if (action.do === 'frame') met.frame += 1;
      if (answer.undone) {
        const refused = answer.undone.skipped.filter(({ why }) => why.startsWith('frame：'));
        if (refused.length > 0) {
          met.off += 1;
          assert.ok(bases.size > 1, `底图没换过，却撤不了裁剪：${JSON.stringify(refused)}`);
        }
        if (answer.undone.skipped.some(({ layer }) => layer === 'frame') && answer.undone.done) met.others += 1;
        if (changed) met[action.do] += 1;
        if (changed && !is) met.gone += 1;
        if (changed && !was) met.born += 1;
        if (was && is && !keys(was).some((key) => keys(is).includes(key))) met.swapped += 1;
      }
      return answer;
    },
    async agent(writes) {
      const answer = await world.agent(writes).catch((error) => never(error, writes));
      if (writes.some(({ path }) => path === 'frame')) met.agent += 1;
      return answer;
    },
    async adopt(tab, writes) {
      const was = await now(), answer = await world.adopt(tab, writes).catch((error) => never(error, writes));
      if (writes.some(({ path }) => path === 'frame')) met.adopt += 1;
      if (!was && await now()) met.fresh += 1;
      return answer;
    },
    async restore(tab, version) {
      const { src } = (await world.documents()).get('canvas'), answer = await world.restore(tab, version), after = (await world.documents()).get('canvas').src;
      if (src !== after) met.moved += 1;
      bases.add(src).add(after);
      return answer;
    },
  };
}
async function rounds(t, seed, more) {
  const env = await imageEnv(t, { '图.png': png(60, 40, seed) }, { desk: plainDesk(), ...more });
  await env.open();
  const first = env.buffer, met = { ...kindsOf };
  t.after(() => env.buffer !== first && env.buffer.close().catch(() => {}));
  const pictures = await Promise.all([png(6, 4, 1), png(3, 9, 2)].map((bytes) => env.matter.put(env.id, bytes)));
  const world = imageWorld(env, { createBuffer, runtimeFor, readHistory, stateAt, outside: (n) => writeFile(env.file, png(50, 30, seed * 1000 + n)) });
  const { undo, redo, ...counts } = await round(seed, counted(world, met), cropMoves(imageMoves(pictures)));
  return { ...met, clean: counts.clean ?? 0, partial: counts.partial, again: counts.again };
}
const [from, to] = (process.env.CROP_SEEDS ?? '1006801-1006825').split('-').map(Number), total = {};
for (let seed = from; seed <= to; seed += 1) {
  test(`随机裁剪：种子 ${seed}`, async (t) => {
    for (const [name, count] of Object.entries(await rounds(t, seed))) total[name] = (total[name] ?? 0) + count;
  });
}
test('随机裁剪：每一样都碰到了', (t) => everyKind(t, total, ['undo', 'redo', 'frame', 'gone', 'born', 'fresh', 'swapped', 'others', 'agent', 'adopt', 'moved', 'clean', 'partial', 'again']));

test('故意写坏的：不认空的那份当什么，上面这种随机得红', async (t) => {
  let red = 0;
  for (let seed = from; seed < from + 3; seed += 1) await rounds(t, seed, { adapt: ({ blankOf, ...format }) => format }).catch(() => { red += 1; });
  assert.equal(red, 3);
});
