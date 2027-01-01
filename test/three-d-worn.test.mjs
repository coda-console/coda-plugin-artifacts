// 三维页面把改动穿到对象树上（model-editor/src/worn.ts）：画出来的和「把 put 的结果重新载入」一样，每片每个点、每份料都比。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as edit from '../plugin/lib/three-d/edit.mjs';
import { random } from './fixtures/three-d/make.mjs';
import { built, editable, rewritten, scramble, withEdit } from './support/three-d-edit.mjs';
import { drawn, fixture, loaded, room, unlike, world } from './support/three-d-world.mjs';

const count = (root) => { let n = 0; root.traverse(() => { n += 1; }); return n; };
const editsIn = (table) => edit.editsByPath(table);

test('随便改几样：画面上每片的每个点、每份料，和把写出的文件重新载入一样；改动没了就和打开时一样', async () => {
  const seen = { moved: 0, painted: 0, whole: 0 };
  for (let seed = 1; seed <= 250; seed += 1) {
    const made = built(editable(seed));
    const r = random(seed);
    const page = await world(made.bytes, made);
    const [nodes, first] = [count(page.root), drawn(page.root)];
    const size = edit.sizeOf(made.table.get('model')) || 1;
    for (let round = 0; round < 3; round += 1) {
      const table = scramble(made.table, r);
      let json;
      try {
        json = edit.put(made.json, table);
      } catch {
        continue;
      }
      page.wear(edit.nowOf(table), editsIn(table));
      const scale = Math.max(size, ...drawn(page.root).flatMap(({ points }) => points.map(Math.abs)));
      assert.equal(unlike(drawn(page.root), drawn((await loaded(rewritten(made.bytes, json))).scene), scale), null, `种子 ${seed} 第 ${round} 回`);
      for (const [path, one] of editsIn(table)) {
        seen.moved += Number(Boolean(one.move || one.rotate || one.scale));
        seen.painted += Number(Boolean(one.paint));
        seen.whole += Number(path === 'model');
      }
    }
    page.wear(made.table, new Map());
    assert.deepEqual([count(page.root), unlike(drawn(page.root), first, size * 1e-6)], [nodes, null], `种子 ${seed} 改动都没了`);
  }
  assert.ok(seen.moved > 200 && seen.painted > 200 && seen.whole > 30, JSON.stringify(seen));
});

test('没改动的文件一个节点都不多套、一份料都不多抄', async () => {
  const made = built(room().finish());
  const page = await world(made.bytes, made);
  const nodes = count(page.root);
  page.wear(made.table, new Map());
  page.wear(edit.nowOf(withEdit(made.table, 'model', {})), new Map([['model', {}]]));
  assert.equal(count(page.root), nodes);
});

test('两把椅子共用一份木料：改一把的颜色，另一把还是原来那份；改回来用的就是原来那份', async () => {
  const made = fixture(room());
  const page = await world(made.bytes, made);
  const [left, right] = ['椅子 1', '椅子 2'].map((name) => made.find(name, '坐面'));
  const material = (id) => page.part(id).own[0].material;
  const was = material(left);
  assert.equal(was, material(right));
  const table = withEdit(made.table, left, { paint: { 0: { color: '#3355aa', rough: 0.25 } } });
  page.wear(edit.nowOf(table), editsIn(table));
  assert.deepEqual([material(left).color.getHexString(), material(left).roughness, material(right)], ['3355aa', 0.25, was]);
  page.wear(made.table, new Map());
  assert.equal(material(left), was);
});

test('放不回文件的一样都不换，照原样抛；说在整个模型上的一点跟着整个模型走', async () => {
  const made = fixture(room());
  const page = await world(made.bytes, made);
  const spot = { part: 'model', point: [1, 0, 0] };
  const table = withEdit(made.table, 'model', { move: [0, 2, 0], rotate: [0, 90, 0] });
  const { center: c } = made.table.get('model').box;
  page.wear(edit.nowOf(table), editsIn(table));
  const on = page.at(spot).toArray();
  assert.ok(Math.hypot(on[0] - c[0], on[1] - 2, on[2] - (c[2] - (1 - c[0]))) < 1e-6, on.join());
  const before = drawn(page.root);
  assert.throws(() => page.wear(page.table, new Map([...editsIn(table), ['parts/0', { rotate: [NaN, 0, 0] }]])));
  assert.equal(unlike(drawn(page.root), before, 1e-6), null);
});
