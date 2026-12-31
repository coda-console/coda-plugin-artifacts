// 图片要用的三个库（plugin/package.json 的 dependencies）和它们的锁文件；诊断里「算图能不能用」（plugin/lib/image/、服务 imaging）。
// 用到真库的几条要先在 plugin/ 里装依赖，没装就红，第一句话写着该跑哪条命令。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { text } from 'node:stream/consumers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkImaging, imagingHandler } from '../plugin/lib/image/check.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
const CHILD = join(PLUGIN, 'lib/image/check-child.mjs');
// 插件的全部依赖：算图的三样，三维画图和递给页面的五样。多一样少一样都要在这里写明。
const DEPS = ['@fontsource-variable/noto-sans-sc', '@gltf-transform/core', '@gltf-transform/extensions', '@napi-rs/canvas', 'draco3dgltf', 'jpeg-js', 'meshoptimizer', 'three'];
const INSTALL = '先装依赖：cd plugin && npm ci --omit=dev --include=optional --ignore-scripts';
const readJson = async (path) => JSON.parse(await readFile(join(PLUGIN, path), 'utf8'));

/** 用到真库的用例开头调它。 */
const needDeps = () => {
  for (const name of DEPS) assert.ok(existsSync(join(PLUGIN, 'node_modules', name, 'package.json')), `${INSTALL}（没装上 ${name}）`);
};

const realSpawn = () => mockCoda({ state: '/state' }).host;
const HANG = 'setInterval(() => {}, 1000);'; // 起来以后什么也不说、也不退
/** 不考时限的用例用它：机器挤的时候，起一个进程、载入库就能过产品那 12 秒。 */
const check = (host, options = {}) => checkImaging(host, { timeoutMs: 120_000, ...options });

/** 把子进程脚本拷到一个空目录里跑：那里找得到什么库，由 `modules`（名字 → 从哪拷）决定。 */
async function childBeside(t, modules = {}) {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'check-child.mjs');
  await copyFile(CHILD, script);
  for (const [name, from] of Object.entries(modules)) {
    await mkdir(join(dir, 'node_modules', name), { recursive: true });
    await cp(from, join(dir, 'node_modules', name), { recursive: true });
  }
  return script;
}

test('锁文件和 package.json 对得上：版本写死，都来自 npm 官方源、带校验，各平台的原生组件都在', async () => {
  const [manifest, lock] = await Promise.all([readJson('package.json'), readJson('package-lock.json')]);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), DEPS);
  for (const version of Object.values(manifest.dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
  for (const [name, version] of Object.entries(manifest.dependencies)) assert.equal(lock.packages[`node_modules/${name}`]?.version, version, name);
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    assert.ok(entry.resolved?.startsWith('https://registry.npmjs.org/'), `${path} 的 resolved：${entry.resolved}`);
    assert.match(entry.integrity ?? '', /^sha512-/, path);
  }
  for (const platform of ['darwin-arm64', 'darwin-x64', 'linux-x64-gnu', 'linux-arm64-gnu', 'win32-x64-msvc']) {
    assert.equal(lock.packages[`node_modules/@napi-rs/canvas-${platform}`]?.optional, true, platform);
  }
});

