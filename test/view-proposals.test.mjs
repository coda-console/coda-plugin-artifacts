// 视图里方案的那一侧（view/host/capabilities/proposals.mjs）：依据怎么取、采纳怎么交、算不出来怎么说。模块换成替身，Worker 换成线程。
import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';

const docs = { 'elements/a': { type: 'note', x: 0, y: 0 }, 'elements/b': { type: 'note', x: 100, y: 0, locked: true } };
const panel = (compute) => ({
  id: 'p-1', thread: 't-1', title: '挪', controls: [{ id: 'by', kind: 'slider', label: '挪多远', min: 0, max: 100, step: 1, value: 0 }], presets: [], adopted: [], compute,
});

/** `answers`：{ 路由末尾: (请求体) => [状态, 回答] 或 null（断开） }。 */
async function setup(t, { compute = '(inputs) => [{ op: "update", path: "elements/a", patch: { x: inputs.by } }]', answers = {}, limits } = {}) {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = url.replace('coda-view://service/files/files/f/', '');
    const body = init.body && JSON.parse(init.body);
    seen.push({ path, body });
    const answer = (answers[path] ?? (path === 'proposals' ? () => [200, { rev: 1, proposals: [panel(compute)] }] : () => [404, { error: { code: 'not_found', message: '没有' } }]))(body);
    if (answer === null) throw new TypeError('断开');
    // 一直不回答：只有中止才有结果。
    if (answer === 'hang') return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('中止', 'AbortError'))));
    return new Response(JSON.stringify(answer[1]), { status: answer[0] });
  };
  const link = connectProposals({ id: 'f', session: 's', spawn: nodeSpawn, limits });
  t.after(() => {
    link.close();
    globalThis.fetch = original;
  });
  const ready = new Promise((resolve) => link.capability.onChange(() => link.capability.list().length > 0 && resolve())); // 版本号变了也会通知，等的是清单
  link.take({ type: 'snapshot', epoch: 'e', seq: 5, version: 3, documents: [] });
  await ready;
  return { ...link, seen, sent: (path) => seen.filter((one) => one.path === path) };
}
const change = (seq, version, path = 'elements/a') => ({ type: 'change', epoch: 'e', seq, version, changes: { [path]: {} } });
const commitOf = (capability, version) => capability.commit('p-1', { basis: { kind: 'artifact', version }, inputs: { by: 9 }, docs, changes: { 'elements/a': { type: 'note', x: 9, y: 0 } } });

test('按取值算：回答变了的文档；锁着的剔掉并数出来', async (t) => {
  const { capability } = await setup(t, { compute: '(inputs) => ["a", "b"].map((id) => ({ op: "update", path: "elements/" + id, patch: { x: inputs.by } }))' });
  assert.deepEqual(await capability.compute('p-1', { by: 7 }, { docs, boxes: {} }), { changes: { 'elements/a': { type: 'note', x: 7, y: 0 } }, skippedLocked: 1 });
});

test('依据带上快照里的版本记录编号；模块没给就不带', async (t) => {
  const { capability, take } = await setup(t);
  take({ type: 'snapshot', epoch: 'f', seq: 1, version: 3, log: 'abc', documents: [] });
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 3, log: 'abc' });
  take({ type: 'snapshot', epoch: 'g', seq: 1, version: 3, documents: [] });
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 3 });
});

test('依据等这一页自己写成的那一版从事件流回来', async (t) => {
  const { capability, take } = await setup(t);
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 3 });
  take({ type: 'write-end', receipt: { epoch: 'e', version: 4 } });
  let got = null;
  const waiting = capability.basis().then((basis) => (got = basis));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(got, null);
  take(change(6, 4));
  await waiting;
  assert.deepEqual(got, { kind: 'artifact', version: 4 });
});

test('采纳：交的是最少的改动；回答丢了用同一个编号重交；那一版的改动到了才算完', async (t) => {
  let tries = 0;
  const { capability, take, sent } = await setup(t, { answers: { commit: ({ operation }) => (++tries === 1 ? null : [200, { operation, version: 4, at: '', changed: ['elements/a'] }]) } });
  let done = false;
  const committing = commitOf(capability, 3).then((receipt) => ((done = true), receipt));
  while (sent('commit').length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(done, false);
  take(change(6, 4));
  assert.equal((await committing).version, 4);
  const [first, second] = sent('commit').map((one) => one.body);
  assert.deepEqual(first, second);
  assert.deepEqual(first.writes, [{ op: 'update', path: 'elements/a', patch: { x: 9 } }]);
  assert.deepEqual([first.session, first.proposal, first.inputs, first.basis], ['s', 'p-1', { by: 9 }, { kind: 'artifact', version: 3 }]);
});

test('依据被拒而没有新的改动在路上：版本号按模块现在说的算，下一次才对得上', async (t) => {
  const { capability, take } = await setup(t, { answers: {
    commit: () => [409, { error: { code: 'stale', message: '变过', current: 3 } }],
    snapshot: () => [200, { epoch: 'e', seq: 6, version: 3, documents: [] }],
  } });
  take(change(6, 4)); // 事件说第 4 版，版本记录没记成
  await assert.rejects(commitOf(capability, 4), { code: 'stale' });
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 3 });
});

