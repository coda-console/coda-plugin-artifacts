// 换了文件认得出谁是谁：可以说不准，不许认成别的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprint, matchParts } from '../plugin/lib/three-d/parts.mjs';
import { CHANGES, changed, tagsOf } from './fixtures/three-d/changes.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 3000);

// ---- 一条一条的：手写两张表 ----

const part = (name, x, { tris = 12, size = [1, 1, 1] } = {}) => ({ name, tris, box: { center: [x, 0, 0], size }, nodes: [] });
const table = (parts) => new Map([['model', { box: { center: [0, 0, 0], size: [100, 10, 10] } }], ...Object.entries(parts).map(([id, data]) => [`parts/${id}`, data])]);
/** 从前的第几件 → 认到第几件、准不准；说不准是 '?'。 */
const match = (before, after) => Object.fromEntries([...matchParts(table(before), table(after))]
  .filter(([id]) => id !== 'model')
  .map(([id, to]) => [id.slice(6), to.to === null ? '?' : `${to.to.slice(6)}${to.sure ? '' : ' 推'}`]));
/** 三十件谁也不像谁的垫底：动一两件仍算次序没乱。 */
const filler = (name = (i) => `f${i}`) => Object.fromEntries(Array.from({ length: 30 }, (_, i) => [100 + i, part(name(i), 200 + i * 3, { tris: 100 + i })]));
const picked = (got, ...ids) => ids.map((id) => got[id]);

test('没动：件件是准的', () => {
  const parts = { 1: part('chair', 0), 2: part('chair', 10), 3: part('', 20, { tris: 4 }) };
  assert.deepEqual(match(parts, structuredClone(parts)), { 1: '1', 2: '2', 3: '3' });
});

test('两件一样的号对调了：看位置，不看号', () => {
  const got = match({ 1: part('chair', 0), 2: part('chair', 10) }, { 1: part('chair', 10), 2: part('chair', 0) });
  assert.deepEqual(got, { 1: '2 推', 2: '1 推' });
});

test('只改了名、只挪了地方：从前就它一件这样，认得出', () => {
  assert.deepEqual(match({ 1: part('chair', 0) }, { 1: part('stool', 0) }), { 1: '1 推' });
  assert.deepEqual(match({ 1: part('chair', 0) }, { 7: part('chair', 50) }), { 1: '7 推' });
});

test('又改名又挪：跟删一件、添一件分不开，说不准', () => {
  assert.deepEqual(match({ 1: part('chair', 0) }, { 7: part('stool', 50) }), { 1: '?' });
});

test('从前有两件一样的，只剩一件像的：不因为它名字对得上就认', () => {
  assert.deepEqual(match({ 1: part('a', 0), 2: part('b', 10) }, { 3: part('a', 50) }), { 1: '?', 2: '?' });
});

test('删了一件，另起名字的副本顶了它的号：同号不同名不认', () => {
  assert.equal(match({ 1: part('lamp', 0), ...filler() }, { 1: part('lamp.001', 50), ...filler() })[1], '?');
});

test('次序没乱、同号同名：双胞胎都挪了还认得出；次序乱了就说不准', () => {
  const before = { 1: part('chair', 0), 2: part('chair', 10), ...filler() };
  const after = { 1: part('chair', 40), 2: part('chair', 50), ...filler() };
  assert.deepEqual(picked(match(before, after), 1, 2), ['1 推', '2 推']);
  const lone = { 1: part('chair', 0), 2: part('chair', 10) };
  assert.deepEqual(match(lone, { 3: part('chair', 40), 4: part('chair', 50) }), { 1: '?', 2: '?' });
});

test('次序没乱，但同号那件站在另一个双胞胎的老位置上，或原地还站着一件像它的：不认号', () => {
  const before = { 1: part('chair', 0), 2: part('chair', 10), ...filler() };
  assert.equal(match(before, { 1: part('chair', 10), 2: part('chair', 50), ...filler() })[1], '?');
  const stacked = { 1: part('chair', 0), 2: part('chair', 0), ...filler() };
  assert.equal(match(stacked, { 1: part('chair', 40), 2: part('chair', 0), ...filler() })[1], '?');
});

