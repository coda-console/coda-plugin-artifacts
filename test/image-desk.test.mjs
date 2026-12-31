// 算图的台面（plugin/lib/image/desk.mjs）：排队、取消、结账、进程半路死。进程和时钟是假的，先后随便来（support/desk-world.mjs）。
// 真的进程在 image-child.test.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyFile, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { sha256 } from '../plugin/lib/files.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { tempDir, waitFor } from './support/mock-coda.mjs';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { clockOf, deskRound } from './support/desk-world.mjs';
import { another } from './support/image-world.mjs';

test('随便什么先后：答的是问的，一次一件，每个人都等到一个说法', async () => {
  const sum = { asks: 0, good: 0, starts: 0, held: 0, twice: 0 };
  for (let seed = 1; seed <= 300; seed++) {
    const round = await deskRound(seed, deskFor);
    for (const key of Object.keys(sum)) sum[key] += round[key];
  }
  await deskRound(986789, deskFor, { repeats: false }); // 到点正在停、没人要了，这时来要一样的：另开一件，前面那件超没超不算它的
  assert.ok(sum.good > sum.asks / 4 && sum.starts > 3000 && sum.held > 300 && sum.twice > 100, JSON.stringify(sum)); // 真做了不少，不是都没做成
});

/** 一步一步摆先后用的：进程听到什么记下来，叫它答才答。`sips(参数, 停)` 是系统那个程序怎么完的。 */
function byHand(make = deskFor, sips = async () => ({ code: 0 }), context = {}, options = {}) {
  const heard = [], kept = new Set(), tools = [];
  const host = {
    async spawn(command, args) {
      const stdout = Object.assign(new EventEmitter(), { resume() {} }), stderr = { resume() {} };
      let finish;
      const exited = new Promise((resolve) => (finish = resolve)), kill = () => (stdout.emit('end'), finish({ code: null }));
      if (command !== process.execPath) {
        tools.push(args);
        const end = await sips(args);
        if (end) finish(end);
        return { stdout: { resume() {} }, stderr, stdin: { on() {}, end() {} }, exited, kill };
      }
      const answer = (id, body = {}) => stdout.emit('data', Buffer.from(`${JSON.stringify({ id, ok: true, w: 1, h: 1, at: [0, 0], missing: [], tiles: [{ w: 1, h: 1 }], ...body })}\n`));
      const write = (text) => {
        const it = JSON.parse(text);
        heard.push({ ...it, lane: args[1], die: kill, tell: (at) => stdout.emit('data', Buffer.from(`${JSON.stringify({ id: it.id, at })}\n`)), answer: async (body) => (answer(it.id, body), flush()) });
      };
      return { stdout, stderr, stdin: { on() {}, end: kill, write }, exited, kill };
    },
  };
  const store = { dir: '/made', path: (key) => `/made/${key}`, has: async (key) => kept.has(key), take: async (keys, write) => {
    const answer = await write(keys.map((_, i) => `/made/${i}.part`));
    for (const key of keys) kept.add(key);
    return answer;
  } };
  const canvas = { v: 1, w: 100, h: 100, src: 'a'.repeat(64), kind: 'heic', space: 'srgb', ...context.canvas };
  const common = { store, source: async (key) => `/matter/${key}`, n: 1, ...context, canvas };
  const desk = make(host, options);
  return { desk, heard, tools, common, text: (t, more) => desk.text({ ...common, text: { t }, ...more }), tile: (more) => desk.tiles({ ...common, tiles: [[0, 0]], ...more }) };
}

