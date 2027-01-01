// 成品的格式（plugin/lib/derived.mjs）：认得出自己写出去的、外面动了文件整份换、先记后换、读不出来只看不改。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp, { appendFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createComments } from '../plugin/lib/comments.mjs';
import { derivedBoard } from '../plugin/lib/derived.mjs';
import { fileDir, sha256 } from '../plugin/lib/files.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { failAppend, failRead } from './support/faults.mjs';
import { layer, pictures } from './support/derived-env.mjs';
import { paint, photo } from './support/derived-format.mjs';

async function begin(t, options) {
  const env = await pictures(options);
  t.after(async () => {
    env.desk.go();
    await env.buffer?.close().catch(() => {});
    env.unregister();
  });
  env.start();
  await env.open();
  return env;
}
const again = async (env, options) => {
  await env.buffer.close().catch(() => {});
  env.start(options);
  await env.open();
};
const versions = async (env) => (await env.history()).versions.map(({ v, actor, restoredFrom }) => [v, actor, ...(restoredFrom ? [restoredFrom] : [])]);
const lines = async (env, type) => (await readFile(env.log, 'utf8')).split('\n').flatMap((line) => (line.startsWith('{') ? [JSON.parse(line)] : [])).filter((line) => line.type === type);
const keyOf = async (env, v) => (await env.at(v))['layers/base']?.key;
// 做成「第 v 版写出去过」的样子：记录里有「打算写」，磁盘上就是那一版画出来的。
async function pretend(env, v) {
  const bytes = paint(await env.at(v));
  await appendFile(env.log, `${JSON.stringify({ type: 'writing', at: 'x', v, hash: sha256(bytes) })}\n`);
  return bytes;
}

test('和 Board 撞上的名字都是有意盖掉的', () => {
  class Board {}
  const own = Object.getOwnPropertyNames(derivedBoard(Board, {}).prototype).filter((name) => name !== 'constructor');
  const { readFileSync } = fs;
  const source = readFileSync(new URL('../plugin/lib/buffer.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  class Board {'), source.indexOf('  const Derived = '));
  const taken = new Set([...body.matchAll(/^ {4}(?:async |get )?([a-zA-Z]+)\(/gm)].map(([, name]) => name));
  assert.ok(taken.size > 60);
  assert.deepEqual(own.filter((name) => taken.has(name)).sort(), ['apply', 'checkRestoreVersion', 'close', 'emit', 'ensureHistory', 'flush', 'logProblem', 'pastDocuments', 'reconcile', 'recover', 'release', 'restore', 'retryLog', 'scheduleWrite', 'setProblem', 'snapshot', 'syncDisk', 'syncFromDisk', 'verifyDisk', 'write', 'writeBack']);
});

for (const clones of [true, false]) {
  test(`头一次打开：当平图，记成第 1 版，${clones ? '原图留了底' : '磁盘不能写时复制的先欠着，不留底'}；再打开什么都不变`, async (t) => {
    const env = await begin(t, { clones });
    assert.deepEqual(await versions(env), [[1, 'external']]);
    const key = sha256(env.first);
    assert.equal((await env.documents())['layers/base'].key, key);
    assert.deepEqual(await env.matter.read(env.id, key), clones ? env.first : null);
    const before = await readFile(env.log, 'utf8');
    await again(env);
    assert.equal(await env.problem(), null);
    assert.equal(await readFile(env.log, 'utf8'), before);
    assert.deepEqual(await env.disk(), env.first);
  });
}

test('磁盘上是以前写出去的：回到那一版的图层，不当平图', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  const two = await pretend(env, 2);
  await env.put(two);
  await env.check();
  assert.deepEqual(await versions(env), [[1, 'external'], [2, 'person'], [3, 'person'], [4, 'external', 2]]);
  assert.deepEqual(await env.documents(), await env.at(2));
  assert.deepEqual((await env.documents())['layers/a'].color, 'red');
  await env.put(env.first);
  await env.check();
  assert.deepEqual((await versions(env)).at(-1), [5, 'external', 1]);
  assert.deepEqual(await env.documents(), await env.at(1));
  await again(env);
  assert.deepEqual(await env.documents(), await env.at(1));
  assert.equal((await versions(env)).length, 5);
});

test('外面换上一张没见过的：图层整份换掉，记一版，原图留底；没写回的只报一条在第几版', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  const sent = [];
  await env.buffer.connect(env.id, {}, { send: (event) => sent.push(event), end() {} });
  const next = photo('外面的');
  await env.put(next);
  await env.check();
  assert.deepEqual(Object.keys(await env.documents()).sort(), ['canvas', 'layers/base']);
  assert.equal((await env.documents())['layers/base'].key, sha256(next));
  assert.deepEqual(await env.matter.read(env.id, sha256(next)), next);
  const conflicts = sent.filter((event) => event.type === 'conflict');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].version, 3);
  assert.match(conflicts[0].message, /第 3 版/);
  const change = sent.find((event) => event.type === 'change');
  assert.equal(change.version, 4);
  assert.deepEqual([change.changes['layers/a'], change.changes['layers/b']], [null, null]);
  assert.equal((await env.at(3))['layers/b'].color, 'blue');
  assert.equal((await env.buffer.snapshot(env.id)).saved, true);
});

