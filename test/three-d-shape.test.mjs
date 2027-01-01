// 点只在同一副形状、同一个坐标系里作数：零件表的形状指纹、换了文件以后批注上那一点留不留。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { fingerprint, formOf, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { clipIndex, clipKey } from '../plugin/lib/three-d/view.mjs';
import { CHANGES, exported, flat, model, tagsOf } from './fixtures/three-d/changes.mjs';
import { builder, glb, random } from './fixtures/three-d/make.mjs';

const { follow, tell } = threeDPlaces;
const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 1500);
const hash = (data) => createHash('sha256').update(data).digest('hex');
const read = (bytes) => threeDFormat.parse(bytes).documents;
const step = (before, after) => ({ path: 'model', before: before.get('model'), after: after.get('model'), documents: { before, after } });
const on = (documents, part, more = {}) => ({ part, src: documents.get('model').src.slice(0, 16), point: [0.25, 0.25, 0], normal: [0, 0, 1], ...more });

/** 一个四边形的一半：两种切法外框、面数都一样，只差编号那一段数据。 */
function half(b, indices) {
  const corners = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  return {
    attributes: { POSITION: b.accessor(corners, 5126, 'VEC3', { min: [0, 0, 0], max: [1, 1, 0] }) },
    indices: b.accessor(new Uint16Array(indices), 5123, 'SCALAR'),
  };
}
const LOWER = [0, 1, 2], UPPER = [0, 2, 3];
/** 一间屋：一块半个四边形的板、一张桌子。`paint`：材质叫什么。 */
function room(indices, { paint = 'red', at = [0, 0, 0], name = '板' } = {}) {
  const b = builder();
  const board = { ...half(b, indices), material: b.material(paint) };
  b.roots(b.node({ name: 'room' }, [
    b.node({ name, translation: at, mesh: b.mesh([board]) }),
    b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([1, 1, 1], 6)]) }),
  ]));
  return b.bytes();
}
const idOf = (documents, name) => [...documents.keys()].find((path) => documents.get(path).name === name);

test('形状指纹：材质、名字、自己摆在哪不算；数据块里的面换了就变；不给哈希函数没有这一项', () => {
  const [a, painted, moved, renamed, cut] = [room(LOWER), room(LOWER, { paint: 'blue' }), room(LOWER, { at: [2, 0, 0] }), room(LOWER, { name: '盖' }), room(UPPER)].map(read);
  const shape = (documents, name = '板') => documents.get(idOf(documents, name)).shape;
  assert.match(shape(a), /^[0-9a-f]{16}$/);
  assert.equal(shape(painted), shape(a));
  assert.equal(shape(moved), shape(a));
  assert.equal(shape(renamed, '盖'), shape(a));
  assert.notEqual(shape(cut), shape(a));
  assert.equal(shape(cut, '桌子'), shape(a, '桌子'));
  // 整个模型的坐标里，一件挪了就是另一副形状。
  assert.equal(painted.get('model').shape, a.get('model').shape);
  assert.notEqual(moved.get('model').shape, a.get('model').shape);
  assert.notEqual(cut.get('model').shape, a.get('model').shape);
  const { json } = readGlb(room(LOWER));
  assert.equal(tableOf(json).get(idOf(a, '板')).shape, undefined);
});

test('只换了数据块、描述那段一字不动：点留着，标推的；比两版说得出是哪一件', () => {
  const [before, after] = [room(LOWER), room(UPPER)];
  const text = (bytes) => bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8');
  assert.equal(text(after), text(before), '前提：描述那段一字不动');
  const [a, b] = [read(before), read(after)];
  const part = idOf(a, '板');
  const went = follow(on(a, part), step(a, b));
  assert.equal(went.location.part, part);
  assert.deepEqual(went.location.point, [0.25, 0.25, 0]);
  assert.equal(went.location.sure, 'likely');
  assert.equal(went.touched, true);
  const differs = threeDFormat.compareForAgent(a, b);
  assert.deepEqual(differs.changed.map((one) => [one.part, one.fields]), [[part, ['shape']]]);
  assert.ok(differs.model.includes('shape'));
  // 说着一整件的，照旧是准的。
  const whole = follow({ part, src: a.get('model').src.slice(0, 16) }, step(a, b));
  assert.equal(whole.location.sure, undefined);
  // 只换颜色的：点和从前一样准。
  const c = read(room(LOWER, { paint: 'blue' }));
  const same = follow(on(a, part), step(a, c)).location;
  assert.deepEqual([same.point, same.sure], [[0.25, 0.25, 0], undefined]);
});