test('依据被拒而新的改动还没到：等它来，不跟着模块的版本号走', async (t) => {
  const { capability } = await setup(t, { answers: {
    commit: () => [409, { error: { code: 'stale', message: '变过', current: 4 } }],
    snapshot: () => [200, { epoch: 'e', seq: 6, version: 4, documents: [] }],
  } });
  await assert.rejects(commitOf(capability, 3), { code: 'stale' });
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 3 });
});

test('碰到锁着的：不重试，照实说，不带编号', async (t) => {
  const { capability, sent } = await setup(t, { answers: { commit: () => [409, { error: { code: 'locked', message: '元素 a3 现在是锁着的' } }] } });
  await assert.rejects(commitOf(capability, 3), (error) => error.code === 'locked' && error.message.includes('锁') && !error.message.includes('a3'));
  assert.equal(sent('commit').length, 1);
});

test('算不出来：给人看的话不带编号和英文；同样的问题只上报一次，报不上不影响', async (t) => {
  const { capability, sent } = await setup(t, { compute: '(inputs, artifact, kit) => inputs.by > 50 ? kit.row(["zz"], { gap: 1 }) : nothing.at.all' });
  const artifact = { docs, boxes: {} };
  for (const by of [60, 70]) await assert.rejects(capability.compute('p-1', { by }, artifact), { message: '要动的内容已经不在白板上了' });
  await assert.rejects(capability.compute('p-1', { by: 1 }, artifact), { message: '这块面板的算法出了错，可以请助手改一改' });
  const troubles = sent('proposals/p-1/trouble').map((one) => one.body);
  assert.deepEqual(troubles.map((one) => [one.reason, one.inputs.by]), [['error', 60], ['error', 1]]);
  assert.match(troubles[0].message, /zz/);
});

