// 重新载入视图（plugin/view/host/reload.mjs 的 reloader，只给「重新打开」和启动停住时的「重新载入」）：跳回入口用 location.replace(入口地址)，
// 不用 location.reload()（Coda 客户端会取消它）；约 2 秒后页面还在就写明没能重新载入、给「再试一次」；有没保存的改动时「重新打开」先页内确认
// （不跳；等保存完只跳一次；存不了不无声地等；取消什么都不发生）。页内换文件见 test/switching.test.mjs。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { entryOf, leaveNotice, reloader, STUCK_MS, STUCK_TEXT } from '../plugin/view/host/reload.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';

const ENTRY = 'coda-view://view/view/index.html';
const fakeLocation = () => {
  const calls = [];
  return { calls, replace: (url) => calls.push(['replace', url]), reload: () => calls.push(['reload']) };
};
/** 跳转都不生效的重新载入控制；shown 是 show 收到的每一次（null 是收起）。 */
const setup = () => {
  const location = fakeLocation();
  const shown = [];
  const control = reloader({ location, entry: ENTRY, show: (state) => shown.push(state) });
  return { location, shown, control, now: () => shown.at(-1) };
};

test('跳回入口：用 replace，地址是启动时的地址去掉 #', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(entryOf(`${ENTRY}#board=1`), ENTRY);
  assert.equal(entryOf(ENTRY), ENTRY);
  const { location, control } = setup();
  control.reopen();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
});

test('跳转没发生：约 2 秒后写明没能重新载入、给「再试一次」，之前不交；不劝人关掉视图', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { control, location, now } = setup();
  control.reopen();
  t.mock.timers.tick(STUCK_MS - 1);
  assert.equal(now(), null);
  t.mock.timers.tick(1);
  assert.equal(now().text, STUCK_TEXT);
  assert.equal(STUCK_TEXT, '没能重新载入视图。再试一次；还不行就退出 Coda 重开。');
  assert.equal(STUCK_MS, 2000);
  now().again();
  assert.equal(now(), null, '再试时先收起');
  assert.deepEqual(location.calls, [['replace', ENTRY], ['replace', ENTRY]]);
  t.mock.timers.tick(STUCK_MS);
  assert.equal(now().text, STUCK_TEXT);
  control.cancel();
  assert.equal(now(), null);
});

// 视图里不再有整页重载，OA 编辑器的构建产物（plugin/view/editor/、几个编辑器共用的 plugin/view/shared/）也算：OA 自带服务端（createLocalProvider）访问权变化时的
// location.reload() 已随那条走不到的路径从源码里删掉（vendor/open-artifacts/CHANGES.md 2026-12-12）。
test('视图代码里没有 location.reload(', async () => {
  const view = fileURLToPath(new URL('../plugin/view/', import.meta.url));
  const files = (await readdir(view, { recursive: true })).filter((name) => /\.(mjs|js|html)$/.test(name));
  assert.ok(files.includes('host/shell.mjs'));
  for (const dir of ['editor/assets/', 'shared/']) assert.ok(files.some((name) => name.startsWith(dir)), '编辑器产物也在检查之列');
  for (const name of files) assert.ok(!(await readFile(join(view, name), 'utf8')).includes('location.reload('), name);
});

// 0.1.2 第 4 块：换一个文件、重新打开前，编辑器里还有没存上的改动就先页内确认（不用 confirm()：视图的框没有 allow-modals）。
// 保存状态用可控的 `unsaved`、`status`，不靠固定等待：改它之后调 refresh()，就像外壳在保存状态变了时做的。
const settling = { settling: true, lost: 0 };
const confirming = (initial = null) => {
  const location = fakeLocation();
  const asked = [];
  const shown = [];
  const model = { unsaved: initial, status: '保存中' };
  const control = reloader({
    location, entry: ENTRY, show: (state) => shown.push(state), ask: (state) => asked.push(state),
    unsaved: () => model.unsaved, status: () => model.status,
  });
  const open = () => asked.at(-1);
  const choose = (id) => open().choices.find((choice) => choice.id === id).run();
  const ids = () => open()?.choices.map((choice) => choice.id);
  return { location, asked, shown, model, control, open, choose, ids };
};

