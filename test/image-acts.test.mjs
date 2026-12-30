// 人在图片上的动作（plugin/lib/image/acts.mjs）：经真的路由、缓冲层、适配器走，撤销和重做也在这上面过一遍。IMAGE_STEPS_SEEDS=从-到 换一段种子跑；几千颗用 scripts/steps-many.mjs。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import { nameOf } from '../plugin/lib/image/acts.mjs';
import { layersOf } from '../plugin/lib/image/doc.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { imageEnv } from './support/image-env.mjs';
import { fixture, pngOf } from './support/image-files.mjs';
import { everyKind, imageMoves, imageWorld, round } from './support/steps-rounds.mjs';
import { random } from './support/random.mjs';

const TEXT = { t: '周末', size: 20, weight: 500, color: '#ffffff', align: 'left', line: 1.3 };
const TONE = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const png = (w, h, seed = 1) => pngOf({ w, h, bits: 8, type: 6, samples: (({ int }) => Array.from({ length: w * h * 4 }, () => int(256)))(random(seed)) }, random(seed));
/** 不起进程的算图：写回交一张随文档变的小图，转图照样交回一张。 */
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(8, 6, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  async convert({ to }) {
    await writeFile(to, png(4, 2, 9));
    return { w: 4, h: 2, from: [9000, 4500] };
  },
  busy: () => false, close: async () => {},
});

async function world(t, { desk = plainDesk() } = {}) {
  const env = await imageEnv(t, { '图.png': png(60, 40) }, desk ? { desk } : {});
  await env.open();
  const src = (await env.documents()).get('canvas').src;
  let serial = 0;
  const post = async (route, body) => {
    const answer = await env.ask('POST', `/files/${env.id}/${route}`, body);
    return { status: answer.status, ...await answer.json() };
  };
  return Object.assign(env, {
    src, post,
    act: (action, more) => post('act', { session: 's1', origin: 'p-1', stack: 's-1', src, writeId: `w-${serial += 1}`, ...action, ...more }),
    refuses: async (action, code) => assert.equal((await env.act(action)).error?.code, code, JSON.stringify(action)),
    layer: async (id) => (await env.documents()).get(`layers/${id}`),
    order: async () => layersOf(await env.documents()).map(({ id }) => id),
    async upload(bytes) {
      const url = `http://service/files/${env.id}/matter?upload=upload-${serial += 1}&at=0&done=1`;
      return (await (await env.handler(new Request(url, { method: 'POST', body: bytes }), { caller: { local: true }, signal: new AbortController().signal })).json()).key;
    },
  });
}
const add = (layer, data, more) => ({ do: 'add', layer, data, ...more });
const words = (layer, more) => add(layer, { kind: 'text', name: '周末', at: [9, 20], text: TEXT }, more);

test('几种动作各做一遍：该由模块填的都填好；一步一步退回去，再重做回来', async (t) => {
  const env = await world(t);
  const steps = [
    words('text-1'), add('tone-1', { kind: 'adjust', name: '照片调色', adjust: TONE }, { after: 'photo' }),
    add('spot-1', { kind: 'adjust', name: '圈的一块', adjust: TONE, area: { type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 4 } }),
    { do: 'move', layer: 'text-1', to: [12, 30] }, { do: 'order', layer: 'spot-1', after: 'photo' }, { do: 'hide', layer: 'photo', hidden: true },
    { do: 'set', layer: 'text-1', set: { 'text.size': 30, at: [1, 30], glow: { color: '#000000', blur: 3, opacity: 0.5, dx: 0, dy: 1 } } },
    { do: 'set', layer: 'text-1', set: { glow: null } }, { do: 'set', layer: 'tone-1', set: { 'adjust.light': 20, opacity: 0.5 } },
    { do: 'set', layer: 'spot-1', set: { 'area.feather': 8 } }, { do: 'hide', layer: 'photo', hidden: false }, { do: 'remove', layer: 'tone-1' },
  ];
  const seen = [await env.documents()];
  const said = [];
  for (const action of steps) {
    const answer = await env.act(action);
    assert.equal(answer.status, 200, JSON.stringify(answer));
    said.push(answer.steps.undo.say);
    seen.push(await env.documents());
  }
  assert.deepEqual(said, ['加了「周末」', '加了「照片调色」', '加了「圈的一块」', '挪了「周末」', '换了「圈的一块」的先后', '藏了「照片」', '改了「周末」的大小', '调了「周末」', '调了「照片调色」', '改了「圈的一块」圈的地方', '显示了「照片」', '删了「照片调色」']);
  const spot = seen.at(-1).get('layers/spot-1');
  assert.deepEqual([spot.by, spot.area.feather, spot.area.about.map(({ layer }) => layer), spot.area.points], ['person', 8, ['photo'], [[1, 1], [9, 1], [9, 9]]]);
  assert.deepEqual(await env.order(), ['photo', 'spot-1', 'text-1']);
  for (const want of seen.slice(0, -1).toReversed()) {
    assert.deepEqual((await env.act({ do: 'undo' })).undone.skipped, []);
    assert.deepEqual(await env.documents(), want);
  }
  for (const want of seen.slice(1)) {
    assert.equal((await env.act({ do: 'redo' })).undone.done, true);
    assert.deepEqual(await env.documents(), want);
  }
});

