// 圈的蒙版从交上来到记进文件的整条路：经真的路由、缓冲层、适配器走。怎么画不在这里。
import assert from 'node:assert/strict';
import { readdir, readFile, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { fileDir, sha256 } from '../plugin/lib/files.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { EACH, MEGABYTES } from '../plugin/lib/image/doc.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { imageEnv } from './support/image-env.mjs';
import { chunk, look, pngOf } from './support/image-files.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const ID_MATRIX = [1, 0, 0, 1, 0, 0], NOWHERE = 'f'.repeat(64);
const TEXT = { t: '周末', size: 20, weight: 500, color: '#ffffff', align: 'left', line: 1.3 };
const picture = (w, h, seed, { bits = 8, type = 6, count = 4, extra } = {}) => pngOf({ w, h, bits, type, extra, samples: (({ int }) => Array.from({ length: w * h * count }, () => int(2 ** bits)))(random(seed)) }, random(seed));
const mask = (w, h, seed = 1, more) => picture(w, h, seed, { type: 0, count: 1, ...more });
const START = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
/** 只管头和压着的那一段写了什么，不管对不对。 */
function raw(w, h, body, { interlace = 0 } = {}) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 0, 0, 0, interlace], 8);
  return Buffer.concat([START, chunk('IHDR', head), chunk('IDAT', deflateSync(body)), chunk('IEND', [])]);
}
const flat = (w, h, filter = 0) => { const all = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) all[y * (w + 1)] = filter; return all; };

/** `check`：换一份 mask.mjs 的来核，测「改坏了会红」用。 */
async function world(t, { check, first = picture(60, 40, 1) } = {}) {
  const desk = {
    async out({ documents, to }) {
      const bytes = picture(8, 6, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
      await writeFile(to, bytes);
      return { hash: sha256(bytes), pixels: sha256(bytes) };
    },
    text: async () => ({ w: 40, h: 26, at: [0, 0], missing: [], size: { at: [0, 0], w: 40, h: 26 } }), // 量字：多大都行，这里不看
    busy: () => false, close: async () => {},
  };
  const env = await imageEnv(t, { '图.png': first }, { desk, ...(check && { adapt: (format) => ({ ...format, pieceChecks: { mask: check } }) }) });
  await env.open();
  const src = (await env.documents()).get('canvas').src;
  let serial = 0;
  const store = async () => (await readdir(join(fileDir(env.state, env.id), 'matter')).catch(() => [])).filter((name) => name !== src).sort();
  const act = async (action, more) => {
    const answer = await env.ask('POST', `/files/${env.id}/act`, { session: 's1', origin: 'p-1', stack: 's-1', src, writeId: `w-${serial += 1}`, ...action, ...more });
    return { status: answer.status, ...await answer.json() };
  };
  const upload = async (bytes, { as = 'mask', cuts = [] } = {}) => {
    const name = `upload-${serial += 1}`, ends = [...cuts, bytes.length];
    let at = 0, answer;
    for (const end of ends) {
      const url = `http://service/files/${env.id}/matter?upload=${name}&at=${at}${end === bytes.length ? '&done=1' : ''}${as ? `&as=${as}` : ''}`;
      answer = await (await env.handler(new Request(url, { method: 'POST', body: bytes.subarray(at, end) }), { caller: { local: true }, signal: new AbortController().signal })).json();
      at = end;
    }
    return answer;
  };
  return Object.assign(env, {
    src, store, act, upload,
    layer: async (id) => (await env.documents()).get(`layers/${id}`),
    /** 助手经工具写：先读一遍，改动单带上读到的那一版。 */
    async write(writes) {
      const { layers } = await env.call('read');
      return env.call('write', { writes: writes.map((one) => (one.op === 'update' ? { ...one, ifMatch: layers.find(({ id }) => `layers/${id}` === one.path).hash } : one)) });
    },
    add: (layer, area, more) => act({ do: 'add', layer, data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area }, ...more }),
  });
}
const ring = (px, more) => ({ type: 'pixels', px, box: [0, 0, 60, 40], feather: 4, ...more });
const POLYGON = { type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 4 };

