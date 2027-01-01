// 找「登记了几条以后又在外层 await」的写法（test/late-tests.test.mjs 用）。语法树用 Node 自带的 acorn，
// 所以要单起一个带 --expose-internals 的进程。标准输入 {路径: 源码}，标准输出 [{file, line, registered}]。
'use strict';
const { posix } = require('node:path');
const { readFileSync } = require('node:fs');
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');

const TESTS = new Set(['test', 'it', 'describe', 'suite', 'only', 'skip', 'todo', 'expectFailure']);
const HOOKS = new Set(['before', 'after', 'beforeEach', 'afterEach']);
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const isFunction = (node) => FUNCTIONS.has(node.type);
/** 直接的子节点，照源码里的先后。不用 Object.values().flat()：整个 test/ 走下来，它要多花好几秒。 */
function children(node) {
  const all = [];
  const add = (one) => { if (typeof one?.type === 'string') all.push(one); };
  for (const key in node) {
    const value = node[key];
    if (Array.isArray(value)) value.forEach(add);
    else if (value !== null && typeof value === 'object') add(value);
  }
  return all;
}

/** 一个作用域自己声明的名字 → 声明它的那一处（函数的话给函数）。 */
function declared(node) {
  const names = new Map();
  const bind = (pattern, value) => {
    if (!pattern) return;
    if (pattern.type === 'Identifier') names.set(pattern.name, value);
    else for (const one of children(pattern)) bind(one.type === 'Property' ? one.value : one, null);
  };
  const visit = (one) => {
    if (one.type === 'FunctionDeclaration' || one.type === 'ClassDeclaration') return bind(one.id, one);
    if (isFunction(one)) return;
    if (one.type === 'VariableDeclarator') bind(one.id, one.init);
    if (one.type === 'CatchClause') bind(one.param, null);
    for (const next of children(one)) visit(next);
  };
  if (isFunction(node)) {
    for (const param of node.params) bind(param, null);
    visit(node.body);
  } else for (const one of node.body) visit(one);
  return names;
}

const sources = JSON.parse(readFileSync(0, 'utf8'));
const modules = new Map();

