// 看旧版本时的白板（whiteboard-editor/src/services/old-version.ts）：画布换成那一版、什么也不能改、恢复一样或整版。模块、同步、撤销都是真的，见 support/old-version-page.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editFile } from './support/baseline.mjs';
import { board, commands, core, load, looking, old, oldVersionPage, shown } from './support/old-version-page.mjs';

const { currentMeasures, reportMeasure, shownMeasures } = await load('whiteboard-editor/src/state/measures');
const { useCamera } = await load('whiteboard-editor/src/state/camera');
const { oldVersionPress } = await load('whiteboard-editor/src/tools/old-version');

const card = (x, y, more = {}) => ({ type: 'shape', kind: 'rounded', x, y, w: 200, h: 120, color: 'blue', text: '', ...more });
const LONG = '很长的一段文字，'.repeat(40);
const START = { a: card(0, 0, { text: '甲' }), b: card(240, 0, { text: '乙' }), c: card(480, 0, { text: LONG }), d: card(720, 0) };

/** 版本 `from` 之后助手改了 a、删了 b、加了 e。 */
async function later(t, options) {
  const w = await oldVersionPage(t, START, options);
  const from = await w.head();
  await w.agent({ op: 'update', id: 'a', patch: { text: '助手改的', x: 30 } }, { op: 'delete', id: 'b' }, { op: 'set', id: 'e', data: card(0, 300) });
  await w.quiet();
  return { ...w, from };
}
const texts = (w) => Object.fromEntries(Object.entries(w.screen()).map(([id, { text }]) => [id, text]));
const differing = (w) => w.state().differences.map(({ id, how }) => `${id} ${how}`);

test('画布换成那一版；没变的还是同一个对象，不重画；收掉就是现在的', async (t) => {
  const w = await later(t);
  const now = w.screen();
  await w.versions.show(w.from);
  assert.deepEqual(texts(w), { a: '甲', b: '乙', c: LONG, d: '' });
  assert.equal(w.screen().c, now.c);
  assert.equal(w.screen().d, now.d);
  assert.deepEqual(differing(w), ['a changed', 'b gone', 'e added']);
  looking.backToNow();
  assert.equal(shown.useShownBoard.getState().board, board.useBoard.getState().board);
  assert.deepEqual([looking.lookingBack(), texts(w)], [false, { a: '助手改的', c: LONG, d: '', e: '' }]);
});

test('助手在改：画面还是那一版，和现在比跟着变', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  const before = w.screen();
  await w.agent({ op: 'update', id: 'a', patch: { text: '又改了' } }, { op: 'delete', id: 'd' }, { op: 'set', id: 'b', data: START.b });
  await w.quiet();
  const after = w.screen();
  for (const id of ['a', 'b', 'c', 'd']) assert.equal(after[id], before[id], id);
  assert.deepEqual(differing(w), ['a changed', 'd gone', 'e added'], 'b 又加回来了，和那一版一样');
  assert.equal(w.here().a.text, '又改了', '白板本身照常跟着文件');
});

test('在几版之间翻：照着点的那一版画，点中的留着，那一版没有的不留', async (t) => {
  const w = await later(t);
  const second = await w.head();
  await w.other({ op: 'delete', id: 'e' });
  await w.quiet();
  await w.versions.show(second);
  assert.deepEqual(Object.keys(w.screen()), ['a', 'c', 'd', 'e']);
  looking.pickOld(['a', 'e']);
  await w.versions.older();
  assert.deepEqual([w.state().viewing.n, Object.keys(w.screen()), looking.useLookingBack.getState().picked], [w.from, ['a', 'b', 'c', 'd'], ['a']]);
  await w.versions.newer();
  assert.deepEqual([w.state().viewing.n, looking.useLookingBack.getState().picked], [second, ['a']]);
});

