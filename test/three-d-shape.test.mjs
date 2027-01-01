// 点只在同一副形状、同一个坐标系里作数：零件表的形状指纹、换了文件以后批注上那一点留不留。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { nowOf, put } from '../plugin/lib/three-d/edit.mjs';
import { fingerprint, formOf, HOLDER, matchParts, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { clipIndex, clipKey, clipNow, matchClips } from '../plugin/lib/three-d/view.mjs';
import { CHANGES, exported, flat, model, tagsOf } from './fixtures/three-d/changes.mjs';
import { builder, glb, random, randomScene } from './fixtures/three-d/make.mjs';
import { built, opened, withEdit } from './support/three-d-edit.mjs';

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
  for (const table of [a, b]) for (const [path, { shape, ...data }] of table) table.set(path, data);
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

// ---- 看起来变没变：零件的 finish、动画段怎么动 ----

const picture = (n) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, n, n, n, n]);
/** 一把椅子（座面是纯色，靠背贴图、带顶点颜色）、一张桌子，两段动画（第二段没名字）。只换参数里的数时描述那段一字不动。 */
function furnished({ seat = 1, image = 1, tint = 255, uv = 1, sway = 1, nod = 1, edit } = {}) {
  const b = builder();
  const view = (array) => b.json.accessors[b.accessor(array, 5121, 'SCALAR')].bufferView;
  b.json.images = [{ name: '木纹', mimeType: 'image/png', bufferView: view(picture(image)) }];
  b.json.samplers = [{ wrapS: 33071 }];
  b.json.textures = [{ source: 0, sampler: 0 }];
  b.json.materials = [
    { name: '布', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
    { name: '木', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
  ];
  b.json.materials[0].pbrMetallicRoughness.baseColorFactor = [seat, 0, 0, 1];
  const colors = new Uint8Array(32).fill(255);
  colors[0] = tint;
  const back = b.shape([1, 2, 0.2], 4);
  Object.assign(back.attributes, {
    COLOR_0: b.accessor(colors, 5121, 'VEC4', { normalized: true }),
    TEXCOORD_0: b.accessor(new Float32Array(16).fill(uv), 5126, 'VEC2'),
  });
  const seatNode = b.node({ name: '座面', mesh: b.mesh([{ ...b.shape([1, 0.2, 1], 6), material: 0 }]) });
  const backNode = b.node({ name: '靠背', translation: [0, 1, -0.5], mesh: b.mesh([{ ...back, material: 1 }]) });
  b.roots(b.node({ name: 'room' }, [
    b.node({ name: '椅子' }, [seatNode, backNode]),
    b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 8)]) }),
  ]));
  const moves = (name, node, key) => ({
    name,
    samplers: [{ input: b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR', { min: [0], max: [2] }), output: b.accessor(new Float32Array([0, 0, 0, 0, key, 0]), 5126, 'VEC3') }],
    channels: [{ sampler: 0, target: { node, path: 'translation' } }],
  });
  b.json.animations = [moves('摇', backNode, sway), moves('', seatNode, nod)];
  edit?.(b.json);
  return b.bytes();
}
const described = (bytes) => bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8');
const differ = (a, b) => threeDFormat.compareForAgent(a, b);
const toldParts = (a, b) => differ(a, b).changed.map((one) => [a.get(one.part).name, one.fields]);
/** 去掉这两样指纹的表：认件和跟一步不看它们，结果得和带着时一样。 */
const bare = (documents) => new Map([...documents].map(([path, { finish, clips, ...data }]) => [path, { ...data, ...(clips ? { clips: clips.map(({ name, long }) => ({ name, long })) } : {}) }]));

test('只换颜色、贴图、顶点颜色、贴图坐标：比两版说得出是哪一件和它的上层', () => {
  const base = furnished();
  const a = read(base);
  for (const [what, change, name] of [
    ['颜色', { seat: 0.5 }, '座面'],
    ['贴图', { image: 2 }, '靠背'],
    ['顶点颜色', { tint: 0 }, '靠背'],
    ['贴图坐标', { uv: 2 }, '靠背'],
  ]) {
    const next = furnished(change);
    if (what !== '颜色') assert.equal(described(next), described(base), `前提：换${what}只动数据块`);
    const b = read(next);
    assert.deepEqual(toldParts(a, b), [['椅子', ['finish']], [name, ['finish']]], what);
    assert.deepEqual(differ(a, b).model, ['finish'], what);
    assert.deepEqual(differ(a, b).added, [], what);
    assert.deepEqual(differ(a, b).unsure, [], what);
  }
});

test('finish 照内容不照编号：材质、贴图、图片换个号、改个名字都不算；取样方式算', () => {
  const a = read(furnished());
  const same = (edit, what) => assert.deepEqual(toldParts(a, read(furnished({ edit }))), [], what);
  same((json) => {
    json.materials.push({ ...structuredClone(json.materials[0]), name: '复制的', extras: { n: 1 } });
    json.meshes[0].primitives[0].material = json.materials.length - 1;
  }, '复制一份材质指过去');
  same((json) => {
    json.images.unshift({ bufferView: json.images[0].bufferView });
    json.samplers.unshift({ wrapS: 10497 });
    json.textures = [{ source: 0, sampler: 0 }, { source: 1, sampler: 1, name: 'x' }];
    json.materials[1].pbrMetallicRoughness.baseColorTexture.index = 1;
  }, '贴图、图片、取样方式换号');
  const wrapped = read(furnished({ edit: (json) => { json.samplers[0].wrapS = 33648; } }));
  assert.deepEqual(toldParts(a, wrapped), [['椅子', ['finish']], ['靠背', ['finish']]]);
  const strange = read(furnished({ edit: (json) => { json.materials[0].extensions = { X_unknown: { amount: 2 } }; } }));
  assert.deepEqual(toldParts(a, strange), [['椅子', ['finish']], ['座面', ['finish']]], '不认识的扩展照原文算');
});

test('贴图的内容取不到的（在别处）：没有 finish，别的件照旧', () => {
  const a = read(furnished({ edit: (json) => { json.images[0] = { uri: 'wood.png' }; } }));
  assert.equal(a.get(idOf(a, '靠背')).finish, undefined);
  assert.equal(a.get(idOf(a, '椅子')).finish, undefined);
  assert.equal(a.get('model').finish, undefined);
  assert.match(a.get(idOf(a, '座面')).finish, /^[0-9a-f]{16}$/);
  assert.match(a.get(idOf(a, '靠背')).shape, /^[0-9a-f]{16}$/);
});

test('故意写坏的材质（贴图扩展自己引自己、套很多层）：没有 finish，不抛、不卡', () => {
  const slots = (names) => Object.fromEntries(names.map((name) => [`${name}Texture`, { index: 0 }]));
  for (const edit of [
    (json) => { json.textures[0].extensions = { X_loop: slots(Array.from({ length: 64 }, (_, n) => n)) }; },
    (json) => {
      let deep = 1;
      for (let n = 0; n < 1000; n += 1) deep = [deep];
      json.materials[1].extensions = { X_deep: deep };
    },
  ]) {
    const a = read(furnished({ edit }));
    assert.equal(a.get(idOf(a, '靠背')).finish, undefined);
    assert.match(a.get(idOf(a, '靠背')).shape, /^[0-9a-f]{16}$/);
    assert.match(a.get(idOf(a, '座面')).finish, /^[0-9a-f]{16}$/);
  }
});

test('只改一段动画的关键帧：比两版说得出是哪一段，件不算变', () => {
  const a = read(furnished());
  for (const [change, clip] of [[{ sway: 2 }, '摇'], [{ nod: 2 }, '第2段']]) {
    const differs = differ(a, read(furnished(change)));
    assert.deepEqual(differs.changed, []);
    assert.deepEqual(differs.model, ['clips']);
    assert.deepEqual(differs.clips, [{ clip, fields: ['motion'] }]);
  }
  const stepped = differ(a, read(furnished({ edit: (json) => { json.animations[0].samplers[0].interpolation = 'STEP'; } })));
  assert.deepEqual(stepped.clips, [{ clip: '摇', fields: ['motion'] }]);
  const added = differ(a, read(furnished({ edit: (json) => { json.animations.push({ ...json.animations[0], name: '转' }); } })));
  assert.deepEqual(added.clips, [{ clip: '转', added: true }]);
  const gone = differ(a, read(furnished({ edit: (json) => { json.animations.splice(0, 1); } })));
  assert.deepEqual(gone.clips, [{ was: '摇', unsure: true }, { clip: '第1段', was: '第2段' }]);
  assert.equal(differ(a, read(furnished())).clips, undefined);
});

/** 一条带两个关节的胳膊（在一组里）、一张桌子。`bend`：肘转多少；`bind`：肘的绑定矩阵挪多少；`spare`：前面多一个空节点，节点号全往后挪。 */
function skinned({ bend = 0, bind = 0, spare = false } = {}) {
  const b = builder();
  const extra = spare ? [b.node({ name: 'spare' })] : [];
  const elbow = b.node({ name: '肘', translation: [0, 1, 0], rotation: [0, 0, Math.sin(bend / 2), Math.cos(bend / 2)] });
  const shoulder = b.node({ name: '肩' }, [elbow]);
  const matrices = new Float32Array(32);
  for (const at of [0, 16]) for (const k of [0, 5, 10, 15]) matrices[at + k] = 1;
  matrices[16 + 13] = -1 - bind;
  b.json.skins = [{ joints: [shoulder, elbow], inverseBindMatrices: b.accessor(matrices, 5126, 'MAT4', { count: 2 }) }];
  const arm = b.node({ name: '胳膊', mesh: b.mesh([b.weights(b.shape([1, 2, 1], 8))]), skin: 0 });
  b.roots(b.node({ name: 'room' }, [
    ...extra,
    b.node({ name: '人' }, [arm, shoulder, b.node({ name: '帽', translation: [0, 3, 0], mesh: b.mesh([b.shape([1, 1, 1], 4)]) })]),
    b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 6)]) }),
  ]));
  return b.bytes();
}