const BAD = [
  ['带透明的', picture(6, 4, 3), 'invalid', /8 位灰度/],
  ['16 位的', mask(6, 4, 3, { bits: 16 }), 'invalid', /8 位灰度/],
  ['4 位的', mask(6, 4, 3, { bits: 4 }), 'invalid', /8 位灰度/],
  ['写明一种颜色当透明的', mask(6, 4, 3, { extra: [['tRNS', [0, 0]]] }), 'invalid', /不带透明/],
  ['隔行的', raw(6, 4, flat(6, 4), { interlace: 1 }), 'invalid', /不隔行/],
  ['太宽的', raw(4897, 1, flat(4897, 1)), 'invalid', /一边最多 4896/],
  ['太高的', raw(1, 4897, flat(1, 4897)), 'invalid', /一边最多 4896/],
  ['不是图的', Buffer.from('蒙版'), 'invalid', /要是一张 PNG/],
  ['画面少几行的', raw(6, 4, flat(6, 3)), 'bad_file', /./],
  ['画面多一截的', raw(6, 4, flat(6, 5)), 'bad_file', /./],
  ['行首那个字节乱的', raw(6, 4, flat(6, 4, 7)), 'bad_file', /./],
  ['压着的那段是坏的', Buffer.concat([raw(6, 4, flat(6, 4)).subarray(0, 33), chunk('IDAT', Buffer.from('不是压过的')), chunk('IEND', [])]), 'bad_file', /./],
  ['文件断在半截的', mask(20, 20, 3).subarray(0, 120), 'bad_file', /./],
];
/** 坏的一张张交，每张都拒、什么都不留。 */
async function turnsAway(env) {
  for (const [name, bytes, code, say] of BAD) {
    const { error, key } = await env.upload(bytes, { cuts: [Math.min(9, bytes.length - 1)] });
    assert.deepEqual([key, error?.code], [undefined, code], name);
    assert.match(error.message, say, name);
    assert.deepEqual(await env.store(), [], `${name}：留下了文件`);
  }
}

test('蒙版带着 as=mask 交，当场核：对的给编号，不对的说哪里不对，一个文件都不留', async (t) => {
  const env = await world(t);
  await turnsAway(env);
  assert.deepEqual([(await env.upload(mask(6, 4), { as: 'mast' })).error?.code, await env.store()], ['invalid', []]);
  const good = mask(30, 20, 5), wide = raw(4896, 2, flat(4896, 2));
  for (const [bytes, cuts] of [[good, [50, 300]], [wide, []], [mask(1, 1), []]]) assert.deepEqual(await env.upload(bytes, { cuts }), { key: sha256(bytes), size: bytes.length });
  assert.equal((await env.store()).length, 3);
});

test('核蒙版的几句各改坏一次，上面那条都会红', async (t) => {
  for (const [name, from, to] of [
    ['不看是不是灰度', 'head[9] !== 0 || ', ''], ['不看几位', 'head[8] !== 8 || ', ''], ['不看隔不隔行', 'head[12] !== 0 || ', ''],
    ['不看写没写透明', " || parts.some(({ kind }) => kind === 'tRNS')", ''], ['不看太大', 'w > LIMITS.cells || h > LIMITS.cells', 'false'],
    ['不看行首', 'some[i] >= FILTERS', 'false'], ['少几行也收', 'if (at < whole) throw cut();', ''], ['多一截也收', 'if (at > whole) throw cut();', ''],
  ]) {
    const { maskOf } = await another('mask.mjs', [[from, to]]);
    await t.test(name, async (inner) => { await reddens(turnsAway(await world(inner, { check: maskOf })), name); });
  }
});

