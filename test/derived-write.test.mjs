// 成品的格式怎么写回（plugin/lib/derived.mjs）：起头、出图、收尾，算不出来再试，欠着的起来自己补，助手等写进文件。
import assert from 'node:assert/strict';
import fsp, { appendFile, mkdir, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, relative } from 'node:path';
import test from 'node:test';
import { createComments } from '../plugin/lib/comments.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { fileDir, sha256, tempPathOf } from '../plugin/lib/files.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { WRITING } from '../plugin/lib/history.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { KEEP_MS, matterFor } from '../plugin/lib/matter.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { OPTIONS, PATH, layer, pictures } from './support/derived-env.mjs';
import { createDesk, derivedFormat, paint, photo, pixelsOf } from './support/derived-format.mjs';
import { failAppend, failRename, failSync, journal } from './support/faults.mjs';
import { mockCoda, sleep, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

async function begin(t, options, given) {
  const env = await pictures(given);
  t.after(async () => {
    env.desk.fail(0);
    env.desk.go();
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  env.start(options);
  await env.open();
  return env;
}
const flush = (env) => env.buffer.flush(env.id);
const lines = async (env, type) => (await readFile(env.log, 'utf8')).split('\n').flatMap((line) => (line.startsWith('{') ? [JSON.parse(line)] : [])).filter((line) => line.type === type);
const owed = async (env) => (await readdir(join(env.state, 'owed')).catch(() => [])).length > 0;
const isPaintingOf = async (env, v) => assert.deepEqual((await env.disk()).toString(), paint(await env.at(v)).toString());
const rendering = (env, n) => waitFor(() => env.desk.held.length === n, '出图起头');
// 进程没了：之后一个字都写不进；`meanwhile` 是没人开着时外面做的事。再起一个，先不打开。
async function die(env, meanwhile, options) {
  const { state, restore } = journal(env.log, env.file);
  state.dead = true;
  env.desk.go();
  await env.buffer.close().catch(() => {});
  restore();
  await meanwhile?.();
  env.start(options);
}

test('写进文件：先记「打算写」带像素哈希，再改名，再记写回标记；欠账标记先有后无；重开还是那些图层', async (t) => {
  const env = await begin(t);
  assert.equal(await owed(env), false);
  await env.write([layer('a', 'red')]);
  assert.equal(await owed(env), true);
  assert.equal((await env.buffer.snapshot(env.id)).saved, false);
  await flush(env);
  await isPaintingOf(env, 2);
  assert.equal(await owed(env), false);
  assert.equal((await env.buffer.snapshot(env.id)).saved, true);
  const [intent] = await lines(env, 'writing');
  assert.deepEqual([intent.v, intent.hash, intent.pixels], [2, sha256(await env.disk()), pixelsOf(await env.disk())]);
  assert.deepEqual((await readdir(env.checkout)), ['a.fake.pic']);
  const before = await readFile(env.log, 'utf8');
  await env.buffer.close();
  env.start();
  await env.open();
  assert.equal((await env.documents())['layers/a'].color, 'red');
  assert.equal(await readFile(env.log, 'utf8'), before);
});

test('算的时候照样收改动；同时只算一次；先把手上这版写完，再写后来的', async (t) => {
  const env = await begin(t);
  env.desk.hold();
  await env.write([layer('a', 'red')]);
  const done = flush(env);
  await rendering(env, 1);
  await env.write([layer('b', 'blue')]);
  await env.write([layer('c', 'green')]);
  assert.equal(env.desk.held.length, 1);
  assert.deepEqual(await env.disk(), env.first);
  env.desk.go();
  await done;
  assert.equal(env.desk.most, 1);
  assert.deepEqual((await lines(env, 'written')).map(({ v }) => v), [1, 2, 4]);
  assert.deepEqual((await lines(env, 'writing')).map(({ v }) => v), [2, 4], '记的是起头那一版');
  await isPaintingOf(env, 4);
});

for (const noticed of [false, true]) {
  test(`算到一半外面换走又换回同一份字节（${noticed ? '看见了：两张都是一版，不许拿旧的盖' : '没看见：手上这次不算数，重算再写'}）`, async (t) => {
    const env = await begin(t);
    env.desk.hold();
    await env.write([layer('a', 'red')]);
    const done = flush(env);
    await rendering(env, 1);
    await env.put(photo('一闪'));
    if (noticed) await env.check();
    await env.put(env.first);
    if (noticed) await env.check();
    env.desk.go();
    await done;
    if (noticed) {
      assert.deepEqual(await env.disk(), env.first, '外面放回去的，不许拿旧的盖');
      assert.deepEqual((await env.history()).versions.map(({ actor }) => actor), ['external', 'person', 'external', 'external']);
      assert.deepEqual(await lines(env, 'writing'), []);
    } else {
      assert.equal(env.desk.calls.length, 2, '指纹变过，重算');
      await isPaintingOf(env, 2);
    }
  });
}

test('收尾对不上，之后还欠着：让出位置，接着写欠的那一版', async (t) => {
  const env = await begin(t);
  env.desk.hold('start', { deferAbort: true });
  await env.write([layer('a', 'red')]);
  const done = flush(env);
  await rendering(env, 1);
  await env.put(photo('外面的'));
  await env.check();
  await env.write([layer('b', 'blue')]);
  env.desk.go();
  await done;
  const { head } = await env.history();
  await isPaintingOf(env, head);
  assert.equal((await env.documents())['layers/a'], undefined);
  assert.equal(await owed(env), false);
});

test('追上的同时收到新改动：标记不会被一起拿掉', async (t) => {
  const env = await begin(t);
  const faults = journal(env.log, env.file);
  t.after(faults.restore);
  await env.write([layer('a', 'red')]);
  // 标记拿掉之前的那一下，人又写了一笔（排在同一条队里）。
  let late;
  const { rm: real } = await import('node:fs/promises').then((all) => all.default);
  const fsp = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  fsp.rm = (path, ...rest) => {
    if (path.includes('/owed/') && !late) {
      env.desk.hold();
      late = env.write([layer('b', 'blue')]);
    }
    return real(path, ...rest);
  };
  syncBuiltinESMExports();
  await flush(env);
  await late;
  fsp.rm = real;
  syncBuiltinESMExports();
  assert.equal(await owed(env), true);
  await die(env);
  await env.buffer.settleOwed();
  await isPaintingOf(env, 3);
  assert.equal(await owed(env), false);
});

test('进程没了：起来以后不打开那份文件，也补写进去；外面换过的、没了的、读不出来的不动，标记留着', async (t) => {
  const env = await begin(t);
  env.desk.hold('half');
  await env.write([layer('a', 'red')]);
  flush(env).catch(() => {});
  await rendering(env, 1);
  await die(env);
  assert.deepEqual(await env.disk(), env.first);
  await env.buffer.settleOwed();
  await isPaintingOf(env, 2);
  assert.equal(await owed(env), false);

  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  const path = join(fileDir(env.state, env.id), 'matter', key);
  const debt = async (color, meanwhile) => {
    await env.open();
    env.desk.fail();
    await env.write([layer('b', color, 'z', { key })]);
    const before = await env.disk();
    await die(env, meanwhile);
    env.desk.fail(0);
    await env.buffer.settleOwed();
    assert.equal(await owed(env), true);
    return before;
  };
  // 原料没了
  const kept = await debt('blue', () => rename(path, `${path}.away`));
  assert.deepEqual(await env.disk(), kept);
  assert.equal(await env.problem(), 'read_only');
  await rename(`${path}.away`, path);
  await env.open();
  await flush(env);
  assert.equal(await owed(env), false);
  // 文件没了
  await debt('green', () => rename(env.file, `${env.file}.away`));
  assert.deepEqual(await readdir(env.checkout), ['a.fake.pic.away']);
  await rename(`${env.file}.away`, env.file);
  await env.buffer.settleOwed();
  assert.equal(await owed(env), false);
  // 外面换过
  const theirs = photo('外面的');
  await debt('black', () => env.put(theirs));
  const { head } = await env.history();
  assert.deepEqual(await env.disk(), theirs);
  await env.open();
  assert.equal((await env.history()).head, head + 1);
  assert.equal((await lines(env, 'conflict')).at(-1).version, head);
  await flush(env);
  assert.equal(await owed(env), false);
  assert.deepEqual(await env.disk(), theirs);
});

test('算不出来：旧文件不动，报没写进文件；隔一会儿自己再试，试完几次等下一次改动', async (t) => {
  const waits = [];
  const clock = { setTimeout: (run, ms) => (waits.push({ run, ms }), waits.length), clearTimeout() {} };
  const env = await begin(t, { clock });
  env.desk.fail();
  await env.write([layer('a', 'red')]);
  await flush(env);
  assert.equal(await env.problem(), 'write_failed');
  assert.deepEqual(await env.disk(), env.first);
  for (const ms of [5000, 30_000, 120_000]) {
    const [{ run, ms: asked }] = waits.splice(0);
    assert.equal(asked, ms);
    const tried = env.desk.calls.length;
    run();
    await waitFor(() => env.desk.calls.length > tried, '再试一次');
    if (ms !== 120_000) await waitFor(() => waits.length === 1, '排上下一次');
  }
  await env.buffer.snapshot(env.id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(waits.length, 0, '试完几次就等下一次改动');
  env.desk.fail(0);
  await env.write([layer('a', 'blue')]);
  await flush(env);
  assert.equal(await env.problem(), null);
  await isPaintingOf(env, 3);
});

for (const [name, fail] of [
  ['「打算写」没真的落盘', (env) => failSync(env.log)],
  ['「打算写」记不上', (env) => failAppend(env.log, 'writing')],
  ['改名不成', (env) => failRename(env.file)],
]) {
  test(`${name}：文件不动、不留临时文件；好了以后写进去`, async (t) => {
    const env = await begin(t);
    await env.write([layer('a', 'red')]);
    const restore = fail(env);
    t.after(restore);
    await flush(env);
    assert.deepEqual(await env.disk(), env.first);
    assert.equal(await env.problem(), 'write_failed');
    assert.deepEqual(await readdir(env.checkout), ['a.fake.pic']);
    assert.equal(await owed(env), true);
    restore();
    await flush(env);
    await isPaintingOf(env, 2);
    assert.equal(await env.problem(), null);
  });
}

test('改了名、写回标记没记上就没了进程：起来照样认得是写成了的', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const restore = failAppend(env.log, 'written');
  t.after(restore);
  await flush(env);
  await isPaintingOf(env, 2);
  await die(env);
  restore();
  await env.open();
  assert.equal((await env.history()).head, 2);
  assert.equal((await env.documents())['layers/a'].color, 'red');
  // 改了名又被外面换回原来那份：是外面换的，回到第 1 版，没写成的说法不成立
  const restore2 = failAppend(env.log, 'written');
  await env.write([layer('b', 'blue')]);
  await flush(env);
  await die(env, () => env.put(env.first));
  restore2();
  await env.open();
  const versions = (await env.history()).versions.map(({ v, actor, restoredFrom }) => [v, actor, restoredFrom]);
  assert.deepEqual(versions.at(-1), [4, 'external', 1]);
  assert.deepEqual(await env.disk(), env.first);
});

test('写成了、没记上，外面又把上一版的字节换回来：起来补写不盖它，打开时记成外面换的', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await flush(env);
  const two = await env.disk();
  const restore = failAppend(env.log, 'written');
  await env.write([layer('a', 'blue')]);
  await flush(env);
  assert.notDeepEqual(await env.disk(), two);
  restore();
  await die(env, () => env.put(two));
  await env.buffer.settleOwed();
  assert.deepEqual(await env.disk(), two);
  await env.open();
  await flush(env);
  assert.deepEqual(await env.disk(), two);
  const last = (await env.history()).versions.at(-1);
  assert.deepEqual([last.v, last.actor, last.restoredFrom], [4, 'external', 2]);
});

test('记「打算写」的时候外面换了图：改名前那一眼看得见，不盖', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const real = fsp.appendFile;
  const theirs = photo('外面的');
  fsp.appendFile = async (path, text, ...rest) => {
    await real(path, text, ...rest);
    if (path === env.log && String(text).includes('"writing"')) await env.put(theirs);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.appendFile = real;
    syncBuiltinESMExports();
  });
  await flush(env);
  assert.deepEqual((await env.disk()).toString(), theirs.toString());
});

