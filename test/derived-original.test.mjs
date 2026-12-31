// 能不能改，问文档用着的那张原图，不问磁盘上是哪份字节（plugin/lib/derived.mjs，docs/module-api.md 第 22 节）。假的成品格式。
import assert from 'node:assert/strict';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileDir, sha256 } from '../plugin/lib/files.mjs';
import { layer, pictures } from './support/derived-env.mjs';
import { paint, photo } from './support/derived-format.mjs';
import { failAppend } from './support/faults.mjs';

const VIEW = { message: '这一张只能看', saveAs: false };
const CANNOT = { code: 'read_only', message: VIEW.message };
const SHOWN = { code: 'read_only', ...VIEW };

/** 名字里带「只看」的那张只能看。`stricter`：后来才认成只能看的那几张（换了一版插件）。 */
async function begin(t, { first = photo('原图'), stricter = new Set(), ...options } = {}) {
  const flags = (bytes) => (bytes.toString().startsWith('PIC\n只看') || stricter.has(sha256(bytes)) ? { viewOnly: VIEW } : {});
  const env = await pictures({ first, flags, untouched: true, ...options });
  t.after(async () => {
    env.desk.go();
    await env.buffer?.close().catch(() => {});
    env.unregister();
  });
  env.start();
  await env.open();
  return env;
}
const flush = (env) => env.buffer.flush(env.id);
const restore = (env, version, actor = 'person') => env.buffer.restore(env.id, { version, actor });
const shot = async (env) => {
  const { problem, saved } = await env.buffer.snapshot(env.id);
  return { problem, saved };
};
const owed = (env) => readdir(join(env.state, 'owed')).catch(() => []);
const paths = async (env) => Object.keys(await env.documents()).sort();
/** 关掉再起：`cold` 为真时先只补写、没人打开。 */
async function restart(env, cold = false) {
  await env.buffer.close().catch(() => {});
  env.start();
  if (cold) await env.buffer.settleOwed();
  await env.open();
}

test('从只能看的那一版换成能改的、再恢复回去：收，磁盘上就是那份字节，只能看；再加一层不收；恢复回能改的也收、写得进去', async (t) => {
  const first = photo('只看 动图'), second = photo('能改的');
  const env = await begin(t, { first });
  assert.deepEqual(await shot(env), { problem: SHOWN, saved: true });
  await env.put(second);
  assert.deepEqual([(await env.check()).problem, (await env.history()).head], [null, 2]);

  assert.equal((await restore(env, 1)).version, 3);
  assert.deepEqual((await shot(env)).problem, SHOWN, '记上了，页面这就知道只能看了');
  await flush(env);
  assert.deepEqual([await env.disk(), await shot(env)], [first, { problem: SHOWN, saved: true }]);
  assert.deepEqual(await owed(env), []);
  await assert.rejects(env.write([layer('a', 'red')]), CANNOT);
  await assert.rejects(env.write([layer('a', 'red')], { actor: 'agent', checkDisk: true }), CANNOT);
  await assert.rejects(env.write([{ op: 'delete', path: 'layers/base' }]), CANNOT);
  assert.equal((await env.history()).head, 3);

  // 重开、重启都一样。
  for (const cold of [false, true]) {
    await restart(env, cold);
    assert.deepEqual([await env.disk(), await shot(env)], [first, { problem: SHOWN, saved: true }]);
    await assert.rejects(env.write([layer('a', 'red')]), CANNOT);
  }

  const back = await restore(env, 2, 'agent');
  assert.deepEqual([back.version, back.landed], [4, true]);
  await flush(env);
  assert.deepEqual([await env.disk(), await shot(env)], [second, { problem: null, saved: true }]);
  assert.equal((await env.write([layer('a', 'red')], { actor: 'agent', checkDisk: true })).landed, true);
  assert.deepEqual(await env.disk(), paint(await env.at(5)));
  assert.equal(env.desk.calls.length, 1, '没动过的原图放回去，不用画');
  await restart(env);
  assert.deepEqual([await shot(env), await paths(env)], [{ problem: null, saved: true }, ['canvas', 'layers/a', 'layers/base']]);
});

test('磁盘上是我们自己存的成品、原图后来认成只能看：看得见那几层，不收新的改动；恢复到没动过的那一版就把原图放回去', async (t) => {
  const first = photo('原图'), stricter = new Set();
  const env = await begin(t, { first, stricter });
  await env.write([layer('a', 'red')]);
  await flush(env);
  const product = await env.disk();
  stricter.add(sha256(first));
  for (const cold of [false, true]) {
    await restart(env, cold);
    assert.deepEqual([await shot(env), await paths(env)], [{ problem: SHOWN, saved: true }, ['canvas', 'layers/a', 'layers/base']]);
    await assert.rejects(env.write([layer('b', 'blue')]), CANNOT);
  }
  assert.deepEqual(await env.disk(), product);
  await restore(env, 1);
  await flush(env);
  assert.deepEqual([await env.disk(), await shot(env), env.desk.calls.length], [first, { problem: SHOWN, saved: true }, 1]);
  // 外面又换上那一版成品：认得出是照哪一版写的，照那一版的原图问。
  await env.put(product);
  await env.check();
  assert.deepEqual([(await shot(env)).problem, await paths(env)], [SHOWN, ['canvas', 'layers/a', 'layers/base']]);
  await assert.rejects(env.write([layer('b', 'blue')]), CANNOT);
});

