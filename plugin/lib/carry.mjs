// 接着用上一份的记录：同一个项目里另一个检出留下的批注和版本，整本抄到这一份上（docs/module-api.md 第 17 节）。
// 在载入之前做（buffer.mjs 的 load），做完照平常的路走；拦住拿着旧内容的写在 turns.mjs。
//
// - 只抄，不搬、不合并。上一份一个字节不动；这里的文件也不动。
// - 能不能换只问一句：这一份的状态，那一本经过没有（passes）。认来历，不认路径，不比时刻。
// - 判完到抄完，上一份的账、方案、版本记录有一样变过，这次就不接（marksOf）。
// - 换之前这一份重读，再判一遍。
// - 读不出、读不懂的，一律当不能换。
import { randomBytes } from 'node:crypto';
import { renameSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { compact, forgetLinks } from './blobs.mjs';
import { confine, fileDir, readMeta, sha256 } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { CARRIED, WRITTEN, bookOf, compactStateAt, forgetHistory, groupVersions, readHistory, stateAt } from './history.mjs';
import { reachedAgent } from './items.mjs';
import { append } from './jsonl.mjs';
import { parseJson } from './json.mjs';
import { KEPT_FILE, copyKept, isGood, readKept } from './kept.mjs';
import { buildLedger, checkLedger } from './ledger.mjs';
import { LETTERS_DIR } from './letters.mjs';
import { allPlaces } from './places.mjs';
import { stable } from './stable.mjs';
import { swapIn, turnOf, writeIn } from './turns.mjs';

const LEDGER = 'comments.json';
const LOG = 'ops.jsonl';
const DELIVERIES = 'deliveries.jsonl';
const PROPOSALS = 'proposals.json';
/** 换下来的整本挪到这里：<编号>-<时间>/。 */
export const REPLACED_DIR = 'replaced';
/** 备齐新的一本用的文件夹，一次一个，里面是一个小小的状态目录，换上了就没了。 */
export const CARRYING_DIR = 'carrying';
const STALE_MS = 10 * 60_000; // 备到一半进程没了的，过这么久就清掉
const AT_ONCE = 32; // 同时读几份登记信息
// 只有这几样的目录没有东西可留。
const NOTHING = new Set(['meta.json', 'snapshots', 'blobs', 'runtime.json', 'seen.json']);

const BLOB = /^[0-9a-f]{64}(\.delta|\.parts)?$/;

const isOwn = (version) => version.actor !== 'external';
const absent = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));

/**
 * 批注账的指纹。会跟着内容挪的批注，位置不算（那是内容变了，不是有人动过），说着几处的有一处会挪就都不算；送给谁看过没有、跟到第几版、当初说的是哪儿（first）也不在里面。
 * 算法改了只会认不出「没动过」，不会接错。
 */
export function printOf(ledger, format) {
  const { threads, rounds, queue, writers, reached } = buildLedger(ledger);
  const still = threads.map(({ first: _first, ...thread }) => {
    if (thread.places) {
      const { places, placedAt: _placedAt, location, ...kept } = thread;
      return allPlaces(thread).some((one) => format.tracksAnchor?.(one) === true) ? kept : { ...kept, location, places };
    }
    if (format.tracksAnchor?.(thread.location) !== true) return thread;
    const { location: _location, ...kept } = thread;
    return kept;
  });
  return sha256(JSON.stringify(stable({ threads: still, rounds, queue, writers, reached })));
}

// 一本记录的状态：{ id, history, ledger（没有为 null）, book（没有编号为 null）, rev, print, last（最后一批自己的编号，没有为 null） }。
const stateFrom = (id, history, ledger, format) => ({
  id,
  history,
  format,
  ledger,
  book: bookOf(history),
  rev: ledger?.rev ?? 0,
  print: ledger ? printOf(ledger, format) : null,
  last: history.versions.findLast(isOwn)?.entries[0].b ?? null,
});

const readLedger = (dir) => readFile(join(dir, LEDGER), 'utf8').then((text) => checkLedger(parseJson(text)), absent);

