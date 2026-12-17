// 软锁（元素的 locked: true）：只对助手的写入和恢复生效。docs/module-api.md 第 11 节「软锁」、第 12 节「恢复」。
// 锁着的元素被助手改、换、删：整批以 locked 拒绝，什么都不写；只改 locked 的写入（加锁、解锁）照常；人这一侧的写入不受限制；
// 恢复跳过锁着的元素并在回答里列出（skippedLocked）；board_read 的摘要里锁着的带 locked: true。
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ERRORS } from '../plugin/lib/errors.mjs';
import { baselineEnv, failure } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const person = (env, writes, session = 's1') => env.buffer.write(env.id, writes, { actor: 'person', session });
const version = async (env) => (await env.buffer.snapshot(env.id)).version;
const read = (env, session = 's1') => env.call('read', { file: FILE }, session);
const hashOf = async (env, id) => (await read(env)).elements.find((element) => element.id === id).hash;
const textOf = async (env, id) => (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === `elements/${id}`)?.data.text;
/** 助手给元素加锁 / 解锁（带读到的 hash）。 */
const setLock = async (env, id, locked, session = 's1') => env.call('write', { file: FILE, writes: [update(`elements/${id}`, { locked }, await hashOf(env, id))] }, session);
/** 状态目录里每个文件的内容（路径 → 字符串）：被拒绝的写入不许改动其中任何一个。 */
async function stateFiles(dir, base = dir) {
  const files = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, await stateFiles(path, base));
    else files[path.slice(base.length)] = await readFile(path, 'utf8');
  }
  return files;
}

test('错误码 locked 登记在表里：409、不是 problem', () => {
  assert.equal(ERRORS.locked.http, 409);
  assert.equal(ERRORS.locked.problem, false);
});

test('锁着的元素被助手 update、set、delete：各自整批拒绝（locked），同批别的合法写入也没写进去，版本号和状态文件都不变', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  const before = { version: await version(env), documents: (await env.buffer.snapshot(env.id)).documents, files: await stateFiles(env.state) };
  const e3 = await hashOf(env, 'e3');
  const e4 = await hashOf(env, 'e4');
  const data = (await env.call('read', { file: FILE, ids: ['e3'] })).full[0].data;
  const attempts = {
    update: update('elements/e3', { text: '改锁着的' }, e3),
    set: { op: 'set', path: 'elements/e3', data: { ...data, text: '换锁着的' }, ifMatch: e3 },
    delete: { op: 'delete', path: 'elements/e3', ifMatch: e3 },
  };
  for (const [name, write] of Object.entries(attempts)) {
    const error = await failure(() => env.call('write', { file: FILE, writes: [update('elements/e4', { text: '同批的合法写入' }, e4), write] }));
    assert.equal(error.code, 'locked', name);
    assert.match(error.message, /元素 e3 /, `${name}：说明哪个元素锁着`);
    assert.doesNotMatch(error.message, /e4/, `${name}：没锁的不列`);
    assert.match(error.message, /解锁/, `${name}：说明要先解锁`);
    assert.equal(await version(env), before.version, `${name}：版本号不变`);
    assert.deepEqual((await env.buffer.snapshot(env.id)).documents, before.documents, `${name}：文档不变（e4 也没写进去）`);
  }
  assert.deepEqual(await stateFiles(env.state), before.files, '被拒绝的写入不改状态目录里的任何文件');
});

test('带错 ifMatch 的解锁：照原有冲突规则（written: false、conflicts），不是 locked', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  const stale = await hashOf(env, 'e3');
  await person(env, [update('elements/e3', { text: '人改的' })]);
  const answer = await env.call('write', { file: FILE, writes: [update('elements/e3', { locked: false }, stale)] });
  assert.equal(answer.written, false);
  assert.equal(answer.conflicts[0].path, 'elements/e3');
  const missing = await failure(() => env.call('write', { file: FILE, writes: [update('elements/e3', { locked: false })] }));
  assert.notEqual(missing.code, 'locked', '没带 ifMatch 的更新：和以前一样按冲突回答（written: false），不报 locked');
});

