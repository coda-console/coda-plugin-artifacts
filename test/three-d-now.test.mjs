// 认的、改的分开以后，读的地方都过同一个「现在什么样」（接口稿第八节，一行一组）。改动这里直接写在文档上：写入口还没有。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import * as main from '../plugin/main.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { compactStateAt, readHistory } from '../plugin/lib/history.mjs';
import { fileDir, fileIdOf } from '../plugin/lib/files.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { walk } from '../plugin/lib/place.mjs';
import { along } from '../plugin/lib/places.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { act } from '../plugin/lib/three-d/acts.mjs';
import { build } from '../plugin/lib/three-d/build.mjs';
import { compare } from '../plugin/lib/three-d/compare.mjs';
import { deskFor, viewOf } from '../plugin/lib/three-d/desk.mjs';
import { nowOf, RULES, sizeOf } from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { formOf, rounded, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { connectParts } from '../plugin/view/host/capabilities/parts.mjs';
import { builder, glb, random } from './fixtures/three-d/make.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { skip } from './support/three-d-draw.mjs';
import { built, editable, opened, putting, scramble } from './support/three-d-edit.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
// 顶上的 await 要在头一个 test 之前做完：夹在中间的话，后面那几条不算进结果里。
const host = mockCoda({ state: await tempDir() }).coda;
const desk = deskFor(host, {});
const store = shelfAt(await tempDir());
after(() => desk.close());

/** 一张桌子（上面一只碗）、两把椅子（共用木料），都摆开。`extra`：再挂在房间里的节点。 */
function room({ colors = {}, dup = false } = {}) {
  const b = builder();
  const paint = (name, color) => {
    const i = b.material(name);
    b.json.materials[i] = { name, pbrMetallicRoughness: { baseColorFactor: color, roughnessFactor: 0.8 } };
    return i;
  };
  const wood = paint('wood', colors.wood ?? [0.5, 0.25, 0.1, 1]), cloth = paint('cloth', [0.1, 0.2, 0.7, 1]);
  const other = dup ? paint('cloth again', [0.1, 0.2, 0.7, 1]) : cloth;
  const bowl = b.node({ name: 'bowl', mesh: b.mesh([{ ...b.shape([0.4, 0.3, 0.4], 12), material: cloth }]), translation: [0.3, 0.8, 0] });
  const desk = b.node({ name: 'desk', mesh: b.mesh([{ ...b.shape([2, 0.5, 1], 12), material: wood }]), translation: [0, 0, 0] }, [bowl]);
  const seat = b.mesh([{ ...b.shape([0.6, 1, 0.6], 12), material: wood }, { ...b.shape([0.5, 0.2, 0.5], 4), material: cloth }, { ...b.shape([0.5, 0.1, 0.5], 4), material: other }], 'seat');
  const left = b.node({ name: 'left', mesh: seat, translation: [-2.5, 0, 0] });
  const right = b.node({ name: 'right', mesh: seat, translation: [2.5, 0, 0] });
  b.roots(b.node({ name: 'room' }, [desk, left, right]));
  b.finish();
  return { bytes: b.bytes(), desk: `parts/${desk}`, bowl: `parts/${bowl}`, left: `parts/${left}`, right: `parts/${right}` };
}

/** 解析出来的那几份 → 缓冲层里的样子（路径 → { path, data }）；`edits`：写在哪几件上。 */
const parsed = (bytes) => threeDFormat.parse(bytes).documents;
/** 第一、二段打开时记下的样子（那时的 parse 就是这一句）。 */
const oldTable = (bytes) => {
  const { json, bin } = readGlb(bytes);
  return tableOf(json, { src: sha(bytes), form: sha(formOf(json)), bin, hash: sha });
};
const edited = (table, edits = {}) => new Map([...table].map(([path, data]) => [path, edits[path] ? { ...data, ...edits[path] } : data]));
const docs = (table) => new Map([...table].map(([path, data]) => [path, { path, data }]));
const read = (table, how) => threeDFormat.agent.read(docs(table), how);
const allIds = (table) => [...table.keys()].filter((path) => path !== 'model');
const noPrints = (value) => JSON.parse(JSON.stringify(value, (key, one) => (key === 'shape' || key === 'finish' ? undefined : one)));

const MOVE = { move: [0, 0, 1.5] };
const BLUE = { paint: { 0: { color: '#2233cc' } } };

test('打开认出来的是新样子的表（带 looks），老样子的工具照读', () => {
  const made = room();
  const table = parsed(made.bytes);
  assert.equal(table.get(made.left).looks.length, 2);
});

test('read、看某一版：没改过的和从前逐字一样（指纹的字可以变），认的那半另记的几样不露出来（给 ids 时几种料现在的颜色除外，写颜色要照它）', () => {
  const made = room();
  const [now, was] = [parsed(made.bytes), oldTable(made.bytes)];
  const bare = ({ parts, ...rest }) => ({ ...rest, parts: parts.map((one) => (one.data ? { ...one, data: (({ looks, ...data }) => data)(one.data) } : one)) });
  for (const how of [{}, { ids: allIds(now) }]) assert.deepEqual(noPrints(bare(read(now, how))), noPrints(read(was, how)));
  for (const full of [false, true]) assert.deepEqual(noPrints(threeDFormat.versionForAgent(now, { full })), noPrints(threeDFormat.versionForAgent(was, { full })));
});

test('read、看某一版：挪过的给现在的中心，另有 edits，只写在改过的件上', () => {
  const made = room();
  const table = edited(parsed(made.bytes), { [made.left]: MOVE, model: { scale: 2 } });
  const one = read(table, { ids: [made.left, made.right] });
  const left = one.parts.find((p) => p.part === made.left), right = one.parts.find((p) => p.part === made.right);
  assert.deepEqual(left.data.box.center, nowOf(table).get(made.left).box.center);
  assert.notDeepEqual(left.data.box.center, parsed(made.bytes).get(made.left).box.center);
  assert.deepEqual([left.edits, right.edits, one.model.edits], [MOVE, undefined, { scale: 2 }]);
  assert.ok(!('own' in left.data) && !('stand' in left.data) && !('move' in left.data));
  const list = read(table);
  assert.deepEqual(list.parts.find((p) => p.part === made.left).edits, MOVE);
  const full = threeDFormat.versionForAgent(table, { full: true });
  assert.deepEqual(full.parts.find((p) => p.part === made.left).edits, MOVE);
  assert.deepEqual(full.model.edits, { scale: 2 });
});

test('第一、二段留下的表照原样读（没改可言）', () => {
  const made = room();
  const was = oldTable(made.bytes);
  for (const part of read(was, { ids: allIds(was) }).parts) assert.deepEqual([part.data, part.edits], [was.get(part.part), undefined]);
});

// ---- 比两版 ----

const changesOf = (out) => Object.fromEntries(out.changed.map(({ part, name, ...rest }) => [part, rest]));

test('比两版，没有改动：和从前逐字一样', () => {
  const [a, b] = [room(), room({ colors: { wood: [0.9, 0.1, 0.1, 1] } })];
  assert.deepEqual(compare(parsed(a.bytes), parsed(b.bytes)), compare(oldTable(a.bytes), oldTable(b.bytes)));
});

test('比两版：挪了的答 moved 和挪了多少；桌上的碗跟着走，不算挪；原地转也算', () => {
  const made = room();
  const table = parsed(made.bytes);
  const chair = changesOf(compare(table, edited(table, { [made.left]: MOVE })));
  assert.deepEqual(chair, { [made.left]: { moved: true, by: [0, 0, 1.5] } });
  const desk = changesOf(compare(table, edited(table, { [made.desk]: MOVE })));
  assert.deepEqual(desk, { [made.desk]: { moved: true, by: [0, 0, 1.5] } });
  const turned = changesOf(compare(table, edited(table, { [made.left]: { rotate: [0, 90, 0] } })));
  assert.deepEqual(turned, { [made.left]: { moved: true, by: [0, 0, 0], turned: 90 } });
  const grown = changesOf(compare(table, edited(table, { [made.left]: { scale: 2 } })));
  assert.deepEqual(grown, { [made.left]: { moved: true, by: [0, 0, 0], times: 2 } });
});

test('比两版：换色答 finish；整个挪只记在整个模型上', () => {
  const made = room();
  const table = parsed(made.bytes);
  assert.deepEqual(changesOf(compare(table, edited(table, { [made.left]: BLUE }))), { [made.left]: { fields: ['finish'] } });
  const whole = compare(table, edited(table, { model: { move: [1, 0, 0], rotate: [0, 45, 0] } }));
  assert.deepEqual(whole.changed, []);
  assert.deepEqual(whole.model, ['moved']);
  const same = compare(edited(table, { [made.left]: MOVE }), edited(table, { [made.left]: MOVE }));
  assert.deepEqual([same.changed, same.model], [[], undefined]);
});

// 第 8 笔的四处。「外面挪的」：不经我们改，直接换进来一份摆得不一样的原件。
const relaid = (bytes, fields) => {
  const { json, bin } = readGlb(bytes);
  for (const [path, change] of Object.entries(fields)) Object.assign(json.nodes[Number(path.slice(6))], change);
  return glb(json, bin);
};

test('比两版：外面换进来的那份里挪了桌子，照样答挪了，不说桌上的碗变了；挪的量和我们自己挪的一样', () => {
  const made = room(), table = parsed(made.bytes);
  const moved = compare(table, parsed(relaid(made.bytes, { [made.desk]: { translation: MOVE.move } })));
  assert.deepEqual(changesOf(moved), { [made.desk]: { moved: true, by: MOVE.move } });
  assert.deepEqual(changesOf(moved), changesOf(compare(table, edited(table, { [made.desk]: MOVE }))));
  assert.equal(moved.original, '换过了');
  // 整个挪过的：几件各说各的；不分件的只有整个模型可说，说它的外框变了。
  const single = builder();
  single.roots(single.node({ name: 'chair', mesh: single.mesh([single.shape([1, 2, 1], 12)]) }));
  single.finish();
  const one = single.bytes();
  assert.deepEqual(compare(parsed(one), parsed(relaid(one, { 'parts/0': { translation: MOVE.move } }))).model, ['box']);
  const turned = compare(table, parsed(relaid(made.bytes, { [made.left]: { rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] } })));
  assert.deepEqual(changesOf(turned), { [made.left]: { moved: true, by: [0, 0, 0], turned: 90 } });
});

