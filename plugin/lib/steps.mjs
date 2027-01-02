// 撤销和重做：人按「撤销」只退自己的，别人后来改的一样都不动。规矩见 docs/module-api.md 第 24 节。
// 不认识文件的格式：一份文档切成哪几项、一项怎么放回去、一批说成哪句话，都问格式适配器（formats/index.mjs 的 itemsOf、putItem、heldBy、sayOf）。
// - 照版本记录算：缓冲层打开时把记录过一遍建成一本账，以后每记上一批跟着记一笔（follow），两处走同一段。重启以后账是一样的。
// - 每一项记着「现在这个样子是哪一批写的」。退一步只退还归那一步的；退成了，归属也回到那一步之前的那一批，所以还能接着往前退。
//   看是谁写的，不看值一不一样：别人改走又改回来的，是别人的。
// - 退掉的那一批自己也是一步，重做就是把它再倒过来。所以重做只重放真退掉的那几项，中间别人动过的一样不盖。
// - 整份文档的有无（和换了种类）是一项：放回来连里面每一项的归属一起放回来。有「空的那份」的（适配器的 blankOf）没有这一项：没有它就当空的，永远按里面的项算。
// - 外面换过图的，什么都从头记起：栈清空，之前的归属也不要了。记录断了一截的也一样。
//   格式答得出「换了以后哪一项是哪一项」的（适配器的 carry），步留着：跟得上的换算过去，归属跟着走；说不准是哪一份的记着，撤到那一步整步不退、说出来。
// - 留着的也有个头（within）：账只记到倒数第四次外面动文件那一批，一步最多跨过三次。那一批和它以前的步、归属、谁动过一起忘，和从来没记过一样；
//   照记录重建时那些批只走「整份是什么样」，所以认件最多三遍。
import { isDeepStrictEqual } from 'node:util';
import { compact } from './blobs.mjs';
import { BufferError } from './errors.mjs';

/** 一项都没退成时单记一行的 type：{ type, at, actor, session, stack, of（要退的那一批，没有可退的为 null）, redo, writeId, version }。 */
export const PASSED = 'undo_passed';

const NAME = /^[A-Za-z0-9-]{1,64}$/;
/** 一条栈、一页的名字。 */
export function checkName(value, what) {
  if (typeof value !== 'string' || !NAME.test(value)) throw new BufferError('invalid', `${what} 应为 1～64 个字母、数字或横线`);
  return value;
}

const isName = (value) => typeof value === 'string' && value !== '';
/** 一批的第一行上记的几样：{ stack, undoes?, redo? }；没有、写坏了的什么都不带。 */
export const markOf = ({ stack, undoes, redo }) => (isName(stack) ? { stack, ...(isName(undoes) ? { undoes, ...(redo === true ? { redo } : {}) } : {}) } : {});

/** 给了 carry 的格式，一步最多跨过几次外面动文件。 */
const CROSSES = 3;
/**
 * 账记到哪为止的那条线。`starts`：账能从哪几处起记（从头，和之后每一次外面动文件的那一批），按先后。
 * 还算数的是最后这几处，头一个就是现在的起点：它和它以前的事都忘了。
 */
const within = (starts) => starts.slice(-(CROSSES + 1));

const same = (a, b) => a === b || isDeepStrictEqual(a, b);
const NOBODY = Object.freeze({ b: null, v: 0, actor: 'external', stack: null }); // 从头记起之前就有的
const NONE = new Map();
const BLANK = Object.freeze({ all: NOBODY, items: NONE });
const keyOf = ({ path, item }) => `${path}\0${item}`;
const holderOf = ({ all, items }, item) => items.get(item) ?? all;
/** 这一项现在不归要退的那一步了，怎么说。占着它的是换文件的那一批的，可能谁都没改过，只是和当时对不上。 */
const changed = (who) => (who?.actor === 'external' && who !== NOBODY ? '文件换过，和当时对不上了' : '后来又改过');

