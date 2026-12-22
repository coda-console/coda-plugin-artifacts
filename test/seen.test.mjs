// 读取位置的存储（plugin/lib/seen.mjs）和改动的计算（plugin/lib/changes.mjs）：字段校验、每条写出路径写出的文件都读得回来、串行、「是不是自己」的判断。
// 白板和文本的端到端场景在 test/change-notice*.test.mjs。字段表见 docs/module-api.md 第 13 节。
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { NOTICE_LIMITS, groupChanges, isMine, noticeBody } from '../plugin/lib/changes.mjs';
import { changeMessage } from '../plugin/lib/notice.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { MAX_SEEN, SEEN_FILE, buildSeen, checkSeen, createSeen, readSeen } from '../plugin/lib/seen.mjs';
import { tempDir, toolName } from './support/mock-coda.mjs';

const AT = '2026-01-01T00:00:00.000Z';
const ID = 'a'.repeat(24);
const good = { v: 1, agents: { s1: { version: 3, at: AT } }, views: { v1: { version: 0, at: AT } } };

// 一个状态目录和一个只有 onRelease 的假缓冲层（释放时调用登记的监听）。
async function store() {
  const state = await tempDir('coda-artifacts-seen-');
  await mkdir(join(state, 'files', ID), { recursive: true });
  const listeners = [];
  const seen = createSeen({ state, buffer: { onRelease: (listener) => listeners.push(listener) } });
  return { state, seen, release: (id = ID) => listeners.forEach((listener) => listener(id)), path: join(state, 'files', ID, SEEN_FILE) };
}
/** 磁盘上的位置文件过校验，而且全新的存储读得回来（关掉重开）。 */
async function assertReadable(env) {
  checkSeen(JSON.parse(await readFile(env.path, 'utf8')));
  const read = await readSeen(env.state, ID);
  assert.equal(read.ok, true);
  return read;
}

test('字段表：合法的形状收下，每一类不合法的都不收', () => {
  assert.equal(checkSeen(structuredClone(good)).v, 1);
  assert.doesNotThrow(() => checkSeen({ v: 1, agents: {}, views: {} }));
  const bad = {
    '不是对象': null,
    '是数组': [],
    'v 缺': { agents: {}, views: {} },
    'v 不是 1': { ...good, v: 2 },
    'agents 缺': { v: 1, views: {} },
    'views 缺': { v: 1, agents: {} },
    'agents 是数组': { ...good, agents: [] },
    '项不是对象': { ...good, agents: { s1: 3 } },
    'version 缺': { ...good, agents: { s1: { at: AT } } },
    'version 是负数': { ...good, agents: { s1: { version: -1, at: AT } } },
    'version 是小数': { ...good, agents: { s1: { version: 1.5, at: AT } } },
    'version 是字符串': { ...good, agents: { s1: { version: '1', at: AT } } },
    'version 超出安全整数': { ...good, agents: { s1: { version: 2 ** 60, at: AT } } },
    'at 缺': { ...good, agents: { s1: { version: 1 } } },
    'at 不是时间': { ...good, agents: { s1: { version: 1, at: 'x' } } },
    '会话是空串': { ...good, views: { '': { version: 1, at: AT } } },
    '会话太长': { ...good, views: { [`${'s'.repeat(201)}`]: { version: 1, at: AT } } },
    '项太多': { ...good, agents: Object.fromEntries(Array.from({ length: MAX_SEEN + 1 }, (_, n) => [`s${n}`, { version: 1, at: AT }])) },
  };
  for (const [name, value] of Object.entries(bad)) assert.throws(() => checkSeen(value), /seen\.json 的结构不对/, name);
  // 会话编号叫 __proto__ 之类也只是普通的键。
  const odd = JSON.parse(`{"v":1,"agents":{"__proto__":{"version":1,"at":"${AT}"}},"views":{}}`);
  assert.doesNotThrow(() => checkSeen(odd));
});