test('比两版：我们写出来的那份当外面换进来的，和改它的那张表比：没有一件说挪了、变了', () => {
  let tried = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const from = built(editable(seed));
    const got = putting(from.json, scramble(from.table, random((seed - 1) * 7 + 1), 1));
    const out = compare(got.table, opened(build(from.bytes, got.table)).table);
    if (out.unsure.length || out.added.length) continue; // 两件长得一样、认不准的，是认件的事
    assert.deepEqual([out.changed, out.model], [[], undefined], `种子 ${seed}`);
    tried += 1;
  }
  assert.ok(tried > 280, `${tried}`);
  // 骨架里常有的：上一层缩到百分之一、底下放大一百倍，转过的轴上末位不齐，不算挪。
  const b = builder();
  const foot = b.node({ name: 'foot', mesh: b.mesh([b.shape([0.002, 0.004, 0.002], 12)]), rotation: [Math.fround(-0.7071068), 1e-7, Math.fround(5.1e-8), Math.fround(0.7071067)], scale: [100, Math.fround(99.99998), Math.fround(100.00002)] });
  b.roots(b.node({ name: 'rig', mesh: b.mesh([b.shape([1, 1, 1], 12)]), scale: [1, Math.fround(1.0000002), 1] }, [foot]), b.node({ name: 'other', mesh: b.mesh([b.shape([2, 1, 1], 12)]) }));
  const made = built(b.finish()), turned = edited(made.table, { [`parts/${foot}`]: { rotate: [0, 90, 0] } });
  assert.deepEqual(changesOf(compare(turned, opened(build(made.bytes, turned)).table)), {});
  // 上一层放大一百倍的，挪最小的一步也说得出来：差多少照模型里看到的算。
  const big = builder();
  const cup = big.node({ name: 'cup', mesh: big.mesh([big.shape([0.002, 0.004, 0.002], 12)]) });
  big.roots(big.node({ name: 'desk', mesh: big.mesh([big.shape([0.01, 0.01, 0.01], 12)]), scale: [100, 100, 100] }, [cup]), big.node({ name: 'other', mesh: big.mesh([big.shape([2, 1, 1], 12)]) }));
  const still = built(big.finish()).table, nudged = edited(still, { [`parts/${cup}`]: { move: [0.00002, 0, 0] } });
  assert.deepEqual(changesOf(compare(still, nudged)), { [`parts/${cup}`]: { moved: true, by: [0.00002, 0, 0] } });
});

