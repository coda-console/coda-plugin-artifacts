// 协作层（docs/runtime.md 第 2、3、4.5、5.1、5.2 节）：写入前核对整份依据、操作编号、提交与回执、采纳告知。
// 白板经 agent 工具和服务路由测；末尾几条在别的格式（test/support/text-format.mjs）上跑同一套。
// 方案的存储用假的（{ get, adopted }）。
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { RUNTIME_FILE, createRuntime, runtimeFor } from '../plugin/lib/runtime.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { baselineEnv, editFile, failure } from './support/baseline.mjs';
import { failRead, failRename } from './support/faults.mjs';
import { FILE, answer, loadLib, startEnv } from './support/env.mjs';
import { handOut } from './support/items.mjs';
import { kindOf, readEvents, readOps, request, setup, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const lib = await loadLib();
after(registerFormat(textFormat));

const note = (text) => ({ type: 'note', x: 900, y: 600, w: 100, h: 100, text });
const add = (id, text = id) => ({ op: 'set', path: `elements/${id}`, data: note(text), ifMatch: null });
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const person = (env, writes, session = 's1') => env.buffer.write(env.id, writes, { actor: 'person', session });
const write = (env, writes, { session = 's1', ...rest } = {}) => env.call('write', { file: FILE, writes, ...rest }, session);
const read = (env, session = 's1') => env.call('read', { file: FILE }, session);
const versionOf = async (env) => (await env.buffer.snapshot(env.id)).version;
const docOf = async (env, path) => (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === path)?.data;

/** 三个会话都在同一个工作目录的环境。 */
async function env3(t) {
  const env = await baselineEnv(t);
  for (const session of ['s2', 's3']) env.mock.threads[session] = workspaceOf(env.workspace);
  return env;
}

async function restart(t, env) {
  await env.buffer.close();
  await seenFor(env.buffer, env.state).settled();
  const threads = Object.fromEntries(['s1', 's2', 's3'].map((session) => [session, workspaceOf(env.workspace)]));
  const again = await startEnv({ lib, workspace: env.workspace, state: env.state, threads });
  t.after(() => again.buffer.close().catch(() => {}));
  return again;
}

// ---- 依据（第 3 节）----

test('读过之后人改了：整批不写，回答 stale、依据的版本、现在的版本和变了什么；只看到告知不算读过，重读后才能写', async (t) => {
  const env = await env3(t);
  await read(env);
  await person(env, [update('elements/e3', { text: '人改的' })]); // 同一个会话的视图里人改的，也算别人
  const before = await versionOf(env);
  const first = await write(env, [add('a1')]);
  assert.deepEqual([first.written, first.stale, first.basis, first.version], [false, true, { kind: 'artifact', version: 1 }, 2]);
  assert.deepEqual(first.changeNotice.others.map(({ actor, elements }) => [actor, elements.ids]), [['person', ['e3']]]);
  assert.match(first.message, /重新读/);
  const second = await write(env, [add('a1')]);
  assert.deepEqual([second.stale, second.basis.version], [true, 1], '看到过告知不算读过');
  assert.equal(await versionOf(env), before);
  assert.equal(await docOf(env, 'elements/a1'), undefined);
  await read(env);
  assert.equal((await write(env, [add('a1')])).written, true);
});

test('别的会话的助手、还没合并的外部改动都算别人；自己写成的版本不算', async (t) => {
  const env = await env3(t);
  await read(env);
  assert.equal((await write(env, [add('a1')])).written, true);
  assert.equal((await write(env, [add('a2')])).written, true, '自己的版本不算');
  await read(env, 's2');
  assert.equal((await write(env, [add('b1')], { session: 's2' })).written, true);
  assert.equal((await write(env, [add('a3')])).stale, true, '别的会话写的');
  await read(env);
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e2').text = '外部改的';
  });
  const outdated = await write(env, [add('a3')]); // 不等监听：写之前先把磁盘并进来再核对
  assert.equal(outdated.stale, true);
  assert.deepEqual(outdated.changeNotice.others.map(({ actor }) => actor), ['external']);
  assert.equal((await docOf(env, 'elements/e2')).text, '外部改的');
});

test('没读过的会话只能新建；改、删已有内容回 stale、basis 为 null，读过就能写', async (t) => {
  const env = await env3(t);
  const hash = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e2').sha256;
  for (const writes of [[update('elements/e2', { x: 5 }, hash)], [{ op: 'delete', path: 'elements/e2', ifMatch: hash }], [add('c0'), update('elements/e2', { x: 5 }, hash)], [update('elements/e2', { x: 5 }, 'f'.repeat(64))]]) {
    const refused = await write(env, writes, { session: 's3' });
    assert.deepEqual([refused.written, refused.stale, refused.basis, refused.version], [false, true, null, 1]);
    assert.match(refused.message, /没有你读过这份文件的记录.*先重新读取/);
    assert.doesNotMatch(refused.message, /null/);
  }
  assert.equal(await versionOf(env), 1, '整批不写');
  const created = await write(env, [add('c1')], { session: 's3' });
  assert.equal(created.written, true);
  // 新建成了不算读过：拿回执里的哈希接着改，也要先读一次。
  const receipt = [update('elements/c1', { x: 1 }, created.hashes['elements/c1'])];
  assert.deepEqual([(await write(env, receipt, { session: 's3' })).basis], [null]);
  await read(env, 's3');
  const moved = await write(env, receipt, { session: 's3' });
  assert.equal(moved.written, true);
  // 读过之后，自己写成的接着写不受影响。
  assert.equal((await write(env, [update('elements/c1', { x: 2 }, moved.hashes['elements/c1'])], { session: 's3' })).written, true);
});

