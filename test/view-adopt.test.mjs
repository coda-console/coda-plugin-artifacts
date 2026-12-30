// 可调方案在白板上的一侧（whiteboard-editor/src/collab/proposal-panel.ts）从头接到尾：真的模块、视图的 db 和 proposals 能力、编辑器的实时白板；
// 画面、撤销和视角换成替身。采纳之后再调从哪里算（回执晚到、重新载入、连着采纳、别处改过、那几处自己被改过）；重连时依据和文档成对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE } from './support/env.mjs';
import { gates } from './support/gates.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const format = await board.proposal();

const page = (globalThis.__proposalPage = { sync: null, session: null });
const load = editorSource({
  'whiteboard-editor/src/services/sync': 'export const syncForProposals = () => globalThis.__proposalPage.sync;',
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => globalThis.__proposalPage.session;',
  'whiteboard-editor/src/services/viewport': 'export const cameraGliding = () => false, glideCamera = () => {}, stopCameraGlide = () => {};',
});
globalThis.window ??= new EventTarget();
globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);
// 「最多等 10 秒」的那几处平常等不到头，别让它们拖着进程不退。
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (run, wait, ...rest) => (wait === 10_000 ? realTimeout(run, wait, ...rest).unref() : realTimeout(run, wait, ...rest));
const panel = await load('whiteboard-editor/src/collab/proposal-panel');
const { setBoardSnapshot } = await load('whiteboard-editor/src/state/board');
const { reportMeasure } = await load('whiteboard-editor/src/state/measures');
const { setPreviewComposer } = await load('whiteboard-editor/src/state/shown-board');
const { useMany } = await load('whiteboard-editor/src/tools/many');
const { composeBoard, createLiveBoardDocument, decomposeBoard } = await load('whiteboard-core/src/index');
const { applyBoardDiff, diffAdoption, withoutLaterChanges } = await load('whiteboard-core/src/history/board-diff');

// 相对的算法：把两张便签的间距乘上倍数，在采纳后的样子上再算就会叠上去。
const GAP = `(inputs, artifact) => {
  const [a, b] = ["e2", "e3"].map((id) => artifact.docs["elements/" + id]);
  return [{ op: "update", path: "elements/e3", patch: { x: a.x + (b.x - a.x) * inputs.times } }];
}`;
// 靠量出来的高：e1 这段文字折行，e3 紧挨在它原来那么高的下面。
const BELOW = `(inputs, artifact) => [
  { op: "update", path: "elements/e1", patch: { wrap: 200 + 40 * inputs.times } },
  { op: "update", path: "elements/e3", patch: { y: artifact.boxes.e1.y + artifact.boxes.e1.h } },
]`;
const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });

