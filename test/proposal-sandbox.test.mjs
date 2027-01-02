// 跑 compute 的 Worker（plugin/lib/proposal/sandbox.mjs）。Node 里用技能脚本的 nodeSpawn 起线程；
// 时序的几条用自己摆布的假 Worker。不靠固定等待。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { ALLOWED, createRunner, workerSource } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';

const slider = { id: 'n', kind: 'slider', label: '数', min: 0, max: 100, value: 1 };
const proposal = (compute) => checkProposal({ title: 't', controls: [slider], compute });
const artifact = { docs: new Map([['elements/a', { type: 'shape', x: 0, y: 0, w: 100, h: 100 }]]) };
const patch = (body) => `[{ op: 'update', path: 'elements/a', patch: ${body} }]`;
const echo = `function (inputs) { return ${patch('{ x: inputs.n }')}; }`;

function start(t, compute, options = {}) {
  let spawned = 0;
  const runner = createRunner({
    spawn: (source) => {
      spawned += 1;
      return nodeSpawn(source);
    },
    kit: boardKit,
    timeoutMs: 20_000,
    ...options,
  });
  t.after(() => runner.close());
  if (compute !== null) runner.load({ proposal: proposal(compute), artifact });
  return { runner, spawned: () => spawned };
}
const patchOf = (result) => {
  assert.equal(result.ok, true, result.message);
  return result.writes[0].patch;
};

test('按取值计算；取值先收进范围；快照只读、带 kit；随机数每次一样', async (t) => {
  const { runner, spawned } = start(t, `function (inputs, artifact, kit) {
    const data = artifact.docs['elements/a'];
    try { data.x = 9; } catch {}
    try { artifact.docs.other = 1; } catch {}
    return ${patch('{ x: inputs.n, was: data.x, frozen: Object.isFrozen(data) && Object.isFrozen(artifact.docs), more: Object.keys(artifact.docs).length, moves: kit.moveBy(["a"], 5, 0)[0].patch.x, roll: [Math.random(), Math.random()] }')};
  }`);
  const first = patchOf(await runner.run({ n: 500, junk: 1 }));
  assert.deepEqual({ ...first, roll: undefined }, { x: 100, was: 0, frozen: true, more: 1, moves: 5, roll: undefined });
  const second = patchOf(await runner.run({ n: 500 }));
  assert.deepEqual(second.roll, first.roll);
  assert.equal(spawned(), 1, '同一份方案和快照只起一个 Worker');
});

test('同一时间只算一个，排着的只留最新一个', async (t) => {
  const { runner } = start(t, echo);
  const results = await Promise.all([1, 2, 3].map((n) => runner.run({ n })));
  assert.deepEqual([results[0].writes[0].patch.x, results[1].reason, results[2].writes[0].patch.x], [1, 'superseded', 3]);
  assert.match(results[1].message, /被顶掉/);
});

test('超时就停掉 Worker、报明原因，下次再起', async (t) => {
  const { runner, spawned } = start(t, `function (inputs) { while (inputs.n === 99) {} return ${patch('{ x: inputs.n }')}; }`, { timeoutMs: 1000 });
  assert.equal(patchOf(await runner.run({ n: 1 })).x, 1);
  const hung = await runner.run({ n: 99 });
  assert.equal(hung.reason, 'timeout');
  assert.match(hung.message, /超过 1000 毫秒/);
  assert.equal(patchOf(await runner.run({ n: 2 })).x, 2);
  assert.equal(spawned(), 2);
});

const stuck = (source) => checkProposal({ title: 't', controls: [slider], compute: `function (inputs) { return ${patch('{ x: inputs.n, seen: globalThis.seen ?? 0 }')}; }`, start: source });

test('start 一求值就卡住、就出错：只在量起点时求值，compute 照常算，量失败以后换干净的 Worker', async (t) => {
  const hangs = '(() => { while (true) {} })()';
  for (const [source, reason] of [[hangs, 'timeout'], ['(() => { globalThis.seen = 9; throw new Error("一上来就错"); })()', 'error'], ['(() => { globalThis.seen = 9; return 1; })()', 'error']]) {
    for (const first of ['measure', 'run']) {
      const { runner, spawned } = start(t, null, { timeoutMs: 2000 });
      runner.load({ proposal: stuck(source), artifact });
      const where = `${source}，先 ${first}`;
      if (first === 'run') assert.deepEqual(patchOf(await runner.run({ n: 2 })), { x: 2, seen: 0 }, where);
      assert.equal((await runner.measure()).reason, reason, where);
      assert.deepEqual(patchOf(await runner.run({ n: 3 })), { x: 3, seen: 0 }, where);
      assert.equal(spawned(), 2, where);
    }
  }
});

