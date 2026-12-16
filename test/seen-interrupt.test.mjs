// 读取位置不漏告知：进程在任何时刻退出、写盘在任何一步失败，重开后都不能漏告知（重复告知可以）。规则见 docs/module-api.md 第 13 节「中断点」。
// 「杀进程」的做法：记下那一刻磁盘上的 seen.json，关掉缓冲层之后把它写回去（关闭时顺带写的那一次等于没发生），再重开。
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_SEEN, SEEN_FILE, buildSeen, checkSeen, createSeen, readSeen, seenFor } from '../plugin/lib/seen.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { tempDir, workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const update = (path, patch) => ({ op: 'update', path, patch });
const person = (env, session, writes) => env.buffer.write(env.id, writes, { actor: 'person', session });
const seenPath = (env) => join(env.state, 'files', env.id, SEEN_FILE);
const settled = (env) => seenFor(env.buffer, env.state).settled();
const diskVersion = async (env, session = 's1') => (await readSeen(env.state, env.id)).agents.get(session)?.version;
const told = (read) => read.changeNotice?.others.flatMap((one) => one.elements.ids) ?? [];
/** 杀进程：关掉缓冲层（它顺带写的那一次作废：磁盘恢复成 `disk`），再用同一个工作目录和状态目录重开。 */
async function kill(env, disk) {
  await env.buffer.close();
  await settled(env);
  if (disk === null) await rm(seenPath(env), { force: true });
  else await writeFile(seenPath(env), disk);
  return startEnv({ lib, workspace: env.workspace, state: env.state, threads: Object.fromEntries(['s1', 's2', 's3'].map((session) => [session, workspaceOf(env.workspace)])) });
}

// 场景：S1 读到版本 1，人写出版本 2，S1 再读（告知「人改了 e3」）。
async function delivered(t) {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: '人改的' })]);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(told(read), ['e3']);
  return env;
}

test('可中断点 1/2：告知算出之后、结果返回之前和之后、助手下一次调用之前退出：磁盘上的位置没有前移，重开后再告知一次（重复，不漏）', async (t) => {
  let env = await delivered(t);
  assert.equal(await diskVersion(env), 1, '返回的那一刻落盘的还是告知之前的位置');
  const disk = await readFile(seenPath(env), 'utf8');
  await env.call('read', { file: FILE }, 's3'); // 别的读者的调用不算 s1 的确认
  await settled(env);
  assert.equal(await diskVersion(env), 1);
  env = await kill(env, disk);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual(told(await env.call('read', { file: FILE })), ['e3'], '重开后没漏');
});

test('可中断点 3：助手的下一次调用到达（上一个结果收到了）：位置在后台落盘，之后退出不再重复', async (t) => {
  let env = await delivered(t);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '没有别的改动：不附告知');
  await settled(env);
  assert.equal(await diskVersion(env), 2);
  const disk = await readFile(seenPath(env), 'utf8');
  env = await kill(env, disk);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false);
});

test('可中断点 3 之后：确认之后的读不再写盘；没有别人改动时结果逐字节不变（第一次除外）', async (t) => {
  const env = await delivered(t);
  await env.call('read', { file: FILE });
  await settled(env);
  const bytes = await readFile(seenPath(env), 'utf8');
  const first = await env.call('read', { file: FILE });
  for (let n = 0; n < 3; n += 1) assert.equal(JSON.stringify(await env.call('read', { file: FILE })), JSON.stringify(first));
  await settled(env);
  assert.equal(await readFile(seenPath(env), 'utf8'), bytes);
  assert.deepEqual(Object.keys(first), ['file', 'title', 'meta', 'elements']);
});

test('可中断点 4：确认之后的后台写盘写到一半退出（临时文件留在目录里，seen.json 是旧的）：重开照常，重复告知，不漏', async (t) => {
  let env = await delivered(t);
  const disk = await readFile(seenPath(env), 'utf8');
  await writeFile(`${seenPath(env)}.0123456789ab.tmp`, '{"v":1,"agents":{"s1":{"vers');
  env = await kill(env, disk);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual(told(await env.call('read', { file: FILE })), ['e3']);
  assert.equal((await readdir(join(env.state, 'files', env.id))).includes(SEEN_FILE), true);
});

test('可中断点 5：确认之后的后台写盘失败：磁盘上还是旧位置（重开后重复告知）；进程还活着时不重复', async (t) => {
  let env = await delivered(t);
  const disk = await readFile(seenPath(env), 'utf8');
  await rm(seenPath(env));
  await mkdir(seenPath(env)); // 位置文件的位置被目录占了：写不进
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '内存里的位置已经前移');
  await settled(env);
  assert.ok(warnings.length > 0);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '活着时不重复');
  await rm(seenPath(env), { recursive: true });
  env = await kill(env, disk);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual(told(await env.call('read', { file: FILE })), ['e3']);
});

