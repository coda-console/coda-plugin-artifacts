// 助手读写 Markdown 的函数（plugin/lib/text-tools.mjs）：带行号的读、两种写法、批注条目和告知、锚。
// 这里直接调函数；经清单和工具登记走整条路的在 markdown-flow.test.mjs。
import assert from 'node:assert/strict';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import manifest from '../plugin/package.json' with { type: 'json' };
import { createBuffer, documentHash } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { TEXT_PROTOCOL, createTextTools } from '../plugin/lib/text-tools.mjs';
import { quoteOf } from '../plugin/lib/place.mjs';
import { locate, makeAnchor, plain, saying } from '../plugin/lib/text/anchor.mjs';
import { textTools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { createTracker } from '../vendor/open-artifacts/packages/markdown-editor/src/tracker.ts';
import { failRename } from './support/faults.mjs';
import { setup, tempDir } from './support/mock-coda.mjs';
import { said } from './support/place-said.mjs';
import { itemsIn } from './support/items.mjs';
import { selectedOf } from '../plugin/lib/where.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.md';
const ORIGINAL = '# 方案\n\n## 现状\n整份覆盖会丢字。\n\n## 做法\n写之前核对版本。\n';

async function start(t, content = ORIGINAL) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  const tools = createTextTools({ host: env.mock.host, buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: NAME });
  const read = (input = {}, session = 's1') => tools.read({ file: NAME, ...input }, session);
  const write = (input, session = 's1') => tools.write({ file: NAME, ...input }, session);
  return { ...env, file, buffer, comments, tools, id, read, write };
}
const textNow = async (env) => (await env.buffer.snapshot(env.id)).documents[0].data.text;
const person = (env, text) => env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1' });
const comment = async (env, quote, label = quote) => {
  const text = await textNow(env);
  const at = text.indexOf(quote);
  return env.comments.create(env.id, { anchor: '', label, location: { text: makeAnchor(text, at, at + quote.length) }, text: `改一下「${quote}」` });
};
/** 会话拿最近那一轮的编号来读，看到的附注。 */
const noteNow = async (env, thread) => {
  const round = Number(itemsIn(env.mock.told.at(-1).text)[0].split('#')[1]);
  return (await env.comments.withNote(env.id, structuredClone(await env.comments.thread(env.id, thread.id)), round, 's1')).messages.findLast((one) => one.pluginNote).pluginNote;
};
/** 这一处现在叫什么：行号那一句；说不准、没了的前面带上 `guess`、`likely`、`gone`。 */
const called = (location, text) => {
  const { note, sure, gone } = markdownFormat.tell(location, new Map([[TEXT_PATH, { text }]]));
  return [gone ? 'gone' : sure, note].filter(Boolean).join(' ');
};
const anchorText = async (env, thread) => {
  const { location } = await env.comments.thread(env.id, thread.id);
  const text = await textNow(env);
  const found = locate(text, location.text);
  return found ? text.slice(found.start, found.end) : null;
};

test('读：带行号、附哈希和版本；只读一段；空文件、只有换行的文件、CRLF、超长行', async (t) => {
  const env = await start(t);
  const all = await env.read();
  assert.deepEqual([all.file, all.hash, all.version, all.eol, all.finalNewline, all.totalLines, all.from, all.to, all.truncated],
    [NAME, documentHash({ text: ORIGINAL }), 1, 'lf', true, 7, 1, 7, undefined]);
  assert.equal(all.text, '1\t# 方案\n2\t\n3\t## 现状\n4\t整份覆盖会丢字。\n5\t\n6\t## 做法\n7\t写之前核对版本。');
  const part = await env.read({ from: 3, to: 4 });
  assert.deepEqual([part.text, part.from, part.to, part.hash], ['3\t## 现状\n4\t整份覆盖会丢字。', 3, 4, all.hash]);
  await assert.rejects(env.read({ from: 4, to: 3 }), { code: 'invalid' });
  for (const [content, expected] of [['', [0, '', 'lf', false]], ['\n\n', [2, '1\t\n2\t', 'lf', true]], ['\uFEFFa\r\nb', [2, '1\ta\n2\tb', 'crlf', false]], ['a\r\nb\n', [2, '1\ta\n2\tb', 'mixed', true]]]) {
    const one = await start(t, content);
    const got = await one.read();
    assert.deepEqual([got.totalLines, got.text, got.eol, got.finalNewline], expected, JSON.stringify(content));
  }
  const long = await start(t, `${'长'.repeat(70_000)}\n第二行\n`);
  const first = await long.read();
  assert.deepEqual([first.to, first.truncated, first.next], [1, true, 2]);
  assert.match(first.text, /这一行太长，截断了/);
  assert.equal((await long.read({ from: first.next })).text, '2\t第二行');
  const many = await start(t, '行\n'.repeat(5000));
  const page = await many.read();
  assert.deepEqual([page.totalLines, page.to, page.next], [5000, 2000, 2001]);
});

