// 缓冲层：打开校验、改动与记录、写回、外部改动、懒加载与释放、事件流的重连。时长都用短值。
import assert from 'node:assert/strict';
import { appendFile, chmod, mkdir, readdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';
import { ORPHAN_TEMP_MS, createBuffer, documentHash } from '../plugin/lib/buffer.mjs';
import { readMeta, sha256 } from '../plugin/lib/files.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { failRead } from './support/faults.mjs';
import { readEvents, readJson, readOps, request, setup, sleep, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const FAST = { writeDelayMs: 40, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };

// `content`：打开前先换成这份白板（准备大白板时不经外部改动的合并，快得多）。
async function start(t, options = {}, content = null) {
  const env = await setup();
  if (content !== null) await writeFile(env.file, content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, ...options });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer);
  const opened = await buffer.open({ session: 's1', path: 'board.board.json' });
  return { ...env, buffer, handler, id: opened.id, opened };
}

const fileItems = async (file) => Object.fromEntries((await readJson(file)).items.map(({ id, ...rest }) => [id, rest]));
// 外部「先写临时文件再改名」地改文件：change(items) 就地改元素数组。
async function replaceExternally(file, change, inPlace = false) {
  const value = await readJson(file);
  change(value.items, value);
  const text = JSON.stringify(value, null, 2);
  if (inPlace) return writeFile(file, text);
  await writeFile(`${file}.external`, text);
  await rename(`${file}.external`, file);
}
const setText = (id, text) => (items) => (items.find((item) => item.id === id).text = text);
const connect = async (handler, id, query = '') => {
  const controller = new AbortController();
  const response = await request(handler, 'GET', `/files/${id}/events${query}`, undefined, { signal: controller.signal });
  assert.equal(response.status, 200);
  return readEvents(response, controller);
};

test('打开：登记信息、状态目录布局，编号由检出目录 + 相对路径派生', async (t) => {
  const { opened, state, workspace, buffer, file } = await start(t);
  assert.match(opened.id, /^[0-9a-f]{24}$/);
  assert.equal(opened.checkout, workspace);
  assert.equal(opened.path, 'board.board.json');
  assert.deepEqual(opened.project, { id: 'project-1', name: '示例项目' });
  const meta = await readJson(join(state, 'files', opened.id, 'meta.json'));
  assert.equal(meta.hash, sha256(await readFile(file, 'utf8')));
  // 第一次打开就记了载入版本（docs/module-api.md 第 12 节），所以已经有 ops.jsonl。
  assert.deepEqual(await readdir(join(state, 'files', opened.id)), ['meta.json', 'ops.jsonl', 'snapshots']);
  // 用绝对路径打开同一份文件：同一个编号。
  assert.equal((await buffer.open({ session: 's1', path: file })).id, opened.id);
});

test('登记信息：不在、坏了才算没有这个文件；一时读不出说读不出，打开时也不当没登记过、不重写', async (t) => {
  const { state, id, buffer } = await start(t);
  const path = join(state, 'files', id, 'meta.json');
  const before = await readFile(path, 'utf8');
  for (const code of ['EMFILE', 'EACCES']) {
    const undo = failRead(path, code);
    await assert.rejects(readMeta(state, id), { code: 'unavailable' });
    await assert.rejects(buffer.open({ session: 's1', path: 'board.board.json' }), { code: 'unavailable' });
    undo();
    assert.equal(await readFile(path, 'utf8'), before, code);
  }
  await writeFile(path, before.slice(0, 20));
  await assert.rejects(readMeta(state, id), { code: 'not_found' });
  await rm(path);
  await assert.rejects(readMeta(state, id), { code: 'not_found' });
});

test('打开被拒绝：不在会话工作目录内（含经链接出去的）、扩展名不对、会话没有工作目录', async (t) => {
  const { buffer, mock, workspace } = await start(t);
  const outside = await tempDir();
  await writeFile(join(outside, 'x.board.json'), await readFile(join(workspace, 'board.board.json')));
  await symlink(join(outside, 'x.board.json'), join(workspace, 'link.board.json'));
  await writeFile(join(workspace, 'notes.json'), '{}');
  mock.threads.preparing = workspaceOf(null, 'preparing');
  const cases = [
    [{ session: 's1', path: join(outside, 'x.board.json') }, 'outside_workspace'],
    [{ session: 's1', path: '../x.board.json' }, 'not_found'],
    [{ session: 's1', path: 'link.board.json' }, 'outside_workspace'],
    [{ session: 's1', path: 'notes.json' }, 'not_board'],
    [{ session: 'preparing', path: 'board.board.json' }, 'no_workspace'],
    [{ session: 'missing', path: 'board.board.json' }, 'unavailable'],
    [{ path: 'board.board.json' }, 'invalid'],
  ];
  for (const [input, code] of cases) await assert.rejects(buffer.open(input), (error) => error.code === code, `${JSON.stringify(input)} → ${code}`);
  // 经服务：错误码和 HTTP 状态。
  const response = await request(filesHandler(buffer), 'POST', '/open', { session: 's1', path: join(outside, 'x.board.json') });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'outside_workspace');
  // 之后只认文件编号：不认识的编号是 not_found。
  const unknown = await request(filesHandler(buffer), 'GET', '/files/000000000000000000000000/snapshot');
  assert.equal(unknown.status, 404);
});

test('改动：set、update（合并）、delete 和 board/meta，回执带哈希，ops.jsonl 每条一行', async (t) => {
  const { buffer, id, state } = await start(t, { writeDelayMs: 60_000 });
  const before = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e4');
  assert.equal(before.sha256, documentHash(before.data));
  const meta = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data;
  const receipt = await buffer.write(
    id,
    [
      { op: 'update', path: 'elements/e4', patch: { text: '新文字', color: null }, ifMatch: before.sha256 },
      { op: 'set', path: 'elements/n1', data: { type: 'text', x: 1, y: 2, text: '新元素' }, ifMatch: null },
      { op: 'delete', path: 'elements/e8' },
      { op: 'update', path: 'board/meta', patch: { title: '新标题', order: [...meta.order.filter((x) => x !== 'e8'), 'n1'] } },
    ],
    { actor: 'person', session: 's1', origin: 'view-1' },
  );
  // 去掉 color 后，写进文件时 OA 补回默认的 green：内存和回执里就是写进文件的样子（格式适配器的 normalize）。
  const expected = { ...before.data, text: '新文字', color: 'green' };
  assert.deepEqual(receipt.documents['elements/e4'], expected);
  assert.equal(receipt.documents['elements/e8'], null);
  assert.equal(receipt.documents['elements/e9'], null, '连着 e8 的箭头 e9 一并删掉');
  assert.equal(receipt.documents['elements/n1'].text, '新元素');
  assert.equal(receipt.hashes['elements/n1'], documentHash(receipt.documents['elements/n1']));
  assert.equal(receipt.seq, 2, '这一批没写到的（e9 一并删掉）另推一条不带 origin 的 change；写到的规整后的值在回执里');
  const ops = await readOps(state, id);
  assert.equal(ops.length, 5);
  assert.deepEqual(
    ops.map(({ actor, session, file, op, path, id: element, normalized }) => ({ actor, session, file, op, path, element, normalized })),
    [
      { actor: 'person', session: 's1', file: id, op: 'update', path: 'elements/e4', element: 'e4', normalized: undefined },
      { actor: 'person', session: 's1', file: id, op: 'set', path: 'elements/n1', element: 'n1', normalized: undefined },
      { actor: 'person', session: 's1', file: id, op: 'delete', path: 'elements/e8', element: 'e8', normalized: undefined },
      { actor: 'person', session: 's1', file: id, op: 'update', path: 'board/meta', element: null, normalized: undefined },
      { actor: 'person', session: 's1', file: id, op: 'delete', path: 'elements/e9', element: 'e9', normalized: true },
    ],
  );
  assert.deepEqual(ops[0].before, before.data);
  assert.deepEqual(ops[0].after, expected);
  assert.equal(ops[1].before, null);
  assert.ok(!Number.isNaN(Date.parse(ops[0].at)));
});

