// Markdown 适配器（plugin/lib/formats/markdown.mjs）经缓冲层、版本和批注：逐字节保真、拒绝非 UTF-8、外部改动的三方合并、版本摘要和比较。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer, documentHash } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { MAX_FILE_BYTES, TEXT_PATH, headings, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { linesOf } from '../plugin/lib/place.mjs';
import { groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { wordsSpot } from '../plugin/lib/formats/text-places.mjs';
import { applyEdits } from '../plugin/lib/text/edits.mjs';
import { spansOf } from '../plugin/lib/text/spans.mjs';
import { mockCoda, readOps, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.md';
const ORIGINAL = '# 方案\n\n## 现状\n第一句。\n\n## 做法\n第二句。\n';

async function textEnv(content = ORIGINAL) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, NAME);
  await writeFile(file, content);
  return { workspace, state, file, mock: mockCoda({ state, threads: { s1: workspaceOf(workspace) } }) };
}
async function start(t, content, env) {
  env ??= await textEnv(content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: NAME });
  return { ...env, buffer, id };
}
const doc = async (env) => (await env.buffer.snapshot(env.id)).documents.find((one) => one.path === TEXT_PATH);
const textNow = async (env) => (await doc(env)).data.text;
const put = (env, text, actor = 'person', ifMatch) => env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text }, ...(ifMatch ? { ifMatch } : {}) }], { actor, session: actor === 'person' ? 's1' : 's2' });
async function replaceExternally(file, content) {
  await writeFile(`${file}.external`, content);
  await rename(`${file}.external`, file);
}
const latest = async (env) => groupVersions(await readHistory(env.state, env.id))[0];

test('保真：各种换行、BOM、制表符、行尾空格、有没有末尾换行——打开不改文件；改了再改回来写出的字节和原来一样', async (t) => {
  const samples = [
    '', '\n', '\n\n\n', 'a', '甲\r\n乙\n丙\r\n', '\uFEFF# 题\r\n\t缩进  \r\n', '\uFEFF', '\uFEFF\uFEFF两个 BOM\n', '\uFEFF\uFEFF', '只有单独回车\r的一行', 'nul\u0000字符\n',
    `${'长'.repeat(20_000)}😀👨‍👩‍👧\n`, 'U+FFFD 本来就是合法的字：\uFFFD\n',
  ];
  for (const sample of samples) {
    const env = await start(t, sample);
    const bytes = Buffer.from(sample);
    assert.ok((await readFile(env.file)).equals(bytes), '打开不改文件');
    const text = await textNow(env);
    assert.equal(text, sample.replace(/^\uFEFF+/, ''));
    await put(env, `${text}临时`);
    await env.buffer.flush(env.id);
    await put(env, text);
    await env.buffer.flush(env.id);
    assert.ok((await readFile(env.file)).equals(bytes), JSON.stringify(sample.slice(0, 40)));
    await env.buffer.close();
  }
});

test('保真（随机）：任意换行和字符的文件，写回标记之后重新载入、快照重放都是同样的文字', async (t) => {
  const r = random(7);
  const parts = ['甲', 'a', ' ', '\t', '\n', '\r\n', '\r', '😀', '#', '"', '\\', '\uFEFF', '\u2028'];
  for (let round = 0; round < 15; round += 1) {
    const sample = Array.from({ length: r.int(round % 5 === 0 ? 3000 : 60) }, () => r.pick(parts)).join('');
    const env = await start(t, sample);
    await put(env, `尾${await textNow(env)}`);
    await put(env, sample.replace(/^\uFEFF+/, ''));
    await env.buffer.flush(env.id);
    assert.ok((await readFile(env.file)).equals(Buffer.from(sample)), JSON.stringify(sample));
    const history = await readHistory(env.state, env.id);
    assert.equal((await stateAt(env.state, env.id, history.head, history)).get(TEXT_PATH).text, await textNow(env));
    await env.buffer.close();
  }
});

test('开头叠了两个 BOM：外部改了后面的行、合并写回之后，字节和外部写的一样', async (t) => {
  const env = await start(t, `\uFEFF\uFEFF${ORIGINAL}`);
  const external = Buffer.from(`\uFEFF\uFEFF${ORIGINAL.replace('第二句', '第三句')}`);
  await replaceExternally(env.file, external);
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await env.buffer.flush(env.id);
  assert.ok((await readFile(env.file)).equals(external));
  await put(env, `\uFEFF${await textNow(env)}`);
  await env.buffer.flush(env.id);
  assert.ok((await readFile(env.file)).equals(external), '写进来的文字开头带的 BOM 不叠上去');
});

