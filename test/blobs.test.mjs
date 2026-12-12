// 大字段进 blob（plugin/lib/blobs.mjs）：ops.jsonl、快照里的大字符串按内容哈希存进 files/<编号>/blobs/，行里只放引用；
// 先落盘再引用；同样的内容只存一份；旧格式的行照样读；blob 不在或对不上时只有用到它的那一版读不了。
import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BLOB_BYTES, BlobRef, blobStore, decode } from '../plugin/lib/blobs.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { compactStateAt, groupVersions, readHistory, stateAt, writeSnapshot } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { readLines, request, setup, tempDir } from './support/mock-coda.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const SRC = `data:image/png;base64,${'iVBORw0KGgo'.repeat(1000)}`; // 11 KB 的 data URL
const image = (src = SRC) => ({ type: 'image', x: 0, y: 900, w: 100, h: 100, src });

async function start(t, env) {
  env ??= await setup();
  const buffer = createBuffer({ coda: env.mock.coda, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const blobs = join(env.state, 'files', id, 'blobs');
  const ops = join(env.state, 'files', id, 'ops.jsonl');
  return { ...env, buffer, id, blobs, ops };
}
const listBlobs = (dir) => readdir(dir).catch(() => []);

test('大字符串存进 blob：行里只放 { $blob }，blob 先落盘；读历史时解开，和写进去的一样', async (t) => {
  const { buffer, id, state, blobs, ops } = await start(t);
  await buffer.write(id, [{ op: 'set', path: 'elements/img', data: image(), ifMatch: null }], { actor: 'agent', session: 's1' });
  const stored = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/img').data;
  assert.ok(Buffer.byteLength(stored.src) >= BLOB_BYTES);
  const line = (await readLines(ops)).find((entry) => entry.path === 'elements/img');
  assert.equal(line.blobs, 1);
  assert.deepEqual(line.after.src, { $blob: sha256(stored.src) });
  assert.ok(!(await readFile(ops, 'utf8')).includes(stored.src.slice(0, 200)), 'ops.jsonl 里没有原文');
  assert.equal(await readFile(join(blobs, sha256(stored.src)), 'utf8'), stored.src);
  const history = await readHistory(state, id);
  assert.deepEqual((await stateAt(state, id, history.head, history)).get('elements/img'), stored);
});

test('同样的内容只存一份：图片挪了几次、快照也引用它，blobs 里只有一个文件', async (t) => {
  const { buffer, id, state, blobs } = await start(t);
  await buffer.write(id, [{ op: 'set', path: 'elements/img', data: image(), ifMatch: null }], { actor: 'agent', session: 's1' });
  for (let x = 1; x <= 3; x += 1) await buffer.write(id, [{ op: 'update', path: 'elements/img', patch: { x } }], { actor: 'person', session: 's1' });
  const documents = new Map((await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/') || doc.path === 'board/meta').map((doc) => [doc.path, doc.data]));
  await writeSnapshot(state, id, { v: 99, documents });
  assert.equal((await listBlobs(blobs)).length, 1);
  const saved = JSON.parse(await readFile(join(state, 'files', id, 'snapshots', '99.json'), 'utf8'));
  assert.equal(saved.blobs, 1);
  assert.ok(saved.documents['elements/img'].src.$blob);
});

test('落盘的写法认得出用户数据：只有一个键 $blob 或 $literal 的对象包起来，读回原样；不是哈希的 $blob 不当引用', async () => {
  const dir = await tempDir();
  const store = blobStore(dir, 'x');
  const value = { a: { $blob: 'f'.repeat(64) }, b: { $literal: { $blob: 'y' } }, c: [{ $blob: 'not-a-hash' }], big: 'z'.repeat(BLOB_BYTES) };
  const encoded = await store.encode(value);
  assert.deepEqual(encoded.a, { $literal: { $blob: 'f'.repeat(64) } });
  assert.deepEqual(encoded.big, { $blob: sha256('z'.repeat(BLOB_BYTES)) });
  assert.deepEqual(await store.resolve(decode(JSON.parse(JSON.stringify(encoded)))), value);
});

test('旧格式的行（没有 blobs 标记、大字符串原样写在行里）照样能读、能比较，用户数据里的 $blob 原样', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.close();
  const at = new Date().toISOString();
  // agent 的每批在列表上各自一条（人的两分钟内会合成一条）。
  const old = (v, b, path, before, after) => JSON.stringify({ at, file: first.id, actor: 'agent', session: 's1', op: 'set', path, id: path.slice(9), before, after, v, b, i: 0, n: 1 }) + '\n';
  const odd = { ...image(), note: { $blob: 'a'.repeat(64) } };
  await appendFile(first.ops, old(2, 'aaaaaaaaaaaa', 'elements/img', null, odd) + old(3, 'bbbbbbbbbbbb', 'elements/img', odd, { ...odd, x: 5 }));
  const history = await readHistory(env.state, first.id);
  assert.deepEqual((await stateAt(env.state, first.id, 2, history)).get('elements/img'), odd);
  assert.deepEqual(groupVersions(history)[0].changes, [{ path: 'elements/img', op: 'edited' }]);
  // 重新打开（载入时和记录比较）后再写：新行引用 blob，旧行的原文补存进 blob。
  const again = await start(t, env);
  await again.buffer.write(again.id, [{ op: 'update', path: 'elements/e3', patch: { text: '之后' } }], { actor: 'person', session: 's1' });
  const versions = (await readHistory(env.state, again.id)).versions;
  for (const { v } of versions) await stateAt(env.state, again.id, v);
});

test('blob 写不了：不追加引用它的那一行，整批按 log_failed 失败，什么也不写', async (t) => {
  const { buffer, id, blobs, ops } = await start(t);
  await writeFile(blobs, '挡住目录'); // blobs 是个文件：建不了目录
  const before = await readFile(ops, 'utf8');
  await assert.rejects(buffer.write(id, [{ op: 'set', path: 'elements/img', data: image(), ifMatch: null }], { actor: 'agent', session: 's1' }), { code: 'log_failed' });
  assert.equal(await readFile(ops, 'utf8'), before);
  assert.equal((await buffer.snapshot(id)).documents.some((doc) => doc.path === 'elements/img'), false);
  await rm(blobs);
  await mkdir(blobs);
  await buffer.write(id, [{ op: 'set', path: 'elements/img', data: image(), ifMatch: null }], { actor: 'agent', session: 's1' });
});

test('blob 不在或内容对不上：只有用到它的那一版读不了（报错写明是哪个 blob），列表、别的版本、重新打开照常', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  // 别的用例没用过的图：解开过的内容按哈希留在进程里（核对过哈希，交出去照样对），这里要真去读盘。
  const unique = `data:image/png;base64,${'R0lGODlh'.repeat(1000)}`;
  await first.buffer.write(first.id, [{ op: 'set', path: 'elements/img', data: image(unique), ifMatch: null }], { actor: 'agent', session: 's1' }); // 版本 2
  await first.buffer.write(first.id, [{ op: 'delete', path: 'elements/img' }], { actor: 'agent', session: 's1' }); // 版本 3
  const [hash] = await listBlobs(first.blobs);
  await rm(join(first.blobs, hash));
  const history = await readHistory(env.state, first.id);
  await assert.rejects(stateAt(env.state, first.id, 2, history), { code: 'bad_file', message: new RegExp(`blobs/${hash} 不在了`) });
  assert.equal((await stateAt(env.state, first.id, 3, history)).has('elements/img'), false);
  assert.ok((await stateAt(env.state, first.id, 1, history)).size > 0);
  assert.ok((await compactStateAt(env.state, first.id, 2, history)).has('elements/img'), '内存里的样子照样算得出');
  assert.equal(groupVersions(history).length, 3);
  const handler = filesHandler(first.buffer, null, env.state);
  const response = await request(handler, 'GET', `/files/${first.id}/history/2`);
  assert.deepEqual([response.status, (await response.json()).error.code], [422, 'bad_file']);
  // 内容对不上同样只有那一版读不了。
  await writeFile(join(first.blobs, hash), '被改坏了');
  await assert.rejects(stateAt(env.state, first.id, 2, history), { code: 'bad_file', message: /内容对不上/ });
  // 重新打开：载入时只比哈希，不读 blob，照常打开、能写。
  await first.buffer.close();
  const again = await start(t, env);
  assert.equal((await again.buffer.snapshot(again.id)).problem, null);
  await again.buffer.write(again.id, [{ op: 'update', path: 'elements/e3', patch: { text: '照常' } }], { actor: 'person', session: 's1' });
});

test('含孤立代理码元的大字符串不进 blob：照旧内联在行里，从历史读回和原值完全相同', async (t) => {
  const { buffer, id, state, blobs, ops } = await start(t);
  const html = `<p>${'x'.repeat(BLOB_BYTES)}</p>\uD800`;
  await buffer.write(id, [{ op: 'set', path: 'elements/odd', data: { type: 'html', x: 0, y: 900, w: 480, h: 320, html }, ifMatch: null }], { actor: 'agent', session: 's1' });
  const stored = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/odd').data;
  assert.equal(stored.html, html, 'OA 规整后原样');
  assert.equal((await readLines(ops)).find((entry) => entry.path === 'elements/odd').after.html, html, '行里内联');
  assert.deepEqual(await listBlobs(blobs), []);
  const history = await readHistory(state, id);
  assert.equal((await stateAt(state, id, history.head, history)).get('elements/odd').html, html);
});

test('/history/diff 只取这一个路径的文档、只解它自己用到的 blob：别的元素的图读不了，比较文字元素照常；比较图片本身才读它的 blob', async (t) => {
  const env = await setup();
  const { buffer, id, blobs } = await start(t, env);
  const unique = `data:image/png;base64,${'R0lGODlh'.repeat(1001)}`;
  await buffer.write(id, [{ op: 'set', path: 'elements/img', data: image(unique), ifMatch: null }], { actor: 'agent', session: 's1' }); // 版本 2
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '改过的' } }], { actor: 'agent', session: 's1' }); // 版本 3
  const [hash] = await listBlobs(blobs);
  await rm(join(blobs, hash));
  const handler = filesHandler(buffer, null, env.state);
  const diff = (version, path) => request(handler, 'POST', `/files/${id}/history/diff`, { version, path });
  const text = await diff(3, 'elements/e3');
  assert.equal(text.status, 200);
  const answer = await text.json();
  assert.deepEqual([answer.path, answer.op, answer.before.text, answer.after.text], ['elements/e3', 'edited', '文件', '改过的']);
  const added = await diff(2, 'elements/img');
  assert.deepEqual([added.status, (await added.json()).error.code], [422, 'bad_file']);
});

