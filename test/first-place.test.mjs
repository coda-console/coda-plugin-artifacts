// 留话那一刻说的是哪儿（线程的 `first`，plugin/lib/places.mjs 的 pointed）：只在新写一条、人自己拖走标记时写，之后内容怎么变都不动；
// 只在账里，不交给页面；从前的账没有它，不补，打开也不写盘。
import assert from 'node:assert/strict';
import { chmod, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { printOf } from '../plugin/lib/carry.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { firstOf } from '../plugin/lib/places.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { mockCoda, request, setup, tempDir, workspaceOf } from './support/mock-coda.mjs';

const DOC = '# 清单\n\n- 验收：待定\n- 验收：待定\n- 验收：待定\n\n营地、晚餐和篝火。\n';
/** 第 `nth` 个 `wanted`（从 1 数）。 */
const words = (text, wanted, nth = 1) => {
  let at = -1;
  for (let n = 0; n < nth; n += 1) at = text.indexOf(wanted, at + 1);
  assert.ok(at >= 0, wanted);
  return { text: saying(makeAnchor(text, at, at + wanted.length), wanted) };
};

async function desk(t, { state, workspace, name = 'notes.md', text = DOC, session = 's1' } = {}) {
  if (!state) ({ state, workspace } = await setup());
  if (text !== null) await writeFile(join(workspace, name), text);
  const mock = mockCoda({ state, threads: { [session]: workspaceOf(workspace) } });
  const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, idleMs: 60_000, watchDelayMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: mock.host, state, buffer, pause: async () => {} });
  const { id } = await buffer.open({ session, path: name });
  const book = join(state, 'files', id, 'comments.json');
  return {
    state, workspace, name, buffer, comments, id, book,
    handler: filesHandler(buffer, comments, state),
    now: async () => (await buffer.snapshot(id)).documents[0].data.text,
    put: (next) => buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: next } }], { actor: 'person', session }),
    saved: async () => JSON.parse(await readFile(book, 'utf8')),
    say: ([location, ...places]) => comments.create(id, { anchor: '', label: '几处', location, ...(places.length > 0 ? { places } : {}), text: '改' }),
    async close() {
      await comments.list(id);
      await buffer.flush(id);
      await buffer.close();
    },
  };
}

test('四处写它：人写的、助手写的、助手问的、人自己拖走的；照的是那时的第几版，和账上的位置是同一份', async (t) => {
  const { comments, id, saved, say, put, now } = await desk(t);
  await put(`前言。\n\n${await now()}`);
  const text = await now();
  const [one, two] = [words(text, '待定', 2), words(text, '营地')];
  const ask = { anchor: '', label: '几处', location: one, text: '改' };
  await say([one, two]);
  await comments.agentCreate(id, ask);
  await comments.agentAsk(id, { ...ask, text: '哪个？', mark: { session: 's1', choices: ['好', '不好'] } });
  const { threads, followed } = await saved();
  assert.equal(threads.length, 3);
  for (const { first, location, places } of threads) assert.deepEqual(first, { base: followed, location, ...(places ? { places } : {}) });

  await put(`再加一段。\n\n${text}`);
  const to = words(await now(), '晚餐');
  await comments.move(id, threads[0].id, '', to, undefined, undefined, 1);
  const { threads: [moved], followed: later } = await saved();
  assert.ok(later > followed);
  assert.deepEqual(moved.first, { base: later, location: moved.location, places: [to], moved: moved.movedAt });
  assert.notDeepEqual(moved.location, one, '没拖的那一处记的也是现在的');
});

test('内容怎么变都不动它：前面加字、改它自己、删掉、恢复；自动跟着挪的（带 was、from）也不动', async (t) => {
  const { comments, id, saved, say, put, now } = await desk(t);
  const { id: thread } = await say([words(DOC, '待定'), words(DOC, '待定', 3)]);
  const [{ first }] = (await saved()).threads;
  for (const change of [(was) => `前言。\n\n${was}`, (was) => was.replace('待定', '一月九日'), (was) => was.replace('- 验收：一月九日\n', ''), () => DOC]) {
    await put(change(await now()));
    await comments.reply(id, thread, '看看');
    assert.deepEqual((await saved()).threads[0].first, first);
  }
  const was = (await comments.thread(id, thread)).location;
  await comments.move(id, thread, '', words(await now(), '营地'), undefined, was);
  const [after] = (await saved()).threads;
  assert.notDeepEqual(after.location, was);
  assert.deepEqual(after.first, first);
});

test('页面手里的字旧了一版：记的是走到账照的那一版的样子，和那一版的字正好对得上', async (t) => {
  const { state, id, saved, say, put } = await desk(t);
  await say([words(DOC, '篝火')]); // 账从这里起跟
  const stale = [words(DOC, '待定', 2), words(DOC, '营地')];
  await put(`前言。\n\n${DOC}`);
  await say(stale);
  const { threads: [, { first, location, places }], followed } = await saved();
  assert.deepEqual(first, { base: followed, location, places });
  const text = (await (await placeHistory(state, id)).at(first.base)).get('text/body').text;
  for (const [n, { text: { start, quote } }] of [location, ...places].entries()) {
    assert.equal(text.slice(start, start + quote.length), quote);
    assert.equal(start, stale[n].text.start + '前言。\n\n'.length);
  }
});

test('页面上还没存的字：哪一版都对不上，不说是哪一版的', async (t) => {
  const { say, saved } = await desk(t);
  await say([words(DOC, '营地'), words(`${DOC}\n刚打的几个字。\n`, '刚打的')]);
  assert.equal((await saved()).threads[0].first.base, null);
});

