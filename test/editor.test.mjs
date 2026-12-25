// 我们改过的 OA 编辑器源码（vendor/open-artifacts/，改动见 CHANGES.md），用 Node 直接载入 TypeScript 测：
// - live-store 的 parked（issue #2）：模块拒收一批写后，快照列出搁置的文档；撤销那处改动（拒收回执到达之前、之后两种），列表随之变空。
// - editor-kit 的复制：有 Coda 视图桥（window.coda.copy）时先走桥；没有桥或桥失败、又没有 navigator.clipboard（不是安全上下文）时，经 document.execCommand('copy')。
// - 粘贴的文字是不是图片路径（Finder 复制图片时剪贴板里只有路径）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { CARD_WIDTH, PANEL_GAP, PANEL_WIDTH, commentListRoom } from '../vendor/open-artifacts/packages/editor-kit/src/collab/comment-layout.ts';
import { commentAgo, commentTime } from '../vendor/open-artifacts/packages/editor-kit/src/collab/cds/time.ts';
import { ICON_STICKERS, STICKER_CATEGORIES, STICKER_EMOJI, stickerGlyphForArt, stickerLabel } from '../vendor/open-artifacts/packages/whiteboard-core/src/stickers.ts';
import { copyWithCommand, writeClipboardText } from '../vendor/open-artifacts/packages/editor-kit/src/clipboard.ts';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { pastedPicturePaths } from '../vendor/open-artifacts/packages/whiteboard-editor/src/lib/pasted-paths.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, what, ms = 2000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error(`等「${what}」超时`);
    await sleep(5);
  }
}

// 最简的编解码：值就是「路径 → 文档」，全在 elements 集合里。
// decomposed 记下拆过的值（提交后 16 毫秒的计时到点时拆）：测试的同步点。
const decomposed = new WeakSet();
const codec = {
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => {
    decomposed.add(value);
    return new Map(Object.entries(value));
  },
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};

/**
 * 一个按序号记账的假存储：listing 交出初始文档；写由 `answer(writes)` 决定（默认照收）。
 * 模块拒收（too_many_elements）到了视图是 invalid，这里直接以 invalid 拒绝。
 */
function fakeStore(initial) {
  let seq = 1;
  const store = {
    writes: [],
    answer: null,
    transport: {
      get: async (path) => initial[path] ?? null,
      list: async () => Object.entries(initial).map(([path, data]) => ({ path, data })),
      listing: async () => ({ epoch: 'e1', seq, documents: Object.entries(initial).map(([path, data]) => ({ path, data })) }),
      async write(writes) {
        store.writes.push(writes);
        if (store.answer) return store.answer(writes);
        seq += 1;
        return { epoch: 'e1', seq, documents: Object.fromEntries(writes.map((w) => [w.path, w.op === 'delete' ? null : { ...initial[w.path], ...w.patch, ...w.data }])) };
      },
      onChange: () => () => {},
    },
  };
  return store;
}
const refusal = () => Object.assign(new Error('白板最多 800 个元素'), { code: 'invalid' });

async function liveStore(t, store, initial) {
  const live = createLiveStore({ transport: store.transport, codec, initial: {} });
  t.after(() => live.dispose());
  await waitFor(() => live.getSnapshot().loadState === 'live', '载入');
  assert.deepEqual(live.value(), initial);
  return live;
}

test('issue #2：模块拒收后快照列出搁置的文档；拒收回执到达之后撤销，列表变空', async (t) => {
  const initial = { 'elements/a': { x: 1 }, 'elements/b': { x: 1 } };
  const store = fakeStore(initial);
  const live = await liveStore(t, store, initial);
  store.answer = () => Promise.reject(refusal());
  assert.equal(live.commit({ ...initial, 'elements/a': { x: 2 } }), true);
  await live.flush();
  await waitFor(() => live.getSnapshot().parked.length === 1, '搁置');
  const [parked] = live.getSnapshot().parked;
  assert.equal(parked.path, 'elements/a');
  assert.equal(parked.refused, false);
  assert.match(parked.message, /白板最多 800 个元素/);
  assert.equal(live.getSnapshot().status, 'error');
  // 没撤销时不再重试：等一会儿也不多发写。
  const sent = store.writes.length;
  await sleep(120); // 只用来确认没有多余的事：不再发写
  assert.equal(store.writes.length, sent);
  // 撤销（值回到改之前）：没有要写的了，列表变空，状态回到 ready。
  live.commit(initial);
  await waitFor(() => live.getSnapshot().parked.length === 0, '撤销后列表变空');
  assert.equal(live.getSnapshot().pending, 0);
  assert.equal(live.getSnapshot().status, 'ready');
  assert.equal(store.writes.length, sent, '撤销不发新的写');
});