test('人圈的：多大由模块量，报的不认；没交上来的、核不过的不写；换一张跟着换，只拨羽化不用再交', async (t) => {
  const env = await world(t);
  const [{ key: one }, { key: two }] = [await env.upload(mask(30, 20, 5)), await env.upload(mask(60, 40, 6))];
  assert.equal((await env.add('spot', ring(one, { of: [60, 40] }))).status, 200);
  const first = (await env.layer('spot')).area;
  assert.deepEqual(first, { ...ring(one), of: [30, 20], about: [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }] });

  // 没带 as 交上来的坏蒙版有编号，用的时候照样核。
  const { key: bad } = await env.upload(picture(30, 20, 7), { as: null });
  for (const [px, code] of [[NOWHERE, 'missing_pieces'], ['../canvas', 'missing_pieces'], [bad, 'invalid']]) {
    const said = [await env.add('other', ring(px)), await env.act({ do: 'set', layer: 'spot', set: { area: ring(px) } })];
    assert.deepEqual(said.map(({ error }) => error?.code), [code, code], px);
  }
  assert.equal((await env.add('other', ring(one, { box: [0, 0, 61, 40] }))).error?.code, 'invalid');
  assert.deepEqual([await env.layer('other'), (await env.layer('spot')).area], [undefined, first]);

  assert.equal((await env.act({ do: 'set', layer: 'spot', set: { area: ring(two) } })).status, 200);
  assert.deepEqual([(await env.layer('spot')).area.px, (await env.layer('spot')).area.of], [two, [60, 40]]);
  assert.equal((await env.act({ do: 'set', layer: 'spot', set: { 'area.feather': 9, 'area.invert': true } })).status, 200);
  assert.deepEqual((await env.layer('spot')).area, { ...first, px: two, of: [60, 40], feather: 9, invert: true });
});

test('撤销、重做、恢复旧版本：圈连着那一刻一个字不差地回来，空闲时清文件不清还在记录里的蒙版', async (t) => {
  const env = await world(t);
  const [{ key: one }, { key: two }, { key: spare }] = [await env.upload(mask(30, 20, 5)), await env.upload(mask(60, 40, 6)), await env.upload(mask(12, 8, 7))];
  await env.act({ do: 'add', layer: 'title', data: { kind: 'text', name: '周末', at: [5, 5], text: TEXT } });
  await env.write([{ op: 'set', path: 'layers/spot', data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, place: { in: null, ord: '9' }, area: ring(one, { about: [{ layer: 'title' }] }) } }]); // 圈着字的只有助手圈得出
  const seen = [await env.layer('spot')], { version: head } = await env.buffer.snapshot(env.id);
  await env.act({ do: 'move', layer: 'title', to: [9, 12] });
  for (const set of [{ 'area.invert': true }, { area: ring(two) }, { area: POLYGON }, { area: null }]) {
    assert.equal((await env.act({ do: 'set', layer: 'spot', set })).status, 200);
    seen.push(await env.layer('spot'));
  }
  assert.deepEqual([seen[0].area.about[0].was, seen[2].area.about[0].was, seen[4].area], [[1, 0, 0, 1, 5, 5], [1, 0, 0, 1, 9, 12], undefined]);
  for (const want of seen.slice(0, -1).toReversed()) {
    assert.deepEqual((await env.act({ do: 'undo' })).undone.skipped, []);
    assert.deepEqual(await env.layer('spot'), want);
  }
  for (const want of seen.slice(1)) {
    await env.act({ do: 'redo' });
    assert.deepEqual(await env.layer('spot'), want);
  }
  await env.act({ do: 'move', layer: 'title', to: [30, 1] });
  await env.buffer.restore(env.id, { version: head, actor: 'person', session: 's1', stack: 's-1' });
  assert.deepEqual(await env.layer('spot'), seen[0], '恢复旧版本不许照现在重记');
  await env.buffer.flush?.(env.id);
  const later = matterFor(env.state, { now: () => Date.now() + 10 * 86_400_000 });
  await later.clean(env.id, () => true);
  const left = await env.store();
  assert.deepEqual([one, two, spare].map((key) => left.includes(key)), [true, true, false]);
});

