// 成品格式的随机测试：按种子排一串动作（人改、助手改、恢复、外面换图、换回以前的、删掉又放回、出图拖着、停在半路、失败，记录写不进，
// 任何一次写盘之前进程没了或外面换了图，原料不见了），中途和收尾核对五条（docs/module-api.md 第 22 节）：
// 1. 回过「写进去了」的改动，一个不少地在记录说的那一版里；没有外面的改动时，内存等于记录里最新那一版。
// 2. 磁盘上的字节，要么是外面写的，要么记录里认得出、而且那一版画出来就是它。
// 3. 读到过的每一张外面的图，在版本里找得回原样。
// 4. 停手、不再出错以后，文件就是最新那一版画出来的（最新那一版是外面来的，就是外面那份原样的字节）；重开模块、不打开那份文件也一样。
// 5. 只看不改时，没有哪个入口写得进去。
// 「画出来是什么」由 paint 笨算；认字节照 ops.jsonl 的原文逐行看，不用产品的索引。
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { OWED_DIR } from '../../plugin/lib/derived.mjs';
import { fileDir, isTempOf, sha256 } from '../../plugin/lib/files.mjs';
import { layer, pictures } from './derived-env.mjs';
import { paint, photo } from './derived-format.mjs';
import { journal } from './faults.mjs';
import { random } from './random.mjs';

const { readFile, rename, readdir, stat } = { ...fsp };
const plain = (value) => JSON.parse(JSON.stringify(value));
const same = (documents, want) => isDeepStrictEqual(plain(Object.fromEntries(documents)), want);

