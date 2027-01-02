// 视图里方案的那一侧（view/host/capabilities/proposals.mjs）：依据怎么取、采纳怎么交、算不出来怎么说。模块换成替身，Worker 换成线程。
import assert from 'node:assert/strict';
import test from 'node:test';
import { oneLine } from '../plugin/lib/text.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';

const format = await board.proposal();

const docs = { 'elements/a': { type: 'note', x: 0, y: 0 }, 'elements/b': { type: 'note', x: 100, y: 0, locked: true } };
const panel = (compute) => ({
  id: 'p-1', thread: 't-1', title: '挪', controls: [{ id: 'by', kind: 'slider', label: '挪多远', min: 0, max: 100, step: 1, value: 0 }], presets: [], adopted: [], compute,
});

/** `answers`：{ 路由末尾: (请求体) => [状态, 回答] 或 null（断开） }。 */
async function setup(t, { compute = '(inputs) => [{ op: "update", path: "elements/a", patch: { x: inputs.by } }]', answers = {}, limits, outward } = {}) {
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
  const link = connectProposals({ id: 'f', session: 's', format, spawn: nodeSpawn, limits, outward });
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

test('依据被拒，重问时模块已经换了进程：版本号说的是另一份记录，不拿来用，等快照', async (t) => {
  const { capability } = await setup(t, { answers: {
    commit: () => [409, { error: { code: 'stale', message: '变过', current: 9 } }],
    snapshot: () => [200, { epoch: 'f', seq: 5, version: 9, documents: [] }],
  } });
  await assert.rejects(commitOf(capability, 3), { code: 'stale' });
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

/** 列表上问题跟着上报走的模块：`report(请求体)` 回答上报的结果（不给就是记下了）；adopted() 是有人采纳成功过。 */
function troubled(compute, report = () => true) {
  let rev = 1;
  let trouble;
  return {
    answers: {
      proposals: () => [200, { rev, proposals: [{ ...panel(compute), ...(trouble ? { trouble } : {}) }] }],
      'proposals/p-1/trouble': ({ reason, message, inputs }) => {
        const answer = report();
        if (answer !== true) return answer;
        trouble = { reason, message: oneLine(message, 500), inputs, at: '' };
        return [200, { rev: ++rev }];
      },
    },
    adopted: () => ((trouble = undefined), ++rev),
    rev: () => rev,
  };
}
const rest = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
/** 算一次（算不出来的），等上报有结果、列表跟上。 */
async function wrong({ capability, take }, module, by) {
  await assert.rejects(capability.compute('p-1', { by }, { docs, boxes: {} }));
  await rest();
  take({ type: 'proposals', epoch: 'e', seq: 5, rev: module.rev() });
  await rest();
}

test('算不出来：给人看的话不带编号和英文；一直拖动，同一个问题只报一次，换了问题才再报', async (t) => {
  const module = troubled('(inputs, artifact, kit) => inputs.by > 50 ? kit.row(["zz"], { gap: 1 }) : nothing.at.all');
  const { capability, sent, take } = await setup(t, { answers: module.answers });
  const artifact = { docs, boxes: {} };
  // 上报还没有结果、列表还没带上它的时候一帧接一帧。
  await Promise.all([60, 61, 62].map((by) => capability.compute('p-1', { by }, artifact).catch(() => {})));
  for (const by of [63, 64, 65]) await assert.rejects(capability.compute('p-1', { by }, artifact), { message: '要动的内容已经不在白板上了' });
  assert.equal(sent('proposals/p-1/trouble').length, 1);
  await wrong({ capability, take }, module, 70);
  await wrong({ capability, take }, module, 71);
  assert.equal(sent('proposals/p-1/trouble').length, 1);
  await assert.rejects(capability.compute('p-1', { by: 1 }, artifact), { message: '这块面板的算法出了错，可以请助手改一改' });
  const troubles = sent('proposals/p-1/trouble').map((one) => one.body);
  assert.deepEqual(troubles.map((one) => [one.reason, one.inputs.by > 50]), [['error', true], ['error', false]]);
  assert.match(troubles[0].message, /zz/);
});

test('上报时断线、超时：再算出同样的错照样报；很长、带换行的报错也认得是同一个', async (t) => {
  const results = [null, 'hang', [502, '网关']];
  const module = troubled('() => { throw new Error(("长\\n  ".repeat(400))) }', () => (results.length ? results.shift() : true));
  const link = await setup(t, { answers: module.answers, limits: { attempt: 20, commit: 400 } });
  for (let time = 0; time < 6; time += 1) await wrong(link, module, 1);
  assert.equal(link.sent('proposals/p-1/trouble').length, 4); // 三次没报上，第四次报上了，之后不再报
});

test('报上了、列表一时取不到：列表带上它之前，同样的问题不再报', async (t) => {
  const module = troubled('() => nothing.at.all');
  let down = false;
  const { capability, sent } = await setup(t, { answers: { ...module.answers, proposals: () => (down ? null : module.answers.proposals()) } });
  const compute = () => assert.rejects(capability.compute('p-1', { by: 1 }, { docs, boxes: {} }));
  down = true;
  await compute();
  await rest();
  await compute();
  down = false;
  await rest(400);
  assert.ok(capability.list()[0].trouble);
  await compute();
  assert.equal(sent('proposals/p-1/trouble').length, 1);
});

test('报过之后采纳成功过（哪个窗口都算）：再出同样的问题当新的报', async (t) => {
  const module = troubled('() => nothing.at.all');
  const link = await setup(t, { answers: module.answers });
  await wrong(link, module, 1);
  await wrong(link, module, 2);
  assert.equal(link.sent('proposals/p-1/trouble').length, 1);
  link.take({ type: 'proposals', epoch: 'e', seq: 6, rev: module.adopted() });
  await rest();
  await wrong(link, module, 3);
  await wrong(link, module, 4);
  assert.deepEqual(link.sent('proposals/p-1/trouble').map((one) => one.body.inputs.by), [1, 3]);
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
  const { operation } = await commitOf(capability, 3).then(() => assert.fail('应该失败'), (error) => (assert.deepEqual([error.code, error.message], ['unsure', '不确定写进去没有']), error));
  assert.ok(performance.now() - started < 1500);
  assert.deepEqual([...new Set(sent('commit').map((one) => one.body.operation))], [operation]);
  assert.ok(sent('commit').length > 1);
});

test('采纳：不是模块的 5xx 不等于没写，拿同一个编号重交，一直是就不确定；模块明确拒绝、平台拒收的才算没写', { timeout: 5000 }, async (t) => {
  let turns = [];
  const { capability, sent, take } = await setup(t, { limits: { attempt: 60, commit: 400 }, answers: { commit: () => (turns.length > 1 ? turns.shift() : turns[0]) } });
  const error = (status, code) => [status, { error: { code, message: '原因' } }];
  const [bridge, refused] = [[502, '网关'], { code: 'unavailable', message: '白板没收下这次改动，什么都没写' }];
  for (const [answers, outcome] of [
    [[bridge], { code: 'unsure' }],
    [[null, bridge], { code: 'unsure' }],
    [[bridge, error(500, 'log_failed')], { code: 'unsure' }],
    [[bridge, [413, '太大']], { code: 'unsure' }],
    [[bridge, error(409, 'locked')], { code: 'locked' }],
    [[[413, '太大']], refused],
    [[error(500, 'log_failed')], refused],
    [[[400, { error: { code: 'invalid', message: 'elements/a：不行', say: '这一处放不下' } }]], { code: 'unavailable', message: '这一处放不下' }],
  ]) {
    turns = [...answers];
    await assert.rejects(commitOf(capability, 3), outcome, JSON.stringify(answers));
  }
  const before = sent('commit').length;
  turns = [bridge, [200, { operation: 'x', version: 4, at: '', changed: ['elements/a'] }]];
  const committing = commitOf(capability, 3);
  await rest(400);
  take(change(6, 4));
  assert.equal((await committing).version, 4);
  const bodies = sent('commit').slice(before).map((one) => one.body);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0], bodies[1]);
});

test('采纳：模块回 internal（没料到的错，可能已经写进去了）：不当没写，也不等到总时限，马上算不确定、交给查回执', { timeout: 5000 }, async (t) => {
  const { capability, sent } = await setup(t, { answers: { commit: () => [500, { error: { code: 'internal', message: '没料到' } }] } });
  const { code, operation } = await commitOf(capability, 3).then(() => assert.fail('应该失败'), (error) => error);
  assert.equal(code, 'unsure');
  assert.deepEqual(sent('commit').map((one) => one.body.operation), [operation]);
});

test('不确定的那次后来怎样了：只查不交；读不到、不回答就接着等，重连了马上再查；一次「没有」就是没写进去', { timeout: 5000 }, async (t) => {
  const receipt = { operation: 'view-1', version: 4, at: '', changed: ['elements/a'] };
  const answers = {};
  const { capability, take, sent, seen } = await setup(t, { limits: { attempt: 60, commit: 400 }, answers });
  const others = () => seen.filter(({ path }) => path !== 'operations/view-1').length;
  const before = others();
  // 连不上、挂着不回答（模块在等那次提交做完）、版本记录读不了、没有。
  const turns = [null, 'hang', [500, { error: { code: 'log_failed', message: '版本记录读不了' } }], [404, { error: { code: 'not_found', message: '没有' } }]];
  answers['operations/view-1'] = () => turns.shift();
  assert.equal(await capability.outcomeOf('view-1'), null);
  assert.deepEqual([turns.length, sent('operations/view-1').length, others()], [0, 4, before]);
  // 写成了：和平常一样，等那一版到了才算完。
  answers['operations/view-1'] = () => null;
  let got;
  const outcome = capability.outcomeOf('view-1').then((one) => (got = one));
  while (sent('operations/view-1').length < 7) await new Promise((resolve) => setTimeout(resolve, 10)); // 问了三次，接下来歇一秒
  assert.equal(got, undefined);
  answers['operations/view-1'] = () => [200, receipt];
  const from = performance.now();
  take({ type: 'snapshot', epoch: 'e', seq: 6, version: 4, documents: [] });
  await outcome;
  assert.ok(performance.now() - from < 200, '重连了还在歇着');
  assert.deepEqual(got, receipt);
  assert.equal(sent('commit').length, 0);
});

test('换了纪元以后才答的那一份是上一个纪元的：号更大也不收；和上次一样的不再说', async (t) => {
  const waiting = [];
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => waiting.push((rev, ...ids) => resolve(Response.json({ rev, proposals: ids.map((id) => ({ ...panel('() => []'), id })) })))));
  const { capability, take, close } = connectProposals({ id: 'f', session: 's1', format: { words: {}, kit: '' } });
  t.after(close);
  const ids = () => capability.list().map((one) => one.id);
  take({ type: 'snapshot', epoch: 'a', seq: 0, version: 1 });
  take({ type: 'snapshot', epoch: 'b', seq: 0, version: 1 });
  assert.equal(waiting.length, 2);
  waiting[0](8, 'old');
  await rest();
  assert.deepEqual(ids(), []);
  waiting[1](7, 'new');
  await rest();
  assert.deepEqual(ids(), ['new']);
  let told = 0;
  capability.onChange(() => (told += 1));
  take({ type: 'proposals', epoch: 'b', seq: 1, rev: 8 });
  waiting[2](8, 'new');
  await rest();
  assert.equal(told, 0);
  take({ type: 'proposals', epoch: 'b', seq: 2, rev: 9 });
  waiting[3](9, 'new', 'more');
  await rest();
  assert.deepEqual([told, ids()], [1, ['new', 'more']]);
});