test('照片只露一块：人圈的、助手圈的都收，`area: null` 回到整张；字不收', async (t) => {
  const env = await world(t);
  const { key } = await env.upload(mask(30, 20, 5));
  assert.equal((await env.act({ do: 'set', layer: 'photo', set: { area: ring(key) } })).status, 200);
  const now = await env.layer('photo');
  assert.deepEqual([now.area.of, now.area.about], [[30, 20], [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }]]);
  assert.equal((await env.act({ do: 'set', layer: 'photo', set: { area: null } })).status, 200);
  assert.equal((await env.layer('photo')).area, undefined);
  await env.write([{ op: 'update', path: 'layers/photo', patch: { area: { ...POLYGON, invert: true } } }]);
  assert.deepEqual((await env.layer('photo')).area, { ...POLYGON, invert: true, about: now.area.about });

  await env.act({ do: 'add', layer: 'title', data: { kind: 'text', name: '周末', at: [5, 5], text: TEXT } });
  const before = await env.layer('title');
  assert.match((await env.act({ do: 'set', layer: 'title', set: { area: ring(key) } })).error.message, /：字还不能只露一块/);
  await assert.rejects(env.write([{ op: 'update', path: 'layers/title', patch: { area: POLYGON } }]), { code: 'invalid', message: /：字还不能只露一块/ });
  assert.deepEqual(await env.layer('title'), before);
});

test('助手写的：整份、改动单都由模块量大小、记那一刻；写来的 was、saw、of 不认；换一种不留旧的几项', async (t) => {
  const env = await world(t);
  const [{ key: one }, { key: two }] = [await env.upload(mask(30, 20, 5)), await env.upload(mask(60, 40, 6))];
  const now = [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }], lie = [{ layer: 'photo', was: [1, 0, 0, 1, 7, 7], saw: { px: NOWHERE } }];
  const data = { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, place: { in: null, ord: '9' } };
  await env.write([{ op: 'set', path: 'layers/spot', data: { ...data, area: ring(one, { of: [3, 2], about: lie }) } }]);
  assert.deepEqual((await env.layer('spot')).area, { ...ring(one), of: [30, 20], about: now });
  const patch = async (area) => { await env.write([{ op: 'update', path: 'layers/spot', patch: { area } }]); return (await env.layer('spot')).area; };
  assert.deepEqual(await patch({ feather: 7, of: [1, 1] }), { ...ring(one), feather: 7, of: [30, 20], about: now });
  assert.deepEqual(await patch({ px: two }), { ...ring(two), feather: 7, of: [60, 40], about: now });
  assert.deepEqual(await patch(POLYGON), { ...POLYGON, about: now }, '从像素换成一圈点');
  assert.deepEqual(await patch(ring(one)), { ...ring(one), of: [30, 20], about: now }, '再换回来');
  const before = await env.layer('spot');
  for (const [area, code] of [[{ px: NOWHERE }, 'missing_pieces'], [{ box: [0, 0, 61, 40] }, 'invalid']]) await assert.rejects(patch(area), { code });
  assert.deepEqual(await env.layer('spot'), before);
});

test('助手换形状都照现在这一刻重记：整份带着读来的 about 写，和改动单只给点，落出来的一模一样；形状没换的一个字不动', async (t) => {
  const env = await world(t), { key } = await env.upload(picture(20, 10, 8), { as: null });
  await env.act({ do: 'add', layer: 'logo', data: { kind: 'picture', name: '标志', px: key, at: [5, 5], size: [20, 10] } });
  const ringed = { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area: { ...POLYGON, about: [{ layer: 'logo' }] } }, points = [[2, 2], [30, 2], [30, 20]];
  for (const id of ['one', 'two', 'still']) await env.write([{ op: 'set', path: `layers/${id}`, data: ringed }]);
  const born = (await env.layer('one')).area.about;
  await env.act({ do: 'move', layer: 'logo', to: [17, 9] });
  const hashed = async (id) => { const { layers } = await env.call('read'); return layers.find((one) => one.id === id).hash; };
  const whole = async (id, more) => { const { area, ...rest } = await env.layer(id); await env.call('write', { writes: [{ op: 'set', path: `layers/${id}`, ifMatch: await hashed(id), data: { ...rest, area: { ...area, ...more } } }] }); };
  assert.deepEqual((await env.layer('one')).area.about, born);
  await whole('one', { points }); // 读来的 about 原样带着
  await env.write([{ op: 'update', path: 'layers/two', patch: { area: { points } } }]);
  const [one, two] = await Promise.all(['one', 'two'].map(async (id) => (await env.layer(id)).area));
  assert.deepEqual(one, { ...POLYGON, points, about: [{ ...born[0], was: [1, 0, 0, 1, 17, 9] }] });
  assert.deepEqual(two, one);
  await whole('still', { feather: 9 });
  assert.deepEqual((await env.layer('still')).area, { ...POLYGON, feather: 9, about: born });
  await whole('still', { about: [{ layer: 'photo' }] }); // 写了圈着谁的照写的
  assert.deepEqual((await env.layer('still')).area.about, [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }]);
});