test('纯粹的解锁成功并产生一个版本（记为 agent 和它的会话）；解锁后的下一次调用就能改；纯加锁也成功', async (t) => {
  const env = await baselineEnv(t);
  const start = await version(env);
  const locked = await setLock(env, 'e3', true);
  assert.equal(locked.written, true);
  assert.equal(await version(env), start + 1, '加锁是一个版本');
  const unlocked = await setLock(env, 'e3', false);
  assert.equal(unlocked.written, true);
  assert.equal(await version(env), start + 2, '解锁是一个版本');
  const [latest, second] = (await env.call('versions', { file: FILE })).versions;
  assert.deepEqual([latest.actor, latest.session, latest.mine, latest.elements.ids], ['agent', 's1', true, ['e3']], '版本记录看得出是谁做的');
  assert.deepEqual([second.actor, second.session, second.elements.ids], ['agent', 's1', ['e3']]);
  const doc = (await env.buffer.snapshot(env.id)).documents.find((one) => one.path === 'elements/e3').data;
  assert.equal('locked' in doc, false, '解锁后文档里没有 locked');
  const edited = await env.call('write', { file: FILE, writes: [update('elements/e3', { text: '解锁后改' }, await hashOf(env, 'e3'))] });
  assert.equal(edited.written, true);
  assert.equal(await textOf(env, 'e3'), '解锁后改');
});

test('解锁还可以用 set（整个换成去掉锁的原样）或 patch 里 locked: null；同样的内容没有任何改动的写入照旧接受', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  await setLock(env, 'e4', true);
  const [e3, e4] = (await env.call('read', { file: FILE, ids: ['e3', 'e4'] })).full;
  const { locked: _locked, ...open } = e3.data;
  assert.equal((await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/e3', data: open, ifMatch: e3.hash }] })).written, true, 'set 去掉 locked');
  assert.equal((await env.call('write', { file: FILE, writes: [update('elements/e4', { locked: null }, e4.hash)] })).written, true, 'patch 里 locked: null');
  await setLock(env, 'e3', true);
  const same = await env.call('write', { file: FILE, writes: [update('elements/e3', { locked: true }, await hashOf(env, 'e3'))] });
  assert.equal(same.written, true, '锁着的元素写成和现在一样（没有任何改动）：不算改动');
});

test('同一批里先解锁再改同一个元素：拒绝，信息写明要分两次；解锁这个、改别的元素同批可以', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  const start = await version(env);
  const e3 = await hashOf(env, 'e3');
  const error = await failure(() => env.call('write', { file: FILE, writes: [update('elements/e3', { locked: false }, e3), update('elements/e3', { text: '同批改' })] }));
  assert.equal(error.code, 'locked');
  assert.match(error.message, /分成两次/);
  const oneWrite = await failure(() => env.call('write', { file: FILE, writes: [update('elements/e3', { locked: false, text: '一条里既解锁又改' }, e3)] }));
  assert.equal(oneWrite.code, 'locked', '一条写入里既解锁又改别的字段，同样要分两次');
  assert.match(oneWrite.message, /分成两次/);
  assert.equal(await version(env), start);
  const together = await env.call('write', { file: FILE, writes: [update('elements/e3', { locked: false }, e3), update('elements/e4', { text: '别的元素' }, await hashOf(env, 'e4'))] });
  assert.equal(together.written, true);
  assert.equal(await textOf(env, 'e4'), '别的元素');
});

test('新建元素直接带 locked: true 成功；之后助手改它被拒；摘要里带 locked', async (t) => {
  const env = await baselineEnv(t);
  const created = await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n1', data: { type: 'note', x: 900, y: 0, w: 180, h: 120, text: '新便签', locked: true }, ifMatch: null }] });
  assert.equal(created.written, true);
  const error = await failure(() => env.call('write', { file: FILE, writes: [update('elements/n1', { text: '改' }, created.hashes['elements/n1'])] }));
  assert.equal(error.code, 'locked');
  assert.match(error.message, /元素 n1 /);
  assert.equal((await read(env)).elements.find((element) => element.id === 'n1').locked, true);
});

test('board/meta 的写入不受元素锁影响', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  const meta = (await read(env)).meta.hash;
  const answer = await env.call('write', { file: FILE, writes: [update('board/meta', { title: '锁着元素时改标题' }, meta)] });
  assert.equal(answer.written, true);
  const { full: [metaDoc] } = await env.call('read', { file: FILE, ids: ['board/meta'] });
  assert.equal(metaDoc.data.title, '锁着元素时改标题');
  const reorder = await env.call('write', { file: FILE, writes: [update('board/meta', { order: [...metaDoc.data.order].reverse() }, metaDoc.hash)] });
  assert.equal(reorder.written, true, '改绘制顺序也行');
});

