// 进诊断报告的错误写成什么（plugin/view/host/report-words.mjs）：自己抛的照写原话，别的只写错误名和位置；屏幕上照旧用原话。
// 在每个出处埋一句虚构的正文，看交给模块的整份报告（自动存的、手动诊断的、传输测试的）里有没有它。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { parseBoardText } from '../plugin/lib/board-format.mjs';
import { BufferError } from '../plugin/lib/errors.mjs';
import { failure } from '../plugin/lib/service.mjs';

const BODY = '虚构的正文片段';

// 页面上的几样东西给最小的替身；brief 用 index.html 里那一个，不另写。
const script = (await readFile(new URL('../plugin/view/index.html', import.meta.url), 'utf8')).match(/<script>([\s\S]*?)<\/script>/)[1];
const context = createContext({ performance: { now: () => 0 }, addEventListener: () => {} });
context.window = context;
runInContext(script, context);
class FakeWorker extends EventTarget {
  constructor(url) {
    super();
    if (String(url).endsWith('throws.js')) throw new Error(`${BODY}：构造`);
  }
  terminate() {}
  postMessage() {}
}
const window = new Proxy({ coda: { platform: 'mac' }, isSecureContext: false, Worker: FakeWorker, sessionStorage: { setItem() {}, removeItem() {} }, get localStorage() { throw new Error(`${BODY}：存储`); } }, {
  defineProperty: (target, key, descriptor) => {
    if (key === 'localStorage') throw new Error(`${BODY}：垫`);
    return Reflect.defineProperty(target, key, descriptor);
  },
});
Object.assign(globalThis, {
  __codaArtifacts: context.__codaArtifacts, window, Worker: FakeWorker,
  location: { href: 'coda-view://view/view/index.html' }, self: { origin: 'null' }, document: { baseURI: 'coda-view://view/view/index.html' },
});

const { ArtifactError, rewrap, said } = await import('../plugin/view/host/errors.mjs');
const { asError, forReport } = await import('../plugin/view/host/report-words.mjs');
const { ServiceError, call, failureOf } = await import('../plugin/view/host/service.mjs');
const { deadline, startup, stopText } = await import('../plugin/view/host/startup.mjs');
const { autoEvidence, reportMeta } = await import('../plugin/view/host/evidence.mjs');
const { installShims, installWorkers } = await import('../plugin/view/host/shims.mjs');
const { runChecks } = await import('../plugin/view/host/probes.mjs');
const { runTransport, transportChecks } = await import('../plugin/view/host/transport.mjs');

/** 这份东西经 postMessage 带得走的全部文字（错误对象的 message、stack 也算）。 */
function words(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value instanceof Error) out.push(value.message, String(value.stack));
  if (value && typeof value === 'object') for (const one of Object.values(value)) words(one, out);
  return out.join('\n');
}
const clean = (report) => {
  const all = words(report);
  assert.ok(!all.includes(BODY), all.split('\n').filter((line) => line.includes(BODY)).join('\n'));
  return all;
};
const flush = () => new Promise((resolve) => setImmediate(resolve));
const answering = async (body, run) => {
  const real = globalThis.fetch;
  globalThis.fetch = typeof body === 'function' ? body : async () => new Response(body);
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
};

test('自己抛的照写原话；浏览器、引擎、模块没料到的只写名字和位置', () => {
  for (const ours of [new ArtifactError('not_found', '文件不存在'), new ServiceError('unavailable', '连不上插件模块'), new BufferError('invalid', '不是白板'), said('等了 3 秒没有回答'), '已选定文件，不再等']) {
    assert.equal(forReport(ours), ours.message ?? ours);
  }
  const system = Object.assign(new Error(`ENOENT ${BODY}`), { code: 'ENOENT' }); // 别人的错误也可能带码
  for (const other of [new Error(BODY), new TypeError(BODY), system, new DOMException(BODY, 'AbortError'), Object.assign(new ServiceError('internal', BODY), { unexpected: true }), asError(BODY), { message: BODY }, BODY && asError({ toString: () => BODY })]) {
    const written = forReport(other);
    assert.ok(!written.includes(BODY), written);
  }
  assert.match(forReport(new TypeError(BODY)), /^TypeError · /);
  assert.match(forReport(system), /^Error ENOENT · /);
  const event = Object.assign(new Event('error'), { message: `Uncaught SyntaxError: ${BODY}`, filename: 'blob:null/1', lineno: 2, colno: 7 });
  assert.equal(forReport(event), '加载或运行出错 · SyntaxError · blob:null/1:2:7');
});