test('羽化是 area 整项里的：助手后来重新圈过，退不掉', async (t) => {
  const env = await world(t);
  await env.act(add('spot-1', { kind: 'adjust', name: '圈', adjust: TONE, area: { type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 4 } }));
  await env.act({ do: 'set', layer: 'spot-1', set: { 'area.feather': 8 } });
  const now = await env.layer('spot-1');
  await env.buffer.write(env.id, [{ op: 'update', path: 'layers/spot-1', patch: { area: { ...now.area, points: [[2, 2], [9, 1], [9, 9]] } } }], { actor: 'agent', session: 's1', waitForLanding: false });
  assert.deepEqual((await env.act({ do: 'undo' })).undone.skipped, [{ layer: 'spot-1', item: 'area', by: 'agent', why: '后来又改过' }]);
});

test('名字原来就是照字取的，改字跟着换，撤销、重做也是；自己起的名字不动', async (t) => {
  const env = await world(t);
  assert.deepEqual([nameOf(' 一二三四五六七八九 \n二'), nameOf('一二三四五六七八九十')], ['一二三四五六七八九', '一二三四五六七八…']);
  await env.act(words('a'));
  const more = await env.act({ do: 'set', layer: 'a', set: { 'text.t': '周末去哪儿玩好呢大家\n第二行' } });
  assert.equal((await env.layer('a')).name, '周末去哪儿玩好呢…');
  assert.equal(more.steps.undo.say, `改了「${(await env.layer('a')).name}」的字`);
  await env.act({ do: 'undo' });
  assert.deepEqual([(await env.layer('a')).name, (await env.layer('a')).text.t], ['周末', '周末']);
  await env.act({ do: 'redo' });
  assert.equal([...(await env.layer('a')).name].length, 9);
  await env.act(add('b', { kind: 'text', name: '大标题', at: [1, 1], text: TEXT }));
  await env.act({ do: 'set', layer: 'b', set: { 'text.t': '别的' } });
  assert.equal((await env.layer('b')).name, '大标题');
});

test('退了就收不下的整步不退，说为什么；下一次退的是更早的一步', async (t) => {
  const env = await world(t);
  const other = (action) => env.act(action, { stack: 's-2', origin: 'p-2' });
  await env.act(words('a'));
  await env.act({ do: 'set', layer: 'a', set: { 'text.t': '长'.repeat(200) } });
  await env.act({ do: 'set', layer: 'a', set: { 'text.t': '短' } });
  assert.equal((await other({ do: 'set', layer: 'a', set: { 'text.size': 2000 } })).status, 200);
  // 二百个字配两千号：各退各的都对，凑到一起排不下。
  const long = await env.act({ do: 'undo' });
  assert.deepEqual([long.status, long.undone.done, (await env.layer('a')).text.t], [200, false, '短']);
  assert.match(long.undone.skipped.find(({ item }) => item === 'text.t').why, /排出来太大/);
  assert.equal((await env.act({ do: 'undo' })).undone.done, false); // 再往前那一步的字已经不是它写的了
  await env.act(words('b'));
  await env.act({ do: 'remove', layer: 'b' });
  for (let i = (await env.order()).length; i < 100; i += 1) assert.equal((await other(words(`o${i}`))).status, 200);
  const full = await env.act({ do: 'undo' });
  assert.deepEqual([full.status, full.undone.done, full.undone.skipped.length, await env.layer('b')], [200, false, 1, undefined]);
});

