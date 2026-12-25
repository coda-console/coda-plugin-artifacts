// index.html 最先运行的那段错误收集：记下什么。诊断报告里不进正文，有错误对象的只写名字、错误码、位置。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { autoEvidence, errorsCheck } from '../plugin/view/host/evidence.mjs';

const script = (await readFile(new URL('../plugin/view/index.html', import.meta.url), 'utf8')).match(/<script>([\s\S]*?)<\/script>/)[1];
const BODY = '虚构的正文片段：只在测试里';

/** 在假页面里跑那一段，回答记下的错和两种事件。 */
function page() {
  const listeners = {};
  const context = createContext({ performance: { now: () => 1500 }, addEventListener: (type, run) => { listeners[type] = run; } });
  context.window = context;
  runInContext(script, context);
  return {
    trace: context.__codaArtifacts,
    reject: (reason) => listeners.unhandledrejection({ reason }),
    fail: (event) => listeners.error({ target: context, message: '', filename: '', lineno: 0, ...event }),
  };
}
const thrown = (error, stack, more) => Object.assign(error, { stack }, more);
/** 记下的那一条在诊断报告里的样子；正文不在里面。 */
function reported(run) {
  const made = page();
  run(made);
  const { detail } = errorsCheck(made.trace);
  assert.ok(!detail.includes(BODY) && !JSON.stringify(made.trace.errors.map((one) => one.message)).includes(BODY), detail);
  return made.trace.errors[0]?.message;
}
const rejected = (reason) => reported((made) => made.reject(reason));

const WEBKIT = 'parse@coda-view://view/a.mjs:5:43\nrun@coda-view://view/a.mjs:9:1';
const chrome = (head) => `${head}\n    at parse (coda-view://view/a.mjs:5:43)\n    at coda-view://view/a.mjs:9:1`;
const PLACES = 'coda-view://view/a.mjs:5:43\ncoda-view://view/a.mjs:9:1';

test('两种内核的堆栈都只留名字、错误码和位置', () => {
  assert.equal(rejected(thrown(new TypeError(`读不到 ${BODY}`), WEBKIT)), `TypeError · ${PLACES}`);
  assert.equal(rejected(thrown(new TypeError(`读不到 ${BODY}`), chrome(`TypeError: 读不到 ${BODY}`))), `TypeError · ${PLACES}`);
  assert.equal(rejected(thrown(new Error(BODY), WEBKIT, { name: 'ArtifactError', code: 'conflict', paths: [BODY], cause: new Error(BODY) })), `ArtifactError conflict · ${PLACES}`);
});

test('那句话有好几行、行长得像堆栈，也不进报告', () => {
  const words = `${BODY}\n    at ${BODY} (coda-view://view/${BODY}:1:1)\n${BODY}@coda-view://view/b.mjs:2:2\n    at notes@example.test:12:3`;
  for (const stack of [chrome(`Error: ${words}`), WEBKIT]) assert.equal(rejected(thrown(new Error(words), stack)), `Error · ${PLACES}`);
});

test('那句话很短、和地址里的字一样：位置不被削掉', () => {
  assert.equal(rejected(thrown(new Error('view'), WEBKIT)), `Error · ${PLACES}`);
  assert.equal(rejected(thrown(new Error('a'), chrome('Error: a'))), `Error · ${PLACES}`);
});

test('名字、错误码不是短的英文代号的不写；没有堆栈只写名字', () => {
  assert.equal(rejected(thrown(new Error('x'), WEBKIT, { name: BODY, code: BODY })), `Error · ${PLACES}`);
  assert.equal(rejected(thrown(new RangeError(BODY), '')), 'RangeError');
  assert.equal(rejected(thrown(new RangeError(BODY), undefined, { code: 7 })), 'RangeError');
});

test('拒绝的不是错误对象：只写是什么类型', () => {
  for (const [reason, kind] of [[BODY, 'string'], [undefined, 'undefined'], [null, 'null'], [[BODY], 'array'], [{ name: BODY, message: BODY, stack: BODY }, 'object'], [42, 'number']]) {
    assert.equal(rejected(reason), `拒绝的不是错误对象（${kind}）`);
  }
});

test('没接住的错误：有错误对象按上面记，抛出的不是错误对象只写类型，没有错误对象照写浏览器那句话', () => {
  const filename = 'coda-view://view/a.mjs';
  const event = (more) => reported((made) => made.fail({ filename, lineno: 5, colno: 43, ...more }));
  assert.equal(event({ message: `Uncaught TypeError: ${BODY}`, error: thrown(new TypeError(BODY), chrome(`TypeError: ${BODY}`)) }), `TypeError · ${PLACES}`);
  assert.equal(event({ message: `Uncaught SyntaxError: ${BODY}`, error: thrown(new SyntaxError(BODY), '') }), 'SyntaxError · coda-view://view/a.mjs:5:43');
  assert.equal(event({ message: `Uncaught ${BODY}`, error: BODY }), '抛出的不是错误对象（string） · coda-view://view/a.mjs:5:43');
  assert.equal(reported((made) => made.fail({ message: 'Script error.', error: null })), 'Script error.');
});

test('加载失败：插件自己的地址照写，文档里带来的地址只写是哪一类', () => {
  const load = (src) => reported((made) => made.fail({ target: { src } }));
  assert.equal(load('coda-view://view/editor/x.js'), '加载失败：coda-view://view/editor/x.js');
  assert.equal(load(`data:text/plain,${BODY}`), '加载失败：data:…');
  assert.equal(load(`https://example.test/${BODY}`), '加载失败：https:…');
});

test('那句原话留在页面里（测试台、本地排查看），不进报告', () => {
  const { trace, reject } = page();
  reject(thrown(new TypeError(BODY), WEBKIT));
  reject(BODY);
  assert.ok(trace.errors.every((one) => one.said.includes(BODY)));
  assert.ok(!errorsCheck(trace).detail.includes(BODY));
});

test('自动存的那份诊断里也没有那句原话', async () => {
  // reportMeta 读页面上的几样东西：给个最小的替身。
  Object.assign(globalThis, { window: { coda: { platform: 'mac' }, isSecureContext: false }, location: { href: 'coda-view://view/view/index.html' }, self: { origin: 'null' } });
  const { trace, reject } = page();
  reject(thrown(new TypeError(BODY), WEBKIT));
  reject(BODY);
  const posts = [];
  const post = async (message) => posts.push(message);
  autoEvidence({ trace: { errors: trace.errors, shims: [], workers: [] }, post, probe: async () => ({ checks: [] }), now: () => 0 })
    .note({ step: 'switch-open', label: '换文件', error: '文件不存在' });
  await new Promise(setImmediate);
  const saved = JSON.stringify(posts);
  assert.ok(saved.includes('TypeError') && !saved.includes(BODY), saved);
});
