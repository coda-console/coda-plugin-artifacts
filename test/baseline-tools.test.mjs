// agent 工具的结果基线：两个协议的 11 个工具（board@1：read、write、流 image；artifact@1：threads、thread、reply、resolve、versions、version、compare、restore），
// 各至少一个有代表性的调用，完整结果整体比对（基线在 test/fixtures/baseline/tools.json，规整规则见 test/support/golden.mjs）。
// 版本、比较、批注都有内容的情形；带文案的分支（写冲突、恢复冲突、已经一样、图片摘要、太长不列出）各走一次。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { kindOf } from './support/mock-coda.mjs';
import { PNG, baselineEnv, failure, seedHistory } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { baseline } from './support/golden.mjs';

const golden = baseline('tools');
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const hashOf = async ({ call }, id) => (await call('read', { file: FILE })).elements.find((element) => element.id === id).hash;

test('board@1 read：摘要和 hash；给 ids 另回完整内容（board/meta、图片只给摘要、不存在的 id 为 null）', async (t) => {
  const env = await baselineEnv(t);
  await golden.check('board.read', await env.call('read', { file: FILE }), env.exact);
  await golden.check('board.read.ids', await env.call('read', { file: FILE, ids: ['board/meta', 'e3', 'e10', 'e12', 'zz'] }), env.exact);
  await golden.check('board.read.errors', {
    noSession: await failure(() => env.mock.invoke(kindOf('read'), 'read', { file: FILE }, null)),
    notBoard: await failure(() => env.call('read', { file: 'notes.txt' })),
    missing: await failure(() => env.call('read', { file: 'nope.board.json' })),
    unknownSession: await failure(() => env.call('read', { file: FILE }, 'nobody')),
  }, env.exact);
});

test('board@1 write：成功（改、新建、删）、冲突（写的和读到的不一样、新建的已存在）、被拒绝的写', async (t) => {
  const env = await baselineEnv(t);
  const e3 = await hashOf(env, 'e3');
  const e4 = await hashOf(env, 'e4');
  const e12 = await hashOf(env, 'e12');
  const e8 = await hashOf(env, 'e8');
  const metaHash = (await env.call('read', { file: FILE })).meta.hash;
  await golden.check('board.write.ok', await env.call('write', { file: FILE, writes: [
    update('elements/e3', { text: 'agent 改的文件' }, e3),
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 900, y: 0, w: 180, h: 120, text: '新便签' } },
    { op: 'delete', path: 'elements/e8', ifMatch: e8 },
    update('board/meta', { title: 'agent 改的标题' }, metaHash),
  ] }), env.exact);
  await golden.check('board.write.conflict', await env.call('write', { file: FILE, writes: [
    update('elements/e3', { text: '用旧 hash 改' }, e3), // 刚被改过
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 0, y: 0, text: '已经存在' } }, // 没带 ifMatch：必须不存在
    update('elements/e4', { text: '这条本身没问题，整批都不写' }, e4),
  ] }), env.exact);
  await golden.check('board.write.errors', {
    otherPath: await failure(() => env.call('write', { file: FILE, writes: [{ op: 'set', path: 'board/inks', data: { colors: {} }, ifMatch: null }] })),
    badPath: await failure(() => env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/bad id', data: { type: 'note', x: 0, y: 0 }, ifMatch: null }] })),
    digestAsSrc: await failure(() => env.call('write', { file: FILE, writes: [update('elements/e12', { src: { mime: 'image/svg+xml', bytes: 1, sha256: '0'.repeat(64) } }, e12)] })),
    notElement: await failure(() => env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n9', data: { type: 'nonsense' }, ifMatch: null }] })),
    danglingArrow: await failure(() => env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/a9', data: { type: 'arrow', from: 'e3', to: 'ghost' }, ifMatch: null }] })),
    missingUpdate: await failure(() => env.call('write', { file: FILE, writes: [update('elements/ghost', { text: 'x' }, null)] })),
  }, env.exact);
});

test('board@1 write：读过以后别人改过回 stale，整批不写，附改动告知', async (t) => {
  const env = await baselineEnv(t);
  const e3 = await hashOf(env, 'e3');
  await env.buffer.write(env.id, [update('elements/e4', { text: '人接着改的' })], { actor: 'person', session: 's1' });
  await golden.check('board.write.stale', await env.call('write', { file: FILE, writes: [update('elements/e3', { text: '照旧的依据改' }, e3)] }), env.exact);
});

test('board@1 流 image：取图片元素的原图（状态、类型、长度、字节）；不是图片、没有这个元素、没有内嵌图片时报错', async (t) => {
  const env = await baselineEnv(t);
  await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n1', data: { type: 'image', x: 0, y: 0, w: 10, h: 10, src: PNG }, ifMatch: null }] });
  // 上传库地址的图片现在写不进来（工具拒收）；文件里本来就有的那种还取不到原图，照旧经缓冲直接放进去。
  await env.buffer.write(env.id, [{ op: 'set', path: 'elements/n2', data: { type: 'image', x: 0, y: 0, w: 10, h: 10, src: '_blob/0123456789abcdef0123456789abcdef' }, ifMatch: null }], { actor: 'person', session: 's1' });
  const open = async (id) => {
    const response = await env.mock.openStream(kindOf('read'), 'image', { file: FILE, id }, 's1');
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: Object.fromEntries(response.headers), length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), base64: bytes.length < 200 ? bytes.toString('base64') : undefined };
  };
  await golden.check('board.image', { svg: await open('e12'), png: await open('n1') }, env.exact);
  const fails = (id, file = FILE, session = 's1') => failure(() => env.mock.openStream(kindOf('read'), 'image', { file, id }, session));
  await golden.check('board.image.errors', { notImage: await fails('e3'), missing: await fails('zz'), notEmbedded: await fails('n2'), noSession: await fails('e12', FILE, null), badFile: await fails('e12', 'x.txt') }, env.exact);
});

