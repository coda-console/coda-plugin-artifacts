// 本页要开哪一份只有一个口子（view/host/entry.mjs 的 take），同时只有一趟：人点的顶掉正在走的，自己回来的遇到正在走的让位；
// 被顶掉的那一趟晚到的成功、报错都不算（view/host/boot.mjs 的 open），自己起的步骤、流自己收。先后都摆死，不靠碰运气。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((done) => setImmediate(done)); };
const gate = () => Promise.withResolvers();

// 换掉画页面的几块；怎么开、开成了记什么，都是真的。
const swap = globalThis.oneOpen = {};
const stub = (...names) => `data:text/javascript,${encodeURIComponent(names.map((name) => `export const ${name} = (...given) => globalThis.oneOpen.${name}(...given);`).join('\n'))}`;
const STUBS = {
  'entry.mjs': { './files-page.mjs': stub('filesPage') },
  'boot.mjs': {
    './capabilities/index.mjs': stub('connectFile', 'createCapabilities', 'resendAsk'), './shell.mjs': stub('mountShell'),
    './editor-load.mjs': stub('editorStore', 'scriptsFailed'), './shims.mjs': stub('installShims', 'installWorkers'),
  },
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const url = STUBS[context.parentURL?.split('/host/')[1]?.split('?')[0]]?.[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});

const { chooseFile, problemOfPath } = await import('../plugin/view/host/entry.mjs');

test.after(() => hooks.deregister());

/** 一张假的首页，记下它收到的口子和写着的话。 */
function list() {
  const page = { said: [], going: [], closed: false };
  swap.filesPage = (options) => (page.on = options, {
    refresh() {}, say() {}, complain: (text) => page.said.push(text), close: () => { page.closed = true; },
    opening: (path) => (page.going.push(path), () => page.going.splice(page.going.indexOf(path), 1)),
  });
  return page;
}

/** 从 A 来的列表。每一趟 { path, id, stop, done, fail }，什么时候回答由用例定，不听中止。 */
async function fromA(t) {
  globalThis.document = { getElementById: () => ({ querySelector: () => ({}) }) };
  t.after(() => { delete globalThis.document; });
  const page = list();
  const host = gate();
  const tries = [];
  const mount = new AbortController();
  let got = null;
  const chosen = chooseFile({
    session: 's1', signal: mount.signal, turn: { one: true, to: () => host.promise }, base: { path: 'A.md', id: 'a', name: 'A' }, strays: {},
    open(path, id, stop) {
      const { promise, resolve, reject } = gate();
      tries.push({ path, id, stop, done: () => resolve(path), fail: () => reject(new Error('断了')) });
      return promise;
    },
  }).then((opened) => { got = opened; });
  return { page, tries, mount, chosen, got: () => got, hostOpened: async () => { host.resolve(true); await settle(); }, went: () => tries.map((one) => [one.path, one.id]) };
}

test('人点了「打开」还没回来，另开的那份开成了：不自己回去，听正在走的', async (t) => {
  const one = await fromA(t);
  one.page.on.open('C.md');
  const draft = one.page.on.strays.open('B.html', 'b');
  await one.hostOpened();
  assert.deepEqual(one.went(), [['B.html', 'b']]);
  one.tries[0].done();
  await draft;
  await settle();
  assert.deepEqual([one.got(), one.tries[0].stop.aborted, one.page.closed], ['B.html', false, true]);
});