test('删一个元素会连带删掉连着它的、锁着的箭头：整批拒绝，说明是连带的', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e6', true); // e3 → e4 的箭头
  const start = await version(env);
  const e3 = await hashOf(env, 'e3');
  const error = await failure(() => env.call('write', { file: FILE, writes: [{ op: 'delete', path: 'elements/e3', ifMatch: e3 }] }));
  assert.equal(error.code, 'locked');
  assert.match(error.message, /元素 e6 /);
  assert.match(error.message, /连带/);
  assert.equal(await version(env), start);
  assert.equal(await textOf(env, 'e4') !== undefined, true);
});

test('人这一侧的写入不受锁限制：缓冲层的人写、服务的 POST /files/<编号>/write 都能改锁着的元素', async (t) => {
  const env = await baselineEnv(t);
  await setLock(env, 'e3', true);
  await person(env, [update('elements/e3', { text: '人改锁着的' })]);
  assert.equal(await textOf(env, 'e3'), '人改锁着的');
  const served = await env.svc('POST', `/files/${env.id}/write`, { session: 's1', writes: [update('elements/e3', { text: '服务写锁着的' })] });
  assert.equal(served.status, 200);
  assert.equal(await textOf(env, 'e3'), '服务写锁着的');
  const removed = await env.svc('POST', `/files/${env.id}/write`, { session: 's1', writes: [{ op: 'delete', path: 'elements/e3' }] });
  assert.equal(removed.status, 200, '人也能删');
});

test('board_read 摘要：锁着的带 locked: true，没锁的没有这个键；version、compare 的摘要不带', async (t) => {
  const env = await baselineEnv(t);
  const plain = JSON.stringify(await read(env));
  await setLock(env, 'e3', true);
  const { elements } = await read(env);
  assert.equal(elements.find((element) => element.id === 'e3').locked, true);
  assert.deepEqual(elements.filter((element) => 'locked' in element).map((element) => element.id), ['e3'], '只有锁着的有这个键');
  await setLock(env, 'e3', false);
  assert.deepEqual((await read(env)).elements.map(({ hash: _hash, ...rest }) => rest), JSON.parse(plain).elements.map(({ hash: _hash, ...rest }) => rest), '解锁后摘要和没锁过的一样');
  await setLock(env, 'e3', true);
  const latest = (await env.call('versions', { file: FILE })).versions[0].version;
  assert.equal(JSON.stringify(await env.call('version', { file: FILE, version: latest })).includes('"locked"'), false);
});

// ---- 恢复 ----

/** 起点（版本 1，载入）之后：人改了 e3、e4、e8 的文字，再锁住 e3、e4。 */
async function editedAndLocked(env) {
  const base = await version(env);
  await person(env, [update('elements/e3', { text: 'e3 改后' })]);
  await person(env, [update('elements/e4', { text: 'e4 改后' })]);
  await person(env, [update('elements/e8', { text: 'e8 改后' })]);
  await setLock(env, 'e3', true);
  await setLock(env, 'e4', true);
  return base;
}

test('助手恢复：现在锁着的元素跳过、其余照常恢复，回答列出被跳过的（skippedLocked）', async (t) => {
  const env = await baselineEnv(t);
  const original8 = await textOf(env, 'e8');
  const base = await editedAndLocked(env);
  const answer = await env.call('restore', { file: FILE, version: base, current: await version(env) });
  assert.equal(answer.restored, true);
  assert.deepEqual(answer.skippedLocked, ['e3', 'e4']);
  assert.deepEqual(answer.changed, ['elements/e8']);
  assert.equal(await textOf(env, 'e3'), 'e3 改后', '锁着的没恢复');
  assert.equal(await textOf(env, 'e4'), 'e4 改后');
  assert.equal(await textOf(env, 'e8'), original8, '没锁的恢复了');
});

test('人这一侧恢复（POST /files/<编号>/history/restore）：同样的规则和回答', async (t) => {
  const env = await baselineEnv(t);
  const original8 = await textOf(env, 'e8');
  const base = await editedAndLocked(env);
  const { status, body } = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's1', version: base });
  assert.equal(status, 200);
  assert.deepEqual(body.skippedLocked, ['e3', 'e4']);
  assert.deepEqual(body.changed, ['elements/e8']);
  assert.equal(await textOf(env, 'e3'), 'e3 改后');
  assert.equal(await textOf(env, 'e8'), original8);
  // 用 paths 只恢复被锁着的：什么也不写，仍然列出
  const none = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's1', version: base, paths: ['elements/e3'] });
  assert.deepEqual(none.body, { version: null, changed: [], skippedLocked: ['e3'] });
});

