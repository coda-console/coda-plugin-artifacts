// 自动留证据（plugin/view/host/evidence.mjs）和诊断落盘（plugin/lib/diagnostics.mjs）：
// 一过上限马上存启动记录，不等探针；探针在限定时间内跑完补进同一份，没跑完写明；迟到完成、启动完成补进同一份；同一次启动一个文件，写盘是原子的。
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { saveDiagnostics } from '../plugin/lib/diagnostics.mjs';
import { said } from '../plugin/view/host/errors.mjs';
import { autoEvidence } from '../plugin/view/host/evidence.mjs';
import { LIMITS_MS, startup } from '../plugin/view/host/startup.mjs';

// reportMeta 读页面上的几样东西：给个最小的替身。
Object.assign(globalThis, { window: { coda: { platform: 'mac' }, isSecureContext: false }, location: { href: 'coda-view://view/view/index.html' }, self: { origin: 'null' } });

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** 一次启动加自动留证据：posts 是交给模块的每一条（深拷贝），probe 由测试控制何时回答。 */
function make() {
  const trace = { errors: [], shims: [], workers: [] };
  const posts = [];
  let answer;
  const probe = () => new Promise((resolve) => { answer = resolve; });
  const evidence = autoEvidence({ trace, post: async (message) => posts.push(structuredClone(message)), probe, now: () => Date.now() });
  const boot = startup({ trace, onSlow: evidence.slow, onLate: evidence.late, onStop: evidence.stop, onDone: evidence.done, now: () => Date.now() });
  return { trace, posts, boot, answerProbe: (report) => answer(report) };
}
const setup = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  return make();
};
const ids = (report) => report.checks.map((check) => check.id);

test('一过上限马上存启动记录（不等探针）；探针跑完补进同一份；迟到完成、启动完成也补进同一份', async (t) => {
  const { posts, boot, answerProbe } = setup(t);
  let release;
  const open = boot.step('open', () => new Promise((resolve) => { release = resolve; }));
  t.mock.timers.tick(LIMITS_MS.open);
  await flush();
  assert.equal(posts.length, 1, '一过上限就存');
  const [first] = posts;
  assert.equal(first.type, 'diagnostics');
  assert.deepEqual(ids(first.report), ['startup', 'uncaught-errors']);
  assert.deepEqual(first.report.meta.auto, { boot: first.boot, reason: 'slow', step: 'open', label: '打开文件', waitedMs: LIMITS_MS.open });
  assert.equal(first.report.checks[0].status, 'fail');
  assert.match(first.report.checks[0].detail, /^启动在等「打开文件」，已等 10\.0 秒/);

  answerProbe({ checks: [{ id: 'startup', status: 'info' }, { id: 'editor-started', status: 'skipped' }, { id: 'uncaught-errors', status: 'pass' }] });
  await flush();
  assert.equal(posts.length, 2);
  assert.deepEqual(ids(posts[1].report), ['startup', 'editor-started', 'uncaught-errors']);
  assert.match(posts[1].report.meta.auto.probes, /^跑完了/);

  t.mock.timers.tick(2000);
  release({ id: 'f1' });
  await open;
  await flush();
  assert.deepEqual(posts[2].report.meta.auto.late, [{ step: 'open', label: '打开文件', completedMs: LIMITS_MS.open + 2000 }]);
  boot.done();
  await flush();
  const last = posts.at(-1).report;
  assert.equal(last.meta.auto.doneMs, LIMITS_MS.open + 2000);
  assert.equal(last.checks.find((check) => check.id === 'startup').status, 'info', '完成了，但有过了上限的记录');
  assert.match(last.checks[0].detail, /过了上限才完成的：「打开文件」第 12\.0 秒/);
  assert.equal(new Set(posts.map((post) => post.boot)).size, 1, '同一次启动同一个编号');
});

test('探针没在限定时间内跑完：写明，启动记录照样存着；之后再有一步过了上限只补进同一份', async (t) => {
  const { posts, boot } = setup(t);
  boot.step('last', () => new Promise(() => {}));
  t.mock.timers.tick(LIMITS_MS.last);
  await flush();
  t.mock.timers.tick(LIMITS_MS.probes);
  await flush();
  assert.equal(posts.length, 2);
  assert.match(posts[1].report.meta.auto.probes, /没在 20 秒内跑完/);
  assert.deepEqual(ids(posts[1].report), ['startup', 'uncaught-errors']);
  boot.step('workers', () => new Promise(() => {}));
  t.mock.timers.tick(LIMITS_MS.workers);
  await flush();
  assert.equal(posts.length, 3);
  assert.equal(posts[2].report.meta.auto.step, 'last', '第一次触发的那一步不变');
  assert.equal(new Set(posts.map((post) => post.boot)).size, 1);
});