/** 一份白板、一块面板。page.open() 打开一页（再开就是重新载入）；net.hold(末尾) 扣住这种请求的回答，回答放行的函数。 */
async function setup(t, compute = GAP) {
  const env = await baselineEnv(t);
  const { proposal } = await env.call('propose', { file: FILE, at: 'e3', title: '拉开', controls: [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 5, step: 0.5, value: 1 }], compute });
  const held = gates((path, end) => path.endsWith(end));
  const failing = new Set();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice('coda-view://service/files/'.length);
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    const refused = [...failing].find((part) => path.includes(part));
    if (refused) return new Response(JSON.stringify({ error: { code: 'unavailable', message: '测试里读不到' } }), { status: 503 });
    const gate = held.arrive(path, init.signal);
    const answer = await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    await gate.after();
    return answer;
  };
  const net = {
    /** 地址里带这一段的请求都回答 503，回答恢复的函数。 */
    fail(part) {
      failing.add(part);
      return () => failing.delete(part);
    },
    hold: (end) => held.hold(end),
  };
  let close = async () => {};
  t.after(async () => {
    held.open();
    await close();
    globalThis.fetch = realFetch;
  });

  /** 打开一页；`relist`：编辑器重读文档之前等它。 */
  const open = async ({ relist } = {}) => {
    await close();
    const steps = [];
    let deaf = false;
    let tell;
    const link = connectProposals({ id: env.id, session: 's1', format, spawn: nodeSpawn });
    const db = await connectDb({ id: env.id, session: 's1', report: (event) => deaf || link.take(event) });
    let loaded = false;
    const doc = createLiveBoardDocument({ transport: {
      ...db.capability,
      listing: async (collection) => {
        if (loaded) await relist?.();
        return db.capability.listing(collection);
      },
      onChange: (listener) => ((tell = listener), db.capability.onChange((event) => deaf || listener(event))),
    } });
    const publish = () => setBoardSnapshot(doc.value());
    let theirs = 0;
    doc.subscribe((change) => {
      if (change.remote && change.valueChanged) theirs += 1;
      publish();
    });
    await waitFor(() => doc.getSnapshot().loadState === 'live', '编辑器载入');
    loaded = true;
    publish();
    setPreviewComposer((changes) => {
      const docs = decomposeBoard(doc.value());
      for (const [path, data] of changes) data === null ? docs.delete(path) : docs.set(path, data);
      const { title, content } = composeBoard(docs);
      return { title, content };
    });
    page.sync = {
      documents: () => decomposeBoard(doc.value()),
      settle: async () => (await doc.flush(), doc.getSnapshot().pending === 0),
      caughtUp: () => doc.caughtUp() && doc.getSnapshot().pending === 0,
      theirs: () => theirs,
      reserve: () => (step) => step && steps.push(step),
      recheck() {},
    };
    page.session = { proposals: link.capability };
    await waitFor(() => link.capability.list().length > 0, '面板列出来');
    const stop = panel.startProposals();
    const mine = () => panel.useProposals.getState().proposals.find((one) => one.id === proposal);
    panel.setOpen(mine());
    close = async () => {
      stop();
      setPreviewComposer(null);
      link.close();
      db.close();
      await doc.flush();
      doc.dispose();
      close = async () => {};
    };
    const state = () => panel.panelOf(mine());
    return {
      doc, steps, state,
      /** 断开：之后的改动听不到。 */
      cut: () => (deaf = true),
      /** 重连后续不上：先告诉编辑器从这里重读，再把快照交给能力（db.mjs 的先后）。 */
      resync(snapshot) {
        deaf = false;
        tell({ changes: {}, resync: true, epoch: snapshot.epoch, seq: snapshot.seq });
        link.take({ type: 'snapshot', ...snapshot });
      },
      times: () => state().inputs.times,
      /** 拨到几倍，等算完。`patient` 给假：采纳之前的样子读不到就不等了（用例自己扣着不给读）。 */
      async turn(times, { patient = true, timeout } = {}) {
        panel.open.touch(['times']); // 和界面一样：拨到的正是现在停的地方，也算拨过
        panel.open.set({ times });
        await waitFor(() => !panel.open.running && !(patient && panel.open.late), '算完', timeout); // late：还没读到，读到了自己再算
      },
      /** 画着的效果会写的：路径 → 横坐标。 */
      effect: () => Object.fromEntries(Object.entries(panel.open.shown?.changes ?? {}).map(([path, data]) => [path, data?.x])),
      adopt: () => panel.open.adopt(),
      /** 退掉撤销栈上最后那一步（services/sync.ts 的 reserve 记下的就是这样退的）。 */
      async undo() {
        const { before, after, ids, onTurn } = steps.at(-1);
        const diff = diffAdoption(before, after, ids);
        assert.ok(diff, '这一步是空的，退不了');
        const { content } = doc.value();
        doc.setContent(applyBoardDiff(content, withoutLaterChanges(diff, content, 'back'), 'back'));
        onTurn(false);
        await doc.flush();
      },
    };
  };
  const docs = async () => Object.fromEntries((await env.buffer.snapshot(env.id)).documents.map(({ path, data }) => [path, data]));
  const [a, b] = await docs().then((all) => [all['elements/e2'].x, all['elements/e3'].x]);
  return {
    env, net, open, docs, at: (times) => a + (b - a) * times,
    /** 别的窗口采纳到这一档（不经过这一页）。 */
    async adoptedAt(times) {
      const { version } = await env.buffer.snapshot(env.id);
      const answer = await env.svc('POST', `/files/${env.id}/commit`, { session: 's1', basis: { kind: 'artifact', version }, proposal, operation: `w-${version}`, inputs: { times }, writes: [update('e3', { x: a + (b - a) * times })] });
      assert.equal(answer.status, 200);
    },
    /** 别人改一处（模块里写成一版）。 */
    others: (...writes) => env.buffer.write(env.id, writes, { actor: 'agent' }),
    seen: (view, path, field, value) => waitFor(() => decomposeBoard(view.doc.value()).get(path)?.[field] === value, `${path} 到了这一页`),
  };
}

