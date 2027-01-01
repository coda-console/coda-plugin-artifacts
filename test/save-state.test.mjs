// 外壳栏的保存状态（plugin/view/host/save-state.mjs）：「改动没被收下」跟着编辑器报的搁置列表（editor-sync）走，撤销后列表变空，提示随之消失；
// 原因优先用模块拒收那批时说的。编辑器还有没送出、没搁置的改动（pending 多于 parked）时不写「已保存」；暂时性的拒绝写在第一段「还没保存，正在重试」，
// 下一次写成功或编辑器没有要送的了就清；写入结果不明时是「正在核对」，对账完成才清；改的文档已被别处删掉时照实说不再重试。
// 编辑器那一侧的搁置列表见 test/editor.test.mjs。unsaved()：换白板、重新打开前问不问（reload.mjs 的确认）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLink } from '../plugin/view/host/link.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { call } from '../plugin/view/host/service.mjs';

const receipt = (seq, ...paths) => ({ type: 'write-end', receipt: { seq, documents: Object.fromEntries(paths.map((path) => [path, {}])) } });
const failed = (code, message, parked, ...paths) => ({ type: 'write-failed', error: { code, message }, paths, parked });
// 编辑器的同步状态：pending 是没写完的文档数，含搁置的（OA live-store 的 pendingCount），这里默认只有搁置的那几处。
const editor = (...parked) => ({ type: 'editor-sync', pending: parked.length, parked });
const waiting = (pending, ...parked) => ({ type: 'editor-sync', pending, parked });
const parkedDoc = (path, message = 'This change can’t be stored (白板最多 800 个元素).', refused = false) => ({ path, message, refused });

function stepper() {
  const state = saveState();
  return (...events) => {
    for (const event of events) state.take(event);
    return state.text();
  };
}

test('没成为一步的、照记录认出来的：回执的序号再新也不算新改动；没写回的照旧等着写回', () => {
  for (const flag of ['idle', 'recorded']) {
    const step = stepper();
    const done = (seq) => ({ type: 'write-end', receipt: { ...receipt(seq, 'layers/a').receipt, [flag]: true } });
    assert.equal(step({ type: 'snapshot', seq: 3, saved: true, problem: null }, done(9)), '已保存', flag);
    assert.equal(step({ type: 'change', seq: 10, actor: 'person' }, done(11)), '保存中', flag);
    assert.equal(step({ type: 'saved', seq: 12 }), '已保存', flag);
  }
});

test('拒收回执到达之后撤销：编辑器列出搁置时提示（用模块的原因），撤销后编辑器的列表变空，提示消失', () => {
  const step = stepper();
  assert.equal(step({ type: 'snapshot', seq: 0, saved: true, problem: null }), '已保存');
  // 模块拒收一批（两个路径）；编辑器只把真正搁置的 a 列出来。
  step({ type: 'write-start' }, failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a', 'elements/b'));
  assert.equal(step(editor(parkedDoc('elements/a'))), '已保存 · 有 1 处改动插件没收下，不再重试：白板最多 800 个元素');
  // 撤销：编辑器的列表变空。没有新的写，提示也消失。
  assert.equal(step(editor()), '已保存');
});

test('拒收回执到达之前撤销：模块拒收了，但编辑器没有搁置任何文档，就不提示', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' });
  // 写还在路上就撤销了；拒收回执到达，编辑器的搁置列表仍是空的。
  assert.equal(step(failed('invalid', '不是 OA 能读的元素', true, 'elements/a'), editor()), '已保存');
});

