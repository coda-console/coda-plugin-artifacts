// 离开检查和留底的交界（plugin/view/host/reload.mjs、unsent.mjs）：人选了放弃，留的底一起清掉，下次打开不会又补回来；
// 没选放弃、或者没走成，底都还在。换到别的文件又退回来，原来没补完的照样补，提示条跟着这一次挂载走。
// 换到另一个文件时选了放弃：真换过去才清，打不开退回来就照常补交。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { bindContexts, chooseFile } from '../plugin/view/host/entry.mjs';
import { reloader, switcher } from '../plugin/view/host/reload.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { slot } from './support/kept.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { docOf, start } from './support/view-db.mjs';

const step = (key, words) => ({ key, after: 0, write: { op: 'update', path: key, patch: { text: words } } });
const body = (words) => ({ prefix: 'p-', last: 0, steps: [step('t', words)] });
const wordsOf = (entries) => entries.map((entry) => entry.steps[0].write.patch.text);
const settling = { settling: true, lost: 0 };

test('放弃一个文件的改动：底马上清掉，卸下、关页面都不再存；上次留下的、别的文件的不动；没走成就接着留', () => {
  const client = slot();
  const before = client.page();
  before.unsent.opened('f', 's');
  before.unsent.keep('f', 'text', () => body('上次的')).changed();

  const { unsent } = client.page();
  unsent.opened('f', 's');
  unsent.opened('g', 's');
  const mine = unsent.keep('f', 'text', () => body('这次的'));
  unsent.keep('g', 'text', () => body('别的文件'));
  unsent.leave();
  assert.deepEqual(wordsOf(client.entries()), ['上次的', '这次的', '别的文件']);

  const undo = unsent.discard('f');
  assert.equal(mine.dropped(), true);
  assert.deepEqual(wordsOf(client.entries()), ['上次的', '别的文件']);
  unsent.leave();
  assert.deepEqual(wordsOf(client.entries()), ['上次的', '别的文件'], '关页面时不再存');
  undo();
  assert.equal(mine.dropped(), false);
  assert.deepEqual(wordsOf(client.entries()), ['上次的', '这次的', '别的文件'], '没走成，改动还在，接着留');

  unsent.discard('f');
  mine.release();
  assert.deepEqual(wordsOf(unsent.leftovers('f', 'text')), ['上次的'], '卸下时没交完的不留给下次');
  assert.deepEqual(wordsOf(client.entries()), ['上次的', '别的文件']);
  const again = unsent.keep('f', 'text', () => body('后来又打的'));
  assert.equal(again.dropped(), false, '同一个文件再打开是新的一次');
});

/** 换文件的控制：`info` 是没保存的改动。 */
function leaving(info) {
  const went = [];
  const checks = [];
  let asked = null;
  const control = switcher({
    ask: (state) => { asked = state; }, unsaved: () => info, note: () => {},
    check: () => new Promise((ok, fail) => checks.push({ ok, fail })),
    go: (target, loses) => went.push([target, loses]),
    setTimer: () => 0, clearTimer: () => {},
  });
  return { control, went, checks, choose: (id) => asked.choices.find((one) => one.id === id).run(), labels: () => asked.choices.map((one) => one.label) };
}
const turn = () => new Promise((done) => setImmediate(done));

test('换文件时选了放弃才说会丢；只是模块还没写进文件的、存好了才走的都不算；预检没过还留在原处', async () => {
  const lost = leaving(settling);
  lost.control.to({ path: 'b.md' });
  await turn();
  assert.deepEqual(lost.labels(), ['留在这里'], '还在问打不打得开，没得放弃');
  lost.checks[0].fail(new Error('没有了'));
  await turn();
  assert.deepEqual(lost.went, [], '打不开：留在原来的文件');
  lost.choose('again');
  await turn();
  lost.checks[1].ok();
  await turn();
  lost.choose('discard');
  assert.deepEqual(lost.went, [[{ path: 'b.md' }, true]]);

  const held = leaving({ settling: false, lost: 0, held: 1 });
  held.control.to({ home: true });
  assert.deepEqual(held.labels(), ['留在这里', '照样换']);
  held.choose('discard');
  assert.deepEqual(held.went, [[{ home: true }, false]]);

  const none = leaving(null);
  const context = { context: { session: 's2' } };
  none.control.to(context);
  assert.deepEqual(none.went, [[context, false]]);
});

