// 按段读的成品格式（ranged: true，假的那种在 support/ranged-format.mjs）：原件几百兆，公共层拿到的是「大小、摘要、按段读」，
// 哪一处都不整份读进内存；parse 可以很慢，认的当口外面换了、模块关了、文件删了，账照样对。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { readFileSync } from 'node:fs';
import fsp, { appendFile, chmod, readdir, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { derivedBoard } from '../plugin/lib/derived.mjs';
import { matterFor, sourceOf } from '../plugin/lib/matter.mjs';
import { rangedBoard } from '../plugin/lib/ranged.mjs';
import { PATIENT, pictures } from './support/derived-env.mjs';
import { BIG, big, painted, rangedDesk, rangedFormat, sha, world } from './support/ranged-format.mjs';
import { tempDir } from './support/mock-coda.mjs';

const { readFile: wholly } = fsp; // 测试自己看盘用的，不受下面那些拦
const STROKE = { kind: 'stroke', color: 'red', at: 'n' };
const TAB = { stack: 's-a', origin: 'p-a' };
const ADD = { do: 'add', layer: 'a', data: STROKE };
const WRITE = [{ op: 'set', path: 'layers/a', data: STROKE }];

async function setup(t, { first = big('a'), clones = true, matter, ...options } = {}) {
  const seen = world();
  const desk = rangedDesk();
  const env = await pictures({ first, clones, desk, formatOf: () => rangedFormat(desk, seen) });
  Object.assign(env, { world: seen });
  env.begin = (more = {}) => env.start({ rangedQuietMs: 20, ...options, ...more, ...(matter && { matter: matter(env) }) });
  env.begin();
  t.after(async () => {
    seen.gate = null;
    await env.buffer.close().catch(() => {});
    env.unregister();
  });
  env.disked = async () => sha(await wholly(env.file));
  env.base = async () => (await env.documents())['layers/base'].key;
  /** 记录里出现过哪几份原图。 */
  env.originals = async () => {
    const { head } = await env.history();
    const keys = [];
    for (let v = 1; v <= head; v += 1) keys.push((await env.at(v))['layers/base']?.key);
    return [...new Set(keys)];
  };
  env.parts = async () => (await readdir(join(env.state, 'files', env.id, 'matter')).catch(() => [])).filter((name) => name.endsWith('.part'));
  env.painted = async () => sha(painted(new Map(Object.entries(await env.documents()))));
  return env;
}

// 认到这里停住，放了才接着认。
function holdParse(seen) {
  const waiting = [];
  let entered = Promise.withResolvers();
  seen.gate = () => new Promise((resolve) => {
    waiting.push(resolve);
    entered.resolve();
  });
  return {
    async entered() {
      await entered.promise;
      entered = Promise.withResolvers();
    },
    /** 放掉停着的，往后的不停。 */
    open() {
      seen.gate = null;
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

// 整份读大文件的几个口子都拦住：记下来，并且抛错。
async function forbidWholeReads(t, probe) {
  const offenses = [];
  const huge = (path) => (fs.statSync(path, { throwIfNoEntry: false })?.size ?? 0) > BIG;
  const refuse = (what) => {
    offenses.push(what);
    throw new Error(`整份读进内存：${what}`);
  };
  const { readFile } = fsp;
  const { readFileSync } = fs;
  const handle = await fsp.open(probe);
  const proto = Object.getPrototypeOf(handle);
  await handle.close();
  const { readFile: readHandle } = proto;
  fsp.readFile = async (path, ...rest) => (typeof path === 'string' && huge(path) ? refuse(`readFile ${path}`) : readFile(path, ...rest));
  fs.readFileSync = (path, ...rest) => (typeof path === 'string' && huge(path) ? refuse(`readFileSync ${path}`) : readFileSync(path, ...rest));
  proto.readFile = async function read(...args) {
    return (await this.stat()).size > BIG ? refuse('handle.readFile') : readHandle.apply(this, args);
  };
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(fsp, { readFile });
    Object.assign(fs, { readFileSync });
    proto.readFile = readHandle;
    syncBuiltinESMExports();
  });
  return offenses;
}

for (const clones of [true, false]) {
  test(`打开、改一步、撤回原样、重做、恢复、外面换文件、重开，整份不进内存（磁盘${clones ? '能' : '不能'}写时复制）`, async (t) => {
    const env = await setup(t, { clones });
    const offenses = await forbidWholeReads(t, env.file);
    const [a, b, c] = [sha(big('a')), sha(big('b')), sha(big('c'))];

    await env.open();
    assert.equal(await env.base(), a);
    await env.act(TAB, ADD);
    await env.buffer.flush(env.id);
    assert.equal(await env.disked(), await env.painted(), '改的这一步画进了文件');
    await env.act(TAB, { do: 'undo' });
    await env.buffer.flush(env.id);
    assert.equal(await env.disked(), a, '撤回原样放回的是原件那份字节');
    await env.act(TAB, { do: 'redo' });
    await env.buffer.flush(env.id);
    await env.buffer.restore(env.id, { version: 1, actor: 'person' });
    await env.buffer.flush(env.id);
    assert.equal(await env.disked(), a);
    await env.write([{ op: 'set', path: 'layers/b', data: STROKE }], { actor: 'agent', checkDisk: true, waitForLanding: false });
    await env.buffer.flush(env.id);

    await env.put(big('b'));
    await env.check();
    assert.equal(await env.base(), b);
    await env.write(WRITE);
    await env.buffer.flush(env.id);
    assert.equal(await env.disked(), await env.painted());

    await env.buffer.close();
    await env.put(big('c'));
    env.begin();
    await env.open();
    assert.equal(await env.base(), c);
    assert.deepEqual(await env.originals(), [a, b, c]);
    await env.buffer.flush(env.id);

    assert.deepEqual(offenses, []);
    assert.deepEqual(await env.parts(), [], '抄出来的那几份都收走了');
    assert.equal(await env.problem(), null);
  });
}

test('自己写出去的那一份不再整份抄出来算', async (t) => {
  let pins = 0;
  const env = await setup(t, { matter: (on) => ({ ...matterFor(on.state), pin: (...args) => ((pins += 1), matterFor(on.state).pin(...args)) }) });
  await env.open();
  assert.equal(pins, 1);
  await env.write(WRITE);
  await env.buffer.flush(env.id);
  await env.check();
  // 助手的写一定看一眼磁盘。
  await env.write([{ op: 'set', path: 'layers/b', data: STROKE }], { actor: 'agent', checkDisk: true, waitForLanding: false });
  assert.equal(pins, 1);
});

for (const [how, change] of [['改名换上', (env) => env.put(big('c'))], ['就地写', (env) => writeFile(env.file, big('c'))]]) {
  test(`认得慢，认到一半外面又换了（监听那条路，${how}）：那一份作废，照新的重读`, async (t) => {
    const env = await setup(t);
    await env.open();
    await env.put(big('b'));
    const held = holdParse(env.world);
    const checking = env.check();
    await held.entered();
    await change(env);
    held.open();
    await checking;
    assert.equal(await env.base(), sha(big('c')));
    assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('c'))], '认到一半那一份没记');
    assert.deepEqual(env.world.parsed.filter((one) => one.actual !== undefined && one.actual !== one.hash), [], '认的内容和它说的摘要是同一份');
    assert.deepEqual(await env.parts(), []);
  });
}

