// 条目的最后一轮边界情况：回退再升级后的编号、列条目读到的状态、文件不在时的归属事实、账结构不对、thread 入参的宽容。docs/module-api.md 第 10、11 节。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { parseItem } from '../plugin/lib/items.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { assertShape, defer, handOut, onElement, roundsOf, settle, versionOf, versionsOf, writeText, lettersTold } from './support/items.mjs';
import { workspaceOf } from './support/mock-coda.mjs';

const BARE_RESULT = ['written', 'seq', 'hashes', 'version', 'operation'];
// 关掉模块、改状态目录里的东西、重新起一套（同一份状态和工作目录）。
async function restart(t, env, mutate = async () => {}, options = {}) {
  await env.buffer.close();
  await mutate();
  const again = await startEnv({ lib: await loadLib(), workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace), s2: workspaceOf(env.workspace), s3: workspaceOf(env.workspace) }, ...options });
  t.after(() => again.buffer.close().catch(() => {}));
  return again;
}
const ledgerFile = (env) => join(env.state, 'files', env.id, 'comments.json');

test('1. 回退再升级后再次交出：新的一轮编号不重复版本记录里这个线程出现过的编号；新信是 #2，已交出，版本点为空，旧的 #1 继续按悬空编号处理', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  await writeText(env, '旧交办已经写入', { item: `${thread.id}#1` });
  await env.buffer.flush(env.id);
  // 旧版本保存批注时只写 { rev, threads }，把 rounds 丢了。
  const again = await restart(t, env, async () => {
    const stored = JSON.parse(await readFile(ledgerFile(env), 'utf8'));
    delete stored.rounds;
    await writeFile(ledgerFile(env), JSON.stringify(stored));
  });
  assert.deepEqual((await again.comments.items(again.id)).items, []);
  await assert.rejects(writeText(again, '不能写', { item: `${thread.id}#1` }), { code: 'not_found' });
  await again.comments.send(again.id, thread.id, { session: 's1', to: 's2' });
  const items = (await again.comments.items(again.id)).items;
  assert.deepEqual(items.map((one) => [one.item, one.state, one.versionPoint, one.startedAt]), [[`${thread.id}#2`, 'delivered', null, null]]);
  assert.deepEqual(lettersTold(again).at(-1).items, [`${thread.id}#2`]);
  assert.equal(items[0].base, await versionOf(again));
  // 新收件人还没写过东西：无编号写入不推断到它；旧的 #1 在版本记录里照常出现。
  const loose = await writeText(again, '新信尚未开工时的无编号写入', { session: 's2' });
  assert.deepEqual(Object.keys(loose), [...BARE_RESULT, 'touchedAnchors']);
  assert.ok((await versionsOf(again)).some((line) => line.item === `${thread.id}#1`));
  // 再往后：第 3 轮仍然不重复。
  await writeText(again, '开始 #2', { item: `${thread.id}#2`, session: 's2' });
  await again.comments.reply(again.id, thread.id, '再追问');
  await again.comments.send(again.id, thread.id, { session: 's1' });
  assert.deepEqual((await roundsOf(again, thread)).map((one) => one.round), [2, 3]);
});

test('2. 列条目的回答是某个真实时刻的状态：读账和读版本事实之间别的操作插进来，也不会读到「处理中、版本点 2」这种从未存在过的组合', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const item = `${thread.id}#1`;
  const entered = defer();
  const resume = defer();
  const real = env.buffer.itemVersions.bind(env.buffer);
  env.buffer.itemVersions = async (...args) => {
    entered.resolve();
    await resume.promise;
    return real(...args);
  };
  const reading = env.comments.items(env.id);
  await Promise.race([entered.promise, settle()]); // 读版本事实要是经过缓冲层，就停在这里；不经过就不会进来
  // 条目还没开始就被结束，再用完整编号补写出版本 2：先后做的两件事，和读取并发。
  const ending = env.call('reply', { file: FILE, thread: item, text: '还没改就结束', result: 'done' });
  const writing = ending.then(() => writeText(env, '结束后明确归属', { item }));
  await settle();
  resume.resolve();
  const [{ items }] = await Promise.all([reading, ending, writing]);
  const seen = [items[0].state, items[0].versionPoint];
  assert.ok([['delivered', null], ['done', null], ['done', 2]].some((one) => one.join() === seen.join()), `读到的组合 ${seen} 从未存在过`);
  assert.deepEqual([(await roundsOf(env, thread))[0].state, (await roundsOf(env, thread))[0].versionPoint], ['done', 2]);
});