test('回执晚到，路上别处改过：再调从采纳前的间距算，改动里没有别处', async (t) => {
  const { net, open, at, others, seen, docs } = await setup(t);
  const view = await open();
  await view.turn(3);
  const release = net.hold('/commit');
  const adopting = view.adopt();
  await waitFor(async () => (await docs())['elements/e3'].x === at(3), '模块写成');
  await others(update('e4', { text: '后来的改动' }));
  await seen(view, 'elements/e4', 'text', '后来的改动');
  release();
  await adopting;
  assert.equal(view.state().problem, null);
  assert.equal(view.times(), 3);
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(2) });
  await view.adopt();
  assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e4'].text], [at(2), '后来的改动']);
});

test('多选里点「采纳」不写进白板，拨好的还在；退出来就采纳得了', async (t) => {
  const { open, at, docs } = await setup(t);
  const view = await open();
  await view.turn(3);
  const before = JSON.stringify(await docs());
  t.after(() => useMany.setState({ on: false }));
  useMany.setState({ on: true });
  await view.adopt();
  assert.equal(JSON.stringify(await docs()), before);
  assert.equal(view.times(), 3);
  useMany.setState({ on: false });
  await view.adopt();
  assert.equal((await docs())['elements/e3'].x, at(3));
});
test('刚拨控件就关掉面板：不再去算（不然起的 Worker 没人停）', async (t) => {
  const { open } = await setup(t);
  await open();
  // 面板拿着的就是这个对象：换掉它的 compute 数一数。
  const real = page.session.proposals.compute;
  let computed = 0;
  page.session.proposals.compute = (...args) => ((computed += 1), real(...args));
  panel.open.set({ times: 3 });
  const closing = panel.open;
  panel.setOpen(null);
  await waitFor(() => !closing.running, '收尾');
  assert.equal(computed, 0);
});

test('回执晚到，路上改的正是那一处：从现在的样子算，控件回默认', async (t) => {
  const { net, open, at, others, seen, docs } = await setup(t);
  const view = await open();
  await view.turn(3);
  const release = net.hold('/commit');
  const adopting = view.adopt();
  await waitFor(async () => (await docs())['elements/e3'].x === at(3), '模块写成');
  await others(update('e3', { x: at(4) }));
  await seen(view, 'elements/e3', 'x', at(4));
  release();
  await adopting;
  assert.equal(view.times(), 1);
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(8) });
});

test('重新载入后再调：不叠加；载入前后别处改过也一样；连着采纳两次的从第一次之前算', async (t) => {
  const { open, at, others, seen } = await setup(t);
  let view = await open();
  await view.turn(3);
  await view.adopt();
  view = await open();
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(2) });
  await view.turn(3);
  assert.deepEqual([view.effect(), view.state().ready], [{}, false]);
  await view.turn(2);
  await view.adopt();
  await others(update('e4', { text: '页面关着时改的' }));

  view = await open();
  await waitFor(() => !panel.open.learning, '读完版本记录');
  assert.equal(view.times(), 2);
  await others(update('e2', { text: '载入之后改的' }));
  await seen(view, 'elements/e2', 'text', '载入之后改的');
  assert.equal(view.times(), 2);
  await view.turn(4);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
});

