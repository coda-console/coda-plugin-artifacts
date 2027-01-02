// 写成以后每处现在在哪：白板、图片的 write 回执和文字那两种（markdown-tools、html-tools 的测试）说同一套——
// `anchor`（这次处理的那一条）、`touchedAnchors`（这一版碰到了的别的几条）、`anchorFailures`（写成了，只是这几条没算出来）。
import assert from 'node:assert/strict';
import { chmod, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { askedOf, nowOf, placesOf } from '../plugin/lib/where.mjs';
import { forgetBlobs } from '../plugin/lib/blobs.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { forgetHistory } from '../plugin/lib/history.mjs';
import { workspaceOf } from './support/mock-coda.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { handOut } from './support/items.mjs';
import { random } from './support/random.mjs';

const SAID = ['anchor', 'touchedAnchors', 'anchorFailures'];
const said = (result) => SAID.filter((key) => key in result);
const comment = (env, location, text = '看一下') => env.comments.create(env.id, { anchor: '', label: '这一处', location, text });
/** 读批注时说的那几处；当初的地址（firstAt）只有读才给。 */
const readPlaces = async (env, thread, call) => (await call('threads', { thread: thread.id })).thread.places.map(({ firstAt: _firstAt, ...place }) => place);

async function board(t) {
  const env = await baselineEnv(t);
  const read = await env.call('read', { file: FILE });
  const hashes = new Map(read.elements.map(({ id, hash }) => [id, hash]));
  /** 改几个元素（text 为 null 是删掉），照手上最新的 hash。 */
  const write = async (changes, more = {}) => {
    const writes = Object.entries(changes).map(([id, text]) => (text === null
      ? { op: 'delete', path: `elements/${id}`, ifMatch: hashes.get(id) }
      : { op: 'update', path: `elements/${id}`, patch: { text }, ifMatch: hashes.get(id) }));
    const done = await env.call('write', { file: FILE, writes, ...more });
    for (const [path, hash] of Object.entries(done.hashes ?? {})) hashes.set(path.slice('elements/'.length), hash);
    return done;
  };
  const call = (operation, input) => env.call(operation, { file: FILE, ...input });
  return { env, write, call, hashes };
}

test('白板：带 item 写成，回执说这一条的每一处现在在哪，和读批注说的一样；碰到别的开着的批注一并说，删掉的说没了', async (t) => {
  const { env, write, call } = await board(t);
  const own = await handOut(env, 'e3', 's1');
  const [other, closed] = [await comment(env, { ids: ['e4'] }), await comment(env, { ids: ['e4'] })];
  await call('resolve', { thread: closed.id });
  await comment(env, {}); // 说着整块白板的一直在，不另说
  const done = await write({ e3: '按批注改好了' }, { item: `${own.id}#1` });
  assert.equal(done.written, true);
  assert.deepEqual(said(done), ['anchor']);
  assert.deepEqual(done.anchor, { places: await readPlaces(env, own, call) });
  assert.match(done.anchor.places[0].at, new RegExp(`@${done.version}#elements/e3$`));
  await call('reply', { thread: `${own.id}#1`, text: '好了', result: 'done' }); // 处理完了：之后的写入不再算到它名下
  const hit = await write({ e4: '顺手改了' });
  assert.deepEqual(said(hit), ['touchedAnchors']);
  assert.deepEqual(hit.touchedAnchors, [{ thread: other.id, places: await readPlaces(env, other, call) }]);
  const gone = await write({ e4: null });
  assert.deepEqual(gone.touchedAnchors.map(({ thread, places }) => [thread, places.map(({ gone: lost }) => lost)]), [[other.id, [true]]]);
  // 早就没了的：以后的写入没再碰到它，不再说。
  assert.deepEqual(said(await write({ e5: '别处' })), []);
});

test('白板：一起选中的几样各算一处，碰到第几处就说第几处', async (t) => {
  const { env, write } = await board(t);
  const both = await comment(env, { ids: ['e3', 'e4'] });
  const done = await write({ e4: '改第二样' });
  assert.deepEqual(done.touchedAnchors.map(({ thread, places, touched }) => [thread, places.length, touched]), [[both.id, 2, [2]]]);
});

test('白板：没改出新版本、没写成、重交同一个编号，都不另说', async (t) => {
  const { env, write, hashes } = await board(t);
  const own = await handOut(env, 'e3', 's1');
  await comment(env, { ids: ['e4'] });
  const writes = ['e3', 'e4'].map((id) => ({ op: 'update', path: `elements/${id}`, patch: { text: '改一次' }, ifMatch: hashes.get(id) }));
  const input = { file: FILE, item: `${own.id}#1`, writes, operation: 'op-again-0001' };
  const first = await env.call('write', input);
  assert.deepEqual(said(first), ['anchor', 'touchedAnchors']);
  for (const [path, hash] of Object.entries(first.hashes)) hashes.set(path.slice('elements/'.length), hash);
  const again = await env.call('write', input);
  assert.deepEqual([again.written, again.version, said(again)], [true, first.version, []]);
  await env.call('reply', { file: FILE, thread: `${own.id}#1`, text: '好了', result: 'done' });
  const same = await write({ e4: '改一次' }); // 和现在一样：不出新版本，上一版碰到的不算在这一次头上
  assert.deepEqual([same.written, same.version, said(same)], [true, first.version, []]);
  hashes.set('e3', '0'.repeat(64));
  const refused = await write({ e3: '对不上' }, { item: `${own.id}#1` });
  assert.deepEqual([refused.written, said(refused)], [false, []]);
});

test('白板：写成了、位置没算出来，不让写成的看着像没写，列在 anchorFailures 里', async (t) => {
  const { env, write } = await board(t);
  const warned = t.mock.method(console, 'warn', () => {});
  const own = await handOut(env, 'e3', 's1');
  const { agentWrite } = env.comments;
  let broken = false;
  env.comments.agentWrite = async (...args) => {
    const done = await agentWrite.apply(env.comments, args);
    broken = true;
    return done;
  };
  const { snapshot } = env.buffer;
  env.buffer.snapshot = async (...args) => {
    if (broken) throw new Error('磁盘读不出来');
    return snapshot.apply(env.buffer, args);
  };
  const done = await write({ e3: '照样写成' }, { item: `${own.id}#1` });
  broken = false;
  assert.deepEqual([done.written, said(done), done.anchorFailures], [true, ['anchorFailures'], [{ thread: own.id, message: '磁盘读不出来' }]]);
  assert.ok(warned.mock.calls.some(({ arguments: [line] }) => line.includes(own.id)));
});

test('认不了写明版本的地址时，说的是这种文件里没有地址时各写什么', async () => {
  for (const [format, name, what] of [[boardFormat, '图.board.json', '元素编号'], [markdownFormat, '计划.md', '原文片段']]) {
    const now = { file: name, v: null, documents: new Map(), history: async () => null };
    await assert.rejects(askedOf(format, [`${name}@2#`], now, { names: [name] }), { code: 'log_failed', message: `版本记录读不了，写明第几版的地址现在认不了。写${what}` });
  }
});

const PNG = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Uint8Array.from({ length: 60 * 40 * 4 }, (_, i) => (i * 37) % 251) }, random(1));
const tone = (light, more = {}) => ({ op: 'set', path: 'layers/tone', data: { kind: 'adjust', name: '调亮', adjust: { type: 'tone', light, contrast: 0, warm: 0, saturation: 0 } }, ...more });

