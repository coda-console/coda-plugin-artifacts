// 大块内容另存的一格（plugin/lib/matter.mjs）：存、取、清，和页面用的两条路由。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileDir, sha256, writeMeta } from '../plugin/lib/files.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { KEEP_MS, MAX_PIECE, madeKey, matterFor } from '../plugin/lib/matter.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { failRename, journal } from './support/faults.mjs';
import { setup, tempDir } from './support/mock-coda.mjs';
import { textFormat } from './support/text-format.mjs';

const ID = 'a'.repeat(24);
const bytes = (n, seed = 1) => Buffer.from(Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251));
const names = async (state, kind) => (await readdir(join(fileDir(state, ID), kind)).catch(() => [])).sort();
const always = () => true;

test('原料：编号是内容的哈希，同样的只有一份；坏了的读不出来，再存一遍就好', async () => {
  const state = await tempDir();
  const matter = matterFor(state);
  const one = bytes(5000);
  const key = await matter.put(ID, one);
  assert.equal(key, sha256(one));
  assert.equal(await matter.put(ID, one), key);
  assert.deepEqual(await names(state, 'matter'), [key]);
  assert.deepEqual(await matter.read(ID, key), one);
  const { path, size } = await matter.find(ID, key);
  assert.equal(size, 5000);
  await writeFile(path, bytes(5000, 9));
  assert.equal(await matter.read(ID, key), null);
  await matter.put(ID, one);
  assert.deepEqual(await matter.read(ID, key), one);
  assert.deepEqual(await matter.missing(ID, [key, 'f'.repeat(64), '../meta.json']), ['f'.repeat(64), '../meta.json']);
});

test('「有」只有一个意思：内容对得上编号；核过的记着，动过才重算', async () => {
  const state = await tempDir();
  const matter = matterFor(state);
  const one = bytes(5000);
  const key = await matter.put(ID, one);
  const { path } = await matter.find(ID, key);
  let reads = 0;
  const real = fs.createReadStream;
  fs.createReadStream = (...args) => { reads += 1; return real(...args); };
  syncBuiltinESMExports();
  try {
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await matter.missing(ID, [key]), []);
    assert.equal(reads, 0, '刚才核过，没动过');
    const { atime, mtime } = await stat(path);
    await writeFile(path, bytes(5000, 9)); // 一样大，日子也改回去
    await utimes(path, atime, mtime);
    assert.deepEqual(await matter.missing(ID, [key]), [key]);
    assert.deepEqual([await matter.read(ID, key), await matter.find(ID, key)], [null, null]);
    await matter.put(ID, one);
    assert.deepEqual(await matter.missing(ID, [key]), []);
  } finally {
    fs.createReadStream = real;
    syncBuiltinESMExports();
  }
});

test('整份留一个文件；算出来的照做法起编号；没存成不留半截', async () => {
  const state = await tempDir();
  const matter = matterFor(state);
  const from = join(await tempDir(), 'x.png');
  await writeFile(from, bytes(9000), { mode: 0o444 });
  await utimes(from, new Date(0), new Date(0));
  const key = await matter.putFile(ID, from);
  assert.ok(Date.now() - (await stat((await matter.find(ID, key)).path)).mtimeMs < 60_000, '日子从留的时候算');
  assert.deepEqual(await matter.read(ID, key), bytes(9000));
  const recipe = { how: 'blur', from: [key], by: 1 };
  assert.equal(await matter.make(ID, recipe, bytes(10)), madeKey(recipe));
  assert.notEqual(madeKey(recipe), madeKey({ ...recipe, by: 2 }));
  assert.deepEqual(await readFile((await matter.find(ID, madeKey(recipe))).path), bytes(10));
  const other = bytes(77, 5);
  const restore = failRename(join(fileDir(state, ID), 'matter', sha256(other)));
  await assert.rejects(matter.put(ID, other), { code: 'EACCES' });
  restore();
  assert.deepEqual(await names(state, 'matter'), [key]);
  await assert.rejects(matter.putFile(ID, `${from}.none`), { code: 'ENOENT' });
  assert.deepEqual(await names(state, 'matter'), [key]);
});

