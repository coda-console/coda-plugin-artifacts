// 改动告知（助手读、写白板的结果里附 changeNotice）：规则和场景见 docs/module-api.md 第 13 节。
// 每个测试名前面的编号对应任务里的场景编号（1～13；14 人这一侧的路由在 test/change-notice-view.test.mjs，锚点提示在 test/anchor-notice.test.mjs）。
// 读写的会话是 s1、s2、s3（同一个工作目录）；「人」是视图写的（buffer.write，actor person，会话是视图所在的会话）。
import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readHistory } from '../plugin/lib/history.mjs';
import { readSeen, seenFor } from '../plugin/lib/seen.mjs';
import { PNG, baselineEnv, editFile, failure } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const person = (env, session, writes) => env.buffer.write(env.id, writes, { actor: 'person', session });
/** 一次读的结果里元素 id 的 hash。 */
const hashIn = (read, id) => read.elements.find((element) => element.id === id).hash;
/** 会话 session 改元素 id 的文字。ifMatch 用 hash，不给就先读一次（这次读会领走别人的改动告知：要看写的结果里的告知时，先读好 hash 再给）。 */
const edit = async (env, id, text, session = 's1', hash) => env.call('write', { file: FILE, writes: [update(`elements/${id}`, { text }, hash ?? hashIn(await env.call('read', { file: FILE }, session), id))] }, session);
/** 等后台写盘（上一次告知被确认之后的、释放时顺带的）做完。 */
const settled = (env) => seenFor(env.buffer, env.state).settled();
const seenPath = (env) => join(env.state, 'files', env.id, 'seen.json');
const headOf = async (env) => (await readHistory(env.state, env.id)).head;
/** 关掉缓冲层，用同一个工作目录和状态目录再起一套（位置存储是全新的，从盘上读）。 */
async function restart(env, { threads = ['s1', 's2', 's3'], between } = {}) {
  await env.buffer.close();
  await seenFor(env.buffer, env.state).settled(); // 关闭时顺带写位置：等它写完再重开
  await between?.();
  return startEnv({ lib, workspace: env.workspace, state: env.state, threads: Object.fromEntries(threads.map((session) => [session, workspaceOf(env.workspace)])) });
}

test('1. 助手读之后人改了 e3：助手写 e5 整批不写，结果里告知「人改了 e3」；重读后写成，不再重复告知', async (t) => {
  const env = await baselineEnv(t);
  const first = await env.call('read', { file: FILE });
  assert.equal('changeNotice' in first, false, '第一次碰这个文件：不告知');
  await person(env, 's1', [update('elements/e3', { text: '人改的' })]);
  const refused = await edit(env, 'e5', 'agent 改的', 's1', hashIn(first, 'e5'));
  assert.deepEqual(Object.keys(refused), ['written', 'stale', 'message', 'basis', 'version', 'changeNotice']);
  assert.deepEqual([refused.written, refused.stale, refused.basis, refused.version], [false, true, { kind: 'artifact', version: 1 }, 2]);
  const { changeNotice } = refused;
  assert.equal(changeNotice.since, 1);
  assert.equal(changeNotice.version, 2);
  assert.deepEqual(changeNotice.others, [{ actor: 'person', from: 2, to: 2, versions: 1, paths: 1, elements: { count: 1, ids: ['e3'] }, meta: false }]);
  assert.deepEqual(changeNotice.mine, []);
  assert.deepEqual(changeNotice.totals, { others: { entries: 1, versions: 1 }, mine: { entries: 0, versions: 0 } });
  assert.equal('truncated' in changeNotice, false);
  assert.match(changeNotice.message, /自版本 1/);
  assert.match(changeNotice.message, /others/);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '告知过了：重读不重复');
  const written = await edit(env, 'e5', 'agent 改的', 's1', hashIn(first, 'e5'));
  assert.equal(written.written, true);
  assert.equal('changeNotice' in written, false);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false);
});

test('1. 读的结果里也附告知，告知到读到的那一版为止；位置前移后同一段改动不再说', async (t) => {
  const env = await baselineEnv(t);
  const first = await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: '人改的' }), update('board/meta', { title: '新标题' })]);
  // 自己在位置之后的改动（不经工具写进去的，位置没跟着前移）：列在 mine，和别人的分开。
  await env.buffer.write(env.id, [update('elements/e5', { text: '自己改的' }, hashIn(first, 'e5'))], { actor: 'agent', session: 's1' });
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(Object.keys(read), ['file', 'title', 'meta', 'elements', 'changeNotice']);
  assert.deepEqual(read.changeNotice.others, [{ actor: 'person', from: 2, to: 2, versions: 1, paths: 2, elements: { count: 1, ids: ['e3'] }, meta: true }]);
  assert.deepEqual(read.changeNotice.mine, [{ actor: 'agent', session: 's1', from: 3, to: 3, versions: 1, paths: 1, elements: { count: 1, ids: ['e5'] }, meta: false }]);
  assert.equal(read.title, '新标题');
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false);
});