test('带骨骼的件只转一个关节、只换绑定矩阵：比两版说得出是哪一件；批注的位置和准不准照旧', () => {
  const a = read(skinned());
  const arm = idOf(a, '胳膊'), person = idOf(a, '人');
  for (const [what, change] of [['转一个关节', { bend: 0.5 }], ['换绑定矩阵', { bind: 0.5 }]]) {
    const b = read(skinned(change));
    assert.deepEqual(toldParts(a, b), [['人', ['finish']], ['胳膊', ['finish']]], what);
    assert.deepEqual(differ(a, b).model, ['finish'], what);
    assert.equal(b.get(arm).shape, a.get(arm).shape, what);
    for (const part of [arm, person, 'model']) {
      const location = on(a, part);
      const went = follow(location, step(a, b)).location;
      assert.deepEqual([went.part, went.point, went.sure], [part, location.point, undefined], `${what} ${part}`);
    }
    assert.equal(follow(on(a, arm), step(a, b)).touched, true, what);
    assert.equal(follow(on(a, idOf(a, '桌子')), step(a, b)).touched, false, what);
  }
  // 照内容不照节点号。
  const renumbered = read(skinned({ spare: true }));
  assert.equal(renumbered.get(idOf(renumbered, '胳膊')).finish, a.get(arm).finish);
});