test('记不上就先不换：画面还是原来的，谁都写不进；能记了，等的时候见过的每一份都各是一版', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const restore = failAppend(env.log);
  t.after(restore);
  const [a, b] = [photo('甲'), photo('乙')];
  await env.put(a);
  await env.check();
  assert.equal((await env.documents())['layers/a'].color, 'red');
  assert.equal(await env.problem(), 'log_failed');
  await assert.rejects(env.write([layer('c', 'green')]), { code: 'log_failed' });
  await assert.rejects(env.write([layer('c', 'green')], { actor: 'agent', checkDisk: true }), { code: 'log_failed' });
  await assert.rejects(env.buffer.restore(env.id, { version: 1, actor: 'person' }), { code: 'log_failed' });
  await env.put(b);
  await env.check();
  assert.equal((await env.documents())['layers/a'].color, 'red');
  restore();
  await env.write([layer('c', 'green')]);
  assert.deepEqual(await versions(env), [[1, 'external'], [2, 'person'], [3, 'external'], [4, 'external'], [5, 'person']]);
  assert.deepEqual([await keyOf(env, 3), await keyOf(env, 4)], [sha256(a), sha256(b)]);
  assert.deepEqual([await env.matter.read(env.id, sha256(a)), await env.matter.read(env.id, sha256(b))], [a, b]);
  assert.equal((await env.documents())['layers/a'], undefined);
  assert.equal(await env.problem(), null);
});

test('原图没存成也不换；隔一会儿自己再来', async (t) => {
  const env = await pictures();
  t.after(async () => {
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  const matter = matterFor(env.state);
  let full = false;
  env.start({ matter: { ...matter, put: (...args) => (full ? Promise.reject(new Error('满了')) : matter.put(...args)) }, derived: { retryMs: [20] } });
  await env.open();
  full = true;
  const next = photo('外面的');
  await env.put(next);
  await env.check();
  assert.equal(await env.problem(), 'log_failed');
  assert.deepEqual(await versions(env), [[1, 'external']]);
  full = false;
  while (await env.problem() !== null) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await keyOf(env, 2), sha256(next));
});

test('等记录的时候外面又换了：先读到的照样是一版，换成当时磁盘上那一份，中间那份不上画面', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const [a, b] = [photo('甲'), photo('乙')];
  const sent = [];
  await env.buffer.connect(env.id, {}, { send: (event) => sent.push(event), end() {} });
  const real = fsp.appendFile;
  let once = true;
  fsp.appendFile = async (path, ...rest) => {
    if (path === env.log && once) {
      once = false;
      await env.put(b);
    }
    return real(path, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.appendFile = real;
    syncBuiltinESMExports();
  });
  await env.put(a);
  await env.check();
  assert.deepEqual([await keyOf(env, 3), await keyOf(env, 4)], [sha256(a), sha256(b)]);
  assert.deepEqual(sent.filter((event) => event.type === 'change').map((event) => [event.version, event.changes['layers/base'].key]), [[4, sha256(b)]]);
  assert.equal(sent.filter((event) => event.type === 'conflict').length, 1);
});

for (const [name, spoil, mend] of [
  ['原料没了', async (env) => {
    const key = (await env.at(2))['layers/a'].key;
    const path = join(fileDir(env.state, env.id), 'matter', key);
    await rename(path, `${path}.away`);
    return () => rename(`${path}.away`, path);
  }],
  ['记录缺了一行', async (env) => {
    const text = await readFile(env.log, 'utf8');
    await writeFile(env.log, text.split('\n').filter((line) => !line.includes('"layers/a"')).join('\n'));
    return () => writeFile(env.log, text);
  }],
  ['记录读不了', (env) => failRead(env.log)],
]) {
  test(`认得出、读不出来（${name}）：只看不改，哪个入口都写不进，记录一个字不动；修好了自己回来`, async (t) => {
    const env = await begin(t);
    const key = await env.matter.put(env.id, Buffer.from('一笔'));
    await env.write([layer('a', 'red', 'n', { key })]);
    const bytes = await pretend(env, 2);
    await env.put(bytes);
    await env.buffer.close().catch(() => {});
    const undo = await spoil(env);
    const before = name === '记录读不了' ? null : await readFile(env.log, 'utf8');
    env.start();
    await env.open();
    assert.equal(await env.problem(), 'read_only');
    assert.equal((await env.documents())['layers/base'].key, sha256(bytes), '看得到那张图');
    for (const write of [
      () => env.write([layer('b', 'blue')]),
      () => env.write([layer('b', 'blue')], { writeId: 'w1' }),
      () => env.write([layer('b', 'blue')], { actor: 'agent', checkDisk: true }),
      () => env.write([layer('b', 'blue')], { guard: true, checkDisk: true, operation: { id: 'op', request: 'r' } }),
      () => env.buffer.restore(env.id, { version: 1, actor: 'person' }),
      () => env.buffer.restore(env.id, { version: 1, actor: 'agent' }),
    ]) await assert.rejects(write(), { code: 'read_only' });
    await env.buffer.flush(env.id);
    assert.deepEqual(await env.disk(), bytes);
    await undo();
    if (before !== null && name === '原料没了') assert.equal(await readFile(env.log, 'utf8'), before);
    await env.open();
    assert.equal(await env.problem(), null);
    assert.equal((await env.documents())['layers/a'].color, 'red');
    await env.write([layer('b', 'blue')]);
  });
}