test('时限管的是多久没动静：一直在报进度，做多久都不停；一次没报的、报到一半停住的，到点就停', async () => {
  const layers = new Map([['layers/photo', { px: 'a'.repeat(64), name: '照片' }]]);
  const LATE = { code: 'unavailable', message: '算得太久，停了，原图没动', final: true };
  // 整张的三种都是 120 秒：写回、整张看、另存。写回的进度有人听，另两种没人听，一样算。
  const ways = {
    写回: ({ desk, common }, documents) => desk.out({ documents, to: '/out/a', source: common.source, progress: () => {} }),
    整张看: ({ desk, common }, documents) => desk.look({ documents, source: common.source, store: common.store }),
    另存: ({ desk, common }, documents) => desk.look({ documents, source: common.source, store: common.store, shot: true }),
  };
  // 大不大看原图和成品哪个大：小图加了很宽的边，成品也要做那么久。
  const large = [{ w: 8000, h: 6000, kind: 'jpeg' }], padded = [{ w: 1000, h: 1000, kind: 'jpeg' }, { pad: [0, 5000, 5000, 0] }];
  for (const [name, start, [canvas, frame]] of Object.entries(ways).flatMap(([name, start]) => [[name, start, large], [`${name}，加了边的`, start, padded]])) {
    for (const how of ['一直报', '一次没报', '报到一半停住']) {
      const clock = clockOf(), world = byHand(deskFor, undefined, { canvas }, { clock }), { desk, heard, common } = world, why = `${name}，${how}`;
      let said = null;
      start(world, new Map([['canvas', common.canvas], ...layers, ...(frame ? [['frame', frame]] : [])])).then((value) => (said = { value }), (error) => (said = { error }));
      await waitFor(() => heard.length === 1);
      if (how === '一直报') {
        for (let i = 1; i <= 10; i++) {
          await clock.advance(119_000);
          assert.deepEqual([said, heard.length], [null, 1], `${why}，第 ${i} 次`);
          heard[0].tell(i / 20);
        }
        await clock.advance(119_000);
        await heard[0].answer({ hash: 'h', pixels: 'p', bytes: 1 });
        await waitFor(() => said);
        assert.ok(said.value, why);
      } else {
        if (how === '报到一半停住') {
          await clock.advance(100_000);
          heard[0].tell(0.5);
        }
        await clock.advance(119_999);
        assert.equal(heard.length, 1, `${why}：早了`);
        await clock.advance(1);
        assert.deepEqual(heard[1].cancel, heard[0].id, why);
        heard[0].tell(0.6); // 喊停以后又冒出来的一句，救不回来
        await clock.advance(4000);
        await waitFor(() => said);
        assert.deepEqual({ code: said.error?.code, message: said.error?.message, final: said.error?.final }, LATE, why);
      }
      await desk.close();
      assert.equal(clock.timers.size, 0, `${why}：还有计时没清`);
    }
  }
});

/** 每种图走哪条队。要系统转的，早就转好了。 */
const sized = (kind, w, h) => ({ kind, w, h }), LANES = [
  [sized('jpeg', 6000, 4000), 'light'], [sized('jpeg', 8000, 6250), 'light'], [sized('webp', 7400, 5000), 'light'], [sized('png', 7400, 5000), 'light'],
  [sized('webp', 8000, 5000), 'heavy'], [sized('png', 8000, 5000), 'heavy'], [sized('heic', 4000, 3000), 'heavy'], [sized('cmyk', 4000, 3000), 'heavy'],
];
const TURNED = { dir: '/made', path: (key) => `/made/${key}`, has: async () => true, take: async (keys, write) => write(keys.map((_, i) => `/made/${i}.part`)) };
const cutBox = (tilt) => ({ box: { at: [10, 10], size: [2000, 1500], tilt } });

test('写回做到一半，照片块、自动摆平先回来；轻的那条放不下的、要先由系统转的，照旧排在写回后面', async () => {
  for (const [canvas, lane] of LANES) for (const more of [{}, cutBox(3)]) for (const what of ['tiles', 'level']) {
    const { desk, heard, common, tile } = byHand(deskFor, undefined, { canvas, store: TURNED }), why = `${what} ${JSON.stringify(canvas)} ${JSON.stringify(more)}`;
    let saved = false, seen = false;
    const out = desk.out({ documents: new Map([['canvas', common.canvas], ['layers/photo', { name: '照片' }]]), to: '/out/a', source: common.source }).then(() => (saved = true));
    await waitFor(() => heard.length === 1);
    const piece = (what === 'tiles' ? tile(more) : desk.level({ ...common, ...more })).then(() => (seen = true));
    if (lane === 'light') {
      await waitFor(() => heard.length === 2);
      await heard[1].answer({ level: null });
      await piece;
      assert.deepEqual([saved, seen], [false, true], why);
      await heard[0].answer({ hash: 'h', pixels: 'p', bytes: 1 });
    } else {
      for (let i = 0; i < 50; i++) await flush();
      assert.deepEqual([heard.length, seen], [1, false], why);
      await heard[0].answer({ hash: 'h', pixels: 'p', bytes: 1 });
      await waitFor(() => heard.length === 2);
      await heard[1].answer({ level: null });
      await piece;
    }
    await out;
    assert.deepEqual(heard.map((one) => [one.do, one.lane]), [['out', 'heavy'], [what, lane]], why); // 写回没重做，也没给喊停
    await desk.close();
  }
});