test('读：没有文件、读不了、结构不对都回答 ok: false（区分有没有文件）；合法的读成 Map', async () => {
  const env = await store();
  assert.deepEqual(await readSeen(env.state, ID), { ok: false, damaged: false });
  assert.deepEqual(await readSeen(env.state, 'b'.repeat(24)), { ok: false, damaged: false }, '这个文件的目录都没有');
  await writeFile(env.path, '{坏的');
  assert.deepEqual(await readSeen(env.state, ID), { ok: false, damaged: true });
  await writeFile(env.path, JSON.stringify(good));
  const read = await readSeen(env.state, ID);
  assert.deepEqual([read.ok, [...read.agents], [...read.views]], [true, [['s1', { version: 3, at: AT, seq: 0, hold: null }]], [['v1', { version: 0, at: AT, seq: 0, hold: null }]]]);
});

test('每条写出路径写出的文件都读得回来：第一次出现、告知、视图前移、释放时写盘、修复损坏的、裁剪', async () => {
  const env = await store();
  // 第一次出现：persist
  await env.seen.step(ID, 'agents', 's1', () => ({ to: 4, persist: true }));
  assert.equal((await assertReadable(env)).agents.get('s1').version, 4);
  // 告知过别人的改动：位置前移并写盘
  await env.seen.step(ID, 'agents', 's1', () => ({ to: 9, persist: true, value: '告知了' }));
  assert.equal((await assertReadable(env)).agents.get('s1').version, 9);
  // 视图前移（严格模式）
  await env.seen.step(ID, 'views', 'v1', () => ({ to: 5, persist: true }), { strict: true });
  const both = await assertReadable(env);
  assert.deepEqual([both.agents.get('s1').version, both.views.get('v1').version], [9, 5]);
  // 只越过自己的改动：不写盘；释放时顺带写
  const bytes = await readFile(env.path, 'utf8');
  await env.seen.step(ID, 'agents', 's1', () => ({ to: 12 }));
  assert.equal(await readFile(env.path, 'utf8'), bytes);
  env.release();
  await env.seen.get(ID, 'agents', 's1'); // 排在释放之后
  assert.equal((await assertReadable(env)).agents.get('s1').version, 12);
  // 损坏的文件：下一次前移时换成合法的（不必 persist）
  await writeFile(env.path, '[]');
  await env.seen.step(ID, 'agents', 's2', () => ({ to: 1 }));
  const healed = await assertReadable(env);
  assert.deepEqual([...healed.agents.keys()], ['s2'], '损坏的整份当没有，只有新的这一项');
  // 裁剪：超过上限只留 at 最新的 MAX_SEEN 项，写出的仍然合法
  const many = { agents: new Map(), views: new Map() };
  for (let n = 0; n < MAX_SEEN + 30; n += 1) many.agents.set(`m${n}`, { version: n, at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });
  const built = buildSeen(many);
  assert.equal(Object.keys(built.agents).length, MAX_SEEN);
  assert.equal(built.agents.m0, undefined, '最早的先丢');
  assert.ok(built.agents[`m${MAX_SEEN + 29}`]);
  assert.doesNotThrow(() => checkSeen(built));
  // 带怪键名、emoji 的会话编号照样读得回来
  await env.seen.step(ID, 'views', '会话-😀-__proto__', () => ({ to: 2, persist: true }));
  assert.equal((await assertReadable(env)).views.get('会话-😀-__proto__').version, 2);
  assert.deepEqual((await readdir(join(env.state, 'files', ID))).filter((name) => name.endsWith('.tmp')), [], '没有留下临时文件');
});

test('裁剪：真的写了超过上限个会话，落盘的只留最新的 MAX_SEEN 个，读得回来', async () => {
  const env = await store();
  for (let n = 0; n < MAX_SEEN + 5; n += 1) await env.seen.step(ID, 'agents', `s${n}`, () => ({ to: n, persist: true }));
  const read = await assertReadable(env);
  assert.equal(read.agents.size, MAX_SEEN);
});

