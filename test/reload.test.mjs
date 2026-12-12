// 重新载入视图（plugin/view/host/reload.mjs）：跳回入口用 location.replace(入口地址)，不用 location.reload()（Coda 客户端会取消它）；
// 约 2 秒后页面还在就交出说明，有 coda.close 才给关掉视图的函数；「换一个白板」清不掉上次打开就不跳；新的一次开始时收起上一次的提示和计时器；
// 有没保存的改动时「换一个白板」「重新打开」先页内确认（不跳、不清上次打开；等保存完只跳一次；存不了不无声地等；取消什么都不发生；再点以最后一次为准）。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { entryOf, leaveNotice, reloader, STUCK_MS, stuckNotice } from '../plugin/view/host/reload.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';

const ENTRY = 'coda-view://view/view/index.html';
const fakeLocation = () => {
  const calls = [];
  return { calls, replace: (url) => calls.push(['replace', url]), reload: () => calls.push(['reload']) };
};
/** 跳转都不生效的重新载入控制；shown 是 show 收到的每一次（null 是收起）。 */
const setup = (coda = {}) => {
  const location = fakeLocation();
  const shown = [];
  const control = reloader({ location, entry: ENTRY, coda, show: (state) => shown.push(state) });
  return { location, shown, control, now: () => shown.at(-1) };
};
const failing = async () => { throw new Error('连不上插件模块'); };

test('跳回入口：用 replace，地址是启动时的地址去掉 #', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(entryOf(`${ENTRY}#board=1`), ENTRY);
  assert.equal(entryOf(ENTRY), ENTRY);
  const { location, control } = setup();
  control.reopen();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
});

test('跳转没发生：约 2 秒后交出说明，之前不交', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { control, now } = setup();
  control.reopen();
  t.mock.timers.tick(STUCK_MS - 1);
  assert.equal(now(), null);
  t.mock.timers.tick(1);
  assert.equal(now().text, '没能重新载入视图。关掉白板视图再打开就行。');
  assert.equal(STUCK_MS, 2000);
});

test('说明：有 coda.close 才有关掉视图的函数；「上次打开已经清掉」只在清掉之后写', () => {
  let closed = 0;
  const withClose = stuckNotice({ forgotten: true, coda: { close: () => { closed += 1; } } });
  assert.equal(withClose.text, '上次打开的白板已经清掉。没能重新载入视图。关掉白板视图再打开就行。');
  withClose.close();
  assert.equal(closed, 1);
  const reopenOnly = stuckNotice({ forgotten: false, coda: {} });
  assert.equal(reopenOnly.text, '没能重新载入视图。关掉白板视图再打开就行。');
  assert.equal(reopenOnly.close, null);
  assert.equal(stuckNotice({ forgotten: false, coda: undefined }).close, null);
});

test('换一个白板：清掉了才跳，被挡时说明写上已经清掉；清不掉不跳，写明原因', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ok = setup();
  await ok.control.switchBoard(async () => {});
  assert.deepEqual(ok.location.calls, [['replace', ENTRY]]);
  t.mock.timers.tick(STUCK_MS);
  assert.match(ok.now().text, /^上次打开的白板已经清掉。/);
  const bad = setup();
  await bad.control.switchBoard(failing);
  assert.deepEqual(bad.location.calls, []);
  assert.deepEqual(bad.now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
  t.mock.timers.tick(STUCK_MS);
  assert.equal(bad.now().text, '没能清掉上次打开的白板，没有换：连不上插件模块');
});

test('先出现退路，再换一个白板且清不掉：看到的是失败原因，旧的退路不会再盖上来', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { control, now } = setup({ close() {} });
  control.reopen();
  t.mock.timers.tick(STUCK_MS);
  assert.match(now().text, /没能重新载入视图/);
  await control.switchBoard(failing);
  assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
  // 上一次的计时器还没到点时就开始新的一次：它被停掉，不会盖住失败原因。
  control.reopen();
  t.mock.timers.tick(STUCK_MS - 1);
  await control.switchBoard(failing);
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
});

