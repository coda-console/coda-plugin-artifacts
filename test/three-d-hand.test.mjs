// 三维页面里人动手的那一半，不带画面：「这一件」的数（model-editor/src/numbers.ts）、手上那一笔（desk.ts）。对着真的模块、真的 three。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import * as edit from '../plugin/lib/three-d/edit.mjs';
import { connectParts } from '../plugin/view/host/capabilities/parts.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { createDesk } from '../vendor/open-artifacts/packages/model-editor/src/desk.ts';
import { reallyMoved } from '../vendor/open-artifacts/packages/model-editor/src/moving.ts';
import { dyed, dyesOf, lookOf, numberIn, numbersOf, topmost, typed } from '../vendor/open-artifacts/packages/model-editor/src/numbers.ts';
import { builder, random } from './fixtures/three-d/make.mjs';
import { built, editable, opened, rewritten, scramble, withEdit } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';
import { drawn, fixture, loaded, room, stillCenter, unlike, world } from './support/three-d-world.mjs';

const near = (a, b, slack = 1e-4) => Math.abs(a - b) <= slack;
const merged = (raw, changes) => new Map([...raw].map(([part, data]) => [part, changes[part] ? { ...data, ...changes[part] } : data]));
/** 不摆画面的几条只看别的数：最低点给外框底边就够，没在放动画时中心照表上的改动推得出。 */
const boxed = (raw) => ({ low: (part) => { const { box } = edit.nowOf(raw).get(part); return box.center[1] - box.size[1] / 2; }, center: (part) => stillCenter(raw, part) });
const shown = (raw, parts) => numbersOf(edit, raw, parts, boxed(raw));
/** 这一件此刻每个顶点里最低的那个，一个一个量：连藏着的、摆多份的。 */
function lowest(page, part) {
  page.root.updateMatrixWorld(true);
  let low = Infinity;
  for (const mesh of page.part(part).all) {
    const v = mesh.position.clone(), copy = mesh.matrixWorld.clone();
    for (let k = 0; k < (mesh.isInstancedMesh ? mesh.count : 1); k += 1) {
      const { index, attributes } = mesh.geometry;
      for (let i = 0; i < (index?.count ?? attributes.position.count); i += 1) {
        mesh.getVertexPosition(index ? index.getX(i) : i, v);
        if (mesh.isInstancedMesh) {
          mesh.getMatrixAt(k, copy);
          v.applyMatrix4(copy);
        }
        low = Math.min(low, v.applyMatrix4(mesh.matrixWorld).y);
      }
    }
  }
  return low;
}
const put = (page, raw) => page.wear(edit.nowOf(raw), edit.editsByPath(raw));

test('选着两件：一样的数照写，不一样的没有数，不写成 0', () => {
  const made = fixture(room());
  const [one, two] = ['椅子 1', '椅子 2'].map((name) => made.find(name));
  const { place, spin, size } = shown(made.table, [one, two]);
  assert.deepEqual([place[0], spin, size], [null, [0, 0, 0], 1]);
  assert.ok(near(place[1], shown(made.table, [one]).place[1]) && place[1] !== null);
  const other = withEdit(made.table, one, { rotate: [0, 30, 0], scale: 2 });
  assert.deepEqual([shown(other, [one, two]).spin, shown(other, [one, two]).size], [[0, null, 0], null]);
  const looks = (parts, table = made.table) => lookOf(edit, dyesOf(made.table, edit.nowOf(table), parts, 0).on);
  assert.deepEqual(looks([made.find('桌子'), one]).rough, null, '桌上的碗是瓷的');
  assert.deepEqual(looks([one, two]), { color: made.table.get(made.find('椅子 1', '坐面')).looks[0].color, rough: 0.6, metal: 0, fixed: null });
});

test('上一层转过 90 度：「左右」填大一点，眼前就往右走那么多；转动、大小显示和填的都是眼前的', () => {
  const made = fixture(room());
  const [chair, seat] = [made.find('椅子 1'), made.find('椅子 1', '坐面')];
  const raw = withEdit(made.table, chair, { rotate: [0, 90, 0], scale: 2 });
  const was = shown(raw, [seat]);
  assert.deepEqual([was.spin, was.size], [[0, 90, 0], 2]);
  const moved = merged(raw, typed(edit, raw, [seat], { place: [was.place[0] + 0.1, null, null] }, boxed(raw)));
  assert.ok(near(moved.get(seat).move[0], 0) && near(Math.abs(moved.get(seat).move[2]), 0.05), '记的是转过、缩过的轴上的数');
  const now = shown(moved, [seat]).place;
  assert.ok(near(now[0], was.place[0] + 0.1) && near(now[1], was.place[1]) && near(now[2], was.place[2]), String(now));
});

