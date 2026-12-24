// 文档看旧版本（markdown-editor/src/old-version.ts）：先存再看、看着时别处照改、恢复一段只写那几段。宿主是假的，控制器和认位置的都是真的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import './support/markdown-tools.mjs'; // 先把切段用的解析器载进来，下面载入的源码用的就是它

// 整份恢复的提示气泡要 react，这里走不到。
const load = editorSource({ 'editor-kit/src/collab/restore-points': 'export const useRestoreItems = () => [], forgetRestorePoints = () => {};' });
const { createDocVersions, readOldText } = await load('markdown-editor/src/old-version');
const { OLD, WORDS } = await load('markdown-editor/src/choices');
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** 一份文档：`old` 是第 1 版，`text` 是现在的。 */
function world(old, text, { settles = true, missing = false } = {}) {
  const watchers = new Set();
  const w = { text, log: [], said: [], page: null, writes: [], settles, missing, restored: [] };
  const docs = createDocVersions();
  const versions = [{ n: 2 }, { n: 1 }].map(({ n }) => ({ n, at: '2026-12-24T00:00:00Z', first: '2026-12-24T00:00:00Z', author: { kind: 'agent', id: 'agent:s', name: '助手' }, files: [] }));
  const history = {
    list: async () => ({ versions, notices: [], canRestore: true }),
    files: async (n) => (n === 1 && old === null ? {} : { 'document.md': {} }),
    read: async (n) => {
      w.log.push(`read ${n}`);
      return n === 1 ? old : w.text;
    },
    restore: async (n) => {
      w.restored.push(n);
      return { version: 3, changed: ['document.md'] };
    },
    onChange: () => () => {},
  };
  w.change = (next) => {
    w.text = next;
    for (const watcher of watchers) watcher();
  };
  docs.open({
    text: () => w.text,
    onText(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    leave: async () => void w.log.push('leave'),
    settle: async () => w.settles,
    missing: () => w.missing,
    write(changes) {
      w.writes.push(changes);
      let [next, last] = ['', 0];
      for (const { from, to, insert } of changes) {
        next += w.text.slice(last, from) + insert;
        last = to;
      }
      w.change(next + w.text.slice(last));
    },
    show: (content) => void (w.page = content),
    hide: () => void (w.page = null),
    notify: (message) => void w.said.push([message.title, message.description].filter(Boolean).join('：')),
  }, history);
  return Object.assign(w, { docs, viewer: docs.viewer, state: () => docs.viewer.store.getState(), watching: () => watchers.size });
}
const opened = async (...args) => {
  const w = world(...args);
  await tick();
  await w.viewer.show(1);
  await tick();
  return w;
};
const part = (w, words) => ({ from: w.page.indexOf(words), to: w.page.indexOf(words) + words.length });

test('点一版：打了一半的先存，再读那一版；从一版换到另一版不再存一次', async () => {
  const w = await opened('旧的', '新的');
  assert.deepEqual(w.log, ['leave', 'read 1']);
  assert.equal(w.page, '旧的');
  await w.viewer.show(1);
  assert.equal(w.log.filter((one) => one === 'leave').length, 1);
  w.viewer.now();
  assert.equal(w.page, null);
  assert.equal(w.text, '新的', '看一眼不改现在的');
});

test('那一版还没有文件就是空的', async () => {
  assert.equal(await readOldText({ files: async () => ({}), read: async () => assert.fail('没有就不读') }, 1), '');
  const w = await opened(null, '新的');
  assert.equal(w.page, '');
});

test('看着旧版本时别处改了正文：画面不动；开着「和现在比」的停下来重新比', async () => {
  const w = await opened('甲\n\n乙', '甲\n\n丙丁');
  w.viewer.compare(true);
  assert.deepEqual(w.state().differences.map(({ how, now }) => [how, now ?? null]), [['changed', '丙丁']]);
  w.change('甲\n\n丙');
  w.change('甲\n\n乙');
  assert.equal(w.page, '甲\n\n乙');
  assert.equal(w.state().differences.length, 1, '还没停下来');
  await tick(400);
  assert.deepEqual(w.state().differences, []);
});

test('恢复一段：只写那一段，说一句；一样的、挪走的、认不准的都不写，说为什么', async () => {
  const w = await opened('# 题\n\n第一段旧的话\n\n第二段', '# 题\n\n第一段新的话\n\n第二段改了');
  await w.viewer.restorePart(part(w, '第一段旧的话'));
  assert.equal(w.text, '# 题\n\n第一段旧的话\n\n第二段改了');
  assert.deepEqual([w.writes.length, w.said, w.restored], [1, [OLD.done], []], '不走宿主的整份恢复');
  assert.equal(w.page, '# 题\n\n第一段旧的话\n\n第二段', '还在看那一版');
  await w.viewer.restorePart(part(w, '第一段旧的话'));
  assert.deepEqual([w.writes.length, w.said.at(-1)], [1, OLD.same]);

  const moved = await opened('甲甲甲\n\n乙乙乙\n\n丙丙丙', '乙乙乙\n\n丙丙丙\n\n甲甲甲');
  await moved.viewer.restorePart(part(moved, '甲甲甲'));
  assert.deepEqual([moved.writes, moved.said], [[], [OLD.moved]]);

  const lost = await opened('甲甲甲\n\n乙乙乙\n\n丙丙丙', '完全\n\n另写\n\n一份');
  await lost.viewer.restorePart(part(lost, '乙乙乙'));
  assert.deepEqual([lost.writes, lost.said], [[], [OLD.unsure]]);
});

test('点的那一刻才认位置：点之前别处刚改过，照改过的写', async () => {
  const w = await opened('甲\n\n乙旧话\n\n丙', '甲\n\n乙新话\n\n丙');
  const range = part(w, '乙旧话');
  w.change('刚加的一段\n\n甲\n\n乙新话\n\n丙');
  await w.viewer.restorePart(range);
  assert.equal(w.text, '刚加的一段\n\n甲\n\n乙新话\n\n丙');
  await w.viewer.restorePart({ ...range, choice: 'replace' });
  assert.equal(w.text, '刚加的一段\n\n甲\n\n乙旧话\n\n丙');
});

test('文件不在了：恢复一段、换掉、两段都留都不写，说原因；放回来就能恢复', async () => {
  const w = await opened('# 题\n\n第一段旧的话\n\n第二段', '# 题\n\n第一段新的话\n\n第二段');
  const range = part(w, '第一段旧的话');
  w.missing = true;
  for (const choice of [undefined, 'replace', 'keep']) {
    await w.viewer.restorePart({ ...range, choice });
    assert.deepEqual([w.writes, w.said.at(-1)], [[], '文件不在了，放回来才能恢复'], choice ?? '直接恢复');
  }
  assert.equal(w.text, '# 题\n\n第一段新的话\n\n第二段');
  w.missing = false;
  await w.viewer.restorePart(range);
  assert.deepEqual([w.text, w.said.at(-1)], ['# 题\n\n第一段旧的话\n\n第二段', OLD.done]);
});

test('文件不在了：整份恢复照样交给模块', async () => {
  const w = await opened('旧的', '新的', { missing: true });
  await w.viewer.restore();
  assert.deepEqual(w.restored, [1]);
});

test('没存上的时候不整份恢复，说一句', async () => {
  const w = await opened('旧的', '新的', { settles: false });
  await w.viewer.restore();
  assert.deepEqual(w.restored, []);
  assert.ok(w.said.join().includes(WORDS.unrestored) || (w.state().error ?? '').includes(WORDS.unrestored), JSON.stringify([w.said, w.state().error]));
  w.settles = true;
  await w.viewer.restore();
  assert.deepEqual(w.restored, [1]);
});

test('文档关掉以后不再听正文，也不写', async () => {
  const w = await opened('旧的', '新的');
  const range = part(w, '旧的');
  w.docs.close();
  assert.equal(w.watching(), 0);
  await w.viewer.restorePart(range);
  assert.deepEqual(w.writes, []);
});
