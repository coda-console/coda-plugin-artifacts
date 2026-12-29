// 批注账（comments.json）：新增字段的校验表、读到结构不对的账时的行为、兼容基线（0.1.4 和起点提交写出的账）、
// 代码在每一条写账的路径上写出的账，关掉再重开都读得回来并通过校验（docs/module-api.md 第 10 节「账的字段」）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { checkLedger } from '../plugin/lib/ledger.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { onElement, report, writeText } from './support/items.mjs';
import { assertReadable, dequeue, draft, enqueue, handout, itemsOf, ledgerOf, ledgerPath, queueState, withdraw } from './support/queue.mjs';

const at = '2026-12-16T08:00:00.000Z';
const letter = { letter: 'l-000000000001', from: 's1', to: 's1', at };
const round = (extra = {}) => ({ round: 1, base: 1, letters: [letter], end: null, ...extra });
const ended = (extra = {}) => ({ state: 'done', at, reason: null, inferred: false, ...extra });
const ledger = (extra = {}) => ({ rev: 1, threads: [{ id: 't-a', messages: [] }], ...extra });

// 表里每一行：[说明, 账, 合法吗]。和 docs/module-api.md 的字段表一一对应。
const CASES = [
  ['没有 queue、writers（0.1.4 和起点提交写的）', ledger(), true],
  ['queue 为空数组', ledger({ queue: [] }), true],
  ['queue 一项', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1', at }] }), true],
  ['queue 两项（线程不同）', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1', at }, { id: 'q-2', thread: 't-b', by: 's2', at }] }), true],
  ['queue 不是数组', ledger({ queue: {} }), false],
  ['queue 是 null', ledger({ queue: null }), false],
  ['queue 项不是对象', ledger({ queue: ['t-a'] }), false],
  ['queue 项缺 thread', ledger({ queue: [{ id: 'q-1', by: 's1', at }] }), false],
  ['queue 项缺 id', ledger({ queue: [{ thread: 't-a', by: 's1', at }] }), false],
  ['queue 项 id 为空串', ledger({ queue: [{ id: '', thread: 't-a', by: 's1', at }] }), false],
  ['queue 项 id 不是字符串', ledger({ queue: [{ id: 7, thread: 't-a', by: 's1', at }] }), false],
  ['queue 两项 id 相同（线程不同）', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1', at }, { id: 'q-1', thread: 't-b', by: 's1', at }] }), false],
  ['queue 项 thread 为空串', ledger({ queue: [{ id: 'q-1', thread: '', by: 's1', at }] }), false],
  ['queue 项缺 by', ledger({ queue: [{ id: 'q-1', thread: 't-a', at }] }), false],
  ['queue 项 by 为空串', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: '', at }] }), false],
  ['queue 项 by 不是字符串', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 3, at }] }), false],
  ['queue 项缺 at', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1' }] }), false],
  ['queue 项 at 不是字符串', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1', at: 5 }] }), false],
  ['queue 同一个线程两项', ledger({ queue: [{ id: 'q-1', thread: 't-a', by: 's1', at }, { thread: 't-a', by: 's2', at }] }), false],
  ['writers 为空对象', ledger({ writers: {} }), true],
  ['writers 线程 → 会话', ledger({ writers: { 't-a': 's1' } }), true],
  ['writers 是数组', ledger({ writers: ['s1'] }), false],
  ['writers 值是空串', ledger({ writers: { 't-a': '' } }), false],
  ['writers 值不是字符串', ledger({ writers: { 't-a': 1 } }), false],
  ['writers 是 null', ledger({ writers: null }), false],
  ['reached 线程 → 消息编号', ledger({ reached: { 't-a': ['m-1'] } }), true],
  ['reached 里一条都没有', ledger({ reached: { 't-a': [] } }), true],
  ['reached 值不是数组', ledger({ reached: { 't-a': 'm-1' } }), false],
  ['reached 里有空串', ledger({ reached: { 't-a': [''] } }), false],
  ['reached 是数组', ledger({ reached: ['m-1'] }), false],
  ['followed 是版本号', ledger({ followed: 7 }), true],
  ['followed 为 0（一版都还没有）', ledger({ followed: 0 }), true],
  ['followed 为负', ledger({ followed: -1 }), false],
  ['followed 不是整数', ledger({ followed: 1.5 }), false],
  ['followed 不是数', ledger({ followed: '7' }), false],
  ['followed 是 null', ledger({ followed: null }), false],
  ['结束 done（没有 by）', ledger({ rounds: { 't-a': [round({ end: ended() })] } }), true],
  ['结束 failed（有原因）', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'failed', reason: '做不成' }) })] } }), true],
  ['结束 withdrawn（有 by）', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'withdrawn', by: 's2' }) })] } }), true],
  ['结束 withdrawn 缺 by', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'withdrawn' }) })] } }), false],
  ['结束 withdrawn 的 by 为空串', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'withdrawn', by: '' }) })] } }), false],
  ['结束 withdrawn 的 by 不是字符串', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'withdrawn', by: 4 }) })] } }), false],
  ['结束 done 带 by', ledger({ rounds: { 't-a': [round({ end: ended({ by: 's2' }) })] } }), false],
  ['结束 state 不认识', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'cancelled' }) })] } }), false],
  ['结束缺 inferred', ledger({ rounds: { 't-a': [round({ end: { state: 'withdrawn', at, reason: null, by: 's1' } })] } }), false],
  ['结束 reason 不是字符串或 null', ledger({ rounds: { 't-a': [round({ end: ended({ state: 'withdrawn', by: 's1', reason: 5 }) })] } }), false],
  ['轮次 0', ledger({ rounds: { 't-a': [round({ round: 0 })] } }), false],
  ['轮次重复', ledger({ rounds: { 't-a': [round(), round()] } }), false],
  ['轮次倒序', ledger({ rounds: { 't-a': [round({ round: 2 }), round({ round: 1 })] } }), false],
  ['信缺 to', ledger({ rounds: { 't-a': [round({ letters: [{ letter: 'l-1', from: 's1', at }] })] } }), false],
  ['没有信', ledger({ rounds: { 't-a': [round({ letters: [] })] } }), false],
  ['base 是 null', ledger({ rounds: { 't-a': [round({ base: null })] } }), true],
  ['base 是字符串', ledger({ rounds: { 't-a': [round({ base: '1' })] } }), false],
  ['读到的时刻', ledger({ rounds: { 't-a': [round({ read: at })] } }), true],
  ['读到的时刻不是字符串', ledger({ rounds: { 't-a': [round({ read: 5 })] } }), false],
  ['rounds 是数组', ledger({ rounds: [] }), false],
  ['rev 为负', ledger({ rev: -1 }), false],
  ['threads 的项没有 messages', ledger({ threads: [{ id: 't-a' }] }), false],
];