test('子件改成和父节点同名、归进父节点那一件：只说那一件，点和朝向不留', () => {
  const built = (name) => {
    const b = builder();
    b.roots(b.node({ name: 'root' }, [
      b.node({ name: '椅子' }, [
        b.node({ name, translation: [0, 2, 0], mesh: b.mesh([b.shape([1, 1, 0.2], 4)]) }),
        b.node({ name: '腿', translation: [0, 0, 0], mesh: b.mesh([b.shape([1, 2, 1], 8)]) }),
      ]),
      b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 6)]) }),
    ]));
    return b.bytes();
  };
  const [a, b] = [read(built('靠背')), read(built('椅子'))];
  const child = idOf(a, '靠背'), chair = idOf(a, '椅子');
  assert.ok(!b.has(child), '前提：子件归进了父节点那一件');
  const went = follow(on(a, child), step(a, b)).location;
  assert.equal(went.part, chair);
  assert.equal(went.point, undefined);
  assert.equal(went.normal, undefined);
  assert.equal(went.sure, 'likely');
});

test('说在一组上的点：它底下一件换了面，点也算推的', () => {
  const built = (indices) => {
    const b = builder();
    b.roots(b.node({ name: 'root' }, [
      b.node({ name: '组' }, [
        b.node({ name: '板', mesh: b.mesh([half(b, indices)]) }),
        b.node({ name: '脚', translation: [0, -2, 0], mesh: b.mesh([b.shape([1, 1, 1], 4)]) }),
      ]),
      b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 6)]) }),
    ]));
    return b.bytes();
  };
  const [a, b] = [read(built(LOWER)), read(built(UPPER))];
  const group = idOf(a, '组');
  assert.equal(follow(on(a, group), step(a, b)).location.sure, 'likely');
});

test('说在整个模型上的一点：形状变了标推的，点留着；只换颜色照旧', () => {
  const [a, painted, cut] = [room(LOWER), room(LOWER, { paint: 'blue' }), room(UPPER)].map(read);
  const location = on(a, 'model');
  assert.equal(tell(location, a).moves, true, '跟着走的才会去问它');
  const same = follow(location, step(a, painted)).location;
  assert.deepEqual([same.point, same.sure, same.src], [location.point, undefined, painted.get('model').src.slice(0, 16)]);
  const went = follow(location, step(a, cut)).location;
  assert.deepEqual([went.point, went.sure], [location.point, 'likely']);
  assert.equal(tell(went, cut).sure, 'likely');
  // 整个模型、没说哪一点的，不跟。
  assert.equal(tell({ part: 'model' }, a).moves, false);
});

test('一份摆多处的：同一份数从平移改成缩放，形状变了，点标推的', () => {
  const made = (key) => {
    const b = builder();
    const at = b.accessor(new Float32Array([2, 2, 2]), 5126, 'VEC3');
    b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
    b.roots(b.node({ name: '钉', mesh: b.mesh([b.shape()]), extensions: { EXT_mesh_gpu_instancing: { attributes: { [key]: at } } } }));
    return read(b.bytes());
  };
  const [moved, scaled] = [made('TRANSLATION'), made('SCALE')];
  const part = idOf(moved, '钉');
  assert.notEqual(scaled.get(part).shape, moved.get(part).shape);
  assert.equal(follow(on(moved, part), step(moved, scaled)).location.sure, 'likely');
});

test('表里不知道形状（旧记录）：说着一点的当推的', () => {
  const [a, b] = [read(room(LOWER)), read(room(LOWER, { paint: 'blue' }))];
  const part = idOf(a, '板');
  for (const table of [a, b]) for (const data of table.values()) delete data.shape;
  const went = follow(on(a, part), step(a, b)).location;
  assert.deepEqual([went.point, went.sure], [[0.25, 0.25, 0], 'likely']);
});

test('几个节点共用一份大网格：认「动没动」的那段文字不跟着节点数成倍长', () => {
  const built = (nodes) => {
    const b = builder();
    const one = b.shape([1, 1, 1], 4);
    const extra = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`_X${i}`, one.attributes.POSITION]));
    const mesh = b.mesh(Array.from({ length: 5 }, () => ({ ...one, attributes: { ...one.attributes, ...extra } })));
    b.roots(...Array.from({ length: nodes }, () => b.node({ mesh })));
    return formOf(readGlb(b.bytes()).json).length;
  };
  const grew = (built(110) - built(10)) / 100;
  assert.ok(grew < 40, `每多一个节点长 ${grew} 字`);
});

test('数据取不到的（超出数据块、在别处的缓冲里）：不带形状，不抛', () => {
  const { json } = readGlb(room(LOWER));
  const bin = readGlb(room(LOWER)).bin;
  for (const spoil of [
    (j) => { j.accessors[1].count = 1e6; },
    (j) => { j.accessors[0].byteOffset = 1e9; },
    (j) => { j.bufferViews[0].buffer = 1; j.buffers.push({ byteLength: 64, uri: 'a.bin' }); },
    (j) => { j.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 99, attributes: { POSITION: 0 } } }; },
    (j) => { j.meshes[0].primitives[0].targets = [{ POSITION: 99 }]; },
    (j) => { j.bufferViews[1].extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: 1e9, byteLength: 4 } }; },
  ]) {
    const doc = structuredClone(json);
    spoil(doc);
    const table = tableOf(doc, { bin, hash });
    assert.equal(table.get(idOf(table, '板')).shape, undefined);
    assert.equal(table.get('model').shape, undefined);
    assert.match(table.get(idOf(table, '桌子')).shape, /^[0-9a-f]{16}$/);
  }
});

