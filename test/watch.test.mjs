// 缓冲层发现外部改动的监听：同一进程里别的目录监听增减（另一块白板载入、释放）时也不能漏。
// macOS 上 Node 的目录监听（FSEvents）一个进程共用一条事件流，每增减一个目录监听就重建一次，重建的间隙里的事件会丢；
// 这里用一组不停开关的目录监听造出这种间隙。别的平台上本来就不丢，用例照样应当通过。
import assert from 'node:assert/strict';
import fs, { readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { realFolderWatch } from './support/folder-watch.mjs';
import { readEvents, readOps, request, setup, sleep, tempDir, waitFor } from './support/mock-coda.mjs';

realFolderWatch(); // 这一份查的就是系统的监听

const FAST = { writeDelayMs: 40, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const ROUNDS = 20;
// 等多久才算漏：机器忙时认出来能晚上一两秒，晚了不是漏。
const PATIENCE = 10_000;

// 同一进程里不停地开关别的目录的监听，直到返回的函数被调用。
async function churnWatchers(t) {
  const dirs = await Promise.all([1, 2, 3, 4].map(() => tempDir('coda-artifacts-churn-')));
  let stop = false;
  const running = (async () => {
    for (let k = 0; !stop; k++) {
      // 两次 sleep 只是开关的节奏（造出监听重建的间隙），断言不依赖它。
      const watcher = watch(dirs[k % dirs.length], () => {});
      await sleep(2);
      watcher.close();
      await sleep(2);
    }
  })();
  const end = () => {
    stop = true;
    return running;
  };
  t.after(end);
  return end;
}

async function open(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  return { ...env, buffer, id, events };
}

// 外部改元素 e3 的文字：替换（先写临时文件再改名）或就地写。
async function editExternally(file, text, inPlace) {
  const value = JSON.parse(await readFile(file, 'utf8'));
  value.items.find((item) => item.id === 'e3').text = text;
  const content = JSON.stringify(value, null, 2);
  if (inPlace) return writeFile(file, content);
  await writeFile(`${file}.external`, content);
  await rename(`${file}.external`, file);
}

const sawExternal = (events, text) => events.some((event) => event.type === 'change' && event.actor === 'external' && event.changes['elements/e3']?.text === text);

test('别的目录监听不停增减时，外部替换、就地写都能认出（不碰文件、不轮询）', async (t) => {
  const { file, events } = await open(t);
  const stopChurn = await churnWatchers(t);
  const missed = [];
  for (let i = 0; i < ROUNDS; i++) {
    const text = `外部第 ${i} 次`;
    await editExternally(file, text, i % 2 === 1);
    await waitFor(() => sawExternal(events, text), text, PATIENCE).catch(() => missed.push(text));
    await sleep(Math.random() * 30); // 只是错开下一次改动的时机，断言不依赖它
  }
  await stopChurn();
  assert.deepEqual(missed, [], `${ROUNDS} 次外部改动里漏了 ${missed.length} 次`);
});

test('载入后立即外部改：别的目录监听不停增减时也能认出', async (t) => {
  const stopChurn = await churnWatchers(t);
  const missed = [];
  for (let i = 0; i < ROUNDS / 2; i++) {
    const { file, events } = await open(t);
    const text = `载入后立即改 ${i}`;
    await editExternally(file, text, i % 2 === 1);
    await waitFor(() => sawExternal(events, text), text, PATIENCE).catch(() => missed.push(text));
  }
  await stopChurn();
  assert.deepEqual(missed, [], `${ROUNDS / 2} 次里漏了 ${missed.length} 次`);
});

// 就地写紧跟着替换（中间不等）：kqueue 把两次合成一个事件，带 extend 时报成 change 而不是 rename。
// 监听要按 inode 认出文件已经换了、重新挂上，否则之后只剩目录监听（会丢）。
test('就地写紧跟着替换（事件合并）后，之后的就地写照样认出', async (t) => {
  const { file, events } = await open(t);
  const stopChurn = await churnWatchers(t);
  const missed = [];
  for (let round = 0; round < 3; round++) {
    // 同步地写：两次改动之间事件循环不转，kqueue 只能合成一个事件交上来。
    const value = JSON.parse(readFileSync(file, 'utf8'));
    value.items.find((item) => item.id === 'e3').text = `合并前就地写 ${round}`;
    writeFileSync(file, JSON.stringify(value, null, 2) + ' '.repeat(round + 1));
    value.items.find((item) => item.id === 'e3').text = `紧跟着替换 ${round}`;
    writeFileSync(`${file}.external`, JSON.stringify(value, null, 2));
    renameSync(`${file}.external`, file);
    await waitFor(() => sawExternal(events, `紧跟着替换 ${round}`), `紧跟着替换 ${round}`, PATIENCE).catch(() => missed.push(`紧跟着替换 ${round}`));
    for (let i = 0; i < 6; i++) {
      const text = `之后就地写 ${round}-${i}`;
      await editExternally(file, text, true);
      await waitFor(() => sawExternal(events, text), text, PATIENCE).catch(() => missed.push(text));
    }
  }
  await stopChurn();
  assert.deepEqual(missed, [], `漏了 ${missed.length} 次`);
});

// 文件不在时挂不上文件监听，重建只能靠目录监听（FSEvents，刚挂上时可能还没生效）或下一次核对：这里走 agent 读时的核对，结果是确定的。
test('文件被删掉后重新建出来：agent 读时核对认出新内容并重新挂上监听，之后的就地写照样认出', async (t) => {
  const { file, events, buffer, id } = await open(t);
  const original = await readFile(file, 'utf8');
  await rm(file);
  await waitFor(() => events.some((event) => event.type === 'status' && event.problem?.code === 'missing'), 'missing');
  const value = JSON.parse(original);
  value.items.find((item) => item.id === 'e3').text = '重新建出来的';
  await writeFile(file, JSON.stringify(value, null, 2));
  const snapshot = await buffer.snapshot(id, { checkDisk: true });
  assert.equal(snapshot.problem, null);
  assert.equal(snapshot.documents.find((doc) => doc.path === 'elements/e3').data.text, '重新建出来的');
  assert.ok(sawExternal(events, '重新建出来的'));
  await editExternally(file, '之后就地写的', true);
  await waitFor(() => sawExternal(events, '之后就地写的'), '之后就地写');
});

test('没变的文件：agent 读时的核对不推事件', async (t) => {
  const { buffer, id, events } = await open(t);
  await sleep(100); // 错开挂上后的那次核对，下面只数 agent 读时的核对；那次核对对没变的文件同样不推事件，没等到也不影响断言
  const before = events.length;
  await buffer.snapshot(id, { checkDisk: true });
  await buffer.snapshot(id, { checkDisk: true });
  assert.equal(events.length, before);
});

// 同目录别的文件不停有事件（间隔比 watchDelayMs 短）：已经排定的核对不能被它们往后推，白板的外部改动照样按时同步。
// 不靠真实文件事件的时序：换掉 fs.watch（syncBuiltinESMExports 让缓冲层拿到的 watch 也跟着换），直接调用目录监听的回调，
// 文件监听不报任何事件；计时器用 mock，按毫秒推进。每次事件都重置计时器的写法在这里确定失败。
test('同目录别的文件持续有事件时，外部改动仍在时限内同步', async (t) => {
  const env = await setup();
  const watchDelayMs = 300;
  const real = fs.watch;
  let directory = null; // 目录监听的回调
  fs.watch = (path, listener) => {
    if (path === env.workspace) directory = listener;
    const fake = new EventEmitter();
    fake.close = () => {};
    return fake;
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.watch = real;
    syncBuiltinESMExports();
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST, watchDelayMs });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  assert.equal(typeof directory, 'function', '目录监听的回调');
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  t.mock.timers.tick(watchDelayMs); // 挂上后的那次核对
  await buffer.flush(id);
  await editExternally(env.file, '别的文件吵着时改', true);
  // 每 100 毫秒一个别的文件的事件，一共 1000 毫秒：比 watchDelayMs 长得多，但事件之间的间隔总比它短。
  for (let elapsed = 0; elapsed < 1000; elapsed += 100) {
    directory('rename', 'other.txt');
    t.mock.timers.tick(100);
  }
  await buffer.flush(id); // 排在到点的那次核对后面
  assert.ok(sawExternal(events, '别的文件吵着时改'), '事件还在不停地来，第一次排定的核对已经按时做了');
});

// 监听的通知丢了（不靠真实的文件事件：换掉 fs.watch，文件监听、目录监听都不报任何事件），文件已在内存里：
// 视图启动（/open 再 /snapshot）拿到的得是磁盘上的新内容，外部改动照常记成一个版本；用旧快照的位置连事件流，连上时的核对也会补发。
async function silentWatch(t) {
  const real = fs.watch;
  fs.watch = () => Object.assign(new EventEmitter(), { close() {} });
  syncBuiltinESMExports();
  t.after(() => {
    fs.watch = real;
    syncBuiltinESMExports();
  });
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...FAST });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer);
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const text = (snapshot) => snapshot.documents.find((doc) => doc.path === 'elements/e3').data.text;
  return { ...env, buffer, handler, id, text };
}