test('ifMatch 不符或 null 却已存在：整批拒绝（conflict，列出每个路径），内存和记录都不动', async (t) => {
  const { buffer, id, state, handler } = await start(t, { writeDelayMs: 60_000 });
  const snapshot = await buffer.snapshot(id);
  const e3 = snapshot.documents.find((doc) => doc.path === 'elements/e3');
  const stale = 'f'.repeat(64);
  const writes = [
    { op: 'update', path: 'elements/e3', patch: { text: '先改这个' }, ifMatch: e3.sha256 },
    { op: 'update', path: 'elements/e4', patch: { text: '这个的哈希旧了' }, ifMatch: stale },
    { op: 'set', path: 'elements/e5', data: { type: 'text', x: 0, y: 0, text: '这个已经存在' }, ifMatch: null },
  ];
  await assert.rejects(buffer.write(id, writes, { actor: 'agent' }), (error) => {
    assert.equal(error.code, 'conflict');
    assert.deepEqual(error.paths.map(({ path, expected }) => [path, expected]), [['elements/e4', stale], ['elements/e5', null]]);
    assert.equal(error.paths[1].actual, documentHash(snapshot.documents.find((doc) => doc.path === 'elements/e5').data));
    return true;
  });
  assert.deepEqual(await buffer.snapshot(id), snapshot);
  assert.deepEqual(await readOps(state, id), []);
  // 经服务：409，带 paths。
  const response = await request(handler, 'POST', `/files/${id}/write`, { writes });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.paths.length, 2);
  // 不合法的路径：invalid，同样整批不动。
  await assert.rejects(buffer.write(id, [writes[0], { op: 'set', path: 'other/x', data: {} }], { actor: 'agent' }), { code: 'invalid' });
  assert.deepEqual(await buffer.snapshot(id), snapshot);
});

// 计时用 mock 的 setTimeout（可控的时钟）：时间只在 tick 时前进。排在队尾的空批写入等于「等前面排着的写回做完」。
test('写入编号：重复的编号交回原来的回执，不再执行（回执丢了重放，不盖掉之后别人的改动）；同时到的重复也只执行一次；被拒的批不记', async (t) => {
  const { buffer, id, state, handler } = await start(t);
  const e3 = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3');
  const batch = [{ op: 'update', path: 'elements/e3', patch: { text: '人改的' }, ifMatch: e3.sha256 }];
  const first = await buffer.write(id, batch, { actor: 'person', session: 's1', writeId: 'w1' });
  // 回执在路上丢了；这期间 agent 改了同一字段。
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: 'agent 改的' } }], { actor: 'agent', session: 's1' });
  // 视图原样重放这批（经 HTTP，同一编号）：交回原来的回执，agent 的改动还在。
  const replayed = await request(handler, 'POST', `/files/${id}/write`, { writes: batch, session: 's1', writeId: 'w1' });
  assert.equal(replayed.status, 200);
  assert.deepEqual(await replayed.json(), first);
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data.text, 'agent 改的');
  const ops = (await readOps(state, id)).filter((op) => op.path === 'elements/e3');
  assert.deepEqual(ops.map((op) => op.actor), ['person', 'agent']);
  // 同时到的两次：只执行一次，拿到同一个回执。
  const both = await Promise.all([1, 2].map(() => buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '一次' } }], { actor: 'person', writeId: 'w2' })));
  assert.deepEqual(both[0], both[1]);
  assert.equal((await readOps(state, id)).filter((op) => op.path === 'elements/e4').length, 1);
  // 被拒的批（ifMatch 不符）没有生效，不记编号：同一编号再来照常核对、执行。
  const stale = [{ op: 'update', path: 'elements/e5', patch: { text: '旧' }, ifMatch: '0'.repeat(64) }];
  await assert.rejects(buffer.write(id, stale, { actor: 'person', writeId: 'w3' }), { code: 'conflict' });
  const e5 = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e5');
  const retried = await buffer.write(id, [{ ...stale[0], ifMatch: e5.sha256 }], { actor: 'person', writeId: 'w3' });
  assert.equal(retried.documents['elements/e5'].text, '旧');
  await assert.rejects(buffer.write(id, batch, { actor: 'person', writeId: '' }), { code: 'invalid' });
});

test('写入编号是重放时唯一的保护：新建的元素没有 ifMatch，重放不盖掉 agent 之后的改动；回执只留最近 200 份，挤掉的靠版本记录认', async (t) => {
  // 先不写回：写回一次，现在的序号就加一，正好落在两次之间就对不上。
  const { buffer, id } = await start(t, { writeDelayMs: 60_000 });
  const create = [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 0, text: '人新建的' } }];
  const first = await buffer.write(id, create, { actor: 'person', writeId: 'new-1' });
  await buffer.write(id, [{ op: 'update', path: 'elements/n1', patch: { text: 'agent 改的' } }], { actor: 'agent' });
  assert.deepEqual(await buffer.write(id, create, { actor: 'person', writeId: 'new-1' }), first);
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/n1').data.text, 'agent 改的');
  // 再写 200 批：最早的回执被挤出内存。版本记录里还有它的编号：交回现在的内容，不再执行。
  const receipts = [];
  for (let n = 0; n < 200; n += 1) receipts.push(await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: `第 ${n} 批` } }], { actor: 'person', writeId: `fill-${n}` }));
  assert.deepEqual(await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '不该执行' } }], { actor: 'person', writeId: 'fill-199' }), receipts[199]);
  const replayed = await buffer.write(id, create, { actor: 'person', writeId: 'new-1' });
  assert.deepEqual([replayed.recorded, replayed.seq, replayed.version, replayed.current], [true, receipts[199].seq, first.version, receipts[199].version]);
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/n1').data.text, 'agent 改的');
});

test('写入编号记在版本记录里：重启后同号重发交回现在的内容和当初的版本号，不再执行；内容没变的批也认、不多出版本，旧版本记的行没有编号、照常执行', async (t) => {
  const { buffer, id, state, mock } = await start(t);
  const set = (path, value) => [{ op: 'update', path, patch: { text: value } }];
  const first = await buffer.write(id, set('elements/e3', '人改的'), { actor: 'person', session: 's1', writeId: 'w1' });
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: {} }], { actor: 'person', session: 's1', writeId: 'noop' });
  await buffer.write(id, set('elements/e3', '别人又改的'), { actor: 'agent', session: 's1' });
  await buffer.close();
  // 内容没变的那一批不成版本：行上只多带编号和那时的版本号，没有版本记录要的 v（旧版本读到就跳过）。
  assert.deepEqual((await readOps(state, id)).filter((line) => line.writeId !== undefined).map((line) => [line.writeId, line.i, line.v, line.unversioned]), [['w1', 0, first.version, undefined], ['noop', undefined, undefined, first.version]]);
  assert.deepEqual((await readHistory(state, id)).versions.map((version) => version.v), [1, first.version, first.version + 1]);
  const restart = async () => {
    const again = createBuffer({ host: mock.host, state, ...FAST });
    t.after(() => again.close());
    return again;
  };
  const again = await restart();
  // 同号的重发，内容一样不一样都只认编号（和在内存里时一样）：第一次碰这个文件就是它，也认得。
  for (const writes of [set('elements/e3', '人改的'), set('elements/e4', '不该执行')]) {
    const replayed = await again.write(id, writes, { actor: 'person', session: 's1', writeId: 'w1' });
    assert.deepEqual([replayed.recorded, replayed.version, replayed.current, replayed.documents['elements/e3'].text], [true, first.version, first.version + 1, '别人又改的']);
  }
  assert.equal((await again.snapshot(id)).version, first.version + 1);
  const skipped = await again.write(id, set('elements/e4', '不该执行'), { actor: 'person', session: 's1', writeId: 'noop' });
  assert.deepEqual([skipped.recorded, skipped.version, skipped.current, skipped.documents['elements/e4'].text === '不该执行'], [true, first.version, first.version + 1, false]);
  assert.deepEqual(skipped.named, ['elements/e4'], '交回的是当初点名写的，不是这次请求里的');
  // 只动内存里文档的批没有编号可认（重启后内容本来就没了）。
  await again.write(id, [{ op: 'set', path: 'board/inks', data: { strokes: [] } }], { actor: 'person', session: 's1', writeId: 'inks' });
  await again.write(id, set('elements/e4', '执行了'), { actor: 'person', session: 's1', writeId: 'w2' });
  // 这次新写的编号，下一次重启照认。
  await again.close();
  const third = await restart();
  for (const writeId of ['noop', 'w2']) assert.equal((await third.write(id, set('elements/e4', '不该执行'), { actor: 'person', session: 's1', writeId })).recorded, true);
  assert.ok((await readOps(state, id)).every((line) => line.writeId !== 'inks'));
  // 把编号从记录里抹掉（旧版本写的记录就是这样）：照常执行。
  await third.close();
  const log = join(state, 'files', id, 'ops.jsonl');
  await writeFile(log, (await readFile(log, 'utf8')).replace(/,"writeId":"[^"]*"/g, ''));
  const old = await restart();
  const rerun = await old.write(id, set('elements/e3', '旧记录上照常写'), { actor: 'person', session: 's1', writeId: 'w1' });
  assert.deepEqual([rerun.recorded, rerun.documents['elements/e3'].text], [undefined, '旧记录上照常写']);
});