test('只有外壳这边的拒收、没有编辑器的列表时不提示（不再按整批的路径猜）', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' });
  assert.equal(step(failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a')), '已保存');
});

test('编辑器自己挡下的（refused）用编辑器的说法；暂时性的拒绝写在第一段，下一次写成功就清', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  assert.equal(step(editor(parkedDoc('elements/a', 'Text over 20000 characters', true))), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step({ type: 'write-start' }, failed('unavailable', '连不上', false, 'elements/c')), '还没存上，正在重试（连不上插件：连不上） · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step({ type: 'write-start' }, receipt(1, 'elements/c'), { type: 'saved', seq: 2 }), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step(editor()), '已保存');
});

test('几处以编辑器为准；同一路径后来写成功，模块的原因不再拿来用', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' }, failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a'));
  assert.match(step(editor(parkedDoc('elements/a'), parkedDoc('elements/b'))), /有 2 处改动插件没收下/);
  step({ type: 'write-start' }, receipt(3, 'elements/b'), { type: 'saved', seq: 4 });
  // a 写成功了，编辑器又因别的原因把它搁置：用编辑器的说法。
  step({ type: 'write-start' }, receipt(5, 'elements/a'), { type: 'saved', seq: 6 });
  assert.equal(step(editor(parkedDoc('elements/a', '另一个原因'))), '已保存 · 有 1 处改动插件没收下，不再重试：另一个原因');
});

test('页面重开（新的保存状态）不带上次的提示', () => {
  const before = stepper();
  before({ type: 'write-start' }, failed('invalid', '不是 OA 能读的元素', true, 'elements/a'));
  assert.match(before(editor(parkedDoc('elements/a'))), /插件没收下/);
  const reopened = stepper();
  assert.equal(reopened({ type: 'snapshot', seq: 0, saved: true, problem: null }), '已保存');
});

// 第二次整体评审 #1：改动还没进模块时栏上不能显示「已保存」，人看到「已保存」就关掉视图，没送出的改动就丢了。
test('冲突后等重试：第一段写明还没保存、正在重试，不出现「已保存」；重试成功、写回后回到「已保存」', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  // 人删一个元素，agent 刚改过它：编辑器发出（在途也算 pending），模块以 conflict 拒绝，编辑器留着它、退避后重发。
  assert.equal(step(waiting(1), { type: 'write-start' }), '保存中');
  assert.equal(step(failed('conflict', 'elements/e3 已被别处改过', false, 'elements/e3')), '还没存上，正在重试（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 退避期间人又改了别处：还是那一行，不是「已保存」。
  assert.equal(step(waiting(2)), '还没存上，正在重试（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 重发出去、还没回执：仍写着在重试（上一次的拒绝还没被成功的写盖过）。
  assert.equal(step({ type: 'write-start' }), '还没存上，正在重试（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 重试成功：回执到了、模块还没写回文件，是「保存中」；编辑器写完、模块写回，回到「已保存」。
  assert.equal(step(receipt(3, 'elements/e3')), '保存中');
  assert.equal(step(waiting(0)), '保存中');
  assert.equal(step({ type: 'saved', seq: 3 }), '已保存');
});

test('log_failed 等暂时性的拒绝同样写在第一段；模块报的写回问题在时排在它后面', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' });
  assert.equal(step(failed('log_failed', '磁盘满了', false, 'elements/a')), '还没存上，正在重试（版本记录写不进去：磁盘满了）');
  assert.equal(step({ type: 'status', problem: { code: 'write_failed', message: '没有权限' } }), '没写进文件：没有权限 · 还没存上，正在重试（版本记录写不进去：磁盘满了）');
});

test('编辑器攒批、还没发出：模块里什么都没变，栏上也是「保存中」；只剩搁置的改动时照旧「已保存」加搁置提示', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  assert.equal(step(waiting(1)), '保存中');
  assert.equal(step(waiting(0)), '已保存');
  // 搁置的那处算在 pending 里，不算没送出的。
  assert.equal(step(waiting(1, parkedDoc('elements/a', 'Text over 20000 characters', true))), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step(waiting(2, parkedDoc('elements/a', 'Text over 20000 characters', true))), '保存中 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
});

test('被拒后撤销了那处改动：编辑器没有要送的了，「正在重试」随之消失', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' }, failed('unavailable', '连不上', false, 'elements/a'));
  assert.equal(step(waiting(1)), '还没存上，正在重试（连不上插件：连不上）');
  assert.equal(step(waiting(0)), '已保存');
});