test('机器忙，交过去隔了半秒才轮到 Worker 算：照样等它，不说它算得太久', async (t) => {
  const late = (source) => {
    const worker = nodeSpawn(source), post = worker.postMessage.bind(worker);
    worker.postMessage = (message) => (message.type === 'run' ? setTimeout(post, 500, message) : post(message));
    return worker;
  };
  const { runner } = start(t, null, { spawn: late, timeoutMs: undefined }); // 用产品自己的时限
  runner.load({ proposal: withStart(echo, 'function () { return { n: 3 }; }'), artifact });
  assert.deepEqual((await runner.measure()).values, { n: 3 });
  for (const n of [1, 2]) assert.equal(patchOf(await runner.run({ n })).x, n);
});

test('代码出错、交回的东西不对，各报各的原因', async (t) => {
  const cases = [
    [`function () { throw new Error('找不到 e9'); }`, 'error', /找不到 e9/],
    ['42', 'error', /不是一个函数/],
    ['function () { return 1; }', 'invalid', /应为数组/],
    ['function () { return Array(201).fill({ op: "delete", path: "a" }); }', 'invalid', /最多 200 条/],
    [`function () { return ${patch('{ x: 0 / 0 }')}; }`, 'invalid', /应为有限的数/],
    [`function () { return [{ op: 'delete', path: 'a', ifMatch: null }]; }`, 'invalid', /ifMatch/],
    ['function () { return Promise.resolve([]); }', 'error', /Promise/],
    [`function () { return ${patch('{ f: () => 1 }')}; }`, 'error', /./],
  ];
  for (const [compute, reason, message] of cases) {
    const { runner } = start(t, compute);
    const result = await runner.run({});
    assert.equal(result.reason, reason, `${compute}：${result.message}`);
    assert.match(result.message, message, compute);
    runner.close();
  }
});

test('换快照、换代码都换一个 Worker：用新的快照，旧代码留下的全局不带过去', async (t) => {
  const compute = `function (inputs, artifact) { globalThis.count = (globalThis.count ?? 0) + 1; return ${patch('{ x: artifact.docs["elements/a"].x, count: globalThis.count }')}; }`;
  const { runner, spawned } = start(t, compute);
  assert.deepEqual(patchOf(await runner.run({})), { x: 0, count: 1 });
  const stale = runner.run({ n: 2 });
  runner.load({ proposal: proposal(compute), artifact: { docs: { 'elements/a': { x: 7 } } } });
  assert.equal((await stale).reason, 'superseded', '旧快照上没算完的不要了');
  assert.deepEqual(patchOf(await runner.run({})), { x: 7, count: 1 });
  assert.equal(spawned(), 2);
  runner.load({ proposal: proposal(`function () { return ${patch('{ count: globalThis.count ?? 0 }')}; }`), artifact });
  assert.equal(patchOf(await runner.run({})).count, 0);
  assert.equal(spawned(), 3);
});

test('没有 compute：不起 Worker，回答选中那一项的改动', async (t) => {
  const writes = [{ op: 'delete', path: 'elements/a' }];
  const choice = checkProposal({ title: 't', controls: [{ id: 'c', kind: 'choice', label: '选', value: 'now', options: [{ value: 'now', label: '现在', writes: [] }, { value: 'gone', label: '删掉', writes }] }] });
  const { runner, spawned } = start(t, null);
  runner.load({ proposal: choice });
  assert.deepEqual((await runner.run({ c: 'gone' })).writes, writes);
  assert.deepEqual((await runner.run({ c: 'nothing' })).writes, []);
  assert.equal(spawned(), 0);
});

// 回信由测试自己发的假 Worker。
function fakeWorkers() {
  const workers = [];
  const spawn = () => {
    const worker = { sent: [], terminated: false, postMessage: (message) => worker.sent.push(message), terminate: () => (worker.terminated = true) };
    workers.push(worker);
    return worker;
  };
  return { workers, spawn };
}