test('回执分得清点名写的和规整顺带改的：加元素带出来的先后不算点名；重放、重启后交回的也一样', async (t) => {
  const { buffer, id, state, mock } = await start(t);
  const create = [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 0, text: '新的' } }, { op: 'update', path: 'elements/e3', patch: {} }];
  const write = (from) => from.write(id, create, { actor: 'person', session: 's1', writeId: 'w1' });
  const first = await write(buffer);
  assert.deepEqual([Object.keys(first.documents).sort(), first.named], [['board/meta', 'elements/e3', 'elements/n1'], ['elements/n1', 'elements/e3']]);
  assert.deepEqual((await write(buffer)).named, first.named);
  await buffer.close();
  const again = createBuffer({ host: mock.host, state, ...FAST });
  t.after(() => again.close());
  const replayed = await write(again);
  assert.deepEqual([replayed.recorded, replayed.named], [true, first.named]);
});

test('写回：停手后才落盘，连续改动往后推；写出的文件可再读回，meta.json 记下新哈希', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { buffer, id, file, state } = await start(t, { writeDelayMs: 200 });
  const drain = () => buffer.write(id, [], { actor: 'person' });
  const original = await readFile(file, 'utf8');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '一' } }], { actor: 'person' });
  t.mock.timers.tick(150);
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '二' } }], { actor: 'person' });
  t.mock.timers.tick(150);
  await drain();
  assert.equal(await readFile(file, 'utf8'), original, '离上次改动只过了 150 毫秒，不写回');
  t.mock.timers.tick(50);
  await drain();
  const written = await readFile(file, 'utf8');
  assert.notEqual(written, original, '停手满 200 毫秒，写回');
  assert.equal((await fileItems(file)).e3.text, '二');
  assert.equal('preview' in JSON.parse(written), false);
  const { documents } = parseBoardText(written);
  assert.deepEqual(documents.get('elements/e3'), (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data);
  assert.equal((await readJson(join(state, 'files', id, 'meta.json'))).hash, sha256(written));
});

test('写回是原子的：同时读文件的一方只会读到完整的文件，写完不留临时文件', async (t) => {
  const { buffer, id, file, workspace } = await start(t, { writeDelayMs: 0 });
  let reads = 0;
  let stop = false;
  const torn = [];
  const reader = (async () => {
    while (!stop) {
      try {
        parseBoardText(await readFile(file, 'utf8'));
      } catch (error) {
        torn.push(error.message);
      }
      reads += 1;
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  const big = 'x'.repeat(3000);
  for (let i = 0; i < 30; i++) {
    await buffer.write(id, [{ op: 'set', path: `elements/big${i}`, data: { type: 'text', x: i, y: 0, text: `${big}${i}` } }], { actor: 'agent' });
    await buffer.flush(id);
  }
  stop = true;
  await reader;
  assert.ok(reads > 0);
  assert.deepEqual(torn, [], '读到了写了一半的文件');
  assert.equal(Object.keys(await fileItems(file)).filter((key) => key.startsWith('big')).length, 30);
  assert.deepEqual((await readdir(workspace)).sort(), ['board.board.json']);
});

test('意外退出后的残留：上次没改名、超过一定时间的临时文件在载入时删掉，刚写的和别的文件不碰，原文件不受影响', async (t) => {
  const env = await setup();
  const original = await readFile(env.file, 'utf8');
  const leftover = `${env.file}.0123456789ab.tmp`;
  const old = new Date(Date.now() - ORPHAN_TEMP_MS - 1000);
  await writeFile(leftover, original.slice(0, 200)); // 写了一半就退出了
  await utimes(leftover, old, old);
  await writeFile(`${env.file}.fedcba987654.tmp`, original.slice(0, 100)); // 刚写的：可能是别的进程正在写回
  for (const name of ['other.0123456789ab.tmp', 'board.board.json.0123456789ab.tmp.bak', 'board.board.json.01234567.tmp']) {
    await writeFile(join(env.workspace, name), 'not ours');
    await utimes(join(env.workspace, name), old, old);
  }
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  assert.deepEqual((await readdir(env.workspace)).sort(), [
    'board.board.json', 'board.board.json.01234567.tmp', 'board.board.json.0123456789ab.tmp.bak', 'board.board.json.fedcba987654.tmp', 'other.0123456789ab.tmp',
  ]);
  await rm(`${env.file}.fedcba987654.tmp`);
  assert.equal(await readFile(env.file, 'utf8'), original);
  assert.equal((await buffer.snapshot(id)).documents.length, 14);
});

test('外部改动盖过了所有没写回的修改：合并后内存与文件一致，推 saved', async (t) => {
  const { buffer, id, file, handler } = await start(t, { writeDelayMs: 60_000 });
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '内存里改的' } }], { actor: 'person' });
  assert.equal((await buffer.snapshot(id)).saved, false);
  await replaceExternally(file, setText('e3', '文件里改的'));
  await waitFor(() => stream.events.some((event) => event.type === 'saved'), 'saved');
  assert.deepEqual(stream.events.map((event) => event.type), ['reset', 'change', 'change', 'conflict', 'saved']);
  assert.equal((await buffer.snapshot(id)).saved, true);
  stream.close();
});

