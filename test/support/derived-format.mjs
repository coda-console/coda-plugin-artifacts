// 假的「成品」格式（只在测试里用）：工作目录里的 .fake.pic 是照图层算出来的，从文件读不回图层。
// - 文件：外面的图是「PIC」开头、「END」结尾的随便什么字节；画出来的也是，中间写着一眼看得出的几行（paint）。平图再画一遍和原来的字节不一样。
// - 文档：canvas { w, h }；layers/<id> 一层一份 { kind, at（先后，字符串，排得进中间）, group?, hidden?, color?, key?, spot?, text?, around? }；cursor 只在内存里。
// - 藏起来的层不进画面：改它，画出来是同一份字节。
// 出图由 desk 管：可以拖着（hold / go）、失败（fail）、停在半路（写了一半就不动了，由 hold 'half' 给）。
import { createHash } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { stepMembers, tooBig } from './derived-steps.mjs';

export const EXTENSION = '.fake.pic';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 外面来的一张图。 */
export const photo = (what) => Buffer.from(`PIC\n${what}\nEND`);

/** 笨办法：这些图层画出来是什么字节。产品怎么存、怎么认都不看。 */
export function paint(documents) {
  const docs = documents instanceof Map ? documents : new Map(Object.entries(documents));
  const layers = [...docs].filter(([path, data]) => path.startsWith('layers/') && !data.hidden)
    .sort(([a, x], [b, y]) => (x.at < y.at ? -1 : x.at > y.at ? 1 : a < b ? -1 : 1))
    .map(([, { kind, color = '', key = '', group = '', spot, text }]) => `${group}/${kind} ${color}${key}${spot ? ` ${spot}` : ''}${text ? ` ${JSON.stringify(text)}` : ''}`);
  const { w, h } = docs.get('canvas') ?? { w: 0, h: 0 };
  return Buffer.from(`PIC\npainted ${w}x${h}\n${layers.join('\n')}\nEND`);
}
export const pixelsOf = (bytes) => sha(`pixels of ${bytes}`);

/** 假格式怎么算出一张图：核对原料，再画。 */
async function painted(documents, source) {
  for (const { key } of documents.values()) if (key && sha(await readFile(await source(key))) !== key) throw new Error(`原料坏了：${key}`);
  const bytes = paint(documents);
  return { bytes, pixels: pixelsOf(bytes) };
}

/** 一张出图的台子。`calls`：每次出图开始时的文档；`held`：现在拖着的。`compute`：怎么从文档算出 { bytes, pixels }，不给就照假格式画。 */
export function createDesk(compute = painted) {
  const desk = {
    calls: [], held: [], mode: null, failing: 0, running: 0, most: 0,
    /** 往后的出图拖着：'start' 一开始就停，'half' 写了一半停，'whole' 写全了才停（这时叫停已经晚了，照样交得出图）。 */
    hold(mode = 'start', { deferAbort = false } = {}) {
      Object.assign(desk, { mode, deferAbort });
    },
    /** 放掉拖着的（和往后的）。`error`：让拖着的那几次失败。 */
    go(error) {
      desk.mode = null;
      for (const { resolve, reject } of desk.held.splice(0)) error ? reject(error) : resolve();
    },
    /** 往后 `times` 次出图失败。 */
    fail: (times = Infinity) => { desk.failing = times; },
  };
  const pause = async (signal) => {
    const wait = Promise.withResolvers();
    const stop = () => wait.reject(signal.reason);
    desk.held.push(wait);
    if (!desk.deferAbort) signal?.addEventListener('abort', stop, { once: true });
    try {
      signal?.throwIfAborted();
      await wait.promise;
      signal?.throwIfAborted();
    } finally {
      signal?.removeEventListener('abort', stop);
      const index = desk.held.indexOf(wait);
      if (index >= 0) desk.held.splice(index, 1);
    }
  };
  desk.render = async (documents, { to, source, signal }) => {
    desk.calls.push(documents);
    desk.running += 1;
    desk.most = Math.max(desk.most, desk.running);
    try {
      if (desk.mode === 'start') await pause(signal);
      if (desk.failing > 0) {
        desk.failing -= 1;
        throw new Error('算不出来');
      }
      const { bytes, pixels } = await compute(documents, source, signal);
      const half = bytes.length >> 1;
      await writeFile(to, bytes.subarray(0, half));
      if (desk.mode === 'half') await pause(signal);
      await appendFile(to, bytes.subarray(half));
      const back = await readFile(to);
      if (!back.equals(bytes)) throw new Error('写出去的和算出来的不一样');
      if (desk.mode === 'whole') await pause();
      return { hash: sha(back), pixels };
    } finally {
      desk.running -= 1;
    }
  };
  return desk;
}

