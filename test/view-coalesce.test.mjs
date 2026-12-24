// 按会话分开的在途读取（editor-kit 的 coalesce.ts）：不引别的包的纯模块，这里直接载入 .ts 源码跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../vendor/open-artifacts/packages/editor-kit/src/collab/', import.meta.url));
const { createCoalescedReader } = await import(`${dir}coalesce.ts`);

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
