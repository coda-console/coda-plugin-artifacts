// index.html 最先运行的那段错误收集：没接住的拒绝记成什么。WebKit 的堆栈只有位置，没有错误的名字和那句话。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { errorsCheck } from '../plugin/view/host/evidence.mjs';

const script = (await readFile(new URL('../plugin/view/index.html', import.meta.url), 'utf8')).match(/<script>([\s\S]*?)<\/script>/)[1];

/** 在假页面里跑那一段，回答记下的错和「来一个没接住的拒绝」。 */
function page() {
  const listeners = {};
  const context = createContext({ performance: { now: () => 1500 }, addEventListener: (type, run) => { listeners[type] = run; } });
  context.window = context;
  runInContext(script, context);
  return { trace: context.__codaArtifacts, reject: (reason) => listeners.unhandledrejection({ reason }) };
}
const thrown = (error, stack) => Object.assign(error, { stack });
const recorded = (reason) => {
  const { trace, reject } = page();
  reject(reason);
  return trace.errors[0].message;
};

test('堆栈里只有位置：第一行补上错误的名字和那句话，诊断里和位置一起看得见', () => {
  const { trace, reject } = page();
  reject(thrown(new TypeError('读不到'), 'save@coda-view://view/a.mjs:5:43\nrun@coda-view://view/a.mjs:9:1'));
  assert.equal(trace.errors[0].message, 'TypeError: 读不到 · save@coda-view://view/a.mjs:5:43\nrun@coda-view://view/a.mjs:9:1');
  assert.match(errorsCheck(trace).detail, /^\[rejection\] TypeError: 读不到 · save@coda-view:\/\/view\/a\.mjs:5:43（/);
});

test('没有那句话的错也补上名字', () => {
  assert.equal(recorded(thrown(new RangeError(), 'f@x.mjs:1:1')), 'RangeError · f@x.mjs:1:1');
});

test('堆栈本来就带着那句话：原样记，不重复', () => {
  const stack = 'Error: 读不到\n    at save (a.mjs:5:43)';
  assert.equal(recorded(thrown(new Error('读不到'), stack)), stack);
});

test('那句话有好几行：诊断里还是只露第一行，位置跟在后面', () => {
  const { trace, reject } = page();
  reject(thrown(new Error('没写成\n第二行'), 'w@b.mjs:2:2'));
  assert.equal(trace.errors[0].message, 'Error: 没写成 · w@b.mjs:2:2\n第二行');
  assert.doesNotMatch(errorsCheck(trace).detail, /第二行/);
});

test('只补名字和那句话，错误对象上别的东西不记', () => {
  const error = thrown(Object.assign(new Error('没写成'), { name: 'ArtifactError', paths: [{ path: 'elements/某人的便签' }], cause: new Error('底下的原因') }), 'w@b.mjs:2:2');
  assert.equal(recorded(error), 'ArtifactError: 没写成 · w@b.mjs:2:2');
});

test('拒绝的不是错误对象：照原样记', () => {
  assert.equal(recorded('超时了'), '超时了');
  assert.equal(recorded(undefined), 'undefined');
  assert.equal(recorded({ stack: 'g@y.mjs:3:3' }), 'g@y.mjs:3:3', '没名字也没话的，前面不多出一行');
});