test('可中断点 6：缓冲层关闭（有告知还没被确认）时顺带写的是告知之前的位置：优雅退出也不漏', async (t) => {
  let env = await delivered(t);
  env = await kill(env, await readFile(seenPath(env), 'utf8'));
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual(told(await env.call('read', { file: FILE })), ['e3']);
  // 关闭前已经确认过的：关闭时写的是新位置，不重复。
  await env.call('read', { file: FILE });
  await env.buffer.close();
  await settled(env);
  assert.equal(await diskVersion(env), 2);
});

test('可中断点 7：别的读者写盘（第一次出现、前移）时，带上的 s1 仍是告知之前的位置', async (t) => {
  const env = await delivered(t);
  await env.call('read', { file: FILE }, 's2'); // s2 第一次出现：写盘
  assert.equal(await diskVersion(env, 's2'), 2);
  assert.equal(await diskVersion(env, 's1'), 1);
  await env.buffer.close();
  await settled(env);
  assert.equal(await diskVersion(env, 's1'), 1);
});

test('可中断点 8：缓冲层释放文件（空闲）时：有没确认的告知写的是前移之前的位置，缓存留着，下一次调用确认后落盘', async () => {
  const state = await tempDir('coda-artifacts-seen-');
  const id = 'a'.repeat(24);
  await mkdir(join(state, 'files', id), { recursive: true });
  const listeners = [];
  const seen = createSeen({ state, buffer: { onRelease: (listener) => listeners.push(listener) } });
  const disk = async () => (await readSeen(state, id)).agents.get('s1')?.version;
  await seen.step(id, 'agents', 's1', () => ({ to: 1, persist: true }));
  await seen.step(id, 'agents', 's1', () => ({ to: 5, told: true }));
  listeners.forEach((listener) => listener(id));
  await seen.settled();
  assert.equal(await disk(), 1, '释放时写的是 hold');
  assert.equal(await seen.get(id, 'agents', 's1'), 5, '进程活着：位置在内存里，不重复告知');
  await seen.step(id, 'agents', 's1', () => ({}));
  await seen.settled();
  assert.equal(await disk(), 5, '确认之后落盘');
  // 连续告知：每个告知都要等下一次调用才落盘。
  await seen.step(id, 'agents', 's1', () => ({ to: 7, told: true }));
  await seen.step(id, 'agents', 's1', () => ({ to: 9, told: true })); // 这一步的到达确认了 7，9 还在等
  await seen.settled();
  assert.equal(await disk(), 7);
});

test('可中断点 9：算告知的中途出错（fn 抛错）、新位置不合法：内存和磁盘都不动', async () => {
  const state = await tempDir('coda-artifacts-seen-');
  const id = 'a'.repeat(24);
  await mkdir(join(state, 'files', id), { recursive: true });
  const seen = createSeen({ state, buffer: {} });
  await seen.step(id, 'agents', 's1', () => ({ to: 3, persist: true }));
  await assert.rejects(seen.step(id, 'agents', 's1', () => {
    throw new Error('算到一半出错');
  }), /算到一半/);
  await assert.rejects(seen.step(id, 'agents', 's1', () => ({ to: -1, persist: true })), TypeError);
  await assert.rejects(seen.step(id, 'agents', 's1', () => ({ to: 1.5, told: true })), TypeError);
  assert.equal(await seen.get(id, 'agents', 's1'), 3);
  assert.equal((await readSeen(state, id)).agents.get('s1').version, 3);
});

test('视图前移写盘失败：内存里的位置回到失败之前，之后读到的和失败前一致（含只在内存的助手位置）', async (t) => {
  const env = await baselineEnv(t);
  const post = (body) => env.svc('POST', `/files/${env.id}/seen`, body);
  const get = () => env.svc('GET', `/files/${env.id}/changes?session=v1`);
  await post({ session: 'v1', version: 1 });
  await env.call('read', { file: FILE }); // s1 第一次出现
  await person(env, 'v2', [update('elements/e3', { text: '别人改的' })]);
  await env.buffer.write(env.id, [update('elements/e4', { text: '助手自己写的' })], { actor: 'agent', session: 's1' }); // 只越过自己的改动：只在内存
  await env.call('read', { file: FILE }); // s1 位置前移（有别人的告知，未确认）
  const before = await get();
  assert.equal(before.body.since, 1);
  await rm(seenPath(env));
  await mkdir(seenPath(env));
  const failed = await post({ session: 'v1', version: 3 });
  assert.equal(failed.status, 500);
  const after = await get();
  assert.deepEqual(after.body, before.body, '失败之后读到的位置和失败前一致');
  assert.equal(after.body.since, 1);
  await rm(seenPath(env), { recursive: true });
  assert.deepEqual((await post({ session: 'v1', version: 3 })).body, { since: 3, current: 3 }, '能写了就前移');
});