test('自动摆平：换了底图、换了裁法再点，排着的旧的不要了就不做；做着的喊停，新的不等到它做完；哪条队都一样', async () => {
  const [small, large] = [{ ...sized('jpeg', 6000, 4000), src: 'b'.repeat(64) }, { ...sized('png', 8000, 5000), src: 'c'.repeat(64) }];
  for (const [first, then] of [[small, small], [large, large], [large, small], [small, large]]) for (const waits of [true, false]) {
    const { desk, heard, common, tile } = byHand(deskFor, undefined, { canvas: first, store: { ...TURNED, has: async () => false } }), why = `${first.kind} ${then.kind} ${waits}`;
    const busy = waits && tile();
    if (waits) await waitFor(() => heard.length === 1);
    const stop = new AbortController(), old = desk.level({ ...common, ...cutBox(2), signal: stop.signal }).then(() => '好了', ({ name }) => name);
    if (waits) for (let i = 0; i < 20; i++) await flush();
    else await waitFor(() => heard.length === 1);
    stop.abort();
    const fresh = desk.level({ ...common, canvas: { ...common.canvas, ...then }, ...cutBox(5) });
    if (waits) {
      assert.equal(await old, 'AbortError', why); // 还在排的当场就回
      await heard[0].answer();
      await busy;
    } else {
      await waitFor(() => heard.some((one) => one.cancel !== undefined));
      const { die } = heard[0];
      die();
      assert.equal(await old, 'AbortError', why);
    }
    const levels = () => heard.filter((one) => one.do === 'level' && one.box.tilt === 5);
    await waitFor(() => levels().length === 1);
    await levels()[0].answer({ level: { tilt: 5 } });
    assert.deepEqual(await fresh, { level: { tilt: 5 } }, why);
    assert.equal(heard.filter((one) => one.do === 'level').length, waits ? 1 : 2, why);
    await desk.close();
  }
});

/** 写坏一份台面：要改的那一句在 desk.mjs 就改它；搬到公用的 ../desk/lane.mjs 里的改那一份，让 desk.mjs 引改过的。 */
async function mutated(changes) {
  const shared = readFileSync(new URL('../plugin/lib/desk/lane.mjs', import.meta.url), 'utf8');
  if (!changes.every(([from]) => shared.includes(from))) return another('desk.mjs', changes);
  return another('desk.mjs', [], { '../desk/lane.mjs': (await another('../desk/lane.mjs', changes)).url });
}

const REPLACE = [['turn = Math.min(turn, one.turn);', 'turn = Math.min(turn, ...old.waiters.map((one) => one.turn));']];
test('换了新的接它自己原来的位置；搭在别人那件上的，不跟着占别人的位置', async () => {
  const run = async (make) => {
    const { desk, heard, text } = byHand(make), jobs = [text('手上'), text('甲'), text('乙'), text('甲', { slot: 's' }), text('丙')];
    await flush();
    jobs.push(text('丁', { slot: 's' }));
    assert.equal(await jobs[3].catch(({ code }) => code), 'unavailable');
    for (let i = 0; i < 5; i++) {
      await flush();
      await heard[i].answer();
    }
    await Promise.all(jobs.filter((_, i) => i !== 3));
    await desk.close();
    assert.deepEqual(heard.map((it) => it.text.t), ['手上', '甲', '乙', '丁', '丙']);
  };
  await run(deskFor);
  await assert.rejects(run((await mutated(REPLACE)).deskFor), { name: 'AssertionError' });
});

