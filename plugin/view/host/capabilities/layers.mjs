// layers 能力（OA 契约之外，我们加的）：一张图的图层。形状见 runtime/src/capabilities.ts 的 LayersCapability。
// - 编辑器看到的 = 模块那边的（快照、事件流）盖上这一页做了、还没从事件流回来的。撤销、重做算不出会变成什么样，等回执。
// - 动作走 /act，不走 /write：一次送一个，照做的先后。没做成（unavailable、没听到准话）用同一个写入编号再送，直到有准话；外面正在换图的（conflict）隔一秒再来，最多三次。
//   图在外面换过、要动的那层没了：这一步不做，后面排着的也都是照旧样子做的，一起放下，取一份快照，说一句。别的不收只放下这一个。
// - 没有准话的动作一直在留底里（../unsent.mjs，连交出去的那一份原样记着）：页面没了、宿主停了，下次打开时排在最前接着交，编号不变，做过的模块认得出。
//   上次留下的没做成，只放下它自己那一串，不牵连这一页新做的。
// - 「撤」那一栈的名字（stack）按会话和文件记在同一格留底里，重开以后还撤得了。撤、重做的下一步是什么由模块说（回执带着，载入、重连、采纳、恢复、别处换了图时另取）。
//   图在外面换过，栈就空了：原来撤得了的说一句。
// - 第一次改之前要说的那句（快照的 note）：这张图头一回改（人的、助手的都算）时说一次。以后还要不要说由模块定：改过的快照里就没有了。
// - 这一版不认识的文档（更新的插件写的）：只留画布和原图给人看，不能改。
import { inOrder } from '../link.mjs';
import { SERVICE, call, failureOf } from '../service.mjs';
import { unsent as pageUnsent } from '../unsent.mjs';
import { placedComments } from './text-comments.mjs';

const RETRY_MS = [250, 500, 1000, 2000, 5000];
const CONFLICT_MS = 1000;
const CONFLICTS = 3;
const ACT_MS = 10_000;
const LAYER = 'layers/';
const SLICE = 1024 * 1024;
const TRIES = 6;
const SWAPPED = '图在外面换过，之前的撤销用不上了，要回去看旧版本';
const NEWER = '这张图是更新的版本改过的，更新插件以后才能接着改';

const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 动手那一刻就看得出变成什么样的：路径 → 新的文档（null 是没了）；说不准的回答 null。`docs` 是现在画着的那一份。 */
export function ahead(action, docs, { between, layersOf }) {
  const path = LAYER + action.layer;
  const layer = docs.get(path);
  if (action.do === 'add') {
    const all = layersOf(docs);
    const at = action.after === undefined ? all.length - 1 : all.findIndex(({ id }) => id === action.after);
    const { fit, ...data } = action.data;
    const photo = docs.get(`${LAYER}photo`);
    // 人圈的一块圈的是原图，和模块填的一样。
    if (data.area && photo) data.area = { ...data.area, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: photo.px } }] };
    // 放进哪个框要照原图的比例算，由模块定；位置没有的先不画。
    return fit ? null : { [path]: { ...data, by: 'person', place: { in: null, ord: between(all[at].place.ord, all[at + 1]?.place.ord ?? null) } } };
  }
  if (!layer) return null;
  if (action.do === 'move') return { [path]: { ...layer, at: action.to } };
  if (action.do === 'remove') return { [path]: null };
  if (action.do === 'hide') {
    const { hidden, ...rest } = layer;
    return { [path]: action.hidden ? { ...rest, hidden: true } : rest };
  }
  if (action.do === 'order') {
    const all = layersOf(docs).filter(({ id }) => id !== action.layer);
    const at = all.findIndex(({ id }) => id === action.after);
    return at < 0 ? null : { [path]: { ...layer, place: { in: null, ord: between(all[at].place.ord, all[at + 1]?.place.ord ?? null) } } };
  }
  if (action.do === 'set') {
    const next = structuredClone(layer);
    for (const [item, value] of Object.entries(action.set)) {
      const keys = item.split('.');
      const last = keys.pop();
      const holder = keys.reduce((one, key) => (one[key] ??= {}), next);
      if (value === null) delete holder[last];
      else holder[last] = value;
    }
    return { [path]: next };
  }
  return null;
}

async function fetchRaw(path, body, signal) {
  let response;
  try {
    response = await fetch(SERVICE + path, { ...(body === undefined ? {} : { method: 'POST', body }), signal });
  } catch (error) {
    throw Object.assign(new Error('连不上插件', { cause: error }), { code: 'unavailable', unknown: true });
  }
  if (!response.ok) throw await failureOf(response);
  return response;
}

