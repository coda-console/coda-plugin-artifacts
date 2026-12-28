// 外部程序就地写读到一半（buffer.mjs「就地写到一半」）：写到一半也解析得过的格式，读到的半截不当真；有没落盘的改动时等文件静下来
// 才合并、写回，等有上限。计时器用手动的：什么时候到点由用例决定，外部程序的每一步插在想插的地方。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { QUIET_LIMIT_MS, QUIET_MS, QUIET_PROBE_MS, createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { setup } from './support/mock-coda.mjs';
import { textFormat } from './support/text-format.mjs';

const FULL = '# 标题\n\n第一段。\n\n第二段。\n\n第三段。\n';
const child = fileURLToPath(new URL('./support/crash-quiet-write.mjs', import.meta.url));

// 「读的中途文件又变了」要插在读和读完核对之间：测试里的文本格式在解码时接着往文件里写。
let midRead = { path: null, left: 0 };
registerFormat({
  ...textFormat,
  decode: (bytes) => {
    if (midRead.left > 0) {
      midRead.left -= 1;
      appendFileSync(midRead.path, '还在写\n');
    }
    return bytes.toString('utf8');
  },
});

function manualClock() {
  const timers = new Set();
  const waiting = [];
  const armedCount = new Map();
  return {
    setTimeout(run, ms) {
      const timer = { run, ms };
      timers.add(timer);
      armedCount.set(ms, (armedCount.get(ms) ?? 0) + 1);
      for (const one of waiting.filter((each) => each.ms === ms)) one.resolve();
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
    count: (ms) => armedCount.get(ms) ?? 0,
    pending: (ms) => [...timers].some((one) => one.ms === ms),
    armed: (ms) => new Promise((resolve) => waiting.push({ ms, resolve })),
    // 让起着的这种计时到点，回答到了几个。
    async fire(ms) {
      const due = [...timers].filter((one) => one.ms === ms);
      for (const timer of due) {
        timers.delete(timer);
        await timer.run();
      }
      return due.length;
    },
  };
}

// 静默计时（到了上限之后是那一小下的计时）不断到点，直到 `promise` 办完。
async function finish(clock, promise) {
  let done = false;
  const settled = Promise.resolve(promise).finally(() => { done = true; });
  settled.catch(() => {});
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve));
    if (!done) await clock.fire(QUIET_MS);
    if (!done) await clock.fire(QUIET_PROBE_MS);
  }
  return settled;
}

// 办完了，或者开始推迟了（起了上限计时）。从前的代码不会推迟：办完就往下走，由后面的断言指出问题。
const doneOrPutOff = (clock, promise) => Promise.race([promise, clock.armed(QUIET_LIMIT_MS)]);

async function world(t, { content = FULL, path = 'notes.md' } = {}) {
  const env = await setup();
  const file = join(env.workspace, path);
  if (content !== null) await writeFile(file, content);
  const clock = manualClock();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 600_000, watchDelayMs: 600_000, clock });
  t.after(() => finish(clock, buffer.close()).catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path });
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  await buffer.snapshot(id, { checkDisk: true }); // 连上时会核对一次，等它做完，别和用例的写撞上
  const document = async () => (await buffer.snapshot(id)).documents.find((one) => one.path === TEXT_PATH);
  const type = async (change) => {
    const { data, sha256: ifMatch } = await document();
    await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: change(data.text) }, ifMatch }], { actor: 'person', session: 's1' });
  };
  const check = () => buffer.snapshot(id, { checkDisk: true });
  return { env, file, clock, buffer, id, events, document, type, check, conflicts: () => events.filter((event) => event.type === 'conflict') };
}