test('并发的 POST /seen 不让位置倒退：版本头在串行的一步里读，排在后面的请求看到的是它执行时最新的版本头', async (t) => {
  const env = await baselineEnv(t);
  const post = (body) => env.svc('POST', `/files/${env.id}/seen`, body);
  const store = seenFor(env.buffer, env.state);
  const position = async () => (await readSeen(env.state, env.id)).views.get('v1').version;
  await post({ session: 'v1', version: 1 });
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const blocker = store.step(env.id, 'agents', 'gate', () => gate); // 占住这个文件的队列
  const older = post({ session: 'v1' }); // 不给 version：取版本头，排在队里
  await person(env, 'v2', [update('elements/e3', { text: '版本 2' })]); // 队里等着的时候写出了版本 2
  release({});
  await blocker;
  assert.deepEqual((await older).body, { since: 2, current: 2 }, '排队的旧请求执行时看到的版本头是 2，不是它发出时的 1');
  assert.equal(await position(), 2);
  // 位置已经是 2：一个晚到的、版本号比它小的请求不动位置，也不把位置退回去。
  assert.deepEqual((await post({ session: 'v1', version: 1 })).body, { since: 2, current: 2 });
  assert.equal(await position(), 2);
  // 并发乱序多轮：位置只前不后，最后等于最新的版本头。
  let last = 2;
  for (let n = 0; n < 10; n += 1) {
    await person(env, 'v2', [update('elements/e3', { text: `再改 ${n}` })]);
    const head = (await env.svc('GET', `/files/${env.id}/changes?session=v9`)).body.current;
    const answers = await Promise.all([post({ session: 'v1' }), post({ session: 'v1', version: last }), post({ session: 'v1', version: 1 })]);
    for (const answer of answers) assert.equal(answer.status, 200);
    const now = await position();
    assert.ok(now >= last, `位置倒退了：${last} → ${now}`);
    assert.equal(now, head);
    last = now;
  }
});

test('超过上限淘汰：同一毫秒也确定地丢最早写入的，留下最新的；落盘的 seq 记写入先后，重载后继续往上加', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-01T00:00:00.000Z') }); // 时间不动：所有 at 相同
  const state = await tempDir('coda-artifacts-seen-');
  const id = 'a'.repeat(24);
  await mkdir(join(state, 'files', id), { recursive: true });
  const seen = createSeen({ state, buffer: {} });
  for (let n = 0; n < MAX_SEEN + 5; n += 1) await seen.step(id, 'agents', `r${String(n).padStart(3, '0')}`, () => ({ to: n, persist: true }));
  const read = await readSeen(state, id);
  assert.equal(read.agents.size, MAX_SEEN);
  assert.deepEqual([...read.agents.keys()].filter((key) => key < 'r005'), [], '最早写入的 5 个被丢');
  assert.ok(read.agents.has(`r${String(MAX_SEEN + 4).padStart(3, '0')}`), '最新的留着');
  // 重载（seq 从盘上读）之后再加一个：丢的还是最早写入的。
  const again = createSeen({ state, buffer: {} });
  await again.step(id, 'agents', 'later', () => ({ to: 1, persist: true }));
  const next = await readSeen(state, id);
  assert.equal(next.agents.size, MAX_SEEN);
  assert.equal(next.agents.has('r005'), false);
  assert.equal(next.agents.has('r006'), true);
  assert.equal(next.agents.has('later'), true);
  // 纯函数：同时间戳按 seq。
  const entry = { agents: new Map([['a', { version: 1, at: '2026-01-01T00:00:00.000Z', seq: 2, hold: null }], ['b', { version: 1, at: '2026-01-01T00:00:00.000Z', seq: 1, hold: null }]]), views: new Map() };
  assert.doesNotThrow(() => checkSeen(buildSeen(entry)));
  const many = { agents: new Map(Array.from({ length: MAX_SEEN + 1 }, (_, n) => [`k${n}`, { version: 1, at: '2026-01-01T00:00:00.000Z', seq: MAX_SEEN - n, hold: null }])), views: new Map() };
  assert.equal('k0' in buildSeen(many).agents, true);
  assert.equal(`k${MAX_SEEN}` in buildSeen(many).agents, false, 'seq 最小的（最早写入的）被丢，不论键的顺序');
});