test('图片：同一套话——这一条的每处现在在哪、别的被碰到的；层删掉了说没了', async (t) => {
  const env = await imageEnv(t, { 'a.png': PNG });
  await env.open();
  await env.call('read');
  await env.call('write', { writes: [tone(10)] });
  const src = (await env.documents()).get('canvas').src.slice(0, 16);
  const [own, other] = [await comment(env, { layer: 'tone', src }, '再亮一点'), await comment(env, { layer: 'tone', src }, '同一层')];
  await env.comments.send(env.id, own.id, { session: 's1' });
  const layer = async () => (await env.call('read')).layers.find((one) => one.id === 'tone');
  const done = await env.call('write', { item: `${own.id}#1`, writes: [tone(20, { ifMatch: (await layer()).hash })] });
  assert.equal(done.written, true);
  assert.deepEqual(done.anchor, { places: await readPlaces(env, own, env.call) });
  assert.deepEqual(done.touchedAnchors, [{ thread: other.id, places: await readPlaces(env, other, env.call) }]);
  await env.call('reply', { thread: `${own.id}#1`, text: '亮了', result: 'done' });
  const gone = await env.call('write', { writes: [{ op: 'delete', path: 'layers/tone', ifMatch: (await layer()).hash }] });
  assert.deepEqual(gone.touchedAnchors.map(({ places }) => places.map(({ gone: lost }) => lost)), [[true], [true]]);
});