for (const [label, half] of [['清空了还没写', ''], ['只写了前一段', FULL.slice(0, 12)]]) {
  for (const [where, typed] of [['开头', (text) => text.replace('第一段。', '人打的。第一段。')], ['段末', (text) => text.replace('第三段。', '第三段。人打的。')]]) {
    test(`外部就地写读到一半（${label}），人在${where}打的字还没落盘：等写完再合，两边都在、没有冲突`, async (t) => {
      const w = await world(t);
      await w.type(typed);
      await writeFile(w.file, half);
      const checking = w.check();
      await doneOrPutOff(w.clock, checking);
      assert.ok((await w.document()).data.text.includes('第二段'), '半截不并进来');
      const after = where === '开头' ? `${FULL}\n外部加的一段。\n` : FULL.replace('第一段。', '第一段。外部加的。');
      await writeFile(w.file, after);
      await finish(w.clock, checking);
      await finish(w.clock, w.buffer.flush(w.id));
      const out = await readFile(w.file, 'utf8');
      assert.ok(out.includes('人打的') && out.includes('外部加的'), out);
      assert.deepEqual(w.conflicts(), []);
    });
  }
}

test('外部程序清空后边写边停，中间人打了字：写回等它静下来，停顿后写的那段没有丢', async (t) => {
  const w = await world(t, { content: '# 标题\n\n旧内容。\n' });
  const producer = await open(w.file, 'w');
  await producer.write('# 标题\n\n输出第一段。\n');
  await w.check(); // 没有要保的改动：照旧马上并进来
  assert.ok((await w.document()).data.text.includes('输出第一段'));
  await w.type((text) => `人打的。\n\n${text}`);
  const flushing = w.buffer.flush(w.id); // 停手后的写回
  await doneOrPutOff(w.clock, flushing);
  await producer.write('输出第二段。\n');
  await producer.close();
  await finish(w.clock, flushing);
  await finish(w.clock, w.buffer.flush(w.id));
  const out = await readFile(w.file, 'utf8');
  for (const part of ['人打的', '输出第一段', '输出第二段']) assert.ok(out.includes(part), `${part}：${out}`);
});

test('对方一直在写：到上限按现在的办法合并、记冲突；等的这段时间人打的字已经在版本记录里', async (t) => {
  const w = await world(t);
  await w.type((text) => text.replace('第一段。', '人打的那一句。'));
  const external = (n) => writeFile(w.file, FULL.replace('第一段。', `外部换成了第 ${n} 遍，越写越长${'。'.repeat(n)}`));
  await external(1);
  const checking = w.check();
  let done = false;
  checking.finally(() => { done = true; }).catch(() => {});
  await doneOrPutOff(w.clock, checking);
  for (let n = 2; n <= 5; n += 1) {
    await external(n);
    await w.clock.fire(QUIET_MS); // 到点时文件又变了：接着等
  }
  assert.equal(done, false);
  const history = await readHistory(w.env.state, w.id);
  assert.ok((await stateAt(w.env.state, w.id, history.head, history)).get(TEXT_PATH).text.includes('人打的那一句'));
  assert.ok(!(await readFile(w.file, 'utf8')).includes('人打的'), '还没写回');
  await w.clock.fire(QUIET_LIMIT_MS);
  await finish(w.clock, checking);
  assert.ok((await w.document()).data.text.includes('第 5 遍'));
  assert.equal(w.conflicts().length, 1);
  assert.ok(w.conflicts()[0].mine.text.includes('人打的那一句'));
});

test('flush 等着的时候人又打了字（另排了写回）：静下来后这一次 flush 照样写出去', async (t) => {
  const w = await world(t);
  await w.type((text) => `人打的。\n\n${text}`);
  await writeFile(w.file, FULL); // 同样的字节又写了一遍：文件动过、内容没变
  const flushing = w.buffer.flush(w.id);
  await doneOrPutOff(w.clock, flushing);
  await w.type((text) => `又打的。\n\n${text}`);
  await finish(w.clock, flushing);
  const out = await readFile(w.file, 'utf8');
  assert.ok(out.includes('人打的') && out.includes('又打的'), out);
});

