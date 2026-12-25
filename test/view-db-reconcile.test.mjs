// 视图的 db 能力接真实的缓冲层（接法见 support/view-db.mjs）：写入结果不明后的对账（接真的编辑器同步引擎 live-store，
// 撤销之后视图和文件一致、栏上先核对再「已保存」）；改的文档已被别处删掉时栏上的说法。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { reloader } from '../plugin/view/host/reload.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { readJson, sleep, waitFor } from './support/mock-coda.mjs';
import { start, NEVER, within, docOf } from './support/view-db.mjs';

// 真的编辑器同步引擎（OA 的 live-store，我们改过的那份）接这一页的 db 能力：值就是「路径 → 文档」，只管 elements。
const elementsCodec = {
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => new Map(Object.entries(value)),
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};

// 外壳栏上的字：db 交给外壳的事件，加编辑器现在的同步状态（没给 live 时当编辑器没有要送的）。
function barOf(reported, live) {
  const state = saveState();
  for (const event of reported) state.take(event);
  const sync = live?.getSnapshot();
  state.take({ type: 'editor-sync', pending: sync?.pending ?? 0, parked: sync?.parked ?? [] });
  return state.text();
}

async function editorOn(t, db) {
  const live = createLiveStore({ transport: db.capability, codec: elementsCodec, initial: {} });
  t.after(() => live.dispose());
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  return live;
}

const reached = (check, ms = 3000) => waitFor(check, '', ms).then(() => true, () => false);

// 0.1.2 第 3 块 #2：一批写结果不明（模块其实收下了），之后人撤销了：原来编辑器以为模块还是旧值，栏上「已保存」，文件和视图不一致。
// 那时的做法是对账后以模块为准（人撤销的那一步没了）；现在那批写过的字段接着写，以人最后一步为准。
test('写入结果不明而模块收下了，随后撤销：对账前栏上在核对、不是「已保存」；撤销照样写进去，视图和文件一致，栏上回到「已保存」', { timeout: 15_000 }, async (t) => {
  const { db, net, buffer, id, reported, file, agent } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 600 });
  const live = await editorOn(t, db);
  const before = live.value()['elements/e3'];
  // 第一次请求模块收下了、回执丢了；之后一直连不上，到总时限放弃。
  net.loseReceipt = () => { net.failWrites = Infinity; };
  // 同步点：对账取快照的请求停在这里，放行才回答（回答放行时模块里的样子）。
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  live.commit({ ...live.value(), 'elements/e3': { ...before, text: '改的' } });
  await live.flush(); // 那批以 unavailable 失败、编辑器排好重试时落定
  net.failWrites = 0;
  assert.equal((await docOf(buffer, id, 'elements/e3')).text, '改的', '模块其实收下了');
  // 编辑器重试之前（最早 300 毫秒后）人撤销了：和手里那份一样，可模块可能已经是「改的」，这一步照样要送。
  live.commit({ ...live.value(), 'elements/e3': before });
  assert.equal(live.value()['elements/e3'].text, before.text);
  const checking = barOf(reported, live);
  assert.doesNotMatch(checking, /已保存/);
  assert.match(checking, /^正在和模块核对/);
  // agent 随后改了别处，编辑器听到了：对账的快照不比编辑器听到的新，光说「重读」它不会重读，要靠带上的 e3 的值。
  await agent('elements/e4', 'agent 改的');
  assert.ok(await reached(() => live.value()['elements/e4'].text === 'agent 改的'), '编辑器听到 agent 的改动');
  // 放行对账：撤销那一步写进模块，视图不往回跳，和模块、文件一致。
  release();
  await live.flush();
  assert.ok(await reached(async () => (await docOf(buffer, id, 'elements/e3')).text === before.text), '撤销写进了模块');
  assert.deepEqual(live.value()['elements/e3'], await docOf(buffer, id, 'elements/e3'));
  assert.ok(await reached(() => barOf(reported, live) === '已保存'), `栏上：${barOf(reported, live)}`);
  await buffer.flush(id);
  assert.doesNotMatch(await readFile(file, 'utf8'), /"改的"/);
});