test('重新打开时选了放弃：跳之前清底；跳不过去、又点了别的，改动还在，接着留；没有要丢的不清', () => {
  let info = settling;
  let asked, stuck;
  const log = [];
  const control = reloader({
    location: { replace: () => log.push('跳') }, entry: '/', show: () => {}, ask: (state) => { asked = state; }, unsaved: () => info,
    discard: () => {
      log.push('清底');
      return () => log.push('接着留');
    },
    setTimer: (run) => { stuck = run; }, clearTimer: () => {},
  });
  const choose = (id) => asked.choices.find((one) => one.id === id).run();
  control.confirmReopen();
  choose('discard');
  assert.deepEqual(log.splice(0), ['清底', '跳']);
  stuck();
  assert.deepEqual(log.splice(0), ['接着留']);
  control.confirmReopen();
  choose('discard');
  control.cancel(); // 还没跳走就点了换文件
  control.cancel();
  assert.deepEqual(log.splice(0), ['清底', '跳', '接着留']);
  // 选了「等保存完」又改主意，也是放弃。
  control.confirmReopen();
  choose('wait');
  choose('discard');
  assert.deepEqual(log.splice(0), ['清底', '跳']);
  control.cancel();
  log.length = 0;
  info = { settling: false, lost: 0, held: 1 };
  control.confirmReopen();
  choose('discard');
  assert.deepEqual(log, ['跳'], '模块已经收下的不会丢，不用清');
});

test('宿主换会话：先存再换；存不下留在原地问，人点了放弃才换', async () => {
  let receive;
  let info = settling;
  let asked;
  const views = [];
  bindContexts({ session: 'A', args: { path: 'a.md' }, on: (_, run) => { receive = run; } }, (view) => {
    const own = switcher({ ask: (state) => { asked = state; }, unsaved: () => info, check: async () => {}, go: (target, loses) => view.go(target) ?? (view.loses = loses), setTimer: () => 0, clearTimer: () => {} });
    view.control = own;
    view.setLeave((target) => (target ? own.to(target) : own.cancel()));
    views.push(view);
  });
  const paths = () => views.map(({ session, path }) => `${session}:${path}`);
  receive({ session: 'B', args: { path: 'b.md' } });
  assert.match(asked.text, /^正在存下刚写的/);
  assert.deepEqual(paths(), ['A:a.md']);
  info = null;
  views[0].control.refresh();
  assert.deepEqual(paths(), ['A:a.md', 'B:b.md']);
  assert.equal(views[0].signal.aborted, true);

  info = { settling: false, lost: 1 };
  receive({ session: 'A', args: { path: 'a.md' } });
  assert.match(asked.text, /^没能先存上/);
  assert.deepEqual(paths(), ['A:a.md', 'B:b.md']);
  asked.choices.find((one) => one.label === '放弃改动，照样换').run();
  assert.deepEqual(paths(), ['A:a.md', 'B:b.md', 'A:a.md']);
});

test('换过去第二次打开失败，退回原来的文件：没补完的照样补，提示条撤掉再按这一次的画', async (t) => {
  const client = slot();
  const { unsent: old } = client.page();
  old.opened('a', 's');
  old.keep('a', 'text', () => body('对不上的')).changed();
  const { coda } = client.page();
  const unsent = createUnsent({ coda: () => coda });
  const hint = {};
  globalThis.document = { getElementById: () => ({ querySelector: () => hint }) };
  t.after(() => { delete globalThis.document; });

  const shown = new Set(); // 挂着的提示条
  const log = [];
  let view;
  bindContexts({ session: 's', args: { path: 'a.md' } }, (own) => {
    view = own;
    own.ready = (async () => {
      const id = await chooseFile({
        session: own.session, path: own.path, switched: own.switched, fallback: own.fallback, signal: own.signal, fallbackNotice: (words) => log.push(words),
        async open(path) {
          const file = path[0];
          unsent.opened(file, 's');
          if (file === 'b') throw new Error('连接断了');
          for (const entry of unsent.leftovers(file, 'text')) log.push(`补 ${entry.steps[0].write.patch.text}`), unsent.tell({ id: file, stuck: entry });
          return file;
        },
      });
      unsent.listen((result) => {
        if (result.id !== id) return;
        assert.equal(shown.size, 0, '上一次挂的还在');
        shown.add(result.stuck.id);
      }, own.signal);
      own.signal.addEventListener('abort', () => shown.clear(), { once: true });
    })();
  });
  await view.ready;
  assert.deepEqual([log.splice(0), shown.size], [['补 对不上的'], 1]);
  view.go({ path: 'b.md', fallback: { path: 'a.md' } });
  assert.equal(shown.size, 0);
  await view.ready;
  assert.deepEqual(log, ['补 对不上的', '没能换到 b.md：连接断了']);
  assert.equal(shown.size, 1);
  assert.deepEqual(wordsOf(client.entries()), ['对不上的'], '底还在');
});

