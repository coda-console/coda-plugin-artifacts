// layers 能力（OA 契约之外，我们加的）：一张图的图层。形状见 runtime/src/capabilities.ts 的 LayersCapability。
// 交一步、撤销重做、连不上和没送到的留底、撞了重来是公用的一半，在 acts.mjs；这里是图片自己的：
// - 动手那一刻看得出变成什么样（ahead），这一版认不认得（lib/image/doc.mjs 的 known），没做成的几步怎么给人看（leftOf），全部用词。
// - 这一版不认识的文档（更新的插件写的）：只留画布和原图给人看，不能改。
// - 原料一片片传上去、算一块取一块、另存、点一下圈上的那个大件；批注的位置怎么存（places）。
import { asBytes, asJson, call, exchange, orUnsure } from '../service.mjs';
import { connectActs } from './acts.mjs';
import { connectModel } from './model.mjs';
import { placedComments } from './text-comments.mjs';

const RETRY_MS = [250, 500, 1000, 2000, 5000];
const ACT_MS = 10_000;
// 别的来回最多等多久：交一片、算一块或取一块、另存整张。都比模块自己的时限长（lib/image/desk.mjs），超时由它说；这里管的是没人回答的，到点按没听到准话算。
const LIMITS = { slice: 60_000, block: 120_000, copy: 300_000 };
const LAYER = 'layers/';
const SLICE = 1024 * 1024;
const TRIES = 6;
const WORDS = Object.freeze({
  swapped: '图在外面换过，之前的撤销用不上了，要回去看旧版本',
  stopped: '这张图已经停止同步，这一步没做',
  already: '别处已经改成这样了，这一步没有可撤的',
  notDone: '这一步没做成',
  log: '图片',
  unfinished: (names) => `${names.map((name) => `「${name}」`).join('、')}没传完，页面就关了，要的话再放一次`,
});
const NEWER = '这张图是更新的版本改过的，更新插件以后才能接着改';
const UNSURE_COPY = '没听到回音，存没存成说不准，到文件夹里看一眼';

const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 动手那一刻就看得出变成什么样的：路径 → 新的文档（null 是没了）；说不准的回答 null。`docs` 是现在画着的那一份。 */
export function ahead(action, docs, { placesOver, framed, shifted, circled, plainAdjust }) {
  /** 调色收成存着的写法，和模块写下的一个字不差。 */
  const plain = (data) => (data.adjust ? { ...data, adjust: plainAdjust(data.adjust) } : data);
  if (action.do === 'frame') return { frame: framed(docs.get('frame'), action.set) };
  const path = LAYER + action.layer;
  const layer = docs.get(path);
  /** 放到哪一层的紧上面，和模块同一个算法；让开的几层一起换。 */
  const over = (data) => {
    const places = placesOver(docs, action.layer, action.after);
    return places && Object.fromEntries([...places].map(([one, place]) => [one, { ...(one === path ? data : docs.get(one)), place }]));
  };
  /** 别的都改完了再填：圈着谁、那一刻什么样，和模块填的一样；圈不了的照写的先画，模块会说。 */
  const ring = (data, old) => {
    const one = circled(new Map([...docs, [path, data]]), data.area, old, action.layer);
    return typeof one === 'string' ? data : { ...data, area: one };
  };
  if (action.do === 'add') {
    const { fit, ...data } = action.data;
    // 放进哪个框要照原图的比例算，由模块定；位置没有的先不画。
    return fit ? null : over(plain({ ...(data.area ? ring(data) : data), by: 'person' }));
  }
  if (!layer) return null;
  if (action.do === 'move') return { [path]: { ...layer, at: action.to } };
  if (action.do === 'remove') return { [path]: null };
  if (action.do === 'hide') {
    const { hidden, ...rest } = layer;
    return { [path]: action.hidden ? { ...rest, hidden: true } : rest };
  }
  if (action.do === 'order') return over(layer);
  if (action.do === 'set') {
    const next = structuredClone(layer);
    for (const [item, value] of Object.entries(action.set)) {
      const keys = item.split('.');
      const last = keys.pop();
      const holder = keys.reduce((one, key) => (one[key] ??= {}), next);
      if (value === null || (item === 'area.invert' && value === false)) delete holder[last];
      else holder[last] = value;
    }
    const moved = plain(action.offset ? shifted(next, action.offset) : next);
    return { [path]: isObject(action.set.area) && isObject(moved.area) ? ring(moved, layer.area) : moved };
  }
  return null;
}