test('不是 UTF-8 的拒绝打开并写明原因，原文件不动；打开后被别的程序改成非 UTF-8 就先不写进文件，改回来再继续', async (t) => {
  for (const [bytes, why] of [[Buffer.from([0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4]), /不是 UTF-8 编码，没有打开/], [Buffer.from('\uFEFF# x', 'utf16le'), /看起来是 UTF-16/]]) {
    const env = await textEnv(bytes);
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
    await assert.rejects(buffer.open({ session: 's1', path: NAME }), { code: 'bad_file', message: why });
    assert.ok((await readFile(env.file)).equals(bytes));
    await buffer.close();
  }
  const env = await start(t);
  await put(env, '还没写回的\n');
  const gbk = Buffer.from([0xd6, 0xd0, 0x0a]);
  await replaceExternally(env.file, gbk);
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await env.buffer.flush(env.id);
  assert.equal((await env.buffer.snapshot(env.id)).problem.code, 'bad_file');
  assert.ok((await readFile(env.file)).equals(gbk), '没有覆盖');
  // 助手的写入先以磁盘为准（checkDisk），文件读不了就什么也不写。
  await assert.rejects(env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text: 'x\n' } }], { actor: 'agent', session: 's2', checkDisk: true }), { code: 'bad_file' });
  await replaceExternally(env.file, ORIGINAL);
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await env.buffer.flush(env.id);
  assert.equal(await readFile(env.file, 'utf8'), '还没写回的\n');
});