const compacted = (line) => ({ ...line, before: compact(line.before), after: compact(line.after) });

/** 一批里进文件的文档，前后各什么样：路径 → { before, after }，前后一样的不算。 */
function netOf(entries, format) {
  const net = new Map();
  for (const { path, before, after } of entries) if (format.isPersisted(path)) net.set(path, { before: net.has(path) ? net.get(path).before : before, after });
  return [...net].filter(([, { before, after }]) => !same(before, after));
}

/** 一份文档前后差在哪几项：[{ path, item, was, now }]，没有的一边是 undefined。`item` 是 '' 的是整份：加了、删了、换了种类。 */
function changesOf(format, path, had, has) {
  const blank = format.blankOf?.(path) ?? null, [before, after] = [had ?? blank, has ?? blank];
  const whole = [{ path, item: '', was: before ?? undefined, now: after ?? undefined }];
  if (before === null || after === null || before.kind !== after.kind) return whole;
  const [a, b] = [format.itemsOf(path, before), format.itemsOf(path, after)];
  if (!same(a.get(''), b.get(''))) return whole;
  return [...new Set([...a.keys(), ...b.keys()])].filter((item) => !same(a.get(item), b.get(item))).map((item) => ({ path, item, was: a.get(item), now: b.get(item) }));
}

/** 一批改了什么，一句话。版本列表上「撤了：…」和撤销按钮上说的是同一句。`entries`：版本记录里这一批的行。 */
export function sayOfBatch(format, entries) {
  const [{ proposal, restoredFrom }] = entries;
  if (proposal) return `采纳了「${proposal.title}」`;
  if (restoredFrom) return `回到第 ${restoredFrom} 版`;
  const net = netOf(entries, format);
  try {
    const notes = entries.flatMap(({ note }) => (note ? [note] : []));
    return format.sayOf(new Map(net.map(([path, { before }]) => [path, before])), new Map(net.map(([path, { after }]) => [path, after])), notes) || '改了一处';
  } catch (error) {
    console.warn(`这一步改了什么说不出来：${error.message}`);
    return '改了一处';
  }
}

/**
 * 一份文件的账。`follow(lines)`：又记上了几行（ops.jsonl 里的样子，按先后）；`top(栈)`：现在能退、能重做的各是什么；`back(…)`：退一步算出来是什么样。
 */