test('认得慢，认完外面才换：先记上认的那一份，再记新的', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.put(big('b'));
  const held = holdParse(env.world);
  const checking = env.check();
  await held.entered();
  held.open();
  await checking;
  await env.put(big('c'));
  await env.check();
  assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('b')), sha(big('c'))]);
});

for (const before of ['头一回打开', '改过、关了再开']) {
  test(`载入时认到一半外面换了（${before}）：照新的重读`, async (t) => {
    const env = await setup(t);
    if (before === '改过、关了再开') {
      await env.open();
      await env.write(WRITE);
      await env.buffer.flush(env.id);
      await env.buffer.close();
      await env.put(big('b'));
      env.begin();
    }
    const held = holdParse(env.world);
    const opening = env.open();
    await held.entered();
    await env.put(big('c'));
    held.open();
    await opening;
    assert.equal(await env.base(), sha(big('c')));
    // 认到一半的那一份（头一回是 a，再开的是 b）没记。
    assert.deepEqual(await env.originals(), (before === '头一回打开' ? ['c'] : ['a', 'c']).map((what) => sha(big(what))));
    assert.deepEqual(env.world.parsed.filter((one) => one.actual !== undefined && one.actual !== one.hash), []);
    assert.deepEqual(await env.parts(), []);
  });
}

