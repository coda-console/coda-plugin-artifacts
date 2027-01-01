// 跑助手写的 compute 和 start（docs/runtime.md 第 4.2、4.3 节）：一个专用的 Worker，只收取值、只交改动（compute）和各控件停在哪（start）。
// - Worker 一起来就把全局清到只剩 ALLOWED 里这些，之后才编译、求值这两段（两段都先编译好，才求值头一段；start 到量起点时才求值）。白名单以外有删不掉的对象、函数就拒绝运行。
// - compute 用存下的 Function 编译一次：它看不到装入代码里的任何变量。动态 import 是语法，删全局删不到，
//   从源码上拦（source.mjs，在 Worker 外面这一头查）。
// - 求值 compute 起，装入代码只用事先存好的引用和运算符，不再调任何全局和原型上的方法；换快照就换一个 Worker。
// - 只有浏览器里的 Worker 算隔离；Node 里（技能的试跑脚本、测试）只是换个线程跑，不是安全边界。
// - 模块（宿主进程）不用 createRunner：它从不执行 compute。
import { LIMITS, checkArranged, checkWrites, coerceInputs, readInputs } from './schema.mjs';
import { sourceProblem } from './source.mjs';
import { entriesOf } from './values.mjs';

/** Worker 里 compute 能用的全局：语言自带、碰不到外面的那些。别的（自身和原型链上的）一律去掉。 */
export const ALLOWED = Object.freeze([
  'globalThis', 'Infinity', 'NaN', 'undefined', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'Object', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Reflect', 'Proxy', 'Intl',
  'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
]);

