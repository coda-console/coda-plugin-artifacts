// 一件现在占多大、离底下多远（three-d/extent.mjs、draw/under.mjs）：和照真顶点量的比；后台进程只解一遍；助手读得到，量不成照实说。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { act } from '../plugin/lib/three-d/acts.mjs';
import { build } from '../plugin/lib/three-d/build.mjs';
import { deskFor } from '../plugin/lib/three-d/desk.mjs';
import { itemsOf, load, pose } from '../plugin/lib/three-d/draw/scene.mjs';
import { laidOut, underOf } from '../plugin/lib/three-d/draw/under.mjs';
import { factsOf } from '../plugin/lib/three-d/edit.mjs';
import { extentsIn, outliner } from '../plugin/lib/three-d/extent.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { partOfNode } from '../plugin/lib/three-d/parts.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { skip } from './support/three-d-draw.mjs';
import { env } from './support/three-d-env.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fixture = (name) => readFileSync(new URL(`./fixtures/three-d/${name}.glb`, import.meta.url));
const LARGE = new URL('../.cache/three-d/', import.meta.url);
const samples = (() => {
  try {
    return readdirSync(LARGE).filter((name) => name.endsWith('.glb'));
  } catch {
    return [];
  }
})();
const FACES = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];

/** 一个真的盒子（六面都有），中心在原点。 */
function box(b, [w, h, d]) {
  const points = Array.from({ length: 8 }, (_, n) => [n & 1 ? w / 2 : -w / 2, n & 2 ? h / 2 : -h / 2, n & 4 ? d / 2 : -d / 2]).flat();
  const min = [-w / 2, -h / 2, -d / 2], max = [w / 2, h / 2, d / 2];
  return b.mesh([{ attributes: { POSITION: b.accessor(new Float32Array(points), 5126, 'VEC3', { min, max }) }, indices: b.accessor(new Uint16Array(FACES), 5123, 'SCALAR') }]);
}
/** 一张桌子（台面 0.7～0.8）上放着碗（悬着 0.05），桌外有个球架浮着；地在 0。 */
function room() {
  const b = builder();
  const bowl = b.node({ name: 'bowl', mesh: box(b, [0.2, 0.1, 0.2]), translation: [0.1, 0.9, 0] });
  const top = b.node({ name: 'top', mesh: box(b, [1, 0.1, 1]), translation: [0, 0.75, 0] });
  const leg = b.node({ name: 'leg', mesh: box(b, [0.1, 0.7, 0.1]), translation: [0, 0.35, 0] });
  const lamp = b.node({ name: 'lamp', mesh: box(b, [0.1, 0.1, 0.1]), translation: [3, 1, 0] });
  b.roots(b.node({ name: 'table' }, [top, leg]), bowl, lamp);
  return b.bytes();
}
const named = (table, name) => [...table].find(([, data]) => data.name === name)[0];
const opened = (bytes) => factsOf(readGlb(bytes).json, { src: sha(bytes) });

/** 照真顶点：要画的每一片 → { part, position, indices }。 */
async function pieces(bytes, table) {
  const { json, bin } = readGlb(bytes), scene = await load(bytes, json, { bin, bare: true });
  return (await itemsOf(scene, pose(scene, null))).map((item) => ({ item, part: partOfNode(table, item.node) ?? 'model' }));
}
const shapesOf = (list) => {
  const shapes = new Map();
  for (const { item, part } of list) {
    if (!shapes.has(part)) shapes.set(part, outliner());
    shapes.get(part).add(item.position, item.prim.indices);
  }
  return new Map([...shapes].map(([part, one]) => [part, one.points()]));
};
/** 每一件连底下几件的真框。 */
function truth(list, table) {
  const out = new Map();
  for (const { item: { position, prim }, part } of list) {
    const up = [];
    for (let at = part; at !== null; at = at === 'model' ? null : table.get(at).up === null ? 'model' : `parts/${table.get(at).up}`) up.push(at);
    for (const at of up) if (!out.has(at)) out.set(at, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (const v of prim.indices) {
      for (let k = 0; k < 3; k += 1) {
        for (const at of up) {
          const one = out.get(at), x = position[v * 3 + k];
          if (x < one[k]) one[k] = x;
          if (x > one[k + 3]) one[k + 3] = x;
        }
      }
    }
  }
  return out;
}
/** 两个框差得最多的那一边，占 `b` 对角线多少。 */
const off = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k]))) / (Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 1);

