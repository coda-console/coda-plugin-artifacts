// parts 能力（OA 契约之外，我们加的）：一份三维的零件表、原件的字节、three，和认件、写角度时刻的那几个函数。
// 形状见 runtime/src/capabilities.ts 的 PartsCapability。
// - 零件表就是模块的文档（model、parts/<节点号>），跟着快照和事件流走。人换色、挪：先画再交，交一步、撤销重做、连不上和没送到的留底是公用的一半（acts.mjs）；
//   这里只说动手那一刻变成什么样（和模块收这一笔的是同一个函数，lib/three-d/acts.mjs）、没做成的几步怎么给人看、全部用词。
// - 原件走大块内容那条路由，地址里就是内容的哈希，取过的浏览器自己记着。
// - three 从模块递的 /libs/ 取，几份脚本一起开始取，免得一层等一层；解码器由载入器用到才取。整个页面取一次。
import { act, baseOf, REPLACED } from '../../../lib/three-d/acts.mjs';
import { editsByPath, nowOf } from '../../../lib/three-d/edit.mjs';
import { scriptFailed } from '../editor-load.mjs';
import { said } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { call, failureOf, SERVICE, ServiceError } from '../service.mjs';
import { connectActs } from './acts.mjs';

const MODEL = 'model';
export const THREE = '0.188.0';
const CORE = 'build/three.module.js';
const JSM = 'examples/jsm/';
const ENTRIES = Object.freeze({ three: CORE, gltf: `${JSM}loaders/GLTFLoader.js`, draco: `${JSM}loaders/DRACOLoader.js`, ktx: `${JSM}loaders/KTX2Loader.js`, meshopt: `${JSM}libs/meshopt_decoder.module.js` });
/** 要取的脚本：上面几个入口和它们自己引的。和模块的名单（lib/libs.mjs）一致，测试核对。 */
export const SCRIPTS = Object.freeze([...Object.values(ENTRIES), 'build/three.core.js', ...[
  'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'utils/WorkerPool.js',
  'libs/ktx-parse.module.js', 'libs/zstddec.module.js', 'math/ColorSpaces.js',
].map((one) => JSM + one)]);
const NO_LIBS = '三维的库没取到，重新打开这份文件再试';

/** `load(地址)` 载入一个模块；测试换掉它。 */
export function loaderOf(load) {
  let loaded = null;
  return () => (loaded ??= (async () => {
    const all = await Promise.all(SCRIPTS.map((path) => load(`${SERVICE}files/libs/three/${THREE}/${path}`)));
    const of = (name) => all[SCRIPTS.indexOf(ENTRIES[name])];
    const draco = of('draco');
    return { three: of('three'), GLTFLoader: of('gltf').GLTFLoader, DRACOLoader: draco.DRACOLoader, DRACO_GLTF_CONFIG: draco.DRACO_GLTF_CONFIG, KTX2Loader: of('ktx').KTX2Loader, MeshoptDecoder: of('meshopt').MeshoptDecoder };
  })().catch((cause) => {
    loaded = null;
    // 没取到的模块这一页里再要也不会重取（editor-load.mjs）：下回点开先把页面换新。
    scriptFailed();
    throw Object.assign(said(NO_LIBS), { cause });
  }));
}
const libs = loaderOf((address) => import(address));

/** 回答的正文一段段收进一块，边收边说到了多少。不知道多大时 `total` 是 0。 */
async function bytesOf(response, progress) {
  const total = Number(response.headers.get('content-length')) || 0;
  let held = new Uint8Array(total || 1 << 16), got = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > held.length) {
      const more = new Uint8Array(Math.max(held.length * 2, got + value.length));
      more.set(held.subarray(0, got));
      held = more;
    }
    held.set(value, got);
    got += value.length;
    progress(got, total);
  }
  return got === held.length ? held.buffer : held.buffer.slice(0, got);
}

/** 公用那一半要的话。`file`：这种文件叫什么（格式说明的 words.file）。不给 notDone：模块不收的话都是写给人看的（放不回文件的是哪一件），照原话说。 */
const wordsOf = ({ file, one }) => Object.freeze({
  swapped: `${file}在外面换过，之前的步撤不了了`,
  stopped: `${one}已经停止同步，这一步没做`,
  already: '别处已经改成这样了，这一步没有可撤的',
  log: '三维',
  unfinished: (names) => `${names.join('、')}没做完，页面就关了`,
});