test('只换了颜色、关键帧：认件、批注的位置和准不准照旧；说在椅子上的答「改过」', () => {
  const a = read(furnished());
  for (const change of [{ seat: 0.5 }, { image: 2 }, { tint: 0 }, { sway: 2 }]) {
    const b = read(furnished(change));
    assert.deepEqual([...matchParts(a, b)], [...matchParts(bare(a), bare(b))]);
    for (const part of [...a.keys()]) {
      const location = on(a, part, { clip: '摇', time: 1 });
      const went = follow(location, step(a, b));
      const before = follow(location, step(bare(a), bare(b)));
      assert.deepEqual(went.location, before.location, part);
      assert.deepEqual([went.location.point, went.location.sure], [location.point, undefined], part);
    }
  }
  const b = read(furnished({ seat: 0.5 }));
  const chair = idOf(a, '椅子');
  assert.equal(follow(on(a, chair), step(a, b)).touched, true);
  assert.equal(follow(on(a, idOf(a, '桌子')), step(a, b)).touched, false);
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

/**
 * 几何、层级、名字都不动，只给几件换颜色、给几段动画改关键帧：位置一处不变、照旧是准的；`finish` 变的正好是
 * 换过颜色的那几件和包着它们的，`curves` 变的正好是改过的那几段。回换了几件、改了几段。
 */
function repaintAndRekey(r, m) {
  const look = () => exported(m, { own: true, hash, look: true });
  const was = look();
  if (was.table.get('model').over) return { painted: 0, keyed: 0 };
  const shaped = flat(m.top).filter((x) => x.shape !== undefined);
  const painted = new Set();
  for (let n = 1 + r.int(3); n > 0 && shaped.length > 0; n -= 1) {
    const x = r.pick(shaped);
    if (painted.has(x.tag)) continue;
    x.paint = (x.paint ?? 0) + 1;
    painted.add(x.tag);
  }
  const keyed = new Set();
  if (m.clips.length > 0 && r.chance(0.7)) {
    const clip = r.pick(m.clips);
    clip.keys = (clip.keys ?? 0) + 1;
    keyed.add(clip);
  }
  const is = look();
  assert.deepEqual([...is.table.keys()], [...was.table.keys()]);
  // 哪几件的底下有换过颜色的：自己的节点，加上一层层往上。
  const changed = new Set(painted.size > 0 ? ['model'] : []);
  for (const path of was.table.keys()) {
    if (path === 'model' || !tagsOf(was, path).some((tag) => painted.has(tag))) continue;
    for (let at = path; at; at = was.table.get(at).up === null ? null : `parts/${was.table.get(at).up}`) changed.add(at);
  }
  for (const path of was.table.keys()) {
    assert.equal(is.table.get(path).shape, was.table.get(path).shape, path);
    assert.equal(is.table.get(path).finish !== was.table.get(path).finish, changed.has(path), `finish ${path}`);
  }
  const curves = (made) => made.table.get('model').clips.map((clip) => clip.curves);
  assert.deepEqual(curves(is).map((one, i) => one !== curves(was)[i]), m.clips.map((clip) => keyed.has(clip)), 'curves');
  const src = (made) => hash(made.bytes);
  for (const made of [was, is]) made.table.get('model').src = src(made);
  const change = step(was.table, is.table);
  for (const path of [...was.table.keys()].slice(0, 12)) {
    const location = on(was.table, path);
    const went = follow(location, change);
    assert.deepEqual(went.location, { ...location, src: went.location.src, ...(went.location.words === undefined ? {} : { words: went.location.words }) }, `位置 ${path}`);
    assert.equal(went.location.sure, undefined, path);
    assert.equal(went.touched, path !== 'model' && changed.has(path), `改过没有 ${path}`);
  }
  return { painted: painted.size, keyed: keyed.size };
}

test('随机连改几次，随机换掉几件的数据、改名让它们合件：认错为 0，点标成准的而形状变了的为 0', (t) => {
  const tally = { spots: 0, sure: 0, likely: 0, dropped: 0, unsure: 0, wrong: [], stale: [], moments: 0, lost: 0, swapped: [], painted: 0, keyed: 0 };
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
    const colors = random(seed * 7919 + 1); // 换颜色、改关键帧另用一串，别打乱上面那些改法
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
      const did = repaintAndRekey(colors, m);
      tally.painted += did.painted;
      tally.keyed += did.keyed;
    }
  }
  assert.ok(tally.painted > 0 && tally.keyed > 0, '换颜色、改关键帧没考到');
  t.diagnostic(`换颜色 ${tally.painted} 件次、改关键帧 ${tally.keyed} 段次`);
  t.diagnostic(`处次 ${tally.spots}：点是准的 ${tally.sure}、推的 ${tally.likely}、点没留 ${tally.dropped}、说不准 ${tally.unsure}；认错 ${tally.wrong.length}，形状变了还说准 ${tally.stale.length}`);
  t.diagnostic(`带时刻的 ${tally.moments} 处次：段认丢 ${tally.lost}，认成别的 ${tally.swapped.length}`);
  assert.deepEqual(tally.swapped.slice(0, 5), []);
  assert.ok(tally.lost > 0 && tally.lost < tally.moments * 0.5, `动画段认丢 ${tally.lost} / ${tally.moments}`);
  assert.deepEqual(tally.stale.slice(0, 5), []);
  assert.deepEqual(tally.wrong.slice(0, 5), []);
  assert.ok(tally.sure > tally.spots * 0.2, '准的太少，等于什么都标推的');
  assert.ok(tally.dropped > 0, '合件那一路没考到');
});