test('改名之前，这一版引用的大字段（blobs/）也真的落了盘', async (t) => {
  const env = await begin(t);
  const synced = new Set();
  const blobs = new Set();
  let missed = null;
  const real = { open: fsp.open, rename: fsp.rename };
  fsp.open = async (path, ...rest) => {
    const handle = await real.open(path, ...rest);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => {
      synced.add(String(path));
      return sync();
    };
    return handle;
  };
  fsp.rename = async (from, to) => {
    if (String(to).includes('/blobs/')) {
      blobs.add(String(to));
      if (synced.has(String(from))) synced.add(String(to));
    }
    if (to === env.file) missed = [...blobs].filter((one) => !synced.has(one));
    return real.rename(from, to);
  };
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  });
  await env.write([layer('a', 'x'.repeat(5000))]);
  await flush(env);
  assert.ok(blobs.size > 0);
  assert.deepEqual(missed, [], '有没落盘的大字段');
});

test('欠账标记放不上：一笔都不收', async (t) => {
  const env = await begin(t);
  await writeFile(join(env.state, 'owed.away'), '');
  await rm(join(env.state, 'owed'), { recursive: true, force: true });
  await rename(join(env.state, 'owed.away'), join(env.state, 'owed')); // 占着地方的是个文件
  await assert.rejects(env.write([layer('a', 'red')]), { code: 'log_failed' });
  assert.equal((await env.history()).head, 1);
  await rm(join(env.state, 'owed'));
});