export function ledgerFor(format) {
  // 一本账：stacks，栈 → { undo: [步], redo: [步] }（一步是 { b, v, say, changes: [{ path, item, was, now, from, to }] }，from、to 是这一项前后归谁）；
  // owners，路径 → { all（没单独记的几项归哪一批）, items: 项 → 哪一批 }，只换不改：步里留着的是当时的那一份；
  // touched，路径 → 栈（助手的是 null）→ 它最近动到这一份是第几版：退回去、重做回来的也算动过，归属上看不出来；
  // swapped，最近一次换原件是第几版：那以前的步写不回整份了。
  const blankBook = () => ({ stacks: new Map(), owners: new Map(), touched: new Map(), swapped: 0 });
  // 第一本从线那里起记，答话的是它；后面的各从之后一次外面动文件起记（没给 carry 的只有一本）。线往前挪就扔掉第一本，
  // 下一本从来没记过线以前的事。记完了再一样样删是删不干净的：撤过线以前那一步的、换文件时有步没步定归属带不带的，都已经掺进去了。
  let books = [blankBook()];
  let last = null; // 上一批是第几版
  let whole = format.carry ? new Map() : null; // 给了 carry 的格式：照记录走到现在，整份是什么样。记录不从头、断了一截的不知道，是 null

  const unit = format.labels?.entity.slice(-1); // 量词取叫法的末一个字：叫「图层」的说「那一层」，叫「零件」的说「那一件」

  const ofPath = (book, path) => book.owners.get(path) ?? BLANK;
  const pull = (list, b) => {
    const at = list.findLastIndex((step) => step.b === b);
    return at < 0 ? null : list.splice(at, 1)[0];
  };
  const stepped = ({ stacks }) => [...stacks.values()].some(({ undo, redo }) => undo.length + redo.length > 0);

  /** 整份照这一批走一步。→ 外面动的那一批之前整份是什么样；别人的批、不知道整份的，null。 */
  function walk(entries) {
    const [{ v, actor }] = entries;
    if (v !== (last ?? 0) + 1) whole = null;
    last = v;
    if (whole === null) return null;
    const before = actor === 'external' ? new Map(whole) : null;
    for (const [side, documents] of [['before', before], ['after', whole]]) {
      if (documents) for (const { path, [side]: data } of entries) if (format.isPersisted(path)) data === null ? documents.delete(path) : documents.set(path, data);
    }
    return before;
  }

  /** 换了原件：每一步、每一项的归属照 `moved` 换过去，没跟上的那几项归换文件的这一批（`mine`）。 */
  function carried(book, moved, mine) {
    const { stacks, owners, touched } = book;
    book.swapped = mine.v;
    const had = new Map(owners);
    owners.clear();
    touched.clear();
    for (const [path, one] of moved) {
      if (one.path === null) continue;
      const items = [...format.itemsOf(one.path, whole.get(one.path)).keys()].filter((item) => item !== '' && one.keeps(item));
      owners.set(one.path, { all: mine, items: new Map(items.map((item) => [item, holderOf(had.get(path) ?? BLANK, item)])) });
    }
    const across = (change) => {
      const one = moved.get(change.path), { item } = change;
      if (change.lost) return change;
      if (!one?.path) return { ...change, lost: { name: one?.name } };
      return { ...change, path: one.path, ...(item !== '' && one.keeps(item) ? { was: one.value(item, change.was), now: one.value(item, change.now) } : {}) };
    };
    for (const held of stacks.values()) for (const which of ['undo', 'redo']) held[which] = held[which].map((step) => ({ ...step, changes: step.changes.map(across) }));
  }

  /** 一批记进一本账。`reset`：外面动了、记录断了，跟不上就从头记；`diff()`、`say()`：这一批改了哪几项、说成哪句话，几本账共用。 */
  function write(book, entries, { mine, moved, reset, diff, say }) {
    const [{ v, b, actor }] = entries;
    const { stacks, owners, touched } = book;
    const { stack } = mine, { undoes = null, redo = false } = markOf(entries[0]);
    if (moved === undefined && reset) {
      stacks.clear();
      owners.clear();
      touched.clear();
    }
    if (moved) carried(book, moved, mine);
    if (actor === 'external' && moved !== null) return; // null：外面动了，原件没换，和别人改的一批一样记
    if (stack !== null && !stacks.has(stack)) stacks.set(stack, { undo: [], redo: [] });
    const held = stacks.get(stack);
    const [from, to] = redo ? ['redo', 'undo'] : ['undo', 'redo'];
    const turned = undoes !== null && held ? pull(held[from], undoes) : null; // 倒过来的是哪一步
    const turning = new Map(turned?.changes.map((change) => [keyOf(change), change]));
    const changes = diff().map((change) => {
      const { path, item } = change;
      if (!touched.has(path)) touched.set(path, new Map());
      touched.get(path).set(stack, v);
      const record = ofPath(book, path);
      const old = turning.get(keyOf(change));
      const returned = old !== undefined && same(change.now, old.was); // 真回到了那一步之前的样子：归属也回去。连带改的算这一批的
      if (item === '') {
        const next = returned ? old.from : { all: mine, items: NONE };
        owners.set(path, next);
        return { ...change, from: record, to: next };
      }
      const next = returned ? old.from : mine;
      owners.set(path, { all: record.all, items: new Map(record.items).set(item, next) });
      return { ...change, from: holderOf(record, item), to: next };
    });
    if (!held || (undoes !== null && turned === null)) return;
    if (undoes === null) held.redo = [];
    held[undoes === null ? 'undo' : to].push({ b, v, say: turned?.say ?? say(), changes });
  }

  function take(entries) {
    const [{ v, b, actor }] = entries;
    const outside = actor === 'external', gap = last !== null && v !== last + 1;
    const before = walk(entries);
    let reading = books;
    if (outside && format.carry) {
      const added = blankBook(); // 从这一批以后起记，这一批不进它
      books = within([...books, added]);
      reading = books.filter((book) => book !== added);
    }
    // 认件只认一遍，几本账照同一个答案换；一本都没有步可跟就不认。
    const moved = before && reading.some(stepped) ? format.carry(before, whole) : undefined;
    const mine = { b, v, actor, stack: markOf(entries[0]).stack ?? null };
    let changes, said;
    const diff = () => (changes ??= netOf(entries, format).flatMap(([path, { before, after }]) => changesOf(format, path, before, after)));
    const say = () => (said ??= sayOfBatch(format, entries));
    for (const book of reading) write(book, entries, { mine, moved: stepped(book) ? moved : undefined, reset: outside || gap, diff, say });
  }

  /** 一步倒过来：能退的几份变成什么样（null 是去掉），和没退成的几项各是谁动过。 */
  async function turn(book, stack, step, redo, documents, resolve) {
    const next = new Map();
    const skipped = [];
    const own = (who) => who.stack === stack;
    const gone = () => `那一${unit}已经不在了`;
    const skip = ({ path, item }, who, why, more) => skipped.push({ layer: format.entityId(path) ?? path, item: item === '' ? null : item, by: who?.actor ?? null, why, ...more });
    for (const change of step.changes) {
      const { path, item, to } = change;
      const blank = format.blankOf?.(path) ?? null;
      const now = documents.get(path) ?? blank;
      const record = ofPath(book, path);
      if (item !== '') {
        const who = holderOf(record, item);
        if (now === null) skip(change, record.all, gone());
        else if (who !== to || !same(compact(format.itemsOf(path, now).get(item)), change.now)) skip(change, who, changed(who));
        else next.set(path, format.putItem(path, next.get(path) ?? now, item, await resolve(change.was))); // 退空了的就交空的，收写入那处记成去掉
        continue;
      }
      // 那一步之后又换过手的几项（'' 是整份）。
      const later = ['', ...new Set([...record.items.keys(), ...to.items.keys()])].map((one) => [one, holderOf(record, one)]).filter(([one, who]) => who !== holderOf(to, one));
      if (change.was === undefined) {
        // 要去掉这一层：别人后来在上面写过一样，就不去。
        const theirs = later.filter(([, who]) => !own(who));
        if (now === null) skip(change, record.all, gone());
        else if (record.all !== to.all) skip(change, record.all, '这个编号又用上了');
        else if (theirs.length > 0) skip(change, theirs[0][1], '后来在上面改过', { touched: theirs.map(([one]) => one).filter((one) => one !== '') });
        else next.set(path, null);
      } else if (change.now === undefined) {
        // 要把它放回来：编号又用上了，或者后来又有人删过一回，就不放。
        if (now !== null) skip(change, record.all, '这个编号又用上了');
        else if (later.length > 0) skip(change, later[0][1], '后来又删过');
        else next.set(path, await resolve(change.was));
      } else if (now === null) skip(change, record.all, gone());
      else if (later.length > 0 || !same(compact(now), change.now)) skip(change, later[0]?.[1], changed(later[0]?.[1]));
      else next.set(path, await resolve(change.was));
    }
    // 别人有一层圈着它的，也不去掉。重做「删掉」时只看退掉以后别人又动过的（刚圈上的、退了又重做回来的）：删的那时就圈着的，本来就删成了。
    const result = new Map(documents);
    for (const [path, data] of next) if (data === null) result.delete(path); else result.set(path, data);
    const since = (path) => [...(book.touched.get(path) ?? [])].some(([other, v]) => other !== stack && v > step.v);
    const holding = (paths) => paths.filter((other) => !redo || since(other)).flatMap((other) => [ofPath(book, other).all, ...ofPath(book, other).items.values()]).find((who) => !own(who));
    // 去掉的、放回来的都问格式一遍。答里有 { stay, why, by?, held? }：整步不做，原因照它的，不问占着的是不是自己。答的路径照旧只拦去掉的。
    for (let kept = true; kept;) { // 留下来的一层可能自己也圈着别的：再看一遍
      kept = false;
      for (const change of step.changes) {
        const { path } = change;
        if (!next.has(path) || documents.has(path) === result.has(path)) continue;
        const answers = format.heldBy(result, path, documents);
        const stay = answers.find((one) => one.stay);
        if (stay) {
          const { why, by, held } = stay; // by：占着的那一份文档的路径；held：占了什么，原样带回去
          const more = { ...(by ? { holder: by } : {}), ...(held === undefined ? {} : { held }) };
          skipped.length = 0;
          for (const one of step.changes) skip(one, by ? ofPath(book, by).all : undefined, why, more);
          return { next: new Map(), skipped };
        }
        const theirs = next.get(path) === null ? holding(answers) : undefined;
        if (theirs === undefined) continue;
        next.delete(path);
        result.set(path, documents.get(path));
        skip(change, theirs, '有一块圈着它');
        kept = true;
      }
    }
    return { next, skipped };
  }

  const named = (step) => (step === undefined ? null : { id: step.b, say: step.say });
  const ledger = {
    /** 线和线以前的批（一批一叫）：只走整份是什么样，不记步、不认件。 */
    skim: (entries) => void walk(entries.map(compacted)),

    follow(lines) {
      const batches = new Map(); // 一批的几行挨在一起，照 b 归拢
      for (const line of lines) {
        if (line.type === PASSED) {
          for (const { stacks } of books) {
            const held = stacks.get(line.stack);
            if (held && line.of !== null) pull(line.redo ? held.redo : held.undo, line.of);
          }
        } else if (line.type === undefined && line.v !== undefined) {
          if (!batches.has(line.b)) batches.set(line.b, []);
          const batch = batches.get(line.b);
          if (batch.push(compacted(line)) === line.n) take(batch);
        }
      }
    },

    top(stack) {
      const held = books[0].stacks.get(stack);
      return { undo: named(held?.undo.at(-1)), redo: named(held?.redo.at(-1)) };
    },

    /** 撤、重做还会把 `path` 那一份整个写回从前的哪几个样子（大段内容没解开）。里面用着的原件不能清。 */
    pasts(path) {
      const [{ stacks, swapped }] = books;
      const steps = [...stacks.values()].flatMap(({ undo, redo }) => [...undo, ...redo]).filter(({ v }) => v > swapped);
      return steps.flatMap(({ changes }) => changes.filter((change) => change.path === path && change.item === '' && change.was !== undefined).map(({ was }) => was));
    },

    /**
     * 退 `stack` 最上面的一步（`redo`：重做）：{ step（没有可退的为 null）, next: Map(路径 → 新的样子，null 是去掉), skipped: [{ layer, item, by, why }] }。只算，不改账。
     * `documents`：现在的全部文档；`resolve`：把记录里的大段内容解开。退完不合格的整步不退，`next` 是空的。
     */
    async back(stack, redo, documents, resolve) {
      const [book] = books;
      const step = book.stacks.get(stack)?.[redo ? 'redo' : 'undo'].at(-1) ?? null;
      if (step === null) return { step, next: new Map(), skipped: [] };
      const lost = step.changes.filter((change) => change.lost).map(({ path, item, lost: { name } }) => (
        { layer: format.entityId(path) ?? path, item: item === '' ? null : item, by: 'external', why: `文件换过，说不准是哪一${unit}`, ...(name ? { name } : {}) }
      ));
      if (lost.length > 0) return { step, ...ledger.none(step, `同一步里有一${unit}说不准，整步没退`, lost) };
      let turned;
      try {
        turned = await turn(book, stack, step, redo, documents, resolve);
      } catch (error) {
        if (!(error instanceof BufferError)) throw error;
        return { step, ...ledger.none(step, error.message) };
      }
      for (const [path, data] of turned.next) {
        const reason = data === null ? undefined : format.validate(path, data, data);
        if (reason !== undefined) return { step, ...ledger.none(step, `退了就不合格：${reason}`, turned.skipped) };
      }
      return { step, ...turned };
    },

    /** 整步都不退。`skipped`：本来就退不成的几项，各有各的原因。 */
    none(step, why, skipped = []) {
      const known = new Map(skipped.map((one) => [`${one.layer}\0${one.item}`, one]));
      return { next: new Map(), skipped: step.changes.map(({ path, item }) => {
        const [layer, name] = [format.entityId(path) ?? path, item === '' ? null : item];
        return known.get(`${layer}\0${name}`) ?? { layer, item: name, by: skipped[0]?.by ?? null, why };
      }) };
    },
  };
  return ledger;
}

