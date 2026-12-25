// 0.1.2 状态目录样本（test/fixtures/state-0.1.2/，生成方式见它的 README.md）：把真实跑出来的状态目录载入当前代码，
// 版本列表、每一版、两版比较、恢复、批注线程和回复、投递记录、上次打开的结果都要和生成时记下的预期（expected.json）整体一致。
// 后面几块改版本和批注的内部实现时，这条是回归基线：样本是旧代码写下的数据，改完之后照样读得出、结果一字不差。
//
// 载入时改的位置字段（只有这三处，别的文件一个字节不动）：
// - 文件编号由「检出目录 + 路径」算出，样本里是生成时临时目录算出的编号：files/<编号>/ 目录名换成临时工作目录算出的编号，
//   meta.json 的 id 跟着换；
// - meta.json 和 last/*.json 的 checkout（样本里是占位 <WORKSPACE>）换成临时工作目录。
// ops.jsonl、deliveries.jsonl 的行里有 file 字段（生成时的编号）：版本和投递记录的读写都不读它（交回投递记录时原样带出），所以不改，
// 预期里的 deliveries 也是带着这个原值的。这几处只决定「这份文件是谁」，不影响版本、批注、投递的内容。
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../plugin/lib/files.mjs';
import { compactStateAt, readHistory } from '../plugin/lib/history.mjs';
import { readSeen } from '../plugin/lib/seen.mjs';
import { normalize } from './support/golden.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { readAll, restoreAll } from './support/state-sample.mjs';
import { tempDir, workspaceOf } from './support/mock-coda.mjs';

const SAMPLE_DIR = fileURLToPath(new URL('./fixtures/state-0.1.2/', import.meta.url));
const PLACEHOLDER = '<WORKSPACE>';
const lib = await loadLib();
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const walk = async (dir, base = dir) => (await Promise.all((await readdir(dir, { withFileTypes: true })).map(async (entry) => (
  entry.isDirectory() ? walk(join(dir, entry.name), base) : [relative(base, join(dir, entry.name))]
)))).flat().sort();
const manifest = await readJson(join(SAMPLE_DIR, 'manifest.json'));
const expected = await readJson(join(SAMPLE_DIR, 'expected.json'));
const OLD = manifest.generated.fileId;
const asJson = (value) => JSON.parse(JSON.stringify(value));

/** 样本复制进临时的工作目录和状态目录，换掉位置字段；回答 { workspace, state, id（临时工作目录算出的文件编号） }。 */
async function rehome() {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const id = sha256(`${workspace}\0${FILE}`).slice(0, 24);
  await cp(join(SAMPLE_DIR, 'workspace', FILE), join(workspace, FILE));
  await mkdir(join(state, 'files'), { recursive: true });
  await cp(join(SAMPLE_DIR, 'state', 'files', OLD), join(state, 'files', id), { recursive: true });
  await cp(join(SAMPLE_DIR, 'state', 'last'), join(state, 'last'), { recursive: true });
  const quoted = JSON.stringify(workspace).slice(1, -1);
  const swap = async (path, pairs) => {
    let text = await readFile(path, 'utf8');
    for (const [from, to] of pairs) {
      assert.ok(text.includes(from), `${path} 里没有 ${from}`);
      text = text.replaceAll(from, to);
    }
    await writeFile(path, text);
  };
  await swap(join(state, 'files', id, 'meta.json'), [[`"id": "${OLD}"`, `"id": "${id}"`], [`"checkout": "${PLACEHOLDER}"`, `"checkout": "${quoted}"`]]);
  for (const name of await readdir(join(state, 'last'))) await swap(join(state, 'last', name), [[`"checkout":"${PLACEHOLDER}"`, `"checkout":"${quoted}"`]]);
  return { workspace, state, id };
}

async function open(t) {
  const { workspace, state, id } = await rehome();
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace) };
  const env = await startEnv({ lib, workspace, state, threads });
  t.after(() => env.buffer.close().catch(() => {}));
  assert.equal(env.id, id, '按临时工作目录登记出的文件编号就是换过的编号');
  return env;
}

// 状态目录里除 meta.json 外的每个文件（路径相对 files/<编号>/）→ sha256。seen.json（读取位置，0.1.4 之后才有）另算：
// 助手第一次读这个文件时会新建它（docs/module-api.md 第 13 节），样本里没有，见下面单独的核对；runtime.json（整份依据）同样。
// 除这两个之外的文件读不能动。
const durable = async (state, id) => {
  const dir = join(state, 'files', id);
  return Object.fromEntries(await Promise.all((await walk(dir)).filter((name) => name !== 'meta.json' && name !== 'seen.json' && name !== 'runtime.json').map(async (name) => [name, sha256(await readFile(join(dir, name)))])));
};

