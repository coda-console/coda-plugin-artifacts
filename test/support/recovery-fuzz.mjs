// 重启恢复的随机测试：按种子排一串动作（写入、提交、写回、改名或追加失败、追加按任意字节写一半就停、原地或整个换掉地改文件、
// 换回旧字节、任意两步之间退出再重启、同号重交），旁边摆一个理想模型，每个动作之后对照模块内存和文件。
//
// 模型只凭测试自己知道的事实判对错，不读版本记录、不复用恢复的判断：哪些提交回过 200、外部什么时候怎么写了文件、哪些追加
// 成了哪些没成、改名有没有做成。按「字段」记：几个元素的文字、一个会删了又加回来的元素、白板标题、两个元素的先后（标题和先后
// 在同一个文档里，两边各改一个时要合并）。
// - memory：应该在模块内存里的值；base：磁盘上模块知道的值（它最后一次写出或看到的）。
// - 模块看到外部改动时按三方合并：外部改了的以文件为准，内存里也改过且两边不同的要有冲突记录。
// - 模块写了文件，文件必须就是 memory。
// - 重启时一般也按这条三方合并要求（内存里没写回的要在，外部的改动要在）。只有这几种情形按事实另算：
//   1. 改名做成了、标记没记上，外部换回写之前的字节：照样以文件为准，换回去的地方要记冲突。
//   2. 写回停在改名之前，外部换成了同样字节的新文件：按外部改动处理，打算写的那些以文件为准、记冲突。只刷新时间戳、
//      就地原样重写不算换过（还是那个文件），照旧补写。
//   3. 写回停在改名之前，外部改成了别的内容：打算写的那些可以照旧补写，也可以以文件为准、记冲突。
//   4. 改名做成了、标记没记上，外部整个换掉成别的内容：外部改回写之前的值的地方，认不认得出都行。
//   5. 版本记录缺了该有的东西（「打算写」、外部改动、冲突行没记上）：只要求回过成功的改动在文件里或冲突记录里，
//      外部写的新值（模块从没见过的）不被盖掉。
//
// 多数提交是按一块面板的采纳（改白板标题的除外，面板不许）：每次重启后和收尾时，面板列表上的采纳要和自己发过的提交对得上
// ——回过 200 的一次不少、先后照发的先后，列出来的每一次都能按编号查到同样的回执，没列出来的查不到；文件没载入时读到的也一样。
//
// `agent` 打开时再混进两个助手会话：读、带现在的文档哈希改（单文档的核对永远通过，只剩整份依据拦）、只新建、同号重交，
// 外加依据记录丢了（删掉、截断、挤掉一个会话、写不进盘、读不出来，然后重启）。要求：没有一次改动是在这个会话读过之后
// 内容又被别人改过的情况下写进去的，没读过的会话一次都改不成。判断只看测试自己记的「它上次读到什么、之后自己写了什么」。
import { createHash } from 'node:crypto';
import { readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileDir } from '../../plugin/lib/files.mjs';
import { boardFormat } from '../../plugin/lib/formats/board.mjs';
import { stateAt } from '../../plugin/lib/history.mjs';
import { MAX_ADOPTIONS, proposalsFor } from '../../plugin/lib/proposals.mjs';
import { RUNTIME_FILE, runtimeFor } from '../../plugin/lib/runtime.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { failRead, failRename, journal, linesOf } from './faults.mjs';
import { mockCoda, request, setup, workspaceOf } from './mock-coda.mjs';

const ELEMENTS = ['e3', 'e4', 'e5'];
const GONE = 'n1'; // 这个会删了又加回来（开头另加的，没有箭头连着）
const EXTRA = { id: GONE, type: 'text', x: 0, y: 900, text: '开头', size: 'medium', color: 'ink' };
const KEYS = [...ELEMENTS, GONE, 'title', 'order'];
const pathOf = (key) => (key === 'title' || key === 'order' ? 'board/meta' : `elements/${key}`);
const orderOf = (order) => (order.indexOf('e1') < order.indexOf('e2') ? 'ab' : 'ba');
function valueIn(documents, key) {
  if (key === 'title') return documents.get('board/meta').title;
  if (key === 'order') return orderOf(documents.get('board/meta').order);
  return documents.get(pathOf(key))?.text ?? null;
}
const fieldsOf = (documents) => Object.fromEntries(KEYS.map((key) => [key, valueIn(documents, key)]));
const fieldsOfText = (text) => fieldsOf(boardFormat.parse(text).documents);
const swapped = (order) => order.map((id) => (id === 'e1' ? 'e2' : id === 'e2' ? 'e1' : id));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const differing = (one, other) => KEYS.filter((key) => one[key] !== other[key]).map((key) => `${key}=${one[key]}≠${other[key]}`).join(' ');

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ACTIONS = [
  ['person', 20], ['commit', 12], ['flush', 12], ['flushRenameFails', 5], ['externalSeen', 8], ['externalUnseen', 8],
  ['externalRestore', 7], ['externalTouch', 5], ['restart', 14], ['resend', 3], ['fault', 8], ['tear', 14], ['dieBeforeRename', 6], ['dieBeforeMark', 6],
];
const FAULTS = ['writing', 'written', 'disk', 'batch', undefined]; // undefined：什么都追加不上
const AGENT_ACTIONS = [['agentRead', 14], ['agentWrite', 22], ['agentCreate', 7], ['agentResend', 4], ['loseBasis', 10]];
const SESSIONS = ['s1', 's2'];