/** 照版本记录建账，按先后一批一批记。给了 carry 的格式，线（within）那一批和以前的只走整份是什么样；没给的从最后一次外面换图起记。 */
export function ledgerOf({ versions, passed, format }) {
  const ledger = ledgerFor(format);
  const outside = versions.flatMap(({ actor }, i) => (actor === 'external' ? [i] : []));
  const start = format.carry ? 0 : Math.max(0, outside.at(-1) ?? 0);
  const line = format.carry ? within([-1, ...outside])[0] : -1; // -1：还没有线，从头记
  let at = 0;
  const pass = (v) => { // 记在第 v 版之前的那几行「没退成」
    for (; at < passed.length && passed[at].version < v; at += 1) ledger.follow([passed[at]]);
  };
  for (const [i, { v, entries }] of versions.entries()) {
    if (i < start) continue;
    if (i <= line) {
      ledger.skim(entries);
      continue;
    }
    pass(v);
    ledger.follow(entries);
  }
  pass(Infinity);
  return ledger;
}

/**
 * 采纳各还在不在：看那一步撤没撤，不看值。Map(操作编号 → 在不在)；账上说不准的没有它，由问的人照值认。
 * `versions`、`format`：版本记录里的全部版本和这个文件的格式（history.mjs 的 readHistory）。采纳是人的一步，记着 `stack`；撤它、重做它的那一批记着倒过来的是谁。
 * - 撤、重做、恢复都是把内容带回从前某一版：撤的是第 n 版，就是回到第 n − 1 版；恢复的写着是哪一版。采纳改过的哪一项到了那一版的样子，那一项就照那一版里它在不在算
 *   （那时还没有它就是不在）；没到的还照原来的。本来就和那一版一样、这一批没写的，也算到了。
 * - 每一项都不在了，才是不在；每一项都在，才是在；只退了、只重做回来一部分的，说不准。照项算，不照文档：同一份里跳过了一项也是一部分。
 *   分几回退的合起来算，中间有人又改过已经退掉的那一项也一样。
 * - 恢复时没碰到它改过的那几份的，不算动它；撤、重做的那一步没改过它在不在的，也不算。
 * - 外面动了它改过的那几份（换了文件也是），还在的那些账上说不准，撤掉了的还是撤掉了；之后人又撤、又重做到它的，照上面那样比，换过文件、比不出来的还是说不准。
 */