// ---- 换了文件，动画是从前哪一段 ----

/** 打乱 `json.nodes` 的次序，引用跟着改，别的一字不动。`order[新号] = 旧号`。 */
function renumbered({ json, bin }, order) {
  const out = structuredClone(json), to = new Map(order.map((from, i) => [from, i]));
  const at = (i) => to.get(i);
  out.nodes = order.map((i) => structuredClone(json.nodes[i]));
  for (const node of out.nodes) if (node.children) node.children = node.children.map(at);
  for (const scene of out.scenes) scene.nodes = scene.nodes.map(at);
  for (const skin of out.skins ?? []) {
    skin.joints = skin.joints.map(at);
    if (skin.skeleton !== undefined) skin.skeleton = at(skin.skeleton);
  }
  for (const { channels } of out.animations ?? []) for (const { target } of channels) if (target.node !== undefined) target.node = at(target.node);
  return { json: out, bin };
}

/**
 * 两段一秒的动画各动一样东西。`names`：几样东西叫什么（没名字给空串）；`bones`：动的是骨头（空节点），不然是大小不同的几件；
 * `twins`：几件长得一模一样；`order`：在文件里（兄弟里也是）照什么先后；`first`：前面另加进来一件；
 * `clips`：[段名, [动第几样, 第几条曲线]…]。
 */
function swinging({ names = ['甲', '乙'], bones = false, twins = false, order = names.map((_, i) => i), first = false, clips = [['Left', [0, 1]], ['Right', [1, 1]]] } = {}) {
  const b = builder(), nodes = [];
  const extra = first ? [b.node({ name: '新来的', translation: [-5, 0, 0], mesh: b.mesh([b.shape([3, 3, 3])]) })] : [];
  for (const i of order) nodes[i] = b.node({ ...(names[i] ? { name: names[i] } : {}), translation: [i * 5, 0, 0], ...(bones ? {} : { mesh: b.mesh([b.shape([1, twins ? 1 : i + 1, 1])]) }) });
  const body = bones ? [b.node({ name: '身子', translation: [0, 9, 0], mesh: b.mesh([b.shape([2, 2, 2])]) })] : [];
  b.roots(b.node({ name: 'room' }, [...extra, ...order.map((i) => nodes[i]), ...body]));
  const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
  const outputs = [1, 2, 3].map((to) => b.accessor(new Float32Array([0, 0, 0, 0, to, 0]), 5126, 'VEC3'));
  b.json.animations = clips.map(([name, ...moves]) => ({
    ...(name ? { name } : {}),
    samplers: moves.map(([, curve]) => ({ input, output: outputs[curve - 1] })),
    channels: moves.map(([on], sampler) => ({ sampler, target: { node: nodes[on], path: 'translation' } })),
  }));
  return b.finish();
}
const packed = ({ json, bin }) => read(glb(json, bin));

/** 从前第 i 段认到现在第 `to[i]` 段（null 是说不准）：配对、页面接着放、批注跟着走、比两版，四处问一遍。 */
function followsClips(before, after, to, changes, what) {
  const [was, now] = [before, after].map((documents) => documents.get('model').clips);
  const matched = matchClips(before, after);
  assert.deepEqual(was.map((_, i) => matched.get(i)?.to ?? null), to, `${what}：配对`);
  to.forEach((at, i) => {
    const key = clipKey(was, i), is = at === null ? '' : clipKey(now, at);
    assert.equal(clipNow(before, after, key), is, `${what}：页面接着放 ${key}`);
    const location = { part: 'model', src: before.get('model').src.slice(0, 16), clip: key, time: 0.5 };
    assert.equal(follow(location, step(before, after)).location.clip, is, `${what}：批注 ${key}`);
  });
  const differs = differ(before, after);
  assert.deepEqual(differs.clips, changes, `${what}：比两版`);
  assert.equal(Boolean(differs.model?.includes('clips')), Boolean(changes), `${what}：比两版说动画变没变`);
}
const twoClips = (left, right) => [['Left', left], ['Right', right]];
const renamedClips = [{ clip: 'Right', was: 'Left', fields: ['name'] }, { clip: 'Left', was: 'Right', fields: ['name'] }];
const unsureBoth = [{ was: '第1段', unsure: true }, { was: '第2段', unsure: true }, { clip: '第1段', added: true }, { clip: '第2段', added: true }];
const [L, R] = [['Left', [0, 1]], ['Right', [1, 1]]];