// ---- 随机：换了文件不认错，点标成准的而形状变了的没有 ----

const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 0.02 * Math.max(Math.abs(v), Math.abs(b[k]), 1e-9));
/** 同 three-d-follow：认到的和暗记对不上时，改完的文件本来分不分得出。 */
function tellable(before, after, id, to) {
  const tags = tagsOf(before, id);
  const p = before.table.get(id);
  const reach = 0.005 * Math.hypot(...before.table.get('model').box.size);
  const has = (x) => [x.name === p.name, Math.hypot(...p.box.center.map((v, k) => v - x.box.center[k])) <= reach, near(fingerprint(p), fingerprint(x))];
  const parts = [...after.table.keys()].filter((k) => k !== 'model' && tagsOf(after, k).some((tag) => tags.includes(tag))).map((k) => has(after.table.get(k)));
  const got = has(after.table.get(to));
  const better = parts.some((t) => t.every((v, k) => v || !got[k]) && t.some((v, k) => v && !got[k]));
  return !(got[2] && (got[0] || got[1]) && !better);
}

const parentOf = (top, node) => flat(top).find((x) => x.kids.includes(node));
const KINDS = {
  ...CHANGES,
  /** 只换一件的数据：面数、外框不变。 */
  redata: (r, m) => {
    const x = r.pick(flat(m.top).filter((y) => y.shape !== undefined));
    if (x) x.skew = (x.skew ?? 0) + 1 + r.int(6);
  },
  /** 摆多处的那份数换个属性挂：数一个字节不变。 */
  reattr: (r, m) => {
    const x = r.pick(flat(m.top).filter((y) => y.copies));
    if (x) x.copies = x.copies === 'TRANSLATION' ? 'SCALE' : 'TRANSLATION';
  },
  /** 一件改成和上一层同名，让它们合成一件。 */
  merge: (r, m) => {
    const x = r.pick(flat(m.top).slice(1).filter((y) => y.shape !== undefined));
    if (!x) return;
    x.name = parentOf(m.top, x).name;
  },
};

/** 几段动画，带重名、没名字、一样长的；`tag` 是暗记。 */
const clipsFor = (r) => Array.from({ length: 2 + r.int(4) }, (_, tag) => ({ tag, name: r.pick(['Walk', 'Walk', 'Idle', '']), long: 1 + r.int(2) }));
KINDS.dropClip = (r, m) => {
  const shared = m.clips.filter((one) => m.clips.some((other) => other !== one && other.name === one.name));
  if (shared.length) m.clips.splice(m.clips.indexOf(r.pick(shared)), 1);
};
const alikeIn = (clips, { name, long }) => clips.filter((one) => one.name === name && one.long === long).length;
/**
 * 跟完说着的那一段不是原来那一段：只有两段名字、长度都一样、且没少过这样的一段时才许（文件里本来分不出）。
 * 回 null 是认丢了；否则回这一段现在的暗记。
 */
function clipWent(seen, next, from, to, tag, why, wrong) {
  if (to.clip === '') return null;
  const is = next.clips[clipIndex(next.clips, to.clip)];
  const was = seen.clips[clipIndex(seen.clips, from.clip)];
  const alike = is && was && is.name === was.name && is.long === was.long && alikeIn(next.clips, was) >= alikeIn(seen.clips, was);
  if (is?.tag !== tag && !alike) wrong.push(`${why} 「${from.clip}」认成「${to.clip}」`);
  return is?.tag;
}

/** 一件的真样子（照造它的那棵树说，不照指纹）：连它底下的全部面，相对代表它的那个节点。 */
function truth({ table, tagOf }, m, path) {
  const nodes = new Map(flat(m.top).map((x) => [x.tag, x]));
  const root = path === 'model' ? null : nodes.get(tagOf[Number(path.slice(6))]);
  const out = [];
  const walk = (x, at) => {
    if (x.shape !== undefined) out.push(JSON.stringify([x.shape, x.tris, (x.skew ?? 0) % 8, x.copies ?? '', at]));
    for (const kid of x.kids) walk(kid, at.map((v, k) => v + kid.at[k]));
  };
  walk(root ?? m.top, root ? [0, 0, 0] : [...m.top.at]);
  return JSON.stringify(out.sort());
}