test('到了上限合并和写回连着做完，下一次改动重新从头等', async (t) => {
  const w = await world(t);
  await w.type((text) => `人打的。\n\n${text}`);
  const external = (n) => writeFile(w.file, `${FULL}\n外部第 ${n} 遍${'。'.repeat(n)}\n`);
  await external(1);
  const flushing = w.buffer.flush(w.id);
  await doneOrPutOff(w.clock, flushing);
  await external(2);
  await w.clock.fire(QUIET_MS);
  await w.clock.fire(QUIET_LIMIT_MS);
  await finish(w.clock, flushing);
  const out = await readFile(w.file, 'utf8');
  assert.ok(out.includes('人打的') && out.includes('外部第 2 遍'), out);
  await w.type((text) => `又打的。\n\n${text}`);
  await external(3);
  const again = w.buffer.flush(w.id);
  let done = false;
  again.then(() => { done = true; });
  await doneOrPutOff(w.clock, again);
  assert.equal(done, false);
  assert.ok(!(await w.document()).data.text.includes('外部第 3 遍'), '又在等了');
  await finish(w.clock, again);
});

test('到了上限时外部正好写到一半：隔一小下发现还在变，读完整的那份', async (t) => {
  const w = await world(t);
  await w.type((text) => `人打的。\n\n${text}`);
  await writeFile(w.file, `${FULL}\n外部第一遍。\n`);
  const checking = w.check();
  await doneOrPutOff(w.clock, checking);
  await writeFile(w.file, ''); // 又清空了
  const probing = w.clock.armed(QUIET_PROBE_MS);
  await w.clock.fire(QUIET_LIMIT_MS);
  await Promise.race([checking, probing]);
  await writeFile(w.file, `${FULL}\n外部第二遍。\n`); // 写完
  await finish(w.clock, checking);
  const { text } = (await w.document()).data;
  assert.ok(text.includes('人打的') && text.includes('第二段') && text.includes('外部第二遍'), text);
  assert.deepEqual(w.conflicts(), []);
});

test('读的中途文件又变了：这次不合并，没有要保的改动也一样', async (t) => {
  const w = await world(t, { path: 'notes.fake.txt' });
  await writeFile(w.file, `${FULL}外部第一段。\n`);
  midRead = { path: w.file, left: 1 };
  const checking = w.check();
  await doneOrPutOff(w.clock, checking);
  assert.equal((await w.document()).data.text, FULL, '这一次读到的不收');
  await finish(w.clock, checking);
  assert.equal((await w.document()).data.text, `${FULL}外部第一段。\n还在写\n`);
});

test('上限过了读出来还一直在变：flush 不会没写就返回', async (t) => {
  const w = await world(t, { path: 'notes.fake.txt' });
  await w.type((text) => `人打的。\n${text}`);
  await writeFile(w.file, `${FULL}外部第一段。\n`);
  const flushing = w.buffer.flush(w.id);
  await doneOrPutOff(w.clock, flushing);
  midRead = { path: w.file, left: 120 }; // 比重读的次数多
  await w.clock.fire(QUIET_LIMIT_MS);
  await finish(w.clock, flushing);
  // flush 只办一件（合并或写出），但要等推迟的那一件真的办完。
  assert.equal(midRead.left, 0);
  assert.ok((await w.document()).data.text.includes('外部第一段'), '返回时已经合并过了');
  assert.ok(w.conflicts()[0].mine.text.includes('人打的')); // 这个测试格式整份合并不了：以文件为准、记冲突
});