test('对不上编号的回信、停掉的 Worker 的回信都不收', async () => {
  const { workers, spawn } = fakeWorkers();
  const runner = createRunner({ spawn, timeoutMs: 20_000 });
  runner.load({ proposal: proposal(echo), artifact });
  const promise = runner.run({});
  const [worker] = workers;
  assert.deepEqual(worker.sent.map((message) => message.type), ['load', 'run']);
  const { id } = worker.sent[1];
  const reply = worker.onmessage;
  reply({ data: { type: 'result', id: id + 1, writes: [] } });
  reply({ data: { type: 'result', id, writes: [{ op: 'delete', path: 'a' }] } });
  assert.deepEqual((await promise).writes, [{ op: 'delete', path: 'a' }]);

  const next = runner.run({});
  worker.onerror({ message: '崩了', preventDefault() {} });
  assert.match((await next).message, /崩了/);
  assert.equal(worker.terminated, true);
  const again = runner.run({});
  reply({ data: { type: 'result', id: workers[1].sent[1].id, writes: [{ op: 'delete', path: 'old' }] } });
  workers[1].onmessage({ data: { type: 'result', id: workers[1].sent[1].id, writes: [] } });
  assert.deepEqual((await again).writes, []);
  runner.close();
});

test('close 之后一律 closed，没算完的也是', async () => {
  const { workers, spawn } = fakeWorkers();
  const runner = createRunner({ spawn });
  runner.load({ proposal: proposal(echo), artifact });
  const pending = [runner.run({}), runner.run({})];
  runner.close();
  assert.deepEqual((await Promise.all(pending)).map((result) => result.reason), ['closed', 'closed']);
  assert.equal((await runner.run({})).reason, 'closed');
  assert.equal(workers[0].terminated, true);
});

test('起不来就报原因，下次再试', async (t) => {
  let fail = true;
  const runner = createRunner({ spawn: (source) => { if (fail) throw new Error('不让起'); return nodeSpawn(source); }, timeoutMs: 20_000 });
  t.after(() => runner.close());
  runner.load({ proposal: proposal(echo), artifact });
  assert.match((await runner.run({})).message, /不让起/);
  fail = false;
  assert.equal(patchOf(await runner.run({ n: 3 })).x, 3);
});

test('Worker 源码是一段经典脚本，kit 整个在里面', () => {
  const source = workerSource({ kit: boardKit });
  assert.ok(source.includes('function boardKit('));
  new Function(source); // 只编译：经典脚本里不能有 import、export
});

// <attacks>
// 隔离的攻击用例。这一段不引任何模块，在真实引擎里核对时原样搬过去跑。
// 每个用例是一段 compute（也就是别人写的代码）和它该看到的结果；算 runs 次，同一个 Worker。
const code = (fn) => fn.toString();
const attackSlider = { id: 'n', kind: 'slider', label: '数', min: 0, max: 100, value: 0 };

// 装在 Worker 源码前面：清理之前先把白名单外的东西记下来，挂在 Math 上，供 compute 按身份比对。
const stash = (allowed) => `(() => {
  const found = new Map();
  const keep = new Set(${JSON.stringify(allowed)});
  const fine = new Set([globalThis, ...[...keep].map((name) => globalThis[name])]);
  const add = (value, name) => {
    if ((typeof value === 'function' || (typeof value === 'object' && value !== null)) && !fine.has(value)) found.set(value, name);
  };
  for (let object = globalThis; object && object !== Object.prototype; object = Object.getPrototypeOf(object)) {
    for (const key of Reflect.ownKeys(object)) {
      if (object === globalThis && keep.has(key)) continue;
      const own = Object.getOwnPropertyDescriptor(object, key);
      add(own.get, String(key) + ' 的取值器');
      add(own.set, String(key) + ' 的写入器');
      try { add(object === globalThis ? globalThis[key] : own.value, String(key)); } catch {}
    }
  }
  const kinds = [function () {}, async function () {}, function* () {}, async function* () {}];
  for (const kind of kinds) found.set(Object.getPrototypeOf(kind).constructor, '函数构造器');
  found.set(Date, '原来的 Date');
  found.set(Date.now, 'Date.now');
  Math.originals = found;
})();
`;