test('形状变了：次序没乱、同号同名、从前没有双胞胎', () => {
  const before = { 1: part('seat', 0), ...filler() };
  assert.equal(match(before, { 1: part('seat', 0, { tris: 40 }), ...filler() })[1], '1 推');
  assert.equal(match(before, { 1: part('lid', 0, { tris: 40 }), ...filler() })[1], '?'); // 不同名
  assert.equal(match({ 1: part('seat', 0), 2: part('seat', 10), ...filler() }, { 1: part('seat', 0, { tris: 40 }), 2: part('seat', 10), ...filler() })[1], '?'); // 从前有双胞胎
  assert.equal(match({ 1: part('seat', 0), 2: part('x', 10) }, { 1: part('seat', 0, { tris: 40 }), 2: part('y', 10) })[1], '?'); // 次序乱了
});

test('全没名字，删了一件，后一件顺到它的号上：不当成它改了形状', () => {
  const unnamed = filler(() => '');
  // 删了 1，和 3 一模一样的 2 顺到 1 号、又挪了：2 自己认不出来，1 号位上的也不能算是从前的 1。
  const before = { 1: part('', 0), 2: part('', 10, { tris: 50 }), 3: part('', 20, { tris: 50 }), ...unnamed };
  const after = { 1: part('', 40, { tris: 50 }), 3: part('', 20, { tris: 50 }), ...unnamed };
  assert.deepEqual(picked(match(before, after), 1, 2, 3), ['?', '?', '3']);
});

test('删了一件，另一件一模一样的挪到它的老位置上：带着别件的名字，不认', () => {
  const got = match({ 1: part('cup', 0), 2: part('cup.001', 10) }, { 1: part('cup.001', 0) });
  assert.equal(got[1], '?');
  const blank = match({ 1: part('leg', 0), 2: part('', 10) }, { 1: part('', 0) });
  assert.equal(blank[1], '?');
});

test('原件原地改了样子、别处多了一件副本：不认到副本上', () => {
  // 副本同名
  assert.equal(match({ 1: part('seat', 0), ...filler() }, { 1: part('seat', 0, { tris: 40 }), 2: part('seat', 30), ...filler() })[1], '?');
  // 副本另起了名字、占着原地，原来的名字还在别的件上
  assert.equal(match({ 1: part('pot', 0), ...filler() }, { 1: part('pot.001', 0), 3: part('pot', 60, { tris: 40 }), ...filler() })[1], '?');
});

test('几何和层级都没变，叠在同一处的几件里删了一件、别处添了一件：号上站着的是另一件的名字，不说是准的', () => {
  const formed = (parts) => { const made = table(parts); made.get('model').form = '一样'; return made; };
  const got = (before, after) => [...matchParts(formed(before), formed(after))].slice(1).map(([id, to]) => [id.slice(6), to.to?.slice(6) ?? '?', to.sure ?? false]);
  const stacked = { 1: part('a', 0), 2: part('b', 0), 3: part('c', 0) };
  assert.deepEqual(got(stacked, { 1: part('b', 0), 2: part('c', 0), 3: part('c', 50) }).filter(([, , sure]) => sure), []);
  // 只是改了个名、两件不叠着的换了名字：号照旧是准的。
  assert.deepEqual(got(stacked, { ...stacked, 1: part('新名字', 0) }), [['1', '1', true], ['2', '2', true], ['3', '3', true]]);
  assert.deepEqual(got({ 1: part('a', 0), 2: part('b', 50) }, { 1: part('b', 0), 2: part('a', 50) }), [['1', '1', true], ['2', '2', true]]);
});

test('两件从前的认到同一件新的：靠前的规则说了算，一样靠前都说不准', () => {
  // 1 在原地（第一条）；2 从前和它一样、现在没了
  const before = { 1: part('chair', 0), 2: part('chair', 10), ...filler() };
  assert.deepEqual(picked(match(before, { 1: part('chair', 0), ...filler() }), 1, 2), ['1', '?']);
  const stacked = { 1: part('a', 0), 2: part('a', 0) };
  assert.deepEqual(match(stacked, { 5: part('a', 0) }), { 1: '?', 2: '?' });
});