test('只有锁着的元素和目标版本不一样：什么也不写，agent 回 restored: false 并带 skippedLocked', async (t) => {
  const env = await baselineEnv(t);
  const base = await version(env);
  await person(env, [update('elements/e3', { text: '只改了 e3' })]);
  await setLock(env, 'e3', true);
  const start = await version(env);
  const answer = await env.call('restore', { file: FILE, version: base, current: start });
  assert.deepEqual([answer.restored, answer.version, answer.skippedLocked], [false, null, ['e3']]);
  assert.match(answer.message, /锁着/);
  assert.equal(await version(env), start);
});

test('全部没锁时恢复的回答和以前逐字节相同：没有 skippedLocked 这个键', async (t) => {
  const env = await baselineEnv(t);
  const base = await version(env);
  await person(env, [update('elements/e3', { text: '改' })]);
  const answer = await env.call('restore', { file: FILE, version: base, current: await version(env) });
  assert.deepEqual(Object.keys(answer), ['restored', 'version', 'changed']);
  const again = await env.call('restore', { file: FILE, version: base, current: await version(env) });
  assert.deepEqual(Object.keys(again), ['restored', 'version', 'message']);
  assert.match(again.message, /已经和版本 \d+ 一样，没有写/);
  await person(env, [update('elements/e3', { text: '再改' })]);
  const served = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's1', version: base });
  assert.deepEqual(Object.keys(served.body), ['version', 'changed']);
});

test('现在有且锁着、目标版本里没有的元素不删（并列出）；没锁的照常删；目标版本里锁着、现在已不存在的照常恢复出来', async (t) => {
  const env = await baselineEnv(t);
  const base = await version(env);
  await person(env, [
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 900, y: 0, text: '锁着的新元素', locked: true } },
    { op: 'set', path: 'elements/n2', data: { type: 'note', x: 900, y: 200, text: '没锁的新元素' } },
  ]);
  const answer = await env.call('restore', { file: FILE, version: base, current: await version(env) });
  assert.deepEqual(answer.skippedLocked, ['n1']);
  assert.deepEqual(answer.changed.filter((path) => path !== 'board/meta'), ['elements/n2'], 'board/meta 的绘制顺序跟着变，不算元素');
  const paths = (await env.buffer.snapshot(env.id)).documents.map((doc) => doc.path);
  assert.equal(paths.includes('elements/n1'), true, '锁着的没删');
  assert.equal(paths.includes('elements/n2'), false, '没锁的删了');
  // 目标版本里锁着、现在已经不存在
  await person(env, [update('elements/e3', { locked: true })]);
  const lockedVersion = await version(env);
  await person(env, [{ op: 'delete', path: 'elements/e3' }]);
  const back = await env.call('restore', { file: FILE, version: lockedVersion, current: await version(env) });
  assert.equal('skippedLocked' in back, false);
  const e3 = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e3');
  assert.equal(e3.data.locked, true, 'e3 恢复出来了，还是锁着的');
});

test('人这一侧恢复：现在有且锁着、目标版本里没有的元素不删，没锁的照常删；目标版本里锁着、现在已不存在的照常恢复', async (t) => {
  const env = await baselineEnv(t);
  const base = await version(env);
  await person(env, [
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 900, y: 0, text: '锁着的新元素', locked: true } },
    { op: 'set', path: 'elements/n2', data: { type: 'note', x: 900, y: 200, text: '没锁的新元素' } },
  ]);
  const { body } = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's1', version: base });
  assert.deepEqual(body.skippedLocked, ['n1']);
  assert.deepEqual(body.changed.filter((path) => path !== 'board/meta'), ['elements/n2']);
  const paths = (await env.buffer.snapshot(env.id)).documents.map((doc) => doc.path);
  assert.deepEqual(['elements/n1', 'elements/n2'].map((path) => paths.includes(path)), [true, false]);
  await person(env, [update('elements/e3', { locked: true })]);
  const lockedVersion = await version(env);
  await person(env, [{ op: 'delete', path: 'elements/e3' }]);
  const back = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's1', version: lockedVersion });
  assert.equal('skippedLocked' in back.body, false);
  assert.equal((await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e3').data.locked, true);
});

