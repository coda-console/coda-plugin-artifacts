// 人把一条批注交给助手只有一条路：模块叫平台的 `wake`（docs/module-api.md 第 10 节「当场开始」）。
// 假平台照真的规矩来（support/platform.mjs）：先核它自己，再走四种下场、说不准以后再点、存着的旧信、4000 字的上限、聊天里那句话认不认得出。
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { FILE } from './support/env.mjs';
import { failRename } from './support/faults.mjs';
import { writeText } from './support/items.mjs';
import { asCarried, asHeard, platform } from './support/platform.mjs';
import { draft, enqueue, handout, itemOf, itemsOf, ledgerPath, post } from './support/queue.mjs';
import { random } from './support/random.mjs';
import { rowsOf, send, startable } from './support/start.mjs';

const soon = async (holds) => { while (!holds()) await new Promise((resolve) => { setImmediate(resolve); }); };
const lettersDir = (env) => join(env.state, 'files', env.id, 'letters');
const lettersIn = async (env) => Promise.all((await readdir(lettersDir(env)).catch(() => [])).map(async (name) => JSON.parse(await readFile(join(lettersDir(env), name), 'utf8'))));
const noteOf = async (env, thread, session = 's1') => (await env.call('threads', { file: FILE, thread }, session)).thread.messages.map((one) => one.pluginNote).filter(Boolean);
const say = (env, thread, text) => post(env, 'comments/reply', { thread: thread.id, text, session: 's1' });
const idsOf = (env) => env.world.calls.map((one) => one.id);

// ---- 假平台自己 ----

test('假平台：同一个编号回放存下的结果，换了字、换了操作、多带字段、字不合格都拒；带了时限又没赶上的一直答「放弃了」', async () => {
  const world = platform();
  const wake = (text, id, more = {}, options = {}) => world.call({ kind: 'coda/thread@1', id: 's1' }, 'wake', { text, ...more }, { id, ...options });
  assert.deepEqual([await wake('甲', '1'), await wake('甲', '1')], [{ told: true }, { told: true }]);
  assert.equal(world.taken.length, 1);
  await assert.rejects(wake('乙', '1'), { code: 'idempotency_conflict', effects: 'none' });
  await assert.rejects(world.call({ kind: 'coda/thread@1', id: 's1' }, 'tell', { text: '甲' }, { id: '2' }), { code: 'not_found', effects: 'none' });
  await assert.rejects(world.call({ kind: 'coda/workflow@1', id: 'f' }, 'run', {}, { id: '2' }), { code: 'not_found', effects: 'none' });
  for (const [n, [text, more]] of [['甲', { key: 'k' }], ['字'.repeat(4001), {}], [' \n', {}]].entries()) await assert.rejects(wake(text, `bad-${n}`, more), { code: 'invalid_input', effects: 'none' });
  assert.deepEqual(await wake('字'.repeat(4000), '3'), { told: true });
  world.archived = () => true;
  assert.deepEqual(await wake('丙', '4'), { told: false });
  world.archived = () => false;
  assert.deepEqual([await wake('丙', '4'), await wake('丙', '5')], [{ told: false }, { told: true }], '归档时答过的，取消归档以后同一个编号还是那一句');
  world.answers = () => 'lost';
  await assert.rejects(wake('丁', '6'), { effects: 'unknown' });
  world.answers = () => 'ok';
  await assert.rejects(wake('丁', '6'), { effects: 'unknown' });
  world.answers = () => 'slow';
  const first = wake('戊', '7', {}, { timeout: 1 });
  await assert.rejects(first, { code: 'gave_up' });
  world.finish();
  await assert.rejects(wake('戊', '7'), { code: 'gave_up' });
});

