// 音乐看着旧版点「回到这一版」：真的模块、缓冲层和 .dawproject，真的 tracks、history 能力和公用的版本控制器；只有外框是假的。
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { test } from 'node:test';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { connectMusic } from '../plugin/view/host/formats/music.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { SERVICE } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { wav } from './fixtures/music/make.mjs';
import { editorSource } from './support/editor.mjs';
import { band, desk, SONG } from './support/music-env.mjs';

const { connectVersions } = await editorSource()('music-editor/src/old-version');

/** 开一页，接上旧版那条。`hold(路径)` 回答一个许诺：那一次请求等它。 */
async function open(t, e, { file = SONG, hold = () => null, alone = false } = {}) {
  const id = e.id(file), real = globalThis.fetch, link = createLink(), unsent = createUnsent({ coda: () => null }), sent = [], said = [], bar = { review: null };
  globalThis.fetch = async (input, { method = 'GET', body } = {}) => {
    const path = String(input).slice(SERVICE.length);
    sent.push([path.replace(`files/files/${id}/`, ''), body === undefined ? null : JSON.parse(body)]);
    await hold(sent.at(-1)[0]);
    return e.ask(method, `/${path.replace(/^files\//, '')}`, body === undefined ? undefined : JSON.parse(body));
  };
  unsent.opened(id, 's1');
  const history = connectHistory({ id, session: 's1', link });
  const page = await connectMusic({ id, path: file, session: 's1', link, comments: { capability: { list: async () => [], onChange: () => () => {} } }, history, reportAs: () => () => {} },
    { tracks: { unsent, shown: { now: () => true, onChange: () => () => {} } } });
  const tracks = page.tracks.capability, take = (event) => { page.tracks.take(event); page.proposals.take(event); history.take(event); };
  take({ type: 'connection', connected: true });
  take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  const off = await e.buffer.connect(id, { since: null, epoch: null }, { send: (event) => event.type === 'change' && take(event), end() {} });
  const versions = connectVersions({
    chrome: { review: (one) => { bar.review = one; }, versions() {}, state: { get: () => ({ layer: null }), subscribe: () => () => {} } },
    history: page.history.capability, tracks, alone, changed() {}, all() {}, entered() {}, notify: (text) => said.push(text),
  });
  t.after(() => { versions.stop(); off(); page.proposals.close(); page.tracks.close(); history.close(); globalThis.fetch = real; });
  const until = async (ok, what) => { for (let n = 0; n < 1000 && !ok(); n += 1) await new Promise((done) => setTimeout(done, 5)); assert.ok(ok(), what ?? '等不到'); };
  return {
    page: tracks, versions, sent, said, bar, until,
    lanes: () => Object.fromEntries([...tracks.plan().lanes].map(([key, list]) => [key, list.map(({ was, now }) => [was, now])])),
    /** 翻到第 `n` 版，点「回到这一版」，等它有了结果。 */
    async back(n) {
      await until(() => tracks.steps().undo !== undefined);
      await versions.again(n);
      const before = said.length;
      assert.equal(typeof bar.review?.restore, 'function', '有「回到这一版」');
      bar.review.restore();
      await until(() => said.length > before, '一直没有结果');
      return said.at(-1);
    },
  };
}
const WHOLE = { t0: [[[0, 40], [0, 40]]], t1: [[[0, 40], [0, 40]]] };

test('剪过、挪过、调过音量，回到第一版：文件和第一版一个字节不差，页面也是；是一步，撤一次又是刚才的样子', async (t) => {
  const original = band(), e = await desk(t, original), { page, lanes, back, bar, until, sent } = await open(t, e);
  await page.act({ do: 'cut', time: [4, 8] });
  await page.act({ do: 'move', time: [8, 12], tracks: ['t0'], to: 20 });
  await page.act({ do: 'level', tracks: ['t1'], set: { gain: 0.5 } });
  const ours = await e.written(), mine = lanes();
  assert.ok(!ours.equals(original));
  assert.match(await back(1), /^已回到 .+ 那一版$/);
  assert.equal(bar.review, null, '回到现在');
  await until(() => page.documents().size === 3);
  assert.deepEqual(lanes(), WHOLE);
  assert.ok((await e.written()).equals(original), '和第一版一个字节不差');
  assert.equal(sent.find(([path]) => path === 'history/restore')[1].stack, sent.find(([path]) => path === 'act')[1].stack, '记在这一页的撤销里');
  await until(() => /恢复|回到/.test(page.steps().undo?.say ?? ''), JSON.stringify(page.steps()));
  assert.equal((await page.undo()).turned, true);
  assert.deepEqual(lanes(), mine);
  assert.ok((await e.written()).equals(ours), '撤回来也一个字节不差');
});

test('换过原件的也回得去，撤得回来；那一份清掉了就照模块的话说，什么都没写', async (t) => {
  const original = band(), other = band(40, { bpm: 90 }), e = await desk(t, original), id = e.id(SONG);
  await e.person().edit({ do: 'cut', time: [4, 8] });
  const ours = await e.written();
  await e.replace(SONG, other);
  const { back, page, until } = await open(t, e);
  assert.match(await back(2), /^已回到 /);
  assert.ok((await e.written()).equals(ours));
  await until(() => page.steps().undo !== null);
  assert.equal((await page.undo()).turned, true);
  assert.ok((await e.written()).equals(other));
  const held = await e.matter.hold(id, (await e.at(SONG, 1)).get('timeline').src);
  await rm(held.path);
  const version = await e.version();
  assert.match(await back(1), /^没能回到这一版：那一版的原文件不在了，或者坏了$/);
  assert.equal(await e.version(), version);
  assert.ok((await e.disk(SONG)).equals(other));
});

test('还有一步在路上：等它有了准话再恢复，不落在恢复出来的那一版上', async (t) => {
  let free, sent = false;
  const gate = new Promise((done) => { free = done; }), original = band(), e = await desk(t, original);
  const { page, back, sent: all } = await open(t, e, { hold: (path) => (path === 'act' && sent ? gate : null) });
  await page.act({ do: 'cut', time: [4, 8] });
  sent = true;
  const going = page.act({ do: 'cut', time: [20, 24] }), restoring = back(1);
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(all.some(([path]) => path === 'history/restore'), false, '那一步还没有准话');
  free();
  assert.ok((await going).done);
  assert.match(await restoring, /^已回到 /);
  assert.ok((await e.written()).equals(original));
});

test('单条录音只听只说：旧版照看，没有「回到这一版」', async (t) => {
  const file = '口白.wav', e = await desk(t, wav({ frames: 800, rate: 8000 }), file);
  await e.replace(file, wav({ frames: 1600, rate: 8000 }));
  const { versions, bar } = await open(t, e, { file, alone: true });
  await versions.again(1);
  assert.deepEqual([versions.n(), bar.review?.restore], [1, undefined]);
});