test('以前收下、站在只能看的原图上又动过的：看得见，说没写进文件，不写也不丢；恢复到没动过的那一版就好了', async (t) => {
  const first = photo('原图'), stricter = new Set();
  const env = await begin(t, { first, stricter });
  await env.write([layer('a', 'red')]);
  env.desk.fail(1);
  await assert.rejects(env.buffer.close());
  const calls = env.desk.calls.length, log = await readFile(env.log);
  stricter.add(sha256(first));
  await restart(env, true);
  await flush(env);
  assert.deepEqual([await shot(env), await paths(env)], [{ problem: SHOWN, saved: false }, ['canvas', 'layers/a', 'layers/base']]);
  assert.deepEqual([env.desk.calls.length, await env.disk(), await readFile(env.log), await owed(env)], [calls, first, log, [env.id]]);
  await assert.rejects(env.write([layer('b', 'blue')]), CANNOT);
  await assert.rejects(env.write([layer('a', 'blue')]), CANNOT);
  assert.equal((await restore(env, 1)).version, 3);
  await flush(env);
  assert.deepEqual([await shot(env), await env.disk(), await owed(env), env.desk.calls.length], [{ problem: SHOWN, saved: true }, first, [], calls]);
  // 回到动过的那一版：那是站在只能看的原图上动过的，不收。
  await assert.rejects(restore(env, 2), CANNOT);
  assert.equal((await env.history()).head, 3);
});

test('当前能改，恢复到只能看的原图上动过的那一版：不收，什么都不动', async (t) => {
  const first = photo('原图'), second = photo('另一张'), stricter = new Set();
  const env = await begin(t, { first, stricter });
  await env.write([layer('a', 'red')]);
  await flush(env);
  await env.put(second);
  await env.check();
  stricter.add(sha256(first));
  await restart(env);
  const log = await readFile(env.log);
  await assert.rejects(restore(env, 2), CANNOT);
  assert.deepEqual([await readFile(env.log), await env.disk(), await shot(env)], [log, second, { problem: null, saved: true }]);
  assert.equal((await restore(env, 1)).version, 4);
  await flush(env);
  assert.deepEqual([await env.disk(), (await shot(env)).problem], [first, SHOWN]);
});

test('记不上的时候，能不能改没有跟着换', async (t) => {
  const first = photo('只看'), second = photo('能改的');
  const env = await begin(t, { first });
  await env.put(second);
  await env.check();
  let mend = failAppend(env.log, 'batch');
  t.after(() => mend());
  await assert.rejects(restore(env, 1), { code: 'log_failed' });
  assert.equal((await shot(env)).problem, null);
  mend();
  await env.write([layer('a', 'red')]);
  await restore(env, 1);
  await flush(env);
  mend = failAppend(env.log, 'batch');
  await assert.rejects(restore(env, 2), { code: 'log_failed' });
  assert.deepEqual((await shot(env)).problem, SHOWN);
  await flush(env);
  assert.deepEqual(await env.disk(), first);
  mend();
  await assert.rejects(env.write([layer('b', 'blue')]), CANNOT);
  await restore(env, 2);
  assert.equal((await shot(env)).problem, null);
});

test('要恢复到的那张原图不在了：说缺原料，什么都不动', async (t) => {
  const first = photo('原图'), second = photo('另一张');
  const env = await begin(t, { first });
  await env.write([layer('a', 'red')]);
  await flush(env);
  await env.put(second);
  await env.check();
  await rm(join(fileDir(env.state, env.id), 'matter', sha256(first)));
  const log = await readFile(env.log);
  await assert.rejects(restore(env, 1), { code: 'missing_pieces' });
  assert.deepEqual([await readFile(env.log), await env.disk(), (await shot(env)).problem], [log, second, null]);
});

test('能改的图恢复到没动过的那一版、或改了又撤干净：放回原样那份字节，不叫出图', async (t) => {
  const first = photo('原图');
  const env = await begin(t, { first });
  await env.write([layer('a', 'red')]);
  await flush(env);
  assert.equal(env.desk.calls.length, 1);
  await restore(env, 1);
  await flush(env);
  assert.deepEqual([await env.disk(), env.desk.calls.length], [first, 1]);
  await env.write([layer('b', 'blue')]);
  await flush(env);
  await env.write([{ op: 'delete', path: 'layers/b' }]);
  await flush(env);
  assert.deepEqual([await env.disk(), env.desk.calls.length, await shot(env)], [first, 2, { problem: null, saved: true }]);
  await restart(env, true);
  assert.deepEqual([await env.disk(), await shot(env), (await env.history()).head], [first, { problem: null, saved: true }, 5]);
});