test('超过大小上限的文件不打开；写进来超限、带半个代理对的整批拒绝', async (t) => {
  const big = await textEnv('x'.repeat(MAX_FILE_BYTES + 1));
  const buffer = createBuffer({ host: big.mock.host, state: big.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  await assert.rejects(buffer.open({ session: 's1', path: NAME }), { code: 'bad_file', message: /超过 2048 KB/ });
  const env = await start(t);
  await assert.rejects(put(env, 'x'.repeat(MAX_FILE_BYTES + 1)), { code: 'invalid' });
  await assert.rejects(put(env, '半个\ud83d'), { code: 'invalid', message: /不成对的代理字符/ });
  assert.equal(await textNow(env), ORIGINAL);
});

test('外部改动碰上没写回的改动：不重叠的两边都在、写回文件；版本记的是外部那部分', async (t) => {
  const env = await start(t);
  await put(env, ORIGINAL.replace('第一句。', '第一句，人改的。'));
  await replaceExternally(env.file, ORIGINAL.replace('第二句。', '第二句，外部改的。'));
  await env.buffer.snapshot(env.id, { checkDisk: true });
  const merged = ORIGINAL.replace('第一句。', '第一句，人改的。').replace('第二句。', '第二句，外部改的。');
  assert.equal(await textNow(env), merged);
  await env.buffer.flush(env.id);
  assert.equal(await readFile(env.file, 'utf8'), merged);
  assert.equal((await readOps(env.state, env.id)).filter((line) => line.type === 'conflict').length, 0);
  assert.deepEqual([(await latest(env)).actor, (await latest(env)).lines], ['external', { added: 1, removed: 1 }]);
});

test('同一处两边都改了：以文件为准并记冲突；内存那份没丢——冲突记录里有整份，版本里也能恢复回来', async (t) => {
  const env = await start(t);
  const events = [];
  await env.buffer.connect(env.id, {}, { send: (event) => events.push(event), end() {} });
  const mine = ORIGINAL.replace('第一句。', '第一句改成甲。').replace('第二句。', '第二句没冲突。');
  await put(env, mine);
  const theirs = ORIGINAL.replace('第一句。', '第一句改成乙。');
  await replaceExternally(env.file, theirs);
  await env.buffer.snapshot(env.id, { checkDisk: true });
  assert.equal(await textNow(env), theirs.replace('第二句。', '第二句没冲突。'), '冲突处用文件的，别处两边都在');
  await waitFor(() => events.some((event) => event.type === 'conflict'), '冲突事件');
  const [conflict] = (await readOps(env.state, env.id)).filter((line) => line.type === 'conflict');
  assert.equal(conflict.mine.text, mine);
  await env.buffer.restore(env.id, { version: 2, actor: 'person', session: 's1' });
  assert.equal(await textNow(env), mine);
});

test('版本摘要：改了几行、在哪几个标题下；同一行连着改几版只算一行，改了又改回不算；旧内容再大也算得出', async (t) => {
  const filler = `${'填充内容。\n'.repeat(2000)}`;
  const env = await start(t, `${ORIGINAL}\n## 附录\n${filler}`);
  assert.deepEqual([(await latest(env)).lines.removed, (await latest(env)).headings], [0, ['方案', '现状', '做法', '附录']], '载入版本');
  let text = await textNow(env);
  for (const next of ['第一', '第一句', '第一句又改了']) {
    text = text.replace(/^第一.*$/m, next);
    await put(env, text);
  }
  text = text.replace('第二句。', '第二句。\n多一行。');
  await put(env, text);
  const group = await latest(env);
  assert.deepEqual([group.from, group.version, group.changed, group.lines, group.headings], [2, 5, true, { added: 2, removed: 1 }, ['现状', '做法']]);
  await put(env, text.replace('多一行。\n', ''), 'agent');
  const removed = await latest(env);
  assert.deepEqual([removed.actor, removed.lines, removed.headings], ['agent', { added: 0, removed: 1 }, ['做法']]);
  // 记录里只有指纹，不再存一份文字。
  const line = (await readOps(env.state, env.id)).findLast((entry) => entry.note);
  assert.ok(JSON.stringify(line.note).length < 200, JSON.stringify(line.note));
  assert.deepEqual(markdownFormat.summarize([{ path: TEXT_PATH, op: 'edited' }]), { changed: true }, '改动告知只给路径时只说改没改');
});

test('标题：代码块和开头元数据里的 # 不算，下划线式标题认得', () => {
  const text = '---\ntitle: x\n# 不是\n---\n# 一\n```sh\n# 不是\n```\n二\n===\n正文\n\n三\n---\n~~~~\n## 不是\n~~~~\n## 四 ##\n';
  assert.deepEqual(headings(text).titles.map((one) => [one.level, one.text]), [[1, '一'], [1, '二'], [2, '三'], [2, '四']]);
});

test('读某一版和两版比较：摘要给大纲，full 给原文；比较给按行的差异和所在标题，太长截断并说明', async (t) => {
  const env = await start(t);
  await put(env, ORIGINAL.replace('第二句。', '第二句改了。'));
  const versions = async (v) => stateAt(env.state, env.id, v);
  assert.deepEqual(markdownFormat.versionForAgent(await versions(1), { full: true }), { text: ORIGINAL });
  assert.deepEqual(markdownFormat.versionForAgent(await versions(1), { full: false }), {
    lines: 7, bytes: Buffer.byteLength(ORIGINAL), outline: [{ line: 1, level: 1, text: '方案' }, { line: 3, level: 2, text: '现状' }, { line: 6, level: 2, text: '做法' }],
  });
  assert.deepEqual(markdownFormat.compareForAgent(await versions(1), await versions(2)), {
    added: 1, removed: 1, hunks: [{ from: 7, to: 7, heading: '做法', removed: ['第二句。'], added: ['第二句改了。'] }],
  });
  const of = (text) => new Map([[TEXT_PATH, { text }]]);
  const long = markdownFormat.compareForAgent(of(''), of(Array.from({ length: 1000 }, (_, i) => `行 ${i}`).join('\n')));
  assert.deepEqual([long.added, long.truncated, long.hunks[0].added.length], [1000, true, 200]);
  assert.match(long.message, /太长/);
  const wide = markdownFormat.compareForAgent(of('a'), of('宽'.repeat(5000)));
  assert.deepEqual([wide.truncated, wide.hunks[0].added[0].length], [true, 501]);
  assert.equal(markdownFormat.compareForAgent(of('a\nb\n'), of('a\r\nb')).note, '只有换行符或末尾换行不同');
});

test('两格长句子对调、写的人说了换哪两处：够长、全文只此一份的原话，搬到哪就认到哪，是准的（网页同样）', () => {
  const [a, b] = ['这一段字够长，全文只有一份。', '另一段字也够长，也只有一份。'];
  const row = (x, y) => `| ${x} | ${y} |\n| --- | --- |\n`;
  const { text, pieces } = applyEdits(row(a, b), [{ old: a, new: b }, { old: b, new: a }]);
  for (const words of [a, b]) {
    const at = row(a, b).indexOf(words);
    const { location } = wordsSpot(row(a, b), { start: at, end: at + words.length });
    const change = { path: TEXT_PATH, before: { text: row(a, b) }, after: { text }, s: spansOf(pieces), actor: 'agent' };
    const told = markdownFormat.tell(markdownFormat.follow(location, change).location, new Map([[TEXT_PATH, { text }]]));
    assert.deepEqual([told.words, told.sure, told.gone, told.blocks], [words, undefined, undefined, [`${text.indexOf(words)}:${text.indexOf(words) + words.length}`]]);
  }
});

test('批注：锚在一段文字上的，附注里写行号和引文；改掉了写原引文；锚点提示认整份和文字两种锚', async (t) => {
  const env = await start(t);
  const comments = createComments({ host: env.mock.host, state: env.state, buffer: env.buffer });
  const at = ORIGINAL.indexOf('第二句');
  const location = { text: makeAnchor(ORIGINAL, at, at + 3) };
  const thread = await comments.create(env.id, { anchor: '', label: '第二句', location, text: '这里说具体点' });
  await comments.send(env.id, thread.id, { session: 's1' });
  assert.match((await comments.withNote(env.id, structuredClone(await comments.thread(env.id, thread.id)), 1, 's1')).messages[0].pluginNote, /锚点：notes\.md@1#text\/body\[24:27\]「第二句」；第 7 行；标签 第二句/);
  const documents = new Map([[TEXT_PATH, { text: '全换了\n' }]]);
  assert.deepEqual(linesOf(markdownFormat, thread, { file: 'notes.md', v: 2, documents }), [{ note: '原来说的是「第二句」', gone: true }]);
  assert.deepEqual(markdownFormat.tell({ whole: true }, documents), { docs: [TEXT_PATH], moves: false, path: [] });
  assert.deepEqual([thread.location, { whole: true }, {}].map((one) => markdownFormat.tell(one).docs), [[TEXT_PATH], [TEXT_PATH], []]);
  assert.equal((await doc(env)).sha256, documentHash({ text: ORIGINAL }));
});
