// 宿主适配层的接缝：内核（缓冲层、批注）只认适配对象（plugin/lib/host/interface.mjs）。
// 这里不用 test/support/mock-coda.mjs，也不碰 Coda 的实现（lib/host/coda.mjs）：只手写一个最小的假适配对象，
// 跑通打开白板文件、带正确 ifMatch 的写、带错误 ifMatch 的冲突、一次批注投递。这三条路径要是还伸手去够适配对象没给的成员，这个测试就跑不通。
// 它只证明这三条路径；服务、工具、列会话等别的路径不在这里，由 test/host-coda.test.mjs 核对 Coda 实现、其余测试经假 coda 覆盖。
import './support/folder-watch.mjs'; // 盯目录换轻的：真盯要等系统服务答复，曾卡过几分钟
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBuffer, documentHash } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';

const SAMPLE = fileURLToPath(new URL('../plugin/fixtures/sample.board.json', import.meta.url));

/** 只给这三条路径真正读到的成员：会话的工作目录、投递、有没有某种能力、工具名。别的成员（状态目录、登记工具、视图、服务、列会话）一概不给，读到就抛错。 */
function fakeHost({ workspace }) {
  const told = [];
  const queried = [];
  const host = {
    async workspace(session) {
      queried.push(session);
      return session === 's1' ? { path: workspace, project: { id: 'p1', name: '示例项目' } } : null;
    },
    async wake(session, text, { id }) {
      told.push({ session, text, id });
      return { result: 'taken' };
    },
    can: () => false,
    toolName: (protocol, operation) => `fake:${protocol}:${operation}`,
  };
  // 内核要是去够没给的成员（比如宿主对象上的 query、tell、plugin），立刻抛错，不是悄悄得到 undefined。
  const strict = new Proxy(host, {
    get(target, key) {
      if (typeof key === 'string' && !(key in target)) throw new Error(`内核用到了适配对象没给的成员：${key}`);
      return Reflect.get(target, key);
    },
  });
  return { host: strict, told, queried };
}

async function start(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-seam-')));
  const workspace = join(root, 'ws');
  const stateDir = join(root, 'state');
  await Promise.all([mkdir(workspace), mkdir(stateDir)]);
  await copyFile(SAMPLE, join(workspace, 'board.board.json'));
  const fake = fakeHost({ workspace });
  const buffer = createBuffer({ host: fake.host, state: stateDir, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  // 先关缓冲层（有改动要写回），再删临时目录。
  t.after(async () => {
    await buffer.close();
    await rm(root, { recursive: true, force: true });
  });
  const comments = createComments({ host: fake.host, state: stateDir, buffer });
  return { ...fake, buffer, comments, workspace, stateDir };
}

test('打开白板文件：工作目录问适配对象；没有工作目录的会话（适配对象回答 null）拒绝', async (t) => {
  const { buffer, queried, workspace } = await start(t);
  const meta = await buffer.open({ session: 's1', path: 'board.board.json' });
  assert.equal(meta.path, 'board.board.json');
  assert.equal(meta.checkout, workspace);
  assert.deepEqual(meta.project, { id: 'p1', name: '示例项目' });
  assert.deepEqual(queried, ['s1']);
  await assert.rejects(buffer.open({ session: 's2', path: 'board.board.json' }), { code: 'no_workspace' });
});

test('写：带正确 ifMatch 的写生效；带错误 ifMatch 的整批拒绝（conflict），内存不动', async (t) => {
  const { buffer } = await start(t);
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const e3 = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3');
  assert.equal(e3.sha256, documentHash(e3.data));
  const receipt = await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '改过了' }, ifMatch: e3.sha256 }], { actor: 'agent', session: 's1' });
  assert.equal(receipt.documents['elements/e3'].text, '改过了');
  const after = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3');
  assert.equal(after.data.text, '改过了');
  // e3 的哈希已经变了：再拿旧哈希写就对不上。
  await assert.rejects(
    buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '不该写进去' }, ifMatch: e3.sha256 }], { actor: 'agent', session: 's1' }),
    (error) => error.code === 'conflict' && error.paths.length === 1 && error.paths[0].path === 'elements/e3' && error.paths[0].expected === e3.sha256,
  );
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data.text, '改过了');
});

test('批注投递：经适配对象的 wake 送到会话，文字和附注里的工具名来自适配对象的 toolName', async (t) => {
  const { buffer, comments, told } = await start(t);
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const thread = await comments.create(id, { anchor: '#wb-e3', label: 'Shape "e3"', location: { x: 1, y: 2, ids: ['e3'] }, text: '这里改成红色' });
  const sent = await comments.send(id, thread.id, { session: 's1' });
  assert.deepEqual(sent.agent, { status: 'delivered' });
  assert.equal(told.length, 1);
  assert.equal(told[0].session, 's1');
  assert.ok(told[0].text.includes(thread.id));
  assert.ok(told[0].text.includes(`先用 fake:${ARTIFACT_KIND}:threads 读这一条`), '读用哪个工具：来自适配对象');
  assert.ok(told[0].text.includes(`${thread.id}#1`), '条目编号');
  const { messages: [{ pluginNote }] } = await comments.withNote(id, structuredClone(await comments.thread(id, thread.id)), 1, 's1');
  assert.ok(pluginNote.includes(`用 fake:${ARTIFACT_KIND}:reply 回报`), '回复用哪个工具：来自适配对象');
  assert.ok(pluginNote.includes(`才用 fake:${ARTIFACT_KIND}:resolve`));
  assert.doesNotMatch(told[0].text + pluginNote, /coda-artifacts_/, '内核不自己拼工具名');
});
