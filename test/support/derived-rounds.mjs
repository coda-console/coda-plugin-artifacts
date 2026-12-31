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
// 9. 没写进文件就被外面换掉的那几版，记录里跟着说一声。
// 10. 成品换上去的那一刻：写的那一版不比盘上的旧；被换下的那份要么是我们自己写的，要么已经留了底。测试放图、删图也排「改名前那一眼」的队（turns.mjs），所以这条没有例外。
// 11. 开着的一页照事件流说的「已保存」，和快照的 saved 是同一件事：没都写进文件，页面不许说，只能看的时候也一样，每一步都看；写回做完了，页面不许还在等，刚写回过的那一步和停手以后看。
// 12. 种子从 1065001 起，外面的图里掺进只能看的：说不说只能看，和文档用着的那张原图对得上；站在只能看的原图上的，文档一定没动过，照它画不出成品，停稳以后磁盘就是那份字节（没有以前版本收下的老记录）。
// 一半种子当磁盘能写时复制，一半当不能（原图先欠着，第一次改之前才留），和跑在什么磁盘上无关。
// 记录坏了一行的：丢了哪几版自己记着账。那几版不再要求找得到；缺口之后、外面又整份换上之前的那几版读不出来是应当的，换上以后收的一样都不许再读不出来。
// 「画出来是什么」由笨办法另算；认字节照 ops.jsonl 的原文逐行看，不用产品的索引。
// 图是哪种由 `picture` 给：不给是假的成品格式（下面的 fakePicture），真的图片适配器在 image-rounds.mjs。
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { OWED_DIR } from '../../plugin/lib/derived.mjs';
import { fileDir, isTempOf, sha256 } from '../../plugin/lib/files.mjs';
import { inLine } from '../../plugin/lib/turns.mjs';
import { saveState } from '../../plugin/view/host/save-state.mjs';
import { layer, pictures } from './derived-env.mjs';
import { paint, photo } from './derived-format.mjs';
import { WRITES, journal, lightSync } from './faults.mjs';
import { random } from './random.mjs';

const { readFile, rename, readdir, stat, writeFile } = { ...fsp };
const plain = (value) => JSON.parse(JSON.stringify(value));

/**
 * 一种图，给随机测试用的那几样：
 * - `env(选项)`：台子（derived-env.mjs 的 pictures）。
 * - `photo(说法)`：外面的一张图，说法不同字节就不同；`odd(说法)`：读不了的一份；`rotten(说法)`（可以没有）：打得开、画的时候才知道坏了的一份。
 * - `base`、`keyOf(文档)`：写着底图编号的是哪份文档、编号是什么；`keysOf(文档)`：一份文档用到哪几块原料。
 * - `shows(文档们, 字节, 找底图)`：笨办法，这份字节是不是这些文档画出来的；`flat(格式, 字节, 文档们)`（可以没有）：是不是原样的一张平图。
 * - `plain(编号)`：谁都交得上去的一笔；`edit(…)`：随便改一笔，回答 { what, key 新用到的原料, path 它在哪份文档, send(选项) 交上去 }。
 */