test('只看不改的时候外面换上一张新的：照常换过来，又能改了', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  await env.write([layer('a', 'red', 'n', { key })]);
  await env.put(await pretend(env, 2));
  await rm(join(fileDir(env.state, env.id), 'matter', key));
  await env.check();
  assert.equal(await env.problem(), 'read_only');
  assert.equal((await versions(env)).length, 2, '认得出、读不出来的不记成新的一版');
  const next = photo('新的');
  await env.put(next);
  await env.check();
  assert.equal(await env.problem(), null);
  assert.deepEqual((await versions(env)).at(-1), [3, 'external']);
  assert.equal(await keyOf(env), sha256(next));
  await env.write([layer('b', 'blue')]);
});

// 记录里说第 `v` 版的那几行坏在半截。
async function damage(env, v) {
  const torn = (line) => line.endsWith('}') && !line.includes('"type":') && JSON.parse(line).v === v;
  const text = await readFile(env.log, 'utf8');
  await writeFile(env.log, text.split('\n').map((line) => (torn(line) ? line.slice(0, 40) : line)).join('\n'));
}

test('记录中间缺过一版：外面换上新图就又能改，之后收的重开还读得出来；缺着的那几版不给恢复', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await damage(env, 2);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(photo('新的'));
  await env.check();
  assert.equal(await env.problem(), null, '换上新的又能改了');
  await env.write([layer('c', 'green')]);
  await env.buffer.flush(env.id);
  assert.deepEqual((await env.disk()).toString(), paint(await env.at()).toString());
  await env.write([layer('d', 'black')]); // 收下了、还没写进文件
  env.desk.fail();
  await env.buffer.close().catch(() => {});
  env.desk.fail(0);
  env.start();
  await env.open();
  await env.buffer.flush(env.id);
  assert.equal(await env.problem(), null, '重开就读不出来了');
  assert.equal((await env.documents())['layers/d']?.color, 'black');
  await assert.rejects(env.buffer.restore(env.id, { version: 3, actor: 'person' }), { code: 'bad_file' });
  await env.buffer.restore(env.id, { version: 5, actor: 'person' });
  assert.deepEqual(Object.keys(await env.documents()).sort(), ['canvas', 'layers/base', 'layers/c']);
});

test('缺着的几版是早几版一个一个数着记的：换版以后照样打得开、改得了、恢复得了', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await damage(env, 2);
  await damage(env, 3);
  env.start();
  await env.open();
  const next = photo('新的');
  await env.put(next); // 第 4 版：换上时缺着第 2、3 版
  await env.check();
  await env.buffer.close();
  const text = await readFile(env.log, 'utf8');
  assert.ok(text.includes('"lacking":[[2,3]]'));
  await writeFile(env.log, text.replace('"lacking":[[2,3]]', '"lacking":[2,3]'));
  env.start();
  await env.open();
  assert.equal(await env.problem(), null);
  await env.write([layer('c', 'green')]);
  await env.buffer.restore(env.id, { version: 4, actor: 'person' });
  assert.deepEqual(await env.documents(), await env.at(4));
  assert.equal((await env.documents())['layers/base'].key, sha256(next));
});

test('外面换上的那一版之后，更早的又坏了一行：照样算缺，不拿拼错的图层去改', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  const two = await env.disk();
  await env.write([layer('a', 'blue')]);
  await env.buffer.flush(env.id);
  await env.put(two); // 第 4 版：回到第 2 版
  await env.check();
  await env.write([layer('b', 'green')]); // 第 5 版，a 没动过
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await damage(env, 4);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(two); // 第 6 版：照缺着第 4 版的样子记的
  await env.check();
  assert.equal(await env.problem(), null);
  assert.equal((await env.at(6))['layers/a'].color, 'red');
  await env.buffer.close();
  await damage(env, 2);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
});

test('开着的时候记录坏了一行，外面再换图：换上的那一版照记录拼出来也是对的', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  const two = await env.disk();
  await env.write([layer('a', 'blue')]);
  await env.write([layer('a', 'red'), layer('b', 'green')]);
  await env.buffer.flush(env.id);
  await damage(env, 4); // 内存里 a 是红的，照记录拼是蓝的
  await env.put(two);
  await env.check();
  await again(env);
  assert.equal(await env.problem(), null);
  assert.deepEqual([(await env.documents())['layers/a'].color, (await env.at(5))['layers/a'].color], ['red', 'red']);
});