test('同一页里连着采纳：都从第一次之前算；撤销后一次，站回前一次', async (t) => {
  const { open, at } = await setup(t);
  const view = await open();
  await view.turn(3);
  await view.adopt();
  await view.turn(2);
  await view.adopt();
  await view.turn(4);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
  panel.open.reset();
  assert.equal(view.times(), 2);

  const put = async (x) => {
    const docs = decomposeBoard(view.doc.value());
    docs.set('elements/e3', { ...docs.get('elements/e3'), x });
    view.doc.setContent(composeBoard(docs).content);
    await view.doc.flush();
  };
  await put(at(3));
  view.steps.at(-1).onTurn(false);
  assert.equal(view.times(), 3);
  await view.turn(4);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
  panel.open.reset();
  await put(at(1));
  view.steps.at(0).onTurn(false);
  assert.equal(view.times(), 1);
});

test('那一处自己后来被改过：从现在的样子算，控件回默认；重新载入后也一样', async (t) => {
  const { open, at, others, seen } = await setup(t);
  let view = await open();
  await view.turn(3);
  await view.adopt();
  await others(update('e3', { x: at(2) }));
  await seen(view, 'elements/e3', 'x', at(2));
  await waitFor(() => view.times() === 1, '控件回默认');
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
  panel.open.reset();
  assert.equal(view.times(), 1);
  view = await open();
  await waitFor(() => view.times() === 1, '重新载入后控件回默认');
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
});

test('重连时编辑器还没读到新快照：采纳等它读到；那一处变了就不写，请人再看一眼', async (t) => {
  const { env, open, at, others, docs } = await setup(t);
  const read = Promise.withResolvers();
  const view = await open({ relist: () => read.promise });
  await view.turn(3);
  view.cut();
  await others(update('e3', { x: at(2), text: '外部新文字' }));
  view.resync(await env.buffer.snapshot(env.id));
  assert.equal(view.doc.caughtUp(), false);
  const adopting = view.adopt();
  await sleep(150);
  assert.equal(view.state().busy, true);
  assert.equal((await docs())['elements/e3'].text, '外部新文字');
  read.resolve();
  await adopting;
  assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e3'].text], [at(2), '外部新文字']);
  assert.match(view.state().news, /再看一眼/);
  assert.equal(view.doc.caughtUp(), true);
  await view.adopt();
  assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e3'].text], [at(6), '外部新文字']); // 现在的间距（2 倍）的 3 倍
});

test('重连时别处变了：读到之后照样采纳，别处的新内容留着', async (t) => {
  const { env, open, at, others, docs } = await setup(t);
  const read = Promise.withResolvers();
  const view = await open({ relist: () => read.promise });
  await view.turn(3);
  view.cut();
  await others(update('e4', { text: '外部新文字' }));
  view.resync(await env.buffer.snapshot(env.id));
  const adopting = view.adopt();
  await sleep(100);
  read.resolve();
  await adopting;
  assert.equal(view.state().problem, null);
  assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e4'].text], [at(3), '外部新文字']);
});

test('白板没变、页面后来才量到的尺寸也算进去', async (t) => {
  const { open } = await setup(t, BELOW);
  const view = await open();
  reportMeasure('e1', { w: 500, h: 300 });
  await view.turn(2);
  assert.equal(panel.open.shown.changes['elements/e3'].y, 300);
  // 撤销之后就是这样：白板先变，画出来才量到。
  reportMeasure('e1', { w: 500, h: 412 }, 'real');
  await view.turn(3);
  assert.equal(panel.open.shown.changes['elements/e3'].y, 412);
});

