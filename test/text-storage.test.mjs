// 文本版本存成差异（blobs.mjs）和缓存按字节设上限（buffer.mjs）。见 docs/module-api.md 第 3、5 节。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BLOB_BYTES, BlobRef, MAX_CHAIN, applySplices, blobStore, forgetBlobs } from '../plugin/lib/blobs.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { splices } from '../plugin/lib/text/splices.mjs';
import { mockCoda, request, setup, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { piece, mutate } from './support/text-edits.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';
import { SAMPLE_FILE, readText } from './support/text-sample.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const long = (label = '') => `${label}${Array.from({ length: 120 }, (_, n) => `第 ${n} 行：缓冲层把文件当整份文字处理。`).join('\n')}\n`;

// 换了成员的对照格式：.md 已经正式登记，同一扩展名取最先登记的那个，所以另用一个扩展名。
const variant = (diffText) => ({ ...markdownFormat, extensions: ['.variant'], diffText });

/** 用格式 `format` 起一套：工作目录里一份 `name`，回答打开的缓冲层、服务和常用的小函数。 */
async function start(t, { format = markdownFormat, name = 'notes.md', content = long(), ...options } = {}) {
  const unregister = registerFormat(format);
  t.after(unregister);
  const env = await setup();
  const file = join(env.workspace, name);
  await writeFile(file, content);
  const buffers = [];
  t.after(() => Promise.all(buffers.map((one) => one.close().catch(() => {}))));
  const world = { ...env, file, name, format, unregister };
  world.open = async () => {
    await world.buffer?.close();
    forgetBlobs(); // 像另一个进程：读写都从盘上来
    world.buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS, ...options });
    buffers.push(world.buffer);
    world.handler = filesHandler(world.buffer, createComments({ host: env.mock.host, state: env.state, buffer: world.buffer }), env.state);
    world.id = (await world.buffer.open({ session: 's1', path: name })).id;
    return world;
  };
  world.svc = async (method, path, body) => (await request(world.handler, method, path, body)).json();
  world.text = async () => (await world.buffer.snapshot(world.id)).documents[0].data.text;
  world.set = (text, more = {}) => world.buffer.write(world.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1', ...more });
  world.blobs = async () => {
    const dir = join(env.state, 'files', world.id, 'blobs');
    const names = await readdir(dir).catch(() => []);
    return { dir, full: names.filter((one) => /^[0-9a-f]{64}$/.test(one)), delta: names.filter((one) => one.endsWith('.delta')) };
  };
  /** 版本 v 的全文，从盘上读。 */
  world.at = async (v) => {
    forgetBlobs();
    return (await stateAt(env.state, world.id, v)).get(TEXT_PATH).text;
  };
  return world.open();
}

test('差异的切法：任意两份文字，套上 splices 得到原样；改隔得远的几处分成几段', () => {
  const rng = random(3);
  let base = long();
  const earlier = [base];
  for (let n = 0; n < 1500; n += 1) {
    const next = mutate(rng, base, earlier);
    assert.equal(applySplices(base, splices(base, next)), next, `第 ${n} 步`);
    earlier.push(next);
    base = next;
  }
  const big = long().repeat(4);
  const two = `甲${big}乙`;
  const parts = splices(big, two);
  assert.equal(applySplices(big, parts), two);
  assert.equal(parts.length, 2);
  assert.ok(JSON.stringify(parts).length < 40, '中间没改的不记');
  for (const bad of [[[1, 0, '']], [[0, big.length + 1, '']], [[5, 6, ''], [0, 1, '']], [[0, 1, 7]]]) assert.throws(() => applySplices(big, bad), /写法不对/);
});

