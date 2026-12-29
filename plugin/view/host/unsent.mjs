// 刚写的字先兜住：没交上的改动在客户端里留一份底（window.coda.setState），下次打开同一个文件时补交（capabilities/unsent-board.mjs、unsent-text.mjs）。
// 客户端的那一格在 App 的内存里，不经插件宿主：宿主停下、页面被换掉都还在，退出 App 就没有了。
// - 一格是这台设备上同一个插件视图的所有页共用的，存是整份盖过去，页面又读不到别页后来存的。所以一格里按「会话 + 文件编号」分条，
//   每次存都把载入时看到的别的条目原样带上。认编号不认路径：同一个会话会换工作目录，那边同名的是另一份文件，编号里有目录。
//   两页同时有没交上的字时只保得住后存的那页（docs/module-api.md 第 9 节「没交上的改动」）。
//   原样带着的条目可能早就交上了：补交的一方先按写入编号问模块，写进去过的悄悄清掉。
// - 只留改动，不留整份内容；内容不进诊断。
// - 上限 SPACE：装不下时先保最近的，装不下的只记下「有几处没保住」（lost），下次打开说得出来。
// - 平时一改就存，最多隔 GAP 毫秒一次；很长的文档、一次动几百个元素的白板存一次要几毫秒到十几毫秒，不在按键那一下里存，隔得更开（SLOW、SHARE）；
//   页面要走时（离开、关掉、宿主停下）先让编辑器把攒着的发出去，再马上存一次。
// 一条 = { id, session, file, kind, prefix, last, at, steps, lost?, stuck?, … }：
//   prefix、last：这一页的写入编号怎么拼、已经用到几号；steps：没确认的改动，从旧到新，每步带 key（改的是哪个文档）和 after（它的写入编号一定比这个大）；
//   lost：没保住的 [{ key, after }]；stuck：补交时对不上，留给人看的原因。其余由各自的补交去认。
// 同一格里另有一份 words：没发出去的话（写到一半的批注、「想怎么调」），一条 = { key, text, at }，key 是编辑器存草稿用的键（已按会话和文件分好）。
//   经 shims.mjs 的 localStorage 交来、载入时取回去；清空、发出去就删掉。装不下时先保没交上的改动，剩下的地方从新到旧留话；
//   一条太长就留它最后存得下的那一份，不截半句。
// 再有一个 page：这一页是哪个画面（screen.mjs），{ session, id }。带着文件载入的一页（own）当场存，上面两样都清掉了也还留着：重来时要靠它认。
//   没带文件的只搭车，有上面两样要存才带上它：那一格几个会话共用、又是整份盖的，为一个编号多存一次，就可能把别页刚存下的字盖掉。
// 还有一个 seen：「上次看过的」的记号（viewed.mjs），{ session, at, ids }，只有手机上没带文件的首页存，格子里没有它时存一次：
//   那一刻刚载入、别的条目都是最新的，盖不掉谁的。几个会话共用一格，后来的盖掉先前的，那个会话的那一行就重新来过。

// 客户端按 JSON 的字符数限 128 KiB（含外面包的一层），超了抛错。
export const SPACE = 128 * 1024 - 64;
const GAP = 50;
const SLOW = 1; // 存一次超过这么多毫秒，就等按键画完再存
const SHARE = 50; // 存底最多占这么多分之一的时间
const MOST = 40; // 最多留几条（只剩「没保住」几个字的也算）

const size = (value) => JSON.stringify(value).length + 1;