test('局部替换：几条一起成；有一条对不上整批不写、说清哪一条；写回后 CRLF、BOM 原样', async (t) => {
  const env = await start(t, `\uFEFF${ORIGINAL.replace(/\n/g, '\r\n')}`);
  await env.read();
  const done = await env.write({ edits: [{ old: '整份覆盖会丢字。', new: '整份覆盖会互相盖掉。' }, { old: '## 做法\n写之前', new: '## 办法\n写之前' }] });
  assert.deepEqual([done.written, done.hash, done.version], [true, documentHash({ text: await textNow(env) }), 2]);
  await env.buffer.flush(env.id);
  assert.equal(await readFile(env.file, 'utf8'), `\uFEFF${ORIGINAL.replace('丢字', '互相盖掉').replace('做法', '办法').replace(/\n/g, '\r\n')}`);
  const failed = await env.write({ edits: [{ old: '# 方案\n', new: '# 新方案\n' }, { old: '##', new: '###' }, { old: '写之后核对版本。', new: 'x' }] });
  assert.equal(failed.written, false);
  assert.equal(failed.message, '整批没写。第 2 条：原文出现了 2 次（第 3、6 行），多带几个字让它只出现一次；第 3 条：没找到原文；最像的在第 7 行：「写之前核对版本。」。');
  assert.deepEqual(failed.failures.map((one) => [one.index, one.reason]), [[2, 'ambiguous'], [3, 'not_found']]);
  assert.equal(failed.hash, done.hash);
  assert.equal((await env.buffer.snapshot(env.id)).version, 2);
  assert.deepEqual([(await env.write({ edits: [{ old: '版本', new: '版本' }] })).written, (await textNow(env)).includes('核对版本')], [false, true]);
});

test('CRLF 的文档被删到只剩一行、一个换行也没有：再写几行，用的还是这份文件以前的换行写法；从来没有过换行的用 \\n', async (t) => {
  for (const [first, eol] of [['一。\r\n二。\r\n三。\r\n', '\r\n'], ['一。\n二。\n', '\n'], ['二。', '\n']]) {
    const env = await start(t, first);
    await writeFile(env.file, '二。');
    const { hash } = await env.read();
    assert.equal((await env.write({ edits: [{ old: '二。', new: '二。\n三。\n' }] })).written, true);
    await env.buffer.flush(env.id);
    assert.equal(await readFile(env.file, 'utf8'), `二。${eol}三。${eol}`);
    await writeFile(env.file, '二。');
    assert.equal((await env.read()).hash, hash);
    assert.equal((await env.write({ content: '甲。\n乙。\n', hash })).written, true);
    await env.buffer.flush(env.id);
    assert.equal(await readFile(env.file, 'utf8'), `甲。${eol}乙。${eol}`);
  }
});

test('整份重写：必须带现在的哈希，读过之后别人改了就不写；改完一样也不写', async (t) => {
  const env = await start(t);
  await assert.rejects(env.write({ content: 'x' }), { code: 'invalid' });
  await assert.rejects(env.write({}), { code: 'invalid' });
  await assert.rejects(env.write({ content: 'x', hash: 'h', edits: [{ old: 'a', new: 'b' }] }), { code: 'invalid' });
  const { hash } = await env.read();
  await person(env, `${ORIGINAL}人加的一行。\n`);
  const stale = await env.write({ content: '助手的整份\n', hash });
  assert.deepEqual([stale.written, stale.stale, stale.hash], [false, true, documentHash({ text: await textNow(env) })]);
  assert.ok((await textNow(env)).includes('人加的一行'));
  assert.equal(stale.changeNotice.others.length, 1, '顺带告诉它别人改了');
  await env.read(); // 重读后才有新依据
  const same = await env.write({ content: await textNow(env), hash: stale.hash });
  assert.equal(same.written, false);
  const done = await env.write({ content: '# 重写\n只有这些', hash: stale.hash });
  assert.equal(done.written, true);
  assert.equal(await textNow(env), '# 重写\n只有这些\n', '原来末尾有换行就补上');
});

test('外部改了文件还没被监听到：读过的会话两种写法都不写，重读后局部替换在新内容上做', async (t) => {
  const env = await start(t);
  const { hash } = await env.read();
  await writeFile(`${env.file}.external`, `${ORIGINAL}外部加的。\n`);
  await rename(`${env.file}.external`, env.file);
  assert.equal((await env.write({ content: 'x', hash })).written, false);
  assert.equal((await env.write({ edits: [{ old: '丢字', new: '丢内容' }] })).stale, true, '局部替换也核对整份依据');
  await env.read();
  assert.equal((await env.write({ edits: [{ old: '丢字', new: '丢内容' }] })).written, true);
  assert.equal(await textNow(env), `${ORIGINAL.replace('丢字', '丢内容')}外部加的。\n`);
});

test('条目和告知：带 item 写入归属到条目、版本带条目编号；别人改过的在 changeNotice 里；条目不存在什么都不写', async (t) => {
  const env = await start(t);
  const thread = await comment(env, '整份覆盖会丢字。');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  await env.read();
  await person(env, ORIGINAL.replace('核对版本', '核对读到的版本'));
  await assert.rejects(env.write({ item: `${thread.id}#9`, edits: [{ old: '丢字', new: 'x' }] }), { code: 'not_found' });
  const input = { item: thread.id, edits: [{ old: '整份覆盖会丢字。', new: '整份覆盖会让两边互相盖掉。' }] };
  const outdated = await env.write(input);
  assert.equal(outdated.stale, true);
  assert.deepEqual(outdated.changeNotice.others.map((one) => [one.actor, one.changed]), [['person', true]]);
  await env.read();
  const done = await env.write(input);
  assert.deepEqual([done.written, done.item, done.inferred], [true, `${thread.id}#1`, undefined]);
  const [item] = (await env.comments.items(env.id)).items;
  assert.deepEqual([item.state, item.versionPoint], ['processing', done.version]);
});

/** 账上记下了「没了」，当初指着的字、前后文、位置都留着。 */
const gone = (now, was) => {
  const { lost, at, ...rest } = now.location.text;
  assert.equal(lost, true);
  assert.deepEqual(rest, { said: was.location.text.quote, ...was.location.text });
};