test('比两版：整个模型放得再大、缩得再小，单件挪最小的一步都说得出来，没挪的不说', () => {
  const made = room(), table = parsed(made.bytes);
  for (const scale of [0.01, 1, 100]) {
    const whole = edited(table, { model: { scale } }), step = 10 ** Math.round(Math.log10(sizeOf(table.get('model')))) / 1e5;
    const nudged = edited(whole, { [made.left]: { move: [step, 0, 0] } });
    assert.deepEqual(changesOf(compare(whole, nudged)), { [made.left]: { moved: true, by: [rounded(step * scale), 0, 0] } }, `${scale}`);
    const out = compare(table, whole);
    assert.deepEqual([out.changed, out.model], [[], scale === 1 ? undefined : ['moved']], `${scale}`);
  }
});

test('比两版：认法不同的，摆在哪也没比，说出来，不当没挪', () => {
  const made = room(), was = oldTable(made.bytes), now = parsed(relaid(made.bytes, { [made.left]: { translation: [-2.5, 0, 9] } }));
  for (const [a, b] of [[was, now], [now, was]]) {
    const out = compare(a, b);
    assert.deepEqual([out.unchecked, out.note], [['finish', 'box', 'moved'], '这两版是用不同的认法认的，样子、外框和摆在哪没比']);
  }
});