test('只在能写时复制时留：留得成就是原样，留不成回答 null，都不抛', async () => {
  const state = await tempDir();
  const from = join(state, 'x.png');
  await writeFile(from, bytes(9000));
  const key = await matterFor(state).putFile(ID, from, { cheap: true });
  if (process.platform === 'darwin') assert.notEqual(key, null, '这里的盘都是 APFS');
  if (key === null) assert.deepEqual(await names(state, 'matter'), []);
  else assert.equal(key, sha256(bytes(9000)));
});

test('一片一片交：对不上位置的不收、说出现在到哪；换了进程接着交；两片同时来只收一片', async () => {
  const state = await tempDir();
  const whole = bytes(2500);
  const matter = matterFor(state);
  const upload = 'u-1234567';
  assert.deepEqual(await matter.piece(ID, { upload, at: 0 }, whole.subarray(0, 1000)), { at: 1000 });
  assert.deepEqual(await matter.piece(ID, { upload, at: 0 }, whole.subarray(0, 1000)), { at: 1000 }, '重发的不写第二遍');
  const answers = await Promise.all([0, 1].map(() => matter.piece(ID, { upload, at: 1000 }, whole.subarray(1000, 2000))));
  assert.deepEqual(answers, [{ at: 2000 }, { at: 2000 }]);
  assert.deepEqual(await matterFor(state).piece(ID, { upload, at: 2000, done: true }, whole.subarray(2000)), { key: sha256(whole), size: 2500 });
  assert.deepEqual(await names(state, 'matter'), [sha256(whole)]);
  assert.deepEqual(await matter.piece(ID, { upload, at: 2000, done: true }, whole.subarray(2000)), { at: 0 }, '回答丢了再来：从头交');
});

test('空的一块不收：哪条路上内容丢了，当场看得出来', async () => {
  const state = await tempDir();
  const matter = matterFor(state);
  const empty = (error) => error.code === 'invalid' && /交上来的是空的/.test(error.message);
  for (const check of [undefined, async () => assert.fail('空的不该走到核内容那一步')]) {
    assert.throws(() => matter.piece(ID, { upload: 'nothing-here', at: 0, done: true, check }, new Uint8Array()), empty);
  }
  assert.deepEqual(await names(state, 'matter').catch(() => []), []);
});

test('末一片是空的、前面收到过的照收：看的是总数，不是这一片', async () => {
  const state = await tempDir();
  const whole = bytes(5);
  // 字节都到了、还没定下编号时断过一次：页面问到已经到头了，接着交一片空的带 done。
  await matterFor(state).piece(ID, { upload: 'tail-is-empty', at: 0 }, whole);
  assert.deepEqual(await matterFor(state).piece(ID, { upload: 'tail-is-empty', at: 5, done: true }, new Uint8Array()), { key: sha256(whole), size: 5 });
});

test('清：没人开着才清；算出来的全清；原料要满一天、记录里从没提过，坏行里的也算提过', async () => {
  const state = await tempDir();
  const day = Date.now() + KEEP_MS + 1000;
  const matter = matterFor(state);
  const later = matterFor(state, { now: () => day });
  const [used, torn, spare] = await Promise.all([1, 2, 3].map((seed) => matter.put(ID, bytes(100, seed))));
  await matter.make(ID, { how: 'x', from: [], by: 1 }, bytes(5));
  await matter.piece(ID, { upload: 'unfinished', at: 0 }, bytes(10));
  const log = join(fileDir(state, ID), 'ops.jsonl');
  await writeFile(log, `${JSON.stringify({ after: { key: used } })}\n{"after":{"key":"${torn}"`);
  assert.equal(await later.clean(ID, () => false), 0);
  assert.equal((await names(state, 'made')).length, 1);
  assert.equal(await matter.clean(ID, always), 1, '不到一天只清算出来的');
  assert.equal((await names(state, 'matter')).length, 4);
  const fresh = await matter.put(ID, bytes(100, 4));
  const at = new Date(day);
  await utimes((await matter.find(ID, fresh)).path, at, at);
  assert.equal(await later.clean(ID, always), 2);
  assert.deepEqual(await names(state, 'matter'), [used, torn, fresh].sort());
  assert.equal((await names(state, 'matter')).includes(spare), false);
});