test('两次清除重叠、第一次比第二次晚返回：看到的是第二次的结果', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  // 第一次清掉了（晚到），第二次清不掉：只显示第二次的失败原因，不跳转、到点也不出退路。
  {
    const { location, control, now } = setup({ close() {} });
    const first = deferred();
    const second = deferred();
    const one = control.switchBoard(() => first.promise);
    const two = control.switchBoard(() => second.promise);
    second.reject(new Error('第二次清不掉'));
    await two;
    first.resolve();
    await one;
    assert.deepEqual(location.calls, []);
    t.mock.timers.tick(STUCK_MS);
    assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：第二次清不掉', close: null });
  }
  // 第一次清不掉（晚到），第二次清掉了：只跳一次，到点出第二次的退路，不出第一次的失败原因。
  {
    const { location, control, now } = setup({ close() {} });
    const first = deferred();
    const second = deferred();
    const one = control.switchBoard(() => first.promise);
    const two = control.switchBoard(() => second.promise);
    second.resolve();
    await two;
    first.reject(new Error('第一次清不掉'));
    await one;
    assert.deepEqual(location.calls, [['replace', ENTRY]]);
    assert.equal(now(), null);
    t.mock.timers.tick(STUCK_MS);
    assert.equal(now().text, '上次打开的白板已经清掉。没能重新载入视图。关掉白板视图再打开就行。');
  }
});

// 视图里不再有整页重载，OA 编辑器的构建产物（plugin/view/editor/）也算：OA 自带服务端（createLocalProvider）访问权变化时的
// location.reload() 已随那条走不到的路径从源码里删掉（vendor/open-artifacts/CHANGES.md 2026-12-12）。
test('视图代码里没有 location.reload(', async () => {
  const view = fileURLToPath(new URL('../plugin/view/', import.meta.url));
  const files = (await readdir(view, { recursive: true })).filter((name) => /\.(mjs|js|html)$/.test(name));
  assert.ok(files.includes('host/shell.mjs'));
  assert.ok(files.some((name) => name.startsWith('editor/assets/')), '编辑器产物也在检查之列');
  for (const name of files) assert.ok(!(await readFile(join(view, name), 'utf8')).includes('location.reload('), name);
});

// 0.1.2 第 4 块：换一个白板、重新打开前，编辑器里还有没保存的改动就先页内确认（不用 confirm()：视图的框没有 allow-modals）。
// 保存状态用可控的 `unsaved`、`status`，不靠固定等待：改它之后调 refresh()，就像外壳在保存状态变了时做的。
const settling = { settling: true, lost: 0 };
const confirming = (initial = null, coda = {}) => {
  const location = fakeLocation();
  const asked = [];
  const shown = [];
  const forgets = [];
  const model = { unsaved: initial, status: '保存中' };
  const control = reloader({
    location, entry: ENTRY, coda, show: (state) => shown.push(state), ask: (state) => asked.push(state),
    unsaved: () => model.unsaved, status: () => model.status,
  });
  const forget = async () => { forgets.push(model.status); };
  const open = () => asked.at(-1);
  const choose = (id) => open().choices.find((choice) => choice.id === id).run();
  const ids = () => open()?.choices.map((choice) => choice.id);
  return { location, asked, shown, forgets, model, control, forget, open, choose, ids };
};

test('确认的文字：写明会丢、栏上现在的状态；存不了的也说；没有「等保存完」可选时不给这一项', () => {
  const both = leaveNotice({ kind: 'switch', info: { settling: true, lost: 2 }, status: '保存中 · 有 2 处改动存不了，不再重试：太长', waiting: false });
  assert.equal(both.text, '还有改动没保存完，有 2 处改动存不了、不会再重试。现在换一个白板，没保存的改动会丢掉（栏上：保存中 · 有 2 处改动存不了，不再重试：太长）。');
  assert.deepEqual(both.choices.map((choice) => choice.label), ['放弃改动，现在切换', '取消'], '有存不了的：等不到，不提供「等」');
  const plain = leaveNotice({ kind: 'switch', info: settling, status: '保存中', waiting: false });
  assert.deepEqual(plain.choices.map((choice) => choice.label), ['等保存完再切换', '放弃改动，现在切换', '取消']);
  const lostOnly = leaveNotice({ kind: 'reopen', info: { settling: false, lost: 1 }, status: '已保存 · 有 1 处改动存不了，不再重试：x', waiting: false });
  assert.match(lostOnly.text, /^有 1 处改动存不了、不会再重试。现在重新打开，没保存的改动会丢掉/);
  assert.deepEqual(lostOnly.choices.map((choice) => choice.id), ['discard', 'cancel']);
  const waiting = leaveNotice({ kind: 'reopen', info: settling, status: '还没保存，正在重试：改动没送到模块（连不上）', waiting: true });
  assert.equal(waiting.text, '正在等改动保存完，保存好就重新打开（栏上：还没保存，正在重试：改动没送到模块（连不上））。');
  assert.deepEqual(waiting.choices.map((choice) => choice.label), ['放弃改动，现在重新打开', '取消']);
});