test('对账请求一直不回答：每次到时限就中止、退避后另发一次；关闭视图后中止在途的、不再发', { timeout: 15_000 }, async (t) => {
  const { db, net, reported } = await start(t, { readMs: 100, attemptMs: 1000, limitMs: 400 });
  const from = net.snapshotAt.length;
  net.holdSnapshot = true;
  net.loseReceipt = () => { net.failWrites = Infinity; };
  let aborted = net.nextAbort();
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  // 连着两次不回答：各自到时限（100 毫秒）中止，退避后另发下一次。
  for (const n of [1, 2]) {
    const next = net.nextSnapshot();
    assert.notEqual(await within(aborted, 2000), NEVER, `第 ${n} 次请求到时限没有中止`);
    assert.equal(net.abortedSnapshots, n);
    assert.notEqual(await within(next, 3000), NEVER, `第 ${n} 次中止后没有另发`);
    assert.equal(net.snapshotAt.length - from, n + 1);
    aborted = net.nextAbort();
  }
  assert.match(barOf(reported), /^正在和模块核对/);
  // 第三次在途时关闭：中止它，之后不再发。
  db.close();
  assert.notEqual(await within(aborted, 2000), NEVER, '关闭没有中止在途的请求');
  assert.equal(net.abortedSnapshots, 3);
  await sleep(1500); // 只用来确认没有多余的事：关了之后不再取（这时的下一档退避是 1 秒）
  assert.equal(net.snapshotAt.length - from, 3);
  assert.equal(reported.some((event) => event.type === 'checked'), false);
});

// 评审 #1：核对完成后栏上按对账那份快照的实际状态算（还没写回、带着写回问题），不回到「已保存」。
test('核对完成时栏上按那份快照算：模块还没写回是「保存中」，带着写回问题就写那个问题', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 事件流断着：外壳听不到那批的 change，只能从对账的快照知道模块里变了、还没写回。
  net.blocked = true;
  net.drop();
  const doubtful = async (path, text) => {
    net.loseReceipt = () => { net.failWrites = Infinity; };
    const error = await db.capability.write([{ op: 'update', path, patch: { text } }]).then(() => null, (failure) => failure);
    net.failWrites = 0;
    assert.equal(error?.code, 'unavailable');
    const count = reported.filter((event) => event.type === 'checked').length;
    assert.ok(await reached(() => reported.filter((event) => event.type === 'checked').length > count), '对账没完成');
  };
  await doubtful('elements/e3', '一');
  assert.equal((await buffer.snapshot(id)).saved, false);
  assert.match(barOf(reported), /^保存中/);
  // 这一回对账的快照带着写回问题。
  net.answerSnapshot = async () => new Response(JSON.stringify({ ...(await buffer.snapshot(id)), problem: { code: 'write_failed', message: '没有权限' } }), { headers: { 'content-type': 'application/json' } });
  await doubtful('elements/e4', '二');
  assert.match(barOf(reported), /^写回失败：没有权限/);
});

test('对账的快照比事件流已经处理到的旧：不把位置和栏上的保存状态往回拉，核对照样完成', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { writeDelayMs: 600, attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 对账的请求到达时冻结那时的快照（还没写回），等放行才回答。
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  assert.equal(frozen.saved, false);
  // 写回的 saved 事件先经事件流到了，之后才放行那份旧快照。
  await waitFor(() => reported.some((event) => event.type === 'saved'), '写回');
  const position = db.sync.position.seq;
  assert.ok(position > frozen.seq);
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.equal(db.sync.position.seq, position, '位置往回退了');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '改的');
  assert.equal(barOf(reported), '已保存');
});

// 外部「先写临时文件再改名」地把文件里元素 `elementId` 的 text 改成 `text`。
async function editExternally(file, elementId, text) {
  const value = await readJson(file);
  value.items.find((item) => item.id === elementId).text = text;
  await writeFile(`${file}.external`, JSON.stringify(value, null, 2));
  await rename(`${file}.external`, file);
}