test('收了改动、文件没了：不重新建出来；回来了接着写', async (t) => {
  const env = await begin(t);
  env.desk.hold();
  await env.write([layer('a', 'red')]);
  const done = flush(env);
  await rendering(env, 1);
  await rename(env.file, `${env.file}.away`);
  env.desk.go();
  await done;
  assert.deepEqual(await readdir(env.checkout), ['a.fake.pic.away']);
  assert.equal(await env.problem(), 'missing');
  await rename(`${env.file}.away`, env.file);
  await env.check();
  await flush(env);
  await isPaintingOf(env, 2);
});

test('只看不改以后，已经在算的那一次不许写', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  await env.write([layer('a', 'red', 'n', { key })]);
  await flush(env);
  const two = await env.disk();
  await env.write([layer('a', 'blue', 'n', { key })]);
  await flush(env);
  env.desk.hold();
  await env.write([layer('b', 'green')]);
  const done = flush(env);
  await rendering(env, 1);
  await env.put(two);
  await rm(join(fileDir(env.state, env.id), 'matter', key));
  await env.check();
  assert.equal(await env.problem(), 'read_only');
  env.desk.go();
  await done;
  await flush(env);
  assert.deepEqual(await env.disk(), two);
});

// 「等够了」的钟由测试拨：平时不响，磁盘再慢也不会先响；要试等不到的那一次，马上响。
test('助手写完等写进文件；等不到、算不出来、被外面换掉了，照实说', async (t) => {
  const LAND = 599_999;
  let enough = false;
  const env = await begin(t, {
    derived: { landMs: LAND },
    clock: { setTimeout: (run, ms) => setTimeout(run, enough && ms === LAND ? 0 : ms), clearTimeout: (timer) => clearTimeout(timer) },
  });
  const say = (id, color) => env.write([layer(id, color)], { actor: 'agent', checkDisk: true });
  const good = await say('a', 'red');
  assert.equal(good.landed, true);
  await isPaintingOf(env, 2);
  env.desk.hold();
  enough = true;
  const slow = await say('a', 'blue');
  enough = false;
  assert.deepEqual([slow.landed, slow.note], [false, '改动记下了，还没写进文件']);
  env.desk.go();
  await flush(env);
  env.desk.fail(1);
  assert.equal((await say('a', 'green')).landed, false);
  await flush(env);
  const back = await env.buffer.restore(env.id, { version: 1, actor: 'agent' });
  assert.equal(back.landed, true);
  await isPaintingOf(env, back.version);
  env.desk.hold();
  const wait = say('b', 'red');
  await rendering(env, 1);
  await env.put(photo('外面的'));
  await env.check();
  assert.match((await wait).note, new RegExp(`文件被外面换了，你刚才的改动在第 ${back.version + 1} 版`));
});