test('重新载入后，采纳前那几处的大小没画出来过：照那时的样子量，不拿现在的顶替', async (t) => {
  const { open } = await setup(t, BELOW);
  let view = await open();
  reportMeasure('e1', { w: 500, h: 300 });
  await view.turn(2);
  await view.adopt();
  assert.equal(view.state().problem, null);
  const asked = [];
  panel.setMeasureUnseen((element) => (asked.push([element.id, element.wrap]), { w: 500, h: 310 }));
  t.after(() => panel.setMeasureUnseen(() => undefined));
  view = await open();
  reportMeasure('e1', { w: 280, h: 640 });
  await view.turn(3);
  assert.equal(panel.open.shown.changes['elements/e1'].wrap, 320);
  assert.equal(panel.open.shown.changes['elements/e3'].y, 310);
  assert.deepEqual(asked.filter(([id]) => id === 'e1'), [['e1', undefined]]);
});

// ---------- 依据覆盖交出去的全部内容 ----------

test('方案读白板标题，别处只改了标题：采纳写进去的是新标题', async (t) => {
  const { open, others, docs } = await setup(t, `(inputs, artifact) => [{ op: 'update', path: 'elements/e3', patch: { text: artifact.docs['board/meta'].title + ' ' + inputs.times } }]`);
  const view = await open();
  await view.turn(2);
  await others({ op: 'update', path: 'board/meta', patch: { title: '新标题' } });
  await waitFor(() => view.doc.value().title === '新标题', '标题到了这一页');
  await view.adopt(); // 效果跟着变了：请人再看一眼，或已经重算过、直接写进去
  if (view.state().news) await view.adopt();
  assert.equal((await docs())['elements/e3'].text, '新标题 2');
});

test('看着效果时别处只改了标题：效果跟着重算', async (t) => {
  const { open, others } = await setup(t, `(inputs, artifact) => [{ op: 'update', path: 'elements/e3', patch: { text: artifact.docs['board/meta'].title + ' ' + inputs.times } }]`);
  const view = await open();
  await view.turn(2);
  await others({ op: 'update', path: 'board/meta', patch: { title: '新标题' } });
  await waitFor(() => panel.open.shown?.changes['elements/e3']?.text === '新标题 2', '重算');
});

// ---------- 采纳期间重连 ----------

test('采纳期间重连，写成的那一版排在重读后面：等白板读到再放进撤销栈，一步退回；别人同时改的不算', async (t) => {
  const { env, net, open, at, others, docs } = await setup(t);
  const read = Promise.withResolvers();
  const view = await open({ relist: () => read.promise });
  await view.turn(2);
  const release = net.hold('/commit');
  view.cut();
  const adopting = view.adopt();
  await waitFor(async () => (await docs())['elements/e3'].x === at(2), '模块写成');
  await others(update('e4', { text: '别人改的' }));
  view.resync(await env.buffer.snapshot(env.id));
  release();
  await sleep(150);
  assert.equal(view.doc.caughtUp(), false);
  assert.deepEqual([view.steps.length, view.state().busy], [0, true]);
  read.resolve();
  await adopting;
  assert.equal(view.state().problem, null);
  assert.equal(view.times(), 2);
  assert.equal(view.steps.length, 1);
  assert.deepEqual([...view.steps[0].ids], ['e3']);
  await view.undo();
  assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e4'].text], [at(1), '别人改的']);
});

for (const readable of [true, false]) {
  test(`写成的那一版还连带改了别的（${readable ? '读得到' : '读不到'}）：${readable ? '一起退回' : '只退回要写的那些'}`, async (t) => {
    const { open, at, others, docs } = await setup(t);
    const view = await open();
    const { text } = (await docs())['elements/e4'];
    const host = page.session.proposals;
    const { commit } = host;
    t.after(() => Object.assign(host, { commit }));
    host.commit = async (...args) => {
      const receipt = await commit(...args);
      await others(update('e4', { text: '连带改的' }));
      await waitFor(() => host.version() > receipt.version, '到了这一页');
      return { ...receipt, changed: [...receipt.changed, 'elements/e4'] };
    };
    host.statesOf = async () => {
      if (!readable) throw Object.assign(new Error('读不到'), { code: 'unavailable' });
      return { before: {}, after: await docs() };
    };
    await view.turn(2);
    await view.adopt();
    await view.undo();
    assert.deepEqual([(await docs())['elements/e3'].x, (await docs())['elements/e4'].text], [at(1), readable ? text : '连带改的']);
  });
}