// 第二轮评审 #1：对账的快照不推进事件流的位置，之后才到的 conflict 照常交给外壳；快照已含的 change 迟到时不交给编辑器。
test('对账的快照先到、conflict 后到：外壳照常收到冲突通知，快照已含的改动迟到时不把内容改回去', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard, file } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 事件流断着、位置还在：这期间的事件要等重连补发，晚于对账的快照到。
  net.blocked = true;
  net.drop();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  // 那批进了模块、还没写回时，文件里同一个元素被外部改了：冲突，外部的赢。
  await editExternally(file, 'e3', '文件里改的');
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的', '外部改动合并');
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '文件里改的');
  assert.equal(reported.some((event) => event.type === 'conflict'), false);
  const after = heard.length;
  // 事件流恢复，补发断着时的事件：冲突通知照常交给外壳，那批（「改的」）和外部合并的 change 快照已经含了，不再交给编辑器。
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict')), '冲突通知被吞掉了');
  assert.equal(reported.find((event) => event.type === 'conflict').path, 'elements/e3');
  assert.deepEqual(heard.slice(after).filter((event) => 'elements/e3' in event.changes), [], '快照已含的改动又交给了编辑器');
});

// 模块里的事件（直接接缓冲层，不经视图的事件流）：测试用它知道「模块里发生了什么」，不靠固定等待。
async function moduleEvents(buffer, id) {
  const seen = [];
  const waiting = [];
  await buffer.connect(id, {}, { send(event) { seen.push(event); for (const look of waiting.splice(0)) look(); }, end() {} });
  const until = (check) => new Promise((resolve) => {
    const look = () => (check(seen) ? resolve() : waiting.push(look));
    look();
  });
  return { seen, until };
}

// 真的保存状态加真的 reloader 接在 db 的 report 上（和外壳一样：每条事件交给保存状态，再让确认重新看一遍）。
function leaving() {
  const state = saveState();
  const calls = [];
  const asked = [];
  const control = reloader({ location: { replace: (url) => calls.push(url) }, entry: 'coda-view://view/view/index.html', coda: {}, show: () => {}, ask: (one) => asked.push(one), unsaved: () => state.unsaved(), status: () => state.text(), setTimer: () => null, clearTimer: () => {} });
  const take = (event) => {
    state.take(event);
    control.refresh();
  };
  // 选「等保存完再重新打开」。
  const wait = () => {
    control.confirmReopen();
    asked.at(-1).choices.find((choice) => choice.id === 'wait').run();
  };
  return { state, calls, take, wait };
}

// 评审：第一批写结果不明、对账的快照在路上耽搁了；这期间另一批写成功，回执先到。旧快照晚到，不能把保存状态拉回「已保存」，等保存的页面也不能被提前切走。
test('比已知回执旧的快照晚到：不回到「已保存」，等保存完再切换的页面不跳；事件流补上、写回确认后才跳，只跳一次', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const { db, net, buffer, id, reported } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add(page.take) });
  await waitFor(() => db.sync.connected, '连上');
  const module = await moduleEvents(buffer, id);
  const savedCount = (count) => (seen) => seen.filter((event) => event.type === 'saved').length >= count;
  const firstSaved = module.until(savedCount(1));
  // 事件流断着：回执之后的事件要等重连补发，晚于对账的快照到。
  net.blocked = true;
  net.drop();
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    await firstSaved; // 第一批已经写回文件，再冻结快照
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  assert.equal(frozen.saved, true, '对账取到的是已保存的快照');
  assert.match(page.state.text(), /^正在和模块核对/);
  page.wait();
  // 另一批写成功，回执（序号比那份快照新）先到；模块把它写回文件，写回的 saved 事件在断着的事件流里，页面还不知道。
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '又改的' } }]);
  assert.ok(receipt.seq > frozen.seq);
  await module.until(savedCount(2));
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.doesNotMatch(page.state.text(), /已保存/, `栏上：${page.state.text()}`);
  assert.deepEqual(page.calls, [], '等保存的页面被提前切走了');
  // 事件流补上，写回确认：这才跳，只跳一次。
  net.blocked = false;
  assert.ok(await reached(() => page.calls.length === 1, 8000), `栏上：${page.state.text()}`);
  assert.equal(page.state.text(), '已保存');
  // 补发的事件都处理完（视图的位置追上了模块）之后，仍然只跳过一次。
  const final = (await buffer.snapshot(id)).seq;
  await waitFor(() => db.sync.position.seq === final, '事件流追上模块');
  assert.equal(page.calls.length, 1);
});

