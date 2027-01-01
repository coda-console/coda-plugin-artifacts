// 改动告知的计算：从一个文件的版本记录（history.mjs 的 readHistory）算出「自某个版本以来，别人改了哪些、自己改了哪些」，
// 以及一条批注锚着的内容自基准版本以来有没有被别人改过。纯函数，不读写盘，也不认文件格式（改了哪些的描述经格式适配器的 summarize）。
// 说明见 docs/module-api.md 第 13 节。
//
// - 谁：版本记录里每个版本带身份（actor：person、agent、external）和会话。「是不是自己」只由 isMine 一个函数判断，现在的规则是
//   （身份，会话）都一样；外部改动（external）永远不是自己的。以后换身份模型只改这里。
//   同一个会话里的人（视图）和助手是两个不同的读者：会话 s1 的助手看会话 s1 视图里人的改动，算别人的。
// - 分组：按谁分。助手侧把所有的人并成一组（助手不需要分辨是哪个视图里的人），别的会话的助手一个会话一组，外部程序一组；
//   视图侧人也按会话分（视图要认出哪些是自己的）。恢复到旧版本（版本记录带 restoredFrom）的单独成组：一次恢复动很多元素，不和同一个人的普通改动混在一起。
//   采纳方案的版本（带 proposal）也单独成组，组上带 proposal: { id, title }。
// - 一组的内容：版本范围（from、to）、版本个数、这一组动过的文档，describeGroup 给出 paths（文档个数）和适配器的摘要（白板：elements: { count, ids }、meta）。
//   哪些文档算改过看整段（读者位置之后到现在）的净改动：整段合起来前后一样的文档（谁改了又被改回，包括别人改了、读者自己改回去）不算；
//   整段有净改动的文档，列在每个真正动过它的组里（一个组自己合起来前后一样、但整段变了——别人改了、另一个人又改了——照样列，op 是 edited）。
//   这样不会有「每个组各自抵消、合起来文件其实变了」而被漏掉的改动。
import { isDeepStrictEqual } from 'node:util';

/** 告知的长度上限：自己和别人各最多列几组（排在后面的采纳方案的组另外最多列这么多），每组最多列几个文档（超出的只给总数）。 */
export const NOTICE_LIMITS = Object.freeze({ entries: 5, paths: 15 });
/** 锚点提示里最多列几个文档。 */
export const ANCHOR_LIMIT = 10;

/**
 * 这个版本是不是 `who`（{ actor, session }，读者的身份）自己改的：身份和会话都一样才是。外部改动不是任何人的。
 * 版本没有会话（旧记录、外部改动）按 null 比。
 */
export function isMine(version, who) {
  return version.actor !== 'external' && version.actor === who.actor && (version.session ?? null) === (who.session ?? null);
}

// 一个版本分到哪一组：{ key, actor, session }。splitPersons：人也按会话分（视图侧）。
function groupOf(version, splitPersons) {
  const { actor } = version;
  const session = version.session ?? null;
  if (version.proposal) return { key: `proposal:${version.v}`, actor, session: actor === 'person' && !splitPersons ? null : session };
  if (version.restoredFrom) return { key: `restore:${version.v}`, actor, session: actor === 'person' && !splitPersons ? null : session };
  if (actor === 'agent') return { key: `agent:${session}`, actor, session };
  if (actor === 'person') return splitPersons ? { key: `person:${session}`, actor, session } : { key: 'person', actor, session: null };
  return { key: 'external', actor, session: null };
}

// 一个版本里每个进文件的文档的改动：Map(路径 → { before, after, s?, actor? })，一个版本里同一个文档只算一次（第一次出现时的 before，最后的 after）；前后一样的不算。
function versionChanges(version, format) {
  const paths = new Map();
  for (const entry of version.entries) {
    if (!format.isPersisted(entry.path)) continue;
    const seen = paths.get(entry.path);
    // 写了几回的，写的人说的换了哪几处（s）对不上合起来的前后，不带。
    paths.set(entry.path, seen ? { before: seen.before, after: entry.after } : { before: entry.before, after: entry.after, ...(entry.s ? { s: entry.s, actor: entry.actor } : {}) });
  }
  return new Map([...paths].filter(([, { before, after }]) => !isDeepStrictEqual(before, after)));
}

