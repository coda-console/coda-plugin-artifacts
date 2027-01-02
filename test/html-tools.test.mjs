// 网页走通整条路：真的模块（main.mjs 装配，只有宿主是假的），助手走登记成工具的读、写和批注工具；锚怎么跟、存不存、怎么说给助手。
import assert from 'node:assert/strict';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { recentFiles } from '../plugin/lib/boards.mjs';
import { listFiles } from '../plugin/lib/find-files.mjs';
import { anchorOf, findAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { setup } from './support/mock-coda.mjs';
import { learned } from './support/items.mjs';

const NAME = 'index.html';
const card = (title, body) => `  <article class="card">\n    <h3>${title}</h3>\n    <p>${body}</p>\n    <button>了解</button>\n  </article>\n`;
const pageWith = (...cards) => `<!doctype html>\n<title>定价</title>\n<h1>选一个方案</h1>\n<div class="cards">\n${cards.join('')}</div>\n<a class="cta" href="#buy">立即购买</a>\n`;
const PAGE = pageWith(card('个人版', '一个人用，随时能退。'), card('团队版', '十个人以内，共用一份账单。'));

async function start(t, content = PAGE) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  await main.activate(env.mock.coda);
  const { buffer, comments } = main;
  t.after(() => buffer.close().catch(() => {}));
  const call = (kind, operation, input) => env.mock.invoke(kind, operation, { file: NAME, ...input }, 's1');
  const { id } = await buffer.open({ session: 's1', path: NAME });
  const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
  return {
    ...env, id, file, buffer, comments, now,
    read: (input = {}) => call(TEXT_KIND, 'read', input),
    write: (input) => call(TEXT_KIND, 'write', input),
    artifact: (operation, input = {}) => call(ARTIFACT_KIND, operation, input),
    /** 人在第 `times` 个 `tag` 上留一条批注。 */
    async on(tag, times = 1, options = {}) {
      const text = await now();
      const one = pageOf(text).byTag.get(tag)[times - 1];
      return comments.create(id, { anchor: '', label: tag, location: anchorOf(text, one.n, options), text: '改一下' });
    },
    async found(thread) {
      const { location } = await comments.thread(id, thread.id);
      const { sure, element } = findAnchor(await now(), location);
      return { sure, location, words: element?.words ?? null };
    },
  };
}

test('读、改、报结果、看版本：和文档一样的工具，按路径认出是网页', async (t) => {
  const env = await start(t);
  const thread = await env.on('a');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const letter = await learned(env);
  assert.equal(letter.match(/锚点[^\\\n]*/)[0], '锚点：index.html@1#dom/n11「立即购买」；第 16 行 <a>；标签 a');
  assert.match(letter, /要改网页：先用 \S*text_read 读/);
  // 没说想自己调的批注，只带一句网页能给面板，不催。
  assert.doesNotMatch(letter, /人想要一块能自己调的面板/);
  const read = await env.read();
  assert.deepEqual([read.totalLines, read.eol, read.text.split('\n')[15]], [16, 'lf', '16\t<a class="cta" href="#buy">立即购买</a>']);
  const done = await env.write({ item: thread.id, edits: [{ old: '立即购买', new: '马上开通' }] });
  assert.deepEqual([done.written, done.item, done.anchor], [true, `${thread.id}#1`, { places: [{ at: 'index.html@2#dom/n11「马上开通」', note: '第 16 行 <a>' }] }]);
  assert.equal((await env.found(thread)).words, '马上开通');
  const { versions } = await env.artifact('versions');
  assert.ok(versions.some((one) => one.item === `${thread.id}#1` && one.lines.added === 1 && one.headings.includes('团队版')), JSON.stringify(versions));
  const { threads } = await env.artifact('threads');
  assert.deepEqual(threads[0].places, [{ at: 'index.html@2#dom/n11「马上开通」', note: '第 16 行 <a>' }]);
  const { version } = done;
  const old = await env.artifact('versions', { version: version - 1, full: true });
  assert.equal(old.text, PAGE);
  assert.deepEqual((await env.artifact('compare', { from: version - 1, to: version })).hunks[0].added, ['<a class="cta" href="#buy">马上开通</a>']);
  await env.artifact('restore', { version: version - 1, current: version });
  assert.equal(await env.now(), PAGE);
  assert.equal((await env.found(thread)).words, '立即购买');
});