/** 读一本；读不出、读不懂抛错。 */
export async function readBook(state, id, format) {
  const ledger = await readLedger(fileDir(state, id)); // 先读账再读版本：账上说的版本，记录里都有
  return stateFrom(id, await readHistory(state, id, format), ledger, format);
}

const mark = ({ book, rev, print }) => ({ book, rev, print });

/** 这一本现在的状态，和接来以后没动过的话、接来时那一本的状态，一路往上。 */
function standsAt(one) {
  const all = [mark(one)];
  for (const line of [...one.history.carried].reverse()) {
    const at = all.at(-1);
    if (line.book !== at.book || line.print !== at.print) break;
    all.push(mark(line.from));
  }
  return all;
}

/** `one` 的状态，`other` 经过没有：经过了，`one` 才能换成 `other`。 */
export function passes(one, other) {
  if (one.last !== null && !other.history.versions.some((version) => version.entries[0].b === one.last)) return false;
  if (one.ledger === null) return true;
  const been = [mark(other), ...other.history.carried.map((line) => mark(line.from))];
  for (const at of standsAt(one)) {
    // 从近往远找第一本两边都有的，只按它定。不能越过它再往上找：说了一句又删掉的，指纹回到接来时的样子，看着像没动过，
    // 可中间那一句也许已经被抄走了，换过去它会回来。
    const same = been.filter((then) => at.book !== null && then.book === at.book);
    if (same.length > 0) return same.some((then) => then.print === at.print || then.rev >= at.rev);
  }
  return false;
}

export const hasOwn = (one) => one.last !== null || one.ledger !== null;
/** 里面有人或助手留下的东西。 */
export const worth = (one) => one.last !== null || one.ledger?.threads.length > 0;

/** 一批一批做，回答照原来的先后。 */
export async function each(list, task) {
  const out = [];
  for (let at = 0; at < list.length; at += AT_ONCE) out.push(...await Promise.all(list.slice(at, at + AT_ONCE).map(task)));
  return out;
}

// 同一个项目、同一个相对路径、别的检出里登记过的。
async function siblings(state, meta) {
  if (meta.place === 'uploads' || !meta.project?.id) return []; // 上传目录里的不参加接着用
  const ids = await readdir(join(state, 'files')).catch(() => []);
  const metas = await each(ids.filter((id) => id !== meta.id), (id) => readMeta(state, id).catch(() => null));
  return metas.filter((one) => one && one.project?.id === meta.project.id && one.path === meta.path && one.checkout !== meta.checkout);
}

// 两份文档一不一样（大字段比哈希，不读出来）。
const small = (documents) => new Map([...documents].map(([path, data]) => [path, compact(data)]));

const textOf = (format, bytes) => {
  try {
    return format.decode ? format.decode(bytes) : bytes.toString('utf8');
  } catch {
    return null;
  }
};

// 上一份的检出目录在不在、文件和这里的一不一样：{ gone, same }。只有 ENOENT 算没了，别的都当还在、不一样。
async function standing(state, meta, book, here) {
  try {
    await stat(meta.checkout);
  } catch (error) {
    if (error.code !== 'ENOENT') return { gone: false, same: false };
    return { gone: true, same: isDeepStrictEqual(await compactStateAt(state, meta.id, book.history.head, book.history), here.documents) };
  }
  // 那边的文件或上级目录换成了指到外面的链接的，不读，按不一样算。
  const bytes = await confine(meta).then(() => readFile(join(meta.checkout, meta.path))).catch(() => null);
  return { gone: false, same: bytes !== null && textOf(book.format, bytes) === here.text };
}

/**
 * 这里的内容还是那一本起头时的样子吗：最后一次接来（没有就从头）之后、第一个人或助手的版本之前，文件的任何一个样子；
 * 只有批注、一直没有自己版本的，每一版都算。
 */