test('没有记录的会话一直不读：连着 3 次要求停下来，话里不说是别人在改', async (t) => {
  const env = await env3(t);
  const writes = [update('elements/e2', { x: 5 }, 'f'.repeat(64))];
  const messages = [];
  for (let i = 0; i < 3; i += 1) messages.push((await write(env, writes, { session: 's3' })).message);
  assert.doesNotMatch(messages[1], /停下来/);
  assert.match(messages[2], /已经连着 3 次没写成：停下来/);
  assert.doesNotMatch(messages[2], /别人/);
});

test('核对和写入在同一个串行任务里：调用到了模块、还没写进去时插进来的人的写入，这一批照样拒绝', async (t) => {
  const env = await env3(t);
  await read(env);
  const original = env.buffer.write.bind(env.buffer);
  let injected = null;
  t.mock.method(env.buffer, 'write', (id, writes, options) => {
    // 助手这一批正要进缓冲层的队列：人的写入先一步排进去。
    if (options.actor === 'agent' && !injected) injected = original(id, [update('elements/e3', { text: '插进来的' })], { actor: 'person', session: 's1' });
    return original(id, writes, options);
  });
  const result = await write(env, [add('a1')]);
  await injected;
  assert.deepEqual([result.written, result.stale, result.version], [false, true, 2]);
  assert.equal(await docOf(env, 'elements/a1'), undefined);
});

test('人和助手一起不停地写：助手遇到 stale 就重读再写，每一批恰好写进一次，不丢不重', async (t) => {
  const env = await env3(t);
  await read(env);
  let refused = 0;
  const agentAdd = async (id) => {
    for (let tries = 0; tries < 20; tries += 1) {
      const result = await write(env, [add(id)], { operation: `op-${id}` });
      if (result.written) return;
      assert.equal(result.stale, true);
      refused += 1;
      await read(env);
    }
    assert.fail(`${id} 一直写不进`);
  };
  for (let round = 0; round < 6; round += 1) {
    await Promise.all([person(env, [add(`p${round}`)]), agentAdd(`a${round}`)]);
    await person(env, [update(`elements/p${round}`, { text: '改' })]);
  }
  assert.ok(refused > 0, '确实撞上过');
  const agentLines = (await readOps(env.state, env.id)).filter((line) => line.actor === 'agent' && /^elements\/a/.test(line.path));
  assert.deepEqual(agentLines.map((line) => line.path), [0, 1, 2, 3, 4, 5].map((round) => `elements/a${round}`));
});

test('连着 3 次 stale 要求停下来告诉人；写成一次清零；按会话分开记', async (t) => {
  const env = await env3(t);
  await read(env);
  await read(env, 's2');
  await person(env, [update('elements/e3', { text: '人改的' })]);
  const messages = [];
  for (let i = 0; i < 3; i += 1) messages.push((await write(env, [add('a1')])).message);
  assert.deepEqual(messages.map((message) => /停下来/.test(message)), [false, false, true]);
  assert.doesNotMatch((await write(env, [add('b1')], { session: 's2' })).message, /停下来/);
  await read(env);
  assert.equal((await write(env, [add('a1')])).written, true);
  await person(env, [update('elements/e3', { text: '再改' })]);
  assert.doesNotMatch((await write(env, [add('a2')])).message, /停下来/);
});

test('依据跟着状态目录走：进程重启后照样核对', async (t) => {
  const env = await env3(t);
  await read(env);
  await person(env, [update('elements/e3', { text: '人改的' })]);
  const again = await restart(t, env);
  assert.equal((await write(again, [add('a1')])).stale, true);
});

// ---- 操作编号 ----

test('write 的 operation：结果带 version、operation；同一编号同样内容再交回答原来的结果、不重复写，别人改过、重启后也一样', async (t) => {
  const env = await env3(t);
  await read(env);
  const writes = [add('a1')];
  const first = await write(env, writes, { operation: 'op-1' });
  assert.deepEqual([first.written, first.version, first.operation], [true, 2, 'op-1']);
  const generated = await write(env, [add('a2')]);
  assert.match(generated.operation, /^o-[0-9a-f]{12}$/);
  await person(env, [update('elements/a1', { text: '人改过了' })]);
  const lines = (await readOps(env.state, env.id)).length;
  const replay = async (target) => {
    const replayed = await write(target, writes, { operation: 'op-1' });
    assert.deepEqual([replayed.written, replayed.version, replayed.operation, replayed.hashes], [true, 2, 'op-1', first.hashes]);
    assert.equal((await readOps(target.state, target.id)).length, lines);
    assert.equal((await docOf(target, 'elements/a1')).text, '人改过了');
  };
  await replay(env);
  await replay(await restart(t, env));
});

