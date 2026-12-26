// 接来的批注位置照的是第几版（docs/module-api.md 第 17 节）：账和版本记录一起抄来，账上的「照到第几版」说的就是抄来的那本；
// 落下的照那本补齐，页面重新取来的字和清单是同一版，直接照模块的位置画。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { createSync, fromSnapshot, serviceTransport } from '../plugin/lib/text/sync.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';
import { createTracker, headlessEditor } from './support/headless-markdown.mjs';
import { mockCoda, readLines, request, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const ROW = '- 验收：待定\n';
const START = `# 清单\n\n${ROW}${ROW}${ROW}完。\n`; // 三行一模一样：只凭前后的字分不出是哪一行
const nth = (text, words, n) => {
  let at = -1;
  for (let i = 0; i < n; i += 1) at = text.indexOf(words, at + 1);
  return at;
};

/** 上一份（s1）对第二行的「待定」说了一句，又改了两版：前面加一行，那几个字换掉。 */
async function desk(t) {
  const [state, old, here] = [await tempDir(), await tempDir(), await tempDir()];
  const files = { s1: join(old, 'notes.md'), s2: join(here, 'notes.md') };
  for (const path of Object.values(files)) await writeFile(path, START);
  const ids = { s1: fileIdOf(old, 'notes.md'), s2: fileIdOf(here, 'notes.md') };
  const env = { state, ids, files };
  env.boot = async () => {
    await env.buffer?.close();
    const { host } = mockCoda({ state, threads: { s1: workspaceOf(old), s2: workspaceOf(here) } });
    env.buffer = createBuffer({ host, state, writeDelayMs: 5, watchDelayMs: 60_000, idleMs: 60_000 });
    env.comments = createComments({ host, state, buffer: env.buffer });
    env.handler = filesHandler(env.buffer, env.comments, state);
  };
  t.after(() => env.buffer.close());
  await env.boot();
  env.open = (session) => env.buffer.open({ session, path: 'notes.md' });
  env.ledger = (session) => join(state, 'files', ids[session], 'comments.json');
  env.lines = async (session) => (await readLines(join(state, 'files', ids[session], 'ops.jsonl'))).reduce((most, line) => Math.max(most, line.v ?? 0), 0);
  env.get = async (what) => (await request(env.handler, 'GET', `/files/${ids.s2}/${what}`)).json();
  env.put = async (session, text) => {
    await env.buffer.write(ids[session], [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'agent', session });
    await env.comments.list(ids[session]);
    await env.buffer.flush(ids[session]);
  };
  await env.open('s1');
  const at = nth(START, '待定', 2);
  await env.comments.create(ids.s1, { anchor: '', label: '待定', location: { text: JSON.parse(textTools.anchor(START, { from: at, to: at + 2 })) }, text: '定了吗', session: 's1' });
  env.early = await readFile(env.ledger('s1'), 'utf8'); // 照的还是第一版的那份账
  env.first = `先看这一行。\n\n${START}`;
  await env.put('s1', env.first);
  const second = nth(env.first, '待定', 2);
  env.final = `${env.first.slice(0, second)}已定${env.first.slice(second + 2)}`;
  await env.put('s1', env.final);
  env.leave = async () => {
    await env.boot();
    await rename(old, join(await tempDir(), 'gone'));
  };
  return env;
}

/** 一页接着 `env` 的服务，从 `initial` 那份快照开起。`at()`：批注画在哪；`placed()`：是不是照模块的位置画的。 */
function pageOn(env, initial) {
  const editor = headlessEditor(initial.documents[0].data.text, { tools: textTools, onChange() {} });
  const tracker = createTracker(textTools);
  const sync = createSync({
    editor: editor.port, origin: '页', initial: fromSnapshot(initial, TEXT_PATH),
    transport: serviceTransport({ post: () => assert.fail('不该写'), get: () => env.get('snapshot'), path: TEXT_PATH, origin: '页' }),
  });
  return {
    sync,
    draw({ threads, followed }) {
      const placed = sync.caughtUp() && sync.base().version === followed; // remarks.ts 的 inStep
      tracker.hold(threads.map(({ id, location }) => ({ id, anchor: JSON.stringify(location.text) })), editor.text(), placed);
      const { from, to } = tracker.at(threads[0].id);
      return { placed, from, words: editor.text().slice(from, to) };
    },
  };
}

for (const [how, change] of [['字和那本最后一版一样，不出新版', (text) => text], ['这里又改过，接来以后补一版', (text) => `刚合并过来。\n${text}`]]) {
  for (const [whose, late, off] of [['落下两版', true, 0], ['落下两版，照的那一版也没对准（从前的版本写的）', true, 3], ['没落下，只是没对准', false, 3]]) {
    test(`接来的账${whose}：照抄来的记录对准、补齐，页面头一次取清单就照模块的位置；${how}`, async (t) => {
      const env = await desk(t);
      await env.leave();
      const ledger = JSON.parse(late ? env.early : await readFile(env.ledger('s1'), 'utf8')); // 落下的：后两版没来得及记进账
      assert.equal(ledger.followed < (await env.lines('s1')), late);
      ledger.threads[0].location.text.start += off;
      await writeFile(env.ledger('s1'), JSON.stringify(ledger));
      const text = change(env.final);
      await writeFile(env.files.s2, text);
      await env.open('s2');
      const [snapshot, list] = [await env.get('snapshot'), await env.get('comments')];
      assert.equal(snapshot.documents[0].data.text, text);
      assert.equal(list.followed, snapshot.version, '清单和快照说的是同一版');
      assert.equal(list.threads[0].location.text.start, text.indexOf('已定'), '模块记的位置');
      assert.deepEqual(pageOn(env, snapshot).draw(list), { placed: true, from: text.indexOf('已定'), words: '已定' });
    });
  }
}

test('开着的页面点了「接过来」：重取的字和清单是接来那本的同一版，也照模块的位置', async (t) => {
  const env = await desk(t);
  await env.open('s2'); // 上一份还在、字不一样：不自动接
  const page = pageOn(env, await env.get('snapshot'));
  t.after(() => page.sync.dispose());
  assert.deepEqual((await env.get('comments')).threads, []);
  const before = page.sync.base();
  assert.equal((await request(env.handler, 'POST', `/files/${env.ids.s2}/carry`, { from: env.ids.s1 })).status, 200);
  const { epoch, seq } = await env.get('snapshot');
  page.sync.remote({ epoch, seq }); // 重新连上时听到的
  await waitFor(() => page.sync.base().epoch === epoch);
  assert.notEqual(epoch, before.epoch);
  const list = await env.get('comments');
  assert.ok(list.followed > (before.version ?? 0), '版本照接来的那本往后数');
  // 这里的字还是起头的样子：接来以后补的那一版把「已定」换回了「待定」，仍是第二行。
  assert.deepEqual(page.draw(list), { placed: true, from: nth(START, '待定', 2), words: '待定' });
});

test('抄来的账比抄来的记录新（那一版挪了批注、没记成），这里的字没有那一版：页面照字认得出，再改一版账上也记准了', async (t) => {
  const env = await desk(t);
  await env.leave();
  const ledger = JSON.parse(await readFile(env.ledger('s1'), 'utf8'));
  ledger.threads[0].location.text.start += 9; // 那一版在前面加了一行
  ledger.followed += 1;
  await writeFile(env.ledger('s1'), JSON.stringify(ledger));
  await writeFile(env.files.s2, env.final);
  await env.open('s2');
  const [snapshot, list] = [await env.get('snapshot'), await env.get('comments')];
  assert.equal(list.followed, snapshot.version);
  assert.deepEqual(pageOn(env, snapshot).draw(list), { placed: true, from: env.final.indexOf('已定'), words: '已定' });
  const next = `又一行。\n${env.final}`;
  await env.put('s2', next);
  const after = await env.get('comments');
  assert.equal(after.followed, snapshot.version + 1);
  assert.equal(after.threads[0].location.text.start, next.indexOf('已定'));
});