test('锚：自己这条跟到改写后的新文字上；别的批注被碰到不拒绝、在结果里说，也跟过去；没碰到的跟着挪位置', async (t) => {
  const env = await start(t);
  const own = await comment(env, '整份覆盖会丢字。');
  const hit = await comment(env, '丢字');
  const beside = await comment(env, '核对版本');
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  const done = await env.write({ item: own.id, edits: [{ old: '# 方案\n', new: '# 方案\n\n开头新加一段比较长的说明文字。\n' }, { old: '整份覆盖会丢字。', new: '两个人一起改时，后写的盖掉先写的。' }] });
  assert.equal(done.written, true);
  assert.deepEqual(done.anchor, { places: [{ at: 'notes.md@2#text/body[29:46]「两个人一起改时，后写的盖掉先写的。」', note: '第 6 行；原来说的是「整份覆盖会丢字。」' }] });
  assert.deepEqual(done.touchedAnchors, [{ thread: hit.id, places: [{ at: 'notes.md@2#text/body[29:45]「两个人一起改时，后写的盖掉先写的」', note: '第 6 行；原来说的是「丢字」' }] }]);
  assert.equal(await anchorText(env, own), '两个人一起改时，后写的盖掉先写的。');
  assert.equal(await anchorText(env, hit), '两个人一起改时，后写的盖掉先写的', '那一句换成了新的，指着里面几个字的跟到新的那句上');
  assert.equal(await anchorText(env, beside), '核对版本');
  const { location } = await env.comments.thread(env.id, beside.id);
  assert.equal(location.text.start, (await textNow(env)).indexOf('核对版本'), '位置提示跟上了');
});

test('批注账写不进：文字照样写成，位置在内存里照样跟过去，下一次改动再写进账', async (t) => {
  const env = await start(t);
  t.mock.method(console, 'warn', () => {});
  const own = await comment(env, '整份覆盖会丢字。');
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  const accounts = join(env.state, 'files', env.id, 'comments.json');
  const restore = failRename(accounts);
  let done;
  try {
    done = await env.write({ item: own.id, edits: [{ old: '整份覆盖会丢字。', new: '两个人一起改时，后写的盖掉先写的。' }] });
    while (restore.state.count === 0) await new Promise((resolve) => { setTimeout(resolve, 1); }); // 先回答，账随后才写：真的没写成了，再放开
  } finally {
    restore();
  }
  assert.equal(done.written, true);
  assert.deepEqual(done.anchor.places.map(said), [{ gone: false, words: '两个人一起改时，后写的盖掉先写的。', line: 4 }]);
  assert.equal((await env.comments.thread(env.id, own.id)).location.text.quote, '两个人一起改时，后写的盖掉先写的。');
  const saved = async () => JSON.parse(await readFile(accounts, 'utf8')).threads[0].location.text.quote;
  assert.equal(await saved(), '整份覆盖会丢字。');
  await env.write({ edits: [{ old: '# 方案', new: '# 新方案' }] });
  await env.comments.thread(env.id, own.id);
  assert.equal(await saved(), '两个人一起改时，后写的盖掉先写的。');
});

test('没读过、只读了一段的会话局部替换也回 stale、basis 为 null；读全了能写；依据记录丢了再重读', async (t) => {
  const env = await start(t);
  t.mock.method(console, 'warn', () => {});
  const edit = { edits: [{ old: '丢字', new: '丢内容' }] };
  const refused = async (input) => {
    const got = await env.write(input);
    assert.deepEqual([got.written, got.stale, got.basis], [false, true, null]);
    assert.match(got.message, /没有你读过这份文件的记录.*分段读的要读全/);
  };
  await refused(edit);
  await refused({ edits: [{ old: '没有这句', new: 'x' }] }); // 先说要读，不说没找到原文
  await env.read({ from: 1, to: 4 });
  await refused(edit);
  assert.equal(await textNow(env), ORIGINAL);
  await env.read({ from: 5 });
  assert.equal((await env.write(edit)).written, true);
  // 重启后记录丢了：人在别处改过，按原文还匹配得上，照样不写。
  await env.buffer.close();
  await rm(join(env.state, 'files', env.id, 'runtime.json'));
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const tools = createTextTools({ host: env.mock.host, buffer, comments: createComments({ host: env.mock.host, state: env.state, buffer }) });
  await buffer.open({ session: 's1', path: NAME });
  await buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text: (await textNow({ ...env, buffer })).replace('## 现状', '## 现在') } }], { actor: 'person', session: 's1' });
  const got = await tools.write({ file: NAME, edits: [{ old: '丢内容', new: '丢字' }] }, 's1');
  assert.deepEqual([got.written, got.stale, got.basis], [false, true, null]);
});

test('锚：整份重写同样处理', async (t) => {
  const env = await start(t);
  const own = await comment(env, '写之前核对版本。');
  await env.comments.send(env.id, own.id, { session: 's1' });
  const { hash } = await env.read();
  const done = await env.write({ item: own.id, hash, content: ORIGINAL.replace('写之前核对版本。', '写之前先核对读到的版本。') });
  assert.deepEqual(done.anchor.places.map(said), [{ gone: false, words: '写之前先核对读到的版本。', line: 7 }]);
  assert.equal(await anchorText(env, own), '写之前先核对读到的版本。');
});

