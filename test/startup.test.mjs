// 启动的分步记录和等待上限（plugin/view/host/startup.mjs）：每步记开始、结束、失败原因；过了上限只提示（onSlow 一次），照常等下去，
// 回答到了接着往下走、交给 onLate；只有出错（fail）才停下、onStop 一次、signal 中止；被拒的步骤照常抛给调用方；
// remember 只记录、过了上限当它落定；deadline 限时；诊断用的 whereNow、reached、waiting。
import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS_MS, deadline, reached, slowText, startup, stopText, unlessStopped, waiting, whereNow } from '../plugin/view/host/startup.mjs';

/** 一次启动：时钟是测试的假时钟（t.mock.timers 的 Date.now）。calls 是各回调收到的每一次。 */
const begin = () => {
  const trace = {};
  const calls = [];
  const boot = startup({
    trace,
    onSlow: (step) => calls.push(['slow', step.id]),
    onLate: (step) => calls.push(['late', step.id]),
    onStop: (stopped) => calls.push(['stop', stopped]),
    onDone: () => calls.push(['done']),
    now: () => Date.now(),
  });
  return { trace, calls, boot };
};
const setup = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  return begin();
};
const pending = () => {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));
/** `promise` 现在落定了没有。 */
const settled = async (promise) => {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  await flush();
  return done;
};

test('每步记开始、结束；完成后在「启动完成后」，走完的步骤 reached，onDone 一次', async (t) => {
  const { trace, calls, boot } = setup(t);
  assert.equal(whereNow(trace), '首页（等选文件）');
  const answer = pending();
  const last = boot.step('last', () => answer.promise);
  assert.equal(whereNow(trace), '上次打开');
  t.mock.timers.tick(120);
  answer.resolve({ path: 'a.board.json' });
  assert.deepEqual(await last, { path: 'a.board.json' });
  assert.deepEqual(trace.steps.map(({ id, label, start, end, error }) => [id, label, start, end, error]), [['last', '上次打开', 0, 120, null]]);
  assert.ok(reached(trace, 'last'));
  assert.ok(!reached(trace, 'open'));
  boot.done();
  assert.equal(whereNow(trace), '启动完成后');
  assert.deepEqual(calls, [['done']]);
});

test('过了上限只提示：onSlow 一次，这一步照常等；回答到了接着往下走、onLate，不停下、signal 不中止', async (t) => {
  const { trace, calls, boot } = setup(t);
  const answer = pending();
  const open = boot.step('open', () => answer.promise);
  t.mock.timers.tick(LIMITS_MS.open - 1);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, [['slow', 'open']]);
  assert.deepEqual(waiting(trace).map((step) => step.id), ['open']);
  assert.equal(whereNow(trace), '打开文件');
  t.mock.timers.tick(5000);
  assert.equal(slowText(trace.steps[0], Date.now()), '「打开文件」已等 15 秒还没回答。');
  assert.equal(await settled(open), false);
  answer.resolve({ id: 'f1' });
  assert.deepEqual(await open, { id: 'f1' });
  assert.deepEqual(calls, [['slow', 'open'], ['late', 'open']]);
  assert.equal(trace.steps[0].end, LIMITS_MS.open + 5000);
  assert.ok(trace.steps[0].slow);
  assert.ok(reached(trace, 'open'));
  assert.deepEqual(waiting(trace), []);
  assert.ok(!boot.signal.aborted);
  // 之后的步骤照常跑。
  assert.equal(await boot.step('snapshot', () => 'db'), 'db');
});

test('被拒的步骤照常抛出、记下原因，不算停下；过了上限后才被拒也交给 onLate；没有上限的步骤不计时', async (t) => {
  const { trace, calls, boot } = setup(t);
  await assert.rejects(boot.step('open', async () => { throw Object.assign(new Error('文件不存在'), { code: 'not_found' }); }), { code: 'not_found' });
  assert.equal(trace.steps[0].error.message, '文件不存在');
  assert.ok(!boot.signal.aborted);
  assert.equal(whereNow(trace), '首页（等选文件）');
  const answer = pending();
  const list = boot.step('list', () => answer.promise);
  t.mock.timers.tick(LIMITS_MS.list);
  answer.reject(new Error('列不出'));
  await assert.rejects(list, /列不出/);
  assert.deepEqual(calls, [['slow', 'list'], ['late', 'list']]);
  const shell = boot.step('shell', () => 'shell');
  t.mock.timers.tick(10 * 60_000);
  assert.equal(await shell, 'shell');
  assert.equal(calls.length, 2);
});