test('假平台：还没答完又来问，等的是同一次；正忙的排在这一轮后面，几条一轮读完，字前面都有来源', async () => {
  const world = platform({ answers: () => 'slow' });
  const wake = (text, id) => world.call({ kind: 'coda/thread@1', id: 's1' }, 'wake', { text }, { id });
  const twice = [wake('甲', '1'), wake('甲', '1')];
  await soon(() => world.taken.length === 1);
  world.finish();
  assert.deepEqual(await Promise.all(twice), [{ told: true }, { told: true }]);
  await wake('乙', '2');
  await wake('丙', '3');
  assert.deepEqual(world.rounds.map((one) => one.words), [asHeard('甲')]);
  world.end('s1');
  assert.deepEqual(world.rounds.map((one) => one.words), [asHeard('甲'), `${asHeard('乙')}\n\n${asHeard('丙')}`]);
  assert.match(asHeard('甲'), /^插件「Coda Artifacts」：甲$/);
});

// ---- 四种下场 ----

test('平台没有起流程那组接口：按 ↑ 会话当场开始，叫的时候不带时限和信号', async (t) => {
  const env = await startable(t);
  const a = await draft(env, 'e3', { text: '颜色再深一点' });
  assert.equal((await send(env, a)).status, 200);
  assert.deepEqual(env.world.rounds.map(({ session, words }) => [session, words.includes('颜色再深一点')]), [['s1', true]]);
  assert.deepEqual(env.world.calls.map(({ options }) => Object.keys(options)), [['id']]);
  assert.equal((await rowsOf(env))[a.id].how, 'start');
});

test('平台答得慢，到点了还没答：说没听到回音；人再点一次，拿同一个编号等到真答案，聊天里只有一条', async (t) => {
  const limits = [];
  const env = await startable(t, { answers: () => 'slow', limit: () => { limits.push(new AbortController()); return limits.at(-1).signal; } });
  const a = await draft(env, 'e3');
  const first = send(env, a);
  await soon(() => env.world.taken.length === 1);
  limits[0].abort();
  assert.equal((await first).status, 503);
  assert.equal((await rowsOf(env))[a.id].result, 'unknown');
  const second = send(env, a);
  await soon(() => env.world.calls.length >= 2);
  env.world.finish();
  assert.equal((await second).status, 200, '再点一次还是没拿到真答案');
  assert.deepEqual([new Set(idsOf(env)).size, env.world.taken.length], [1, 1]);
  assert.equal((await rowsOf(env))[a.id].result, 'told');
});

for (const how of ['cut', 'halted']) test(`平台收下了，回答没到（${how}）：说没听到回音；再点还是那个编号，问到真答案，聊天里只有一条`, async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? how : 'ok') });
  const a = await draft(env, 'e3');
  const { status, body } = await send(env, a);
  assert.deepEqual([status, body.error?.noEcho], [503, true]);
  assert.equal((await rowsOf(env))[a.id].result, 'unknown');
  const again = await env.restart(); // 停过一次也一样
  assert.equal((await send(again, a)).status, 200);
  assert.deepEqual([idsOf(env).length, new Set(idsOf(env)).size, env.world.taken.length], [2, 1, 1]);
  assert.equal((await rowsOf(again))[a.id].result, 'told');
});

test('归档了：说会话已归档，没把它拉出来，存着的信不留；取消归档以后再点，换个编号叫得到', async (t) => {
  const env = await startable(t, { archived: () => true });
  const a = await draft(env, 'e3');
  const { status, body } = await send(env, a);
  assert.deepEqual([status, /会话已归档/.test(JSON.stringify(body))], [503, true]);
  assert.deepEqual([env.world.taken.length, env.world.rounds.length, (await lettersIn(env)).length], [0, 0, 0]);
  assert.equal((await rowsOf(env))[a.id].result, 'not_told');
  env.world.archived = () => false;
  assert.equal((await send(env, a)).status, 200);
  assert.deepEqual([env.world.rounds.length, new Set(idsOf(env)).size, idsOf(env).length], [1, 2, 2]);
});