test('step：只往前（force 才能退）、没有位置时 null、写盘失败：严格模式抛出、否则只警告并留在内存里', async (t) => {
  const env = await store();
  assert.equal(await env.seen.step(ID, 'agents', 's1', (current) => ({ to: 5, persist: true, value: current })), null);
  assert.equal(await env.seen.step(ID, 'agents', 's1', (current) => ({ to: 3, value: current })), 5);
  assert.equal(await env.seen.get(ID, 'agents', 's1'), 5, '往回的不动');
  assert.equal(await env.seen.step(ID, 'agents', 's1', (current) => ({ to: 2, force: true, persist: true, value: current })), 5);
  assert.equal(await env.seen.get(ID, 'agents', 's1'), 2, 'force 才能退');
  assert.equal((await assertReadable(env)).agents.get('s1').version, 2);
  // 位置文件的位置被目录占了：写不进
  await rm(env.path);
  await mkdir(env.path);
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  await env.seen.step(ID, 'agents', 's1', () => ({ to: 7, persist: true }));
  assert.equal(await env.seen.get(ID, 'agents', 's1'), 7, '留在内存里');
  assert.equal(warnings.length > 0, true);
  await assert.rejects(env.seen.step(ID, 'views', 'v1', () => ({ to: 1, persist: true }), { strict: true }));
});

test('串行：同一个文件上并发的读改写不互相盖掉（每个读者的位置都留下）', async () => {
  const env = await store();
  await Promise.all(Array.from({ length: 40 }, (_, n) => env.seen.step(ID, n % 2 ? 'agents' : 'views', `s${n}`, async () => {
    await new Promise((resolve) => setTimeout(resolve, n % 3));
    return { to: n, persist: true };
  })));
  const read = await assertReadable(env);
  assert.equal(read.agents.size + read.views.size, 40);
  for (let n = 0; n < 40; n += 1) assert.equal((n % 2 ? read.agents : read.views).get(`s${n}`).version, n);
});

test('内存里只留还没写盘的：和磁盘一样的随用随丢，不越积越多', async () => {
  const env = await store();
  await env.seen.step(ID, 'agents', 's1', () => ({ to: 1, persist: true }));
  await writeFile(env.path, JSON.stringify({ ...good, agents: { s1: { version: 8, at: AT } } })); // 外面改了
  assert.equal(await env.seen.get(ID, 'agents', 's1'), 8, '没有写盘的残留时，下次直接读盘');
});

test('isMine：（身份，会话）都一样才是自己的；外部永远不是；同一个会话里的人和助手不是同一个读者', () => {
  const agent = { actor: 'agent', session: 's1' };
  assert.equal(isMine({ actor: 'agent', session: 's1' }, agent), true);
  assert.equal(isMine({ actor: 'agent', session: 's2' }, agent), false);
  assert.equal(isMine({ actor: 'person', session: 's1' }, agent), false, '会话 s1 的视图里的人不是会话 s1 的助手');
  assert.equal(isMine({ actor: 'external', session: null }, agent), false);
  assert.equal(isMine({ actor: 'external', session: null }, { actor: 'external', session: null }), false);
  assert.equal(isMine({ actor: 'person', session: 'v1' }, { actor: 'person', session: 'v1' }), true);
  assert.equal(isMine({ actor: 'person', session: null }, { actor: 'person', session: null }), true, '没有会话的和没有会话的');
  assert.equal(isMine({ actor: 'person' }, { actor: 'person', session: null }), true, '旧记录没有会话字段按 null 比');
  assert.equal(isMine({ actor: 'agent', session: 's1' }, { actor: 'person', session: 's1' }), false);
});