test('上限过了对方还是隔一小下就写一次：重读有次数限制，照样合并', async (t) => {
  const w = await world(t);
  await w.type((text) => `人打的。\n\n${text}`);
  const external = (n) => writeFile(w.file, `${FULL}\n外部第 ${n} 遍${'。'.repeat(n)}\n`);
  await external(0);
  const checking = w.check();
  await doneOrPutOff(w.clock, checking);
  let done = false;
  checking.finally(() => { done = true; }).catch(() => {});
  await w.clock.fire(QUIET_LIMIT_MS);
  let writes = 0;
  while (!done && writes < 500) {
    await new Promise((resolve) => setImmediate(resolve));
    if (!w.clock.pending(QUIET_PROBE_MS)) continue;
    writes += 1;
    await external(writes);
    await w.clock.fire(QUIET_PROBE_MS);
  }
  await checking;
  assert.ok(writes >= 50 && writes < 60, `${writes}`);
  const { text } = (await w.document()).data;
  assert.ok(text.includes('人打的') && text.includes(`外部第 ${writes} 遍`), text.slice(0, 200));
});

test('读的时候没有要保的改动：照旧马上合，不等静默计时到点', async (t) => {
  const w = await world(t);
  await writeFile(w.file, `${FULL}\n外部加的一段。\n`);
  await w.check(); // 计时器一个都没让它到点
  assert.ok((await w.document()).data.text.includes('外部加的'));
  assert.equal(w.clock.count(QUIET_LIMIT_MS), 0);
});

test('没有要保的改动，外部先清空再写：空的那一眼不认，写好的马上认，只多一版', async (t) => {
  const w = await world(t);
  await writeFile(w.file, '');
  const looking = w.check();
  await doneOrPutOff(w.clock, looking);
  assert.equal((await w.document()).data.text, FULL);
  await writeFile(w.file, FULL.replace('第二段', '改过的第二段'));
  await w.buffer.open({ session: 's1', path: 'notes.md' }); // 不等静默计时到点
  assert.equal((await w.document()).data.text, FULL.replace('第二段', '改过的第二段'));
  await finish(w.clock, looking);
  assert.equal((await readHistory(w.env.state, w.id)).versions.length, 2);
  assert.deepEqual(w.events.filter((event) => event.type === 'change').length, 1);
});

test('外部真把文件清空了：静下来以后认', async (t) => {
  const w = await world(t);
  await writeFile(w.file, '');
  const { documents, problem } = await finish(w.clock, w.check());
  assert.deepEqual([documents.find((one) => one.path === TEXT_PATH).data.text, problem], ['', null]);
  assert.equal((await readHistory(w.env.state, w.id)).versions.length, 2);
  await writeFile(w.file, FULL); // 空的再有内容：马上认
  await w.check();
  assert.equal((await w.document()).data.text, FULL);
});

test('没有外部改动：写回不等、不起任何静默计时；自己写回的那份不算别人动过', async (t) => {
  const w = await world(t);
  for (const n of [1, 2, 3]) {
    await w.type((text) => `${text}第 ${n} 次。\n`);
    await w.buffer.flush(w.id);
    assert.ok((await readFile(w.file, 'utf8')).includes(`第 ${n} 次`));
    await w.check(); // 监听到自己写回时走的核对
  }
  assert.equal(w.clock.count(QUIET_MS), 0);
  assert.equal(w.clock.count(QUIET_LIMIT_MS), 0);
});

test('白板：有没落盘的改动时外部整份替换照旧马上生效，不起静默计时', async (t) => {
  const w = await world(t, { content: null, path: 'board.board.json' });
  await w.buffer.write(w.id, [{ op: 'update', path: 'elements/e4', patch: { text: '人打的' } }], { actor: 'person', session: 's1' });
  const board = JSON.parse(await readFile(w.file, 'utf8'));
  board.items.find((item) => item.id === 'e1').text = '外部改的';
  await writeFile(`${w.file}.external`, JSON.stringify(board));
  await rename(`${w.file}.external`, w.file);
  await w.check();
  await w.buffer.flush(w.id);
  const out = await readFile(w.file, 'utf8');
  assert.ok(out.includes('人打的') && out.includes('外部改的'), out);
  assert.equal(w.clock.count(QUIET_MS) + w.clock.count(QUIET_LIMIT_MS), 0);
});