test('随便改过的树上填一个数，眼前就是那个数，别的数不变', () => {
  let tried = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const made = built(editable(seed));
    const r = random(seed);
    const raw = scramble(made.table, r);
    const movable = [...raw].filter(([, data]) => data.carrier === undefined && data.looks).map(([part]) => part);
    const part = r.pick(movable);
    const now = edit.nowOf(raw);
    const size = edit.sizeOf(raw.get('model')) || 1;
    if (!(Math.max(...now.get(part).box.size) > 1e-3 * size)) continue;
    const was = shown(raw, [part]);
    for (const to of [{ place: [r.next(), null, null] }, { spin: [null, r.int(300) - 150, null] }, { spin: [r.int(120) - 60, null, null] }, { size: 0.5 + r.next() }]) {
      const changes = typed(edit, raw, [part], to, boxed(raw));
      if (!changes[part]) continue; // 上一层缩成了零
      if (changes[part].scale >= 100 || changes[part].scale <= 0.01) continue;
      const got = shown(merged(raw, changes), [part]);
      const want = { place: 'place' in to ? [to.place[0], was.place[1], was.place[2]] : was.place, size: to.size ?? was.size };
      // 转了、改了大小，最低点本来就跟着变：这两样只比左右和前后。
      got.place.forEach((v, k) => (k === 1 && !('place' in to)) || assert.ok(near(v, want.place[k], 2e-4 * size), `种子 ${seed} ${JSON.stringify(to)} 位置 ${k}：${v} ${want.place[k]}`));
      assert.ok(near(got.size, want.size, 1e-3 * want.size), `种子 ${seed} ${JSON.stringify(to)} 大小`);
      const spin = 'spin' in to ? was.spin.map((v, k) => to.spin[k] ?? v) : was.spin;
      assert.ok(edit.sameTurn(got.spin.map((v) => Number(v.toFixed(6))), got.spin) && turnsApart(got.spin, spin) < 0.01, `种子 ${seed} ${JSON.stringify(to)} 转动 ${got.spin} ${spin}`);
      tried += 1;
    }
  }
  assert.ok(tried > 600, String(tried));
});
/** 两组角度差几度。 */
function turnsApart(a, b) {
  const [x, y] = [edit.shiftOf({ rotate: a }, [0, 0, 0]), edit.shiftOf({ rotate: b }, [0, 0, 0])];
  const trace = [0, 1, 2, 4, 5, 6, 8, 9, 10].reduce((sum, k) => sum + x[k] * y[k], 0);
  return (Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) * 180) / Math.PI;
}

test('「高」是画面上最低点离地多高，不是中心；填 0 就落在地上，写出的文件重新打开也是；左右、前后还是中心', async () => {
  const made = fixture(room());
  const size = edit.sizeOf(made.table.get('model'));
  const [chair, back, bowl] = [made.find('椅子 1'), made.find('椅子 1', '靠背'), made.find('碗')];
  for (const [parts, turned] of [[[back], [back]], [[back], [chair]], [[bowl], [bowl]], [['model'], ['model']], [[back, bowl], [back, bowl]]]) {
    const raw = turned.reduce((sum, part) => withEdit(sum, part, { rotate: [30, 0, 20] }), made.table);
    const page = await world(made.bytes, made);
    put(page, raw);
    const seen = { low: (part) => lowest(page, part), center: (part) => page.center([part]) };
    const was = numbersOf(edit, raw, parts, seen);
    if (parts.length === 1) {
      assert.ok(near(was.place[1], lowest(page, parts[0]), 1e-6), `${parts} 高 ${was.place[1]} 最低点 ${lowest(page, parts[0])}`);
      assert.ok(near(was.place[0], stillCenter(raw, parts[0])[0], 1e-9) && near(was.place[2], stillCenter(raw, parts[0])[2], 1e-9));
    }
    const down = merged(raw, typed(edit, raw, parts, { place: [null, 0, null] }, seen));
    put(page, down);
    for (const part of parts) assert.ok(near(lowest(page, part), 0, 2e-5 * size), `${part} 落下去以后最低点 ${lowest(page, part)}`);
    const now = numbersOf(edit, down, parts, seen).place;
    assert.ok(near(now[1], 0, 2e-5 * size));
    for (const k of [0, 2]) assert.ok(was.place[k] === null ? now[k] === null : near(now[k], was.place[k], 2e-5 * size), `${parts} 第 ${k} 个数动了`);
    const again = await world(rewritten(made.bytes, edit.put(made.json, down)));
    for (const part of parts) assert.ok(near(lowest(again, part), 0, 1e-4 * size), `${part} 写出的文件里最低点 ${lowest(again, part)}`);
  }
});

test('画面量最低点和一个顶点一个顶点量的一样：挪、转、改大小来回换，藏着的几片也算', async () => {
  let tried = 0;
  for (let seed = 1; seed <= 120; seed += 1) {
    const made = built(editable(seed));
    const r = random(seed);
    const page = await world(made.bytes, made);
    const size = edit.sizeOf(made.table.get('model')) || 1;
    let raw = made.table;
    for (let turn = 0; turn < 4; turn += 1) {
      raw = scramble(raw, r);
      try { put(page, raw); } catch { raw = made.table; put(page, raw); }
      for (const mesh of page.part('model').all) mesh.layers.mask = r.chance(0.3) ? 0 : 1;
      for (const part of [...raw.keys()].filter((part) => page.part(part)?.all.length > 0)) {
        const [got, want] = [page.lowest(part), lowest(page, part)];
        assert.ok(near(got, want, 1e-6 * size + 1e-9), `种子 ${seed} 第 ${turn} 次 ${part}：${got} ${want}`);
        tried += 1;
      }
    }
  }
  assert.ok(tried > 1000, String(tried));
});

test('另外几件也用这种料：选一件和原来记的一样，选几件算不算自己这几件', async () => {
  const made = fixture(room());
  const page = await world(made.bytes, made);
  for (const [part, data] of made.table) if (part !== 'model' && data.looks) assert.equal(page.sharers([part]), data.shared ?? 0, part);
  const [one, two] = ['椅子 1', '椅子 2'].map((name) => made.find(name, '靠背'));
  // 木料：桌子、两个坐面、两个靠背。
  assert.deepEqual([page.sharers([one]), page.sharers([one, two]), page.sharers([made.find('碗')])], [4, 3, 0]);
});