test('同一格里新的一份现成就有：排着的旧的被顶掉，不再做；搭在同一件上、不在这一格的照做', async () => {
  const run = async (make) => {
    const { desk, heard, text } = byHand(make), said = (job) => job.then(() => '好了', ({ code }) => code);
    const first = text('现成的');
    await flush();
    await heard[0].answer();
    await first;
    const busy = text('手上');
    await flush();
    const jobs = [text('旧的', { slot: 's' }), text('旧的'), text('只有它', { slot: 's2' })].map(said);
    await flush();
    const quick = [text('现成的', { slot: 's' }), text('现成的', { slot: 's2' })].map(said);
    assert.deepEqual(await Promise.all(quick), ['好了', '好了']);
    await flush();
    for (let i = 1; i < heard.length; i++) {
      await heard[i].answer();
      await flush();
    }
    await busy;
    assert.deepEqual(await Promise.all(jobs), ['unavailable', '好了', 'unavailable']);
    assert.deepEqual(heard.map((it) => it.text.t), ['现成的', '手上', '旧的']);
    await desk.close();
  };
  await run(deskFor);
});

test('同一格里来了一模一样的：旧的也被顶掉，新的接它的位置；两块的先填好了、新的那一块有现成，排着的旧的不再做', async () => {
  const run = async (make) => {
    const said = (job) => job.then(() => '好了', ({ code }) => code);
    const { desk, heard, text } = byHand(make), busy = text('手上');
    await flush();
    const jobs = [text('字', { slot: 's' }), text('别的')].map(said);
    await flush();
    jobs.push(said(text('字', { slot: 's' })));
    await flush();
    for (let i = 0; i < 3; i++) {
      await heard[i]?.answer();
      await flush();
    }
    await busy;
    assert.deepEqual(await Promise.all(jobs), ['unavailable', '好了', '好了']);
    assert.deepEqual(heard.map((it) => it.text.t), ['手上', '字', '别的']);
    await desk.close();

    const one = byHand(make, undefined, { canvas: { kind: 'png' } }), first = one.tile({ tiles: [[0, 0], [1, 0]] });
    await flush();
    const other = one.tile({ tiles: [[5, 5]] }), old = said(one.tile({ slot: 's' }));
    await flush();
    const blocks = [{ w: 1, h: 1 }, { w: 1, h: 1 }];
    await one.heard[0].answer({ tiles: blocks }); // 两块都填好了，进程转去做别的；排着的旧的那一块
    await first;
    await flush();
    const quick = said(one.tile({ slot: 's' }));
    assert.deepEqual([await quick, await old], ['好了', 'unavailable']);
    await one.heard[1].answer();
    await other;
    assert.equal(one.heard.length, 2);
    await one.desk.close();
  };
  await run(deskFor);
});

test('同一格里新的一份问着有没有现成的，又来了一个更新的：先问的那个被顶掉，哪怕它有现成的', async () => {
  const { desk, heard, text, common } = byHand();
  const first = text('现成的');
  await flush();
  await heard[0].answer();
  await first;
  const { has } = common.store, asked = Promise.withResolvers();
  common.store.has = async (key) => (await asked.promise, has(key));
  const middle = text('现成的', { slot: 's' }).catch(({ code }) => code);
  await flush();
  common.store.has = has;
  const last = text('最新的', { slot: 's' });
  asked.resolve();
  assert.equal(await middle, 'unavailable');
  await flush();
  await heard[1].answer();
  await last;
  assert.deepEqual(heard.map((it) => it.text.t), ['现成的', '最新的']);
  await desk.close();
});

test('同一格里新的一份不再试了（弄死过两次进程）：排着的旧的一样被顶掉', async () => {
  const { desk, heard, text } = byHand(), said = (job) => job.then(() => '好了', ({ code, final }) => `${code}${final ? '，不再试' : ''}`);
  for (let i = 0; i < 2; i++) {
    const bad = said(text('要命的'));
    await flush();
    await heard[i].die();
    assert.equal(await bad, i ? 'unavailable，不再试' : 'unavailable');
  }
  const busy = text('手上');
  await flush();
  const old = said(text('旧的', { slot: 's' }));
  await flush();
  assert.equal(await said(text('要命的', { slot: 's' })), 'unavailable，不再试');
  assert.equal(await old, 'unavailable');
  await heard[2].answer();
  await busy;
  await desk.close();
  assert.equal(heard.length, 3);
});