test('认得慢的当口模块在关：不等它，记录不动，文件不盖；下回开照常收', { timeout: 60_000 }, async (t) => {
  const env = await setup(t);
  await env.open();
  await env.write(WRITE); // 欠着没写的一笔
  await env.put(big('b'));
  const held = holdParse(env.world);
  const checking = env.check().catch((error) => error);
  await held.entered();
  const log = await wholly(env.log, 'utf8');
  const { unsaved } = await env.buffer.close().catch((error) => error); // 认的还停着：关得完，欠着的那一笔照实报
  assert.equal(unsaved.length, 1);
  assert.equal(env.world.signals.at(-1).aborted, true, '认的那一下收到叫停');
  await checking;
  assert.equal(await wholly(env.log, 'utf8'), log);
  assert.equal(await env.disked(), sha(big('b')));
  assert.deepEqual(await env.parts(), []);
  held.open();

  env.begin();
  await env.open();
  assert.equal(await env.base(), sha(big('b')));
  const { head } = await env.history();
  const past = await Promise.all(Array.from({ length: head }, (_, i) => env.at(i + 1)));
  assert.ok(past.some((documents) => documents['layers/a']), '关之前的那一笔在记录里');
});

test('载入时认得慢、模块在关：打开的回不可用，什么都没记', { timeout: 60_000 }, async (t) => {
  const env = await setup(t);
  const held = holdParse(env.world);
  const opening = assert.rejects(env.open(), { code: 'unavailable' });
  await held.entered();
  await env.buffer.close();
  await opening;
  await assert.rejects(stat(env.log), { code: 'ENOENT' });
  assert.deepEqual(await env.parts(), []);
  held.open();
});

test('认得慢的当口文件被删了：不留半截的账，回来了照常收', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.put(big('b'));
  const held = holdParse(env.world);
  const checking = env.check();
  await held.entered();
  const { head } = await env.history();
  await unlink(env.file);
  held.open();
  await checking;
  assert.equal(await env.problem(), 'missing');
  assert.equal((await env.history()).head, head);
  assert.deepEqual(await env.parts(), []);
  await env.put(big('c'));
  await env.check();
  assert.equal(await env.problem(), null);
  assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('c'))]);
});

test('记录写不进的时候外面换了两回：两份都留得住，记上了补齐', async (t) => {
  const env = await setup(t);
  await env.open();
  await chmod(env.log, 0o400);
  await env.put(big('b'));
  await env.check();
  await env.put(big('c'));
  await env.check();
  assert.equal(await env.problem(), 'log_failed');
  await chmod(env.log, 0o600);
  await env.check();
  assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('b')), sha(big('c'))]);
  assert.equal(await env.problem(), null);
  assert.deepEqual(await env.parts(), []);
});