test('remember 只记录：不挡后面，失败了记下原因；不算正在跑的那一步；过了上限当它落定了，不提示', async (t) => {
  const { trace, calls, boot } = setup(t);
  const answer = pending();
  const remembered = boot.track('remember', answer.promise);
  assert.equal(whereNow(trace), '首页（等选文件）');
  answer.reject(new Error('写不进'));
  await remembered;
  assert.equal(trace.steps[0].error.message, '写不进');

  const hung = boot.track('remember', new Promise(() => {}));
  t.mock.timers.tick(LIMITS_MS.remember - 1);
  assert.equal(await settled(hung), false);
  t.mock.timers.tick(1);
  assert.equal(await settled(hung), true);
  assert.ok(trace.steps[1].slow);
  assert.deepEqual(waiting(trace), []);
  assert.deepEqual(calls, []);
});

test('启动出错：停在抛出它的那一步（不是步骤抛的就是正在跑的那一步、或「启动」），onStop 一次、signal 中止', async (t) => {
  const { calls, boot } = setup(t);
  boot.step('editor', () => new Promise(() => {}));
  boot.fail(new Error('编辑器脚本载入失败'));
  assert.deepEqual(calls.map(([kind, stopped]) => [kind, { ...stopped, error: stopped.error.message }]), [['stop', { id: 'editor', label: '编辑器起来', error: '编辑器脚本载入失败' }]]);
  assert.equal(stopText(calls[0][1]), '启动停在「编辑器起来」：编辑器脚本载入失败');
  assert.ok(boot.signal.aborted);
  boot.fail(new Error('又出错'));
  assert.equal(calls.length, 1);

  // 步骤抛出的错误：停在抛出它的那一步。入口早先处理过的失败（打开失败）不算到后来别处的错误头上。
  const other = begin();
  const thrown = await other.boot.step('workers', async () => { throw new Error('取不到 Worker 脚本'); }).catch((error) => error);
  other.boot.fail(thrown);
  assert.equal(other.calls[0][1].label, 'Worker 脚本');

  const bare = begin();
  await bare.boot.step('open', async () => { throw new Error('文件不存在'); }).catch(() => {});
  bare.boot.fail(new Error('装不上运行时'));
  assert.deepEqual([bare.calls[0][1].label, bare.calls[0][1].error.message], ['启动', '装不上运行时']);
});

test('完成之后任何步骤都不再触发 onSlow', async (t) => {
  const { calls, boot } = setup(t);
  boot.step('editor', () => new Promise(() => {}));
  boot.done();
  t.mock.timers.tick(LIMITS_MS.editor);
  assert.deepEqual(calls, [['done']]);
});

test('首页选定文件后，已经告警过的首页步骤记为不再等，交给 onLate 收起提示；首页之外的步骤照旧', async (t) => {
  const { trace, calls, boot } = setup(t);
  boot.step('list', () => new Promise(() => {}));
  const open = boot.step('open', () => new Promise(() => {}));
  t.mock.timers.tick(LIMITS_MS.list);
  boot.chosen();
  assert.deepEqual(calls, [['slow', 'list'], ['slow', 'open'], ['late', 'list']]);
  assert.deepEqual(waiting(trace).map((step) => step.id), ['open']);
  assert.equal(await settled(open), false);
});

test('完成之后不再停', async (t) => {
  const { calls, boot } = setup(t);
  boot.done();
  boot.fail(new Error('之后出的错'));
  assert.deepEqual(calls, [['done']]);
});

test('unlessStopped：落定了照它；先中止就以中止的原因失败，晚到的结果、报错都没人听', async () => {
  const stop = new AbortController();
  assert.equal(await unlessStopped(Promise.resolve(1), stop.signal), 1);
  await assert.rejects(unlessStopped(Promise.reject(new Error('没成')), stop.signal), /没成/);
  const late = Promise.withResolvers();
  const waited = unlessStopped(late.promise, stop.signal);
  stop.abort(new Error('不等了'));
  await assert.rejects(waited, /不等了/);
  late.reject(new Error('晚到的'));
  await assert.rejects(unlessStopped(Promise.reject(new Error('早就中止了')), stop.signal), /不等了/);
  await new Promise((done) => setImmediate(done));
});

test('deadline：上限内落定照它，过了上限以「等了 N 秒没有回答」失败', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(await deadline(Promise.resolve('ok'), 1000), 'ok');
  const late = deadline(new Promise(() => {}), LIMITS_MS.sessions);
  t.mock.timers.tick(LIMITS_MS.sessions);
  await assert.rejects(late, /等了 10 秒没有回答/);
});