async function killed(mode) {
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, FULL);
  const process_ = spawn(process.execPath, [child, env.state, env.workspace, mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = new Promise((resolve) => process_.once('exit', (code, signal) => resolve(signal ?? code)));
  await new Promise((resolve, reject) => {
    process_.stdout.once('data', resolve);
    exit.then((how) => reject(new Error(`子进程提前退出：${how}`)));
  });
  process_.kill('SIGKILL');
  assert.equal(await exit, 'SIGKILL');
  return { env, file };
}

for (const [label, mode] of [['等它静下来的途中进程被掐', 'waiting'], ['打完字进程被掐，重启时外部程序正写到一半', 'typed']]) {
  test(`${label}：人打的字在版本记录里，重启后和外部写完的内容合在一起`, async (t) => {
    const { env, file } = await killed(mode);
    await writeFile(file, '# 标'); // 外部程序写到一半
    const clock = manualClock();
    const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 600_000, watchDelayMs: 600_000, clock });
    t.after(() => finish(clock, buffer.close()).catch(() => {}));
    const opening = buffer.open({ session: 's1', path: 'notes.md' });
    await Promise.race([opening, clock.armed(QUIET_MS)]);
    await writeFile(file, `${FULL}\n外部加的一段。\n`); // 写完
    const { id } = await finish(clock, opening);
    await finish(clock, buffer.flush(id));
    const out = await readFile(file, 'utf8');
    assert.ok(out.includes('人打的') && out.includes('外部加的'), out);
    if (mode === 'waiting') assert.ok(out.includes('等着的时候打的'), out);
  });
}

test('载入时对方一直在写：到上限后照样打开，打的字和外部写的都在', async (t) => {
  const { env, file } = await killed('typed');
  const external = (n) => writeFile(file, `${FULL}\n外部第 ${n} 遍${'。'.repeat(n)}\n`);
  await external(1);
  const clock = manualClock();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 600_000, watchDelayMs: 600_000, clock });
  t.after(() => finish(clock, buffer.close()).catch(() => {}));
  const sleeping = clock.armed(QUIET_MS);
  const opening = buffer.open({ session: 's1', path: 'notes.md' });
  await sleeping;
  await external(2);
  await clock.fire(QUIET_MS); // 和上次看的不一样：接着等
  await clock.fire(QUIET_LIMIT_MS);
  const { id } = await finish(clock, opening);
  await finish(clock, buffer.flush(id));
  const out = await readFile(file, 'utf8');
  assert.ok(out.includes('人打的') && out.includes('外部第 2 遍'), out);
});

test('载入时到了上限文件正好清空着：隔一小下再看，不拿这半截去恢复', async (t) => {
  const { env, file } = await killed('typed');
  await writeFile(file, `${FULL}\n外部第一遍。\n`);
  const clock = manualClock();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 600_000, watchDelayMs: 600_000, clock });
  t.after(() => finish(clock, buffer.close()).catch(() => {}));
  const sleeping = clock.armed(QUIET_MS);
  const opening = buffer.open({ session: 's1', path: 'notes.md' });
  await sleeping;
  await clock.fire(QUIET_LIMIT_MS);
  await writeFile(file, ''); // 又清空了
  const probing = clock.armed(QUIET_PROBE_MS);
  await clock.fire(QUIET_MS);
  await Promise.race([opening, probing]);
  await writeFile(file, `${FULL}\n外部第二遍。\n`);
  const { id } = await finish(clock, opening);
  await finish(clock, buffer.flush(id));
  const out = await readFile(file, 'utf8');
  for (const part of ['人打的', '第二段', '外部第二遍']) assert.ok(out.includes(part), `${part}：${out}`);
});

// 一轮轮地让计时到点，直到 `done()` 或到过 `rounds` 轮。只数真有计时到点的轮次：文件读写还没做完时空让一步、不算，机器忙也一样。
async function drive(step, done, rounds) {
  for (let fired = 0; !done() && fired < rounds;) {
    await new Promise((resolve) => setImmediate(resolve));
    if (await step()) fired += 1;
  }
}