test('外面换回一张缺原料的旧成品：只能看了，还没写进文件的那一版照实说没写进去、为什么', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  const say = (id, color, more) => env.write([layer(id, color, 'n', more)], { actor: 'agent', checkDisk: true });
  assert.deepEqual([await say('a', 'red', { key }), await say('a', 'blue')].map(({ version, landed, note }) => [version, landed, note]), [[2, true, undefined], [3, true, undefined]]);
  const two = paint(await env.at(2));
  const { heard } = await watching(env);
  for (const write of [() => say('b', 'green'), () => env.buffer.restore(env.id, { version: 1, actor: 'agent' })]) {
    env.desk.hold();
    const wait = write();
    await rendering(env, 1);
    assert.equal(heard(), '保存中');
    await env.put(two);
    await rm(join(fileDir(env.state, env.id), 'matter', key));
    const { problem } = await env.check();
    assert.equal(problem.code, 'read_only');
    assert.deepEqual([heard(), (await env.buffer.snapshot(env.id)).saved], [`没写进文件：${problem.message}`, false], '答助手的和答人的是一回事');
    const receipt = await wait;
    assert.deepEqual([receipt.landed, receipt.note], [false, problem.message]);
    env.desk.go();
    await flush(env);
    assert.deepEqual(await env.disk(), two);
    // 原料补回来，再换一张别的，接着能写：下一轮照样摆。
    await env.matter.put(env.id, Buffer.from('一笔'));
    await env.put(photo('外面的'));
    assert.deepEqual([(await env.check()).problem, heard()], [null, '已保存'], '那一版被外面换掉了，另有一条冲突说');
    assert.equal((await say('c', 'red')).landed, true);
  }
});

test('只能看：都写进去过的说「已保存」；欠着一版的说没写进文件，原料回来了先是「保存中」，补写完才说', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  const matter = join(fileDir(env.state, env.id), 'matter', key);
  const again = async () => {
    await rename(matter, `${matter}.away`);
    await die(env);
    await env.open();
    assert.equal(await env.problem(), 'read_only');
    return watching(env);
  };
  await env.write([layer('a', 'red', 'n', { key })]);
  await flush(env);
  const even = await again();
  assert.equal(even.heard(), '已保存');
  await rename(`${matter}.away`, matter);
  await env.check();
  await flush(env);
  assert.equal(even.heard(), '已保存');

  env.desk.hold();
  await env.write([layer('b', 'blue')]);
  const { heard } = await again();
  assert.match(heard(), /^没写进文件：.*先只能看、不能改/);
  env.desk.hold();
  await rename(`${matter}.away`, matter);
  await env.check();
  assert.equal(heard(), '保存中');
  env.desk.go();
  await flush(env);
  assert.equal(heard(), '已保存');
  await isPaintingOf(env, 3);
});

test('写进去过的那一版，后来只能看了也还是写进去过', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  await env.write([layer('a', 'red', 'n', { key })]);
  await flush(env);
  const two = await env.disk();
  const receipt = await env.write([layer('a', 'blue')], { actor: 'agent', waitForLanding: false });
  await flush(env);
  await isPaintingOf(env, 3);
  await env.put(two);
  await rm(join(fileDir(env.state, env.id), 'matter', key));
  assert.equal((await env.check()).problem.code, 'read_only');
  assert.deepEqual(await env.buffer.waitForLanding(env.id, receipt), { ...receipt, landed: true });
});