test('同一编号、内容不同（或换了会话）报 operation_reused；被拒绝的写入不占编号', async (t) => {
  const env = await env3(t);
  await read(env);
  await write(env, [add('a1')], { operation: 'op-1' });
  await assert.rejects(write(env, [add('a2')], { operation: 'op-1' }), { code: 'operation_reused', effects: 'none' });
  await assert.rejects(write(env, [add('a1')], { operation: 'op-1', session: 's2' }), { code: 'operation_reused' });
  const refused = await write(env, [update('elements/e3', { text: 'x' }, '0'.repeat(64))], { operation: 'op-2' });
  assert.equal(refused.written, false);
  assert.equal((await env.svc('GET', `/files/${env.id}/operations/op-2`)).status, 404);
  assert.equal((await write(env, [add('a2')], { operation: 'op-2' })).written, true);
});

test('没有改动的写入也认编号（不产生版本），重启后查得到；同时发两次只写一次', async (t) => {
  const env = await env3(t);
  const { elements } = await read(env);
  const e3 = elements.find((element) => element.id === 'e3');
  const same = [update('elements/e3', { text: e3.text }, e3.hash)];
  const first = await write(env, same, { operation: 'noop-1' });
  assert.deepEqual([first.written, first.version], [true, 1]);
  const writes = [add('a1')];
  const twice = await Promise.all([write(env, writes, { operation: 'dup-1' }), write(env, writes, { operation: 'dup-1' })]);
  assert.deepEqual(twice.map((one) => [one.written, one.version]), [[true, 2], [true, 2]]);
  assert.equal(await versionOf(env), 2);
  const again = await restart(t, env);
  assert.equal((await write(again, same, { operation: 'noop-1' })).version, 1);
  const { status, body } = await again.svc('GET', `/files/${again.id}/operations/noop-1`);
  assert.deepEqual([status, body.version, body.changed, body.actor, body.session], [200, 1, [], 'agent', 's1']);
});

/** 几个会话读过之后重启（内存里的记录没了），回答新环境、runtime.json 的路径和读到的哈希。`before` 在重启前动手脚。 */
async function readThenRestart(t, sessions, before = async () => {}) {
  const env = await env3(t);
  let hashes;
  for (const session of sessions) hashes = Object.fromEntries((await read(env, session)).elements.map((one) => [one.id, one.hash]));
  const record = join(env.state, 'files', env.id, RUNTIME_FILE);
  const again = await restart(t, env);
  await before(record);
  return { env: again, record, hashes };
}

/** 依据记录丢了的几种样子。回答撤掉的函数。 */
const LOSSES = {
  '文件没了': async (record) => (await rm(record), () => {}),
  '内容只剩半截': async (record) => (await writeFile(record, (await readFile(record, 'utf8')).slice(0, 40)), () => {}),
  '结构不对': async (record) => (await writeFile(record, '{"v":2}'), () => {}),
  '读不出来': async (record) => failRead(record),
  '被挤掉了': async (record) => {
    const stored = JSON.parse(await readFile(record, 'utf8'));
    delete stored.sessions.s1;
    await writeFile(record, JSON.stringify(stored));
    return () => {};
  },
};

for (const [name, lose] of Object.entries(LOSSES)) {
  test(`依据记录${name}：读过的会话改已有内容要先重读，一批旧依据的都写不进；读过就能写`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    let restore = () => {};
    t.after(() => restore());
    const { env, hashes } = await readThenRestart(t, ['s2', 's1'], async (record) => {
      restore = await lose(record);
    });
    // 助手读过之后，人在一张便签上取消了安排；助手仍按原安排改另一张，带的单文档哈希对得上。
    await person(env, [update('elements/e3', { text: '取消了' })]);
    const arrange = [update('elements/e2', { text: '按原安排' }, hashes.e2)];
    const refused = await write(env, arrange);
    assert.deepEqual([refused.written, refused.stale, refused.basis], [false, true, null]);
    assert.equal(await versionOf(env), 2);
    // 只新建的照旧写得进，但不算读过：之后按旧哈希改照样拒绝。
    assert.equal((await write(env, [add('a1')])).written, true);
    assert.equal((await write(env, arrange)).written, false);
    await read(env);
    assert.equal((await write(env, arrange)).written, true);
    assert.equal((await docOf(env, 'elements/e2')).text, '按原安排');
  });
}

test('别的会话的记录丢了（盘上那份读不出来时被这个会话重写掉了）只是多读一遍', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let restore = () => {};
  t.after(() => restore());
  const { env, record, hashes } = await readThenRestart(t, ['s2', 's1'], async (path) => {
    restore = failRead(path);
  });
  await read(env);
  restore();
  assert.deepEqual(Object.keys(JSON.parse(await readFile(record, 'utf8')).sessions), ['s1'], 's2 的记录没了');
  const writes = [update('elements/e2', { x: 5 }, hashes.e2)];
  assert.deepEqual([(await write(env, writes, { session: 's2' })).basis], [null]);
  await read(env, 's2');
  assert.equal((await write(env, writes, { session: 's2' })).written, true);
});

test('记录丢了，听过的采纳再告知一次，之后照旧不说', async (t) => {
  const env = await env3(t);
  const { commit } = commitEnv(env);
  await read(env);
  assert.equal((await commit(adopt(1, 'c-1', move(20)))).status, 200);
  assert.equal((await read(env)).adoptNotice.total, 1);
  assert.equal('adoptNotice' in await read(env), false);
  const again = await restart(t, env);
  await rm(join(env.state, 'files', env.id, RUNTIME_FILE));
  assert.equal((await read(again)).adoptNotice.total, 1);
  assert.equal('adoptNotice' in await read(again), false);
});