test('3. 白板文件被移走后冷启动：列条目照样给出版本记录里的归属事实（处理中、版本点 2），不把读不到文件折成「没有归属」', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  await writeText(env, '条目改动', { item: `${thread.id}#1` });
  await env.buffer.flush(env.id);
  const again = await restart(t, env, () => rename(env.file, `${env.file}.saved`), { open: false });
  again.id = env.id;
  const [one] = (await again.comments.items(again.id)).items;
  assertShape(one, { item: `${thread.id}#1`, state: 'processing', versionPoint: 2 });
  assert.ok(one.startedAt);
  assert.equal((await again.call('versions', { file: FILE })).versions.find((line) => line.item)?.item, `${thread.id}#1`, '版本列表本来就读得到');
  await rename(`${env.file}.saved`, env.file);
});

const SHAPES = {
  空对象: '{}',
  数组: '[]',
  null: 'null',
  线程不是数组: '{"rev":1,"threads":{}}',
  rev不是整数: '{"rev":"1","threads":[]}',
  线程缺编号: '{"rev":1,"threads":[{"messages":[]}]}',
  账不是对象: '{"rev":1,"threads":[],"rounds":[]}',
  账里的轮次不是数组: '{"rev":1,"threads":[],"rounds":{"t-a":{}}}',
  轮次缺信: '{"rev":1,"threads":[],"rounds":{"t-a":[{"round":1,"base":1,"end":null}]}}',
};
for (const [name, text] of Object.entries(SHAPES)) {
  test(`4. 条目账是合法 JSON 但结构不对（${name}）：不带 item 的写入照常写、结果逐字相同；带 item 的拒绝（unavailable），什么都不写`, async (t) => {
    const env = await baselineEnv(t);
    await writeFile(ledgerFile(env), text);
    const plain = await writeText(env, '普通写');
    assert.deepEqual(Object.keys(plain), BARE_RESULT);
    assert.equal(plain.written, true);
    const before = { version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents };
    await assert.rejects(writeText(env, '带编号', { item: 't-aaaaaaaaaaaa#1' }), { code: 'unavailable', effects: 'none', message: /批注记录.*读不了/ });
    assert.deepEqual({ version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents }, before);
  });
}

test('5. thread 入参只有整串严格形如 <线程编号>#<十进制数字> 才当条目编号；首尾空格、全空白一个字符都不动，按原来的方式匹配线程（报找不到，不读到线程、不写回复、不关闭线程）', async (t) => {
  const env = await baselineEnv(t);
  const thread = await env.comments.create(env.id, onElement(['e3'], '从未交出过'));
  const before = await env.comments.thread(env.id, thread.id);
  const bad = [' ', '  ', ` ${thread.id}`, `${thread.id} `, ` ${thread.id} `, `${thread.id}#1 `, ` ${thread.id}#1`, `${thread.id} #1`, `${thread.id}#`, `#1`, `${thread.id}#1#2`, `${thread.id}#٣`];
  for (const value of bad) {
    for (const [operation, input] of [['threads', {}], ['reply', { text: '普通回复' }], ['reply', { text: '带结果', result: 'done' }], ['resolve', {}]]) {
      await assert.rejects(env.call(operation, { file: FILE, thread: value, ...input }), { code: 'not_found', message: `没有这个编号，核对一下是不是抄错了（${parseItem(value).thread}）` }, `${operation} ${JSON.stringify(value)}`);
    }
  }
  assert.deepEqual(await env.comments.thread(env.id, thread.id), before, '没读到线程、没写回复、没关闭线程');
  // write 的 item 同样不宽容。
  for (const item of [` ${thread.id}#1`, `${thread.id}#1 `, ' ', `${thread.id} `]) {
    await assert.rejects(writeText(env, 'x', { item }), { code: 'not_found', effects: 'none' }, JSON.stringify(item));
  }
  // 严格形状照常：完整编号、线程编号。
  assert.equal((await env.call('threads', { file: FILE, thread: `${thread.id}#1` })).thread.id, thread.id);
  assert.equal((await env.call('threads', { file: FILE, thread: thread.id })).thread.id, thread.id);
  // 解析函数：没匹配上的整串原样当线程编号，不去空格。
  assert.deepEqual(parseItem(` ${thread.id}#1`), { thread: ` ${thread.id}#1`, round: null });
  assert.deepEqual(parseItem('  '), { thread: '  ', round: null });
  assert.deepEqual(parseItem('t-a#12'), { thread: 't-a', round: 12 });
  assert.throws(() => parseItem(''), { code: 'invalid' });
});

// ---- 条目账 rounds 每一层的结构校验 ----
const AT = '2026-12-16T08:00:00.000Z';
const THREAD = { id: 't-0123456789ab', anchor: '', label: '手写的账', location: {}, status: 'open', messages: [{ id: 'm-0123456789ab', author: { kind: 'person', name: '我' }, text: '手写的账', at: AT }] };
const goodLetter = (extra = {}) => ({ letter: 'l-0123456789ab', from: 's1', to: 's1', at: AT, ...extra });
const goodRound = (n, extra = {}) => ({ round: n, base: 1, letters: [goodLetter()], end: null, ...extra });
const ledgerOf = (rounds) => JSON.stringify({ rev: 3, threads: [THREAD], rounds: { [THREAD.id]: rounds } });
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