/** 两个圈着一张小图的圈，小图随后挪过。 */
async function following(t) {
  const env = await world(t), { key } = await env.upload(picture(20, 10, 8), { as: null });
  await env.act({ do: 'add', layer: 'logo', data: { kind: 'picture', name: '标志', px: key, at: [5, 5], size: [20, 10] } });
  const ringed = { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area: { ...POLYGON, about: [{ layer: 'logo' }] } };
  for (const id of ['moved', 'same']) await env.write([{ op: 'set', path: `layers/${id}`, data: ringed }]);
  const born = (await env.layer('moved')).area.about;
  await env.act({ do: 'move', layer: 'logo', to: [17, 9] });
  return { env, born, now: [{ ...born[0], was: [1, 0, 0, 1, 17, 9] }], points: [[2, 2], [30, 2], [30, 20]], area: async (id) => (await env.layer(id)).area };
}

test('助手整份写一圈、没写圈着谁：就是圈在原图上，形状换没换都一样', async (t) => {
  const { env, born, points, area } = await following(t), photo = [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }];
  assert.equal(born[0].layer, 'logo');
  for (const [id, more] of [['moved', { points }], ['same', { feather: 9 }]]) {
    const { layers } = await env.call('read'), { area: was, ...rest } = await env.layer(id), { about: _, ...ring } = was;
    await env.call('write', { writes: [{ op: 'set', path: `layers/${id}`, ifMatch: layers.find((one) => one.id === id).hash, data: { ...rest, area: { ...ring, ...more } } }] });
    assert.deepEqual(await area(id), { ...POLYGON, ...more, about: photo }, id);
  }
});

test('助手整份写一张带圈的小图、没写圈着谁：圈在原图上，原来圈着自己的也一样', async (t) => {
  const env = await world(t), { key } = await env.upload(picture(20, 10, 8), { as: null }), photo = [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }];
  const logo = (area) => ({ kind: 'picture', name: '标志', px: key, at: [5, 5], size: [20, 10], area });
  await env.write([{ op: 'set', path: 'layers/new', data: logo(POLYGON) }]);
  assert.deepEqual((await env.layer('new')).area.about, photo);
  for (const [id, more] of [['same', {}], ['moved', { points: [[2, 2], [30, 2], [30, 20]] }]]) {
    await env.write([{ op: 'set', path: `layers/${id}`, data: logo({ ...POLYGON, about: [{ layer: id }] }) }]);
    assert.equal((await env.layer(id)).area.about[0].layer, id);
    const { layers } = await env.call('read');
    await env.call('write', { writes: [{ op: 'set', path: `layers/${id}`, ifMatch: layers.find((one) => one.id === id).hash, data: logo({ ...POLYGON, ...more }) }] });
    assert.deepEqual((await env.layer(id)).area, { ...POLYGON, ...more, about: photo }, id);
  }
});

test('助手的改动单没写圈着谁：照原来那几层；形状换了照现在重记，没换的一个字不动', async (t) => {
  const { env, born, now, points, area } = await following(t);
  await env.write([{ op: 'update', path: 'layers/moved', patch: { area: { points } } }]);
  await env.write([{ op: 'update', path: 'layers/same', patch: { area: { feather: 9 } } }]);
  assert.deepEqual(await area('moved'), { ...POLYGON, points, about: now });
  assert.deepEqual(await area('same'), { ...POLYGON, feather: 9, about: born });
});

