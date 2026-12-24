// 量缓冲层在「连着打一小时字」下占多少内存、多少磁盘。说明和数字见同目录的 README.md。
//
// 用法：node docs/spike/text-storage/measure.mjs [--plugin <另一份检出的 plugin/ 目录>] [场景名…]
// 不给场景名就全跑。每个场景一个子进程（堆是干净的），读历史版本另起一个进程（缓存是空的）。
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE_PLUGIN = fileURLToPath(new URL('../../../plugin/', import.meta.url));

/** 一小时里人停手存了几次（每 5 秒一次）；每隔几次夹一次助手写入。 */
const SAVES = 720;
const AGENT_EVERY = 12;
const KB = 1024;
const SCENARIOS = {
  'md-100k': { kind: 'markdown', bytes: 100 * KB },
  'md-1m': { kind: 'markdown', bytes: 1024 * KB },
  board: { kind: 'board', images: 3, imageBytes: 200 * KB, notes: 40 },
};

// 带种子的随机数（mulberry32）：每次跑的是同一串改动。
function random(seed) {
  let state = seed >>> 0;
  return (n) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

const WORDS = ['缓冲层', '版本记录', '写回', '快照', 'markdown', 'server', '面板', '取值', '外部改动', '合并', 'conflict', '批注', 'the', '，', '。', ' '];
const phrase = (next, count) => Array.from({ length: count }, () => WORDS[next(WORDS.length)]).join('');

function markdownOf(next, bytes) {
  const lines = [];
  let size = 0;
  while (size < bytes) {
    const line = lines.length % 20 === 0 ? `## ${phrase(next, 3)}` : lines.length % 5 === 0 ? '' : phrase(next, 6 + next(20));
    lines.push(line);
    size += Buffer.byteLength(line) + 1;
  }
  return lines.join('\n') + '\n';
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const all = await Promise.all(entries.map(async (entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    const info = await stat(path);
    return [{ path, bytes: info.size, allocated: info.blocks * 512 }];
  }));
  return all.flat();
}

async function disk(state) {
  const files = await walk(join(state, 'files'));
  const sum = (test, key) => files.filter((file) => test(file.path)).reduce((total, file) => total + file[key], 0);
  return {
    bytes: sum(() => true, 'bytes'),
    allocated: sum(() => true, 'allocated'),
    log: sum((path) => path.endsWith('ops.jsonl'), 'bytes'),
    blobs: sum((path) => path.includes('/blobs/'), 'bytes'),
  };
}

const load = (plugin, name) => import(pathToFileURL(join(plugin, 'lib', name)).href);
const heap = () => {
  for (let i = 0; i < 4; i += 1) global.gc();
  const used = process.memoryUsage();
  return used.heapUsed + used.external;
};
const percentile = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];