// ---------- 采纳了很多次 ----------

for (const [name, between] of [['一次接一次', null], ['中间别处也在改', true]]) {
  // 考的是算得对不对，不考快慢：头一次要把这么多次采纳之前的样子都读回来，机器忙时远不止几秒。
  test(`采纳 130 次再打开（${name}）：还是从第一次之前算`, { timeout: 180_000 }, async (t) => {
    const { open, at, others, adoptedAt } = await setup(t);
    for (let n = 1; n <= 130; n += 1) {
      await adoptedAt(1 + (n % 7) / 2 + 0.5);
      if (between && n % 3 === 0) await others(update('e4', { text: `第 ${n} 次之后` }));
    }
    const view = await open();
    await view.turn(2, { timeout: 30_000 });
    await waitFor(() => 'elements/e3' in view.effect(), '算出来', 20_000);
    assert.deepEqual(view.effect(), { 'elements/e3': at(2) });
  });
}

test('采纳很多次、中间那处被人改过：从人改过的样子算，不是最早的，也不是中间哪次采纳后的', async (t) => {
  const { open, at, others, adoptedAt } = await setup(t);
  for (let n = 1; n <= 12; n += 1) await adoptedAt(1 + n / 4);
  await others(update('e3', { x: at(1.6) }));
  for (let n = 1; n <= 12; n += 1) await adoptedAt(4 + n / 4);
  const view = await open();
  await view.turn(3);
  await waitFor(() => 'elements/e3' in view.effect(), '算出来');
  assert.deepEqual(view.effect(), { 'elements/e3': at(4.8) });
});

test('版本记录里有一次读不出来、追不到头：当作没有采纳前可回，控件回默认', async (t) => {
  const { env, open, at, others, adoptedAt } = await setup(t);
  await adoptedAt(2);
  await others(update('e4', { text: '隔开' }));
  await adoptedAt(3);
  const { handler } = env;
  const [first] = (await env.svc('GET', `/files/${env.id}/proposals`)).body.proposals[0].adopted;
  env.handler = async (request, context) => (new URL(request.url).pathname.endsWith(`/operations/${first.operation}`)
    ? new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这次提交' } }), { status: 404 })
    : handler(request, context));
  const view = await open();
  await waitFor(() => view.times() === 1, '控件回默认');
  await view.turn(2);
  assert.deepEqual(view.effect(), { 'elements/e3': at(6) });
});

// ---------- 版本记录一时读不到 ----------

for (const part of ['/history/', '/operations/', '/adoptions']) {
  test(`重新打开时 ${part} 一时读不到：不在采纳后的样子上算，读到了自己接着算`, async (t) => {
    const { net, open, at, docs } = await setup(t);
    let view = await open();
    await view.turn(2);
    await view.adopt();
    const recover = net.fail(part);
    view = await open();
    await view.turn(3, { patient: false });
    assert.deepEqual([view.effect(), view.state().ready], [{}, false]);
    assert.match(view.state().problem, /还没读到/);
    recover();
    await waitFor(() => 'elements/e3' in view.effect(), '读到了接着算', 8000);
    assert.deepEqual([view.effect(), view.state().problem, view.state().ready], [{ 'elements/e3': at(3) }, null, true]);
    await view.adopt();
    assert.equal((await docs())['elements/e3'].x, at(3));
  });
}

test('重新打开、还没动控件时一时读不到：之后读到了，控件停在采纳的取值，再拨不叠加', async (t) => {
  const { net, open, at, others } = await setup(t);
  let view = await open();
  await view.turn(2);
  await view.adopt();
  await others(update('e4', { text: '别处' }));
  const recover = net.fail('/history/');
  view = await open();
  await sleep(400);
  recover();
  await waitFor(() => !panel.open.learning, '读到了', 5000);
  assert.equal(view.times(), 2);
  await view.turn(4);
  assert.deepEqual(view.effect(), { 'elements/e3': at(4) });
});