test('重交旧编号不算读过：记录丢了之后先重交一次写成过的，改已有内容还是要先读', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const env = await env3(t);
  const hash = (await read(env)).elements.find((one) => one.id === 'e2').hash;
  const writes = [add('a1')];
  assert.equal((await write(env, writes, { operation: 'op-1' })).written, true);
  const again = await restart(t, env);
  await rm(join(env.state, 'files', env.id, RUNTIME_FILE));
  await person(again, [update('elements/e3', { text: '取消了' })]);
  assert.equal((await write(again, writes, { operation: 'op-1' })).written, true);
  const refused = await write(again, [update('elements/e2', { x: 5 }, hash)]);
  assert.deepEqual([refused.written, refused.basis], [false, null]);
});

test('别的会话重交时记录读不出、下一刻又读得出：重交不把依据往前挪过别人的改动', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const env = await env3(t);
  const hash = (await read(env)).elements.find((one) => one.id === 'e2').hash;
  await person(env, [update('elements/e3', { text: '取消了' })]);
  // 这次新建时记录读不出来（没有依据，照样写得进）。
  const again = await restart(t, env);
  const restore = failRead(join(env.state, 'files', env.id, RUNTIME_FILE));
  const writes = [add('a1')];
  try {
    assert.equal((await write(again, writes, { operation: 'op-1' })).written, true);
  } finally {
    restore();
  }
  // 盘上那份（依据还是版本 1）又读得出来了，同一编号重交。
  const third = await restart(t, again);
  assert.equal((await write(third, writes, { operation: 'op-1' })).written, true);
  const refused = await write(third, [update('elements/e2', { x: 5 }, hash)]);
  assert.deepEqual([refused.written, refused.stale], [false, true]);
});

test('记录写不进盘：内存里那份照样核对；缓存释放或重启之后当没有记录，重读一遍', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const env = await env3(t);
  let release;
  const runtime = createRuntime({ state: env.state, buffer: { onRelease: (listener) => (release = listener), version: env.buffer.version, snapshot: env.buffer.snapshot } });
  const restore = failRename(join(env.state, 'files', env.id, RUNTIME_FILE));
  try {
    await runtime.read(env.id, 's1', 1);
    assert.equal((await runtime.basisOf(env.id, 's1'))?.version, 1);
    await release(env.id);
    assert.equal(await runtime.basisOf(env.id, 's1'), null);
  } finally {
    restore();
  }
});

// ---- 提交（第 4.5、5.1 节）----

const INFO = { id: 'pr-1', title: '间距', session: 's1', item: null };
function commitEnv(env, entries = { 'pr-1': INFO }, { failing = false, get = async (id, proposal) => entries[proposal] ?? null } = {}) {
  const adopted = [];
  const proposals = {
    get,
    adopted: async (id, proposal) => {
      adopted.push(proposal);
      if (failing) throw new Error('记不下');
    },
  };
  const handler = filesHandler(env.buffer, env.comments, env.state, { proposals });
  const svc = async (method, path, body) => answer(await request(handler, method, path, body));
  return { adopted, svc, commit: (body) => svc('POST', `/files/${env.id}/commit`, body) };
}
const body = (version, operation, writes, more = {}) => ({ session: 's9', basis: { kind: 'artifact', version }, operation, writes, ...more });
const adopt = (version, operation, writes, more = {}) => body(version, operation, writes, { proposal: 'pr-1', inputs: { gap: 24 }, ...more });
const move = (x) => [update('elements/e3', { x })];

test('提交：记为人，回执写明版本、改了哪些、方案和取值；版本列表和读某一版带着它们，不和前后的改动合成一条；查得回，重启后也查得回', async (t) => {
  const env = await env3(t);
  const { commit, adopted } = commitEnv(env);
  await person(env, move(10), 's9');
  const big = 'x'.repeat(9000);
  const inputs = { gap: 24, note: big };
  const { status, body: receipt } = await commit(adopt(2, 'c-1', move(20), { inputs }));
  assert.equal(status, 200);
  assert.deepEqual({ ...receipt, at: null }, { operation: 'c-1', version: 3, at: null, actor: 'person', session: 's9', changed: ['elements/e3'], proposal: { id: 'pr-1', title: '间距' }, inputs });
  assert.deepEqual(adopted, ['pr-1']);
  await person(env, move(30), 's9');
  const { versions } = await env.call('versions', { file: FILE });
  assert.deepEqual(versions.slice(0, 3).map((line) => [line.version, line.actor, line.operation, line.proposal?.id]), [[4, 'person', undefined, undefined], [3, 'person', 'c-1', 'pr-1'], [2, 'person', undefined, undefined]]);
  assert.deepEqual(versions[1].inputs, inputs);
  assert.equal('operation' in versions[0], false);
  const one = await env.call('versions', { file: FILE, version: 3 });
  assert.deepEqual([one.operation, one.proposal, one.inputs], ['c-1', { id: 'pr-1', title: '间距' }, inputs]);
  const view = await env.svc('POST', `/files/${env.id}/history`, { session: 's1', scope: 'all' });
  const line = view.body.versions.find((entry) => entry.version === 3);
  assert.deepEqual([line.operation, line.proposal, line.inputs], ['c-1', { id: 'pr-1', title: '间距' }, inputs]);
  const again = await restart(t, env);
  const found = await again.svc('GET', `/files/${again.id}/operations/c-1`);
  assert.deepEqual(found.body, receipt);
  assert.equal((await again.svc('GET', `/files/${again.id}/operations/c-2`)).status, 404);
});