test('比两版：只挪了底下的一件，上一层和整个模型不跟着说形状变了；换了顶点、换了色的照旧一层层说上去', () => {
  const made = room(), table = parsed(made.bytes);
  const bowl = compare(table, edited(table, { [made.bowl]: MOVE }));
  assert.deepEqual([changesOf(bowl), bowl.model], [{ [made.bowl]: { moved: true, by: [0, 0, 1.5] } }, undefined]);
  const blue = compare(table, edited(table, { [made.bowl]: BLUE }));
  assert.deepEqual([changesOf(blue), blue.model], [{ [made.bowl]: { fields: ['finish'] }, [made.desk]: { fields: ['finish'] } }, ['finish']]);
  // 自己又挪又换的，两样都说。
  const both = compare(table, edited(table, { [made.desk]: { ...MOVE, ...BLUE } }));
  assert.deepEqual(changesOf(both), { [made.desk]: { fields: ['finish'], moved: true, by: [0, 0, 1.5] } });
});

test('比两版：页面手上的表已经过了 nowOf，答的和模块一个样', () => {
  const made = room(), table = parsed(made.bytes);
  for (const edits of [{ model: { move: [1, 0, 0] } }, { [made.desk]: MOVE }, { [made.left]: BLUE, [made.bowl]: MOVE }]) {
    const next = edited(table, edits);
    assert.deepEqual(compare(nowOf(table), nowOf(next)), compare(table, next), JSON.stringify(edits));
  }
});

test('一步的说法、比两版、批注说的是一回事：挪了没有、往哪挪了多少、换没换色', () => {
  const made = room(), r = random(5), paths = [made.desk, made.bowl, made.left, 'model'], seen = { moved: 0, painted: 0, still: 0 };
  const TURNS = [[0, 90, 0], [180, 180, 180], [0, 360, 0], [90, 30, 0], [90, 0, -30], [0, 180, 0], [180, 0, 180]];
  let table = parsed(made.bytes);
  for (let n = 0; n < 400; n += 1) {
    const path = r.pick(paths), set = {};
    if (r.chance(0.5)) set[`move.${r.int(3)}`] = r.pick([0, 0.25, -1.5]);
    if (r.chance(0.5)) set.rotate = r.pick([null, ...TURNS]);
    if (r.chance(0.2)) set.scale = r.pick([null, 0.5, 2]);
    if (path !== 'model' && r.chance(0.3)) set['paint.0.color'] = r.pick([null, '#2233cc', '#cc3322']);
    if (!Object.keys(set).length) continue;
    const next = new Map([...table, ...act({ do: 'put', set: { [path]: set } }, table)]);
    const said = threeDFormat.annotate(path, table.get(path), next.get(path), next) ?? {}, label = `第 ${n} 次 ${path} ${JSON.stringify([table.get(path).rotate, set])}`;
    const out = compare(table, next), one = path === 'model' ? { moved: out.model?.includes('moved'), fields: [] } : out.changed.find(({ part }) => part === path) ?? {};
    const moved = Boolean(said.move || said.rotate || said.scale), painted = Boolean(said.color);
    assert.equal(Boolean(one.moved), moved, label);
    assert.equal(Boolean(one.fields?.includes('finish')), painted, label);
    if (path !== 'model') {
      const went = threeDPlaces.follow(spot(table, path), step(table, next, 'model'));
      assert.equal(went.touched, moved || painted, label);
      if (said.move && !said.rotate && !said.scale) for (const k of [0, 1, 2]) assert.ok(Math.abs(one.by[k] - said.move[k]) < 1e-4, `${label} ${one.by} ${said.move}`);
    }
    seen[moved ? 'moved' : painted ? 'painted' : 'still'] += 1;
    table = next;
  }
  assert.ok(seen.moved > 100 && seen.painted > 5 && seen.still > 5, JSON.stringify(seen));
});

test('比两版：同一份原件的老表和新表，认的照现在认的，只比改的', () => {
  const made = room();
  const [was, now] = [oldTable(made.bytes), parsed(made.bytes)];
  for (const [a, b] of [[was, now], [now, was]]) {
    const out = compare(a, b);
    assert.deepEqual([out.changed, out.model, out.added, out.unsure], [[], undefined, [], []]);
  }
  assert.deepEqual(changesOf(compare(was, edited(now, { [made.left]: BLUE }))), { [made.left]: { fields: ['finish'] } });
});

