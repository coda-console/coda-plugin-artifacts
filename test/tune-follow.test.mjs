// 参数页的面板跟着文件里的数停（真的模块、视图能力、编辑器的面板模型）：编号和参数同名的控件不用写 start；
// 人没拨过的控件不会把任何一处手改的数写回去；撤掉的采纳，页里的面板、浮窗、名字那一排、清单上的标记说的一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { editorSource } from './support/editor.mjs';
import { FEEL, tuneView } from './support/tune-view.mjs';

const load = editorSource({ 'ui/src/index': 'export const toast = { add() {} };' });
const { dockPanel } = await load('tune-editor/src/tune');
const { tuneDock } = await load('editor-kit/src/tune/index');
const { createTalk } = await load('tune-editor/src/talk');
const { tunePanels } = await load('tune-editor/src/panels');

// 停的数都写成和文件对不上的：照它算就会改回去。弹跳是抽象的，没拨过时算出来是 0，也不许写。力气归两个控件。
const SOURCE = { ...FEEL, force: 0 };
const PANEL = {
  title: '手感',
  controls: [
    { id: 'gravity', kind: 'slider', label: '重力', min: 600, max: 3600, value: 600 },
    { id: 'jumpSpeed', kind: 'slider', label: '起跳', min: 100, max: 1000, value: 100 },
    { id: 'bounce', kind: 'slider', label: '弹跳', min: 0, max: 100, value: 0 },
  ],
  compute: '(inputs, artifact, kit) => kit.set({ gravity: inputs.gravity, jumpSpeed: inputs.jumpSpeed, shake: inputs.bounce, force: inputs.gravity + inputs.jumpSpeed })',
};
const content = `${JSON.stringify(SOURCE, null, 2)}\n`;
const STALE = '参数刚变了，效果已经重算，再看一眼';
const same = async (read, wanted, what) => {
  const is = () => JSON.stringify(read()) === JSON.stringify(wanted);
  await waitFor(is, what).catch(() => assert.deepEqual(read(), wanted, what));
};
const opened = async (view, page) => {
  await waitFor(() => page.proposals.list().length === 1, '面板到了页面');
  return page.panels.open(page.proposals.list()[0].id);
};

test('同名的控件停在文件里的数上；手改了，没拨过的跟过去，拨过的不动、没拨过的管的数一处不写回', async (t) => {
  const view = await tuneView(t, { content, panel: PANEL });
  const page = await view.open();
  await view.propose();
  const panel = await opened(view, page);
  const inputs = () => panel.state().inputs;
  assert.deepEqual(inputs(), { gravity: 1800, jumpSpeed: 620, bounce: 0 }, '一打开就照文件里的停，不先闪一下写死的数');
  assert.deepEqual([page.trying(), panel.state().dirty, panel.state().ready], [null, false, false]);

  panel.set({ gravity: 2400 });
  await same(page.trying, { gravity: 2400, force: 3020 }, '只改重力和力气');
  // 人在清单上改、助手改：起跳跟过去，震动那根没拨过，不动。
  page.params.set({ jumpSpeed: 700 });
  await same(page.trying, { gravity: 2400, force: 3100 }, '按新的起跳算');
  await view.agent({ shake: 9 });
  await waitFor(() => page.values().shake === 9, '助手改的到了');
  await same(inputs, { gravity: 2400, jumpSpeed: 700, bounce: 0 }, '起跳跟过去');
  await waitFor(() => panel.state().ready, '算好了');
  await panel.adopt();
  await waitFor(async () => (await view.onDisk()).gravity === 2400, '写进文件');
  assert.deepEqual(await view.onDisk(), { ...SOURCE, gravity: 2400, jumpSpeed: 700, shake: 9, force: 3100 });

  // 撤销，没拨过的滑杆当场回去。
  await page.params.settled();
  assert.equal(page.params.undo(), true);
  assert.deepEqual([page.values().gravity, inputs().gravity], [1800, 1800]);
  page.params.redo();
  assert.equal(inputs().gravity, 2400);

  // 拨回原来写死的那个数，也照样写。
  panel.set({ gravity: 600 });
  await same(page.trying, { gravity: 600, force: 1300 }, '拨到 value 上也算拨过');
});