test('一行超过 6 万字的网页：读到末尾后局部替换写得成，整份重写不收', async (t) => {
  const env = await start(t, `<h1>图</h1>\n<img alt="${'长 '.repeat(35_000)}">\n<p>说明</p>\n`);
  assert.equal((await env.read()).next, 2);
  const second = await env.read({ from: 2 });
  assert.deepEqual([second.next, /这一行太长，截断了/.test(second.text)], [3, true]);
  const { hash } = await env.read({ from: 3 });
  assert.match((await env.write({ content: '<h1>图</h1>', hash })).message, /不能整份重写/);
  assert.equal((await env.write({ edits: [{ old: '说明', new: '图注' }] })).written, true);
});

test('改动碰到别的批注：在结果里列出，锚不动；没碰到的不改账', async (t) => {
  const env = await start(t);
  const [title, other] = [await env.on('h3', 2), await env.on('button', 1)];
  const before = (await env.found(other)).location;
  await env.read();
  const done = await env.write({ edits: [{ old: '团队版', new: '团队版（推荐）' }] });
  assert.deepEqual(done.touchedAnchors, [{ thread: title.id, places: [{ at: 'index.html@2#dom/n8「团队版（推荐）」', note: '第 11 行 <h3>' }] }]);
  assert.equal(done.anchor, undefined);
  assert.deepEqual((await env.found(other)).location, before);
  const gone = await env.write({ edits: [{ old: card('团队版（推荐）', '十个人以内，共用一份账单。'), new: '' }] });
  assert.deepEqual(gone.touchedAnchors, [{ thread: title.id, places: [{ at: 'index.html@1#dom/n8「团队版」', note: '原来是 <h3>「团队版（推荐）」', gone: true }] }]);
});

test('一字不差的几张里删掉第一张：知道删的是哪一段，第二张上的批注换成新的锚，仍是准的；不换就认不准了', async (t) => {
  const same = card('版本', '一样。');
  const env = await start(t, pageWith(same, same).replace('立即购买', '买'));
  const second = await env.on('article', 2);
  const first = await env.on('article', 1);
  await env.read();
  const text = await env.now();
  const old = text.slice(text.indexOf('<div class="cards">'), text.indexOf('<article', text.indexOf('<article') + 1));
  const done = await env.write({ edits: [{ old, new: '<div class="cards">\n  ' }] });
  assert.equal(done.written, true);
  const kept = await env.found(second);
  assert.deepEqual([kept.sure, kept.location.element.same], ['exact', undefined]);
  assert.deepEqual(done.touchedAnchors.map((one) => one.thread), [first.id]);
  assert.notEqual((await env.found(first)).sure, 'exact');
});

test('脚本画出来的那几个字：自己这一条照样跟着它的祖先走；别人改过祖先外面的也提醒（不知道出自哪段源码）', async (t) => {
  const env = await start(t, `${PAGE}<div id="app"></div>\n<script>app.textContent = '季度' + '报表'</script>\n`);
  const thread = await env.on('div', 2, { seen: { words: '季度报表', trail: [['p', 0, 1]] } });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.ok((await learned(env)).includes(`锚点：${thread.id}:1；是脚本画的「季度报表」；装着它的 <div> 在第 ${PAGE.split('\n').length} 行；标签 div`), '一行写不成的写第几处');
  await env.read();
  const done = await env.write({ item: thread.id, edits: [{ old: "'报表'", new: "'汇总'" }] });
  assert.deepEqual(done.anchor, { places: [{ at: `${thread.id}:1`, note: `是脚本画的「季度报表」；装着它的 <div> 在第 ${PAGE.split('\n').length} 行` }] });
  await env.buffer.write(env.id, [{ op: 'set', path: 'text/body', data: { text: (await env.now()).replace('选一个', '挑一个') } }], { actor: 'person', session: 's1' });
  const { anchorNotice } = await env.artifact('threads', { thread: thread.id });
  assert.equal(anchorNotice.total, 1);
});