test('采纳：一直没有回答的请求到点就中止，用同一个编号重交；总共不超过总时限', { timeout: 5000 }, async (t) => {
  let tries = 0;
  const { capability, take, sent } = await setup(t, { limits: { attempt: 60, commit: 5000 }, answers: { commit: ({ operation }) => (++tries === 1 ? 'hang' : [200, { operation, version: 4, at: '', changed: ['elements/a'] }]) } });
  const committing = commitOf(capability, 3);
  while (sent('commit').length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  take(change(6, 4));
  assert.equal((await committing).version, 4);
  const [first, second] = sent('commit').map((one) => one.body);
  assert.deepEqual(first, second);
});

test('采纳：每次都没有回答，到总时限就停下来，说不确定，带着操作编号', { timeout: 5000 }, async (t) => {
  const { capability, sent } = await setup(t, { limits: { attempt: 60, commit: 500 }, answers: { commit: () => 'hang' } });
  const started = performance.now();
  const { operation } = await commitOf(capability, 3).then(() => assert.fail('应该失败'), (error) => (assert.deepEqual([error.code, error.message], ['unsure', '连不上白板，不确定写进去没有']), error));
  assert.ok(performance.now() - started < 1500);
  assert.deepEqual([...new Set(sent('commit').map((one) => one.body.operation))], [operation]);
  assert.ok(sent('commit').length > 1);
});

test('采纳：头一次没收到回答，重交又被不是模块的失败挡回来：还是不确定；模块明确拒绝的才算没写', { timeout: 5000 }, async (t) => {
  let tries = 0;
  let second = () => [502, '网关'];
  const { capability } = await setup(t, { limits: { attempt: 60, commit: 400 }, answers: { commit: () => (++tries === 1 ? null : second()) } });
  await assert.rejects(commitOf(capability, 3), { code: 'unsure' });
  tries = 0;
  second = () => [500, { error: { code: 'log_failed', message: '版本记录读不了' } }];
  await assert.rejects(commitOf(capability, 3), { code: 'unsure' });
  tries = 0;
  second = () => [409, { error: { code: 'locked', message: '锁着' } }];
  await assert.rejects(commitOf(capability, 3), { code: 'locked' });
  tries = 1;
  second = () => [502, '网关'];
  await assert.rejects(commitOf(capability, 3), { code: 'unavailable', message: '白板没收下这次改动，什么都没写' });
});

test('不确定的那次后来怎样了：只查不交；读不到、不回答就接着等，重连了马上再查；连着两次都没有才算没写进去', { timeout: 5000 }, async (t) => {
  const receipt = { operation: 'view-1', version: 4, at: '', changed: ['elements/a'] };
  const none = [404, { error: { code: 'not_found', message: '没有' } }];
  const answers = { outcomes: () => [200, { rev: 0, items: [] }] };
  const { capability, take, sent } = await setup(t, { limits: { attempt: 60, commit: 400 }, answers });
  // 没有、读不到、不回答、没有、没有。
  const turns = [none, null, 'hang', none, none];
  answers['operations/view-1'] = () => turns.shift();
  assert.equal(await capability.outcomeOf('view-1'), null);
  assert.equal(turns.length, 0);
  // 前面排着的提交还没做完，模块不回答 outcomes：回执里没有说明不了什么。
  answers.outcomes = () => 'hang';
  answers['operations/view-1'] = () => none;
  const asked = sent('operations/view-1').length;
  let got;
  const outcome = capability.outcomeOf('view-1').then((one) => (got = one));
  while (sent('outcomes').length < 8) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(got, undefined);
  assert.equal(sent('operations/view-1').length, asked);
  // 写成了：和平常一样，等那一版到了才算完。
  answers.outcomes = () => [200, { rev: 0, items: [] }];
  answers['operations/view-1'] = () => [200, receipt];
  await new Promise((resolve) => setTimeout(resolve, 80)); // 上一次问的到了时限，正歇着
  const from = performance.now();
  take({ type: 'snapshot', epoch: 'e', seq: 6, version: 4, documents: [] });
  await outcome;
  assert.ok(performance.now() - from < 200, '重连了还在歇着');
  assert.deepEqual(got, receipt);
  assert.equal(sent('commit').length, 0);
});

test('取面板列表的请求挂住了：到时限就放开，重连、来了新方案都看得到', { timeout: 5000 }, async (t) => {
  let rev = 1;
  let hang = true; // 下一个请求挂住
  const { capability, take, sent } = await setup(t, { limits: { attempt: 60, commit: 400 }, answers: {
    proposals: () => (hang ? ((hang = false), 'hang') : [200, { rev, proposals: [{ ...panel('() => []'), title: `第 ${rev} 版` }] }]),
  } });
  // setup 等到列表来了才回答：头一次挂住也等得到。
  assert.equal(capability.list()[0].title, '第 1 版');
  hang = true;
  take({ type: 'snapshot', epoch: 'e', seq: 6, version: 3, documents: [] }); // 又挂住
  rev = 2;
  take({ type: 'proposals', seq: 7, epoch: 'e', rev: 2 });
  while (capability.list()[0].title !== '第 2 版') await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sent('proposals').length, 4);
});

test('算法交回放不进白板的元素：先按编辑器的规整过一遍，认不出来的不画，说清楚是哪个，并上报', async (t) => {
  const settle = (documents, changes) => ({
    changes: new Map([...changes].filter(([, data]) => data?.type !== 'arrow').map(([path, data]) => [path, data && { ...data, tilt: 0 }])),
    unreadable: [...changes].filter(([, data]) => data?.type === 'arrow').map(([path]) => ({ path, what: '新加的箭头' })),
  });
  const { capability, sent } = await setup(t, { compute: `(inputs) => inputs.by < 50
    ? [{ op: 'update', path: 'elements/a', patch: { x: inputs.by } }]
    : [{ op: 'update', path: 'elements/a', patch: { x: inputs.by } }, { op: 'set', path: 'elements/link9', data: { type: 'arrow', from: 'a' } }]` });
  const artifact = { docs, boxes: {} };
  assert.deepEqual(await capability.compute('p-1', { by: 7 }, artifact, { settle }), { changes: { 'elements/a': { type: 'note', x: 7, y: 0, tilt: 0 } }, skippedLocked: 0 });
  for (const by of [60, 70]) await assert.rejects(capability.compute('p-1', { by }, artifact, { settle }), (error) => error.code === 'invalid' && error.message === '新加的箭头放不进白板，可以请助手改一改');
  const troubles = sent('proposals/p-1/trouble').map((one) => one.body);
  assert.deepEqual(troubles.map((one) => [one.reason, one.inputs.by]), [['invalid', 60]]);
  assert.match(troubles[0].message, /elements\/link9/);
});

