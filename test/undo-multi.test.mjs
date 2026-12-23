// 人的撤销键只撤人自己的操作，不动助手的改动：白板编辑器的撤销栈（vendor/open-artifacts 的 whiteboard-core/src/history/）。
// 不依赖浏览器：直接对内存里的白板内容跑「步骤提交器 + 撤销栈」。
// 一步涉及多个元素时，撤销、重做和单元素的一步一样只恢复这一步改过的字段；助手之后改的别的字段保留。
// 新建的元素撤销时删掉、删掉的元素撤销时放回，这与单元素步骤相同；步骤之后助手已删掉的元素，撤销和重做不把它救回来。
// 不在这里改的：人和助手改同一个字段时，人撤销仍把助手的值盖回去（末尾一项记录现状）。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const CORE = '../vendor/open-artifacts/packages/whiteboard-core/src/';
const { createBoardStepCommitter } = await import(`${CORE}history/board-steps.ts`);
const { createCommandHistory } = await import(`${CORE}history/command-history.ts`);
const { parseBoardContent } = await import(`${CORE}normalize.ts`);
const { applyBoardDiff, diffAdoption, withoutLaterChanges } = await import(`${CORE}history/board-diff.ts`);
hooks.deregister();

const note = (id, x, y, text, color = 'yellow') => ({ id, type: 'note', x, y, w: 160, h: 120, text, color });

/** 内存里的白板：doc 是编辑器的文档，commit 提交一步，agent 是助手的写入（不进人的撤销栈）。 */
function setup(elements) {
  const history = createCommandHistory();
  const doc = { value: parseBoardContent({ elements }), content() { return this.value; }, setContent(content) { this.value = content; } };
  const commit = createBoardStepCommitter(doc, history);
  const find = (id) => doc.value.elements.find((element) => element.id === id);
  return {
    history,
    doc,
    find,
    /** 人的一步：map 把每个元素变成新值；返回 undefined 的元素删掉；extra 是这一步新建的元素。 */
    person(label, map, extra = []) {
      const before = doc.content();
      const elements = before.elements.flatMap((element) => {
        const next = map(element);
        return next === undefined ? [] : [next];
      });
      assert.equal(commit(label, before, { ...before, elements: [...elements, ...parseBoardContent({ elements: extra }).elements] }), true);
    },
    agent(id, patch) {
      doc.value = { ...doc.value, elements: doc.value.elements.map((element) => (element.id === id ? { ...element, ...patch } : element)) };
    },
    agentDelete(id) {
      doc.value = { ...doc.value, elements: doc.value.elements.filter((element) => element.id !== id) };
    },
    ids: () => doc.value.elements.map((element) => element.id),
    fields: (...keys) => doc.value.elements.map((element) => [element.id, ...keys.map((key) => element[key])]),
  };
}

const three = () => [note('e1', 0, 0, 'a'), note('e2', 200, 0, 'b'), note('e3', 400, 0, 'c')];

test('多个元素一起挪并改颜色：助手改了其中一个的文字，撤销、重做都保留助手的文字', () => {
  const b = setup(three());
  b.person('move', (e) => ({ ...e, x: e.x + 50, y: e.y + 10, color: 'blue' }));
  b.agent('e2', { text: '助手改的' });
  b.history.undo();
  assert.deepEqual(b.fields('x', 'y', 'color', 'text'), [['e1', 0, 0, 'yellow', 'a'], ['e2', 200, 0, 'yellow', '助手改的'], ['e3', 400, 0, 'yellow', 'c']]);
  b.history.redo();
  assert.deepEqual(b.fields('x', 'y', 'color', 'text'), [['e1', 50, 10, 'blue', 'a'], ['e2', 250, 10, 'blue', '助手改的'], ['e3', 450, 10, 'blue', 'c']]);
  b.history.undo();
  assert.deepEqual(b.fields('x', 'color', 'text'), [['e1', 0, 'yellow', 'a'], ['e2', 200, 'yellow', '助手改的'], ['e3', 400, 'yellow', 'c']]);
});