test('锚点提示：人改了别处不提，改到这个元素里才提', async (t) => {
  const env = await start(t);
  const thread = await env.on('article', 2);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const person = async (from, to) => env.buffer.write(env.id, [{ op: 'set', path: 'text/body', data: { text: (await env.now()).replace(from, to) } }], { actor: 'person', session: 's1' });
  await person('<h1>', '<p>新的一段</p>\n<h1>');
  await person('随时能退', '七天能退');
  assert.equal('anchorNotice' in await env.artifact('threads', { thread: thread.id }), false);
  await person('共用一份', '各付一份');
  assert.equal((await env.artifact('threads', { thread: thread.id })).anchorNotice.total, 1);
});

test('面板：at 是页面里恰好出现一次的一小段原文；对不上、写错的当场退回，什么都不记', async (t) => {
  const env = await start(t);
  const panel = { title: '字号', controls: [{ id: 'size', label: '字号', kind: 'slider', min: 12, max: 40, value: 16 }], compute: `function (inputs, artifact, kit) { return []; }` };
  const nothing = async () => assert.deepEqual((await env.comments.list(env.id)).threads, []);
  await assert.rejects(env.artifact('propose', { ...panel, at: '没有这几个字' }), { code: 'not_found' });
  await assert.rejects(env.artifact('propose', { ...panel, at: '了解' }), (error) => /出现/.test(error.message));
  await assert.rejects(env.artifact('propose', { ...panel, at: '立即购买', compute: 'function (' }), (error) => /compute/.test(error.message) && /技能 html 的 references\/tweak-panel\.md/.test(error.message));
  await nothing();
  const made = await env.artifact('propose', { ...panel, at: '立即购买', say: '拖一下看看' });
  assert.ok(made.proposal && made.thread);
  const [thread] = (await env.comments.list(env.id)).threads;
  assert.equal(thread.id, made.thread);
  assert.equal(await readFile(env.file, 'utf8'), PAGE);
});

test('人想要面板的批注：附注里带上网页面板怎么给', async (t) => {
  const env = await start(t);
  const at = anchorOf(PAGE, pageOf(PAGE).byTag.get('a')[0].n);
  const thread = await env.comments.create(env.id, { anchor: '', label: 'a', location: at, text: '我想自己调', wants: 'panel', session: 's1' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.match(await learned(env), /人想要一块能自己调的面板/);
  assert.match(await learned(env), /kit 改样式和字（写法见技能 html 的 references\/tweak-panel\.md）/);
});

test('「全部文件」、最近改过的里有网页；白板的工具不收它', async (t) => {
  const env = await start(t);
  await writeFile(join(env.workspace, 'a.md'), '# 一\n');
  assert.deepEqual((await listFiles(env.workspace)).files.map((one) => one.path), ['a.md', 'board.board.json', NAME]);
  assert.deepEqual((await recentFiles(env.state, await realpath(env.workspace))).map((one) => one.path), [NAME]);
  await assert.rejects(env.mock.invoke(ARTIFACT_KIND, 'read', { file: NAME }, 's1'), { code: 'not_board', message: '文档和网页用 coda-artifacts_text_read' });
  await assert.rejects(env.mock.invoke(TEXT_KIND, 'read', { file: 'a.txt' }, 's1'), (error) => error.code === 'not_board' && /只能打开 \.md、\.html、\.htm 文件/.test(error.message));
  assert.equal(await readFile(env.file, 'utf8'), PAGE);
});

test('内嵌着一张几 MB 图的网页：助手读得到，图折成一小截；照占位改旁边的字，图原样', async (t) => {
  const image = 'iVBORw0K'.repeat(750_000); // 6 MB，上限是 8 MB
  const content = `<!doctype html>\n<title>图</title>\n<p>前</p>\n<img src="data:image/png;base64,${image}">\n<p>后</p>\n`;
  const { read, write, now } = await start(t, content);
  const { text } = await read();
  const [mark] = text.match(/⟦省略:[^⟧]+⟧/);
  assert.ok(text.length < 1000, `折完还有 ${text.length} 字`);
  const out = await write({ edits: [{ old: `${mark}">\n<p>后</p>`, new: `${mark}">\n<p>之后</p>` }] });
  assert.equal(out.written, true, out.message);
  assert.equal(await now(), content.replace('<p>后</p>', '<p>之后</p>'));
});