// 评审：上面两种时序里，独立的冲突通知照常送达（保存状态的判断只在保存状态里，不挡事件）。
test('旧快照晚到、冲突通知后到：外壳照常收到冲突，保存状态不回到「已保存」', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const { db, net, buffer, id, reported, file } = await start(t, { attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add(page.take) });
  await waitFor(() => db.sync.connected, '连上');
  net.blocked = true;
  net.drop();
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '又改的' } }]);
  assert.ok(receipt.seq > frozen.seq);
  // 那批进了模块、还没写回时，文件里同一个元素被外部改了：冲突，事件流断着，晚些才到。
  await editExternally(file, 'e3', '文件里改的');
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的', '外部改动合并');
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  const text = page.state.text();
  assert.doesNotMatch(text, /已保存/);
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict'), 8000), '冲突通知被吞掉了');
  assert.equal(reported.find((event) => event.type === 'conflict').path, 'elements/e3');
  assert.doesNotMatch(page.state.text(), /已保存/);
});

test('旧 status 在快照之后到、冲突通知照常到：保存状态不被旧问题盖掉', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const seen = [];
  const { db, net, buffer, id, reported, file } = await start(t, { attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add((event) => { page.take(event); seen.push({ type: event.type, text: page.state.text() }); }) });
  await waitFor(() => db.sync.connected, '连上');
  net.blocked = true;
  net.drop();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  // 模块里文件先变得读不了（status），又恢复、外部改了同一个元素（冲突）：这些事件都在事件流断着时发生。
  const original = await readJson(file);
  await writeFile(file, '这不是 JSON');
  await waitFor(async () => (await buffer.snapshot(id)).problem !== null, '模块报文件读不了');
  const changed = structuredClone(original);
  changed.items.find((item) => item.id === 'e3').text = '文件里改的';
  await writeFile(`${file}.external`, JSON.stringify(changed, null, 2));
  await rename(`${file}.external`, file);
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的' && (await buffer.snapshot(id)).problem === null, '外部改动合并');
  release(); // 快照含了这一切：问题已解除
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  const mark = seen.length;
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict'), 8000), '冲突通知被吞掉了');
  const statuses = seen.slice(mark).filter((one) => one.type === 'status');
  assert.ok(statuses.length >= 1, '事件流补发了旧的 status');
  assert.deepEqual(statuses.filter((one) => /文件读不了/.test(one.text)), [], '旧 status 盖掉了快照的状态');
  assert.equal(page.state.problem(), null);
});

// 第二轮评审 #3：对账确认文件编号没了，和事件流收到 not_found 一样收尾。
test('对账时模块回答 not_found：外壳收到 gone（和事件流收到时一样），事件流不再重连', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  net.answerSnapshot = () => new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这个文件编号' } }), { status: 404, headers: { 'content-type': 'application/json' } });
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  assert.ok(await reached(() => reported.some((event) => event.type === 'gone')), '对账收到 not_found 后没有交 gone');
  const gone = reported.find((event) => event.type === 'gone');
  assert.equal(gone.error.code, 'not_found');
  assert.match(db.sync.gone.message, /没有这个文件编号/);
  assert.ok(reported.some((event) => event.type === 'connection' && !event.connected), '没有报断开');
  const requests = net.eventRequests;
  await sleep(700); // 只用来确认没有多余的事：比前两档重连退避都长，事件流不再重连
  assert.equal(net.eventRequests, requests, '不应再重连');
  assert.equal(db.sync.connected, false);
  assert.equal(reported.filter((event) => event.type === 'gone').length, 1);
});