async function foreign(sips, make = deskFor) {
  const dir = await tempDir();
  const file = join(dir, 'photo.heic'), original = Buffer.from('旧照片');
  await writeFile(file, original);
  const shelf = shelfAt(join(dir, 'made'));
  const store = { ...shelf, take: (keys, run) => shelf.take(keys, async (paths) => {
    // 假进程只回答尺寸，先建好它本来会写的文件。
    await Promise.all(paths.map((path) => writeFile(path, '')));
    return run(paths);
  }) };
  const world = byHand(make, sips ?? (async (args) => {
    await copyFile(args[3], args[5]);
    return { code: 0 };
  }), { canvas: { src: sha256(original) }, store, source: () => file });
  return { ...world, file, original, store };
}

/** 两份文件各有一格。 */
async function twoShelves() {
  const root = await tempDir(), shelves = ['甲', '乙'].map((name) => shelfAt(join(root, name)));
  return shelves.map((shelf) => ({ ...shelf, take: (keys, run) => shelf.take(keys, async (paths) => {
    await Promise.all(paths.map((path) => writeFile(path, '')));
    return run(paths);
  }) }));
}
test('两份文件同时要一样的一块：各放进各的那一格；有没有在算也各答各的', async () => {
  const world = byHand(deskFor, undefined, { canvas: { kind: 'png' } }), [one, two] = await twoShelves(), documents = new Map([['canvas', world.common.canvas]]);
  for (const ask of [
    (store) => world.text('一样', { store }),
    (store) => world.desk.look({ ...world.common, canvas: undefined, n: undefined, documents, store }),
    (store) => world.desk.look({ ...world.common, canvas: undefined, n: undefined, documents, store, numbers: true }),
  ]) {
    const from = world.heard.length, first = ask(one), second = ask(two), third = ask(two);
    await waitFor(() => world.heard.length === from + 1);
    assert.deepEqual([one, two].map(world.desk.busy), [true, true]);
    await world.heard[from].answer({ numbers: {} });
    const { key } = await first;
    if (key) assert.equal(await one.has(key), true);
    await waitFor(() => world.heard.length === from + 2);
    assert.deepEqual([one, two].map(world.desk.busy), [false, true]);
    await world.heard[from + 1].answer({ numbers: {} });
    assert.deepEqual(await second, await third); // 同一份里一样的照旧只做一遍
    if (key) assert.equal(await two.has((await second).key), true);
    assert.equal(world.heard.length, from + 2);
    assert.deepEqual([one, two].map(world.desk.busy), [false, false]);
  }
  await world.desk.close();
});
test('弄死进程的次数按那一块记，不分是哪一份文件要的', async () => {
  const world = byHand(), [one, two] = await twoShelves();
  for (const [i, store] of [one, two].entries()) {
    const job = world.text('会死的', { store });
    const failed = assert.rejects(job, { code: 'unavailable' });
    await waitFor(() => world.heard.length === i + 1);
    world.heard[i].die();
    await failed;
  }
  for (const store of [one, two]) await assert.rejects(world.text('会死的', { store }), { code: 'unavailable', final: true });
  assert.equal(world.heard.length, 2);
  await world.desk.close();
});

test('四色 JPG、HEIC 先由系统转一次：转不成怎么说，不要了就停掉', async () => {
  const good = await foreign(), first = good.tile();
  await waitFor(() => good.heard.length === 1);
  assert.notEqual(good.tools[0][3], good.file, '转换读经过哈希核验的副本');
  assert.equal(good.heard[0].key, undefined, '转过的和编号对不上，不核对');
  await good.heard[0].answer();
  assert.equal((await first).tiles[0].w, 1);
  const second = good.tile({ n: 2 });
  await waitFor(() => good.heard.length === 2);
  await good.heard[1].answer();
  await second;
  assert.equal(good.tools.length, 1, '转好的留着用');
  assert.ok((await readdir(good.store.dir)).every((name) => !name.endsWith('.part')));
  await good.desk.close();

  const broken = await foreign(async () => ({ code: 13 }));
  await assert.rejects(broken.tile(), { code: 'bad_file', final: true, message: '这张图坏了，打不开' });
  assert.deepEqual(await readdir(broken.store.dir), []);
  const none = await foreign(async () => { throw Object.assign(new Error('没有'), { code: 'ENOENT' }); });
  await assert.rejects(none.tile(), { code: 'bad_file', final: true, message: '这台机器打不开这种图' });
  const stop = new AbortController(), slow = await foreign(async () => null), job = slow.tile({ signal: stop.signal });
  await waitFor(() => slow.tools.length === 1);
  assert.equal(slow.desk.busy(slow.common.store), true);
  stop.abort();
  await assert.rejects(job, { name: 'AbortError' });
  assert.equal(slow.desk.busy(slow.common.store), false);
  assert.deepEqual(slow.heard, []);
  assert.deepEqual(await readdir(slow.store.dir), []);
});