for (const [how, end] of [['开成', 'done'], ['没开成', 'fail']]) {
  test(`正自己回去，人点了「打开」：回去的那一趟中止，晚到的${how}不算；交出去的那一趟之后谁也中止不了，换走才断`, async (t) => {
    const one = await fromA(t);
    one.page.on.open('C.md');
    await one.hostOpened();
    assert.deepEqual(one.went(), [['A.md', 'a']], '回去带着编号');
    one.page.on.strays.open('B.html', 'b');
    assert.deepEqual([one.tries[0].stop.aborted, one.tries[1].stop.aborted], [true, false]);
    one.tries[0][end]();
    await settle();
    assert.deepEqual([one.got(), one.page.said], [null, []], '不当成开成了，也不报打不开');
    one.tries[1].done();
    await settle();
    assert.equal(one.got(), 'B.html');
    one.page.on.back.run();
    await settle();
    assert.equal(one.tries[1].stop.aborted, false);
    one.mount.abort();
    assert.equal(one.tries[1].stop.aborted, true);
  });

  test(`正在开旧格子里的，人点了「‹ 回到」：旧的那一趟中止，写着的「正在打开」收掉，晚到的${how}不算`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const one = await fromA(t);
    const draft = one.page.on.strays.open('B.html', 'b');
    t.mock.timers.tick(300);
    assert.deepEqual(one.page.going, ['B.html']);
    one.page.on.back.run();
    await draft; // 不等旧的回答，列表上当场又点得动
    assert.deepEqual([one.went(), one.page.going, one.tries[0].stop.aborted], [[['B.html', 'b'], ['A.md', 'a']], [], true]);
    one.tries[1].fail();
    await settle();
    assert.deepEqual(one.page.said, ['「A」打不开：断了']);
    one.tries[0][end]();
    await settle();
    assert.deepEqual([one.got(), one.page.said.length], [null, 1]);
  });
}

// 从新版退回来，「上次打开」记着的可能是这一版不认识的那种。
const LATER = '片.later';
for (const [how, given, went, fault] of [
  ['上次打开的', { last: LATER }, [], `上次打开的 ${LATER} 打不开：`],
  ['指定打开的', { path: LATER }, [], `「${LATER}」打不开：`],
  ['换过去的', { path: LATER, switched: true, fallback: { path: 'A.md', id: 'a' } }, ['A.md'], `没能换到 ${LATER}：`],
]) {
  test(`${how}那份是这一版不认识的那种：不去开，写明只能打开哪几种`, async (t) => {
    globalThis.document = { getElementById: () => ({ querySelector: () => ({}) }) };
    t.after(() => { delete globalThis.document; });
    const page = list();
    const tried = [];
    void chooseFile({ session: 's1', ...given, fallbackNotice: (text) => page.said.push(text), open: async (path) => (tried.push(path), path) });
    await settle();
    assert.deepEqual([tried, page.said], [went, [`${fault}${problemOfPath(LATER)}`]]);
  });
}

/* ---- 真的 boot.mjs：一页，先开着 A，回到列表 ---- */

const BOARD = 'B.board.json';
/** `posts`：问模块的；`held(path)`：那一份的 /open 悬着；`links`：连过的流；`formats`：栏上先后写着哪一种。 */
async function booted(t) {
  const posts = [], links = [], formats = [], traces = [], arrived = [], told = [];
  const held = new Map();
  const page = list();
  let go;
  const before = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, before));
  const body = { cloneNode: () => body, childNodes: [], replaceChildren() {} };
  const node = { querySelector: () => ({}) };
  globalThis.document = Object.assign(new EventTarget(), { body, visibilityState: 'visible', documentElement: { toggleAttribute() {}, getAttribute: () => null, dataset: {} }, getElementById: () => node });
  globalThis.window = Object.assign(new EventTarget(), {
    document: globalThis.document, __codaArtifacts: {},
    coda: { platform: 'mac', embed() {}, open: async () => {}, on() {}, getState: () => null, setState() {}, context: { session: 's1', args: { file: { path: '/w/A.md' } }, opening: 1 } },
  });
  globalThis.fetch = async (url, init) => {
    const path = url.split('/service/')[1];
    const given = init?.body ? JSON.parse(init.body) : null;
    posts.push([path, given]);
    if (path === 'files/open') {
      const name = given.path.split('/').at(-1);
      await held.get(name)?.promise; // 不听中止：晚到的回答
      return Response.json({ id: name[0].toLowerCase(), path: name, checkout: '/w', tucked: false });
    }
    if (path === 'boards/enter') return Response.json({ page: 'p', again: false, files: [], current: null });
    return Response.json({ page: 'p', opened: [], unsure: [], files: [] });
  };
  Object.assign(swap, {
    installShims() {}, installWorkers() {}, resendAsk() {}, createCapabilities: () => ({}),
    editorStore: () => ({ of: (format) => ({ workers: () => (format.name === 'board' ? new Promise(() => {}) : Promise.resolve()), load: async () => ({}) }), use() {} }),
    scriptsFailed: () => true, // 交出去以后就停在这儿：后面装编辑器的不考
    mountShell(options) {
      go = options.go;
      traces.push(options.trace);
      return new Proxy({ setFormat: (format) => formats.push(format?.name ?? null), reopen: () => told.push('交出去了'), stop: (stopped) => told.push(stopped) }, { get: (own, key) => own[key] ?? (key === 'then' ? undefined : () => {}) });
    },
    connectFile({ id, signal }) {
      const link = { id, signal, ...gate() };
      links.push(link);
      if (!held.has(`流 ${id}`)) link.resolve();
      return link.promise.then(() => ({ db: {}, comments: {}, focus: {}, history: {} }));
    },
  });
  const { unsent } = await import('../plugin/view/host/unsent.mjs');
  t.mock.method(unsent, 'arrived', (id) => arrived.push(id));
  await import(`../plugin/view/host/boot.mjs?${booted.times = (booted.times ?? 0) + 1}`);
  await settle();
  assert.deepEqual([told, links.map((one) => one.id)], [['交出去了'], ['a']], '先开着 A');
  go({ home: true });
  await settle();
  for (const one of [posts, links, formats, arrived, told]) one.length = 0;
  return { page, held, posts, links, formats, arrived, told, trace: () => traces.at(-1) };
}