test('锚：整份重写删掉了批注那一行，原处换成改过的上一行：指到那一行同样的话上，标明是推的', async (t) => {
  const env = await start(t, '1 先看日（12）志。\n2 先看日志。\n3 先看（27）日志。\n');
  const text = await textNow(env);
  const at = text.indexOf('2 先看日志') + 3;
  const anchor = makeAnchor(text, at, at + 2);
  const other = await env.comments.create(env.id, { anchor: '', label: '看日', location: { text: anchor }, text: '改一下' });
  const { hash } = await env.read();
  assert.equal((await env.write({ content: '1 先看日志。\n3 先看日志（75）。\n', hash })).written, true);
  const { location } = await env.comments.thread(env.id, other.id);
  assert.deepEqual([location.text.start, location.text.at.soft], [3, true]);
});

const [KEPT, GONE, LAST] = ['每周五下午把这周的数字填进表里。', '遇到报错先重启一次，再把日志发给值班的人。', '客户的名字不要写进公开的文档。'];
const HALF = '每周五下午把这周的数字填进表里，记得留个记录。';

test('锚：自己这条说的那段删了、挨着的一段又补了半句——三种写法都说没了，恢复后回到原来那段', async (t) => {
  const text = (...list) => `# 说明\n\n${list.join('\n\n')}\n`;
  const ways = [(hash) => ({ hash, content: text(HALF, LAST) }), () => ({ edits: [{ old: `${KEPT}\n\n${GONE}`, new: HALF }] }), () => ({ edits: [{ old: KEPT, new: HALF }, { old: `${GONE}\n\n`, new: '' }] })];
  for (const way of ways) {
    const env = await start(t, text(KEPT, GONE, LAST));
    const own = await comment(env, GONE);
    const other = await comment(env, '先重启一次');
    await env.comments.send(env.id, own.id, { session: 's1' });
    const { hash } = await env.read();
    const done = await env.write({ item: own.id, ...way(hash) });
    assert.equal(await textNow(env), text(HALF, LAST));
    assert.deepEqual(done.anchor.places.map(said), [{ gone: true, words: quoteOf(GONE), line: undefined }]);
    assert.deepEqual(done.touchedAnchors.map(({ thread, places }) => [thread, places.map(said)]), [[other.id, [{ gone: true, words: '先重启一次', line: undefined }]]]);
    gone(await env.comments.thread(env.id, own.id), own);
    await person(env, text(KEPT, GONE, LAST));
    assert.equal(await anchorText(env, own), GONE);
  }
});

test('锚：那一段删了、隔壁有一句长得像的——当场说没了；下一封信也说没了，不拿像的那句来猜；同一条接着改别处还是说没了', async (t) => {
  const near = '五个人以内，共用一份账单，随时能退。';
  const quote = '十个人以内，共用一份账单，随时能退。';
  const env = await start(t, `# 价钱\n\n${quote}\n\n${near}\n\n别的话。\n`);
  const own = await comment(env, quote);
  const other = await comment(env, '十个人以内，共用一份账单');
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  const done = await env.write({ item: own.id, edits: [{ old: `${quote}\n\n`, new: '' }] });
  const lost = { places: [{ at: `notes.md@1#text/body[6:24]「${quote}」`, note: `原来说的是「${quote}」`, gone: true }] };
  assert.deepEqual(done.anchor, lost, '没了的给当初的地址');
  assert.deepEqual(done.touchedAnchors.map(({ thread, places }) => [thread, places.map(said)]), [[other.id, [{ gone: true, words: '十个人以内，共用一份账单', line: undefined }]]]);
  const more = await env.write({ item: own.id, edits: [{ old: '别的话。', new: '换一句别的话。' }] });
  assert.deepEqual(more.anchor, lost);
  gone(await env.comments.thread(env.id, own.id), own);
  await env.comments.reply(env.id, own.id, '再看一眼');
  await env.comments.send(env.id, own.id, { session: 's1' });
  assert.ok((await noteNow(env, own)).includes(`锚点：${lost.places[0].at}；已经没了；${lost.places[0].note}；标签`));
});

test('锚：表格两行同一格的字一样，删了批注那一行——说没了，不挂到另一行上', async (t) => {
  const row = (name) => `| ${name} | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |\n`;
  const env = await start(t, `| 名字 | 价钱 | 说明 |\n| --- | --- | --- |\n${row('团队版')}${row('企业版')}`);
  const [own, other] = [await comment(env, '每人每月 30 元'), await comment(env, '每人每月 30 元')];
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  const done = await env.write({ item: own.id, edits: [{ old: row('团队版'), new: '' }] });
  assert.deepEqual([done.anchor, done.touchedAnchors[0]].map(({ places: [one] }) => one.gone), [true, true]);
  for (const one of [own, other]) gone(await env.comments.thread(env.id, one.id), one);
});