test('系统在读原图时外面换掉，转换缓存和下次看图仍按旧图编号取到旧图', async (t) => {
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const env = await foreign(async (args) => {
    started.resolve();
    await resume.promise;
    await copyFile(args[3], args[5]);
    return { code: 0 };
  });
  t.after(() => env.desk.close());
  const { canvas, source, store } = env.common;
  const documents = new Map([['canvas', canvas]]);
  const pending = env.desk.look({ documents, source, store });
  await started.promise;
  await writeFile(`${env.file}.new`, '新照片');
  await rename(`${env.file}.new`, env.file);
  resume.resolve();
  await waitFor(() => env.heard.length === 1);
  await env.heard[0].answer();
  await pending;
  const cached = env.heard[0].pieces[canvas.src];
  assert.deepEqual(await readFile(cached), env.original);
  await writeFile(env.file, env.original);
  const next = env.desk.look({ documents, source, store, max: 10 });
  await waitFor(() => env.heard.length === 2);
  assert.deepEqual(await readFile(env.heard[1].pieces[canvas.src]), env.original);
  await env.heard[1].answer();
  await next;
  assert.ok((await readdir(store.dir)).every((name) => !name.endsWith('.part')));
});

/** 平台叫了不给回音的台面，`world(做台面的)` 是 byHand 还是 foreign。`calls` 每叫一次一个 { command, give(进程), let() }，`let` 是照平常给一个假的。 */
async function silent(world = byHand) {
  const calls = [], clock = clockOf();
  const make = (host) => deskFor({ spawn: (command, args) => new Promise((give) => calls.push({ command, give, let: () => host.spawn(command, args).then(give) })) }, { clock });
  return { ...await world(make), calls, clock };
}
const converting = (make) => foreign(undefined, make);
/** 现在有了什么说法：还没有是 undefined。不等它，旧代码在这里会一直等下去。 */
const said = (job) => {
  const it = {};
  job.then((value) => (it.value = value), (error) => (it.error = error));
  return it;
};
/** 一个真的、自己不会走的进程，样子和平台给的一样。 */
function real() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal }));
  return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal) => child.kill(signal) };
}
const SLOW = { code: 'unavailable', message: '没做成，原图没动（进程 12 秒还没起来）' };

test('平台一直不给回音：从叫它算起 12 秒，这一件有说法，下一件照做；晚到的真进程一到就收掉', async (t) => {
  const { calls, clock, heard, text, desk } = await silent();
  const first = said(text('甲')), second = said(text('乙'));
  await flush();
  assert.equal(calls.length, 1);
  await clock.advance(11_999);
  assert.deepEqual([first, second], [{}, {}]);
  await clock.advance(1);
  await flush();
  assert.deepEqual([first.error?.code, first.error?.message, first.error?.final], [SLOW.code, SLOW.message, undefined]);
  assert.equal(calls.length, 2, '下一件重新叫');
  await calls[1].let();
  await flush();
  assert.equal(heard.length, 1);

  const late = real();
  t.after(() => late.kill('SIGKILL'));
  calls[0].give(late);
  assert.deepEqual(await late.exited, { code: null, signal: 'SIGKILL' });
  assert.equal(heard[0].text.t, '乙');
  await heard[0].answer();
  await flush();
  assert.equal(second.value?.w, 1);
  const third = text('丙');
  await flush();
  await heard[1].answer();
  await third;
  assert.equal(calls.length, 2, '后来的接着用起来的那个');
  await desk.close();
  assert.equal(clock.timers.size, 0);
});

test('叫平台起进程时当场就抛错：和过后才说不行一样，有说法、不留计时，下一件照做', async () => {
  let broken = true;
  const clock = clockOf();
  const { heard, text, desk } = await byHand((host) => deskFor({ spawn(command, args) {
    if (broken) throw new TypeError('没有这个口子');
    return host.spawn(command, args);
  } }, { clock }));
  await assert.rejects(text('甲'), { code: 'unavailable', message: '没做成，原图没动（起不了算图的进程：TypeError）' });
  assert.equal(clock.timers.size, 0);
  broken = false;
  const second = text('乙');
  await flush();
  await heard[0].answer();
  assert.equal((await second).w, 1);
  await desk.close();
  assert.equal(clock.timers.size, 0);
});

