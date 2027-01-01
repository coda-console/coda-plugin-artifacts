// 公用的「人做一步、模块照做」（view/host/capabilities/acts.mjs）接一个假格式：底稿、怎么先画、用词都是自己的，和图片无关。
// 图片那头逐条的行为在 image-tape.test.mjs、image-layers.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectActs } from '../plugin/view/host/capabilities/acts.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';

const WORDS = { swapped: '模型换过了', stopped: '停了', already: '没有可撤的', notDone: '没做成', log: '模型', unfinished: () => '没传完' };
const turns = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (let i = 0; i < 5; i += 1) await new Promise(setImmediate);
};
const refused = (code, message) => Object.assign(new ServiceError(code, message), { said: true, unknown: code === 'unavailable' });

/** 开一页。`answer(请求体)` 是模块对 /act 的回答。 */
function open(cell, answer, page) {
  const unsent = createUnsent({ coda: () => ({ getState: () => cell.now ?? null, setState: (value) => { cell.now = structuredClone(value); } }) });
  unsent.opened('m1', 's1');
  const sent = [], said = [];
  const acts = connectActs({
    id: 'm1', session: 's1', link: createLink(), page, unsent, kind: 'model', stackKey: 'ca-model-stack:m1', words: WORDS, leftOf: (steps) => ({ count: steps.length, words: [] }),
    baseOf: (docs) => docs.get('model')?.src,
    ahead: (action, docs) => (action.do === 'put' ? Object.fromEntries(Object.entries(action.set).map(([path, set]) => [path, { ...docs.get(path), ...set }])) : null),
    timing: { retryMs: [1], conflictMs: 1 },
    async ask(path, body) {
      if (path.includes('/steps?')) return { undo: null, redo: null };
      if (path.endsWith('/snapshot')) return snapshot;
      sent.push(structuredClone(body));
      return answer(body);
    },
  });
  acts.onChange((event) => event.said && said.push(event.said));
  acts.take({ type: 'connection', connected: true });
  acts.take(snapshot);
  return { acts, unsent, sent, said };
}
const snapshot = { type: 'snapshot', epoch: 'e1', seq: 1, version: 1, problem: null, documents: [{ path: 'model', data: { src: 'aaaa' } }, { path: 'parts/12', data: { 'move.1': 0 } }] };
const put = { do: 'put', set: { 'parts/12': { 'move.1': 0.03 } } };
const done = () => ({ epoch: 'e1', seq: 2, documents: { 'parts/12': { 'move.1': 0.03 } }, version: 2 });

test('假格式：当场看得见；连不上时留底，重开一页原编号送出去，只送一次', async () => {
  const cell = {};
  const first = open(cell, () => {
    throw refused('unavailable', '连不上');
  }, 'p-1');
  void first.acts.act(put);
  assert.equal(first.acts.docs().get('parts/12')['move.1'], 0.03);
  await turns();
  first.unsent.leave();
  first.acts.stop();
  assert.deepEqual([cell.now.unsent.map((one) => [one.kind, one.steps.length]), first.sent[0].src, first.sent[0].stack], [[['model', 1]], 'aaaa', first.acts.stack]);

  const second = open(cell, done, 'p-2');
  await turns();
  assert.deepEqual(second.sent, [first.sent[0]], '一个字不差');
  assert.equal(second.acts.stack, first.acts.stack);
  second.unsent.leave();
  second.acts.stop();
  assert.deepEqual(cell.now.unsent, []);

  const third = open(cell, () => assert.fail('不该再送'), 'p-3');
  await turns();
  assert.deepEqual(third.sent, []);
  third.acts.stop();
});

test('假格式：没做成时 act 回答得出为什么；换了底稿用自己的词', async () => {
  const page = open({}, () => {
    throw refused('too_large', '放不回去');
  }, 'p-1');
  assert.deepEqual(await page.acts.act(put), { done: null, why: '放不回去' });
  assert.equal(page.acts.docs().get('parts/12')['move.1'], 0, '弹回去');
  page.acts.take({ type: 'change', epoch: 'e1', seq: 3, version: 3, actor: 'agent', changes: { 'parts/12': { 'move.1': 1 } } });
  assert.equal(page.acts.docs().get('parts/12')['move.1'], 1);
  page.acts.stop();
  assert.deepEqual(await page.acts.act(put), { done: null, why: '停了' });

  const swapped = open({}, () => ({ ...done(), steps: { undo: { say: '挪了座面' }, redo: null } }), 'p-2');
  assert.deepEqual(await swapped.acts.act(put), { done: { version: 2 } });
  swapped.acts.take({ type: 'change', epoch: 'e1', seq: 4, version: 4, actor: 'external', changes: { model: { src: 'bbbb' } } });
  assert.deepEqual([swapped.said.at(-1), swapped.acts.steps()], ['模型换过了', { undo: null, redo: null }]);
  swapped.acts.stop();
});