test('认法有号：打开认出来的记着这一段的号，没写的当 1；按它认要不要重认', () => {
  const made = room();
  const [now, was] = [parsed(made.bytes), oldTable(made.bytes)];
  assert.deepEqual([now.get('model').rules, was.get('model').rules], [RULES, undefined]);
  // 有 looks、没写号的也是老认法认的：照原件重认。
  const unnumbered = new Map([...now].map(([path, data]) => [path, path === 'model' ? (({ rules, ...rest }) => rest)(data) : data]));
  assert.deepEqual(threeDFormat.refresh(unnumbered, now), now);
});

test('认法有号：两份原件、一老一新，样子和外框借不着现在认的：不比这两项，说出来，不说没变', () => {
  const [a, b] = [room(), room({ colors: { wood: [0.9, 0.1, 0.1, 1] } })];
  // 老认法算出来的外框和现在的不一样（带骨骼的件差着数）：这里照样摆一件。
  const was = oldTable(a.bytes);
  const chair = was.get(a.left);
  was.set(a.left, { ...chair, box: { ...chair.box, size: chair.box.size.map((v) => v + 0.3) } });
  for (const [x, y] of [[was, parsed(b.bytes)], [parsed(b.bytes), was]]) {
    const out = compare(x, y);
    assert.deepEqual([out.changed, out.model, out.original], [[], undefined, '换过了']);
    assert.deepEqual([out.unchecked, out.note], [['finish', 'box', 'moved'], '这两版是用不同的认法认的，样子、外框和摆在哪没比']);
  }
  // 批注跟一步读同一份：没比的不算改过。
  assert.equal(along(threeDPlaces, spot(was, a.left), [step(was, parsed(b.bytes), 'model')]).touched, false);
  // 号一样的两版照常全比，也不带这两项。
  const same = compare(parsed(a.bytes), parsed(b.bytes));
  assert.deepEqual([same.unchecked, same.note, same.changed.length > 0], [undefined, undefined, true]);
  assert.equal(compare(oldTable(a.bytes), oldTable(b.bytes)).unchecked, undefined);
});

test('样子指纹照内容认料：一件里两种一模一样的料和一种是一个样', () => {
  const [one, two] = [room(), room({ dup: true })];
  const [a, b] = [nowOf(parsed(one.bytes)), nowOf(parsed(two.bytes))];
  assert.equal(b.get(two.left).looks.length, a.get(one.left).looks.length + 1);
  assert.equal(b.get(two.left).finish, a.get(one.left).finish);
  // 两种本来不一样的改成一样，和原来就是一种的也是一个样。
  const merged = nowOf(edited(parsed(one.bytes), { [one.left]: { paint: { 1: { color: '#000000' } } } }));
  const apart = nowOf(edited(parsed(two.bytes), { [two.left]: { paint: { 1: { color: '#000000' }, 2: { color: '#000000' } } } }));
  assert.equal(apart.get(two.left).finish, merged.get(one.left).finish);
});

test('超过两千件的只记整个模型：换了颜色照样比得出来', () => {
  const many = (color) => {
    const b = builder();
    const i = b.material('paint');
    b.json.materials[i] = { name: 'paint', pbrMetallicRoughness: { baseColorFactor: color } };
    const mesh = b.mesh([{ ...b.shape(), material: i }]);
    b.roots(...Array.from({ length: 2001 }, (_, n) => b.node({ name: `n${n}`, mesh, translation: [n, 0, 0] })));
    b.finish();
    return parsed(b.bytes());
  };
  const [red, green] = [many([1, 0, 0, 1]), many([0, 1, 0, 1])];
  assert.equal(red.get('model').over, true);
  assert.deepEqual(compare(red, green).model, ['finish']);
});

// ---- 批注跟一步 ----

const src = (table) => table.get('model').src.slice(0, 16);
const spot = (table, part, more = {}) => ({ part, src: src(table), words: 'x', ...more });
/** 一次只改改动的那种改动，和缓冲层走版本记录时交的一样。 */
const step = (before, after_, path) => ({ path, before: before.get(path), after: after_.get(path), documents: { before, after: after_ } });