test('issue #2：拒收回执到达之前撤销，回执到了也不列为搁置', async (t) => {
  const initial = { 'elements/a': { x: 1 } };
  const store = fakeStore(initial);
  const live = await liveStore(t, store, initial);
  let reject;
  store.answer = () => new Promise((_, no) => { reject = no; });
  live.commit({ 'elements/a': { x: 2 } });
  void live.flush();
  await waitFor(() => reject !== undefined, '写发出去');
  // 写还在路上就撤销：等撤销拆成了文档，再让模块拒收；拒收处理完时没有要写的了（pending 为 0）。
  const undo = { ...initial };
  live.commit(undo);
  await waitFor(() => decomposed.has(undo), '撤销拆成文档');
  reject(refusal());
  await waitFor(() => live.getSnapshot().pending === 0, '拒收处理完');
  assert.deepEqual(live.getSnapshot().parked, []);
  assert.equal(live.getSnapshot().pending, 0);
  assert.notEqual(live.getSnapshot().status, 'error');
  // 对照：不撤销时同样的拒收会列为搁置。
  store.answer = () => Promise.reject(refusal());
  live.commit({ 'elements/a': { x: 3 } });
  await live.flush();
  await waitFor(() => live.getSnapshot().parked.length === 1, '对照：不撤销时搁置');
});

test('parked 不变时快照里是同一个数组（不白白通知），变了才换', async (t) => {
  const initial = { 'elements/a': { x: 1 }, 'elements/b': { x: 1 } };
  const store = fakeStore(initial);
  const live = await liveStore(t, store, initial);
  const empty = live.getSnapshot().parked;
  live.commit({ ...initial, 'elements/b': { x: 5 } });
  await live.flush();
  assert.equal(live.getSnapshot().parked, empty, '写成功、没有搁置：还是同一个空数组');
  store.answer = (writes) => (writes.some((w) => w.path === 'elements/a') ? Promise.reject(refusal()) : fakeStore(initial).transport.write(writes));
  live.commit({ 'elements/a': { x: 2 }, 'elements/b': { x: 6 } });
  await live.flush();
  await waitFor(() => live.getSnapshot().parked.length === 1, '只有 a 搁置');
  assert.deepEqual(live.getSnapshot().parked.map((one) => one.path), ['elements/a']);
});

/** 假的 document：记下复制命令写进剪贴板的格式。`works` 为假时 execCommand 回答 false（浏览器不让复制）。 */
function fakeDocument({ works = true } = {}) {
  const listeners = new Set();
  const doc = {
    copied: null,
    activeElement: null,
    body: { children: [], append: (node) => doc.body.children.push(node) },
    createElement: () => {
      const node = { value: '', style: {}, setAttribute() {}, select() { doc.selected = node.value; }, remove: () => { doc.body.children = doc.body.children.filter((one) => one !== node); } };
      return node;
    },
    addEventListener: (type, fn) => type === 'copy' && listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    execCommand(command) {
      if (command !== 'copy' || !works) return false;
      const data = {};
      const event = { clipboardData: { setData: (type, value) => { data[type] = value; } }, preventDefault() {} };
      for (const fn of [...listeners]) fn(event);
      doc.copied = data;
      return true;
    },
  };
  return doc;
}

test('复制的退路：经 execCommand 写进文字和 HTML，临时文本框用完拿走；浏览器不让复制时回答 false', () => {
  const doc = fakeDocument();
  assert.equal(copyWithCommand({ 'text/plain': '便签', 'text/html': '<p>便签</p>' }, doc), true);
  assert.deepEqual(doc.copied, { 'text/plain': '便签', 'text/html': '<p>便签</p>' });
  assert.equal(doc.selected, '便签');
  assert.equal(doc.body.children.length, 0);
  const refused = fakeDocument({ works: false });
  assert.equal(copyWithCommand({ 'text/plain': 'x' }, refused), false);
  assert.equal(refused.body.children.length, 0);
});

test('复制的退路：没有 navigator.clipboard 时 writeClipboardText 改用复制命令；命令也不行就失败', async (t) => {
  assert.equal(globalThis.navigator?.clipboard, undefined, 'Node 里没有剪贴板接口，和非安全上下文一样');
  const realDocument = globalThis.document;
  t.after(() => { globalThis.document = realDocument; });
  globalThis.document = fakeDocument();
  await writeClipboardText('https://example.com/a');
  assert.deepEqual(globalThis.document.copied, { 'text/plain': 'https://example.com/a' });
  globalThis.document = fakeDocument({ works: false });
  await assert.rejects(writeClipboardText('x'), /无法写入剪贴板/);
});

test('复制走桥：有 window.coda.copy 时 writeClipboardText 交给它，不碰复制命令；桥失败时退到复制命令', async (t) => {
  const realCoda = globalThis.coda;
  const realDocument = globalThis.document;
  t.after(() => { globalThis.coda = realCoda; globalThis.document = realDocument; });
  const bridged = [];
  globalThis.coda = { copy: async (text) => { bridged.push(text); } };
  globalThis.document = fakeDocument();
  await writeClipboardText('https://example.com/b');
  assert.deepEqual(bridged, ['https://example.com/b']);
  assert.equal(globalThis.document.copied, null, '有桥时不走复制命令');
  globalThis.coda = { copy: async () => { throw new Error('桥不在'); } };
  await writeClipboardText('https://example.com/c');
  assert.deepEqual(globalThis.document.copied, { 'text/plain': 'https://example.com/c' });
});

