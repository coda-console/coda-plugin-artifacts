// 条目账和它描述的写入要在同一步里：助手的写入、结果回报、关闭兜底、交出，对同一个文件的条目账来说，任意并发交错的结果都等于按某个先后顺序依次执行的结果；
// 投递是网络调用，不包在锁里。每个交错用闸门（假知会、被包住的缓冲层写入）固定下来。docs/module-api.md 第 11 节「写入归属」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { assertShape, defer, handOut, lettersTold, replayViolations, report, roundsOf, settle, versionOf, versionOfElement, versionsOf, writeText } from './support/items.mjs';

/** 包住缓冲层的写入：第一笔 agent 写入落成版本之后停住，等 release。回答 { committed, release }。 */
function holdAfterCommit(env) {
  const real = env.buffer.write.bind(env.buffer);
  const committed = defer();
  const release = defer();
  let held = false;
  env.buffer.write = async (...args) => {
    const receipt = await real(...args);
    if (args[2].actor === 'agent' && !held) {
      held = true;
      committed.resolve();
      await release.promise;
    }
    return receipt;
  };
  return { committed, release };
}

test('(a) 首笔带编号的写入已经落成版本，回报在这时插进来：条目是没做成，开始时间和版本点按版本记录里的写入定下；再报一次也不会变', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const { committed, release } = holdAfterCommit(env);
  const pending = writeText(env, '有实际改动', { item: `${thread.id}#1` });
  await committed.promise;
  const reporting = report(env, thread, 'failed');
  await Promise.race([reporting, settle()]);
  release.resolve();
  await Promise.all([pending, reporting]);
  const [first] = await roundsOf(env, thread);
  assert.ok(first.startedAt, '版本 2 明明记着属于这一条，它就是开始过的');
  assertShape(first, { state: 'failed', versionPoint: 2, reason: '结果 failed' });
  await report(env, `${thread.id}#1`, 'failed', { text: '再报一次' });
  assertShape((await roundsOf(env, thread))[0], { state: 'failed', versionPoint: 2, reason: '再报一次' });
  assert.deepEqual((await versionsOf(env)).map((line) => [line.version, line.item ?? null]), [[2, `${thread.id}#1`], [1, null]]);
});

test('(b) 两笔无编号写入先后到达，其间另一条进入处理中：每笔的归属都按它落成版本时的账（按版本顺序重放，处理中 1 条必须推断到它、2 条以上不能归属）', async (t) => {
  const env = await baselineEnv(t);
  const a = await handOut(env);
  await writeText(env, '开始 A', { item: `${a.id}#1` });
  const b = await handOut(env, 'e4');
  const real = env.buffer.write.bind(env.buffer);
  const gate = defer();
  env.buffer.write = async (...args) => {
    if (args[2].inferred) await gate.promise;
    return real(...args);
  };
  const first = writeText(env, '未编号一', { elem: 'e5' });
  const second = writeText(env, '未编号二', { elem: 'e8' });
  const startsB = writeText(env, '开始 B', { item: `${b.id}#1`, elem: 'e4' });
  await settle();
  gate.resolve();
  const results = await Promise.all([first, second, startsB]);
  const versions = await versionsOf(env);
  assert.deepEqual(replayViolations(versions, ['e5', 'e8']), []);
  // 重放真的碰到了「处理中有两条」的写入（不是空过）：晚于第二条开始的无编号写入带提醒、不归属。
  const vb = (await versionOfElement(env, 'e4')).version;
  const late = [['e5', results[0]], ['e8', results[1]]].filter(([elem]) => versions.find((line) => line.elements?.ids?.includes(elem)).version > vb);
  for (const [, result] of late) assert.match(result.notice ?? '', /2 条/);
  assert.ok(late.length + versions.filter((line) => line.inferred).length >= 1);
});

test('(c) 同一线程同时交给两个会话：两封信写的是同一个条目，账上每一封都查得到（收件会话、信编号），不只留第一个', async (t) => {
  const calls = defer();
  const ack = defer();
  let told = 0;
  const env = await baselineEnv(t, { tell: async () => { if (++told === 2) calls.resolve(); await ack.promise; return { told: true }; } });
  const thread = await env.comments.create(env.id, { anchor: '', label: '并发', text: '并发' });
  const first = env.comments.send(env.id, thread.id, { session: 's1', to: 's1' });
  const second = env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  await calls.promise;
  ack.resolve();
  await Promise.all([first, second]);
  const sent = lettersTold(env);
  assert.equal(sent.length, 2);
  const rounds = await roundsOf(env, thread);
  assert.equal(rounds.length, 1, '同一个条目');
  const recorded = (rounds[0].letters ?? []).map(({ letter, to }) => [letter, to]);
  assert.deepEqual(recorded.sort(), sent.map(({ letter, to }) => [letter, to]).sort());
  assert.deepEqual(sent.map(({ item }) => item), [`${thread.id}#1`, `${thread.id}#1`]);
});