test('缺着的那一版之后存过快照：换上的那一版不接在旧快照上', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  const two = await env.disk();
  await env.write([layer('z', 'blue')]); // 第 3 版
  for (let i = 0; i < 50; i += 1) await env.write([layer('a', `c${i}`)]);
  await env.buffer.flush(env.id);
  assert.ok((await env.history()).snapshots.length > 0);
  await env.buffer.close();
  await damage(env, 3);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(two);
  await env.check();
  await again(env);
  assert.equal(await env.problem(), null);
  assert.deepEqual(await env.documents(), await env.at(2));
  assert.deepEqual(await env.at(), await env.at(2));
});

test('换回来的和缺着拼出来的正好一样：也另记一版，没缺时存的快照不用', async (t) => {
  const env = await begin(t);
  await env.write([layer('z', 'blue')]); // 第 2 版
  for (let v = 3; v <= 50; v += 1) await env.write([v % 2 ? layer('a', 'red') : { op: 'delete', path: 'layers/a' }]);
  await env.buffer.flush(env.id);
  assert.deepEqual((await env.history()).snapshots, [50]);
  await env.buffer.close();
  await damage(env, 2);
  env.start();
  await env.open();
  await env.put(env.first);
  await env.check();
  assert.equal((await env.history()).head, 51);
  await again(env);
  assert.equal(await env.problem(), null);
  assert.deepEqual(await env.documents(), await env.at(1));
});

test('最后一版自己的几行坏了：只看不改；换上新图以后，它的编号不给别的版用', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  await env.buffer.flush(env.id);
  const three = await env.disk();
  await env.buffer.close();
  await damage(env, 3);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(photo('新的'));
  await env.check();
  assert.equal((await versions(env)).at(-1)[0], 4);
  await env.put(three); // 认得是第 3 版，拼不出来
  await env.check();
  assert.equal(await env.problem(), 'read_only');
});

test('最后一版自己的几行坏了，换回来的又和缺着的样子一样：照样记成新的一版，用过的编号不再发', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await damage(env, 2);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(env.first);
  await env.check();
  assert.equal(await env.problem(), null);
  const now = (await env.buffer.snapshot(env.id)).version;
  assert.deepEqual([now, await versions(env)], [3, [[1, 'external'], [3, 'external', 1]]]);
  assert.equal((await env.write([layer('b', 'blue')])).version, 4);
  await env.buffer.restore(env.id, { version: 3, current: (await env.history()).head, actor: 'person' });
  await env.buffer.flush(env.id);
  await again(env);
  assert.equal(await env.problem(), null);
  assert.deepEqual([(await env.buffer.snapshot(env.id)).version, await env.documents()], [5, await env.at(1)]);
});

// 记录坏成说到过一个大得没边的版本号，再打开。`swap`：关着的时候外面又换上一张新图。
async function huge(t, spoil, swap = true) {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await appendFile(env.log, `${JSON.stringify(spoil)}\n`);
  const next = photo('新的');
  if (swap) await env.put(next);
  const before = await readFile(env.log);
  env.start();
  await env.open();
  return { env, next, before };
}
const TOP = Number.MAX_SAFE_INTEGER; // 再大一个就读不回来了
const saidAt = (v) => [
  ['写回标记', { type: 'written', at: 'x', hash: 'h', v }],
  ['打算写', { type: 'writing', at: 'x', hash: 'h', v }],
  ['没产生版本的提交', { type: 'operation', at: 'x', actor: 'agent', session: 's1', operation: 'o', version: v }],
  ['内容没变的写入', { b: 'b', i: 0, n: 1, actor: 'agent', session: 's1', at: 'x', path: 'layers/a', writeId: 'w', unversioned: v, named: ['layers/a'] }],
  ['没退成的撤销', { type: 'undo_passed', at: 'x', stack: 's', of: null, writeId: 'w', version: v }],
  ['一版自己', { at: 'x', actor: 'person', session: null, op: 'set', path: 'layers/a', id: 'a', before: null, after: layer('a', 'blue').data, v, b: 'huge', i: 0, n: 1 }],
];
// 哪个入口都不收，记录一个字节不多。
async function refuses(env) {
  const before = await readFile(env.log);
  const tab = { stack: 'st', origin: 'p' };
  for (const write of [
    () => env.write([layer('z', 'blue')]),
    () => env.write([layer('z', 'blue')], { actor: 'agent', checkDisk: true }),
    () => env.write([layer('z', 'blue')], { guard: true, checkDisk: true, operation: { id: 'op', request: 'r' } }),
    () => env.buffer.restore(env.id, { version: 1, actor: 'person' }),
    () => env.buffer.restore(env.id, { version: 1, actor: 'agent' }),
    ...((await env.steps(tab.stack)).undo ? [() => env.act(tab, { do: 'undo' })] : []),
  ]) await assert.rejects(write(), (error) => error.code === 'read_only' && /版本号/.test(error.message), String(write));
  await env.buffer.flush(env.id);
  assert.deepEqual(await readFile(env.log), before);
}

