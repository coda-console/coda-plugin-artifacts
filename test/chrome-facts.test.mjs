// 左上那一块的数据：宿主给的文件事实，加上编辑器报的「只能看」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileFacts } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/facts.ts';

/** 可看可改的一个值。 */
const cell = (first) => {
  let value = first;
  const watchers = new Set();
  return {
    get: () => value,
    set: (next) => { value = next; for (const watcher of watchers) watcher(next); },
    subscribe: (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); },
    watching: () => watchers.size,
  };
};
const host = { name: 'a.board.json', path: 'a.board.json', recent: [], open: () => {}, browse: () => {} };

async function withHost(capability, run) {
  const before = globalThis.window;
  globalThis.window = { openartifacts: { use: async () => capability } };
  try { await run(); } finally { globalThis.window = before; }
}

test('只能看写在名字旁；宿主有话要说时听宿主的；能改了就收掉', async () => {
  const facts = cell(host);
  const mayEdit = cell(false);
  await withHost(facts, async () => {
    const file = fileFacts(mayEdit);
    const seen = [];
    file.subscribe((next) => seen.push(next.problem?.text ?? null));
    await new Promise((done) => setImmediate(done));
    assert.equal(file.get().problem.text, '只能看');
    assert.equal(file.get().name, 'a.board.json');
    facts.set({ ...host, problem: { text: '没存上' } });
    assert.equal(file.get().problem.text, '没存上');
    facts.set(host);
    mayEdit.set(true);
    assert.equal(file.get().problem, undefined);
    assert.deepEqual(seen, ['只能看', '没存上', '只能看', null]);
    file.stop();
    assert.equal(facts.watching() + mayEdit.watching(), 0);
  });
});

test('没人报能不能改：原样交宿主给的', async () => {
  const facts = cell(host);
  await withHost(facts, async () => {
    const file = fileFacts();
    await new Promise((done) => setImmediate(done));
    assert.equal(file.get(), host);
    file.stop();
  });
});