// [说法, 从前, 现在, 各认到第几段, 比两版说什么]
for (const [what, was, is, to, changes] of [
  ['两件换了编号', {}, { order: [1, 0] }, [0, 1]],
  ['两件都没名字，换了编号', { names: ['', ''] }, { names: ['', ''], order: [1, 0] }, [0, 1]],
  ['前面加进来一件别的', {}, { first: true }, [0, 1]],
  ['只对调两件的名字', {}, { names: ['乙', '甲'] }, [0, 1]],
  ['对调两件的名字，编号也换了', {}, { names: ['乙', '甲'], first: true }, [0, 1]],
  ['只对调两段的名字', {}, { clips: [['Right', [0, 1]], ['Left', [1, 1]]] }, [0, 1], renamedClips],
  ['对调两段的名字，编号也换了', {}, { clips: [['Right', [0, 1]], ['Left', [1, 1]]], first: true, order: [1, 0] }, [0, 1], renamedClips],
  ['两件一模一样，编号对调', { twins: true }, { twins: true, order: [1, 0] }, [0, 1]],
  ['两段同名等长，又换了先后', { clips: [['Walk', [0, 1]], ['Walk', [1, 1]]] }, { clips: [['Walk', [1, 1]], ['Walk', [0, 1]]], order: [1, 0] }, [1, 0], [{ clip: '第2段', was: '第1段' }, { clip: '第1段', was: '第2段' }]],
  ['两件两段的曲线交叉，编号换了', { clips: [['', [0, 1], [1, 2]], ['', [0, 2], [1, 1]]] }, { clips: [['', [1, 1], [0, 2]], ['', [1, 2], [0, 1]]], first: true, order: [1, 0] }, [1, 0], [{ clip: '第2段', was: '第1段' }, { clip: '第1段', was: '第2段' }]],
  ['一条通道换了一件', { names: ['甲', '乙', '丙'] }, { names: ['甲', '乙', '丙'], clips: [L, ['Right', [2, 1]]] }, [0, 1], [{ clip: 'Right', fields: ['motion'] }]],
  ['名字、动的件没变，两段互换关键帧', { clips: twoClips([0, 1], [1, 2]) }, { clips: twoClips([0, 2], [1, 1]) }, [0, 1], [{ clip: 'Left', fields: ['motion'] }, { clip: 'Right', fields: ['motion'] }]],
  ['重做了一段，新加的一段用它从前的曲线', { clips: [L] }, { clips: twoClips([0, 2], [1, 1]) }, [0], [{ clip: 'Left', fields: ['motion'] }, { clip: 'Right', added: true }]],
  ['删了一段，新加的一段曲线一样', { clips: [L] }, { clips: [R] }, [null], [{ was: 'Left', unsure: true }, { clip: 'Right', added: true }]],
  ['双胞胎删了一段，又加一段动第三件', { names: ['甲', '乙', '丙'] }, { names: ['甲', '乙', '丙'], clips: [L, ['Third', [2, 1]]] }, [0, null], [{ was: 'Right', unsure: true }, { clip: 'Third', added: true }]],
  ['曲线独一份，段改了名', { clips: twoClips([0, 1], [1, 2]) }, { clips: [['走', [0, 1]], ['跑', [1, 2]]], first: true }, [0, 1], [{ clip: '走', was: 'Left', fields: ['name'] }, { clip: '跑', was: 'Right', fields: ['name'] }]],
  ['骨头：只对调名字', { bones: true }, { bones: true, names: ['乙', '甲'] }, [0, 1]],
  ['骨头：兄弟换了先后', { bones: true }, { bones: true, order: [1, 0] }, [0, 1]],
  ['骨头：编号挪了，两段对调名字', { bones: true }, { bones: true, first: true, clips: [['Right', [0, 1]], ['Left', [1, 1]]] }, [0, 1], renamedClips],
  ['骨头：编号挪了，两段互换关键帧', { bones: true, clips: twoClips([0, 1], [1, 2]) }, { bones: true, first: true, clips: twoClips([0, 2], [1, 1]) }, [0, 1], [{ clip: 'Left', fields: ['motion'] }, { clip: 'Right', fields: ['motion'] }]],
  ['骨头：一条通道换了一根', { bones: true, names: ['甲', '乙', '丙'] }, { bones: true, names: ['甲', '乙', '丙'], clips: [L, ['Right', [2, 1]]] }, [0, 1], [{ clip: 'Right', fields: ['motion'] }]],
  ['骨头：双胞胎删了一段，新加的一段动谁说不清', { bones: true, names: ['甲', '', ''] }, { bones: true, first: true, names: ['甲', '', ''], clips: [L, ['Third', [2, 1]]] }, [0, null], [{ was: 'Right', unsure: true }, { clip: 'Third', added: true }]],
  ['骨头和段都没名字，编号没动', { bones: true, names: ['', ''], clips: [['', [0, 1]], ['', [1, 1]]] }, { bones: true, names: ['', ''], clips: [['', [1, 1]], ['', [0, 1]]] }, [1, 0], [{ clip: '第2段', was: '第1段' }, { clip: '第1段', was: '第2段' }]],
  ['骨头和段都没名字，编号换了', { bones: true, names: ['', ''], clips: [['', [0, 1]], ['', [1, 1]]] }, { bones: true, names: ['', ''], clips: [['', [0, 1]], ['', [1, 1]]], first: true, order: [1, 0] }, [null, null], unsureBoth],
]) test(`动画段认得出是哪一段：${what}`, () => followsClips(packed(swinging(was)), packed(swinging(is)), to, changes, what));