for (const [what, spoil] of [...saidAt(TOP), ['写回标记，比读得回来的还大', { type: 'written', at: 'x', hash: 'h', v: 1e300 }]]) {
  test(`版本号已经用到头（${what}），外面又换了图：只看不改，说得出为什么，记录一个字节不多；重开、再换图还是一样`, async (t) => {
    const { env, next, before } = await huge(t, spoil);
    const looks = async (bytes) => {
      const { problem } = await env.check();
      assert.equal(problem?.code, 'read_only');
      assert.match(problem.message, /版本号/);
      assert.equal((await env.documents())['layers/base'].key, sha256(bytes));
      await refuses(env);
      assert.deepEqual([await env.disk(), await readFile(env.log)], [bytes, before]);
    };
    await looks(next);
    const other = photo('又一张');
    await env.put(other);
    await looks(other);
    await again(env);
    await looks(other);
    await env.buffer.close();
    assert.deepEqual(await readFile(env.log), before);
  });
}

for (const [what, spoil] of saidAt(TOP - 1)) {
  test(`版本号还剩一个（${what}）：外面换的图照记，图层看得见；再往后才不收，重开还是一样`, async (t) => {
    const { env, next } = await huge(t, spoil);
    for (let i = 0; i < 2; i += 1) {
      assert.equal(await env.problem(), null);
      assert.deepEqual([(await versions(env)).at(-1), (await env.documents())['layers/base'].key], [[TOP, 'external'], sha256(next)]);
      await refuses(env);
      await again(env);
    }
  });
}

for (const [what, spoil] of [...saidAt(TOP), ['写回标记，比读得回来的还大', { type: 'written', at: 'x', hash: 'h', v: 1e300 }]]) {
  test(`版本号已经用到头（${what}），文件没换过：提着的那一版拼不出来，和缺了一截一样只看不改，记录一个字节不多`, async (t) => {
    const { env, before } = await huge(t, spoil, false), disk = await env.disk();
    for (let i = 0; i < 2; i += 1) {
      assert.equal(await env.problem(), 'read_only');
      for (const actor of ['person', 'agent']) await assert.rejects(env.write([layer('z', 'blue')], { actor }), { code: 'read_only' });
      await env.buffer.flush(env.id);
      assert.deepEqual([await env.disk(), await readFile(env.log)], [disk, before]);
      await again(env);
    }
  });
}

for (const v of [2 ** 52 - 2, TOP - 2]) {
  test(`版本号大得没边、还没到头（到头还差 ${TOP - v}）：照常能改；最后一笔没写进文件的，重启以后自己补上、欠账清掉；到了头，看得见、不收新的、重交的认得`, async (t) => {
    const { env } = await huge(t, { type: 'written', at: 'x', hash: 'h', v });
    const add = () => env.act({ stack: 'st', origin: 'p' }, { do: 'add', layer: 'b', data: { kind: 'text', at: 'n', color: '蓝', text: { t: '好', size: 2 } } }, { writeId: 'last' });
    env.desk.fail(); // 先坏着再加：不然可能已经写进去了
    const receipt = await add();
    assert.equal(receipt.version, v + 2);
    await assert.rejects(env.buffer.close());
    env.desk.fail(0);
    const had = await env.at(v + 2);
    env.start();
    await env.buffer.settleOwed();
    assert.deepEqual((await env.disk()).toString(), paint(had).toString());
    assert.deepEqual(await readdir(join(env.state, 'owed')), []);
    await env.open();
    assert.deepEqual([await env.problem(), await env.documents(), (await add()).version], [null, had, v + 2]);
    if (v + 2 < TOP) assert.equal((await env.write([layer('c', 'red')])).version, v + 3);
    else await refuses(env);
  });
}

// 回执、写回标记只增不减：同一份成品反复收到内容没变的提交，几年下来能攒到这么多。
for (const [what, line] of [
  ['没产生版本的提交', (i) => ({ type: 'operation', at: 'x', actor: 'agent', session: 's1', operation: `o${i}`, version: 2 })],
  ['内容没变的写入', (i) => ({ b: `b${i}`, i: 0, n: 1, actor: 'agent', session: 's1', at: 'x', path: 'layers/a', writeId: `w${i}`, unversioned: 2, named: ['layers/a'] })],
  ['写回标记', (i) => ({ type: 'writing', at: 'x', v: 2, hash: `h${i}` })],
]) {
  test(`记录里攒了十五万条「${what}」：照样打得开、改得了，版本号接着数`, async (t) => {
    const env = await begin(t);
    await env.write([layer('a', 'red')]);
    await env.buffer.flush(env.id);
    await env.buffer.close();
    const mark = (await lines(env, 'written')).at(-1);
    const many = Array.from({ length: 150_000 }, (_, i) => JSON.stringify(line(i)));
    await appendFile(env.log, `${[...many, JSON.stringify(mark)].join('\n')}\n`);
    env.start();
    await env.open();
    assert.deepEqual([await env.problem(), (await env.buffer.snapshot(env.id)).version], [null, 2]);
    assert.equal((await env.write([layer('b', 'blue')])).version, 3);
  });
}