// ---- 一次调用里只有一个「现在」：内容、它是第几版、版本记录说的是同一刻 ----

async function document(t, text) {
  const env = await baselineEnv(t, { open: false });
  await writeFile(join(env.workspace, 'notes.md'), text);
  const { id } = await env.buffer.open({ session: 's1', path: 'notes.md' });
  const now = async () => nowOf({ state: env.state, id, file: 'notes.md', snapshot: await env.buffer.snapshot(id) });
  const put = (words) => env.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: words } }], { actor: 'person', session: 's1' });
  const asked = async (at, current) => (await askedOf(markdownFormat, [at], current, { names: ['notes.md'], placed: (thread) => env.comments.placed(id, thread) }))[0].line;
  const about = (short) => env.comments.create(id, { anchor: '', label: short, location: markdownFormat.readPlace([{ short }], new Map([['text/body', { text: '目标 A\n末尾\n' }]])).location, text: '看这儿' });
  return { env, id, now, put, asked, about };
}

test('快照以后又写了一笔才读版本记录：走到快照那一版，照快照那份内容说', async (t) => {
  const { now, put, asked } = await document(t, '目标 A\n末尾\n');
  const before = await now();
  await put('无关 B\n目标 A\n末尾\n');
  const line = await asked('目标 A', before);
  assert.equal(line.at, `notes.md@${before.v}#text/body[0:4]「目标 A」`);
  assert.match(markdownFormat.readPlace([{ short: '目标 A' }], before.documents).label, /目标 A/);
  // 地址写的是比手上新的一版：手上没有的就是没有，不去记录里找了再倒着走回来。
  await assert.rejects(asked(`notes.md@${before.v + 1}#text/body[5:9]「目标 A」`, before), { code: 'not_found', message: `没有第 ${before.v + 1} 版，现在是第 ${before.v} 版` });
});

test('账比快照新：从账的那一版倒着走回来', async (t) => {
  const { env, id, now, put, asked, about } = await document(t, '目标 A\n末尾\n');
  const { id: thread } = await about('目标 A');
  const before = await now();
  await put('无关 B\n目标 A\n末尾\n');
  assert.equal((await env.comments.placed(id, thread)).followed, before.v + 1);
  assert.equal((await asked(`${thread}:1`, before)).at, `notes.md@${before.v}#text/body[0:4]「目标 A」`);
});

test('外面改了文件、版本记录写不进去：说不出是第几版，哪条路都不给带版本的地址', async (t) => {
  const { env, id, now, asked, about } = await document(t, '目标 A\n原版\n');
  const { id: thread } = await about('目标 A');
  const log = join(env.state, 'files', id, 'ops.jsonl');
  await chmod(log, 0o444);
  t.after(() => chmod(log, 0o644));
  await writeFile(join(env.workspace, 'notes.md'), '无关 B\n目标 A\n');
  const snapshot = await env.buffer.snapshot(id, { checkDisk: true });
  assert.equal(snapshot.problem?.code, 'log_failed');
  const current = await now();
  assert.equal(current.v, null, '手上的内容没记进版本记录');
  assert.doesNotMatch(JSON.stringify(await asked('目标 A', current)), /@\d/);
  assert.doesNotMatch(JSON.stringify(await asked(`${thread}:1`, current)), /@\d/);
  // 这时候新留的一条：当初第几版说不出，照内容跟的连当初的地址也不写（不带版本号的那一行照抄会照另一份内容读）。
  const late = await env.comments.create(id, { anchor: '', label: '目标 A', location: markdownFormat.readPlace([{ short: '目标 A' }], current.documents).location, text: '后来说的' });
  const [said] = await placesOf(markdownFormat, await env.comments.placed(id, late.id), current, { firsts: true });
  assert.deepEqual([said.firstAt, said.at], [undefined, `${late.id}:1`]);
  await assert.rejects(asked('notes.md@1#text/body[0:4]「目标 A」', current), { code: 'log_failed', message: /^版本记录读不了，写明第几版的地址现在认不了/ });
  // 画面照快照报它看着第 1 版、选着这几个字：那个号说的不是它手上这份，不照着写地址。
  const view = { view: 'v1', n: 1, session: 's1', visible: true, idle: 0, version: snapshot.version, selected: { text: saying(makeAnchor('无关 B\n目标 A\n', 5, 9), '目标 A') } };
  assert.equal((await env.svc('POST', `/files/${id}/focus`, view)).status, 200);
  const [open] = (await env.call('focus', { file: 'notes.md' })).open;
  assert.doesNotMatch(JSON.stringify(open), /@\d|"version"/);
  assert.match(JSON.stringify(open.selected), /目标 A/);
});