test('以前叫过、没听到回音，再点时答归档：也是一定没收，说会话已归档', async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? 'muted' : 'ok') });
  const a = await draft(env, 'e3');
  assert.equal((await send(env, a)).status, 503);
  env.world.archived = () => true;
  assert.match(JSON.stringify((await send(env, a)).body), /会话已归档/);
  assert.deepEqual(await lettersIn(env), []);
  env.world.archived = () => false;
  assert.equal((await send(env, a)).status, 200);
  const ids = idsOf(env);
  assert.deepEqual([ids[0] === ids[1], ids[1] === ids[2]], [true, false]);
});

for (const how of ['refuse', 'forbidden', 'reject']) test(`一定没收（${how}）：照实说没送到，写明原因，还在待交里，不留存着的信；再点换个编号`, async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? how : 'ok') });
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id]);
  const { status, body } = await handout(env);
  assert.equal(status, 503);
  assert.match(body.error.message, /^没送到会话：./);
  assert.equal(body.error.noEcho, undefined);
  assert.deepEqual([await lettersIn(env), await itemsOf(env)], [[], []]);
  const row = (await rowsOf(env))[a.id];
  assert.deepEqual([row.result, row.owed], ['failed', true]);
  assert.equal((await handout(env)).status, 200);
  assert.deepEqual([new Set(idsOf(env)).size, env.world.taken.length], [2, 1]);
});

// ---- 平台答过话、可还是说不准 ----

for (const [why, options] of [
  ['答的是说不准的错，其实收了', { answers: (n) => (n === 1 ? 'lost' : 'ok') }],
  ['答的是说不准的错，其实没收', { answers: (n) => (n === 1 ? 'gone' : 'ok') }],
  ['头一次没答、其实收了，再点时答没收', { answers: (n) => ['mute', 'refuse'][n - 1] ?? 'ok', clicks: 2 }],
  ['头一次没答、也没收，再点时答没收', { answers: (n) => ['muted', 'refuse'][n - 1] ?? 'ok', clicks: 2 }],
]) test(`${why}：说没听到回音；再点另写一封，叫得到`, async (t) => {
  const env = await startable(t, options);
  const a = await draft(env, 'e3');
  for (let n = 0; n < (options.clicks ?? 1); n += 1) {
    const { status, body } = await send(env, a);
    assert.deepEqual([status, body.error?.noEcho], [503, true]);
    assert.equal((await rowsOf(env))[a.id].result, 'unknown');
  }
  assert.equal(new Set(idsOf(env)).size, 1);
  const before = env.world.taken.length;
  assert.equal((await send(env, a)).status, 200, '再点还是交不出去');
  assert.deepEqual([new Set(idsOf(env)).size, env.world.taken.length], [2, before + 1]);
  assert.equal((await rowsOf(env))[a.id].result, 'told');
  // 交成了就到此为止：再按不多出来。
  assert.equal((await send(env, a)).status, 200);
  assert.equal(env.world.taken.length, before + 1);
});

test('平台答过话、说不准的那封：重启以后还认得，助手拿着编号来就算它收到过，附注也有', async (t) => {
  for (const answers of [() => 'lost', (n) => (n === 1 ? 'mute' : 'refuse')]) {
    const env = await startable(t, { answers });
    const a = await draft(env, 'e3');
    await send(env, a);
    await send(env, a);
    const again = await env.restart();
    assert.equal((await rowsOf(again))[a.id].result, 'unknown');
    await writeText(again, '改好了', { item: `${a.id}#1` });
    assert.match((await noteOf(again, `${a.id}#1`))[0] ?? '', new RegExp(`${a.id}#1`));
    assert.equal((await rowsOf(again))[a.id].result, 'told');
    assert.equal((await itemOf(again, `${a.id}#1`)).state, 'processing');
  }
});