test('几片拼成一件的，动单独一片的照名字认：片换了先后不认反', () => {
  const made = (order) => {
    const b = builder(), pieces = [];
    for (const i of order) pieces[i] = b.node({ name: ['门板', '门框'][i], mesh: b.mesh([b.shape([1, i + 1, 1])]) });
    b.roots(b.node({ name: 'room' }, [b.node({ name: '门' }, order.map((i) => pieces[i])), b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape()]) })]));
    const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array(6), 5126, 'VEC3');
    b.json.animations = pieces.map((node, i) => ({ name: ['开', '合'][i], samplers: [{ input, output }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] }));
    return packed(b.finish());
  };
  assert.equal(made([0, 1]).get('model').parts, 2, '前提：两片是一件');
  followsClips(made([0, 1]), made([1, 0]), [0, 1], undefined, '片换先后');
});

test('写回时垫的那层不算一层：挪过动画管着的件、骨头的上一层、整个模型，每段怎么动、动的是谁都不变', () => {
  // 一件有里外两层节点、各有一段；旁边一副没名字和有名字的骨头也各有一段；场景有两个根。
  const b = builder();
  const board = b.node({ name: '板', mesh: b.mesh([b.shape()]) }), door = b.node({ name: '门' }, [board]);
  const bones = [b.node({ name: '甲', translation: [0, 2, 0] }), b.node({ translation: [0, 3, 0] })];
  const rack = b.node({ name: '架子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 6)]) }, bones);
  b.roots(door, b.node({ name: '屋' }, [rack, b.node({ name: '桌子', translation: [0, 0, 5], mesh: b.mesh([b.shape([3, 1, 1])]) })]));
  const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array(6), 5126, 'VEC3');
  b.json.animations = [[door], [board], [rack], [bones[0]], bones].map((on) => ({ samplers: [{ input, output }], channels: on.map((node) => ({ sampler: 0, target: { node, path: 'translation' } })) }));
  const was = built(b.finish()), clipsIn = (table) => table.get('model').clips;
  assert.equal(was.table.get('model').parts, 4, '前提：里外两层是一件');
  assert.deepEqual(clipsIn(was.table).map(({ moves, rest }) => [moves.length, rest?.length]), [[1, undefined], [1, undefined], [1, undefined], [0, 2], [0, 1]]);
  const edited = ['model', `parts/${door}`, `parts/${rack}`].reduce((table, path) => withEdit(table, path, { move: [0, 1, 0] }), was.table);
  const json = put(was.json, edited), after = opened(glb(json, was.bin)).table;
  assert.equal(json.nodes.filter((node) => node.extras?.codaArtifacts === HOLDER).length, 3, '前提：一个根、屋里的一件、两个根上面都垫了一层');
  assert.deepEqual(clipsIn(after), clipsIn(was.table));
  const matched = matchClips(nowOf(edited), nowOf(after));
  assert.deepEqual([...matched], [0, 1, 2, 3, 4].map((i) => [i, { to: i, changed: false }]));
});

test('垫过层的文件再换一份：没名字的骨头照节点号认得，和没挪过的一样；那层夹在中间的（别人重排过）不算', () => {
  const clips = [['', [0, 1]], ['', [1, 2]]];
  const made = swinging({ bones: true, names: ['', ''], clips }), was = built(made), at = (name) => was.json.nodes.findIndex((node) => node.name === name);
  // 动画也管着两根骨头的上一层：挪它要在上面垫一层。
  was.json.animations.push({ name: '整间', samplers: [was.json.animations[0].samplers[0]], channels: [{ sampler: 0, target: { node: at('room'), path: 'translation' } }] });
  const first = opened(glb(was.json, was.bin)), edited = withEdit(first.table, 'model', { move: [0, 2, 0] }), json = put(first.json, edited);
  assert.ok(json.nodes.at(-1).extras?.codaArtifacts === HOLDER, '前提：垫了一层');
  assert.equal(formOf(json), formOf(first.json));
  // 脚本只互换两段的关键帧：段还是动原来那根的那一段。
  const [a, b] = json.animations;
  [a.name, b.name, a.samplers, b.samplers] = ['甲', '乙', b.samplers, a.samplers];
  const named = structuredClone(first.json);
  [named.animations[0].name, named.animations[1].name] = ['甲', '乙'];
  const before = opened(glb(named, was.bin)).table, after = opened(glb(json, was.bin)).table;
  assert.deepEqual([...matchClips(nowOf(withEdit(before, 'model', { move: [0, 2, 0] })), nowOf(after))].map(([i, { to }]) => [i, to]).sort(), [[0, 0], [1, 1], [2, 2]]);

  const shuffled = structuredClone(json), last = shuffled.nodes.length - 1, to = (i) => (i === last ? 0 : i + 1);
  shuffled.nodes = [shuffled.nodes[last], ...shuffled.nodes.slice(0, last)];
  for (const node of shuffled.nodes) if (node.children) node.children = node.children.map(to);
  shuffled.scenes[0].nodes = shuffled.scenes[0].nodes.map(to);
  assert.notEqual(formOf(shuffled), formOf(first.json));
});

test('同一份原件、只是改过几样的两版：段就是原来那几段，分不出谁是谁的也不说说不准', () => {
  // 用扩展指东西的没记动的是谁，又都没名字、一样长。
  const made = swinging({ clips: [['', [0, 1]], ['', [1, 1]]] });
  for (const { channels } of made.json.animations) channels[0].target = { path: 'pointer', extensions: { KHR_animation_pointer: { pointer: '/nodes/0/translation' } } };
  const was = packed(made), path = [...was.keys()].find((one) => one !== 'model');
  followsClips(was, withEdit(was, path, { move: [0, 1, 0] }), [0, 1], undefined, '只挪了一件');
});

test('一件里有几层节点的：外面多套一层、并进别的件里，都不认成动另一层的那一段', () => {
  // 一件由外到里几个节点，几段曲线一样的动画各动一个。
  const made = (layers, clips) => {
    const b = builder(), ids = {};
    let at = null;
    for (const name of [...layers].reverse()) at = ids[name] = b.node({ name, ...(at === null ? { mesh: b.mesh([b.shape()]) } : {}) }, at === null ? [] : [at]);
    b.roots(b.node({ name: 'room' }, [at, b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([2, 1, 2], 6)]) })]));
    const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array(6), 5126, 'VEC3');
    b.json.animations = clips.map((on) => ({ name: `动${on}`, samplers: [{ input, output }], channels: [{ sampler: 0, target: { node: ids[on], path: 'translation' } }] }));
    return packed(b.finish());
  };
  const was = made(['门', '板'], ['门', '板']), is = made(['框', '门', '板'], ['门', '板']);
  assert.deepEqual([was, is].map((documents) => documents.get('model').parts), [2, 2], '前提：几层是一件');
  const matched = matchClips(was, is);
  assert.deepEqual([0, 1].map((i) => matched.get(i)?.to), [0, 1]);
  // 一件并进了别的件里：动那个别的件的新段，不是从前动它的那一段。
  const table = (name, part) => new Map([['model', { clips: [{ name, long: 1, curves: 'c', moves: [[part]] }] }]]);
  const merged = (more) => matchClips(table('动门', 1), table('动框', 2), new Map([['parts/1', { to: 'parts/2', sure: false, ...more }]])).size;
  assert.deepEqual([merged({}), merged({ into: true })], [1, 0]);
});