test('批注：挪了那一件答改过，没挪的那把不变；换色也答改过；点和编号原样', () => {
  const made = room();
  const table = parsed(made.bytes);
  for (const edit of [MOVE, BLUE, { rotate: [0, 90, 0] }]) {
    const next = edited(table, { [made.left]: edit });
    const at = spot(table, made.left, { point: [0, 0.5, 0.3] });
    assert.equal(threeDPlaces.tell(at).wide, true, '改动记在件上，批注得看整份');
    const went = along({ tell: threeDPlaces.tell, follow: threeDPlaces.follow }, at, [step(table, next, made.left)]);
    assert.deepEqual([went.touched, went.location], [true, at], JSON.stringify(edit));
    const other = along(threeDPlaces, spot(table, made.right), [step(table, next, made.left), step(table, next, made.right)]);
    assert.deepEqual([other.touched, other.location.sure], [false, undefined]);
  }
  const same = along(threeDPlaces, spot(table, made.left), [step(table, table, made.left)]);
  assert.equal(same.touched, false);
});

test('批注：点在一组上、挪的是底下的，标推的；只换色不标；整个挪，件上的批注不算改过', () => {
  const made = room();
  const table = parsed(made.bytes);
  const at = spot(table, made.desk, { point: [0.2, 0.3, 0] });
  const moved = threeDPlaces.follow(at, step(table, edited(table, { [made.bowl]: MOVE }), 'model'));
  assert.deepEqual([moved.location.sure, moved.touched], ['likely', true]);
  const colored = threeDPlaces.follow(at, step(table, edited(table, { [made.bowl]: BLUE }), 'model'));
  assert.deepEqual([colored.location.sure, colored.touched], [undefined, true]);
  const whole = threeDPlaces.follow(spot(table, made.left), step(table, edited(table, { model: MOVE }), 'model'));
  assert.equal(whole.touched, false);
});

test('批注：说在整个模型一点上的，底下有件挪了标推的；整个挪不标', () => {
  const made = room();
  const table = parsed(made.bytes);
  const at = { part: 'model', src: src(table), point: [0, 1, 0] };
  assert.ok(threeDPlaces.tell(at).wide, '要看整份才知道');
  const part = threeDPlaces.follow(at, step(table, edited(table, { [made.bowl]: MOVE }), 'model'));
  assert.equal(part.location.sure, 'likely');
  const whole = threeDPlaces.follow(at, step(table, edited(table, { model: MOVE }), 'model'));
  assert.deepEqual([whole.location, whole.touched], [at, true]);
});

test('批注：换了原件照旧跟；老表升上来的那一步，没变的件不算改过', () => {
  const made = room();
  const bytes = room({ colors: { wood: [0.9, 0.1, 0.1, 1] } }).bytes;
  const [was, now] = [oldTable(made.bytes), parsed(bytes)];
  const at = spot(was, made.bowl);
  const went = along(threeDPlaces, at, [step(was, now, 'model'), step(was, now, made.bowl)]);
  assert.deepEqual([went.location.part, went.location.src, went.location.sure, went.touched], [made.bowl, src(now), undefined, false]);
  // 新表对新表：颜色变了照旧算改过。
  const first = parsed(made.bytes);
  const colored = threeDPlaces.follow(spot(first, made.left), step(first, now, 'model'));
  assert.equal(colored.touched, true);
});

/** 走版本用的记录：第 1 版 `was`，第 2 版只改了 `changed` 那一份。 */
const recorded = (was, now, changed) => ({
  head: 2,
  first: 1,
  lacks: () => null,
  steps: (low, high, paths) => (high >= 2 && low < 2 && (!paths || paths.includes(changed)) ? [{ v: 2, path: changed, before: was.get(changed), after: now.get(changed) }] : []),
  read: async (value) => value,
  at: async (v) => (v === 1 ? was : now),
});

test('批注看整份：只挪组里的一件，说在一组上的、说在整个模型一点上的都跟一步，正着倒着都算', async () => {
  const made = room();
  const table = parsed(made.bytes);
  const next = edited(table, { [made.bowl]: MOVE });
  for (const at of [spot(table, made.desk), spot(table, made.desk, { point: [0, 0.25, 0] }), spot(table, 'model', { point: [0, 1, 0] })]) {
    // 批注自己那一件的那份没动，变的是底下那只碗的那份。
    const went = along(threeDPlaces, at, [step(table, next, made.bowl)]);
    assert.deepEqual([went.touched, went.location.sure], [true, at.point ? 'likely' : undefined], JSON.stringify(at));
    const history = recorded(table, next, made.bowl);
    for (const [from, to] of [[1, 2], [2, 1]]) {
      const walked = await walk(threeDFormat, at, { from, to, history });
      assert.deepEqual(walked.touched.map(({ v }) => v), [2], `${JSON.stringify(at)} 从第 ${from} 版走到第 ${to} 版`);
    }
  }
  // 和它不相干的一件照样叫一次、说没改。
  const apart = await walk(threeDFormat, spot(table, made.left), { from: 1, to: 2, history: recorded(table, next, made.bowl) });
  assert.deepEqual([apart.touched, apart.location.sure], [[], undefined]);
});