test('只挪不改别的：助手的文字保留（原本就按字段合并，保持）', () => {
  const b = setup(three());
  b.person('move', (e) => ({ ...e, x: e.x + 50 }));
  b.agent('e2', { text: '助手改的' });
  b.history.undo();
  assert.deepEqual(b.fields('x', 'text'), [['e1', 0, 'a'], ['e2', 200, '助手改的'], ['e3', 400, 'c']]);
  b.history.redo();
  assert.deepEqual(b.fields('x', 'text'), [['e1', 50, 'a'], ['e2', 250, '助手改的'], ['e3', 450, 'c']]);
});

test('助手改了多个元素各自的别的字段、又在撤销之后继续改：都保留', () => {
  const b = setup(three());
  b.person('paint', (e) => ({ ...e, color: 'green', x: e.x + 5 }));
  b.agent('e1', { text: 'A' });
  b.agent('e3', { text: 'C', w: 222 });
  b.history.undo();
  assert.deepEqual(b.fields('x', 'w', 'color', 'text'), [['e1', 0, 160, 'yellow', 'A'], ['e2', 200, 160, 'yellow', 'b'], ['e3', 400, 222, 'yellow', 'C']]);
  b.agent('e2', { text: 'B' });
  b.history.redo();
  assert.deepEqual(b.fields('x', 'w', 'color', 'text'), [['e1', 5, 160, 'green', 'A'], ['e2', 205, 160, 'green', 'B'], ['e3', 405, 222, 'green', 'C']]);
});

test('单元素的一步同样合并（对照：多元素与单元素语义一致）', () => {
  const b = setup(three());
  b.person('paint', (e) => (e.id === 'e2' ? { ...e, color: 'green', x: 250 } : e));
  b.agent('e2', { text: '助手改的' });
  b.history.undo();
  assert.deepEqual(b.fields('x', 'color', 'text').filter(([id]) => id === 'e2'), [['e2', 200, 'yellow', '助手改的']]);
  b.history.redo();
  assert.deepEqual(b.fields('x', 'color', 'text').filter(([id]) => id === 'e2'), [['e2', 250, 'green', '助手改的']]);
});

test('一步里有新建和删除：撤销删掉新建的、放回删掉的，改过的元素按字段合并；重做反过来', () => {
  const b = setup(three());
  b.person(
    'mixed',
    (e) => (e.id === 'e3' ? undefined : { ...e, color: 'blue', x: e.x + 30 }),
    [note('e4', 600, 0, 'new')],
  );
  assert.deepEqual(b.ids(), ['e1', 'e2', 'e4']);
  b.agent('e2', { text: '助手改的' });
  b.history.undo();
  assert.deepEqual(b.ids().sort(), ['e1', 'e2', 'e3']);
  assert.deepEqual(b.fields('x', 'color', 'text').sort(), [['e1', 0, 'yellow', 'a'], ['e2', 200, 'yellow', '助手改的'], ['e3', 400, 'yellow', 'c']]);
  b.history.redo();
  assert.deepEqual(b.ids().sort(), ['e1', 'e2', 'e4']);
  assert.deepEqual(b.fields('x', 'color', 'text').sort(), [['e1', 30, 'blue', 'a'], ['e2', 230, 'blue', '助手改的'], ['e4', 600, 'yellow', 'new']]);
});

test('一步里新建的元素：撤销时整个删掉（助手后来改过它也一样，与单元素的新建一致）；删掉的元素放回时是删之前的样子', () => {
  const multi = setup(three());
  multi.person('mixed', (e) => (e.id === 'e3' ? undefined : { ...e, color: 'blue' }), [note('e4', 600, 0, 'new')]);
  multi.agent('e4', { text: '助手改了新便签' });
  multi.history.undo();
  assert.deepEqual(multi.ids().sort(), ['e1', 'e2', 'e3']);
  assert.equal(multi.find('e3').text, 'c');

  const single = setup(three());
  single.person('create', (e) => e, [note('e4', 600, 0, 'new')]);
  single.agent('e4', { text: '助手改了新便签' });
  single.history.undo();
  assert.deepEqual(single.ids(), ['e1', 'e2', 'e3']);
});