test('等进程起来的时候不要了：当场就有说法；正在起的留给下一件，时限接着算', async () => {
  for (const arrives of [true, false]) {
    const { calls, clock, heard, text, desk, common } = await silent(), stop = new AbortController();
    const first = said(text('甲', { signal: stop.signal }));
    await flush();
    await clock.advance(5000);
    stop.abort();
    await flush();
    assert.equal(first.error?.name, 'AbortError');
    assert.equal(desk.busy(common.store), false);
    const second = said(text('乙'));
    await flush();
    assert.equal(calls.length, 1, '不另起一个');
    if (arrives) {
      await calls[0].let();
      await flush();
      await heard[0].answer();
      await flush();
      assert.equal(second.value?.w, 1);
    } else {
      await clock.advance(7000);
      await flush();
      assert.equal(second.error?.message, SLOW.message);
    }
    await desk.close();
    assert.equal(clock.timers.size, 0);
  }
});

test('等进程起来的时候模块在关：不等平台，当场关掉；晚到的收掉', async (t) => {
  for (const world of [byHand, converting]) {
    const { calls, clock, tile, desk } = await silent(world === byHand ? (make) => byHand(make, undefined, { canvas: { kind: 'png' } }) : world), job = said(tile()), closed = {};
    await waitFor(() => calls.length === 1);
    desk.close().then(() => (closed.yes = true));
    await waitFor(() => closed.yes && job.error); // 转图的那件要先收掉副本
    assert.equal(job.error.message, '插件正在关，没做成');
    const late = real();
    t.after(() => late.kill('SIGKILL'));
    calls[0].give(late);
    assert.deepEqual(await late.exited, { code: null, signal: 'SIGKILL' });
    assert.equal(clock.timers.size, 0);
  }
});

test('系统那个转图的程序起不来也一样：到点、不要了都有说法，再试也许就好；晚到的收掉', async (t) => {
  for (const why of ['到点', '不要了']) {
    const { calls, clock, heard, tile, desk } = await silent(converting), stop = new AbortController();
    const first = said(tile({ signal: stop.signal })), second = said(tile({ n: 2 }));
    await waitFor(() => calls.length === 1);
    assert.notEqual(calls[0].command, process.execPath);
    if (why === '到点') await clock.advance(12_000);
    else stop.abort();
    await waitFor(() => first.error && calls.length === 2);
    assert.deepEqual(why === '到点' ? [first.error.message, first.error.final] : [first.error.name], why === '到点' ? [SLOW.message, undefined] : ['AbortError']);
    const late = real();
    t.after(() => late.kill('SIGKILL'));
    calls[0].give(late);
    assert.deepEqual(await late.exited, { code: null, signal: 'SIGKILL' });
    await calls[1].let(); // 下一件重新转
    await waitFor(() => calls.length === 3);
    await calls[2].let();
    await waitFor(() => heard.length === 1);
    await heard[0].answer();
    await waitFor(() => second.value);
    await desk.close();
    assert.equal(clock.timers.size, 0);
  }
});