test('只差画出来的大小、贴纸跟着谁：不算不一样', async (t) => {
  // 贴纸记着的位置比 a 现在的靠左 40（文件从外面改的，模块不为它改文件）：画的时候跟着 a 挪，文件里还是原来的。
  const w = await oldVersionPage(t, { ...START, s: { type: 'sticker', glyph: '👍', x: 180, y: 100, w: 48, h: 48, on: ['a', 0, 0, 180, 100] } });
  await w.env.buffer.flush(w.env.id);
  await editFile(w.env, (value) => (value.items.find((item) => item.id === 's').on = ['a', -40, 0, 180, 100]));
  await w.quiet();
  const from = await w.head();
  await w.agent({ op: 'update', id: 'd', patch: { color: 'pink' } });
  await w.quiet();
  assert.ok(w.screen().c.h > START.c.h, '字多的撑高了');
  await w.versions.show(from);
  assert.ok(w.screen().c.h > START.c.h, '旧版本上也撑高');
  assert.deepEqual([w.screen().s.x, (await w.file()).s.x], [220, 180], '旧版本上也跟着');
  assert.deepEqual(differing(w), ['d changed']);
  // 贴着的那一张被挪开，模块在同一批里把贴纸也写过去：跟着走不算。
  await w.agent({ op: 'update', id: 'a', patch: { x: 50 } });
  await w.quiet();
  assert.equal((await w.file()).s.x, 270);
  assert.deepEqual(differing(w), ['a changed', 'd changed']);
  // 人改了别的，撑高的那一张连带存进了文件：画出来一样，不算。
  w.versions.now();
  w.edit('a', { color: 'green' });
  await w.quiet();
  assert.ok((await w.file()).c.h > START.c.h);
  await w.versions.show(from);
  assert.equal(differing(w).some((one) => one.startsWith('c')), false);
});

test('跟着走的贴纸写进了文件也不算，挪几回都一样；贴纸自己挪过的算', async (t) => {
  const sticker = { type: 'sticker', glyph: '👍', x: 180, y: 100, w: 48, h: 48, on: ['a', 0, 0, 180, 100] };
  const w = await oldVersionPage(t, { a: START.a, s: sticker });
  const from = await w.head();
  // 分两回挪，位置带小数：一回一回跟过去的和，末几位和一步算的对不齐。第二回写进去时正看着旧版本。
  for (const [x, y] of [[33.3, 33.3], [66.6, 66.6]]) {
    await w.agent({ op: 'update', id: 'a', patch: { x, y } });
    await w.quiet();
    await w.versions.show(from);
    assert.notEqual((await w.file()).s.x, sticker.x);
    assert.deepEqual(differing(w), ['a changed']);
  }
  // 人自己拖着卡片走，贴纸跟着：也是跟着走。
  w.versions.now();
  w.edit('a', { x: 130.2 });
  await w.quiet();
  await w.versions.show(from);
  assert.deepEqual(differing(w), ['a changed']);
  // 贴纸在卡片上挪了地方：算。
  w.versions.now();
  w.edit('s', { x: (await w.file()).s.x - 10 });
  await w.quiet();
  await w.versions.show(from);
  assert.deepEqual(differing(w), ['a changed', 's changed']);
});

test('跟着走过的贴纸，贴着的那一张后来没了：停在别处，算', async (t) => {
  const w = await oldVersionPage(t, { a: START.a, s: { type: 'sticker', glyph: '👍', x: 180, y: 100, w: 48, h: 48, on: ['a', 0, 0, 180, 100] } });
  const from = await w.head();
  await w.agent({ op: 'update', id: 'a', patch: { x: 50 } });
  await w.quiet();
  await w.versions.show(from);
  assert.deepEqual(differing(w), ['a changed']);
  await w.agent({ op: 'delete', id: 'a' });
  await w.quiet();
  assert.deepEqual(differing(w), ['a gone', 's changed']);
});