test('没有没保存的改动：直接跳，不出现确认；「换一个白板」照常清掉上次打开再跳；重新打开直接跳', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = confirming(null);
  await one.control.confirmSwitch(one.forget);
  assert.deepEqual(one.forgets, ['保存中']);
  assert.deepEqual(one.location.calls, [['replace', ENTRY]]);
  assert.ok(one.asked.every((state) => state === null), '确认从没出现');
  const two = confirming(null);
  two.control.confirmReopen();
  assert.deepEqual(two.location.calls, [['replace', ENTRY]]);
  assert.ok(two.asked.every((state) => state === null));
});

test('有没保存的改动：不跳、不清「上次打开」，出现确认；取消后什么都不发生，之后保存状态变了也不跳', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, model, control, forget, open, choose, asked } = confirming(settling);
  await control.confirmSwitch(forget);
  assert.deepEqual(location.calls, []);
  assert.deepEqual(forgets, []);
  assert.match(open().text, /^还有改动没保存完。现在换一个白板，没保存的改动会丢掉/);
  choose('cancel');
  assert.equal(asked.at(-1), null);
  model.unsaved = null; // 保存好了
  control.refresh();
  t.mock.timers.tick(STUCK_MS * 2);
  assert.deepEqual(location.calls, []);
  assert.deepEqual(forgets, []);
  assert.equal(asked.at(-1), null, '取消后保存状态变了，确认不会再出来');
});

test('选「放弃改动」：立刻切换（先清「上次打开」再跳）；重新打开立刻跳', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = confirming(settling);
  await one.control.confirmSwitch(one.forget);
  one.choose('discard');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(one.forgets, ['保存中']);
  assert.deepEqual(one.location.calls, [['replace', ENTRY]]);
  assert.equal(one.asked.at(-1), null, '跳转开始后确认收起');
  const two = confirming({ settling: false, lost: 1 });
  two.control.confirmReopen();
  assert.deepEqual(two.ids(), ['discard', 'cancel']);
  two.choose('discard');
  assert.deepEqual(two.location.calls, [['replace', ENTRY]]);
});

test('选「等保存完」：保存好才跳，只跳一次，之后的状态变化不再触发；等的时候不清「上次打开」', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, model, control, forget, open, choose, ids } = confirming(settling);
  await control.confirmSwitch(forget);
  choose('wait');
  assert.match(open().text, /^正在等改动保存完，保存好就换一个白板（栏上：保存中）/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  model.status = '保存中（还有一处）';
  control.refresh();
  assert.match(open().text, /栏上：保存中（还有一处）/, '等的时候栏上的状态实时写在确认里');
  assert.deepEqual(location.calls, []);
  assert.deepEqual(forgets, []);
  model.unsaved = null;
  model.status = '已保存';
  control.refresh();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(forgets, ['已保存']);
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  control.refresh();
  model.unsaved = settling;
  control.refresh();
  assert.deepEqual(location.calls, [['replace', ENTRY]], '只跳一次');
});

test('等的过程中变成存不了：不无声地等，退回确认（不再提供「等」），写明丢掉；一直在重试时确认一直开着、状态可见、可以放弃或取消', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, model, control, forget, open, choose, ids, asked } = confirming(settling);
  await control.confirmSwitch(forget);
  choose('wait');
  // 一直在重试：仍在等，但确认开着、写着现在的状态。
  model.status = '还没保存，正在重试：改动没送到模块（连不上插件模块）';
  control.refresh();
  assert.match(open().text, /^正在等改动保存完/);
  assert.match(open().text, /正在重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  // 变成存不了：退回确认。
  model.unsaved = { settling: false, lost: 1 };
  model.status = '已保存 · 有 1 处改动存不了，不再重试：太长';
  control.refresh();
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在换一个白板，没保存的改动会丢掉/);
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