test('确认的文字：写明会丢、现在的状态；存不了的也说；没有「等保存完」可选时不给这一项', () => {
  const both = leaveNotice({ info: { settling: true, lost: 2 }, status: '保存中 · 有 2 处改动存不了，不再重试：太长', waiting: false });
  assert.equal(both.text, '还有改动没保存完，有 2 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉（保存中 · 有 2 处改动存不了，不再重试：太长）。');
  assert.deepEqual(both.choices.map((choice) => choice.label), ['放弃改动，现在重新打开', '取消'], '有存不了的：等不到，不提供「等」');
  const plain = leaveNotice({ info: settling, status: '保存中', waiting: false });
  assert.deepEqual(plain.choices.map((choice) => choice.label), ['等保存完再重新打开', '放弃改动，现在重新打开', '取消']);
  const lostOnly = leaveNotice({ info: { settling: false, lost: 1 }, status: '已保存 · 有 1 处改动存不了，不再重试：x', waiting: false });
  assert.match(lostOnly.text, /^有 1 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉/);
  assert.deepEqual(lostOnly.choices.map((choice) => choice.id), ['discard', 'cancel']);
  const waiting = leaveNotice({ info: settling, status: '还没存上，正在重试（连不上）', waiting: true });
  assert.equal(waiting.text, '正在等改动保存完，保存好就重新打开（还没存上，正在重试（连不上））。');
  assert.deepEqual(waiting.choices.map((choice) => choice.label), ['放弃改动，现在重新打开', '取消']);
});

test('没有没保存的改动：直接跳，不出现确认', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = confirming(null);
  one.control.confirmReopen();
  assert.deepEqual(one.location.calls, [['replace', ENTRY]]);
  assert.ok(one.asked.every((state) => state === null), '确认从没出现');
});

test('有没保存的改动：不跳，出现确认；取消后什么都不发生，之后保存状态变了也不跳', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, model, control, open, choose, asked } = confirming(settling);
  control.confirmReopen();
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^还有改动没保存完。现在重新打开，没存上的改动会丢掉/);
  choose('cancel');
  assert.equal(asked.at(-1), null);
  model.unsaved = null; // 保存好了
  control.refresh();
  t.mock.timers.tick(STUCK_MS * 2);
  assert.deepEqual(location.calls, []);
  assert.equal(asked.at(-1), null, '取消后保存状态变了，确认不会再出来');
});

test('选「放弃改动」：立刻重新打开', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const two = confirming({ settling: false, lost: 1 });
  two.control.confirmReopen();
  assert.deepEqual(two.ids(), ['discard', 'cancel']);
  two.choose('discard');
  assert.deepEqual(two.location.calls, [['replace', ENTRY]]);
  assert.equal(two.asked.at(-1), null, '跳转开始后确认收起');
});

test('选「等保存完」：保存好才跳，只跳一次，之后的状态变化不再触发', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, model, control, open, choose, ids } = confirming(settling);
  control.confirmReopen();
  choose('wait');
  assert.match(open().text, /^正在等改动保存完，保存好就重新打开（保存中）/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  model.status = '保存中（还有一处）';
  control.refresh();
  assert.match(open().text, /（保存中（还有一处））/, '等的时候现在的状态实时写在确认里');
  assert.deepEqual(location.calls, []);
  model.unsaved = null;
  model.status = '已保存';
  control.refresh();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  control.refresh();
  model.unsaved = settling;
  control.refresh();
  assert.deepEqual(location.calls, [['replace', ENTRY]], '只跳一次');
});

