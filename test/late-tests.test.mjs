// 单测带着 --test-force-exit 跑（有几份的句柄没收，不带退不出来）：已经登记的几条一跑完，进程就退，退出码还是 0。
// 登记了几条以后又在最外层 await，后面那几条在机器忙的时候根本没跑，单测照样全绿。这里认出这种写法（support/late-tests-scan.cjs）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCAN = fileURLToPath(new URL('./support/late-tests-scan.cjs', import.meta.url));
const scan = (sources) => JSON.parse(execFileSync(process.execPath, ['--expose-internals', SCAN], { input: JSON.stringify(sources), encoding: 'utf8', maxBuffer: 1 << 26 }));

test('单测里没有「登记了几条又在最外层 await」的写法', () => {
  const files = readdirSync(`${ROOT}test`, { recursive: true }).filter((name) => name.endsWith('.mjs')).map((name) => `test/${name.replaceAll('\\', '/')}`);
  assert.ok(files.includes('test/late-tests.test.mjs'), '没读到单测');
  const found = scan(Object.fromEntries(files.map((file) => [file, readFileSync(ROOT + file, 'utf8')])));
  assert.deepEqual(found.map(({ file, line, registered }) => `${file} 第 ${line} 行的 await 排在第 ${registered} 行的登记后面`), [],
    '把 await 挪到头一条登记（test、describe、before 这类）之前；要等前一条跑完才有的东西放进测试里面；'
    + '循环里一边 await 一边登记的，先把要等的都等完，再登记。');
});

const HEAD = "import test, { after, before, describe, it as one } from 'node:test';\n";
const NOOP = '() => {}';

test('该红的每一种写法都认得出，指到 await 那一行', () => {
  const red = {
    两条之间: [`test('a', ${NOOP});\nawait wait();\ntest('b', ${NOOP});`, 3],
    一组之后: [`describe('a', ${NOOP});\nconst x = await wait();`, 3],
    跳过的也算登记: [`test.skip('a', ${NOOP});\nawait wait();`, 3],
    换了名字: [`one('a', ${NOOP});\nawait wait();`, 3],
    钩子之后: [`before(${NOOP});\nawait wait();`, 3],
    等的就是那一条: [`await test('a', ${NOOP});`, 2],
    循环里先等再登记: [`for (const x of list) {\n  await wait(x);\n  test(x, ${NOOP});\n}`, 3],
    for_await: [`for await (const x of list) test(x, ${NOOP});`, 2],
    本地包一层的: [`const add = (name) => test(name, ${NOOP});\nadd('a');\nawait wait();`, 4],
    并发回调里先等再登记: [`list.forEach(async (x) => {\n  await wait(x);\n  test(x, ${NOOP});\n});`, 3],
    有名字的函数里: [`async function all() {\n  test('a', ${NOOP});\n  await wait();\n}`, 4],
    载一份单测就是登记: ["for (const x of list) {\n  await import(`./${x}.test.mjs`);\n}", 3],
    静态导入单测之后: ["import './other.test.mjs';\nawait wait();", 3],
  };
  for (const [what, [body, line]] of Object.entries(red)) {
    const found = scan({ 'test/x.test.mjs': HEAD + body });
    assert.deepEqual(found.map((it) => [it.file, it.line]), [['test/x.test.mjs', line]], what);
  }
  // 登记写在辅助模块里的：调它的那一份、它自己的循环，都认。
  const found = scan({
    'test/support/h.mjs': `import test from 'node:test';\nexport function add(name) {\n  test(name, ${NOOP});\n}\nexport async function all(list) {\n  for (const x of list) {\n    await wait(x);\n    add(x);\n  }\n}`,
    'test/x.test.mjs': "import { add } from './support/h.mjs';\nadd('a');\nawait wait();",
  });
  assert.deepEqual(found.map((it) => [it.file, it.line]), [['test/support/h.mjs', 7], ['test/x.test.mjs', 3]]);
});

test('不算的写法不红', () => {
  const green = {
    先等齐再登记: `const x = await wait();\ntest(x, ${NOOP});`,
    循环里的回调自己等: `for (const x of list) test(x, async () => {\n  await wait(x);\n});\nfor (const x of list) {\n  test(x, async (t) => { await t.test('b', async () => { await wait(); }); });\n}`,
    一个循环等齐另一个登记: `const all = [];\nfor (const x of list) all.push(await wait(x));\nfor (const x of all) test(x, ${NOOP});`,
    一组里面等: `describe('a', async () => {\n  one('b', ${NOOP});\n  await wait();\n  one('c', ${NOOP});\n});`,
    头一条的参数里等: "test('a', { skip: await wait() }, () => {});",
    交给子进程的源码: `test('a', ${NOOP});\nconst child = \`\nawait wait();\n\`;`,
    同名的本地变量: `function f(after) {\n  after();\n}\nf(x);\nawait wait();`,
    函数里给这一条挂的钩子: `async function open() {\n  after(${NOOP});\n  await wait();\n}\ntest('a', async () => { await open(); });`,
    同步载入几份单测: "for (const x of list) {\n  load(`./${x}.test.mjs`);\n  test(x, () => {});\n}",
  };
  for (const [what, body] of Object.entries(green)) assert.deepEqual(scan({ 'test/x.test.mjs': HEAD + body }), [], what);
  // 辅助模块一载就挂的钩子不算登记了测试：钩子自己跑不完，进程不会因为它退。
  assert.deepEqual(scan({
    'test/support/h.mjs': `import { after } from 'node:test';\nafter(${NOOP});`,
    'test/x.test.mjs': `import './support/h.mjs';\nawait wait();`,
  }), []);
});