export const VIEW = { message: '这一张只能看', saveAs: false };
const onlyView = (bytes) => bytes.toString().startsWith('PIC\n只看');
export const fakePicture = (seed = 0) => {
  // 掺只能看的另掷一副骰子，前面的种子一颗不变。
  const die = seed >= 1_065_001 ? random(seed * 31 + 7) : null;
  return {
  env: die ? (options) => pictures({ ...options, flags: (bytes) => (onlyView(bytes) ? { viewOnly: VIEW } : {}), untouched: true }) : pictures,
  photo: die ? (what) => photo(die.next() < 0.4 ? `只看 ${what}` : what) : photo,
  /** 这张图是不是只能看的；没掺的回合为 null。 */
  locked: die ? onlyView : null,
  odd: (what) => Buffer.from(`PIC16\n${what}\nEND`),
  base: 'layers/base',
  keyOf: (data) => data?.key,
  keysOf: (data) => (data?.key === undefined ? [] : [data.key]),
  shows: async (documents, bytes) => paint(documents).equals(bytes),
  flat: (format, bytes, want) => isDeepStrictEqual(plain(Object.fromEntries(format.parse(bytes).documents)), want),
  plain: (id) => [layer(id, 'black')],
  async edit({ dice: { pick }, chance, count, env, kept }) {
    const name = pick(['a', 'b', 'c']);
    const more = { ...(chance(0.3) ? { hidden: true } : {}), ...(chance(0.3) ? { group: pick(['g', 'h']) } : {}) };
    if (chance(0.3)) more.key = await env.matter.put(env.id, Buffer.from(`一笔 ${count()}`)).catch(() => undefined);
    else if (chance(0.15)) more.key = pick(await kept()); // 以前交过的，可能坏了
    if (more.key === undefined) delete more.key;
    const writes = [layer(name, pick(['red', 'green', 'blue']), pick(['a', 'an', 'n', 'nn', 'z']), more)];
    // 掺了只能看的不删底图那份：真的图片里画布和原图删不掉，删了就问不出用的是哪张。
    if (chance(0.2)) writes.push({ op: 'delete', path: `layers/${pick(['a', 'b', 'c', 'base'].filter((one) => one !== name && !(die && one === 'base')))}` });
    return { what: name, key: more.key, path: `layers/${name}`, send: (options) => env.write(writes, options) };
  },
  };
};

/** 记录原文里算数的行：一次追加的几行缺了一行，整次不算。 */
export async function linesOf(log) {
  const all = (await readFile(log, 'utf8').catch(() => '')).split('\n').slice(0, -1).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  return all.filter((line) => line.a === undefined || all.filter(({ a }) => a === line.a).length >= line.an);
}

/** 记录里外面换上来的一版，前面那一版要是从没写进过文件，后面得跟着说一声（人看到「你刚才的改动在第几版」靠它）。回头一处没说的，都说了是 undefined。 */
export function unsaid(all) {
  const isVersion = (line) => line.type === undefined && line.v !== undefined;
  return all.find((line, i) => {
    if (!isVersion(line) || line.actor !== 'external' || line.i !== 0) return false;
    const before = all.slice(0, i), was = before.findLast(isVersion);
    if (!was || was.actor === 'external' || before.some((one) => ['writing', 'written'].includes(one.type) && one.v >= was.v)) return false;
    return !all.slice(i).some((one) => one.type === 'recovery_skipped' && one.head === was.v);
  });
}