test('清到一半有人打开、记录又写过：马上停手', async () => {
  const state = await tempDir();
  const later = matterFor(state, { now: () => Date.now() + KEEP_MS + 1000 });
  for (const seed of [1, 2, 3]) await later.put(ID, bytes(100, seed));
  const old = new Date(0);
  for (const name of await names(state, 'matter')) await utimes(join(fileDir(state, ID), 'matter', name), old, old);
  let asked = 0;
  assert.equal(await later.clean(ID, () => (asked += 1) < 3), 1);
  const log = join(fileDir(state, ID), 'ops.jsonl');
  let turn = 0;
  const { writeFileSync } = await import('node:fs');
  assert.equal(await later.clean(ID, () => { if ((turn += 1) === 2) writeFileSync(log, '{}\n'); return true; }), 0);
  assert.equal((await names(state, 'matter')).length, 2);
});

test('进程停在任何一步：看得到的都是完整的', async () => {
  const state = await tempDir();
  const seen = journal('', '');
  try {
    const matter = matterFor(state);
    const key = await matter.put(ID, bytes(100));
    seen.state.dead = true;
    await assert.rejects(matter.put(ID, bytes(100, 2)));
    await assert.rejects(matter.piece(ID, { upload: 'uploading', at: 0 }, bytes(5)));
    assert.deepEqual(await names(state, 'matter'), [key]);
  } finally {
    seen.restore();
  }
});

test('路由：交、取；只有成品的格式有；不是编号的、太大的不收；取回来的不缓存、不当网页', async (t) => {
  t.after(registerFormat({ ...textFormat, name: 'pic', extensions: ['.fake.pic'], derived: true }));
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  const call = (method, path, body) => handler(new Request(`http://module${path}`, { method, body }), { signal: new AbortController().signal });
  const at = async (path) => {
    const id = sha256(path).slice(0, 24);
    await mkdir(fileDir(env.state, id), { recursive: true });
    await writeMeta(env.state, { id, project: null, checkout: '/x', path, hash: null });
    return id;
  };
  const id = await at('a.fake.pic');
  const board = await at('a.board.json');
  const whole = bytes(MAX_PIECE + 10);
  const first = await call('POST', `/files/${id}/matter?upload=abcdefgh&at=0`, whole.subarray(0, MAX_PIECE));
  assert.deepEqual(await first.json(), { at: MAX_PIECE });
  const { key, size } = await (await call('POST', `/files/${id}/matter?upload=abcdefgh&at=${MAX_PIECE}&done=1`, whole.subarray(MAX_PIECE))).json();
  assert.deepEqual([key, size], [sha256(whole), whole.length]);
  const got = await call('GET', `/files/${id}/matter/${key}`);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), whole);
  assert.deepEqual(['content-type', 'cache-control', 'x-content-type-options', 'content-security-policy'].map((name) => got.headers.get(name)), ['application/octet-stream', 'no-store', 'nosniff', 'sandbox']);
  const status = async (...args) => (await call(...args)).status;
  assert.equal(await status('POST', `/files/${id}/matter?upload=abcdefgh&at=0`, bytes(MAX_PIECE + 1)), 413);
  // 按块取：正好那一段；到末尾了给剩下的；越界的和没有这一块一样；写得不对的不当成要整块。原料、算出来的都一样。
  const made = await matterFor(env.state).make(id, { how: 'sound', from: [key], by: 1 }, whole);
  for (const one of [key, made]) {
    for (const [from, count] of [[0, 1], [7, 4096], [MAX_PIECE - 3, 13], [whole.length - 5, 100], [0, whole.length]]) {
      const part = await call('GET', `/files/${id}/matter/${one}?at=${from}&size=${count}`), want = whole.subarray(from, from + count);
      assert.deepEqual([part.status, part.headers.get('content-length'), part.headers.get('x-content-type-options')], [200, String(want.length), 'nosniff']);
      assert.ok(Buffer.from(await part.arrayBuffer()).equals(want), `从 ${from} 起 ${count} 字节`);
    }
    for (const from of [whole.length, whole.length + 1]) assert.equal(await status('GET', `/files/${id}/matter/${one}?at=${from}&size=10`), 404);
    for (const query of ['at=0', 'size=10', 'at=-1&size=10', 'at=0&size=0', 'at=0&size=-1', 'at=1.5&size=10', 'at=&size=10', 'at=0&size=x', 'at=99999999999999999999&size=1']) assert.equal(await status('GET', `/files/${id}/matter/${one}?${query}`), 400, query);
  }
  assert.equal(await status('POST', `/files/${id}/matter?upload=../../x12&at=0`, bytes(1)), 400);
  assert.equal(await status('POST', `/files/${id}/matter?upload=abcdefgh&at=-1`, bytes(1)), 400);
  assert.equal(await status('POST', `/files/${id}/matter?upload=abcdefgh`, bytes(1)), 400);
  for (const name of ['f'.repeat(64), '..%2Fmeta.json', 'meta.json', '']) assert.equal(await status('GET', `/files/${id}/matter/${name}`), 404);
  assert.equal(await status('POST', `/files/${board}/matter?upload=abcdefgh&at=0`, bytes(1)), 404);
  assert.equal(await stat(join(fileDir(env.state, board), 'matter')).catch(() => null), null);
});