test('等着写进文件时，版本记录里有了更新的版本写的东西：照实说没写进去、为什么', async (t) => {
  const env = await begin(t, undefined, { edition: 'old' });
  env.desk.hold();
  const wait = env.write([layer('a', 'red')], { actor: 'agent', checkDisk: true });
  await rendering(env, 1);
  await appendFile(env.log, `${JSON.stringify({ at: new Date().toISOString(), actor: 'person', session: null, op: 'set', path: 'future/extra', id: 'extra', before: null, after: {}, v: 3, b: 'newer', i: 0, n: 1 })}\n`);
  const outside = photo('外面的');
  await env.put(outside);
  const { problem } = await env.check();
  assert.match(problem.message, /更新插件以后才能接着改/);
  const receipt = await wait;
  assert.deepEqual([receipt.landed, receipt.note], [false, problem.message]);
  env.desk.go();
  await flush(env);
  assert.deepEqual(await env.disk(), outside);
});

test('关的时候等一下手上这次；写不完的说出来，下次起来补', async (t) => {
  const env = await begin(t, { derived: { closeMs: 20_000 } });
  await env.write([layer('a', 'red')]);
  await env.buffer.close();
  await isPaintingOf(env, 2);
  env.start({ derived: { closeMs: 20 } });
  await env.open();
  env.desk.hold();
  await env.write([layer('a', 'blue')]);
  await assert.rejects(env.buffer.close(), (error) => error.unsaved[0].path === 'a.fake.pic');
  env.desk.go();
  env.start();
  await env.buffer.settleOwed();
  await isPaintingOf(env, 3);
});

// 收尾正停在把出好的图挪过来那里的时候关：等它做完才关，关了以后一个字都不再写。
test('关的时候收尾做到一半：等这一段做完才算关了，之后磁盘和记录都不再动', async (t) => {
  const env = await begin(t, { derived: { closeMs: 0 } });
  await env.write([layer('a', 'red')]);
  const real = fsp.rename;
  let go;
  let reached;
  const gate = new Promise((resolve) => { go = resolve; });
  const stopped = new Promise((resolve) => { reached = resolve; });
  fsp.rename = async (from, to) => {
    if (from.startsWith(env.state) && to.startsWith(env.checkout)) {
      reached();
      await gate;
    }
    return real(from, to);
  };
  syncBuiltinESMExports();
  t.after(() => {
    go();
    fsp.rename = real;
    syncBuiltinESMExports();
  });
  const still = async () => [await readFile(env.log, 'utf8'), await env.disk(), await readdir(env.checkout), await owed(env)];
  const settled = async () => { for (let i = 0; i < 40; i += 1) await still(); };
  flush(env).catch(() => {});
  await stopped;
  let after = null;
  const closing = env.buffer.close().catch(() => {}).then(async () => { after = await still(); });
  await sleep(0);
  await settled();
  go();
  await closing;
  await settled();
  assert.deepEqual(await still(), after, '说关了以后又动了');
  assert.equal((await lines(env, 'written')).at(-1).v, 2, '做到一半的那一次收完了');
  await isPaintingOf(env, 2);
});

test('关的时候图还在算：等够就关，算完了也不写', async (t) => {
  const env = await begin(t, { derived: { closeMs: 0 } });
  await env.write([layer('a', 'red')]);
  env.desk.hold('half');
  flush(env).catch(() => {});
  await rendering(env, 1);
  await assert.rejects(env.buffer.close(), (error) => error.unsaved[0].path === 'a.fake.pic');
  const still = async () => [await readFile(env.log, 'utf8'), await env.disk(), await readdir(env.checkout), await owed(env)];
  const before = await still();
  env.desk.go();
  for (let i = 0; i < 40; i += 1) await still();
  assert.deepEqual(await still(), before);
  assert.deepEqual(before[1], env.first);
});