for (const restart of [false, true]) {
  test(`被外面换掉的写入，编号不再认：再交一次照新的来，不拿旧回执冒充（${restart ? '重启以后' : '没重启'}）`, async (t) => {
    const env = await begin(t);
    env.desk.fail(); // 没写进文件
    await env.write([layer('a', 'red')], { writeId: 'w2' });
    if (restart) await env.buffer.close().catch(() => {});
    await env.put(photo('外面的'));
    if (restart) {
      env.start();
      await env.open();
    } else await env.check();
    const receipt = await env.write([layer('a', 'red')], { writeId: 'w2' });
    assert.equal(receipt.recorded, undefined);
    assert.equal(receipt.version, 4);
    assert.equal((await lines(env, 'conflict')).length, 1);
  });
}

test('文档里写了没交上来的编号：整批不收；交了再来就收', async (t) => {
  const env = await begin(t);
  const bytes = Buffer.from('一笔');
  const key = sha256(bytes);
  await assert.rejects(env.write([layer('b', 'blue'), layer('a', 'red', 'n', { key })]), { code: 'missing_pieces' });
  assert.deepEqual(await versions(env), [[1, 'external']]);
  assert.deepEqual(await env.matter.put(env.id, bytes), key);
  await env.write([layer('b', 'blue'), layer('a', 'red', 'n', { key })]);
  await rm(join(fileDir(env.state, env.id), 'matter', key));
  await env.write([layer('a', 'green', 'n', { key })]); // 早就在用的，丢了也不挡着改别的
});

// 一块原料的内容坏了，文件还在。
const rot = async (env, key) => writeFile(join(fileDir(env.state, env.id), 'matter', key), '坏了');

test('原料的文件在、内容坏了：和没有一样，只看不改；修好了自己回来', async (t) => {
  const env = await begin(t);
  const bytes = Buffer.from('一笔');
  const key = await env.matter.put(env.id, bytes);
  await env.write([layer('a', 'red', 'n', { key })]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await rot(env, key);
  env.start();
  await env.open();
  const { problem } = await env.buffer.snapshot(env.id);
  assert.equal(problem?.code, 'read_only');
  assert.match(problem.message, /1 块原料不在了，或者坏了/);
  await assert.rejects(env.write([layer('b', 'blue')]), { code: 'read_only' });
  await env.matter.put(env.id, bytes);
  await env.check();
  assert.equal(await env.problem(), null);
  await env.write([layer('b', 'blue')]);
});

test('开着的时候原料坏了：再写它、恢复到用它的那一版，整批不收', async (t) => {
  const env = await begin(t);
  const key = await env.matter.put(env.id, Buffer.from('一笔'));
  await env.write([layer('a', 'red', 'n', { key })]);
  await env.write([{ op: 'delete', path: 'layers/a' }]);
  await rot(env, key);
  await assert.rejects(env.write([layer('b', 'blue', 'n', { key })]), { code: 'missing_pieces' });
  await assert.rejects(env.buffer.restore(env.id, { version: 2, actor: 'person' }), { code: 'missing_pieces' });
  assert.equal((await env.history()).head, 3);
});

for (const [when, clones] of [['关着', true], ['关着', false], ['开着', true]]) {
  test(`${when}的时候原图的底坏了，磁盘上还是那张原图：先用它修好，再收改动（磁盘${clones ? '能' : '不能'}写时复制）`, async (t) => {
    const env = await begin(t, { clones });
    await env.write([layer('a', 'red')]);
    await env.write([{ op: 'delete', path: 'layers/a' }]); // 原图的底有了，磁盘上还是原图
    const key = sha256(env.first);
    if (when === '关着') await env.buffer.close();
    await rot(env, key);
    if (when === '关着') await again(env);
    assert.equal(await env.problem(), null);
    await env.write([layer('b', 'blue')]);
    assert.deepEqual(await env.matter.read(env.id, key), env.first);
    await env.buffer.flush(env.id);
    assert.equal(await env.problem(), null);
    assert.deepEqual((await env.disk()).toString(), paint(await env.at()).toString());
  });
}

test('算出来的那一格的编号写进文档：不当原料收下', async (t) => {
  const env = await begin(t);
  const key = await env.matter.make(env.id, { how: 'x', from: [], by: 1 }, Buffer.from('算出来的'));
  await assert.rejects(env.write([layer('a', 'red', 'n', { key })]), { code: 'missing_pieces' });
});

test('系统不能写时复制：打开时不留底，第一次改之前才留；那之前文件被换了，这一次不收', async (t) => {
  const env = await begin(t, { clones: false });
  const kept = () => readdir(join(fileDir(env.state, env.id), 'matter')).catch(() => []);
  assert.deepEqual(await kept(), []);
  await again(env);
  assert.equal(await env.problem(), null, '磁盘上就是它自己，不算原料没了');
  assert.deepEqual(await kept(), []);
  await env.write([layer('a', 'red')]);
  assert.deepEqual(await env.matter.read(env.id, sha256(env.first)), env.first);
  await env.put(photo('二'));
  await env.check();
  assert.deepEqual((await kept()).length, 2, '外面换上来的当场就留');
  const other = await begin(t, { clones: false });
  await other.put(photo('抢先'));
  await assert.rejects(other.write([layer('a', 'red')]), { code: 'conflict' });
  assert.equal((await other.history()).head, 1);
});

test('文件不在了、读到一半的：内存不动；同样的字节回来就好，别的字节照外面换了办', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await rename(env.file, `${env.file}.away`);
  await env.check();
  assert.equal(await env.problem(), 'missing');
  await rename(`${env.file}.away`, env.file);
  await env.check();
  assert.equal(await env.problem(), null);
  assert.equal((await env.documents())['layers/a'].color, 'red');
  await env.put(Buffer.from('PIC\n写了一半'));
  await env.check();
  assert.equal(await env.problem(), 'bad_file');
  assert.equal((await env.documents())['layers/a'].color, 'red');
  await env.put(photo('写了一半'));
  await env.check();
  assert.equal(await env.problem(), null);
  assert.equal((await versions(env)).length, 3);
});