test('停在哪：超出范围的停在头上，对不上类型、选项里没有的照 value；都不改文件', async (t) => {
  const controls = [
    { id: 'gravity', kind: 'slider', label: '重力', min: 600, max: 900, value: 700 },
    { id: 'trail', kind: 'toggle', label: '拖尾', value: false },
    { id: 'title', kind: 'choice', label: '名字', options: [{ value: '甲', label: '甲' }, { value: '乙', label: '乙' }], value: '甲' },
    { id: 'shake', kind: 'toggle', label: '震动', value: false },
    { id: 'jumpSpeed', kind: 'slider', label: '起跳', min: 100, max: 1000, value: 100 },
  ];
  const view = await tuneView(t, { content, panel: { title: '手感', controls, compute: '(inputs, artifact, kit) => kit.set(inputs)' } });
  const page = await view.open();
  await view.propose();
  const panel = await opened(view, page);
  await same(() => panel.state().inputs, { gravity: 900, trail: true, title: '甲', shake: false, jumpSpeed: 620 }, '各停各的');
  panel.set({ jumpSpeed: 640 });
  await same(page.trying, { jumpSpeed: 640 }, '停得不准的几个都不写');
});

test('弹成浮窗、停回来只带拨过的：没拨过的照那时候文件里的停，那边放回去了的这边也放回去', async (t) => {
  const view = await tuneView(t, { content, panel: PANEL });
  const [page, float] = [await view.open(), await view.open()];
  await view.propose();
  const panel = await opened(view, page);
  const { id } = panel.proposal();
  await same(() => panel.state().inputs, { gravity: 1800, jumpSpeed: 620, bounce: 0 }, '停好了');
  assert.deepEqual(page.panels.carry(), { proposal: id, inputs: null });
  panel.set({ gravity: 2400, bounce: 30 });
  assert.deepEqual(page.panels.carry(), { proposal: id, inputs: { gravity: 2400, bounce: 30 } });
  const carried = structuredClone(page.panels.carry());
  await view.agent({ jumpSpeed: 900 });
  await waitFor(() => float.values().jumpSpeed === 900, '到了');
  float.panels.bring(carried);
  const there = await opened(view, float);
  await same(() => there.state().inputs, { gravity: 2400, jumpSpeed: 900, bounce: 30 }, '起跳照现在的');
  await same(float.trying, { gravity: 2400, shake: 30, force: 3300 }, '效果接着');
  there.reset();
  there.set({ bounce: 50 });
  page.panels.bring(structuredClone(float.panels.carry()));
  await same(() => panel.state().inputs, { gravity: 1800, jumpSpeed: 900, bounce: 50 }, '重力放回去了');
  await same(page.trying, { shake: 50 }, '重力不再改');
  float.panels.dismiss();
  assert.equal(float.panels.carry().inputs, null);
});

test('一个都没拨过、停着就有改动的面板（没有同名的控件）：带过去照样画着', async (t) => {
  const controls = [{ id: 'mood', kind: 'slider', label: '手感', min: 0, max: 10, value: 7 }];
  const view = await tuneView(t, { content, panel: { title: '手感', controls, compute: '(inputs, artifact, kit) => kit.set({ shake: inputs.mood })' } });
  const page = await view.open();
  await view.propose();
  const panel = await opened(view, page);
  await same(page.trying, { shake: 7 }, '打开就画');
  assert.deepEqual(page.panels.carry().inputs, {});
  page.panels.bring(page.panels.carry());
  await same(() => [page.trying(), panel.state().inputs], [{ shake: 7 }, { mood: 7 }], '照样画着');
});

/** 照浮窗和外框的样子把「调整」接上（只剩这一块，一直开着），和清单上的标记一起读。 */
function shows(t, page) {
  let tabs = [];
  const state = { layer: null, block: 'tune', popped: true, reviewing: false, away: false };
  const none = () => () => {};
  const changed = new Set();
  const dock = tuneDock({
    assistant() {}, block: (_, next) => void (tabs = next?.tabs ?? tabs), open() {}, went() {}, motion: { finger() {}, scrolled() {}, hold() {} }, state: { get: () => state, subscribe: none },
  }, {
    subscribe(listener) {
      changed.add(listener);
      const stops = [page.proposals.onChange(listener), page.params.onChange(listener)];
      return () => stops.forEach((stop) => stop());
    },
    shelf: () => page.proposals.shelf(), selected: () => new Set(), proposal: (id) => page.proposals.list().find((one) => one.id === id), threads: () => [], canEdit: () => true, canComment: () => false,
    version: () => page.proposals.version(), content: () => page.params.docs(), open: (id) => dockPanel(page.proposals, page.panels, id, () => changed.forEach((listener) => listener())),
    see() {}, redo: async () => true, forget() {}, wish: async () => false, resend() {}, goThread() {}, unsure: '不确定',
  }, () => none);
  const talk = createTalk({
    scope: '["s","f"]', comments: page.comments, agent: null, history: null, useHistoryAvailable: () => false, preview() {}, has: () => true, reveal() {}, shelf: () => page.proposals.shelf(), openPanel() {}, openLink() {}, changed() {},
  });
  t.after(() => {
    talk.stop();
    dock.destroy();
  });
  return {
    dock,
    /** 名字后面的勾、面板上说的、清单上那颗滑杆形的标记（还没采纳才有）。 */
    said() {
      const body = dock.body();
      const said = body.kind === 'panel' ? (body.adopted !== null ? '采纳过' : body.note?.text ?? '') : body.kind;
      return { tick: tabs[0]?.done, said, mark: talk.all().get('gravity')?.kind === 'tune' };
    },
  };
}