// 下面这个函数的源码原样进 Worker：只能用自己的参数和 Worker 的全局。kit 的源码在它外面，够不着它的变量。
function workerMain(allowed, makeKit) {
  'use strict';
  const scope = globalThis;
  // 清理之后还要用的，先存好。
  const post = scope.postMessage.bind(scope);
  const listen = scope.addEventListener.bind(scope);
  let build = scope.Function; // 只编译一次，用完就丢
  const freezeObject = Object.freeze;
  const isFrozen = Object.isFrozen;
  const valuesOf = Object.values;
  const cut = Function.prototype.call.bind(String.prototype.slice);
  const inherits = Function.prototype.call.bind(Object.prototype.isPrototypeOf);
  const promises = Promise.prototype;
  const imul = Math.imul;
  const apply = Reflect.apply;
  const construct = Reflect.construct;
  const Refusal = TypeError;
  const { defineProperty: define, getOwnPropertyDescriptor: describeOwn, getPrototypeOf } = Object;
  const fixed = (target, name, value) => define(target, name, { value, writable: false, configurable: false });

  // 四种函数的原型上各有一个能从字符串造函数的 constructor。
  const noBuild = () => {
    throw new Refusal('算法里不能从字符串造函数');
  };
  const kinds = [function () {}, async function () {}, function* () {}, async function* () {}];
  for (let i = 0; i < kinds.length; i += 1) fixed(getPrototypeOf(kinds[i]), 'constructor', noBuild);

  // 「现在」不给：同样的输入要给同样的结果。给定日期的解析和计算照常。
  const noNow = () => {
    throw new Refusal('算法里没有现在的时间，要用就写成常量或做成控件');
  };
  const RealDate = scope.Date;
  const GivenDate = function Date(...given) {
    // 不带 new 调用时参数不起作用，回答的总是现在。
    if (new.target === undefined || given.length === 0) noNow();
    return construct(RealDate, given, new.target);
  };
  define(GivenDate, 'prototype', { value: RealDate.prototype, writable: false });
  define(GivenDate, 'parse', { value: RealDate.parse, writable: true, configurable: true });
  define(GivenDate, 'UTC', { value: RealDate.UTC, writable: true, configurable: true });
  define(GivenDate, 'now', { value: noNow, writable: true, configurable: true });
  fixed(RealDate.prototype, 'constructor', GivenDate);
  scope.Date = GivenDate;
  // 不给日期时，这两个格式化的也是现在。
  const Formats = scope.Intl?.DateTimeFormat?.prototype;
  if (Formats) {
    const formatOf = describeOwn(Formats, 'format').get;
    const toParts = Formats.formatToParts;
    define(Formats, 'format', {
      get() {
        const format = apply(formatOf, this, []);
        return (date) => {
          if (date === undefined) noNow();
          return format(date);
        };
      },
      configurable: false,
    });
    fixed(Formats, 'formatToParts', function formatToParts(date) {
      if (date === undefined) noNow();
      return apply(toParts, this, [date]);
    });
  }

  // 同样的输入给同样的结果：Math.random 只定义这一次，每次计算把种子放回去。
  let seed = 0;
  const reseed = () => {
    seed = 0x2545f491;
  };
  fixed(Math, 'random', () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });

  // 沿全局对象的原型链，白名单以外的自有属性全部去掉。只看属性描述符，不读值。
  const left = [];
  const keep = new Set(allowed);
  for (let object = scope; object && object !== Object.prototype; object = getPrototypeOf(object)) {
    for (const key of Reflect.ownKeys(object)) {
      if (key === Symbol.toStringTag || (object === scope && keep.has(key))) continue;
      try {
        delete object[key];
      } catch {}
      let found = describeOwn(object, key);
      if (!found) continue;
      try {
        define(object, key, { value: undefined });
      } catch {}
      // 删不掉也改不掉的，对象、函数和取值器才算数；原始值常量（Chrome 有 TEMPORARY、PERSISTENT 两个数）带不出任何能力。
      const { get, set, value } = describeOwn(object, key);
      if (get || set || typeof value === 'function' || (typeof value === 'object' && value !== null)) left.push(String(key));
    }
  }

  const freeze = (value) => {
    if (typeof value !== 'object' || value === null || isFrozen(value)) return value;
    freezeObject(value);
    const inner = valuesOf(value);
    for (let i = 0; i < inner.length; i += 1) freeze(inner[i]);
    return value;
  };
  // 抛出来的东西可能是 compute 造的：只用运算符转成字符串。
  const describe = (error) => {
    try {
      return cut(`${(error && error.message) || error}`, 0, 500);
    } catch {
      return '出错了';
    }
  };

  let compute = null;
  let measure = null; // start
  let makeMeasure = null; // start 编译好的、还没求值的那份
  let artifact;
  let kit;
  let settle; // kit 自带的收尾：compute 交回的改动先过它一遍
  let failure = '还没有装入方案';
  let measureFailure = '还没有装入方案'; // start 坏了不连累 compute

  listen('message', (event) => {
    const message = event.data;
    if (message.type === 'load') {
      const compile = build;
      build = null;
      if (compile === null) {
        failure = '一个 Worker 只装一次方案';
        return;
      }
      let makeCompute = null;
      try {
        if (left.length > 0) throw new Error(`这个环境去不掉 ${left.join('、')}，不运行方案的代码`);
        artifact = freeze(message.artifact);
        kit = makeKit ? freeze(makeKit(artifact)) : undefined;
        settle = kit?.settle;
        failure = null;
        measureFailure = null;
      } catch (error) {
        failure = describe(error);
        measureFailure = failure;
        return;
      }
      try {
        if (message.compute !== undefined) makeCompute = compile(`return (${message.compute}\n)`);
      } catch (error) {
        failure = describe(error);
      }
      try {
        if (message.start !== undefined) makeMeasure = compile(`return (${message.start}\n)`);
      } catch (error) {
        measureFailure = describe(error);
      }
      // 从这里起跑的是别人写的代码：之后只用闭包里的引用和运算符。
      try {
        if (failure === null) {
          reseed();
          compute = makeCompute === null ? null : makeCompute();
          if (typeof compute !== 'function') failure = 'compute 不是一个函数';
        }
      } catch (error) {
        failure = describe(error);
      }
      return;
    }
    if (message.type !== 'run') return;
    const { id } = message;
    if (message.measure) {
      if (measureFailure !== null) return post({ type: 'result', id, error: measureFailure });
      try {
        // start 到量起点时才求值：它一求值就卡住、就出错，也不连累只算 compute 的。
        if (measure === null) {
          reseed();
          measure = makeMeasure === null ? null : makeMeasure();
          if (typeof measure !== 'function') return post({ type: 'result', id, error: 'start 不是一个函数' });
        }
        reseed();
        const values = measure(artifact, kit);
        if (inherits(promises, values)) return post({ type: 'result', id, error: 'start 要直接回答取值，不能回答 Promise' });
        // 交不出去的（带函数之类）在这里抛。
        post({ type: 'result', id, values });
      } catch (error) {
        post({ type: 'result', id, error: describe(error) });
      }
      return;
    }
    if (failure !== null) return post({ type: 'result', id, error: failure });
    try {
      reseed();
      const writes = compute(freeze(message.inputs), artifact, kit);
      // 不读交回的东西上的任何属性（读了会走到别人装的取值器）：按原型认 Promise。
      if (inherits(promises, writes)) return post({ type: 'result', id, error: 'compute 要直接回答改动，不能回答 Promise' });
      post({ type: 'result', id, writes: settle ? settle(writes) : writes });
    } catch (error) {
      post({ type: 'result', id, error: describe(error) });
    }
  });
}