for (const [name, code, spoil] of [
  ['换成一份读不了的', 'bad_file', (env) => env.put(Buffer.from('PIC16\n读不了的另一种图\nEND'))],
  ['删掉了', 'missing', (env) => rm(env.file)],
]) {
  test(`外面换来的一张还没记上，文件又${name}：补记上以后毛病还在，人再改也不写`, async (t) => {
    const env = await begin(t);
    const restore = failAppend(env.log);
    t.after(restore);
    await env.put(photo('甲'));
    await env.check();
    assert.equal(await env.problem(), 'log_failed');
    await spoil(env);
    const there = await env.disk().catch(() => null);
    await env.check();
    restore();
    await env.check(); // 甲补记上了
    assert.equal(await env.problem(), code);
    assert.equal(await keyOf(env), sha256(photo('甲')));
    await env.write([layer('a', 'red')]);
    await env.buffer.flush(env.id);
    assert.deepEqual((await env.disk().catch(() => null))?.toString(), there?.toString());
    assert.equal(await env.problem(), code);
    await env.put(photo('乙'));
    await env.check();
    assert.equal(await env.problem(), null);
    assert.equal(await keyOf(env), sha256(photo('乙')));
  });
}

test('一时读不出来：好了以后指纹没变也重新读，欠着的接着写', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  const { mode } = await fsp.stat(env.file);
  await fsp.chmod(env.file, 0); // 打不开，指纹（大小、修改时间）没变
  await assert.rejects(env.write([layer('b', 'blue')], { actor: 'agent', checkDisk: true }), { code: 'unavailable' });
  await env.buffer.flush(env.id);
  assert.deepEqual([await env.problem(), (await fsp.stat(env.file)).size], ['read_failed', env.first.length]);
  await fsp.chmod(env.file, mode);
  await env.check();
  assert.equal(await env.problem(), null);
  await env.buffer.flush(env.id);
  assert.deepEqual((await env.disk()).toString(), paint(await env.at(2)).toString());
});

test('批注锚着的那层被外面换没了：留着画布上的位置', async (t) => {
  const env = await begin(t);
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer });
  await env.write([layer('a', 'red')]);
  await comments.create(env.id, { anchor: 'a', label: '红的', text: '这里再亮一点', location: { layer: 'a', x: 3, y: 4 }, session: 's1' });
  await env.put(photo('外面的'));
  await env.check();
  let thread;
  for (let i = 0; i < 200 && !thread?.location.gone; i += 1) {
    [thread] = (await comments.list(env.id)).threads;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(thread.location, { layer: 'a', x: 3, y: 4, gone: true });
  assert.deepEqual(env.format.tell(thread.location), { docs: [], moves: true, gone: true, note: '大约在（3, 4）' });
});

test('viewOnly：打开照记、能批注、拒收写和恢复，外面换图重新判断', async (t) => {
  const viewOnly = { message: '这种图要另存', saveAs: true };
  const note = '存回去会变大';
  const first = photo('只看');
  const env = await begin(t, { first, flags: (bytes) => bytes.toString().includes('只看') ? { viewOnly } : { note } });
  assert.deepEqual((await env.check()).problem, { code: 'read_only', ...viewOnly });
  assert.equal((await env.history()).head, 1);
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer });
  await comments.create(env.id, { anchor: 'base', label: '原图', text: '这里', location: { layer: 'base', x: 3, y: 4 }, session: 's1' });
  await assert.rejects(env.write([layer('a', 'red')]), { code: 'read_only', message: viewOnly.message });
  assert.deepEqual(await env.buffer.restore(env.id, { version: 1, actor: 'person' }), { version: null, changed: [] }, '正是现在这一版：没有要写的');
  await env.put(photo('能改'));
  assert.deepEqual([(await env.check()).note, await env.problem()], [note, null]);
  await env.write([layer('a', 'blue')]);
  assert.equal((await env.check()).note, undefined);
  await env.put(first);
  assert.deepEqual((await env.check()).problem, { code: 'read_only', ...viewOnly });
  assert.equal((await env.history()).head, 4);
  await env.buffer.flush(env.id);
  assert.deepEqual(await env.disk(), first);
  assert.equal(env.desk.calls.length, 0);
});

