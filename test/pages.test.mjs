// 网页卡片放进隔离框之前（plugin/lib/pages.mjs）：起跑时核对内容，框来取的那条路只给那一份，它所在的文件夹里别的都够不到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { pageKey, withBoot } from '../plugin/lib/oa/board-core.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { request, setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const RUN = 'pageaaaa';
const CHANGED = { go: false, changed: true };
const page = (text) => `<!doctype html><title>卡片</title><p>${text}</p><script>1</script>`;

async function board(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  const { id: file } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const put = async (card, html, more = {}) => (await buffer.write(file, [{ op: 'set', path: `elements/${card}`, data: { type: 'html', x: 0, y: 0, w: 300, h: 200, html, ...more } }], { actor: 'person', session: 's1' })).version;
  let turn = 0;
  const start = async (body) => (await request(handler, 'POST', '/frames/start', { file, run: RUN, turn: ++turn, ...body })).json();
  const get = async (path, method = 'GET') => {
    const response = await request(handler, method, path, method === 'POST' ? {} : undefined);
    return { status: response.status, head: Object.fromEntries(response.headers), text: await response.text() };
  };
  return { buffer, handler, file, put, start, get };
}

test('起跑：和文件里的一样才给地址，地址里就是那一份，多了引导脚本，文件不动', async (t) => {
  const { buffer, file, put, start, get } = await board(t);
  const text = page('第一份');
  await put('a:1', text, { state: '{"n":1}' });
  const answer = await start({ card: 'a:1', key: pageKey(text) });
  assert.deepEqual(answer, { go: true, path: `files/${file}/cards/a%3A1/${pageKey(text)}/index.html` });
  const got = await get(`/${answer.path}`);
  assert.deepEqual([got.status, got.head], [200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }]);
  assert.equal(got.text, withBoot(text, { style: 'html,body{margin:0;padding:0}' }));
  assert.equal(got.text.includes('"n":1'), false, '存下的状态不在里面');
  assert.equal((await buffer.document(file, 'elements/a:1')).html, text);
});

test('对不上就等一等，不记也不算卡住：还没存上、刚好又改了、这一处没了、不是网页卡片', async (t) => {
  const { buffer, file, put, start, get } = await board(t);
  const [old, text] = [page('旧'), page('新')];
  assert.deepEqual(await start({ card: 'a', key: pageKey(text) }), CHANGED, '新放的卡片还没存上');
  await put('a', old);
  assert.deepEqual(await start({ card: 'a', key: pageKey(text) }), CHANGED, '改了还没存上');
  await put('a', text);
  const { path } = await start({ card: 'a', key: pageKey(text) });
  await put('a', page('又改了'));
  assert.equal((await get(`/${path}`)).status, 404, '给了地址以后又改了：不给内容');
  assert.deepEqual(await start({ card: 'a', key: pageKey(text) }), CHANGED);
  await buffer.write(file, [{ op: 'delete', path: 'elements/a' }], { actor: 'person', session: 's1' });
  assert.deepEqual(await start({ card: 'a', key: pageKey(page('又改了')) }), CHANGED);
  const note = await buffer.document(file, 'elements/e8');
  assert.ok(note && note.type !== 'html');
  assert.deepEqual(await start({ card: 'e8', key: pageKey(note.text ?? '') }), CHANGED);
});

test('只看这一张的网页：它自己存状态、板上别的改动，都不影响', async (t) => {
  const { put, start, get } = await board(t);
  const text = page('同一份');
  await put('a', text);
  const { path } = await start({ card: 'a', key: pageKey(text) });
  await put('a', text, { state: '{"n":2}', x: 900 });
  await put('b', page('旁边'));
  assert.equal((await get(`/${path}`)).status, 200);
  assert.equal((await start({ card: 'a', key: pageKey(text) })).go, true);
});

test('看旧版本：地址带版本号，给的是那一版的；没有那一版、版本写错的不给', async (t) => {
  const { put, start, get } = await board(t);
  const [one, two] = [page('第一版'), page('第二版')];
  const version = await put('a', one);
  await put('a', two);
  const { go, path } = await start({ card: 'a', version, key: pageKey(one) });
  assert.deepEqual([go, path.endsWith(`/cards/a/${version}/index.html`)], [true, true]);
  assert.ok((await get(`/${path}`)).text.includes('第一版'));
  assert.deepEqual(await start({ card: 'a', version, key: pageKey(two) }), CHANGED);
  assert.equal((await get(`/${path.replace(`/${version}/`, '/99999/')}`)).status, 404);
  assert.equal((await start({ card: 'a', version: 99_999, key: pageKey(one) })).error.code, 'not_found');
  for (const bad of ['1', 0, -1, 1.5, null]) assert.equal((await start({ card: 'a', version: bad, key: pageKey(one) })).error.code, 'invalid', JSON.stringify(bad));
});