test('文件没了就歇着，又取了快照再试；关掉以后不再取', async (t) => {
  let answer = [404, 'not_found'];
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json({ error: { code: answer[1], message: '不行' } }, { status: answer[0] })));
  const asked = () => globalThis.fetch.mock.callCount();
  const { take, close } = connectProposals({ id: 'f', session: 's1', format: { words: {}, kit: '' } });
  t.after(close);
  take({ type: 'snapshot', epoch: 'a', seq: 0, version: 1 });
  await rest(400); // 头一次再试是 250 毫秒
  assert.equal(asked(), 1);
  answer = [503, 'unavailable'];
  take({ type: 'snapshot', epoch: 'a', seq: 1, version: 1 });
  await rest(400);
  assert.equal(asked(), 3);
  close();
  await rest(700);
  assert.equal(asked(), 3);
});

test('算法交回放不进白板的元素：先按编辑器的规整过一遍，认不出来的不画，说清楚是哪个，并上报', async (t) => {
  const settle = (documents, changes) => ({
    changes: new Map([...changes].filter(([, data]) => data?.type !== 'arrow').map(([path, data]) => [path, data && { ...data, tilt: 0 }])),
    unreadable: [...changes].filter(([, data]) => data?.type === 'arrow').map(([path]) => ({ path, what: '新加的箭头' })),
  });
  const module = troubled(`(inputs) => inputs.by < 50
    ? [{ op: 'update', path: 'elements/a', patch: { x: inputs.by } }]
    : [{ op: 'update', path: 'elements/a', patch: { x: inputs.by } }, { op: 'set', path: 'elements/link9', data: { type: 'arrow', from: 'a' } }]`);
  const { capability, sent } = await setup(t, { answers: module.answers });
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

  // 新进程的快照比它的回执旧：快照到了还要等那一版。
  take({ type: 'write-end', receipt: { epoch: 'i', seq: 2, version: 5 } });
  let last = null;
  const later = capability.basis().then((basis) => (last = basis));
  take({ type: 'snapshot', epoch: 'i', seq: 1, version: 4, documents: [] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(last, null);
  take({ type: 'change', epoch: 'i', seq: 2, version: 5, changes: {} });
  await later;
  assert.equal(last.version, 5);
});

test('回执没带版本号（旧模块）：依据不等它', async (t) => {
  const { capability, take } = await setup(t);
  take({ type: 'write-end', receipt: { epoch: 'e', seq: 6 } });
  const quick = await Promise.race([capability.basis(), new Promise((resolve) => setTimeout(resolve, 500, null))]);
  assert.equal(quick?.version, 3);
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

test('按版本记录认出的重发：回执带来的内容比这一批新，事件没到之前就算越过这一批那一版，依据等它到', async (t) => {
  const { capability, take } = await setup(t);
  take({ type: 'snapshot', epoch: 'f', seq: 0, version: 4, documents: [] });
  take({ type: 'write-end', receipt: { epoch: 'f', seq: 1, version: 4, current: 5, recorded: true } });
  assert.equal(capability.isPast(4), true);
  let basis = null;
  capability.basis().then((one) => (basis = one));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(basis, null);
  take({ type: 'change', epoch: 'f', seq: 1, version: 5, changes: {} });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(basis, { kind: 'artifact', version: 5 });
});

test('效果往外发：变了的、收起了的各叫一次；一样的、没画着时的收起、关了以后的不叫；没接去处就什么都不做', async (t) => {
  const said = [];
  const link = await setup(t, { outward: { drawn: (effect) => said.push(effect), cleared: () => said.push('收起') } });
  const { capability } = link;
  const effect = (x, version = 3) => ({ docs, changes: { 'elements/a': { type: 'note', x, y: 0 } }, version });
  capability.cleared();
  assert.deepEqual(said, []);
  capability.drawn('p-1', effect(1));
  capability.drawn('p-1', effect(1));
  capability.drawn('p-1', effect(2));
  capability.drawn('p-1', effect(2, 4));
  capability.cleared();
  capability.cleared();
  capability.drawn('p-1', effect(2, 4));
  assert.deepEqual(said.map((one) => (one === '收起' ? one : [one.proposal, one.changes['elements/a'].x, one.version])), [['p-1', 1, 3], ['p-1', 2, 3], ['p-1', 2, 4], '收起', ['p-1', 2, 4]]);
  link.close();
  capability.drawn('p-1', effect(9));
  assert.equal(said.filter((one) => one !== '收起').length, 4);

  const plain = await setup(t);
  plain.capability.drawn('p-1', effect(1));
  plain.capability.cleared();
});
