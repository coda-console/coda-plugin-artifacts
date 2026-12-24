// 离开检查和留底的交界（plugin/view/host/reload.mjs、unsent.mjs）：人选了放弃，留的底一起清掉，下次打开不会又补回来；
// 没选放弃、或者没走成，底都还在。换到别的文件又退回来，原来没补完的照样补，提示条跟着这一次挂载走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bindContexts, chooseFile } from '../plugin/view/host/entry.mjs';
import { reloader, switcher } from '../plugin/view/host/reload.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { slot } from './support/kept.mjs';

const step = (key, words) => ({ key, after: 0, write: { op: 'update', path: key, patch: { text: words } } });
const body = (words) => ({ prefix: 'p-', last: 0, steps: [step('t', words)] });
const wordsOf = (entries) => entries.map((entry) => entry.steps[0].write.patch.text);
const settling = { settling: true, lost: 0 };

test('放弃一个文件的改动：底马上清掉，卸下、关页面都不再存；上次留下的、别的文件的不动；没走成就接着留', () => {
  const client = slot();
  const before = client.page();
  before.unsent.opened('f', { session: 's', path: 'a.md' });
  before.unsent.keep('f', 'text', () => body('上次的')).changed();

  const { unsent } = client.page();
  unsent.opened('f', { session: 's', path: 'a.md' });
  unsent.opened('g', { session: 's', path: 'b.md' });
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
  assert.match(asked.text, /^没能先存下/);
  assert.deepEqual(paths(), ['A:a.md', 'B:b.md']);
  asked.choices.find((one) => one.label === '放弃改动，照样换').run();
  assert.deepEqual(paths(), ['A:a.md', 'B:b.md', 'A:a.md']);
});

test('换过去第二次打开失败，退回原来的文件：没补完的照样补，提示条撤掉再按这一次的画', async (t) => {
  const client = slot();
  const { unsent: old } = client.page();
  old.opened('a', { session: 's', path: 'a.md' });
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
          unsent.opened(file, { session: 's', path });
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
  view.go({ path: 'b.md', fallback: 'a.md' });
  assert.equal(shown.size, 0);
  await view.ready;
  assert.deepEqual(log, ['补 对不上的', '没能换到 b.md：连接断了']);
  assert.equal(shown.size, 1);
  assert.deepEqual(wordsOf(client.entries()), ['对不上的'], '底还在');
});
