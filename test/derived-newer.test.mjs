// 新版 → 旧版 → 新版：每次真的换适配器、关闭模块并重读磁盘。
import assert from 'node:assert/strict';
import { readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileDir, sha256 } from '../plugin/lib/files.mjs';
import { newerProblem, stateAt, writeSnapshot } from '../plugin/lib/history.mjs';
import { KEEP_MS } from '../plugin/lib/matter.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { layer, pictures } from './support/derived-env.mjs';
import { paint, photo } from './support/derived-format.mjs';
import { random } from './support/random.mjs';
import { waitFor } from './support/mock-coda.mjs';

const saying = { code: 'read_only', message: '这张图是更新的版本改过的，更新插件以后才能接着改' };
const novel = [
  { op: 'set', path: 'future/extra', data: {} },
  layer('a', 'red', 'z', { kind: 'future' }),
  layer('a', 'red', 'z', { adjust: { type: 'future' } }),
  layer('a', 'red', 'z', { area: { type: 'future' } }),
  layer('a', 'red', 'z', { future: 1 }),
  { op: 'set', path: 'canvas', data: { w: 3, h: 1, revision: 2 } },
  { op: 'set', path: 'canvas', data: { w: '3', h: 1 } },
];

async function tree(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return Object.fromEntries(await Promise.all(entries.map(async (entry) => {
    const path = join(dir, entry.name);
    return [entry.name, entry.isDirectory() ? await tree(path) : await readFile(path)];
  })));
}

const [first, last] = (process.env.NEWER_SEEDS ?? '1-14').split('-').map(Number);
for (let seed = first; seed <= last; seed += 1) {
  test(`新 → 旧 → 新，种子 ${seed}`, async (t) => {
    const { int } = random(seed);
    const env = await pictures({ edition: 'new', clones: int(2) === 0 });
    t.after(async () => {
      env.desk.fail(0);
      await env.buffer.close().catch(() => {});
      env.unregister();
    });
    env.start();
    await env.open();
    const dir = fileDir(env.state, env.id);
    const saved = () => Promise.all([readFile(env.log), readFile(join(dir, 'meta.json')), tree(join(dir, 'snapshots')), tree(join(dir, 'matter')), tree(join(dir, 'made')), tree(join(env.state, 'owed'))]);
    const comments = () => createComments({ host: env.host, buffer: env.buffer, state: env.state });
    const place = { layer: 'a', x: 2, y: 3, area: { type: 'future' } };
    const newComments = comments();
    const thread = await newComments.create(env.id, { anchor: 'a', label: '图层', location: place, text: '这里', session: 's1' });
    const choice = novel[(seed - 1) % novel.length];
    const changes = [choice];
    for (let i = int(4); i > 0; i -= 1) {
      const candidate = novel[int(novel.length)];
      if (candidate.path.startsWith('layers/')) changes.push({ ...candidate, path: `layers/extra${i}` });
    }
    await env.write(changes);
    const inHistoryOnly = int(3) !== 0;
    if (inHistoryOnly) {
      await env.write(changes.map(({ path }) => path === 'canvas'
        ? { op: 'set', path, data: { w: 5, h: 1 } }
        : { op: 'delete', path }));
    }
    await env.write([layer('b', 'blue')]);
    const latest = await env.documents();
    await writeSnapshot(env.state, env.id, { v: (await env.history()).head, documents: Object.entries(latest) });
    const savedPlace = (await newComments.list(env.id)).threads.find(({ id }) => id === thread.id).location;
    const spare = await env.matter.put(env.id, photo('原料'));
    const outdated = new Date(Date.now() - KEEP_MS - 1000);
    await utimes(join(dir, 'matter', spare), outdated, outdated);
    env.desk.fail(1);
    await assert.rejects(env.buffer.close());
    const rendered = env.desk.calls.length;
    const orphan = join(dir, 'made', 'old.part');
    await writeFile(orphan, '上次没算完');
    await utimes(orphan, outdated, outdated);
    const ledger = await saved();
    env.useEdition('old');
    env.start({ idleMs: seed <= 14 ? 250 : 60000 });
    await env.buffer.settleOwed();
    await env.open();
    assert.deepEqual((await env.check()).problem, { ...saying, saveAs: false });
    assert.equal((await env.documents())['layers/base'].key, sha256(env.first));
    assert.equal((await env.documents())['layers/b'], undefined);
    await assert.rejects(stateAt(env.state, env.id, 2, await env.history()), { code: 'read_only' });
    if (inHistoryOnly) assert.deepEqual(await env.at(4), latest);
    const oldComments = comments();
    await assert.rejects(env.write([layer('a', 'black')]), saying);
    await assert.rejects(oldComments.agentWrite(env.id, [layer('b', 'black')], { session: 's1' }), saying);
    await assert.rejects(env.buffer.restore(env.id, { version: 1, actor: 'person' }), saying);
    await assert.rejects(runtimeFor(env.buffer, env.state).commit(env.id, {
      basis: { kind: 'artifact', version: 1 }, operation: 'test-newer', session: 's1', proposal: 'panel', writes: [layer('a', 'black')],
    }, { comments: oldComments, proposals: { get: () => ({}) } }), saying);
    const handler = filesHandler(env.buffer, oldComments, env.state);
    const upload = await handler(new Request(`http://test/files/${env.id}/matter?upload=abcdefgh&at=0&done=1`, { method: 'POST', body: '一块' }), { signal: new AbortController().signal });
    assert.equal(upload.status, 409);
    assert.deepEqual((await upload.json()).error, saying);
    await oldComments.agentReply(env.id, thread.id, '收到');
    await assert.rejects(oldComments.create(env.id, { anchor: 'a', label: '图层', location: place, text: '局部', session: 's1' }), saying);
    await oldComments.create(env.id, { anchor: '', label: '整张图', location: { whole: true, src: sha256(env.first).slice(0, 16) }, text: '整张', session: 's1' });
    assert.deepEqual((await oldComments.list(env.id)).threads.find(({ id }) => id === thread.id).location, savedPlace);
    const outside = photo(`外面的 ${seed}`);
    await env.put(outside);
    assert.equal((await env.check()).problem.message, saying.message);
    assert.equal((await env.documents())['layers/base'].key, sha256(outside));
    if (seed <= 14) await waitFor(() => !env.buffer.loaded().includes(env.id), '放掉不认识的记录');
    assert.deepEqual(await env.disk(), outside);
    assert.deepEqual(await saved(), ledger);
    await env.buffer.close();
    env.start();
    await env.open();
    assert.equal((await env.check()).problem.message, saying.message);
    assert.deepEqual(await saved(), ledger);
    assert.equal(env.desk.calls.length, rendered);
    await env.buffer.close();
    await env.put(env.first);
    env.useEdition('new');
    env.start();
    await env.buffer.settleOwed();
    assert.deepEqual(await env.documents(), latest);
    assert.deepEqual(await env.disk(), paint(latest));
  });
}

test('整本记录的兼容性按原始行缓存，换记录或适配器会重查', () => {
  let calls = 0;
  const format = { newer: (rows) => { calls += 1; return rows.length > 0; } };
  const raw = [];
  assert.equal(newerProblem({ raw, format }), null);
  assert.equal(newerProblem({ raw, format }), null);
  assert.equal(calls, 1);
  const updated = [{ path: 'future/extra', before: null, after: {} }];
  assert.equal(newerProblem({ raw: updated, format }).code, 'read_only');
  assert.equal(newerProblem({ raw: updated, format }).code, 'read_only');
  assert.equal(calls, 2);
  assert.equal(newerProblem({ raw: updated, format: { newer: () => false } }), null);
});