test('取一块取到一半不要了、还没开始读就不要了：句柄当场都关掉', async (t) => {
  t.after(registerFormat({ ...textFormat, name: 'pic', extensions: ['.fake.pic'], derived: true }));
  const env = await setup(), buffer = createBuffer({ host: env.mock.host, state: env.state });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  await mkdir(fileDir(env.state, ID), { recursive: true });
  await writeMeta(env.state, { id: ID, project: null, checkout: '/x', path: 'a.fake.pic', hash: null });
  const key = await matterFor(env.state).put(ID, bytes(500_000)), closed = [];
  const { open } = fs.promises;
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    if (args[0].endsWith(key)) closed.push(new Promise((done) => handle.once('close', done)));
    return handle;
  };
  syncBuiltinESMExports();
  t.after(() => { fs.promises.open = open; syncBuiltinESMExports(); });
  const ask = (stop) => handler(new Request(`http://module/files/${ID}/matter/${key}?at=0&size=400000`), { signal: stop.signal });
  const [early, unread, halfway] = Array.from({ length: 3 }, () => new AbortController());
  early.abort();
  const left = [await ask(early), await ask(unread)];
  const reader = (await ask(halfway)).body.getReader();
  await reader.read();
  unread.abort();
  halfway.abort();
  assert.equal(closed.length, 3);
  await Promise.all(closed);
  for (const one of left) assert.equal((await one.arrayBuffer()).byteLength, 0, '收尾，不报错');
  while (!(await reader.read()).done);
});

test('清原料时保留批注原文里的编号，批注变过就停手', async () => {
  const state = await tempDir();
  const later = matterFor(state, { now: () => Date.now() + KEEP_MS + 1000 });
  const [kept, spare, late] = await Promise.all([1, 2, 3].map((seed) => later.put(ID, bytes(100, seed))));
  const comments = join(fileDir(state, ID), 'comments.json');
  await writeFile(comments, `{"future":{"px":"${kept}"`);
  const { writeFileSync } = await import('node:fs');
  let asked = 0;
  assert.equal(await later.clean(ID, () => {
    if (++asked === 2) writeFileSync(comments, `{"future":["${kept}","${late}"]}`);
    return true;
  }), 0);
  assert.deepEqual(await names(state, 'matter'), [kept, spare, late].sort());
  assert.equal(await later.clean(ID, always), 1);
  assert.deepEqual(await names(state, 'matter'), [kept, late].sort());
  await writeFile(comments, `{"future":{"px":"${kept}"`);
  assert.equal(await later.clean(ID, always), 1);
  assert.deepEqual(await names(state, 'matter'), [kept]);
});
