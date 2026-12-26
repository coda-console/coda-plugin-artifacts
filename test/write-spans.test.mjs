// 版本记录的一行带上写的人确切换了哪几处（`s`，plugin/lib/text/spans.mjs）：助手的 edits、文档页面上的打字、白板格子里的打字三条路都接到真实的缓冲层，
// 从 ops.jsonl 里读出来核对。说不清、对不上的不记，写入照常。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { createTextTools } from '../plugin/lib/text-tools.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { readOps, setup, waitFor } from './support/mock-coda.mjs';
import { fakeEditor } from './support/sync-world.mjs';
import { SERVICE, start as startBoard } from './support/view-db.mjs';

const DOC = '# 安排\n\n哈哈哈，我们周五发布。\n\n别的不动。\n';

async function start(t, content = DOC) {
  const env = await setup();
  await writeFile(join(env.workspace, 'notes.md'), content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
  const last = async () => (await readOps(env.state, id)).at(-1);
  const write = (text, s) => buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text }, ...(s === undefined ? {} : { s }) }], { actor: 'person', session: 's1' });
  return { ...env, buffer, comments, id, last, write };
}

/** 文档页面这一侧：真的同步核心，编辑器是假的。`type(from, to, 换上的字)` 像人打字。 */
async function page(t, env) {
  const handler = filesHandler(env.buffer, env.comments, env.state);
  const real = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => handler(new Request(`http://service/${String(input).slice(`${SERVICE}files/`.length)}`, init), { caller: { local: true } });
  const text = connectText({ id: env.id, session: 's1', path: TEXT_PATH, report: () => {} });
  const stop = await env.buffer.connect(env.id, {}, { send: (event) => text.take(event), end: () => {} });
  text.take({ type: 'snapshot', ...(await env.buffer.snapshot(env.id)) });
  t.after(() => { stop(); globalThis.fetch = real; });
  const editor = fakeEditor(env.raw ?? DOC);
  const binding = text.capability.attach(editor);
  const type = (from, to, insert) => {
    const was = editor.text();
    editor.replace(from, to, insert);
    binding.edited([[from, to, insert.length]], () => was);
  };
  return { editor, binding, type };
}

test('页面不说、说错、样子不对，写入照常，只是不记', async (t) => {
  const env = await start(t);
  const next = DOC.replace('周五', '周六');
  const at = DOC.indexOf('五');
  await env.write(next, [[at, at + 1, 1]]);
  assert.deepEqual((await env.last()).s, [[at, at + 1, 1]]);
  for (const wrong of [undefined, null, 'x', [], [[0, 1, 1]], [[at, at + 1]], [[at, at + 1, -1]], [[at + 1, at, 1]], [[at, at + 1, 9]]]) {
    const { v } = await env.last();
    await env.write(v % 2 ? next : DOC, wrong);
    const line = await env.last();
    assert.equal(line.v, v + 1);
    assert.equal('s' in line, false, JSON.stringify(wrong));
  }
});

test('助手用 edits 改：换了哪几处记进版本记录；整份重写不记', async (t) => {
  const env = await start(t, DOC.replaceAll('\n', '\r\n'));
  const tools = createTextTools({ host: env.mock.host, buffer: env.buffer, comments: env.comments });
  const call = (input) => tools.write({ file: 'notes.md', ...input }, 's1');
  await tools.read({ file: 'notes.md' }, 's1');
  const said = await call({ edits: [{ old: '周五', new: '下周一' }, { old: '别的不动。', new: '' }] });
  assert.equal(said.written, true, JSON.stringify(said));
  const line = await env.last();
  assert.deepEqual(line.s, [[DOC.indexOf('周五'), DOC.indexOf('周五') + 2, 3], [DOC.indexOf('别的'), DOC.indexOf('别的') + 5, 0]], '坐标把换行都当 \\n');
  const { hash } = await tools.read({ file: 'notes.md' }, 's1');
  await call({ content: '# 重来\n', hash });
  assert.equal('s' in (await env.last()), false);
});

test('文档页面打字：几笔合成一次写入，一样的字里打的是哪一个也说得准', async (t) => {
  const env = await start(t);
  const { type, binding } = await page(t, env);
  const at = DOC.indexOf('哈哈哈');
  type(at + 1, at + 1, '哈');
  type(at + 2, at + 2, '哈');
  type(DOC.indexOf('别的') + 2, DOC.indexOf('别的') + 4, '');
  binding.flush();
  await waitFor(async () => (await env.last())?.op === 'set');
  assert.deepEqual((await env.last()).s, [[at + 1, at + 1, 2], [DOC.indexOf('别的'), DOC.indexOf('别的') + 2, 0]]);
});

test('文档页面打字：没说是哪几处的那一笔掺进来，这一次不记，下一次照记', async (t) => {
  const env = await start(t);
  const { editor, type, binding } = await page(t, env);
  type(0, 0, '一');
  editor.replace(1, 1, '二');
  binding.edited();
  binding.flush();
  await waitFor(async () => (await env.last())?.after.text.startsWith('一二'));
  assert.equal('s' in (await env.last()), false);
  type(0, 1, '');
  binding.flush();
  await waitFor(async () => (await env.last())?.after.text.startsWith('二'));
  assert.deepEqual((await env.last()).s, [[0, 1, 0]]);
});

test('白板格子里打字：照光标说准是哪几个字；一次写入动了两处、或字和说的不一样，不记', async (t) => {
  const { state, id, db } = await startBoard(t);
  const path = 'elements/e3';
  const before = (await db.capability.get(path)).text;
  assert.equal(typeof before, 'string');
  const last = async () => (await readOps(state, id)).at(-1);
  const drawn = `${before}啊`;
  db.capability.typed({ path, part: 'text', before, after: `${drawn}`, caret: drawn.length });
  db.capability.typed({ path, part: 'text', before: drawn, after: `${drawn}啊`, caret: before.length + 1 });
  await db.capability.write([{ op: 'update', path, patch: { text: `${drawn}啊` } }]);
  assert.deepEqual((await last()).s, [[before.length, before.length, 2]]);
  db.capability.typed({ path, part: 'text', before: `${drawn}啊`, after: before, caret: before.length });
  await db.capability.write([{ op: 'update', path, patch: { text: `${before}呀` } }]);
  assert.equal('s' in (await last()), false);
  await db.capability.write([{ op: 'update', path, patch: { text: before } }]);
  assert.equal('s' in (await last()), false, '说过的只跟着那一次写入');
});