export async function round(seed, { steps = 24 } = {}) {
  const { int, pick, next } = random(seed);
  const chance = (p) => next() < p;
  const env = await pictures({ first: photo(`原图 ${seed}`) });
  const { desk, file, id } = env;
  const seenLog = journal(env.log, file);
  const faults = seenLog.state;
  // 真落盘在这里只是慢：试不出掉电。失败和停掉照样拦得到。
  const opened = fsp.open;
  fsp.open = async (path, flags, ...rest) => {
    const handle = await opened(path, flags, ...rest);
    if (flags !== 'r+') return handle;
    return { sync: async () => {}, close: () => handle.close() };
  };
  // 第 2 条在每次改名换上工作目录那份的那一刻就看：晚一步，后面一次写回可能已经把它盖掉了。
  const renamed = fsp.rename;
  let landings = 0;
  let wrong = null;
  fsp.rename = async (from, to) => {
    await renamed(from, to);
    if (to !== file) return;
    landings += 1;
    await honest().catch((error) => { wrong ??= error; });
  };
  syncBuiltinESMExports();

  const trail = [];
  const clock = performance.now();
  const say = (what) => trail.push(process.env.DERIVED_TIMES ? `${Math.round(performance.now() - clock)}ms ${what}` : what);
  let crashed = false;
  const outside = new Map([[sha256(env.first), env.first]]); // 外面写过的字节
  let last = env.first; // 外面最后一次放上去的（换走又换回、删掉又放回的也算）
  const read = new Set(); // 模块确实读到过、也说没事了的外面的图
  const waiting = new Set(); // 读到了、还没记上的
  const acked = []; // { v, path, data }
  const products = []; // 磁盘上出现过的字节
  let spoiled = null;
  let serial = 0;
  const options = { derived: { landMs: 3, closeMs: 1000, retryMs: [600_000] } };

  const lines = async () => (await readFile(env.log, 'utf8')).split('\n').slice(0, -1).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const put = async (bytes) => {
    outside.set(sha256(bytes), bytes);
    last = bytes;
    await env.put(bytes);
  };
  const someBytes = () => (chance(0.5) && products.length > 0 ? pick(products) : photo(`外面 ${seed}-${serial += 1}`));
  const attempt = async (what, task) => {
    try {
      const answer = await task();
      say(`${what} ✓`);
      return answer;
    } catch (error) {
      if (!error.code && !/模拟|算不出来/.test(error.message)) throw error;
      say(`${what} ✗ ${error.code ?? error.message}`);
      return null;
    }
  };
  const start = async () => {
    env.start(options);
    if (chance(0.3)) await env.buffer.settleOwed();
    await attempt('打开', () => env.open());
  };
  // 进程没了：之后什么都写不进，旧的那一个收尾也写不了；再起一个新的。
  const crash = async () => {
    crashed = true;
    faults.dead = true;
    faults.at = null;
    desk.go();
    await env.buffer.close().catch(() => {});
    waiting.clear();
    if (chance(0.3)) await put(someBytes());
    Object.assign(faults, { dead: false, fail: null, tear: null });
    say('重开');
  };

  // 第 2 条，随时都要成立。
  const honest = async () => {
    const bytes = await readFile(file).catch(() => null);
    if (bytes === null) return;
    const hash = sha256(bytes);
    if (!products.some((one) => one.equals(bytes))) products.push(bytes);
    if (outside.has(hash)) return;
    const v = Math.max(0, ...(await lines()).filter((line) => ['writing', 'written'].includes(line.type) && line.hash === hash).map((line) => line.v));
    assert.ok(v > 0, '磁盘上这份字节，记录里认不出');
    assert.ok(paint(await env.at(v)).equals(bytes), `磁盘上这份字节认成了第 ${v} 版，那一版画出来却不是它`);
  };
  const observe = async () => {
    const now = async () => sha256(await readFile(file).catch(() => Buffer.alloc(0)));
    const hash = await now();
    const snapshot = await attempt('核对', () => env.check());
    if (!snapshot || await now() !== hash) return; // 核对到一半又换了的，说不准读到的是哪一份
    if (snapshot.problem?.code === 'log_failed' && outside.has(hash)) waiting.add(hash);
    if (snapshot.problem !== null) return;
    if (outside.has(hash)) read.add(hash);
    for (const one of waiting) read.add(one);
    waiting.clear();
  };
  // 第 5 条。
  const refuses = async () => {
    const before = [await readFile(env.log), await readFile(file)];
    for (const write of [
      () => env.write([layer('z', 'black')]),
      () => env.write([layer('z', 'black')], { actor: 'agent', checkDisk: true }),
      () => env.write([layer('z', 'black')], { guard: true, checkDisk: true, operation: { id: `op${serial += 1}`, request: 'r' } }),
      () => env.buffer.restore(id, { version: 1, actor: 'person' }),
    ]) await assert.rejects(write(), { code: 'read_only' });
    await env.buffer.flush(id);
    assert.deepEqual([await readFile(env.log), await readFile(file)], before, '只看不改时写进去了');
  };

  const edit = async (extra = {}) => {
    const name = pick(['a', 'b', 'c']);
    const more = { ...(chance(0.3) ? { hidden: true } : {}), ...(chance(0.3) ? { group: pick(['g', 'h']) } : {}) };
    if (chance(0.3)) more.key = await env.matter.put(id, Buffer.from(`一笔 ${serial += 1}`)).catch(() => undefined);
    if (more.key === undefined) delete more.key;
    const writes = [layer(name, pick(['red', 'green', 'blue']), pick(['a', 'an', 'n', 'nn', 'z']), more)];
    if (chance(0.2)) writes.push({ op: 'delete', path: `layers/${pick(['a', 'b', 'c', 'base'].filter((one) => one !== name))}` });
    const writeId = chance(0.5) ? `w${serial += 1}` : null;
    const receipt = await attempt(`写 ${name}`, () => env.write(writes, { writeId, ...extra }));
    if (receipt && !receipt.recorded) for (const [path, data] of Object.entries(receipt.documents)) acked.push({ v: receipt.version, path, data: plain(data) });
  };
  const actions = {
    person: [6, () => edit()],
    agent: [2, () => edit({ actor: 'agent', checkDisk: true })],
    restore: [2, async () => {
      const { head } = await env.history();
      if (head > 0) await attempt('恢复', () => env.buffer.restore(id, { version: 1 + int(head), actor: pick(['person', 'agent']) }));
    }],
    replace: [2, async () => { await put(someBytes()); say('外面换图'); }],
    same: [1, async () => {
      const bytes = await readFile(file);
      await put(photo('一闪')); // 半路上监听可能正好读到它：那就真是两次外面的改动
      last = bytes;
      await env.put(bytes);
      say('换走又换回');
    }],
    vanish: [1, async () => {
      await rename(file, `${file}.gone`);
      say('删掉');
      await observe();
      if (chance(0.5)) await edit();
      last = await readFile(`${file}.gone`);
      await rename(`${file}.gone`, file);
      say('放回');
    }],
    look: [4, observe],
    flush: [3, async () => { if (desk.mode === null) await attempt('写回', () => env.buffer.flush(id)); }],
    kick: [3, async () => { const slow = desk.mode; attempt('起头', () => env.buffer.flush(id)); await new Promise(setImmediate); say(`出图 ${slow ?? '照常'}`); }],
    hold: [2, () => { desk.hold(pick(['start', 'half'])); say('拖着'); }],
    go: [3, async () => { desk.go(chance(0.2) ? new Error('算不出来') : undefined); say('放掉'); await new Promise(setImmediate); }],
    broken: [1, () => { desk.fail(1 + int(2)); say('出图要失败'); }],
    unloggable: [1, () => { faults.fail = faults.fail ? null : { type: pick([undefined, 'batch', 'writing', 'written']) }; say(`记录 ${faults.fail ? `写不进 ${faults.fail.type ?? '全部'}` : '好了'}`); }],
    interrupt: [2, async () => {
      const what = pick(['进程没了', '外面换图']);
      const bytes = someBytes();
      faults.at = {
        skip: int(8),
        run: async (name, args) => {
          // 最后看的那一眼和改名之间只有这一处夹不得：那一份谁都没读到过，保证不了。
          if (name === 'rename' && args[1] === file && what !== '进程没了') return;
          say(`${name} 之前${what}`);
          if (what === '进程没了') faults.dead = true;
          else await put(bytes);
        },
      };
    }],
    tear: [1, () => { faults.tear = { skip: int(3), cut: (bytes) => int(bytes.length + 1) }; say('记录要写一半'); }],
    crash: [2, async () => { await crash(); await start(); }],
    spoil: [1, async () => {
      if (spoiled) {
        await rename(`${spoiled}.away`, spoiled);
        spoiled = null;
        say('原料回来了');
        return;
      }
      const dir = join(fileDir(env.state, id), 'matter');
      const names = (await readdir(dir).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name));
      if (names.length === 0) return;
      spoiled = join(dir, pick(names));
      await rename(spoiled, `${spoiled}.away`);
      say('原料不见了');
    }],
  };
  const bag = Object.entries(actions).flatMap(([name, [weight]]) => Array(weight).fill(name));

  try {
    await start();
    if (faults.dead === false) await observe();
    for (let i = 0; i < steps; i += 1) {
      await actions[pick(bag)][1]();
      if (faults.dead) {
        await crash();
        await start();
      }
      await honest();
      if (wrong) throw wrong;
      const snapshot = await env.buffer.snapshot(id).catch(() => null);
      if (snapshot?.problem?.code === 'read_only' && !faults.at && !faults.tear && !faults.fail) {
        const now = await env.check();
        if (now.problem?.code === 'read_only') await refuses();
      }
    }

    // 停手、不再出错。
    Object.assign(faults, { at: null, tear: null, fail: null });
    desk.fail(0);
    desk.go();
    if (spoiled) await rename(`${spoiled}.away`, spoiled);
    const cold = chance(0.5);
    if (faults.dead || cold) {
      await crash();
      env.start(options);
      await env.buffer.settleOwed();
      say('起来补写，没打开');
      const { versions, written, intent } = await env.history();
      const owed = (await readdir(join(env.state, OWED_DIR)).catch(() => [])).length > 0;
      const bytes = await readFile(file);
      // 打算写了、没记写成的：写成以后外面又换回旧的那份字节，也算外面换的，等人打开再记。还是原来那个文件的才算没换过。
      const moved = intent !== null && sha256(bytes) !== intent.hash && String((await stat(file, { bigint: true })).ino) !== intent.was?.ino;
      if (written && sha256(bytes) === written.hash && versions.length > 0 && !moved) {
        assert.ok(!owed && (paint(await env.at()).equals(bytes) || versions.at(-1).actor === 'external' || outside.has(sha256(bytes))), '没人打开时没补上');
      }
    }
    await env.open();
    for (let i = 0; i < 3; i += 1) {
      await observe();
      await env.buffer.flush(id);
    }
    await honest();
    if (wrong) throw wrong;
    const snapshot = await env.buffer.snapshot(id);
    assert.equal(snapshot.problem, null, '停手以后还有毛病');
    const history = await env.history();
    const want = plain(await env.at());
    assert.deepEqual(plain(await env.documents()), want, '内存和记录里最新那一版不一样');
    const bytes = await readFile(file);
    if (history.versions.at(-1).actor === 'external') assert.ok(bytes.equals(last), '外面换上来的，没人改过就被重写了');
    // 改了又改回那张平图、中间没写出去过的，还是外面那份原样的字节：图层一样，不用重写。
    else assert.ok(bytes.equals(paint(want)) || (outside.has(sha256(bytes)) && same(env.format.parse(bytes).documents, want)), '停手以后文件不是最新那一版画出来的');
    for (const { v, path, data } of acked) assert.deepEqual(plain(await env.at(v))[path] ?? null, data, `第 ${v} 版里 ${path} 不是收下的那样`);
    for (const hash of read) {
      if (hash === sha256(env.first) || outside.get(hash).toString().includes('外面')) {
        const kept = await env.matter.read(id, hash);
        assert.ok(kept?.equals(outside.get(hash)), '读到过的一张外面的图没留下');
        let found = false;
        for (const { v } of history.versions) found ||= (await env.at(v))['layers/base']?.key === hash;
        assert.ok(found, '读到过的一张外面的图，版本里找不到');
      }
    }
    assert.ok(desk.most <= 1, '同时算了两次');
    assert.deepEqual(await readdir(join(env.state, OWED_DIR)).catch(() => []), [], '追上了标记还在');
    // 停在改名之前的临时文件留到一分钟以后载入时清，没停过就一个都不该有。
    const name = file.split('/').at(-1);
    assert.deepEqual((await readdir(env.checkout)).filter((one) => !(crashed && isTempOf(one, name))), [name], '工作目录里留了东西');
    // 再开一次，什么都不变。
    const still = [await readFile(env.log), bytes];
    await env.buffer.close();
    env.start(options);
    await env.buffer.settleOwed();
    await env.open();
    await env.buffer.flush(id);
    assert.deepEqual([await readFile(env.log), await readFile(file)], still, '重开一次又动了');
    assert.deepEqual(plain(await env.documents()), want);
    return { versions: history.versions.length, landings, trail };
  } catch (error) {
    // 这种红多半看先后，单跑未必再现：把记录和磁盘当时的样子一起留下。
    const short = (hash) => (outside.has(hash) ? '外' : '自') + String(hash).slice(0, 6);
    const log = (await lines().catch(() => [])).map((line) => [line.type ?? `${line.actor}:${line.path}`, line.v ?? line.version ?? '', line.hash ? short(line.hash) : '', line.restoredFrom ? `←${line.restoredFrom}` : ''].join(' ').trim());
    const disk = await readFile(file).then((bytes) => short(sha256(bytes)), () => '没有');
    throw new Error(`种子 ${seed}：${error.message}\n${trail.map((one, i) => `${i} ${one}`).join('\n')}\n记录：${log.join('，')}\n磁盘 ${disk}，外面最后写的 ${short(sha256(last))}`, { cause: error });
  } finally {
    faults.dead = false;
    faults.at = null;
    desk.go();
    await env.buffer?.close().catch(() => {});
    fsp.open = opened;
    fsp.rename = renamed;
    seenLog.restore();
    env.unregister();
  }
}
