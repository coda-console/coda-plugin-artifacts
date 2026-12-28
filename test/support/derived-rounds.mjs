// 成品格式的随机测试：按种子排一串动作（人改、助手改、恢复、外面换图、换回以前的、删掉又放回、出图拖着、停在半路、失败，记录写不进，
// 任何一次写盘之前进程没了或外面换了图，原料不见了、内容坏了，外面换上一份读不了的，关着的时候记录坏了一行，写盘写到一半时关），中途和收尾核对下面几条（docs/module-api.md 第 22 节）：
// 1. 回过「写进去了」的改动，一个不少地在记录说的那一版里；没有外面的改动时，内存等于记录里最新那一版。
// 2. 磁盘上的字节，要么是外面写的，要么记录里认得出、而且那一版画出来就是它。看见过的一份读不了的，谁都不许拿成品盖掉，也不许说没毛病。
// 3. 读到过的每一张外面的图，在版本里找得回原样。
// 4. 停手、不再出错以后，文件就是最新那一版画出来的（最新那一版是外面来的，就是外面那份原样的字节）；重开模块、不打开那份文件也一样。
// 5. 只看不改时，没有哪个入口写得进去。
// 6. 只要能改，内存里的版本号、记录里最后一版的号、记录里说到过的最大号是同一个。
// 7. 刚打开、能改的，和刚收下的一笔里新写上的，用到的原料都在、字节对得上编号（磁盘上那张图自己就是的除外）。
// 8. 说了关掉以后，工作目录、版本记录、欠账的标记都不再动。
// 一半种子当磁盘能写时复制，一半当不能（原图先欠着，第一次改之前才留），和跑在什么磁盘上无关。
// 记录坏了一行的：丢了哪几版自己记着账。那几版不再要求找得到；缺口之后、外面又整份换上之前的那几版读不出来是应当的，换上以后收的一样都不许再读不出来。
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

const { readFile, rename, readdir, stat, writeFile } = { ...fsp };
const plain = (value) => JSON.parse(JSON.stringify(value));
const readable = (bytes) => bytes.toString().startsWith('PIC\n') && bytes.toString().endsWith('\nEND');
const same = (documents, want) => isDeepStrictEqual(plain(Object.fromEntries(documents)), want);

