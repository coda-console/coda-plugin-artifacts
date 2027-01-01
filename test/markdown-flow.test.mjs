// Markdown 走通整条路：真的模块（main.mjs 装配，只有宿主是假的），生产里的格式登记，不另外 registerFormat。
// 人这一侧走 files 服务的路由，助手走清单里登记成工具的读、写和批注工具。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { request, setup, toolName } from './support/mock-coda.mjs';
import { learned } from './support/items.mjs';

const NAME = 'notes.md';
const PATH = 'text/body';
const ORIGINAL = '# 方案\n\n## 现状\n整份覆盖会丢字。\n\n## 做法\n写之前核对版本。\n';

async function start(t) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, ORIGINAL);
  await main.activate(env.mock.coda);
  const { buffer } = main;
  t.after(() => buffer.close().catch(() => {}));
  // 人（视图）问 files、boards 服务。
  const svc = async (method, path, body, service = 'files') => {
    const response = await request(env.mock.services.get(service), method, path, body);
    return { status: response.status, body: await response.json() };
  };
  // 助手调工具。
  const agent = (kind, operation, input) => env.mock.invoke(kind, operation, { file: NAME, ...input }, 's1');
  return {
    ...env, file, buffer, svc, agent,
    read: (input = {}) => agent(TEXT_KIND, 'read', input),
    write: (input) => agent(TEXT_KIND, 'write', input),
    artifact: (operation, input = {}) => agent(ARTIFACT_KIND, operation, input),
  };
}

test('助手读，人同时打字，助手的写回 stale；读一段不算重读，读全了才写得成，两边的字都在', async (t) => {
  const env = await start(t);
  assert.deepEqual(env.mock.records.get(TEXT_KIND), [{ key: 'texts', spec: { name: '文档' }, status: {} }]);

  // 打开入口：列得出；不说要哪种格式时只收白板，说了才打得开文档。
  const listed = await env.svc('POST', '/files', { session: 's1' }, 'boards');
  assert.ok(listed.body.groups.flatMap((group) => group.files).some((one) => one.path === NAME));
  const refused = await env.svc('POST', '/open', { session: 's1', path: NAME });
  assert.deepEqual([refused.status, refused.body.error.code], [400, 'not_board']);
  const opened = await env.svc('POST', '/open', { session: 's1', path: NAME, format: 'markdown' });
  assert.equal(opened.status, 200);
  const { id } = opened.body;

  const first = await env.read();
  const typed = ORIGINAL.replace('整份覆盖会丢字。', '整份覆盖会丢字，人补的半句。');
  const person = await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'set', path: PATH, data: { text: typed }, ifMatch: first.hash }] });
  assert.equal(person.status, 200);

  const edits = [{ old: '写之前核对版本。', new: '写之前按整份依据核对版本。' }];
  const stale = await env.write({ edits });
  assert.deepEqual([stale.written, stale.stale, stale.basis.version, stale.version], [false, true, 1, 2]);
  assert.equal(stale.changeNotice.others[0].actor, 'person');

  // 只读要改的那一段不建立依据。
  const part = await env.read({ from: 6, to: 7 });
  assert.equal(part.text, '6\t## 做法\n7\t写之前核对版本。');
  assert.equal((await env.write({ edits })).stale, true);

  await env.read();
  const done = await env.write({ edits });
  assert.equal(done.written, true);
  await env.buffer.flush(id);
  assert.equal(await readFile(env.file, 'utf8'), typed.replace('写之前核对版本。', '写之前按整份依据核对版本。'));
});

test('人把批注交给助手 → 附注教它用读写工具 → 带条目写 → 归到那一条 → 版本看得出谁改了什么 → 回到这条之前', async (t) => {
  const env = await start(t);
  const { id } = (await env.svc('POST', '/open', { session: 's1', path: NAME, format: 'markdown' })).body;
  const quote = '写之前核对版本。';
  const at = ORIGINAL.indexOf(quote);
  const created = await env.svc('POST', `/files/${id}/comments/create`, { anchor: '', label: quote, location: { text: makeAnchor(ORIGINAL, at, at + quote.length) }, text: '这句说具体点' });
  const thread = created.body.thread.id;
  assert.equal((await env.svc('POST', `/files/${id}/comments/send`, { thread, session: 's1' })).status, 200);

  assert.equal(env.mock.told.length, 1);
  const letter = await learned(env);
  assert.ok(letter.includes(`[Coda Artifacts 批注 ${thread}#1]`));
  assert.ok(letter.includes(`${toolName(TEXT_KIND, 'read')} 读`) && letter.includes(toolName(TEXT_KIND, 'write')), letter);
  assert.ok(!letter.includes('直接改文件里的文字'));
  const place = `${NAME}@1#text/body[${at}:${at + quote.length}]「${quote}」`;
  assert.ok(letter.includes(`锚点：${place}；第 7 行`), letter);

  const item = `${thread}#1`;
  const full = await env.artifact('threads', { thread: item });
  assert.deepEqual(full.thread.places, [{ at: place, note: '第 7 行', firstAt: place }]);
  const seen = await env.read();
  // 人在另一处接着打字：这是这一条开始之前的最后一版。
  const typed = ORIGINAL.replace('## 现状', '## 现状（人改的标题）');
  await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'set', path: PATH, data: { text: typed }, ifMatch: seen.hash }] });
  await env.read();
  const written = await env.write({ item, edits: [{ old: quote, new: '写之前核对整份依据，对不上就不写。' }] });
  assert.deepEqual([written.written, written.item, written.anchor.places], [true, item, [{ at: `${NAME}@3#text/body[${typed.indexOf(quote)}:${typed.indexOf(quote) + 17}]「写之前核对整份依据，对不上就不写。」`, note: `第 7 行；原来说的是「${quote}」` }]]);
  const reported = await env.artifact('reply', { thread: item, text: '改好了', result: 'done' });
  assert.equal(reported.thread.messages.at(-1).text, '改好了');

  const { versions } = await env.artifact('versions');
  assert.deepEqual(versions.map((one) => [one.version, one.actor, one.item ?? null, one.lines ?? null]).slice(0, 2), [
    [3, 'agent', item, { added: 1, removed: 1 }],
    [2, 'person', null, { added: 1, removed: 1 }],
  ]);
  assert.deepEqual(versions[0].headings, ['做法']);

  const { items } = (await env.svc('GET', `/files/${id}/items`)).body;
  const entry = items.find((one) => one.item === item);
  assert.deepEqual([entry.state, entry.before], ['done', 2]);
  const restored = await env.svc('POST', `/files/${id}/history/restore`, { session: 's1', version: entry.before, current: 3 });
  assert.equal(restored.status, 200);
  await env.buffer.flush(id);
  // 退掉的只是这一条的改动，人在它开始之前打的字还在。
  assert.equal(await readFile(env.file, 'utf8'), typed);
});