test('没人开着了：放掉以后把算出来的、从没用到的清掉，用着的留着', async (t) => {
  const matter = {};
  const env = await pictures();
  t.after(async () => {
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  // 交原料到写进层之间隔久了也会放掉一次（idleMs 很短）：钟等写完再拨快，不然那一次就把刚交的当过期清了。
  let ahead = 0;
  Object.assign(matter, matterFor(env.state, { now: () => Date.now() + ahead }));
  env.start({ matter, idleMs: 20 });
  await env.open();
  const used = await env.matter.put(env.id, Buffer.from('用着的'));
  const spare = await env.matter.put(env.id, Buffer.from('没用到的'));
  await env.matter.make(env.id, { how: 'x', from: [], by: 1 }, Buffer.from('算出来的'));
  await env.write([layer('a', 'red', 'n', { key: used })]);
  ahead = KEEP_MS + 1000;
  await waitFor(() => !env.buffer.loaded().includes(env.id), '放掉');
  await waitFor(async () => (await env.matter.missing(env.id, [spare])).length === 1, '清掉');
  assert.deepEqual(await env.matter.missing(env.id, [used, sha256(env.first)]), []);
  await isPaintingOf(env, 2);
  assert.deepEqual(await readdir(join(fileDir(env.state, env.id), 'made')), []);
});

for (const [what, rootOf] of [['同一个目录的两种用法', ({ up }) => up], ['工作目录罩着上传目录', ({ base }) => base]]) {
  test(`同一张图有两份登记（${what}），两边同时写进文件：后写的看得到先写的，不拿自己的盖掉`, async (t) => {
    const base = await realpath(await tempDir());
    const [ws, up, state] = [join(base, 'ws'), join(base, 'uploads'), await tempDir()];
    await Promise.all([ws, up].map((dir) => mkdir(dir)));
    const file = join(up, PATH);
    await writeFile(file, photo('原图'));
    const own = rootOf({ base, up });
    const { host } = mockCoda({ state, threads: { s1: { ...workspaceOf(ws), uploadsPath: up }, own: workspaceOf(own) } });
    const desk = createDesk();
    const unregister = registerFormat(derivedFormat(desk));
    const buffer = createBuffer({ host, state, ...OPTIONS });
    const real = fsp.rename;
    t.after(async () => {
      fsp.rename = real;
      syncBuiltinESMExports();
      desk.go();
      await buffer.close().catch(() => {});
      unregister();
    });
    const sides = [];
    for (const [session, path, color] of [['own', relative(own, file), 'red'], ['s1', file, 'blue']]) {
      const { id } = await buffer.open({ session, path });
      await buffer.write(id, [layer('mine', color)], { actor: 'person', session });
      sides.push({ id, color });
    }
    assert.notEqual(sides[0].id, sides[1].id);
    const logged = async (id, type) => (await readFile(join(fileDir(state, id), 'ops.jsonl'), 'utf8').catch(() => '')).split('\n')
      .flatMap((line) => (line.startsWith('{') ? [JSON.parse(line)] : [])).filter((line) => line.type === type);

    // 先到改名的停住，等两边都记了「打算写」、再让另一边有工夫走到改名：没排队时它看过磁盘就直接改名了。
    let renames = 0;
    const second = Promise.withResolvers();
    fsp.rename = async (from, to) => {
      if (to !== file) return real(from, to);
      if ((renames += 1) > 1) second.resolve();
      else {
        await Promise.race([second.promise, (async () => {
          await waitFor(async () => (await Promise.all(sides.map(({ id }) => logged(id, WRITING)))).every((found) => found.length > 0), '两边都记了打算写');
          await sleep(1000);
        })()]);
      }
      return real(from, to);
    };
    syncBuiltinESMExports();

    desk.hold();
    const flushed = Promise.all(sides.map(({ id }) => buffer.flush(id)));
    await waitFor(() => desk.held.length === 2, '两边都在出图');
    desk.go();
    await flushed;

    assert.equal(renames, 1, '只有先到的那一份改了名');
    const disk = (await readFile(file)).toString();
    const [winner, loser] = disk.includes(sides[0].color) ? sides : [sides[1], sides[0]];
    const state_ = async (id) => Object.fromEntries((await buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
    assert.equal(disk, paint(await state_(winner.id)).toString(), '盘上是先写的那一份');
    // 后写的把它当外面换了：收成一版，自己没写进去的那一版记一条冲突。
    assert.equal((await state_(loser.id))['layers/base'].key, sha256(Buffer.from(disk)));
    assert.equal((await state_(loser.id))['layers/mine'], undefined);
    assert.equal((await logged(loser.id, 'conflict')).at(-1)?.actor, 'external');
    assert.equal((await logged(winner.id, 'conflict')).length, 0);
    assert.equal((await readFile(file)).toString(), disk);
  });
}

test('助手等落盘时，同一份文件的批注队列可以继续回话', async (t) => {
  const env = await begin(t, { derived: { landMs: 60000 } });
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer });
  const thread = await comments.create(env.id, { anchor: '', label: '整张', text: '改一下', session: 's1' });
  env.desk.hold();
  const pending = comments.agentWrite(env.id, [layer('a', 'red')], { session: 's1' });
  const release = setTimeout(() => env.desk.go(), 2000);
  try {
    await rendering(env, 1);
    await comments.agentReply(env.id, thread.id, '正在改');
    assert.equal(env.desk.held.length, 1);
  } finally {
    clearTimeout(release);
    env.desk.go();
    await pending;
  }
});

test('出图拿到已核对的原料路径，关停时收到取消信号', async (t) => {
  const env = await begin(t, { derived: { closeMs: 0 } });
  const render = env.format.render;
  // 通过注册另一份同样的假格式，观察 render 的调用接口。
  env.unregister();
  const received = Promise.withResolvers();
  const unregister = registerFormat(derivedFormat({
    async render(documents, options) {
      received.resolve(options);
      return render(documents, options);
    },
  }));
  t.after(unregister);
  await env.buffer.close();
  env.start({ derived: { closeMs: 0 } });
  await env.open();
  await env.write([layer('a', 'red')]);
  env.desk.hold();
  const pending = flush(env).catch(() => {});
  try {
    const { source, signal } = await received.promise;
    assert.deepEqual(await readFile(await source(sha256(env.first))), env.first);
    await assert.rejects(env.buffer.close());
    assert.equal(signal.aborted, true);
    assert.deepEqual(await env.disk(), env.first);
  } finally {
    env.desk.go();
    await pending;
  }
});

test('带 final 的出图失败只在新改动之后再试', async (t) => {
  const waits = [];
  const clock = { setTimeout: (run, ms) => (waits.push(ms), waits.length), clearTimeout() {} };
  const env = await begin(t, { clock });
  await env.write([layer('a', 'red')]);
  env.desk.hold();
  const pending = flush(env);
  await rendering(env, 1);
  env.desk.go(Object.assign(new Error('图太大'), { final: true }));
  await pending;
  assert.deepEqual(waits.filter((ms) => ms === 5000), []);
  assert.deepEqual(await env.disk(), env.first);
  await env.write([layer('a', 'blue')]);
  await flush(env);
  await isPaintingOf(env, 3);
});

test('启动补写完没人打开的，照平常那样空闲了就放掉；写不进去的留着接着试', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await die(env, undefined, { idleMs: 20 });
  await env.buffer.settleOwed();
  await isPaintingOf(env, 2);
  await waitFor(() => env.buffer.loaded().length === 0);
  await env.write([layer('b', 'blue')]);
  await die(env, undefined, { idleMs: 20 });
  env.desk.fail(1);
  await env.buffer.settleOwed();
  await waitFor(() => env.buffer.loaded().length === 0);
  await isPaintingOf(env, 3);
});

test('启动补写不会被前一份还在算的图挡住', async (t) => {
  const env = await begin(t);
  const second = `b${PATH.slice(1)}`;
  const other = join(env.checkout, second);
  await writeFile(other, photo('第二张'));
  const { id } = await env.buffer.open({ session: 's1', path: second });
  await env.write([layer('a', 'red')]);
  await env.buffer.write(id, [layer('b', 'blue')], { actor: 'person', session: 's1' });
  await die(env);
  env.desk.hold();
  const pending = env.buffer.settleOwed();
  try {
    await rendering(env, 2);
    assert.deepEqual(await env.disk(), env.first);
  } finally {
    env.desk.go();
    await pending;
  }
  await isPaintingOf(env, 2);
  assert.match((await readFile(other, 'utf8')), /blue/);
});

test('重开清理有写入意图的临时文件，以及到期的孤儿，不碰新的孤儿', async (t) => {
  const env = await begin(t);
  await env.buffer.close();
  const [announced, old, recent] = Array.from({ length: 3 }, () => tempPathOf(env.file));
  const made = join(fileDir(env.state, env.id), 'made');
  await mkdir(made, { recursive: true });
  const part = join(made, 'unfinished.part');
  await Promise.all([announced, old, recent, part].map((path) => writeFile(path, '未完成')));
  const outdated = new Date(Date.now() - KEEP_MS - 1000);
  await Promise.all([old, part].map((path) => utimes(path, outdated, outdated)));
  const info = await stat(env.file, { bigint: true });
  const line = { type: WRITING, v: 1, hash: sha256(photo('新图')),
    temp: { ino: String((await stat(announced, { bigint: true })).ino) },
    was: { ino: String(info.ino), mtime: String(info.mtimeNs), birth: String(info.birthtimeNs) } };
  await fsp.appendFile(env.log, JSON.stringify(line) + '\n');
  env.start();
  await env.open();
  assert.deepEqual((await readdir(env.checkout)).sort(), [PATH, relative(env.checkout, recent)].sort());
  assert.deepEqual(await readdir(made), []);
  assert.deepEqual(await env.disk(), env.first);
});

test('取原料时暂时读不到，原料恢复后能写回同一版', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const piece = join(fileDir(env.state, env.id), 'matter', sha256(env.first));
  const saved = await readFile(piece);
  await writeFile(piece, '原料暂时损坏');
  await flush(env);
  assert.equal(await env.problem(), 'write_failed');
  assert.deepEqual(await env.disk(), env.first);
  await writeFile(piece, saved);
  await flush(env);
  await isPaintingOf(env, 2);
});