test('提交的依据要和现在的版本完全相等：别人改过、还没合并的外部改动都回 409 stale 带 current，什么都不写', async (t) => {
  const env = await env3(t);
  const { commit, adopted, svc } = commitEnv(env);
  await person(env, move(10), 's9');
  const first = await commit(adopt(1, 'c-1', move(20)));
  assert.deepEqual([first.status, first.body.error.code, first.body.error.current], [409, 'stale', 2]);
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e2').text = '外部改的';
  });
  const second = await commit(adopt(2, 'c-1', move(20)));
  assert.deepEqual([second.body.error.code, second.body.error.current], ['stale', 3]);
  assert.equal((await docOf(env, 'elements/e3')).x, 10);
  assert.deepEqual(adopted, []);
  assert.equal((await svc('GET', `/files/${env.id}/operations/c-1`)).status, 404);
  assert.equal((await commit(adopt(3, 'c-1', move(20)))).status, 200, '拿现在的版本重算后，同一个编号可以再交');
});

test('提交的重交：回答原来的回执、不重复写；同时发两次也只写一次；通知采纳出错不让提交失败', async (t) => {
  const env = await env3(t);
  t.mock.method(console, 'warn', () => {});
  const { commit, adopted } = commitEnv(env, { 'pr-1': INFO }, { failing: true });
  const request1 = adopt(1, 'c-1', move(20));
  const both = await Promise.all([commit(request1), commit(request1)]);
  const notified = adopted.length;
  assert.ok(notified >= 1);
  assert.deepEqual(both.map((one) => one.status), [200, 200]);
  assert.deepEqual(both[0].body, both[1].body);
  assert.equal(await versionOf(env), 2);
  await person(env, move(99), 's9');
  assert.deepEqual((await commit(request1)).body, both[0].body);
  assert.equal((await docOf(env, 'elements/e3')).x, 99);
  assert.equal(adopted.length, notified, '认出来的重交不再通知');
  assert.equal((await commit(adopt(1, 'c-1', move(21)))).body.error.code, 'operation_reused');
});

/** 发一次提交，等到模块读完它的正文（编号读到了才认得）。 */
const arrive = async (sending) => (await new Promise((resolve) => setTimeout(resolve, 20)), { sending });
/** 一直没有结果。 */
const pending = async (promise) => (await Promise.race([promise.then(() => 'done'), new Promise((resolve) => setTimeout(resolve, 60, 'pending'))])) === 'pending';

for (const [where, stick] of [
  // 进队列之前：认过重交，正在取面板。
  ['取面板', (env, gate) => ({ get: async () => (await gate, INFO) })],
  // 排在批注的队列里；不带方案的排在这个文件的队列里。
  ['批注的队列', (env, gate) => (env.comments.exclusive(env.id, () => gate), {})],
  ['文件的队列', (env, gate) => (env.buffer.write(env.id, [update('elements/e4', { x: 5 })], { actor: 'person', check: async () => { await gate; throw new Error('不写'); } }).catch(() => {}), { plain: true })],
]) {
  test(`查回执：同一编号的提交卡在${where}，等到有了结果才回答，写成了给回执、被拒了才是 not_found；别的编号不等`, async (t) => {
    const env = await env3(t);
    for (const [operation, version, status] of [['c-1', 1, 200], ['c-2', 9, 409]]) {
      const gate = Promise.withResolvers();
      const { plain, ...options } = stick(env, gate.promise);
      const { commit, svc } = commitEnv(env, undefined, options);
      const ask = (one) => svc('GET', `/files/${env.id}/operations/${one}`);
      const { sending } = await arrive(commit((plain ? body : adopt)(version, operation, move(20))));
      const asked = ask(operation);
      assert.ok(await pending(asked), '提交还没有结果就回答了');
      assert.equal((await ask('c-3')).status, 404);
      gate.resolve();
      const [done, answered] = [await sending, await asked];
      assert.equal(done.status, status);
      if (status === 200) assert.deepEqual(answered, done);
      else assert.deepEqual([answered.status, answered.body.error.code], [404, 'not_found']);
    }
  });
}

test('查回执：同一编号两次重交叠着，一次有了结果还不够，都做完才回答', async (t) => {
  const env = await env3(t);
  const gates = [Promise.withResolvers(), Promise.withResolvers()];
  const waits = gates.map(({ promise }) => promise);
  const { commit, svc } = commitEnv(env, undefined, { get: () => waits.shift() ?? INFO });
  const both = [];
  for (let time = 0; time < 2; time += 1) both.push((await arrive(commit(adopt(1, 'c-1', move(20))))).sending);
  const asked = svc('GET', `/files/${env.id}/operations/c-1`);
  gates[0].resolve(null);
  assert.equal((await both[0]).status, 404);
  assert.ok(await pending(asked), '还有一次没做完就回答了');
  gates[1].resolve(INFO);
  assert.equal((await both[1]).status, 200);
  assert.deepEqual((await asked).body, (await both[1]).body);
});