test('回执认纪元：换过进程之后，旧进程迟到的回执不算；新进程的回执早于它的快照，记着等它', async (t) => {
  const { capability, take } = await setup(t);
  take({ type: 'snapshot', epoch: 'f', seq: 2, version: 1, log: 'new', documents: [] });
  take({ type: 'write-end', receipt: { epoch: 'e', seq: 10, version: 10 } });
  assert.deepEqual(await capability.basis(), { kind: 'artifact', version: 1, log: 'new' });

  take({ type: 'write-end', receipt: { epoch: 'g', seq: 1, version: 2 } });
  let got = null;
  const waiting = capability.basis().then((basis) => (got = basis));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(got, null);
  take({ type: 'snapshot', epoch: 'g', seq: 1, version: 2, documents: [] });
  await waiting;
  assert.equal(got.version, 2);

  // 等着旧进程写的那一版时模块换了进程：不用再等。
  take({ type: 'write-end', receipt: { epoch: 'g', seq: 9, version: 9 } });
  const freed = capability.basis();
  take({ type: 'snapshot', epoch: 'h', seq: 0, version: 3, documents: [] });
  assert.equal((await freed).version, 3);
});

test('依据被拒后问现在是第几版：一直不回答也在总时限里结束', { timeout: 3000 }, async (t) => {
  const { capability, seen } = await setup(t, { limits: { attempt: 40, commit: 100 }, answers: {
    commit: () => [409, { error: { code: 'stale', message: '变过', current: 4 } }],
    snapshot: () => 'hang',
  } });
  const from = performance.now();
  await assert.rejects(commitOf(capability, 3), { code: 'stale' });
  assert.ok(performance.now() - from < 400);
  assert.ok(seen.some((one) => one.path === 'snapshot'));
});

test('一次采纳前后的整份内容：凭操作编号找到那一版，带着取值；编号认不出、那一版的内容丢了是没有，连不上、一直不回答是暂时没读到', { timeout: 5000 }, async (t) => {
  const old = { 'elements/a': { type: 'note', x: 0, y: 0 } };
  const { capability } = await setup(t, { limits: { attempt: 60, commit: 500 }, answers: {
    'operations/view-1': () => [200, { operation: 'view-1', version: 3, changed: ['elements/a'] }],
    'operations/view-2': () => [200, { operation: 'view-2', version: 2, changed: ['elements/a'] }],
    'operations/view-3': () => [200, { operation: 'view-3', version: 3, changed: [] }],
    'history/2': () => [200, { version: 2, documents: old, hashes: {} }],
    'history/3': () => [200, { version: 3, documents: docs, hashes: {} }],
    'operations/view-4': () => [200, { operation: 'view-4', version: 3, changed: ['elements/a'], inputs: { by: 2 } }],
    'operations/view-5': () => [200, { operation: 'view-5', version: 6, changed: ['elements/a'] }],
    'operations/view-6': () => [503, { error: { code: 'unavailable', message: '忙' } }],
    'operations/view-7': () => [500, { error: { code: 'log_failed', message: '版本记录读不了' } }],
    'history/1': () => 'hang',
    'history/5': () => [422, { error: { code: 'bad_file', message: '图丢了' } }],
    'history/6': () => [200, { version: 6, documents: docs, hashes: {} }],
    'proposals/p-1/adoptions': () => [200, { adoptions: [{ operation: 'view-1', version: 3 }] }],
    'proposals/p-2/adoptions': () => [503, { error: { code: 'unavailable', message: '忙' } }],
  } });
  assert.deepEqual(await capability.statesOf('view-1'), { before: old, after: docs });
  assert.deepEqual((await capability.statesOf('view-4')).inputs, { by: 2 });
  for (const operation of ['view-3', 'view-5', 'view-9']) assert.equal(await capability.statesOf(operation), null, operation);
  for (const operation of ['view-2', 'view-6', 'view-7']) await assert.rejects(capability.statesOf(operation), { code: 'unavailable' }, operation);
  assert.deepEqual(await capability.adoptionsOf('p-1'), [{ operation: 'view-1', version: 3 }]);
  assert.deepEqual(await capability.adoptionsOf('p-9'), []);
  await assert.rejects(capability.adoptionsOf('p-2'), { code: 'unavailable' });
});

test('放不进的带着原因：报给助手的话里写在路径后面', async (t) => {
  const { capability, sent } = await setup(t, { answers: { 'proposals/p-1/trouble': () => [200, {}] } });
  const settle = () => ({ changes: new Map(), unreadable: [{ path: 'board/meta', what: '新的白板标题', reason: '撤销退不回来' }, { path: 'elements/x', what: '箭头' }] });
  await assert.rejects(capability.compute('p-1', { by: 5 }, { docs, boxes: {} }, { settle }), { message: '新的白板标题等 2 个放不进白板，可以请助手改一改' });
  assert.equal(sent('proposals/p-1/trouble')[0].body.message, '白板认不出这些元素：board/meta（撤销退不回来）、elements/x');
});