test('字体后到：旧版本照新的字体再画一次，还是那一版', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  w.fontsLoaded();
  assert.deepEqual(texts(w), { a: '甲', b: '乙', c: LONG, d: '' });
  assert.equal(shown.useShownBoard.getState().byId.has('e'), false);
});

test('有一份读不到：整版算读不出来，画面是空的，也不能恢复；看现在的就回来', async (t) => {
  const reading = (broken) => ({
    files: async () => ({ 'db/board/meta': 'x', 'db/elements/a': 'x', 'db/elements/b': 'x' }),
    read: async (_, path) => {
      if (path === broken) throw new Error('读不到');
      return JSON.stringify(path === 'db/board/meta' ? { title: '', order: ['a', 'b'] } : card(0, 0));
    },
  });
  assert.equal((await old.readOldBoard(reading(null), 1)).board.content.elements.length, 2);
  await assert.rejects(old.readOldBoard(reading('db/elements/b'), 1), /读不到/);
  const w = await later(t);
  w.refuse(/\/history\/\d+$/);
  await w.versions.show(w.from);
  assert.match(w.state().error, /这一版现在读不出来/);
  assert.deepEqual([w.screen(), looking.lookingBack(), w.state().canRestore], [{}, true, false]);
  w.versions.now();
  assert.deepEqual([Object.keys(w.screen()), looking.lookingBack()], [['a', 'c', 'd', 'e'], false]);
});

test('先收尾再换：正在打的字写进白板，之后才锁上', async (t) => {
  let typing = null;
  const w = await later(t, { leaveEditing: () => typing?.() });
  typing = async () => {
    assert.equal(looking.lookingBack(), false);
    await null;
    assert.equal(w.edit('d', { text: '刚打的' }), true);
  };
  await w.versions.show(w.from);
  assert.equal(looking.lookingBack(), true);
  assert.equal(w.edit('d', { text: '锁着时' }), false);
  await w.quiet();
  assert.equal((await w.file()).d.text, '刚打的');
  assert.deepEqual(differing(w), ['a changed', 'b gone', 'd changed', 'e added']);
});

test('点了又马上看现在的：收尾慢也不会把白板锁在那里', async (t) => {
  const gate = Promise.withResolvers();
  const w = await later(t, { leaveEditing: () => gate.promise });
  const showing = w.versions.show(w.from);
  w.versions.now();
  gate.resolve();
  await showing;
  assert.deepEqual([looking.lookingBack(), w.state().viewing, Object.keys(w.screen())], [false, null, ['a', 'c', 'd', 'e']]);
  assert.equal(w.edit('d', { text: '还能改' }), true);
});

test('看着时什么也改不了：直接改、撤销、重做；白板自己的收拾和先前开始的照样落下', async (t) => {
  const w = await later(t);
  w.edit('d', { text: '第一次' });
  w.edit('d', { x: 700 });
  commands.undo();
  await w.quiet();
  await w.versions.show(w.from);
  const before = await w.file();
  assert.equal(before.d.x, 720);
  assert.equal(w.edit('a', { x: 5 }), false);
  commands.undo();
  commands.redo();
  await w.quiet();
  assert.deepEqual(await w.file(), before);
  w.versions.now();
  commands.redo();
  await w.quiet();
  assert.equal((await w.file()).d.x, 700, '回来以后撤销重做照常');
  await w.versions.show(w.from);
  assert.equal(w.edit('c', { color: 'pink' }, { regardless: true }), true);
  await w.quiet();
  assert.equal((await w.file()).c.color, 'pink');
  assert.equal(w.screen().c.color, 'blue');
});

