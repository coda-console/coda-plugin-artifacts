// Markdown 的几处缺口：改已有内容要先读全、批注列表带原话、锚点提示认得文字、改动告知说清改了哪里、「上次打开」按格式分开记。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { locate, makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { failRename } from './support/faults.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { SAMPLE, request, setup } from './support/mock-coda.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.md';
const PATH = 'text/body';
const ORIGINAL = '# 方案\n\n## 现状\n整份覆盖会丢字。\n\n## 做法\n写之前核对版本。\n';
const QUOTE = '写之前核对版本。';

async function start(t, content = ORIGINAL) {
  const env = await setup();
  env.mock.threads.s2 = env.mock.threads.s1; // 另一个会话，同一个工作目录
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  const running = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
    t.after(() => buffer.close().catch(() => {}));
    const comments = createComments({ host: env.mock.host, state: env.state, buffer });
    await registerTools(env.mock.host, { buffer, comments });
    return { buffer, comments, handler: filesHandler(buffer, comments, env.state) };
  };
  const one = { ...env, file, ...(await running()) };
  one.id = (await one.buffer.open({ session: 's1', path: NAME })).id;
  /** 模块重启：内存全丢，状态目录照旧。 */
  one.restart = async () => {
    await one.buffer.close();
    Object.assign(one, await running());
  };
  const agent = (kind, operation, input, session = 's1') => env.mock.invoke(kind, operation, { file: NAME, ...input }, session);
  one.read = (input = {}, session) => agent(TEXT_KIND, 'read', input, session);
  one.write = (input, session) => agent(TEXT_KIND, 'write', input, session);
  one.artifact = (operation, input = {}, session) => agent(ARTIFACT_KIND, operation, input, session);
  one.svc = async (method, path, body) => (await request(one.handler, method, path, body)).json();
  one.text = async () => (await one.buffer.snapshot(one.id)).documents[0].data.text;
  /** 人（视图）把整份文字改成 `text`。 */
  one.person = async (change) => {
    const before = await one.text();
    const next = typeof change === 'function' ? change(before) : change;
    assert.notEqual(next, before);
    await one.buffer.write(one.id, [{ op: 'set', path: PATH, data: { text: next } }], { actor: 'person', session: 's1' });
  };
  /** 人在 `quote` 上写一条批注；`quote` 为 null 是对整份说的。 */
  one.comment = async (quote) => {
    const text = await one.text();
    const at = quote === null ? 0 : text.indexOf(quote);
    const location = quote === null ? { whole: true } : { text: makeAnchor(text, at, at + quote.length) };
    return (await one.comments.create(one.id, { anchor: '', label: '批注', location, text: '看看这里' })).id;
  };
  one.handOut = async (quote) => {
    const thread = await one.comment(quote);
    await one.comments.send(one.id, thread, { session: 's1' });
    return thread;
  };
  return one;
}

// ---- 改已有内容要先读全 ----