test('(d) 重发的投递还没返回，原收件人报了完成：这封重发的信照样查得到（记在它写的那一轮上），第 1 轮仍是已处理', async (t) => {
  const started = defer();
  const gate = defer();
  let gated = false;
  const env = await baselineEnv(t, { tell: async () => { if (gated) { started.resolve(); await gate.promise; } return { told: true }; } });
  const thread = await handOut(env);
  gated = true;
  const resend = env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  await started.promise;
  await report(env, thread, 'done');
  gate.resolve();
  await resend;
  const sent = lettersTold(env);
  assert.deepEqual(sent.map(({ item }) => item), [`${thread.id}#1`, `${thread.id}#1`]);
  const rounds = await roundsOf(env, thread);
  assert.deepEqual(rounds.map((one) => [one.round, one.state]), [[1, 'done']]);
  assert.ok((rounds[0].letters ?? []).some(({ letter, to }) => letter === sent[1].letter && to === 's2'), '重发的这封信记在账上');
});

test('(e) 处理中再次交出，投递等待期间文件又有了新版本：新一轮的基准版本是落账那一刻的版本，上一轮的版本点是它最后一笔写入的版本', async (t) => {
  const started = defer();
  const gate = defer();
  let gated = false;
  const env = await baselineEnv(t, { tell: async () => { if (gated) { started.resolve(); await gate.promise; } return { told: true }; } });
  const thread = await handOut(env);
  await writeText(env, '助手改的', { item: `${thread.id}#1` });
  assert.equal(await versionOf(env), 2);
  gated = true;
  const sending = env.comments.send(env.id, thread.id, { session: 's1' });
  await started.promise;
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e4', patch: { text: '人在投递期间改的' } }], { actor: 'person', session: 's1' });
  assert.equal(await versionOf(env), 3);
  gate.resolve();
  await sending;
  const [first, second] = await roundsOf(env, thread);
  assertShape(first, { state: 'done', inferred: true, versionPoint: 2 });
  assertShape(second, { round: 2, state: 'delivered', base: 3 });
});

test('(f) 没有实质改动的写入（用原值 update）：照常接受和返回，但不算开始处理、不动版本点；之后别人的版本也不会被记成这一条的版本点', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  const same = async () => {
    const { full: [now] } = await env.call('read', { file: FILE, ids: ['e3'] });
    return writeText(env, now.data.text, { item });
  };
  const result = await same();
  assert.equal(result.written, true);
  assert.equal(await versionOf(env), 1, '没有产生版本');
  assertShape((await roundsOf(env, thread))[0], { state: 'delivered', versionPoint: null, startedAt: null });
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e4', patch: { text: '人改了别的元素' } }], { actor: 'person', session: 's1' });
  await same();
  assertShape((await roundsOf(env, thread))[0], { state: 'delivered', versionPoint: null, startedAt: null });
  await writeText(env, '真改了', { item });
  assertShape((await roundsOf(env, thread))[0], { state: 'processing', versionPoint: 3 });
  await same();
  assertShape((await roundsOf(env, thread))[0], { state: 'processing', versionPoint: 3 });
  assert.deepEqual((await versionsOf(env)).map((line) => [line.version, line.item ?? null]), [[3, item], [2, null], [1, null]]);
});

test('可串行化（写入）：显式、无编号的写入同时发出，每笔的归属都等于按落成版本的先后依次执行的结果', async (t) => {
  const env = await baselineEnv(t);
  const a = await handOut(env);
  const b = await handOut(env, 'e4');
  const c = await handOut(env, 'e5');
  await writeText(env, '开始 A', { item: `${a.id}#1` });
  const tasks = [
    writeText(env, 'B', { item: `${b.id}#1`, elem: 'e4' }),
    writeText(env, '无编号 1', { elem: 'e6' }),
    writeText(env, '无编号 2', { elem: 'e7' }),
    writeText(env, 'C', { item: `${c.id}#1`, elem: 'e5' }),
    writeText(env, '无编号 3', { elem: 'e8' }),
    writeText(env, '无编号 4', { elem: 'e9' }),
    writeText(env, 'A 再写', { item: `${a.id}#1`, elem: 'e3' }),
  ];
  await Promise.all(tasks);
  assert.deepEqual(replayViolations(await versionsOf(env), ['e6', 'e7', 'e8', 'e9']), []);
});

test('可串行化（混合）：写入、回报、关闭兜底、交出同时发出：全部成功，账自洽（至多一轮没结束且是最后一轮；每一封送达的信都在账上）', async (t) => {
  const env = await baselineEnv(t);
  const a = await handOut(env);
  const b = await handOut(env, 'e4');
  await Promise.all([
    writeText(env, '开始 A', { item: `${a.id}#1`, elem: 'e3' }),
    writeText(env, '开始 B', { item: `${b.id}#1`, elem: 'e4' }),
    report(env, `${a.id}#1`, 'done'),
    writeText(env, '没带编号', { elem: 'e8' }),
    env.call('resolve', { file: FILE, thread: `${b.id}#1` }),
    env.comments.send(env.id, a.id, { session: 's1' }),
    env.comments.send(env.id, b.id, { session: 's1', to: 's2' }),
  ]);
  const items = (await env.comments.items(env.id)).items;
  for (const [thread, list] of Map.groupBy(items, (one) => one.thread)) {
    const open = list.filter((one) => one.state === 'delivered' || one.state === 'processing');
    assert.ok(open.length <= 1 && (open.length === 0 || open[0] === list.at(-1)), `${thread} 至多一轮没结束且是最后一轮`);
  }
  const booked = new Set(items.flatMap((one) => one.letters.map(({ letter }) => letter)));
  for (const { letter } of lettersTold(env)) assert.ok(booked.has(letter), `信 ${letter} 在账上`);
});