// 手动的钟：静默和上限的计时到点由测试说了算。
function manualClock() {
  const timers = new Set();
  const waiting = [];
  return {
    setTimeout(run, ms) {
      const timer = { run, ms };
      timers.add(timer);
      for (const one of waiting.splice(0)) one.ms === ms ? one.resolve() : waiting.push(one);
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
    armed: (ms) => new Promise((resolve) => waiting.push({ ms, resolve })),
    async fire(ms) {
      for (const timer of [...timers].filter((one) => one.ms === ms)) {
        timers.delete(timer);
        await timer.run();
      }
    },
  };
}
const QUIET = 1000;
const LIMIT = 5000;
const manual = () => {
  const clock = manualClock();
  return { clock, options: { clock, rangedQuietMs: QUIET, quietLimitMs: LIMIT } };
};

// 大文件整份过一遍算摘要的次数。
function countHashing(t) {
  const count = { passes: 0 };
  const { createReadStream } = fs;
  fs.createReadStream = (path, ...rest) => {
    if ((fs.statSync(path, { throwIfNoEntry: false })?.size ?? 0) > BIG) count.passes += 1;
    return createReadStream(path, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.createReadStream = createReadStream;
    syncBuiltinESMExports();
  });
  return count;
}

test('收下的原件头一回用不再整份核一遍：摘要就是照它算的', async (t) => {
  const env = await setup(t);
  await env.open();
  const count = countHashing(t);
  await env.write(WRITE); // factsFit、render 都要原件
  await env.buffer.flush(env.id);
  assert.equal(count.passes, 0);
});

test('外面慢慢就地写一份大的：没静下来不取摘要，写完取一次', async (t) => {
  const { clock, options } = manual();
  const env = await setup(t, options);
  await env.open();
  const count = countHashing(t);
  const whole = big('b');
  const piece = Math.ceil(whole.length / 8);
  await writeFile(env.file, whole.subarray(0, piece));
  let armed = clock.armed(QUIET);
  const checking = env.check();
  await armed;
  for (let at = piece; at < whole.length; at += piece) {
    await appendFile(env.file, whole.subarray(at, at + piece));
    armed = clock.armed(QUIET);
    await clock.fire(QUIET); // 看一眼：又变了，重新计
    await armed;
  }
  assert.equal(count.passes, 0, '还在写的时候一次没算');
  await clock.fire(QUIET);
  await checking;
  assert.equal(await env.base(), sha(whole));
  assert.ok(count.passes <= 2, `算了 ${count.passes} 次`);
  assert.equal(await env.problem(), null);
});

test('外面正写着：助手的写等够了照实说没写，不拿半截的认，人的改动不盖上去', async (t) => {
  const { clock, options } = manual();
  let writing = false;
  let pins = 0;
  const env = await setup(t, {
    ...options,
    // 抄的当口外面又写了一截：抄出来的不算数。
    matter: (on) => {
      const matter = matterFor(on.state);
      return {
        ...matter,
        async pin(...args) {
          pins += 1;
          const to = await matter.pin(...args);
          if (writing) await appendFile(on.file, 'more');
          return to;
        },
      };
    },
  });
  await env.open();
  await env.write(WRITE);
  writing = true;
  const half = big('b').subarray(0, 2 * BIG);
  await writeFile(env.file, half);
  const parsed = env.world.parsed.length;
  const before = pins;
  const limit = clock.armed(LIMIT);
  const refused = assert.rejects(env.write([{ op: 'set', path: 'layers/b', data: STROKE }], { actor: 'agent', checkDisk: true, waitForLanding: false }), { code: 'unavailable' });
  await limit;
  await clock.fire(LIMIT);
  await refused;
  assert.ok(pins - before <= 2, `没空转：抄了 ${pins - before} 次`);
  assert.equal(env.world.parsed.length, parsed, '半截的没拿去认');
  assert.ok((await wholly(env.file)).subarray(0, half.length).equals(half), '没盖外面正写着的');
  assert.equal((await env.documents())['layers/b'], undefined);
  assert.deepEqual(await env.parts(), []);
  writing = false;
});

// 打开的时候正被写着：抄的当口又整份写了一遍（`times` 次），抄出来的不算数。
const rewriting = (times) => {
  const left = { times };
  return {
    left,
    matter: (on) => {
      const matter = matterFor(on.state);
      return {
        ...matter,
        async pin(...args) {
          const to = await matter.pin(...args);
          if (left.times > 0) {
            left.times -= 1;
            await writeFile(on.file, big('b'));
          }
          return to;
        },
      };
    },
  };
};

test('打开时正被写着，写完了：等一下重读，认写完的那一份', async (t) => {
  const { matter } = rewriting(2);
  const env = await setup(t, { matter });
  await env.open();
  assert.equal(await env.base(), sha(big('b')));
  assert.deepEqual(await env.originals(), [sha(big('b'))]);
  assert.deepEqual(env.world.parsed.map((one) => one.hash), [sha(big('b'))], '没稳的没拿去认');
  assert.deepEqual(await env.parts(), []);
});

test('打开时一直在写：读几回就照实说读不了，什么都没记；停了照常打开', async (t) => {
  const { matter, left } = rewriting(Infinity);
  const env = await setup(t, { matter });
  await assert.rejects(env.open(), { code: 'bad_file' });
  await assert.rejects(stat(env.log), { code: 'ENOENT' });
  assert.equal(env.world.parsed.length, 0);
  assert.deepEqual(await env.parts(), []);
  left.times = 0;
  await env.open();
  assert.equal(await env.base(), sha(big('b')));
});

// 画得慢的当口外面换了：画出来的不换上。
for (const how of ['整份换上', '删了再放回']) {
  test(`写回途中外面换了文件（${how}）：外面的留着，自己那一笔在记录里`, async (t) => {
    const env = await setup(t);
    await env.open();
    await env.write(WRITE);
    const drawing = Promise.withResolvers();
    const released = Promise.withResolvers();
    env.desk.gate = () => {
      drawing.resolve();
      return released.promise;
    };
    const flushing = env.buffer.flush(env.id);
    await drawing.promise;
    if (how === '删了再放回') await unlink(env.file);
    await env.put(big('b'));
    env.desk.go();
    released.resolve();
    await flushing.catch(() => {});
    await env.check();
    assert.equal(await env.disked(), sha(big('b')));
    assert.equal(await env.base(), sha(big('b')));
    const { head } = await env.history();
    assert.ok((await Promise.all(Array.from({ length: head }, (_, i) => env.at(i + 1)))).some((documents) => documents['layers/a']));
  });
}

test('写回的那份改名换上：权限留着，修改时间是现在的', async (t) => {
  const env = await setup(t);
  await chmod(env.file, 0o640);
  const old = new Date('2001-01-01');
  await utimes(env.file, old, old);
  await env.open();
  // 留底那一份的日子也弄旧：撤回原样是照它克隆的。
  await utimes(join(env.state, 'files', env.id, 'matter', sha(big('a'))), old, old);
  for (const step of [ADD, { do: 'undo' }]) {
    const from = Date.now() - 5000;
    await env.act(TAB, step);
    await env.buffer.flush(env.id);
    const info = await stat(env.file);
    assert.equal(info.mode & 0o777, 0o640);
    assert.ok(info.mtimeMs > from, `${step.do} 以后修改时间是旧的`);
  }
  assert.equal(await env.disked(), sha(big('a')));
});

test('出好的那份和工作目录不在一块盘上：整抄过去', async (t) => {
  const env = await setup(t);
  await env.open();
  const { rename } = fsp;
  let crossed = 0;
  fsp.rename = async (from, to) => {
    if (!/\/made\/[0-9a-f]+\.part$/.test(from)) return rename(from, to);
    crossed += 1;
    throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.rename = rename;
    syncBuiltinESMExports();
  });
  await env.write(WRITE);
  await env.buffer.flush(env.id);
  assert.equal(crossed, 1);
  assert.equal(await env.disked(), await env.painted());
  assert.equal(await env.problem(), null);
});