test('锚：批注写下以后才照着抄出来的一行——原来那行删了，接着改别处还是没了', async (t) => {
  const row = (name) => `| ${name} | 每人每月 30 元 | 按年付款，随时能退，开正式发票，合同和发票都从网页上自己下载，不用找客服 |\n`;
  const env = await start(t, `| 名字 | 价钱 | 说明 |\n| --- | --- | --- |\n${row('团队版')}\n别的话。\n`);
  const own = await comment(env, '每人每月 30 元');
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  // 那一行够长，后面抄出一行来，批注记的前后文没有变：账上不知道有两处。
  for (const [old, now] of [[row('团队版'), row('团队版') + row('企业版')], [row('团队版'), ''], ['别的话。', '换一句别的话。']]) {
    const done = await env.write({ item: own.id, edits: [{ old, new: now }] });
    if (now.includes('团队版')) continue;
    assert.equal(done.anchor.places[0].gone, true);
    assert.equal((await env.comments.thread(env.id, own.id)).location.text.lost, true);
  }
  await env.comments.reply(env.id, own.id, '再看一眼');
  await env.comments.send(env.id, own.id, { session: 's1' });
  assert.match(await noteNow(env, own), /锚点：notes\.md@1#text\/body\[\d+:\d+\]「每人每月 30 元」；已经没了；原来说的是「每人每月 30 元」；标签/);
});

// 自己这条：说的那段删了（或换了地方），照 `edits` 或整份重写写进去之后，回答和账上各是什么。
async function handled(t, before, quote, ...steps) {
  const env = await start(t, before);
  const own = await comment(env, quote);
  await env.comments.send(env.id, own.id, { session: 's1' });
  let done;
  for (const step of steps) {
    const { hash } = await env.read();
    done = await env.write({ item: own.id, ...(typeof step === 'string' ? { hash, content: step } : { edits: [step] }) });
  }
  const now = await env.comments.thread(env.id, own.id);
  const { gone: detached, words } = said(done.anchor.places[0]);
  return { env, own, detached, quote: words, lost: now.location.text.lost === true, says: await anchorText(env, own) };
}

test('锚：一处替换盖住同一段里挨着的两句（同一行里的两格），删一句、另一句补半句——删的那句说没了，恢复后回到原处', async (t) => {
  const [name, minutes, server] = ['客户的名字不要写进公开的文档。', '会议纪要当天发出来。', '服务器每周重启一次。'];
  const longer = '客户的名字不要写进公开的文档，电话也不要写。';
  const cells = (one, other) => `| 甲 | ${one} | ${other} |`;
  const table = (row) => `| 名 | 说明 | 备注 |\n| - | - | - |\n${row}\n`;
  for (const [before, edit] of [
    [`${name}${minutes}${server}\n`, { old: `${name}${minutes}`, new: longer }],
    [`${name}${minutes}${server}\n`, { old: `${name}${minutes}${server}`, new: `${longer}${server}` }],
    [table(cells(name, minutes)), { old: `${name} | ${minutes}`, new: `${longer} | ` }],
  ]) {
    const got = await handled(t, before, '会议纪要当天发出来', edit);
    assert.deepEqual([got.detached, got.quote, got.lost, got.says], [true, '会议纪要当天发出来', true, null], edit.new);
    await person(got.env, before);
    assert.equal(await anchorText(got.env, got.own), '会议纪要当天发出来');
  }
  // 只换了它这一句：指明的就是它，照旧跟过去，哪怕一个字也不像。
  const own = await handled(t, `${name}${minutes}${server}\n`, '会议纪要当天发出来', { old: minutes, new: '散会就写好放进文件夹。' });
  assert.deepEqual([own.detached, own.quote], [false, '散会就写好放进文件夹']);
  // 两句一起换、各改了几个字：跟到自己那一句。
  const both = await handled(t, `${name}${minutes}${server}\n`, '会议纪要当天发出来', { old: `${name}${minutes}`, new: '客户的名字和电话不要写进公开的文档。会议纪要当天就发出来。' });
  assert.deepEqual([both.detached, both.quote], [false, '会议纪要当天就发出来']);
});

test('锚：处理同一条时先删掉那一行，再改隔壁长得像的一行——还是说没了，账不换成隔壁那一行', async (t) => {
  for (const row of [(day) => `- 每${day}交一次周报\n`, (day) => `| 每${day}交一次周报 | 甲 |\n`]) {
    const before = `${row('周五')}${row('周一')}`;
    const got = await handled(t, before, '每周五交一次周报', { old: row('周五'), new: '' }, { old: row('周一'), new: row('周一上午') });
    assert.deepEqual([got.detached, got.quote, got.lost], [true, '每周五交一次周报', true]);
    await person(got.env, before);
    assert.equal(await anchorText(got.env, got.own), '每周五交一次周报');
  }
});

test('锚：整份重写时那一句原样挪了地方，原处换成一句新的——跟着那句走，不跟到新写的上', async (t) => {
  const quote = '有人请假要提前两天说';
  for (const [before, after] of [
    [`预算三万以内。检查完再发。${quote}。\n`, `${quote}。预算三万以内。检查完再发。合同放档案室。\n`],
    [`# 说明\n\n预算三万以内。\n\n检查完再发。\n\n${quote}。\n`, `# 说明\n\n${quote}。\n\n预算三万以内。\n\n检查完再发。\n\n合同放档案室。\n`],
  ]) {
    const got = await handled(t, before, quote, after);
    assert.equal(got.detached, false);
    assert.deepEqual([got.quote, got.says], [quote, quote]);
  }
});

test('锚：一段里两句对调——两句都还在，各跟到自己那一句；同一句在那段里有两份、删掉一份的，分不清就说没了', async (t) => {
  const [one, other] = ['会议纪要当天发出来', '服务器每周重启一次'];
  const before = `${one}。${other}。\n`;
  for (const quote of [one, other]) {
    const got = await handled(t, before, quote, `${other}。${one}。\n`);
    assert.deepEqual([got.quote, got.says], [quote, quote]);
    assert.equal(got.detached, false);
  }
  const twice = await handled(t, `${one}。${other}。${one}。\n`, one, `${other}。${one}。\n`);
  assert.deepEqual([twice.detached, twice.lost], [true, true]);
  const near = '会议纪都当天发出来';
  const mixed = await handled(t, `${one}。${other}。${near}。${other}。\n`, other, `${one}。${near}。${other}。${other}。\n`);
  assert.deepEqual([mixed.detached, mixed.lost], [true, true]);
});

test('锚：说的那句改写过，再恢复那一版——回到原句；连着改写几回、旁边也换过一样；中间没恢复时照旧指着改写成的', async (t) => {
  const quote = '有人请假要提前两天说';
  const before = `# 说明\n\n预算三万以内。\n\n${quote}。\n\n检查完再发。\n`;
  for (const steps of [
    [[quote, '休假走线上申请']],
    [[quote, '休假走线上申请'], ['预算三万以内', '花多少先问一声'], ['检查完再发', '发之前找人看'], ['休假走线上申请', '出差的票由行政统一订']],
  ]) {
    const env = await start(t, before);
    const at = before.indexOf(quote);
    const own = await env.comments.create(env.id, { anchor: '', label: quote, location: { text: saying(makeAnchor(before, at, at + quote.length), quote) }, text: '改一下' });
    await env.comments.send(env.id, own.id, { session: 's1' });
    await env.read();
    for (const [old, now] of steps) await env.write({ item: own.id, edits: [{ old, new: now }] });
    assert.equal(await anchorText(env, own), steps.at(-1)[1]);
    await env.buffer.restore(env.id, { version: 1, actor: 'person', session: 's1' });
    assert.equal(await textNow(env), before);
    assert.equal(await anchorText(env, own), quote);
  }
  // 助手自己整份写回去、原处同时换成别的句子：账上也换回原句，不换成原处那一句。
  const env = await start(t, before);
  const at = before.indexOf(quote);
  const own = await env.comments.create(env.id, { anchor: '', label: quote, location: { text: saying(makeAnchor(before, at, at + quote.length), quote) }, text: '改一下' });
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  await env.write({ item: own.id, edits: [{ old: quote, new: '出差的票由行政统一订' }] });
  await env.write({ item: own.id, edits: [{ old: '预算三万以内。\n\n', new: '' }, { old: '检查完再发', new: '周末不发版' }] });
  const { hash } = await env.read();
  const done = await env.write({ item: own.id, hash, content: before });
  assert.deepEqual([said(done.anchor.places[0]).words, await anchorText(env, own)], [quote, quote]);
});

test('锚：一次删掉说的那几个字、又把两行并成一行——助手的回答、账、页面三处都说没了，恢复后认回来', async (t) => {
  const before = '- 重复行🌱\n列表甲：这里有一句。下一句也在。\n';
  const after = before.replace('🌱\n列表甲：', '');
  for (const step of [after, { old: '🌱\n列表甲：', new: '' }]) {
    const { detached, lost, env, own } = await handled(t, before, '甲', step);
    assert.deepEqual([detached, lost], [true, true]);
    await person(env, before);
    assert.equal(await anchorText(env, own), '甲');
  }
  const at = before.indexOf('甲');
  for (const byPerson of [false, true]) {
    const page = createTracker(textTools);
    page.hold([{ id: 'a', anchor: textTools.anchor(before, { from: at, to: at + 1 }) }], before);
    page.moved(byPerson ? [{ oldStart: 5, oldEnd: 12, newStart: 5, newEnd: 5 }] : textTools.hunks(before, after), byPerson, () => after, () => before);
    assert.equal(page.at('a'), null);
  }
});

test('人选中的一段：Windows 换行的文件里前面有很多行，行号照样说得出，和位置那句话是同一处', () => {
  const page = `${'abcdefghij\n'.repeat(15)}\n这是唯一的短句\n接着第二行\n末行\n`;
  for (const quote of ['这是唯一的短句', '这是唯一的短句\n接着第二行']) {
    const at = page.indexOf(quote);
    const selected = { text: makeAnchor(page, at, at + quote.length) };
    const says = (text) => selectedOf(markdownFormat, selected, { file: 'a.md', v: 1, documents: new Map([[TEXT_PATH, { text }]]) }).selected.places;
    const last = 16 + quote.split('\n').length;
    assert.deepEqual(says(page).map((one) => one.note), [last === 17 ? '第 17 行' : `第 17–${last} 行`]);
    assert.deepEqual(says(page.replaceAll('\n', '\r\n')), says(page));
  }
});

test('锚：从前照 \\r\\n 记下的、一样的话有十几份——还是原来那一份，不认到隔壁；前后文里看不出 \\r 的也一样', () => {
  const long = '这一行很长，前后各三十多个字里都没有换行，所以锚里看不出它是照哪种换行记下来的，';
  for (const [block, quote] of [['| 名 | 说明 | 频率 |\r\n| - | - | - |\r\n| 1 | 看一遍 | 每周 |\r\n\r\n收尾。\r\n\r\n', '说明 | 频率 |'], [`${long}看说明，${long}\r\n\r\n\r\n\r\n\r\n\r\n`, '看说明']]) {
    const raw = block.repeat(14);
    for (let n = 0, at = -1; n < 14; n += 1) {
      at = raw.indexOf(quote, at + 1);
      const anchor = saying(makeAnchor(raw, at, at + quote.length), quote);
      assert.equal(called({ text: anchor }, raw), `第 ${n * 6 + 1} 行`, `第 ${n + 1} 份`);
    }
  }
});

test('锚：从前照 \\r\\n 记下的长引文，正文没变就还是确定的；助手改写了里面一句，照样跟过去；真的变了才说是猜的', async (t) => {
  const crlf = (text) => text.replaceAll('\n', '\r\n');
  const lines = Array.from({ length: 45 }, (_, i) => `第${i}行 包含中文与表情🌱。12345678901234567890`);
  const page = `开头\n${lines.join('\n')}\n结尾\n`;
  const raw = crlf(page);
  const [from, to] = [raw.indexOf('第0行'), raw.lastIndexOf('\r\n结尾')];
  const legacy = saying(makeAnchor(raw, from, to), raw.slice(from, to));
  assert.ok(legacy.tail && legacy.length === crlf(lines.join('\n')).length);
  const says = (text, anchor = legacy) => called({ text: anchor }, text);
  assert.equal(says(raw), '第 2–46 行');
  // 前后文正好切在 \r\n 中间、里头看不出 \r 的也一样。
  const bare = { ...legacy, quote: legacy.quote.slice(0, 20), tail: legacy.tail.slice(-20), prefix: '', suffix: '' };
  assert.equal(says(raw, bare), '第 2–46 行');
  // 没长到只记两头、原话只记开头和指纹的：两种换行混着的文件里也不说「原来说的是」。
  const mixed = raw.replace(`${lines[1]}\r\n`, `${lines[1]}\n`);
  const some = [mixed.indexOf('第0行'), mixed.indexOf('\r\n第5行')];
  const short = saying(makeAnchor(mixed, ...some), mixed.slice(...some));
  assert.ok(short.saidMore && short.tail === undefined);
  assert.equal(says(mixed, short), '第 2–6 行');
  // 中间少了一行，两头对得上、长度对不上：不去猜。
  assert.match(says(raw.replace(crlf(`${lines[20]}\n`), '')), /^guess /);
  // 看历史：只动了别处的不算碰到，动了里面的算，锚跟着走。
  const elsewhere = markdownFormat.follow({ text: legacy }, { path: TEXT_PATH, before: { text: raw }, after: { text: `先看这里。\r\n${raw}` } });
  assert.equal(elsewhere.touched, false);
  assert.equal(says(`先看这里。\r\n${raw}`, elsewhere.location.text), '第 3–47 行');
  const env = await start(t, raw);
  const own = await env.comments.create(env.id, { anchor: '', label: 'x', location: { text: legacy }, text: '改一下' });
  await env.comments.send(env.id, own.id, { session: 's1' });
  await env.read();
  const done = await env.write({ item: own.id, edits: [{ old: lines[10], new: '第10行换掉了' }] });
  assert.deepEqual([said(done.anchor.places[0]).gone, said(done.anchor.places[0]).line], [false, 2]);
  const kept = (await env.comments.thread(env.id, own.id)).location.text;
  const after = page.replace(lines[10], '第10行换掉了');
  const found = locate(after, kept);
  assert.notEqual(found.how, 'fuzzy');
  assert.equal(after.slice(found.start, found.end), lines.join('\n').replace(lines[10], '第10行换掉了'));
  assert.match(says(crlf(after), kept), /原来说的是/);
  // 早就改写过、原话还是照 \r\n 记的：说得出原来说的是什么，跟着走时重记的锚里不带 \r。
  const at = raw.indexOf(lines[3]);
  const rewritten = { ...makeAnchor(raw, at, at + lines[3].length), said: legacy.said, saidMore: legacy.saidMore };
  const { location } = markdownFormat.follow({ text: rewritten }, { path: TEXT_PATH, before: { text: raw }, after: { text: `先看这里。\r\n${raw}` } });
  assert.match(says(`先看这里。\r\n${raw}`, location.text), /^第 6 行.*原来说的是「第0行/);
  for (const one of [kept, location.text]) assert.ok(!Object.values(one).some((value) => typeof value === 'string' && value.includes('\r')));
});

test('锚：Windows 换行的文件——页面看到的是 \\n，记下的整段短句模块照样认得；改写、挪位置、版本核对都一样，换行符一个字节不动', async (t) => {
  const page = '# 说明\n\n会议纪要当天发出来。\n\n第一行\n第二行\n\n收尾一段。\n';
  const crlf = (text) => text.replaceAll('\n', '\r\n');
  const env = await start(t, crlf(page));
  const on = async (quote) => {
    const at = page.indexOf(quote);
    return (await env.comments.create(env.id, { anchor: '', label: quote, location: { text: saying(makeAnchor(page, at, at + quote.length), quote) }, text: '看看这里' })).id;
  };
  const [mine, both, last] = [await on('会议纪要当天发出来'), await on('第一行\n第二行'), await on('收尾一段')];
  const where = async (thread) => {
    const { location } = await env.comments.thread(env.id, thread);
    const { note, words, sure } = markdownFormat.tell(location, new Map([[TEXT_PATH, { text: await textNow(env) }]]));
    return [note, words, sure];
  };
  assert.deepEqual(await where(mine), ['第 3 行', '会议纪要当天发出来', undefined]);
  assert.deepEqual(await where(both), ['第 5–6 行', '第一行\n第二行', undefined]);
  await env.comments.send(env.id, mine, { session: 's1' });
  await env.read();
  const old = await textNow(env);
  const done = await env.write({ item: mine, edits: [{ old: '会议纪要当天发出来。', new: '纪要由值班的人\n发到群里。' }] });
  assert.deepEqual(done.anchor.places.map(said), [{ gone: false, words: '纪要由值班的人 发到群里', line: 3 }]);
  const now = await textNow(env);
  const after = page.replace('会议纪要当天发出来。', '纪要由值班的人\n发到群里。');
  assert.equal(now, crlf(after));
  // 记下的锚页面也认得准：里面不带 \\r。
  for (const [thread, quote] of [[mine, '纪要由值班的人\n发到群里'], [both, '第一行\n第二行'], [last, '收尾一段']]) {
    const { text } = (await env.comments.thread(env.id, thread)).location;
    assert.ok(!JSON.stringify(text).includes('\\r'), JSON.stringify(text));
    assert.deepEqual([locate(after, text)?.start, locate(after, text)?.how], [after.indexOf(quote), 'exact']);
  }
  const touched = markdownFormat.follow((await env.comments.thread(env.id, last)).location, { path: TEXT_PATH, before: { text: old }, after: { text: now } });
  assert.equal(touched.touched, false);
  // 从前模块记下的带 \\r：页面、模块都照样认。
  const before = makeAnchor(now, now.indexOf('收尾'), now.indexOf('收尾') + 4);
  assert.ok(before.prefix.includes('\r'));
  assert.equal(locate(after, plain(before))?.how, 'exact');
  assert.equal(called({ text: before }, now), '第 9 行');
  // 在这样的文件里新开的批注（给面板的原文）记的也不带。
  const { location } = markdownFormat.readPlace([{ short: '第一行\n第二行' }], new Map([[TEXT_PATH, { text: now }]]));
  assert.equal(location.text.quote, '第一行\n第二行');
});

test('写入途中同一会话的另一次写插进来：照新内容重来，两边的字都在；一直在变就放弃；人插进来的回 stale', async (t) => {
  const env = await start(t);
  await env.read();
  const write = env.comments.agentWrite;
  const own = (text) => env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'agent', session: 's1' });
  let races = 0;
  env.comments.agentWrite = async (...args) => {
    if (races++ === 0) await own(ORIGINAL.replace('## 现状', '## 现在'));
    return write(...args);
  };
  const done = await env.write({ edits: [{ old: '丢字', new: '丢内容' }] });
  assert.deepEqual([done.written, races], [true, 2]);
  assert.equal(await textNow(env), ORIGINAL.replace('## 现状', '## 现在').replace('丢字', '丢内容'));
  env.comments.agentWrite = async (...args) => {
    await own(`${await textNow(env)}又写\n`);
    return write(...args);
  };
  const gaveUp = await env.write({ edits: [{ old: '丢内容', new: '丢字' }] });
  assert.equal(gaveUp.written, false);
  assert.match(gaveUp.message, /试了 3 次/);
  env.comments.agentWrite = async (...args) => {
    await person(env, `${await textNow(env)}人加\n`);
    return write(...args);
  };
  const outdated = await env.write({ edits: [{ old: '丢内容', new: '丢字' }] });
  assert.deepEqual([outdated.written, outdated.stale], [false, true]);
});

