// layers 能力（OA 契约之外，我们加的）：一张图的图层。形状见 runtime/src/capabilities.ts 的 LayersCapability。
// - 编辑器看到的 = 模块那边的（快照、事件流）盖上这一页做了、还没从事件流回来的。撤销、重做算不出会变成什么样，等回执。
// - 动作走 /act，不走 /write：一次送一个，照做的先后。没做成（unavailable、没听到准话）用同一个写入编号再送，直到有准话；外面正在换图的（conflict）隔一秒再来，最多三次。
//   图在外面换过、要动的那层没了：这一步不做，后面排着的也都是照旧样子做的，一起放下，取一份快照，说一句。别的不收只放下这一个。
// - 「撤」那一栈的名字（stack）这一页开一次起一个，跟着每个动作交。撤、重做的下一步是什么由模块说（回执带着，载入、重连、别处换了图时另取）。
// - 这一版不认识的文档（更新的插件写的）：只留画布和原图给人看，不能改。
import { inOrder } from '../link.mjs';
import { SERVICE, call, failureOf } from '../service.mjs';
import { placedComments } from './text-comments.mjs';

const RETRY_MS = [250, 500, 1000, 2000, 5000];
const CONFLICT_MS = 1000;
const CONFLICTS = 3;
const ACT_MS = 10_000;
const LAYER = 'layers/';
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

/**
 * `code`：{ doc, core }（lib/image/ 那两份，调的一方动态载入）；`report(event)`：报给外壳（editor-sync、快照）；`fetchOf(key, signal)`：取一块的字节（测试换掉它）；
 * `timing`：重送的等待（测试给短的）。回答 { capability, take(event), close(), comments(能力) }。
 */
export function connectLayers({ id, session, link, code, report = () => {}, ask = call, fetchOf, page = `p-${random()}`, timing: { retryMs = RETRY_MS, conflictMs = CONFLICT_MS, actMs = ACT_MS } = {} }) {
  const base = `files/files/${id}`;
  const stack = `s-${random()}`;
  const halt = new AbortController();
  let there = new Map(); // 路径 → 文档：模块那边的
  let position = null; // 它在事件流里的位置 { epoch, seq }
  let version = null;
  let ready = false;
  let problem = null;
  const landed = new Map(); // 写成了、事件流还没到那里的：路径 → { data, epoch, seq }
  const queue = []; // 还没有准话的动作，排在最前的那个在路上：{ action, writeId, ahead, done }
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
      one.ahead = ahead(one.action, now, code.doc);
      for (const [path, data] of Object.entries(one.ahead ?? {})) put(path, data);
    }
    if (now.size !== docs.size || [...now].some(([path, data]) => docs.get(path) !== data && JSON.stringify(docs.get(path)) !== JSON.stringify(data))) docs = now;
  }
  const tell = (event = {}) => {
    rebuild();
    for (const listener of [...listeners]) listener(event);
  };
  const synced = () => report({ type: 'editor-sync', pending: queue.length, parked: [] });
  const settle = () => {
    for (const [path, at] of landed) if (position && (at.epoch === position.epoch ? at.seq <= position.seq : !link.ahead())) landed.delete(path);
  };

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
    if (pumping) return;
    pumping = true;
    for (let failures = 0, conflicts = 0; queue.length > 0 && !stopped;) {
      const [one] = queue;
      // `src` 是动手那一刻画着的那张：以后外面换了图，这一步就不做。
      const body = { session, origin: page, writeId: one.writeId, stack, src: one.src, ...one.action };
      let receipt;
      try {
        receipt = await ask(`${base}/act`, body, { signal: halt.signal, limit: actMs });
      } catch (error) {
        if (stopped) break;
        const unheard = error.code === 'unavailable' || error.unknown;
        if (unheard || (error.code === 'conflict' && conflicts++ < CONFLICTS)) {
          await wait(unheard ? retryMs[Math.min(failures++, retryMs.length - 1)] : conflictMs);
          wake = null;
          continue;
        }
        const swapped = error.code === 'stale' || error.code === 'missing_document';
        const dropped = queue.splice(0, swapped ? queue.length : 1);
        failures = conflicts = 0;
        if (swapped) void refresh();
        synced();
        tell({ said: error.message });
        for (const each of dropped) each.done(null);
        continue;
      }
      failures = conflicts = 0;
      queue.shift();
      for (const [path, data] of Object.entries(receipt.documents)) landed.set(path, { data, epoch: receipt.epoch, seq: receipt.seq });
      asked += 1; // 这之前问的不算了
      if (receipt.steps) steps = receipt.steps;
      settle();
      synced();
      tell();
      one.done({ version: receipt.version, ...(receipt.undone ? { undone: receipt.undone } : {}) });
    }
    pumping = false;
  }

  function take(raw) {
    for (const event of link.take(raw)) {
      if (event.type === 'snapshot') {
        if (fresh(event)) problem = event.problem;
        if (!event.turned && event.seq < position?.seq) continue;
        there = new Map(event.documents.map(({ path, data }) => [path, data]));
        version = Number.isInteger(event.version) ? event.version : null;
        ready = true;
        void refreshSteps();
      } else if (event.type === 'change') {
        if (event.seq <= position?.seq) continue;
        there = new Map(there);
        for (const [path, data] of Object.entries(event.changes)) data === null ? there.delete(path) : there.set(path, data);
        if (Number.isInteger(event.version)) version = event.version;
        if (event.actor === 'external') void refreshSteps();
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
      tell();
    }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    halt.abort(new Error('这份文件关了'));
    wake?.();
    for (const one of queue.splice(0)) one.done(null);
  }

  const bytesOf = fetchOf ?? (async (key, signal) => {
    const response = await fetch(`${SERVICE}${base}/matter/${key}`, { signal });
    if (!response.ok) throw await failureOf(response);
    return new Uint8Array(await response.arrayBuffer());
  });
  const srcOf = () => (docs.get('canvas')?.src ?? '').slice(0, 16);

  const capability = {
    ready: () => ready,
    docs: () => docs,
    version: () => version,
    readOnly: () => (newer ? { message: NEWER, saveAs: false } : problem?.code === 'read_only' ? { message: problem.message, saveAs: problem.saveAs === true } : null),
    steps: () => steps,
    act: (action) => new Promise((done) => {
      if (stopped || capability.readOnly()) return done(null);
      queue.push({ action, writeId: `${page}-${count += 1}`, src: docs.get('canvas')?.src, done });
      synced();
      tell();
      pump();
    }),
    made: (body, { signal } = {}) => ask(`${base}/made`, body, { signal: signal ?? halt.signal }),
    bytes: (key, { signal } = {}) => bytesOf(key, signal ?? halt.signal),
    saveAs: () => ask(`${base}/save-as`, { session }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    page,
    code,
  };
  return {
    capability, take,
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