test('查回执：等的时候模块关了，以 unavailable 回答，不挂着；重启后只看版本记录', async (t) => {
  const env = await env3(t);
  const gate = Promise.withResolvers();
  const { commit, svc } = commitEnv(env, undefined, { get: async () => (await gate.promise, INFO) });
  const ask = () => svc('GET', `/files/${env.id}/operations/c-1`);
  const { sending } = await arrive(commit(adopt(1, 'c-1', move(20))));
  const asked = ask();
  assert.ok(await pending(asked));
  const again = await restart(t, env);
  assert.deepEqual([(await asked).status, (await asked).body.error.code], [503, 'unavailable']);
  assert.equal((await ask()).body.error.code, 'unavailable', '关了之后来问的，那次还没有结果');
  assert.equal((await commitEnv(again).svc('GET', `/files/${env.id}/operations/c-1`)).body.error.code, 'not_found');
  gate.resolve();
  assert.equal((await sending).body.error.code, 'unavailable');
  assert.equal(await versionOf(again), 1);
});

test('提交取值和现在一样：文件不变、不产生版本，回执照记', async (t) => {
  const env = await env3(t);
  const { commit, adopted, svc } = commitEnv(env);
  const x = (await docOf(env, 'elements/e3')).x;
  const { status, body: receipt } = await commit(adopt(1, 'c-1', move(x)));
  assert.deepEqual([status, receipt.version, receipt.changed], [200, 1, []]);
  assert.equal(adopted.length, 1);
  assert.deepEqual((await svc('GET', `/files/${env.id}/operations/c-1`)).body, receipt);
});

/** 同一次提交问四遍：当场的回执、同号重交、按编号查、重启后再查和再交。四条路要给一样的回执，回答当场那份。 */
async function fourWays(t, env, commit, svc, request1) {
  const first = await commit(request1);
  assert.equal(first.status, 200);
  const path = `/files/${env.id}/operations/${request1.operation}`;
  const answers = { 同号重交: await commit(request1), 按编号查: await svc('GET', path) };
  const again = await restart(t, env);
  const later = commitEnv(again);
  answers.重启后按编号查 = await later.svc('GET', path);
  answers.重启后同号重交 = await later.commit(request1);
  for (const [way, one] of Object.entries(answers)) assert.deepEqual([way, one.body], [way, first.body]);
  return first.body;
}

// 一批里来回改过、最后和整批之前一样的文档不算改过。另带一处真的改动，这一批才算一个版本。
const BIG = '长'.repeat(3000); // 版本记录里这么长的字符串另存，读回来比的是引用
for (const [name, bounce] of [
  ['改了又改回', (before) => [update('elements/e3', { x: before.x + 1 }), update('elements/e3', { x: before.x })]],
  ['新建又删掉', () => [add('a1'), { op: 'delete', path: 'elements/a1' }]],
  ['删掉又原样建回', (before) => [{ op: 'delete', path: 'elements/e3' }, { op: 'set', path: 'elements/e3', data: before }]],
  ['带大段内容的删掉又原样建回', (before, big) => [{ op: 'delete', path: 'elements/big' }, { op: 'set', path: 'elements/big', data: big }]],
]) {
  test(`回执的 changed 只列整批前后不一样的（${name}）：当场、同号重交、按编号查、重启后都一样`, async (t) => {
    const env = await env3(t);
    await person(env, [add('big', BIG)], 's9');
    const writes = [...bounce(await docOf(env, 'elements/e3'), await docOf(env, 'elements/big')), update('elements/e4', { x: 7 })];
    const { commit, svc } = commitEnv(env);
    const receipt = await fourWays(t, env, commit, svc, body(await versionOf(env), 'c-net', writes));
    assert.deepEqual([receipt.version, receipt.changed], [3, ['elements/e4']]);
  });
}

// 反过来：经过中间值、最后确实变了的要列出来。
test('回执的 changed：同一个文档在一批里写了两次、最后和原来不一样的要列出来：当场、同号重交、按编号查、重启后都一样', async (t) => {
  const env = await env3(t);
  const { x } = await docOf(env, 'elements/e3');
  const { commit, svc } = commitEnv(env);
  const receipt = await fourWays(t, env, commit, svc, body(1, 'c-twice', [...move(x + 1), ...move(x + 2), update('elements/e4', { x: 7 })]));
  assert.deepEqual([receipt.version, receipt.changed], [2, ['elements/e3', 'elements/e4']]);
});

test('提交的拒绝：锁着的元素、没有注入方案存储、没有这个方案、写法不对', async (t) => {
  const env = await env3(t);
  const { commit } = commitEnv(env);
  await person(env, [update('elements/e3', { locked: true })], 's9');
  const locked = await commit(adopt(2, 'c-1', [update('elements/e4', { x: 1 }), ...move(20)]));
  assert.deepEqual([locked.status, locked.body.error.code], [409, 'locked']);
  assert.equal(await versionOf(env), 2);
  assert.equal((await env.svc('POST', `/files/${env.id}/commit`, adopt(2, 'c-2', move(1)))).body.error.code, 'not_found');
  assert.equal((await commit(adopt(2, 'c-3', move(1), { proposal: 'pr-none' }))).status, 404);
  for (const bad of [{ basis: 2 }, { operation: '../x' }, { operation: undefined }, { writes: null }, { proposal: undefined }]) {
    assert.equal((await commit({ ...adopt(2, 'c-4', move(1)), ...bad })).body.error.code, 'invalid', JSON.stringify(bad));
  }
  // 不带方案的提交：就是一次核对依据的人的写入，锁不拦。
  const plain = await commit(body(2, 'c-5', move(5)));
  assert.deepEqual([plain.status, plain.body.proposal, plain.body.changed], [200, undefined, ['elements/e3']]);
});