async function atStart(state, book, documents) {
  const since = book.history.carried.at(-1)?.v ?? 0;
  const later = book.history.versions.filter((version) => version.v > since);
  const first = later.findIndex(isOwn);
  const run = first < 0 ? later : later.slice(0, first);
  if (run.length === 0) return first >= 0 && isDeepStrictEqual(await compactStateAt(state, book.id, since, book.history), documents);
  const now = await compactStateAt(state, book.id, run[0].v, book.history);
  for (const [n, version] of run.entries()) {
    if (n > 0) for (const { path, after } of version.entries) if (book.format.isPersisted(path)) after === null ? now.delete(path) : now.set(path, after);
    if (isDeepStrictEqual(now, documents)) return true;
  }
  return false;
}

// 批注账、版本记录、方案现在各是什么样（没有的是 null）：写过一次就不一样。登记信息打开一次就重写，不能看它。
export const marksOf = (state, id) => Promise.all([LEDGER, LOG, PROPOSALS].map((name) => stat(join(fileDir(state, id), name)).then(({ ino, size, mtimeMs }) => ({ ino, size, mtimeMs }), absent)));
/** 最后一次写批注账或版本记录是什么时候。 */
const wroteAt = ([ledger, log]) => Math.max(ledger?.mtimeMs ?? 0, log?.mtimeMs ?? 0);

/** 接来以后没动过、抄自的那一本还在这几本里：用那一本。 */
const isCopy = (one, others) => {
  const line = one.history.carried.at(-1);
  if (!line || line.book !== one.book || line.print !== one.print || one.history.versions.some((version) => version.v > line.v && isOwn(version))) return false;
  return others.some((other) => other.id === line.from.file && other.book === line.from.book);
};

/**
 * 给 `meta` 这一份找能接的上一份。`text`：这里的文件现在的内容。
 * 没有回答 null；有就是 { from（文件编号）, marks（判的时候那几份文件的样子）, gone（检出目录没了）, auto（不用问人）, threads, versions（各有几条，给人看） }。
 */
export async function findPredecessor(state, meta, text) {
  const near = await siblings(state, meta);
  if (near.length === 0) return null;
  const format = formatOf(meta.path);
  const mine = await readBook(state, meta.id, format);
  const read = await Promise.all(near.map(async (one) => {
    try {
      const marks = await marksOf(state, one.id); // 在读之前
      return { ...await readBook(state, one.id, format), meta: one, marks };
    } catch {
      return null; // 读不出的接不了
    }
  }));
  // 有东西、能换、而且有这里没经过的。
  const able = read.filter((one) => one && one.book !== null && hasOwn(one) && (worth(one) || hasOwn(mine)) && passes(mine, one) && !passes(one, mine));
  if (able.length === 0) return null;
  const here = { text, documents: small(format.parse(text).documents) };
  const ranked = await Promise.all(able.map(async (one) => ({ one, copy: isCopy(one, able), ...await standing(state, one.meta, one, here), at: wroteAt(one.marks) })));
  ranked.sort((a, b) => a.copy - b.copy || b.same - a.same || b.at - a.at);
  // 状态被另一本经过了的让给它。从排在后面的去起：互相都经过的（一模一样的两本）留下排在前面的。
  for (let n = ranked.length - 1; n >= 0; n -= 1) if (ranked.some((other, k) => k !== n && passes(ranked[n].one, other.one))) ranked.splice(n, 1);
  const { one, gone, same } = ranked[0];
  // 文件还停在起头的样子、那边后来改过：多半没有合并过来，让人自己点。这一份自己有没写回的，先照常恢复。
  const auto = same || (gone && !(await atStart(state, one, here.documents)));
  return { from: one.id, marks: one.marks, gone, auto: auto && settled(mine), threads: one.ledger?.threads.length ?? 0, versions: groupVersions(one.history).length };
}

/**
 * 没有上一份可接时，网页记住的东西另找：人只拨了拨、没留批注也没有自己版本的，上面那一趟不认。
 * 只认目录没了的、记着的是好的、记录里最后的样子和这里一字不差的，几份都行时用最近记的那一份；这里自己记过的不找。
 * 不一样的不抄：没合并就归档的，把给另一版网页记的套到这一版上会错。
 */