const CRASH = fileURLToPath(new URL('./support/crash-ranged.mjs', import.meta.url));
async function killedAt(env, point) {
  const child = spawn(process.execPath, [CRASH, env.state, env.checkout, point], { stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  for await (const chunk of child.stdout) {
    said += chunk;
    if (said.includes('\n')) break;
  }
  child.kill('SIGKILL');
  assert.equal(said.trim(), 'parked', point);
}

for (const point of ['认到一半', '挪到工作目录之前', '改名之前', '改名之后']) {
  test(`进程在「${point}」被杀：文件是完整的一份，账接得上`, { timeout: 60_000 }, async (t) => {
    const env = await setup(t);
    await env.buffer.close();
    await killedAt(env, point);
    const left = await env.disked();
    env.begin();
    await env.open();
    await env.buffer.flush(env.id);
    assert.equal(await env.problem(), null);
    const { head } = await env.history();
    assert.ok((await Promise.all(Array.from({ length: head }, (_, i) => env.at(i + 1)))).some((documents) => documents['layers/a']), '交过的那一笔在');
    if (point === '认到一半') {
      // 停在认外面换上的那一份：它照常收下，不盖它。
      assert.equal(await env.base(), sha(big('b')));
      assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('b'))]);
      assert.equal(await env.disked(), sha(big('b')));
    } else {
      assert.equal(await env.base(), sha(big('a')), '没把自己写的当成外面换的');
      assert.deepEqual(await env.originals(), [sha(big('a'))]);
      assert.equal(await env.disked(), await env.painted());
      assert.equal(left, point === '改名之后' ? await env.disked() : sha(big('a')));
    }
    // 被杀时留下的半截放满一天清掉。
    await matterFor(env.state, { now: () => Date.now() + 2 * 24 * 3600_000 }).clean(env.id, () => true, { partsOnly: true });
    assert.deepEqual(await env.parts(), []);
  });
}