// 0.1.2 第 3 块 #2：一批写结果不明（可能已经进了模块），对账成功之前栏上不能写「已保存」。
test('写入结果不明：第一段是「正在核对」，成功的写、编辑器没有要送的了都不清掉它；对账完成（checked）才回到上面的判断', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' });
  const unknown = { ...failed('unavailable', '45 秒内没送到', false, 'elements/e3'), unknown: true };
  const checking = '正在核对：还不知道改动送到没有（连不上插件：45 秒内没送到）';
  assert.equal(step(unknown), checking);
  assert.equal(step(waiting(0)), checking);
  assert.equal(step({ type: 'write-start' }, receipt(2, 'elements/e4'), { type: 'saved', seq: 2 }), checking);
  // 又被暂时拒绝一批：核对仍在第一段。
  assert.equal(step({ type: 'write-start' }, failed('conflict', 'elements/e5 已被别处改过', false, 'elements/e5')), checking);
  assert.equal(step({ type: 'checked' }), '还没存上，正在重试（和别处的改动撞上了：elements/e5 已被别处改过）');
  assert.equal(step(waiting(0)), '已保存');
  // 模块报的写回问题在时，核对排在它后面。
  step({ type: 'write-start' }, unknown, { type: 'status', problem: { code: 'write_failed', message: '没有权限' } });
  assert.equal(step(), `没写进文件：没有权限 · ${checking}`);
});

// 0.1.2 第 3 块 #3：update 改的文档已被别处删掉（missing_document），编辑器丢掉这处改动、不再重试。
test('改的文档已被别处删掉：单条的批不写「正在重试」，照实说不再重试，别的写成功也不清；多条的批编辑器会拆开重发，照旧是「正在重试」', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' });
  const dropped = { ...failed('missing_document', '要改的那几处已经不在了：elements/e8，整批没有写入', false, 'elements/e8'), dropped: true };
  const note = '有改动没存上，不再重试：改的元素已被别处删掉：要改的那几处已经不在了：elements/e8，整批没有写入';
  assert.equal(step(dropped), `保存中 · ${note}`);
  assert.equal(step(waiting(0)), `已保存 · ${note}`);
  assert.equal(step({ type: 'write-start' }, receipt(1, 'elements/e3'), { type: 'saved', seq: 1 }), `已保存 · ${note}`);
  assert.equal(step(waiting(2), { type: 'write-start' }, failed('missing_document', '要改的那几处已经不在了：elements/e8', false, 'elements/e8', 'elements/e3')),
    `还没存上，正在重试（改的元素已被别处删掉：要改的那几处已经不在了：elements/e8） · ${note}`);
});

// 第三轮评审 #4：对账的快照不推进事件流的位置，之后会补发比它旧的事件；旧的 saved 不把已确认的写回序号拉回去。
test('对账的快照（已写回）先到，随后补发序号更小的 change、saved 和之后的 deliveries：事件补齐后栏上是「已保存」', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 3, saved: true, problem: null });
  step({ type: 'write-start' }, { type: 'write-failed', error: { code: 'unavailable', message: '45 秒内没送到' }, paths: ['elements/e3'], unknown: true });
  // 对账的快照：那批（seq 4）进了模块，之后写回了（saved 为 true，位置 6）。
  assert.equal(step({ type: 'snapshot', seq: 6, saved: true, problem: null }, { type: 'checked' }), '已保存');
  // 事件流补发快照之前的事件：那批的 change、它之后的一次写回（seq 5），再是快照之后的 deliveries。
  assert.equal(step(
    { type: 'change', actor: 'person', seq: 4 },
    { type: 'saved', seq: 5 },
    { type: 'deliveries', seq: 7 },
  ), '已保存');
});