test('连着打字只存差异：占用跟着改动走，每一版读回来和当时的全文一样', async (t) => {
  const world = await start(t, { content: long().repeat(3) }); // 够大：60 次差异加起来还不到全文大小
  let text = await world.text();
  const seen = new Map([[1, text]]);
  for (let n = 0; n < 60; n += 1) {
    text = `${text.slice(0, 500)}字${n}${text.slice(500)}`;
    seen.set((await world.set(text)).version, text);
  }
  const { dir, full, delta } = await world.blobs();
  assert.equal(full.length, 1, '只有打开时那一份全文');
  assert.equal(delta.length, 60);
  const bytes = (await Promise.all(delta.map(async (name) => (await stat(join(dir, name))).size))).reduce((a, b) => a + b, 0);
  assert.ok(bytes < 60 * 300, `差异合计 ${bytes} 字节`);
  for (const [v, expected] of seen) assert.equal(await world.at(v), expected, `版本 ${v}`);
  // 不存差异的格式照旧：每版一份全文（上面对比用的基线）。
  const plain = await start(t, { format: { ...textFormat, diffText: undefined }, name: 'plain.fake.txt' });
  await plain.set(`${long()}一`);
  assert.deepEqual([(await plain.blobs()).full.length, (await plain.blobs()).delta.length], [2, 0]);
});

// 同一串随机操作：人打字删改、助手写、一批写两次、外部程序改文件、恢复旧版本、关掉重开。回答每个版本当时的全文。
async function play(world, seed, steps) {
  const rng = random(seed);
  const seen = new Map();
  const earlier = [await world.text()];
  const note = async () => {
    const snapshot = await world.buffer.snapshot(world.id);
    const { text } = snapshot.documents[0].data;
    seen.set(snapshot.version, text);
    earlier.push(text);
    return text;
  };
  let text = await note();
  for (let n = 0; n < steps; n += 1) {
    const kind = rng.int(20);
    if (kind === 0) {
      if (rng.int(2) === 0) await world.buffer.flush(world.id); // 另一半：和还没写回的打字合并
      await writeFile(world.file, mutate(rng, text, earlier));
      await world.buffer.open({ session: 's1', path: world.name });
    } else if (kind === 1 && seen.size > 2) {
      await world.buffer.restore(world.id, { version: 1 + rng.int(Math.max(...seen.keys())), actor: 'person', session: 's1' });
    } else if (kind === 2) {
      await world.open();
    } else if (kind === 3) {
      const first = mutate(rng, text, earlier);
      await world.buffer.write(world.id, [first, mutate(rng, first, earlier)].map((value) => ({ op: 'set', path: TEXT_PATH, data: { text: value } })), { actor: 'person', session: 's1' });
    } else {
      await world.set(mutate(rng, text, earlier), kind === 4 ? { actor: 'agent', session: 's2' } : {});
    }
    text = await note();
  }
  return seen;
}

for (const [format, name] of [[markdownFormat, 'notes.md'], [textFormat, 'notes.fake.txt']]) {
  test(`随机性质（${format.name}）：任意一串改动之后，任意一版还原出来都等于当时的全文`, async (t) => {
    let deltas = 0;
    for (const seed of [1, 2, 3, 4]) {
      const world = await start(t, { format, name });
      const seen = await play(world, seed, 70);
      await world.open();
      const history = await readHistory(world.state, world.id);
      for (const { v } of history.versions) {
        assert.ok(seen.has(v), `种子 ${seed}：版本 ${v} 没记下`);
        assert.equal(await world.at(v), seen.get(v), `种子 ${seed} 版本 ${v}`);
      }
      deltas += (await world.blobs()).delta.length;
    }
    assert.ok(deltas > 60, `这串操作里要有足够多的差异（${deltas}）`);
  });
}

test('versions、version、compare、restore 的结果和每版存全文时一样', async (t) => {
  const run = async (diffText, seed) => {
    const world = await start(t, { format: variant(diffText), name: 'notes.variant' });
    await play(world, seed, 60);
    await world.open();
    const out = await readText(world.svc, world.id);
    const states = new Map();
    for (let v = 1; v <= out.current; v += 1) states.set(v, await stateAt(world.state, world.id, v));
    const rng = random(seed);
    out.compare = Array.from({ length: 30 }, () => markdownFormat.compareForAgent(states.get(1 + rng.int(out.current)), states.get(1 + rng.int(out.current))));
    out.summaries = groupVersions(await readHistory(world.state, world.id)).map(({ at, first, ...group }) => group);
    out.versions = out.versions.map(({ at, first, ...group }) => group);
    const { delta } = await world.blobs();
    await world.buffer.close();
    world.unregister(); // 同一扩展名取最先登记的：下一轮要换上另一个
    return { out, delta: delta.length };
  };
  for (const seed of [11, 12]) {
    const plain = await run(undefined, seed);
    const stored = await run(splices, seed);
    assert.equal(plain.delta, 0);
    assert.ok(stored.delta > 10);
    assert.deepEqual(stored.out, plain.out, `种子 ${seed}`);
  }
});