test('助手换了一种圈：改动单只去掉原来那一种自己的几项，羽化、反过来留着；整份写、新圈没写羽化的当 0', async (t) => {
  const env = await world(t), { key } = await env.upload(mask(30, 20, 5)), { feather: _, ...points } = POLYGON, { feather: __, ...cells } = ring(key);
  const about = [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }], data = { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, place: { in: null, ord: '9' } };
  const put = async (one) => { await env.write([one]); return (await env.layer(one.path.slice(7))).area; };
  const patch = (area, layer = 'spot') => put({ op: 'update', path: `layers/${layer}`, patch: { area } });
  assert.deepEqual(await put({ op: 'set', path: 'layers/spot', data: { ...data, area: { ...points, invert: true } } }), { ...points, feather: 0, invert: true, about });
  await patch({ feather: 6 });
  assert.deepEqual(await patch(cells), { ...cells, of: [30, 20], feather: 6, invert: true, about }, '点的换成像素的');
  assert.deepEqual(await patch(points), { ...points, feather: 6, invert: true, about }, '像素的换回点的');
  assert.deepEqual(await patch({ ...cells, feather: 3, invert: null }), { ...cells, of: [30, 20], feather: 3, about }, '写了的照写的');
  assert.deepEqual(await put({ op: 'set', path: 'layers/spot', ifMatch: (await env.call('read')).layers.find(({ id }) => id === 'spot').hash, data: { ...data, area: points } }), { ...points, feather: 0, about }, '整份写：没写的不从原来那份补');
  assert.deepEqual(await patch(cells, 'photo'), { ...cells, of: [30, 20], feather: 0, about }, '改动单里新圈的');
});

test('助手一批里先删一层、再用同一个编号加回来：是新圈的，一样的蒙版照旧量得出多大，原来跟着谁不接着', async (t) => {
  const env = await world(t), { key } = await env.upload(mask(30, 20, 5)), data = { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, place: { in: null, ord: '9' } };
  await env.act({ do: 'add', layer: 'title', data: { kind: 'text', name: '周末', at: [5, 5], text: TEXT } });
  await env.write([{ op: 'set', path: 'layers/spot', data: { ...data, area: ring(key, { about: [{ layer: 'title' }] }) } }]);
  const { hash } = (await env.call('read')).layers.find(({ id }) => id === 'spot');
  await env.write([{ op: 'delete', path: 'layers/spot', ifMatch: hash }, { op: 'set', path: 'layers/spot', data: { ...data, area: ring(key) } }]);
  assert.deepEqual((await env.layer('spot')).area, { ...ring(key), of: [30, 20], about: [{ layer: 'photo', was: ID_MATRIX, saw: { px: env.src } }] });
});

test('文件大得不像一张蒙版的，不读进来就说不收', async (t) => {
  const env = await world(t), path = join(env.checkout, '大.png'), { maskOf } = await import('../plugin/lib/image/mask.mjs');
  await writeFile(path, mask(6, 4));
  assert.deepEqual(await maskOf(path), { of: [6, 4] });
  await truncate(path, 32 * 1024 * 1024 + 1);
  await assert.rejects(maskOf(path), { code: 'invalid', message: /文件太大/ });
});

test('这份文件用着的蒙版算进它要的原料；面板换不了蒙版，拨羽化、反过来可以', async () => {
  const format = imageFormatOn({});
  const spot = { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: '9' }, adjust: { type: 'invert' }, area: { ...ring('b'.repeat(64)), of: [30, 20], about: [{ layer: 'photo', was: ID_MATRIX, saw: { px: NOWHERE } }] } };
  assert.deepEqual(format.pieces(spot), ['b'.repeat(64)]);
  const asks = (area) => format.refusesProposal('layers/spot', spot, { ...spot, area });
  for (const more of [{ feather: 20 }, { invert: true }]) assert.equal(asks({ ...spot.area, ...more }), undefined);
  for (const area of [{ ...spot.area, px: NOWHERE }, { ...spot.area, box: [2, 0, 60, 40] }, { ...POLYGON, about: spot.area.about }, undefined]) assert.match(asks(area), /面板换不了圈的蒙版/);
});