test('artifact@1 versions：按文件列（合并、身份、会话）、mine、不给文件列这个会话改过的全部文件', async (t) => {
  const env = await baselineEnv(t);
  const head = await seedHistory(env);
  assert.equal(head, 9);
  await golden.check('artifact.versions', await env.call('versions', { file: FILE }), env.exact);
  await golden.check('artifact.versions.mine', await env.call('versions', { file: FILE, mine: true }), env.exact);
  await golden.check('artifact.versions.mineS2', await env.call('versions', { file: FILE, mine: true }, 's2'), env.exact);
  await golden.check('artifact.versions.allFiles', await env.call('versions', {}), env.exact);
  await golden.check('artifact.versions.errors', { unknownFile: await failure(() => env.call('versions', { file: 'nope.board.json' })), outside: await failure(() => env.call('versions', { file: '../x.board.json' })) }, env.exact);
});

test('artifact@1 version 和 compare：摘要、完整内容（图片摘要）、两版比较（改字段、加、删、meta；太长不列出）；找不到的版本报错', async (t) => {
  const env = await baselineEnv(t);
  await seedHistory(env);
  await golden.check('artifact.version.summary', await env.call('version', { file: FILE, version: 6 }), env.exact);
  await golden.check('artifact.version.full', await env.call('version', { file: FILE, version: 9, full: true }), env.exact);
  await golden.check('artifact.compare.content', await env.call('compare', { file: FILE, from: 1, to: 9 }), env.exact);
  await golden.check('artifact.compare.added', await env.call('compare', { file: FILE, from: 5, to: 6 }), env.exact);
  await golden.check('artifact.compare.removed', await env.call('compare', { file: FILE, from: 6, to: 7 }), env.exact);
  await golden.check('artifact.compare.reverse', await env.call('compare', { file: FILE, from: 9, to: 8 }), env.exact);
  await golden.check('artifact.compare.same', await env.call('compare', { file: FILE, from: 3, to: 3 }), env.exact);
  await golden.check('artifact.version.errors', {
    version: await failure(() => env.call('version', { file: FILE, version: 99 })),
    compare: await failure(() => env.call('compare', { file: FILE, from: 1, to: 99 })),
  }, env.exact);
});

test('artifact@1 restore：成功（改了哪些文档）、白板之后又变过（冲突）、已经一样；恢复后的版本列表', async (t) => {
  const env = await baselineEnv(t);
  const head = await seedHistory(env);
  await golden.check('artifact.restore.conflict', await env.call('restore', { file: FILE, version: 3, current: head - 1 }), env.exact);
  await golden.check('artifact.restore.ok', await env.call('restore', { file: FILE, version: 3, current: head }), env.exact);
  await golden.check('artifact.restore.same', await env.call('restore', { file: FILE, version: 3, current: head + 1 }), env.exact);
  await golden.check('artifact.restore.versions', await env.call('versions', { file: FILE }), env.exact);
  await golden.check('artifact.restore.errors', { missing: await failure(() => env.call('restore', { file: FILE, version: 99, current: head + 1 })) }, env.exact);
});

test('artifact@1 批注：threads（open、resolved、all）、thread 全文、reply（agent 状态 replied）、resolve（已处理）；找不到的线程报错', async (t) => {
  const env = await baselineEnv(t);
  const first = await env.comments.create(env.id, { anchor: '#wb-e3', label: 'Shape "e3"', detail: '数据库形状', location: { x: 40, y: 170, ids: ['e3', 'e4'] }, text: '这个改成红色' });
  await env.comments.reply(env.id, first.id, '再加个边框', { to: ['Agent'] });
  const second = await env.comments.create(env.id, { anchor: '', label: 'Whole board', text: `整块白板${'的布局再松一点，'.repeat(40)}` });
  await env.comments.create(env.id, { anchor: '#wb-board', label: 'Board position', location: { x: 500, y: 600 }, text: '这里空着' });
  await env.comments.send(env.id, first.id, { session: 's1' });
  const ids = { [first.id]: '<FIRST>', [second.id]: '<SECOND>' };
  const exact = { ...env.exact, ...ids };
  await golden.check('artifact.threads.open', await env.call('threads', { file: FILE }), exact);
  await golden.check('artifact.thread', await env.call('thread', { file: FILE, thread: first.id }), exact);
  await golden.check('artifact.thread.round', await env.call('thread', { file: FILE, thread: `${first.id}#1` }), exact);
  await golden.check('artifact.reply', await env.call('reply', { file: FILE, thread: first.id, text: '改好了，颜色和边框都加上了' }), exact);
  await golden.check('artifact.resolve', await env.call('resolve', { file: FILE, thread: first.id }), exact);
  await golden.check('artifact.threads.resolved', await env.call('threads', { file: FILE, status: 'resolved' }), exact);
  await golden.check('artifact.threads.all', await env.call('threads', { file: FILE, status: 'all' }), exact);
  await golden.check('artifact.thread.errors', {
    thread: await failure(() => env.call('thread', { file: FILE, thread: 't-000000000000' })),
    reply: await failure(() => env.call('reply', { file: FILE, thread: 't-000000000000', text: 'x' })),
    resolve: await failure(() => env.call('resolve', { file: FILE, thread: 't-000000000000' })),
    emptyReply: await failure(() => env.call('reply', { file: FILE, thread: first.id, text: '  ' })),
  }, exact);
});