test('选「等保存完」：先叫编辑器把手上的算完；算完就都存好了的当场跳', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const location = fakeLocation();
  let [left, asked] = [settling, null];
  const control = reloader({ location, entry: ENTRY, show() {}, ask: (state) => { asked = state; }, unsaved: () => left, finish: () => { left = null; } });
  control.confirmReopen();
  assert.deepEqual(location.calls, []);
  asked.choices.find(({ id }) => id === 'wait').run();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
});

test('等的过程中变成存不了：不无声地等，退回确认（不再提供「等」），写明丢掉；一直在重试时确认一直开着、状态可见、可以放弃或取消', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, model, control, open, choose, ids, asked } = confirming(settling);
  control.confirmReopen();
  choose('wait');
  // 一直在重试：仍在等，但确认开着、写着现在的状态。
  model.status = '还没存上，正在重试（连不上插件）';
  control.refresh();
  assert.match(open().text, /^正在等改动保存完/);
  assert.match(open().text, /正在重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  // 变成存不了：退回确认。
  model.unsaved = { settling: false, lost: 1 };
  model.status = '已保存 · 有 1 处改动存不了，不再重试：太长';
  control.refresh();
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.deepEqual(location.calls, []);
  // 之后又有改动在送，存不了的还在：不提供「等」（等不到），仍不跳。
  model.unsaved = { settling: true, lost: 1 };
  control.refresh();
  assert.deepEqual(ids(), ['discard', 'cancel']);
  // 存不了的没了、只剩在送的：可以再等。
  model.unsaved = settling;
  control.refresh();
  assert.deepEqual(ids(), ['wait', 'discard', 'cancel']);
  choose('cancel');
  assert.equal(asked.at(-1), null);
  assert.deepEqual(location.calls, []);
});

test('确认开着时又点一次：以最后一次为准，旧的确认上的按钮不再作数', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = confirming(settling);
  one.control.confirmReopen();
  one.choose('wait');
  const stale = one.open().choices.find((choice) => choice.id === 'discard').run;
  one.control.confirmReopen();
  assert.deepEqual(one.ids(), ['wait', 'discard', 'cancel'], '第二次点是全新的一次确认');
  stale();
  assert.deepEqual(one.location.calls, []);
  one.model.unsaved = null;
  one.control.refresh(); // 第二次还没选「等」：保存好了也不自己跳
  assert.deepEqual(one.location.calls, []);
  assert.match(one.open().text, /^改动都保存好了，可以重新打开。/);
  one.choose('discard');
  assert.deepEqual(one.location.calls, [['replace', ENTRY]]);
});

test('确认开着时「重新载入」（启动停住）：不被确认挡住，确认收起、旧的等待作废', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, asked, model, control, choose } = confirming(settling);
  control.confirmReopen();
  choose('wait');
  control.reopen();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  assert.equal(asked.at(-1), null);
  model.unsaved = null;
  control.refresh();
  assert.deepEqual(location.calls, [['replace', ENTRY]], '旧的等待作废，不再跳第二次');
});

// 评审后的两条：等保存的「保存好了」只认保存状态的 unsaved()（这里直接用真的 saveState，不另记一套），「不再有待发的改动」不等于存下了。
const withSaveState = () => {
  const link = createLink();
  const state = saveState();
  const location = fakeLocation();
  const asked = [];
  const control = reloader({ location, entry: ENTRY, show: () => {}, ask: (one) => asked.push(one), unsaved: () => state.unsaved(), status: () => state.text() });
  const send = (...events) => {
    for (const event of events) for (const one of link.take(event)) state.take(one);
    control.refresh();
  };
  const open = () => asked.at(-1);
  const choose = (id) => open().choices.find((choice) => choice.id === id).run();
  const ids = () => open().choices.map((choice) => choice.id);
  send({ type: 'snapshot', seq: 0, saved: true, problem: null });
  return { state, location, asked, control, send, open, choose, ids };
};
const receipt = (seq, ...paths) => ({ type: 'write-end', receipt: { seq, documents: Object.fromEntries(paths.map((path) => [path, {}])) } });