test('格子里打的字：全角的照半角读，后面跟这一格的单位也行；读不成一个数的没有数，不拼出别的数来', () => {
  const read = (...all) => all.map((text) => numberIn(text, '厘米'));
  assert.deepEqual(read('12', ' -3.5 ', '+4', '.5', '7.', '0'), [12, -3.5, 4, 0.5, 7, 0]);
  assert.deepEqual(read('１２', '1。5', '1．5', '－３', '−3', '12 厘米', '１２厘米'), [12, 1.5, 1.5, -3, -3, 12, 12]);
  assert.equal(numberIn('1e3', '厘米'), 1000, '不是 13');
  for (const text of ['', ' ', '厘米', '12米', '12度', '1.2.3', '1-2', '--1', '1,5', '12abc', '十二', '1 2', '1e', '1e999', 'Infinity', '0x10', '.', '-']) assert.equal(numberIn(text, '厘米'), null, text);
});

test('选着桌子又选着桌上的碗：只动桌子', () => {
  const made = fixture(room());
  assert.deepEqual(topmost(made.table, [made.find('碗'), made.find('桌子')]), [made.find('桌子')]);
});

test('按下「挪」说哪一句、真动的是谁：单独一件不说，底下挂着东西、一份摆多处、动画带着、连着骨骼的各说各的', () => {
  const b = builder();
  const box = () => b.mesh([b.shape([1, 1, 1], 12)]);
  const copies = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: b.accessor(new Float32Array([0, 0, 0, 3, 0, 0, 6, 0, 0]), 5126, 'VEC3') } } };
  const ids = { cup: b.node({ name: '杯子', mesh: box() }) };
  ids.tray = b.node({ name: '托盘', mesh: box(), translation: [0, 2, 0] }, [ids.cup, b.node({ name: '勺', mesh: box(), translation: [2, 0, 0] })]);
  ids.beads = b.node({ name: '珠子', mesh: box(), extensions: copies, translation: [0, 5, 0] });
  ids.ball = b.node({ name: '球', mesh: box(), translation: [0, 9, 0] });
  const joint = b.node({ name: 'hip' });
  ids.body = b.node({ name: '身子', mesh: b.mesh([b.weights(b.shape([1, 2, 1], 4))]), skin: 0 });
  ids.toy = b.node({ name: '玩偶', translation: [9, 0, 0] }, [b.node({ name: 'armature' }, [joint]), ids.body, b.node({ name: '帽子', mesh: box(), translation: [0, 2, 0] })]);
  b.json.skins = [{ joints: [joint] }];
  b.roots(b.node({ name: '屋' }, [ids.tray, ids.beads, ids.ball, ids.toy]));
  b.json.animations = [{ channels: [{ sampler: 0, target: { node: ids.ball, path: 'translation' } }], samplers: [{ input: b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output: b.accessor(new Float32Array([0, 9, 0, 0, 10, 0]), 5126, 'VEC3') }] }];
  const made = built(b.finish());
  const say = (...names) => reallyMoved(made.table, made.json, names.map((name) => `parts/${ids[name]}`), (part) => made.table.get(part).name);
  assert.deepEqual(say('cup'), { parts: [`parts/${ids.cup}`], words: '' });
  assert.equal(say('tray').words, '挪它，底下 2 件跟着走');
  assert.equal(say('beads').words, '这 3 处是一份，只能一起挪');
  assert.equal(say('ball').words, '整段动画都跟着挪');
  assert.deepEqual(say('body'), { parts: [`parts/${ids.toy}`], words: '它连着骨骼，只能和「玩偶」一起挪' });
  assert.deepEqual(say('cup', 'ball').words, '');
});

/* ---- 手上那一笔 ---- */

const QUIET = { retryMs: [1], conflictMs: 1 };
const turns = async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 8)); };
async function open(t, more, options) {
  const made = fixture(room(more));
  const e = await env(t, { 'a.glb': made.bytes }, options);
  await e.open('a.glb');
  const id = e.id('a.glb');
  const unsent = createUnsent({ coda: () => null });
  unsent.opened(id, 's1');
  const sent = [], said = [];
  const made2 = connectParts({
    id, session: 's1', link: createLink(), code: {}, unsent, timing: QUIET,
    async call(path, body) {
      out += 1;
      const answer = await (await e.ask(body === undefined ? 'GET' : 'POST', `/${path.replace(/^files\//, '')}`, body)).json().finally(() => { out -= 1; });
      if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code, said: true });
      if (path.endsWith('/act')) sent.push(structuredClone(body));
      return answer;
    },
  });
  t.after(() => made2.close());
  const parts = made2.capability;
  let out = 0;
  const sync = async () => {
    for (let n = 0; out > 0 || n < 3; n += 1) await turns();
    made2.take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
    await turns();
  };
  made2.take({ type: 'connection', connected: true });
  await sync();
  const page = await world(made.bytes, made);
  const hidden = { past: false }; // 眼前摆着的不是现在这一份
  const desk = createDesk({ parts, edit, facts: () => (hidden.past ? null : page.facts), refusal: () => (hidden.past ? '正在看旧版本，回到现在再改' : null), wear: page.wear, nameOf: (part) => parts.table().get(part).name, say: (text) => said.push(text), sent() {}, changed() {} });
  parts.onChange((event) => { if (event.said) said.push(event.said); desk.refresh(); });
  return { made, e, desk, page, parts, sent, said, sync, hidden };
}
async function agent(e, path, patch) {
  const { parts } = await e.call('read', { file: 'a.glb' });
  return e.call('write', { file: 'a.glb', writes: [{ op: 'update', path, patch, ifMatch: parts.find((one) => one.at.includes(`#${path}@`) || one.at.includes(`#${path}「`)).hash }] });
}
const heightOf = (page, part) => Math.max(...page.points(page.part(part), true).map((p) => p.y));