test('小勾：采纳、撤销、重做、别人改回去——页里的面板、浮窗、名字那一排、清单上的标记说的一样', async (t) => {
  const view = await tuneView(t, { content, panel: PANEL });
  const [page, float] = [await view.open(), await view.open()];
  await view.propose();
  await waitFor(() => page.proposals.shelf()?.panels.length === 1 && float.proposals.shelf()?.panels.length === 1, '两处都有了');
  const both = [shows(t, page), shows(t, float)];
  const all = async (wanted, what) => {
    for (const one of both) await same(one.said, wanted, what);
  };
  const [no, yes] = [{ tick: false, said: '', mark: true }, { tick: true, said: '采纳过', mark: false }];
  await all(no, '还没采纳');
  // 在浮窗里采纳。
  both[1].dock.input('gravity', 2400);
  await waitFor(() => both[1].dock.body().canAdopt, '算好了');
  both[1].dock.adopt();
  await all(yes, '采纳了');
  float.params.undo();
  await all(no, '退掉了');
  float.params.redo();
  await all(yes, '重做回来');
  // 退掉的还在路上：这一处当场就不算了，不等回答。
  await float.params.settled();
  const go = view.net.hold('/write');
  float.params.undo();
  await same(both[1].said, no, '当场不算');
  assert.equal((await view.now()).gravity, 2400, '还没到模块');
  go();
  await all(no, '都不算');
  float.params.redo();
  await all(yes, '又重做回来');
  await view.agent({ gravity: 1800, force: 0 });
  await all(no, '别人改回去了');
  // 换一页打开（什么都重新读）：一样。
  const again = shows(t, await view.open());
  await same(again.said, no, '重开也一样');
  // 清单早就读到了才挂上编辑器。
  const late = await view.open();
  await waitFor(() => late.proposals.shelf()?.panels[0]?.adopted === false, '读到了');
  const panels = tunePanels(late.proposals, late.params);
  t.after(() => panels.close());
  await same(shows(t, { ...late, panels }).said, no, '晚挂上的也一样');
});