// ---- 子类（ranged.mjs）盖掉的每一样各有一条：下面是上面那些没考到的 ----

test('和 Board、Derived 撞上的名字都是有意盖掉的', () => {
  class Board {}
  const names = (one) => Object.getOwnPropertyNames(one.prototype).filter((name) => name !== 'constructor');
  const Derived = derivedBoard(Board, {});
  const source = readFileSync(new URL('../plugin/lib/buffer.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  class Board {'), source.indexOf('  const Derived = '));
  const taken = new Set([...names(Derived), ...[...body.matchAll(/^ {4}(?:async |get )?([a-zA-Z]+)\(/gm)].map(([, name]) => name)]);
  assert.ok(taken.size > 100);
  const own = names(rangedBoard(Derived, {}));
  assert.deepEqual(own.filter((name) => taken.has(name)).sort(), ['admissible', 'bound', 'close', 'collect', 'enqueue', 'glance', 'keep', 'original', 'pieceFor', 'postpone', 'readDisk', 'recognize', 'reconcile', 'recover', 'resume', 'settled', 'startWrite', 'syncFromDisk', 'trusted', 'unsettled', 'wrote']);
  assert.deepEqual(own.filter((name) => !taken.has(name)), ['sweepPins']);
});

// 数抄了几回；`pinned(第几回, env)`：抄完、交出去之前夹一件事。
const counted = (pinned) => {
  const count = { pins: 0 };
  return {
    count,
    matter: (on) => {
      const matter = matterFor(on.state);
      return {
        ...matter,
        async pin(...args) {
          count.pins += 1;
          const to = await matter.pin(...args);
          await pinned?.(count.pins, on);
          return to;
        },
      };
    },
  };
};

// 画到一半停住：`drawing` 是画起来了（交出那一次的 signal），`release` 放它画完。
function holdDrawing(env) {
  const drawing = Promise.withResolvers();
  const released = Promise.withResolvers();
  env.desk.gate = (signal) => {
    drawing.resolve(signal);
    return released.promise;
  };
  return {
    drawing: drawing.promise,
    release() {
      env.desk.gate = null;
      released.resolve();
    },
  };
}

// 只在认这一份的时候停住。
function holdParseOf(seen, hash) {
  const entered = Promise.withResolvers();
  const released = Promise.withResolvers();
  seen.gate = (source) => {
    if (source.hash !== hash) return Promise.resolve();
    entered.resolve();
    return released.promise;
  };
  return { entered: entered.promise, release: released.resolve };
}

test('收下一份的当口外面又换了：不在那一步顺手认，照平常核对再收', async (t) => {
  let env;
  let once = true;
  env = await setup(t, {
    matter: (on) => {
      const matter = matterFor(on.state);
      return {
        ...matter,
        async keepAs(id, one) {
          const key = await matter.keepAs(id, one);
          if (one.hash === sha(big('b')) && once) {
            once = false;
            await on.put(big('c'));
          }
          return key;
        },
      };
    },
  });
  await env.open();
  await env.put(big('b'));
  await env.check();
  assert.equal(await env.base(), sha(big('b')));
  assert.ok(!env.world.parsed.some((one) => one.hash === sha(big('c'))), '那一步没认新的');
  await env.check();
  assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('b')), sha(big('c'))]);
});

