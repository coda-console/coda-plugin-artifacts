// 人这一侧的两个路由（任务场景 14）：GET /files/<编号>/changes?session=<会话>（这个视图上次看到的版本之后，别人改了哪些，按谁分组）、
// POST /files/<编号>/seen（把「看到哪了」前移）。视图本身不改，这里只测服务。规则和接口见 docs/module-api.md 第 13 节。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readSeen, seenFor } from '../plugin/lib/seen.mjs';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const person = (env, session, writes) => env.buffer.write(env.id, writes, { actor: 'person', session });
const changes = (env, session, id = env.id) => env.svc('GET', `/files/${id}/changes${session === undefined ? '' : `?session=${encodeURIComponent(session)}`}`);
const seen = (env, body, id = env.id) => env.svc('POST', `/files/${id}/seen`, body);
const seenPath = (env) => join(env.state, 'files', env.id, 'seen.json');

test('14. 视图从没看过：since 为 null，others 为空；这个 GET 不写任何东西、不建位置文件', async (t) => {
  const env = await baselineEnv(t);
  await person(env, 'v2', [update('elements/e3', { text: '别人改的' })]);
  const answer = await changes(env, 'v1');
  assert.deepEqual(answer, { status: 200, headers: answer.headers, body: { since: null, current: 2, others: [] } });
  assert.deepEqual(await readSeen(env.state, env.id), { ok: false, damaged: false });
  assert.equal(answer.headers['cache-control'], 'no-store');
});

test('14. 视图报「看到哪了」之后，别人的改动按谁分组列出（人按会话分、助手、外部），自己的不列', async (t) => {
  const env = await baselineEnv(t);
  assert.deepEqual((await seen(env, { session: 'v1' })).body, { since: 1, current: 1 });
  await person(env, 'v1', [update('elements/e1', { text: '这个视图自己改的' })]); // 版本 2：自己
  await person(env, 'v2', [update('elements/e3', { text: '另一个视图里的人' }), update('board/meta', { title: '改了标题' })]); // 3
  const read = await env.call('read', { file: FILE });
  await env.call('write', { file: FILE, writes: [update('elements/e4', { text: '助手改的' }, read.elements.find((one) => one.id === 'e4').hash)] }, 's1'); // 4
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e8').text = '外部改的';
  }); // 5
  await person(env, 'v3', [update('elements/e5', { text: '第三个视图' })]); // 6
  const { status, body } = await changes(env, 'v1');
  assert.equal(status, 200);
  assert.equal(body.since, 1);
  assert.equal(body.current, 6);
  assert.deepEqual(body.others, [
    { actor: 'person', session: 'v2', from: 3, to: 3, versions: 1, paths: 2, changes: [{ path: 'board/meta', op: 'edited' }, { path: 'elements/e3', op: 'edited' }], elements: { count: 1, ids: ['e3'] }, meta: true },
    { actor: 'agent', session: 's1', from: 4, to: 4, versions: 1, paths: 1, changes: [{ path: 'elements/e4', op: 'edited' }], elements: { count: 1, ids: ['e4'] }, meta: false },
    { actor: 'external', from: 5, to: 5, versions: 1, paths: 1, changes: [{ path: 'elements/e8', op: 'edited' }], elements: { count: 1, ids: ['e8'] }, meta: false },
    { actor: 'person', session: 'v3', from: 6, to: 6, versions: 1, paths: 1, changes: [{ path: 'elements/e5', op: 'edited' }], elements: { count: 1, ids: ['e5'] }, meta: false },
  ]);
  // 从 v2 的视图看：自己的是 v2 的，v1 的改动是别人的。
  await seen(env, { session: 'v2', version: 2 });
  assert.deepEqual((await changes(env, 'v2')).body.others.map(({ actor, session, from }) => [actor, session, from]), [['agent', 's1', 4], ['external', undefined, 5], ['person', 'v3', 6]]);
});

test('14. 前移：只往前不往后；不能超过版本记录里最新的版本；不给 version 就是最新；会话和 version 要合法', async (t) => {
  const env = await baselineEnv(t);
  for (let n = 0; n < 4; n += 1) await person(env, 'v2', [update('elements/e3', { text: `改 ${n}` })]); // 版本 2～5
  assert.deepEqual((await seen(env, { session: 'v1', version: 3 })).body, { since: 3, current: 5 });
  assert.deepEqual((await seen(env, { session: 'v1', version: 2 })).body, { since: 3, current: 5 }, '往回报不动');
  assert.equal((await readSeen(env.state, env.id)).views.get('v1').version, 3);
  assert.deepEqual((await changes(env, 'v1')).body.others.map(({ from, to, versions }) => [from, to, versions]), [[4, 5, 2]]);
  assert.deepEqual((await seen(env, { session: 'v1' })).body, { since: 5, current: 5 });
  assert.deepEqual((await changes(env, 'v1')).body, { since: 5, current: 5, others: [] });
  for (const body of [{ session: 'v1', version: 6 }, { session: 'v1', version: -1 }, { session: 'v1', version: 1.5 }, { session: 'v1', version: '3' }, { version: 3 }, { session: '' }, { session: 7 }]) {
    const answer = await seen(env, body);
    assert.equal(answer.status, 400, JSON.stringify(body));
    assert.equal(answer.body.error.code, 'invalid');
  }
  assert.equal((await changes(env)).status, 400);
  assert.equal((await changes(env, '')).status, 400);
  assert.equal((await readSeen(env.state, env.id)).views.get('v1').version, 5, '被拒绝的请求没动位置');
  // 版本 0 是第一个版本之前：视图可以报它（什么都没看过但要求列出全部）。
  assert.deepEqual((await seen(env, { session: 'v9', version: 0 })).body, { since: 0, current: 5 });
  assert.equal((await changes(env, 'v9')).body.others.length, 2, '版本 1（载入）是外部的，之后是人 v2 的');
});