test('记着名字的替身要对得上：换掉的几块都是 boot.mjs、entry.mjs 真的在用的', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const [file, stubs] of Object.entries(STUBS)) {
    const text = await readFile(new URL(`../plugin/view/host/${file}`, import.meta.url), 'utf8');
    for (const name of Object.keys(stubs)) assert.ok(text.includes(`from '${name}'`), `${file} ${name}`);
  }
});

for (const [stage, key] of [['还在问模块', BOARD], ['还在连', '流 b']]) for (const late of ['开成', '没开成']) {
  test(`被顶掉的那一趟${stage}，晚到的${late}：栏上、名单、流都是后一趟的，没有悬着的步骤`, async (t) => {
    const one = await booted(t);
    const slow = gate();
    slow.promise.catch(() => {});
    one.held.set(key, slow);
    one.page.on.strays.open(BOARD, 'b');
    await settle();
    one.held.set('流 a', gate());
    one.page.on.back.run();
    await settle();
    assert.deepEqual(one.posts.filter(([path]) => path === 'files/open').map(([, { path, id }]) => [path, id]), [[BOARD, 'b'], ['/w/A.md', 'a']]);
    if (late === '开成') slow.resolve();
    else slow.reject(new Error('断了'));
    for (const link of one.links) if (link.id === 'b') (late === '开成' ? link.resolve : link.reject)(late === '开成' ? undefined : new Error('断了'));
    await settle();
    assert.deepEqual([one.formats, one.trace().format.name, one.arrived, one.told, one.page.said], [['board', 'markdown'], 'markdown', [], [], []], '后一趟还在连，旧的回来了什么都不动');
    one.links.find((link) => link.id === 'a').resolve();
    await settle();
    assert.deepEqual([one.arrived, one.told, one.formats.length], [['a'], ['交出去了'], 2]);
    assert.deepEqual(one.links.filter((link) => !link.signal.aborted).map((link) => link.id), ['a'], '没有多出来的流');
    assert.deepEqual(one.trace().steps.filter((step) => step.end === null).map((step) => step.label), [], '没有悬着的步骤');
    const cut = one.trace().steps.filter((step) => step.error);
    assert.ok(cut.length > 0);
    assert.deepEqual(cut.filter((step) => step.error.message !== '改开另一份了'), [], '诊断里写的是为什么停的');
  });
}

test('自己这一份没被顶掉、真打不开的：栏上不留它的叫法，写明原因', async (t) => {
  const one = await booted(t);
  const slow = gate();
  one.held.set(BOARD, slow);
  one.page.on.strays.open(BOARD, 'b');
  await settle();
  slow.reject(new Error('断了'));
  await settle();
  assert.deepEqual([one.formats, one.page.said.length], [['board', null], 1]);
});