// 评审 #2：一次请求结果不明之后，重发只收到不是模块给的失败（桥接层没有模块正文的 503），不能把「结果不明」抹掉。
test('结果不明之后重发只收到不是模块给的失败：仍算结果不明，继续重发到总时限，放弃后对账', { timeout: 10_000 }, async (t) => {
  const { db, net, reported, heard } = await start(t, { attemptMs: 1000, limitMs: 1000 });
  // 第一次模块收下了、回执丢了；之后重发都是桥接层回 503、没有模块的正文，直到总时限放弃。
  const bridge = () => {
    net.answerWrite = bridge;
    return new Response('', { status: 503 });
  };
  net.loseReceipt = () => { net.answerWrite = bridge; };
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (failure) => failure);
  net.answerWrite = null;
  assert.equal(error?.code, 'unavailable');
  assert.ok(net.writes.filter((body) => body.writes?.[0]?.path === 'elements/e3').length >= 2, '重发过');
  assert.equal(reported.filter((event) => event.type === 'write-failed').at(-1).unknown, true);
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '没有对账');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '改的');
});

test('写入一直只收到桥接层的 502（模块其实收下了）：在时限内重发，放弃时栏上在核对、不说没保存，对完账「已保存」', { timeout: 10_000 }, async (t) => {
  const { db, net, reported, heard } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 600 });
  const bridge = () => {
    net.answerWrite = bridge;
    return new Response('网关出错', { status: 502 });
  };
  net.loseReceipt = bridge;
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (failure) => failure);
  net.answerWrite = null;
  assert.equal(error?.code, 'unavailable');
  assert.ok(net.writes.length >= 2, '重发过');
  assert.equal(new Set(net.writes.map(({ writeId }) => writeId)).size, 1);
  assert.match(barOf(reported.slice(0, reported.findIndex(({ type }) => type === 'write-failed') + 1)), /^正在和模块核对/);
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked') && barOf(reported) === '已保存'), `对完账是「${barOf(reported)}」`);
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '改的');
});

// 评审 #3：对账的请求还在路上时事件流因换纪元重取过更新的快照，对账那份旧的回答晚到要作废。
test('对账的快照被换纪元后的重取赶在前面：晚到的旧纪元回答作废，不交给编辑器、不改哈希；核对按新的那份完成', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  const now = await buffer.snapshot(id);
  const e5 = now.documents.find((doc) => doc.path === 'elements/e5');
  // 1. 一批结果不明；对账的请求回答旧纪元的快照，等放行才到。
  let release;
  let answered;
  const gate = new Promise((resolve) => { release = resolve; });
  const late = new Promise((resolve) => { answered = resolve; });
  net.answerSnapshot = async () => {
    const old = { ...(await buffer.snapshot(id)), epoch: 'old-epoch' };
    old.documents = old.documents.map((doc) => (doc.path === 'elements/e5' ? { ...doc, sha256: 'old-hash' } : doc));
    await gate;
    answered();
    return new Response(JSON.stringify(old), { headers: { 'content-type': 'application/json' } });
  };
  const arrived = net.nextSnapshot();
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  await arrived;
  // 2. 事件流换纪元（reset），重取到模块现在的快照，接上。
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  net.drop();
  await waitFor(() => db.sync.snapshots === 2 && db.sync.connected, '重取完成、接上');
  // 3. 旧回答这时才到。
  release();
  await late;
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(heard.some((event) => event.epoch === 'old-epoch'), false, '旧纪元的快照交给了编辑器');
  assert.equal(db.sync.position.epoch, now.epoch);
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  await db.capability.write([{ op: 'set', path: 'elements/e5', data: { ...e5.data, text: '之后改的' } }]);
  assert.equal(net.writes.at(-1).writes[0].ifMatch, e5.sha256);
});