test('整份依据：分段读要合起来读全才算；连着 3 次 stale 要求停下来告诉人', async (t) => {
  const env = await start(t);
  await env.read();
  await person(env, `${ORIGINAL}人加的一行。\n`);
  const edit = { edits: [{ old: '丢字', new: '丢内容' }] };
  await env.read({ from: 1, to: 4 });
  assert.equal((await env.write(edit)).stale, true, '只读了一段');
  assert.doesNotMatch((await env.write(edit)).message, /停下来/);
  assert.match((await env.write(edit)).message, /停下来/);
  await env.read({ from: 1, to: 4 });
  await env.read({ from: 6 });
  assert.equal((await env.write(edit)).stale, true, '中间漏了第 5 行');
  await env.read({ from: 1, to: 4 });
  await env.read({ from: 5 });
  assert.equal((await env.write(edit)).written, true);
});

test('operation：写成的回答带 version、operation；同一编号再交回答原来的结果（原文已经换掉了也一样），同时发两次只写一次', async (t) => {
  const env = await start(t);
  await env.read();
  const input = { operation: 'md-1', edits: [{ old: '丢字', new: '丢内容' }] };
  const twice = await Promise.all([env.write(input), env.write(input)]);
  assert.deepEqual(twice.map((one) => [one.written, one.version, one.operation]), [[true, 2, 'md-1'], [true, 2, 'md-1']]);
  assert.equal((await env.buffer.snapshot(env.id)).version, 2);
  await person(env, `${await textNow(env)}人加的。\n`);
  const replayed = await env.write(input);
  assert.deepEqual([replayed.written, replayed.version, replayed.hash], [true, 2, twice[0].hash]);
  assert.ok((await textNow(env)).endsWith('人加的。\n'));
  await assert.rejects(env.write({ operation: 'md-1', edits: [{ old: '丢内容', new: 'x' }] }), { code: 'operation_reused' });
  await assert.rejects(env.write({ operation: '../x', edits: input.edits }), { code: 'invalid' });
});

test('别的格式、工作目录之外的文件照样拒绝', async (t) => {
  const env = await start(t);
  await assert.rejects(env.tools.read({ file: 'board.board.json' }, 's1'), { code: 'not_board' });
  const other = await tempDir('coda-artifacts-other-');
  await writeFile(join(other, 'x.md'), 'x');
  await assert.rejects(env.tools.read({ file: join(other, 'x.md') }, 's1'), { code: 'outside_workspace' });
});

test('清单里的文档协议和 TEXT_PROTOCOL 一字不差；两个工具结构齐全、说明是中文', () => {
  assert.deepEqual(manifest.contributes.protocols.find((one) => one.name === TEXT_PROTOCOL.name), TEXT_PROTOCOL);
  assert.ok(manifest.contributes.protocolImplementations.includes(TEXT_PROTOCOL.name));
  assert.deepEqual(TEXT_PROTOCOL.permissions.use.operations, Object.keys(TEXT_PROTOCOL.operations));
  for (const operation of Object.values(TEXT_PROTOCOL.operations)) {
    assert.match(operation.description, /[\p{Script=Han}]/u);
    assert.deepEqual(operation.input.required, ['file']);
    assert.equal(operation.input.additionalProperties, false);
  }
});