test('没读全就整份重写：不写，说清还差哪几行；分段读全了才写得成', async (t) => {
  const env = await start(t);
  const first = await env.read({ from: 1, to: 2 });
  await env.read({ from: 6 });
  const refused = await env.write({ content: '# 新的\n', hash: first.hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /还差第 3–5 行没读/);
  assert.match(refused.message, /edits 和 content 一样/);
  assert.equal(await env.text(), ORIGINAL);
  await env.read({ from: 3, to: 5 });
  assert.equal((await env.write({ content: '# 新的\n', hash: first.hash })).written, true);
  assert.equal(await env.text(), '# 新的\n');
});

test('一行都没读过的会话拿着对的 hash 也不能整份重写', async (t) => {
  const env = await start(t);
  const refused = await env.write({ content: '全换掉\n', hash: (await env.read({}, 's2')).hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /还差第 1–7 行没读/);
  assert.equal(await env.text(), ORIGINAL);
});

test('只读了一段：两种写法都不写；接着读到底就能改，自己改过之后不用重读，连着写得成', async (t) => {
  const env = await start(t);
  const part = await env.read({ from: 6, to: 7 });
  const edits = [{ old: QUOTE, new: '写之前按整份核对。' }];
  const early = await env.write({ edits });
  assert.deepEqual([early.written, early.stale, early.basis], [false, true, null]);
  assert.equal((await env.write({ content: '全换掉\n', hash: part.hash })).written, false);
  assert.equal(await env.text(), ORIGINAL);
  await env.read({ from: 1, to: 5 });
  assert.equal((await env.write({ edits })).written, true);
  const next = await env.write({ edits: [{ old: '按整份核对', new: '按整份依据核对' }] });
  assert.equal(next.written, true);
  assert.equal((await env.write({ content: '全换掉\n', hash: next.hash })).written, true);
});

test('读全过的会话：别人改过照旧回 stale，读全了再写；模块重启后读过的仍然算数', async (t) => {
  const env = await start(t);
  const read = await env.read();
  await env.restart();
  await env.person((text) => text.replace('丢字', '丢内容'));
  assert.equal((await env.write({ content: '全换掉\n', hash: read.hash })).stale, true);
  const again = await env.read();
  assert.equal((await env.write({ content: '全换掉\n', hash: again.hash })).written, true);
});

test('助手自己恢复到旧版本之后没看过那一版：整份重写要重新读全', async (t) => {
  const env = await start(t);
  await env.person('人换成的第二版\n');
  const read = await env.read();
  const restored = await env.artifact('restore', { version: 1, current: read.version });
  assert.equal(restored.restored, true);
  const part = await env.read({ from: 1, to: 1 });
  const refused = await env.write({ content: '全换掉\n', hash: part.hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /还差第 2–7 行没读/);
});

for (const [name, skip] of [['那一步一笔都写不进', 0], ['只写得进头一笔', 1]]) {
  test(`依据前进和「看全过」在一笔里记下（${name}）：缓存丢了之后盘上不会是新依据配旧的看全过`, async (t) => {
    const env = await start(t);
    t.mock.method(console, 'warn', () => {});
    await env.read(); // 看全过
    await env.person((text) => `${text}${'长'.repeat(61_000)}\n`); // 别人加了一行读不出来的
    const restore = failRename(join(env.state, 'files', env.id, 'runtime.json'), skip);
    let read;
    try {
      read = await env.read();
      while (read.next) read = await env.read({ from: read.next });
    } finally {
      restore();
    }
    await env.restart();
    const refused = await env.write({ content: '全换掉\n', hash: read.hash });
    assert.equal(refused.written, false);
    assert.ok((await env.text()).includes('长长'));
  });
}

test('自己恢复过之后看全过不算数，不靠另记一笔：那一刻记录写不进盘、缓存又丢了也一样；之后局部替换写成也不复活', async (t) => {
  const env = await start(t);
  t.mock.method(console, 'warn', () => {});
  await env.person('人换成的第二版\n');
  const read = await env.read();
  const restore = failRename(join(env.state, 'files', env.id, 'runtime.json'));
  try {
    assert.equal((await env.artifact('restore', { version: 1, current: read.version })).restored, true);
  } finally {
    restore();
  }
  await env.restart();
  const part = await env.read({ from: 1, to: 1 });
  const refused = await env.write({ content: '全换掉\n', hash: part.hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /整份重写要先看全现在这一版，还差第 2–7 行没读/);
  const edited = await env.write({ edits: [{ old: QUOTE, new: '写之前按整份核对。' }] });
  assert.equal(edited.written, true);
  assert.equal((await env.write({ content: '全换掉\n', hash: edited.hash })).written, false);
  const again = await env.read();
  assert.equal((await env.write({ content: '全换掉\n', hash: again.hash })).written, true);
});

test('有一行太长读不全的文档：读到末尾也不能整份重写，说明是哪一行、改用 edits', async (t) => {
  const env = await start(t, `短\n${'长'.repeat(61_000)}\n末\n`);
  let read = await env.read();
  while (read.next) read = await env.read({ from: read.next });
  const refused = await env.write({ content: '全换掉\n', hash: read.hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /第 2 行太长.*edits/);
  assert.equal((await env.write({ edits: [{ old: '末', new: '尾' }] })).written, true);
});

// ---- 批注列表带原话 ----

test('读全过之后别人加了一行读不全的长行：读到末尾依据前进了，整份重写照样不写', async (t) => {
  const env = await start(t);
  await env.read();
  await env.person((text) => `${text}${'长'.repeat(61_000)}\n`);
  let part = await env.read();
  while (part.next !== undefined) part = await env.read({ from: part.next });
  const refused = await env.write({ content: '全换掉\n', hash: part.hash });
  assert.equal(refused.written, false);
  assert.match(refused.message, /太长/);
  assert.equal((await env.text()).includes('长长长'), true);
});

test('批注列表：每种文件的每一处都是同一个样子，长的原话只留两头，整份的只有文件和第几版', async (t) => {
  const long = `开头${'很长的一句话，'.repeat(60)}结尾。`;
  const env = await start(t, `${ORIGINAL}\n${long}\n`);
  const short = await env.comment(QUOTE);
  const whole = await env.comment(null);
  const big = await env.comment(long);
  const { threads } = await env.artifact('threads');
  const by = (id) => threads.find((one) => one.id === id);
  assert.match(by(short).places[0].at, new RegExp(`^[^#]+@1#text/body\\[\\d+:\\d+\\]「${QUOTE}」$`));
  assert.match(by(whole).places[0].at, /^[^#]+@1$/);
  assert.match(by(big).places[0].at, /「开头[^」]{1,40}结尾。」$/);
  for (const one of threads) for (const key of ['ids', 'quote', 'location']) assert.equal(key in one, false);

  const board = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  await env.comments.create(board.id, { anchor: '', label: '元素', location: { ids: ['e3'] }, text: '看看' });
  const [summary] = (await env.mock.invoke(ARTIFACT_KIND, 'threads', { file: 'board.board.json' }, 's1')).threads;
  assert.deepEqual(Object.keys(summary), ['id', 'label', 'places', 'status', 'agent', 'messages', 'last']);
  assert.deepEqual(summary.places, [{ at: 'board.board.json@1#elements/e3', note: '形状「文件」' }]);
});

// ---- 锚点提示认得文字 ----

const notice = async (env, thread) => (await env.artifact('threads', { thread: `${thread}#1` })).anchorNotice;

test('锚点提示：别人改了别处、在前面插行不提示；改了引着的那句才提示，带 item 写入时也有', async (t) => {
  const env = await start(t);
  const thread = await env.handOut(QUOTE);
  await env.person((text) => text.replace('整份覆盖会丢字。', '整份覆盖会丢内容。'));
  await env.person((text) => `前言\n\n${text}`);
  assert.equal(await notice(env, thread), undefined);
  await env.person((text) => text.replace('核对版本', '核对整份版本'));
  const told = await notice(env, thread);
  assert.deepEqual(told.changed, [{ path: PATH, version: 4, actor: 'person', op: 'edited' }]);
  assert.deepEqual([told.base, told.total], [1, 1]);
  await env.read();
  const written = await env.write({ item: `${thread}#1`, edits: [{ old: '前言', new: '引子' }] });
  assert.equal(written.written, true);
  assert.deepEqual(written.anchorNotice.changed, told.changed);
});

test('锚点提示：助手自己改了引着的话不提示，之后别人改改过的新话照样提示；整句被删也提示', async (t) => {
  const env = await start(t);
  const thread = await env.handOut(QUOTE);
  await env.read();
  const own = await env.write({ item: `${thread}#1`, edits: [{ old: QUOTE, new: '落笔之前先对一遍整份的版本号。' }] });
  assert.deepEqual([own.anchor.places.length, own.anchor.places[0].gone], [1, undefined]);
  assert.equal('anchorNotice' in own, false);
  assert.equal(await notice(env, thread), undefined);
  await env.person((text) => text.replace('对一遍', '对两遍'));
  assert.equal((await notice(env, thread)).changed[0].version, 3);

  const deleted = await start(t);
  const other = await deleted.handOut(QUOTE);
  await deleted.person((text) => text.replace(`${QUOTE}\n`, ''));
  assert.equal((await notice(deleted, other)).changed[0].version, 2);
});

test('锚点提示：引着的那句被别人整句改写之后，锚跟到新句子上，再改它还提示', async (t) => {
  const env = await start(t);
  const thread = await env.handOut(QUOTE);
  await env.person((text) => text.replace(QUOTE, '动手以前先对一下。'));
  await env.person((text) => text.replace('对一下', '比一比'));
  assert.equal((await notice(env, thread)).changed[0].version, 3);
});

test('锚点提示：整份的批注任何改动都算；长到存成单独文件的文档也认得', async (t) => {
  const env = await start(t);
  const whole = await env.handOut(null);
  await env.person((text) => text.replace('丢字', '丢内容'));
  assert.equal((await notice(env, whole)).total, 1);

  const big = await start(t, `${'填充的一行。\n'.repeat(1000)}${ORIGINAL}`);
  const thread = await big.handOut(QUOTE);
  await big.person((text) => text.replace('填充的一行。', '改过的第一行。'));
  assert.equal(await notice(big, thread), undefined);
  await big.person((text) => text.replace('核对版本', '核对整份版本'));
  assert.equal((await notice(big, thread)).changed[0].version, 3);
});

test('锚点提示：助手删掉了引着的那句，别人改别处不提示，把它加回来才提示', async (t) => {
  const env = await start(t);
  const thread = await env.handOut(QUOTE);
  await env.read();
  assert.equal((await env.write({ edits: [{ old: `${QUOTE}\n`, new: '' }] })).written, true);
  await env.person((text) => text.replace('丢字', '丢内容'));
  assert.equal(await notice(env, thread), undefined);
  await env.person((text) => `${text}${QUOTE}\n`);
  assert.equal((await notice(env, thread)).total, 1);
});

test('锚点提示：存大段内容的单独文件读不出来时退回按文档判断，不把提示整个丢掉', async (t) => {
  const env = await start(t, `${'另一种填充行。\n'.repeat(1000)}${ORIGINAL}`);
  const thread = await env.handOut(QUOTE);
  await env.person((text) => text.replace('另一种填充行。', '改过的第一行。'));
  await rm(join(env.state, 'files', env.id, 'blobs'), { recursive: true });
  assert.equal((await notice(env, thread)).total, 1);
});

test('锚点提示：白板不变，账里的轮次也不多记东西', async (t) => {
  const env = await start(t);
  const board = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  const thread = await env.comments.create(board.id, { anchor: '', label: '元素', location: { ids: ['e3'] }, text: '看看' });
  await env.comments.send(board.id, thread.id, { session: 's1' });
  const book = JSON.parse(await readFile(join(env.state, 'files', board.id, 'comments.json'), 'utf8'));
  assert.deepEqual(Object.keys(book.rounds[thread.id][0]), ['round', 'base', 'letters', 'end']);
  const read = await env.mock.invoke(ARTIFACT_KIND, 'read', { file: 'board.board.json' }, 's1');
  await env.buffer.write(board.id, [{ op: 'update', path: 'elements/e3', patch: { text: '人改了' } }], { actor: 'person', session: 's1' });
  const told = await env.mock.invoke(ARTIFACT_KIND, 'threads', { file: 'board.board.json', thread: thread.id }, 's1');
  assert.deepEqual(told.anchorNotice.changed, [{ path: 'elements/e3', version: read.version ?? 2, actor: 'person', op: 'edited' }]);
});

// ---- 改动告知说清改了哪里 ----

test('改动告知：文档带增删行数和所在标题，读到的和视图问到的都有', async (t) => {
  const env = await start(t);
  await env.read();
  await env.svc('POST', `/files/${env.id}/seen`, { session: 's2' }); // 另一个会话的视图看到这里
  await env.person((text) => text.replace('整份覆盖会丢字。', '整份覆盖会丢内容。\n还会丢顺序。'));
  await env.person((text) => text.replace(QUOTE, '写之前核对整份版本。'));
  const [group] = (await env.read()).changeNotice.others;
  assert.deepEqual([group.lines, group.headings], [{ added: 3, removed: 2 }, ['现状', '做法']]);
  assert.equal('notes' in group, false);
  const [seen] = (await env.svc('GET', `/files/${env.id}/changes?session=s2`)).others;
  assert.deepEqual([seen.headings, 'notes' in seen], [['现状', '做法'], false]);
});

test('改动告知里的标题有上限：个数和每个标题的长度都截', async (t) => {
  const env = await start(t);
  await env.read();
  await env.person((text) => `${text}${Array.from({ length: 12 }, (_, i) => `\n## ${i}${'很长的标题'.repeat(400)}\n内容 ${i}\n`).join('')}`);
  const [group] = (await env.read({ from: 1, to: 1 })).changeNotice.others;
  assert.equal(group.headings.length, 8);
  assert.ok(group.moreHeadings >= 4);
  assert.ok(group.headings.every((title) => title.length <= 61), String(Math.max(...group.headings.map((title) => title.length))));
});

// ---- 「上次打开」不分格式 ----

test('上次打开只有一个，哪种格式都行：后开的顶掉先开的；升级前记着的白板照样认', async (t) => {
  const env = await start(t);
  const boards = boardsHandler(env.mock.host, SAMPLE, env.state);
  const post = async (path, body) => (await request(boards, 'POST', path, { session: 's1', ...body })).json();
  const board = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  // 已发布的版本写下的记录。
  await mkdir(join(env.state, 'last'), { recursive: true });
  await writeFile(join(env.state, 'last', `${sha256('s1').slice(0, 24)}.json`), JSON.stringify({ session: 's1', path: 'board.board.json', checkout: env.workspace }));
  assert.deepEqual(await post('/last'), { path: 'board.board.json' });
  await post('/remember', { id: env.id });
  assert.deepEqual(await post('/last'), { path: NAME });
  await post('/remember', { id: board.id });
  assert.deepEqual(await post('/last'), { path: 'board.board.json' });
  await post('/remember', { id: env.id });
  await post('/forget');
  assert.deepEqual(await post('/last'), { path: null }, '清掉之后不会露出更早开过的');
});

// ---- 批注挪位置是写成之后的事 ----

test('引文出现 51 次、首末两行一样，批注在末一处：助手改这一行的开头，写成了，批注还在末一处', async (t) => {
  const same = '开头 看说明。';
  const rows = [same, ...Array.from({ length: 49 }, (_, i) => `第 ${i + 2} 条 看说明。`), same];
  const env = await start(t, `${rows.join('\n')}\n`);
  const text = await env.text();
  const quote = '看说明';
  const at = text.lastIndexOf(quote);
  const { id: thread } = await env.comments.create(env.id, { anchor: '', label: '批注', location: { text: makeAnchor(text, at, at + quote.length) }, text: '看看这里' });
  await env.read();
  const done = await env.write({ edits: [{ old: `第 50 条 看说明。\n${same}`, new: `第 50 条 看说明。\n改过的${same}` }] });
  assert.equal(done.written, true);
  assert.equal(done.anchorFailures, undefined);
  const next = await env.text();
  const stored = (await env.comments.thread(env.id, thread)).location.text;
  assert.equal(locate(next, stored).start, next.lastIndexOf(quote));
});

test('写成之后挪某条批注时出错：仍回答写成了，结果里说是哪一条、记一行日志，别的批注照常挪', async (t) => {
  const env = await start(t);
  const good = await env.comment(QUOTE);
  const text = await env.text();
  const at = text.indexOf('整份覆盖');
  // 账里一条坏掉的锚（tail 不是字符串）：定位时抛错。
  const broken = { ...makeAnchor(text, at, at + 4), tail: null, length: 4 };
  const { id: bad } = await env.comments.create(env.id, { anchor: '', label: '批注', location: { text: broken }, text: '坏的' });
  await env.read();
  const warned = t.mock.method(console, 'warn', () => {});
  const done = await env.write({ edits: [{ old: '## 做法\n', new: '## 新的做法\n' }] });
  assert.equal(done.written, true);
  assert.match(await env.text(), /## 新的做法/);
  assert.deepEqual(done.anchorFailures.map((one) => one.thread), [bad]);
  assert.ok(done.anchorFailures[0].message);
  assert.ok(warned.mock.calls.some((call) => String(call.arguments[0]).includes(bad)));
  const next = await env.text();
  const stored = (await env.comments.thread(env.id, good)).location.text;
  assert.equal(stored.start, next.indexOf(QUOTE));
});

// 位置换成新写法（comments.mjs 的 renew）：盘上的账是旧版本写的、旧版本又用过一阵的。
const SAME = ['甲', '乙', '丙'].map((name) => `- ${name}：发布前先备份。`).join('\n');
const nth = (text, name) => text.indexOf('发布前先备份', text.indexOf(name));
/** 重启一次，中间把盘上的账改成 `change` 说的样子。 */
const reledger = async (env, change) => {
  const path = join(env.state, 'files', env.id, 'comments.json');
  await env.buffer.close();
  const book = JSON.parse(await readFile(path, 'utf8'));
  change(book);
  await writeFile(path, JSON.stringify(book));
  await env.restart();
  await env.buffer.open({ session: 's1', path: NAME });
  return (await env.comments.list(env.id)).threads.map((one) => one.location.text);
};

test('旧版本写的位置落在后面几版：在账照的那一版里认一次，再照记录一版一版走到现在', async (t) => {
  const env = await start(t, `开头。\n${SAME}\n`);
  await env.comment('- 乙：发布前先备份');
  const old = makeAnchor(await env.text(), nth(await env.text(), '乙'), nth(await env.text(), '乙') + 6);
  await env.person((text) => `前面加的。\n${text}`);
  const { version } = await env.buffer.snapshot(env.id);
  await env.person((text) => text.replace('- 乙：发布前先备份。', '- 乙：发布前先演练。'));
  // 旧版本的位置不涨：照的是第 `version` 版，start 还是留话时的。
  const [now] = await reledger(env, (book) => { book.followed = version; book.threads[0].location.text = old; });
  const text = await env.text();
  assert.deepEqual([now.quote, now.start], ['发布前先演练', text.indexOf('发布前先演练')]);
});

test('换回旧版本用过一阵再升上来：没跟的那几版不算，旧账上的 `at` 对不上就照引文重新认；认不准的原样留着', async (t) => {
  const env = await start(t, `开头。\n${SAME}\n`);
  const ids = [await env.comment('- 丙：发布前先备份'), await env.comment('开头')];
  const before = await env.text();
  await env.person(`又一段。\n${before.replace('开头。\n', '')}`);
  const stale = { ...makeAnchor(before, before.indexOf('- 丙'), before.indexOf('- 丙') + 10), at: { soft: true, was: [['3:abc', 0, 3, 0]] } };
  const lost = makeAnchor(before, 0, 2);
  const [now, gone] = await reledger(env, (book) => {
    delete book.followed;
    book.threads = ids.map((id, n) => ({ ...book.threads.find((one) => one.id === id), location: { text: [stale, lost][n] } }));
  });
  const text = await env.text();
  assert.deepEqual([now.start, now.at], [text.indexOf('- 丙'), undefined]);
  assert.deepEqual([gone.quote, gone.start], ['开头', 0]);
  await env.person((all) => all.replace('- 丙：发布前先备份', '- 丙：先备份'));
  assert.equal((await env.comments.list(env.id)).threads.find((one) => one.location.text.quote.includes('丙')).location.text.quote, '- 丙：先备份');
});