/** 随机挪、转、缩几件（收得下的），再和放回文件以后的真顶点比。回最差差多少。 */
async function compared(bytes, seed, rounds) {
  const r = random(seed), facts = opened(bytes), shapes = shapesOf(await pieces(bytes, facts)), all = [...facts.keys()];
  const plain = extentsIn(facts, shapes, all), exact = truth(await pieces(bytes, facts), facts);
  for (const [path, box] of exact) assert.ok(off(plain.get(path), box) < 1e-7, `没动过的就是真的：${path}`);
  let worst = [0];
  for (let n = 0; n < rounds; n += 1) {
    let table = facts;
    for (let k = 0; k < 4; k += 1) {
      const path = r.pick(all), one = () => Math.round((r.next() * 2 - 1) * 170);
      const set = r.pick([{ rotate: [one(), one(), one()] }, { scale: 0.5 + r.next() }, { 'move.1': r.next(), 'move.0': -r.next() }]);
      const next = new Map([...table, ...act({ do: 'put', set: { [path]: set } }, table)]);
      try {
        build(bytes, next);
        table = next;
      } catch (error) {
        if (!error.why) throw error; // 连着骨骼的、上一层歪着缩的，本来就不收
      }
    }
    const made = build(bytes, table), real = truth(await pieces(made, table), table), got = extentsIn(table, shapes, all);
    assert.deepEqual([...got.keys()].sort(), [...real.keys()].sort());
    for (const [path, box] of real) if (off(got.get(path), box) > worst[0]) worst = [off(got.get(path), box), path, n];
  }
  return worst;
}

test('随便挪、转、缩（上下几层都动过）：和放回文件以后照真顶点量的差不到百分之一点五；没动过的一点不差', { skip }, async () => {
  for (const [name, bytes, rounds] of [['room', room(), 12], ['robot', fixture('robot'), 8], ['cube-visibility', fixture('cube-visibility'), 12], ['instancing', fixture('instancing'), 4]]) {
    const [worst, path, n] = await compared(bytes, 7, rounds);
    assert.ok(worst < 0.015, `${name} ${path} 第 ${n} 轮差 ${worst}`);
  }
});

test('真模型：同一条线', { skip: skip || (samples.length === 0 && '没取大样本') }, async () => {
  for (const name of samples.filter((one) => !/big|chess|tokyo/.test(one))) {
    const [worst, path] = await compared(readFileSync(new URL(name, LARGE)), 3, 2);
    assert.ok(worst < 0.015, `${name} ${path} 差 ${worst}`);
  }
});

test('离底下多远：悬着的量到碰着的那件；桌外的量到最低的那一处；嵌着的是负的；整个模型就一件的没得答', { skip }, async () => {
  const bytes = room(), table = opened(bytes);
  const gapOf = async (made, name, { spent } = {}) => {
    const list = await pieces(made, table), laid = laidOut(list.map(({ item }) => item), (node) => partOfNode(table, node) ?? 'model');
    const path = named(table, name), mine = new Set([path, ...[...table].filter(([, { up }]) => up !== null && `parts/${up}` === path).map(([one]) => one)]);
    return underOf(laid, mine, spent);
  };
  const near = (found, gap, on) => {
    assert.ok(Math.abs(found.gap - gap) < 1e-6, `${found.gap} 该是 ${gap}`);
    assert.equal(found.on, on === null ? null : named(table, on));
  };
  near(await gapOf(bytes, 'bowl'), 0.05, 'top');
  near(await gapOf(bytes, 'lamp'), 0.95, null);
  near(await gapOf(bytes, 'top'), 0, 'leg');
  const put = (set, name = 'bowl') => build(bytes, new Map([...table, ...act({ do: 'put', set: { [named(table, name)]: set } }, table)]));
  assert.equal(await gapOf(bytes, 'leg'), null, '它自己最低，不说嵌进了地里');
  assert.equal(await gapOf(put({ 'move.1': 0.05 }, 'leg'), 'leg'), null, '顶进台面里：头上的不是底下的');
  near(await gapOf(put({ 'move.1': -0.055 }), 'bowl'), -0.005, 'top');
  near(await gapOf(put({ 'move.1': -0.05 }), 'bowl'), 0, 'top');
  near(await gapOf(put({ 'move.0': 2 }), 'bowl'), 0.85, null);
  await assert.rejects(gapOf(bytes, 'bowl', { spent: () => { throw new Error('到点了'); } }), /到点了/);
  const alone = builder();
  alone.roots(alone.node({ name: 'one', mesh: box(alone, [1, 1, 1]) }));
  const lone = alone.bytes(), only = opened(lone), list = await pieces(lone, only);
  assert.equal(underOf(laidOut(list.map(({ item }) => item), () => 'model'), new Set(['model'])), null);
});

const desks = [];
after(() => Promise.all(desks.map((desk) => desk.close())));
async function deskIn() {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), children = [];
  const desk = deskFor({ spawn: async (...args) => children[children.push(await host.spawn(...args)) - 1] });
  desks.push(desk);
  const store = shelfAt(join(dir, 'made')), file = join(dir, 'a.glb');
  return { desk, store, children, file, given: (documents) => ({ documents, source: async () => file, store }) };
}

