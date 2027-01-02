// 先看后写：artifact_look 带 writes，照现在这一版加上这几条画，不写。画出来和真写以后一样，写错了说的话和 write 一样，看完什么都没动。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import { activate, buffer, deactivate } from '../plugin/main.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { baseOf } from '../plugin/lib/three-d/acts.mjs';
import { HEIGHT, words } from '../plugin/lib/three-d/draw/caption.mjs';
import { wav } from './fixtures/music/make.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { imageEnv } from './support/image-env.mjs';
import { look as decoded, pngOf } from './support/image-files.mjs';
import { mockCoda, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { bench } from './support/three-d-bench.mjs';
import { skip } from './support/three-d-draw.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** 一棵目录里每份文件的指纹。算出来的图在 `made` 里，那是画图的本分，不算。 */
async function prints(root) {
  const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => relative(root, join(one.parentPath, one.name)));
  const kept = files.filter((name) => !name.split('/').includes('made')).sort();
  return Promise.all(kept.map(async (name) => `${name} ${sha(await readFile(join(root, name)))}`));
}
/** 平台把流的入参拼进网址，到这里都是字符串。 */
const seen = (mock, input) => mock.openStream(ARTIFACT_KIND, 'look', Object.fromEntries(new URLSearchParams(input)), 's1').then(async (response) => Buffer.from(await response.arrayBuffer()));
const failure = (run, what) => run().then((answer) => assert.fail(`${what}：该不收 ${JSON.stringify(answer)}`), ({ code, message }) => ({ code, message }));