// 写的一边：跑一个场景，回答量到的数。
async function write(plugin, name, root) {
  const scenario = SCENARIOS[name];
  const [{ createBuffer }, { createComments }, { filesHandler }, formats, { createCodaHost }] = await Promise.all(
    ['buffer.mjs', 'comments.mjs', 'service.mjs', 'formats/index.mjs', 'host/coda.mjs'].map((file) => load(plugin, file)),
  );
  const workspace = join(root, 'workspace');
  const state = join(root, 'state');
  await mkdir(workspace, { recursive: true });
  await mkdir(state, { recursive: true });
  const next = random(7);
  const file = scenario.kind === 'board' ? 'spike.board.json' : 'spike.md';
  if (scenario.kind === 'markdown') {
    formats.registerFormat((await load(plugin, 'formats/markdown.mjs')).markdownFormat);
    await writeFile(join(workspace, file), markdownOf(next, scenario.bytes));
  } else {
    await writeFile(join(workspace, file), await boardOf(plugin, next, scenario));
  }
  const coda = {
    plugin: { id: 'coda-artifacts', path: plugin, state },
    async query() {
      return { path: workspace, state: 'ready', project: { id: 'p', name: 'p' } };
    },
    async list() {
      return [];
    },
    async tell() {
      return { told: true };
    },
    error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  };
  const host = createCodaHost(coda);
  const buffer = createBuffer({ host, state, writeDelayMs: 3_600_000, idleMs: 3_600_000, watchDelayMs: 3_600_000 });
  const handler = filesHandler(buffer, createComments({ host, state, buffer }), state);
  const call = async (method, path, body) => {
    const response = await handler(new Request(`http://service${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { signal: new AbortController().signal });
    const answer = await response.json();
    if (!response.ok) throw new Error(`${path}：${answer.error?.message}`);
    return answer;
  };
  const { id } = await buffer.open({ session: 's1', path: file });
  const edit = scenario.kind === 'markdown' ? await typing(call, id, next) : await arranging(call, id, next);
  const before = heap();
  const times = [];
  for (let n = 0; n < SAVES; n += 1) {
    const started = performance.now();
    await call('POST', `/files/${id}/write`, { session: 's1', origin: 'view', writeId: `view-${n}`, writes: edit.person(n) });
    await buffer.flush(id);
    times.push(performance.now() - started);
    if (n % AGENT_EVERY === AGENT_EVERY - 1) {
      // 和助手的写入走同一条路：先以磁盘为准，带操作编号；入参像从模型来的那样是新解出来的字符串。
      await buffer.write(id, JSON.parse(JSON.stringify(edit.agent(n))), {
        actor: 'agent', session: 's2', checkDisk: true, operation: { id: `op-${n}`, request: `request-${n}` },
      });
      edit.sync(await call('GET', `/files/${id}/snapshot`));
      await buffer.flush(id);
    }
  }
  const memory = heap() - before;
  const snapshot = await call('GET', `/files/${id}/snapshot`);
  const result = { name, versions: snapshot.version, memory, ...(await disk(state)), p50: percentile(times, 0.5), p95: percentile(times, 0.95), id };
  await buffer.close();
  return result;
}

// 打字：光标处插几个字，偶尔删几个、换个地方；助手改别处的一行。
async function typing(call, id, next) {
  let text;
  const take = (snapshot) => {
    ({ text } = snapshot.documents.find((one) => one.path === 'text/body').data);
  };
  take(await call('GET', `/files/${id}/snapshot`));
  let cursor = Math.floor(text.length / 2);
  const set = () => [{ op: 'set', path: 'text/body', data: { text } }];
  return {
    person(n) {
      if (n % 30 === 29) cursor = next(text.length);
      if (next(8) === 0) text = text.slice(0, Math.max(0, cursor - 6)) + text.slice(cursor);
      const added = phrase(next, 4 + next(6)) + (next(10) === 0 ? '\n' : '');
      text = text.slice(0, cursor) + added + text.slice(cursor);
      cursor += added.length;
      return set();
    },
    agent() {
      const start = text.indexOf('\n', next(text.length)) + 1;
      const end = text.indexOf('\n', start);
      text = text.slice(0, start) + phrase(next, 20) + text.slice(end < 0 ? text.length : end);
      return set();
    },
    sync: take,
  };
}

async function boardOf(plugin, next, { images, imageBytes, notes }) {
  const sample = join(plugin, 'fixtures', 'sample.board.json');
  const text = await readFile(sample, 'utf8');
  const formats = await load(plugin, 'formats/index.mjs');
  const format = formats.formatOf('x.board.json');
  const { documents, context } = format.parse(text);
  const meta = { ...documents.get('board/meta') };
  const order = [...meta.order];
  for (let n = 0; n < notes; n += 1) {
    documents.set(`elements/note${n}`, { type: 'shape', kind: 'rounded', color: 'yellow', x: n * 40, y: 600, w: 200, h: 120, text: phrase(next, 20) });
    order.push(`note${n}`);
  }
  for (let n = 0; n < images; n += 1) {
    const data = Array.from({ length: Math.ceil(imageBytes / 4) }, () => next(1_679_616).toString(36).padStart(4, 'A')).join('');
    documents.set(`elements/image${n}`, { type: 'image', x: n * 400, y: 900, w: 320, h: 240, src: `data:image/png;base64,${data}` });
    order.push(`image${n}`);
  }
  documents.set('board/meta', { ...meta, order });
  const out = format.serialize(documents, context);
  // 图片超过单元素上限时会被换成占位图：量之前确认它们真的写进去了。
  if (Buffer.byteLength(out) < images * imageBytes) throw new Error('图片没写进白板文件');
  return out;
}

// 摆白板：每次把一个元素整个写回（改了位置或文字），图片和便签轮着来；助手改一张便签。
async function arranging(call, id, next) {
  let documents;
  const take = (snapshot) => {
    documents = new Map(snapshot.documents.map((one) => [one.path, one.data]));
  };
  take(await call('GET', `/files/${id}/snapshot`));
  const set = (path, change) => {
    const data = { ...documents.get(path), ...change };
    documents.set(path, data);
    return [{ op: 'set', path, data }];
  };
  return {
    person: (n) => (n % 4 === 0
      ? set(`elements/image${next(3)}`, { x: next(2000), y: next(2000) })
      : set(`elements/note${next(40)}`, next(2) ? { text: phrase(next, 20) } : { x: next(2000) })),
    agent: () => set(`elements/note${next(40)}`, { text: phrase(next, 30) }),
    sync: take,
  };
}

// 读的一边：新进程里读若干个旧版本，回答读版本记录用了多久、读一版最慢多久。
async function read(plugin, name, root, id) {
  const scenario = SCENARIOS[name];
  const [{ readHistory, stateAt }, formats] = await Promise.all([load(plugin, 'history.mjs'), load(plugin, 'formats/index.mjs')]);
  if (scenario.kind === 'markdown') formats.registerFormat((await load(plugin, 'formats/markdown.mjs')).markdownFormat);
  const state = join(root, 'state');
  let started = performance.now();
  const history = await readHistory(state, id);
  const parse = performance.now() - started;
  const times = [];
  for (let n = 0; n < 40; n += 1) {
    const v = history.versions[Math.floor(((n + 0.97) * history.versions.length) / 40)]?.v ?? history.head;
    started = performance.now();
    await stateAt(state, id, v, history);
    times.push(performance.now() - started);
  }
  return { parse, read50: percentile(times, 0.5), readMax: Math.max(...times) };
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 0)}`;
const ms = (value) => value.toFixed(value < 10 ? 1 : 0);

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--plugin');
  const plugin = at >= 0 ? resolve(args.splice(at, 2)[1]) : HERE_PLUGIN;
  if (args[0] === '--child') {
    const [, role, name, root, id] = args;
    process.stdout.write(JSON.stringify(await (role === 'write' ? write(plugin, name, root) : read(plugin, name, root, id))));
    return;
  }
  const names = args.length > 0 ? args : Object.keys(SCENARIOS);
  const started = Date.now();
  console.log('| 场景 | 版本数 | 内存增加 MB | 磁盘 MB（文件大小） | 磁盘 MB（实际占块） | 其中 blobs | 写一次 p50/p95 ms | 读旧版 p50/最慢 ms |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const name of names) {
    if (!SCENARIOS[name]) throw new Error(`没有场景 ${name}`);
    const root = await mkdtemp(join(tmpdir(), 'coda-artifacts-spike-'));
    try {
      const child = (role, ...more) => JSON.parse(execFileSync(process.execPath, ['--expose-gc', '--max-old-space-size=4096', SELF, '--plugin', plugin, '--child', role, name, root, ...more], { encoding: 'utf8', maxBuffer: 1024 * 1024 }));
      const w = child('write');
      const r = child('read', w.id);
      console.log(`| ${name} | ${w.versions} | ${mb(w.memory)} | ${mb(w.bytes)} | ${mb(w.allocated)} | ${mb(w.blobs)} | ${ms(w.p50)}/${ms(w.p95)} | ${ms(r.read50)}/${ms(r.readMax)} |`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  console.log(`\n用时 ${Math.round((Date.now() - started) / 1000)} 秒。`);
}

await main();