/** `tearMs`：记录写一半就停的那一刀，从开始到真停下隔多久。 */
export async function round(seed, { steps = 24, tearMs = 0 } = {}) {
  const { int, pick, next } = random(seed);
  const chance = (p) => next() < p;
  const rough = seed % 2 === 0; // 双数的种子才有读不了的图、坏掉的记录：每一轮都有的话，别的先后就撞得少了
  const env = await pictures({ first: photo(`原图 ${seed}`), clones: seed % 4 < 2 });
  const { desk, file, id } = env;
  const seenLog = journal(env.log, file);
  const faults = seenLog.state;
  faults.tearMs = tearMs;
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
    if (to === file && odd.has(sha256(await readFile(file).catch(() => '')))) wrong ??= new Error('看见过的一份读不了的，被成品盖掉了');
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
  const odd = new Set(); // 模块看见过、报了读不了的
  const authors = new Map(); // 见过的每一版是谁写的、底下是哪张图：版本号 → [{ actor, key }]，后来坏掉的也算
  const damages = []; // 记录坏过几次：{ lost（丢了哪几版）, after（那时说到过的最大的版本号） }
  let acked = []; // { v, path, data }
  const products = []; // 磁盘上出现过的字节
  let spoiled = null;
  let serial = 0;
  // 关的时候一直等到手上那一次收完：真的进程没了就是没了，这里旧的和新的同在一个进程里，等不完就开新的，两个会一起算、一起写。
  // 等手上那一次的钟由 `leaving` 管：平时不响，要试「等够了就走」时马上响。
  const CLOSE = 599_999;
  let leaving = false;
  const options = {
    derived: { landMs: 3, closeMs: CLOSE, retryMs: [600_000] },
    clock: { setTimeout: (run, ms) => setTimeout(run, leaving && ms === CLOSE ? 0 : ms), clearTimeout: (timer) => clearTimeout(timer) },
  };

  // 一次追加的几行缺了一行，整次不算。
  const lines = async () => {
    const all = (await readFile(env.log, 'utf8').catch(() => '')).split('\n').slice(0, -1).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
    return all.filter((line) => line.a === undefined || all.filter(({ a }) => a === line.a).length >= line.an);
  };
  const isVersion = (line) => line.type === undefined && line.v !== undefined;
  // 每一版的头一行带不出底图的，按没换过底图算。
  const remember = (all) => {
    for (const { v, actor, path, after, type } of all) {
      if (type !== undefined || v === undefined) continue;
      const key = path === 'layers/base' ? after?.key : undefined;
      if (!(authors.get(v) ?? []).some((one) => one.actor === actor && one.key === key)) authors.set(v, [...(authors.get(v) ?? []), { actor, key }]);
    }
  };
  // 不能写时复制时，头一次打开的那张先欠着。没人改过它就被外面换掉、之后也没再换回来过的，留不住；还没换掉的，就在磁盘上。
  const owing = (hash, shown) => !env.clones && (authors.get(1) ?? []).some(({ key }) => key === hash)
    && (authors.has(2) ? authors.get(2).every(({ actor }) => actor === 'external') : shown === hash)
    && ![...authors].some(([v, all]) => v > 1 && all.some(({ key }) => key === hash));
  // 坏掉的每一处，之后都有外面整份换上的一版顶着，第 v 版才读得出来。
  const intact = async (v) => {
    const whole = (await lines()).filter((line) => isVersion(line) && line.actor === 'external').map((line) => line.v);
    return damages.every(({ lost, after }) => !lost.some((one) => one <= v) || whole.some((one) => one > after && one <= v));
  };
  const put = async (bytes) => {
    outside.set(sha256(bytes), bytes);
    last = bytes;
    await env.put(bytes);
  };
  const oddOne = () => Buffer.from(`PIC16\n读不了的 ${seed}-${serial += 1}\nEND`);
  const someBytes = () => (rough && chance(0.1) ? oddOne() : chance(0.5) && products.length > 0 ? pick(products) : photo(`外面 ${seed}-${serial += 1}`));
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
  // 第 7 条：这几份文档用到的原料，照磁盘上的原文笨算。
  const sound = async (documents, what) => {
    const shown = sha256(await readFile(file).catch(() => Buffer.alloc(0)));
    for (const { key } of documents) {
      if (key === undefined || key === shown) continue;
      const bytes = await readFile(join(fileDir(env.state, id), 'matter', key)).catch(() => null);
      assert.ok(bytes !== null && sha256(bytes) === key, `${what}，用到的一块原料却没有或者坏了`);
    }
  };
  const calm = () => !faults.dead && !faults.at && !faults.tear && !faults.fail;
  const start = async () => {
    env.start(options);
    if (chance(0.3)) await env.buffer.settleOwed();
    const opened = await attempt('打开', () => env.open());
    if (!opened || !calm()) return;
    const { problem, documents } = await env.buffer.snapshot(id);
    if (problem === null) await sound(documents.map(({ data }) => data), '打开了、能改');
  };
  // 进程没了：之后什么都写不进，旧的那一个收尾也写不了；再起一个新的。
  const crash = async () => {
    crashed = true;
    faults.dead = true;
    faults.at = null;
    desk.go();
    await env.buffer.close().catch(() => {});
    await faults.tearing; // 晚到的那一刀不许落在新开的那个身上
    waiting.clear();
    if (chance(0.3)) await put(someBytes());
    Object.assign(faults, { dead: false, fail: null, tear: null });
    say('重开');
  };

  // 第 2 条，随时都要成立。
  const honest = async () => {
    remember(await lines());
    const bytes = await readFile(file).catch(() => null);
    if (bytes === null) return;
    const hash = sha256(bytes);
    if (!products.some((one) => one.equals(bytes))) products.push(bytes);
    if (outside.has(hash)) return;
    const v = Math.max(0, ...(await lines()).filter((line) => ['writing', 'written'].includes(line.type) && line.hash === hash).map((line) => line.v));
    assert.ok(v > 0, '磁盘上这份字节，记录里认不出');
    if (!(await intact(v))) return;
    assert.ok(paint(await env.at(v)).equals(bytes), `磁盘上这份字节认成了第 ${v} 版，那一版画出来却不是它`);
  };
  const observe = async () => {
    const now = async () => sha256(await readFile(file).catch(() => Buffer.alloc(0)));
    const hash = await now();
    const snapshot = await attempt('核对', () => env.check());
    if (!snapshot || await now() !== hash) return; // 核对到一半又换了的，说不准读到的是哪一份
    if (snapshot.problem?.code === 'log_failed' && outside.has(hash)) waiting.add(hash);
    if (outside.has(hash) && !readable(outside.get(hash))) {
      assert.notEqual(snapshot.problem, null, '文件其实读不了，却说没毛病');
      if (snapshot.problem.code === 'bad_file') odd.add(hash);
      return;
    }
    if (snapshot.problem !== null) return;
    if (outside.has(hash)) read.add(hash);
    for (const one of waiting) read.add(one);
    waiting.clear();
  };
  // 记录里说到过的最大的版本号，照原文看。
  const mentioned = async () => Math.max(0, ...(await lines()).flatMap(({ v, version, unversioned }) => [v, version, unversioned]).filter(Number.isInteger));
  // 第 6 条。没打开成的（外面那份读不了）没有内存可看；后台正收着外面换上的一份时，先记后换，等它换完。
  const counted = async () => {
    for (let left = 200; ; left -= 1) {
      const snapshot = await env.buffer.snapshot(id).catch(() => null);
      if (snapshot === null || ![undefined, 'write_failed'].includes(snapshot.problem?.code)) return; // 文件没了、读不了时看不出能不能改
      const most = await mentioned();
      const got = [snapshot.version, (await env.history()).head];
      if (left > 0 && got.some((one) => one !== most)) continue;
      return assert.deepEqual(got, [most, most], '内存、记录里最后一版、记录里说到过的最大号，对不上');
    }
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
    desk.go(); // 只看不改之前就在算、还拖着的那一次也放掉：算完了一样不许写
    await env.buffer.flush(id);
    assert.deepEqual([await readFile(env.log), await readFile(file)], before, '只看不改时写进去了');
  };

  const kept = async () => (await readdir(join(fileDir(env.state, id), 'matter')).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort();
  const edit = async (extra = {}) => {
    const name = pick(['a', 'b', 'c']);
    const more = { ...(chance(0.3) ? { hidden: true } : {}), ...(chance(0.3) ? { group: pick(['g', 'h']) } : {}) };
    if (chance(0.3)) more.key = await env.matter.put(id, Buffer.from(`一笔 ${serial += 1}`)).catch(() => undefined);
    else if (chance(0.15)) more.key = pick(await kept()); // 以前交过的，可能坏了
    if (more.key === undefined) delete more.key;
    const writes = [layer(name, pick(['red', 'green', 'blue']), pick(['a', 'an', 'n', 'nn', 'z']), more)];
    if (chance(0.2)) writes.push({ op: 'delete', path: `layers/${pick(['a', 'b', 'c', 'base'].filter((one) => one !== name))}` });
    const writeId = chance(0.5) ? `w${serial += 1}` : null;
    const had = calm() ? (await env.documents().catch(() => ({})))[`layers/${name}`]?.key : undefined;
    const receipt = await attempt(`写 ${name}`, () => env.write(writes, { writeId, ...extra }));
    if (receipt && calm() && more.key !== undefined && more.key !== had) await sound([more], '收下了');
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
    odd: [rough ? 2 : 0, async () => {
      // 有时前面还有一张好的，读到了、没记上，正排着等。
      const queued = chance(0.4);
      if (queued) {
        faults.fail = {};
        await put(someBytes());
        say('记录写不进，外面换图');
        await observe();
      }
      await put(oddOne());
      say('外面换上一份读不了的');
      if (chance(0.7)) await observe();
      if (queued) faults.fail = null;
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
    damage: [rough ? 1 : 0, async () => {
      await crash();
      const text = (await readFile(env.log, 'utf8').catch(() => '')).split('\n');
      if (text.length < 4) return start();
      const before = await lines();
      remember(before);
      const newest = text.findLastIndex((line) => line.startsWith('{') && !line.includes('"type":'));
      const at = chance(0.3) && newest >= 0 ? newest : int(text.length - 1); // 多坏几回最后一版自己的
      text[at] = text[at].slice(0, int(text[at].length));
      await writeFile(env.log, text.join('\n'));
      const left = await lines();
      const kept = new Set(left.filter(isVersion).map((line) => line.v));
      const gone = before.filter((line) => isVersion(line) && !kept.has(line.v));
      const lost = [...new Set(gone.map((line) => line.v))];
      damages.push({ lost, after: Math.max(0, ...before.map((line) => line.v ?? 0)) });
      acked = acked.filter(({ v }) => !lost.includes(v));
      for (const line of gone) if (line.actor === 'external') read.delete(line.after?.key);
      // 说它是照哪一版写的那几行没了，就没人认得出它，和外面来的一样。
      const bytes = await readFile(file).catch(() => null);
      if (bytes && !outside.has(sha256(bytes)) && !left.some((line) => ['writing', 'written'].includes(line.type) && line.hash === sha256(bytes))) {
        outside.set(sha256(bytes), bytes);
        last = bytes;
      }
      say(`记录第 ${at + 1} 行坏了，丢了 ${lost.map((v) => `第 ${v} 版`).join('、') || '一行说明'}`);
      await start();
      if (chance(0.4)) {
        await put(env.first);
        say('外面换回头一张');
        await observe();
      }
    }],
    crash: [2, async () => { await crash(); await start(); }],
    spoil: [1, async () => {
      if (spoiled) return mend();
      const names = await kept();
      if (names.length === 0) return;
      spoiled = join(fileDir(env.state, id), 'matter', pick(names));
      await rename(spoiled, `${spoiled}.away`);
      if (chance(0.5)) return say('原料不见了');
      await writeFile(spoiled, '坏了');
      say('原料的内容坏了');
      if (chance(0.5)) {
        await crash();
        await start();
      }
    }],
    // 写盘写到一半、图算到一半的时候关：放开以后旧的那一个不许再动，再起一个新的。
    leave: [2, async () => {
      let open;
      const gate = new Promise((resolve) => { open = resolve; });
      const at = int(6);
      if (chance(0.7)) faults.at = { skip: at, run: () => gate };
      if (chance(0.5)) desk.go();
      env.buffer.flush(id).catch(() => {});
      await spin();
      leaving = true;
      let answered = false;
      const closing = env.buffer.close().catch(() => {}).then(() => { answered = true; });
      await spin();
      if (!answered) open();
      await closing;
      const before = await everything();
      faults.at = null;
      open();
      desk.go();
      do await spin(); while (desk.running > 0); // 旧的那一次真收完了才往下走：机器忙的时候，走一阵未必够
      leaving = false;
      assert.deepEqual(await everything(), before, '说关了以后又动了');
      waiting.clear();
      say(`关掉再开（${answered ? '等够了' : '收完了'}）`);
      if (!faults.dead) await start();
    }],
  };
  // 工作目录、版本记录、欠账的标记，现在的样子。
  const everything = async () => [await readFile(env.log, 'utf8').catch(() => null), await readFile(file, 'utf8').catch(() => null), String((await stat(file, { bigint: true }).catch(() => null))?.ino), await readdir(env.checkout), await readdir(join(env.state, OWED_DIR)).catch(() => [])];
  // 让别的先走一阵：该做完的都做完了，还停着的就是在等闸。
  const spin = async () => { for (let i = 0; i < 25; i += 1) await everything(); };
  const mend = async () => {
    await rename(`${spoiled}.away`, spoiled);
    spoiled = null;
    say('原料好了');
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
      if (calm()) await counted();
      const snapshot = await env.buffer.snapshot(id).catch(() => null);
      if (snapshot?.problem?.code === 'read_only' && !faults.at && !faults.tear && !faults.fail) {
        const now = await env.check();
        if (now.problem?.code === 'read_only') await refuses();
      }
    }

    // 停手、不再出错。
    Object.assign(faults, { at: null, tear: null, fail: null });
    await faults.tearing; // 正写到一半的那一下落了，才知道进程停没停
    desk.fail(0);
    desk.go();
    if (spoiled) await mend();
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
      if (written && sha256(bytes) === written.hash && versions.length > 0 && !moved && await intact(await mentioned())) {
        assert.ok(!owed && (paint(await env.at()).equals(bytes) || versions.at(-1).actor === 'external' || outside.has(sha256(bytes))), '没人打开时没补上');
      }
    }
    const settleDown = async () => {
      await attempt('打开', () => env.open());
      for (let i = 0; i < 3; i += 1) {
        await observe();
        await env.buffer.flush(id);
      }
    };
    await settleDown();
    if (wrong) throw wrong;
    // 停手时外面那份就是读不了的：一直留着它，直到外面换上一张好的。
    const stuck = await readFile(file);
    if (!readable(stuck)) {
      await env.write([layer('stuck', 'red')]).catch(() => {});
      await env.buffer.flush(id);
      assert.ok((await readFile(file)).equals(stuck), '读不了的那份没留住');
      await put(photo(`外面 ${seed} 好的`));
      say('换上一张好的');
      await settleDown();
    }
    // 记录坏了，读不出来：只能看。外面换上一张新的就又能改了，之后收的重开还在（下面照样核对）。
    if ((await env.buffer.snapshot(id)).problem?.code === 'read_only') {
      assert.ok(damages.length > 0, '记录没坏过，却读不出来');
      await refuses();
      await put(photo(`外面 ${seed} 新的`));
      say('只能看，换上一张新的');
      await settleDown();
      await edit();
      await settleDown();
    }
    await honest();
    if (wrong) throw wrong;
    assert.equal(faults.dead, false, '台子的毛病：进程停了没重开就在核对');
    const snapshot = await env.buffer.snapshot(id);
    assert.equal(snapshot.problem, null, '停手以后还有毛病');
    await counted();
    const history = await env.history();
    const want = plain(await env.at());
    assert.deepEqual(plain(await env.documents()), want, '内存和记录里最新那一版不一样');
    const bytes = await readFile(file);
    if (history.versions.at(-1).actor === 'external') assert.ok(bytes.equals(last), '外面换上来的，没人改过就被重写了');
    // 改了又改回那张平图、中间没写出去过的，还是外面那份原样的字节：图层一样，不用重写。
    else assert.ok(bytes.equals(paint(want)) || (outside.has(sha256(bytes)) && same(env.format.parse(bytes).documents, want)), '停手以后文件不是最新那一版画出来的');
    for (const { v, path, data } of acked) assert.deepEqual(plain(await env.at(v))[path] ?? null, data, `第 ${v} 版里 ${path} 不是收下的那样`);
    for (const hash of read) {
      if (await env.matter.read(id, hash) === null && owing(hash, sha256(bytes))) continue;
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
    assert.equal((await env.buffer.snapshot(id)).problem, null, '重开就读不出来了');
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