// 0.1.2 第 4 块：换一个白板、重新打开前问不问（reload.mjs 的确认）。unsaved() 为 null 就直接跳；settling 是还在送、等得到的，lost 是存不了、切换会丢掉的。
test('unsaved：已保存是 null；保存中（编辑器攒着没发的、这一页的写没回执的、模块收下了还没写回的）、正在重试、正在核对都是 settling', () => {
  const state = saveState();
  const step = (...events) => {
    for (const event of events) state.take(event);
    return state.unsaved();
  };
  assert.equal(step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(0)), null);
  // 用户刚改完：编辑器的同步状态里 pending 已经是 1（攒着，还没发）。
  assert.deepEqual(step(waiting(1)), { settling: true, lost: 0, held: false });
  assert.deepEqual(step({ type: 'write-start' }, waiting(1)), { settling: true, lost: 0, held: false });
  // 写成功、编辑器清空，模块收下了的改动（change）还没写回文件时仍算在送。
  assert.deepEqual(step(receipt(1, 'elements/a'), waiting(0), { type: 'change', actor: 'person', seq: 1 }), { settling: true, lost: 0, held: false });
  assert.equal(step({ type: 'saved', seq: 1 }), null);
  // 暂时被拒、等重试。
  assert.deepEqual(step(waiting(1), { type: 'write-start' }, failed('unavailable', '连不上', false, 'elements/a')), { settling: true, lost: 0, held: false });
  assert.equal(step(waiting(0)), null);
  // 结果不明、对账中：对账完成才清。
  assert.deepEqual(step({ type: 'write-start' }, { type: 'write-failed', error: { code: 'unavailable', message: '45 秒内没送到' }, paths: ['elements/a'], unknown: true }), { settling: true, lost: 0, held: false });
  assert.equal(step({ type: 'checked' }), null);
});

test('unsaved：被搁置的改动是 lost（等不到）；改的文档已被删掉、编辑器丢掉的那批也是 lost，下一次写成功才清；外部改动不算', () => {
  const state = saveState();
  const step = (...events) => {
    for (const event of events) state.take(event);
    return state.unsaved();
  };
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  assert.equal(step({ type: 'change', actor: 'external', seq: 1 }), null);
  assert.deepEqual(step(editor(parkedDoc('elements/a'), parkedDoc('elements/b'))), { settling: false, lost: 2, held: false });
  assert.deepEqual(step(waiting(3, parkedDoc('elements/a'), parkedDoc('elements/b'))), { settling: true, lost: 2, held: false });
  assert.equal(step(editor()), null);
  // 编辑器把待发清零了，但改动没存下：不是「已存下」。
  step(waiting(1), { type: 'write-start' });
  assert.deepEqual(step({ ...failed('missing_document', '要改的那几处已经不在了', false, 'elements/e8'), dropped: true }, waiting(0)), { settling: false, lost: 1, held: false });
  assert.deepEqual(step({ type: 'write-start' }, receipt(1, 'elements/e3'), { type: 'saved', seq: 1 }), { settling: false, lost: 1, held: false });
});

test('unsaved：模块报了写不进文件的问题，收下了没写回的改动是 held（不是在送，也不是已存下）；事件流不再重连后送不出去，没写完的都是 lost', () => {
  const state = saveState();
  const step = (...events) => {
    for (const event of events) state.take(event);
    return state.unsaved();
  };
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  step({ type: 'change', actor: 'person', seq: 1 });
  assert.deepEqual(step(), { settling: true, lost: 0, held: false });
  assert.deepEqual(step({ type: 'status', problem: { code: 'write_failed', message: '没有权限' } }), { settling: false, lost: 0, held: true });
  assert.deepEqual(step(waiting(1)), { settling: true, lost: 0, held: true }); // 编辑器那边还有没送出的，照样在送
  assert.equal(step({ type: 'status', problem: null }, { type: 'saved', seq: 1 }, waiting(0)), null);
  assert.deepEqual(step({ type: 'gone', error: new Error('不认这个文件') }, waiting(2, parkedDoc('elements/a'))), { settling: false, lost: 2, held: false });
});

// 0.1.2 评审：序号只在同一纪元里比。快照可能晚到（对账、事件流续不上后的重取），比这期间到的回执、事件旧。
const E1 = 'epoch-1';
const E2 = 'epoch-2';
const settled = (epoch, seq, problem = null) => ({ type: 'snapshot', epoch, seq, saved: true, problem });
const receiptAt = (epoch, seq, ...paths) => ({ type: 'write-end', receipt: { epoch, seq, documents: Object.fromEntries(paths.map((path) => [path, {}])) } });