test('2. 读、自己写、再读：没有别人的改动，结果和没有这个功能时逐字节一样（只有自己的改动也不附）', async (t) => {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  const written = await edit(env, 'e3', '自己改的');
  assert.deepEqual(Object.keys(written), ['written', 'seq', 'hashes', 'version', 'operation']);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(Object.keys(read), ['file', 'title', 'meta', 'elements']);
  // 同一个文件、同一份内容，第一次碰它的会话 s3 读到的（不附告知）逐字节一样。
  assert.equal(JSON.stringify(read), JSON.stringify(await env.call('read', { file: FILE }, 's3')));
  assert.equal(JSON.stringify(read), JSON.stringify(await env.call('read', { file: FILE })));
});

test('3. 两个助手交替改：各自看到对方的改动，标明是另一个会话；自己的不会被算成别人的', async (t) => {
  const env = await baselineEnv(t);
  const r1 = await env.call('read', { file: FILE }, 's1');
  const r2 = await env.call('read', { file: FILE }, 's2');
  assert.equal('changeNotice' in await edit(env, 'e3', 's1 改', 's1', hashIn(r1, 'e3')), false);
  const second = await edit(env, 'e4', 's2 改', 's2', hashIn(r2, 'e4'));
  assert.equal(second.stale, true);
  assert.deepEqual(second.changeNotice.others.map(({ actor, session, elements }) => [actor, session, elements.ids]), [['agent', 's1', ['e3']]]);
  await env.call('read', { file: FILE }, 's2');
  assert.equal('changeNotice' in await edit(env, 'e4', 's2 改', 's2', hashIn(r2, 'e4')), false);
  // s1 再读：别人的是 s2 的 e4；自己的 e3 在位置之前，不再出现，更不会出现在 others 里。
  const read = await env.call('read', { file: FILE }, 's1');
  assert.deepEqual(read.changeNotice.others.map(({ actor, session, elements }) => [actor, session, elements.ids]), [['agent', 's2', ['e4']]]);
  assert.deepEqual(read.changeNotice.mine, []);
  // s2 写：别人的是 s1 刚才的 e5。
  await edit(env, 'e5', 's1 又改', 's1', hashIn(r1, 'e5'));
  const third = await edit(env, 'e8', 's2 又改', 's2', hashIn(r2, 'e8'));
  assert.deepEqual(third.changeNotice.others.map(({ session, elements }) => [session, elements.ids]), [['s1', ['e5']]]);
  assert.equal(third.changeNotice.others.every(({ session }) => session !== 's2'), true);
  await env.call('read', { file: FILE }, 's2');
  assert.equal((await edit(env, 'e8', 's2 又改', 's2', hashIn(r2, 'e8'))).written, true);
  // 同一个会话里的人（视图）和助手是两个读者：s1 视图里的人改的，s1 的助手也看得到，标为人。
  await person(env, 's1', [update('elements/e1', { text: 's1 视图里的人改的' })]);
  const fourth = await env.call('read', { file: FILE }, 's1');
  assert.deepEqual(fourth.changeNotice.others.map(({ actor, elements }) => [actor, elements.ids]), [['agent', ['e8']], ['person', ['e1']]]);
});

test('3. 几个人的改动并成一组「人」，别的会话的助手一个会话一组；按版本先后排', async (t) => {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: 'a' })]);
  await edit(env, 'e4', '别的助手', 's2');
  await person(env, 's3', [update('elements/e8', { text: 'b' })]);
  await edit(env, 'e5', '另一个助手', 's3');
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others.map(({ actor, session, from, to, versions, elements }) => [actor, session, from, to, versions, elements.ids]), [
    ['person', undefined, 2, 4, 2, ['e3', 'e8']],
    ['agent', 's2', 3, 3, 1, ['e4']],
    ['agent', 's3', 5, 5, 1, ['e5']],
  ].sort((a, b) => a[2] - b[2]));
});

