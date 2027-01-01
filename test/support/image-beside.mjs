// 外面同时改的随机测试：同一张真图有两份登记（两个工作目录一个套着一个，各记各的批注和版本），两边一起改、一起写进文件，外面的软件还在换图。
// 两份登记对彼此都是「外面」（docs/module-api.md 第 22 节）。核对：
// 1. 成品改名换上去的那一刻，被换下的正好是写的那一边记着的底（「打算写」那一行的 from），而且那一边留着它：外面的、对方写的，原料里有原样的字节；自己写的，记录里认得出。
//    测试放图、删图也排「改名前那一眼」的队（turns.mjs 的 inLine），所以这条没有例外。
// 2. 换上去的那份，就是写的那一边说的那一版画出来的。读不了的一份，谁都不许盖掉。
// 3. 收下的改动，一个不少地在自己那一边说的那一版里。
// 4. 停手以后：两边都没毛病、都不欠，内存等于记录里最新那一版，画出来都是盘上那份。
// 5. 每一边读到过的每一份别人的图，在它自己的版本里找得回原样。
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { OWED_DIR } from '../../plugin/lib/derived.mjs';
import { fileDir, isTempOf, sha256 } from '../../plugin/lib/files.mjs';
import { inLine } from '../../plugin/lib/turns.mjs';
import { linesOf, unsaid } from './derived-rounds.mjs';
import { WRITES, journal, lightSync } from './faults.mjs';
import { realPicture } from './image-real.mjs';
import { workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';

const { readFile, readdir, rename, stat } = { ...fsp };
const plain = (value) => JSON.parse(JSON.stringify(value));

export async function round(seed, { steps = 26 } = {}) {
  const dice = random(seed), { int, pick, next } = dice, chance = (p) => next() < p;
  const kind = realPicture(seed), clones = seed % 4 < 2;
  const env = await kind.env({ first: kind.photo(`原图 ${seed}`), clones, path: `in/a.${kind.name}`, threads: (checkout) => ({ s2: workspaceOf(join(checkout, 'in')) }) });
  const { desk, file } = env;
  const sides = [env, await env.beside('s2', dirname(file), `a.${kind.name}`)].map((side, i) => Object.assign(side, { name: ['甲', '乙'][i], acked: [], read: new Set() }));
  const seenLog = journal(pick(sides).log, file), faults = seenLog.state, heavy = lightSync();
  const trail = [], met = new Map();
  const say = (what) => trail.push(what);
  const meet = (what) => met.set(what, (met.get(what) ?? 0) + 1);
  const outside = new Map([[sha256(env.first), env.first]]); // 盘上出现过的每一份：外面放的、我们写的
  const genuine = new Set(outside.keys()), broken = new Set(); // 真是外面画的；读不了的
  const products = [];
  let wrong = null, landings = 0, crashed = false, serial = 0;

  const shelf = async (side, hash) => {
    const bytes = await readFile(join(fileDir(env.state, side.id), 'matter', hash)).catch(() => null);
    return bytes !== null && sha256(bytes) === hash;
  };
  const wrote = async (side, hash) => !genuine.has(hash) && (await linesOf(side.log)).some((line) => line.type === 'writing' && line.hash === hash);
  const landed = []; // { side, was（被换下的） }

  // 哪一边写的，看临时文件是从谁的记录目录里抄来的。不照 inode 加字节去两边的记录里找：Linux 上空出来的 inode 马上又发出去，
  // 两边写的字节一样时，会找到另一边早先的那一行。
  const copied = fsp.copyFile, sources = new Map(); // 临时文件 → 照哪份成品来的（同一块盘上改名过来，跨盘才抄）
  fsp.copyFile = (from, to, ...rest) => {
    sources.set(to, from);
    return copied(from, to, ...rest);
  };
  const renamed = fsp.rename;
  fsp.rename = async (from, to) => {
    if (to !== file) {
      sources.set(to, from);
      return renamed(from, to);
    }
    const was = sha256(await readFile(file)), bytes = await readFile(from), hash = sha256(bytes), ino = String((await stat(from, { bigint: true })).ino);
    await renamed(from, to);
    landings += 1;
    try {
      const side = sides.find((one) => dirname(sources.get(from) ?? '') === join(fileDir(env.state, one.id), 'made'));
      assert.ok(side, '换上去的一份，不是哪一边画的成品');
      const plan = (await linesOf(side.log)).findLast((line) => line.type === 'writing');
      assert.ok(plan?.temp?.ino === ino && plan.hash === hash, `${side.name}换上去的一份，没先记「打算写」`);
      const other = sides.find((one) => one !== side);
      assert.ok(!broken.has(was), '读不了的一份被盖掉了');
      assert.equal(was, plan.from.hash, `${side.name}换下的那份，不是它记着的底`);
      assert.ok(plan.v >= plan.from.v, `盘上已经是第 ${plan.from.v} 版，又写回了第 ${plan.v} 版`);
      assert.ok(await shelf(side, was) || await wrote(side, was), `${side.name}换下的那份没留底`);
      meet(genuine.has(was) ? '换下的是外面的' : await wrote(side, was) ? '换下的是自己写的' : '换下的是对方写的');
      if (genuine.has(was) && await wrote(other, was)) meet('换下的是对方写回的原样');
      outside.set(hash, bytes);
      products.push(bytes);
      landed.push({ side, was });
      assert.ok(await kind.shows(await side.at(plan.v), bytes, (one) => outside.get(one)), `${side.name}说写的是第 ${plan.v} 版，那一版画出来却不是它`);
    } catch (error) {
      wrong ??= error;
    }
  };
  syncBuiltinESMExports();

  const put = (bytes) => inLine(file, () => {
    outside.set(sha256(bytes), bytes);
    return env.put(bytes);
  });
  const good = (what) => {
    const bytes = kind.photo(what);
    genuine.add(sha256(bytes));
    return bytes;
  };
  const oddOne = () => {
    const bytes = kind.odd(`读不了的 ${seed}-${serial += 1}`);
    broken.add(sha256(bytes));
    return bytes;
  };
  const someBytes = () => (chance(0.08) ? oddOne() : chance(0.4) && products.length > 0 ? pick(products) : good(`外面 ${seed}-${serial += 1}`));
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
  const now = async () => sha256(await readFile(file).catch(() => ''));
  const look = async (side) => {
    const hash = await now(), snapshot = await attempt(`${side.name} 核对`, () => side.check());
    if (snapshot?.problem === null && await now() === hash) side.read.add(hash);
  };
  const flush = (side) => attempt(`${side.name} 写回`, () => env.buffer.flush(side.id));
  const spin = async () => { for (let i = 0; i < 12; i += 1) await now(); };
  const start = async () => {
    env.start({ derived: { landMs: 3, retryMs: [600_000] } });
    if (chance(0.3)) await env.buffer.settleOwed();
    for (const side of chance(0.5) ? sides : [...sides].reverse()) await attempt(`${side.name} 打开`, () => side.open());
  };
  const crash = async () => {
    crashed = true;
    faults.dead = true;
    faults.at = null;
    desk.go();
    await env.buffer.close().catch(() => {});
    await faults.tearing;
    if (chance(0.3)) await put(someBytes());
    Object.assign(faults, { dead: false, fail: null, tear: null });
    say('重开');
    await start();
  };
  const edit = async (side, extra = {}) => {
    const kept = async () => (await readdir(join(fileDir(env.state, side.id), 'matter')).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort();
    const one = await kind.edit({ dice, chance, count: () => (serial += 1), env: side, kept, ...extra });
    const receipt = await attempt(`${side.name} 写 ${one.what}`, () => one.send({ writeId: `w${serial += 1}`, ...extra }));
    if (receipt && !receipt.recorded) for (const [path, data] of Object.entries(receipt.documents)) side.acked.push({ v: receipt.version, path, data: plain(data) });
    return receipt;
  };
  const actions = {
    person: [7, () => edit(pick(sides))],
    agent: [2, () => edit(pick(sides), { actor: 'agent', checkDisk: true })],
    together: [6, async () => {
      desk.hold(pick(['start', 'half', 'whole']));
      for (const side of sides) await edit(side);
      const both = sides.map((side) => env.buffer.flush(side.id).catch(() => {}));
      await spin();
      if (desk.held.length === 2) meet('两边都在出图，一起放');
      if (chance(0.4)) {
        await put(someBytes());
        say('外面也换图');
        meet('两边出图时外面换图');
        for (const side of sides) { // 有时出图途中就收下了：手上这张是照旧底画的，不许写
          if (!chance(0.6)) continue;
          const version = async () => (await env.buffer.snapshot(side.id).catch(() => null))?.version, before = await version(), drawing = desk.held.length > 0;
          await look(side);
          if (drawing && await version() > before) meet('出图途中换了底，也收下了');
        }
      }
      say('两边一起写');
      desk.go();
      await Promise.all(both);
    }],
    restore: [2, async () => {
      const side = pick(sides), { head } = await side.history();
      if (head > 0) await attempt(`${side.name} 恢复`, () => env.buffer.restore(side.id, { version: 1 + int(head), actor: pick(['person', 'agent']) }));
    }],
    flush: [3, async () => { if (desk.mode === null) await flush(pick(sides)); }],
    kick: [3, async () => { env.buffer.flush(pick(sides).id).catch(() => {}); await new Promise(setImmediate); say('起头'); }],
    hold: [1, () => { desk.hold(pick(['start', 'half'])); say('拖着'); }],
    go: [2, async () => { desk.go(chance(0.2) ? new Error('算不出来') : undefined); say('放掉'); await new Promise(setImmediate); }],
    look: [4, async () => { for (const side of chance(0.3) ? sides : [pick(sides)]) await look(side); }],
    replace: [2, async () => { await put(someBytes()); say('外面换图'); }],
    same: [1, async () => {
      const bytes = await readFile(file);
      await put(good('一闪'));
      await put(bytes);
      say('换走又换回');
    }],
    vanish: [1, async () => {
      await inLine(file, () => rename(file, `${file}.gone`));
      say('删掉');
      for (const side of sides) if (chance(0.6)) await look(side);
      if (chance(0.5)) await edit(pick(sides));
      for (const side of sides) if (desk.mode === null && chance(0.3)) await flush(side);
      await inLine(file, () => rename(`${file}.gone`, file));
      say('放回');
    }],
    interrupt: [4, async () => {
      const what = pick(['进程没了', '外面换图']), bytes = someBytes(), only = chance(0.6) ? pick(WRITES) : undefined;
      faults.at = {
        only,
        skip: int(only === 'utimes' ? 1 : only ? 2 : 8), // 对日子一次写回只有一回
        run: async (name, args) => {
          if (name === 'rename' && args[1] === file && what !== '进程没了') return; // 正排在队里：外面的要等它做完
          say(`${name} 之前${what}`);
          meet(`${name} 之前${what}`);
          if (what === '进程没了') faults.dead = true;
          else await put(bytes);
        },
      };
      if (only && chance(0.7)) { // 接着就改一笔、写一次：断的地方才常落在写回那几步上
        const side = pick(sides);
        await edit(side);
        if (desk.mode === null) await flush(side);
      }
    }],
    unloggable: [1, () => { faults.fail = faults.fail ? null : { type: pick([undefined, 'batch', 'writing', 'written']) }; say(`一边的记录${faults.fail ? `写不进 ${faults.fail.type ?? '全部'}` : '好了'}`); }],
    tear: [1, () => { faults.tear = { skip: int(3), cut: (bytes) => int(bytes.length + 1) }; say('一边的记录要写一半'); }],
    crash: [1, crash],
  };
  const bag = Object.entries(actions).flatMap(([name, [weight]]) => Array(weight).fill(name));

  try {
    await start();
    for (let i = 0; i < steps; i += 1) {
      const what = pick(bag);
      meet(what);
      await actions[what][1]();
      if (faults.dead) await crash();
      if (wrong) throw wrong;
      for (const side of sides) assert.ok(!(await env.buffer.snapshot(side.id).catch(() => null))?.problem?.message?.includes('更新的版本'), '全是这一版写的，却说是更新的版本改过的');
    }
    // 停手、不再出错。
    Object.assign(faults, { at: null, tear: null, fail: null });
    await faults.tearing;
    desk.go();
    if (faults.dead || chance(0.4)) await crash();
    const settle = async () => {
      for (const side of sides) await attempt(`${side.name} 打开`, () => side.open());
      for (let i = 0; i < 3; i += 1) for (const side of sides) await look(side), await env.buffer.flush(side.id);
    };
    await settle();
    if (broken.has(await now())) {
      const stuck = await readFile(file);
      for (const side of sides) await side.write(kind.plain('stuck')).catch(() => {}), await env.buffer.flush(side.id);
      assert.ok((await readFile(file)).equals(stuck), '读不了的那份没留住');
      await put(good(`外面 ${seed} 好的`));
      say('换上一张好的');
      await settle();
    }
    if (wrong) throw wrong;
    const bytes = await readFile(file), find = (hash) => outside.get(hash);
    for (const side of sides) {
      const { name } = side, documents = await side.documents(), history = await side.history();
      assert.equal(await side.problem(), null, `${name}停手以后还有毛病`);
      assert.deepEqual(plain(documents), plain(await side.at()), `${name}的内存和记录里最新那一版不一样`);
      assert.ok(await kind.shows(documents, bytes, find), `停手以后，${name}看到的不是盘上那份`);
      for (const { v, path, data } of side.acked) assert.deepEqual(plain(await side.at(v))[path] ?? null, data, `${name}第 ${v} 版里 ${path} 不是收下的那样`);
      const versions = await Promise.all(history.versions.map(async ({ v, actor }) => ({ actor, base: kind.keyOf((await side.at(v))[kind.base]) })));
      // 磁盘不能写时复制时，头一张先欠着，头一次改之前才留：没人改过它就被换掉的，留不住；还没人改的，它就在盘上。
      const unlucky = (hash) => !clones && versions[0].base === hash && (versions.length > 1 ? versions[1].actor === 'external' : sha256(bytes) === hash) && !versions.slice(1).some(({ base }) => base === hash);
      for (const hash of side.read) {
        if (await wrote(side, hash)) continue;
        if (unlucky(hash) && !(await shelf(side, hash))) {
          if (versions.length > 1) meet('头一张还欠着就被换掉');
          continue;
        }
        assert.ok(await shelf(side, hash), `${name}读到过的一份别人的图没留下`);
        assert.ok(versions.some(({ base }) => base === hash), `${name}读到过的一份别人的图，版本里找不到`);
      }
      assert.equal(unsaid(await linesOf(side.log))?.v, undefined, `${name}没写进文件就被换掉的，没说一声`);
      if ((await linesOf(side.log)).some(({ type }) => type === 'recovery_skipped')) meet('没写进去就被换掉，记了一笔');
    }
    for (const { side, was } of landed) assert.ok(await shelf(side, was) || await wrote(side, was), `${side.name}换下过的一份后来没了`);
    assert.deepEqual(await readdir(join(env.state, OWED_DIR)).catch(() => []), [], '追上了标记还在');
    const own = file.split('/').at(-1);
    assert.deepEqual((await readdir(dirname(file))).filter((one) => !(crashed && isTempOf(one, own))), [own], '工作目录里留了东西');
    return { landings, met, trail };
  } catch (error) {
    throw new Error(`种子 ${seed}：${error.message}\n${trail.map((one, i) => `${i} ${one}`).join('\n')}`, { cause: error });
  } finally {
    faults.dead = false;
    faults.at = null;
    desk.go();
    await env.buffer?.close().catch(() => {});
    heavy();
    fsp.rename = renamed;
    fsp.copyFile = copied;
    seenLog.restore();
    env.unregister();
  }
}