test('自己写回的改动不触发重新载入；之后的外部替换、就地写都能认出', async (t) => {
  const { buffer, id, file, handler } = await start(t);
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  // 只在内存里的文档（文件存不下），重新载入不会动它。
  await buffer.write(id, [{ op: 'set', path: 'board/inks', data: { colors: { ff0000: 1 } } }], { actor: 'person' });
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '自己改的' } }], { actor: 'person' });
  await waitFor(async () => (await fileItems(file)).e3.text === '自己改的', '写回');
  // saved 要等 ops.jsonl 追加完才推：等它到。
  await waitFor(() => stream.events.some((event) => event.type === 'saved'), 'saved');
  await sleep(200); // 只用来确认没有多余的事：写回后监听的那次核对不推外部改动的 change（机器慢时只是没查到，不会误报）
  // 写回后推一条 saved，没有外部改动的 change。
  assert.deepEqual(stream.events.map((event) => [event.type, event.actor]), [['reset', undefined], ['change', 'person'], ['change', 'person'], ['saved', undefined]]);
  assert.equal(stream.events.at(-1).hash, sha256(await readFile(file, 'utf8')));
  assert.equal((await buffer.snapshot(id)).saved, true);
  // 外部先写临时文件再改名。
  await replaceExternally(file, setText('e4', '外部替换'));
  await waitFor(() => stream.events.some((event) => event.actor === 'external'), '外部替换');
  // 外部就地写。
  await replaceExternally(file, setText('e5', '外部就地写'), true);
  await waitFor(() => stream.events.filter((event) => event.actor === 'external').length === 2, '外部就地写');
  const external = stream.events.filter((event) => event.actor === 'external');
  assert.deepEqual(Object.keys(external[0].changes), ['elements/e4']);
  assert.deepEqual(Object.keys(external[1].changes), ['elements/e5']);
  const docs = Object.fromEntries((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  assert.equal(docs['elements/e5'].text, '外部就地写');
  assert.deepEqual(docs['board/inks'], { colors: { ff0000: 1 } });
  stream.close();
});

test('外部改动和没写回的改动按元素合并：只外部改的用外部的，只内存改的留着，两边都改的以文件为准并记冲突', async (t) => {
  const { buffer, id, file, handler, state } = await start(t, { writeDelayMs: 60_000 });
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  await buffer.write(
    id,
    [
      { op: 'update', path: 'elements/e3', patch: { text: '内存里改的 e3' } },
      { op: 'update', path: 'elements/e5', patch: { text: '只在内存里改的 e5' } },
    ],
    { actor: 'person', session: 's1' },
  );
  await replaceExternally(file, (items) => {
    setText('e3', '文件里改的 e3')(items);
    setText('e4', '只在文件里改的 e4')(items);
  });
  await waitFor(() => stream.events.some((event) => event.type === 'conflict'), '冲突事件');
  const docs = Object.fromEntries((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  assert.equal(docs['elements/e3'].text, '文件里改的 e3');
  assert.equal(docs['elements/e4'].text, '只在文件里改的 e4');
  assert.equal(docs['elements/e5'].text, '只在内存里改的 e5');
  const change = stream.events.find((event) => event.actor === 'external');
  assert.deepEqual(Object.keys(change.changes).sort(), ['elements/e3', 'elements/e4']);
  const conflict = stream.events.find((event) => event.type === 'conflict');
  assert.equal(conflict.path, 'elements/e3');
  assert.equal(conflict.id, 'e3');
  assert.equal(conflict.mine.text, '内存里改的 e3');
  assert.equal(conflict.theirs.text, '文件里改的 e3');
  // flush 排在合并之后：等合并（含写 ops.jsonl）和随后的写回都做完。合并后还有内存的改动（e5），写回后文件里三者都在。
  await buffer.flush(id);
  const ops = await readOps(state, id);
  assert.deepEqual(ops.filter((op) => op.type === 'conflict').map((op) => [op.path, op.mine.text, op.theirs.text]), [['elements/e3', '内存里改的 e3', '文件里改的 e3']]);
  const items = await fileItems(file);
  assert.deepEqual([items.e3.text, items.e4.text, items.e5.text], ['文件里改的 e3', '只在文件里改的 e4', '只在内存里改的 e5']);
  // 合并后还有内存的改动（e5）时不推 saved，写回之后才推。
  const conflictAt = stream.events.indexOf(conflict);
  assert.deepEqual(stream.events.slice(conflictAt + 1).map((event) => event.type), ['saved']);
  stream.close();
});

test('外部改成读不了的文件：保留内存、不覆盖它，推 status；改好后合并并写回', async (t) => {
  const { buffer, id, file, handler } = await start(t, { writeDelayMs: 30 });
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  const valid = await readFile(file, 'utf8');
  await writeFile(file, valid.slice(0, 300));
  await waitFor(() => stream.events.some((event) => event.type === 'status' && event.problem?.code === 'bad_file'), 'bad_file');
  await buffer.write(id, [{ op: 'update', path: 'elements/e5', patch: { text: '坏的时候改的' } }], { actor: 'person' });
  await sleep(150); // 只用来确认没有多余的事：过了写回的停手时间（30 毫秒）也不写回
  assert.equal(await readFile(file, 'utf8'), valid.slice(0, 300), '文件坏着时不写回');
  assert.equal((await buffer.snapshot(id)).problem.code, 'bad_file');
  const fixed = JSON.parse(valid);
  fixed.items.find((item) => item.id === 'e4').text = '修好时外部改的';
  await writeFile(file, JSON.stringify(fixed));
  await waitFor(async () => (await fileItems(file).catch(() => ({}))).e5?.text === '坏的时候改的', '恢复后写回');
  assert.equal((await fileItems(file)).e4.text, '修好时外部改的');
  assert.ok(stream.events.some((event) => event.type === 'status' && event.problem === null));
  assert.equal((await buffer.snapshot(id)).problem, null);
  stream.close();
});

test('懒加载与释放：空闲后写回再释放；有连接时不释放；释放后按编号调用重新载入', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, writeDelayMs: 60_000, idleMs: 150 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer);
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  assert.deepEqual(buffer.loaded(), [id]);
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '释放前写回' } }], { actor: 'agent' });
  await waitFor(() => buffer.loaded().length === 0, '空闲释放');
  assert.equal((await fileItems(env.file)).e3.text, '释放前写回');
  // 按编号调用：重新载入。
  const stream = await connect(handler, id);
  assert.deepEqual(buffer.loaded(), [id]);
  await sleep(400); // 只用来确认没有多余的事：过了空闲时间（150 毫秒）也不释放
  assert.deepEqual(buffer.loaded(), [id], '有连接时不释放');
  stream.close();
  await waitFor(() => buffer.loaded().length === 0, '断开后释放');
  // 模块重启（新的缓冲层，同一个状态目录）：编号仍然有效，第一次调用时才载入。
  const restarted = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => restarted.close());
  assert.deepEqual(restarted.loaded(), []);
  const snapshot = await restarted.snapshot(id);
  assert.equal(snapshot.documents.find((doc) => doc.path === 'elements/e3').data.text, '释放前写回');
  assert.deepEqual(restarted.loaded(), [id]);
});

test('事件流在连上之前就被取消：不留订阅，空闲后照常释放，之后关闭缓冲层不出错', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, idleMs: 150 });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const response = await request(filesHandler(buffer), 'GET', `/files/${id}/events`);
  await response.body.cancel();
  await waitFor(() => buffer.loaded().length === 0, '空闲释放');
  await buffer.close();
});