// 一个一直在写的程序：读的中途次次在变，文件也从不静下来（静默计时不让它到点），只有上限和重读的计时到点。
async function exhaust(clock, promise, what) {
  let done = false;
  const settled = Promise.resolve(promise).finally(() => { done = true; });
  settled.catch(() => {});
  await drive(async () => (await clock.fire(QUIET_LIMIT_MS)) + (await clock.fire(QUIET_PROBE_MS)), () => done, 1000);
  assert.ok(done, `${what} 一直没返回`);
  return settled;
}

for (const [what, run] of [['核对', (w) => w.check()], ['flush', (w) => w.buffer.flush(w.id)], ['关闭', (w) => w.buffer.close()]]) {
  test(`读出来次次在变：${what}到了上限、重读够次数后照样返回`, async (t) => {
    t.after(() => { midRead.left = 0; }); // 要排在 world 登记的关闭之前
    const w = await world(t, { path: 'notes.fake.txt' });
    await w.type((text) => `人打的。\n${text}`);
    await writeFile(w.file, `${FULL}外部第一段。\n`);
    midRead = { path: w.file, left: Infinity };
    await exhaust(w.clock, run(w), what);
    assert.ok(w.conflicts()[0].mine.text.includes('人打的'), '按现在的办法合并、记冲突');
  });
}

test('读出来次次在变：一轮轮静下来又撞上在写，从第一次推迟起超过上限就照办', async (t) => {
  t.after(() => { midRead.left = 0; });
  const w = await world(t, { path: 'notes.fake.txt' });
  await writeFile(w.file, `${FULL}外部第一段。\n`);
  midRead = { path: w.file, left: Infinity };
  let done = false;
  const deferred = w.clock.armed(QUIET_LIMIT_MS);
  const checking = w.check().finally(() => { done = true; });
  checking.catch(() => {});
  await deferred;
  // 每一轮：静默计时到点（静下来了、这一轮的上限撤了），接着的读又撞上在写，重新起一轮。
  const round = async () => (await w.clock.fire(QUIET_MS)) + (await w.clock.fire(QUIET_PROBE_MS));
  await drive(round, () => done, 30);
  assert.equal(done, false);
  // 趁静默计时起着时让它到点（这一轮撤了），紧接着到点的上限只剩整件事的期限。
  await drive(async () => w.clock.pending(QUIET_MS), () => done, 1);
  await w.clock.fire(QUIET_MS);
  await w.clock.fire(QUIET_LIMIT_MS);
  await drive(round, () => done, 300);
  assert.ok(done, '一直在一轮轮地等');
  await checking;
});

test('读出来次次在变：载入到了上限、重读够次数后照样打开', async (t) => {
  t.after(() => { midRead.left = 0; });
  const first = await world(t, { path: 'notes.fake.txt' });
  await first.type((text) => `人打的。\n${text}`); // 第一个实例不写回也不关：当它停在半路
  await writeFile(first.file, `${FULL}外部第一段。\n`);
  midRead = { path: first.file, left: Infinity };
  const clock = manualClock();
  const buffer = createBuffer({ host: first.env.mock.host, state: first.env.state, writeDelayMs: 600_000, watchDelayMs: 600_000, clock });
  t.after(() => finish(clock, buffer.close()).catch(() => {}));
  let done = false;
  const opening = buffer.open({ session: 's1', path: 'notes.fake.txt' }).finally(() => { done = true; });
  await drive(async () => {
    const limit = await clock.fire(QUIET_LIMIT_MS);
    if (clock.pending(QUIET_MS)) appendFileSync(first.file, '又写\n'); // 一直在写：静默计时到点时文件又变了
    await clock.fire(QUIET_MS); // 不算轮次：它一到点就重新起，到点几次看机器，读文件越慢越多。产品保证的是另外两种有上限
    return limit + (await clock.fire(QUIET_PROBE_MS));
  }, () => done, 1000);
  assert.ok(done, '一直没打开');
  await opening;
});