test('批注看整份：一版里改了好几份，只叫一次', () => {
  const made = room();
  const table = parsed(made.bytes);
  const next = edited(table, { [made.bowl]: MOVE, [made.desk]: MOVE, [made.left]: BLUE });
  const asked = [];
  const format = { tell: threeDPlaces.tell, follow: (location, change) => (asked.push(change.path), threeDPlaces.follow(location, change)) };
  along(format, spot(table, made.desk), [step(table, next, made.bowl), step(table, next, made.desk), step(table, next, made.left)]);
  assert.deepEqual(asked, ['model']);
});

// ---- 打开时重认 ----

test('第一、二段留下的表打开时照原件重认：件号都在才换，改的照旧；少了一件原样留着', () => {
  const made = room();
  const [was, now] = [oldTable(made.bytes), parsed(made.bytes)];
  const again = threeDFormat.refresh(was, now);
  assert.deepEqual(again, now);
  assert.equal(threeDFormat.refresh(now, now), now, '已经是新的，不动');
  assert.deepEqual(threeDFormat.refresh(edited(was, { [made.left]: MOVE }), now).get(made.left).move, MOVE.move);
  assert.equal(threeDFormat.refresh(new Map(was).set('parts/99', was.get(made.left)), now).has('parts/99'), true);
  assert.equal(threeDFormat.refresh(was, parsed(room({ colors: { wood: [1, 1, 1, 1] } }).bytes)), was, '不是同一份原件');
  // 新认法认出的件比从前多：照新认的全换上。
  assert.deepEqual([...threeDFormat.refresh(new Map([...was].filter(([path]) => path !== made.bowl)), now).keys()], [...now.keys()]);
});

// ---- 页面拿到的表 ----

/** 在 `state` 上起一回插件，交给 `work` 一个调工具的口，做完收掉。 */
async function session(state, ws, work) {
  const mock = mockCoda({ state, threads: { s1: workspaceOf(ws) } });
  await main.activate(mock.coda, { livePort: 0 });
  try {
    return await work((op, input) => mock.invoke(ARTIFACT_KIND, op, input, 's1'), mock);
  } finally {
    await main.deactivate();
  }
}