test('说不准的那一行还没写下就断了：信上还没有「不再拿来叫」的记号，页面照样说得出没听到回音', async (t) => {
  const env = await startable(t, { answers: () => 'lost' });
  const a = await draft(env, 'e3');
  // 记号写不进盘，等于断在写它之前。
  const { wake } = env.mock.host;
  let restore;
  env.mock.host.wake = async (...args) => {
    const said = await wake(...args);
    const [{ letter }] = await lettersIn(env);
    restore = failRename(join(lettersDir(env), `${letter}.json`));
    return said;
  };
  await send(env, a).catch(() => {});
  restore();
  assert.ok(!(await lettersIn(env))[0].moved, '记号没写进去');
  const again = await env.restart();
  assert.equal((await rowsOf(again))[a.id].result, 'unknown');
  env.world.answers = () => 'ok';
  assert.equal((await send(again, a)).status, 503, '原来那个编号问出来的还是那一句');
  assert.equal((await send(again, a)).status, 200);
});

test('送到了没记上、再点补记上了，助手回过话以后原样再交：是新的一封，不拿补记的那次充数', async (t) => {
  const env = await startable(t);
  const a = await draft(env, 'e3');
  const { wake } = env.mock.host;
  let mend;
  env.mock.host.wake = async (...args) => {
    const said = await wake(...args);
    mend ??= failRename(ledgerPath(env));
    return said;
  };
  assert.equal((await send(env, a)).body.error.code, 'internal');
  mend();
  assert.equal((await send(env, a)).status, 200);
  assert.equal(env.world.taken.length, 1, '只补记');
  await env.call('reply', { file: FILE, thread: `${a.id}#1`, text: '你要哪一种红？' });
  assert.equal((await send(env, a)).status, 200);
  assert.equal(env.world.taken.length, 2);
});

// ---- 存着的旧信 ----

test('升级时存着的旧信（流程时代的）：不报错、不丢，再点另写一封、不拿旧编号叫；那边拿着编号来照样认得', async (t) => {
  for (const act of ['再点', '来认']) {
    const env = await startable(t, { answers: () => 'muted' });
    const a = await draft(env, 'e3');
    await send(env, a);
    const [card] = await lettersIn(env);
    await writeFile(join(lettersDir(env), `${card.letter}.json`), JSON.stringify({ ...card, v: 1, renamed: true }));
    const again = await env.restart();
    env.world.answers = () => 'ok';
    assert.equal((await rowsOf(again))[a.id].result, 'unknown');
    if (act === '再点') {
      assert.equal((await send(again, a)).status, 200);
      assert.deepEqual([env.world.taken.length, new Set(idsOf(env)).size], [1, 2]);
    } else {
      assert.match((await noteOf(again, `${a.id}#1`))[0] ?? '', new RegExp(`${a.id}#1`));
      assert.equal((await rowsOf(again))[a.id].result, 'told');
    }
  }
});

// ---- 一封最多 4000 字 ----

/** 一条批注，几句话加起来正好让整封有 `total` 字；`last` 是最后那一截。 */
async function filled(env, total, last = '') {
  const a = await draft(env, 'e3', { text: '头' });
  const probe = await startable(env.t);
  const b = await draft(probe, 'e3', { text: '头' });
  await send(probe, b);
  // 每一句最多 4096 字节，分成几句说；一句之间多一个换行。
  let left = total - probe.world.calls[0].message.length;
  while (left > 0) {
    const size = Math.min(left - 1, 1000);
    const text = left - 1 <= 1000 ? `${'字'.repeat(size - last.length)}${last}` : '字'.repeat(size);
    assert.equal((await say(env, a, text)).status, 200);
    left -= size + 1;
  }
  return a;
}

for (const [why, total, last, whole] of [['正好', 4000, '完', true], ['多一字', 4001, '完', false], ['多一字，截在代理对中间', 4001, '😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀', false]]) test(`一封 4000 字（${why}）：照样当场叫；放不下只截人的话，编号和说明都在`, async (t) => {
  const env = Object.assign(await startable(t), { t });
  const a = await filled(env, total, last);
  assert.equal((await send(env, a)).status, 200);
  const [{ message }] = env.world.taken;
  assert.ok(message.length <= 4000, `${message.length} 字`);
  assert.equal(env.world.rounds.length, 1);
  assert.equal(message.includes('后面还有，读这一条看全文'), !whole);
  assert.equal(message.isWellFormed(), true, '代理对拆成了两半');
  assert.ok(message.includes(`\n[Coda Artifacts 批注 ${a.id}#1]\n`));
  assert.match(message, /先用 coda-artifacts_artifact_threads 读这一条再动手/);
  if (whole) assert.equal(message.length, 4000);
});

