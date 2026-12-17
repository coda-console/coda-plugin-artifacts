// 一次交出多条批注合成一行的收尾规则（vendor/…/whiteboard-editor/src/collab/ask-group.ts）和按会话分开的在途读取（coalesce.ts）：
// 两个都是不引别的包的纯模块，这里直接载入 .ts 源码跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../vendor/open-artifacts/packages/whiteboard-editor/src/collab/', import.meta.url));
const { groupEnded, groupStatus, memberStatus, memberStatusOf, outcomeLabel } = await import(`${dir}ask-group.ts`);
const { createCoalescedReader } = await import(`${dir}coalesce.ts`);

const thread = (agent, status = 'open') => ({ status, ...(agent ? { agent: { status: agent } } : {}) });

test('一行的成员：交出前不动，交出后跟着线程走；助手回复了算处理完，删掉、撤回、没回复就关闭都算结束', () => {
  assert.equal(memberStatus(thread(), 'sending'), 'sending', '交出还没回答：线程上还没有标记');
  assert.equal(memberStatus(thread('pending'), 'sending'), 'queued');
  assert.equal(memberStatus(thread('delivered'), 'sending'), 'delivered');
  assert.equal(memberStatus(thread('replied'), 'delivered'), 'done');
  assert.equal(memberStatus(undefined, 'delivered'), 'stopped', '线程被删了');
  assert.equal(memberStatus(thread(), 'delivered'), 'stopped', '撤回：线程回到没发过的样子');
  assert.equal(memberStatus(thread('delivered'), 'done'), 'done', '结束了的不回头');
  assert.equal(memberStatusOf(thread('delivered', 'resolved'), 'delivered'), 'stopped', '人关闭了（已处理）：不再等');
  assert.equal(memberStatusOf(thread(undefined, 'resolved'), 'delivered'), 'stopped');
  assert.equal(memberStatusOf(thread('replied', 'resolved'), 'delivered'), 'done');
});

test('一行的收尾：所有成员都结束（已处理、已删除、已撤回都算）才结束；没结束时跟最落后的那条；成员为空也结束', () => {
  assert.equal(groupStatus({ a: 'done', b: 'delivered', c: 'stopped' }), 'delivered');
  assert.equal(groupStatus({ a: 'done', b: 'queued', c: 'delivered' }), 'queued');
  assert.equal(groupEnded({ a: 'done', b: 'stopped', c: 'done' }), true, '一条处理完、一条没处理成（也是回复）、一条被删：都结束了');
  assert.equal(groupStatus({ a: 'done', b: 'stopped' }), 'done');
  assert.equal(groupEnded({ a: 'done', b: 'delivered' }), false);
  assert.equal(groupStatus({}), 'done');
});

test('收尾的话：只有「未处理 / 已处理」两种；知道有几条没处理成就写出来，不知道（读不了）按已处理', () => {
  assert.equal(outcomeLabel(0), '已处理');
  assert.equal(outcomeLabel(null), '已处理');
  assert.equal(outcomeLabel(1), '已处理，其中 1 条没处理成');
  assert.equal(outcomeLabel(3), '已处理，其中 3 条没处理成');
});

test('在途标记跟着会话走：旧会话的读取结束不影响新会话；同一会话读的当中又来请求，读完再读一次', async () => {
  const read = createCoalescedReader();
  const board = { old: {}, fresh: {} };
  let current = board.old;
  const gate = () => { let go; const wait = new Promise((resolve) => { go = resolve; }); return { wait, go }; };
  const slow = gate();
  const applied = [];
  // 旧会话：一次读取悬着。
  const oldRead = read(board.old, () => slow.wait.then(() => 'old'), (value) => applied.push(value), () => current === board.old);
  // 换了文件：新会话的读取不该被旧的在途标记顶掉（旧的写法共用一个标记，新读取会被当成已在读而跳过）。
  current = board.fresh;
  let freshReads = 0;
  await read(board.fresh, async () => { freshReads += 1; return 'new'; }, (value) => applied.push(value), () => current === board.fresh);
  assert.equal(freshReads, 1, '新会话自己读了');
  assert.deepEqual(applied, ['new']);
  // 旧的读取现在才结束：结果不能落到新会话上，也不能清掉新会话的标记。
  slow.go();
  await oldRead;
  assert.deepEqual(applied, ['new'], '旧会话的结果被丢掉');
  const second = gate();
  let calls = 0;
  const pending = read(board.fresh, () => { calls += 1; return calls === 1 ? second.wait.then(() => 'a') : Promise.resolve('b'); }, (value) => applied.push(value), () => current === board.fresh);
  const joined = read(board.fresh, () => Promise.resolve('never'), () => {}, () => current === board.fresh);
  second.go();
  await Promise.all([pending, joined]);
  assert.equal(calls, 2, '读的当中又来请求：读完再读一次');
  assert.deepEqual(applied.slice(1), ['a', 'b']);
});