test('等保存时改的元素被别处删掉（编辑器报 dropped、把待发清零）：不跳，留在确认里写明存不了，不再提供「等」', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 1, parked: [] }, { type: 'write-start' });
  control.confirmReopen();
  choose('wait');
  assert.match(open().text, /^正在等改动保存完/);
  // 这一批被模块认作文档已被删掉：编辑器丢掉这处改动，待发清零，保存状态里是「有改动没存上，不再重试」。
  const dropped = { type: 'write-failed', error: { code: 'missing_document', message: '要改的那几处已经不在了：elements/e8' }, paths: ['elements/e8'], dropped: true };
  send(dropped, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉（已保存 · 有改动没存上，不再重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.deepEqual(location.calls, []);
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(location.calls, []);
  choose('cancel');
  assert.equal(open(), null);
});

test('等保存时模块收下了改动却报没写进文件（编辑器已无待发）：不当成保存好，不跳，说明改动只留在插件里；问题解除、写回后才算存下', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 1, parked: [] }, { type: 'write-start' });
  control.confirmReopen();
  choose('wait');
  // 模块收下了（回执、change），编辑器没有待发的了；写回时出错。
  send(receipt(1, 'elements/a'), { type: 'change', actor: 'person', seq: 1 }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^正在等改动保存完/, '收下了还没写回：照常等');
  send({ type: 'status', problem: { code: 'write_failed', message: '没有权限' } });
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^改动已由插件收下，还没写进白板文件。现在重新打开不会丢它们（没写进文件：没有权限）/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  // 问题解除、写回成功：这才是存下了，之前选过「等」不算数（已退回确认），要用户再选。
  send({ type: 'status', problem: null }, { type: 'saved', seq: 1 });
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^等保存的时候有改动没存上，不自动重新打开了。其余的已经保存好，可以重新打开。/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.equal(open().choices[0].label, '重新打开', '没有会丢的了，不叫「放弃改动」');
});

test('等的时候 A 被丢弃、B 还在待发：作废这次等待回到确认；B 随后写回成功仍保留 dropped、不跳，确认里写明有改动没存上', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 2, parked: [] }, { type: 'write-start' });
  control.confirmReopen();
  choose('wait');
  // A 被模块认作文档已被删掉、编辑器丢掉它；B 还在待发（pending 1）。
  const dropped = { type: 'write-failed', error: { code: 'missing_document', message: '要改的那几处已经不在了：elements/a' }, paths: ['elements/a'], dropped: true };
  send(dropped, { type: 'editor-sync', pending: 1, parked: [] });
  assert.match(open().text, /^还有改动没保存完，有 1 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉/);
  assert.deepEqual(ids(), ['discard', 'cancel'], '作废了，不再提供「等」');
  assert.deepEqual(location.calls, []);
  // B 写回成功，A 的丢失提示仍在。
  send({ type: 'write-start' }, receipt(2, 'elements/b'), { type: 'saved', seq: 2 }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在重新打开，没存上的改动会丢掉/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(location.calls, []);
  choose('cancel');
  assert.equal(open(), null);
  control.confirmReopen();
  assert.match(open().text, /^有 1 处改动存不了、不会再重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
});