// 每一项：名字、把一轮（或一组轮次）弄坏之后的 rounds。
const CORRUPT = {
  '信缺 from': [goodRound(1, { letters: [without(goodLetter(), 'from')] })],
  'from 不是字符串（数字）': [goodRound(1, { letters: [goodLetter({ from: 5 })] })],
  'from 是 null': [goodRound(1, { letters: [goodLetter({ from: null })] })],
  '信缺 to': [goodRound(1, { letters: [without(goodLetter(), 'to')] })],
  'to 不是字符串': [goodRound(1, { letters: [goodLetter({ to: ['s1'] })] })],
  '信缺 letter': [goodRound(1, { letters: [without(goodLetter(), 'letter')] })],
  'letter 不是字符串': [goodRound(1, { letters: [goodLetter({ letter: 7 })] })],
  '信缺 at': [goodRound(1, { letters: [without(goodLetter(), 'at')] })],
  'at 不是字符串': [goodRound(1, { letters: [goodLetter({ at: 1765872000000 })] })],
  '第二封信缺 from': [goodRound(1, { letters: [goodLetter(), without(goodLetter({ letter: 'l-aaaaaaaaaaaa' }), 'from')] })],
  '信不是对象': [goodRound(1, { letters: ['l-0123456789ab'] })],
  'letters 是空数组': [goodRound(1, { letters: [] })],
  'letters 不是数组': [goodRound(1, { letters: goodLetter() })],
  'round 不是正整数': [goodRound(0)],
  'round 是小数': [goodRound(1.5)],
  'base 是字符串': [goodRound(1, { base: '1' })],
  '缺 base': [without(goodRound(1), 'base')],
  '缺 end': [without(goodRound(1), 'end')],
  'end 不是对象': [goodRound(1, { end: 'done' })],
  'end.state 不认识': [goodRound(1, { end: { state: 'processing', at: AT, reason: null, inferred: false } })],
  '缺 end.at': [goodRound(1, { end: { state: 'done', reason: null, inferred: false } })],
  'end.at 不是字符串': [goodRound(1, { end: { state: 'done', at: 5, reason: null, inferred: false } })],
  'end.reason 不是 null 或字符串': [goodRound(1, { end: { state: 'failed', at: AT, reason: 5, inferred: false } })],
  '缺 end.reason': [goodRound(1, { end: { state: 'failed', at: AT, inferred: false } })],
  'end.inferred 不是布尔': [goodRound(1, { end: { state: 'done', at: AT, reason: null, inferred: 'yes' } })],
  '缺 end.inferred': [goodRound(1, { end: { state: 'done', at: AT, reason: null } })],
  '轮次重复': [goodRound(1, { end: { state: 'done', at: AT, reason: null, inferred: false } }), goodRound(1)],
  '轮次不是从小到大': [goodRound(2, { end: { state: 'done', at: AT, reason: null, inferred: false } }), goodRound(1)],
  '轮次不是对象': ['#1'],
};
for (const [name, rounds] of Object.entries(CORRUPT)) {
  test(`账里的轮次记录有问题（${name}）：带 item 的写入拒绝（unavailable），不产生归属版本；不带 item 的写入照常写、结果和没有账时一致`, async (t) => {
    const env = await baselineEnv(t);
    await writeFile(ledgerFile(env), ledgerOf(rounds));
    const plain = await writeText(env, '普通写');
    assert.deepEqual(Object.keys(plain), BARE_RESULT);
    assert.equal(plain.written, true);
    const before = { version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents };
    await assert.rejects(writeText(env, '带编号', { item: `${THREAD.id}#1` }), { code: 'unavailable', effects: 'none', message: /批注记录.*读不了/ });
    assert.deepEqual({ version: await versionOf(env), docs: (await env.buffer.snapshot(env.id)).documents }, before);
    assert.equal((await versionsOf(env)).some((line) => line.item), false, '没有归属版本');
  });
}

test('手写的合法账（每个字段都对、含已结束的一轮和多封信）照常读，带 item 的写入照常归属', async (t) => {
  const env = await baselineEnv(t);
  await writeFile(ledgerFile(env), ledgerOf([
    goodRound(1, { end: { state: 'failed', at: AT, reason: '做不到', inferred: false }, letters: [goodLetter(), goodLetter({ letter: 'l-aaaaaaaaaaaa', to: 's2' })] }),
    goodRound(2, { base: null }),
  ]));
  const items = (await env.comments.items(env.id)).items;
  assert.deepEqual(items.map((one) => [one.item, one.state, one.letters.length]), [[`${THREAD.id}#1`, 'failed', 2], [`${THREAD.id}#2`, 'delivered', 1]]);
  const result = await writeText(env, '带编号', { item: `${THREAD.id}#2` });
  assert.equal(result.item, `${THREAD.id}#2`);
  assert.equal((await roundsOf(env, THREAD))[1].state, 'processing');
});