test('框来取：编号、元素、指纹哪一样不对都是 404，不带内容', async (t) => {
  const { file, put, get, start } = await board(t);
  const text = page('在');
  await put('a', text);
  const at = (id, card, which, name = 'index.html') => `/files/${id}/cards/${card}/${which}/${name}`;
  assert.equal((await get(at(file, 'a', pageKey(text)))).status, 200);
  for (const bad of [at('0'.repeat(24), 'a', pageKey(text)), at('x', 'a', pageKey(text)), at(file, 'b', pageKey(text)), at(file, 'e8', pageKey(text)), at(file, '%E0%A4%A', pageKey(text)), at(file, 'a', pageKey('别的')), at(file, 'a', '0'), at(file, 'a', 'v1'), at(file, 'a', pageKey(text), 'index.htm'), at(file, '__proto__', pageKey(text)), at(file, '..%2Fboard%2Fmeta', pageKey(text))]) {
    const got = await get(bad);
    assert.deepEqual([got.status, got.text.includes('<')], [404, false], bad);
  }
  assert.equal((await start({ card: undefined, key: pageKey(text) })).changed, true);
});

// 客户端把网页所在的文件夹和它下面的一切都放给框里问：<文件夹>/<路径>，路径里空的、`.`、`..`、解码后带斜线的一段它不给，扩展名只放样式、脚本、图片、字体。
// 这里不靠它那几条：除了要解开 `..` 的（到不了模块这里），往下、往旁边怎么拼都只有 404。
test('网页的文件夹是条死路：往下、往旁边拼什么都够不到别的接口', async (t) => {
  const { file, put, start, get } = await board(t);
  const text = page('在');
  const version = await put('a', text);
  await put('b', page('旁边的'));
  const folders = [(await start({ card: 'a', key: pageKey(text) })).path, (await start({ card: 'a', key: pageKey(text), version })).path].map((path) => `/${path.replace('index.html', '')}`);
  const words = ['index.html', 'snapshot', 'events', 'comments', 'history', 'items', 'queue', 'proposals', 'write', 'commit', 'files', 'cards', 'open', 'hold', 'start', file, 'a', 'b', pageKey(page('旁边的')), String(version), 'a.css', 'a.js', 'x.png', '%2e%2e', '..%2f..%2fsnapshot', '..%5Csnapshot', '%2e%2e%2f%2e%2e%2fsnapshot', '%00', '', ' ', '__proto__'];
  const tried = new Set(words.flatMap((one) => [one, `${one}/`, `${one}?x=1`]));
  const { int, pick } = random(7);
  for (let n = 0; n < 400; n += 1) tried.add(Array.from({ length: 1 + int(5) }, () => pick(words)).join('/'));
  let count = 0;
  for (const folder of folders) {
    for (const path of tried) {
      const { pathname } = new URL(folder + path, 'http://service');
      if (!pathname.startsWith(folder) || pathname === `${folder}index.html`) continue; // 解开 `..` 出了文件夹的，客户端不给；网页自己是给的
      const got = await get(folder + path);
      assert.equal(got.status, 404, folder + path);
      count += 1;
    }
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await get(`${folder}index.html`, method)).status, 404, method);
  }
  assert.ok(count > 400, `只试了 ${count} 个`);
});

test('不带文件的只记账：不核对内容、不给地址，写进盘了才答；上次没划掉的照样先不给', async (t) => {
  const { handler, start } = await board(t);
  const only = { file: undefined };
  assert.deepEqual(await start({ ...only, key: 'figure01' }), { go: true });
  const other = await (await request(handler, 'POST', '/frames/start', { run: 'pagebbbb', turn: 1, key: 'figure01' })).json();
  assert.deepEqual([other.go, other.wait, 'path' in other], [false, 1000, false], '别的页正在画同一份：等');
  assert.deepEqual(await (await request(handler, 'POST', '/frames/start', { run: 'pagebbbb', turn: 2, key: 'figure01', force: true })).json(), { go: true }, '人点了就画');
  const few = await (await request(handler, 'POST', '/frames/start', { run: 'pagecccc', turn: 1, key: 'figures1', each: ['figure01', 'figure02'] })).json();
  assert.deepEqual([few.go, few.wait], [false, 1000], '几张一起画的，里面有一张别的页正在画');
  assert.equal((await request(handler, 'POST', '/frames/start', { run: 'pagecccc', turn: 2, key: 'figures1', each: ['x'] })).status, 400);
  assert.equal((await request(handler, 'POST', '/frames/start', { run: 'x', turn: 1, key: 'figure01' })).status, 400);
});