test('账的字段校验表：每一行合法的读得进、不合法的抛错（字段表见 module-api 第 10 节）', () => {
  for (const [name, value, valid] of CASES) {
    if (valid) assert.doesNotThrow(() => checkLedger(structuredClone(value)), name);
    else assert.throws(() => checkLedger(structuredClone(value)), /comments\.json 的结构不对/, name);
  }
  assert.ok(CASES.filter(([, , valid]) => !valid).length >= 29);
  for (const bad of [null, [], 'x', 3]) assert.throws(() => checkLedger(bad), /不是对象/);
});

test('读到结构不对的账（queue、writers、已撤回的结束标记缺 by）：不带 item 的写入照常写，带 item 的报不可用；列线程、读队列都报错，不给错的状态', async (t) => {
  for (const [name, broken] of [
    ['queue 重复', { queue: [{ id: 'q-1', thread: 't-x', by: 's1', at }, { id: 'q-2', thread: 't-x', by: 's1', at }] }],
    ['writers 的值为空', { writers: { 't-x': '' } }],
    ['已撤回的结束标记缺 by', { rounds: { 't-x': [{ round: 1, base: 1, letters: [letter], end: { state: 'withdrawn', at, reason: null, inferred: false } }] } }],
  ]) {
    const env = await baselineEnv(t);
    await writeFile(ledgerPath(env), JSON.stringify({ rev: 3, threads: [], ...broken }));
    await assert.rejects(env.comments.list(env.id), /结构不对/, name);
    await assert.rejects(env.comments.queue(env.id), /结构不对/, name);
    const loose = await writeText(env, '无编号', { elem: 'e3' });
    assert.deepEqual([loose.written, loose.item], [true, undefined], name);
    await assert.rejects(writeText(env, '带编号', { item: 't-x#1', elem: 'e4' }), { code: 'unavailable' }, name);
  }
});