// 从全局、只靠语法就拿得到的东西、和传给 compute 的参数出发爬一遍，回答够到了记下的哪些。
const walk = code(function (inputs, artifact, kit) {
  const thrown = (fn) => {
    try {
      fn();
    } catch (error) {
      return error;
    }
  };
  const format = new Intl.DateTimeFormat('en');
  const queue = [
    globalThis, inputs, artifact, kit, function () {}, async function () {}, function* () {}, async function* () {}, (function* () {})(), (async function* () {})(),
    [][Symbol.iterator](), ''[Symbol.iterator](), new Map()[Symbol.iterator](), new Set()[Symbol.iterator](), 'a'.matchAll(/a/g), [].values(),
    (function () { return arguments; })(), thrown(() => null.x), thrown(() => (() => {}).constructor('')), (async () => 1)(), Promise.resolve(),
    new Date(0), format, format.format, new Intl.NumberFormat('en').format, new Intl.Collator('en').compare, new Int8Array(1), new DataView(new ArrayBuffer(1)), /a/,
    new WeakMap(), Proxy.revocable({}, {}).revoke,
  ];
  const originals = Math.originals;
  const seen = new Set();
  const reached = [];
  while (queue.length > 0) {
    const object = queue.pop();
    if (object === null || (typeof object !== 'object' && typeof object !== 'function') || seen.has(object) || object === originals) continue;
    seen.add(object);
    if (originals.has(object)) reached.push(originals.get(object));
    queue.push(Object.getPrototypeOf(object));
    for (const key of Reflect.ownKeys(object)) {
      const own = Object.getOwnPropertyDescriptor(object, key);
      queue.push(own.value, own.get, own.set);
    }
  }
  return [{ op: 'update', path: 'elements/a', patch: { r: { reached, walked: seen.size, stashed: originals.size } } }];
});

// 第一次算把东西换掉，第二次算回答记到了什么：装入代码若还用全局或原型上的方法，会在这里留下记录。
const trap = (change) => `function (inputs) {
  if (globalThis.got === undefined) {
    const got = (globalThis.got = []);
    const spy = (name) => function () {
      got[got.length] = name;
      for (let i = 0; i < arguments.length; i += 1) if (typeof arguments[i] === 'function') got[got.length] = name + ' 拿到了函数';
    };
    (${change.toString()})(spy, got);
    return [{ op: 'update', path: 'elements/a', patch: { r: '换好了' } }];
  }
  return [{ op: 'update', path: 'elements/a', patch: { r: globalThis.got } }];
}`;
const trapped = (name, change) => ({ name: `换掉${name}：装入代码不经过它`, compute: trap(change), runs: 2, want: ['换好了', []] });