test('磁盘满时写回也失败，提示换成了写不进文件：没记上的还是没记上', async (t) => {
  const { env, id, now, put } = await document(t, '一\n二\n三\n');
  await put('一改\n二\n三\n'); // 还没写回
  const log = join(env.state, 'files', id, 'ops.jsonl');
  await chmod(log, 0o444);
  await writeFile(join(env.workspace, 'notes.md'), '一\n二\n三改\n');
  await env.buffer.snapshot(id, { checkDisk: true });
  await chmod(env.workspace, 0o555);
  t.after(async () => { await chmod(env.workspace, 0o755); await chmod(log, 0o644); });
  await env.buffer.flush(id).catch(() => {});
  assert.equal((await env.buffer.snapshot(id)).problem?.code, 'write_failed');
  assert.equal((await now()).v, null);
});

// ---- 读一条批注：同一份文件里别的开着的批注说着哪里（改的时候绕开） ----

/** 打开一份文档或网页：`about` 在这几个字上留一条批注，`put` 由人改几个字，`list`、`read` 是助手列批注、读一条。 */
async function opened(t, name, text) {
  const env = await baselineEnv(t, { open: false });
  await writeFile(join(env.workspace, name), text);
  const { id } = await env.buffer.open({ session: 's1', path: name });
  const words = async () => (await env.buffer.snapshot(id)).documents[0].data.text;
  const put = async (from, to) => env.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: (await words()).replace(from, to) } }], { actor: 'person', session: 's1' });
  const call = (operation, input = {}) => env.call(operation, { file: name, ...input });
  const format = formatOf(name);
  const about = async (...short) => {
    const location = short.length > 0 ? format.readPlace(short.map((one) => ({ short: one })), new Map([['text/body', { text: await words() }]])) : { location: { whole: true } };
    return env.comments.create(id, { anchor: '', label: short[0] ?? '全文', ...location, text: '看这儿' });
  };
  return { env, id, put, call, about, read: (thread) => call('threads', { thread }), list: async () => (await call('threads')).threads };
}