test('拖的时候一笔都不交，画面跟着走；松手交一笔，只带真变了的那一项', async (t) => {
  const { made, desk, page, sent, sync } = await open(t);
  const seat = made.find('椅子 1', '坐面');
  const was = heightOf(page, seat);
  const base = desk.raw();
  for (const by of [0.01, 0.02, 0.03]) assert.equal(desk.attempt(edit.dragged(base, [seat], { move: [0, by, 0] }), base), null);
  assert.deepEqual([sent.length, near(heightOf(page, seat), was + 0.03)], [0, true]);
  desk.settle();
  await sync();
  assert.deepEqual(sent.map(({ do: what, set }) => [what, set]), [['put', { [seat]: { 'move.1': 0.03 } }]]);
  await sync();
  assert.ok(near(heightOf(page, seat), was + 0.03));
  desk.attempt(edit.dragged(desk.raw(), [seat], { move: [0, 0, 0] }));
  desk.settle();
  await sync();
  assert.equal(sent.length, 1, '没动的不交');
});

test('上一层歪着缩，往斜里转写不回文件：停在最后一个写得回的角度，说那一句；松手交的就是那个角度', async (t) => {
  const { made, desk, page, parts, sync } = await open(t, { table: { scale: [1, 3, 1] } });
  const bowl = made.find('碗');
  const base = desk.raw(), pivot = page.center([bowl]);
  const turn = (rotate) => desk.attempt(edit.dragged(base, [bowl], { rotate, pivot }), base);
  assert.equal(turn([0, 30, 0]), null);
  const good = drawn(page.root);
  assert.equal(turn([0, 0, 40]), '它的上一层是歪着缩的，这样转写不回文件');
  assert.equal(unlike(drawn(page.root), good, 1e-3), null);
  desk.settle();
  await sync();
  assert.deepEqual(parts.edits().get(bowl).rotate, [0, 30, 0]);
});

/** 画面上这一件自己几片的外框中心。 */
function standing(page, part) {
  const points = page.points(page.part(part), true).map((p) => p.toArray());
  return [0, 1, 2].map((k) => (Math.min(...points.map((p) => p[k])) + Math.max(...points.map((p) => p[k]))) / 2);
}
const apart = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

test('三件一起转 90 度：绕共同的中心，互相的距离不变；交一笔，撤一次全回去', async (t) => {
  const { made, desk, page, sent, sync } = await open(t);
  const parts = [made.find('椅子 1', '坐面'), made.find('椅子 2', '靠背'), made.find('碗')];
  const pairs = () => parts.map((part, n) => apart(standing(page, part), standing(page, parts[(n + 1) % parts.length])));
  const [was, far, middle] = [parts.map((part) => standing(page, part)), pairs(), page.center(parts)];
  const base = desk.raw();
  desk.attempt(edit.dragged(base, parts, { rotate: [0, 90, 0], pivot: middle }), base);
  pairs().forEach((d, n) => assert.ok(near(d, far[n]), `第 ${n} 对：${d} ${far[n]}`));
  parts.forEach((part, n) => {
    // 绕竖轴正转 90 度：x 变到 −z，z 变到 x。
    const [x, y, z] = was[n].map((v, k) => v - middle[k]);
    assert.ok(apart(standing(page, part), [middle[0] + z, middle[1] + y, middle[2] - x]) < 1e-3, `${part} 不是绕共同的中心转的`);
  });
  assert.ok(apart(page.center(parts), middle) < 1e-3, '手柄跑了');
  desk.settle();
  await sync();
  assert.deepEqual([sent.length, sent[0].do, Object.keys(sent[0].set).sort()], [1, 'put', [...parts].sort()]);
  desk.undo();
  await sync();
  await sync();
  parts.forEach((part, n) => assert.ok(apart(standing(page, part), was[n]) < 1e-4, `${part} 没回去`));
});

test('椅子里的坐面单独挪过，再连同另一把一起转、一起放大：两把绕同一个点，坐面、靠背都跟着，写出的文件重新打开也是', async () => {
  const made = fixture(room());
  const [one, two] = ['椅子 1', '椅子 2'].map((name) => made.find(name));
  const pieces = ['椅子 1', '椅子 2'].flatMap((name) => ['坐面', '靠背'].map((under) => made.find(name, under)));
  const raw = withEdit(made.table, made.find('椅子 1', '坐面'), { move: [0.5, 0, 0] });
  const page = await world(made.bytes, made);
  for (const drag of [{ rotate: [0, 90, 0] }, { scale: 2 }]) {
    put(page, raw);
    const pivot = page.center([one, two]);
    // 手柄在两把各自中心的正中间：椅子的中心不因为里头那块坐面挪过就跑。
    assert.ok(apart(pivot, [0, 1, 2].map((k) => (stillCenter(raw, one)[k] + stillCenter(raw, two)[k]) / 2)) < 1e-9);
    const was = pieces.map((part) => standing(page, part));
    const changes = edit.dragged(raw, [one, two], { ...drag, pivot, above: { [one]: page.above(one), [two]: page.above(two) } });
    const next = merged(raw, changes);
    const want = ([x, y, z]) => (drag.scale ? [pivot[0] + 2 * (x - pivot[0]), pivot[1] + 2 * (y - pivot[1]), pivot[2] + 2 * (z - pivot[2])] : [pivot[0] + z - pivot[2], y, pivot[2] - (x - pivot[0])]);
    put(page, next);
    const again = await world(rewritten(made.bytes, edit.put(made.json, next)));
    for (const [n, part] of pieces.entries()) for (const on of [page, again]) assert.ok(apart(standing(on, part), want(was[n])) < 1e-3, `${JSON.stringify(drag)} ${part}：${standing(on, part)}，该在 ${want(was[n])}`);
    assert.ok(apart(page.center([one, two]), pivot) < 1e-4, '手柄跑了');
  }
});

/* ---- 停在动画中间 ---- */