/** `untouched`：没动过的原图写回时放回原样那份字节（和真的图片一样）；不给的照旧画一遍。 */
export function derivedFormat(desk = createDesk(), { flags = () => ({}), edition, roomFor, lighter, busy, untouched = false } = {}) {
  const usualPath = (path) => path === 'canvas' || path === 'cursor' || /^layers\/[a-z0-9]+$/.test(path);
  const known = (path, data) => usualPath(path) && (path !== 'canvas' || (data.revision !== 2 && typeof data.w === 'number')) && !Object.hasOwn(data, 'future')
    && data.kind !== 'future' && data.adjust?.type !== 'future' && data.area?.type !== 'future';

  const seen = new Map(); // 原图编号 → 认它认出来的那几份

  return Object.freeze({
    name: 'pic',
    extensions: [EXTENSION],
    typed: [EXTENSION],
    labels: { file: '图片', entity: '图层', persistedPaths: 'canvas、layers/<编号>', at: '位置', atMany: '位置' },
    limits: { entities: 200, documentBytes: 65_536 },
    derived: true,
    roomFor,
    lighter,
    busy,
    decode: (bytes) => bytes,
    isPath: (path) => usualPath(path) || (edition === 'new' && path === 'future/extra'),
    ...(edition === 'old' && { newer: (entries) => entries.some(({ path, before, after }) => !usualPath(path) || [before, after].some((data) => data != null && !known(path, data))) }),
    isPersisted: (path) => path !== 'cursor',
    entityId: (path) => (path.startsWith('layers/') ? path.slice(7) : null),
    countEntities: (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/')).length,
    parse(bytes) {
      const text = bytes.toString();
      if (!text.startsWith('PIC\n') || !text.endsWith('\nEND')) throw new BufferError('bad_file', '不是一张完整的图');
      const documents = new Map([['canvas', { w: text.length, h: 1 }], ['layers/base', { kind: 'photo', at: 'm', key: sha(bytes) }]]);
      seen.set(sha(bytes), new Map(documents));
      return { documents, context: undefined, ...flags(bytes) };
    },
    /** 和认那张原图认出来的一模一样。用着哪张（baseOf）在 derived-steps.mjs。 */
    ...(untouched && { untouched: (documents) => isDeepStrictEqual(documents, seen.get(documents.get('layers/base')?.key)) }),
    serialize() {
      throw new Error('成品不走这条');
    },
    pieces: (data) => (typeof data.key === 'string' ? [data.key] : []),
    render: desk.render,
    validate: (path, data) => (path.startsWith('layers/') && (typeof data.kind !== 'string' || typeof data.at !== 'string') ? `${path}：要有 kind 和 at` : tooBig(data)),
    ...stepMembers,
    merge: () => null,
    mergeIncoming: (path, current, incoming) => incoming,
    summarize: (changes) => ({ layers: changes.length }),
    normalize: () => new Map(),
    versionForAgent: (documents) => ({ layers: Object.fromEntries(documents) }),
    compareForAgent: (before, after) => ({ before: Object.fromEntries(before), after: Object.fromEntries(after) }),
    // 批注锚在一层上，带着画布上的位置：那一层没了就留着位置。
    readPlace: ([{ location }]) => ({ anchor: '', label: location.layer, location }),
    tell: (location) => (location?.layer && !location.gone
      ? { docs: [`layers/${location.layer}`], moves: true, path: ['layers', location.layer] }
      : { docs: [], moves: true, ...(location?.gone ? { gone: true, note: `大约在（${location.x}, ${location.y}）` } : { whole: true, path: [] }) }),
    follow: (location, { path, before, after }) => {
      const mine = !location.gone && path === `layers/${location.layer}`;
      return mine && after === null ? { location: { ...location, gone: true }, touched: true, gone: true } : { location, touched: mine && before !== undefined };
    },
    describeAnchor: ({ location }) => (location.gone ? `原来那层没了，大约在这儿（${location.x}, ${location.y}）` : `图层 ${location.layer}`),
    editHint: '',
  });
}