test('14. 隔了很多版本（跨过快照）：一个人的几十个版本并成一组，版本范围写明', async (t) => {
  const env = await baselineEnv(t);
  await seen(env, { session: 'v1' });
  for (let n = 0; n < 60; n += 1) await person(env, 'v2', [update('elements/e3', { text: `改 ${n}` }), update(`elements/e${(n % 2) + 4}`, { text: `也改 ${n}` })]);
  const { body } = await changes(env, 'v1');
  assert.equal(body.current, 61);
  assert.deepEqual(body.others.map(({ actor, session, from, to, versions, paths }) => [actor, session, from, to, versions, paths]), [['person', 'v2', 2, 61, 60, 3]]);
  assert.deepEqual(body.others[0].elements.ids, ['e3', 'e4', 'e5']);
});

test('14. 文件已经不在了：两个路由照常回答（只读版本记录，不载入文件）；编号没登记过是 404', async (t) => {
  const env = await baselineEnv(t);
  await seen(env, { session: 'v1' });
  await person(env, 'v2', [update('elements/e3', { text: '别人改的' })]);
  await env.buffer.flush(env.id);
  await rm(env.file);
  const answer = await changes(env, 'v1');
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.others.map(({ actor, session }) => [actor, session]), [['person', 'v2']]);
  assert.deepEqual((await seen(env, { session: 'v1' })).body, { since: 2, current: 2 });
  for (const id of ['0'.repeat(24), 'x']) {
    assert.equal((await changes(env, 'v1', id)).status, 404);
    assert.equal((await seen(env, { session: 'v1' }, id)).status, 404);
  }
});

test('14. 视图的位置和助手的位置各存各的：同一个会话编号也不串；位置在关掉重开后还在', async (t) => {
  let env = await baselineEnv(t);
  await env.call('read', { file: FILE }); // 助手 s1 的位置：版本 1
  await seen(env, { session: 's1', version: 1 }); // 视图 s1 的位置
  await person(env, 'v2', [update('elements/e3', { text: '别人改的' })]);
  assert.equal((await env.call('read', { file: FILE })).changeNotice.others.length, 1, '助手 s1 被告知');
  assert.equal((await changes(env, 's1')).body.others.length, 1, '视图 s1 的位置没被助手领走');
  await seen(env, { session: 's1' });
  assert.equal((await changes(env, 's1')).body.others.length, 0);
  await env.call('read', { file: FILE }); // 助手的下一次调用：上一个告知算收到了，位置落盘
  await person(env, 'v2', [update('elements/e4', { text: '又改' })]);
  await env.buffer.close();
  await seenFor(env.buffer, env.state).settled();
  env = await startEnv({ lib, workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual((await changes(env, 's1')).body.others.map(({ elements }) => elements.ids), [['e4']], '视图的位置重开后还在');
  assert.deepEqual((await env.call('read', { file: FILE })).changeNotice.others.map(({ elements }) => elements.ids), [['e4']], '助手的位置重开后还在');
});

test('14. 位置文件坏了：视图当没看过（since 为 null），不报错；前移时换成合法的', async (t) => {
  const env = await baselineEnv(t);
  await seen(env, { session: 'v1' });
  await rm(seenPath(env));
  await writeFile(seenPath(env), '{"v":1,"agents":{},"views":{"v1":{"version":"x"}}}');
  assert.deepEqual((await changes(env, 'v1')).body, { since: null, current: 1, others: [] });
  assert.deepEqual((await seen(env, { session: 'v1' })).body, { since: 1, current: 1 });
  assert.equal((await readSeen(env.state, env.id)).ok, true);
  assert.equal(JSON.parse(await readFile(seenPath(env), 'utf8')).views.v1.version, 1);
});

test('14. 位置比版本记录还新（状态目录换过）：视图当没看过', async (t) => {
  const env = await baselineEnv(t);
  await seen(env, { session: 'v1' });
  await writeFile(seenPath(env), JSON.stringify({ v: 1, agents: {}, views: { v1: { version: 99, at: '2026-01-01T00:00:00.000Z' } } }));
  assert.deepEqual((await changes(env, 'v1')).body, { since: null, current: 1, others: [] });
  // 前移：比版本记录还新的位置退回来（不然它永远回不到有效的位置）。
  await person(env, 'v2', [update('elements/e3', { text: '别人改的' })]);
  assert.deepEqual((await seen(env, { session: 'v1', version: 1 })).body, { since: 1, current: 2 });
  assert.deepEqual((await changes(env, 'v1')).body.others.map(({ actor, session }) => [actor, session]), [['person', 'v2']]);
});

test('14. 写位置失败（位置文件的位置被目录占了）：POST seen 报错，GET 不受影响', async (t) => {
  const env = await baselineEnv(t);
  await mkdir(seenPath(env));
  const answer = await seen(env, { session: 'v1' });
  assert.equal(answer.status, 500);
  assert.equal((await changes(env, 'v1')).status, 200);
});