test('viewOnly：重启补写按现在磁盘上的字节重算，保留欠账', async (t) => {
  const viewOnly = { message: '这种图只能看', saveAs: false };
  let restricted = false;
  const env = await begin(t, { flags: () => restricted ? { viewOnly } : {} });
  await env.write([layer('a', 'red')]);
  env.desk.fail(1);
  await assert.rejects(env.buffer.close());
  const calls = env.desk.calls.length;
  const log = await readFile(env.log);
  restricted = true;
  env.start();
  await env.buffer.settleOwed();
  assert.deepEqual((await env.check()).problem, { code: 'read_only', ...viewOnly });
  assert.equal(env.desk.calls.length, calls);
  assert.deepEqual(await readFile(env.log), log);
  assert.deepEqual(await env.disk(), env.first);
  assert.deepEqual(await readdir(join(env.state, 'owed')), [env.id]);
});

test('恢复先收下外部换图，再拒绝重放缺了一截的版本', async (t) => {
  const env = await begin(t);
  await env.write([layer('a', 'red')]);
  await env.write([layer('b', 'blue')]);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await damage(env, 2);
  env.start();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  await env.put(photo('新的'));
  await assert.rejects(env.buffer.restore(env.id, { version: 3, actor: 'person' }), { code: 'bad_file' });
  assert.equal((await env.history()).head, 4);
  assert.equal((await env.documents())['layers/b'], undefined);
});

test('收写入和恢复都先按整份图层估房间，拒绝时不留欠账', async (t) => {
  let limit = 1;
  const message = '图太大，放不下这一层';
  const roomFor = (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/')).length > limit + 1 ? message : undefined;
  const env = await begin(t, { roomFor });
  await env.write([layer('a', 'red')]);
  await env.buffer.flush(env.id);
  let log = await readFile(env.log);
  await assert.rejects(env.buffer.drafted(env.id, [layer('b', 'blue')]), { code: 'too_large', message }, '先看后写问的是同一处');
  await assert.rejects(env.write([layer('b', 'blue')]), { code: 'too_large', message });
  assert.deepEqual(await readFile(env.log), log);
  assert.deepEqual(await readdir(join(env.state, 'owed')), []);
  await env.write([{ op: 'delete', path: 'layers/a' }, layer('b', 'blue')]);
  await env.buffer.flush(env.id);
  await env.write([{ op: 'delete', path: 'layers/b' }]);
  await env.buffer.flush(env.id);
  log = await readFile(env.log);
  limit = 0;
  await assert.rejects(env.buffer.restore(env.id, { actor: 'person', version: 2 }), { code: 'too_large', message });
  assert.deepEqual(await readFile(env.log), log);
  assert.deepEqual(await readdir(join(env.state, 'owed')), []);
});

test('已经存不回去的：只删、只变轻的批照收，夹着别的整批不收', async (t) => {
  let most = 9;
  const message = '图太大', count = (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/')).length;
  const env = await begin(t, { roomFor: async (documents) => (count(documents) > most ? message : undefined), lighter: (before, after) => before?.color === 'red' && after.color === 'pink' });
  for (const id of ['a', 'b', 'c', 'd']) await env.write([layer(id, 'red')]);
  most = 2;
  const refused = { code: 'too_large', message };
  await assert.rejects(env.write([layer('a', 'blue')]), refused);
  await assert.rejects(env.write([{ op: 'delete', path: 'layers/a' }, layer('b', 'blue')]), refused);
  await assert.rejects(env.write([layer('e', 'pink')]), refused);
  await env.write([{ op: 'delete', path: 'layers/a' }]);
  await env.write([{ op: 'delete', path: 'layers/b' }, layer('c', 'pink')]);
  assert.deepEqual(Object.keys(await env.documents()).filter((path) => path.startsWith('layers/')).sort(), ['layers/base', 'layers/c', 'layers/d']);
});

test('original 先找留底；没留时核对工作文件，变化后重试三次', async (t) => {
  const env = await begin(t, { clones: false });
  const key = sha256(env.first);
  assert.equal(await env.matter.hold(env.id, key), null);
  let attempts = 0;
  const answer = await env.buffer.original(env.id, key, async (path) => {
    assert.equal(path, env.file);
    if (attempts++ === 0) {
      await env.put(photo('换过'));
      await env.put(env.first);
      throw new Error('第一次读被打断');
    }
    return readFile(path);
  });
  assert.deepEqual(answer, env.first);
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(env.buffer.original(env.id, key, async () => {
    attempts += 1;
    await env.put(env.first);
  }), { code: 'conflict' });
  assert.equal(attempts, 3);
  await env.matter.put(env.id, env.first);
  await env.put(photo('换过'));
  const retained = await env.buffer.original(env.id, key, async (path) => {
    assert.notEqual(path, env.file);
    return readFile(path);
  });
  assert.deepEqual(retained, env.first);
});

test('original 不把另一张照片或坏掉的原料交给调用方', async (t) => {
  const env = await begin(t);
  const key = sha256(env.first);
  await writeFile(join(fileDir(env.state, env.id), 'matter', key), '原料坏了');
  assert.equal(await env.buffer.original(env.id, key, (path) => path), env.file);
  await env.put(photo('另一张'));
  await assert.rejects(env.buffer.original(env.id, key, () => assert.fail('不能读另一张')), { code: 'bad_file' });
});