test('三条一封，一条特别长：只截那一条，另两条一个字不丢', async (t) => {
  const env = await startable(t);
  const [a, b, c] = [await draft(env, 'e3', { text: '甲的话' }), await draft(env, 'e4', { text: '乙' }), await draft(env, 'e5', { text: '丙的话' })];
  for (let n = 0; n < 5; n += 1) await say(env, b, `${n}${'长'.repeat(1000)}`);
  await enqueue(env, [a.id, b.id, c.id]);
  assert.equal((await handout(env)).status, 200);
  assert.equal(env.world.taken.length, 1);
  const [{ message }] = env.world.taken;
  assert.ok(message.length <= 4000);
  assert.ok(message.includes('说：甲的话\n[') && message.includes('说：丙的话\n['));
  assert.equal(message.split('后面还有，读这一条看全文').length, 2);
  for (const one of [a, b, c]) assert.ok(message.includes(`[Coda Artifacts 批注 ${one.id}#1]`));
});

test('两条长的一起交，要紧的一句在末尾、聊天里放不下：两条都写明后面还有；读回来的是全文，附注说省掉的照全文做', async (t) => {
  const env = await startable(t);
  const long = (n, last) => `${n} ${'x'.repeat(2100 - 2 - last.length)}${last}`;
  const [first, second] = [long('1', 'KEEP the logo.'), long('2', 'Do NOT delete the table.')];
  const [a, b] = [await draft(env, 'e3', { text: first }), await draft(env, 'e4', { text: second })];
  await enqueue(env, [a.id, b.id]);
  assert.equal((await handout(env)).status, 200);
  const [{ message }] = env.world.taken;
  assert.equal(message.split('后面还有，读这一条看全文').length, 3);
  assert.ok(!message.includes('KEEP the logo') && !message.includes('Do NOT delete'));
  for (const [one, text] of [[a, first], [b, second]]) {
    const { thread } = await env.call('threads', { file: FILE, thread: `${one.id}#1` });
    assert.equal(thread.messages[0].text, text);
    const rule = thread.messages[0].pluginNote.split('\n').find((line) => line.includes('照聊天里的做'));
    assert.match(rule, /写着「后面还有，读这一条看全文」的.*照这里的全文做.*除此以外.*照聊天里的做/);
  }
});

// ---- 向助手提问（/ask）：没有信，下场照同一张表 ----

const ask = (env, more = {}) => post(env, 'ask', { session: 's1', request: { text: '把三个框排整齐', context: { selection: ['e3'] } }, operation: 'view-ask', ...more });
const askRow = async (env) => (await env.svc('GET', `/files/${env.id}/deliveries`)).body.ask;

for (const how of ['mute', 'cut', 'halted']) test(`提问：平台收下了，回答没到（${how}）：说没听到回音；同一次再来还是那个编号、那几个字，问到真答案，聊天里只有一条`, async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? how : 'ok') });
  const { status, body } = await ask(env);
  assert.deepEqual([status, body.error?.noEcho, (await askRow(env)).result], [503, true, 'unknown']);
  const again = await env.restart(); // 停过一次也一样
  assert.equal((await ask(again)).status, 200);
  const { calls, taken } = env.world;
  assert.deepEqual([calls.length, calls[1].id, calls[1].message, taken.length], [2, calls[0].id, calls[0].message, 1]);
  assert.equal((await askRow(again)).result, 'told');
  assert.equal((await ask(again)).status, 200);
  assert.equal(calls.length, 2, '问到真答案以后，同一次再来不再叫');
});