const BROKEN = {
  '回话不看是不是手上这件': [['said?.id === it.call.id', 'said?.id !== undefined']],
  '旧的没退就起新的': [['while (proc?.leaving) await proc.gone;', 'if (proc?.leaving) proc = null;']],
  '刚派就走了的，当它弄死过一次': [['if (got.missed && ++missed <= 3) continue;', "if (got.missed) throw new BufferError('unavailable', SAY.died);"]],
  '放不下的也走轻的': [['<= megabytes.light ? light : heavy', '<= Infinity ? light : heavy']],
  '自动摆平还走重的': [['return laneOf(canvas).ask({', 'return heavy.ask({']],
  '换了新的，旧的还排着': [['leave(old, one, replaced());', '']],
  '一模一样的旧的不请走': [['leave(old, one, replaced());', 'if (old.key !== spec.key) leave(old, one, replaced());']],
  '后来的先做': [['Math.min(...waiters.map((one) => one.turn))', '-Math.min(...waiters.map((one) => one.turn))']],
  '卡片的不排最后': [['waiters.every((one) => one.last) ? 1 : 0', '0']],
  '还有人等就喊停': [['if (job.waiters.length > 0) return one.reject(error);', 'if (job.waiters.length > 0) { one.reject(error); if (job === now) job.stop?.(); return; }']],
  '没人要了不喊停': [['      job.stop?.();\n    }\n\n    /** 排一件', '    }\n\n    /** 排一件']],
  '没放手就说不要了': [['      job.left = one;', '      one.reject(error);']],
  '接到已经喊停的那件上': [['other && !other.unwanted && other.key', 'other && other.key']],
  '轮到了不再看一眼': [['found = await Promise.all(keys.map(here)), lacking', 'found = keys.map(() => null), lacking']],
  '同一件排两遍': [['find((other) => other && !other.unwanted && other.key === spec.key)', 'find(() => false)']],
  '死过两次还试': [['deaths.get(blame) >= 2', 'deaths.get(blame) >= 99']],
  '排着的那件不看死过几次': [['fit(job.blame);', '']],
  '没人要了停掉的也算弄死的': [["!stale && got.why !== 'unwanted'", '!stale']],
  '结了账计时不清': [['          hush();\n          for (const cancel of cancels) cancel();', '          for (const cancel of cancels) cancel();']],
  '结了账，喊停的计时不清': [['for (const cancel of cancels) cancel();', '']],
  '到点了不喊停': [["hush = after(it, ms, () => stop('late'));", '']],
  '报了进度也照旧从派下去算': [['          wait();\n          job.progress', '          job.progress']],
  '喊停不听就算了': [["cancels.push(after(it, PATIENCE_MS, () => it.child.kill('SIGKILL')));", '']],
  '超内存没说不用再试': [["throw new BufferError('too_large', SAY.large, FINAL);", "throw new BufferError('too_large', SAY.large);"]],
  '前面占着的没还，怪到这一件头上': [['stale = over && used;', 'stale = false;']],
  '换干净的重做，还记它弄死过一次': [['if (stale && got.why === null) continue;', 'if (stale && got.why === null) { died(job); continue; }']],
  '干净的进程里超了还接着重做': [['stale = over && used;', 'stale = over;']],
  '到点了才超的，说成图太大': [["if ((over && !stale)", 'if (over']],
  '一截一截地转成字': [['Buffer.concat([rest, chunk])', 'Buffer.concat([rest, Buffer.from(chunk.toString())])']],
  '晚到的进程不收掉': [["    child.kill('SIGKILL');\n  }\n\n  function laneFor", '  }\n\n  function laneFor']],
  '起进程没有时限': [['drop(new BufferError(\'unavailable\', SAY.slow)), START_MS', '{}, START_MS']],
  '已经在起，又起一个': [['if (!coming) {', 'if (true) {']],
  '关的时候不停进程': [['      quit(proc);\n      await proc.gone;', '']],
};
for (const [name, changes] of Object.entries(BROKEN)) {
  test(`写坏的版本会红：${name}`, async () => {
    const { deskFor: broken } = await mutated(changes);
    let red = null;
    for (let seed = 1; seed <= 300 && !red; seed++) {
      await deskRound(seed, broken).catch((error) => {
        assert.equal(error.name, 'AssertionError', `不是核对出来的：${error.stack}`);
        red = error;
      });
    }
    assert.ok(red, '300 颗种子都没看出来');
  });
}

test('算图的进程引到的每一份文件都算进编号：改了怎么算，以前算好的不再拿来用', async () => {
  const at = (name) => readFile(new URL(`../plugin/lib/image/${name}.mjs`, import.meta.url), 'utf8'), used = new Set();
  const follow = async (name) => {
    if (used.has(name)) return;
    used.add(name);
    for (const [, next] of (await at(name)).matchAll(/(?:from |import\(|new URL\()\s*'\.\/([\w-]+)\.mjs'/g)) await follow(next);
  };
  await follow('child');
  await follow('pick-child'); // 点选的进程：它看过的结果、认出来的圈也按这个编号记
  const listed = (await at('desk')).match(/for \(const file of \[([^\]]+)\]\) hash\.update/)[1].match(/[\w-]+/g);
  assert.ok(used.size > 10);
  assert.deepEqual(listed, [...used].sort());
});