test('从前的表只有 `motion`（0.4.0 记下的）：当没记，不说动作变了；有名字的段照名字认得出', () => {
  const old = (documents) => new Map(documents).set('model', { ...documents.get('model'), clips: documents.get('model').clips.map(({ name, long }, i) => ({ name, long, motion: `${i}`.repeat(16) })) });
  followsClips(old(packed(swinging())), packed(swinging({ clips: [R, L] })), [1, 0], undefined, '旧表对新表');
  followsClips(packed(swinging()), old(packed(swinging())), [0, 1], undefined, '新表对旧表');
});

test('一份很大的动画：多记的几样先让出来，少记的段数和只记一个指纹时一样多', () => {
  const made = (count) => {
    const b = builder();
    const nodes = Array.from({ length: 300 }, (_, i) => b.node({ name: `件${i}`, translation: [i * 3, 0, 0], ...(i % 2 ? {} : { mesh: b.mesh([b.shape()]) }) }));
    b.roots(...nodes);
    const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array(6), 5126, 'VEC3');
    b.json.animations = Array.from({ length: count }, (_, i) => ({ name: `一段名字不短的动画 ${i}`, samplers: [{ input, output }], channels: nodes.map((node) => ({ sampler: 0, target: { node, path: 'translation' } })) }));
    return packed(b.finish()).get('model');
  };
  const few = made(5);
  assert.ok(few.clips.every(({ moves, rest }) => moves.flat().length === 150 && rest.length === 2));
  const many = made(60);
  assert.equal(many.moreClips, undefined);
  assert.ok(many.clips.every((clip) => clip.curves && !clip.moves && !clip.rest));
  // 从前每段记 `motion` 一个指纹：一样长，少记几段也一样。
  const more = made(400), before = { ...more, clips: Array.from({ length: 400 }, (_, i) => ({ name: `一段名字不短的动画 ${i}`, long: 1, motion: '0'.repeat(16) })) };
  delete before.moreClips;
  while (Buffer.byteLength(JSON.stringify(before)) > 16 * 1024) {
    const cut = Math.ceil(before.clips.length / 4);
    before.moreClips = (before.moreClips ?? 0) + cut;
    before.clips = before.clips.slice(0, -cut);
  }
  assert.ok(more.moreClips > 0);
  assert.equal(more.moreClips, before.moreClips);
});