test('旧版本上量出来的大小不当成现在的', async (t) => {
  const w = await later(t);
  reportMeasure('a', { h: 130 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await w.versions.show(w.from);
  reportMeasure('a', { h: 444 });
  reportMeasure('b', { h: 333 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([shownMeasures().get('a').h, currentMeasures().get('a').h, currentMeasures().has('b')], [444, 130, false]);
  w.versions.now();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([shownMeasures().get('a').h, shownMeasures().has('b')], [130, false]);
});

test('两版之间一样的：还是同一个对象，不重画，量过的大小也接着用', async (t) => {
  const w = await oldVersionPage(t, START);
  const from = await w.head();
  await w.agent({ op: 'update', id: 'a', patch: { x: 30 } });
  const second = await w.head();
  await w.other({ op: 'delete', id: 'b' });
  await w.quiet();
  await w.versions.show(second);
  const { b } = w.screen();
  reportMeasure('b', { h: 333 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await w.versions.show(from);
  assert.equal(w.screen().b, b);
  assert.deepEqual([shownMeasures().get('b')?.h, currentMeasures().has('b')], [333, false]);
});

/** 在旧版本上按一下（`to`：拖到那里）。 */
let clock = 0;
function press(x, y, keys = {}, to = null) {
  const sample = (at) => ({ event: { pointerType: 'mouse', button: 0, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, timeStamp: (clock += 5000), ...keys }, screen: at, board: at, target: null, node: null });
  const gesture = oldVersionPress(sample({ x, y }));
  if (to) gesture.move(sample(to));
  gesture.up(sample(to ?? { x, y }));
  return looking.useLookingBack.getState().picked;
}

test('点中旧版本上的东西，现在没有的也点得中；先整组再单个，⇧ 加减，点空白放开，鼠标拖是框选、手指拖是平移', async (t) => {
  const w = await oldVersionPage(t, { ...START, g1: card(0, 600, { groups: ['g'] }), g2: card(240, 600, { groups: ['g'] }) });
  const from = await w.head();
  await w.agent({ op: 'delete', id: 'b' }, { op: 'update', id: 'a', patch: { x: 3000 } });
  await w.quiet();
  await w.versions.show(from);
  assert.deepEqual(press(340, 60), ['b']);
  assert.deepEqual(press(100, 60), ['a'], '照画面上的位置认');
  assert.deepEqual(press(340, 60, { shiftKey: true }), ['a', 'b']);
  assert.deepEqual(press(100, 60, { metaKey: true }), ['b']);
  assert.deepEqual(press(100, 660), ['g1', 'g2']);
  assert.deepEqual(press(100, 660), ['g1']);
  const { camera } = useCamera.getState();
  assert.deepEqual(press(-40, -40, {}, { x: 460, y: 130 }), ['a', 'b'], '鼠标拖是框选');
  assert.deepEqual(press(700, -40, { shiftKey: true }, { x: 760, y: 130 }), ['a', 'b', 'd'], '按着 ⇧ 接着加');
  assert.deepEqual(press(100, 60, {}, { x: 460, y: 130 }), ['a', 'b'], '从东西上起也是框');
  assert.equal(useCamera.getState().camera, camera, '画面没动');
  assert.deepEqual(press(100, 60, { pointerType: 'touch' }, { x: 160, y: 60 }), ['a', 'b'], '手指拖是平移，不是点');
  assert.notEqual(useCamera.getState().camera.x, camera.x);
  assert.deepEqual(press(-500, -500), []);
});

test('恢复一样：被删的回来，别的不动；和现在没差别的没有可恢复的', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  assert.deepEqual(old.restorable(['b', 'c', 'a', 'e'], w.state().differences), ['b', 'a']);
  looking.pickOld(['b']);
  assert.equal(await w.versions.restorePart(['b']), true);
  await w.quiet();
  const now = await w.file();
  assert.deepEqual([now.b.text, now.a.text, 'e' in now], ['乙', '助手改的', true]);
  assert.deepEqual([w.said.at(-1).title, looking.useLookingBack.getState().picked, w.state().viewing.n, differing(w)], ['恢复了 1 样', [], w.from, ['a changed', 'e added']]);
  assert.deepEqual(texts(w), { a: '甲', b: '乙', c: LONG, d: '' }, '还在看那一版');
});

test('选中的那一版里都没有：什么也不写，不当成整版恢复', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  const before = await w.head();
  for (const ids of [[], ['e']]) assert.equal(await w.versions.restorePart(ids), true);
  assert.deepEqual([await w.head(), w.said.at(-1).title], [before, '这一版里没有选中的']);
});

test('只能看的人：看得了，恢复不了', async (t) => {
  const w = await later(t);
  w.versions.start(old.historyFor(w.history.capability, false));
  await w.versions.refresh();
  await w.versions.show(w.from);
  assert.deepEqual([texts(w).b, w.state().canRestore], ['乙', false]);
  const before = await w.file();
  assert.deepEqual([await w.versions.restore(), await w.versions.restorePart(['b'])], [false, false]);
  assert.deepEqual(await w.file(), before);
  assert.equal(old.historyFor(w.history.capability, true), w.history.capability);
});

test('整版恢复：文件和那一版一样，后来加的不在了；锁着的跳过并说明', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  assert.equal(await w.versions.restore(), true);
  await w.quiet();
  assert.deepEqual([await w.file(), looking.lookingBack()], [START, false]);
  assert.match(w.said.at(-1).title, /^已回到 .+ 那一版$/);
  await w.other({ op: 'update', id: 'a', patch: { x: 9, locked: true } }, { op: 'update', id: 'b', patch: { x: 9 } });
  await w.quiet();
  await w.versions.show(w.from);
  assert.equal(await w.versions.restore(), true);
  await w.quiet();
  assert.deepEqual([(await w.file()).a.x, (await w.file()).b.x], [9, 240]);
  assert.deepEqual(w.said.at(-1), { title: '已回到这一版', description: '有 1 样锁着，没有恢复。' });
});

test('人还没看到助手刚改的：不写，说明白；没存上的先存，存不上也不写', async (t) => {
  const w = await later(t);
  await w.versions.show(w.from);
  // 刚改完：列表还没来得及重读。
  const { a } = await w.at(w.from);
  await w.agent({ op: 'update', id: 'a', patch: { text: '你没看到的' } });
  assert.equal(await w.versions.restorePart(['a']), false);
  assert.match(w.said.at(-1).description, /刚才又有新的改动，所以没有写/);
  await w.quiet();
  assert.equal((await w.file()).a.text, '你没看到的');
  assert.equal(await w.versions.restorePart(['a']), true);
  await w.quiet();
  assert.deepEqual((await w.file()).a, a);
  assert.equal(await w.versions.show(w.from), undefined);
  await w.agent({ op: 'update', id: 'a', patch: { x: 77 } });
  await w.quiet();
  assert.equal(w.edit('d', { text: '白板自己写的' }, { regardless: true }), true);
  w.refuse(/\/write$/);
  assert.equal(await w.versions.restore(), false);
  assert.match(w.said.at(-1).description, /还没存上/);
  assert.deepEqual([(await w.file()).a.x, (await w.file()).d.text], [77, ''], '什么也没写');
});

test('列表上写改了几样；恢复出来的不写，由控制器说回到哪一版', () => {
  const say = (paths, more) => old.describeBoardVersion({ files: paths.map((path) => ({ path, op: 'edited' })), ...more });
  assert.equal(say(['db/elements/a', 'db/elements/b', 'db/board/meta']), '改了 2 样');
  assert.equal(say(['db/board/meta']), '');
  assert.equal(say(['db/elements/a'], { restoredFrom: 3 }), '');
});

test('换到现在的白板上：层次先后不同、标题不同不算哪一样不一样', () => {
  const documents = (elements, title = '') => core.decomposeBoard({ title, content: { elements } });
  const [a, b] = [{ id: 'a', ...card(0, 0) }, { id: 'b', ...card(9, 9) }];
  assert.deepEqual(old.boardDifferences(documents([a, b]), documents([b, a], '新标题')), []);
});