/** 把一条压到 `room` 以内：同一个文档的几步要么都留要么都不留，先留最近改的；装不下的记进 lost。连空壳都装不下回答 null。 */
function squeeze(entry, room) {
  if (size(entry) <= room) return entry;
  const keys = [...new Set(entry.steps.map((step) => step.key).toReversed())];
  const stub = (key) => ({ key, after: Math.min(...entry.steps.filter((step) => step.key === key).map((step) => step.after)) });
  const kept = new Set();
  const build = () => {
    const lost = [...(entry.lost ?? []), ...keys.filter((key) => !kept.has(key)).map(stub)];
    return { ...entry, steps: entry.steps.filter((step) => kept.has(step.key)), ...(lost.length ? { lost } : {}) };
  };
  let left = room - size(build());
  if (left < 0) return null;
  for (const key of keys) {
    const cost = entry.steps.filter((step) => step.key === key).reduce((sum, step) => sum + size(step), 0);
    if (cost > left) continue;
    kept.add(key);
    left -= cost;
  }
  return build();
}

/** 从新到旧往里装，回答装得下的那些（顺序照原来的）和还剩多少地方。 */
function pack(entries, space) {
  let room = space - size({ unsent: [] });
  const kept = new Map();
  for (const entry of entries.toSorted((a, b) => b.at - a.at).slice(0, MOST)) {
    const small = squeeze(entry, room);
    if (!small) continue;
    kept.set(entry, small);
    room -= size(small);
  }
  return { unsent: entries.flatMap((entry) => kept.get(entry) ?? []), room };
}

export const fit = (entries, space = SPACE) => pack(entries, space).unsent;

/** 剩下的地方从新到旧留话：现在这一份装不下就留最后存下过的（kept），再不行就不留。 */
export function fitWords(words, room) {
  const chosen = new Map();
  for (const one of words.toReversed().toSorted((a, b) => b.at - a.at).slice(0, MOST)) {
    const { key, text, at, kept } = one;
    const small = [{ key, text, at }, kept && { key, ...kept }].find((each) => each && size(each) <= room);
    if (!small) continue;
    chosen.set(one, small);
    room -= size(small);
  }
  return words.flatMap((one) => chosen.get(one) ?? []);
}

/** 草稿的键 → [会话, 文件编号]；认不得的为 []。 */
const scopeOf = (key) => {
  try {
    const scope = JSON.parse(key.slice(key.indexOf('[')));
    return key.startsWith('ca-drafts:') && Array.isArray(scope) ? scope : [];
  } catch {
    return [];
  }
};
/** 一条里写了什么，给人看：打进去的，便签、标题、图上的字（同一处只留最后的）；对不上的给当时说过的那几句。 */
const saidIn = ({ stuck, steps }) => stuck?.words ?? [...steps.reduce((last, { key, changes, write, body }, n) => {
  const { text, title } = write?.data ?? write?.patch ?? {};
  return changes ? last.set(n, changes.map((one) => one.insert).join('\n')) : last.set(body?.layer ?? key, text ?? title ?? body?.data?.text?.t ?? body?.set?.['text.t'] ?? last.get(body?.layer ?? key));
}, new Map()).values()];
/** 一份草稿里写了什么：批注、改过的、回复；不是批注那种的就是那句话本身。 */
const draftedIn = (text) => {
  try {
    const { drafts, edits, replies } = JSON.parse(text);
    if (drafts) return [...[...drafts, ...Object.values(edits ?? {})].map((one) => one?.text), ...Object.values(replies ?? {})];
  } catch { /* 就是一句话 */ }
  return [text];
};
const wellFormed = (entry) => typeof entry?.id === 'string' && typeof entry.file === 'string' && typeof entry.prefix === 'string'
  && Number.isInteger(entry.last) && Array.isArray(entry.steps) && Number.isFinite(entry.at);
const isWords = (one) => typeof one?.key === 'string' && typeof one.text === 'string' && Number.isFinite(one.at);