test('等落盘时人把改动改回磁盘上的样子，助手的那版也算结清', async (t) => {
  const alarm = Promise.withResolvers();
  const env = await begin(t, {
    derived: { landMs: 599_999 },
    clock: {
      setTimeout(run, ms) {
        if (ms !== 599_999) return setTimeout(run, ms);
        alarm.resolve(run);
      },
      clearTimeout,
    },
  });
  await env.write([layer('a', 'red')]);
  await flush(env);
  const red = await env.disk();
  env.desk.hold();
  const pending = env.write([layer('a', 'blue')], { actor: 'agent' });
  await rendering(env, 1);
  const last = await env.write([layer('a', 'red')]);
  (await alarm.promise)();
  const receipt = await pending;
  assert.deepEqual([receipt.version, receipt.landed, last.version], [3, true, 4]);
  assert.deepEqual(await env.disk(), red);
  assert.equal((await env.at(3))['layers/a'].color, 'blue');
  assert.equal((await env.at(4))['layers/a'].color, 'red');
});

// 开着的一页：`heard()` 是到现在为止栏上写的那一句，`sent` 是还没听的事件。
async function watching(env) {
  const sent = [];
  await env.buffer.connect(env.id, {}, { send: (event) => sent.push(event), end() {} });
  const state = saveState();
  state.take({ type: 'snapshot', ...(await env.buffer.snapshot(env.id)) });
  const heard = () => {
    for (const event of sent.splice(0)) state.take(event);
    return state.text();
  };
  return { sent, heard };
}