export async function findKept(state, meta, text) {
  const format = formatOf(meta.path);
  if (!format.keeps || await timeOf(state, meta.id) !== null) return null;
  const near = await each(await siblings(state, meta), async (one) => ({ one, at: await timeOf(state, one.id) }));
  for (const { one } of near.filter(({ at }) => at !== null).sort((a, b) => b.at - a.at)) {
    const gone = await stat(one.checkout).then(() => false, (error) => error.code === 'ENOENT');
    if (!gone || !(await readKept(fileDir(state, one.id)).then(isGood, () => false))) continue;
    const history = await readHistory(state, one.id, format).catch(() => null);
    const last = history && history.head > 0 ? await stateAt(state, one.id, history.head, history).catch(() => null) : null;
    if (last && format.serialize(last) === text) return one.id;
  }
  return null;
}
const timeOf = (state, id) => stat(join(fileDir(state, id), KEPT_FILE)).then(({ mtimeMs }) => mtimeMs, () => null);

/** 把 `from` 记住的抄给 `id`。调用方在 `from` 的队里叫（同 carryFrom）。 */
export function carryKept(state, id, from) {
  const mine = fileDir(state, id);
  return writeIn(mine, turnOf(mine), () => copyKept({ from: fileDir(state, from), mine, into: mine }));
}

/** 版本记录里的都写回了文件：换了记录就不再补写，没写回的会停在版本列表里。 */
const settled = ({ history }) => history.written === null || history.head <= history.written.v;

/** 上一份还在：没走完的轮次、待交队列是那边的事，不带。送到过助手手里的几句记下来，之后不当没送过。 */
function withoutOpen({ rev, threads, rounds = {}, writers, reached = {}, followed }) {
  const open = new Set(Object.keys(rounds).filter((id) => rounds[id].some((round) => round.end === null)));
  const kept = { ...reached };
  const next = threads.map((thread) => {
    if (!open.has(thread.id)) return thread;
    const ids = thread.messages.filter((_, at) => reachedAgent(thread, rounds[thread.id], at, reached[thread.id])).map((one) => one.id);
    if (ids.length > 0) kept[thread.id] = ids;
    if (thread.agent?.status !== 'delivered') return thread;
    const { agent: _agent, ...quiet } = thread;
    return thread.messages.some((one) => one.author.kind === 'agent') ? { ...quiet, agent: { status: 'replied' } } : quiet;
  });
  const ended = Object.entries(rounds).map(([id, list]) => [id, list.filter((round) => round.end !== null)]).filter(([, list]) => list.length > 0);
  return buildLedger({ rev, threads: next, rounds: Object.fromEntries(ended), writers, reached: kept, followed });
}

/** 几行流水照各自的 `at` 排；读不出的排最前。 */
const byTime = (rows) => rows.map((row) => {
  try {
    return { row, at: Date.parse(JSON.parse(row).at) || 0 };
  } catch {
    return { row, at: 0 };
  }
}).sort((a, b) => a.at - b.at).map(({ row }) => row);

const pretty = (value) => JSON.stringify(value, null, 2) + '\n';