// ---- 兼容基线 ----

const fixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/ledger/${name}`, import.meta.url), 'utf8'));

for (const name of ['comments-0.1.4.json', 'comments-7411911.json']) {
  test(`兼容基线 ${name}：读得进；线程和条目照常列出；在它上面放进队列、交出、撤回之后写出的账读得回来`, async (t) => {
    const env = await baselineEnv(t);
    const old = await fixture(name);
    await writeFile(ledgerPath(env), JSON.stringify(old));
    const { rev, threads } = await env.comments.list(env.id);
    assert.deepEqual([rev, threads.map((one) => one.id)], [old.rev, old.threads.map((one) => one.id)]);
    const items = await itemsOf(env);
    assert.equal(items.length, Object.values(old.rounds ?? {}).flat().length);
    if (name.includes('7411911')) {
      assert.deepEqual(new Set(items.map((one) => one.state)), new Set(['delivered', 'done', 'failed']), '起点提交写的各种结束标记都读得出（处理中要版本记录，这里没有）');
      assert.ok(items.some((one) => one.inferred));
      assert.ok(items.some((one) => one.letters.length === 2));
    }
    // 老账之上的新操作：放进队列（旧线程）、交出、撤回、关闭，每一步之后的账都读得回来。
    const open = threads.filter((one) => one.status === 'open').map((one) => one.id);
    assert.equal((await enqueue(env, open)).status, 200);
    const out = await handout(env, { to: 's2' });
    assert.equal(out.status, 200);
    const target = out.body.items.at(-1);
    const stored = await ledgerOf(env);
    checkLedger(stored);
    assert.equal((await withdraw(env, target)).status, 200);
    const fresh = await assertReadable(env);
    assert.equal(fresh.items.length, (await itemsOf(env)).length);
    assert.ok(fresh.stored.rounds);
  });
}

test('0.1.4 读到带着「那时的样子」的账：不出错、不丢别的，写回去时这一项也还在；现在的版本接着读', async (t) => {
  const env = await baselineEnv(t);
  await writeFile(ledgerPath(env), JSON.stringify(await fixture('comments-look-0.1.4.json')));
  const { threads: [first, second, third] } = await env.comments.list(env.id);
  assert.deepEqual(first.messages.map((one) => [one.text, one.look?.version]), [['这个按钮再深一点点', 1], ['悬停时也改', 4], ['改好了', undefined], ['旧版上又说一句', undefined]]);
  assert.deepEqual(first.messages[1].look, { version: 4, text: '字色 #ffffff：第 9 行「.btn」的「color: #fff」，改它动 4 处。' });
  assert.ok(first.messages[0].editedAt && first.agent.status === 'replied');
  assert.deepEqual([second.messages[0].text, third.messages[0].text], ['没带样子的一条', '旧版上新开一条']);
  await env.comments.reply(env.id, first.id, '接着说');
  assert.equal((await assertReadable(env)).stored.threads[0].messages[1].look.version, 4);
});

// ---- 每一条写账路径写出的账，重开都读得回来 ----

test('每一条写账的路径写出的账，关掉重开后都能读回并通过校验：创建（带会话、不带、指着几个字）、跟着改动挪、回复、编辑、表情、移动、关闭和重开、删批注、删线程、放进队列、移出、交出、「发给助手」、撤回、再交出、助手的回复、回报（已处理、没做成、对已撤回的）、助手关闭线程', async (t) => {
  const env = await baselineEnv(t);
  const steps = [];
  const step = (name, run) => steps.push([name, run]);
  const state = {};
  step('创建（带会话，记写者）', async () => { state.a = await draft(env, 'e3', { session: 's2' }); });
  step('创建（直接调用，没有会话）', async () => { state.b = await env.comments.create(env.id, onElement(['e4'], '直接')); });
  step('创建（经路由）再一条', async () => { state.c = await draft(env, 'e5'); state.d = await draft(env, 'e8'); });
  step('对几个字说一句（账记下照的是第几版）', async () => {
    await writeText(env, '一：同意\n二：再议', { elem: 'e3' });
    const text = saying(makeAnchor('一：同意\n二：再议', 2, 4), '同意');
    await env.comments.create(env.id, { anchor: '#wb-e3', label: '同意', location: { ids: ['e3'], part: 'text', text }, text: '这两个字' });
  });
  step('那几个字改了，批注跟着挪', () => writeText(env, '零\n一：不同意\n二：再议', { elem: 'e3' }));
  step('回复', () => env.comments.reply(env.id, state.a.id, '追加一句', { to: ['Agent'] }));
  step('编辑', async () => { const one = await env.comments.thread(env.id, state.a.id); await env.comments.edit(env.id, state.a.id, one.messages[1].id, '改过'); });
  step('表情', async () => { const one = await env.comments.thread(env.id, state.a.id); await env.comments.react(env.id, state.a.id, one.messages[0].id, '👍', true); });
  step('移动', () => env.comments.move(env.id, state.a.id, '#wb-e4', { ids: ['e4'] }));
  step('放进队列', () => enqueue(env, [state.a.id, state.b.id, state.c.id], 's3'));
  step('移出队列', () => dequeue(env, [state.c.id]));
  step('关闭一个排着队的线程', () => env.comments.setResolved(env.id, state.b.id, true));
  step('重新打开', () => env.comments.setResolved(env.id, state.b.id, false));
  step('交出（子集）', () => handout(env, { threads: [state.a.id], to: 's2' }));
  step('「发给助手」（别的线程）', () => env.comments.send(env.id, state.c.id, { session: 's1', to: 's1' }));
  step('「发给助手」再发一次（同一轮第二封信）', () => env.comments.send(env.id, state.c.id, { session: 's1', to: 's2' }));
  step('放进队列并交出整个队列（多条）', async () => { await enqueue(env, [state.b.id, state.d.id]); await handout(env); });
  step('撤回', () => withdraw(env, `${state.b.id}#1`, 's3'));
  step('再撤回一次', () => withdraw(env, `${state.b.id}#1`, 's3'));
  step('撤回之后再交出（新的一轮）', () => handout(env));
  step('助手回复（不带结果）', () => env.comments.agentReply(env.id, state.a.id, '收到'));
  step('助手带结果回报：已处理', () => report(env, `${state.a.id}#1`, 'done', { session: 's2' }));
  step('助手带结果回报：没做成', () => report(env, `${state.d.id}#1`, 'failed', { text: '做不成' }));
  step('助手回报已撤回的条目', () => report(env, `${state.b.id}#1`, 'done'));
  step('助手关闭一个排着队的线程', async () => { await enqueue(env, [state.c.id]); await env.comments.agentResolve(env.id, state.c.id, null); });
  step('删一条批注', async () => { const one = await env.comments.thread(env.id, state.a.id); await env.comments.remove(env.id, state.a.id, one.messages[1].id); });
  step('删线程（带账、队列、写者）', async () => { await enqueue(env, [state.d.id]); await env.comments.remove(env.id, state.d.id); });
  for (const [name, run] of steps) {
    const answer = await run();
    if (typeof answer?.status === 'number') assert.equal(answer.status, 200, `${name}：${JSON.stringify(answer.body)}`);
    const { stored, threads, items, queue } = await assertReadable(env, name);
    checkLedger(stored);
    // 重开后读到的和活的环境读到的一样：线程、条目、队列。
    assert.deepEqual(threads, (await env.comments.list(env.id)).threads, name);
    assert.deepEqual(items, await itemsOf(env), name);
    assert.deepEqual(queue, await queueState(env), name);
    assert.ok(Number.isInteger(stored.rev), name);
  }
  const last = await ledgerOf(env);
  assert.ok(last.writers && last.rounds && last.followed > 0, '走完之后账里还留着写者、轮次和照的是第几版');
});

test('写账只有一个出口：comments.json 只在 writeBook 里写，写之前先过 checkLedger（写出的账一定读得回来）', async () => {
  const source = await readFile(new URL('../plugin/lib/comments.mjs', import.meta.url), 'utf8');
  assert.equal(source.match(/writeAtomic\(commentsPath/g).length, 1);
  const writing = source.indexOf('writeAtomic(commentsPath');
  assert.ok(source.lastIndexOf('checkLedger(buildLedger', writing) > source.lastIndexOf('async function writeBook', writing), '写之前自检');
});