/**
 * `code`：{ doc, core }（lib/image/ 那两份，调的一方动态载入）；`report(event)`：报给外壳（editor-sync、快照）；`raw(路径, 请求体, signal)`：一次不是 JSON 的来回，回答 Response（测试换掉它）；
 * `unsent`：留底的那一格；`timing`：重送的等待（测试给短的）。
 * 回答 { capability, take(event), close(), comments(能力), stack, again() }：`stack` 给采纳、恢复的请求带上，做成了叫 `again` 重问下一步撤什么。
 */
export function connectLayers({ id, session, link, code, report = () => {}, ask = call, raw = fetchRaw, unsent = pageUnsent, page = `p-${random()}`, timing: { retryMs = RETRY_MS, conflictMs = CONFLICT_MS, actMs = ACT_MS } = {} }) {
  const base = `files/files/${id}`;
  const named = `ca-image-stack:${JSON.stringify([session, id])}`;
  const kept = unsent.words.all().find(([key]) => key === named)?.[1];
  const stack = kept ?? `s-${random()}${random()}`;
  const halt = new AbortController();
  let there = new Map(); // 路径 → 文档：模块那边的
  let position = null; // 它在事件流里的位置 { epoch, seq }
  let version = null;
  let ready = false;
  let problem = null;
  const landed = new Map(); // 写成了、事件流还没到那里的：路径 → { data, epoch, seq }
  const queue = []; // 还没有准话的动作，排在最前的那个在路上：{ body（交出去的整份）, n（这一页的第几个）, ahead, done, left（上次留下的哪一条） }
  let note = null; // 第一次改之前要说的
  let recovered = false; // 上次留下的排好了
  let docs = there;
  let newer = false; // 有这一版不认识的
  let steps = { undo: null, redo: null };
  let asked = 0; // 问过几回「下一步撤什么」：晚到的旧回答不算
  let count = 0;
  let pumping = false;
  let wake = null;
  let stopped = false;
  const listeners = new Set();
  const fresh = inOrder();

  /** 现在画着的那一份；没变还是同一个对象。 */
  function rebuild() {
    const now = new Map(there);
    const put = (path, data) => void (data === null ? now.delete(path) : now.set(path, data));
    for (const [path, { data }] of landed) put(path, data);
    newer = [...now].some(([path, data]) => !code.doc.known(path, data));
    if (newer) for (const path of [...now.keys()]) if (path !== 'canvas' && path !== `${LAYER}photo`) now.delete(path);
    for (const one of queue) {
      one.ahead = one.body.src === now.get('canvas')?.src ? ahead(one.body, now, code.doc) : null;
      for (const [path, data] of Object.entries(one.ahead ?? {})) put(path, data);
    }
    if (now.size !== docs.size || [...now].some(([path, data]) => docs.get(path) !== data && JSON.stringify(docs.get(path)) !== JSON.stringify(data))) docs = now;
  }
  const tell = (event = {}) => {
    rebuild();
    for (const listener of [...listeners]) listener(event);
  };
  const draft = unsent.keep(id, 'image', () => {
    const mine = queue.filter((one) => !one.left);
    return mine.length > 0 ? { prefix: `${page}-`, last: count, steps: mine.map(({ body, n }) => ({ key: body.writeId, after: n - 1, body })) } : null;
  });
  const synced = () => {
    draft.changed();
    report({ type: 'editor-sync', pending: queue.length, parked: [] });
  };
  const once = () => {
    const said = note;
    note = null;
    return said ? { said } : {};
  };
  const settle = () => {
    for (const [path, at] of landed) if (position && (at.epoch === position.epoch ? at.seq <= position.seq : !link.ahead())) landed.delete(path);
  };

  /** 上次留下的排到最前，交出去的还是原来那一份。同一页刚放一边的，等它在途的有了结果再看。 */
  async function recover() {
    await unsent.handed(id);
    if (stopped) return;
    const old = unsent.leftovers(id, 'image').flatMap((entry) => {
      const left = { entry, waiting: entry.steps.length, done: 0 };
      if (left.waiting === 0) unsent.settle(entry);
      if (entry.lost?.length > 0) unsent.tell({ id, restored: 0, lost: entry.lost.length });
      return entry.steps.map(({ body }) => ({ body: { ...body, session }, left, done: () => {} }));
    });
    recovered = true;
    queue.unshift(...old);
    if (old.length > 0) {
      synced();
      tell();
    }
    pump();
  }
  /** 有了准话。上次留下的那一串都有了，这一条底才清掉。 */
  function finish(one, receipt) {
    const { left } = one;
    if (left) {
      if (receipt) left.done += 1;
      left.waiting -= 1;
      if (left.waiting === 0) {
        unsent.settle(left.entry);
        unsent.tell({ id, restored: left.done, lost: 0 });
      }
    }
    one.done(receipt);
  }

  async function refreshSteps() {
    const mine = ++asked;
    const answer = await ask(`${base}/steps?stack=${stack}`, undefined, { signal: halt.signal, limit: actMs }).catch(() => null);
    if (stopped || !answer || mine !== asked) return;
    steps = { undo: answer.undo, redo: answer.redo };
    tell();
  }
  /** 照模块现在的重来：图在外面换过，事件多半还在路上。 */
  async function refresh() {
    const value = await ask(`${base}/snapshot`, undefined, { signal: halt.signal, limit: actMs }).catch(() => null);
    if (stopped || !value) return;
    const event = { type: 'snapshot', ...value };
    take(event);
    report(event);
  }
  const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  async function pump() {
    if (pumping || !recovered) return;
    pumping = true;
    for (let failures = 0, conflicts = 0; queue.length > 0 && !stopped;) {
      const [one] = queue;
      if (draft.dropped() && !one.left) break; // 人说了不要了
      let receipt;
      try {
        receipt = await ask(`${base}/act`, one.body, { signal: halt.signal, limit: actMs });
      } catch (error) {
        if (stopped) break;
        const unheard = error.code === 'unavailable' || error.unknown;
        if (unheard || (error.code === 'conflict' && conflicts++ < CONFLICTS)) {
          await wait(unheard ? retryMs[Math.min(failures++, retryMs.length - 1)] : conflictMs);
          wake = null;
          continue;
        }
        const swapped = error.code === 'stale' || error.code === 'missing_document';
        // 后面照着同一份旧样子做的也放下；上次留下的和这一页做的各算各的。
        const dropped = swapped ? queue.filter(({ body }) => body.src === one.body.src && body.origin === one.body.origin) : [one];
        for (const each of dropped) queue.splice(queue.indexOf(each), 1);
        failures = conflicts = 0;
        if (swapped || error.code === 'read_only') void refresh();
        synced();
        const odd = error.code === 'invalid' || error.code === 'missing_pieces'; // 不该发生的
        if (odd) console.error(`图片的一步没收：${one.body.do} ${one.body.layer ?? ''}：${error.message}`);
        tell({ said: odd ? '这一步没做成' : error.message });
        for (const each of dropped) finish(each, null);
        continue;
      }
      failures = conflicts = 0;
      queue.shift();
      for (const [path, data] of Object.entries(receipt.documents)) landed.set(path, { data, epoch: receipt.epoch, seq: receipt.seq });
      asked += 1; // 这之前问的不算了
      if (receipt.steps) steps = receipt.steps;
      settle();
      synced();
      tell(Object.keys(receipt.documents).length > 0 ? once() : {});
      finish(one, { version: receipt.version, ...(receipt.undone ? { undone: receipt.undone } : {}) });
    }
    pumping = false;
  }

  function take(raw) {
    for (const event of link.take(raw)) {
      const more = {};
      const src = there.get('canvas')?.src;
      if (event.type === 'snapshot') {
        if (fresh(event)) problem = event.problem;
        if (!event.turned && event.seq < position?.seq) continue;
        if (!ready) note = event.note ?? null;
        there = new Map(event.documents.map(({ path, data }) => [path, data]));
        version = Number.isInteger(event.version) ? event.version : null;
        if (!ready) void recover();
        ready = true;
        void refreshSteps();
      } else if (event.type === 'change') {
        if (event.seq <= position?.seq) continue;
        there = new Map(there);
        for (const [path, data] of Object.entries(event.changes)) data === null ? there.delete(path) : there.set(path, data);
        if (Number.isInteger(event.version)) version = event.version;
        // 同一份文件开在两处，用的是同一栈：那边做一步，这边的下一步也变了。
        if (event.actor === 'external' || (event.actor === 'person' && event.origin !== page)) void refreshSteps();
        if (event.actor === 'agent') Object.assign(more, once(), { agent: Object.keys(event.changes).filter((path) => event.changes[path] !== null) });
      } else if (event.type === 'status') {
        if (fresh(event)) problem = event.problem;
        tell();
        continue;
      } else {
        if (event.type === 'connection' && event.connected) {
          wake?.();
          if (ready) void refreshSteps();
        }
        if (event.type === 'gone') {
          stop();
          tell();
        }
        continue;
      }
      position = { epoch: event.epoch, seq: event.seq };
      settle();
      if (src !== undefined && there.get('canvas')?.src !== src) {
        if (steps.undo || steps.redo) more.said = SWAPPED;
        steps = { undo: null, redo: null };
      }
      tell(more);
    }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    halt.abort(new Error('这份文件关了'));
    wake?.();
    draft.release(); // 剩下的留给下次打开
    for (const one of queue.splice(0)) if (!one.left) one.done(null);
  }

  const bytesAt = async (path, signal = halt.signal) => new Uint8Array(await (await raw(path, undefined, signal)).arrayBuffer());
  /** 一片片交上去；没听到回答的那一片照模块说的「现在到哪了」接着来。 */
  async function upload(blob) {
    const name = `${random()}${random()}`;
    for (let at = 0, tries = 0; ;) {
      const end = Math.min(blob.size, at + SLICE);
      try {
        const answer = await (await raw(`${base}/matter?upload=${name}&at=${at}${end === blob.size ? '&done=1' : ''}`, blob.slice(at, end), halt.signal)).json();
        if (answer.key) return answer;
        if (answer.at === at && ++tries >= TRIES) throw Object.assign(new Error('这张图没传上去，再放一次试试'), { code: 'unavailable' });
        if (answer.at !== at) tries = 0;
        at = answer.at;
      } catch (error) {
        if (halt.signal.aborted || !error.unknown || ++tries >= TRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryMs[Math.min(tries, retryMs.length - 1)]));
      }
    }
  }
  const srcOf = () => (docs.get('canvas')?.src ?? '').slice(0, 16);

  const capability = {
    ready: () => ready,
    docs: () => docs,
    version: () => version,
    readOnly: () => (newer ? { message: NEWER, saveAs: false } : problem?.code === 'read_only' ? { message: problem.message, saveAs: problem.saveAs === true } : null),
    steps: () => steps,
    act: (action) => new Promise((done) => {
      if (stopped || capability.readOnly()) return done(null);
      if (count === 0 && !kept) unsent.words.write(named, stack);
      count += 1;
      // `src` 是动手那一刻画着的那张：以后外面换了图，这一步就不做。
      queue.push({ body: { session, origin: page, writeId: `${page}-${count}`, stack, src: docs.get('canvas')?.src, ...action }, n: count, done });
      synced();
      tell();
      pump();
    }),
    made: (body, { signal } = {}) => ask(`${base}/made`, body, { signal: signal ?? halt.signal }),
    bytes: (key, { signal } = {}) => bytesAt(`${base}/matter/${key}`, signal),
    upload,
    font: (path) => bytesAt(`files/fonts/${path}`),
    caughtUp: () => queue.length === 0 && landed.size === 0,
    settled: () => new Promise((done) => {
      let off = () => {};
      const look = () => {
        const over = stopped || capability.readOnly() !== null;
        if (!over && !capability.caughtUp()) return;
        off();
        done(!over);
      };
      off = capability.onChange(look);
      look();
    }),
    saveAs: () => ask(`${base}/save-as`, { session }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    page,
    code,
  };
  return {
    capability, take, stack,
    again: () => void refreshSteps(),
    comments: (comments) => placedComments(comments, places(srcOf)),
    close() {
      stop();
      listeners.clear();
    },
  };
}

const PLACE = ['layer', 'p', 'at', 'src', 'area', 'whole'];
const isPoint = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
/** 说得出在哪的：指着一层里一点，或圈着一块。 */
const placed = (location) => isObject(location) && typeof location.layer === 'string' && (location.p === undefined || isPoint(location.p));

/** 批注的位置在编辑器手里是一个字符串，空串是整张图（换算见 text-comments.mjs 的 placedComments）。`src()`：现在底图是哪一张，编号的前 16 位。 */
export const places = (src) => ({
  shown: (location) => (placed(location) ? JSON.stringify(Object.fromEntries(PLACE.filter((key) => location[key] !== undefined).map((key) => [key, location[key]]))) : ''),
  stored(anchor, location = {}) {
    const rest = Object.fromEntries(Object.entries(location).filter(([key]) => !PLACE.includes(key)));
    let place = null;
    try {
      place = JSON.parse(anchor);
    } catch {
      // 空串：整张图。
    }
    return { ...rest, ...(placed(place) ? place : { whole: true, src: src() }) };
  },
});