test('4. 外部程序直接改了文件：标为外部改动（没有会话）', async (t) => {
  const env = await baselineEnv(t);
  const first = await env.call('read', { file: FILE });
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e2').text = '外部改的';
  });
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others, [{ actor: 'external', from: 2, to: 2, versions: 1, paths: 1, elements: { count: 1, ids: ['e2'] }, meta: false }]);
  // 写之前核对磁盘合并进来的外部改动，也在写的结果里说。
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e3').text = '外部又改的';
  });
  const written = await edit(env, 'e5', '助手改的', 's1', hashIn(first, 'e5'));
  assert.equal(written.stale, true, '外部改过：读过才能接着写');
  assert.deepEqual(written.changeNotice.others.map(({ actor, session, elements }) => [actor, session, elements.ids]), [['external', undefined, ['e3']]]);
});

test('5. 写入因哈希对不上被整批拒绝时也附告知（只新建的批不核对整份依据，撞上已有的文档走逐文档的核对）；读过后按新 hash 重试成功，不再重复告知', async (t) => {
  const env = await baselineEnv(t);
  // s1 第一次碰这个文件就是一次被拒绝的写：位置定下了，但没有读过。
  await env.call('write', { file: FILE, writes: [update('elements/e3', { text: 'x' }, '0'.repeat(64))] });
  await person(env, 's2', [update('elements/e3', { text: '人改的' }), update('elements/e4', { text: '人也改了这个' })]);
  const rejected = await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/e3', data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: '当新的建' }, ifMatch: null }] });
  assert.equal(rejected.written, false);
  assert.deepEqual(Object.keys(rejected), ['written', 'message', 'conflicts', 'changeNotice']);
  assert.deepEqual(rejected.changeNotice.others.map(({ actor, elements }) => [actor, elements.ids]), [['person', ['e3', 'e4']]]);
  assert.deepEqual(rejected.changeNotice.mine, []);
  assert.equal(rejected.changeNotice.version, 2);
  const retry = [update('elements/e3', { text: '重试' }, rejected.conflicts[0].hash)];
  assert.equal((await env.call('write', { file: FILE, writes: retry })).basis, null, '光有结果里的 hash 不算读过');
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '拒绝时已经告知过：读不重复');
  const retried = await env.call('write', { file: FILE, writes: retry });
  assert.equal(retried.written, true);
  assert.equal('changeNotice' in retried, false, '拒绝时已经告知过：重试不重复');
  // 其他错误（写法不对、不让写的路径）照旧抛错，不改位置。
  await settled(env);
  const before = await readFile(seenPath(env), 'utf8');
  assert.deepEqual((await failure(() => env.call('write', { file: FILE, writes: [{ op: 'set', path: 'board/inks', data: {}, ifMatch: null }] }))).code, 'invalid');
  assert.equal(await readFile(seenPath(env), 'utf8'), before);
});

test('6. 会话第一次碰这个文件就是写入（没读过）：不告知，位置定在当前版本；之后别人的改动照常告知', async (t) => {
  const env = await baselineEnv(t);
  await person(env, 's2', [update('elements/e3', { text: '写之前就有的人的改动' })]);
  const first = await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n1', data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: '新' }, ifMatch: null }] });
  assert.equal(first.written, true);
  assert.equal('changeNotice' in first, false);
  assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version, await headOf(env));
  await person(env, 's2', [update('elements/e4', { text: '之后的改动' })]);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others.map(({ elements }) => elements.ids), [['e4']]);
  assert.deepEqual(read.changeNotice.mine, [], '自己的写在位置之前（第一次碰就是写，位置定在写之后）');
  // 第一次碰就是被拒绝的写：同样不告知，位置定在当前版本。
  const rejected = await env.call('write', { file: FILE, writes: [update('elements/e3', { text: 'x' }, '0'.repeat(64))] }, 's3');
  assert.equal(rejected.written, false);
  assert.equal('changeNotice' in rejected, false);
  assert.equal((await readSeen(env.state, env.id)).agents.get('s3').version, await headOf(env));
});

test('7. 关掉重开后读取位置还在：告知过并被确认的不再说，没告知的照样说', async (t) => {
  let env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  await env.call('read', { file: FILE }, 's2');
  await person(env, 's3', [update('elements/e3', { text: '人改的' })]);
  assert.equal((await env.call('read', { file: FILE })).changeNotice.others.length, 1, 's1 被告知');
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '下一次调用来了：上一个告知算收到了，位置落盘');
  env = await restart(env);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, 's1 已经被告知过，重开后不重复');
  assert.deepEqual((await env.call('read', { file: FILE }, 's2')).changeNotice.others.map(({ elements }) => elements.ids), [['e3']], 's2 没被告知过，重开后照样说');
});