test('groupChanges：人并成一组（视图侧按会话分），助手一个会话一组，外部一组；恢复单独成组；没有净改动的不列', () => {
  const doc = (text) => ({ type: 'note', text });
  const version = (v, actor, session, path, before, after, extra = {}) => ({ v, actor, session, ...extra, entries: [{ path, before: before === null ? null : doc(before), after: after === null ? null : doc(after) }] });
  const versions = [
    version(2, 'person', 'v1', 'elements/a', 'x', 'y'),
    version(3, 'agent', 's2', 'elements/b', 'x', 'y'),
    version(4, 'person', 'v2', 'elements/c', null, 'new'),
    version(5, 'external', null, 'elements/d', 'x', null),
    version(6, 'person', 'v1', 'elements/e', 'x', 'y'),
    version(7, 'person', 'v1', 'elements/e', 'y', 'x'), // 又改回去：和版本 6 合起来没有净改动
    version(8, 'agent', 's2', 'elements/f', 'x', 'y', { restoredFrom: 1 }),
    version(9, 'agent', 's2', 'elements/b', 'y', 'z'),
  ];
  const brief = (groups) => groups.map(({ actor, session, from, to, versions: count, restoredFrom, changes }) => [actor, session, from, to, count, restoredFrom, changes.map(({ path, op }) => `${op}:${path}`)]);
  assert.deepEqual(brief(groupChanges(versions, boardFormat)), [
    ['person', undefined, 2, 7, 4, undefined, ['edited:elements/a', 'added:elements/c']],
    ['agent', 's2', 3, 9, 2, undefined, ['edited:elements/b']],
    ['external', undefined, 5, 5, 1, undefined, ['deleted:elements/d']],
    ['agent', 's2', 8, 8, 1, 1, ['edited:elements/f']],
  ]);
  assert.deepEqual(brief(groupChanges(versions, boardFormat, { splitPersons: true })).map(([actor, session, from]) => [actor, session, from]), [
    ['person', 'v1', 2], ['agent', 's2', 3], ['person', 'v2', 4], ['external', undefined, 5], ['agent', 's2', 8],
  ]);
});

test('groupChanges：每组各自抵消、合起来文件变了的，照样列在动过它的每个组里（op 是 edited）', () => {
  const doc = (text) => ({ type: 'note', text });
  const version = (v, actor, session, before, after) => ({ v, actor, session, entries: [{ path: 'elements/a', before: doc(before), after: doc(after) }] });
  const versions = [version(2, 'person', 'v1', 'A', 'B'), version(3, 'agent', 's2', 'B', 'X'), version(4, 'person', 'v1', 'X', 'A'), version(5, 'agent', 's2', 'A', 'B')];
  const groups = groupChanges(versions, boardFormat);
  assert.deepEqual(groups.map(({ actor, session, versions: count, changes }) => [actor, session, count, changes]), [
    ['person', undefined, 2, [{ path: 'elements/a', op: 'edited' }]],
    ['agent', 's2', 2, [{ path: 'elements/a', op: 'edited' }]],
  ]);
  // 整段合起来没变（A → B → A）：谁都不列。
  assert.deepEqual(groupChanges(versions.slice(0, 1).concat([version(3, 'agent', 's2', 'B', 'A')]), boardFormat), []);
});

test('长度上限：每边最多 NOTICE_LIMITS.entries 组、每组最多 NOTICE_LIMITS.paths 个文档，元素编号最长 40 个字符、两边都满时整个 changeNotice 不到 9 KB', () => {
  const longId = (n) => `${'x'.repeat(36)}${String(n).padStart(4, '0')}`;
  const group = (from, actor, session) => ({ actor, session, from, to: from, versions: 1, changes: Array.from({ length: 200 }, (_, n) => ({ path: `elements/${longId(n)}`, op: 'edited' })) });
  const side = (actor) => Array.from({ length: NOTICE_LIMITS.entries + 3 }, (_, n) => group(n + 2, actor, `${'s'.repeat(30)}${n}`));
  const body = noticeBody({ since: 1, upTo: 999, others: side('agent'), mine: side('agent'), earlierGone: true, oldest: 500 }, boardFormat);
  const notice = { message: changeMessage(body, toolName), ...body };
  assert.equal(body.others.length, NOTICE_LIMITS.entries);
  assert.equal(body.mine.length, NOTICE_LIMITS.entries);
  assert.equal(body.others[0].elements.ids.length, NOTICE_LIMITS.paths);
  assert.equal(body.others[0].more, 200 - NOTICE_LIMITS.paths);
  assert.deepEqual(body.totals.others, { entries: NOTICE_LIMITS.entries + 3, versions: NOTICE_LIMITS.entries + 3 });
  assert.ok(JSON.stringify(notice).length < 9000, `最坏的情形 ${JSON.stringify(notice).length} 字节`);
});