export async function runSequence(seed, { agent = false, steps = agent ? 30 : 16 } = {}) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const chance = (p) => next() < p;
  const { workspace, state, file } = await setup();
  const host = mockCoda({ state, threads: Object.fromEntries(SESSIONS.map((session) => [session, workspaceOf(workspace)])) }).host;
  const opened = [];
  let env;
  const start = async () => {
    const buffer = createBuffer({ host, state, writeDelayMs: 1e9, idleMs: 1e9, heartbeatMs: 1e9, watchDelayMs: 1e9 });
    opened.push(buffer);
    const comments = createComments({ host, state, buffer });
    const handler = filesHandler(buffer, comments, state);
    env = { buffer, handler, comments };
    env.id = (await buffer.open({ session: 's1', path: 'board.board.json' })).id;
  };

  const trace = [];
  const violations = [];
  const stats = { restarts: 0, exact: 0, loose: 0, commits: 0, adoptions: 0, tears: 0, restoredAfterWrite: 0, restoredBeforeWrite: 0, unrecordable: 0, nudged: 0, agentModified: 0, agentRefused: 0, agentCreated: 0, lost: 0 };
  const sawBy = Object.fromEntries(SESSIONS.map((session) => [session, null])); // 这个会话读到的字段加上它之后自己写的；没读过为 null
  const agentOps = []; // 写成过的：{ session, writes, operation, version }
  const sent = []; // 按面板采纳的提交，按发的先后：{ operation, inputs, acked }
  let panel; // 那块面板的编号
  const fail = (message) => violations.push(`第 ${trace.length} 步 ${message}`);
  const required = []; // { key, mine, theirs?, unwritten（记不进去、还只在内存里）, lost（没记进去进程就停了） }
  const excused = []; // 可以记也可以不记的冲突
  const touched = new Set(); // 写过、还没写回的字段（改了又改回的也算）：外部再改它，记不记冲突都行
  const operations = [];
  const texts = [];
  const tornRanges = []; // 版本记录里只写进了一部分的那些字节：里面的冲突行不算记下了
  let counter = 0;
  let gone = false; // 进程停在半路、还没重启：这时只有外部在改文件，不拿它的内存对照
  let armed = null; // 下一步要注入的失败：{ type } 或 { tear: { skip, cut } }
  let watch;
  try {
    const board = JSON.parse(await readFile(file, 'utf8'));
    board.items.push(EXTRA);
    await writeFile(file, JSON.stringify(board));
    await start();
    const { id: thread } = await env.comments.create(env.id, { anchor: '', label: 'Whole board', location: {}, text: '调一调', session: 's1' });
    const controls = [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 1e6, step: 1, value: 0 }];
    panel = (await proposalsFor(env.buffer, state).add(env.id, { thread, item: null, session: 's1', panel: { title: '松紧', compute: '() => []', controls, presets: [] } })).id;
    const log = join(fileDir(state, env.id), 'ops.jsonl');
    watch = journal(log, file);
    const memory = fieldsOfText(await readFile(file, 'utf8'));
    let base = { ...memory };
    const seen = Object.fromEntries(KEYS.map((key) => [key, [memory[key]]])); // 用过的值，改回旧值时从里面挑
    texts.push(await readFile(file, 'utf8'));
    // 版本记录上一次确知磁盘之后，磁盘有过的值（stale）和内存有过的值（held）：记录缺东西时认错只会认到这些上。
    let stale;
    let held;
    const settle = () => {
      stale = Object.fromEntries(KEYS.map((key) => [key, new Set([base[key]])]));
      held = Object.fromEntries(KEYS.map((key) => [key, new Set([memory[key]])]));
    };
    settle();
    let lossy = false; // 版本记录缺了该有的东西
    let unmarked = null; // 改名做成了、标记还没记上：{ prev: 写之前的字节, prevFields, written: 写出的字段 }
    let stopped = null; // 记了「打算写」、没改名、也没撤：{ prev, intended: 打算写的字段 }
    let external = null; // 模块上次写出、并进来、重启之后，外部写过文件没有：null、'inplace'、'replace'
    let known = await readFile(file, 'utf8'); // 模块知道的磁盘字节（它最后一次写出或读到的）
    let previous = known; // 上一次写（或要写）之前磁盘上的字节

    const newValue = (key, prefix, current) => {
      if (key === 'order') return current === 'ab' ? 'ba' : 'ab';
      if (chance(0.3)) return pick(seen[key].filter((value) => value !== null));
      const value = `${prefix}${counter += 1}`;
      seen[key].push(value);
      return value;
    };
    const currentOrder = async () => (await env.buffer.snapshot(env.id)).documents.find(({ path }) => path === 'board/meta').data.order;
    // 一条模块写入：{ key, value, write }；value 为 null 是删掉。
    const writeOf = async (current) => {
      const key = pick(KEYS);
      if (key === GONE && current[GONE] !== null && chance(0.4)) return { key, value: null, write: { op: 'delete', path: pathOf(key) } };
      const value = newValue(key, 'w', current[key]);
      if (key === 'title') return { key, value, write: { op: 'update', path: 'board/meta', patch: { title: value } } };
      if (key === 'order') {
        const order = await currentOrder();
        return { key, value, write: { op: 'update', path: 'board/meta', patch: { order: orderOf(order) === value ? order : swapped(order) } } };
      }
      if (key === GONE && current[GONE] === null) {
        const { id, ...data } = EXTRA;
        return { key, value, write: { op: 'set', path: pathOf(key), data: { ...data, text: value } } };
      }
      return { key, value, write: { op: 'update', path: pathOf(key), patch: { text: value } } };
    };

    // 外部写文件：原地覆盖，或写到别处再改名换掉（新的文件身份）。
    const put = async (text, mode = chance(0.5) ? 'inplace' : 'replace') => {
      if (mode === 'inplace') await writeFile(file, text);
      else {
        await writeFile(`${file}.external`, text);
        await rename(`${file}.external`, file);
      }
      if (external !== 'replace') external = mode;
      return mode === 'inplace' ? '原地' : '整个换掉';
    };
    const editExternally = async () => {
      const board = JSON.parse(await readFile(file, 'utf8'));
      for (let n = chance(0.3) ? 2 : 1; n > 0; n -= 1) {
        const key = pick(KEYS);
        const at = board.items.findIndex((one) => one.id === key);
        if (key === 'title') board.title = newValue(key, 'x');
        else if (key === 'order') {
          const [a, b] = ['e1', 'e2'].map((id) => board.items.findIndex((one) => one.id === id));
          if (a >= 0 && b >= 0) [board.items[a], board.items[b]] = [board.items[b], board.items[a]];
        } else if (at < 0) {
          if (key === GONE) board.items.push({ ...EXTRA, text: newValue(key, 'x') });
        } else if (key === GONE && chance(0.4)) board.items.splice(at, 1);
        else board.items[at].text = newValue(key, 'x');
      }
      return put(JSON.stringify(board));
    };

    // 模块看到了外部改动（`theirs`：它看到的文件字段）：按理想的三方合并更新模型。
    const merge = (theirs) => {
      for (const key of KEYS) {
        if (theirs[key] === base[key]) continue;
        if (memory[key] !== base[key] && memory[key] !== theirs[key]) required.push({ key, mine: memory[key], theirs: theirs[key] });
        else if (touched.has(key)) excused.push({ key, mine: memory[key] });
        touched.delete(key);
        memory[key] = theirs[key];
        base[key] = theirs[key];
      }
    };
    const snapshotFields = async () => fieldsOf(new Map((await env.buffer.snapshot(env.id)).documents.map(({ path, data }) => [path, data])));
    // 冲突可能记内存里有过的任何一个值。
    const excuseAll = () => { for (const key of KEYS) for (const mine of new Set([memory[key], ...held[key]])) excused.push({ key, mine }); };

    // 重启之后模块的值 `now` 对不对（`fields`：重启时文件里的；`bytes`：那份字节）。对的话让模型跟上。
    const afterRestart = (now, fields, bytes) => {
      const changed = (key) => fields[key] !== base[key];
      const restored = !lossy && unmarked !== null && bytes === unmarked.prev;
      // 停在改名之前、字节还是那时的：换过文件才算外部改动，原地动过（时间戳、原样重写）就是没改。
      const rewritten = !lossy && stopped !== null && bytes === stopped.prev && external === 'replace';
      const ambiguous = stopped !== null && (lossy || bytes !== stopped.prev) && external !== null;
      const swappedOut = unmarked !== null && !restored && external === 'replace';
      const loose = lossy || ambiguous || swappedOut;
      stats[loose ? 'loose' : 'exact'] += 1;
      if (restored) stats.restoredAfterWrite += 1;
      if (stopped?.nudged && !rewritten && bytes === stopped.prev) stats.nudged += 1; // 只动过时间戳，照旧补写
      if (rewritten) stats.restoredBeforeWrite += 1;
      if (loose || unmarked !== null || stopped !== null) excuseAll();
      for (const key of KEYS) {
        const pending = memory[key] !== base[key];
        const intended = stopped !== null && stopped.intended[key] !== base[key]; // 停在改名之前的那次打算改它
        const allowed = new Set([changed(key) ? fields[key] : memory[key]]);
        let demand = null; // 必须有的冲突记录
        if (rewritten && intended) {
          allowed.clear();
          allowed.add(fields[key]);
          if (memory[key] !== fields[key]) demand = { key, mine: memory[key], theirs: fields[key] };
        } else if (restored && changed(key)) {
          if (memory[key] !== fields[key]) demand = { key, mine: memory[key], theirs: fields[key] };
        }
        if (ambiguous && intended) {
          allowed.add(fields[key]);
          if (fields[key] === stopped.intended[key]) allowed.add(memory[key]);
        }
        if (swappedOut && changed(key) && fields[key] === unmarked.prevFields[key]) allowed.add(memory[key]);
        if (lossy && (!changed(key) || stale[key].has(fields[key]))) {
          // 模块认错了底：可能以为文件里是它自己以前的样子，重放记录里的内容盖上去。
          allowed.add(fields[key]);
          for (const value of [...held[key], ...stale[key]]) allowed.add(value);
        }
        if (!allowed.has(now[key])) {
          fail(`重启后 ${key}=${now[key]} 不对（文件里 ${fields[key]}，内存应有 ${memory[key]}，磁盘原来 ${base[key]}，可以是 ${[...allowed].join('/')}）`);
        }
        if (now[key] !== memory[key] && pending && now[key] === fields[key]) demand ??= { key, mine: memory[key], theirs: fields[key] };
        else if (now[key] !== memory[key] && pending) demand ??= { key, mine: memory[key] };
        // 停在改名之前又拿不准的：打算写的被文件盖掉时，冲突里记的是记录里最新的值。
        if (demand) required.push(demand);
        excused.push({ key, mine: memory[key] });
        memory[key] = now[key];
        base[key] = fields[key];
      }
    };

    const checkAdoptions = async (handler) => {
      const get = async (path) => {
        const reply = await request(handler, 'GET', `/files/${env.id}/${path}`);
        return { status: reply.status, body: await reply.json() };
      };
      const list = await get('proposals');
      if (list.status !== 200 || list.body.proposals.length !== 1) return fail(`面板列表读不出来：${list.status} ${JSON.stringify(list.body).slice(0, 200)}`);
      const { adopted } = list.body.proposals[0];
      const recorded = []; // 按编号查得到的（回过 200 的一定要查得到；没回成的可能记上了）
      for (const one of sent) {
        const { status, body } = await get(`operations/${one.operation}`);
        if (status === 200) recorded.push({ operation: body.operation, version: body.version, at: body.at, inputs: body.inputs });
        else if (one.acked) fail(`${one.operation} 回过 200，按编号查是 ${status}`);
      }
      const want = JSON.stringify(recorded.slice(-MAX_ADOPTIONS));
      if (JSON.stringify(adopted) !== want) fail(`面板上的采纳和回执不一致：${JSON.stringify(adopted.map((one) => one.operation))} ≠ ${want.slice(0, 400)}`);
    };

    // 做一个动作并对照模型。run 回答成功写进去的字段（在看到外部改动之后生效）。
    const step = async (kind, run) => {
      const before = await readFile(file, 'utf8');
      const fields = fieldsOfText(before);
      const outside = KEYS.filter((key) => fields[key] !== base[key]);
      const renamed = watch.state.renamed;
      const knownBefore = known; // 这一步开头模块知道的字节：「打算写」记的写之前就是它
      const fault = armed;
      armed = null;
      watch.state.accepted.length = 0;
      watch.state.rejected.length = 0;
      watch.state.torn = null;
      watch.state.fail = fault?.type !== undefined || (fault && !fault.tear) ? { type: fault.type } : null;
      watch.state.tear = fault?.tear ? { ...fault.tear } : null;
      let accepted = [];
      try {
        accepted = (await run()) ?? [];
      } catch (error) {
        if (!watch.state.dead) throw error;
      } finally {
        watch.state.fail = null;
        watch.state.tear = null;
      }
      const { dead, torn } = watch.state;
      const after = await readFile(file, 'utf8');
      const wrote = watch.state.renamed > renamed;
      const lines = watch.state.accepted.flatMap(linesOf);
      // 没记成的行。写了一半就停的那次追加整次不算，等于停在它之前，版本记录没有因此缺东西（缺了就是要查的缺陷）。
      const lost = watch.state.rejected.filter((text) => !(torn && !torn.full && text === torn.text)).flatMap(linesOf);
      if (torn) {
        stats.tears += 1;
        if (!torn.full) tornRanges.push([torn.at, torn.at + torn.kept]);
      }

      let problem = null;
      let meta = null;
      if (!dead && !gone) {
        problem = (await env.buffer.snapshot(env.id)).problem?.code ?? null;
        meta = JSON.parse(await readFile(join(fileDir(state, env.id), 'meta.json'), 'utf8'));
      }
      if (kind === 'restart' && (!dead || wrote)) {
        // 重启时停在半路：改名做成了的话，写出去的就是它的判断。
        const now = dead ? fieldsOfText(after) : await snapshotFields();
        afterRestart(now, fields, before);
        known = before;
      } else if (kind !== 'external' && outside.length > 0 && !gone
        // 停在半路的那一步：外部改动并进来并记上了（停在之后的追加上），模型也跟着并。
        && (dead ? lines.some((line) => line.type === 'disk' && Object.keys(line.changes).length > 0) : kind !== 'restart' && (wrote || meta.hash === sha(before)))) {
        merge(fields);
        known = before;
      }
      // 模块读到过的字节（包括只改了格式、内容没变的改写）：它合并完记进 meta.json。
      if (kind !== 'external' && !dead && meta.hash === sha(after)) known = after;
      for (const { key, value } of accepted) {
        memory[key] = value;
        touched.add(key);
      }
      if (wrote) {
        const written = fieldsOfText(after);
        if (differing(written, memory) !== '') fail(`写出的文件和应该的不一样：${differing(written, memory)}`);
        previous = before;
        unmarked = { prev: before, prevFields: fields, written, hash: sha(after) };
        stopped = null;
        external = null;
        known = after;
        base = written;
        touched.clear();
        texts.push(after);
      }
      // 照记上的和没记上的行更新「版本记录知道什么」。
      const intent = lines.some((line) => line.type === 'writing');
      if (intent && !wrote) {
        previous = after;
        stopped = { prev: knownBefore, intended: { ...memory } };
        external = after === knownBefore ? null : 'inplace'; // 「打算写」记的是这时的文件，之前换没换过不相干
      }
      for (const line of lines) {
        // 补记的标记：那次写出记上了，之后外部再改过文件也一样。
        if (line.type === 'written' && line.hash === unmarked?.hash) unmarked = null;
        if (line.type === 'written' && line.hash === sha(after)) {
          unmarked = null;
          if (!intent) stopped = null;
        }
        if (line.type === 'disk') {
          stopped = null;
          if (Object.keys(line.changes).length > 0) {
            unmarked = null;
            external = null;
          }
        }
      }
      if (lost.some((line) => line.type === 'writing' || (line.type === 'disk' && Object.keys(line.changes).length > 0) || line.type === 'conflict' || (line.type === undefined && line.actor === 'external'))) lossy = true;
      if (kind === 'restart' && !dead) external = null;
      // 冲突记录只在「记不进去、进程就停了」时才许缺：记不进去时记着，之后在同一个进程里记进去了就照样要有。
      if (dead || kind === 'restart') for (const need of required) need.lost ||= need.unwritten;
      if (dead || gone) return;
      if (problem === 'log_failed') for (const need of required) need.unwritten = true;
      else for (const need of required) need.unwritten = false;
      for (const key of KEYS) {
        stale[key].add(base[key]);
        held[key].add(memory[key]);
      }
      // 记上了和文件一样的标记、这一步什么都没丢：版本记录又知道全部了。
      if (lost.length === 0 && problem !== 'log_failed' && lines.some((line) => line.type === 'written' && line.hash === sha(after)) && differing(memory, base) === '') {
        lossy = false;
        unmarked = null;
        stopped = null;
        settle();
      }
      const now = await snapshotFields();
      if (differing(now, memory) !== '') {
        fail(`模块内存和应该的不一样：${differing(now, memory)}`);
        Object.assign(memory, now); // 之后的步骤照实际的接着查
      }
    };

    // 助手的一次写（`change` 同 writeOf，带现在的文档哈希；null 是新建）。写进去了就对照它读过的内容。
    const agentStep = async (session, choose) => {
      // 外部改动先并进来，模型跟上，下面的「写之前」才是准的。注入的失败留给写那一步。
      const fault = armed;
      armed = null;
      await step('read', async () => { trace.push('模块读到'); await env.buffer.snapshot(env.id, { checkDisk: true }); });
      armed = fault;
      if (watch.state.dead) return;
      await step('write', async () => {
        const before = await snapshotFields();
        const change = await choose(before);
        const { documents } = await env.buffer.snapshot(env.id);
        const hash = documents.find((doc) => doc.path === change.write.path)?.sha256 ?? null;
        const writes = [{ ...change.write, ifMatch: hash }];
        const operation = `a${counter += 1}`;
        const label = `${session} ${hash === null ? '新建' : '改'} ${change.key}=${change.value}`;
        // 写进去了（回了话，或只是没来得及回话）：读过之后别人改过的话，这次就是按旧依据写的。
        const took = async () => {
          const saw = sawBy[session];
          if (hash !== null) {
            stats.agentModified += 1;
            if (saw === null) fail(`${session} 没读过就改了已有内容`);
            else {
              const now = await snapshotFields();
              const moved = KEYS.filter((key) => saw[key] !== before[key] || (key !== change.key && saw[key] !== now[key]));
              if (moved.length > 0) fail(`${session} 按旧依据写进去了：${moved.map((key) => `${key} 读到的是 ${saw[key]}，写的时候是 ${before[key]}`).join('；')}`);
            }
          } else stats.agentCreated += 1;
          if (saw !== null) sawBy[session] = { ...saw, [change.key]: change.value };
          return [change];
        };
        try {
          const { receipt } = await env.comments.agentWrite(env.id, writes, { session, operation });
          trace.push(`${label} → ${receipt.version}`);
          agentOps.push({ session, writes, operation, version: receipt.version });
          return await took();
        } catch (error) {
          trace.push(`${label} → ${error.code ?? error.message}`);
          if (error.code === 'stale' || error.code === 'conflict') {
            stats.agentRefused += 1;
            return [];
          }
          if (error.code === 'log_failed') return tornFull() ? took() : [];
          throw error;
        }
      });
    };

    // 写一半就停的那次追加其实整段写进去了、里面就有这次写的那一批：那它是记下了的，只是没来得及回话。
    const tornFull = () => watch.state.torn?.full === true && linesOf(watch.state.torn.text).some((line) => line.type === undefined && line.actor !== 'external');
    const actions = {
      person: () => step('write', async () => {
        const { key, value, write } = await writeOf(memory);
        trace.push(`人写 ${key}=${value}`);
        try {
          await env.buffer.write(env.id, [write], { actor: 'person' });
        } catch (error) {
          if (error.code !== 'log_failed') throw error;
          return tornFull() ? [{ key, value }] : [];
        }
        return [{ key, value }];
      }),
      commit: () => step('write', async () => {
        const first = await writeOf(memory);
        const changes = [first];
        if (chance(0.4)) {
          const second = await writeOf(memory);
          if (second.key !== first.key) changes.push(second);
        }
        const { version, log } = await env.buffer.snapshot(env.id);
        const body = { basis: { kind: 'artifact', version, ...(log ? { log } : {}) }, operation: `op${counter += 1}`, writes: changes.map((one) => one.write) };
        // 按编号定要不要带面板，不用随机数：加这一项之前的种子排出的动作序列不变。
        const adoption = counter % 4 !== 0 && changes.every((one) => one.key !== 'title') ? { operation: body.operation, inputs: { gap: counter }, acked: false } : null;
        if (adoption) {
          Object.assign(body, { proposal: panel, inputs: adoption.inputs });
          sent.push(adoption);
        }
        const reply = await request(env.handler, 'POST', `/files/${env.id}/commit`, body);
        trace.push(`提交 ${changes.map((one) => `${one.key}=${one.value}`)} → ${reply.status}`);
        if (reply.status !== 200) return tornFull() ? changes : [];
        stats.commits += 1;
        if (adoption) {
          adoption.acked = true;
          stats.adoptions += 1;
        }
        operations.push({ body, receipt: await reply.json(), changes });
        return changes;
      }),
      flush: () => step('write', async () => {
        trace.push('写回');
        await env.buffer.flush(env.id);
      }),
      flushRenameFails: () => step('write', async () => {
        trace.push('写回（改名失败）');
        const restore = failRename(file);
        try {
          await env.buffer.flush(env.id);
        } finally {
          restore();
        }
      }),
      externalSeen: async () => {
        const fault = armed;
        armed = null;
        await step('external', async () => { const how = await editExternally(); trace.push(`外部${how}改 ${differing(fieldsOfText(await readFile(file, 'utf8')), base)}`); });
        armed = fault;
        await step('read', async () => {
          trace.push('模块读到');
          await env.buffer.snapshot(env.id, { checkDisk: true });
        });
      },
      externalUnseen: () => step('external', async () => { const how = await editExternally(); trace.push(`外部${how}改（没读到） ${differing(fieldsOfText(await readFile(file, 'utf8')), base)}`); }),
      externalRestore: () => step('external', async () => {
        const back = chance(0.6);
        const text = back ? previous : pick(texts);
        const how = await put(text);
        trace.push(`外部${how}换回${back ? '上一次写之前的' : '以前的某一份'}字节`);
      }),
      // 内容不动：只刷新时间戳，或就地原样重写。还是原来那个文件。
      externalTouch: () => step('external', async () => {
        const rewrite = chance(0.5);
        if (rewrite) await writeFile(file, await readFile(file));
        const later = new Date(Date.now() + 60_000 + (counter += 1) * 1000);
        await utimes(file, later, later);
        trace.push(rewrite ? '外部原地原样重写' : '外部只刷新时间戳');
        if (stopped) stopped.nudged = true;
      }),
      restart: async () => {
        await step('restart', async () => {
          trace.push(armed ? '退出重启（重启时注入失败）' : '退出重启');
          stats.restarts += 1;
          await start();
        });
        if (watch.state.dead) {
          watch.state.dead = false;
          await actions.restart();
        } else await checkAdoptions(env.handler);
      },
      resend: async () => {
        if (operations.length === 0) return;
        const { body, receipt } = pick(operations);
        await step('write', async () => {
          trace.push(`重交 ${body.operation}`);
          const reply = await request(env.handler, 'POST', `/files/${env.id}/commit`, body);
          const again = await reply.json();
          if (!watch.state.dead && (reply.status !== 200 || again.version !== receipt.version)) fail(`重交回执不对：${reply.status} ${again.version} ≠ ${receipt.version}`);
        });
      },
      // 某一次追加按任意字节写一半就停，然后重启。
      tear: async () => {
        const which = pick(['person', 'commit', 'flush', 'externalSeen', 'externalSeen', 'externalSeen', 'restart']);
        if (which !== 'person' && chance(0.6)) await actions.person(); // 有没写回的
        const where = next();
        const at = next();
        const cut = (bytes) => {
          const ends = [...bytes.keys()].filter((i) => bytes[i] === 10).map((i) => i + 1); // 每一行的末尾
          if (where < 0.1) return 0;
          if (where < 0.2) return bytes.length;
          const end = ends[Math.floor(at * ends.length)];
          if (where < 0.45) return end;
          if (where < 0.55) return end - 1; // 只差换行
          if (where < 0.75) return Math.max(0, bytes.length - 1 - Math.floor(at * 80)); // 最后一行中间
          return Math.floor(at * bytes.length);
        };
        armed = { tear: { skip: chance(0.7) ? 0 : 1, cut } };
        trace.push(`下一步第 ${armed.tear.skip + 1} 次追加写一半就停`);
        await actions[which]();
        if (which !== 'restart') {
          const stoppedThere = watch.state.dead;
          watch.state.dead = false;
          if (stoppedThere) {
            gone = true;
            if (chance(0.4)) await actions[pick(['externalUnseen', 'externalRestore'])]();
            gone = false;
            await actions.restart();
          }
        }
      },
      // 两种「在两步之间退出」：记了「打算写」没改名；改名成功没记标记。退出期间外部多半还写了文件。
      dieBeforeRename: async () => {
        await actions.person();
        armed = { type: 'disk' };
        await step('write', async () => {
          trace.push('写回停在改名之前');
          const restore = failRename(file);
          try {
            await env.buffer.flush(env.id);
          } finally {
            restore();
          }
        });
        if (chance(0.4)) await actions.person(); // 停住之后、退出之前又写了一笔
        if (chance(0.7)) await actions[pick(['externalUnseen', 'externalRestore', 'externalRestore', 'externalRestore', 'externalTouch', 'externalTouch'])]();
        await actions.restart();
      },
      dieBeforeMark: async () => {
        await actions.person(); // 有东西可写回
        armed = { type: 'written' };
        await step('write', async () => {
          trace.push('写回停在记标记之前');
          await env.buffer.flush(env.id);
        });
        if (chance(0.7)) await actions[pick(['externalUnseen', 'externalRestore', 'externalRestore', 'externalRestore', 'externalTouch', 'externalTouch'])]();
        await actions.restart();
      },
      fault: async () => {
        armed = { type: pick(FAULTS) };
        trace.push(`下一步 ${armed.type ?? '全部'} 追加失败`);
      },
      agentRead: async (session = pick(SESSIONS)) => {
        await step('read', async () => {
          trace.push(`${session} 读`);
          const { documents } = await runtimeFor(env.buffer, state).snapshot(env.id, { session });
          sawBy[session] = fieldsOf(new Map(documents.map(({ path, data }) => [path, data])));
        });
      },
      // 多半照规矩先读再改，中间偶尔插进人的写入。
      agentWrite: async () => {
        const session = pick(SESSIONS);
        if (chance(0.6)) {
          await actions.agentRead(session);
          if (chance(0.25)) await actions.person();
        }
        await agentStep(session, writeOf);
      },
      // 只新建：会删了又加回来的那个元素，先由人删掉。
      agentCreate: async (session = pick(SESSIONS)) => {
        if (memory[GONE] !== null) {
          await step('write', async () => {
            trace.push(`人删 ${GONE}`);
            try {
              await env.buffer.write(env.id, [{ op: 'delete', path: pathOf(GONE) }], { actor: 'person' });
            } catch (error) {
              if (error.code !== 'log_failed') throw error;
              return tornFull() ? [{ key: GONE, value: null }] : [];
            }
            return [{ key: GONE, value: null }];
          });
          if (watch.state.dead) return;
        }
        await agentStep(session, async () => {
          const { id, ...data } = EXTRA;
          const value = newValue(GONE, 'c', null);
          return { key: GONE, value, write: { op: 'set', path: pathOf(GONE), data: { ...data, text: value } } };
        });
      },
      agentResend: async () => {
        if (agentOps.length === 0) return;
        const { session, writes, operation, version } = pick(agentOps);
        await step('write', async () => {
          trace.push(`${session} 重交 ${operation}`);
          try {
            const { receipt } = await env.comments.agentWrite(env.id, writes, { session, operation });
            if (receipt.version !== version) fail(`助手重交回执不对：${receipt.version} ≠ ${version}`);
          } catch (error) {
            if (error.code !== 'log_failed') throw error;
          }
        });
      },
      // 依据记录丢了：盘上动手脚（或那段时间写不进、读不出），再重启丢掉内存里的。
      loseBasis: async () => {
        const record = join(fileDir(state, env.id), RUNTIME_FILE);
        const how = pick(['删掉', '截断', '挤掉一个会话', '写不进盘', '读不出来']);
        const session = pick(SESSIONS);
        if (chance(0.7)) await actions.agentRead(session); // 丢之前多半读过
        const text = await readFile(record, 'utf8').catch(() => null);
        stats.lost += 1;
        trace.push(`依据记录${how}`);
        if (how === '删掉') await rm(record, { force: true });
        else if (how === '截断' && text !== null) await writeFile(record, text.slice(0, Math.floor(next() * text.length)));
        else if (how === '挤掉一个会话' && text !== null) {
          // 之前可能已经截断过：那就本来当没有。
          const stored = await Promise.resolve().then(() => JSON.parse(text)).catch(() => null);
          if (stored) {
            delete stored.sessions[session];
            await writeFile(record, JSON.stringify(stored));
          }
        } else if (how === '写不进盘') {
          const restore = failRename(record);
          try {
            await actions.agentRead(session);
          } finally {
            restore();
          }
        }
        if (how === '读不出来') {
          const restore = failRead(record);
          try {
            await actions.restart();
            await actions.agentCreate(session);
          } finally {
            restore();
          }
        } else await actions.restart();
        // 丢了之后多半有人改了别处，助手接着按原来读到的改。
        if (chance(0.7)) await actions.person();
        if (chance(0.5)) await actions.agentCreate(session);
        if (chance(0.4)) await actions.agentResend();
        await agentStep(session, writeOf);
      },
    };
    const mix = agent ? [...ACTIONS, ...AGENT_ACTIONS] : ACTIONS;
    const total = mix.reduce((sum, [, weight]) => sum + weight, 0);
    for (let i = 0; i < steps; i += 1) {
      let roll = next() * total;
      const [name] = mix.find(([, weight]) => (roll -= weight) < 0);
      await actions[name]();
    }

    // 收尾：不再有失败，重启、写回；再载入一次什么都不该变；每个提交过的编号重交。
    armed = null;
    await actions.restart();
    await actions.flush();
    const settled = await readFile(file, 'utf8');
    const logged = await readFile(log, 'utf8');
    await actions.restart();
    await actions.flush();
    if ((await readFile(file, 'utf8')) !== settled || (await readFile(log, 'utf8')) !== logged) fail('再载入一次又改了东西');
    if (differing(fieldsOfText(settled), memory) !== '') fail(`最后文件里不是应该的：${differing(fieldsOfText(settled), memory)}`);
    await checkAdoptions(env.handler);
    // 文件没载入时读到的也一样。
    const cold = createBuffer({ host, state, writeDelayMs: 1e9, idleMs: 1e9, heartbeatMs: 1e9, watchDelayMs: 1e9 });
    opened.push(cold);
    await checkAdoptions(filesHandler(cold, createComments({ host, state, buffer: cold }), state));
    if (cold.loaded().length > 0) fail('读面板列表把文件载入了');
    for (const { body, receipt, changes } of operations) {
      const reply = await request(env.handler, 'POST', `/files/${env.id}/commit`, body);
      const again = await reply.json();
      if (reply.status !== 200 || again.version !== receipt.version) fail(`${body.operation} 重交回执不对：${reply.status} ${again.version} ≠ ${receipt.version}`);
      const documents = await stateAt(state, env.id, receipt.version);
      for (const { key, value } of changes) if (valueIn(documents, key) !== value) fail(`${body.operation} 回执的第 ${receipt.version} 版读出来 ${key}=${valueIn(documents, key)}，提交的是 ${value}`);
    }
    // 冲突记录：该有的都有，不该有的没有。只写进了一部分的追加里的冲突行不算。
    const conflicts = []; // 每条记录 → 它里面不一样的字段
    let offset = 0;
    for (const row of (await readFile(log)).toString('latin1').split('\n')) {
      const at = offset;
      offset += row.length + 1;
      if (tornRanges.some(([from, to]) => at >= from && at < to)) continue;
      let line;
      try {
        line = JSON.parse(Buffer.from(row, 'latin1').toString('utf8'));
      } catch {
        continue;
      }
      if (line.type !== 'conflict') continue;
      if (line.id !== null) conflicts.push({ meta: false, entries: [{ key: line.id, mine: line.mine?.text ?? null, theirs: line.theirs?.text ?? null }] });
      else {
        conflicts.push({
          meta: true, // board/meta 的冲突也可能是两边都动了元素顺序
          entries: [{ key: 'title', mine: line.mine?.title, theirs: line.theirs?.title }, { key: 'order', mine: line.mine && orderOf(line.mine.order), theirs: line.theirs && orderOf(line.theirs.order) }],
        });
      }
    }
    for (const need of required) {
      if (conflicts.some(({ entries }) => entries.some((one) => one.key === need.key && one.mine === need.mine && (need.theirs === undefined || one.theirs === need.theirs)))) continue;
      if (need.lost || need.unwritten) stats.unrecordable += 1;
      else fail(`少了冲突记录：${need.key} 没写进去的 ${need.mine}，文件里 ${need.theirs ?? '（旧值）'}`);
    }
    for (const { meta, entries } of conflicts) {
      if (meta) continue;
      const [one] = entries;
      if (required.some((need) => need.key === one.key && need.mine === one.mine) || excused.some((other) => other.key === one.key && other.mine === one.mine)) continue;
      fail(`多出的冲突记录：${one.key} 没写进去的 ${one.mine}，文件里 ${one.theirs}`);
    }
  } catch (error) {
    fail(`抛错：${error.stack}`);
  } finally {
    watch?.restore();
    // 被丢下的进程不能再写：先把目录删掉，再关（关停会尝试写回，这时只会失败）。关停可能又建出目录，再删一遍：
    // 随机测试要跑成千上万组，系统临时目录里不能留东西。
    const clean = () => Promise.all([workspace, state].map((dir) => rm(dir, { recursive: true, force: true })));
    await clean();
    await Promise.all(opened.map((buffer) => buffer.close().catch(() => {})));
    await clean();
  }
  return { seed, violations, trace, stats };
}

/** 依次跑 [from, from + count) 这些种子。 */
export async function runSeeds(from, count, options) {
  const failed = [];
  const stats = {};
  for (let seed = from; seed < from + count; seed += 1) {
    const result = await runSequence(seed, options);
    for (const [name, value] of Object.entries(result.stats)) stats[name] = (stats[name] ?? 0) + value;
    if (result.violations.length > 0) failed.push(result);
  }
  return { failed, stats };
}