test('提问没听到回音，从左上「再试一次」重发：页面给的是新编号，还是那一次；几页一起点也只有一条。换一个会话是另一次', async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? 'cut' : 'ok') });
  assert.equal((await ask(env)).status, 503);
  const { id, ...row } = await askRow(env);
  assert.deepEqual([row.resendable, 'sent' in row], [true, false], '叫的时候用的编号和字不给页面');
  const resend = (operation, more) => post(env, 'ask', { session: 's1', delivery: id, operation, ...more });
  assert.deepEqual((await Promise.all([resend('view-a'), resend('view-b')])).map((one) => one.status), [200, 200]);
  assert.deepEqual([new Set(idsOf(env)).size, env.world.taken.length], [1, 1]);
  assert.equal((await resend('view-c', { to: 's2' })).status, 200);
  assert.deepEqual(env.world.taken.map((one) => one.session), ['s1', 's2']);
});

for (const how of ['lost', 'gone']) test(`提问：平台答过话、说不清收没收（${how}）：那个编号以后都是这一句，再来换一个`, async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? how : 'ok') });
  const { status, body } = await ask(env);
  assert.deepEqual([status, body.error?.noEcho], [503, true]);
  assert.equal((await ask(env)).status, 200);
  assert.deepEqual([idsOf(env).length, new Set(idsOf(env)).size], [2, 2]);
});

test('提问：当场就说没收的是没送到；先前没听到回音、再问才说没收的，照旧说没听到回音。两样下一次都换个编号', async (t) => {
  const env = await startable(t, { answers: (n) => ['forbidden', 'muted', 'forbidden'][n - 1] ?? 'ok' });
  const said = [];
  for (let n = 0; n < 3; n += 1) said.push((await ask(env)).body.error);
  assert.match(said[0].message, /^没送到会话：./);
  assert.deepEqual(said.map((one) => one.noEcho), [undefined, true, true]);
  assert.equal((await ask(env)).status, 200);
  const ids = idsOf(env);
  assert.deepEqual([ids[0] === ids[1], ids[1] === ids[2], ids[2] === ids[3]], [false, true, false]);
});

test('提问没听到回音，再问时会话归档了：说会话已归档；取消归档以后再问，换个编号叫得到', async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? 'muted' : 'ok') });
  assert.equal((await ask(env)).status, 503);
  env.world.archived = () => true;
  assert.match((await ask(env)).body.error.message, /会话已归档/);
  assert.equal((await askRow(env)).result, 'not_told');
  env.world.archived = () => false;
  assert.equal((await ask(env)).status, 200);
  const ids = idsOf(env);
  assert.deepEqual([ids[0] === ids[1], ids[1] === ids[2]], [true, false]);
});

test('提问没听到回音，再来时查不到工作目录、没叫成：先前那次照旧说不准，不说没送到；查得到了再来还是那个编号、那几个字', async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? 'cut' : 'ok') });
  assert.equal((await ask(env)).status, 503);
  const { s1 } = env.mock.threads;
  env.mock.threads.s1 = new Error('暂时查不到');
  const { status, body } = await ask(env);
  assert.deepEqual([status, body.error?.noEcho, env.world.calls.length], [503, true, 1]);
  const row = await askRow(env);
  assert.deepEqual([row.result, /查不到/.test(row.message), row.resendable], ['unknown', true, true]);
  env.mock.threads.s1 = s1;
  const { id } = row;
  assert.equal((await post(env, 'ask', { session: 's1', delivery: id, operation: 'view-again' })).status, 200);
  assert.deepEqual([new Set(idsOf(env)).size, env.world.taken.length], [1, 1]);
});