/** `tearMs`：记录写一半就停的那一刀，从开始到真停下隔多久。 */
export async function round(seed, { steps = 24, tearMs = 0, picture = fakePicture } = {}) {
  const dice = random(seed);
  const { int, pick, next } = dice;
  const chance = (p) => next() < p;
  const rough = seed % 2 === 0; // 双数的种子才有读不了的图、坏掉的记录：每一轮都有的话，别的先后就撞得少了
  const kind = picture(seed);
  const env = await kind.env({ first: kind.photo(`原图 ${seed}`), clones: seed % 4 < 2 });
  const { desk, file, id } = env;
  const seenLog = journal(env.log, file);
  const faults = seenLog.state;
  faults.tearMs = tearMs;
  const heavy = lightSync();
  // 第 2 条在每次改名换上工作目录那份的那一刻就看：晚一步，后面一次写回可能已经把它盖掉了。
  const renamed = fsp.rename;
  let landings = 0;
  let wrong = null;
  fsp.rename = async (from, to) => {
    if (to === file) {
      const hash = sha256(await readFile(file).catch(() => ''));
      if (odd.has(hash)) wrong ??= new Error('看见过的一份读不了的，被成品盖掉了');
      const plan = (await lines()).findLast((line) => line.type === 'writing');
      if (plan && plan.v < plan.from.v) wrong ??= new Error(`盘上已经是第 ${plan.from.v} 版，又写回了第 ${plan.v} 版`);
      if (outside.has(hash) && !(await saved(hash))) wrong ??= new Error('一张外面的图没留底，就被成品盖掉了');
    }
    await renamed(from, to);
    if (to !== file) return;
    landings += 1;
    await honest().catch((error) => { wrong ??= error; });
  };
  syncBuiltinESMExports();

  // 留了底：原料在、字节对得上；或者是我们写过的，记录里认得出。测试自己挪开、弄坏的那块不算没留。
  const saved = async (hash) => {
    const bytes = await readFile(join(fileDir(env.state, id), 'matter', hash)).catch(() => null);
    return (bytes !== null && sha256(bytes) === hash) || spoiled?.endsWith(hash) || (await lines()).some((line) => ['writing', 'written'].includes(line.type) && line.hash === hash && line.v > 0 && !genuine.has(hash));
  };
  const trail = [];
  const met = new Map(); // 每种情形碰到几次
  const meet = (what) => met.set(what, (met.get(what) ?? 0) + 1);
  const clock = performance.now();
  const say = (what) => trail.push(process.env.DERIVED_TIMES ? `${Math.round(performance.now() - clock)}ms ${what}` : what);
  let crashed = false;
  const outside = new Map([[sha256(env.first), env.first]]); // 外面写过的字节
  const genuine = new Set(outside.keys()); // 其中真是外面画的，不是把我们写过的又放回来
  const broken = new Set(); // 读不了的
  const rotten = new Set(); // 打得开、画不了的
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

  const lines = () => linesOf(env.log);
  const isVersion = (line) => line.type === undefined && line.v !== undefined;
  // 每一版的头一行带不出底图的，按没换过底图算。
  const remember = (all) => {
    for (const { v, actor, path, after, type } of all) {
      if (type !== undefined || v === undefined) continue;
      const key = path === kind.base ? kind.keyOf(after) : undefined;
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
  const put = async (bytes, own = true) => {
    if (own) outside.set(sha256(bytes), bytes);
    await inLine(file, () => {
      last = bytes;
      return env.put(bytes);
    });
  };
  const note = (set, bytes) => (set.add(sha256(bytes)), bytes);
  const good = (what) => note(genuine, kind.photo(what));
  const oddOne = () => note(broken, kind.odd(`读不了的 ${seed}-${serial += 1}`));
  const fresh = () => {
    const what = `外面 ${seed}-${serial += 1}`;
    return kind.rotten && rough && chance(0.35) ? note(genuine, note(rotten, kind.rotten(what))) : good(what);
  };
  const someBytes = () => (rough && chance(0.1) ? oddOne() : chance(0.5) && products.length > 0 ? pick(products) : fresh());
  const readable = (bytes) => !broken.has(sha256(bytes));
  const shows = (documents, bytes) => kind.shows(documents, bytes, (hash) => outside.get(hash));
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
  // 第 7 条：这几份文档用到的原料，照磁盘上的原文笨算。`had`：原来就写着的，这一笔没碰，不查。
  const sound = async (documents, what, had = []) => {
    const shown = sha256(await readFile(file).catch(() => Buffer.alloc(0)));
    for (const key of documents.flatMap(kind.keysOf)) {
      if (key === shown || had.includes(key)) continue;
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
    const at = await env.at(v);
    assert.ok(await shows(at, bytes), `磁盘上这份字节认成了第 ${v} 版，那一版画出来却不是它`);
    const base = kind.keyOf(at[kind.base]);
    assert.ok(!(outside.has(base) && kind.locked?.(outside.get(base))), `照只能看的原图画出了成品（第 ${v} 版）`);
  };
  // 第 12 条。现在的文档用着哪张原图、那张是不是只能看的；原图那一层删掉了的说不出。
  const standing = async () => {
    const snapshot = kind.locked && await env.buffer.snapshot(id).catch(() => null);
    if (!snapshot) return null;
    const documents = Object.fromEntries(snapshot.documents.map(({ path, data }) => [path, data]));
    const key = kind.keyOf(documents[kind.base]);
    return outside.has(key) ? { key, locked: kind.locked(outside.get(key)), documents, problem: snapshot.problem } : null;
  };
  const viewed = async () => {
    if (!kind.locked) return;
    // 后台核对磁盘时换图是先换文档、收尾才说状态：等队里手上的做完再看。
    await env.buffer.operation(id, '-').catch(() => {});
    const now = await standing();
    if (now === null) return;
    const says = now.problem?.message === VIEW.message;
    if (now.problem !== null && !says && now.problem.code !== 'write_failed') return; // 记录写不进、读不了、磁盘出事：先说别的
    assert.equal(says, now.locked, now.locked ? '站在只能看的原图上，却没说只能看' : '原图能改，却说只能看');
    if (now.locked) assert.deepEqual(plain(now.documents), plain(Object.fromEntries(env.format.parse(outside.get(now.key)).documents)), '站在只能看的原图上，文档却动过');
    if (now.locked) meet('说着只能看');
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
  // 第 11 条。模块每起一次，这一页就重新连一次；没打开成的没有页面可看。
  let tab = null;
  const connected = async () => {
    const { buffer } = env;
    const sent = [];
    await buffer.connect(id, {}, { send: (event) => sent.push(event), end() {} });
    const first = await buffer.snapshot(id);
    const state = saveState();
    state.take({ type: 'snapshot', ...first });
    return { buffer, heard() {
      for (const event of sent.splice(0)) if (event.seq > first.seq) state.take(event);
      return state.text();
    } };
  };
  const told = async (landed) => {
    if (tab?.buffer !== env.buffer) tab = await connected().catch(() => null);
    if (tab === null) return;
    const before = tab.heard();
    const { saved, problem } = await env.buffer.snapshot(id);
    const after = tab.heard();
    if (problem !== null && problem.code !== 'read_only') return;
    if (problem !== null && !saved) meet('只能看，还有没写进文件的');
    assert.ok(saved || before !== '已保存', '还没都写进文件，页面却说已保存');
    assert.ok(!landed || !saved || after === '已保存', `都写进文件了，页面还说「${after}」`);
  };
  // 第 5 条。
  const refuses = async () => {
    // 只能看的原图：欠着的就是把它原样放回去，先写完；恢复到能改的那一版是收的，不在这里试。
    const view = (await env.buffer.snapshot(id)).problem?.message === VIEW.message;
    if (view) {
      desk.go();
      // 催两次：换到这张图之前起的那一次画可能还没收尾、又画失败了，那样原图要到下一次写回才放回去。
      await env.buffer.flush(id);
      await env.buffer.flush(id);
      meet('只能看时写不进');
    }
    const before = [await readFile(env.log), await readFile(file)];
    for (const write of [
      () => env.write(kind.plain('z')),
      () => env.write(kind.plain('z'), { actor: 'agent', checkDisk: true }),
      () => env.write(kind.plain('z'), { guard: true, checkDisk: true, operation: { id: `op${serial += 1}`, request: 'r' } }),
      ...(kind.act ? [() => kind.act(env, { do: 'hide', layer: 'photo', hidden: true })] : []),
      ...(view ? [] : [() => env.buffer.restore(id, { version: 1, actor: 'person' })]),
    ]) await assert.rejects(write(), { code: 'read_only' });
    desk.go(); // 只看不改之前就在算、还拖着的那一次也放掉：算完了一样不许写
    await env.buffer.flush(id);
    assert.deepEqual([await readFile(env.log), await readFile(file)], before, '只看不改时写进去了');
  };

  const kept = async () => (await readdir(join(fileDir(env.state, id), 'matter')).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort();
  const edit = async (extra = {}) => {
    const one = await kind.edit({ dice, chance, count: () => (serial += 1), env, kept, ...extra });
    const writeId = chance(0.5) ? `w${serial += 1}` : null;
    const had = calm() ? kind.keysOf((await env.documents().catch(() => ({})))[one.path]) : [];
    const receipt = await attempt(`写 ${one.what}`, () => one.send({ writeId, ...extra }));
    if (receipt && calm() && one.key !== undefined && !had.includes(one.key)) await sound(Object.entries(receipt.documents).filter(([path]) => path === one.path).map(([, data]) => data), '收下了', had);
    if (receipt && !receipt.recorded) for (const [path, data] of Object.entries(receipt.documents)) acked.push({ v: receipt.version, path, data: plain(data) });
  };
  const actions = {
    person: [6, () => edit()],
    agent: [2, () => edit({ actor: 'agent', checkDisk: true })],
    restore: [kind.locked ? 5 : 2, async () => {
      const { head } = await env.history();
      if (head === 0) return;
      const from = await standing();
      let version = 1 + int(head);
      // 掺了只能看的，多挑用着另一张原图的那几版。
      if (from && chance(0.7)) {
        const across = (await lines()).filter((line) => isVersion(line) && line.path === kind.base && line.after && kind.keyOf(line.after) !== from.key).map((line) => line.v);
        if (across.length > 0) version = pick(across);
      }
      const answer = await attempt('恢复', () => env.buffer.restore(id, { version, actor: pick(['person', 'agent']) }));
      const to = answer?.version != null && from ? await standing() : null;
      if (to && from.key !== to.key) meet(`跨原图恢复：${from.locked ? '只能看' : '能改'} → ${to.locked ? '只能看' : '能改'}`);
      if (from?.locked && answer === null && faults.fail) meet('只能看时恢复，记录写不进');
    }],
    replace: [2, async () => {
      const bytes = someBytes();
      if (kind.locked?.(bytes)) meet('外面换上只能看的');
      await put(bytes);
      say('外面换图');
    }],
    same: [1, async () => {
      const bytes = await readFile(file);
      await put(kind.photo('一闪')); // 半路上监听可能正好读到它：那就真是两次外面的改动
      await put(bytes, false);
      say('换走又换回');
    }],
    vanish: [1, async () => {
      await inLine(file, () => rename(file, `${file}.gone`));
      say('删掉');
      await observe();
      if (chance(0.5)) await edit();
      await inLine(file, async () => {
        last = await readFile(`${file}.gone`);
        await rename(`${file}.gone`, file);
      });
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
    // 图正在算、或者已经算好还没收，外面换了图、我们也收下了：手上这张是照旧底画的，不许写。
    midway: [kind.interrupt ? 3 : 0, async () => {
      desk.hold(pick(['start', 'half', 'whole']));
      await edit();
      const writing = env.buffer.flush(id).catch(() => {});
      await spin();
      const version = async () => (await env.buffer.snapshot(id).catch(() => null))?.version;
      const drawing = desk.held.length > 0, before = await version();
      await put(someBytes());
      say('出图途中外面换图');
      await observe();
      if (drawing && await version() > before) meet('出图途中换了底，也收下了');
      desk.go();
      await writing;
    }],
    broken: [1, () => { desk.fail(1 + int(2)); say('出图要失败'); }],
    unloggable: [1, () => { faults.fail = faults.fail ? null : { type: pick([undefined, 'batch', 'writing', 'written']) }; say(`记录 ${faults.fail ? `写不进 ${faults.fail.type ?? '全部'}` : '好了'}`); }],
    interrupt: [kind.interrupt ?? 2, async () => {
      const what = pick(['进程没了', '外面换图']);
      const bytes = someBytes();
      const only = kind.interrupt && chance(0.6) ? pick(WRITES) : undefined; // 哪一种都要碰得到
      faults.at = {
        only,
        skip: int(only === 'copyFile' ? 1 : only ? 2 : 8), // 复制一次写回只有一回
        run: async (name, args) => {
          // 最后看的那一眼和改名之间只有这一处夹不得：那一份谁都没读到过，保证不了。
          if (name === 'rename' && args[1] === file && what !== '进程没了') return;
          say(`${name} 之前${what}`);
          meet(`${name} 之前${what}`);
          if (what === '进程没了') faults.dead = true;
          else await put(bytes);
        },
      };
      // 接着就改一笔、写一次：断的地方才常落在写回那几步上。
      if (only && chance(0.7)) {
        await edit();
        if (desk.mode === null) await attempt('写回', () => env.buffer.flush(id));
      }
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
      // 内容没变的那几笔不另记一版，算在别的版本头上：那一版坏了也跟着没了，没自己一行的都不再核对。
      acked = acked.filter(({ v, path }) => left.some((line) => isVersion(line) && line.v === v && line.path === path));
      for (const line of gone) if (line.actor === 'external') for (const key of kind.keysOf(line.after)) read.delete(key);
      if (kept.size === 0) authors.clear(); // 一版都不剩，再打开是从头记起：新的第 1 版欠不欠着，不看从前的第 2 版是谁写的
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
  const everything = async () => [await readFile(env.log, 'utf8').catch(() => null), await readFile(file).then(sha256, () => null), String((await stat(file, { bigint: true }).catch(() => null))?.ino), await readdir(env.checkout), await readdir(join(env.state, OWED_DIR)).catch(() => [])];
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
      const what = pick(bag);
      meet(what);
      if (rotten.has(sha256(await readFile(file).catch(() => '')))) meet('盘上是打得开、画不了的');
      await actions[what][1]();
      if (faults.dead) {
        await crash();
        await start();
      }
      await honest();
      if (wrong) throw wrong;
      await viewed();
      if (calm()) await counted();
      if (calm()) await told(what === 'flush' && desk.mode === null);
      const snapshot = await env.buffer.snapshot(id).catch(() => null);
      assert.ok(!snapshot?.problem?.message?.includes('更新的版本'), '全是这一版写的，却说是更新的版本改过的');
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
    if (kind.rotten && rough && chance(0.25)) {
      await put(note(genuine, note(rotten, kind.rotten(`外面 ${seed} 坏的`))));
      say('外面换上打得开、画不了的');
    }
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
      const base = kind.keyOf((await env.at().catch(() => ({})))[kind.base]); // 底图画不了的，本来就补不上
      if (!rotten.has(base) && written && sha256(bytes) === written.hash && versions.length > 0 && !moved && await intact(await mentioned())) {
        assert.ok(!owed && (await shows(await env.at(), bytes) || versions.at(-1).actor === 'external' || outside.has(sha256(bytes))), '没人打开时没补上');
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
      await env.write(kind.plain('stuck')).catch(() => {});
      await env.buffer.flush(id);
      assert.ok((await readFile(file)).equals(stuck), '读不了的那份没留住');
      await put(good(`外面 ${seed} 好的`));
      say('换上一张好的');
      await settleDown();
    }
    // 记录坏了，读不出来：只能看。外面换上一张新的就又能改了，之后收的重开还在（下面照样核对）。
    const stopped = (await env.buffer.snapshot(id)).problem;
    if (stopped?.code === 'read_only' && stopped.message !== VIEW.message) {
      assert.ok(damages.length > 0, '记录没坏过，却读不出来');
      await refuses();
      await put(good(`外面 ${seed} 新的`));
      say('只能看，换上一张新的');
      await settleDown();
      await edit();
      await settleDown();
    }
    // 底图打得开、画不了的：改了也写不进去，文件一个字节不动，说得出没写进去。
    if (rotten.has(kind.keyOf((await env.documents())[kind.base]))) {
      meet('底图画不了');
      const held = await readFile(file);
      await env.write(kind.plain('stuck'));
      await env.buffer.flush(id);
      assert.ok((await readFile(file)).equals(held), '画不了的那张，文件却动了');
      assert.equal(await env.problem(), 'write_failed', '没写进去，却没说');
      await put(good(`外面 ${seed} 画得了的`));
      say('换上一张画得了的');
      await settleDown();
    }
    await honest();
    if (wrong) throw wrong;
    assert.equal(faults.dead, false, '台子的毛病：进程停了没重开就在核对');
    const snapshot = await env.buffer.snapshot(id);
    const last12 = await standing();
    const view = last12?.locked === true;
    assert.deepEqual(snapshot.problem, view ? { code: 'read_only', ...VIEW } : null, '停手以后还有毛病');
    await viewed();
    if (view) {
      assert.ok((await readFile(file)).equals(outside.get(last12.key)), '停稳了，磁盘上却不是那张只能看的原图');
      meet('停手时只能看');
    }
    await counted();
    assert.equal(snapshot.saved, true, '停手以后还没都写进文件');
    await told(true);
    const history = await env.history();
    const want = plain(await env.at());
    assert.deepEqual(plain(await env.documents()), want, '内存和记录里最新那一版不一样');
    const bytes = await readFile(file);
    if (history.versions.at(-1).actor === 'external') assert.ok(bytes.equals(last), '外面换上来的，没人改过就被重写了');
    // 改了又改回那张平图、中间没写出去过的，还是外面那份原样的字节：图层一样，不用重写。
    else assert.ok(await shows(want, bytes) || (outside.has(sha256(bytes)) && kind.flat?.(env.format, bytes, want)), '停手以后文件不是最新那一版画出来的');
    for (const { v, path, data } of acked) assert.deepEqual(plain(await env.at(v))[path] ?? null, data, `第 ${v} 版里 ${path} 不是收下的那样`);
    for (const hash of read) {
      if (await env.matter.read(id, hash) === null && owing(hash, sha256(bytes))) continue;
      if (genuine.has(hash)) {
        const kept = await env.matter.read(id, hash);
        assert.ok(kept?.equals(outside.get(hash)), '读到过的一张外面的图没留下');
        let found = false;
        for (const { v } of history.versions) found ||= kind.keyOf((await env.at(v))[kind.base]) === hash;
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
    assert.deepEqual((await env.buffer.snapshot(id)).problem, snapshot.problem, '重开就读不出来了');
    assert.deepEqual([await readFile(env.log), await readFile(file)], still, '重开一次又动了');
    assert.deepEqual(plain(await env.documents()), want);
    // 情形照记录的原文数。
    const all = await lines();
    if (damages.length === 0) assert.equal(unsaid(all)?.v, undefined, '没写进文件就被外面换掉的，没说一声');
    const bases = new Map();
    let base;
    for (const line of all) {
      if (isVersion(line) && line.path === kind.base) base = kind.keyOf(line.after);
      if (isVersion(line)) bases.set(line.v, base);
      if (isVersion(line) && line.actor !== 'external' && line.path === kind.base && line.restoredFrom && kind.keyOf(line.before) !== base) meet('恢复到换图以前');
      if (isVersion(line) && line.actor === 'external' && line.restoredFrom) meet('外面换回我们写过的');
      if (isVersion(line) && line.undoes) meet('撤销重做');
      if (line.type === 'recovery_skipped') meet('换图时手上有没写进去的');
      if (line.type === 'writing' && outside.has(line.hash)) meet('写回的就是外面原样的字节');
      if (line.type === 'writing' && outside.has(line.hash) && kind.locked?.(outside.get(line.hash))) meet('把只能看的原图放回去');
      if (line.type === 'writing' && bases.get(line.v) !== sha256(env.first)) meet('照后来换上的底图写回');
    }
    return { versions: history.versions.length, landings, trail, met };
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
    heavy();
    fsp.rename = renamed;
    syncBuiltinESMExports();
    seenLog.restore();
    env.unregister();
  }
}