test('确认的说法和后果一致：只有 held（模块已收下、没写进文件）不说会丢、不叫「放弃改动」；会丢的和 held 并存时各说各的', () => {
  const heldOnly = leaveNotice({ info: { settling: false, lost: 0, held: true }, status: '没写进文件：没有权限', waiting: false });
  assert.equal(heldOnly.text, '改动已由插件收下，还没写进白板文件。现在重新打开不会丢它们（没写进文件：没有权限）。');
  assert.doesNotMatch(heldOnly.text, /会丢掉/);
  assert.deepEqual(heldOnly.choices.map((choice) => choice.label), ['重新打开', '取消']);
  const mixed = leaveNotice({ info: { settling: true, lost: 1, held: true }, status: '保存中', waiting: false });
  assert.equal(mixed.text, '还有改动没保存完，有 1 处改动存不了、不会再重试。现在重新打开，这些没存上的改动会丢掉；另有改动已由插件收下，还没写进白板文件，不会丢（保存中）。');
  assert.deepEqual(mixed.choices.map((choice) => choice.label), ['放弃改动，现在重新打开', '取消']);
  const settlingHeld = leaveNotice({ info: { settling: true, lost: 0, held: true }, status: '保存中', waiting: false });
  assert.match(settlingHeld.text, /^还有改动没保存完。现在重新打开，这些没存上的改动会丢掉；另有改动已由插件收下，还没写进白板文件，不会丢/);
  assert.deepEqual(settlingHeld.choices.map((choice) => choice.id), ['discard', 'cancel']);
});

// 0.1.2 评审：等保存的时候，比已知回执旧的快照、比快照旧的 status 晚到，不能让等待的页面提前跳走、也不能把等待作废。
test('等保存时晚到的旧快照、旧 status：不跳、不作废等待；事件流补上、写回确认后才跳，只跳一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, location, control, send, open, choose } = withSaveState();
  const settled = (seq) => ({ type: 'snapshot', epoch: 'e1', seq, saved: true, problem: null });
  send(settled(3), { type: 'write-start' }, { type: 'write-failed', error: { code: 'unavailable', message: '超时' }, paths: ['elements/a'], unknown: true }, { type: 'editor-sync', pending: 1, parked: [] });
  control.confirmReopen();
  choose('wait');
  send({ type: 'write-start' }, { type: 'write-end', receipt: { epoch: 'e1', seq: 5, documents: { 'elements/b': {} } } }, { type: 'editor-sync', pending: 0, parked: [] });
  send(settled(3), { type: 'checked' }, { type: 'status', epoch: 'e1', seq: 2, problem: { code: 'write_failed', message: '旧的问题' } });
  assert.match(state.text(), /^保存中$/);
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^正在等改动保存完/, '等待没被作废');
  send({ type: 'change', epoch: 'e1', actor: 'person', seq: 5 });
  assert.deepEqual(location.calls, []);
  send({ type: 'saved', epoch: 'e1', seq: 6 });
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  send({ type: 'saved', epoch: 'e1', seq: 6 }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.equal(location.calls.length, 1);
});

// 评审：模块重启后，新纪元的回执先到，旧连接里缓冲的旧纪元事件（status、saved、change、快照、回执）后到：等保存的页面不跳，新纪元写回确认后才跳，只跳一次。
test('等保存时新纪元的回执先到、旧纪元的事件后到：不提前跳；换过去、写回确认后才跳，只跳一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, location, control, send, open, choose } = withSaveState();
  send({ type: 'snapshot', epoch: 'e1', seq: 3, saved: true, problem: null }, { type: 'write-start' });
  control.confirmReopen();
  choose('wait');
  send({ type: 'write-end', receipt: { epoch: 'e2', seq: 1, documents: { 'elements/b': {} } } }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^正在等改动保存完/);
  for (const late of [
    { type: 'status', epoch: 'e1', seq: 9, problem: null },
    { type: 'saved', epoch: 'e1', seq: 10 },
    { type: 'change', epoch: 'e1', actor: 'person', seq: 11 },
    { type: 'snapshot', epoch: 'e1', seq: 12, saved: true, problem: null },
  ]) {
    send(late);
    assert.equal(state.text(), '保存中', `${late.type} 之后：${state.text()}`);
    assert.deepEqual(location.calls, []);
  }
  send({ type: 'snapshot', epoch: 'e2', seq: 0, saved: true, problem: null });
  assert.deepEqual(location.calls, []);
  send({ type: 'saved', epoch: 'e2', seq: 2 });
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  send({ type: 'saved', epoch: 'e1', seq: 14 });
  assert.equal(location.calls.length, 1);
});