test('真的算图进程：蒙版跟着原料一起递过去，写回、看一眼都照它画；蒙版文件没了的不写', async (t) => {
  const env = await world(t), real = await imageEnv(t, { '图.png': picture(60, 40, 1, { type: 2, count: 3 }) }), bytes = await real.disk();
  await real.open();
  const photo = (await real.documents()).get('layers/photo'), px = await real.matter.put(real.id, raw(30, 20, Buffer.concat(Array.from({ length: 20 }, (_, y) => Buffer.from([0, ...Array(30).fill(y < 10 ? 255 : 0)])))));
  const area = { ...ring(px), of: [30, 20], feather: 0, about: [{ layer: 'photo', was: ID_MATRIX, saw: { px: photo.px } }] }, documents = new Map([...await real.documents(), ['layers/photo', { ...photo, area }]]);
  const held = async (key) => (await real.matter.hold(real.id, key))?.path ?? real.file, to = join(env.checkout, '成品.png'), signal = new AbortController().signal;
  await real.desk.out({ documents, source: held, to, signal });
  const { w, h, data } = await look(await readFile(to));
  assert.deepEqual([w, h], [60, 40]);
  for (const y of [0, 10, 18, 21, 39]) assert.equal(data[(y * 60 + 30) * 4 + 3], y < 20 ? 255 : 0, `第 ${y} 行`);
  await assert.rejects(real.desk.out({ documents, source: async (key) => (key === px ? join(env.checkout, '没有') : held(key)), to, signal }), /原料读不了/);
  assert.deepEqual(await real.disk(), bytes);
});

test('贴着线的旧图：再圈一块说放不下；圈过又去掉、空出来的被别人占了，撤回来退不成也说得出为什么，文档一个字不变', async (t) => {
  // 只有头是真的：这么大的图估得出、开得起来，不用真算。
  const hollow = (w, h) => { const all = raw(w, h, Buffer.alloc(9)); all[25] = 6; all.writeUInt32BE(crc32(all.subarray(12, 29)), 29); return all; };
  const env = await world(t, { first: hollow(8000, 6000) }), { key: px } = await env.upload(raw(4000, 3000, flat(4000, 3000)));
  const area = ring(px, { box: [0, 0, 8000, 6000] }), documents = async () => JSON.stringify([...await env.documents()]);
  const room = Math.floor(((MEGABYTES - 230) / 48 - EACH.png[0]) / 4 * 48e6), put = async (id, points) => {
    const [w, h] = [6000, Math.floor(points / 6000)], { key } = await env.upload(hollow(w, h), { as: null });
    return env.act({ do: 'add', layer: id, data: { kind: 'picture', name: id, px: key, fit: [0, 0, w, h] } }, { stack: 's-2', origin: 'p-2' });
  };
  let left = room - 6e6; // 留六百万点的空：一圈占四百万
  for (let i = 0; left > 0; i += 1, left -= 24e6) assert.equal((await put(`p-${i}`, Math.min(24e6, left))).status, 200);
  const set = (value) => env.act({ do: 'set', layer: 'photo', set: { area: value } });
  assert.equal((await set(area)).status, 200);
  assert.equal((await set(null)).status, 200);
  assert.equal((await put('last', 5e6)).status, 200);
  const was = await documents(), refused = await set(area);
  assert.equal(refused.error.code, 'too_large');
  assert.match(refused.error.message, /存不回去/);
  const { undone } = await env.act({ do: 'undo' });
  assert.deepEqual([undone.done, undone.skipped.map(({ layer, item }) => [layer, item])], [false, [['photo', 'area']]]);
  assert.match(undone.skipped[0].why, /存不回去/);
  assert.equal(await documents(), was);
  // 腾出地方以后圈得上。
  assert.equal((await env.act({ do: 'remove', layer: 'last' })).status, 200);
  assert.equal((await set(area)).status, 200);
});