test('能改的表另记的几样挤得装不下：照样先让出动的是谁，一段不少记', () => {
  const b = builder();
  // 二十片各用一种料，都归整个模型：模型那一份另记的就有好几 KB。
  const meshes = Array.from({ length: 20 }, (_, i) => b.mesh([{ ...b.shape([1, 1, i + 1]), material: b.material(`料 ${i}`) }]));
  const nodes = Array.from({ length: 200 }, (_, i) => b.node({ name: `骨 ${i}` }));
  b.roots(b.node({ name: '一整块' }, [...meshes.map((mesh) => b.node({ mesh })), ...nodes]));
  const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array(6), 5126, 'VEC3');
  b.json.animations = Array.from({ length: 110 }, (_, i) => ({ name: `一段名字不短的动画 ${i}`, samplers: [{ input, output }], channels: [{ sampler: 0, target: { node: nodes[i], path: 'translation' } }] }));
  const made = b.finish(), bare = tableOf(made.json, { bin: made.bin, hash }).get('model'), model = packed(made).get('model');
  assert.ok(bare.clips.every((clip) => clip.rest), '前提：不算另记的就装得下');
  assert.ok(model.looks.length === 20 && !model.over, '前提');
  assert.deepEqual([model.clips.length, model.moreClips], [110, undefined]);
  assert.ok(model.clips.every((clip) => clip.curves && !clip.moves && !clip.rest));
});

test('随机：打乱 json.nodes 的次序，每段的曲线一个不变；动的东西一样的认成同一段，不认成动别的东西的那一段', () => {
  let clips = 0, found = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const { json, bin } = randomScene(seed), r = random(seed * 31 + 5);
    let data = bin;
    const add = (values) => {
      const bytes = Buffer.from(new Float32Array(values).buffer);
      (json.bufferViews ??= []).push({ buffer: 0, byteOffset: data.length, byteLength: bytes.length });
      data = Buffer.concat([data, bytes]);
      (json.accessors ??= []).push({ bufferView: json.bufferViews.length - 1, componentType: 5126, type: 'SCALAR', count: values.length, max: [Math.max(...values)] });
      return json.accessors.length - 1;
    };
    const sampler = { input: add([0, 1]), output: add([0, 2]) };
    json.buffers = [{ byteLength: data.length }];
    json.nodes.push({ name: '场景外' });
    // 头几段各一条通道，后两段各几条。
    const channel = () => ({ sampler: 0, target: { node: r.int(json.nodes.length), path: r.pick(['translation', 'scale']) } });
    json.animations = Array.from({ length: 6 }, (_, n) => ({ samplers: [sampler], channels: Array.from({ length: n < 4 ? 1 : 2 + r.int(4) }, channel) }));
    const order = [...json.nodes.keys()];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = r.int(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const table = (made) => tableOf(made.json, { form: formOf(made.json), bin: made.bin, hash });
    const before = table({ json, bin: data }), after = table(renumbered({ json, bin: data }, order));
    const was = before.get('model').clips, moved = json.animations.map(({ channels }) => channels.map(({ target }) => `${target.node}/${target.path}`).sort().join());
    assert.ok(was.every(({ curves }) => /^[0-9a-f]{16}$/.test(curves)), `种子 ${seed}`);
    assert.deepEqual(after.get('model').clips.map(({ curves }) => curves), was.map(({ curves }) => curves), `种子 ${seed}`);
    // 段都没名字，两版的段一一对应：认到的得是动同样东西的那一段。
    for (const [i, { to, changed }] of matchClips(before, after)) {
      found += 1;
      assert.equal(moved[to], moved[i], `种子 ${seed}：第 ${i + 1} 段认成第 ${to + 1} 段`);
      assert.equal(changed, false, `种子 ${seed}：第 ${i + 1} 段`);
    }
    clips += was.length;
  }
  assert.ok(clips > 2000 && found > clips * 0.5, `认出 ${found} / ${clips}`);
});

test('通道用扩展指东西的没有指纹，照名字和长短认；层数再深也算得出', () => {
  const pointed = swinging();
  pointed.json.animations[0].channels[0].target = { path: 'pointer', extensions: { KHR_animation_pointer: { pointer: '/nodes/0/translation' } } };
  const clips = packed(pointed).get('model').clips;
  assert.deepEqual(clips[0], { name: 'Left', long: 1 });
  assert.match(clips[1].curves, /^[0-9a-f]{16}$/);
  followsClips(packed(pointed), packed(pointed), [0, 1], undefined, '用扩展指东西');

  // 链底不带网格：整条链不成件，考的只是动画那头一层层认下来。
  const b = builder();
  const leaf = b.node();
  let at = leaf;
  for (let n = 0; n < 50_000; n += 1) at = b.node({}, [at]);
  b.roots(at, b.node({ mesh: b.mesh([b.shape()]) }));
  const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
  b.json.animations = [{ samplers: [{ input, output: input }], channels: [{ sampler: 0, target: { node: leaf, path: 'scale' } }] }];
  const deep = b.finish();
  assert.match(tableOf(deep.json, { bin: deep.bin, hash }).get('model').clips[0].curves, /^[0-9a-f]{16}$/);
});