test('发 npm 的包：里面带着照锁文件生成的 npm-shrinkwrap.json，打完从目录里删掉', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  // 只拷清单和锁文件真打一次包：带不带由 package.json 的 files、prepack 决定。
  for (const name of ['package.json', 'package-lock.json']) await copyFile(join(PLUGIN, name), join(dir, name));
  const child = spawn('npm', ['pack', '--json', '--ignore-scripts=false', '--cache', join(dir, '.cache'), '--pack-destination', dir], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  const [said, errors, code] = await Promise.all([text(child.stdout), text(child.stderr), new Promise((resolve, reject) => child.once('error', reject).once('close', resolve))]);
  assert.equal(code, 0, errors);
  const answer = JSON.parse(said.slice(said.search(/^[[{]/m)));
  const [packed] = Array.isArray(answer) ? answer : Object.values(answer);
  const names = packed.files.map((file) => file.path);
  assert.ok(names.includes('npm-shrinkwrap.json'), `包里只有 ${names.join('、')}`);
  // 留在目录里的话，之后的 npm ci、npm install 会认它、不认锁文件。
  assert.equal(existsSync(join(dir, 'npm-shrinkwrap.json')), false);
});

test('算图能用：起一个进程，画中文字、存成 JPG 再读回来都对得上', async () => {
  needDeps();
  const got = await check(realSpawn());
  assert.equal(got.ok, true, got.detail);
  assert.match(got.detail, /^能用（.+毫秒）$/);
});

test('算图不能用时说得出为什么：库没装上', async (t) => {
  const got = await check(realSpawn(), { script: await childBeside(t) });
  assert.deepEqual(got, { ok: false, detail: '不能用：库没装上（@napi-rs/canvas）' });
});

test('算图不能用时说得出为什么：原生组件没装上，和不支持这种系统分开说', async (t) => {
  needDeps();
  const script = await childBeside(t, { '@napi-rs/canvas': join(PLUGIN, 'node_modules/@napi-rs/canvas') });
  assert.deepEqual(await check(realSpawn(), { script }), { ok: false, detail: `不能用：这台机器（${process.platform}-${process.arch}）的原生组件没装上或载不进来` });
  // 让子进程以为自己在一个没有原生组件的系统上。
  const elsewhere = `data:text/javascript,Object.defineProperty(process, 'platform', { value: 'sunos' });`;
  const { spawn: start } = realSpawn();
  const moved = { spawn: (command, args) => start(command, ['--import', elsewhere, ...args]) };
  assert.deepEqual(await check(moved, { script }), { ok: false, detail: `不能用：不支持这种系统或芯片（sunos-${process.arch}）` });
});

test('算图不能用时说得出为什么：字体没装上，登记不上的不拿系统字顶替', async (t) => {
  needDeps();
  const natives = (await readdir(join(PLUGIN, 'node_modules/@napi-rs'))).map((name) => `@napi-rs/${name}`); // 画布库和它的原生组件
  const modules = Object.fromEntries([...natives, 'jpeg-js'].map((name) => [name, join(PLUGIN, 'node_modules', name)]));
  const script = await childBeside(t, modules);
  assert.deepEqual(await check(realSpawn(), { script }), { ok: false, detail: '不能用：库没装上（@fontsource-variable/noto-sans-sc）' });
  // 字体包在，里面的字体文件是坏的。
  const font = join(script, '../node_modules/@fontsource-variable/noto-sans-sc');
  await cp(join(PLUGIN, 'node_modules/@fontsource-variable/noto-sans-sc'), font, { recursive: true });
  await rm(join(font, 'files'), { recursive: true });
  const got = await check(realSpawn(), { script });
  assert.deepEqual(got, { ok: false, detail: '不能用：中文字体装了但登记不上' });
});

test('算图不能用时说得出为什么：起不了进程、进程没给结果就退了、给了结果又没正常退出、卡住了', async (t) => {
  const refuse = { spawn: async () => { throw Object.assign(new Error('/不该写进报告的路径'), { code: 'spawn_failed' }); } };
  assert.deepEqual(await check(refuse), { ok: false, detail: '不能用：起不了进程（spawn_failed）' });
  // 没有起进程这个口子，当场就抛错：照样有一句话，不让请求失败。
  const missing = await imagingHandler({})(new Request('http://service/check'), { signal: new AbortController().signal });
  assert.equal(missing.status, 200);
  assert.deepEqual(await missing.json(), { ok: false, detail: '不能用：起不了进程（TypeError）' });
  const script = await childBeside(t);
  const run = async (body) => {
    await writeFile(script, body);
    return check(realSpawn(), { script });
  };
  assert.deepEqual(await run('process.stderr.write("x".repeat(1 << 20)); process.exitCode = 7;'), { ok: false, detail: '不能用：进程没给结果就退了（退出码 7）' });
  assert.deepEqual(await run('process.kill(process.pid, "SIGKILL");'), { ok: false, detail: '不能用：进程没给结果就退了（信号 SIGKILL）' });
  const saysOk = `import { writeSync } from 'node:fs'; writeSync(1, '{"ok":true}\\n');`;
  assert.deepEqual(await run(`${saysOk} process.kill(process.pid, 'SIGTERM');`), { ok: false, detail: '不能用：进程说能用，却没有正常退出（信号 SIGTERM）' });
  assert.deepEqual(await run(`${saysOk} process.exitCode = 7;`), { ok: false, detail: '不能用：进程说能用，却没有正常退出（退出码 7）' });
  assert.equal((await run(saysOk)).ok, true); // 同一段话，正常退出就算能用
  const stuck = await realSpawn().spawn(process.execPath, ['-e', HANG]);
  assert.deepEqual(await checkImaging({ spawn: async () => stuck }, { timeoutMs: 300 }), { ok: false, detail: '不能用：进程 0.3 秒没有回答，已停掉' });
  assert.equal((await stuck.exited).signal, 'SIGKILL');
  const interrupted = { spawn: async (...args) => ({ ...(await realSpawn().spawn(...args)), exited: Promise.reject(new Error('插件宿主停了')) }) };
  assert.deepEqual(await check(interrupted, { script: await childBeside(t) }), { ok: false, detail: '不能用：进程半路被收掉了' });
});

test('平台一直没说进程起来没有：到时限照样回答，再问重新起；晚到的进程一到就收掉', { timeout: 60_000 }, async (t) => {
  const arrivals = []; // 每次起进程都先不给回音，后面由测试来给
  const handler = imagingHandler({ spawn: () => new Promise((resolve) => arrivals.push(resolve)) }, { timeoutMs: 50 });
  const ask = async () => (await handler(new Request('http://service/check'), { signal: new AbortController().signal })).json();
  const slow = { ok: false, detail: '不能用：等了 0.05 秒，进程还没起来' };
  assert.deepEqual(await ask(), slow);
  assert.deepEqual(await ask(), slow);
  assert.equal(arrivals.length, 2, '上一次到时限就结束了，再问重新起');
  const child = await realSpawn().spawn(process.execPath, ['-e', HANG]);
  t.after(() => child.kill('SIGKILL'));
  arrivals[0](child);
  assert.equal((await child.exited).signal, 'SIGKILL');
});

/** 新开一个进程：先挂上记录「载入过什么」的钩子，再载入模块、装配、平常用一下。回答载入过的那三个库和起过的进程。 */
const ORDINARY_USE = `
import { registerHooks } from 'node:module';
const [main, mockUrl] = process.argv.slice(1);
const asked = [];
registerHooks({ resolve(specifier, context, next) {
  if (/@napi-rs|jpeg-js|@fontsource/.test(specifier)) asked.push(specifier);
  return next(specifier, context);
} });
const { activate, deactivate } = await import(main);
const { mockCoda, tempDir, workspaceOf } = await import(mockUrl);
const { copyFile, rm } = await import('node:fs/promises');
const [state, workspace] = [await tempDir(), await tempDir()];
await copyFile(new URL('./fixtures/sample.board.json', main), workspace + '/a.board.json');
const mock = mockCoda({ state, threads: { s: workspaceOf(workspace) } });
await activate(mock.coda, { livePort: 0 });
const opened = await mock.services.get('files')(new Request('http://service/open', { method: 'POST', body: JSON.stringify({ session: 's', path: 'a.board.json' }) }), { signal: new AbortController().signal });
const status = opened.status;
await deactivate();
process.stdout.write(JSON.stringify({ status, asked, spawned: mock.spawned.length }));
await Promise.all([state, workspace].map((dir) => rm(dir, { recursive: true, force: true })));
process.exit(0);
`;

test('没人问「算图能不能用」：装配、打开文件都不起进程，也不载入那三个库', async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', ORDINARY_USE, pathToFileURL(join(PLUGIN, 'main.mjs')).href, new URL('./support/mock-coda.mjs', import.meta.url).href], { stdio: ['ignore', 'pipe', 'pipe'] });
  const [said, errors, code] = await Promise.all([text(child.stdout), text(child.stderr), new Promise((resolve) => child.once('close', resolve))]);
  assert.equal(code, 0, errors);
  assert.deepEqual(JSON.parse(said), { status: 200, asked: [], spawned: 0 });
});

test('问的时候才起进程；连着问几次只起一个', async (t) => {
  const state = await tempDir();
  const mock = mockCoda({ state });
  t.after(() => rm(state, { recursive: true, force: true }));
  const handler = imagingHandler(mock.host);
  const ask = (path) => handler(new Request(`http://service${path}`), { signal: new AbortController().signal });
  assert.equal((await ask('/nothing')).status, 404);
  assert.deepEqual(mock.spawned, []);
  const answers = await Promise.all([ask('/check'), ask('/check')]);
  assert.equal(mock.spawned.length, 1);
  assert.deepEqual(mock.spawned[0].args, [CHILD]);
  const [a, b] = await Promise.all(answers.map((one) => one.json()));
  assert.deepEqual(a, b);
  await ask('/check');
  assert.equal(mock.spawned.length, 2, '上一次答完了，再问再起');
});