test('不会挪的位置：照那一刻文件的版本', async (t) => {
  const { buffer, id, say, saved, put, now } = await desk(t);
  await put(`${await now()}\n尾巴\n`);
  await say([{ whole: true }]);
  assert.deepEqual((await saved()).threads[0].first, { base: (await buffer.snapshot(id)).version, location: { whole: true } });
});

test('页面看不见它：每条路上交出去的都没有这个键', async (t) => {
  const { comments, id, handler } = await desk(t);
  const post = async (path, body) => (await request(handler, 'POST', `/files/${id}/comments/${path}`, body)).json();
  const spot = { anchor: '', label: '几处', location: words(DOC, '待定'), places: [words(DOC, '营地')] };
  const operation = '11111111-1111-4111-8111-111111111111';
  const made = await post('create', { ...spot, text: '改', session: 's1', operation });
  const thread = made.thread.id;
  const ask = { ...spot, text: '哪个？', mark: { session: 's1', choices: ['好', '不好'] } };
  const shown = {
    新写: made,
    重交: await post('create', { ...spot, text: '改', session: 's1', operation }),
    回复: await post('reply', { thread, text: '再说' }),
    拖走: await post('move', { thread, anchor: '', location: words(DOC, '晚餐') }),
    列出来: await (await request(handler, 'GET', `/files/${id}/comments`)).json(),
    读一条: await comments.thread(id, thread),
    助手写: await comments.agentCreate(id, { ...spot, text: '写的' }),
    助手问: await comments.agentAsk(id, ask),
    助手又问一遍: await comments.agentAsk(id, ask),
    处理掉: await post('resolve', { thread, resolved: true }),
  };
  for (const [way, one] of Object.entries(shown)) {
    assert.match(JSON.stringify(one), /"location"/, way);
    assert.doesNotMatch(JSON.stringify(one), /"first"|"movedAt"/, way);
  }
});

test('从前的账没有它：打开、跟着走都不补，也不因此写盘；旧版里又拖走过的，记的不作数', async (t) => {
  const env = await desk(t);
  await env.say([words(DOC, '待定')]);
  await env.close();
  const old = await env.saved();
  delete old.threads[0].first;
  await writeFile(env.book, JSON.stringify(old));
  const was = await stat(env.book);
  const next = await desk(t, { ...env, text: null });
  await next.comments.list(next.id);
  await next.close();
  const { ino, mtimeMs } = await stat(env.book);
  assert.deepEqual([ino, mtimeMs], [was.ino, was.mtimeMs]);
  const again = await desk(t, { ...env, text: null });
  await again.put(DOC.replace('待定', '一月九日'));
  await again.comments.reply(again.id, old.threads[0].id, '好');
  const [thread] = (await again.saved()).threads;
  assert.equal('first' in thread, false);
  assert.equal(firstOf(thread), undefined);

  const first = { base: 1, location: words(DOC, '待定') };
  assert.equal(firstOf({ first }), first);
  assert.equal(firstOf({ first, movedAt: '2026-12-31T00:00:00.000Z' }), undefined, '记了以后又拖走过');
  const moved = { ...first, moved: '2026-12-31T00:00:00.000Z' };
  assert.equal(firstOf({ first: moved, movedAt: moved.moved }), moved);
  assert.equal(firstOf({ first: moved, movedAt: '2026-12-31T01:00:00.000Z' }), undefined);
});

test('接着用要认的指纹不算它；接到另一份文件时版本记录一起过去，它原样留着、那一版照样取得到', async (t) => {
  const format = formatOf('notes.md');
  const thread = { id: 't-1', anchor: '', label: '', location: words(DOC, '待定'), status: 'open', messages: [] };
  const print = (extra) => printOf({ rev: 1, threads: [{ ...thread, ...extra }] }, format);
  assert.equal(print({ first: { base: 1, location: thread.location } }), print({}));

  const [state, old, here] = [await tempDir(), await tempDir(), await tempDir()];
  const one = await desk(t, { state, workspace: old });
  await one.put(`前言。\n\n${DOC}`);
  const text = await one.now();
  await one.say([words(text, '待定', 2)]);
  await one.close();
  const [{ first }] = (await one.saved()).threads;
  const two = await desk(t, { state, workspace: here, text, session: 's2' });
  assert.notEqual(two.id, one.id);
  assert.equal(two.id, fileIdOf(here, 'notes.md'));
  assert.equal((await two.comments.list(two.id)).threads.length, 1, '接来了');
  const { threads: [carried] } = await two.saved();
  assert.deepEqual(carried.first, first);
  assert.equal((await (await placeHistory(state, two.id)).at(first.base)).get('text/body').text, text);
});

test('外面改了文件、版本记录写不进去时新留的：说不出是第几版，不记旧号', async (t) => {
  const { state, workspace, name, buffer, id, say, saved } = await desk(t);
  const log = join(state, 'files', id, 'ops.jsonl');
  await chmod(log, 0o444);
  t.after(() => chmod(log, 0o644));
  const text = `前面添的一行。\n${DOC}`;
  await writeFile(join(workspace, name), text);
  assert.equal((await buffer.snapshot(id, { checkDisk: true })).unrecorded, true);
  await say([words(text, '营地')]);
  await say([{ whole: true }]); // 不会挪的位置也一样
  assert.deepEqual((await saved()).threads.map(({ first }) => first.base), [null, null]);
});