test('事件流：不带快照，先发 ping；断线重连带上序号补发缺的事件；没带位置、纪元不同或缺的已不在时发 reset', async (t) => {
  const { buffer, id, handler } = await start(t, { writeDelayMs: 60_000, keepEvents: 3, heartbeatMs: 30 });
  const first = await connect(handler, id);
  await waitFor(() => first.events.length === 1, 'reset');
  // 第一块是 ping（很小），接着一条 reset：不占序号，位置是现在的；快照只经 /snapshot 取。
  assert.deepEqual(first.types.slice(0, 2), ['ping', 'reset']);
  const [reset] = first.events;
  const { epoch } = await buffer.snapshot(id);
  assert.deepEqual(reset, { type: 'reset', epoch, seq: 0 });
  const touch = (text) => buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text } }], { actor: 'person', origin: 'view-1' });
  await touch('一');
  await touch('二');
  await waitFor(() => first.events.length === 3, '两条改动');
  assert.deepEqual(first.events.slice(1).map((event) => [event.seq, event.origin, event.changes['elements/e3'].text]), [[1, 'view-1', '一'], [2, 'view-1', '二']]);
  // 每轮事件后最多还有一个冲刷块没到，多出来的才是心跳。
  const settled = first.pings;
  await waitFor(() => first.pings >= settled + 2, '心跳');
  first.close();
  await touch('三');
  // 补发：先 ping，再只发序号 2 之后的。
  const again = await connect(handler, id, `?since=2&epoch=${epoch}`);
  await waitFor(() => again.events.length === 1, '补发');
  assert.equal(again.types[0], 'ping');
  assert.deepEqual(again.events.map((event) => [event.type, event.seq]), [['change', 3]]);
  await touch('四');
  await waitFor(() => again.events.length === 2, '实时');
  assert.equal(again.events[1].seq, 4);
  again.close();
  // 纪元不同（模块重启过）：reset，位置是现在的。
  const otherEpoch = await connect(handler, id, '?since=4&epoch=0000');
  await waitFor(() => otherEpoch.events.length === 1, 'reset');
  assert.deepEqual(otherEpoch.events, [{ type: 'reset', epoch, seq: 4 }]);
  otherEpoch.close();
  // 只留 3 条（2、3、4），从 0 之后补不全：reset。
  const tooOld = await connect(handler, id, `?since=0&epoch=${epoch}`);
  await waitFor(() => tooOld.events.length === 1, 'reset');
  assert.deepEqual(tooOld.events, [{ type: 'reset', epoch, seq: 4 }]);
  tooOld.close();
  // 刚好从最早留着的那条之前接上：补发。
  const edge = await connect(handler, id, `?since=1&epoch=${epoch}`);
  await waitFor(() => edge.events.length === 3, '补发三条');
  assert.deepEqual(edge.events.map((event) => event.seq), [2, 3, 4]);
  edge.close();
  // 事件流里从来没有快照。
  assert.equal([first, again, otherEpoch, tooOld, edge].some((stream) => stream.types.includes('snapshot')), false);
});

// 冲刷块（service.mjs 的 events）：替身缓冲层交出 client，由测试直接往里发事件，看写出来的顺序。
// Mac 上一次大的写出，末尾要等这条流后面另有一次写出才交给页面，冲刷块就是这「另一次写出」（docs/coda-issues/7-mac-stream-large-write-tail-held.md）。
async function fakeStream() {
  const fake = { client: null, disconnected: 0 };
  const buffer = {
    snapshot: async () => ({}),
    connect: async (id, options, client) => {
      fake.client = client;
      client.send({ type: 'ping' });
      client.send({ type: 'reset', epoch: 'e', seq: 0 });
      return () => (fake.disconnected += 1);
    },
  };
  const controller = new AbortController();
  const response = await request(filesHandler(buffer), 'GET', '/files/x/events', undefined, { signal: controller.signal });
  return { fake, controller, stream: readEvents(response, controller) };
}

test('事件流的冲刷块：reset 后紧跟一个；一批事件只补一个；心跳后不补；空闲时不发', async () => {
  const { fake, stream } = await fakeStream();
  await waitFor(() => stream.types.length === 3, 'ping、reset 和冲刷块');
  assert.deepEqual(stream.types, ['ping', 'reset', 'ping']);
  fake.client.send({ type: 'change', seq: 1 });
  fake.client.send({ type: 'change', seq: 2 });
  fake.client.send({ type: 'saved', seq: 3 });
  await waitFor(() => stream.types.length === 7, '一批事件和冲刷块');
  fake.client.send({ type: 'ping' });
  await waitFor(() => stream.types.length >= 8, '心跳');
  await sleep(50); // 只用来确认没有多余的事：心跳后不补冲刷块（它排在 setTimeout(0)），空闲时也不发
  assert.deepEqual(stream.types, ['ping', 'reset', 'ping', 'change', 'change', 'saved', 'ping', 'ping']);
  stream.close();
});

test('事件流的冲刷块：断开或结束后不再写，同一轮里排着的冲刷块也不写', async () => {
  const aborted = await fakeStream();
  await waitFor(() => aborted.stream.types.length === 3, 'ping、reset 和冲刷块');
  aborted.fake.client.send({ type: 'change', seq: 1 });
  aborted.controller.abort();
  aborted.fake.client.send({ type: 'change', seq: 2 }); // 断开后再发：不抛错、不写
  await waitFor(() => aborted.stream.ended, '流结束');
  await sleep(20); // 只用来确认没有多余的事：同一轮排着的冲刷块（setTimeout(0)）没撤掉的话，会往已出错的流里写而抛错
  assert.equal(aborted.fake.disconnected, 1);
  assert.deepEqual(aborted.stream.types, ['ping', 'reset', 'ping', 'change']);

  const ended = await fakeStream();
  await waitFor(() => ended.stream.types.length === 3, 'ping、reset 和冲刷块');
  ended.fake.client.send({ type: 'change', seq: 1 });
  ended.fake.client.end();
  ended.fake.client.send({ type: 'change', seq: 2 });
  await waitFor(() => ended.stream.ended, '流结束');
  await sleep(20); // 只用来确认没有多余的事：同一轮排着的冲刷块（setTimeout(0)）没撤掉的话，会往已关的流里写而抛错
  assert.deepEqual(ended.stream.types, ['ping', 'reset', 'ping', 'change']);
});

test('服务：快照、写入（操作者记为 person）、读不了的文件和不认识的地址', async (t) => {
  const { handler, id, workspace, mock, state } = await start(t, { writeDelayMs: 60_000 });
  const snapshot = await (await request(handler, 'GET', `/files/${id}/snapshot`)).json();
  assert.equal(snapshot.seq, 0);
  const receipt = await (await request(handler, 'POST', `/files/${id}/write`, { writes: [{ op: 'update', path: 'elements/e3', patch: { text: '视图改的' } }], session: 's1', origin: 'v' })).json();
  assert.equal(receipt.seq, 1);
  assert.equal(snapshot.saved, true);
  assert.equal((await (await request(handler, 'GET', `/files/${id}/snapshot`)).json()).saved, false); // 还没写回
  assert.equal((await readOps(state, id))[0].actor, 'person');
  assert.equal((await request(handler, 'POST', `/files/${id}/write`, { writes: 'x' })).status, 400);
  assert.equal((await request(handler, 'GET', '/nothing')).status, 404);
  await mkdir(join(workspace, 'sub'));
  await writeFile(join(workspace, 'sub', 'bad.board.json'), '{"format":"open-artifacts-whiteboard","version":2,"items":[]}');
  const bad = await request(handler, 'POST', '/open', { session: 's1', path: 'sub/bad.board.json' });
  assert.equal(bad.status, 422);
  assert.match((await bad.json()).error.message, /只认 version 1/);
  assert.equal(await readFile(join(workspace, 'sub', 'bad.board.json'), 'utf8'), '{"format":"open-artifacts-whiteboard","version":2,"items":[]}');
  assert.equal(mock.queries.at(-1).resource.id, 's1');
});

test('activate 登记 files、boards、paste、transport 服务、agent 工具和它们的记录，导出缓冲层', async (t) => {
  const { mock } = await setup();
  const main = await import('../plugin/main.mjs');
  await main.activate(mock.coda);
  t.after(() => main.buffer.close());
  assert.deepEqual([...mock.services.keys()].sort(), ['boards', 'files', 'imaging', 'paste', 'transport']);
  const manifest = JSON.parse(await readFile(new URL('../plugin/package.json', import.meta.url), 'utf8'));
  const protocol = manifest.contributes.protocols[0];
  // agent 工具分在两个协议上（读写看、批注和版本是一个，按文字读写是一个），模块登记的是全部协议的操作。
  assert.deepEqual([...mock.operations.keys()].sort(), manifest.contributes.protocols.flatMap(({ name, operations }) => Object.keys(operations).map((operation) => `${name} ${operation}`)).sort());
  assert.deepEqual(mock.records.get(protocol.name), [{ key: 'artifacts', spec: { name: 'Artifacts' }, status: {} }]);
  assert.equal((await request(mock.services.get('files'), 'GET', '/files/000000000000000000000000/snapshot')).status, 404);
});