test('外面换上的还没记上，模块在关：不在这当口记，抄出来的全删；下回开照常收', async (t) => {
  const env = await setup(t);
  await env.open();
  await chmod(env.log, 0o000); // 读都读不了：抄出来的那一份还没收成原料
  await env.put(big('b'));
  await env.check();
  assert.equal(await env.problem(), 'log_failed');
  assert.equal((await env.parts()).length, 1, '还没记上的那一份留着');
  await chmod(env.log, 0o600);
  const log = await wholly(env.log, 'utf8');
  const checking = env.check().catch(() => {});
  const { unsaved } = await env.buffer.close().catch((error) => error);
  await checking;
  assert.equal(unsaved.length, 1);
  assert.equal(await wholly(env.log, 'utf8'), log);
  assert.deepEqual(await env.parts(), []);
  env.begin();
  await env.open();
  assert.deepEqual(await env.originals(), [sha(big('a')), sha(big('b'))]);
});

test('认到一半模块在关：排在后面的写不收，内存已经不是文件的样子', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.put(big('b'));
  const held = holdParse(env.world);
  const checking = env.check().catch(() => {});
  await held.entered();
  const log = await wholly(env.log, 'utf8');
  const refused = assert.rejects(env.write(WRITE), { code: 'unavailable' });
  await new Promise(setImmediate); // 写排进了队
  await env.buffer.close().catch(() => {});
  await Promise.all([refused, checking]);
  assert.equal(await wholly(env.log, 'utf8'), log);
  held.open();
});

test('只能看的时候模块在关：不再抄出来认一遍', async (t) => {
  const { count, matter } = counted();
  const env = await setup(t, { matter });
  await env.open();
  await env.write(WRITE);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await unlink(join(env.state, 'files', env.id, 'matter', sha(big('a'))));
  env.begin();
  await env.open();
  assert.equal(await env.problem(), 'read_only');
  const before = count.pins;
  await env.check();
  assert.equal(count.pins, before + 1, '平常每次核对都重认');
  const checking = env.check().catch(() => {});
  await env.buffer.close();
  await checking;
  assert.equal(count.pins, before + 1);
});

test('外面一直在写：核对等够了就算，给手上那一版；没有到点硬读', async (t) => {
  const { clock, options } = manual();
  let writing = false;
  const { count, matter } = counted(async (nth, on) => {
    if (writing) await appendFile(on.file, 'more');
  });
  const env = await setup(t, { ...options, matter });
  await env.open();
  writing = true;
  await writeFile(env.file, big('b').subarray(0, 2 * BIG));
  const limit = clock.armed(LIMIT);
  const checking = env.check();
  await limit;
  await clock.fire(LIMIT);
  assert.ok((await checking).documents.length > 0);
  assert.equal(await env.base(), sha(big('a')));
  const before = count.pins;
  assert.ok(before <= 3, `没空转：抄了 ${before} 次`);
  await clock.fire(LIMIT); // 没有别的上限在计
  await new Promise(setImmediate);
  await env.buffer.operation(env.id, 'none');
  assert.equal(count.pins, before, '没静下来就不抄');
  writing = false;
});

test('外面动过、还没静下来：欠着的先不画，静下来认完新的，旧底上那一笔不白画', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.write(WRITE);
  await env.put(big('b'));
  await env.buffer.flush(env.id);
  await env.check();
  assert.equal(await env.base(), sha(big('b')));
  assert.equal(env.desk.calls.length, 0);
});