test('采纳的方案删掉一个元素、接在它上面的箭头锁着：整批不写、回 locked，白板和版本记录都没变', async (t) => {
  const env = await env3(t);
  const arrow = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.data.type === 'arrow');
  await person(env, [update(arrow.path, { locked: true })], 's9');
  const before = { version: await versionOf(env), documents: (await env.buffer.snapshot(env.id)).documents, lines: await readOps(env.state, env.id) };
  const { commit, adopted, svc } = commitEnv(env);
  // 同一批里还改一个无关的元素：也不写。
  const other = before.documents.find((doc) => doc.path.startsWith('elements/') && doc.data.type !== 'arrow' && ![arrow.data.from, arrow.data.to].includes(doc.path.slice('elements/'.length)));
  const refused = await commit(adopt(before.version, 'c-1', [{ op: 'delete', path: `elements/${arrow.data.from}` }, update(other.path, { x: 1 })]));
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'locked']);
  assert.deepEqual({ version: await versionOf(env), documents: (await env.buffer.snapshot(env.id)).documents, lines: await readOps(env.state, env.id) }, before);
  assert.deepEqual(adopted, []);
  assert.equal((await svc('GET', `/files/${env.id}/operations/c-1`)).status, 404);
});

test('方案归到某条交办：版本记在这一条上；这一条撤回了、批注账读不了，都不拦人的采纳', async (t) => {
  const env = await env3(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  const { commit } = commitEnv(env, { 'pr-1': { ...INFO, item } });
  const first = await commit(adopt(1, 'c-1', move(20)));
  assert.deepEqual([first.status, first.body.item], [200, item]);
  assert.equal((await env.call('versions', { file: FILE })).versions[0].item, item);
  assert.equal((await env.comments.items(env.id)).items[0].state, 'processing');
  const other = await handOut(env, 'e4');
  await env.comments.withdraw(env.id, { session: 's1', item: `${other.id}#1` });
  const withdrawn = commitEnv(env, { 'pr-1': { ...INFO, item: `${other.id}#1` } });
  assert.equal((await withdrawn.commit(adopt(2, 'c-2', move(21)))).status, 200);
  assert.equal((await env.comments.items(env.id)).items.find((one) => one.thread === other.id).state, 'withdrawn');
  await writeFile(join(env.state, 'files', env.id, 'comments.json'), '{');
  assert.equal((await commit(adopt(3, 'c-3', move(22)))).status, 200);
});

test('version 带给视图：快照、change 事件（含外部改动）、写入回执；事件里的号可以直接当提交依据', async (t) => {
  const env = await env3(t);
  const { commit, svc } = commitEnv(env);
  const controller = new AbortController();
  const handler = filesHandler(env.buffer, env.comments, env.state);
  const stream = readEvents(await request(handler, 'GET', `/files/${env.id}/events`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  assert.equal((await svc('GET', `/files/${env.id}/snapshot`)).body.version, 1);
  const written = await env.svc('POST', `/files/${env.id}/write`, { writes: move(10), session: 's9' });
  assert.equal(written.body.version, 2);
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e2').text = '外部改的';
  });
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await waitFor(() => stream.events.filter((event) => event.type === 'change').length >= 2, '两个 change 事件');
  const changes = stream.events.filter((event) => event.type === 'change');
  assert.deepEqual(changes.map((event) => [event.actor, event.version]), [['person', 2], ['external', 3]]);
  assert.equal((await commit(adopt(changes.at(-1).version, 'c-1', move(30)))).status, 200);
});

// ---- 采纳告知 ----

test('给出方案的会话下一次读写时被告知采纳了哪个、取值、第几版；听过就不再说，没确认就重启会再说；别的会话看到「人采纳了某方案」', async (t) => {
  let env = await env3(t);
  await read(env);
  await read(env, 's2');
  const { commit } = commitEnv(env);
  assert.equal((await commit(adopt(1, 'c-1', move(20)))).status, 200);
  const other = await read(env, 's2');
  assert.equal('adoptNotice' in other, false);
  assert.deepEqual(other.changeNotice.others.map(({ actor, proposal }) => [actor, proposal]), [['person', { id: 'pr-1', title: '间距' }]]);
  assert.match(other.changeNotice.message, /采纳了方案「间距」/);
  const told = await write(env, [add('a1')]);
  assert.equal(told.stale, true, '人采纳了，手里的依据不成立');
  assert.deepEqual(told.adoptNotice.adopted.map(({ proposal, inputs, version, operation, changed }) => [proposal.id, inputs, version, operation, changed]), [['pr-1', { gap: 24 }, 2, 'c-1', ['elements/e3']]]);
  assert.match(told.adoptNotice.message, /你的方案「间距」.*24.*版本 2/);
  // 还没有下一次调用确认收到：重启后再说一次。
  env = await restart(t, env);
  assert.equal((await read(env)).adoptNotice.total, 1);
  assert.equal('adoptNotice' in await read(env), false);
  env = await restart(t, env);
  assert.equal('adoptNotice' in await read(env), false);
});

test('改动组很多时，人采纳方案的那一组不被挤掉', async (t) => {
  const env = await env3(t);
  const sessions = Array.from({ length: 8 }, (_, i) => `w${i}`);
  await read(env);
  for (const session of sessions) await env.buffer.write(env.id, [add(session)], { actor: 'agent', session });
  const { commit } = commitEnv(env);
  assert.equal((await commit(adopt(await versionOf(env), 'c-1', move(20)))).status, 200);
  const { changeNotice } = await read(env);
  assert.equal(changeNotice.truncated, true);
  assert.equal(changeNotice.others.filter((group) => group.proposal?.id === 'pr-1').length, 1);
});

// ---- 别的格式 ----

async function textEnv(t) {
  const env = await setup();
  const name = 'notes.fake.txt';
  await writeFile(join(env.workspace, name), '第一行\n');
  env.mock.threads.s2 = workspaceOf(env.workspace);
  const options = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...options });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: name });
  const runtime = runtimeFor(buffer, env.state);
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  const text = async () => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;
  const set = (value) => [{ op: 'set', path: TEXT_PATH, data: { text: value } }];
  const agent = (value, more = {}) => comments.agentWrite(id, set(value).map((one) => ({ ...one, ...(more.ifMatch ? { ifMatch: more.ifMatch } : {}) })), { session: 's1', ...(more.operation ? { operation: more.operation } : {}) });
  const hash = async () => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).sha256;
  return { ...env, name, buffer, comments, runtime, id, call, text, set, agent, hash };
}