test('第一、二段的记录升上来，外面再换一次文件：记下的这一版是认得全的一套，不是新老混着的', async () => {
  const before = await tempDir(), state = await tempDir(), ws = await tempDir();
  const first = room(), second = room({ colors: { wood: [0.9, 0.2, 0.2, 1] } }), third = room({ colors: { wood: [0.2, 0.9, 0.2, 1] } });
  const put = async (bytes) => {
    await writeFile(join(ws, 'room.new'), bytes);
    await rename(join(ws, 'room.new'), join(ws, 'room.glb'));
  };
  // 头一回记下，再把记录里的几份换成从前认法认出来的样子：第一、二段打开的就是这样。
  await put(first.bytes);
  const id = fileIdOf(ws, 'room.glb');
  await session(before, ws, async (call, mock) => {
    await call('read', { file: 'room.glb' });
    // 一条说在一把椅子上、一条说在桌面一点上。
    const src = sha(first.bytes).slice(0, 16);
    for (const location of [{ part: first.left, src }, { part: first.desk, point: [0.1, 0.25, 0.1], src }]) {
      const res = await request(mock.services.get('files'), 'POST', `/files/${id}/comments/create`, { anchor: JSON.stringify(location), label: '一处', location, text: '这里改一下', session: 's1' });
      assert.equal(res.status, 200);
    }
  });
  await cp(before, state, { recursive: true }); // 另起一份状态目录：头一回那套还盯着原来的
  const log = join(fileDir(state, id), 'ops.jsonl');
  const was = oldTable(first.bytes);
  const lines = (await readFile(log, 'utf8')).split('\n').map((line) => {
    const one = line && JSON.parse(line);
    return one && was.has(one.path) ? JSON.stringify({ ...one, after: was.get(one.path) }) : line;
  });
  await writeFile(log, lines.join('\n'));
  // 批注：几条、各在哪一件、准不准。
  const said = async (call) => {
    const { threads } = await call('threads', { file: 'room.glb', status: 'all' });
    const places = [];
    for (const thread of threads) places.push(...(await call('threads', { file: 'room.glb', thread: thread.id })).thread.places);
    return places.map((place) => [place.at.replace(/^room\.glb@\d+#/, ''), place.sure ?? '准']).sort();
  };
  const noted = [[`${first.desk}[0.1,0.25,0.1]「desk」`, '准'], [`${first.left}「left」`, '准']].sort();
  // 升上来：打开（不多出一版），外面换，再换。
  await session(state, ws, async (call, mock) => {
    await call('read', { file: 'room.glb' });
    assert.equal((await call('versions', { file: 'room.glb' })).current, 1);
    // 打开时照原件重认过：页面拿到的是认得全的那一套。
    const shot = await (await request(mock.services.get('files'), 'GET', `/files/${id}/snapshot`)).json();
    assert.deepEqual(shot.documents.filter((doc) => doc.data?.looks === undefined).map((doc) => doc.path), []);
    assert.deepEqual(await said(call), noted);
    for (const [next, version] of [[second, 2], [third, 3]]) {
      await put(next.bytes);
      for (let tries = 0; ; tries += 1) {
        await call('read', { file: 'room.glb' });
        if ((await call('versions', { file: 'room.glb' })).current === version) break;
        assert.ok(tries < 500, `第 ${version} 版一直没记上`);
        await sleep(20);
      }
      assert.deepEqual(await said(call), noted);
    }
    const between = await call('compare', { file: 'room.glb', from: 2, to: 3 });
    assert.deepEqual(between.changed.map((one) => [one.part, one.fields]), [[first.desk, ['finish']], [first.left, ['finish']], [first.right, ['finish']]]);
  });
  for (const v of [2, 3]) {
    const stored = await compactStateAt(state, id, v, await readHistory(state, id, threeDFormat));
    const old = [...stored].filter(([, data]) => data.looks === undefined).map(([path]) => path);
    assert.deepEqual(old, [], `版本 ${v} 里还有老样子的几份`);
  }
});

test('页面：能力交的是现在什么样，改的另给一份；没改的照旧', () => {
  const made = room();
  const table = parsed(made.bytes);
  const parts = connectParts({ id: 'f', code: {} });
  const snapshot = (seq, from) => parts.take({ type: 'snapshot', epoch: 'e', seq, version: seq, documents: [...from].map(([path, data]) => ({ path, data })) });
  snapshot(1, table);
  assert.deepEqual(parts.capability.table().get(made.left).box, table.get(made.left).box);
  assert.deepEqual([...parts.capability.edits()], []);
  const first = parts.capability.table();
  let told = 0;
  parts.capability.onChange(() => (told += 1));
  snapshot(2, edited(table, { [made.left]: MOVE }));
  assert.equal(told, 1);
  assert.notEqual(parts.capability.table(), first);
  assert.equal(parts.capability.table(), parts.capability.table(), '没变还是同一张');
  assert.notDeepEqual(parts.capability.table().get(made.left).box.center, table.get(made.left).box.center);
  assert.ok(!('move' in parts.capability.table().get(made.left)));
  assert.deepEqual([...parts.capability.edits()], [[made.left, MOVE]]);
});

// ---- 画 ----


test('画：改过的另画一张，图不一样；没改的还是原来那一张', { skip }, async () => {
  const made = room();
  const dir = await tempDir(), path = join(dir, 'a.glb');
  await writeFile(path, made.bytes);
  const look = async (table, how = {}) => {
    const { key } = await desk.look({ documents: table, source: () => path, store, ...how });
    return { key, bytes: await readFile(store.path(key)) };
  };
  const table = parsed(made.bytes);
  const plain = await look(table), was = await look(oldTable(made.bytes));
  assert.equal(was.key, plain.key, '没改过的，新老两种表是同一张图');
  const moved = await look(edited(table, { [made.left]: MOVE }));
  assert.notEqual(moved.key, plain.key);
  assert.notDeepEqual(moved.bytes, plain.bytes);
  const colored = await look(edited(table, { [made.left]: BLUE }));
  assert.notDeepEqual(colored.bytes, plain.bytes);
  assert.notDeepEqual(colored.bytes, moved.bytes);
  // 两把共用网格：只有改了的那一把变色。
  const both = await look(edited(table, { [made.left]: BLUE, [made.right]: BLUE }));
  assert.notDeepEqual(both.bytes, colored.bytes);
});

test('画：说在整个模型一点上的，点跟着整个挪；件上的点照件自己的坐标', () => {
  const made = room();
  const table = parsed(made.bytes);
  const moved = edited(table, { model: { move: [1, 2, 3] } });
  assert.deepEqual(viewOf(moved, { place: { part: 'model', point: [0, 1, 0] } }).spot, { part: 'model', point: [1, 3, 3] });
  assert.deepEqual(viewOf(moved, { place: { part: made.left, point: [0, 1, 0] } }).spot, { part: made.left, point: [0, 1, 0] });
});