test('样本没被改过：每个文件的 sha256 和清单一致，文件一个不多一个不少，里面没有本机路径', async () => {
  const listed = await walk(SAMPLE_DIR);
  assert.deepEqual(listed.filter((name) => !['README.md', 'expected.json', 'manifest.json'].includes(name)), Object.keys(manifest.files));
  for (const [name, hash] of Object.entries(manifest.files)) assert.equal(sha256(await readFile(join(SAMPLE_DIR, name))), hash, name);
  for (const name of listed) {
    const text = await readFile(join(SAMPLE_DIR, name), 'utf8');
    assert.doesNotMatch(text, /\/Users\/|\/private\/var\/|\/var\/folders\/|\/tmp\/|\/home\//, `${name} 里有本机路径`);
  }
  assert.equal((await readJson(join(SAMPLE_DIR, 'state', 'files', OLD, 'meta.json'))).checkout, PLACEHOLDER);
  assert.match(manifest.generated.commit, /^[0-9a-f]{40}$/);
});

test('载入样本：只读的调用（版本列表、每一版、两版比较、批注线程、投递记录、上次打开）结果和生成时一致，落盘的文件一个字节不变', async (t) => {
  const env = await open(t);
  const before = await durable(env.state, env.id);
  assert.deepEqual(Object.fromEntries(Object.entries(before).map(([name, hash]) => [`state/files/${OLD}/${name}`, hash])),
    Object.fromEntries(Object.entries(manifest.files).filter(([name]) => name.startsWith(`state/files/${OLD}/`) && !name.endsWith('/meta.json'))), '复制和换位置字段之后，除 meta.json 外和样本一致');
  const read = asJson(await readAll(env));
  // 给视图的批注现在另带 `sent`（照账算出来、不存），当时的回答里没有：去掉再比，另外核一下旧数据里送到过的话认得出。
  let marked = 0;
  const actual = JSON.parse(JSON.stringify(read), (key, value) => (key === 'sent' && value === true ? void (marked += 1) : value));
  assert.ok(marked > 0, '旧版本发给过助手的话算作到过');
  for (const key of Object.keys(expected.read)) await t.test(key, () => assert.deepStrictEqual(actual[key], expected.read[key]));
  assert.deepEqual(Object.keys(actual), Object.keys(expected.read), '调用清单没有多出或少掉');
  assert.deepEqual(await durable(env.state, env.id), before, '只读的调用没有改 ops.jsonl、快照、blob、批注、投递记录');
  // 样本里没有 seen.json：助手 s1 读白板时第一次出现，位置定在当时的最新版本，不附告知（actual.boardRead 已和预期一致）。
  const seen = await readSeen(env.state, env.id);
  assert.equal(seen.ok, true);
  assert.deepEqual([...seen.agents].map(([session, one]) => [session, one.version]), [['s1', manifest.generated.head]]);
  assert.equal(seen.views.size, 0);
  // 同样另算的还有 runtime.json（整份依据）：读过就记下读到的版本。
  const basis = JSON.parse(await readFile(join(env.state, 'files', env.id, 'runtime.json'), 'utf8'));
  assert.deepEqual(Object.entries(basis.sessions).map(([session, one]) => [session, one.basis]), [['s1', manifest.generated.head]]);
});

test('版本记录的内部：第 50 版的快照被用到（不是静默从头重放），ops.jsonl 里有带和不带 blob 引用的行', async (t) => {
  const env = await open(t);
  const history = await readHistory(env.state, env.id);
  assert.deepEqual([history.head, history.snapshots], [manifest.generated.head, [50]]);
  assert.equal((await compactStateAt(env.state, env.id, history.head, history)).base, 50, '读最新一版从第 50 版的快照起');
  assert.equal((await compactStateAt(env.state, env.id, 51, history)).base, 50);
  assert.equal((await compactStateAt(env.state, env.id, 49, history)).base, 0, '第 49 版在快照之前，从头重放');
  assert.equal((await compactStateAt(env.state, env.id, 50, history)).base, 50);
  const rows = (await readFile(join(env.state, 'files', env.id, 'ops.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(rows.some((row) => JSON.stringify(row).includes('"$blob"')), '带 blob 引用的行');
  assert.ok(rows.some((row) => row.blobs === 1 && !JSON.stringify(row).includes('"$blob"') && row.v !== undefined), '带 blobs: 1、没有引用的行');
  assert.deepEqual([...new Set(rows.filter((row) => row.type === undefined).map((row) => row.actor))].sort(), ['agent', 'external', 'person']);
  assert.ok(rows.some((row) => row.restoredFrom !== undefined), '有恢复的版本');
  assert.equal(rows.at(-1).type, 'written', '最后是写回标记');
});

test('恢复旧版本：工具恢复（冲突、成功、已经一样）、视图恢复一个文档和整版（含从快照起重放的版本），之后的版本列表、读到的结果和生成时一致', async (t) => {
  const env = await open(t);
  const actual = normalize(await restoreAll(env));
  for (const key of Object.keys(expected.restore)) await t.test(key, () => assert.deepStrictEqual(actual[key], expected.restore[key]));
  assert.deepEqual(Object.keys(actual), Object.keys(expected.restore));
  // 恢复写进了文件：关闭（写回）之后再载入，最新版本还是这个样子。
  const head = (await env.call('versions', { file: FILE })).current;
  await env.buffer.close();
  const again = await startEnv({ lib, workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  t.after(() => again.buffer.close().catch(() => {}));
  assert.equal((await again.call('versions', { file: FILE })).current, head, '再载入没有多记版本');
});