test('监听的通知丢了：视图重新打开（/open 再 /snapshot）拿到磁盘上的新内容，外部改动记成一个版本', async (t) => {
  const { file, handler, id, state, text } = await silentWatch(t);
  const before = (await (await request(handler, 'GET', `/files/${id}/snapshot`)).json());
  await editExternally(file, '通知丢了之后的外部改动', true);
  assert.notEqual(text(before), '通知丢了之后的外部改动');
  const opened = await request(handler, 'POST', '/open', { session: 's1', path: 'board.board.json' });
  assert.equal(opened.status, 200);
  const after = await (await request(handler, 'GET', `/files/${id}/snapshot`)).json();
  assert.equal(text(after), '通知丢了之后的外部改动');
  const external = (await readOps(state, id)).filter((line) => line.actor === 'external');
  assert.equal(external.length, 1);
});

test('监听的通知丢了：用旧快照的位置连事件流，连上时的核对把外部改动补发过来', async (t) => {
  const { file, handler, id } = await silentWatch(t);
  const stale = await (await request(handler, 'GET', `/files/${id}/snapshot`)).json();
  await editExternally(file, '重连前的外部改动', true);
  const controller = new AbortController();
  const stream = readEvents(await request(handler, 'GET', `/files/${id}/events?since=${stale.seq}&epoch=${stale.epoch}`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  await waitFor(() => sawExternal(stream.events, '重连前的外部改动'), '补发的外部改动');
});