/** 动手那一刻变成什么样：路径 → 新的文档；说不准的（撤销、重做，那一件不在了）回答 null，等回执。 */
export function ahead(action, docs) {
  try {
    return Object.fromEntries(act(action, docs));
  } catch {
    return null;
  }
}

/** 没做成的几步给人看：几件（整个模型算一件）。没有打进去的字。 */
const leftOf = (steps) => ({ count: new Set(steps.flatMap(({ body }) => Object.keys(body?.set ?? {}))).size, words: [] });

const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');

/**
 * `code`：{ glb, parts, view, size, places }（lib/three-d/ 那几份，和跟批注的那一份 formats/three-d-places.mjs）。`link`：认纪元的那一处。
 * `report(event)`：报给外壳；`words`：格式说明的 words；`asks`：取原件用的 fetch；`panel`：可调面板上的话；`call`、`unsent`、`page`、`timing` 同 layers.mjs。测试换掉它们。
 * 回答 { capability, take(event), close(), stack, again() }：`stack` 给恢复的请求带上，做成了叫 `again` 重问下一步撤什么。
 */
export function connectParts({ id, session, link = createLink(), code, report, words = { file: '模型', one: '这个模型' }, ask = (...given) => fetch(...given), call: request = call, unsent, page = `p-${random()}`, timing, three = libs, panel = {} }) {
  const halt = new AbortController();
  const listeners = new Set();
  const acts = connectActs({
    id, session, link, page, report, unsent, timing, ask: request, baseOf, ahead, leftOf,
    kind: 'three-d', stackKey: `ca-model-stack:${JSON.stringify([session, id])}`, words: wordsOf(words),
    refusal: () => capability.readOnly(), follows: true,
  });

  // 表、版本、下一步撤什么、能不能改都没变，又没有要说的：编辑器不用重画。
  let shown = null;
  acts.onChange((event) => {
    const next = [acts.docs(), acts.version(), JSON.stringify(acts.steps()), capability.readOnly()?.message];
    if (Object.keys(event).length === 0 && shown?.every((one, i) => one === next[i])) return;
    shown = next;
    for (const listener of [...listeners]) listener(event);
  });

  // 编辑器拿到的是现在什么样（认的合上改的），改的另给一份；表没换就还是同一个对象。
  const seen = new WeakMap();
  const now = () => {
    const table = acts.docs();
    let made = seen.get(table);
    if (!made) seen.set(table, made = { table: nowOf(table), edits: editsByPath(table) });
    return made;
  };

  const capability = {
    ready: () => acts.docs().has(MODEL),
    table: () => now().table,
    edits: () => now().edits,
    docs: acts.docs,
    words: panel,
    replaced: REPLACED,
    caughtUp: acts.caughtUp,
    version: acts.version,
    readOnly: () => (acts.problem()?.code === 'read_only' ? { message: acts.problem().message } : null),
    act: acts.act,
    undo: acts.undo,
    redo: acts.redo,
    steps: acts.steps,
    // 没有在路上的就是了：只能看的那种，acts 的 settled 一律答 false。
    settled: async () => acts.caughtUp() || acts.settled(),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async matter(src, { signal, progress }) {
      const stop = AbortSignal.any([signal, halt.signal]);
      const lost = (cause) => (stop.aborted ? cause : Object.assign(new ServiceError('unavailable', '模型没取到：连不上插件'), { cause }));
      const response = await ask(`${SERVICE}files/files/${id}/matter/${src}`, { signal: stop }).catch((cause) => Promise.reject(lost(cause)));
      if (!response.ok) throw await failureOf(response);
      return bytesOf(response, progress).catch((cause) => Promise.reject(lost(cause)));
    },
    libs: () => three(),
    code,
  };

  return {
    capability,
    take: acts.take,
    stack: acts.stack,
    again: acts.again,
    close() {
      acts.stop();
      halt.abort();
      listeners.clear();
    },
  };
}