test('每一种元素都能加锁、再由助手单独解锁（解锁前后文档除 locked 外一个字节不变），解锁后能改', async (t) => {
  const env = await baselineEnv(t);
  const ids = (await read(env)).elements.map((element) => element.id);
  assert.ok(ids.length >= 12);
  const types = new Set((await read(env)).elements.map((element) => element.type));
  for (const type of ['text', 'container', 'shape', 'arrow', 'table', 'stroke', 'image']) assert.ok(types.has(type), `样本里有 ${type}`);
  for (const id of ids) {
    const before = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === `elements/${id}`).data;
    assert.equal((await setLock(env, id, true)).written, true, `${id} 加锁`);
    const locked = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === `elements/${id}`).data;
    assert.equal(locked.locked, true);
    assert.equal((await setLock(env, id, false)).written, true, `${id} 解锁`);
    assert.deepEqual((await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === `elements/${id}`).data, before, `${id}：解锁后和加锁前一样`);
  }
});

test('恢复一个元素会连带改掉锁着的箭头（删掉箭头连着的元素）：这个元素也跳过，箭头原样留着', async (t) => {
  const env = await baselineEnv(t);
  const base = await version(env);
  await person(env, [
    { op: 'set', path: 'elements/n1', data: { type: 'shape', shape: 'rect', x: 900, y: 0, w: 100, h: 80, text: 'n1' } },
    { op: 'set', path: 'elements/a1', data: { type: 'arrow', from: 'e3', to: 'n1', locked: true } },
    { op: 'set', path: 'elements/n2', data: { type: 'note', x: 900, y: 300, text: '无关的新元素' } },
  ]);
  const snapshot = (await env.buffer.snapshot(env.id)).documents;
  assert.ok(snapshot.some((doc) => doc.path === 'elements/a1'), '前提：箭头建上了');
  const answer = await env.call('restore', { file: FILE, version: base, current: await version(env) });
  assert.deepEqual(answer.skippedLocked, ['a1', 'n1']);
  assert.deepEqual(answer.changed.filter((path) => path !== 'board/meta'), ['elements/n2']);
  const paths = (await env.buffer.snapshot(env.id)).documents.map((doc) => doc.path);
  assert.deepEqual(['elements/a1', 'elements/n1', 'elements/n2'].map((path) => paths.includes(path)), [true, true, false]);
});

// ---- 进程重开 ----

test('进程重开（重新从磁盘加载）后：锁照样拦助手的写入、摘要里照样带 locked、恢复照样跳过', async (t) => {
  const env = await baselineEnv(t);
  const base = await editedAndLocked(env);
  await env.buffer.close();
  const again = await startEnv({ lib, workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  t.after(() => again.buffer.close().catch(() => {}));
  assert.deepEqual((await read(again)).elements.filter((element) => element.locked).map((element) => element.id), ['e3', 'e4']);
  const staleHash = await hashOf(again, 'e3');
  const error = await failure(() => again.call('write', { file: FILE, writes: [update('elements/e3', { text: '重开后改' }, staleHash)] }));
  assert.equal(error.code, 'locked');
  const unlocked = await setLock(again, 'e3', false);
  assert.equal(unlocked.written, true);
  const answer = await again.call('restore', { file: FILE, version: base, current: await version(again) });
  assert.deepEqual(answer.skippedLocked, ['e4']);
  assert.equal(await textOf(again, 'e3') === 'e3 改后', false, '解锁了的 e3 照常恢复');
});

test('文件里原本就带 locked: true 的元素（外部写的）：载入后同样对助手生效', async (t) => {
  const { workspace, state, file } = await setup();
  const board = JSON.parse(await readFile(file, 'utf8'));
  board.items.find((item) => item.id === 'e4').locked = true;
  await writeFile(file, JSON.stringify(board));
  const loaded = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace) } });
  t.after(() => loaded.buffer.close().catch(() => {}));
  assert.equal((await read(loaded)).elements.find((element) => element.id === 'e4').locked, true);
  const hash = await hashOf(loaded, 'e4');
  const error = await failure(() => loaded.call('write', { file: FILE, writes: [update('elements/e4', { text: 'x' }, hash)] }));
  assert.equal(error.code, 'locked');
});