/** Worker 的源码：一段经典脚本。`kit`：对象层的现成算法（一个自成一体的函数，artifact → 一组方法）；它用到的外面的东西写在 `kit.uses`（{ 名字: 函数或一份数据 }），函数带源码、数据带 JSON，跟着一起进去。 */
export function workerSource({ kit } = {}) {
  const uses = Object.entries(kit?.uses ?? {}).map(([name, use]) => `const ${name} = ${typeof use === 'function' ? use.toString() : JSON.stringify(use)};\n`).join('');
  return `(() => {\n'use strict';\n(${workerMain.toString()})(${JSON.stringify(ALLOWED)}, ${kit ? `(() => {\n${uses}return (${kit.toString()});\n})()` : 'null'});\n})();\n`;
}

const failed = (reason, message) => ({ ok: false, reason, message });
const superseded = () => failed('superseded', '被顶掉：有更新的取值或快照');
const now = () => performance.now();

/**
 * 在 Worker 里按取值计算。
 * - `spawn(source)`：起一个跑这段经典脚本的 Worker，回答的东西要像浏览器的 Worker：postMessage、terminate，和可赋值的 onmessage、onerror。
 * - `kit`：交给 compute 的现成算法（见 workerSource）。
 * - `timeoutMs`、`firstTimeoutMs`：每次计算的时限；起了新 Worker 或换了快照后的第一次用后者。
 *
 * load({ proposal, artifact })：换方案或快照（下一次计算起一个新的 Worker）。proposal 是核对过的（checkProposal 的结果，多带别的字段也行）；
 *   artifact 是 { docs, boxes?, arranged? }，docs 路径 → 文档、boxes 元素编号 → { x, y, w, h }，Map 或普通对象都行，没有 compute 的方案可以不给。
 *   arranged 是人在预览里拖过之后看到的样子（checkArranged）：没拖过就不带，compute 拿到的 artifact 里也就没有这个键。
 *   之前没算完的、排着的都回答「被顶掉」。compute 里有不许用的写法时，run 回答 error 和原因（source.mjs）。
 * measure() → Promise<{ ok: true, values, ms } | { ok: false, reason, message }>：start 照这份快照答各控件停在哪（readInputs 收拢过的，
 *   只有认下的那几个）。和 compute 同一个 Worker、同样的时限；没有 start 的方案回答空的。和 run 各排各的，互不顶掉。
 * run(inputs) → Promise<{ ok: true, writes, ms } | { ok: false, reason, message }>，reason：
 *   superseded（被顶掉）、timeout、error（代码出错、Worker 起不来）、invalid（交回的东西不对）、closed。
 *   同一时间只算一个，排着的只留最新一个。
 * close()：停掉 Worker，之后一律 closed。
 */
