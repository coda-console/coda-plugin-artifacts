// 整页打开的网页，模块这一半（plugin/lib/pages.mjs）：地址只给那一份，给出去的多了编号、引导脚本和框里的手；旁边的文件够得到，别的都够不到；卡没卡住过按这个文件的这一份记。
import assert from 'node:assert/strict';
import { readdir, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { stampPage } from '../plugin/lib/html/stamp.mjs';
import { HAND_SCRIPT, pageKey, wholeKey, withBoot } from '../plugin/lib/oa/board-core.mjs';
import { BAND_SCRIPT } from '../plugin/lib/oa/page-band.mjs';
import { FEW_SCRIPT } from '../plugin/lib/oa/page-few.mjs';
import { recent } from '../plugin/lib/pages.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { request, setup, sleep, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const RUN = 'pageaaaa';
const OTHER = 'pagebbbb';
const CHANGED = { go: false, changed: true };
const HELD = { go: false };
const page = (text) => `<!doctype html>\n<html><head><title>页</title><link rel="stylesheet" href="css/a.css"></head><body><h1>${text}</h1><script>1</script></body></html>\n`;

async function site(t, files = { 'p.html': page('一') }) {
  const env = await setup();
  await mkdir(join(env.workspace, 'site', 'css'), { recursive: true });
  for (const [name, text] of Object.entries({ 'css/a.css': 'h1{color:red}', ...files })) await writeFile(join(env.workspace, 'site', name), text);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  const open = async (name) => (await (await request(handler, 'POST', '/open', { session: 's1', path: `site/${name}`, format: 'html' })).json()).id;
  const ask = async (path, body) => (await request(handler, 'POST', path, body)).json();
  let turn = 0;
  const start = (body) => ask('/frames/start', { run: RUN, turn: ++turn, ...body });
  const put = async (file, text) => (await buffer.write(file, [{ op: 'set', path: 'text/body', data: { text } }], { actor: 'person', session: 's1' })).version;
  const get = async (path, method = 'GET') => {
    const response = await request(handler, method, path, method === 'POST' ? {} : undefined);
    return { status: response.status, head: Object.fromEntries(response.headers), text: await response.text() };
  };
  return { ...env, buffer, handler, open, ask, start, put, get, site: join(env.workspace, 'site') };
}

test('起跑：给出去的是文件里的那一份，加上编号、引导脚本和框里的手；文件一个字不动', async (t) => {
  const { buffer, open, start, get } = await site(t);
  const file = await open('p.html');
  const text = page('一');
  const answer = await start({ file, key: wholeKey(file, text) });
  assert.deepEqual(answer, { go: true, path: `files/${file}/page/${wholeKey(file, text)}/index.html` });
  assert.match(wholeKey(file, text), /^[0-9a-z]{22}$/);
  const got = await get(`/${answer.path}`);
  assert.deepEqual([got.status, got.head], [200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }]);
  assert.equal(got.text, withBoot(stampPage(text), { hand: HAND_SCRIPT }));
  assert.ok(Buffer.byteLength(FEW_SCRIPT) <= 4096 && !FEW_SCRIPT.includes('</script'), '用到才送的小段');
  assert.ok(Buffer.byteLength(BAND_SCRIPT) <= 5120 && !BAND_SCRIPT.includes('</script'), '开始指才送的那一段');
  assert.ok(HAND_SCRIPT.length > 10_000 && Buffer.byteLength(HAND_SCRIPT) <= 35 * 1024 && !got.text.includes('html,body{margin:0;padding:0}'), '带着手（每份网页都带，不超过 35 KB），不去边距'); // 原来 32 KB：带人过去改成自己一层层滚、写着时拦住网页拿键盘，都得在网页的脚本之前就在，送不进用到才给的小段。再到 35 KB：停下来时说站在哪、重来时摆回去，用的都是手里现成的量法
  assert.equal((await buffer.document(file, 'text/body')).text, text);
});

test('加好编号的整页按指纹留着最近几份：同一份只做一次，超了字节数扔最久没用的', () => {
  let made = 0;
  const cache = recent(10);
  const take = (key, text = key.repeat(4)) => cache(key, () => ((made += 1), text)).toString();
  assert.deepEqual([take('a'), take('a'), take('b'), made], ['aaaa', 'aaaa', 'bbbb', 2]);
  take('a'); // a 刚用过，下面挤掉的是 b
  assert.deepEqual([take('c'), take('a'), made], ['cccc', 'aaaa', 3]);
  assert.deepEqual([take('b'), made], ['bbbb', 4]);
  // 一份就超了顶的也留着，别的让位。
  assert.deepEqual([take('d', 'd'.repeat(20)).length, take('d').length, made], [20, 20, 5]);
  take('a');
  assert.equal(made, 6);
});