test('确认开着时又点一次：以最后一次为准；旧的等待作废，保存好后只跳一次、清「上次打开」不落空', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // 先等「换一个白板」，又点「重新打开」：保存好后只重新打开，不清「上次打开」。
  const one = confirming(settling);
  await one.control.confirmSwitch(one.forget);
  one.choose('wait');
  const staleWait = one.open().choices.find((choice) => choice.id === 'discard').run;
  one.control.confirmReopen();
  assert.match(one.open().text, /现在重新打开/);
  staleWait(); // 旧确认上的按钮被点到：什么都不做
  assert.deepEqual(one.location.calls, []);
  one.choose('wait');
  one.model.unsaved = null;
  one.control.refresh();
  await Promise.resolve();
  assert.deepEqual(one.location.calls, [['replace', ENTRY]]);
  assert.deepEqual(one.forgets, [], '后一次是「重新打开」，没有清「上次打开」');
  // 先等「重新打开」，又点「换一个白板」：保存好后清一次再跳一次。
  const two = confirming(settling);
  two.control.confirmReopen();
  two.choose('wait');
  await two.control.confirmSwitch(two.forget);
  assert.match(two.open().text, /现在换一个白板/);
  two.choose('wait');
  two.model.unsaved = null;
  two.control.refresh();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(two.forgets.length, 1);
  assert.deepEqual(two.location.calls, [['replace', ENTRY]]);
  // 同一个动作连点两次：只有一个确认、一次等待。
  const three = confirming(settling);
  await three.control.confirmSwitch(three.forget);
  three.choose('wait');
  await three.control.confirmSwitch(three.forget);
  assert.deepEqual(three.ids(), ['wait', 'discard', 'cancel'], '第二次点是全新的一次确认');
  three.model.unsaved = null;
  three.control.refresh(); // 第二次还没选「等」：保存好了也不自己跳
  assert.deepEqual(three.location.calls, []);
  assert.match(three.open().text, /^改动都保存好了，可以换一个白板。/);
  assert.deepEqual(three.ids(), ['discard', 'cancel']);
  assert.equal(three.open().choices[0].label, '切换');
  three.choose('discard');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(three.location.calls, [['replace', ENTRY]]);
  assert.equal(three.forgets.length, 1);
});

test('确认开着时「重新载入」（启动停住）或直接的重新打开：不被确认挡住，确认收起、旧的等待作废', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, asked, model, control, forget, choose } = confirming(settling);
  await control.confirmSwitch(forget);
  choose('wait');
  control.reopen();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  assert.equal(asked.at(-1), null);
  model.unsaved = null;
  control.refresh();
  assert.deepEqual(location.calls, [['replace', ENTRY]], '旧的等待作废，不再跳第二次');
});

// 评审后的三条：等保存的「保存好了」只认保存状态的 unsaved()（这里直接用真的 saveState，不另记一套），「不再有待发的改动」不等于存下了；
// 清「上次打开」是异步的，跳走前最后再核对一次。
const withSaveState = () => {
  const state = saveState();
  const location = fakeLocation();
  const asked = [];
  const forgets = [];
  const control = reloader({ location, entry: ENTRY, coda: {}, show: () => {}, ask: (one) => asked.push(one), unsaved: () => state.unsaved(), status: () => state.text() });
  const send = (...events) => {
    for (const event of events) state.take(event);
    control.refresh();
  };
  const open = () => asked.at(-1);
  const choose = (id) => open().choices.find((choice) => choice.id === id).run();
  const ids = () => open().choices.map((choice) => choice.id);
  send({ type: 'snapshot', seq: 0, saved: true, problem: null });
  return { state, location, asked, forgets, control, send, open, choose, ids };
};
const receipt = (seq, ...paths) => ({ type: 'write-end', receipt: { seq, documents: Object.fromEntries(paths.map((path) => [path, {}])) } });

test('等保存时改的元素被别处删掉（编辑器报 dropped、把待发清零）：不跳，留在确认里写明存不了，不再提供「等」', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 1, parked: [] }, { type: 'write-start' });
  await control.confirmSwitch(async () => { forgets.push(1); });
  choose('wait');
  assert.match(open().text, /^正在等改动保存完/);
  // 这一批被模块认作文档已被删掉：编辑器丢掉这处改动，待发清零，保存状态里是「有改动没存下，不再重试」。
  const dropped = { type: 'write-failed', error: { code: 'missing_document', message: '要改的文档已经不在了：elements/e8' }, paths: ['elements/e8'], dropped: true };
  send(dropped, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在换一个白板，没保存的改动会丢掉（栏上：已保存 · 有改动没存下，不再重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.deepEqual(location.calls, []);
  assert.deepEqual(forgets, [], '没有清「上次打开」');
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(location.calls, []);
  choose('cancel');
  assert.equal(open(), null);
});