async function modelEnv(t, files) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(checkout, name), bytes);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(checkout) } });
  await activate(mock.coda, { livePort: 0 });
  t.after(deactivate);
  const real = await realpath(checkout);
  return {
    mock, state, checkout,
    id: (file) => fileIdOf(real, file),
    call: (operation, input) => mock.invoke(ARTIFACT_KIND, operation, input, 's1'),
    look: (input) => seen(mock, input),
    ask: async (method, route, body) => (await request(mock.services.get('files'), method, route, body)).json(),
  };
}
/** 每件的编号和 hash，按名字。 */
const partsIn = async (e, file) => new Map((await e.call('read', { file })).parts.map(({ at, hash }) => [/›? ?([^›「」]+)」$/.exec(at)[1].trim(), { path: /#(parts\/\d+)/.exec(at)[1], hash }]));
/** 去掉底下那条字的像素。 */
async function pictured(bytes) {
  const { w, h, data } = await decoded(bytes);
  return sha(data.subarray(0, w * (h - HEIGHT) * 4));
}

test('三维：带 writes 看，和真写以后看的逐像素一样；看完文件、版本、撤销账、hash 都没动', { skip }, async (t) => {
  const file = '桌.glb', e = await modelEnv(t, { [file]: bench() }), id = e.id(file), parts = await partsIn(e, file);
  const { path: left, hash } = parts.get('left'), cup = parts.get('cup');
  // 先有人的一步，撤销账里有东西。
  const before = new Map((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  assert.equal((await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: 'w1', stack: 'st', src: baseOf(before), do: 'put', set: { [cup.path]: { 'move.0': 0.1 } } })).error, undefined);
  const writes = [{ op: 'update', path: left, patch: { move: [0.3, 0.2, 0], scale: 1.4, paint: { 0: { color: '#2255cc' } } }, ifMatch: hash }, { op: 'update', path: parts.get('right').path, patch: { rotate: [0, 0, 20] }, ifMatch: parts.get('right').hash }];
  await e.call('read', { file });
  await buffer.flush(id);
  const plain = await e.look({ file }), state = async () => ({
    disk: await prints(e.checkout), state: await prints(e.state), versions: (await e.call('versions', { file })).current,
    steps: await e.ask('GET', `/files/${id}/steps?stack=st`), hashes: (await buffer.snapshot(id)).documents.map(({ path, sha256 }) => [path, sha256]),
  });
  const was = await state(), draft = await e.look({ file, writes: JSON.stringify(writes) });
  const near = await e.look({ file, writes: JSON.stringify(writes), only: 'left', area: '左面' });
  await buffer.flush(id);
  assert.deepEqual(await state(), was);
  assert.notEqual(await pictured(draft), await pictured(plain));
  assert.ok((await e.look({ file })).equals(plain), '没带的照旧');

  const wrote = await e.call('write', { file, writes });
  assert.equal(wrote.written, true, JSON.stringify(wrote));
  const after = await e.look({ file });
  assert.equal(await pictured(draft), await pictured(after));
  assert.equal(await pictured(near), await pictured(await e.look({ file, only: 'left', area: '左面' })));
  assert.ok(!draft.equals(after), '没写的那张底下多一句，真写了的没有');
});

test('图底那条字先写明是预览、有几处还没写进文件', () => {
  const view = { yaw: 0, pitch: 0 };
  assert.match(words({ view, unwritten: 3, marked: '杯子' }), /^预览：有 3 处改动还没写进文件　看：/);
  assert.ok(!words({ view }).includes('还没写'));
});

test('三维：写错了说的和 write 一样；放不回文件的也先说', { skip }, async (t) => {
  const b = builder(), bowl = b.node({ name: 'bowl', translation: [0, 1, 0], mesh: b.mesh([b.shape([0.5, 0.2, 0.3], 8)]) });
  b.roots(b.node({ name: 'table', scale: [2, 1, 1], mesh: b.mesh([b.shape([1, 0.1, 1], 8)]) }, [bowl]));
  const file = 'a.glb', e = await modelEnv(t, { [file]: b.bytes() }), { path, hash } = (await partsIn(e, file)).get('bowl');
  const update = (patch, more) => ({ op: 'update', path, patch, ifMatch: hash, ...more });
  for (const [what, writes] of Object.entries({
    没这件: [update({ scale: 2 }, { path: 'parts/99' })], 写不了的地方: [update({ scale: 2 }, { path: 'board/meta' })], 删: [{ op: 'delete', path, ifMatch: hash }],
    整份换: [{ op: 'set', path, data: {}, ifMatch: hash }], 认的那半: [update({ name: '改名' })], 太大: [update({ scale: 500 })], 颜色: [update({ paint: { 0: { color: 'red' } } })],
    放不回: [update({ rotate: [0, 0, 30] })],
  })) {
    const [looked, wrote] = [await failure(() => e.look({ file, writes: JSON.stringify(writes) }), `看：${what}`), await failure(() => e.call('write', { file, writes }), `写：${what}`)];
    assert.deepEqual(looked, wrote, what);
  }
  for (const writes of ['不是 JSON', '{}', '[]', '[1]', '"[]"', JSON.stringify([{ op: 'update' }])]) await assert.rejects(e.look({ file, writes }), { code: 'invalid', message: /writes 写一行 JSON/ }, writes);
  await assert.rejects(e.look({ file, writes: JSON.stringify([update({ scale: 2, name: '长'.repeat(20_000) })]) }), { code: 'invalid', message: /太长/ });
  assert.equal((await e.call('versions', { file })).current, 1);
});

/** 同一批交给看和写：都收，或者拒得一样。写对不上时不抛，回 written: false；看只有一句话可回，点出是哪几处。 */
async function both({ look, write }, writes, what) {
  const looked = await look(JSON.stringify(writes)).then(() => null, ({ code, message }) => ({ code, message }));
  const wrote = await write(writes);
  assert.equal(looked === null, wrote.written, `${what}：看${looked ? `不收（${looked.message}）` : '收了'}，写 ${JSON.stringify(wrote)}`);
  if (looked === null) return null;
  assert.equal(looked.code, 'conflict', what);
  const said = wrote.message.split('。')[0];
  assert.ok(looked.message.startsWith(said), `${what}：看说「${looked.message}」，写说「${wrote.message}」`);
  for (const { path } of wrote.conflicts) assert.ok(looked.message.includes(path), `${what}：${path}`);
  return wrote.conflicts.map(({ path }) => path);
}

test('能看的就要能写：人刚改过、没带 hash、同一件两条都带老的 hash，看和写收得一样、拒得一样', { skip }, async (t) => {
  const file = '桌.glb', e = await modelEnv(t, { [file]: bench() }), id = e.id(file);
  const at = { look: (writes) => e.look({ file, writes }), write: (writes) => e.call('write', { file, writes }) };
  const old = await partsIn(e, file), { path } = old.get('left'), update = (patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch ? { ifMatch } : {}) });
  const { hash } = old.get('left');
  assert.deepEqual(await both(at, [update({ scale: 1.2 }, hash), update({ rotate: [0, 0, 5] }, hash)], '同一件两条'), [path]);
  assert.deepEqual(await both(at, [update({ scale: 1.2 })], '没带 hash'), [path]);
  const before = new Map((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  assert.equal((await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: 'w1', stack: 'st', src: baseOf(before), do: 'put', set: { [path]: { 'move.0': 0.1 } } })).error, undefined);
  const now = await partsIn(e, file);
  assert.deepEqual(await both(at, [update({ scale: 1.2 }, hash)], '人刚改过'), [path]);
  assert.equal(await both(at, [update({ scale: 1.2 }, now.get('left').hash)], '照现在的'), null);
});

const noise = (w, h) => {
  const r = random(3);
  return pngOf({ w, h, bits: 8, type: 6, samples: Array.from({ length: w * h * 4 }, () => r.int(256)) }, random(1));
};
const set = (path, data) => ({ op: 'set', path, data });
const TITLE = { kind: 'text', name: '标题', at: [4, 24], text: { t: '好', size: 20, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } };

test('图片：调一层色、加一行字、裁一刀，先看的和真写以后的逐像素一样；看完什么都没动', async (t) => {
  const e = await imageEnv(t, { 'a.png': noise(60, 40) });
  await e.open();
  const first = await e.call('write', { writes: [set('layers/title', TITLE)] });
  assert.equal(first.written, true);
  await e.call('read');
  await e.buffer.flush(e.id);
  const writes = [
    set('layers/tone', { kind: 'adjust', name: '反相', adjust: { type: 'invert' }, area: { type: 'polygon', points: [[10, 5], [40, 5], [40, 30]] } }),
    { op: 'update', path: 'layers/title', patch: { at: [20, 20] }, ifMatch: first.hashes['layers/title'] },
    set('frame', { box: { at: [5, 5], size: [40, 30], tilt: 0 } }),
  ];
  const state = async () => ({ disk: await prints(e.checkout), state: await prints(e.state), versions: (await e.call('versions')).current, docs: [...await e.documents()] });
  const pixels = async (input) => {
    const { w, h, data } = await decoded(await seen(e.mock, { file: e.path, ...input }));
    return `${w}×${h} ${sha(data)}`;
  };
  const plain = await pixels({}), was = await state(), draft = await pixels({ writes: JSON.stringify(writes) });
  await e.buffer.flush(e.id);
  assert.deepEqual(await state(), was);
  assert.notEqual(draft, plain);
  const wrote = await e.call('write', { writes });
  assert.equal(wrote.written, true, JSON.stringify(wrote));
  assert.equal(draft, await pixels({}));
});

test('图片：要改的那一层已经删了，看和写一样不收；删了又照「还没有」新放的，一样收', async (t) => {
  const e = await imageEnv(t, { 'a.png': noise(60, 40) });
  await e.open();
  const first = await e.call('write', { writes: [set('layers/title', TITLE)] }), ifMatch = first.hashes['layers/title'];
  await e.call('read');
  assert.equal((await e.call('write', { writes: [{ op: 'delete', path: 'layers/title', ifMatch }] })).written, true);
  const at = { look: (writes) => seen(e.mock, { file: e.path, writes }), write: (writes) => e.call('write', { writes }) };
  assert.deepEqual(await both(at, [{ op: 'update', path: 'layers/title', patch: { at: [20, 20] }, ifMatch }], '那一层不在了'), ['layers/title']);
  // 一批里后一条照前一条写完的样子比：先放上、再带着「还没有」改它，两边都不收。
  assert.deepEqual(await both(at, [set('layers/title', TITLE), { op: 'update', path: 'layers/title', patch: { at: [20, 20] } }], '先放再改'), ['layers/title']);
  assert.equal(await both(at, [set('layers/title', TITLE)], '新放'), null);
});

test('图片：写错了说的和 write 一样；放图、抠图先写了才看得到；锁着的层一样不让动', async (t) => {
  const e = await imageEnv(t, { 'a.png': noise(60, 40), '标.png': noise(20, 10) });
  await e.open();
  const first = await e.call('write', { writes: [set('layers/title', { ...TITLE, locked: true }), set('layers/logo', { kind: 'picture', name: '标', src: '标.png', at: [5, 5], size: [20, 10] })] });
  await e.call('read');
  const title = { op: 'update', path: 'layers/title', ifMatch: first.hashes['layers/title'] }, look = (writes) => seen(e.mock, { file: e.path, writes: JSON.stringify(writes) });
  for (const [what, writes] of Object.entries({
    画布: [set('canvas', {})], 种类: [set('layers/x', { kind: '没这种', name: 'x' })], 颜色: [set('layers/x', { ...TITLE, text: { ...TITLE.text, color: 'red' } })],
    圈: [set('layers/x', { kind: 'adjust', name: 'x', adjust: { type: 'invert' }, area: { type: 'polygon', points: [[1, 1]] } })],
    锁着: [{ ...title, patch: { at: [1, 1] } }], 锁着删: [{ op: 'delete', path: 'layers/title', ifMatch: title.ifMatch }], 解锁又改: [{ ...title, patch: { locked: null, at: [1, 1] } }],
  })) {
    const [looked, wrote] = [await failure(() => look(writes), `看：${what}`), await failure(() => e.call('write', { writes }), `写：${what}`)];
    assert.deepEqual(looked, wrote, what);
  }
  const adjust = { kind: 'adjust', name: 'x', adjust: { type: 'invert' } };
  for (const writes of [
    [set('layers/x', { kind: 'picture', name: 'x', src: '标.png', at: [0, 0], size: [20, 10] })],
    [set('layers/x', { ...adjust, area: { pick: [10, 10] } })], [set('layers/x', { ...adjust, area: { src: '标.png' } })],
  ]) await assert.rejects(look(writes), { code: 'invalid', message: /layers\/x：.*先写了才看得到/ });
  // 只解锁、挪一挪放着的图，都看得了。
  assert.ok((await look([{ ...title, patch: { locked: null } }])).length > 0);
  assert.ok((await look([{ op: 'update', path: 'layers/logo', patch: { at: [30, 20] }, ifMatch: first.hashes['layers/logo'] }])).length > 0);
});

test('只能看的图，带 writes 也说同一句', async (t) => {
  const moving = pngOf({ w: 20, h: 10, bits: 8, type: 6, samples: new Array(800).fill(9), extra: [['acTL', Buffer.alloc(8)]] }, random(1));
  const e = await imageEnv(t, { '动.png': moving }), writes = [set('layers/title', TITLE)];
  await e.open();
  const looked = await failure(() => seen(e.mock, { file: e.path, writes: JSON.stringify(writes) }), '看');
  assert.deepEqual(looked, await failure(() => e.call('write', { writes }), '写'));
  assert.equal(looked.code, 'read_only');
});

test('向来不改的（单条录音），带 writes 说的和 write 一样，不说「先写了再看」', async (t) => {
  const file = '歌.wav', e = await modelEnv(t, { [file]: wav({ frames: 4410 }) });
  const writes = [{ op: 'update', path: 'tracks/a', patch: { mute: true }, ifMatch: 'a'.repeat(64) }];
  await e.call('read', { file });
  const looked = await failure(() => e.look({ file, writes: JSON.stringify(writes) }), '看');
  assert.deepEqual(looked, await failure(() => e.call('write', { file, writes }), '写'));
  assert.equal(looked.code, 'read_only');
});

test('白板带了 writes 就说不收', async (t) => {
  const e = await modelEnv(t, { 'a.board.json': await readFile(SAMPLE) });
  const writes = JSON.stringify([{ op: 'update', path: 'elements/e3', patch: { text: '改' } }]);
  await assert.rejects(seen(e.mock, { file: 'a.board.json', only: 'e12', writes }), { code: 'invalid', message: /白板.*writes/ });
  assert.ok((await seen(e.mock, { file: 'a.board.json', only: 'e12' })).length > 0);
});