export function standingOf({ versions, format }) {
  const [order, lines] = [new Map(versions.map(({ v }, n) => [v, n])), new Map()]; // 第几版 → 排第几；路径 → 动过它的各版 [{ v, before, after }]
  for (const { v, entries } of versions) for (const { path, before, after } of entries) {
    if (!lines.has(path)) lines.set(path, []);
    const last = lines.get(path).at(-1);
    if (last?.v === v) last.after = after;
    else lines.get(path).push({ v, before, after });
  }
  const solid = (from, to) => from >= to || order.get(to) - order.get(from) === to - from; // 中间一版不缺
  /** 第 v 版里这一份什么样：{ data }；记录缺着、说不出的 null。 */
  const dataAt = (path, v) => {
    const all = lines.get(path), n = all.findLastIndex((line) => line.v <= v), [last, next] = [all[n], all[n + 1]];
    if (last && solid(last.v, v)) return { data: compact(last.after) };
    return next && solid(v + 1, next.v) ? { data: compact(next.before) } : null;
  };
  /** 这一项在两版里是不是一个样。记录缺着、认的那半都不同了（换过文件）的比不出来，是 null。 */
  const alike = ({ path, item }, v, w) => {
    if (v === w) return true;
    const [a, b] = [dataAt(path, v), dataAt(path, w)];
    if (!a || !b) return null;
    if (same(a.data, b.data)) return true;
    const apart = changesOf(format, path, a.data, b.data).map((one) => one.item);
    return item === '' ? false : apart.includes('') ? null : !apart.includes(item);
  };
  /** 说不准的那几回里，最近是哪一回带动了这一项，就照那一回；说不出的 undefined。 */
  const standsIn = (moves, change) => {
    for (const { v, to, is } of moves.toReversed()) {
      const there = alike(change, v, to);
      if (there === null) return undefined;
      if (there) return Array.isArray(is) ? standsIn(is, change) : is;
    }
    return undefined;
  };

  // 操作编号 → true、false；说不准的是一列 [{ v, to, is }]，先后：第 v 版往第 `to` 版那里带过一回，那时它在不在（也可能说不准；外面动过的不知道，是 undefined）。头一个是带之前。
  // 只换不改：每一版留着当时的那一份。
  let now = new Map();
  const [at, steps, changed] = [new Map([[0, now]]), new Map(), new Map()]; // 第几版 → 那时各在不在；批编号 → { v, had, has }，那一批前后各在不在；操作编号 → 改过哪几项
  for (const { v, actor, operation, proposal, stack, undoes, restoredFrom, entries } of versions) {
    const had = now, touched = new Set(entries.map((entry) => entry.path));
    const put = (one, is) => { now = new Map(now).set(one, is); };
    const met = () => [...had.keys()].filter((one) => changed.get(one).some(({ path }) => touched.has(path)));
    /** 这一批往第 `to` 版那里带，`then` 是那时各在不在（不知道的没有）。 */
    const back = (one, to, then) => {
      const [is, was] = [had.get(one), then && (then.get(one) ?? false)];
      if (is === was) return;
      const moves = [...(Array.isArray(is) ? is : [{ v: 0, to: 0, is }]), { v, to, is: was }], [first, ...rest] = changed.get(one).map((change) => standsIn(moves, change));
      put(one, first !== undefined && rest.every((other) => other === first) ? first : moves);
    };
    const step = undoes && steps.get(undoes);
    if (undoes) for (const one of step?.has.keys() ?? []) { if (step.had.get(one) !== step.has.get(one)) back(one, step.v - 1, step.had); }
    else if (restoredFrom !== undefined) for (const one of met()) back(one, restoredFrom, at.get(restoredFrom));
    else if (proposal && operation && stack && format.itemsOf) {
      changed.set(operation, netOf(entries.map(compacted), format).flatMap(([path, { before, after }]) => changesOf(format, path, before, after)));
      put(operation, true);
    } else if (actor === 'external') for (const one of met()) if (had.get(one) !== false) put(one, [{ v, to: v, is: undefined }]);
    steps.set(entries[0].b, { v, had, has: now });
    at.set(v, now);
  }
  return new Map([...now].filter(([, is]) => typeof is === 'boolean'));
}