test('后台进程：和本进程算的一样；同一份原件只解一遍，改了不重解；离底下多远照改过的样子算', { skip }, async () => {
  const bytes = room(), world = await deskIn(), table = opened(bytes), bowl = named(table, 'bowl');
  await writeFile(world.file, bytes);
  const first = await world.desk.outlines(world.given(table));
  assert.deepEqual(first, Object.fromEntries(shapesOf(await pieces(bytes, table))));
  const lifted = new Map([...table, ...act({ do: 'put', set: { [bowl]: { 'move.1': 0.2 } } }, table)]);
  assert.equal(await world.desk.outlines(world.given(lifted)), first, '手上还留着的同一份');
  assert.equal((await readdir(world.store.dir)).length, 1);
  const { under, late } = await world.desk.under({ ...world.given(lifted), parts: [bowl, named(table, 'lamp')] });
  assert.equal(late, undefined);
  assert.ok(Math.abs(under[bowl].gap - 0.25) < 1e-6);
  assert.equal(under[bowl].on, named(table, 'top'));
  assert.equal(under[named(table, 'lamp')].on, null);
  const [child] = world.children;
  child.kill('SIGKILL');
  await child.exited;
  await world.desk.outlines(world.given(lifted));
  assert.deepEqual(await world.desk.under({ ...world.given(lifted), parts: [bowl, named(table, 'lamp')] }), { under });
  assert.equal(world.children.length, 1, '算过的不再派');
});

test('助手读得到：只有点到的几件量；改完的回执带真占的框；放稳照 gap 写一次就是 0', { skip }, async (t) => {
  const { host } = mockCoda({ state: await tempDir() }), desk = deskFor(host);
  desks.push(desk);
  const e = await env(t, { 'a.glb': room() }, { format: threeDFormatOn(desk) });
  await e.open('a.glb');
  const list = await e.call('read', { file: 'a.glb' }, 's1');
  assert.ok(list.parts.every((one) => one.extent === undefined && one.under === undefined));
  const path = /#(parts\/\d+)/.exec(list.parts.find(({ at }) => at.includes('「bowl')).at)[1];
  const read = async () => {
    const answer = await e.call('read', { file: 'a.glb', ids: [path] }, 's1');
    assert.equal(answer.unmeasured, undefined);
    return answer.parts[0];
  };
  const one = await read();
  assert.deepEqual(one.extent, { min: [0, 0.85, -0.1], max: [0.2, 0.95, 0.1] });
  assert.equal(one.under.gap, 0.05);
  const kit = async () => threeDKit({ docs: await e.documents('a.glb'), boxes: shapesOf(await pieces(room(), opened(room()))) }).box(path), close = (a, b) => a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-6, `${a} 该是 ${b}`));
  close((await kit()).min, one.extent.min); // 面板量的和助手读到的是一样的数
  assert.match(one.under.on, /^a\.glb@\d+#parts\/\d+「.*top」$/);
  const done = await e.call('write', { file: 'a.glb', writes: [{ op: 'update', path, ifMatch: one.hash, patch: { move: [0, -one.under.gap, 0] } }] }, 's1');
  assert.deepEqual(done.parts[0].extent, { min: [0, 0.8, -0.1], max: [0.2, 0.9, 0.1] });
  assert.ok(Math.abs((await read()).under.gap) < 1e-6);
  close((await kit()).max, done.parts[0].extent.max);
});

test('量不成、等不及：别的照给，照实说一句；超过件数上限的不派活', async () => {
  const bytes = room(), table = opened(bytes), ids = [named(table, 'bowl')], docs = new Map([...table].map(([path, data]) => [path, { data, sha256: 'h' }]));
  const hand = { from: (_, run) => run(async () => ''), store: {} };
  const { BufferError } = await import('../plugin/lib/errors.mjs');
  const forever = () => new Promise(() => {});
  const asked = async (desk, options, documents = table) => {
    const { threeDAgentOn } = await import('../plugin/lib/formats/three-d-agent.mjs');
    const agent = threeDAgentOn(desk, options), got = await agent.measure(documents, hand, ids);
    return agent.read(docs, { ids, ...got });
  };
  const broken = async () => { throw new BufferError('too_large', '这个模型太大'); };
  const no = await asked({ outlines: broken, under: broken }, { wait: forever });
  assert.deepEqual(no.unmeasured, { extent: '这个模型太大', under: '这个模型太大' });
  assert.equal(no.parts.length, 1);
  assert.match((await asked({ outlines: forever, under: async () => ({ under: {} }) }, { wait: async () => {} })).unmeasured.extent, /太久/);
  assert.match((await asked({ outlines: async () => ({}), under: async () => ({ under: {}, late: true }) }, { wait: forever })).unmeasured.under, /没算完/);
  const over = new Map([['model', { ...table.get('model'), over: true }], [ids[0], table.get(ids[0])]]);
  assert.equal((await asked({ outlines: () => assert.fail('派了'), under: () => assert.fail('派了') }, { wait: forever }, over)).unmeasured, undefined);
});