for (const [name, change] of [
  ['撤销再重做，又和文件里一样了', (red) => [[{ op: 'delete', path: 'layers/a' }], red]],
  ['写的和现在一样，什么都没变', (red) => [red]],
]) {
  test(`${name}：不用再写，照样说一声写回了`, async (t) => {
    const env = await begin(t);
    const red = [layer('a', 'red')];
    await env.write(red);
    await flush(env);
    const { sent, heard } = await watching(env);
    assert.equal(heard(), '已保存');
    const was = await env.disk();
    for (const writes of change(red)) await env.write(writes);
    assert.equal(heard(), '保存中');
    await flush(env);
    assert.deepEqual([(await env.buffer.snapshot(env.id)).saved, (await env.disk()).equals(was)], [true, true]);
    assert.equal(heard(), '已保存');
    await flush(env);
    assert.deepEqual(sent.filter(({ type }) => type === 'saved'), [], '没有新改动，不重复说');
  });
}

test('算的时候又改了一处：头一次写进去时还差一处，都写进去了才说写回了', async (t) => {
  const env = await begin(t);
  const { sent, heard } = await watching(env);
  env.desk.hold();
  await env.write([layer('a', 'red')]);
  const done = flush(env);
  await rendering(env, 1);
  await env.write([layer('b', 'blue')]);
  env.desk.go();
  env.desk.hold();
  await waitFor(async () => (await lines(env, 'written')).at(-1)?.v === 2, '头一版写进去了');
  await rendering(env, 1);
  assert.equal(heard(), '保存中');
  assert.equal((await env.buffer.snapshot(env.id)).saved, false, '快照说的是同一件事');
  env.desk.go();
  await done;
  await waitFor(() => sent.some(({ type }) => type === 'saved'), '说写回了');
  await isPaintingOf(env, 3);
  assert.equal(heard(), '已保存');
});

test('起来的时候还欠着一版：打开的那一页先看到「保存中」，补写完了听得到写回了', async (t) => {
  const env = await begin(t);
  env.desk.hold('half');
  await env.write([layer('a', 'red')]);
  flush(env).catch(() => {});
  await rendering(env, 1);
  await die(env);
  env.desk.hold();
  await env.open();
  const { heard } = await watching(env);
  assert.equal(heard(), '保存中');
  env.desk.go();
  await flush(env);
  await isPaintingOf(env, 2);
  assert.equal(heard(), '已保存');
});

test('外面换完图就取消手上的出图，不报写回失败', async (t) => {
  const env = await begin(t);
  env.desk.hold('half');
  await env.write([layer('a', 'red')]);
  const pending = flush(env);
  await rendering(env, 1);
  const outside = photo('外面的');
  await env.put(outside);
  assert.equal((await env.check()).problem, null);
  try {
    await waitFor(() => env.desk.held.length === 0, '取消出图', 1000);
    await pending;
    assert.equal(await env.problem(), null);
    assert.deepEqual(await env.disk(), outside);
  } finally {
    env.desk.go();
    await pending;
  }
});

test('助手收下的改动在关停后仍能拿到回执', async (t) => {
  const env = await begin(t);
  env.desk.fail(1);
  const receipt = await env.write([layer('a', 'red')], { actor: 'agent', waitForLanding: false });
  await assert.rejects(env.buffer.close());
  assert.deepEqual(await env.buffer.waitForLanding(env.id, receipt), {
    ...receipt, landed: false, note: '改动记下了，还没写进文件',
  });
  assert.equal((await env.at(receipt.version))['layers/a'].color, 'red');
});

test('正在算的 made/ 先留着，原料照样清，空下来才清 made/', async (t) => {
  let busy = true;
  const stores = [];
  const env = await pictures({ busy: (store) => { stores.push(store.dir); return busy; } });
  t.after(async () => {
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  let ahead = 0;
  const matter = matterFor(env.state, { now: () => Date.now() + ahead });
  env.start({ matter, idleMs: 100 });
  await env.open();
  const recipe = { how: 'x', from: [], by: 1 };
  const made = await matter.make(env.id, recipe, Buffer.from('算出来的'));
  const spare = await matter.put(env.id, Buffer.from('没人用的原料'));
  ahead = KEEP_MS + 1000;
  await waitFor(async () => (await matter.missing(env.id, [spare])).length === 1, '清掉过期的原料');
  const store = matter.made(env.id);
  assert.ok(stores.includes(store.dir));
  assert.equal(await store.has(made), true);
  busy = false;
  await env.open();
  await waitFor(async () => !(await store.has(made)), '清掉算出来的');
});

test('已读过文件的助手写成后，关停时也不会丢掉回执', async (t) => {
  const env = await begin(t);
  await runtimeFor(env.buffer, env.state).snapshot(env.id, { session: 's1' });
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer });
  const { version } = env.buffer;
  env.buffer.version = async (...args) => {
    await env.buffer.close().catch(() => {});
    return version(...args);
  };
  env.desk.fail(1);
  const { receipt } = await comments.agentWrite(env.id, [layer('a', 'red')], { session: 's1' });
  assert.equal(receipt.landed, false);
  assert.equal(receipt.note, '改动记下了，还没写进文件');
  assert.equal((await env.at(receipt.version))['layers/a'].color, 'red');
});