/** 整段版本（按版本号排）合起来有净改动的文档路径：每个文档取这一段之前的和之后的比。 */
export function netPaths(versions, format) {
  const paths = new Map();
  for (const version of versions) {
    for (const [path, { before, after }] of versionChanges(version, format)) paths.set(path, { before: paths.has(path) ? paths.get(path).before : before, after });
  }
  return new Set([...paths].filter(([, { before, after }]) => !isDeepStrictEqual(before, after)).map(([path]) => path));
}

/**
 * 一批版本（history.versions 的子集，按版本号排）按谁分组。回答 [{ actor, session?, from, to, versions, restoredFrom?, changes: [{ path, op: added | edited | deleted }],
 * notes?: [{ path, note }] }]，按 from 排。
 * 一组的 changes 是这一组真正动过的、而且整段有净改动的文档（`span`：整段的版本，不给就是 versions 自己；`netPaths`），op 是这一组自己合起来的前后（前后一样、整段却变了的是 edited）。
 * 没有 changes 的组不列出。`session`：助手的组是它的会话，视图侧人的组是视图自报的会话，别的没有这一项。
 */
export function groupChanges(versions, format, { splitPersons = false, span = versions } = {}) {
  const net = netPaths(span, format);
  const groups = new Map();
  for (const version of versions) {
    const { key, actor, session } = groupOf(version, splitPersons);
    if (!groups.has(key)) groups.set(key, { actor, session, restoredFrom: version.restoredFrom, proposal: version.proposal, members: [] });
    groups.get(key).members.push(version);
  }
  return [...groups.values()].flatMap(({ actor, session, restoredFrom, proposal, members }) => {
    const touched = new Map(); // 路径 → { before, after }：这一组每个版本动过的文档，第一次的 before 到最后的 after
    for (const version of members) {
      for (const [path, { before, after }] of versionChanges(version, format)) touched.set(path, { before: touched.has(path) ? touched.get(path).before : before, after });
    }
    const changes = [...touched].filter(([path]) => net.has(path)).sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([path, { before, after }]) => ({ path, op: isDeepStrictEqual(before, after) ? 'edited' : before === null ? 'added' : after === null ? 'deleted' : 'edited' }));
    if (changes.length === 0) return [];
    // 格式随版本记下的附注（annotate）：适配器的摘要要看内容时靠它。按路径带着，摘要只取列出的那些文档的。
    const listed = new Set(changes.map(({ path }) => path));
    const notes = members.flatMap((version) => version.entries).flatMap(({ path, note }) => (note && listed.has(path) ? [{ path, note }] : []));
    return [{ actor, ...(session !== null ? { session } : {}), from: members[0].v, to: members.at(-1).v, versions: members.length, ...(restoredFrom ? { restoredFrom } : {}), ...(proposal ? { proposal } : {}), changes, ...(notes.length > 0 ? { notes } : {}) }];
  }).sort((a, b) => a.from - b.from);
}

/**
 * 自版本 `since` 之后（不含）到 `upTo`（含）的改动：{ since, upTo, earlierGone, oldest, others, mine }。
 * `who`：读者的身份 { actor, session }；others、mine 是 groupChanges 的结果（别人的、自己的）。
 * earlierGone：版本记录里最早保留的版本（oldest）比 since + 1 还新，since 之后有一段记录已经不在，others、mine 不全。
 */
export function changesSince(history, { since, upTo = history.head, who, splitPersons = false }) {
  const versions = history.versions.filter((version) => version.v > since && version.v <= upTo);
  const oldest = history.versions[0]?.v ?? null;
  return {
    since,
    upTo,
    oldest,
    earlierGone: oldest !== null && oldest > since + 1,
    others: groupChanges(versions.filter((version) => !isMine(version, who)), history.format, { splitPersons, span: versions }),
    mine: groupChanges(versions.filter((version) => isMine(version, who)), history.format, { splitPersons, span: versions }),
  };
}

/**
 * 一组给读的一方看的样子：版本范围、个数（versions），净改动的文档个数（paths）和适配器对它们的摘要（summarize，键由适配器定，和这里的通用键撞名时通用的赢）；
 * 文档多时只摘要前 limit 个，余下的个数是 more。
 */
export function describeGroup({ changes, notes, ...group }, format, limit = NOTICE_LIMITS.paths) {
  const shown = changes.slice(0, limit);
  return withSummary({ ...group, paths: changes.length, ...(changes.length > shown.length ? { more: changes.length - shown.length } : {}) }, format.summarize(shown, notesOf(notes, shown)));
}

