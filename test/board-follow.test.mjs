// 指着元素里几个字的批注，每一版之后由模块跟着挪：人写、助手写、外部改文件、删行又撤销、关掉再开。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { partText } from '../plugin/lib/oa/board-core.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { locate, makeAnchor, saidBefore, saying } from '../plugin/lib/text/anchor.mjs';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { writeText } from './support/items.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';

const person = (env, writes) => env.buffer.write(env.id, writes, { actor: 'person', session: 's1' });
const patch = (env, id, more) => person(env, [{ op: 'update', path: `elements/${id}`, patch: more }]);
const element = async (env, id) => {
  const { documents } = await env.buffer.snapshot(env.id);
  const data = documents.find((one) => one.path === `elements/${id}`)?.data;
  return data && normalizedElement(id, data);
};
const NOTE = { type: 'note', x: 1200, y: 0, w: 260, h: 220, color: 'yellow', text: '一：同意\n二：**同意**' };
const TABLE = { type: 'table', x: 1200, y: 300, head: true, cols: { c1: { at: 1, w: 120 }, c2: { at: 2, w: 180 } }, rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '120 万' } } };

async function board(t, made) {
  const env = made ?? await baselineEnv(t);
  await person(env, [{ op: 'set', path: 'elements/wn', data: NOTE, ifMatch: null }, { op: 'set', path: 'elements/wt', data: TABLE, ifMatch: null }]);
  return env;
}
// 照视图的做法建一条：按现在画出来的字建锚。
async function about(env, id, part, words, nth = 1) {
  const text = partText(await element(env, id), part);
  let at = -1;
  for (let i = 0; i < nth; i += 1) at = text.indexOf(words, at + 1);
  return env.comments.create(env.id, { anchor: `#wb-${id}`, label: words, location: { ids: [id], part, text: saying(makeAnchor(text, at, at + words.length), words) }, text: '看看' });
}
/** 账上这条现在指着什么：{ words（认不出为 null）, said, lost, start }。 */
async function points(env, thread) {
  const stored = (await env.comments.list(env.id)).threads.find((one) => one.id === thread.id).location;
  const text = partText(await element(env, stored.ids[0]), stored.part);
  const found = text === null ? null : locate(text, stored.text);
  const words = found && text.slice(found.start, found.end);
  return { words, said: found ? saidBefore(stored.text, words) : stored.text.said, lost: stored.text.lost === true, start: found?.start ?? null, stored: stored.text };
}

test('两行对调跟对那一行；改写照跟并记着原话', async (t) => {
  const env = await board(t);
  const one = await about(env, 'wn', 'text', '同意', 2);
  await patch(env, 'wn', { text: '二：**同意**\n一：同意' });
  assert.equal((await points(env, one)).start, 2);
  await patch(env, 'wn', { text: '二：**不同意见**\n一：同意' });
  const now = await points(env, one);
  assert.equal(now.lost, false);
  assert.equal(now.stored.said, '同意');
});

test('删行记不记：整行没了记改掉了；表格的行删了不记，撤销回来还指着', async (t) => {
  const env = await board(t);
  const words = await about(env, 'wn', 'text', '二：同意');
  const cell = await about(env, 'wt', 'rows/r2/c2', '120');
  await patch(env, 'wn', { text: '一：同意' });
  assert.deepEqual([(await points(env, words)).lost, (await points(env, words)).said], [true, '二：同意']);
  await patch(env, 'wn', { text: NOTE.text });
  assert.deepEqual([(await points(env, words)).lost, (await points(env, words)).words], [false, '二：同意']);
  await patch(env, 'wt', { rows: { r2: null } });
  assert.deepEqual([(await points(env, cell)).words, (await points(env, cell)).lost], [null, false]);
  await patch(env, 'wt', { rows: { r2: TABLE.rows.r2 } });
  assert.equal((await points(env, cell)).words, '120');
});

test('助手带条目写入、外部改文件、已经关掉的批注都跟', async (t) => {
  const env = await board(t);
  const one = await about(env, 'wn', 'text', '一：同意');
  await env.comments.send(env.id, one.id, { session: 's1', to: 's1' });
  await writeText(env, '一：暂缓\n二：**同意**', { elem: 'wn', item: `${one.id}#1` });
  assert.deepEqual([(await points(env, one)).words, (await points(env, one)).said], ['一：暂缓', '一：同意']);
  await env.comments.setResolved(env.id, one.id, true);
  await env.buffer.flush(env.id);
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'wn').text = '开头\n一：暂缓\n二：**同意**';
  });
  assert.deepEqual([(await points(env, one)).words, (await points(env, one)).start], ['一：暂缓', 3]);
});

test('关掉再开：关着的时候文件里改了，打开时跟上', async (t) => {
  const { workspace, state, file } = await setup();
  const lib = await loadLib();
  const threads = { s1: workspaceOf(workspace) };
  const first = await startEnv({ lib, workspace, state, threads });
  const env = await board(t, { ...first, file });
  const cell = await about(env, 'wt', 'rows/r2/c2', '120');
  await env.buffer.flush(env.id);
  await env.buffer.close();
  const value = JSON.parse(await readFile(env.file, 'utf8'));
  value.items.find((item) => item.id === 'wt').rows.r2.c2 = '130 万';
  await writeFile(env.file, JSON.stringify(value, null, 2));
  const again = await startEnv({ lib, workspace, state, threads });
  t.after(() => again.buffer.close().catch(() => {}));
  const now = await points(again, cell);
  assert.deepEqual([now.words, now.said], ['130', '120']);
});