test('文本：读过之后人改了，助手的写入以 stale 拒绝；重读后写成；同一编号重交回答原来的结果', async (t) => {
  const env = await textEnv(t);
  await env.runtime.snapshot(env.id, { session: 's1' });
  await env.buffer.write(env.id, env.set('人改的\n'), { actor: 'person', session: 's1' });
  await assert.rejects(env.agent('助手\n', { ifMatch: await env.hash() }), { code: 'stale', basis: 1, current: 2 });
  assert.equal(await env.text(), '人改的\n');
  await env.runtime.snapshot(env.id, { session: 's1' });
  const ifMatch = await env.hash();
  const first = await env.agent('助手\n', { ifMatch, operation: 't-1' });
  assert.equal(first.receipt.version, 3);
  await env.buffer.write(env.id, env.set('人又改\n'), { actor: 'person', session: 's1' });
  assert.equal((await env.agent('助手\n', { ifMatch, operation: 't-1' })).receipt.version, 3);
  assert.equal(await env.text(), '人又改\n');
});

test('文本：提交、查回执、版本列表、采纳告知走同一套', async (t) => {
  const env = await textEnv(t);
  const handler = filesHandler(env.buffer, env.comments, env.state, { proposals: { get: async () => ({ ...INFO, title: '换一段' }), adopted: async () => {} } });
  const svc = async (method, path, payload) => answer(await request(handler, method, path, payload));
  const payload = body(1, 'c-1', env.set('采纳的\n'), { proposal: 'pr-1', inputs: { tone: '短' } });
  const { status, body: receipt } = await svc('POST', `/files/${env.id}/commit`, payload);
  assert.deepEqual([status, receipt.version, receipt.changed], [200, 2, [TEXT_PATH]]);
  assert.equal(await env.text(), '采纳的\n');
  assert.deepEqual((await svc('GET', `/files/${env.id}/operations/c-1`)).body, receipt);
  const { versions } = await env.call('versions', { file: env.name });
  assert.deepEqual([versions[0].operation, versions[0].proposal.title, versions[0].inputs], ['c-1', '换一段', { tone: '短' }]);
  assert.equal((await env.runtime.adoptions(env.id, 's1')).length, 1);
  assert.equal((await env.runtime.adoptions(env.id, 's2')).length, 0);
});

// 这种格式整份只有一个文档：一批里来回改、最后没变，就不产生版本。
for (const [name, bounce] of [
  ['改了又改回', (set) => [...set('中间的样子\n'), ...set('第一行\n')]],
  ['删掉又原样建回', (set) => [{ op: 'delete', path: TEXT_PATH }, ...set('第一行\n')]],
]) {
  test(`文本：${name}，回执的 changed 为空、版本号不动：当场、同号重交、按编号查、重启后都一样`, async (t) => {
    const env = await textEnv(t);
    const payload = body(1, 'c-net', bounce(env.set));
    const ask = async (buffer, method, path, data) => answer(await request(filesHandler(buffer, env.comments, env.state), method, path, data));
    const first = await ask(env.buffer, 'POST', `/files/${env.id}/commit`, payload);
    assert.deepEqual([first.status, first.body.version, first.body.changed], [200, 1, []]);
    const path = `/files/${env.id}/operations/c-net`;
    assert.deepEqual((await ask(env.buffer, 'POST', `/files/${env.id}/commit`, payload)).body, first.body);
    assert.deepEqual((await ask(env.buffer, 'GET', path)).body, first.body);
    await env.buffer.close();
    const again = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
    t.after(() => again.close().catch(() => {}));
    await again.open({ session: 's1', path: env.name });
    assert.deepEqual((await ask(again, 'GET', path)).body, first.body);
    assert.deepEqual((await ask(again, 'POST', `/files/${env.id}/commit`, payload)).body, first.body);
  });
}