test('同一纪元里比已知回执旧的快照：不拉回「已保存」；事件流补上、写回确认后才是「已保存」', () => {
  const step = stepper();
  step(settled(E1, 3), { type: 'write-start' }, { type: 'write-failed', error: { code: 'unavailable', message: '超时' }, paths: ['elements/a'], unknown: true });
  assert.match(step(editor()), /^正在核对/);
  // 另一批写成功，序号 5 的回执先到；对账取到的序号 3 的快照这时才到。
  step({ type: 'write-start' }, receiptAt(E1, 5, 'elements/b'));
  assert.equal(step(settled(E1, 3), { type: 'checked' }), '保存中');
  // 事件流追上：change 5，写回后 saved 6。
  assert.equal(step({ type: 'change', epoch: E1, actor: 'person', seq: 5 }), '保存中');
  assert.equal(step({ type: 'saved', epoch: E1, seq: 6 }), '已保存');
});

/** 和外壳一样：事件先过认纪元的那一处（link.mjs），写的结果带着出发时的 left。 */
function linked() {
  const link = createLink();
  const state = saveState();
  const step = (...events) => {
    for (const event of events) for (const one of link.take(event)) state.take(one);
    return state.text();
  };
  return { link, state, step };
}

test('纪元变了（模块重启）：快照是新的起点，序号比旧纪元的小也认；旧纪元的回执只算那一次写完了', () => {
  const { link, step } = linked();
  step(settled(E1, 3), { type: 'write-start' });
  const { era: left } = link;
  assert.equal(step(settled(E2, 2)), '保存中', '那一次还没有结果');
  assert.equal(step({ ...receiptAt(E1, 50, 'elements/a'), left }), '已保存');
  // 新纪元里的回执、快照照常比：旧快照不拉回。
  step(receiptAt(E2, 4, 'elements/a'));
  assert.equal(step(settled(E2, 2)), '保存中');
});

test('旧 status 在快照之后到：不盖掉快照的状态；快照比 status 旧时，也不盖掉 status 的问题；序号不旧的照常生效', () => {
  const state = saveState();
  const bad = { code: 'write_failed', message: '没有权限' };
  state.take(settled(E1, 7));
  state.take({ type: 'status', epoch: E1, seq: 5, problem: bad });
  assert.equal(state.text(), '已保存');
  assert.equal(state.problem(), null);
  assert.equal(state.unsaved(), null);
  state.take({ type: 'status', epoch: E1, seq: 8, problem: bad });
  assert.equal(state.text(), '没写进文件：没有权限');
  assert.deepEqual(state.problem(), bad);
  // 快照取得早、到得晚（序号 7 比 status 的 8 旧）：问题仍在。
  state.take(settled(E1, 7));
  assert.deepEqual(state.problem(), bad);
  state.take({ type: 'status', epoch: E1, seq: 9, problem: null });
  assert.equal(state.problem(), null);
});

test('独立的冲突通知不经保存状态的判断：旧快照、旧 status 之后到的冲突不改栏上的字', () => {
  const state = saveState();
  state.take(settled(E1, 7));
  state.take({ type: 'status', epoch: E1, seq: 5, problem: { code: 'bad_file', message: '读不了' } });
  const before = state.text();
  state.take({ type: 'conflict', epoch: E1, seq: 6, path: 'elements/a', id: 'a' });
  assert.equal(state.text(), before);
});