test('等保存时模块收下了改动却报写回失败（编辑器已无待发）：不当成保存好，不跳，说明改动只留在插件里；问题解除、写回后才算存下', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 1, parked: [] }, { type: 'write-start' });
  await control.confirmReopen();
  choose('wait');
  // 模块收下了（回执、change），编辑器没有待发的了；写回时出错。
  send(receipt(1, 'elements/a'), { type: 'change', actor: 'person', seq: 1 }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^正在等改动保存完/, '收下了还没写回：照常等');
  send({ type: 'status', problem: { code: 'write_failed', message: '没有权限' } });
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^改动已由插件收下，还没写进白板文件。现在重新打开不会丢它们（栏上：写回失败：没有权限）/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.deepEqual(forgets, []);
  // 问题解除、写回成功：这才是存下了，之前选过「等」不算数（已退回确认），要用户再选。
  send({ type: 'status', problem: null }, { type: 'saved', seq: 1 });
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^等保存的时候有改动没存下，不自动重新打开了。其余的已经保存好，可以重新打开。/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  assert.equal(open().choices[0].label, '重新打开', '没有会丢的了，不叫「放弃改动」');
});

test('等保存结束后清「上次打开」的这一段里用户又改了东西：跳走前再核对，不跳，回到确认；再等保存好才跳（清两次）', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, control, send, open, choose, ids } = withSaveState();
  const deferred = () => {
    let resolve;
    const promise = new Promise((yes) => { resolve = yes; });
    return { promise, resolve };
  };
  const slow = [deferred(), deferred()];
  const forget = () => { forgets.push(1); return slow[forgets.length - 1].promise; };
  send({ type: 'editor-sync', pending: 1, parked: [] });
  await control.confirmSwitch(forget);
  choose('wait');
  send({ type: 'editor-sync', pending: 0, parked: [] }); // 保存好了：开始清「上次打开」
  assert.equal(forgets.length, 1);
  assert.deepEqual(location.calls, []);
  send({ type: 'editor-sync', pending: 1, parked: [] }); // 清的时候用户又改了一处
  slow[0].resolve();
  await slow[0].promise;
  await Promise.resolve();
  assert.deepEqual(location.calls, [], '有没保存的改动，不跳');
  assert.match(open().text, /^还有改动没保存完。现在换一个白板/);
  assert.deepEqual(ids(), ['wait', 'discard', 'cancel']);
  choose('wait');
  send({ type: 'editor-sync', pending: 0, parked: [] });
  slow[1].resolve();
  await slow[1].promise;
  await Promise.resolve();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  assert.equal(forgets.length, 2);
  assert.equal(open(), null);
});

test('没有没保存的改动时点「换一个白板」，清「上次打开」的这一段里又改了东西：同样不跳；选「放弃」的不再核对', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, control, send, open, choose } = withSaveState();
  let finish;
  const slow = () => new Promise((resolve) => { finish = resolve; });
  const pendingSwitch = control.confirmSwitch(slow);
  send({ type: 'editor-sync', pending: 1, parked: [] });
  finish();
  await pendingSwitch;
  assert.deepEqual(location.calls, []);
  assert.match(open().text, /^还有改动没保存完/);
  // 用户选「放弃」：知道会丢，不再核对，直接跳。
  choose('discard');
  finish();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
});