test('挪走一层、别人在原处加一层、撤销挪走：两层先后一样了，照样放得进它俩中间；让开的那几层算同一步', async (t) => {
  const env = await world(t), other = (action) => env.act(action, { stack: 's-2', origin: 'p-2' });
  const tone = (id, after) => add(id, { kind: 'adjust', name: '调色', adjust: TONE }, { after });
  for (const action of [words('a'), words('z'), words('m', { after: 'a' }), tone('tone', 'photo')]) await env.act(action);
  await env.act({ do: 'order', layer: 'm', after: 'z' });
  assert.equal((await other(words('n', { after: 'a' }))).status, 200);
  await env.act({ do: 'undo' });
  assert.equal((await env.layer('m')).place.ord, (await env.layer('n')).place.ord);
  assert.deepEqual(await env.order(), ['photo', 'tone', 'a', 'm', 'n', 'z']);
  // 调色层放错了，就接着作用在本该在它上面的那一层上：挪和加各一条。
  for (const [action, want] of [
    [{ do: 'order', layer: 'z', after: 'm' }, ['photo', 'tone', 'a', 'm', 'z', 'n']], [words('new', { after: 'm' }), ['photo', 'tone', 'a', 'm', 'new', 'n', 'z']],
    [{ do: 'order', layer: 'tone', after: 'm' }, ['photo', 'a', 'm', 'tone', 'n', 'z']], [tone('tone-2', 'm'), ['photo', 'tone', 'a', 'm', 'tone-2', 'n', 'z']],
  ]) {
    const before = await env.documents(), answer = await env.act(action);
    assert.equal(answer.status, 200, JSON.stringify(answer));
    assert.deepEqual(await env.order(), want);
    assert.deepEqual(answer.named.toSorted(), [`layers/${action.layer}`, 'layers/n'].toSorted());
    assert.deepEqual((await env.act({ do: 'undo' })).undone.skipped, []);
    assert.deepEqual(await env.documents(), before);
  }
});

test('先后写得太长，紧上面夹不进去了：挪和加照样放得下，让开的几层、整摞重新编号都算同一步，撤销回到原样', async (t) => {
  const env = await world(t), NINES = '9'.repeat(400), near = (n) => `5${'0'.repeat(398)}${n}`;
  for (const id of ['a', 'b', 'c', 'x']) await env.act(words(id));
  for (const [ords, onto, moved] of [
    [{ a: near(1), b: near(2), c: '7', x: '3' }, 'a', ['b']], // 只差最后一位的两层中间：b 让开
    [{ a: near(1), b: near(2), c: near(3), x: '3' }, 'a', ['b', 'c']],
    [{ a: '5', b: '6', c: NINES, x: '3' }, 'c', ['a', 'b', 'c']], // 顶到头了：整摞重新编号
  ]) {
    await env.buffer.write(env.id, Object.entries(ords).map(([id, ord]) => ({ op: 'update', path: `layers/${id}`, patch: { place: { ord } } })), { actor: 'agent', session: 's1', waitForLanding: false });
    const before = await env.documents(), order = await env.order();
    for (const action of [{ do: 'order', layer: 'x', after: onto }, words('new', { after: onto })]) {
      const answer = await env.act(action), others = action.layer === 'x' || !moved.includes('a') ? moved : ['x', ...moved];
      assert.equal(answer.status, 200, JSON.stringify(answer));
      const left = order.filter((id) => id !== action.layer);
      assert.deepEqual(await env.order(), left.toSpliced(left.indexOf(onto) + 1, 0, action.layer));
      assert.deepEqual(answer.named.toSorted(), [action.layer, ...others].map((id) => `layers/${id}`).toSorted());
      assert.deepEqual((await env.act({ do: 'undo' })).undone.skipped, []);
      assert.deepEqual(await env.documents(), before);
    }
  }
});

test('助手加一层没给先后、最上面那层又顶到头了：照样放在最上面，让开的算在同一批里；锁着的也只挪先后，直接写它还是不收', async (t) => {
  const env = await world(t), write = (writes) => env.buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false });
  await env.act(words('a'));
  await env.act(words('b'));
  await write([{ op: 'update', path: 'layers/b', patch: { place: { ord: '9'.repeat(400) }, locked: true } }]);
  const { version } = await env.buffer.snapshot(env.id), was = await env.documents(), text = (name) => ({ kind: 'text', name, at: [9, 20], text: TEXT });
  const receipt = await write([{ op: 'set', path: 'layers/c', data: text('三') }, { op: 'set', path: 'layers/d', data: text('四') }]);
  assert.deepEqual([receipt.version, receipt.named], [version + 1, ['layers/c', 'layers/d']]);
  assert.deepEqual(await env.order(), ['photo', 'a', 'b', 'c', 'd']);
  const now = await env.documents();
  for (const path of ['layers/a', 'layers/b']) assert.deepEqual({ ...now.get(path), place: null }, { ...was.get(path), place: null });
  await assert.rejects(write([{ op: 'update', path: 'layers/b', patch: { place: { ord: '2' } } }]), { code: 'locked' });
});

