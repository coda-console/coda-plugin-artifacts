// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 试验页的假宿主：装好 `window.openartifacts`，批注、版本都只在这一页里，重来就没了。零件表照模块的办法出：读原件，`readGlb` 加 `tableOf`。
const NONE = new Map();
const q = new URLSearchParams(location.search);
window.coda = { platform: q.get('platform') ?? 'mac' };
window.__codaArtifacts = {};
const [glb, parts, view, size] = await Promise.all(['glb', 'parts', 'view', 'size'].map((name) => import(`/lib/three-d/${name}.mjs`)));
const { threeDPlaces: places } = await import('/lib/formats/three-d-places.mjs');
const [shown, { compare }] = await Promise.all([import('/lib/three-d/shown.mjs'), import('/lib/three-d/compare.mjs')]);
const { base, scripts } = window.__libs;

function heard() {
  const all = new Set();
  return { tell: (...said) => [...all].forEach((one) => one(...said)), on: (one) => {
    all.add(one);
    return () => all.delete(one);
  } };
}

/* ---- 原件和版本 ---- */

const kept = new Map(); // 哈希 → 哪份文件
const versions = []; // { n, src, at, table }
let table = new Map();
const changed = heard();
const history = heard();
const hash = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((one) => one.toString(16).padStart(2, '0')).join('');
async function put(name) {
  const bytes = await (await fetch(`/files/${name}.glb`)).arrayBuffer();
  const src = await hash(bytes);
  const read = glb.readGlb(new Uint8Array(bytes));
  if (read.problem) throw new Error(read.problem);
  const before = table;
  table = parts.tableOf(read.json, { src });
  kept.set(src, name);
  versions.unshift({ n: versions.length + 1, src, at: new Date().toISOString(), table });
  // 批注跟着换：模块照 `follow` 做的那一步。
  if (before.size > 0) {
    const step = { path: 'model', before: before.get('model'), after: table.get('model'), documents: { before, after: table } };
    threads = threads.map((one) => (one.anchor === '' ? one : { ...one, anchor: JSON.stringify(places.follow(JSON.parse(one.anchor), step).location) }));
  }
  changed.tell();
  history.tell({ n: versions[0].n });
  talked.tell(threads);
}

let loaded = null;
const libs = () => (loaded ??= (async () => {
  // 十二份一起开始取，免得一层等一层。
  for (const name of scripts) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: base + name }));
  const jsm = `${base}examples/jsm/`;
  const [three, gltf, draco, ktx, meshopt] = await Promise.all([`${base}build/three.module.js`, `${jsm}loaders/GLTFLoader.js`, `${jsm}loaders/DRACOLoader.js`, `${jsm}loaders/KTX2Loader.js`, `${jsm}libs/meshopt_decoder.module.js`].map((path) => import(path)));
  return { three, GLTFLoader: gltf.GLTFLoader, DRACOLoader: draco.DRACOLoader, DRACO_GLTF_CONFIG: draco.DRACO_GLTF_CONFIG, KTX2Loader: ktx.KTX2Loader, MeshoptDecoder: meshopt.MeshoptDecoder };
})());

const model = {
  ready: () => table.size > 0,
  table: () => table,
  // 试验页只看：没有模块来收改动。
  edits: () => NONE,
  readOnly: () => ({ message: '试验页里不能改' }),
  act: async () => ({ done: null, why: '试验页里不能改' }),
  undo: async () => ({ done: null }),
  redo: async () => ({ done: null }),
  steps: () => ({ undo: null, redo: null }),
  version: () => versions[0]?.n ?? null,
  onChange: changed.on,
  async matter(src, { signal, progress }) {
    const name = kept.get(src);
    if (!name) throw new Error('那一版的模型没留着');
    const answer = await fetch(`/files/${name}.glb`, { signal });
    if (!answer.ok) throw new Error('那一版的模型没留着');
    const total = Number(answer.headers.get('content-length')) || 0;
    const pieces = [];
    let got = 0;
    for (const reader = answer.body.getReader();;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      got += value.length;
      progress(got, total);
    }
    const bytes = new Uint8Array(got);
    pieces.reduce((at, one) => {
      bytes.set(one, at);
      return at + one.length;
    }, 0);
    return bytes.buffer;
  },
  libs,
  code: { glb, parts, view, size, places, shown, compare, edit },
};

/* ---- 批注 ---- */