test(`隔一段存一份全文：一条链最多 ${MAX_CHAIN} 份差异`, async (t) => {
  const world = await start(t, { content: long().repeat(12) }); // 够大：按链长、不按累计大小换全文
  let text = await world.text();
  const seen = new Map();
  for (let n = 0; n < MAX_CHAIN + 40; n += 1) {
    text = `${n}.${text}`;
    seen.set((await world.set(text)).version, text);
  }
  const { dir, full, delta } = await world.blobs();
  assert.equal(full.length, 2);
  const depths = await Promise.all(delta.map(async (name) => JSON.parse(await readFile(join(dir, name), 'utf8')).depth));
  assert.equal(Math.max(...depths), MAX_CHAIN);
  for (const v of [2, MAX_CHAIN, MAX_CHAIN + 1, MAX_CHAIN + 2, MAX_CHAIN + 3, MAX_CHAIN + 41]) assert.equal(await world.at(v), seen.get(v), `版本 ${v}`);
});

test('差异加起来超过全文大小就存全文：小文件的链短', async (t) => {
  const world = await start(t);
  let text = await world.text();
  for (let n = 0; n < 40; n += 1) {
    text = `${text.slice(0, 100)}${String.fromCharCode(0x4e00 + n).repeat(300)}${text.slice(400)}`; // 每次都换掉一大段
    await world.set(text);
  }
  const { full, delta } = await world.blobs();
  assert.ok(full.length > 3 && delta.length > 20, `全文 ${full.length}、差异 ${delta.length}`);
});

test('外部改动和没存回的打字合并：记下的文件样子也只存差异', async (t) => {
  const world = await start(t);
  const text = await world.text();
  await world.set(`打的字\n${text}`); // 没写回
  const theirs = `${text}外部加的\n`;
  await writeFile(world.file, theirs);
  await world.buffer.snapshot(world.id, { checkDisk: true });
  assert.equal(await world.text(), `打的字\n${theirs}`);
  const { full, delta } = await world.blobs();
  assert.equal(full.length, 1, '只有打开时那一份全文');
  assert.equal(delta.length, 3, '打字、合并结果、文件里的样子');
  forgetBlobs();
  assert.equal(await blobStore(world.state, world.id).resolve(new BlobRef(sha256(theirs))), theirs);
});

test('链上坏了一环：靠它的那几版回答 bad_file，列表、别的版本照常；再写出同样的内容就修好', async (t) => {
  const world = await start(t);
  const texts = [await world.text()];
  for (let n = 1; n <= 6; n += 1) {
    texts.push(`${texts.at(-1)}第 ${n} 次\n`);
    await world.set(texts.at(-1));
  }
  await world.set(piece(random(5), 4000)); // 整份换掉：这一版存全文
  const rewritten = await world.text();
  await world.set(`${rewritten}之后`);
  await world.buffer.close();
  const { dir } = await world.blobs();
  const broken = join(dir, `${sha256(texts[3])}.delta`); // 版本 4
  const good = await readFile(broken, 'utf8');
  const expectBad = async (v, pattern) => {
    forgetBlobs();
    await assert.rejects(stateAt(world.state, world.id, v), (error) => error.code === 'bad_file' && pattern.test(error.message), `版本 ${v}`);
  };
  for (const [damage, pattern] of [
    [() => writeFile(broken, good.replace('第 3 次', '第 9 次')), /内容对不上它的哈希/],
    [() => writeFile(broken, '{"base":'), /读不了/],
    [() => writeFile(broken, good.replace(/"splices":.*}$/, '"splices":[[9,1,""]]}')), /还原不出来/],
    [() => writeFile(broken, JSON.stringify({ ...JSON.parse(good), base: sha256(texts[3]) })), /成了环/],
    [() => rm(broken), /不在了/],
  ]) {
    await damage();
    for (const v of [4, 5, 7]) await expectBad(v, pattern);
    for (const v of [1, 3]) assert.equal(await world.at(v), texts[v - 1]);
    assert.equal(await world.at(9), `${rewritten}之后`, '下一份全文之后的照常');
    assert.equal(groupVersions(await readHistory(world.state, world.id)).length > 0, true);
  }
  // 再写出版本 4 那样的内容：盘上补一份全文，靠它的几版一起好了。
  await world.open();
  await world.set(texts[3]);
  assert.equal((await world.blobs()).full.includes(sha256(texts[3])), true);
  for (const [n, expected] of texts.entries()) assert.equal(await world.at(n + 1), expected);
});