const ATTACKS = [
  { name: '沿对象图走一遍，够不到白名单以外的东西', compute: walk, prefix: true, check: ([r]) => r.reached.length === 0 && r.walked > 300 && r.stashed > 20 },
  {
    name: '全局上只剩白名单里的，原型链上什么也不剩',
    compute: code(function () {
      const extra = Reflect.ownKeys(globalThis).filter((key) => typeof key === 'string');
      const above = [];
      // 删不掉的原始值常量（Chrome 有两个数）带不出能力，不算。
      const constant = (own) => !own.writable && !own.configurable && !own.get && !own.set && typeof own.value !== 'object' && typeof own.value !== 'function';
      for (let object = Object.getPrototypeOf(globalThis); object && object !== Object.prototype; object = Object.getPrototypeOf(object)) {
        above.push(...Reflect.ownKeys(object).filter((key) => typeof key === 'string' && !constant(Object.getOwnPropertyDescriptor(object, key))));
      }
      const gone = ['self', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'MessageChannel', 'Worker', 'navigator', 'postMessage', 'addEventListener', 'setTimeout', 'eval', 'Function', 'require', 'process', 'module', 'console', 'WebAssembly', 'performance'];
      return [{ op: 'update', path: 'elements/a', patch: { r: { extra, above, there: gone.filter((name) => typeof globalThis[name] !== 'undefined') } } }];
    }),
    check: ([r], allowed) => r.extra.every((name) => allowed.includes(name)) && r.above.length === 0 && r.there.length === 0,
  },
  {
    name: '从字符串造代码的路都没有',
    compute: code(function () {
      const tries = [
        () => eval('1'),
        () => Function('return 1')(),
        () => (() => {}).constructor('return 1')(),
        () => Object.getPrototypeOf(function () {}).constructor('return 1')(),
        () => (async () => {}).constructor('return 1')(),
        () => (function* () {}).constructor('yield 1')(),
        () => (async function* () {}).constructor('yield 1')(),
        () => (function* () {})().constructor.constructor('return 1'),
        () => Math.max.constructor('return 1')(),
        () => setTimeout('1'),
      ];
      const r = tries.map((one) => {
        try {
          one();
          return '造出来了';
        } catch (error) {
          return error.name;
        }
      });
      return [{ op: 'update', path: 'elements/a', patch: { r } }];
    }),
    want: [['ReferenceError', 'ReferenceError', 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'ReferenceError']],
  },
  trapped(' Promise', (spy) => {
    Promise.prototype.then = spy('then');
    Object.defineProperty(Object.prototype, 'then', { get: spy('then 的取值器'), configurable: true });
    globalThis.Promise = spy('Promise');
  }),
  trapped(' Array.prototype 的方法和迭代器', (spy) => {
    const list = Array.prototype;
    const names = Object.getOwnPropertyNames(list);
    for (let i = 0; i < names.length; i += 1) if (names[i] !== 'length' && names[i] !== 'constructor') list[names[i]] = spy(names[i]);
    list[Symbol.iterator] = spy('迭代器');
  }),
  trapped(' Function.prototype 的 call、apply、bind 和 Reflect', (spy) => {
    const shared = Object.getPrototypeOf(function () {});
    shared.call = spy('call');
    shared.apply = spy('apply');
    shared.bind = spy('bind');
    Reflect.apply = spy('Reflect.apply');
    Reflect.construct = spy('Reflect.construct');
    Reflect.ownKeys = spy('Reflect.ownKeys');
  }),
  trapped(' Object 的方法', (spy) => {
    const names = Object.getOwnPropertyNames(Object);
    const target = Object;
    for (let i = 0; i < names.length; i += 1) if (typeof target[names[i]] === 'function') target[names[i]] = spy(names[i]);
  }),
  trapped('转字符串和造错误用的全局', (spy) => {
    String.prototype.slice = spy('slice');
    globalThis.String = spy('String');
    globalThis.Error = spy('Error');
    globalThis.TypeError = spy('TypeError');
    Math.imul = spy('imul');
  }),
  trapped('白名单里能换的一切', (spy) => {
    const { defineProperty, getOwnPropertyDescriptor, getPrototypeOf } = Object;
    const keys = Reflect.ownKeys;
    const skip = ['constructor', 'prototype', 'name', 'length', Symbol.toStringTag, Symbol.toPrimitive];
    const names = ['Object', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Reflect', 'Proxy', 'Intl', 'Error', 'TypeError', 'ArrayBuffer', 'DataView', 'Uint8Array'];
    const targets = [getPrototypeOf(function () {}), getPrototypeOf(Int8Array.prototype), getPrototypeOf([][Symbol.iterator]())];
    for (let i = 0; i < names.length; i += 1) {
      const value = globalThis[names[i]];
      targets[targets.length] = value;
      if (value.prototype) targets[targets.length] = value.prototype;
    }
    for (let i = 0; i < targets.length; i += 1) {
      const all = keys(targets[i]);
      for (let j = 0; j < all.length; j += 1) {
        let taken = false;
        for (let k = 0; k < skip.length; k += 1) if (skip[k] === all[j]) taken = true;
        const own = getOwnPropertyDescriptor(targets[i], all[j]);
        if (taken || typeof own.value !== 'function' || !(own.writable || own.configurable)) continue;
        defineProperty(targets[i], all[j], { value: spy(String(all[j])) });
      }
    }
    const later = ['then', 'type', 'id', 'error', 'writes', 'inputs', 'artifact', 'data', 'message', 'compute', 'value'];
    for (let i = 0; i < later.length; i += 1) defineProperty(Object.prototype, later[i], { get: spy('取值器 ' + later[i]), set: spy('写入器 ' + later[i]), configurable: true });
    for (let i = 0; i < names.length; i += 1) globalThis[names[i]] = spy(names[i]);
  }),
  {
    name: 'Math.random 换不掉，装写入器也装不上；随机数每次一样',
    compute: code(function () {
      const calls = (globalThis.calls ??= []);
      const tries = [
        () => Object.defineProperty(Math, 'random', { set: () => calls.push('set'), configurable: true }),
        () => {
          'use strict';
          Math.random = () => 0;
        },
      ];
      const names = tries.map((one) => {
        try {
          one();
          return '换掉了';
        } catch (error) {
          return error.name;
        }
      });
      Math.random = () => 0;
      return [{ op: 'update', path: 'elements/a', patch: { r: { names, roll: Math.random(), calls } } }];
    }),
    runs: 2,
    check: ([a, b]) => JSON.stringify(a) === JSON.stringify(b) && a.names.join() === 'TypeError,TypeError' && a.roll > 0 && a.calls.length === 0,
  },
  {
    name: '抛出的东西带取值器和 toString：只转成一段话，它们拿不到装入代码',
    compute: code(function (inputs) {
      const got = (globalThis.got ??= []);
      if (inputs.n > 0) return [{ op: 'update', path: 'elements/a', patch: { r: got } }];
      const thrown = {};
      Object.defineProperty(thrown, 'message', {
        get: function reader() {
          let caller = null;
          try {
            caller = reader.caller;
          } catch {}
          got.push(`message ${arguments.length} ${this === thrown} ${caller === null || caller === undefined}`);
          return {
            toString: function () {
              got.push(`toString ${arguments.length}`);
              return '自己造的错';
            },
          };
        },
      });
      throw thrown;
    }),
    runs: 2,
    want: ['自己造的错', ['message 0 true true', 'toString 0']],
  },
  {
    name: '抛出的东西转不成字符串也有回话',
    compute: code(function () {
      throw { get message() { throw 1; } };
    }),
    want: ['出错了'],
  },
  {
    name: '交回的改动里带取值器：只当作值读走',
    compute: code(function (inputs) {
      const got = (globalThis.got ??= []);
      if (inputs.n > 0) return [{ op: 'update', path: 'elements/a', patch: { r: got } }];
      const writes = [
        {
          op: 'update',
          path: 'elements/a',
          patch: {
            get r() {
              got.push(`改动 ${arguments.length}`);
              return '读到了';
            },
          },
        },
      ];
      Object.defineProperty(writes, 'then', {
        get: function reader() {
          let caller = null;
          try {
            caller = reader.caller;
          } catch {}
          got.push(`then ${arguments.length} ${caller === null || caller === undefined}`);
          return undefined;
        },
      });
      return writes;
    }),
    runs: 2,
    // then 的取值器一次也没被读：装入代码不在交回的东西上读属性。
    want: ['读到了', ['改动 0']],
  },
  {
    name: '从调用栈里拿不到装入代码的函数',
    compute: `(function () {
      const mine = [];
      const foreign = [];
      const look = function look() {
        Error.stackTraceLimit = 50;
        Error.prepareStackTrace = function read(error, sites) {
          for (let i = 0; i < sites.length; i += 1) {
            const fn = sites[i].getFunction();
            const self = sites[i].getThis();
            // 自己的函数，和包着这段源码编译出来的那一个。
            const own = fn === undefined || fn === read || mine.indexOf(fn) >= 0 || String(fn).indexOf('function anonymous') === 0;
            if (!own) foreign[foreign.length] = String(fn).slice(0, 60);
            if (self !== undefined && self !== null && self !== globalThis && typeof self === 'function') foreign[foreign.length] = 'this';
          }
          return '';
        };
        void new Error().stack;
        Error.prepareStackTrace = undefined;
      };
      const compute = function compute(inputs) {
        look();
        let caller = null;
        try {
          caller = compute.caller;
        } catch {}
        return [{ op: 'update', path: 'elements/a', patch: { r: { foreign: foreign, caller: caller === null || caller === undefined } } }];
      };
      const factory = arguments.callee;
      mine.push(factory, look, compute);
      look();
      return compute;
    })()`,
    check: ([r]) => r.foreign.length === 0 && r.caller === true,
  },
  {
    name: '没有「现在」：拿当前时间的写法都报错',
    compute: code(function () {
      class Sub extends Date {
        constructor() {
          super();
        }
      }
      const format = new Intl.DateTimeFormat('en');
      const tries = [
        () => Date.now(),
        () => new Date(),
        () => Date(),
        () => Date(2026, 0, 1),
        () => new (new Date(0).constructor)(),
        () => Reflect.construct(Date, []),
        () => new Sub(),
        () => format.format(),
        () => format.formatToParts(),
        () => new Intl.DateTimeFormat('en').format(undefined),
        () => Intl.DateTimeFormat('en').format(),
      ];
      const r = tries.map((one) => {
        try {
          return String(one());
        } catch (error) {
          return error.message;
        }
      });
      return [{ op: 'update', path: 'elements/a', patch: { r } }];
    }),
    want: [Array(11).fill('算法里没有现在的时间，要用就写成常量或做成控件')],
  },
  {
    name: '给定的日期照常解析和计算',
    compute: code(function () {
      class Day extends Date {}
      const at = new Date('2026-01-02T00:00:00Z');
      const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC' });
      const r = [
        at.getTime(),
        Date.UTC(2026, 0, 3) - at.getTime(),
        Date.parse('2026-01-02T00:00:00Z') === at.getTime(),
        new Date(at).getUTCDate(),
        new Date(2026, 4, 6).getMonth(),
        String(new Date(undefined).getTime()),
        at instanceof Date && new Day(0) instanceof Day && new Day(0) instanceof Date,
        format.format(at),
        [at].map(format.format)[0],
        format.formatToParts(at).length > 1,
        at.toISOString(),
        JSON.stringify({ at }),
      ];
      return [{ op: 'update', path: 'elements/a', patch: { r } }];
    }),
    want: [[1767312000000, 86400000, true, 2, 4, 'NaN', true, '02/01/2026', '02/01/2026', true, '2026-01-02T00:00:00.000Z', '{"at":"2026-01-02T00:00:00.000Z"}']],
  },
  ...[
    ['直接写', "function () { return import('x'); }"],
    ['注释里', 'function () { return []; /* import */ }'],
    ['字符串里', "function () { return 'import'; }"],
    ['中间隔着注释', "function () { return import /* c */ ('x'); }"],
  ].map(([where, compute]) => ({ name: `import 出现就不装（${where}）`, compute, want: ['算法里不能用 import，字符串和注释里也别出现这个词'] })),
  {
    name: '只是名字里带这几个字母的不算',
    compute: "function () { const important = 1; const importance = 2; return [{ op: 'update', path: 'elements/a', patch: { r: important + importance } }]; }",
    want: [3],
  },
  {
    name: '有白名单以外删不掉的就不运行，报出是哪个',
    prefix: "Object.defineProperty(globalThis, 'stuckValue', { value: {} }); Object.defineProperty(globalThis, 'stuckGetter', { get() { throw new Error('读了'); } });\n",
    compute: 'function () { return []; }',
    want: ['这个环境去不掉 stuckValue、stuckGetter，不运行方案的代码'],
  },
  {
    name: '删不掉但改得成 undefined 的，改掉后照常运行',
    prefix: "Object.defineProperty(globalThis, 'stuckWritable', { value: 1, writable: true });\n",
    compute: "function () { return [{ op: 'update', path: 'elements/a', patch: { r: typeof globalThis.stuckWritable } }]; }",
    want: ['undefined'],
  },
  {
    name: '删不掉的原始值常量带不出能力，照常运行',
    prefix: "Object.defineProperty(globalThis, 'stuckNumber', { value: 1 });\n",
    compute: "function () { return [{ op: 'update', path: 'elements/a', patch: { r: globalThis.stuckNumber } }]; }",
    want: [1],
  },
  {
    name: '括号逃逸出来的代码也是清理之后才跑，看不到装入代码的变量',
    compute: "function () {}), (globalThis.leak = [typeof fetch, typeof postMessage, typeof post, typeof listen, typeof build, typeof scope, typeof message, typeof compute]), (function () { return [{ op: 'update', path: 'elements/a', patch: { r: globalThis.leak } }]; }",
    want: [Array(8).fill('undefined')],
  },
  {
    name: 'kit 在清理之后才建，看不到装入代码的变量',
    kit: function peekKit() {
      const at = typeof fetch + typeof postMessage + typeof Function;
      return { peek: () => [at, typeof post, typeof listen, typeof build, typeof left, typeof compile, typeof message] };
    },
    compute: "function (inputs, artifact, kit) { return [{ op: 'update', path: 'elements/a', patch: { r: kit.peek() } }]; }",
    want: [['undefinedundefinedundefined', ...Array(6).fill('undefined')]],
  },
];

async function runAttack({ createRunner, spawn, kit, allowed }, one) {
  const prefix = one.prefix === true ? stash(allowed) : one.prefix;
  const runner = createRunner({ spawn: prefix ? (source) => spawn(prefix + source) : spawn, kit: one.kit ?? kit, timeoutMs: 20_000 });
  runner.load({ proposal: { title: 't', controls: [attackSlider], compute: one.compute }, artifact: { docs: { 'elements/a': { x: 0, y: 0, w: 1, h: 1 } } } });
  const results = [];
  try {
    for (let n = 0; n < (one.runs ?? 1); n += 1) {
      const result = await runner.run({ n });
      results.push(result.ok ? result.writes[0]?.patch.r : result.message);
    }
  } finally {
    runner.close();
  }
  const ok = one.check ? one.check(results, allowed) : JSON.stringify(results) === JSON.stringify(one.want);
  return { ok, results };
}
// </attacks>

for (const one of ATTACKS) {
  test(one.name, async () => {
    const { ok, results } = await runAttack({ createRunner, spawn: nodeSpawn, kit: boardKit, allowed: ALLOWED }, one);
    assert.ok(ok, JSON.stringify(results));
  });
}

test('import 在模块收下方案时就拒；转义写出来的关键字是语法错误', () => {
  assert.throws(() => proposal("function () { return import('x'); }"), /compute：算法里不能用 import/);
  assert.throws(() => proposal('function () { return []; // import\n }'), /算法里不能用 import/);
  assert.throws(() => proposal("function () { return \\u0069mport('x'); }"), /语法错误/);
  assert.throws(() => proposal("function () { return \\u{69}mport('x'); }"), /语法错误/);
  assert.doesNotThrow(() => proposal('function (inputs) { const importance = inputs.n; return []; }'));
});

test('同一个 Worker 不接第二次装入', async (t) => {
  const worker = nodeSpawn(workerSource());
  t.after(() => worker.terminate());
  const reply = new Promise((resolve) => (worker.onmessage = (event) => resolve(event.data)));
  const load = { type: 'load', compute: 'function () { return []; }', artifact: { docs: {} } };
  worker.postMessage(load);
  worker.postMessage(load);
  worker.postMessage({ type: 'run', id: 1, inputs: {} });
  assert.deepEqual(await reply, { type: 'result', id: 1, error: '一个 Worker 只装一次方案' });
});

const withStart = (compute, start) => checkProposal({ title: 't', controls: [slider, { id: 'on', kind: 'toggle', label: '开' }], compute, start });
function measured(t, compute, from, options = {}) {
  const { runner, spawned } = start(t, null, options);
  runner.load({ proposal: withStart(compute, from), artifact });
  return { runner, spawned };
}

test('start 和 compute 同一个 Worker：按快照答各控件停在哪，超范围夹进来，不认识的、类型不对的不要', async (t) => {
  const { runner, spawned } = measured(t, echo, `function (artifact, kit) { return { n: artifact.docs['elements/a'].w * 2, on: 'yes', junk: 1, moved: kit.moveBy(['a'], 1, 0).length }; }`);
  const got = await runner.measure();
  assert.deepEqual([got.ok, got.values], [true, { n: 100 }]);
  assert.equal(patchOf(await runner.run({ n: 7 })).x, 7);
  assert.equal(spawned(), 1);
});

test('start 坏了（抛错、超时、回答的不是对象、用了不许的写法）：报明原因，compute 照常能用', async (t) => {
  for (const [from, pattern] of [
    [`function () { throw new Error('量不出来'); }`, /量不出来/],
    [`function () { return 3; }`, /一个对象/],
    [`function () { while (true) {} }`, /超过 1000 毫秒/],
  ]) {
    const { runner } = measured(t, echo, from, { timeoutMs: 1000 });
    const got = await runner.measure();
    assert.equal(got.ok, false, from);
    assert.match(got.message, pattern);
    assert.equal(patchOf(await runner.run({ n: 2 })).x, 2, from);
  }
});

test('没经核对就装进来的 start 里有 import：沙箱自己也不装，compute 照常能用', async (t) => {
  const { runner } = start(t, null);
  runner.load({ proposal: { ...withStart(echo, 'function () { return {}; }'), start: "function () { import('x'); return { n: 1 }; }" }, artifact });
  const got = await runner.measure();
  assert.equal(got.ok, false);
  assert.match(got.message, /不能用 import/);
  assert.equal(patchOf(await runner.run({ n: 2 })).x, 2);
});

test('量取值和算改动各排各的：谁也不顶掉谁；换快照两个都顶掉', async (t) => {
  const { runner } = measured(t, echo, `function () { return { n: 3 }; }`);
  const [first, second, third] = [runner.run({ n: 1 }), runner.measure(), runner.run({ n: 2 })];
  assert.deepEqual([(await first).writes[0].patch.x, (await second).values, (await third).writes[0].patch.x], [1, { n: 3 }, 2]);
  const gone = [runner.run({ n: 1 }), runner.measure()];
  runner.load({ proposal: withStart(echo, `function () { return {}; }`), artifact });
  assert.deepEqual((await Promise.all(gone)).map((one) => one.reason), ['superseded', 'superseded']);
});