/** 停在第 1 秒：车自己走到 x=4；转台转了 90 度，上面的盒跟着，盒上的灯自己又往上走；门是个不动的空壳，动的是里头那扇；树不动。 */
async function midway() {
  const b = builder();
  const box = (size = [1, 1, 1]) => b.mesh([b.shape(size, 12)]);
  const ids = { 车: b.node({ name: '车', mesh: box([2, 1, 1]), translation: [0, 0.5, 0] }), 树: b.node({ name: '树', mesh: box([1, 3, 1]), translation: [0, 1.5, 6] }) };
  ids.灯 = b.node({ name: '灯', mesh: box([0.4, 0.4, 0.4]), translation: [0, 1, 0] });
  ids.盒 = b.node({ name: '盒', mesh: box([1, 1, 2]), translation: [2, 1, 0] }, [ids.灯]);
  ids.转台 = b.node({ name: '转台', mesh: box([5, 0.2, 5]), translation: [-10, 0, 0] }, [ids.盒]);
  const leaf = b.node({ name: 'leaf_mesh', mesh: box([1, 2, 0.1]), translation: [0.5, 1, 0] });
  ids.门 = b.node({ name: '门', translation: [10, 0, 0] }, [leaf]);
  b.roots(b.node({ name: '景' }, Object.values(ids).filter((id) => id !== ids.灯 && id !== ids.盒)));
  const input = b.accessor(new Float32Array([0, 1, 2]), 5126, 'SCALAR', { min: [0], max: [2] });
  const half = Math.SQRT1_2;
  const ways = [[ids.车, 'translation', [0, 0.5, 0, 4, 0.5, 0, 8, 0.5, 0]], [ids.转台, 'rotation', [0, 0, 0, 1, 0, half, 0, half, 0, 1, 0, 0]], [ids.灯, 'translation', [0, 1, 0, 0, 2, 0, 0, 3, 0]], [leaf, 'translation', [0.5, 1, 0, 0.5, 1, 3, 0.5, 1, 6]]];
  b.json.animations = [{ channels: ways.map(([node, path], sampler) => ({ sampler, target: { node, path } })), samplers: ways.map(([, path, out]) => ({ input, output: b.accessor(new Float32Array(out), 5126, path === 'rotation' ? 'VEC4' : 'VEC3') })) }];
  const made = built(b.finish()), page = await world(made.bytes, made);
  const id = Object.fromEntries(Object.entries(ids).map(([name, node]) => [name, `parts/${node}`]));
  for (const part of Object.values(id)) assert.ok(made.table.has(part), `${part} 不是一件`);
  page.choose(0);
  page.pose(1);
  return { ...made, page, id };
}
const seenOn = (page, parts) => ({ low: page.lowest, center: (part) => page.center([part]), above: Object.fromEntries(parts.map((part) => [part, page.above(part)])) });
/** 页面拖手柄走的那几步：问画面中心和上一层，换成该记的，穿上。 */
function pulled(page, raw, parts, drag) {
  const next = merged(raw, edit.dragged(raw, parts, { ...drag, pivot: page.center(parts), above: seenOn(page, parts).above }));
  put(page, next);
  return next;
}
// 盒、灯底下、上面都有别的：只比它自己那一片。
const alone = (page, part) => { const points = page.part(part).own.flatMap((mesh) => drawn(mesh)[0].points); return [0, 1, 2].map((k) => { const all = points.filter((_, n) => n % 3 === k); return (Math.min(...all) + Math.max(...all)) / 2; }); };

test('停在动画中间：手柄在看得见的那一件身上；往右拖 1 就往右 1，转、放大中心不动，「左右」填 3 就在 3', async () => {
  for (const name of ['车', '灯', '门', '树']) for (const before of [{}, { move: [0.5, 0, -1], rotate: [0, 30, 0] }]) {
    const { table, page, id: { [name]: part } } = await midway();
    const raw = withEdit(table, part, before);
    put(page, raw);
    const was = alone(page, part), why = `${name} ${JSON.stringify(before)}`;
    const near3 = (got, want, what) => assert.ok(apart(got, want) < 5e-4, `${why} ${what}：${got}，该在 ${want}`);
    near3(page.center([part]), was, '手柄');
    pulled(page, raw, [part], { move: [1, 0, 0] });
    near3(alone(page, part), [was[0] + 1, was[1], was[2]], '往右拖 1');
    for (const drag of [{ rotate: [0, 90, 0] }, { rotate: [40, 0, 0] }, { scale: 2 }]) {
      put(page, raw);
      pulled(page, raw, [part], drag);
      near3(alone(page, part), was, JSON.stringify(drag));
      near3(page.center([part]), was, `${JSON.stringify(drag)} 以后的手柄`);
    }
    put(page, raw);
    put(page, merged(raw, typed(edit, raw, [part], { place: [3, null, null] }, seenOn(page, [part]))));
    near3(alone(page, part), [3, was[1], was[2]], '左右填 3');
    put(page, raw);
    const spun = merged(raw, typed(edit, raw, [part], { spin: [null, 75, null] }, seenOn(page, [part])));
    put(page, spun);
    near3(alone(page, part), was, '转动填 75');
    assert.ok(turnsApart(numbersOf(edit, spun, [part], seenOn(page, [part])).spin, [0, 75, 0]) < 0.01, `${why} 转动写着的不是填的`);
    put(page, raw);
    const big = merged(raw, typed(edit, raw, [part], { size: 1.5 }, seenOn(page, [part])));
    put(page, big);
    near3(alone(page, part), was, '大小填 150');
    assert.ok(near(numbersOf(edit, big, [part], seenOn(page, [part])).size, 1.5));
  }
});