/**
 * `code`：{ doc, core, scene, frame, warp, base, items, area }（lib/image/ 那几份，调的一方动态载入）；`report(event)`：报给外壳（editor-sync、write-end、快照）；`ask`、`raw`：service.mjs 的 call、exchange（测试换掉它们）；
 * `unsent`：留底的那一格；`timing`：重送的等待、各种时限（测试给短的）。
 * 回答 { capability, take(event), close(), comments(能力), stack, again() }：`stack` 给采纳、恢复的请求带上，做成了叫 `again` 重问下一步撤什么。
 */
export function connectLayers({ id, session, link, code, report, ask = call, raw = exchange, unsent, page = `p-${random()}`, timing: { retryMs = RETRY_MS, conflictMs, actMs = ACT_MS, settleMs, limits = LIMITS } = {} }) {
  const base = `files/files/${id}`;
  let newer = false; // 有这一版不认识的
  let pick = null;
  const acts = connectActs({
    id, session, link, page, report, ask, unsent, kind: 'image', stackKey: `ca-image-stack:${JSON.stringify([session, id])}`, words: WORDS, leftOf, timing: { retryMs, conflictMs, actMs, settleMs },
    baseOf: (docs) => docs.get('canvas')?.src,
    ahead: (action, docs) => ahead(action, docs, code.doc),
    docs(now) {
      newer = [...now].some(([path, data]) => !code.doc.known(path, data));
      if (newer) for (const path of [...now.keys()]) if (path !== 'canvas' && path !== `${LAYER}photo`) now.delete(path);
    },
    refusal: () => capability.readOnly(),
    hear: (event) => pick.take(event),
  });
  pick = connectModel({ name: 'pick', signal: acts.signal, ask, raw, retryMs, limits: { act: actMs, slice: limits.slice } });

  const bytesAt = (path, signal = acts.signal) => raw(path, undefined, { signal, limit: limits.block, read: asBytes });
  /** 一片片交上去；没听到回答的那一片照模块说的「现在到哪了」接着来。 */
  async function upload(blob, { as } = {}) {
    const name = `${random()}${random()}`;
    for (let at = 0, tries = 0; ;) {
      const end = Math.min(blob.size, at + SLICE);
      try {
        const answer = await raw(`${base}/matter?upload=${name}&at=${at}${end === blob.size ? '&done=1' : ''}${as ? `&as=${as}` : ''}`, blob.slice(at, end), { signal: acts.signal, limit: limits.slice, read: asJson });
        if (answer.key) return answer;
        if (answer.at === at && ++tries >= TRIES) throw Object.assign(new Error('这张图没传上去，再放一次试试'), { code: 'unavailable' });
        if (answer.at !== at) tries = 0;
        at = answer.at;
      } catch (error) {
        if (acts.signal.aborted || !error.unknown || ++tries >= TRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryMs[Math.min(tries, retryMs.length - 1)]));
      }
    }
  }
  const srcOf = () => (acts.docs().get('canvas')?.src ?? '').slice(0, 16);

  const capability = {
    ready: acts.ready,
    docs: acts.docs,
    version: acts.version,
    readOnly: () => (newer ? { message: NEWER, saveAs: false } : acts.problem()?.code === 'read_only' ? { message: acts.problem().message, saveAs: acts.problem().saveAs === true } : null),
    steps: acts.steps,
    act: (action) => new Promise((done) => acts.submit(action, done)),
    inHand: acts.inHand,
    made: (body, { signal = acts.signal } = {}) => ask(`${base}/made`, body, { signal, limit: limits.block }),
    bytes: (key, { signal } = {}) => bytesAt(`${base}/matter/${key}`, signal),
    upload,
    font: (path) => bytesAt(`files/fonts/${path}`),
    caughtUp: acts.caughtUp,
    settled: acts.settled,
    saveAs: () => ask(`${base}/save-as`, { session }, { limit: limits.copy }).catch((error) => {
      throw orUnsure(error, UNSURE_COPY);
    }),
    onChange: acts.onChange,
    pick: pick.capability,
    page,
    code,
  };
  return {
    capability, take: acts.take, stack: acts.stack,
    again: acts.again,
    comments: (comments) => placedComments(comments, places(srcOf)),
    close() {
      acts.stop();
      pick.close();
    },
  };
}

/** 没做成的几步给人看：几处，写了哪些字。同一层的只留最后的。 */
function leftOf(steps) {
  const words = new Map();
  for (const { key, body, coming } of steps) {
    const layer = body?.do === 'frame' ? '' : body?.layer ?? key; // 裁剪算一处
    const text = coming ? `「${coming}」这张图（没传完）` : body.data?.text?.t ?? body.set?.['text.t'];
    if (text !== undefined || !words.has(layer)) words.set(layer, text ?? null);
  }
  return { count: words.size, words: [...words.values()].filter(Boolean) };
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