/** 白板 a：打一处字，写请求悬着（在途、没回答），底里有它。 */
async function boardFile(t, unsent) {
  const env = await start(t, { unsent, attemptMs: 1000, prepare: ({ id }) => unsent.opened(id, 's1') });
  const read = async () => (await docOf(env.buffer, env.id, 'elements/e3')).text;
  let first = env.db;
  return {
    id: env.id, before: await read(), after: '人改的', read,
    async connect() {
      const db = first ?? await connectDb({ id: env.id, session: 's1', report: () => {}, unsent, attemptMs: 1000 });
      first = null;
      return {
        async edit() {
          env.net.holdWrites = 1;
          const write = { op: 'update', path: 'elements/e3', patch: { text: '人改的' } };
          const base = await db.capability.get('elements/e3');
          db.capability.write([write]).catch(() => {});
          db.capability.unsent([{ write, base, sent: true }]);
        },
        close: () => db.close(),
      };
    },
  };
}

/** 文档 a：打一处字，还没停手、没发出去，底里有它。 */
async function textFile(t, unsent) {
  const env = await start(t);
  const before = '# 题\n\n第一段。\n';
  const after = before.replace('第一段', '第一段（我）');
  await writeFile(join(env.workspace, 'a.md'), before);
  const { id } = await env.buffer.open({ session: 's1', path: 'a.md' });
  unsent.opened(id, 's1');
  return {
    id, before, after, read: async () => (await env.buffer.snapshot(id)).documents[0].data.text,
    async connect() {
      const text = connectText({ id, session: 's1', path: TEXT_PATH, report: () => {}, unsent, timing: { idleMs: 60_000, maxMs: 60_000 } });
      text.take({ type: 'snapshot', ...(await env.buffer.snapshot(id)) });
      const editor = { value: text.capability.current(), composing: () => false, text: () => editor.value, apply: () => {}, replace: () => {} };
      const binding = text.capability.attach(editor);
      return {
        edit() {
          editor.value = editor.value.replace('第一段', '第一段（我）');
          binding.edited();
        },
        close() {
          binding.detach();
          text.close();
        },
      };
    },
  };
}

/**
 * 一页，停在 a 上：换文件照 boot.mjs、shell.mjs 接——files/open 回来先记下会话，快照取到才算换到了；换到另一个文件时放弃的底先放一边。
 * `broken`：另一个文件 b 坏在哪一步。
 */
async function pageOn(t, unsent, a) {
  const paths = { 'a.md': a, 'b.md': { id: 'b', connect: async () => ({ close() {} }) } };
  const page = { broken: null, unsaved: { settling: true, lost: 0 }, path: 'a.md', conn: await a.connect(), bar: null, control: null };
  globalThis.document = { getElementById: () => ({ querySelector: () => ({}) }) };
  const wire = (view) => {
    page.control = switcher({
      ask: (state) => { page.bar = state; }, unsaved: () => page.unsaved, check: async () => {}, setTimer: () => 0, clearTimer: () => {},
      go(target, loses) {
        const back = target.path && { path: page.path };
        if (loses) unsent.discard(paths[page.path].id, { aside: Boolean(back) });
        view.go(back ? { ...target, fallback: back } : target);
      },
    });
  };
  bindContexts({ session: 's1', args: { path: 'a.md' } }, (view) => {
    view.signal.addEventListener('abort', () => page.conn.close(), { once: true });
    if (view.generation === 1) return wire(view);
    chooseFile({
      session: view.session, path: view.path, switched: view.switched, fallback: view.fallback, signal: view.signal,
      async open(path) {
        if (path === 'b.md' && page.broken === 'open') throw new Error('没有这个文件');
        unsent.opened(paths[path].id, view.session);
        if (path === 'b.md' && page.broken === 'snapshot') throw new Error('连接断了');
        const conn = await paths[path].connect();
        unsent.arrived(paths[path].id);
        return { path, conn };
      },
    }).then((opened) => {
      Object.assign(page, opened);
      wire(view);
    });
  });
  t.after(() => {
    page.conn.close();
    delete globalThis.document;
  });
  return page;
}