test('停在动画中间，上一层也在动：盒跟着转台转了 90 度，往右拖、转、填数照样是眼前的', async () => {
  const { table, page, id: { 盒: part, 转台: under } } = await midway();
  // 转台自己还改过：上面多出来的那一下有改动也有动画。
  const raw = withEdit(withEdit(table, under, { move: [0, 0, 1], rotate: [0, 20, 0] }), part, { rotate: [0, 10, 0] });
  put(page, raw);
  const { place, spin } = numbersOf(edit, raw, [part], seenOn(page, [part]));
  const was = page.center([part]);
  // 盒的中心连着底下的灯：灯静止时在哪就是哪，不跟灯的动画跑。
  const fixed = () => alone(page, part);
  const at = fixed();
  assert.ok(apart([was[0], was[2]], [at[0], at[2]]) < 5e-4 && near(place[0], was[0]), `手柄 ${was}，盒 ${at}`);
  pulled(page, raw, [part], { move: [1, 0, 0] });
  assert.ok(apart(fixed(), [at[0] + 1, at[1], at[2]]) < 5e-4, String(fixed()));
  put(page, raw);
  pulled(page, raw, [part], { rotate: [0, 90, 0] });
  assert.ok(apart(fixed(), at) < 5e-4, String(fixed()));
  put(page, raw);
  // 「转动」只数改动：转台的动画转着 90 度，填仰俯 25 也得正好是 25，不能照眼前的轴歪到别处去。
  for (const want of [[null, spin[1] + 25, null], [25, null, null]]) {
    put(page, raw);
    const spun = merged(raw, typed(edit, raw, [part], { spin: want }, seenOn(page, [part])));
    put(page, spun);
    const now = numbersOf(edit, spun, [part], seenOn(page, [part]));
    assert.ok(turnsApart(now.spin, want.map((v, k) => v ?? spin[k])) < 0.01, `填 ${want}，写着 ${now.spin}`);
    assert.ok(apart(page.center([part]), was) < 5e-4, `填 ${want}，中心跑到 ${page.center([part])}`);
  }
  put(page, raw);
  put(page, merged(raw, typed(edit, raw, [part], { place: [3, null, null] }, seenOn(page, [part]))));
  assert.ok(apart(fixed(), [3, at[1], at[2]]) < 5e-4, String(fixed()));
});

test('停在动画中间，车和树一起选：手柄在看得见的两件正中间，转 90 度、放大都绕它', async () => {
  const { table, page, id } = await midway();
  const parts = [id.车, id.树];
  const was = parts.map((part) => alone(page, part));
  const pivot = page.center(parts);
  assert.ok(apart(pivot, was[0].map((v, k) => (v + was[1][k]) / 2)) < 5e-4, String(pivot));
  pulled(page, table, parts, { rotate: [0, 90, 0] });
  parts.forEach((part, n) => assert.ok(apart(alone(page, part), [pivot[0] + was[n][2] - pivot[2], was[n][1], pivot[2] - was[n][0] + pivot[0]]) < 5e-4, `第 ${n} 件：${alone(page, part)}`));
  put(page, table);
  pulled(page, table, parts, { scale: 2 });
  parts.forEach((part, n) => assert.ok(apart(alone(page, part), was[n].map((v, k) => 2 * v - pivot[k])) < 5e-4, `第 ${n} 件：${alone(page, part)}`));
});

test('没在放动画：画面答的中心和照改动一层层推的一样，带骨骼的、压成一片的也是；几件里头没有单独挪过的，和外框中心的正中间一样', async () => {
  const seen = { all: 0, carried: 0, flat: 0, many: 0 };
  const check = (made, page, raw, why) => {
    const size = edit.sizeOf(made.table.get('model')) || 1;
    for (const [part, { carrier }] of raw) {
      const [got, want] = [page.center([part]), stillCenter(raw, part)];
      assert.ok(apart(got, want) <= 1e-12 * (size + Math.hypot(...want)), `${why} ${part}：${got} ${want}`);
      seen.all += 1;
      seen.carried += Number(carrier !== undefined);
    }
    // 一件都没改过的：几件的正中间也和从前的外框中心一样。
    put(page, made.table);
    const list = [...made.table.keys()].slice(1, 4);
    const box = [0, 1, 2].map((k) => { const all = list.map((part) => made.table.get(part).box.center[k]); return (Math.min(...all) + Math.max(...all)) / 2; });
    if (list.length > 1) { assert.ok(apart(page.center(list), box) <= 1e-12 * (size + Math.hypot(...box))); seen.many += 1; }
  };
  for (let seed = 1; seed <= 200; seed += 1) {
    const made = built(editable(seed)), page = await world(made.bytes, made);
    const size = edit.sizeOf(made.table.get('model'));
    const raw = new Map([...scramble(made.table, random(seed))].map(([part, data]) => [part, edit.tidy(data, size)]));
    try { put(page, raw); } catch { continue; }
    check(made, page, raw, `种子 ${seed}`);
  }
  for (const scale of [[1, 0, 1], [0, 0, 0]]) {
    const made = fixture(room({ table: { scale } })), page = await world(made.bytes, made);
    const raw = withEdit(made.table, made.find('桌子'), { move: [1, 2, 0], rotate: [0, 30, 0] });
    put(page, raw);
    check(made, page, raw, `压成 ${scale}`);
    seen.flat += 1;
  }
  // 机器人：十几件都连着骨骼，只能整个一起挪。
  const made = opened(await readFile(new URL('./fixtures/three-d/robot.glb', import.meta.url)));
  const raw = withEdit(made.table, 'model', { move: [1, 0, 2], rotate: [0, 30, 0], scale: 1.5 }), page = await world(await readFile(new URL('./fixtures/three-d/robot.glb', import.meta.url)), made);
  put(page, raw);
  check(made, page, raw, '机器人');
  assert.ok(seen.all > 1500 && seen.carried >= 10 && seen.many > 50, JSON.stringify(seen));
});

