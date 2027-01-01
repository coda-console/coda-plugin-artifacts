// 写了一半的那句换了文件跟一步（model-editor/src/host.ts 的 followedPlaces）：跟完以后每一处都发得出去。收不收问模块自己的那两个检查。
import assert from 'node:assert/strict';
import test from 'node:test';
import { followedPlaces } from '../vendor/open-artifacts/packages/model-editor/src/host.ts';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { checkPlaced, checkPlaces } from '../plugin/lib/places.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';

const ROUNDS = Number(process.env.THREE_D_DRAFT_ROUNDS ?? 400);
const code = { places: threeDPlaces };
const documents = (bytes) => threeDFormat.parse(bytes).documents;
/** 几件摆开的东西：[名字, x, 面数]，照给的次序当节点号。 */
function room(list) {
  const b = builder();
  b.roots(b.node({ name: 'room' }, list.map(([name, x, tris]) => b.node({ name, translation: [x, 0, 0], mesh: b.mesh([b.shape([1, 1, 1], tris)]) }))));
  return b.bytes();
}
const idOf = (table, name) => [...table.keys()].find((path) => table.get(path).name === name);
const turn = { yaw: 0, pitch: 0, dist: 3, target: [0, 0, 0] };
const srcOf = (table) => table.get('model').src.slice(0, 16);
const spot = (table, part, more = {}) => ({ part, src: srcOf(table), turn, ...more });
const bare = (place) => place.part === 'model' && place.point === undefined;
const left = (out) => out.places.filter(Boolean);
/** 这一句交得上去：几处时模块照它的规矩收，每一处装得下；页面自己更严，整个模型又没带点的不和别的一起。 */
function sendable(places, label = '') {
  for (const one of places) assert.ok(JSON.stringify(one).length <= 4096, label);
  if (places.length < 2) return;
  assert.ok(!places.some(bare), `${label} 整个模型又没带点的和别的在一句里：${JSON.stringify(places)}`);
  const [head, ...more] = places;
  checkPlaces(more, threeDFormat, (one) => one);
  checkPlaced(threeDFormat, head);
}
const three = [['椅子', 0, 4], ['桌子', 4, 6], ['灯', 8, 8]];

test('清单里选的两件换掉了一件：那一处去掉，说去掉几件；别的照跟', () => {
  const before = documents(room(three)), after = documents(room(three.slice(1)));
  const places = [spot(before, idOf(before, '椅子')), spot(before, idOf(before, '桌子'))];
  const out = followedPlaces(code, places, before, after, () => null);
  sendable(left(out));
  assert.deepEqual([out.places[0], out.places[1].part, out.dropped, out.whole], [null, idOf(after, '桌子'), 1, 0]);
});

test('只有它一处：就是说整个模型，时刻照留', () => {
  const before = documents(room(three)), after = documents(room(three.slice(1)));
  const out = followedPlaces(code, [spot(before, idOf(before, '椅子'))], before, after, () => null);
  assert.deepEqual([left(out).length, out.places[0].part, out.places[0].point, out.places[0].turn, out.dropped, out.whole], [1, 'model', undefined, turn, 0, 1]);
});

test('几处全认不到、都没带点：留一处整个模型', () => {
  const before = documents(room(three)), after = documents(room([['花', 20, 20]]));
  const out = followedPlaces(code, ['椅子', '桌子', '灯'].map((name) => spot(before, idOf(before, name))), before, after, () => null);
  sendable(left(out));
  assert.deepEqual([left(out).map((one) => one.part), out.dropped, out.whole], [['model'], 0, 1]);
});

test('带着点的算得出就说模型上那一点，和别的照旧一句；算不出、点不是这一版记的，和没带点的一样办', () => {
  const before = documents(room(three)), after = documents(room(three.slice(1)));
  const pointed = spot(before, idOf(before, '椅子'), { point: [0, 0.5, 0], normal: [0, 1, 0] });
  const other = spot(before, idOf(before, '桌子'));
  const kept = followedPlaces(code, [pointed, other], before, after, () => [1, 2, 3]);
  sendable(left(kept));
  assert.deepEqual([kept.places[0].part, kept.places[0].point, kept.places[0].normal, kept.dropped, kept.whole], ['model', [1, 2, 3], undefined, 0, 1]);
  const lost = followedPlaces(code, [pointed, other], before, after, () => null);
  assert.deepEqual([lost.places[0], lost.dropped], [null, 1]);
  // 记的是别的一版：号照手上这份画面去找会找到别的件上。
  let asked = 0;
  const stale = followedPlaces(code, [{ ...pointed, src: 'f'.repeat(16) }, other], before, after, () => (asked += 1, [1, 2, 3]));
  assert.deepEqual([asked, stale.places[0]], [0, null]);
});