for (const [kind, make] of [['白板', boardFile], ['文档', textFile]]) {
  for (const [broken, how] of [['open', '另一份没了'], ['snapshot', '另一份打得开、快照取不出'], [null, '换过去了']]) {
    const title = broken ? `${kind}：选了放弃、换过去却${how}，退回原来的文件，改动照常补上` : `${kind}：选了放弃、${how}：底清掉，改动不进文件，再打开原来那份也不补`;
    test(title, { timeout: 20_000 }, async (t) => {
      const client = slot();
      const { unsent } = client.page();
      const a = await make(t, unsent);
      const page = await pageOn(t, unsent, a);
      await page.conn.edit();
      await waitFor(() => client.entries().length === 1, '留了底');
      page.control.to({ path: 'b.md' });
      await waitFor(() => page.bar?.choices.some((one) => one.id === 'discard'), '问要不要放弃');
      page.broken = broken; // 问过打得开以后才坏
      page.unsaved = null;
      page.bar.choices.find((one) => one.id === 'discard').run();
      if (broken) {
        await waitFor(() => page.conn && page.path === 'a.md' && client.kept === null, '退回来、补交完');
        assert.equal(await a.read(), a.after);
      } else {
        await waitFor(() => page.path === 'b.md', '换过去');
        assert.equal(client.kept, null, '底清掉');
        page.control.to({ path: 'a.md' });
        await waitFor(() => page.path === 'a.md', '换回来');
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal(await a.read(), a.before);
      }
    });
  }
}

/** 一页上 a、b 两个文件各打开过，a 有一份没交上的。 */
function holding() {
  const client = slot();
  const { unsent } = client.page();
  unsent.opened('a', 's');
  const record = unsent.keep('a', 'text', () => body('不想要的'));
  record.changed();
  return { client, unsent, record, words: () => wordsOf(client.entries()) };
}

test('放一边以后两份都打不开：底留着；之后打开别的文件才清，又打开原来那份就当平常的底，页面重新载入也还在', () => {
  for (const [next, left] of [['c', []], ['a', ['不想要的']]]) {
    const one = holding();
    one.unsent.discard('a', { aside: true });
    one.record.release();
    one.unsent.opened('b', 's'); // files/open 回来了，快照没取到：没有 arrived
    one.unsent.opened('a', 's');
    assert.deepEqual(one.words(), ['不想要的']);
    one.unsent.opened(next, 's');
    one.unsent.arrived(next);
    assert.deepEqual(one.words(), left, next);
    one.unsent.opened('c', 's');
    one.unsent.arrived('c');
    assert.deepEqual(one.words(), left, '又打开过原来那份以后就是平常的底，换到别处不清');
  }
  const closed = holding();
  closed.unsent.discard('a', { aside: true });
  closed.unsent.leave(); // 页面在换成之前关了
  const next = closed.client.page().unsent;
  next.opened('a', 's');
  next.arrived('a');
  assert.deepEqual(wordsOf(next.leftovers('a', 'text')), ['不想要的']);
});

test('放一边的那份交底晚于换到了哪一份：回到原来那份照样留下，换到别的什么都不留；期间一直不往外交', () => {
  for (const [next, left] of [['b', []], ['a', ['不想要的']]]) {
    const one = holding();
    one.unsent.discard('a', { aside: true });
    one.unsent.opened(next, 's');
    one.unsent.arrived(next);
    assert.equal(one.record.dropped(), true, next);
    one.record.changed();
    one.unsent.leave();
    assert.deepEqual(one.words(), left, next);
    one.record.release();
    assert.deepEqual(one.words(), left, next);
    assert.deepEqual(wordsOf(one.unsent.leftovers('a', 'text')), next === 'a' ? left : [], next);
  }
});