test('正常启动不存；启动出错时存一份，写明停在哪', async (t) => {
  const { posts, boot } = setup(t);
  await boot.step('last', () => ({ path: null }));
  boot.done();
  await flush();
  assert.equal(posts.length, 0);

  const failing = make();
  failing.boot.step('editor', () => new Promise(() => {}));
  failing.boot.fail(said('编辑器脚本载入失败')); // 和 boot.mjs 一样，是自己的话
  await flush();
  assert.equal(failing.posts.length, 1);
  assert.deepEqual(failing.posts[0].report.meta.auto, { boot: failing.posts[0].boot, reason: 'failed', step: 'editor', label: '编辑器起来', error: '编辑器脚本载入失败' });
});

test('落盘：给了上次的文件就覆盖它，同一次启动一个文件；写完才改名，目录里没有临时文件', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'coda-artifacts-diag-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const now = new Date('2026-12-11T05:49:02.077Z');
  const file = await saveDiagnostics(state, { meta: { platform: 'mac', auto: { boot: 'b1' } }, checks: [] }, { auto: true, now });
  assert.match(file, /\/diagnostics\/mac-2026-12-11T05-49-02-077Z-[0-9a-f]{8}\.json$/);
  const again = await saveDiagnostics(state, { meta: { platform: 'mac', auto: { boot: 'b1', doneMs: 1 } }, checks: [] }, { file, auto: true, now: new Date('2026-12-11T05:49:05Z') });
  assert.equal(again, file);
  assert.deepEqual(await readdir(join(state, 'diagnostics')), [file.split('/').pop()]);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.meta.auto.doneMs, 1);
  assert.equal(saved.device, 'mac');
});

test('落盘：同一毫秒里两次自动存的第一次各得一个文件，互不覆盖；手动诊断的命名不变', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'coda-artifacts-diag-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const now = new Date('2026-12-11T05:49:02.077Z');
  const [a, b] = await Promise.all(['b1', 'b2'].map((boot) => saveDiagnostics(state, { meta: { platform: 'mac', auto: { boot } }, checks: [] }, { auto: true, now })));
  assert.notEqual(a, b);
  assert.equal(JSON.parse(await readFile(a, 'utf8')).meta.auto.boot, 'b1');
  assert.equal(JSON.parse(await readFile(b, 'utf8')).meta.auto.boot, 'b2');
  const manual = await saveDiagnostics(state, { meta: { platform: 'ios' }, checks: [] }, { now });
  assert.equal(manual, join(state, 'diagnostics', 'iphone-2026-12-11T05-49-02-077Z.json'));
  assert.equal((await readdir(join(state, 'diagnostics'))).length, 3);
});

test('首页选定文件后：还悬着的列出文件不再等，过了上限不提示、不存报告，迟到的回答也不交给首页', async (t) => {
  const { trace, posts, boot } = setup(t);
  let answerList;
  const list = boot.step('list', () => new Promise((resolve) => { answerList = resolve; }));
  await boot.step('open', () => ({ id: 'f1' }));
  boot.chosen();
  t.mock.timers.tick(LIMITS_MS.list * 3);
  await flush();
  assert.deepEqual(posts, [], '不存报告');
  assert.equal(trace.steps[0].slow, undefined, '不告警');
  assert.equal(trace.steps[0].error, '已选定文件，不再等');
  answerList({ boards: [] });
  let settledList = false;
  list.then(() => { settledList = true; }, () => { settledList = true; });
  await flush();
  assert.equal(settledList, false, '迟到的回答不交给入口');
  boot.done();
  await flush();
  assert.deepEqual(posts, []);
});

test('启动之外的事（换文件失败）：存启动记录和最近点过什么，不跑探针；之后某一步过了上限，探针照跑，这件事还在', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const trace = { errors: [], shims: [], workers: [], actions: [{ at: 5, what: '回首页' }] };
  const posts = [];
  let probed = 0;
  let answer;
  const evidence = autoEvidence({ trace, post: async (message) => posts.push(structuredClone(message)), probe: () => (probed++, new Promise((resolve) => { answer = resolve; })), now: () => Date.now() });
  const failed = { step: 'switch-open', label: '换文件：打开 b.md', error: '文件不存在：b.md' };
  evidence.note(failed);
  await flush();
  assert.equal(probed, 0);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].report.meta.actions, [{ at: 5, what: '回首页' }]);
  assert.deepEqual(posts[0].report.meta.auto, { boot: posts[0].boot, reason: 'note', ...failed, notes: [failed] });
  evidence.note({ step: 'switch-save', label: '换文件：等改动存下', waitedMs: 10_000 });
  await flush();
  assert.equal(posts.at(-1).report.meta.auto.notes.length, 2);
  assert.equal(posts.at(-1).boot, posts[0].boot, '同一份');
  evidence.slow({ id: 'open', label: '打开文件', start: Date.now() });
  await flush();
  assert.equal(probed, 1);
  answer({ checks: [{ id: 'editor-started', status: 'skipped' }] });
  await flush();
  const last = posts.at(-1).report;
  assert.equal(last.meta.auto.notes.length, 2);
  assert.ok(last.checks.some((one) => one.id === 'editor-started'));
});