// 评审：模块重启后，新纪元的回执可能先于旧连接里缓冲的事件到。回执压着等快照，这一小段还照旧纪元说；快照到了才换过去，以后旧的都不算。
const bad = { code: 'write_failed', message: '旧纪元的问题' };
const late = {
  status: { type: 'status', epoch: E1, seq: 9, problem: bad },
  saved: { type: 'saved', epoch: E1, seq: 10 },
  change: { type: 'change', epoch: E1, actor: 'person', seq: 11 },
  快照: { ...settled(E1, 12), problem: bad },
  回执: receiptAt(E1, 13, 'elements/c'),
};
for (const [name, event] of Object.entries(late)) {
  test(`新纪元的回执先到、旧纪元的${name}后到：写完没写完等快照，换过去以后旧的不算`, () => {
    const { step } = linked();
    step(settled(E1, 3), { type: 'write-start' });
    assert.equal(step(receiptAt(E2, 4, 'elements/b')), '保存中'); // 模块重启，新纪元的第一批
    if (event.problem) assert.equal(step(event), '没写进文件：旧纪元的问题', '快照来以前照旧显示');
    else if (name !== '回执') assert.equal(step(event), '保存中');
    assert.equal(step(settled(E2, 2)), '保存中', '快照比回执旧，那一批还没写回');
    assert.equal(step({ ...event }), '保存中');
    assert.equal(step({ type: 'saved', epoch: E2, seq: 5 }), '已保存');
    assert.equal(step({ ...event }), '已保存', '迟到的旧纪元事件之后也不改状态');
    assert.equal(step({ type: 'change', epoch: E2, actor: 'person', seq: 6 }), '保存中', '还认现在的');
  });
}

test('中间那个纪元的回执迟到：不拿它的序号当新的，现在这一代存好了就是「已保存」', () => {
  const { step } = linked();
  step(settled(E1, 1), { type: 'write-start' });
  step(receiptAt('epoch-1.5', 9, 'elements/a')); // 又重启了一次，它的快照没来过
  assert.equal(step(settled(E2, 1)), '已保存');
  assert.equal(step({ type: 'change', epoch: E2, actor: 'person', seq: 2 }, { type: 'saved', epoch: E2, seq: 2 }), '已保存');
});

test('旧纪元的成功和失败回执不结束现在的写、不改拒收原因和丢失提示', () => {
  const { link, step } = linked();
  const start = { type: 'write-start' };
  const lost = () => ({ ...failed('missing_document', '已删除', false, 'elements/a'), dropped: true });
  step(settled(E1, 1), start, start, start);
  const { era: left } = link;
  step(settled(E2, 1));
  assert.equal(step({ ...lost(), left }), '保存中', '失败没带纪元，按发出时的纪元判断');
  step(start, lost(), start, failed('invalid', '当前原因', true, 'elements/b'), editor(parkedDoc('elements/b')));
  const before = step(start);
  assert.match(before, /^保存中 · 有改动没存上.*当前原因/);
  assert.equal(step({ ...receiptAt(E1, 10, 'elements/b'), left }), before);
  assert.equal(step({ ...failed('conflict', '旧失败'), left }), before);
  assert.match(step(receiptAt(E2, 1, 'elements/c')), /^已保存 · 有改动没存上.*当前原因/);
});

test('文字的写对不上依据（merging）：合并后会马上重交，仍是「保存中」，不写成撞上了、正在重试', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, epoch: 'E1', saved: true, problem: null }, waiting(1), { type: 'write-start' });
  assert.equal(step({ ...failed('conflict', '有 1 个文档已被改动', false, 'text/body'), merging: true }), '保存中');
  assert.equal(step({ type: 'write-start' }, { type: 'write-end', receipt: { seq: 2, epoch: 'E1', documents: { 'text/body': {} } } }, { type: 'saved', seq: 2, epoch: 'E1' }, editor()), '已保存');
});

test('原因已经是同样的话开头时不说两遍；浏览器自己的英文不写给人看，留在 cause 里', async (t) => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' });
  assert.equal(step(failed('unavailable', '连不上插件', false, 'elements/a')), '还没存上，正在重试（连不上插件）');

  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(call('files/open'), (error) => error.message === '连不上插件' && error.unknown === true && error.cause.message === 'Failed to fetch');
  globalThis.fetch = async () => { throw new Error('45 秒内没送到'); };
  await assert.rejects(call('files/open'), { message: '连不上插件：45 秒内没送到' });
  globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse('<html>') });
  await assert.rejects(call('files/open'), { message: '读不出插件的回答' });
});