test('换行是 CRLF、开头有 BOM 的：指纹照快照里的原文算，对得上', async (t) => {
  const { open, start, get, handler } = await site(t, { 'p.html': `\ufeff${page('一').replaceAll('\n', '\r\n')}` });
  const file = await open('p.html');
  const snapshot = await (await request(handler, 'GET', `/files/${file}/snapshot`)).json();
  const { text } = snapshot.documents.find(({ path }) => path === 'text/body').data;
  assert.ok(text.includes('\r\n') && !text.startsWith('\ufeff'));
  const { go, path } = await start({ file, key: wholeKey(file, text) });
  assert.equal(go, true);
  assert.equal((await get(`/${path}`)).text, withBoot(stampPage(text), { hand: HAND_SCRIPT }));
  assert.deepEqual(await start({ file, key: wholeKey(file, text.replaceAll('\r\n', '\n')) }), CHANGED);
});

test('对不上就不给：改过了、别的文件的指纹、只按内容算的指纹；白板没有整页，网页里没有卡片', async (t) => {
  const { open, start, put, get, buffer } = await site(t, { 'p.html': page('一'), 'q.html': page('一') });
  const [file, twin] = [await open('p.html'), await open('q.html')];
  const { path } = await start({ file, key: wholeKey(file, page('一')) });
  for (const key of [wholeKey(twin, page('一')), pageKey(page('一')), wholeKey(file, page('二'))]) assert.deepEqual(await start({ file, key }), CHANGED);
  await put(file, page('二'));
  assert.equal((await get(`/${path}`)).status, 404, '给了地址以后又改了');
  assert.equal((await get(`/files/${file}/page/${wholeKey(file, page('二'))}/index.html`)).status, 200);
  assert.deepEqual(await start({ file, card: 'a', key: wholeKey(file, page('二')) }), CHANGED);
  const { id: board } = await buffer.open({ session: 's1', path: 'board.board.json' });
  assert.deepEqual(await start({ file: board, key: wholeKey(board, '') }), CHANGED);
  for (const rest of [`${pageKey('')}/index.html`, `${pageKey('')}/a.css`, '1/index.html', '1/board.css']) assert.equal((await get(`/files/${board}/page/${rest}`)).status, 404, rest);
});

test('旧版本：地址带版本号，给的是那一版的；旁边的文件是现在的', async (t) => {
  const { open, start, put, get, site: folder } = await site(t);
  const file = await open('p.html');
  const [two, three] = [await put(file, page('二')), await put(file, page('三'))];
  assert.ok(three > two);
  const { go, path } = await start({ file, version: two, key: wholeKey(file, page('二')) });
  assert.deepEqual([go, path], [true, `files/${file}/page/${two}/index.html`]);
  assert.ok((await get(`/${path}`)).text.includes('>二</h1>'));
  assert.deepEqual(await start({ file, version: two, key: wholeKey(file, page('三')) }), CHANGED);
  assert.equal((await get(`/files/${file}/page/99999/index.html`)).status, 404);
  await writeFile(join(folder, 'css', 'a.css'), 'h1{color:blue}');
  assert.equal((await get(`/files/${file}/page/${two}/css/a.css`)).text, 'h1{color:blue}');
});

test('旁边的文件：样式、模块脚本、图片、字体给，带类型和长度；网页改过以后，框还是原来的地址，照样给', async (t) => {
  const files = { 'a.mjs': 'export default 1', '图 一.png': '图', 'f.woff2': '字体', 'other.html': '<p>别的网页', 'data.json': '{}', '.hidden.css': '藏', 'index.html': '<p>旁边也叫这个' };
  const { open, start, put, get, site: folder, workspace } = await site(t, { 'p.html': page('一'), ...files });
  await writeFile(join(workspace, 'up.css'), '外面');
  await symlink(join(workspace, 'up.css'), join(folder, 'link.css'));
  const file = await open('p.html');
  const { path } = await start({ file, key: wholeKey(file, page('一')) });
  const at = `/${path.replace('index.html', '')}`;
  await put(file, page('二'));
  for (const [name, type, text] of [['css/a.css', 'text/css', 'h1{color:red}'], ['a.mjs', 'text/javascript', 'export default 1'], [encodeURIComponent('图 一.png'), 'image/png', '图'], ['f.woff2', 'font/woff2', '字体']]) {
    const got = await get(at + name);
    assert.deepEqual([got.status, got.head['content-type'], got.head['content-length'], got.text], [200, type, String(Buffer.byteLength(text)), text], name);
  }
  for (const name of ['other.html', 'data.json', '.hidden.css', 'link.css', '没有.css', 'css', 'css/', '', '%2e%2e/up.css', '..%2fup.css', 'css%2fa.css', 'css//a.css', '%E0%A4%A.css', 'index.html/a.css']) assert.equal((await get(at + name)).status, 404, name);
  for (const which of ['x', pageKey('').slice(1), `${pageKey('')}0`, '', '-1', '__proto__']) assert.equal((await get(`/files/${file}/page/${which}/css/a.css`)).status, 404, `指纹写成 ${which}`);
  for (const method of ['POST', 'PUT', 'DELETE']) for (const name of ['index.html', 'css/a.css']) assert.equal((await get(at + name, method)).status, 404, method);
});