test('步骤之后助手把其中一个元素删了：撤销、重做不把它救回来，别的元素照常', () => {
  const b = setup(three());
  b.person('paint', (e) => ({ ...e, color: 'blue', x: e.x + 20 }));
  b.agentDelete('e2');
  b.history.undo();
  assert.deepEqual(b.ids(), ['e1', 'e3']);
  assert.deepEqual(b.fields('x', 'color'), [['e1', 0, 'yellow'], ['e3', 400, 'yellow']]);
  b.history.redo();
  assert.deepEqual(b.fields('x', 'color'), [['e1', 20, 'blue'], ['e3', 420, 'blue']]);

  const single = setup(three());
  single.person('paint', (e) => (e.id === 'e2' ? { ...e, color: 'blue' } : e));
  single.agentDelete('e2');
  single.history.undo();
  assert.deepEqual(single.ids(), ['e1', 'e3'], '单元素的一步也不救回助手删掉的元素');
});

test('助手没碰过：撤销、重做回到一步前后的整个值', () => {
  const b = setup(three());
  const start = b.doc.content();
  b.person('paint', (e) => ({ ...e, color: 'blue', x: e.x + 20, text: `${e.text}!` }));
  const done = b.doc.content();
  b.history.undo();
  assert.deepEqual(b.doc.content().elements, start.elements);
  b.history.redo();
  assert.deepEqual(b.doc.content().elements, done.elements);
});

test('人和助手改了同一个字段：人撤销仍把助手的值盖回去（这次不改，等产品负责人定）', () => {
  const b = setup(three());
  b.person('paint', (e) => ({ ...e, color: 'blue' }));
  b.agent('e2', { color: 'green' });
  b.history.undo();
  assert.deepEqual(b.fields('color'), [['e1', 'yellow'], ['e2', 'yellow'], ['e3', 'yellow']]);
});

// 采纳记成的一步：事件里只给得出改了哪些元素的编号，先后换了要从前后两份内容里认。
const turn = (content, diff, direction) => applyBoardDiff(content, withoutLaterChanges(diff, content, direction), direction);
const boardOf = (content) => content.elements.map((element) => [element.id, element.x]);

test('采纳只换了叠放先后（一个元素编号都没有）：撤销回到原来的先后，重做回来', () => {
  const before = parseBoardContent({ elements: three() });
  const after = { ...before, elements: [before.elements[2], before.elements[0], before.elements[1]] };
  const diff = diffAdoption(before, after, new Set());
  assert.notEqual(diff, null);
  const undone = turn(after, diff, 'back');
  assert.deepEqual(boardOf(undone), boardOf(before));
  assert.deepEqual(boardOf(turn(undone, diff, 'forward')), boardOf(after));
});

test('采纳又挪了元素又换了先后：一步全退；之后别人改的字留着', () => {
  const before = parseBoardContent({ elements: three() });
  const [e1, e2, e3] = before.elements;
  const after = { ...before, elements: [e3, e1, { ...e2, x: 900 }] };
  const diff = diffAdoption(before, after, new Set(['e2']));
  const later = { ...after, elements: after.elements.map((element) => (element.id === 'e1' ? { ...element, text: '后来改的' } : element)) };
  const undone = turn(later, diff, 'back');
  assert.deepEqual(boardOf(undone), boardOf(before));
  assert.equal(undone.elements[0].text, '后来改的');
});

test('采纳没换先后：范围照旧，别的元素后来的改动不进这一步', () => {
  const before = parseBoardContent({ elements: three() });
  const [e1, e2, e3] = before.elements;
  const diff = diffAdoption(before, { ...before, elements: [{ ...e1, x: 50 }, { ...e2, x: 250 }, e3] }, new Set(['e1']));
  assert.deepEqual([[...diff.touched.keys()], diff.order], [['e1'], undefined]);
  assert.equal(diffAdoption(before, before, new Set()), null);
});
