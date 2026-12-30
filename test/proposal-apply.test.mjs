// 套改动、求差异（plugin/lib/proposal/apply.mjs）：合并规则和缓冲层一致。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer, mergePatch as bufferMergePatch } from '../plugin/lib/buffer.mjs';
import { mergePatch } from '../plugin/lib/merge-patch.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { OFF } from '../plugin/lib/formats/board-paths.mjs';
import { blankOf, isPath } from '../plugin/lib/image/doc.mjs';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { equal } from '../plugin/lib/proposal/values.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const freeze = (value) => {
  if (value instanceof Map) value.forEach(freeze);
  else if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
};
const merged = (docs, changed) => {
  const next = new Map(docs);
  for (const [path, data] of changed) data === null ? next.delete(path) : next.set(path, data);
  return next;
};

test('和缓冲层用同一个合并函数', () => {
  assert.equal(bufferMergePatch, mergePatch);
});

test('同一批写进缓冲层和 applyWrites，结果一样', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 40, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const before = new Map((await buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
  const writes = [
    { op: 'update', path: 'elements/e3', patch: { x: 80, text: '新的', groups: ['g1'] } },
    { op: 'update', path: 'elements/e3', patch: { y: 200, groups: null } },
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 900, y: 0, w: 180, h: 180, color: 'yellow', text: 'x', tilt: 0 } },
    { op: 'update', path: 'elements/n1', patch: { color: 'pink' } },
    { op: 'delete', path: 'elements/e11' },
    { op: 'update', path: 'elements/e1', patch: { turn: 0 } }, // 缓冲层和这里都当没改
  ];
  assert.equal(before.has('elements/e1'), true);
  assert.equal(before.get('elements/e1').turn, undefined);
  await buffer.write(id, writes, { actor: 'person' });
  const after = new Map((await buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
  const { changed, problems } = applyWrites(before, writes, { isPath: boardFormat.isPath, settled: boardFormat.settled });
  assert.deepEqual(problems, []);
  const mine = merged(before, changed);
  for (const path of new Set([...mine.keys(), ...after.keys()])) {
    if (path !== 'board/meta') assert.deepEqual(mine.get(path), after.get(path), path);
  }
});

test('不改传进来的文档；后一条看得到前一条；没有实质改动的不算', () => {
  const docs = freeze(new Map([['a', { n: { m: 1 }, list: [1] }]]));
  const writes = freeze([
    { op: 'update', path: 'a', patch: { n: { k: 2 } } },
    { op: 'update', path: 'a', patch: { n: { m: null } } },
    { op: 'set', path: 'b', data: { v: 1 } },
    { op: 'delete', path: 'b' },
  ]);
  const { changed, problems } = applyWrites(docs, writes);
  assert.deepEqual(problems, []);
  assert.deepEqual([...changed], [['a', { n: { k: 2 }, list: [1] }]]);
  changed.get('a').list.push(2); // 回答的是复制出来的
  assert.equal(applyWrites(docs, [{ op: 'update', path: 'a', patch: { list: [1] } }]).changed.size, 0);
  // 普通对象也收。
  assert.deepEqual([...applyWrites({ a: { v: 1 } }, [{ op: 'delete', path: 'a' }]).changed], [['a', null]]);
});

test('套不上的列进 problems，别的照套', () => {
  const { changed, problems } = applyWrites({ 'elements/a': { x: 1 } }, [
    { op: 'delete', path: 'elements/zz' },
    { op: 'update', path: 'elements/zz', patch: { x: 1 } },
    { op: 'set', path: 'nope', data: {} },
    { op: 'move', path: 'elements/a' },
    { op: 'set', path: 'elements/a', data: 3 },
    null,
    { op: 'update', path: 'elements/a', patch: { x: 2 } },
  ], { isPath: boardFormat.isPath });
  assert.deepEqual([...changed], [['elements/a', { x: 2 }]]);
  assert.deepEqual(problems.map((problem) => problem.path), ['elements/zz', 'elements/zz', 'nope', 'elements/a', 'elements/a', undefined]);
  assert.match(problems[0].message, /删不了/);
});

test('有空的那份的：没有就照空的合并，写完是空的当没有；和缓冲层记下的一样；不给这个选项的，一个字不变', async (t) => {
  const at = { isPath, blankOf }, box = { at: [2, 2], size: [30, 20], tilt: 0 }, first = [{ op: 'update', path: 'frame', patch: { box: { ...box, quad: null }, size: null } }];
  const one = (docs, writes, options = at) => { const { changed, problems } = applyWrites(docs, writes, options); assert.deepEqual(problems, []); return [...changed]; };
  assert.deepEqual(one({}, first), [['frame', { box }]]);
  assert.deepEqual(one({}, [...first, { op: 'update', path: 'frame', patch: { box: null } }]), []);
  assert.deepEqual(one({}, [{ op: 'set', path: 'frame', data: {} }]), []);
  assert.deepEqual(one({}, [{ op: 'delete', path: 'frame' }]), []);
  assert.deepEqual(one({ frame: { box } }, [{ op: 'update', path: 'frame', patch: { box: null } }]), [['frame', null]]);
  assert.deepEqual(one({ frame: { box } }, [{ op: 'set', path: 'frame', data: {} }, { op: 'update', path: 'frame', patch: { round: 9 } }]), [['frame', { round: 9 }]]);
  // 别的路径没有空的那份；不给这个选项的照旧。
  for (const [writes, options] of [[[{ op: 'update', path: 'layers/a', patch: { name: '甲' } }], at], [first, { isPath }], [[{ op: 'delete', path: 'frame' }], { isPath }]]) assert.match(applyWrites({}, writes, options).problems[0]?.message ?? '', /没有这个文档/);
  assert.deepEqual(one({}, [{ op: 'set', path: 'frame', data: {} }], { isPath }), [['frame', {}]]);

  const env = await imageEnv(t, { '图.png': pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Array.from({ length: 60 * 40 * 4 }, () => 200) }, random(1)) }, { desk: { out: async ({ documents, to }) => { const bytes = Buffer.from(JSON.stringify([...documents])); await writeFile(to, bytes); return { hash: sha256(bytes), pixels: sha256(bytes) }; }, busy: () => false, close: async () => {} } });
  await env.open();
  const r = random(1010101);
  for (let i = 0; i < 60; i += 1) {
    const item = () => r.pick([['box', () => ({ ...box, quad: null, tilt: r.int(5) })], ['round', () => r.int(9)], ['pose', () => ({ turn: r.int(4), mirror: r.pick([true, null]) })], ['size', () => (r.int(2) ? { w: 9, h: null } : { w: null, h: 9 })]]);
    const writes = Array.from({ length: 1 + r.int(3) }, () => (r.int(8) === 0 ? { op: 'set', path: 'frame', data: {} } : { op: 'update', path: 'frame', patch: Object.fromEntries(Array.from({ length: 1 + r.int(2) }, () => { const [name, make] = item(); return [name, r.int(3) ? make() : null]; })) }));
    const before = await env.documents(), next = merged(before, applyWrites(before, writes, at).changed);
    await env.buffer.write(env.id, writes, { actor: 'person', session: 's1', waitForLanding: false });
    assert.deepEqual((await env.documents()).get('frame'), next.get('frame'), JSON.stringify(writes));
  }
});