test('没有从前的表（读回来的草稿）：拿现在这张过一遍，记着这一份的原样不动，记着别的版本的认不到', () => {
  const now = documents(room(three));
  const mine = [spot(now, idOf(now, '椅子'), { point: [0, 0.5, 0] }), spot(now, idOf(now, '桌子'))];
  const same = followedPlaces(code, mine, now, now, () => null);
  assert.deepEqual([JSON.stringify(same.places), same.dropped, same.whole], [JSON.stringify(mine), 0, 0]);
  const stale = followedPlaces(code, [{ ...mine[0], src: 'f'.repeat(16) }, mine[1]], now, now, () => null);
  sendable(left(stale));
  assert.deepEqual([stale.places[0], stale.dropped, stale.whole], [null, 1, 0]);
});

test('两处认到了同一件：并成一处，带点的那个留下', () => {
  const before = documents(room(three)), after = documents(room(three));
  const [chair, desk] = [idOf(before, '椅子'), idOf(before, '桌子')];
  const merged = { places: { follow: (place) => ({ location: place.part === desk ? { ...place, part: chair, sure: 'likely' } : place }) } };
  const out = followedPlaces(merged, [spot(before, chair), spot(before, desk, { point: [0, 0.5, 0] })], before, after, () => null);
  assert.deepEqual([out.places[0], out.places[1].part, out.dropped, out.whole], [null, chair, 0, 0]);
});

test(`随机：一句几处，文件连换几版、中间有打不开的，每跟一步都交得上去（${ROUNDS} 轮）`, () => {
  const NAMES = ['椅子', '桌子', '灯', '柜子', '床', '地毯'];
  const changed = (r, list) => {
    const next = list.map((one) => [...one]);
    for (let n = 1 + r.int(3); n > 0; n -= 1) {
      const kind = r.int(5), one = next[r.int(next.length)];
      if (kind === 0) next.push(...next.splice(0, 1 + r.int(next.length)));
      else if (kind === 1 && next.length > 1) next.splice(next.indexOf(one), 1);
      else if (kind === 2) one[0] = `新${r.int(9)}`;
      else if (kind === 3) one[1] += 3;
      else one[2] += 2;
    }
    return next;
  };
  let dropped = 0, whole = 0;
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed);
    let list = NAMES.slice(0, 3 + r.int(4)).map((name, n) => [name, n * 4, 4 + n]);
    let table = documents(room(list));
    const parts = [...table.keys()].filter((path) => path !== 'model');
    const picked = [...parts].sort(() => r.next() - 0.5).slice(0, 1 + r.int(4));
    let places = picked.map((part) => spot(table, part, r.chance(0.5) ? { point: [0, 0.5, 0] } : {}));
    if (places.length > 1 && r.chance(0.2)) places.push(spot(table, 'model', { point: [1, 1, 1] }));
    for (let step = 0; step < 4; step += 1) {
      list = changed(r, list);
      const next = documents(room(list));
      // 中间这一版打不开：不跟，下一版拿还认得的那张表对，那时没有原来的画面。
      if (r.chance(0.3)) continue;
      const out = followedPlaces(code, places, table, next, r.chance(0.7) ? () => [step, 0, 0] : () => null);
      assert.equal(out.places.length, places.length);
      assert.equal(out.dropped + left(out).length <= places.length, true);
      places = left(out);
      assert.ok(places.length >= 1, `种子 ${seed}：一处都没了`);
      sendable(places, `种子 ${seed} 第 ${step + 1} 步`);
      for (const one of places) assert.ok(one.part === 'model' || next.has(one.part), `种子 ${seed}：指着表里没有的 ${one.part}`);
      [table, dropped, whole] = [next, dropped + out.dropped, whole + out.whole];
    }
  }
  // 两样走法都真碰上过，不是空转。
  assert.ok(dropped > ROUNDS / 20 && whole > ROUNDS / 20, `去掉 ${dropped} 处，改说模型 ${whole} 处`);
});