test('模块没料到的错打了记号，经接口、换成能力方法的错误以后还在；自己拼的句子不打', async () => {
  const unexpected = await failureOf(failure(new TypeError(`${BODY} 不是函数`)));
  assert.ok(unexpected.message.includes(BODY), '屏幕上照旧是原话');
  for (const error of [unexpected, rewrap('unavailable', unexpected)]) assert.ok(!forReport(error).includes(BODY), forReport(error));
  const known = await failureOf(failure(new BufferError('not_found', '文件不存在：a.md')));
  assert.equal(forReport(known), '文件不存在：a.md');
  assert.equal(forReport(rewrap('not_found', known)), '文件不存在：a.md');
});

test('解析报错带着的原文在解析处就去掉：读白板文件、读模块的回答', async () => {
  assert.throws(() => parseBoardText(`{"a": ${BODY}}`), (error) => /不是合法的 JSON：解析出错/.test(error.message) && !error.message.includes(BODY));
  const unread = await answering(`{"a": ${BODY}`, () => call('files/open', {}).then(() => null, (error) => error));
  assert.equal(unread.message, '读不出插件模块的回答');
});

/** 一次启动：各个出处都埋一句正文，回答自动存的每一份，和手动诊断读的那份启动记录。 */
async function launch() {
  const trace = { errors: [], csp: [], shims: [], workers: [], native: {}, marks: { start: 0 }, format: null };
  const posts = [];
  const evidence = autoEvidence({ trace, post: async (message) => posts.push(structuredClone(message)), probe: () => deadline(new Promise(() => {}), 1), probeMs: 5 });
  const boot = startup({ trace, onStop: evidence.stop, onLate: evidence.late, onSlow: evidence.slow });
  installShims(trace);
  await answering(async () => new Response('[]'), () => installWorkers(trace, 'coda-view://view/view/editor/workers.json'));
  assert.throws(() => new window.Worker('throws.js'));
  new window.Worker('later.js').dispatchEvent(Object.assign(new Event('error'), { message: `Uncaught Error: ${BODY}`, filename: 'blob:null/2', lineno: 1, colno: 1 }));
  await boot.track('remember', Promise.reject(new Error(`${BODY}：记下`)));
  await boot.step('list', async () => { throw new ArtifactError('unavailable', '查不到会话的工作目录'); }).catch(() => {});
  const thrown = await boot.step('open', async () => { throw new TypeError(`${BODY}：打开`); }).catch((error) => error);
  boot.fail(thrown);
  evidence.note({ step: 'switch-open', label: '换文件：打开 b.md', error: asError(new Error(`${BODY}：换文件`)) });
  await new Promise((resolve) => setTimeout(resolve, 30)); // 探针的上限是 5 毫秒
  await flush();
  return { trace, posts, boot };
}

test('自动存的每一份：正文一处都不带，自己的话还在；屏幕上照旧是原话', async () => {
  const { posts, boot, trace } = await launch();
  assert.ok(posts.length >= 2);
  const all = posts.map(clean).join('\n');
  for (const kept of ['查不到会话的工作目录', '没在 0.005 秒内跑完：等了 0 秒没有回答', 'TypeError · ', '加载或运行出错 · Error · blob:null/2:1:1', '构造时抛错：Error · ', 'localStorage：垫不上（']) {
    assert.ok(all.includes(kept), `报告里少了：${kept}`);
  }
  // 错误对象没换就发出去会变成空的：meta 里那几处都要是换好的话。
  const { auto, steps } = posts.at(-1).report.meta;
  for (const written of [auto.error, auto.notes[0].error, steps.find((step) => step.id === 'open').error]) assert.match(String(written), /^(TypeError|Error) · /);
  assert.ok(stopText(trace.boot.stopped).endsWith(`${BODY}：打开`), '屏幕上那一句照旧');
  assert.equal(boot.signal.aborted, true);
});