test('随机连改几次，随机换掉几件的数据、改名让它们合件：认错为 0，点标成准的而形状变了的为 0', (t) => {
  const tally = { spots: 0, sure: 0, likely: 0, dropped: 0, unsure: 0, wrong: [], stale: [], moments: 0, lost: 0, swapped: [] };
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed);
    const m = model(r);
    for (const x of flat(m.top)) if (x.shape !== undefined && r.chance(0.2)) x.copies = 'TRANSLATION';
    m.clips = clipsFor(r);
    const options = { own: true, hash };
    const first = exported(m, options);
    if (first.table.get('model').over) continue;
    // 动画不在造出来的文件里：直接记进表。暗记另存一份。
    const stamp = (made) => {
      made.clips = m.clips.map((one) => ({ ...one }));
      made.table.get('model').clips = made.clips.map(({ name, long }) => ({ name, long }));
      made.table.get('model').src = hash(Buffer.concat([made.bytes, Buffer.from(JSON.stringify(made.clips))]));
      return made;
    };
    let now = stamp(first);
    const timed = (location) => {
      const at = r.int(now.clips.length);
      return { location: { ...location, clip: clipKey(now.clips, at), time: 0.5 }, tag: now.clips[at].tag };
    };
    let spots = [...now.table.keys()].slice(0, 12).map((path) => ({ ...timed(on(now.table, path)), seen: now, was: truth(now, m, path) }));
    // 整个模型上只带时刻的几处
    let moments = Array.from({ length: 3 }, () => ({ ...timed({ part: 'model', src: now.table.get('model').src.slice(0, 16) }), seen: now }));
    for (let turn = 0; turn < 3; turn += 1) {
      for (let n = 1 + r.pick([0, 0, 1]); n > 0; n -= 1) KINDS[r.pick(r.chance(0.5) ? ['redata', 'merge', 'reattr', 'dropClip'] : Object.keys(KINDS))](r, m);
      const next = stamp(exported(m, options));
      if (next.table.get('model').over) break;
      const change = step(now.table, next.table);
      const clipAfter = (location, went, seen, tag, why) => {
        if (location.clip === '') {
          assert.equal(went.clip, '', why);
          return tag;
        }
        tally.moments += 1;
        const now = clipWent(seen, next, location, went, tag, why, tally.swapped);
        if (now === null) tally.lost += 1;
        return now;
      };
      moments = moments.map(({ location, seen, tag }) => {
        const went = follow(location, change).location;
        return { location: went, seen: next, tag: clipAfter(location, went, seen, tag, `种子 ${seed} 第 ${turn + 1} 次 整个模型`) };
      });
      spots = spots.map(({ location, seen, was, tag }) => {
        const went = follow(location, change).location;
        const why = `种子 ${seed} 第 ${turn + 1} 次 ${location.part}`;
        tally.spots += 1;
        if (went.sure === 'guess') {
          tally.unsure += 1;
          return { location: went, seen, was, tag };
        }
        const clipTag = clipAfter(location, went, seen, tag, why);
        if (went.part !== 'model' && seen === now) {
          const from = tagsOf(seen, location.part);
          // 认到的那件里没有原来那件的节点：只有文件里本来分不出时才许。three-d-follow 守着这一条，这里数「还说是准的」。
          const right = tagsOf(next, went.part).some((tag) => from.includes(tag));
          if (!right && tellable(seen, next, location.part, went.part)) tally.wrong.push(`${why} 认成 ${went.part}${went.sure ? '' : '，还说是准的'}`);
        }
        const is = truth(next, m, went.part);
        const point = went.point !== undefined;
        if (point && !went.sure) {
          tally.sure += 1;
          if (is !== was) tally.stale.push(why);
        } else if (point) tally.likely += 1;
        else tally.dropped += 1;
        return { location: went, seen: next, was: is, tag: clipTag };
      });
      now = next;
    }
  }
  t.diagnostic(`处次 ${tally.spots}：点是准的 ${tally.sure}、推的 ${tally.likely}、点没留 ${tally.dropped}、说不准 ${tally.unsure}；认错 ${tally.wrong.length}，形状变了还说准 ${tally.stale.length}`);
  t.diagnostic(`带时刻的 ${tally.moments} 处次：段认丢 ${tally.lost}，认成别的 ${tally.swapped.length}`);
  assert.deepEqual(tally.swapped.slice(0, 5), []);
  assert.ok(tally.lost > 0 && tally.lost < tally.moments * 0.5, `动画段认丢 ${tally.lost} / ${tally.moments}`);
  assert.deepEqual(tally.stale.slice(0, 5), []);
  assert.deepEqual(tally.wrong.slice(0, 5), []);
  assert.ok(tally.sure > tally.spots * 0.2, '准的太少，等于什么都标推的');
  assert.ok(tally.dropped > 0, '合件那一路没考到');
});