test('画到一半外面换了：新的一开始认，手上这次就停', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.write(WRITE);
  const { drawing, release } = holdDrawing(env);
  const flushing = env.buffer.flush(env.id);
  const signal = await drawing;
  await env.put(big('b'));
  const held = holdParse(env.world);
  const checking = env.check();
  await held.entered();
  assert.equal(signal.aborted, true);
  held.open();
  release();
  await Promise.all([checking, flushing]);
  assert.equal(await env.disked(), sha(big('b')));
});

test('画到一半外面换了、模块在关：画完换不上就算了，不接着又画', { timeout: 60_000 }, async (t) => {
  const { clock, options } = manual();
  const env = await setup(t, { ...options, derived: PATIENT });
  await env.open();
  await env.write(WRITE);
  const { drawing, release } = holdDrawing(env);
  const flushing = env.buffer.flush(env.id);
  await drawing;
  await env.put(big('b'));
  const armed = clock.armed(QUIET);
  const checking = env.check().catch(() => {});
  await armed;
  const closing = env.buffer.close().catch((error) => error);
  await clock.fire(QUIET); // 静下来了，可已经在关
  await checking;
  release();
  assert.equal((await closing).unsaved.length, 1);
  await flushing.catch(() => {});
  assert.equal(env.desk.calls.length, 1);
  assert.equal(await env.disked(), sha(big('b')));
});

// 版本要的那张原图和磁盘上的不是同一份时，还要再认一回留着的原图：认到这里模块在关，不是那一版读不出来。
for (const how of ['关着的时候外面换过', '关着的时候没动过']) {
  test(`载入时认留着的原图认到一半，模块在关（${how}）：打开的回不可用，什么都没记`, { timeout: 60_000 }, async (t) => {
    const env = await setup(t);
    await env.open();
    await env.write(WRITE);
    await env.buffer.flush(env.id);
    await env.buffer.close();
    if (how === '关着的时候外面换过') await env.put(big('b'));
    const log = await wholly(env.log, 'utf8');
    env.begin();
    const held = holdParseOf(env.world, sha(big('a')));
    const refused = assert.rejects(env.open(), { code: 'unavailable' });
    await held.entered;
    await env.buffer.close();
    await refused;
    assert.equal(await wholly(env.log, 'utf8'), log);
    assert.deepEqual(await env.parts(), []);
    held.release();
  });
}

test('外面换回以前写出去的一份，认它的原图认到一半模块在关：没记上照实报，不当成读不出来', { timeout: 60_000 }, async (t) => {
  const env = await setup(t);
  await env.open();
  await env.write(WRITE);
  await env.buffer.flush(env.id);
  const second = await wholly(env.file);
  await env.put(big('b'));
  await env.check();
  await env.put(second);
  const log = await wholly(env.log, 'utf8');
  const held = holdParseOf(env.world, sha(big('a')));
  const checking = env.check().catch(() => {});
  await held.entered;
  const { unsaved } = await env.buffer.close().catch((error) => error);
  await checking;
  assert.equal(unsaved.length, 1);
  assert.equal(await wholly(env.log, 'utf8'), log);
  held.release();
});

test('起来补写时文件已经换过：不载入，抄出来的那一份也不留', async (t) => {
  const env = await setup(t);
  await env.open();
  await env.write(WRITE);
  await env.put(big('b'));
  await env.buffer.close().catch(() => {});
  env.begin();
  await env.buffer.settleOwed();
  assert.deepEqual(env.buffer.loaded(), []);
  assert.deepEqual(await env.parts(), []);
  assert.equal(await env.disked(), sha(big('b')));
});

test('按段读：过了末尾的给剩下的，起点在末尾之后给空的', async () => {
  const path = join(await tempDir(), 'a');
  await writeFile(path, '0123456789');
  const source = sourceOf(path, 'x', 10);
  assert.deepEqual([source.read(2, 3).toString(), source.read(8, 5).toString(), source.read(12, 4).length, source.read(0, 0).length], ['234', '89', 0, 0]);
  assert.deepEqual([source.path, source.hash, source.size], [path, 'x', 10]);
});