test('新表超限、没有件：都说不准；整个模型永远是整个模型', () => {
  const out = matchParts(table({ 1: part('a', 0) }), table({}));
  assert.deepEqual([...out], [['model', { to: 'model', sure: true }], ['parts/1', { to: null }]]);
});

test('指纹只看三角形数和外框，三边差一点算一样', () => {
  assert.deepEqual(fingerprint(part('a', 0, { tris: 9, size: [1, 2, 3] })), [9, 1, 2, 3]);
  assert.equal(match({ 1: part('a', 0) }, { 2: part('a', 0, { size: [1.01, 1, 1] }) })[1], '2 推');
  assert.equal(match({ 1: part('a', 0) }, { 2: part('a', 30, { size: [1.1, 1, 1] }) })[1], '?');
});

// ---- 随机 ----

const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 0.02 * Math.max(Math.abs(v), Math.abs(b[k]), 1e-9));

/**
 * 认到的和暗记对不上时，改完的文件本来分不分得出：认到的那件样子一样，又占着同名或原地里的一样，
 * 而真身不比它更像（删了，或两样都不占）——那和「改了个名」「挪了一下」写出来是同一份文件。
 */
function tellable(before, after, id, to) {
  const tags = tagsOf(before, id);
  const p = before.table.get(id);
  const reach = 0.005 * Math.hypot(...before.table.get('model').box.size);
  const has = (x) => [x.name === p.name, Math.hypot(...p.box.center.map((v, k) => v - x.box.center[k])) <= reach, near(fingerprint(p), fingerprint(x))];
  const truth = [...after.table.keys()].filter((k) => k !== 'model' && tagsOf(after, k).some((t) => tags.includes(t))).map((k) => has(after.table.get(k)));
  const got = has(after.table.get(to));
  const better = truth.some((t) => t.every((v, k) => v || !got[k]) && t.some((v, k) => v && !got[k]));
  return !(got[2] && (got[0] || got[1]) && !better);
}

function round(seed, kinds) {
  const { before, after, applied } = changed(seed, kinds);
  const tally = { parts: 0, right: 0, unsure: 0, same: 0, wrong: [] };
  if (after.table.get('model').over || before.table.get('model').over) return tally;
  for (const [id, to] of matchParts(before.table, after.table)) {
    if (id === 'model') continue;
    tally.parts += 1;
    if (to.to === null) tally.unsure += 1;
    else if (tagsOf(before, id).some((tag) => tagsOf(after, to.to).includes(tag))) tally.right += 1;
    else if (tellable(before, after, id, to.to)) tally.wrong.push(`种子 ${seed}（${applied.join('+')}）${id} 认成 ${to.to}${to.sure ? '，还说是准的' : ''}`);
    else tally.same += 1;
  }
  return tally;
}

function many(from, count, kinds) {
  const total = { parts: 0, right: 0, unsure: 0, same: 0, wrong: [] };
  for (let seed = from; seed < from + count; seed += 1) {
    const one = round(seed, kinds);
    for (const key of ['parts', 'right', 'unsure', 'same']) total[key] += one[key];
    total.wrong.push(...one.wrong);
  }
  return total;
}

test('随机几样混着改：不认成别的', (t) => {
  const got = many(1, ROUNDS);
  t.diagnostic(`件次 ${got.parts}，认对 ${got.right}，说不准 ${got.unsure}，文件里本来分不出 ${got.same}，认错 ${got.wrong.length}`);
  assert.deepEqual(got.wrong.slice(0, 5), []);
  assert.ok(got.right > got.parts * 0.8, `说不准的太多：认对 ${got.right} / ${got.parts}`);
});

test('随机只改一样：不认成别的', (t) => {
  for (const kind of Object.keys(CHANGES)) {
    const got = many(1, Math.ceil(ROUNDS / 4), [kind]);
    t.diagnostic(`${kind}：件次 ${got.parts}，说不准 ${got.unsure}，分不出 ${got.same}，认错 ${got.wrong.length}`);
    assert.deepEqual(got.wrong.slice(0, 5), [], kind);
  }
});