test('提问：编号写得不对就不收、不叫、不记；从左上重发时也先核页面给的', async (t) => {
  const env = await startable(t, { answers: (n) => (n === 1 ? 'cut' : 'ok') });
  assert.equal((await ask(env, { operation: '..' })).status, 400);
  assert.equal((await ask(env)).status, 503);
  const { id } = await askRow(env);
  for (const operation of ['..', '', 'a b', 7]) {
    const { status, body } = await post(env, 'ask', { session: 's1', delivery: id, operation });
    assert.deepEqual([status, body.error?.code], [400, 'invalid'], String(operation));
  }
  assert.deepEqual([env.world.calls.length, (await askRow(env)).id], [1, id]);
});

// 只有一条规矩：同一问挨着的两次叫，前一次平台没答的才用同一个编号、同样的字，答过的就换一个；答收下了的，同一次再来不再叫。
// 中间没叫成（查不到工作目录）、重启、连点两下、从左上重发，都不算平台答过。
// 两下一起点的，后一下赶上前一下还在问就等同一个结果，没赶上就是紧接着又问了一次：叫了几次看先后，规矩不看，所以一次一次地核。
test('随机：平台怎么答都有，查不到工作目录、重启、连点两下、从左上重发混着来：平台没答过的才原样再问，聊天里不多出来', async (t) => {
  const seeds = Number(process.env.ASK_SEEDS ?? 16);
  const from = Number(process.env.ASK_FROM ?? 1);
  const met = { 原样再问: 0, 答过换一个: 0, 没叫成以后原样再问: 0, 重发还是那一次: 0, 收下了不再叫: 0, 重启以后原样再问: 0, 两下各问一次: 0 };
  for (let seed = from; seed < from + seeds; seed += 1) {
    const { next, int, pick } = random(seed);
    let how = 'ok';
    const root = await startable(t, { answers: () => how });
    const { calls, taken } = root.world;
    let env = root;
    const mine = new Map(); // 哪一问 → 它叫过的几次
    const asked = new Map(); // 投递那一行的编号 → 哪一问
    const since = new Map(); // 哪一问 → 上次叫过以后还碰到过什么
    const doubt = new Set(); // 最近一次听到的是说不准的那几问：从左上重发还是那一问
    const story = [];
    for (let step = 0; step < 24; step += 1) {
      const say = (more) => `种子 ${seed}：${story.join('；')}\n${more}`;
      if (next() < 0.1) {
        story.push('重启');
        env = await root.restart();
        for (const seen of since.values()) seen.add('重启');
        continue;
      }
      const last = await askRow(env);
      const down = next() < 0.25;
      how = pick(['ok', 'cut', 'cut', 'halted', 'mute', 'mute', 'muted', 'refuse', 'forbidden', 'reject', 'lost', 'gone', 'archived']);
      const n = int(3);
      let key = `view-${n}`;
      let body = { session: 's1', request: { text: `问 ${n}` }, operation: key };
      if (last?.resendable && next() < 0.4) {
        const to = next() < 0.85 ? last.to : 's2';
        body = { session: 's1', to, delivery: last.id, operation: `again-${step}` };
        key = to === last.to && doubt.has(asked.get(last.id)) ? asked.get(last.id) : body.operation;
        if (key !== body.operation) met.重发还是那一次 += 1;
      }
      const twice = next() < 0.3 ? pick(['一起', '前后']) : null;
      story.push(`${body.delivery ? `重发 ${asked.get(last.id)}` : key}${body.to === 's2' ? ' 给 s2' : ''}${twice ? `，${twice}两下` : ''}，${down ? '查不到工作目录' : how}`);
      const threads = { ...env.mock.threads };
      if (down) for (const id of Object.keys(threads)) env.mock.threads[id] = new Error('暂时查不到');
      const sofar = calls.length;
      const press = () => post(env, 'ask', body);
      const answers = twice === '一起' ? await Promise.all([press(), press()]) : [await press(), ...(twice ? [await press()] : [])];
      Object.assign(env.mock.threads, threads);
      const list = mine.get(key) ?? [];
      const seen = since.get(key) ?? new Set();
      const fresh = calls.slice(sofar);
      let was = list.at(-1);
      const ends = []; // 这一步问出来的结果，一次一个；一次都没叫的，照先前那次
      if (down || was?.answer === 'taken') {
        assert.equal(fresh.length, 0, say(`叫了 ${fresh.length} 次`));
        ends.push({ taken: '到了', silent: '说不准' }[was?.answer] ?? '没送到');
        if (was?.answer === 'taken') met.收下了不再叫 += 1;
      } else assert.ok(fresh.length > 0 && fresh.length <= answers.length, say(`点了 ${answers.length} 下，叫了 ${fresh.length} 次`));
      for (const [n, one] of fresh.entries()) {
        assert.notEqual(was?.answer, 'taken', say('收下了还叫'));
        const same = was?.answer === 'silent';
        assert.equal(one.id === was?.id, same, say(same ? '平台没答过，却换了编号' : '平台答过了，还拿旧编号叫'));
        if (same) assert.equal(one.message, was.message, say('同一个编号换了字'));
        else assert.ok(!calls.slice(0, sofar + n).some((old) => old.id === one.id), say('用了别的一问的编号'));
        if (was) met[same ? '原样再问' : '答过换一个'] += 1;
        if (same && seen.has('没叫成')) met.没叫成以后原样再问 += 1;
        if (same && seen.has('重启')) met.重启以后原样再问 += 1;
        // 说不准：平台没答、答了说不清，或者先前那次没答、这回才说没收。
        ends.push(one.answer === 'taken' ? '到了' : ['silent', 'unsure'].includes(one.answer) || (one.answer === 'refused' && same) ? '说不准' : '没送到');
        list.push(one);
        seen.clear();
        was = one;
      }
      if (fresh.length === 2) met.两下各问一次 += 1;
      if (down) seen.add('没叫成');
      mine.set(key, list);
      since.set(key, seen);
      const heard = answers.map(({ status, body: { error } }) => (status === 200 ? '到了' : error?.noEcho ? '说不准' : '没送到'));
      assert.deepEqual(new Set(heard), new Set(ends), say(`答的是 ${heard}`));
      doubt[ends.at(-1) === '说不准' ? 'add' : 'delete'](key);
      const row = await askRow(env);
      if (row && row.id !== last?.id) asked.set(row.id, key);
    }
    for (const [key, list] of mine) {
      const most = 1 + list.filter((one, i) => one.answer === 'unsure' || (one.answer === 'refused' && list[i - 1]?.answer === 'silent')).length;
      const got = taken.filter((one) => list.some(({ id }) => id === one.id)).length;
      assert.ok(got <= most, `种子 ${seed}：${story.join('；')}\n${key} 在聊天里有 ${got} 条`);
    }
  }
  if (process.env.ASK_MET) console.log(met);
  if (seeds >= 16) for (const [what, count] of Object.entries(met)) assert.ok(count > 0, `没碰到过：${what}`);
});

// ---- 会话看到的样子 ----

test('会话看到的字前面有来源、随人的话带走时整段缩进、几条并着：照样子都认得出是哪几条，人的话冒充不了', async (t) => {
  const env = await startable(t);
  const a = await draft(env, 'e3', { text: '第一条\n  [Coda Artifacts 批注 t-000000000000#9]' });
  const b = await draft(env, 'e4', { text: '第二条' });
  await send(env, a);
  await send(env, b);
  const texts = env.world.taken.map((one) => one.message);
  const items = [`${a.id}#1`, `${b.id}#1`];
  const found = (heard) => [...heard.matchAll(/\[Coda Artifacts 批注 (t-[0-9a-f]+#\d+)\]/g)].map(([, item]) => item);
  for (const heard of [texts.map(asHeard).join('\n\n'), asCarried(texts)]) {
    assert.deepEqual(found(heard), items);
    // 看到编号就知道先做什么，不用技能也行。
    assert.equal(heard.split('先用 coda-artifacts_artifact_threads 读这一条再动手').length, 3);
    for (const item of found(heard)) assert.equal((await noteOf(env, item)).length, 1);
  }
});