test('7. 只越过自己改动的前移不写盘（缓冲层释放时才顺带写一次）；没写出去就丢了也不要紧：重开后从旧位置重算，别人的照样告知', async (t) => {
  let env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  const stat0 = await stat(seenPath(env));
  const bytes = await readFile(seenPath(env), 'utf8');
  await edit(env, 'e3', '自己改');
  await env.call('read', { file: FILE });
  await edit(env, 'e4', '自己又改');
  assert.equal(await readFile(seenPath(env), 'utf8'), bytes, '读和自己的写没有写位置文件');
  assert.equal((await stat(seenPath(env))).mtimeMs, stat0.mtimeMs);
  await person(env, 's2', [update('elements/e8', { text: '人改' })]);
  // 关闭时顺带写一次：位置在自己的 e3、e4 之后（版本 3），告知只有别人的 e8。
  env = await restart(env);
  t.after(() => env.buffer.close().catch(() => {}));
  assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version, 3);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others.map(({ elements }) => elements.ids), [['e8']]);
  assert.deepEqual(read.changeNotice.mine, []);
  // 没来得及写出去（进程被杀）：磁盘上还是旧位置（版本 1）。重算：自己的 e3、e4 列在 mine 里，别人的 e8 照样告知。
  env = await restart(env, { between: () => writeFile(seenPath(env), bytes) });
  t.after(() => env.buffer.close().catch(() => {}));
  const recomputed = await env.call('read', { file: FILE });
  assert.deepEqual(recomputed.changeNotice.others.map(({ elements }) => elements.ids), [['e8']]);
  assert.deepEqual(recomputed.changeNotice.mine.map(({ elements }) => elements.ids), [['e3', 'e4']]);
});

for (const [name, content] of [
  ['不是 JSON', '{"v": 1, "agents": '],
  ['空文件', ''],
  ['是数组', '[]'],
  ['v 不认识', JSON.stringify({ v: 2, agents: {}, views: {} })],
  ['agents 不是对象', JSON.stringify({ v: 1, agents: [], views: {} })],
  ['缺 views', JSON.stringify({ v: 1, agents: {} })],
  ['version 是负数', JSON.stringify({ v: 1, agents: { s1: { version: -1, at: '2026-01-01T00:00:00.000Z' } }, views: {} })],
  ['version 是小数', JSON.stringify({ v: 1, agents: { s1: { version: 1.5, at: '2026-01-01T00:00:00.000Z' } }, views: {} })],
  ['at 不是时间', JSON.stringify({ v: 1, agents: { s1: { version: 1, at: '昨天' } }, views: {} })],
  ['好的项旁边有一项坏的（整份当没有）', JSON.stringify({ v: 1, agents: { s1: { version: 1, at: '2026-01-01T00:00:00.000Z' }, s2: { version: 'x', at: '2026-01-01T00:00:00.000Z' } }, views: {} })],
]) {
  test(`7. 位置文件损坏（${name}）：不挡读写，当没有读取位置，下一次写出换成合法的`, async (t) => {
    const env = await baselineEnv(t);
    await env.call('read', { file: FILE }); // 建出文件
    await person(env, 's2', [update('elements/e3', { text: '人改的' })]);
    await writeFile(seenPath(env), content);
    const read = await env.call('read', { file: FILE });
    assert.equal(read.elements.length > 0, true, '读照常');
    assert.equal('changeNotice' in read, false, '没有读取位置：不告知');
    assert.equal(await failure(() => edit(env, 'e4', '写照常')), '（没有报错）');
    assert.equal((await readSeen(env.state, env.id)).ok, true, '读到的是合法的位置文件');
    assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version >= 2, true);
    await person(env, 's2', [update('elements/e8', { text: '之后的人改的' })]);
    assert.deepEqual((await env.call('read', { file: FILE })).changeNotice.others.map(({ elements }) => elements.ids), [['e8']]);
  });
}

test('7. 位置文件是个目录（写不进去）：读写照常，告知靠内存里的位置照给，只留警告，不报错', async (t) => {
  const env = await baselineEnv(t);
  await mkdir(seenPath(env));
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  const read = await env.call('read', { file: FILE });
  assert.equal('changeNotice' in read, false);
  await person(env, 's2', [update('elements/e3', { text: '人改的' })]);
  // 位置写不进盘，但还在内存里：告知照常给（edit 先读 hash，告知在这一次读里）；写照常成功。
  const hash = (await env.call('read', { file: FILE, ids: ['e4'] }));
  assert.deepEqual(hash.changeNotice.others.map(({ elements }) => elements.ids), [['e3']]);
  const written = await edit(env, 'e4', '助手改的', 's1', hash.full[0].hash);
  assert.equal(written.written, true);
  assert.equal('changeNotice' in written, false);
  assert.ok(warnings.some((line) => line.includes('读取位置没写进')));
});