test('解开过的 blob 留在内存里有总字节上限：超了从最久没用的开始丢，用到的挪到最后；单个就超过上限的不留', async (t) => {
  const { id, state, blobs } = await start(t);
  const store = blobStore(state, id);
  const MiB = 1024 * 1024;
  const make = async (label, bytes) => {
    const text = `${label}-${Math.random()}`.padEnd(bytes, 'x'); // 各用例、各次运行内容都不同（缓存在进程里按哈希共用）
    await store.encode({ text }); // 先落盘
    return { hash: sha256(text), text };
  };
  const all = await Promise.all(['a', 'b', 'c', 'd'].map((label) => make(label, 2.5 * MiB)));
  const big = await make('big', 9 * MiB);
  const ref = ({ hash }) => new BlobRef(hash);
  const cached = async (blob) => { // 删掉盘上的文件再读：读得到就是在内存里
    await rm(join(blobs, blob.hash));
    try {
      return (await store.resolve(ref(blob))) === blob.text;
    } catch (error) {
      assert.equal(error.code, 'bad_file');
      return false;
    } finally {
      await store.encode({ text: blob.text }); // 放回盘上
    }
  };
  const [a, b, c, d] = all;
  for (const blob of [a, b, c]) await store.resolve(ref(blob)); // 7.5 MiB
  await store.resolve(ref(a)); // 用到 a：最久没用的变成 b
  await store.resolve(ref(d)); // 10 MiB：丢 b
  await store.resolve(ref(big));
  assert.deepEqual([await cached(b), await cached(big)], [false, false], 'b 最久没用被丢；超过上限的不留');
  assert.deepEqual([await cached(a), await cached(c), await cached(d)], [true, true, true]);
});

test('同长度的 blob 被改坏后，再存相同内容会修复磁盘并更新缓存', async () => {
  const state = await tempDir();
  const store = blobStore(state, 'x');
  const original = 'a'.repeat(BLOB_BYTES);
  const ref = decode(await store.encode(original));
  const path = join(state, 'files', 'x', 'blobs', ref.hash);
  await writeFile(path, 'b'.repeat(BLOB_BYTES));
  await store.encode(original);
  assert.equal(await readFile(path, 'utf8'), original);
  await rm(path);
  assert.equal(await store.resolve(ref), original);
});