test('探针带着别人的话失败：存下的那一份只写名字和位置', async () => {
  const trace = { errors: [], shims: [], workers: [] };
  const posts = [];
  const evidence = autoEvidence({ trace, post: async (message) => posts.push(structuredClone(message)), probe: () => Promise.reject(new Error(`${BODY}：探针`)) });
  evidence.slow({ id: 'open', label: '打开文件', start: 0 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(clean(posts.at(-1).report), /秒内跑完：Error · /);
});

test('手动诊断、传输测试交出去的那份也一样', async () => {
  const { trace } = await launch();
  trace.format = { rendered: { id: 'file-rendered', label: '文件显示', empty: '没画出', look: () => { throw new Error(`${BODY}：检查`); } }, editor: {} };
  trace.boot.stopped = { ...trace.boot.stopped, id: 'editor' }; // 让这一项照常检查
  trace.steps.push({ id: 'editor', label: '编辑器起来', start: 0, end: 1, error: null });
  const report = await runChecks({ trace, viewBase: 'coda-view://view/' });
  const all = clean(report);
  assert.ok(all.includes('查不到会话的工作目录') && all.includes('启动停在「打开文件」：TypeError · ') && all.includes('检查本身出错：Error · '), all.slice(0, 1200));
  const transport = await answering(async () => { throw new TypeError(`${BODY}：连接`); }, () => runTransport({ limitMs: 1000 }));
  assert.match(clean({ checks: transportChecks(transport), transport }), /TypeError · /);
});

// 打开是先交回请求、过一会儿才说不行的：探针要跑完，不然手动诊断一直停在「检查中…」。
test('IndexedDB 过一会儿才说打不开：诊断照样跑完，只写名字', async (t) => {
  t.after(() => delete globalThis.indexedDB);
  globalThis.indexedDB = {
    open() {
      const request = { error: null };
      setTimeout(() => {
        request.error = new DOMException(`${BODY}：打不开`, 'InvalidStateError');
        request.onerror();
      }, 5);
      return request;
    },
  };
  const trace = { errors: [], csp: [], shims: [], workers: [], native: { localStorage: { ok: true }, sessionStorage: { ok: true } }, marks: { start: 0 }, format: null, steps: [] };
  const report = await runChecks({ trace, viewBase: 'coda-view://view/' });
  assert.match(clean(report.checks.find((item) => item.id === 'storage')), /IndexedDB：InvalidStateError/);
});

test('事件流留下的错误对象：面板那一项和整份报告里都只有名字和位置，自己的话照写', async () => {
  const connection = (error) => ({ start: 0, query: '', headers: 1, status: 200, chunks: [], count: 0, bytes: 0, end: 2, reset: false, error });
  const sync = { connected: false, snapshots: 1, events: 0, resets: 0, reconnects: 1, position: null, gone: null, error: new TypeError(`${BODY}：断开`), connections: [connection(new TypeError(`${BODY}：这一条`)), connection(new ServiceError('unavailable', '读快照 10 秒没有回答'))] };
  for (const one of [sync, { ...sync, gone: new Error(`${BODY}：不再重连`), error: null }]) {
    const trace = { errors: [], csp: [], shims: [], workers: [], native: {}, marks: { start: 0 }, format: null, steps: [{ id: 'snapshot', label: '取快照', start: 0, end: 1, error: null }], sync: one };
    const report = await runChecks({ trace, viewBase: 'coda-view://view/' });
    const stream = report.checks.find((item) => item.id === 'db-subscription');
    const said = clean(stream);
    assert.ok(/(TypeError|Error) · /.test(said) && said.includes('读快照 10 秒没有回答'), said);
    const meta = reportMeta(trace).stream;
    clean(meta);
    for (const written of [one.gone ? meta.gone : meta.error, meta.connections[0].error]) assert.match(String(written), /^(TypeError|Error) · /);
    assert.equal(meta.connections[1].error, '读快照 10 秒没有回答');
  }
});