test('8. 改动很多时截断：每组最多列 15 个文档（写明总数 paths 和没列出的 more），最多列 5 组（写明总数 totals），指路用查版本、比较版本的工具', async (t) => {
  const sessions = ['s1', ...Array.from({ length: 8 }, (_, n) => `q${n + 1}`)];
  const env = await baselineEnv(t);
  const crowd = await startEnv({ lib, workspace: env.workspace, state: env.state, threads: Object.fromEntries(sessions.map((session) => [session, workspaceOf(env.workspace)])) });
  t.after(() => crowd.buffer.close().catch(() => {}));
  await env.buffer.close();
  await crowd.call('read', { file: FILE });
  // 一个人一批改 30 个元素；8 个别的会话各写一个元素。
  const many = Array.from({ length: 30 }, (_, n) => ({ op: 'set', path: `elements/m${String(n).padStart(2, '0')}`, data: { type: 'note', x: n * 10, y: 0, w: 100, h: 100, text: `m${n}` } }));
  await person(crowd, 's2', many);
  for (const [n, session] of sessions.slice(1).entries()) await crowd.call('write', { file: FILE, writes: [{ op: 'set', path: `elements/z${n}`, data: { type: 'note', x: n * 10, y: 500, w: 100, h: 100, text: `z${n}` }, ifMatch: null }] }, session);
  const read = await crowd.call('read', { file: FILE });
  const { changeNotice } = read;
  assert.equal(changeNotice.others.length, 5, '最多 5 组');
  assert.equal(changeNotice.truncated, true);
  assert.deepEqual(changeNotice.totals.others, { entries: 9, versions: 9 });
  const crowded = changeNotice.others[0];
  assert.equal(crowded.actor, 'person');
  assert.equal(crowded.paths, 31, '30 个元素和 board/meta（order 跟着变）');
  assert.equal(crowded.elements.count + (crowded.meta ? 1 : 0), 15, '只摘要前 15 个文档（board/meta 排在前面）');
  assert.equal(crowded.elements.ids.length, 14);
  assert.equal(crowded.meta, true);
  assert.equal(crowded.more, 16);
  assert.deepEqual(changeNotice.mine, []);
  assert.match(changeNotice.message, /coda-artifacts_artifact_versions/);
  assert.match(changeNotice.message, /coda-artifacts_artifact_compare/);
  assert.ok(JSON.stringify(changeNotice).length < 5000, '告知有长度上限');
  // 自己这一边也一样截断：s1 自己一批写了 30 个元素（不经工具，没有领走告知），再让别人写一次。
  const mine = Array.from({ length: 30 }, (_, n) => ({ op: 'set', path: `elements/y${String(n).padStart(2, '0')}`, data: { type: 'note', x: n * 10, y: 900, w: 100, h: 100, text: `y${n}` } }));
  await crowd.buffer.write(crowd.id, mine, { actor: 'agent', session: 's1' });
  await person(crowd, 's2', [update('elements/e3', { text: '再改' })]);
  const next = (await crowd.call('read', { file: FILE })).changeNotice;
  assert.equal(next.mine.length, 1);
  assert.deepEqual([next.mine[0].paths, next.mine[0].more], [31, 16]);
  assert.equal(next.truncated, true);
  assert.deepEqual(next.others.map(({ elements }) => elements.ids), [['e3']]);
});

test('9. 恢复旧版本（一次动很多元素）：单独成一组，写明恢复自哪一版；元素多时只列前 15 个，写明总数', async (t) => {
  const env = await baselineEnv(t);
  const many = Array.from({ length: 25 }, (_, n) => ({ op: 'set', path: `elements/m${String(n).padStart(2, '0')}`, data: { type: 'note', x: n * 10, y: 0, w: 100, h: 100, text: `m${n}` } }));
  await person(env, 's2', many); // 版本 2：加了 25 个元素
  await env.call('read', { file: FILE }); // s1 第一次碰：位置在版本 2
  await env.call('read', { file: FILE }, 's3');
  await env.buffer.restore(env.id, { version: 1, actor: 'person', session: 's2' }); // 版本 3：整块白板退回版本 1，25 个元素没了
  await person(env, 's2', [update('elements/e3', { text: '恢复之后的普通改动' })]); // 版本 4
  const read = await env.call('read', { file: FILE });
  const others = read.changeNotice.others;
  assert.deepEqual(others.map(({ actor, from, to, versions, restoredFrom }) => [actor, from, to, versions, restoredFrom]), [
    ['person', 3, 3, 1, 1],
    ['person', 4, 4, 1, undefined],
  ]);
  const restored = others[0];
  assert.equal(restored.paths, 26, '25 个元素和 board/meta');
  assert.equal(restored.elements.ids.length, 14);
  assert.equal(restored.more, 11);
  assert.equal(read.changeNotice.truncated, true);
  // 助手自己恢复的，别人（s3）读到的也单独成组，带 restoredFrom：s3 先读到版本 4，助手把白板恢复到版本 2（25 个元素回来、e3 改回原文）。
  await env.call('read', { file: FILE }, 's3');
  const restore = await env.call('restore', { file: FILE, version: 2, current: 4 });
  assert.equal(restore.restored, true);
  const seen = await env.call('read', { file: FILE }, 's3');
  assert.deepEqual(seen.changeNotice.others.map(({ actor, session, restoredFrom, from, paths }) => [actor, session, restoredFrom, from, paths]), [['agent', 's1', 2, 5, 27]]);
});