test('合并后超过上限、写回停着：栏上说原因，不说已保存，人接着删的字算「模块收下了还没进文件」', () => {
  const step = stepper();
  const message = '文档超过 2 MB，暂时没写进文件；删短就会自己写进去';
  assert.equal(step({ type: 'snapshot', seq: 0, saved: false, problem: { code: 'unwritable', message } }), message);
  assert.equal(step({ type: 'write-start' }, receipt(1, 'text/body')), message);
});

test('网页改得太大：说多大、最多多大，不说成文件读不了；改小了就没了', () => {
  const state = saveState();
  state.take({ type: 'snapshot', epoch: 'e', seq: 1, saved: true, problem: null });
  state.take({ type: 'status', epoch: 'e', seq: 2, problem: { code: 'bad_file', message: '这个网页有 9.1 MB，最大 8 MB', tooLarge: { bytes: 9, max: 8 } } });
  assert.equal(state.text(), '这个网页有 9.1 MB，最大 8 MB，画面还是原来那份');
  state.take({ type: 'status', epoch: 'e', seq: 3, problem: null });
  assert.equal(state.text(), '已保存');
});

test('收着改动的时候变成只能看：说没写进文件，等保存的不再等；又能改了接着等「写回了」', () => {
  const state = saveState();
  const problem = { code: 'read_only', message: '图层读不出来，先只能看' };
  state.take({ type: 'snapshot', seq: 1, saved: true, problem: null });
  state.take({ type: 'change', seq: 2, actor: 'person' });
  assert.deepEqual([state.text(), state.unsaved()], ['保存中', { settling: true, lost: 0, held: false }]);
  state.take({ type: 'change', seq: 3, actor: 'external' });
  state.take({ type: 'status', seq: 4, problem });
  assert.deepEqual([state.text(), state.problem(), state.unsaved()], ['没写进文件：图层读不出来，先只能看', problem, { settling: false, lost: 0, held: true }]);
  state.take({ type: 'status', seq: 5, problem: null });
  assert.deepEqual([state.text(), state.unsaved()], ['保存中', { settling: true, lost: 0, held: false }]);
  state.take({ type: 'saved', seq: 6 });
  assert.deepEqual([state.text(), state.unsaved()], ['已保存', null]);
});

test('只能看的文件（read_only）不是没存上：不写原因，也不算有没存下的', () => {
  const state = saveState();
  state.take({ type: 'snapshot', seq: 0, saved: true, problem: { code: 'read_only', message: '这种图看得了，存不回去', saveAs: true } });
  assert.deepEqual([state.text(), state.problem(), state.unsaved()], ['已保存', null, null]);
  state.take({ type: 'status', seq: 1, problem: { code: 'missing' } });
  assert.equal(state.problem().code, 'missing');
});

test('文件出了毛病：会写的说先不写进文件；只能看的说画面还是原来那份，模块只说了怎么了的不重复', () => {
  const said = (viewOnly, code, message) => {
    const state = saveState(() => viewOnly);
    state.take({ type: 'snapshot', seq: 0, saved: true, problem: { code, ...(message === undefined ? {} : { message }) } });
    return state.text();
  };
  for (const [code, fact] of [['bad_file', '文件读不了'], ['missing', '文件不在了'], ['outside_workspace', '文件已不在工作目录内']]) {
    // 会写的几种格式，屏幕上的字和从前一样
    assert.equal(said(false, code), `${fact}，先不写进文件`);
    assert.equal(said(false, code, `${fact}，先不写进文件`), `${fact}，先不写进文件`);
    assert.equal(said(false, code, '不是 glTF 2.0'), `${fact}，先不写进文件：不是 glTF 2.0`);
    assert.equal(said(true, code), `${fact}，画面还是原来那份`);
    assert.equal(said(true, code, fact), `${fact}，画面还是原来那份`);
    assert.equal(said(true, code, '不是 glTF 2.0'), `${fact}，画面还是原来那份：不是 glTF 2.0`);
  }
});