test('等的时候 A 被丢弃、B 还在待发：作废这次等待回到确认；B 随后写回成功仍保留 dropped、不跳，确认里写明有改动没存下', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { location, forgets, control, send, open, choose, ids } = withSaveState();
  send({ type: 'editor-sync', pending: 2, parked: [] }, { type: 'write-start' });
  await control.confirmSwitch(async () => { forgets.push(1); });
  choose('wait');
  // A 被模块认作文档已被删掉、编辑器丢掉它；B 还在待发（pending 1）。
  const dropped = { type: 'write-failed', error: { code: 'missing_document', message: '要改的文档已经不在了：elements/a' }, paths: ['elements/a'], dropped: true };
  send(dropped, { type: 'editor-sync', pending: 1, parked: [] });
  assert.match(open().text, /^还有改动没保存完，有 1 处改动存不了、不会再重试。现在换一个白板，没保存的改动会丢掉/);
  assert.deepEqual(ids(), ['discard', 'cancel'], '作废了，不再提供「等」');
  assert.deepEqual(location.calls, []);
  // B 写回成功，A 的丢失提示仍在。
  send({ type: 'write-start' }, receipt(2, 'elements/b'), { type: 'saved', seq: 2 }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.deepEqual(location.calls, []);
  assert.deepEqual(forgets, []);
  assert.match(open().text, /^有 1 处改动存不了、不会再重试。现在换一个白板，没保存的改动会丢掉/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(location.calls, []);
  choose('cancel');
  assert.equal(open(), null);
  await control.confirmReopen();
  assert.match(open().text, /^有 1 处改动存不了、不会再重试/);
  assert.deepEqual(ids(), ['discard', 'cancel']);
});

test('确认的说法和后果一致：只有 held（模块已收下、没写进文件）不说会丢、不叫「放弃改动」；会丢的和 held 并存时各说各的', () => {
  const heldOnly = leaveNotice({ kind: 'switch', info: { settling: false, lost: 0, held: true }, status: '写回失败：没有权限', waiting: false });
  assert.equal(heldOnly.text, '改动已由插件收下，还没写进白板文件。现在换一个白板不会丢它们（栏上：写回失败：没有权限）。');
  assert.doesNotMatch(heldOnly.text, /会丢掉/);
  assert.deepEqual(heldOnly.choices.map((choice) => choice.label), ['切换', '取消']);
  const reopen = leaveNotice({ kind: 'reopen', info: { settling: false, lost: 0, held: true }, status: '写回失败', waiting: false });
  assert.deepEqual(reopen.choices.map((choice) => choice.label), ['重新打开', '取消']);
  assert.match(reopen.text, /现在重新打开不会丢它们/);
  const mixed = leaveNotice({ kind: 'switch', info: { settling: true, lost: 1, held: true }, status: '保存中', waiting: false });
  assert.equal(mixed.text, '还有改动没保存完，有 1 处改动存不了、不会再重试。现在换一个白板，这些没保存的改动会丢掉；另有改动已由插件收下，还没写进白板文件，不会丢（栏上：保存中）。');
  assert.deepEqual(mixed.choices.map((choice) => choice.label), ['放弃改动，现在切换', '取消']);
  const settlingHeld = leaveNotice({ kind: 'switch', info: { settling: true, lost: 0, held: true }, status: '保存中', waiting: false });
  assert.match(settlingHeld.text, /^还有改动没保存完。现在换一个白板，这些没保存的改动会丢掉；另有改动已由插件收下，还没写进白板文件，不会丢/);
  assert.deepEqual(settlingHeld.choices.map((choice) => choice.id), ['discard', 'cancel']);
});

// 0.1.2 评审：等保存的时候，比已知回执旧的快照、比快照旧的 status 晚到，不能让等待的页面提前跳走、也不能把等待作废。
test('等保存时晚到的旧快照、旧 status：不跳、不作废等待；事件流补上、写回确认后才跳，只跳一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, location, control, send, open, choose } = withSaveState();
  const settled = (seq) => ({ type: 'snapshot', epoch: 'e1', seq, saved: true, problem: null });
  send(settled(3), { type: 'write-start' }, { type: 'write-failed', error: { code: 'unavailable', message: '超时' }, paths: ['elements/a'], unknown: true }, { type: 'editor-sync', pending: 1, parked: [] });
  await control.confirmReopen();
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
test('等保存时新纪元的回执先到、旧纪元的事件后到：不回到旧纪元，不提前跳；新纪元写回确认后才跳，只跳一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, location, control, send, open, choose } = withSaveState();
  send({ type: 'snapshot', epoch: 'e1', seq: 3, saved: true, problem: null }, { type: 'write-start' });
  await control.confirmReopen();
  choose('wait');
  send({ type: 'write-end', receipt: { epoch: 'e2', seq: 1, documents: { 'elements/b': {} } } }, { type: 'editor-sync', pending: 0, parked: [] });
  assert.match(open().text, /^正在等改动保存完/);
  for (const late of [
    { type: 'status', epoch: 'e1', seq: 9, problem: null },
    { type: 'saved', epoch: 'e1', seq: 10 },
    { type: 'change', epoch: 'e1', actor: 'person', seq: 11 },
    { type: 'snapshot', epoch: 'e1', seq: 12, saved: true, problem: null },
    { type: 'write-end', receipt: { epoch: 'e1', seq: 13, documents: {} } },
  ]) {
    send(late);
    assert.equal(state.text(), '保存中', `${late.type} 之后：${state.text()}`);
    assert.deepEqual(location.calls, []);
  }
  send({ type: 'saved', epoch: 'e2', seq: 2 });
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
  send({ type: 'saved', epoch: 'e1', seq: 14 });
  assert.equal(location.calls.length, 1);
});