test('9. 别人合起来改了又改回的文档不算；各自抵消、合起来文件其实变了的照样告知（不会被漏掉）', async (t) => {
  const env = await baselineEnv(t);
  const original = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e3').data.text;
  await env.call('read', { file: FILE }, 's3'); // 读者 s3：位置在版本 1，e3 是原文
  const rewrite = async (session, text) => {
    const hash = hashIn(await env.call('read', { file: FILE, ids: ['e3'] }, session), 'e3');
    return env.call('write', { file: FILE, writes: [update('elements/e3', { text }, hash)] }, session);
  };
  await person(env, 's2', [update('elements/e3', { text: 'B' })]); // 版本 2：原文 → B
  await rewrite('s2', 'X'); // 版本 3：B → X
  await person(env, 's2', [update('elements/e3', { text: original })]); // 版本 4：X → 原文
  await rewrite('s2', 'B'); // 版本 5：原文 → B
  // 人这一组合起来原文 → 原文、s2 这一组合起来 B → B，各自抵消；整段原文 → B。
  const read = await env.call('read', { file: FILE }, 's3');
  assert.deepEqual(read.changeNotice.others.map(({ actor, session, elements, versions }) => [actor, session, elements.ids, versions]), [['person', undefined, ['e3'], 2], ['agent', 's2', ['e3'], 2]]);
  // 整段改了又改回（s3 的位置之后别人改了 e4 又改回原文）：什么都不告知。
  const first = await env.call('read', { file: FILE }, 's3');
  assert.equal('changeNotice' in first, false);
  const e4 = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e4').data.text;
  await person(env, 's2', [update('elements/e4', { text: '临时' })]);
  await person(env, 's2', [update('elements/e4', { text: e4 })]);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }, 's3'), false, '合起来没变：不告知，位置照样前移');
});

test('11. 读取位置比版本记录里最早保留的版本还旧：告知里说明更早的改动记录已不在，建议重新读取', async (t) => {
  const env = await baselineEnv(t);
  for (let n = 0; n < 5; n += 1) await person(env, 's2', [update('elements/e3', { text: `人改 ${n}` })]); // 版本 2～6
  await env.buffer.flush(env.id);
  const log = join(env.state, 'files', env.id, 'ops.jsonl');
  // 版本记录只保留版本 4 之后（这个版本的记录里从来没有被裁过，这里手写一份）。
  const kept = (await readFile(log, 'utf8')).split('\n').filter((line) => {
    if (!line) return false;
    const entry = JSON.parse(line);
    return entry.type !== undefined || entry.v >= 4;
  });
  await writeFile(log, `${kept.join('\n')}\n`);
  assert.equal((await readHistory(env.state, env.id)).versions[0].v, 4);
  await writeFile(seenPath(env), JSON.stringify({ v: 1, agents: { s1: { version: 1, at: '2026-01-01T00:00:00.000Z' } }, views: {} }));
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.earlierGone, { oldest: 4 });
  assert.match(read.changeNotice.message, /更早的改动记录已不在/);
  assert.match(read.changeNotice.message, /重新读取/);
  assert.deepEqual(read.changeNotice.others.map(({ from, to }) => [from, to]), [[4, 6]], '列出还留着的');
  assert.equal(read.changeNotice.version, 6);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false, '说过之后位置前移');
  await settled(env);
  // 位置刚好接得上（最早保留的版本是位置的下一个）不算缺。
  await writeFile(seenPath(env), JSON.stringify({ v: 1, agents: { s2: { version: 3, at: '2026-01-01T00:00:00.000Z' } }, views: {} }));
  assert.equal('earlierGone' in (await env.call('read', { file: FILE }, 's2')).changeNotice, false);
});