let threads = [];
let ids = 0;
const talked = heard();
const me = { kind: 'person', name: '我' };
const message = (text) => ({ id: `m${++ids}`, author: me, text, at: new Date().toISOString() });
const alter = (id, run) => {
  threads = threads.map((one) => (one.id === id ? run(one) : one));
  talked.tell(threads);
  return threads.find((one) => one.id === id);
};
const comments = {
  list: async () => threads,
  onChange: talked.on,
  async create({ anchor, label, text }) {
    const one = { id: `t${++ids}`, anchor, label, location: anchor ? JSON.parse(anchor) : {}, status: 'open', messages: [message(text)] };
    threads = [...threads, one];
    talked.tell(threads);
    return one;
  },
  reply: async (id, text) => alter(id, (one) => ({ ...one, status: 'open', messages: [...one.messages, message(text)] })),
  edit: async (id, which, text) => alter(id, (one) => ({ ...one, messages: one.messages.map((said) => (said.id === which ? { ...said, text } : said)) })),
  react: async (id) => alter(id, (one) => one),
  move: async (id, anchor) => alter(id, (one) => ({ ...one, anchor })),
  setResolved: async (id, on) => alter(id, (one) => ({ ...one, status: on ? 'resolved' : 'open' })),
  async remove(id) {
    threads = threads.filter((one) => one.id !== id);
    talked.tell(threads);
  },
  sendToAgent: async (id) => alter(id, (one) => ({ ...one, agent: { status: 'delivered' } })),
};

/* ---- 别的 ---- */

const about = heard();
let point = null;
let look = null;
const caps = {
  parts: model, comments,
  user: { me: async () => ({ id: 'me', name: '我', role: 'owner' }) },
  agent: { send: async () => ({}), status: async () => ({ available: true, name: '助手' }), onStatus: () => () => {} },
  history: {
    list: async () => ({ current: versions[0]?.n, canRestore: false, notices: [], versions: versions.map(({ n, at }) => ({ n, first: at, at, author: n === 1 ? { kind: 'system', id: 'external', name: '' } : { kind: 'agent', id: 'external', name: '别处' }, files: [] })) }),
    // 那一版整份的零件表：「和现在比」两边都拿记录里的。
    files: async (n) => Object.fromEntries([...versions.find((one) => one.n === n).table.keys()].map((path) => [`db/${path}`, {}])),
    async read(n, path) {
      const data = versions.find((one) => one.n === n).table.get(path.slice('db/'.length));
      if (data === undefined) throw new Error('没有这一份');
      return JSON.stringify(data);
    },
    onChange: history.on,
  },
  focus: {
    watch(ask) {
      look = ask;
      return { moved() {}, pressed() {}, stop() {} };
    },
    stayed: () => undefined, // 试验页不记上次停在哪
    point: () => point,
    onChange: about.on,
    clear() {
      point = null;
      about.tell();
    },
  },
  file: { get: () => ({ name: q.get('name') ?? q.get('file') ?? '', path: `模型/${q.get('file')}.glb`, recent: [], open() {}, browse() {} }), subscribe: () => () => {} },
};
window.openartifacts = { use: async (name) => caps[name] ?? null, peek: () => undefined };
/** 走查用。 */
window.trial = {
  put, threads: () => threads, versions, table: () => table, look: () => look?.(), errors: [],
  /** 一条已经在的批注。 */
  said(anchor, text) {
    return comments.create({ anchor, label: '', text });
  },
  point(spots, say = null) {
    point = spots && { id: `p${++ids}`, session: 's', say, from: null, spots: spots.map((location) => ({ anchor: JSON.stringify(location), label: '', location })) };
    about.tell();
  },
};
addEventListener('error', (event) => window.trial.errors.push(String(event.message)));
addEventListener('unhandledrejection', (event) => window.trial.errors.push(String(event.reason?.stack ?? event.reason)));

const start = async () => {
  try {
    await put(q.get('file') ?? 'robot');
  } catch (error) {
    window.trial.errors.push(String(error));
  }
};
const reading = start();
// 页面可能早就载入好了：不听 load，直接等编辑器。也不在顶层等：有的浏览器前一个模块没跑完，后一个就不跑。
void (async () => {
  while (!window.codaModel) await new Promise((next) => setTimeout(next, 10));
  await reading;
  window.trial.stop = window.codaModel.mount(document.getElementById('root'), `trial ${q.get('file')}`);
})();