for (const [order, inOrder] of [['先加', (more, mine) => [...more, mine]], ['后加', (more, mine) => [mine, ...more]]]) {
  test(`同一批里${order}两层没给先后的、又把锁着的最上面那层原样写一遍：照收，锁着的只跟着让开；这一批自己改它的先后、改别的，还是不收`, async (t) => {
    const env = await world(t), more = ['c', 'd'].map((id) => ({ op: 'set', path: `layers/${id}`, data: { kind: 'text', name: id, at: [9, 20], text: TEXT } }));
    const write = (mine) => env.buffer.write(env.id, inOrder(more, mine), { actor: 'agent', session: 's1', waitForLanding: false });
    const patch = (patch) => ({ op: 'update', path: 'layers/b', patch });
    await env.act(words('a'));
    await env.act(words('b'));
    await env.buffer.write(env.id, [patch({ place: { ord: '9'.repeat(400) }, locked: true })], { actor: 'agent', session: 's1', waitForLanding: false });
    const { version } = await env.buffer.snapshot(env.id), was = await env.documents(), { place, ...rest } = was.get('layers/b');
    for (const mine of [patch({ place: { ord: '2' } }), patch({ name: '换个名字' }), { op: 'delete', path: 'layers/b' }]) await assert.rejects(write(mine), { code: 'locked' });
    assert.deepEqual([(await env.buffer.snapshot(env.id)).version, await env.documents()], [version, was]);
    assert.equal((await write(patch({ name: rest.name }))).version, version + 1);
    assert.deepEqual(await env.order(), ['photo', 'a', 'b', 'c', 'd']);
    const { place: moved, ...now } = await env.layer('b');
    assert.notDeepEqual(moved, place);
    assert.deepEqual(now, rest);
  });
}

test('放图：先交字节再放，照比例放进框的正中；没交上来的不收；要转的转好，回执说缩了', async (t) => {
  const env = await world(t);
  const px = await env.upload(png(20, 10, 5));
  const answer = await env.act(add('pic-1', { kind: 'picture', name: '小黑', px, fit: [10, 0, 10, 20] }));
  assert.equal(answer.status, 200, JSON.stringify([px, answer]));
  const { of, size, at, by } = await env.layer('pic-1');
  assert.deepEqual([of, size, at, by, answer.shrunk], [[20, 10], [10, 5], [10, 8], 'person', undefined]);
  await env.refuses(add('pic-2', { kind: 'picture', name: '没交', px: 'b'.repeat(64), fit: [0, 0, 5, 5] }), 'missing_pieces');
  await env.refuses(add('pic-2', { kind: 'picture', name: '乱写', px: '../x', fit: [0, 0, 5, 5] }), 'missing_pieces');
  await env.refuses(add('pic-2', { kind: 'picture', name: '不是图', px: await env.upload(Buffer.from('不是图')), fit: [0, 0, 5, 5] }), 'bad_file');
  await env.refuses(add('pic-2', { kind: 'picture', name: '没说放哪', px, fit: [0, 0, 0, 5] }), 'invalid');
  // 太大的：文件头说有 9000 宽，交给转图的那一步。
  const wide = png(20, 10, 6);
  wide.writeUInt32BE(9000, 16);
  const big = await env.upload(wide);
  const action = add('pic-3', { kind: 'picture', name: '大图', px: big, fit: [0, 0, 8, 8] });
  const { shrunk } = await env.act(action, { writeId: 'big' });
  assert.deepEqual(shrunk, { 'pic-3': { from: [9000, 4500], to: [4, 2] } });
  const layer = await env.layer('pic-3');
  assert.deepEqual([layer.of, layer.size, layer.at], [[4, 2], [8, 4], [0, 2]]);
  assert.notEqual(layer.px, big);
  assert.deepEqual((await env.act(action, { writeId: 'big' })).shrunk, shrunk);
});