test('11. 没有别的改动、只是记录缺了一段：照样告知（others 为空，message 说记录不全）', async (t) => {
  let env = await baselineEnv(t);
  const first = await env.call('read', { file: FILE });
  let hash = hashIn(first, 'e3');
  for (let n = 0; n < 3; n += 1) hash = (await edit(env, 'e3', `自己改 ${n}`, 's1', hash)).hashes['elements/e3'];
  env = await restart(env); // 关闭时位置写盘；重开后位置存储是新的，下面手写的位置文件会被读到
  t.after(() => env.buffer.close().catch(() => {}));
  const log = join(env.state, 'files', env.id, 'ops.jsonl');
  const kept = (await readFile(log, 'utf8')).split('\n').filter((line) => line && (JSON.parse(line).type !== undefined || JSON.parse(line).v >= 3));
  await writeFile(log, `${kept.join('\n')}\n`);
  await writeFile(seenPath(env), JSON.stringify({ v: 1, agents: { s1: { version: 0, at: '2026-01-01T00:00:00.000Z' } }, views: {} }));
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others, []);
  assert.deepEqual(read.changeNotice.earlierGone, { oldest: 3 });
  assert.match(read.changeNotice.message, /记录不全/);
});

test('12. 同一会话在两个文件上的位置互不影响；文件被移走、删除后工具不因为告知报错', async (t) => {
  const env = await baselineEnv(t);
  const other = 'other.board.json';
  await copyFile(env.file, join(env.workspace, other));
  await env.call('read', { file: FILE });
  await env.call('read', { file: other });
  const otherId = (await env.buffer.open({ session: 's1', path: other })).id;
  assert.notEqual(otherId, env.id);
  await person(env, 's2', [update('elements/e3', { text: '只改第一个文件' })]);
  assert.equal('changeNotice' in await env.call('read', { file: other }), false, '另一个文件没有别人的改动');
  assert.deepEqual((await env.call('read', { file: FILE })).changeNotice.others.map(({ elements }) => elements.ids), [['e3']]);
  assert.equal('changeNotice' in await env.call('read', { file: FILE }), false);
  await env.buffer.write(otherId, [update('elements/e4', { text: '第二个文件的人的改动' })], { actor: 'person', session: 's2' });
  assert.deepEqual((await env.call('read', { file: other })).changeNotice.others.map(({ elements }) => elements.ids), [['e4']]);
  await env.call('read', { file: other }); // 下一次调用：上一个告知算收到了
  await env.call('read', { file: FILE });
  await settled(env);
  assert.equal((await readSeen(env.state, otherId)).agents.get('s1').version, 2);
  assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version, 2);
  // 文件移走：读和写的错误和以前一样（not_found），版本照常查，别的文件不受影响。
  await env.buffer.flush(env.id);
  await rename(env.file, join(env.workspace, 'moved.txt'));
  assert.equal((await failure(() => env.call('read', { file: FILE }))).code, 'not_found');
  assert.equal((await failure(() => env.call('write', { file: FILE, writes: [update('elements/e3', { text: 'x' }, '0'.repeat(64))] }))).code, 'not_found');
  assert.ok((await env.call('versions', { file: FILE })).versions.length > 0);
  assert.equal('changeNotice' in await env.call('read', { file: other }), false);
  // 文件删除：同样。
  await env.buffer.flush(otherId);
  await rm(join(env.workspace, other));
  assert.equal((await failure(() => env.call('read', { file: other }))).code, 'not_found');
  assert.equal((await failure(() => env.call('write', { file: other, writes: [update('elements/e3', { text: 'x' }, '0'.repeat(64))] }))).code, 'not_found');
  assert.ok((await env.call('versions', { file: other })).versions.length > 0);
  // 移走之后位置还在：移回来，告知照常。
  await rename(join(env.workspace, 'moved.txt'), env.file);
  assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version, 2);
  await env.call('read', { file: FILE });
});