/** `coda()`：平台的桥（没有就只记在这一页里）；`clock`：测试用的钟；`tick()`：量存一次花多久。 */
export function createUnsent({ coda = () => globalThis.window?.coda, clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (timer) => clearTimeout(timer) }, tick = () => performance.now() } = {}) {
  let others = null; // 载入时看到的（别的会话、别的文件、上一页留下的），还没补交完的
  const words = new Map(); // 没发出去的话：键 → { key, text, at, kept }，kept 是最后存下的那一份 { text, at }
  const mine = new Map(); // 这一页自己的：编号 → { id, file（文件编号）, dropped（人说了不要，别再往外交）, stays（底照样留着）, closing（在等交底）, entry() }
  const waiting = new Set(); // 放弃了、还不知道换没换成的那几份底的编号
  const sessions = new Map(); // 文件编号 → 打开它的会话
  const leaving = new Set();
  const listeners = new Set();
  const untold = [];
  let timer = null;
  let savedAt = -Infinity;
  let took = 0; // 上次存花了几毫秒
  let blank = true; // 格子里现在是不是空的
  let screen = null; // 这一页是哪个画面：{ session, id }
  let held = false; // 只剩编号时，这一格也留着
  let seen = null; // 「上次看过的」的记号：{ session, at, ids }
  const watchers = new Set(); // 别的文件留着的字变了
  const stirred = () => {
    for (const watcher of [...watchers]) watcher();
  };

  const load = () => {
    if (others) return;
    const state = coda()?.getState?.();
    const list = (kept, fine) => (Array.isArray(kept) ? kept : []).filter(fine);
    others = list(state?.unsent, wellFormed);
    for (const { key, text, at } of list(state?.words, isWords)) words.set(key, { key, text, at, kept: { text, at } });
    if (typeof state?.page?.session === 'string' && typeof state.page.id === 'string') screen = { session: state.page.session, id: state.page.id };
    if (typeof state?.seen?.session === 'string' && Number.isFinite(state.seen.at) && Array.isArray(state.seen.ids)) seen = { session: state.seen.session, at: state.seen.at, ids: state.seen.ids };
    blank = others.length === 0 && words.size === 0;
  };
  function save() {
    load();
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    const started = tick();
    const { unsent, room } = pack([...others, ...[...mine.values()].flatMap((one) => one.entry() ?? [])], SPACE - (screen ? size({ page: screen }) : 0) - (seen ? size({ seen }) : 0));
    const said = fitWords([...words.values()], room - size({ words: [] }));
    const empty = unsent.length === 0 && said.length === 0 && !(held && screen) && !seen;
    if (!empty || !blank) {
      try {
        coda()?.setState?.(empty ? null : { unsent, ...(said.length > 0 ? { words: said } : {}), ...(screen ? { page: screen } : {}), ...(seen ? { seen } : {}) });
        blank = empty;
        for (const { key, text, at } of said) words.get(key).kept = { text, at };
      } catch {
        // 存不进去只是少了这份底，写照常进行
      }
    }
    savedAt = clock.now();
    took = tick() - started;
  }
  function touch() {
    if (timer !== null) return;
    const slow = took > SLOW;
    const wait = savedAt + Math.max(GAP, slow ? took * SHARE : 0) - clock.now();
    if (wait <= 0 && !slow) save();
    else timer = clock.setTimeout(save, Math.max(wait, slow ? GAP : 0));
  }

  return {
    /** 会话 `session` 打开了文件 `id`。各项能力接上之前调。 */
    opened(id, session) {
      sessions.set(id, session ?? '');
    },
    /**
     * 给文件 `id` 的一种写法（kind：'board'、'text'、'image'）留底。`body()`：现在没确认的 { prefix, last, steps, … }，没有就 null。
     * `again()`：人选了放弃、结果没走成，改动又算数了时叫（自己会接着试的不用给）。
     * 回答 { changed(), release(), releaseAfter(done), dropped() }：改了、确认了都调 changed；不再管了（文件关了、交不出去了）调 release，剩下的改动等下次打开；
     * 还有在途的、要等它有结果才能交的调 releaseAfter；dropped：人选了放弃这些改动（discard），别再往外交。
     */
    keep(id, kind, body, again = () => {}) {
      load();
      const session = sessions.get(id);
      if (session === undefined) return { changed() {}, release() {}, releaseAfter() {}, dropped: () => false };
      const own = `${clock.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      let last = '';
      let at = 0;
      const record = {
        id: own,
        file: id,
        dropped: false,
        stays: false,
        closing: null,
        again,
        entry() {
          const now = record.dropped && !record.stays ? null : body();
          if (!now || now.steps.length === 0) return null;
          const key = JSON.stringify(now.steps);
          if (key !== last) {
            last = key;
            at = clock.now();
          }
          return { id: own, session, file: id, kind, at, ...now };
        },
      };
      mine.set(own, record);
      const release = () => {
        const left = mine.has(own) && record.entry();
        mine.delete(own);
        if (left) others.push(left);
        save();
        if (left) stirred();
      };
      const releaseAfter = (done) => {
        record.closing = done.then(release);
      };
      return { changed: touch, release, releaseAfter, dropped: () => record.dropped };
    },
    /**
     * 人在离开检查里选了放弃文件 `id` 没存下的改动：这一页这几份从此不再往外交。上次留下、还没补完或对不上的不是这次说的，照旧留着。
     * 不给 `aside`（去首页、换会话、重新打开）：底马上清掉，之后也不再存。
     * `aside` 为真（换到另一个文件，打不开会退回来）：底先照样存着，换到了哪一份由 arrived() 来定。
     * 回答一个函数：结果没走成（重新打开被挡），改动还在编辑器里，调它就接着留底。
     */
    discard(id, { aside = false } = {}) {
      const dropped = [...mine.values()].filter((one) => one.file === id && !one.dropped);
      for (const one of dropped) {
        one.dropped = true;
        one.stays = aside;
        if (aside) waiting.add(one.id);
      }
      if (dropped.length > 0) save();
      return () => {
        for (const one of dropped) {
          one.dropped = false;
          waiting.delete(one.id);
        }
        if (dropped.length > 0) save();
        for (const one of dropped) one.again();
      };
    },
    /**
     * 文件 `id` 真的打开了，快照也取到了（opened() 在取快照之前，之后还可能失败、退回原来的文件）。
     * 放一边的底：别的文件的这时才清；这个文件的就是没换成，当平常的底留下，照常补交。
     */
    arrived(id) {
      if (waiting.size === 0) return;
      const gone = (one) => waiting.has(one.id) && one.file !== id;
      for (const record of mine.values()) if (gone(record)) record.stays = false;
      others = others.filter((entry) => !gone(entry));
      waiting.clear();
      save();
    },
    /** 文件 `id` 放一边过、还在等交底的几份都交完了才兑现；没有就当场兑现。补交前等它，不然这一次看不到它们。 */
    handed(id) {
      return Promise.all([...mine.values()].filter((one) => one.file === id && one.stays).map((one) => one.closing));
    },
    /** 上次留下、要补交的几条。 */
    leftovers(id, kind) {
      load();
      return others.filter((entry) => entry.file === id && entry.session === sessions.get(id) && entry.kind === kind);
    },
    /** 一条补交完了：`rest` 是对不上、要留着给人看的（没有就清掉）。 */
    settle(entry, rest = null) {
      load();
      others = others.flatMap((one) => (one.id !== entry.id ? [one] : rest ? [rest] : []));
      save();
      stirred();
    },
    /** 会话 `session` 在这一格里还留着哪几份文件的字（没交上的改动、没发的批注），回答文件编号；`except`：不用说的几份。空标签那一格几个会话共用，所以认会话。 */
    strays(session, except = []) {
      load();
      const ids = [...others.filter((one) => one.session === session).map((one) => one.file), ...[...words.keys()].map(scopeOf).filter(([of]) => of === session).map(([, id]) => id)];
      return [...new Set(ids)].filter((id) => typeof id === 'string' && !except.includes(id));
    },
    /** 文件 `id` 留着的字里写了什么，一处一句；只动过位置、样式的没有。 */
    said(session, id) {
      load();
      const drafted = [...words].filter(([key]) => scopeOf(key)[0] === session && scopeOf(key)[1] === id).flatMap(([, { text }]) => draftedIn(text));
      return [...others.filter((one) => one.session === session && one.file === id).flatMap(saidIn), ...drafted].filter((one) => typeof one === 'string' && one.trim());
    },
    /** 文件 `id` 留着的字不要了：没交上的改动、没发的批注都清掉。 */
    forsake(session, id) {
      load();
      others = others.filter((one) => one.session !== session || one.file !== id);
      for (const key of [...words.keys()]) if (scopeOf(key)[0] === session && scopeOf(key)[1] === id) words.delete(key);
      save();
      stirred();
    },
    /** strays 的回答可能变了就叫。 */
    watch(watcher, signal) {
      watchers.add(watcher);
      signal?.addEventListener('abort', () => watchers.delete(watcher), { once: true });
    },
    /** 没发出去的话。`all()`：上次留下的和这一页写的，[键, 文字]；`write(key, text)`：这个键现在写着什么，null 是清空了、发出去了。 */
    words: {
      all() {
        load();
        return [...words.values()].map(({ key, text }) => [key, text]);
      },
      write(key, text) {
        load();
        const before = words.get(key);
        if ((before?.text ?? null) === text) return;
        words.delete(key); // 重新放到最后：同一毫秒里写的，后写的算新
        if (text !== null) words.set(key, { key, text, at: clock.now(), kept: before?.kept });
        touch();
        if (!before || text === null) stirred();
      },
    },
    /** 这一页是哪个画面。`own`：编号当场存，别的都清掉了也留着；不然等有别的要存时搭车。 */
    page: {
      read(session, own = false) {
        load();
        held = own;
        return screen?.session === session ? screen.id : null;
      },
      write(session, id, own = false) {
        load();
        screen = { session, id };
        held = own;
        if (own) touch();
      },
    },
    /** 「上次看过的」的记号，按会话。 */
    seen: {
      read(session) {
        load();
        return seen?.session === session ? { at: seen.at, ids: seen.ids } : null;
      },
      write(session, { at, ids }) {
        load();
        seen = { session, at, ids };
        touch();
      },
    },
    /** 补交的结果：{ id（文件编号）, restored（补上几处）, lost（几处太大没保住）, stuck（对不上的那条，带 shown：给人看的字） }。 */
    tell(result) {
      if (listeners.size === 0) untold.push(result); // 界面还没好：攒着，接上再说
      for (const listener of [...listeners]) listener(result);
    },
    listen(listener, signal) {
      listeners.add(listener);
      for (const result of untold.splice(0)) listener(result);
      signal?.addEventListener('abort', () => listeners.delete(listener), { once: true });
    },
    /** 页面要走时先调 `flush`（让攒着的马上发出去），再存底。 */
    onLeave(flush) {
      leaving.add(flush);
      return () => leaving.delete(flush);
    },
    leave() {
      for (const flush of [...leaving]) {
        try {
          flush();
        } catch (error) {
          console.error(error);
        }
      }
      save();
    },
  };
}

/** 这一页的那一份。 */
export const unsent = createUnsent();

/** 白板编辑器听它：页面要走了，马上把攒着的交出来（vendor/…/whiteboard-editor/src/services/sync.ts）。 */
export const LEAVING = 'openartifacts:leaving';

/** 图片编辑器听它：藏起来了、又露出来了。现在藏着没有写在 `<html data-ca-away>` 上，后挂上的也看得到。 */
const AWAY = 'openartifacts:away';

/**
 * 接上页面要走、要藏的几种信号。只接一次。
 * - 要走：关页面、换掉页面（pagehide），宿主停下、页面被收起来（客户端的 visibility 事件）：交出攒着的、存底。
 * - 藏着：客户端说的、页面自己知道的（visibilitychange），有一样就算；两样都说露着才算露着。
 */
export function watchLeaving(coda, page = window, own = unsent) {
  const { document } = page;
  let told = false; // 客户端说藏起来了
  let away = false;
  const look = () => {
    if (away === (told || document?.visibilityState === 'hidden')) return;
    away = !away;
    document?.documentElement.toggleAttribute('data-ca-away', away);
    page.dispatchEvent(new Event(AWAY));
  };
  own.onLeave(() => page.dispatchEvent(new Event(LEAVING)));
  page.addEventListener('pagehide', () => own.leave());
  coda?.on?.('visibility', (visible) => {
    told = visible === false || visible?.visible === false;
    if (told) own.leave();
    look();
  });
  document?.addEventListener('visibilitychange', look);
  look();
}

// ---- 补交时共用的 ----

const NEVER = '0'.repeat(64); // 对不上任何文档的哈希：带着它的请求只有编号认得时才成功，什么都不会写
const AHEAD = 3; // 存下这一步之后，它最多可能是往后第几批发出去的
const RETRY_MS = [500, 1000, 2000, 4000, 8000];

/** 这一条的补交用的写入编号：固定的，同一条不管补几次、哪一页来补，都只写进去一次。 */
export const recoveryId = (entry, more = 0) => `${entry.prefix}r${entry.last}${more ? `.${more}` : ''}`;

/**
 * 按编号问模块：这一条的哪些批写进去过。`write(writes, writeId)` 发一次写，`probe` 是问的时候点的文档路径（什么都不写）。
 * 回答 { landed(step) → 那一批的回执或 null, tried（补交用过几个编号了） }。
 */
export async function askLanded(entry, { write, probe }) {
  const ask = async (writeId) => {
    try {
      const receipt = await write([{ op: 'delete', path: probe, ifMatch: NEVER }], writeId);
      return receipt;
    } catch (error) {
      if (error.code === 'conflict') return null;
      throw error;
    }
  };
  const numbers = new Set();
  for (const step of [...entry.steps, ...(entry.lost ?? [])]) for (let n = 1; n <= AHEAD; n += 1) numbers.add(step.after + n);
  const later = Array.from({ length: AHEAD + 1 }, (_, n) => entry.last + n);
  const [sent, recovered] = await Promise.all([
    Promise.all([...numbers].map(async (n) => [n, await ask(`${entry.prefix}${n}`)])),
    Promise.all(later.map((last) => ask(recoveryId({ ...entry, last })))),
  ]);
  let tried = 0;
  const receipts = recovered.filter(Boolean);
  if (recovered[0]) {
    for (tried = 1; ; tried += 1) { // 一直问到没用过的那个：重号的话模块交回旧回执，这次的就当成写进去了
      const more = await ask(recoveryId(entry, tried));
      if (!more) break;
      receipts.push(more);
    }
  }
  const wrote = (receipt, key) => key === probe || receipt.named.includes(key); // 规整顺带改的不算（加一个元素，先后也跟着变）
  return {
    tried,
    landed: (step) => sent.find(([n, receipt]) => receipt && n > step.after && wrote(receipt, step.key))?.[1] ?? receipts.find((receipt) => wrote(receipt, step.key)) ?? null,
  };
}

/** 一直试到有结果；连不上就隔一会儿再来，试完几次还不行就留到下次打开。`signal` 中止就停。 */
export async function untilAnswered(run, { signal, retryMs = RETRY_MS } = {}) {
  for (let failures = 0; ; failures += 1) {
    try {
      return await run();
    } catch (error) {
      if (signal?.aborted || failures >= retryMs.length || (error.code !== 'unavailable' && error.code !== 'conflict')) return null;
    }
    await new Promise((resolve) => setTimeout(resolve, retryMs[failures]));
    if (signal?.aborted) return null;
  }
}
