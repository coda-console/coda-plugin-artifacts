// 0.1.2 状态目录样本（test/fixtures/state-0.1.2/）用的调用清单。生成脚本（make-state-sample.mjs）在生成时跑一遍记成预期（expected.json），
// 测试（test/state-sample.test.mjs）把样本复制到临时目录载入后再跑同一份清单，整体比对。清单只有这两处调用，两边不会各写各的。
// - readAll：只读的调用（agent 工具、视图用的服务），不改任何落盘文件。读侧的值（时间、编号、哈希）都是样本里固定的，原样比。
// - restoreAll：恢复到旧版本的调用，会写入。只有恢复新写出的版本带当时的时间，结果里的 at、first 由 normalize 换成占位。
import { FILE } from './env.mjs';

const SESSION = 's1';

/** 只读的调用：agent 工具、视图用的服务。逐个版本、逐个比较、逐个批注线程都读一遍。 */
export async function readAll({ call, svc, boardsSvc, id }) {
  const out = {};
  // ---- agent 工具 ----
  out.boardRead = await call('read', { file: FILE });
  out.boardReadFull = await call('read', { file: FILE, ids: ['board/meta', 'e3', 'e12', 'n1'] });
  const listed = await call('versions', { file: FILE });
  out.versions = listed;
  out.versionsMine = await call('versions', { file: FILE, mine: true });
  out.versionsMineS2 = await call('versions', { file: FILE, mine: true }, 's2');
  out.versionsAllFiles = await call('versions', {});
  const head = listed.current;
  out.versionEach = {};
  for (let version = 1; version <= head; version += 1) out.versionEach[version] = await call('version', { file: FILE, version });
  out.versionFull = {};
  for (const version of [1, 9, 50, head]) out.versionFull[version] = await call('version', { file: FILE, version, full: true });
  out.compare = {};
  for (const [from, to] of [[1, head], [head - 1, head], [2, 3], [49, 51], [50, head], [head, 1]]) out.compare[`${from}-${to}`] = await call('compare', { file: FILE, from, to });
  out.threadsOpen = await call('threads', { file: FILE });
  out.threadsResolved = await call('threads', { file: FILE, status: 'resolved' });
  const threads = await call('threads', { file: FILE, status: 'all' });
  out.threadsAll = threads;
  out.thread = {};
  for (const { id: thread } of threads.threads) out.thread[thread] = await call('thread', { file: FILE, thread });
  out.toolErrors = {};
  for (const [name, run] of Object.entries({
    versionMissing: () => call('version', { file: FILE, version: head + 1 }),
    compareMissing: () => call('compare', { file: FILE, from: 1, to: head + 1 }),
    threadMissing: () => call('thread', { file: FILE, thread: 't-000000000000' }),
  })) out.toolErrors[name] = await run().then(() => null, (error) => ({ code: error.code, message: error.message }));

  // ---- 视图用的服务 ----
  // 快照里的 epoch、seq 是这次载入的运行态，board/inks 这类只在内存里的文档重载后不在：只比进文件的文档、version、saved、problem。
  // log（版本记录编号）是后来加的字段，样本生成时还没有。
  const current = await svc('GET', `/files/${id}/snapshot`);
  const { log, ...body } = current.body;
  out.snapshot = { ...current, body: { ...body, epoch: '<运行态>', seq: '<运行态>', documents: body.documents.filter((doc) => doc.path === 'board/meta' || doc.path.startsWith('elements/')) } };
  out.historyAll = await svc('POST', `/files/${id}/history`, { session: SESSION, scope: 'all' });
  out.historySession = await svc('POST', `/files/${id}/history`, { session: SESSION, scope: 'session' });
  out.historyS2 = await svc('POST', `/files/${id}/history`, { session: 's2', scope: 'session' });
  out.historyVersionHashes = {};
  for (let version = 1; version <= head; version += 1) {
    const one = await svc('GET', `/files/${id}/history/${version}`);
    out.historyVersionHashes[version] = { status: one.status, version: one.body.version, hashes: one.body.hashes, paths: Object.keys(one.body.documents) };
  }
  out.historyVersionFull = {};
  for (const version of [1, 9, 50, head]) out.historyVersionFull[version] = await svc('GET', `/files/${id}/history/${version}`);
  out.diff = {};
  for (const group of out.historyAll.body.versions) {
    for (const { path } of group.changes) out.diff[`${group.version}:${path}`] = await svc('POST', `/files/${id}/history/diff`, { version: group.version, path });
  }
  out.historyErrors = {
    missing: await svc('GET', `/files/${id}/history/${head + 1}`),
    diffMissing: await svc('POST', `/files/${id}/history/diff`, { version: head + 1, path: 'elements/e3' }),
    unknownFile: await svc('GET', `/files/${'0'.repeat(24)}/history/1`),
  };
  out.comments = await svc('GET', `/files/${id}/comments`);
  out.deliveries = await svc('GET', `/files/${id}/deliveries`);
  out.boardsList = await boardsSvc('/list', { session: SESSION });
  out.boardsLast = { s1: await boardsSvc('/last', { session: SESSION }), s2: await boardsSvc('/last', { session: 's2' }), s3: await boardsSvc('/last', { session: 's3' }) };
  out.boardsSessions = await boardsSvc('/sessions', { session: SESSION, id });
  return out;
}

/** 恢复到旧版本（写入）：工具恢复的冲突、成功、已经一样，视图恢复整版和只恢复一个文档，每一步之后的版本列表和读到的结果。 */
export async function restoreAll({ call, svc, id }) {
  const out = {};
  const head = (await call('versions', { file: FILE })).current;
  out.conflict = await call('restore', { file: FILE, version: 3, current: head - 1 });
  out.agentRestore = await call('restore', { file: FILE, version: 3, current: head });
  out.agentRestoreVersions = await call('versions', { file: FILE });
  out.agentRestoredCompare = await call('compare', { file: FILE, from: 3, to: out.agentRestore.version });
  out.agentRestoredFull = await call('version', { file: FILE, version: out.agentRestore.version, full: true });
  out.same = await call('restore', { file: FILE, version: 3, current: out.agentRestore.version });
  out.personPaths = await svc('POST', `/files/${id}/history/restore`, { session: 's2', version: 1, paths: ['elements/e3'] });
  out.personWhole = await svc('POST', `/files/${id}/history/restore`, { session: SESSION, version: 50 });
  out.personWholeFull = await svc('GET', `/files/${id}/history/${out.personWhole.body.version}`);
  out.historyAfter = await svc('POST', `/files/${id}/history`, { session: SESSION, scope: 'all' });
  out.errors = {
    missing: await svc('POST', `/files/${id}/history/restore`, { session: SESSION, version: 9999 }),
    badPaths: await svc('POST', `/files/${id}/history/restore`, { session: SESSION, version: 3, paths: ['board/inks'] }),
  };
  return out;
}