test('选了桌子又选桌上的碗，挪一下：碗跟着走一份，不走两份', async (t) => {
  const { made, desk, page, sent, sync } = await open(t);
  const [table, bowl] = [made.find('桌子'), made.find('碗')];
  const was = [standing(page, table), standing(page, bowl)];
  desk.attempt(edit.dragged(desk.raw(), [table, bowl], { move: [0.5, 0, 0] }));
  for (const [n, part] of [table, bowl].entries()) assert.ok(near(standing(page, part)[0], was[n][0] + 0.5), `${part} ${standing(page, part)[0] - was[n][0]}`);
  desk.settle();
  await sync();
  assert.deepEqual(Object.keys(sent[0].set), [table]);
});

test('拖着的时候助手换了同一件的颜色：松手以后两样都在', async (t) => {
  const { made, e, desk, page, parts, sync } = await open(t);
  const seat = made.find('椅子 1', '坐面');
  const base = desk.raw();
  desk.attempt(edit.dragged(base, [seat], { move: [0, 0.02, 0] }), base);
  await agent(e, seat, { paint: { 0: { color: '#3355aa' } } });
  await sync();
  assert.equal(page.part(seat).own[0].material.color.getHexString(), '3355aa', '拖着就看得到');
  desk.attempt(edit.dragged(base, [seat], { move: [0, 0.03, 0] }), base);
  desk.settle();
  await sync();
  assert.deepEqual(parts.edits().get(seat), { move: [0, 0.03, 0], paint: { 0: { color: '#3355aa' } } });
});

test('按着「看原来的」：画面上是原件的样子，松手回来；一笔都不交', async (t) => {
  const { made, desk, page, sent, sync } = await open(t);
  const first = drawn(page.root);
  const seat = made.find('椅子 1', '坐面');
  desk.attempt({ [seat]: { move: [0, 0.3, 0], paint: { 0: { color: '#3355aa' } } } });
  desk.settle();
  await sync();
  const edited = drawn(page.root);
  assert.notEqual(unlike(edited, first, 1e-3), null);
  const before = sent.length;
  desk.peek(true);
  assert.equal(unlike(drawn(page.root), first, 1e-3), null);
  desk.peek(false);
  assert.equal(unlike(drawn(page.root), edited, 1e-3), null);
  await sync();
  assert.equal(sent.length, before);
});

test('撤销说退了什么；没得退说视角在哪换；助手后来改过的不退，说得出来', async (t) => {
  const { made, e, desk, page, said, sync } = await open(t);
  const seat = made.find('椅子 1', '坐面');
  const was = heightOf(page, seat);
  desk.undo();
  assert.deepEqual(said.splice(0), ['撤销只管改动；换着看，点「视角」']);
  desk.attempt({ [seat]: { move: [0, 0.03, 0] } });
  desk.settle();
  desk.undo(); // 回音还没到就按
  await sync();
  assert.deepEqual(said.splice(0), ['撤销了：坐面往上 3 厘米']);
  assert.ok(near(heightOf(page, seat), was));
  desk.redo();
  await sync();
  assert.deepEqual(said.splice(0), ['重做了：坐面往上 3 厘米']);
  await agent(e, seat, { move: [0, 0.5, 0] });
  await sync();
  desk.undo();
  await sync();
  assert.deepEqual(said.splice(0), ['撤不了：「坐面」助手后来又改过']);
});

test('换过文件以后撤不成：叫回执里带的名字；说不准是哪一件又没有名字的，不拿旧号去查新表', async () => {
  const why = '文件换过，说不准是哪一件';
  const names = { 'parts/3': '别的那一件', 'parts/4': '靠背' };
  async function undoing(skipped) {
    const said = [];
    const parts = { table: () => new Map(), edits: () => new Map(), steps: () => ({ undo: { say: '挪了' }, redo: null }), undo: async () => ({ done: { version: 1, undone: { done: false, say: null, skipped } } }) };
    const desk = createDesk({ parts, edit, facts: () => new Map([['model', { box: { size: [1, 1, 1] } }]]), refusal: () => null, wear() {}, nameOf: (part) => names[part] ?? '整个模型', say: (text) => said.push(text), sent() {}, changed() {} });
    desk.undo();
    await turns();
    return said;
  }
  const lost = (more) => ({ layer: '3', item: 'move.0', by: 'external', why, ...more });
  assert.deepEqual(await undoing([lost({ name: '坐面' })]), [`撤不了：「坐面」${why}`]);
  assert.deepEqual(await undoing([lost()]), [`撤不了：${why}`]);
  // 一步里好几项、说不准的那一件不排头一个：叫它的名字，说它的缘故。
  const held = { layer: '4', item: 'move.0', by: 'external', why: '同一步里有一件说不准，整步没退' };
  assert.deepEqual(await undoing([held, lost({ name: '坐面' })]), [`撤不了：「坐面」${why}`]);
  // 号还认得的照旧查。
  assert.deepEqual(await undoing([{ layer: '4', item: 'move.0', by: 'agent', why: '后来又改过' }]), ['撤不了：「靠背」助手后来又改过']);
});

test('换色：拖着只画，松手一笔；花纹、换不了的料照原件认', async (t) => {
  const { made, desk, page, parts, sent, sync } = await open(t);
  const chair = made.find('椅子 1');
  const on = () => dyesOf(page.facts, desk.now(), [chair], 0).on;
  for (const color of ['#112233', '#2f62b5']) desk.attempt(dyed(edit, on(), { color }));
  assert.deepEqual([sent.length, lookOf(edit, on()).color], [0, '#2f62b5']);
  desk.settle();
  await sync();
  assert.deepEqual(Object.values(sent[0].set), [{ 'paint.0.color': '#2f62b5' }, { 'paint.0.color': '#2f62b5' }]);
  assert.equal(parts.edits().size, 2);
  const look = (more) => lookOf(edit, [{ part: 'parts/1', slot: 0, first: { color: '#ffffff', rough: 1, metal: 0, ...more }, look: { color: '#ffffff', rough: 1, metal: 0, ...more } }]);
  assert.deepEqual([look({ pic: true }).pattern, look({ pic: true, keep: true }).pattern, look({}).pattern], [true, undefined, undefined]);
  assert.equal(look({ fixed: 'variants' }).fixed, edit.fixedOf({ fixed: 'variants' }));
});