// 示例文件经缓冲层写回不变（只改再改回）：内容和原文件逐字节一致。
test('改了又改回：写回的文件与原文件一致', async (t) => {
  const { buffer, id, file } = await start(t, { writeDelayMs: 0 });
  const original = await readFile(file, 'utf8');
  const e3 = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data;
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '临时' } }], { actor: 'person' });
  await buffer.flush(id);
  await buffer.write(id, [{ op: 'set', path: 'elements/e3', data: e3 }], { actor: 'person' });
  await buffer.flush(id);
  assert.equal(await readFile(file, 'utf8'), original);
  assert.equal(boardText(parseBoardText(original).documents), original);
});

test('写回不丢内容：网页嵌入的正文、文字里的分享链接、作者字段原样留着', async (t) => {
  const { buffer, id, file } = await start(t, { writeDelayMs: 60_000 });
  const html = '<!doctype html><title>小应用</title><body><button onclick="go()">点我</button></body>';
  const link = '见 https://example.com/board?sk=abcdefghijklmnopqrstu 这里';
  await replaceExternally(file, (items) => {
    items.push({ id: 'h1', type: 'html', x: 0, y: 900, w: 300, h: 200, html });
    items.find((item) => item.id === 'e4').text = link;
    items.find((item) => item.id === 'e5').by = 'agent';
  });
  await waitFor(async () => (await buffer.snapshot(id)).documents.some((doc) => doc.path === 'elements/h1'), '载入外部改动');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '改别的元素' } }], { actor: 'person' });
  await buffer.flush(id);
  const items = await fileItems(file);
  assert.equal(items.e3.text, '改别的元素');
  assert.equal(items.h1.html, html);
  assert.equal(items.e4.text, link);
  assert.equal(items.e5.by, 'agent');
});

test('OA 读不了的元素不收：整批拒绝（invalid）', async (t) => {
  const { buffer, id } = await start(t, { writeDelayMs: 60_000 });
  const snapshot = await buffer.snapshot(id);
  const writes = [
    { op: 'update', path: 'elements/e3', patch: { text: '先改这个' } },
    { op: 'set', path: 'elements/bad', data: { type: 'no-such-type', x: 0, y: 0 } },
  ];
  await assert.rejects(buffer.write(id, writes, { actor: 'agent' }), (error) => error.code === 'invalid' && /elements\/bad/.test(error.message));
  assert.deepEqual(await buffer.snapshot(id), snapshot);
});

test('board/meta 两边都改：两边加的元素都留下、不算冲突；两边把标题改得不一样才算冲突', async (t) => {
  const { buffer, id, file, handler } = await start(t, { writeDelayMs: 60_000 });
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  const meta = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data;
  await buffer.write(
    id,
    [
      { op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '内存加的' } },
      { op: 'delete', path: 'elements/e10' },
      { op: 'set', path: 'board/meta', data: { ...meta, order: [...meta.order.filter((x) => x !== 'e10'), 'n1'] } },
    ],
    { actor: 'person' },
  );
  await replaceExternally(file, (items) => items.push({ id: 'x1', type: 'text', x: 0, y: 1000, text: '文件里加的' }));
  await waitFor(() => stream.events.some((event) => event.actor === 'external'), '外部改动');
  await buffer.flush(id);
  const written = await readJson(file);
  assert.deepEqual(written.items.map((item) => item.id), [...meta.order.filter((x) => x !== 'e10'), 'n1', 'x1']);
  assert.equal(stream.events.some((event) => event.type === 'conflict'), false);
  // 标题两边改得不一样：以文件为准，记冲突（id 为 null）。
  await buffer.write(id, [{ op: 'update', path: 'board/meta', patch: { title: '内存的标题' } }], { actor: 'person' });
  await replaceExternally(file, (_items, value) => (value.title = '文件的标题'));
  await waitFor(() => stream.events.some((event) => event.type === 'conflict'), '冲突');
  const conflict = stream.events.find((event) => event.type === 'conflict');
  assert.deepEqual([conflict.path, conflict.id, conflict.mine.title, conflict.theirs.title], ['board/meta', null, '内存的标题', '文件的标题']);
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data.title, '文件的标题');
  stream.close();
});

test('登记后把上级目录换成指向工作区外的链接：写回和重新载入都拒绝（outside_workspace），工作区外的文件不动', async (t) => {
  const env = await setup();
  const sample = await readFile(env.file, 'utf8');
  await mkdir(join(env.workspace, 'sub'));
  await writeFile(join(env.workspace, 'sub', 'b.board.json'), sample);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, writeDelayMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'sub/b.board.json' });
  const outside = await tempDir();
  await writeFile(join(outside, 'b.board.json'), sample);
  await rename(join(env.workspace, 'sub'), join(env.workspace, 'sub-old'));
  await symlink(outside, join(env.workspace, 'sub'));
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '不该写到工作区外' } }], { actor: 'person' });
  await buffer.flush(id);
  assert.equal(await readFile(join(outside, 'b.board.json'), 'utf8'), sample);
  assert.deepEqual(await readdir(outside), ['b.board.json'], '临时文件也不写到工作区外');
  assert.equal((await buffer.snapshot(id)).problem.code, 'outside_workspace');
  const restarted = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => restarted.close());
  await assert.rejects(restarted.snapshot(id), { code: 'outside_workspace' });
  // 关闭时改动写不回去：close 以失败结束（改动已在 ops.jsonl 里，下次载入时补写）。
  await assert.rejects(buffer.close(), (error) => error.unsaved.length === 1 && error.errors[0].code === 'outside_workspace');
});

const boardOf = (count) => JSON.stringify({
  format: 'open-artifacts-whiteboard',
  version: 1,
  title: '很多元素',
  outline: '',
  items: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, type: 'text', x: i * 10, y: 0, text: `${i}` })),
});
const elementPaths = async (buffer, id) => (await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/')).map((doc) => doc.path);

test('元素超过 OA 上限（800）：写入整批拒绝（too_many_elements）；外部合并后超限时不写回、保留改动，删到上限内再写', async (t) => {
  const { buffer, id, file } = await start(t, { writeDelayMs: 60_000 }, boardOf(800));
  const add = (name) => ({ op: 'set', path: `elements/${name}`, data: { type: 'text', x: 0, y: 100, text: name } });
  await assert.rejects(buffer.write(id, [add('n1')], { actor: 'agent' }), { code: 'too_many_elements' });
  assert.equal((await elementPaths(buffer, id)).length, 800);
  await buffer.write(id, [{ op: 'delete', path: 'elements/t0' }, add('n1')], { actor: 'agent' }); // 一删一加，仍是 800
  await buffer.flush(id);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).items.length, 800);
  // 外部合并：先写回成 799 个，再内存加一个（没写回）、文件里也加一个，各自 800，合起来 801。
  await buffer.write(id, [{ op: 'delete', path: 'elements/t1' }], { actor: 'agent' });
  await buffer.flush(id);
  await buffer.write(id, [add('m1')], { actor: 'agent' });
  await replaceExternally(file, (items) => items.push({ id: 'x1', type: 'text', x: 0, y: 200, text: 'x1' }));
  await waitFor(async () => (await elementPaths(buffer, id)).includes('elements/x1'), '外部改动');
  await buffer.flush(id);
  const onDisk = JSON.parse(await readFile(file, 'utf8')).items;
  assert.equal(onDisk.length, 800, '不把截断的结果写回');
  assert.ok(onDisk.some((item) => item.id === 'x1') && !onDisk.some((item) => item.id === 'm1'));
  assert.equal((await buffer.snapshot(id)).problem.code, 'too_many_elements');
  assert.equal((await elementPaths(buffer, id)).length, 801);
  await buffer.write(id, [{ op: 'delete', path: 'elements/t2' }], { actor: 'agent' });
  await buffer.flush(id);
  const after = JSON.parse(await readFile(file, 'utf8')).items.map((item) => item.id);
  assert.equal(after.length, 800);
  assert.ok(after.includes('m1') && after.includes('x1') && !after.includes('t2'));
  assert.equal((await buffer.snapshot(id)).problem, null);
});