test('锁着的剔掉并列出；本来就不会改到它的不列', () => {
  const docs = { 'elements/a': { x: 1, locked: true }, 'elements/b': { x: 1 }, 'elements/c': { x: 1, locked: true } };
  const { changed, skippedLocked } = applyWrites(docs, [
    { op: 'update', path: 'elements/a', patch: { locked: false } },
    { op: 'update', path: 'elements/a', patch: { x: 5 } },
    { op: 'update', path: 'elements/b', patch: { x: 5 } },
    { op: 'update', path: 'elements/c', patch: { x: 1 } },
  ], { isLocked: boardFormat.isLocked });
  assert.deepEqual([...changed], [['elements/b', { x: 5 }]]);
  assert.deepEqual(skippedLocked, ['elements/a']);
  assert.deepEqual(applyWrites(docs, [{ op: 'delete', path: 'elements/c' }], { isLocked: boardFormat.isLocked }).skippedLocked, ['elements/c']);
});

// 带种子的随机文档：嵌套对象、数组、null、类型互换、增删键都造得出来。
function generator(seed) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const value = (depth) => {
    const kind = pick(depth > 2 ? ['number', 'string', 'bool', 'null'] : ['number', 'string', 'bool', 'null', 'object', 'object', 'array']);
    if (kind === 'number') return pick([0, 1, 2.5, -3]);
    if (kind === 'string') return pick(['', 'a', '汉']);
    if (kind === 'bool') return next() < 0.5;
    if (kind === 'null') return null;
    if (kind === 'array') return Array.from({ length: Math.floor(next() * 3) }, () => value(depth + 1));
    return object(depth + 1);
  };
  const object = (depth) => Object.fromEntries(['a', 'b', 'c', 'd'].filter(() => next() < 0.5).map((key) => [key, value(depth)]));
  const docs = () => new Map(['p', 'q', 'r'].filter(() => next() < 0.7).map((path) => [path, object(0)]));
  // to 多半从 from 改出来，这样补丁那条路走得到。
  const mutate = (data, depth) => Object.fromEntries(['a', 'b', 'c', 'd'].flatMap((key) => {
    const has = key in data;
    const roll = next();
    if (roll < 0.5) return has ? [[key, structuredClone(data[key])]] : [];
    if (roll < 0.65) return [];
    if (has && data[key] && typeof data[key] === 'object' && !Array.isArray(data[key]) && roll < 0.85) return [[key, mutate(data[key], depth + 1)]];
    return [[key, value(depth)]];
  }));
  return { docs, related: (from) => new Map([...from].filter(() => next() < 0.85).map(([path, data]) => [path, mutate(data, 0)]).concat([...docs()].filter(([path]) => !from.has(path)))) };
}