test('真的算图进程：16 位的图先转成 8 位再放', async (t) => {
  const env = await world(t, { desk: null });
  const px = await env.upload(fixture('basn2c16.png'));
  const answer = await env.act(add('pic-1', { kind: 'picture', name: '十六位', px, fit: [0, 0, 16, 16] }));
  const layer = await env.layer('pic-1');
  assert.deepEqual([layer.of, layer.size, answer.shrunk], [[32, 32], [16, 16], undefined]);
  assert.notEqual(layer.px, px);
});

test('不收的：原图只能藏；编号重了、不收的项、不认识的写法；那层没了、要放在它上面的那层没了', async (t) => {
  const env = await world(t);
  await env.act(words('a'));
  await env.act(add('tone', { kind: 'adjust', name: '调', adjust: TONE }));
  const { version } = await env.buffer.snapshot(env.id);
  for (const action of [
    { do: 'move', layer: 'photo', to: [1, 1] }, { do: 'remove', layer: 'photo' }, { do: 'order', layer: 'photo', after: 'a' }, { do: 'set', layer: 'photo', set: { opacity: 1 } },
    words('a'), add('photo', { kind: 'photo' }), add('A 1', { kind: 'text', name: 'x', at: [0, 0], text: TEXT }), add('x', null), add('x', { kind: 'picture', name: 'x', fit: [0, 0, 5, 5] }), add('x', { kind: 'text', name: 'x', at: [0, 0] }),
    { do: 'set', layer: 'a', set: { name: 'x' } }, { do: 'set', layer: 'a', set: { locked: true } }, { do: 'set', layer: 'a', set: { 'text.size': 1 } }, { do: 'set', layer: 'a', set: { 'text.t': null } }, { do: 'set', layer: 'a', set: {} }, { do: 'set', layer: 'a' },
    { do: 'set', layer: 'tone', set: { 'adjust.type': 'invert' } }, { do: 'set', layer: 'tone', set: { 'area.feather': 3 } }, { do: 'move', layer: 'tone', to: [1, 1] },
    { do: 'order', layer: 'a', after: 'a' }, { do: 'order', layer: 'a' }, { do: 'hide', layer: 'a' }, { do: 'fly', layer: 'a' }, { layer: 'a' }, { do: 'move', to: [1, 1] },
  ]) await env.refuses(action, 'invalid');
  for (const action of [{ do: 'move', layer: 'zz', to: [1, 1] }, { do: 'order', layer: 'a', after: 'zz' }, words('b', { after: 'zz' })]) await env.refuses(action, 'missing_document');
  assert.equal((await env.post('write', { session: 's1', writes: [] })).error.code, 'invalid');
  assert.equal((await env.buffer.snapshot(env.id)).version, version);
  // 锁只管助手：人照样改。
  await env.buffer.write(env.id, [{ op: 'update', path: 'layers/a', patch: { locked: true } }], { actor: 'agent', session: 's1', waitForLanding: false });
  assert.equal((await env.act({ do: 'move', layer: 'a', to: [3, 3] })).status, 200);
});

test('版本列表的那一句', async (t) => {
  const env = await world(t);
  await env.act(words('a'));
  await env.act({ do: 'move', layer: 'a', to: [3, 3] });
  await env.act({ do: 'undo' });
  assert.deepEqual(groupVersions(await readHistory(env.state, env.id, env.format)).slice(0, 2).map(({ say }) => say), ['撤了：挪了「周末」', '加了「周末」']);
});

const [from, to] = (process.env.IMAGE_STEPS_SEEDS ?? '1-25').split('-').map(Number);
const total = {};
for (let seed = from; seed <= to; seed += 1) {
  test(`随机撤销（图片）：种子 ${seed}`, async (t) => {
    const env = await imageEnv(t, { '图.png': png(60, 40, seed) }, { desk: plainDesk() });
    await env.open();
    const first = env.buffer;
    t.after(() => env.buffer !== first && env.buffer.close().catch(() => {}));
    const pictures = await Promise.all([png(6, 4, 1), png(3, 9, 2)].map((bytes) => env.matter.put(env.id, bytes)));
    const more = { createBuffer, runtimeFor, readHistory, stateAt, outside: (n) => writeFile(env.file, png(50, 30, seed * 1000 + n)) };
    const world = imageWorld(env, more);
    for (const [name, count] of [...Object.entries(await round(seed, world, imageMoves(pictures))), ...Object.entries(world.placed)]) total[name] = (total[name] ?? 0) + count;
  });
}
test('随机撤销（图片）：每一样都碰到了', (t) => everyKind(t, total, ['undo', 'redo', 'partial', 'passed', 'again', 'kinds', 'over', 'aside', 'whole', 'topped', 'tiedByUndo']));