test('链底的全文丢了：接着写不往断了的链上接，改之前的那一版顺手补回全文', async (t) => {
  const world = await start(t);
  const first = await world.text();
  await world.set(`${first}一`);
  await world.buffer.close();
  await rm(join((await world.blobs()).dir, sha256(first)));
  await world.open();
  await world.set(`${first}一二`);
  assert.equal(await world.at(3), `${first}一二`);
  assert.equal(await world.at(2), `${first}一`); // 这次写入的 before 就是它：内存里有，补一份全文
  await assert.rejects(world.at(1), { code: 'bad_file' });
});

test('格式给的差异算错或抛错：存全文，读回来不受影响', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const diffText of [() => [[0, 0, '错的']], () => { throw new Error('算不出来'); }, () => null]) {
    const world = await start(t, { format: variant(diffText), name: 'notes.variant' });
    const next = `${await world.text()}一`;
    await world.set(next);
    assert.deepEqual((await world.blobs()).delta, []);
    assert.equal(await world.at(2), next);
    await world.buffer.close();
    world.unregister(); // 下一轮换另一个坏的 diffText
  }
});

test('每版存全文的旧状态目录照样读得出、一字不差；接着写的差异接在旧的全文上', async (t) => {
  const sample = fileURLToPath(new URL('./fixtures/state-text-full/', import.meta.url));
  const expected = JSON.parse(await readFile(join(sample, 'expected.json'), 'utf8'));
  t.after(registerFormat(markdownFormat));
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const id = sha256(`${workspace}\0${SAMPLE_FILE}`).slice(0, 24);
  await cp(join(sample, SAMPLE_FILE), join(workspace, SAMPLE_FILE));
  await mkdir(join(state, 'files'), { recursive: true });
  await cp(join(sample, 'state'), join(state, 'files', id), { recursive: true });
  const meta = join(state, 'files', id, 'meta.json');
  await writeFile(meta, (await readFile(meta, 'utf8')).replace('<WORKSPACE>', () => JSON.stringify(workspace).slice(1, -1)).replace(expected.id, id));
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const buffer = createBuffer({ host, state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const handler = filesHandler(buffer, createComments({ host, state, buffer }), state);
  const svc = async (method, path, body) => (await request(handler, method, path, body)).json();
  forgetBlobs();
  await buffer.open({ session: 's1', path: SAMPLE_FILE });
  const { id: generated, ...before } = expected;
  assert.deepEqual(await readText(svc, id), before);

  let { text } = (await buffer.snapshot(id)).documents[0].data;
  const added = new Map();
  for (let n = 0; n < 60; n += 1) { // 越过第 50 版的快照
    text = `${text}接着写 ${n}\n`;
    added.set((await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1' })).version, text);
  }
  forgetBlobs();
  for (const [v, value] of added) assert.equal((await stateAt(state, id, v)).get(TEXT_PATH).text, value);
  const names = await readdir(join(state, 'files', id, 'blobs'));
  assert.ok(names.some((name) => name.endsWith('.delta')));
  const after = await readText(svc, id);
  for (let v = 1; v <= before.current; v += 1) assert.deepEqual(after.each[v], before.each[v], `版本 ${v}`);
});

test('随机在任一处掐断进程：重启后回过回执的版本一个不少，之后接着写也读得出', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  await writeFile(join(env.workspace, 'notes.md'), long());
  const child = fileURLToPath(new URL('./support/crash-random-text.mjs', import.meta.url));
  const acked = new Map(); // 版本号 → 回执里的哈希
  for (let round = 0; round < 16; round += 1) {
    const died = await promisify(execFile)(process.execPath, [child, env.state, env.workspace, String(100 + round)], { maxBuffer: 1024 * 1024 }).catch((error) => error);
    assert.equal(died.signal, 'SIGKILL', died.stderr);
    for (const line of died.stdout.split('\n').filter(Boolean).map((one) => JSON.parse(one))) if (line.version) acked.set(line.version, line.hash);
  }
  forgetBlobs();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
  const history = await readHistory(env.state, id);
  assert.ok(acked.size > 50, `回执太少（${acked.size}）`);
  let latest;
  for (const { v } of history.versions) {
    const data = (await stateAt(env.state, id, v)).get(TEXT_PATH); // 每一版都读得出、哈希对得上
    if (acked.has(v)) assert.equal(sha256(JSON.stringify(data)), acked.get(v), `版本 ${v}`);
    latest = data;
  }
  for (const v of acked.keys()) assert.ok(history.versions.some((version) => version.v === v), `版本 ${v} 丢了`);
  assert.deepEqual((await buffer.snapshot(id)).documents[0].data, latest);
  await buffer.flush(id);
  assert.equal(await readFile(join(env.workspace, 'notes.md'), 'utf8'), latest.text);
});

test('打字和外部改动交错时随机掐进程：两边落定过的内容重启后都在文件里', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, long());
  const child = fileURLToPath(new URL('./support/crash-external-text.mjs', import.meta.url));
  const marks = [];
  for (let round = 0; round < 16; round += 1) {
    const died = await promisify(execFile)(process.execPath, [child, env.state, env.workspace, String(200 + round)], { maxBuffer: 1024 * 1024 }).catch((error) => error);
    assert.equal(died.signal, 'SIGKILL', died.stderr);
    marks.push(...died.stdout.split('\n').filter(Boolean).map((one) => JSON.parse(one)));
  }
  forgetBlobs();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
  await buffer.flush(id);
  const lines = new Set((await readFile(file, 'utf8')).split('\n'));
  assert.ok(marks.length > 50, `记号太少（${marks.length}）`);
  assert.deepEqual(marks.filter((mark) => !lines.has(mark)), []);
  for (const { v } of (await readHistory(env.state, id)).versions) await stateAt(env.state, id, v); // 每一版都读得出
});

// 上面那条子进程的人那一侧要带 ifMatch 的原因，不靠时机地走一遍：取快照不进队列，合并还在读文件时拿到的是旧内容。
test('外部改动合并在途时按旧内容整份写：带 ifMatch 回 conflict，外部加的行不丢', async (t) => {
  const world = await start(t, { content: '原文\n', watchDelayMs: 60_000 }); // 只有下面这次核对会合并
  await writeFile(`${world.file}.external`, '原文\n外部加的\n');
  await rename(`${world.file}.external`, world.file);
  const merging = world.buffer.snapshot(world.id, { checkDisk: true });
  const [old] = (await world.buffer.snapshot(world.id)).documents;
  assert.equal(old.data.text, '原文\n', '合并还没完');
  await assert.rejects(world.buffer.write(world.id, [{ op: 'set', path: TEXT_PATH, data: { text: `打的字\n${old.data.text}` }, ifMatch: old.sha256 }], { actor: 'person', session: 's1' }), { code: 'conflict' });
  await merging;
  await world.buffer.flush(world.id);
  assert.equal(await readFile(world.file, 'utf8'), '原文\n外部加的\n');
});

// 连上事件流，回答收到的事件（不含 ping）。
async function events(world, position) {
  const received = [];
  const off = await world.buffer.connect(world.id, position, { send: (event) => event.type !== 'ping' && received.push(event), end: () => {} });
  return { received, off };
}

test('事件缓存按字节设上限：接不上的收到 reset；一条就超过上限的不留，在看的视图照样收到', async (t) => {
  const size = Buffer.byteLength(long());
  const world = await start(t, { keepEventBytes: size * 3.5 });
  const { epoch } = await world.buffer.snapshot(world.id);
  const live = await events(world, {});
  for (let n = 0; n < 8; n += 1) await world.set(`${long()}${n}`);
  const { seq } = await world.buffer.snapshot(world.id);
  assert.equal(seq, 8);
  assert.equal(live.received.filter((event) => event.type === 'change').length, 8);
  const types = async (since) => {
    const { received, off } = await events(world, { epoch, since });
    off();
    return received.map((event) => event.type);
  };
  assert.deepEqual(await types(0), ['reset']);
  assert.deepEqual(await types(5), ['change', 'change', 'change']);
  assert.deepEqual(await types(4), ['reset']);

  await world.set(long().repeat(5)); // 一条就超过上限
  assert.equal(live.received.at(-1).changes[TEXT_PATH].text.length, long().repeat(5).length);
  assert.deepEqual(await types(8), ['reset']);
  assert.deepEqual(await types(9), [], '取了快照按它的位置连，不会再收到 reset');
  await world.set('短');
  assert.deepEqual(await types(9), ['change']);
  live.off();
});

test('回执超过字节上限只丢读得回来的文档：同一个 writeId 重交仍回原来的结果，不再执行', async (t) => {
  const world = await start(t, { keepReceiptBytes: 0 });
  const texts = ['一', '二', '三'].map((label) => long(label));
  const receipts = [];
  for (const [n, text] of texts.entries()) receipts.push(await world.set(text, { writeId: `w${n}` }));
  const again = (n) => world.set('不该执行', { writeId: `w${n}` });
  const originals = receipts.map((receipt) => JSON.stringify(receipt));
  assert.equal(receipts[0].documents[TEXT_PATH].text, texts[0], '第一次交出去的回执没被改');
  for (const n of [2, 0, 1]) assert.equal(JSON.stringify(await again(n)), originals[n], `w${n}`); // 现在的（w2）和版本记录里的（w0、w1）
  forgetBlobs();
  assert.equal(JSON.stringify(await again(0)), originals[0]);
  assert.equal(await world.text(), texts[2]);
  assert.equal((await readHistory(world.state, world.id)).head, 4);

  // 读不回来时报错，不交错的内容。
  const { dir } = await world.blobs();
  await rm(join(dir, `${sha256(texts[0])}.delta`));
  forgetBlobs();
  await assert.rejects(again(0), (error) => error.code === 'bad_file' && /已经写进去了（版本 2）/.test(error.message));
});

test('白板的回执丢掉文档后重交：几个文档、删除、只在内存里的文档都和原来一样', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS, keepReceiptBytes: 0 });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const image = `data:image/png;base64,${'A'.repeat(BLOB_BYTES * 2)}`;
  const writes = [
    { op: 'set', path: 'elements/p1', data: { type: 'image', x: 0, y: 800, w: 200, h: 150, src: image } },
    { op: 'update', path: 'elements/e4', patch: { text: '改过' } },
    { op: 'delete', path: 'elements/e11' },
    { op: 'set', path: 'board/inks', data: { strokes: ['只在内存里'] } },
  ];
  const first = JSON.stringify(await buffer.write(id, writes, { actor: 'person', session: 's1', writeId: 'w' }));
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '又改了' } }, { op: 'delete', path: 'elements/p1' }], { actor: 'person', session: 's1' });
  assert.equal(JSON.stringify(await buffer.write(id, writes, { actor: 'person', session: 's1', writeId: 'w' })), first);
});

test('白板不存差异', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  for (const text of ['甲', '乙']) await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: text.repeat(3000) } }], { actor: 'person', session: 's1' });
  const names = await readdir(join(env.state, 'files', id, 'blobs'));
  assert.equal(names.length, 2);
  assert.ok(names.every((name) => !name.endsWith('.delta')));
  assert.equal((await blobStore(env.state, id).resolve(new BlobRef(sha256('乙'.repeat(3000))))).length, 3000);
});