test('turn: 0 和没有 turn 一样，不算改动', () => {
  const docs = { 'elements/a': { x: 1 }, 'elements/b': { x: 1, turn: 90 }, 'elements/c': { x: 1, locked: true } };
  const same = [
    { op: 'update', path: 'elements/a', patch: { turn: 0 } },
    { op: 'set', path: 'elements/a', data: { x: 1, turn: 0 } },
    { op: 'update', path: 'elements/c', patch: { turn: 0 } },
  ];
  const options = { isLocked: boardFormat.isLocked, settled: boardFormat.settled };
  const result = applyWrites(docs, same, options);
  assert.deepEqual([result.changed.size, result.skippedLocked, result.problems], [0, [], []]);
  assert.deepEqual([...applyWrites(docs, [{ op: 'update', path: 'elements/b', patch: { turn: 0 } }], options).changed.keys()], ['elements/b']);
  assert.equal(applyWrites(docs, same.slice(0, 1)).changed.size, 1, '不给 settled 就按原样比');
});

test('归成一样的，缓冲层存下来也一样（settled 的表逐项、逐种元素）', () => {
  const raws = [
    { type: 'note' }, { type: 'shape' }, { type: 'container' }, { type: 'text', text: '字' }, { type: 'arrow', from: 'p', to: 'q' },
    { type: 'stroke', points: [0, 0, 5, 5] }, { type: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' }, { type: 'sticker', glyph: '🙂' },
    { type: 'html', html: '' }, { type: 'timer' }, { type: 'link', href: 'https://example.com/' }, { type: 'table', cols: { c1: {} }, rows: { r1: { c1: 'a' } } },
  ];
  const ends = [['elements/p', { type: 'shape', x: 0, y: 0 }], ['elements/q', { type: 'shape', x: 400, y: 0 }]];
  const stored = (data) => boardFormat.normalize(new Map([...ends, ['elements/e', data], ['board/meta', { v: 1, title: 't', order: ['p', 'q', 'e'] }]]), ['elements/e']).get('elements/e') ?? data;
  for (const raw of raws) {
    const base = stored({ x: 0, y: 0, ...raw });
    for (const [key, value] of [...Object.entries(OFF), ['groups', []]]) {
      const { [key]: _left, ...without } = base;
      const written = { ...base, [key]: value };
      const what = `${raw.type} ${key}`;
      // 读不了的元素本来就写不进去。
      if (boardFormat.validate('elements/e', without) !== undefined) continue;
      assert.deepEqual(boardFormat.settled('elements/e', written), boardFormat.settled('elements/e', without), what);
      assert.deepEqual(stored(written), stored(without), what);
    }
  }
  const meta = { v: 1, title: '', order: [] };
  assert.equal(boardFormat.settled('board/meta', meta), meta);
});

test('diffWrites 的结果套回原文档正好等于目标（随机 3000 组）', () => {
  const ops = { set: 0, update: 0, delete: 0 };
  for (let seed = 1; seed <= 3000; seed += 1) {
    const make = generator(seed);
    const from = make.docs();
    const to = seed % 3 === 0 ? make.docs() : make.related(from);
    freeze(from);
    const writes = diffWrites(from, to);
    for (const write of writes) ops[write.op] += 1;
    const { changed, problems } = applyWrites(from, writes);
    assert.deepEqual(problems, [], `种子 ${seed}`);
    const result = merged(from, changed);
    assert.ok(equal(Object.fromEntries(result), Object.fromEntries(to)), `种子 ${seed}：${JSON.stringify({ from: [...from], to: [...to], writes })}`);
  }
  assert.ok(ops.set > 100 && ops.update > 100 && ops.delete > 100, JSON.stringify(ops));
});

test('diffWrites：一样的不写；能用补丁就用补丁，值为 null 的整份写', () => {
  assert.deepEqual(diffWrites({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } }), []);
  assert.deepEqual(diffWrites({ a: { x: 1, y: 2 } }, { a: { x: 3 } }), [{ op: 'update', path: 'a', patch: { y: null, x: 3 } }]);
  assert.deepEqual(diffWrites({ a: { x: 1 } }, { a: { x: null } }), [{ op: 'set', path: 'a', data: { x: null } }]);
});

test('文本格式上也一样能套、能求差异', () => {
  const { documents } = textFormat.parse('原来的一段');
  const writes = [{ op: 'update', path: TEXT_PATH, patch: { text: '改过的' } }];
  const { changed, problems } = applyWrites(documents, writes, { isPath: textFormat.isPath });
  assert.deepEqual(problems, []);
  assert.equal(textFormat.serialize(merged(documents, changed)), '改过的');
  assert.deepEqual(diffWrites(documents, merged(documents, changed)), writes);
  assert.equal(applyWrites(documents, [{ op: 'delete', path: 'elements/a' }], { isPath: textFormat.isPath }).problems.length, 1);
});