test('结果不明期间又有写：成功的写不清掉「核对」；对账请求在路上时又一批结果不明，再取一轮；那批晚到模块的改动经事件流交给编辑器', { timeout: 15_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 500 });
  await waitFor(() => db.sync.connected, '连上');
  const e5 = (await docOf(buffer, id, 'elements/e5')).text;
  // 1. 第一批（e3）：模块收下、回执丢了。对账的请求停在测试控制的点上，回答它到达时模块的样子。
  net.loseReceipt = () => { net.failWrites = Infinity; };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    const now = await buffer.snapshot(id);
    await gate;
    return new Response(JSON.stringify(now), { headers: { 'content-type': 'application/json' } });
  };
  const arrived = net.nextSnapshot();
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '一' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  assert.match(barOf(reported), /^正在和模块核对/);
  await arrived;
  // 2. 成功的写（e4）：回执到了，栏上仍在核对。
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '二' } }]);
  assert.match(barOf(reported), /^正在和模块核对/);
  // 3. 又一批（e5）结果不明：第一次请求模块收下了、排在队里还没执行（测试放行才执行），之后连不上。
  net.delayWrite = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e5', patch: { text: '三' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const from = net.snapshotAt.length;
  // 4. 放行第一轮：它不覆盖 e5 那批，再取一轮才算核对完。
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '对账没完成');
  assert.equal(net.snapshotAt.length - from, 1, '又取了一轮');
  assert.equal(reported.filter((event) => event.type === 'checked').length, 1);
  const resyncs = heard.filter((event) => event.resync);
  assert.equal(resyncs.at(-1).changes['elements/e3'].text, '一');
  assert.equal(resyncs.at(-1).changes['elements/e5'].text, e5);
  assert.ok(await reached(() => barOf(reported) === '已保存'), `栏上：${barOf(reported)}`);
  // 5. e5 那批这时才在模块里执行：它的 change 带这一页的 origin，也交给编辑器（这批结果不明，编辑器不知道它）。
  await net.landDelayed();
  assert.equal((await docOf(buffer, id, 'elements/e5')).text, '三');
  assert.ok(await reached(() => heard.some((event) => !event.resync && event.changes['elements/e5']?.text === '三')), '晚到的改动没交给编辑器');
  // 成功的那批（e4）照旧不回声。
  assert.equal(heard.some((event) => !event.resync && 'elements/e4' in event.changes), false);
  assert.ok(await reached(() => barOf(reported) === '已保存'), `栏上：${barOf(reported)}`);
});

test('排队时就过了总时限、一次都没发出的批不算结果不明，不对账', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { attemptMs: 60_000, limitMs: 300 });
  net.holdWrites = 1;
  const first = db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '在途' } }]).then(() => null, (error) => error);
  await waitFor(() => net.writes.length === 1, '第一批发出');
  const second = db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '排队' } }]).then(() => null, (error) => error);
  // 把页面时钟推过两批的总时限（占住事件循环）：第一批的计时器随后才到点，轮到第二批时它已经过了时限。
  for (const until = performance.now() + 400; performance.now() < until;);
  assert.deepEqual([(await first)?.code, (await second)?.code], ['unavailable', 'unavailable']);
  assert.equal(net.writes.filter((body) => body.writes?.[0]?.path === 'elements/e4').length, 0, '第二批没发出');
  assert.deepEqual(reported.filter((event) => event.type === 'write-failed').map(({ paths, unknown }) => [paths[0], unknown]), [['elements/e3', true], ['elements/e4', false]]);
});

// 0.1.2 第 3 块 #3：update 改的文档已被别人删了，编辑器丢掉这处改动、不再重试；栏上原来却写「正在重试」，露出错误码。
test('改的文档已被别处删掉：编辑器不再重试，栏上照实说、不写「正在重试」', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported } = await start(t);
  const live = await editorOn(t, db);
  const before = live.value()['elements/e8'];
  // 断开事件流，这一页听不到 agent 删了 e8。
  net.blocked = true;
  net.drop();
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent' });
  live.commit({ ...live.value(), 'elements/e8': { ...before, text: '还在改' } });
  await live.flush();
  assert.deepEqual(live.value()['elements/e8'], before, '编辑器丢掉了这处改动');
  assert.equal(live.getSnapshot().pending, 0, '不再重试');
  const failed = reported.filter((event) => event.type === 'write-failed').at(-1);
  assert.equal(failed.error.code, 'missing_document');
  for (const text of [barOf(reported), barOf(reported, live)]) {
    assert.doesNotMatch(text, /正在重试|missing_document/);
    assert.match(text, /有改动没存下，不再重试：改的元素已被别处删掉/);
  }
});