/** 随机走一遍，拿一张普通的表核对。`seen`：走到过的几种情形。 */
async function walk(t, seed, seen) {
  const rand = random(seed);
  const view = await tuneView(t, { content, panel: PANEL });
  const [page, other] = [await view.open(), await view.open()];
  await view.propose();
  const panel = await opened(view, page);
  const file = { ...SOURCE };
  const moved = {}; // 拨过、还没落定的
  const adoptions = []; // 各改了哪几个参数：名字 → [原来, 后来]
  const RANGE = { gravity: [600, 3600], jumpSpeed: [100, 1000], bounce: [0, 100] };
  const log = [];
  /** 不看实现：拨过的控件管的参数按拨的算，别的一处不动。 */
  const effect = () => {
    const now = { gravity: moved.gravity ?? file.gravity, jumpSpeed: moved.jumpSpeed ?? file.jumpSpeed };
    const next = { ...now, ...('bounce' in moved ? { shake: moved.bounce } : {}), ...('gravity' in moved || 'jumpSpeed' in moved ? { force: now.gravity + now.jumpSpeed } : {}) };
    return Object.fromEntries(Object.entries(next).filter(([name, value]) => file[name] !== value));
  };
  const sorted = (values) => values && Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
  const settle = async (what) => {
    await same(page.values, { ...file }, `${what}：清单`);
    const wanted = effect();
    await same(() => sorted(page.trying()) ?? {}, sorted(wanted), `${what}：正试着的`);
    const { gravity, jumpSpeed } = { ...file, ...moved };
    await same(() => { const at = panel.state().inputs; return [at.gravity, at.jumpSpeed]; }, [gravity, jumpSpeed], `${what}：控件`);
    if ('bounce' in moved) assert.equal(panel.state().inputs.bounce, moved.bounce, what);
    // 采纳改过的参数都回到头一次采纳前，才算没采纳过。
    const first = {};
    for (const one of adoptions) for (const [name, [was]] of Object.entries(one)) first[name] ??= was;
    const back = Object.entries(first).every(([name, was]) => file[name] === was);
    if (adoptions.length > 0 && back) seen.add('全撤回了');
    await same(() => [page, other].map((one) => one.proposals.shelf().panels[0].adopted), Array(2).fill(adoptions.length > 0 && !back), `${what}：勾`);
  };
  await settle('打开');
  for (let step = 0; step < 16; step += 1) {
    const kind = rand.pick(['turn', 'turn', 'turn', 'hand', 'hand', 'theirs', 'adopt', 'adopt', 'adopt', 'undo', 'undo', 'redo', 'reset', 'reopen']);
    const what = `种子 ${seed} 第 ${step} 步 ${kind}（${log.join('，')}）`;
    if (kind === 'turn') {
      const id = rand.pick(Object.keys(RANGE));
      const value = rand.pick([RANGE[id][0], RANGE[id][0] + rand.int(RANGE[id][1] - RANGE[id][0]), file[id] ?? 0]);
      moved[id] = value;
      panel.set({ [id]: value });
      log.push(`拨 ${id}=${value}`);
    } else if (kind === 'hand' || kind === 'theirs') {
      const name = rand.pick(['gravity', 'jumpSpeed', 'shake', 'force']);
      const [low, high] = RANGE[name] ?? [0, 100];
      const value = low + rand.int(high - low);
      if (Object.keys(moved).length > 0 && !(name in moved)) seen.add('拨过以后手改别的');
      if (kind === 'hand') page.params.set({ [name]: value });
      else {
        // 同一个参数上自己写的还没落下去时别人也写，谁后到算谁的（view-params 里核对）；这里等自己的先落。
        await page.params.settled();
        await view.agent({ [name]: value });
      }
      file[name] = value;
      log.push(`${kind === 'hand' ? '手改' : '别人改'} ${name}=${value}`);
    } else if (kind === 'adopt') {
      const wanted = effect();
      if (Object.keys(wanted).length === 0) continue;
      await waitFor(() => panel.state().ready, `${what}：可以采纳`);
      await panel.adopt();
      assert.equal(panel.state().problem, null, what);
      // 要写的几处别人刚改过：这一下不写，重算好再点一次。自己刚改的不用。
      if (panel.state().news === STALE) {
        assert.ok(log.slice(-3).some((one) => one.startsWith('别人改')), `${what}：没人改过却没写`);
        seen.add('再点一次');
        await waitFor(() => panel.state().ready, `${what}：重算好了`);
        await panel.adopt();
        assert.equal(panel.state().news, null, what);
      }
      log.push('采纳');
      if (Object.keys(moved).length < 3) seen.add('部分采纳');
      adoptions.push(Object.fromEntries(Object.entries(wanted).map(([name, value]) => [name, [file[name], value]])));
      Object.assign(file, wanted);
      for (const id of Object.keys(moved)) delete moved[id];
    } else if (kind === 'undo' || kind === 'redo') {
      await page.params.settled();
      // 退成什么样另有测试核对（view-params）；这里只看退了以后面板跟不跟得上。
      if (page.params[kind]() !== true) continue;
      Object.assign(file, page.values());
      seen.add(kind);
      log.push(kind);
    } else if (kind === 'reset') {
      panel.reset();
      for (const id of Object.keys(moved)) delete moved[id];
      log.push('还原');
    } else {
      // 带着拨过的到别处转一圈回来。
      page.panels.bring(structuredClone(page.panels.carry()));
      log.push('来回带');
    }
    await settle(what);
  }
  await page.params.settled();
  assert.deepEqual(await view.now(), file);
}

const SEEDS = 10;
test('随机：拨、手改、别人改、采纳、撤销、重做、还原——没拨过的控件管的数从不被写回去，两页的勾和文件对得上', async (t) => {
  const seen = new Set();
  for (let seed = 1; seed <= SEEDS; seed += 1) await t.test(`种子 ${seed}`, (t) => walk(t, seed, seen));
  for (const kind of ['拨过以后手改别的', '部分采纳', 'undo', 'redo', '全撤回了', '再点一次']) assert.ok(seen.has(kind), `没走到：${kind}`);
});