test('board/meta 合并按字段：外部只改标题时，内存里还没写回的排序留着，不算冲突', async (t) => {
  const { buffer, id, file, handler } = await start(t, { writeDelayMs: 60_000 });
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  const meta = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data;
  const reordered = [meta.order[1], meta.order[0], ...meta.order.slice(2)];
  await buffer.write(id, [{ op: 'set', path: 'board/meta', data: { ...meta, order: reordered } }], { actor: 'person' });
  await replaceExternally(file, (_items, value) => (value.title = '文件里改的标题'));
  await waitFor(() => stream.events.some((event) => event.actor === 'external'), '外部改动');
  const merged = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data;
  assert.deepEqual([merged.title, merged.order], ['文件里改的标题', reordered]);
  await buffer.flush(id);
  const written = await readJson(file);
  assert.deepEqual([written.title, written.items.map((item) => item.id)], ['文件里改的标题', reordered]);
  assert.equal(stream.events.some((event) => event.type === 'conflict'), false);
  stream.close();
});

test('ops.jsonl 追加失败：整批失败（log_failed），内存、事件、文件都不动；之后的记录不接在残行后面', async (t) => {
  const { buffer, id, file, handler, state, mock } = await start(t, { writeDelayMs: 0 });
  const ops = join(state, 'files', id, 'ops.jsonl');
  const stream = await connect(handler, id);
  await waitFor(() => stream.events.length === 1, 'reset');
  const before = await buffer.snapshot(id);
  const original = await readFile(file, 'utf8');
  await rm(ops); // 已经有载入版本那一批
  await mkdir(ops); // 追加到目录上会失败
  const edit = (text) => [{ op: 'update', path: 'elements/e3', patch: { text } }];
  await assert.rejects(buffer.write(id, edit('记不下来'), { actor: 'person' }), { code: 'log_failed' });
  await buffer.flush(id);
  assert.deepEqual(await buffer.snapshot(id), before);
  assert.deepEqual(stream.events.map((event) => event.type), ['reset']);
  assert.equal(await readFile(file, 'utf8'), original);
  const response = await request(handler, 'POST', `/files/${id}/write`, { writes: edit('经服务') });
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error.code, 'log_failed');
  // 能写了：残行（上次追加写了一半）后面先写「#」和换行，残行读不成 JSON。
  await rm(ops, { recursive: true });
  await writeFile(ops, '{"at":"写了一半');
  await buffer.write(id, edit('记下来了'), { actor: 'person' });
  // 重启后载入时发现残行，同样先写「#」和换行。
  await buffer.close();
  await appendFile(ops, '{"at":"又一半');
  const restarted = createBuffer({ host: mock.host, state, ...FAST });
  t.after(() => restarted.close());
  await restarted.write(id, edit('重启后记的'), { actor: 'agent' });
  // 重启后载入时记录（被换过）和文件对不上，先记一批载入版本，再记这一批；都接在残行之后的新行上。
  // 中间还有写回前后记的两种行（type: writing、written）。
  const lines = (await readFile(ops, 'utf8')).split('\n');
  assert.deepEqual([lines[0], lines.at(-1)], ['{"at":"写了一半#', '']);
  assert.deepEqual(lines.filter((line) => line.endsWith('#')), ['{"at":"写了一半#', '{"at":"又一半#']);
  const parsed = lines.filter((line) => line && !line.endsWith('#')).map((line) => JSON.parse(line)).filter((line) => !line.load && line.type !== 'written' && line.type !== 'writing');
  assert.deepEqual(parsed.map((line) => line.after.text), ['记下来了', '重启后记的']);
});

// 心跳用 mock 的 setInterval（可控的时钟）：关闭后再拨过 10 个间隔，看有没有发。
test('close：返回后心跳、计时器、监听和订阅都停了，不再向结束的订阅发东西，之后的调用 unavailable', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { buffer, id } = await start(t, { heartbeatMs: 10 });
  const received = [];
  let ended = false;
  let afterEnd = 0;
  await buffer.connect(id, {}, {
    send: (event) => {
      if (ended) afterEnd += 1;
      received.push(event);
    },
    end: () => (ended = true),
  });
  t.mock.timers.tick(10);
  assert.equal(received.at(-1).type, 'ping');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '关之前改的' } }], { actor: 'person' });
  await buffer.close();
  assert.equal(ended, true);
  assert.equal(buffer.loaded().length, 0);
  t.mock.timers.tick(100);
  assert.equal(afterEnd, 0);
  await assert.rejects(buffer.snapshot(id), { code: 'unavailable' });
  await assert.rejects(buffer.write(id, [], { actor: 'person' }), { code: 'unavailable' });
});

test('日志写不进时的外部改动和冲突：留在待记队列、报 log_failed，写回成功也不清；能写后补记，全部记上才清除', async (t) => {
  const { buffer, id, file, state } = await start(t, { writeDelayMs: 60_000 });
  const ops = join(state, 'files', id, 'ops.jsonl');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '内存里改的 e3' } }, { op: 'update', path: 'elements/e5', patch: { text: '内存里改的 e5' } }], { actor: 'person' });
  await chmod(ops, 0o444); // 追加不进。改回来只有一步：先删再换回原来那份的话，后台可能正好在中间补记，写进的新文件随即被盖掉。
  await replaceExternally(file, (items) => {
    setText('e3', '文件里改的 e3')(items);
    setText('e4', '外部改的 e4')(items);
  });
  await waitFor(async () => (await buffer.snapshot(id)).problem?.code === 'log_failed', 'log_failed');
  const docs = Object.fromEntries((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  assert.deepEqual([docs['elements/e3'].text, docs['elements/e4'].text], ['文件里改的 e3', '外部改的 e4'], '内存照样跟上文件');
  // 还有内存改动（e5）要写回：写回成功，但记录还没补上，log_failed 不清。
  await buffer.flush(id);
  assert.equal((await fileItems(file)).e5.text, '内存里改的 e5');
  assert.equal((await buffer.snapshot(id)).problem.code, 'log_failed');
  // 日志能写了：下一批先补记外部改动和冲突，再记这一批，然后清除 log_failed。
  await chmod(ops, 0o644);
  await buffer.write(id, [{ op: 'update', path: 'elements/e6', patch: { color: 'red' } }], { actor: 'agent' });
  const lines = await readOps(state, id);
  assert.deepEqual(
    lines.map((line) => [line.type ?? line.op, line.actor, line.path]),
    [
      ['update', 'person', 'elements/e3'],
      ['update', 'person', 'elements/e5'],
      ['set', 'external', 'elements/e3'],
      ['set', 'external', 'elements/e4'],
      ['conflict', 'external', 'elements/e3'],
      ['disk', undefined, undefined], // 文件里改成了什么（恢复时用），不是一条改动记录
      ['update', 'agent', 'elements/e6'],
    ],
  );
  assert.equal(lines[4].mine.text, '内存里改的 e3');
  assert.equal((await buffer.snapshot(id)).problem, null);
});