test('网页的文件夹是条死路：随便怎么拼，要么是旁边的文件，要么 404，够不到别的接口', async (t) => {
  const { open, start, get } = await site(t);
  const file = await open('p.html');
  const folder = `/${(await start({ file, key: wholeKey(file, page('一')) })).path.replace('index.html', '')}`;
  const words = ['snapshot', 'events', 'comments', 'history', 'write', 'files', 'cards', 'page', 'frames', 'hold', 'start', file, 'css', 'a.css', 'p.html', '%2e%2e', '..%2f..%2fsnapshot', '%2e%2e%2fsnapshot', '%00', '', ' ', '__proto__'];
  const { int, pick } = random(11);
  for (let n = 0; n < 400; n += 1) {
    const rest = Array.from({ length: 1 + int(5) }, () => pick(words)).join('/');
    if (!new URL(folder + rest, 'http://service').pathname.startsWith(folder)) continue;
    const got = await get(folder + rest);
    assert.ok(got.status === 404 || got.text === 'h1{color:red}', `${rest} ${got.status}`);
  }
});

test('大文件要到一半不要了：文件关掉，不接着读', async (t) => {
  const big = Buffer.alloc(8 * 1024 * 1024, 'x');
  const { open, start, handler } = await site(t, { 'p.html': page('一'), 'big.png': big });
  const file = await open('p.html');
  const { path } = await start({ file, key: wholeKey(file, page('一')) });
  const opened = async () => (await readdir('/dev/fd')).length;
  await sleep(50);
  const before = await opened();
  for (const how of ['断开', '取消']) {
    const line = new AbortController();
    const response = await request(handler, 'GET', `/${path.replace('index.html', 'big.png')}`, undefined, { signal: line.signal });
    const reader = response.body.getReader();
    assert.ok((await reader.read()).value.length > 0);
    if (how === '断开') {
      line.abort(new Error('不要了'));
      await assert.rejects(async () => { for (;;) if ((await reader.read()).done) return; });
    } else await reader.cancel();
    await waitFor(async () => (await opened()) <= before, `${how}以后文件关掉`);
  }
});

test('卡没卡住过按这个文件的这一份记：在观察的时候卡死也认得；内容一变能跑，改回来又拦；别的文件里一样的内容照跑；「仍要运行」', async (t) => {
  const { open, start, ask, put, handler } = await site(t, { 'p.html': page('一'), 'q.html': page('一') });
  const [file, twin] = [await open('p.html'), await open('q.html')];
  const one = { file, key: wholeKey(file, page('一')) };
  assert.equal((await start(one)).go, true);
  await ask('/frames/watch', { run: RUN, turn: 2, watching: [one.key] });
  const line = new AbortController();
  const response = await request(handler, 'GET', `/frames/hold/${RUN}`, undefined, { signal: line.signal });
  await response.body.getReader().read();
  await sleep(2100); // 早就没声了，再断开
  line.abort();
  await sleep(50);
  assert.deepEqual(await start({ ...one, run: OTHER }), HELD);
  assert.equal((await start({ file: twin, key: wholeKey(twin, page('一')), run: OTHER })).go, true, '别的文件');
  const old = await put(file, page('二'));
  assert.equal((await start({ file, key: wholeKey(file, page('二')), run: OTHER })).go, true, '改过了');
  await put(file, page('一'));
  assert.deepEqual(await start({ ...one, run: OTHER }), HELD, '又改回来');
  assert.deepEqual(await start({ ...one, version: old + 1, run: OTHER }), HELD, '从旧版本看同一份');
  assert.equal((await start({ ...one, run: OTHER, force: true })).go, true);
});