/** 一组里这些改动的附注（summarize 的第二个参数）。 */
export function notesOf(notes = [], changes) {
  const paths = new Set(changes.map(({ path }) => path));
  return notes.filter(({ path }) => paths.has(path)).map(({ note }) => note);
}

/** 通用的键在前，适配器摘要里不撞名的键接在后面。 */
export const withSummary = (generic, summary) => ({ ...generic, ...Object.fromEntries(Object.entries(summary).filter(([key]) => !(key in generic))) });

/**
 * 给助手的改动告知的内容（还没配上说明文字）：others、mine 各最多 NOTICE_LIMITS.entries 组，每组最多 NOTICE_LIMITS.paths 个文档，
 * totals 写明两边各有几组、几个版本；有任何截断时 truncated 为真。
 */
export function noticeBody(report, format) {
  // 采纳方案的组不能被前面的组挤掉（读的一方要知道人采纳了什么）：排在上限之外的也留最近几组。
  const side = (groups) => [...groups.slice(0, NOTICE_LIMITS.entries), ...groups.slice(NOTICE_LIMITS.entries).filter((group) => group.proposal).slice(-NOTICE_LIMITS.entries)]
    .map((group) => describeGroup(group, format));
  const totals = (groups) => ({ entries: groups.length, versions: groups.reduce((sum, group) => sum + group.versions, 0) });
  const others = side(report.others);
  const mine = side(report.mine);
  const cut = (groups, listed) => groups.length > listed.length || listed.some((group) => group.more !== undefined);
  return {
    since: report.since,
    version: report.upTo,
    others,
    mine,
    totals: { others: totals(report.others), mine: totals(report.mine) },
    ...(cut(report.others, others) || cut(report.mine, mine) ? { truncated: true } : {}),
    ...(report.earlierGone ? { earlierGone: { oldest: report.oldest } } : {}),
  };
}

/**
 * 版本 `since` 之后（不含）到 `upTo`（含），`paths` 里的文档（不给就是全部）每一版的实质改动，按版本先后：{ version, path, before, after }（一版里同一个文档合成一次）。
 */
export function* documentChanges(history, { since, upTo = history.head, paths }) {
  const wanted = paths && new Set(paths);
  for (const version of history.versions) {
    if (version.v <= since || version.v > upTo) continue;
    for (const [path, change] of versionChanges(version, history.format)) if (!wanted || wanted.has(path)) yield { version, path, ...change };
  }
}

/**
 * 一条批注锚着的文档（`paths`）自基准版本 `base` 之后（到 `upTo`）有没有被别人改过。回答 { changed, total }：
 * changed 是每个被别人改过的文档，别人最近一次的改动 [{ path, version, actor, session?, op }]（按路径排，最多 ANCHOR_LIMIT 个），total 是被别人改过的文档个数。
 * 只要基准之后有别人的改动就算，读者自己之后又改过也不影响（自己改的不会盖掉「别人改过」这件事，也不是别人的最近一次）。没有被别人改过的 changed 为空。
 * `touched(版本号, 路径)`：这一版对这个文档的改动算不算碰到了锚（锚比整个文档细时给，不给就都算）。
 * `whole`：锚看的是整份（places.mjs 的 scopeOf）：哪个文档的改动都记在它名下，一版一版只问一次。
 */
export function anchorChanges(history, { base, paths, whole, who, upTo = history.head, touched = () => true }) {
  const last = new Map(); // 路径 → 别人最近一次实质改动 { version, actor, session, op }
  for (const { version, path, before, after } of documentChanges(history, { since: base, upTo, paths })) {
    const under = whole ?? path;
    if (isMine(version, who) || !touched(version.v, under)) continue;
    const op = whole !== undefined ? 'edited' : before === null ? 'added' : after === null ? 'deleted' : 'edited';
    last.set(under, { version: version.v, actor: version.actor, session: version.session ?? null, op });
  }
  const others = [...last].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return {
    changed: others.slice(0, ANCHOR_LIMIT).map(([path, one]) => ({ path, version: one.version, actor: one.actor, ...(one.actor === 'agent' && one.session !== null ? { session: one.session } : {}), op: one.op })),
    total: others.length,
  };
}