test('元素已超过上限时：增加元素的批仍拒绝，只删、只改的批照收，分批删回上限以内后恢复写回', async (t) => {
  const { buffer, id, file } = await start(t, { writeDelayMs: 60_000 }, boardOf(790));
  assert.equal((await elementPaths(buffer, id)).length, 790);
  const add = (name) => ({ op: 'set', path: `elements/${name}`, data: { type: 'text', x: 0, y: 100, text: name } });
  const remove = (from, to) => Array.from({ length: to - from }, (_, i) => ({ op: 'delete', path: `elements/t${from + i}` }));
  // 内存加 10 个（没写回），文件里也加 10 个：各自 800，合起来 810。
  await buffer.write(id, Array.from({ length: 10 }, (_, i) => add(`m${i}`)), { actor: 'agent' });
  await replaceExternally(file, (items) => items.push(...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, type: 'text', x: 0, y: 200, text: `x${i}` }))));
  await waitFor(async () => (await elementPaths(buffer, id)).length === 810, '合并到 810 个');
  const onDisk = await readFile(file, 'utf8');
  await buffer.flush(id);
  assert.equal((await buffer.snapshot(id)).problem.code, 'too_many_elements');
  await assert.rejects(buffer.write(id, [add('n1')], { actor: 'agent' }), { code: 'too_many_elements' });
  await assert.rejects(buffer.write(id, [...remove(0, 1), add('n1'), add('n2')], { actor: 'agent' }), { code: 'too_many_elements' }, '净增加也拒绝');
  await buffer.write(id, [{ op: 'update', path: 'elements/t100', patch: { text: '只改' } }], { actor: 'person' });
  await buffer.write(id, [...remove(0, 4), add('n1')], { actor: 'agent' }); // 净减 3：807
  await buffer.write(id, remove(4, 8), { actor: 'agent' }); // 803
  await buffer.flush(id);
  assert.equal(await readFile(file, 'utf8'), onDisk, '仍超限：不写回');
  assert.equal((await buffer.snapshot(id)).problem.code, 'too_many_elements');
  await buffer.write(id, remove(8, 11), { actor: 'agent' }); // 800
  await buffer.flush(id);
  const items = (await readJson(file)).items;
  assert.equal(items.length, 800);
  assert.ok(['m0', 'x9', 'n1'].every((name) => items.some((item) => item.id === name)));
  assert.equal(items.find((item) => item.id === 't100').text, '只改');
  assert.equal((await buffer.snapshot(id)).problem, null);
});

// close 的三条约定。心跳用 mock 的 setInterval（可控的时钟）。
test('close：一个文件写回出错不影响别的文件清理，全部清完后以 AggregateError 拒绝', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const env = await setup();
  await writeFile(join(env.workspace, 'second.board.json'), await readFile(env.file, 'utf8'));
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, writeDelayMs: 60_000, heartbeatMs: 10 });
  t.after(() => buffer.close().catch(() => {}));
  const first = await buffer.open({ session: 's1', path: 'board.board.json' });
  const second = await buffer.open({ session: 's1', path: 'second.board.json' });
  const clients = [first, second].map(() => ({ ended: false, afterEnd: 0 }));
  for (const [index, { id }] of [first, second].entries()) {
    const client = clients[index];
    await buffer.connect(id, {}, { send: () => client.ended && (client.afterEnd += 1), end: () => (client.ended = true) });
  }
  await buffer.write(first.id, [{ op: 'update', path: 'elements/e3', patch: { text: '关之前改的' } }], { actor: 'person' });
  // 第一个文件写回时 meta.json 写不了（它成了目录）。
  const meta = join(env.state, 'files', first.id, 'meta.json');
  await rm(meta);
  await mkdir(meta);
  await assert.rejects(buffer.close(), (error) => error instanceof AggregateError && error.errors.length === 1);
  assert.deepEqual(clients.map((client) => client.ended), [true, true]);
  assert.equal(buffer.loaded().length, 0);
  t.mock.timers.tick(100);
  assert.deepEqual(clients.map((client) => client.afterEnd), [0, 0]);
});

test('close：并发、重复调用拿到同一个结果', async (t) => {
  const { buffer, id } = await start(t);
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '关之前改的' } }], { actor: 'person' });
  const a = buffer.close();
  const b = buffer.close();
  assert.equal(a, b);
  await Promise.all([a, b]);
  assert.equal(buffer.close(), a);
  assert.equal(buffer.loaded().length, 0);
});

test('close：之后所有入口一律 unavailable，不进登记、载入等任何逻辑', async (t) => {
  const { buffer, id, mock, state, workspace } = await start(t);
  await buffer.close();
  await writeFile(join(workspace, 'new.board.json'), await readFile(join(workspace, 'board.board.json')));
  const queries = mock.queries.length;
  const files = await readdir(join(state, 'files'));
  const calls = [
    buffer.open({ session: 's1', path: 'new.board.json' }),
    buffer.snapshot(id),
    buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: 'x' } }], { actor: 'person' }),
    buffer.connect(id, {}, { send() {}, end() {} }),
    buffer.flush(id),
  ];
  for (const call of calls) await assert.rejects(call, { code: 'unavailable' });
  assert.equal(mock.queries.length, queries, '没有去查工作目录');
  assert.deepEqual(await readdir(join(state, 'files')), files, '没有登记新文件');
  assert.equal(buffer.loaded().length, 0);
});

test('关闭时没写进文件：close 以失败结束并列出文件，不另存恢复文件；写回条件恢复后再载入，按 ops.jsonl 补写，版本只有这一批', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, writeDelayMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  await buffer.write(
    id,
    [
      { op: 'update', path: 'elements/e3', patch: { text: '没写回的 e3' } },
      { op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '没写回的新元素' } },
      { op: 'delete', path: 'elements/e10' },
    ],
    { actor: 'person' },
  );
  const expected = Object.fromEntries((await buffer.snapshot(id)).documents.filter((doc) => doc.path !== 'board/inks').map((doc) => [doc.path, doc.data]));
  // 目标路径换成目录：写回会失败。
  await rename(env.file, `${env.file}.moved`);
  await mkdir(env.file);
  const error = await buffer.close().then(() => null, (reason) => reason);
  assert.ok(error instanceof AggregateError);
  assert.deepEqual(error.unsaved, [{ id, path: 'board.board.json' }]);
  assert.match(error.errors[0].message, /记在 ops\.jsonl 里，下次载入时补写/);
  assert.deepEqual((await readdir(join(env.state, 'files', id))).filter((name) => name.includes('recovery')), []);
  // 写回条件恢复后，按编号重新载入：文件还是最后写出的那份，补写标记之后的批。
  await rm(env.file, { recursive: true });
  await rename(`${env.file}.moved`, env.file);
  const restarted = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => restarted.close());
  const snapshot = await restarted.snapshot(id);
  assert.equal(snapshot.problem, null);
  assert.equal(snapshot.saved, true);
  assert.deepEqual(Object.fromEntries(snapshot.documents.filter((doc) => doc.path !== 'board/inks').map((doc) => [doc.path, doc.data])), expected);
  const items = await fileItems(env.file);
  assert.equal(items.e3.text, '没写回的 e3');
  assert.equal(items.n1.text, '没写回的新元素');
  assert.equal('e10' in items, false);
  assert.equal(snapshot.version, 2, '没有多出版本');
});

// 空闲计时用 mock 的 setTimeout（可控的时钟）；flush 不算调用，排在释放之后，等它做完。
test('空闲释放：没写进文件就不释放，改动留在内存；写回条件恢复后，下次到点先写回再释放', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { buffer, id, file } = await start(t, { writeDelayMs: 60_000, idleMs: 1000 });
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '释放前要写回的' } }], { actor: 'person' });
  await rename(file, `${file}.moved`);
  await mkdir(file);
  t.mock.timers.tick(1000);
  await buffer.flush(id);
  assert.deepEqual(buffer.loaded(), [id], '没写进文件，不释放');
  await rm(file, { recursive: true });
  await rename(`${file}.moved`, file);
  t.mock.timers.tick(1000);
  const deadline = Date.now() + 5000;
  while (buffer.loaded().length > 0 && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(buffer.loaded(), [], '写回成功后释放');
  assert.equal((await fileItems(file)).e3.text, '释放前要写回的');
});