/** 一份文件：哪些行该红，导入它时登记不登记测试，导出的哪些函数一调就登记测试。 */
function read(file) {
  if (modules.has(file)) return modules.get(file);
  const result = { found: [], registersOnImport: /\.test\.mjs$/.test(file), exports: new Set() };
  modules.set(file, result);
  const source = sources[file];
  if (source === undefined || !/\.(mjs|js)$/.test(file)) return result;
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true }); }
  catch (error) { throw new Error(`${file} 解析不了：${error.message}`); }

  const imported = new Map(); // 名字 → 'test' | 'hook'
  const onImport = []; // 一导入就登记了测试的那几句
  for (const node of tree.body) {
    const from = node.source?.value;
    if (typeof from !== 'string') continue;
    const other = from.startsWith('.') ? read(posix.join(posix.dirname(file), from)) : null;
    if (other?.registersOnImport) onImport.push({ start: 0, end: 0, line: node.loc.start.line, test: true });
    for (const specifier of node.specifiers ?? []) {
      const name = specifier.imported?.name ?? (specifier.type === 'ImportDefaultSpecifier' ? 'default' : '*');
      if (from === 'node:test') {
        if (TESTS.has(name) || name === 'default' || name === '*') imported.set(specifier.local.name, 'test');
        else if (HOOKS.has(name)) imported.set(specifier.local.name, 'hook');
      } else if (other?.exports.has(name)) imported.set(specifier.local.name, 'test');
    }
  }

  const scopes = [declared(tree)];
  const summaries = new Map(); // 函数 → 调它会不会登记测试

  /** 一个被调的东西是什么：登记测试、登记钩子，还是别的。 */
  function kind(node) {
    if (node.type === 'MemberExpression') {
      if (kind(node.object) !== 'test' || node.computed) return null;
      return HOOKS.has(node.property.name) ? 'hook' : TESTS.has(node.property.name) ? 'test' : null;
    }
    if (node.type === 'ConditionalExpression') return kind(node.consequent) ?? kind(node.alternate);
    if (node.type === 'LogicalExpression') return kind(node.left) ?? kind(node.right);
    if (node.type !== 'Identifier') return null;
    const scope = scopes.findLast((one) => one.has(node.name));
    if (!scope) return imported.get(node.name) ?? null;
    const value = scope.get(node.name);
    if (!value) return null;
    if (isFunction(value)) return registers(value) ? 'test' : null;
    return ['Identifier', 'MemberExpression', 'ConditionalExpression', 'LogicalExpression'].includes(value.type) && value.name !== node.name ? kind(value) : null;
  }

  function registers(fn) {
    if (!summaries.has(fn)) {
      summaries.set(fn, false); // 自己调自己的先当不登记
      summaries.set(fn, unit(fn, false).registrations.some((one) => one.test));
    }
    return summaries.get(fn);
  }

  /** import('….test.mjs')、require('….test.mjs')：载一份单测就是登记。 */
  function loadsTests(node) {
    const target = node.type === 'ImportExpression' ? node.source
      : node.type === 'CallExpression' && node.callee.name === 'require' ? node.arguments[0] : null;
    const text = target?.type === 'TemplateLiteral' ? target.quasis.at(-1).value.cooked : target?.value;
    return typeof text === 'string' && text.endsWith('.test.mjs');
  }

  /**
   * 一层（整份文件，或一个函数）自己的登记、await、循环。别的函数里的 await 不算这一层的；当场递给别人调的回调
   * 和立即调用的函数，它们里面的登记算这一层的。递给 test、describe、钩子的回调不看：那是测试自己的内容。
   */
  function unit(node, top) {
    const here = { registrations: [], awaits: [], loops: [], callbacks: [] };
    const visit = (one, inline) => {
      if (isFunction(one)) {
        if (!inline) return;
        const inner = unit(one, false);
        here.registrations.push(...inner.registrations);
        here.callbacks.push(inner, ...inner.callbacks);
        return;
      }
      if (one.type === 'AwaitExpression' || (one.type === 'ForOfStatement' && one.await) || (one.type === 'VariableDeclaration' && one.kind === 'await using')) here.awaits.push(one);
      if (LOOPS.has(one.type)) here.loops.push(one);
      if (loadsTests(one)) here.registrations.push({ start: one.start, end: one.end, line: one.loc.start.line, test: true });
      if (one.type !== 'CallExpression') {
        for (const next of children(one)) visit(next, false);
        return;
      }
      const what = kind(one.callee);
      visit(one.callee, true);
      for (const argument of one.arguments) visit(argument, !what);
      // 钩子只在最外层算：函数里挂的钩子多半是给正在跑的那一条用的。
      if (what === 'test' || (what === 'hook' && top)) here.registrations.push({ start: one.start, end: one.end, line: one.loc.start.line, test: what === 'test' });
    };
    if (isFunction(node)) {
      scopes.push(declared(node));
      visit(node.body, false);
      scopes.pop();
    } else for (const one of node.body) visit(one, false);
    return here;
  }

  const inside = (outer, one) => one.start >= outer.start && one.end <= outer.end && one.end > one.start;
  function check({ registrations, awaits, loops }, late) {
    for (const wait of awaits) {
      const loop = loops.find((one) => inside(one, wait) && registrations.some((it) => inside(one, it)));
      // 排在一条登记后面、等的就是那条登记、或者和登记同在一个循环里。
      const earlier = registrations.find((it) => it.end <= wait.start || (wait.type === 'AwaitExpression' && inside(wait, it)))
        ?? (loop && registrations.find((it) => inside(loop, it)))
        // 并发跑的回调里，先 await 再登记：别的那几份早登记完、跑完了。
        ?? (late && registrations.find((it) => it.start >= wait.end));
      if (earlier) result.found.push({ file, line: wait.loc.start.line, registered: earlier.line });
    }
  }

  const top = unit(tree, true);
  check({ ...top, registrations: [...onImport, ...top.registrations] }, false);
  for (const callback of top.callbacks) check(callback, true);
  // 有名字的函数（辅助模块里登记测试的那种）各自也是一层。
  const walk = (node, passed) => {
    if (isFunction(node)) {
      scopes.push(declared(node));
      if (!passed) {
        scopes.pop();
        const own = unit(node, false);
        check(own, false);
        for (const callback of own.callbacks) check(callback, true);
        scopes.push(declared(node));
      }
      walk(node.body, false);
      scopes.pop();
      return;
    }
    const call = node.type === 'CallExpression';
    for (const next of children(node)) walk(next, call && (next === node.callee || node.arguments.includes(next)));
  };
  walk(tree, false);

  result.registersOnImport ||= top.registrations.some((one) => one.test);
  for (const node of tree.body) {
    if (node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportDefaultDeclaration') continue;
    const declaration = node.declaration;
    if (!declaration) continue;
    const list = declaration.type === 'VariableDeclaration' ? declaration.declarations.map((one) => [one.id.name, one.init]) : [[declaration.id?.name, declaration]];
    for (const [name, value] of list) {
      if (value && isFunction(value) && registers(value)) result.exports.add(node.type === 'ExportDefaultDeclaration' ? 'default' : name);
    }
  }
  return result;
}

const found = Object.keys(sources).sort().flatMap((file) => read(file).found);
const seen = new Set();
process.stdout.write(JSON.stringify(found.filter((one) => !seen.has(`${one.file}:${one.line}`) && seen.add(`${one.file}:${one.line}`))));
