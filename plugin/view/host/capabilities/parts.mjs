// parts 能力（OA 契约之外，我们加的）：一份三维的零件表、原件的字节、three，和认件、写角度时刻的那几个函数。
// 形状见 vendor/…/model-editor/src/host.ts 的 PartsCapability。
// - 零件表就是模块的文档（model、parts/<节点号>），跟着快照和事件流走；页面什么都不写。
// - 原件走大块内容那条路由，地址里就是内容的哈希，取过的浏览器自己记着。
// - three 从模块递的 /libs/ 取，几份脚本一起开始取，免得一层等一层；解码器由载入器用到才取。整个页面取一次。
import { equal } from '../../../lib/proposal/values.mjs';
import { editsByPath, nowOf } from '../../../lib/three-d/edit.mjs';
import { scriptFailed } from '../editor-load.mjs';
import { said } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { failureOf, SERVICE, ServiceError } from '../service.mjs';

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

/**
 * `code`：{ glb, parts, view, size, places }（lib/three-d/ 那几份，和跟批注的那一份 formats/three-d-places.mjs）。`link`：认纪元的那一处。`ask`：取原件用的 fetch，测试换掉它。
 * 回答 { capability, take(event), close() }。
 */
export function connectParts({ id, link = createLink(), code, ask = (...given) => fetch(...given), three = libs }) {
  const halt = new AbortController();
  const listeners = new Set();
  let table = new Map();
  let version = null;
  let seq = null;

  /** 没变就还是原来那一张。 */
  function put(next, number) {
    const same = next.size === table.size && [...next].every(([path, data]) => equal(table.get(path), data));
    if (same && number === version) return;
    if (!same) table = next;
    version = number;
    for (const listener of [...listeners]) listener();
  }
  function take(raw) {
    for (const event of link.take(raw)) {
      const number = Number.isInteger(event.version) ? event.version : null;
      if (event.type === 'snapshot') {
        if (!event.turned && event.seq < seq) continue;
        seq = event.seq;
        put(new Map(event.documents.map(({ path, data }) => [path, data])), number);
      } else if (event.type === 'change') {
        if (event.seq <= seq) continue;
        seq = event.seq;
        const next = new Map(table);
        for (const [path, data] of Object.entries(event.changes)) data === null ? next.delete(path) : next.set(path, data);
        put(next, number ?? version);
      }
    }
  }

  // 编辑器拿到的是现在什么样（认的合上改的），改的另给一份；表没换就还是同一个对象。
  const seen = new WeakMap();
  const now = () => {
    let made = seen.get(table);
    if (!made) seen.set(table, made = { table: nowOf(table), edits: editsByPath(table) });
    return made;
  };

  const capability = {
    ready: () => table.has(MODEL),
    table: () => now().table,
    edits: () => now().edits,
    version: () => version,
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
    take,
    close() {
      halt.abort();
      listeners.clear();
    },
  };
}