test('粘贴的文字是图片路径：绝对路径、file:// 地址、相对路径，一行一个；别的文字不算', () => {
  assert.deepEqual(pastedPicturePaths('/home/me/Desktop/截图 1.png'), ['/home/me/Desktop/截图 1.png']);
  assert.deepEqual(pastedPicturePaths('file:///home/me/a.JPG\n/home/me/b.webp\n'), ['file:///home/me/a.JPG', '/home/me/b.webp']);
  assert.deepEqual(pastedPicturePaths('images/a.gif'), ['images/a.gif']);
  assert.equal(pastedPicturePaths('https://example.com/a.png'), undefined);
  assert.equal(pastedPicturePaths('/home/me/a.txt'), undefined);
  assert.equal(pastedPicturePaths('a.png 和别的文字'), undefined);
  assert.equal(pastedPicturePaths('a.png\n普通的一行'), undefined);
  assert.equal(pastedPicturePaths(''), undefined);
});

test('批注列表和详情空间不足时只留卡片，关掉详情恢复原列表，宽屏可并排', () => {
  const list = PANEL_WIDTH + 2 * PANEL_GAP;
  const both = list + CARD_WIDTH + PANEL_GAP;
  for (const width of [320, 390, both - 1, both, 1024]) {
    assert.equal(commentListRoom(width, false, true), 0);
    assert.equal(commentListRoom(width, true, true), width < both ? 0 : list);
    assert.equal(commentListRoom(width, true, false), list);
  }
});

test('批注时间显示中文，贴纸分类和提示都有中文名，按原标识仍取到同一字形', () => {
  const now = new Date(2026, 11, 12, 13);
  const ago = (minutes) => new Date(now.getTime() - 60_000 * minutes).toISOString();
  assert.equal(commentAgo(ago(0), now), '刚刚');
  assert.equal(commentAgo(ago(5), now), '5 分钟前');
  assert.equal(commentAgo(ago(120), now), '2 小时前');
  assert.equal(commentAgo(ago(1440), now), '1 天前');
  assert.match(commentTime(ago(1440), now), /^昨日 /);
  for (const group of STICKER_CATEGORIES) assert.match(group.label, /\p{Script=Han}/u);
  for (const [art, glyph] of [...Object.entries(STICKER_EMOJI), ...ICON_STICKERS.map(({ key, glyph }) => [key, glyph])]) {
    assert.match(stickerLabel({ art, glyph }), /\p{Script=Han}/u, art);
    assert.equal(stickerGlyphForArt(art), glyph, art);
  }
  assert.equal(stickerGlyphForArt('thumbs-up'), '👍');
  assert.equal(stickerLabel({ art: 'icon-thumbs-up', glyph: '👍' }), '点赞');
  assert.equal(stickerLabel({ glyph: '🪴' }), '🪴');
});

// 传输层说这一批确定没写进去（notWritten：一次请求都没发出去，或路上被挡下）：不算结果不明，退回普通待发，改回去就抵掉了。
test('确定没写进去的批退回待发：改一处再改回去，待发归零、不再写', async (t) => {
  const initial = { 'elements/a': { x: 1 } };
  const store = fakeStore(initial);
  const live = await liveStore(t, store, initial);
  store.answer = () => Promise.reject(Object.assign(new Error('已停止同步'), { code: 'unavailable', notWritten: true }));
  live.commit({ 'elements/a': { x: 2 } });
  await live.flush();
  assert.equal(store.writes.length, 1);
  live.commit(initial);
  live.getSnapshot();
  await live.flush();
  assert.equal(live.getSnapshot().pending, 0);
  assert.equal(store.writes.length, 1, '没有要写的了');
});

test('发出去过没得到回答的批照旧原样再交：改回去抵不掉它，重发时说没写进去也一样', async (t) => {
  const initial = { 'elements/a': { x: 1 } };
  const store = fakeStore(initial);
  const live = await liveStore(t, store, initial);
  let marked = false;
  store.answer = () => Promise.reject(Object.assign(new Error('连不上'), { code: 'unavailable', ...(marked ? { notWritten: true } : {}) }));
  live.commit({ 'elements/a': { x: 2 } });
  await live.flush();
  marked = true;
  live.retry();
  await waitFor(() => store.writes.length === 2, '原样再交了一次');
  live.commit(initial);
  live.getSnapshot();
  await live.flush();
  assert.equal(live.getSnapshot().pending, 1);
  assert.ok(store.writes.every((writes) => writes === store.writes[0]), '一直是同一批');
  store.answer = null;
  live.retry();
  await waitFor(() => live.getSnapshot().pending === 0, '那一批交上、改回去的也交上');
  assert.deepEqual(store.writes.at(-1), [{ op: 'update', path: 'elements/a', patch: { x: 1 } }]);
});