test('读一条批注：别的开着的批注说着的几处一并给，照现在的；自己这条、关掉的、说着全文的、每一处都没了的不算', async (t) => {
  const { call, put, about, read, list } = await opened(t, 'notes.md', '# 计划\n\n周三开会。\n\n周四交稿。\n\n周五复盘。\n\n周六休息。\n\n周日。\n');
  const own = await about('周三开会');
  const other = await about('周四交稿', '周五复盘');
  const closed = await about('周六休息');
  await about(); // 说着全文的
  await about('周日');
  await call('resolve', { thread: closed.id });
  assert.equal((await read(own.id)).others.length, 2);
  await put('# 计划', '# 这周的计划');
  await put('周四交稿', '周四下午交稿');
  await put('\n周日。\n', '');
  const answer = await read(`${own.id}#1`);
  assert.deepEqual(Object.keys(answer).slice(0, 3), ['file', 'thread', 'others']);
  const listed = (await list()).find((one) => one.id === other.id);
  assert.deepEqual(answer.others, [{ thread: other.id, places: listed.places }]);
  assert.match(answer.others[0].places[0].at, /^notes\.md@4#text\/body\[\d+:\d+\]「周四下午交稿」$/);
  assert.match(answer.others[0].places[1].at, /「周五复盘」$/);
});

test('读一条批注：一条里几处有的没了照样给；超过 12 处的只列 12 处，次序和列批注一样', async (t) => {
  const { env, id, call, put, about, read, list } = await opened(t, 'notes.md', Array.from({ length: 16 }, (_, n) => `第${n}段甲。\n\n`).join(''));
  const own = await about('第0段甲');
  const half = await about('第1段甲', '第2段甲');
  const many = await about('第3段甲');
  const { placed } = env.comments;
  env.comments.placed = async (file, thread) => {
    const found = await placed(file, thread);
    if (thread === undefined && found.has(many.id)) {
      const one = found.get(many.id);
      found.set(many.id, { ...one, places: Array.from({ length: 13 }, () => one.location) });
    }
    return found;
  };
  await put('第1段甲。\n\n', '');
  const { others } = await read(own.id);
  assert.deepEqual(others.map(({ thread }) => thread), (await list()).map((one) => one.id).filter((one) => one !== own.id));
  assert.deepEqual(others[0].places.map(({ gone }) => gone === true), [true, false]);
  assert.equal(others[0].thread, half.id);
  assert.deepEqual([others[1].places.length, others[1].more], [12, 2]);
});

test('读一条批注：没有别的就没有 others 这个键', async (t) => {
  const { call, about, read } = await opened(t, 'notes.md', '周三开会。\n\n周四交稿。\n');
  const own = await about('周三开会');
  const closed = await about('周四交稿');
  await about();
  await call('resolve', { thread: closed.id });
  assert.equal('others' in await read(own.id), false);
});

test('读一条批注：别的批注有一条位置算不出来，读照样成功，这次不带 others', async (t) => {
  const { env, about, read } = await opened(t, 'notes.md', '周三开会。\n\n周四交稿。\n\n周五复盘。\n');
  const warned = t.mock.method(console, 'warn', () => {});
  const own = await about('周三开会');
  const bad = await about('周四交稿');
  await about('周五复盘');
  const { placed } = env.comments;
  env.comments.placed = async (file, thread) => {
    const found = await placed(file, thread);
    if (thread === undefined) found.set(bad.id, { id: bad.id, get location() { throw new Error('这一条算不出来'); } });
    return found;
  };
  const answer = await read(own.id);
  assert.equal(answer.thread.id, own.id);
  assert.equal('others' in answer, false);
  assert.ok(warned.mock.calls.some(({ arguments: [line] }) => line.includes('这一条算不出来')));
});

test('读一条批注：网页也一样答别的批注现在在哪', async (t) => {
  const { put, about, read, list } = await opened(t, 'index.html', '<!doctype html>\n<h1>定价</h1>\n<p>一个人用。</p>\n<p>十个人以内。</p>\n');
  const own = await about('一个人用');
  const other = await about('十个人以内');
  await put('<h1>', '<p>新的一段</p>\n<h1>');
  await put('十个人以内', '二十个人以内');
  const { others } = await read(own.id);
  assert.deepEqual(others, [{ thread: other.id, places: (await list()).find((one) => one.id === other.id).places }]);
  assert.match(others[0].places[0].note, /第 5 行/);
});

test('记录在、正文盘上没了的那一版也算缺：账上读的和拿旧地址来的都说不知道，不说没了', async (t) => {
  const line = '这一处原本要被删除\n';
  const before = `${line}${line}${'字'.repeat(11000)}`, middle = `前缀\n${before}`, after = `前缀\n${line}${line}${'甲'.repeat(11000)}`;
  const { env, id, now, put } = await document(t, before);
  const { location } = markdownFormat.readPlace([{ path: ['text', 'body'], blocks: ['0:9'] }], new Map([['text/body', { text: before }]]));
  const { id: thread } = await env.comments.create(id, { anchor: '', label: '第一句', location, text: '看这儿' });
  const book = join(env.state, 'files', id, 'comments.json');
  const saved = await readFile(book);
  await put(middle);
  await put(after);
  await env.comments.list(id);
  await env.buffer.close();
  const blobs = join(env.state, 'files', id, 'blobs');
  const broken = (await readdir(blobs)).find((name) => name.startsWith(sha256(middle)));
  await rm(join(blobs, broken));
  await writeFile(book, saved); // 账停在第 1 版：重新打开时要照版本记录补
  forgetHistory(env.state, id);
  forgetBlobs();
  const again = await baselineEnv(t, { open: false, state: env.state, workspace: env.workspace, threads: { s1: workspaceOf(env.workspace) } });
  await again.buffer.open({ session: 's1', path: 'notes.md' });
  const current = nowOf({ state: env.state, id, file: 'notes.md', snapshot: await again.buffer.snapshot(id) });
  const [said] = await placesOf(markdownFormat, await again.comments.placed(id, thread), current, { firsts: true });
  assert.deepEqual([said.at, said.gone], [undefined, undefined]);
  assert.match(said.note, /第 2 版的记录已经不在了，或者读不出来，不知道它现在在哪/);
  await assert.rejects(askedOf(markdownFormat, [said.firstAt], current, { names: ['notes.md'] }), { code: 'not_found', message: /不知道它现在在哪/ });
});