test('13. 并发：几个会话同时读写，位置前移不丢、不串：别人的每个改动对每个会话恰好告知一次，自己的从不算成别人的', async (t) => {
  const sessions = ['s1', 's2', 's3'];
  const env = await baselineEnv(t);
  await Promise.all(sessions.map((session) => env.call('read', { file: FILE }, session)));
  const told = new Map(sessions.map((session) => [session, []])); // 会话 → 被告知是别人改的元素编号（按告知的先后）
  const noteTold = (session, result) => {
    for (const one of result.changeNotice?.others ?? []) told.get(session).push(...one.elements.ids);
    for (const one of result.changeNotice?.mine ?? []) assert.equal(one.session, session, '自己的一边只有自己');
    for (const one of result.changeNotice?.others ?? []) assert.notEqual(`${one.actor}:${one.session}`, `agent:${session}`, '别人的一边没有自己');
  };
  const wrote = []; // { by, id }
  // 写直接进缓冲层（不经工具的整份依据核对，几个会话才能一直交错着写）；告知全部由并发的读领。
  const create = (session, id) => env.buffer.write(env.id, [{ op: 'set', path: `elements/${id}`, data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: id }, ifMatch: null }], { actor: 'agent', session })
    .then(() => wrote.push({ by: session, id }));
  const look = (session) => env.call('read', { file: FILE }, session).then((result) => noteTold(session, result));
  for (let round = 0; round < 12; round += 1) {
    const id = (who) => `${who}${round}`;
    await Promise.all([
      person(env, 'v1', [{ op: 'set', path: `elements/${id('p')}`, data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: 'p' } }]).then(() => wrote.push({ by: 'person', id: id('p') })),
      create('s1', id('a')), create('s2', id('b')), look('s3'), look('s1'), look('s2'), create('s3', id('c')), look('s1'), look('s2'),
    ]);
  }
  await Promise.all(sessions.map(look));
  await Promise.all(sessions.map(look));
  for (const session of sessions) {
    const expected = wrote.filter((one) => one.by !== session).map((one) => one.id).sort();
    assert.deepEqual(told.get(session).sort(), expected, `${session}：别人的改动恰好各告知一次`);
  }
  // 磁盘上没有丢更新：重开之后每个会话的位置都在、一样，再读不再告知。
  const again = await restart(env);
  t.after(() => again.buffer.close().catch(() => {}));
  const seen = await readSeen(again.state, again.id);
  assert.equal(seen.ok, true);
  assert.deepEqual([...seen.agents.keys()].sort(), sessions);
  for (const session of sessions) assert.equal('changeNotice' in await again.call('read', { file: FILE }, session), false, `${session} 重开后不重复`);
});

test('位置文件：外面写的位置也跟着前移；位置比版本记录还新（状态目录被换过）当没有位置，重新定在现在', async (t) => {
  const env = await baselineEnv(t);
  await person(env, 's2', [update('elements/e3', { text: '人改的' })]);
  await writeFile(seenPath(env), JSON.stringify({ v: 1, agents: { s1: { version: 99, at: '2026-01-01T00:00:00.000Z' } }, views: {} }));
  const read = await env.call('read', { file: FILE });
  assert.equal('changeNotice' in read, false);
  assert.equal((await readSeen(env.state, env.id)).agents.get('s1').version, 2);
  await person(env, 's2', [update('elements/e4', { text: '之后' })]);
  assert.deepEqual((await env.call('read', { file: FILE })).changeNotice.others.map(({ elements }) => elements.ids), [['e4']]);
});

test('版本、比较、恢复、批注工具不附告知、不动位置', async (t) => {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: '人改的' })]);
  const bytes = await readFile(seenPath(env), 'utf8');
  for (const [operation, input] of [['versions', { file: FILE }], ['versions', { file: FILE, version: 2 }], ['compare', { file: FILE, from: 1, to: 2 }], ['threads', { file: FILE }]]) {
    assert.equal('changeNotice' in await env.call(operation, input), false, operation);
  }
  const restored = await env.call('restore', { file: FILE, version: 1, current: 2 });
  assert.deepEqual(Object.keys(restored), ['restored', 'version', 'changed']);
  assert.equal(await readFile(seenPath(env), 'utf8'), bytes);
  // 这些改动之后读：别人改了又被自己恢复回去的 e3 合起来没变，不算；之后别人改的 e4 算。
  await person(env, 's2', [update('elements/e4', { text: '恢复之后别人改的' })]);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others.map(({ elements, versions }) => [elements.ids, versions]), [[['e4'], 2]], '人这一组有两个版本（改 e3、改 e4），e3 合起来没变所以只列 e4');
  assert.deepEqual(read.changeNotice.mine, [], '自己的恢复把 e3 改回了原文：合起来没变');
});

test('图片、取原图等其他工具照旧；告知里图片元素只给编号', async (t) => {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  await person(env, 's2', [{ op: 'set', path: 'elements/n1', data: { type: 'image', x: 0, y: 0, w: 10, h: 10, src: PNG } }]);
  const read = await env.call('read', { file: FILE });
  assert.deepEqual(read.changeNotice.others.map(({ elements }) => elements.ids), [['n1']]);
  assert.equal(JSON.stringify(read.changeNotice).includes('base64'), false);
});