test('模块说放不回文件的：画面弹回去，说那一句', async (t) => {
  const placing = (json, table) => {
    const out = edit.put(json, table);
    if (JSON.stringify(out) !== JSON.stringify(json)) out.nodes.find((node) => node.name === '靠背').translation = [5, 1, 0];
    return out;
  };
  const { made, desk, page, parts, said, sync } = await open(t, undefined, { format: threeDFormatOn(undefined, { placing }) });
  const first = drawn(page.root);
  desk.attempt({ [made.find('碗')]: { move: [0, 0.3, 0] } });
  desk.settle();
  await sync();
  assert.deepEqual([parts.edits().size, unlike(drawn(page.root), first, 1e-3)], [0, null]);
  assert.match(said.join(), /放不回文件/);
});

test('随便拖、作废、松手、撤、重做、看原来的、助手插一手：手松开以后，画面和写进文件的那一份一样', async (t) => {
  const { made, e, desk, page, parts, sync } = await open(t);
  const r = random(7);
  const paths = [...made.table.keys()];
  const did = {};
  for (let n = 0; n < 60; n += 1) {
    const part = r.pick(paths);
    const what = r.pick(['move', 'turn', 'size', 'dye', 'undo', 'undo', 'redo', 'peek', 'agent']);
    did[what] = (did[what] ?? 0) + 1;
    const base = desk.raw();
    const by = (r.next() - 0.5) * 0.6, pivot = page.center([part]);
    if (what === 'move') for (const k of [0.3, 1]) desk.attempt(edit.dragged(base, [part], { move: [by * k, 0, 0] }), base);
    if (what === 'turn') desk.attempt(edit.dragged(base, [part], { rotate: [0, r.int(180) - 90, 0], pivot }), base);
    if (what === 'size') desk.attempt(edit.dragged(base, [part], { scale: 1 + by, pivot }), base);
    if (what === 'dye') desk.attempt(dyed(edit, dyesOf(page.facts, desk.now(), [part], 0).on, { color: r.pick(['#2f62b5', '#c8372d', '#2f7d57']) }));
    if (what === 'agent') await agent(e, r.pick(paths.slice(1)), { move: [0, by, 0] }).catch((error) => { if (!/没有|已经/.test(error.message)) throw error; });
    if (what === 'peek') { desk.peek(true); desk.peek(false); }
    if (what === 'undo') desk.undo();
    if (what === 'redo') desk.redo();
    if (r.chance(0.2)) desk.drop();
    else desk.settle();
    if (r.chance(0.5)) await sync();
  }
  await sync();
  const table = new Map([...made.table].map(([part, data]) => [part, { ...data, ...parts.edits().get(part) }]));
  const written = await loaded(rewritten(made.bytes, edit.put(made.json, table)));
  assert.equal(unlike(drawn(page.root), drawn(written.scene), 10), null, JSON.stringify(did));
  await e.buffer.flush(e.id('a.glb'));
  assert.equal(unlike(drawn(page.root), drawn((await loaded(await e.disk('a.glb'))).scene), 10), null, '磁盘上那一份');
});

test('看着旧版本时按撤销、重做：一笔都不交，说回到现在再改', async (t) => {
  const { made, e, desk, sent, said, sync, hidden } = await open(t);
  desk.attempt({ [made.find('碗')]: { move: [0, 0.3, 0] } });
  desk.settle();
  await sync();
  await e.buffer.flush(e.id('a.glb'));
  const [count, bytes] = [sent.length, await e.disk('a.glb')];
  hidden.past = true;
  assert.deepEqual(desk.steps(), { undo: false, redo: false });
  desk.undo();
  desk.redo();
  await sync();
  await e.buffer.flush(e.id('a.glb'));
  assert.deepEqual([sent.length, said, (await e.disk('a.glb')).equals(bytes)], [count, ['正在看旧版本，回到现在再改', '正在看旧版本，回到现在再改'], true]);
  hidden.past = false;
  desk.undo();
  await sync();
  assert.equal(sent.length, count + 1);
});

test('只看、只按「看原来的」：文件一个字节、修改时间都不变', async (t) => {
  const { made, e, desk, page, sent, sync } = await open(t);
  const { stat } = await import('node:fs/promises');
  const at = `${e.checkout}/a.glb`;
  const [bytes, { mtimeMs }] = [await e.disk('a.glb'), await stat(at)];
  for (let n = 0; n < 5; n += 1) { desk.peek(true); desk.peek(false); page.above(made.find('碗')); desk.attempt({ [made.find('碗')]: { move: [0, n, 0] } }); desk.drop(); }
  await sync();
  await e.buffer.flush(e.id('a.glb'));
  assert.deepEqual([sent.length, (await e.disk('a.glb')).equals(bytes), (await stat(at)).mtimeMs], [0, true, mtimeMs]);
});

test('上一层缩成了零的：问它的上一层就抛那一句，挪不了', async () => {
  const made = fixture(room({ table: { scale: [0, 0, 0] } }));
  const page = await world(made.bytes, made);
  assert.throws(() => page.above(made.find('碗')), { message: '它的上一层缩成了零，挪不了' });
});
