// 真文件：进仓库的三份认出几件、叫什么；装了 three 的话和它的对象树对一遍。大的几份取过才考（test/fixtures/three-d/fetch.mjs）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { labelsOf, matchParts, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { REMOTE, cached } from './fixtures/three-d/fetch.mjs';
import { glb } from './fixtures/three-d/make.mjs';
import { realLoader, referenceParts, sortRows, stripped, tableRows } from './fixtures/three-d/oracle.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/three-d/${name}.glb`, import.meta.url));
function opened(bytes) {
  const read = readGlb(bytes);
  assert.equal(read.problem, undefined);
  return { read, table: tableOf(read.json, { src: 'h' }) };
}
const paths = (table) => [...labelsOf(table)].filter(([id]) => id !== 'model').map(([, one]) => one.path);

test('机器人：14 件、14 段动画，手脚叫得出来', () => {
  const { table } = opened(fixture('robot'));
  assert.equal(table.size, 15);
  assert.equal(table.get('model').clips.length, 14);
  assert.equal(table.get('model').clips[10].name, 'Walking');
  assert.deepEqual(paths(table).sort(), ['Arm.L', 'Arm.R', 'Foot.L', 'Foot.R', 'Hand.L', 'Hand.R', 'Head', 'Leg.L', 'Leg.R', 'LowerLeg.L', 'LowerLeg.R', 'Shoulder.L', 'Shoulder.R', 'Torso']);
  assert.ok([...table].some(([id, data]) => id !== 'model' && data.bone));
});

test('方块五件；一份摆 125 处记在整个模型上', () => {
  assert.equal(opened(fixture('cube-visibility')).table.size, 6);
  const many = opened(fixture('instancing')).table;
  assert.equal(many.size, 1);
  assert.equal(many.get('model').count, 125);
});

test('同一份认两遍：件件是准的', () => {
  for (const name of ['robot', 'cube-visibility']) {
    const { table } = opened(fixture(name));
    for (const [id, to] of matchParts(table, table)) assert.deepEqual(to, { to: id, sure: true }, `${name} ${id}`);
  }
});

async function agrees(t, bytes, load) {
  const { read, table } = opened(bytes);
  const { warn } = console;
  console.warn = () => {};
  try {
    const tree = await load(stripped(read, glb));
    assert.deepEqual(sortRows(tableRows(table, read.json)), sortRows(referenceParts(tree.root, tree.node)));
  } finally {
    console.warn = warn;
  }
}

test('进仓库的样本：和 three 的对象树归得一样', async (t) => {
  const load = await realLoader();
  if (!load) return t.skip('没装 three（装了 0.188.0 或用 THREE_DIR 指过去才跑）');
  for (const name of ['robot', 'cube-visibility', 'instancing']) await agrees(t, fixture(name), load);
});

test('现取的大样本：认出几件、和 three 归得一样', async (t) => {
  const load = await realLoader();
  const missing = [];
  for (const [name, [, , parts]] of Object.entries(REMOTE)) {
    const bytes = cached(name);
    if (!bytes) {
      missing.push(name);
      continue;
    }
    assert.equal(opened(bytes).table.size, parts + 1, name);
    if (load) await agrees(t, bytes, load);
  }
  if (missing.length) t.diagnostic(`没取到、跳过了：${missing.join('、')}（node test/fixtures/three-d/fetch.mjs 去取）`);
  if (!load) t.diagnostic('没装 three，只对了件数');
  if (missing.length === Object.keys(REMOTE).length) t.skip('大样本一份都没取');
});