/** 上次备到一半进程就没了的。 */
async function sweep(state) {
  const root = join(state, CARRYING_DIR);
  for (const name of await readdir(root).catch(() => [])) {
    const info = await stat(join(root, name)).catch(() => null);
    if (info && Date.now() - info.mtimeMs > STALE_MS) await rm(join(root, name), { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 把 `from` 那一本抄来换上。`step(名字)`：每一步做之前叫一声（测试在这里断）；`flipped()`：换上的那一刻叫，里面不能有等待。
 * 调用方在上一份的队里叫（turns.mjs 的 inLine）：抄的时候它不会被清掉。
 * `placed`：这一份是照那一本刚放回来的（lost.mjs），那一本只打开看过、没有新东西也抄，来历才记得下。
 * 判完以后上一份又写过（`marks`）、或这一份现在的样子接不得了，什么都不动，回答 false；出错抛出，也什么都不动。换上了回答 true。
 */
export async function carryFrom(state, meta, { from, marks, gone, placed = false }, { step = () => {}, flipped = () => {} } = {}) {
  await sweep(state);
  const { id } = meta;
  const format = formatOf(meta.path);
  const source = fileDir(state, from);
  const target = fileDir(state, id);
  const root = join(state, CARRYING_DIR, `${id}-${randomBytes(6).toString('hex')}`);
  const ready = fileDir(root, id);
  const did = async (name, task) => {
    await step(name);
    return task();
  };
  try {
    await did('folder', () => mkdir(join(ready, 'blobs'), { recursive: true }));
    await did('folder', () => mkdir(join(ready, 'snapshots')));
    const ledger = await did('ledger', () => readLedger(source));
    const kept = ledger && (gone ? buildLedger(ledger) : withoutOpen(ledger));
    if (kept) await did('ledger', () => writeFile(join(ready, LEDGER), pretty(checkLedger(kept))));
    await did('proposals', () => copyFile(join(source, PROPOSALS), join(ready, PROPOSALS)).catch(absent));
    // 没走完的几轮带过来的，它们的信（附注、说不准收没收的那几封）一起带。
    const cards = gone ? await readdir(join(source, LETTERS_DIR)).catch(absent) ?? [] : [];
    if (cards.length > 0) await did('letters', () => mkdir(join(ready, LETTERS_DIR)));
    for (const name of cards) await did('letters', () => copyFile(join(source, LETTERS_DIR, name), join(ready, LETTERS_DIR, name)));
    await did('log', () => copyFile(join(source, LOG), join(ready, LOG)).catch(absent));
    for (const name of await readdir(join(source, 'blobs')).catch(absent) ?? []) {
      if (!BLOB.test(name)) continue;
      const pair = [join(source, 'blobs', name), join(ready, 'blobs', name)];
      await did('blob', () => link(...pair).catch(() => copyFile(...pair)));
    }
    await did('meta', () => writeFile(join(ready, 'meta.json'), pretty(meta)));
    // 抄的几份是不是同一刻的，只看这一句：判完到现在上一份没写过。文件的内容正好在这当口变了不管：和先接上、再改是一回事。
    if (!isDeepStrictEqual(await marksOf(state, from), marks)) return false;

    // 从这里起只看抄来的：上一份随时又会往前走。
    const taken = stateFrom(from, await readHistory(root, id, format), ledger, format);
    if (taken.book === null) return false;
    const v = taken.history.head;
    const at = new Date().toISOString();
    const line = { type: CARRIED, at, book: `k-${randomBytes(6).toString('hex')}`, v, print: kept ? printOf(kept, format) : null, from: { file: from, ...mark(taken) } };
    await did('line', () => append(join(ready, LOG), [{ type: WRITTEN, at, hash: '', v }, line]));

    return await swapIn(target, async (flip) => {
      const mine = await readBook(state, id, format);
      if (!settled(mine) || !passes(mine, taken) || (passes(taken, mine) && !(placed && !hasOwn(mine)))) return false;
      // 送达记录是流水，没有新旧两份：上一份没了的并进这一份自己的，照时间排（最后一行就是最近一次）。
      const logs = await Promise.all([target, ...(gone ? [source] : [])].map((dir) => readFile(join(dir, DELIVERIES), 'utf8').catch(absent)));
      const rows = new Set(logs.flatMap((one) => (one ?? '').split('\n').slice(0, -1)).filter((one) => one !== '' && one !== '#'));
      if (rows.size > 0) await did('deliveries', () => writeFile(join(ready, DELIVERIES), `${byTime([...rows]).join('\n')}\n`));
      await did('kept', () => copyKept({ from: source, mine: target, into: ready }));
      const empty = !hasOwn(mine) && (await readdir(target)).every((name) => NOTHING.has(name));
      const aside = empty ? join(root, 'nothing') : join(state, REPLACED_DIR, `${id}-${at.replaceAll(/[-:.]/g, '')}`);
      if (!empty) await did('aside', () => mkdir(join(state, REPLACED_DIR), { recursive: true }));
      await step('away');
      renameSync(target, aside);
      try {
        step('in');
        renameSync(ready, target);
      } catch (error) {
        renameSync(aside, target);
        throw error;
      }
      flip();
      forgetHistory(state, id);
      forgetLinks(state, id);
      flipped();
      return true;
    });
  } finally {
    forgetHistory(root, id);
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}