export function createRunner({ spawn, kit, timeoutMs = LIMITS.computeMs, firstTimeoutMs = LIMITS.firstComputeMs }) {
  let proposal = null;
  let artifact = { docs: {} };
  let problem = null; // compute 源码不能用的原因
  let measureProblem = null; // start 的
  let worker = null; // 装着当前方案和快照的 Worker
  let running = null; // { id, resolve, timer, sentAt, measure }
  let waiting = null; // { inputs, resolve }
  let measuring = null; // { resolve, measure: true }
  let nextId = 0;
  let closed = false;
  let source = null;

  function drop() {
    const old = worker;
    worker = null;
    if (!old) return;
    old.onmessage = null;
    old.onerror = null;
    old.terminate();
  }

  // 正在算的这一个有结论了。
  function finish(result) {
    const job = running;
    running = null;
    if (!job) return;
    clearTimeout(job.timer);
    job.resolve(result);
    pump();
  }

  function start() {
    source ??= workerSource({ kit });
    const one = spawn(source);
    one.onmessage = (event) => {
      const message = event.data;
      if (one !== worker || !running || message?.id !== running.id) return;
      const ms = now() - running.sentAt;
      if (running.measure) {
        // start 失败过：它留下的东西不带给之后的计算，下次起一个只装 compute 的。
        const fail = (reason, words) => {
          drop();
          finish(failed(reason, words));
        };
        if (message.error !== undefined) return fail('error', String(message.error));
        try {
          return finish({ ok: true, values: readInputs(proposal, message.values), ms });
        } catch (error) {
          return fail('invalid', error.message);
        }
      }
      if (message.error !== undefined) return finish(failed('error', String(message.error)));
      let writes;
      try {
        writes = checkWrites(message.writes, 'compute 交回的改动');
      } catch (error) {
        return finish(failed('invalid', error.message));
      }
      finish({ ok: true, writes, ms });
    };
    one.onerror = (event) => {
      event?.preventDefault?.();
      if (one !== worker) return;
      drop();
      finish(failed('error', `Worker 出错了：${event?.message || '没有说明'}`));
    };
    worker = one;
  }

  function pump() {
    if (running || closed || (!waiting && !measuring)) return;
    const job = measuring ?? waiting;
    if (measuring) measuring = null;
    else waiting = null;
    const id = (nextId += 1);
    try {
      const fresh = !worker;
      if (fresh) {
        start();
        // 源码不能用的那一段不带过去。
        worker.postMessage({ type: 'load', ...(problem ? {} : { compute: proposal.compute }), ...(measureProblem ? {} : { start: proposal.start }), artifact });
      }
      const limit = fresh ? firstTimeoutMs : timeoutMs;
      running = { id, resolve: job.resolve, sentAt: now(), measure: job.measure === true };
      running.timer = setTimeout(() => {
        drop();
        finish(failed('timeout', `算了超过 ${limit} 毫秒还没有结果，已经停掉`));
      }, limit);
      worker.postMessage(job.measure ? { type: 'run', id, measure: true } : { type: 'run', id, inputs: job.inputs });
    } catch (error) {
      if (running) clearTimeout(running.timer);
      running = null;
      drop();
      job.resolve(failed('error', `Worker 起不来：${error.message}`));
    }
  }

  return {
    load({ proposal: next, artifact: snapshot }) {
      if (closed) return;
      proposal = next;
      const arranged = checkArranged(snapshot?.arranged);
      artifact = { docs: Object.fromEntries(entriesOf(snapshot?.docs)), ...(snapshot?.boxes ? { boxes: Object.fromEntries(entriesOf(snapshot.boxes)) } : {}), ...(arranged ? { arranged } : {}) };
      problem = next.compute ? sourceProblem(next.compute) : null;
      measureProblem = next.start ? sourceProblem(next.start) : null;
      waiting?.resolve(superseded());
      waiting = null;
      measuring?.resolve(superseded());
      measuring = null;
      // 换一个 Worker：装入代码只在别人的代码没跑过时读快照、建 kit，旧代码留下的东西也不带过来。
      if (running) {
        clearTimeout(running.timer);
        running.resolve(superseded());
        running = null;
      }
      drop();
    },

    measure() {
      if (closed) return Promise.resolve(failed('closed', '已经关掉了'));
      if (!proposal) return Promise.resolve(failed('error', '还没有装入方案'));
      if (!proposal.start) return Promise.resolve({ ok: true, values: {}, ms: 0 });
      if (measureProblem) return Promise.resolve(failed('error', measureProblem));
      return new Promise((resolve) => {
        measuring?.resolve(superseded());
        measuring = { resolve, measure: true };
        pump();
      });
    },

    run(inputs) {
      if (closed) return Promise.resolve(failed('closed', '已经关掉了'));
      if (!proposal) return Promise.resolve(failed('error', '还没有装入方案'));
      const values = coerceInputs(proposal, inputs);
      // 没有 compute：一个带 writes 的 choice，选中哪项就是哪一组，不用起 Worker。
      if (!proposal.compute) {
        const [control] = proposal.controls;
        const option = control.options.find((one) => one.value === values[control.id]);
        return Promise.resolve({ ok: true, writes: structuredClone(option.writes ?? []), ms: 0 });
      }
      if (problem) return Promise.resolve(failed('error', problem));
      return new Promise((resolve) => {
        waiting?.resolve(superseded());
        waiting = { inputs: values, resolve };
        pump();
      });
    },

    close() {
      if (closed) return;
      closed = true;
      const gone = failed('closed', '已经关掉了');
      waiting?.resolve(gone);
      waiting = null;
      measuring?.resolve(gone);
      measuring = null;
      if (running) {
        clearTimeout(running.timer);
        running.resolve(gone);
        running = null;
      }
      drop();
    },
  };
}
