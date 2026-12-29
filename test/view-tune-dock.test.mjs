// 调整面板接到外框上的那一半（tune/pick.ts、tune/dock.ts）：开哪一块、什么时候开什么时候关。外框和格式都用替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { panelShelf } from '../plugin/lib/proposal/shelf.mjs';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { firstPanel, keptPanel, tabsOf, tuneCount } = await load('editor-kit/src/tune/pick');
const { tuneDock } = await load('editor-kit/src/tune/dock');

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const proposal = (id, thread, n, more = {}) => ({ id, thread, title: `板 ${id}`, at: at(n), adopted: [], seen: false, controls: [], presets: [], givenVersion: 1, ...more });
const thread = (id, more = {}) => ({ id, status: 'open', anchor: '', label: id, location: {}, messages: [], ...more });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function fakeChrome() {
  const listeners = new Set();
  let state = { block: null };
  const chrome = {
    opens: [],
    holds: [],
    counts: null,
    offered: null,
    offers: 0,
    state: { get: () => state, subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)) },
    set(block) {
      if (state.block === block) return;
      state = { block };
      for (const listener of [...listeners]) listener();
    },
    assistant(value) {
      chrome.counts = value.tune;
    },
    block(name, offered) {
      assert.equal(name, 'tune');
      chrome.offered = offered;
      chrome.offers += 1;
    },
    open(name, tab) {
      chrome.opens.push(tab);
      chrome.set(name);
      if (tab !== undefined) chrome.offered.pick(tab);
    },
    went: () => chrome.set(null),
    motion: { hold: (on) => chrome.holds.push(on) },
  };
  return chrome;
}

/** 一份假的格式：面板清单照模块那份排法造；开着的面板记在 `live` 里。 */
function fakeSource(given = {}) {
  const listeners = new Set();
  const world = { proposals: [], threads: [], selected: new Set(), version: 1, content: {}, changes: true, ...given };
  const source = {
    world,
    live: new Set(),
    calls: [],
    asked: 0,
    changed() {
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    shelf: () => (world.proposals === undefined ? undefined : world.proposals === null ? null : panelShelf(world.proposals, world.threads)),
    selected: () => world.selected,
    proposal: (id) => world.proposals?.find((one) => one.id === id),
    threads: () => world.threads,
    canEdit: () => true,
    canComment: () => true,
    version: () => world.version,
    content: () => world.content,
    open(id) {
      if (!source.proposal(id)) return null;
      const handle = {
        id,
        current: { inputs: {}, busy: false, dirty: false, adopted: null, unsure: 0, last: null },
        state: () => handle.current,
        enabled: () => true,
        stands: () => false,
        async restChanges() {
          source.asked += 1;
          return world.changes;
        },
        set: (control, value) => source.calls.push(['set', id, control, value]),
        preset: () => source.calls.push(['preset', id]),
        hold: (on) => source.calls.push(['hold', id, on]),
        adopt: () => source.calls.push(['adopt', id]),
        reset: () => source.calls.push(['reset', id]),
        close() {
          assert.ok(source.live.delete(handle), '收起的是开着的那一块');
        },
      };
      source.live.add(handle);
      source.calls.push(['open', id]);
      return handle;
    },
    see: (id) => source.calls.push(['see', id]),
    redo: async () => true,
    forget: (ids) => source.calls.push(['forget', ...ids]),
    async wish(text) {
      source.calls.push(['wish', text]);
      return true;
    },
    resend: () => {},
    goThread: (id) => source.calls.push(['go', id]),
    unsure: '不知道写进去没有',
  };
  return source;
}

const setup = (world) => {
  const chrome = fakeChrome();
  const source = fakeSource(world);
  const dock = tuneDock(chrome, source, () => {});
  return { chrome, source, dock };
};
const openIds = (source) => [...source.live].map((handle) => handle.id);
const two = () => ({ proposals: [proposal('p1', 't1', 1, { seen: true }), proposal('p2', 't2', 2, { seen: true })], threads: [thread('t1'), thread('t2')] });

test('没开那一块时不开面板；右上只改数和点，新面板来了也不自己弹', () => {
  const { chrome, source } = setup(two());
  assert.deepEqual([chrome.counts, openIds(source), chrome.opens], [{ count: 2, fresh: false, ready: true }, [], []]);
  source.world.proposals = [...source.world.proposals, proposal('p3', 't3', 3)];
  source.world.threads = [...source.world.threads, thread('t3')];
  source.changed();
  assert.deepEqual([chrome.counts, openIds(source), chrome.opens, chrome.state.get().block], [{ count: 3, fresh: true, ready: true }, [], [], null]);
});

test('块开着就开着停在那一块的面板，收起、换别的块就收起效果；看过只告诉宿主一次', () => {
  const { chrome, source, dock } = setup({ proposals: [proposal('p1', 't1', 1)], threads: [thread('t1')] });
  chrome.set('tune');
  assert.deepEqual([openIds(source), dock.current()], [['p1'], 'p1']);
  chrome.set('comments');
  assert.deepEqual([openIds(source), dock.current()], [[], null]);
  chrome.set('tune');
  chrome.set(null);
  assert.deepEqual(openIds(source), []);
  assert.equal(source.calls.filter(([name]) => name === 'see').length, 1);
});

test('直接开到某一块：图钉和小卡片走这里；换一块时先收起上一块', () => {
  const { chrome, source, dock } = setup(two());
  dock.open('p1');
  assert.deepEqual([chrome.opens, openIds(source), chrome.offered.current], [['p1'], ['p1'], 'p1']);
  chrome.offered.pick('p2');
  assert.deepEqual([openIds(source), dock.current()], [['p2'], 'p2']);
});

test('开着的那块换了新的就跟到新的；那条批注处理掉了就换一块，停着的取值不要了', () => {
  const { chrome, source, dock } = setup(two());
  dock.open('p1');
  source.world.proposals = [proposal('p9', 't1', 9), source.world.proposals[1]];
  source.changed();
  assert.deepEqual([openIds(source), dock.current()], [['p9'], 'p9']);
  source.world.threads = [thread('t1', { status: 'resolved' }), thread('t2')];
  source.changed();
  assert.deepEqual([openIds(source), dock.current()], [['p2'], 'p2']);
  assert.deepEqual(source.calls.filter(([name]) => name === 'forget'), [['forget', 'p9']]);
});

test('清单没变不重交那一块：里头不会因此重画', () => {
  const { chrome, source } = setup(two());
  const before = chrome.offers;
  source.changed();
  source.changed();
  assert.equal(chrome.offers, before);
});

test('这个宿主没有面板：不摆「调整」；清单还没读到：按钮在、里头是等', () => {
  const none = setup({ proposals: undefined });
  assert.equal(none.chrome.counts, null);
  const loading = setup({ proposals: null });
  assert.deepEqual([loading.chrome.counts, loading.dock.body()], [{ count: 0, fresh: false, ready: false }, { kind: 'loading' }]);
});

test('内容变过没有：没动过内容时不算；内容每变一次算一次；拨过控件照样算，按着滑杆时等松手', async () => {
  const { source, dock, chrome } = setup({ proposals: [proposal('p1', 't1', 1)], threads: [thread('t1')] });
  chrome.set('tune');
  await tick();
  assert.equal(source.asked, 0);
  assert.equal(dock.body().stale, null);
  source.world.version = 2;
  source.world.content = {};
  source.changed();
  await tick();
  assert.equal(source.asked, 1);
  assert.ok(dock.body().stale);
  for (const [answer, how] of [[() => Promise.reject(Object.assign(new Error('随便什么话'), { noEcho: true })), 'unheard'], [async () => false, 'failed'], [async () => true, 'sent']]) {
    source.redo = answer;
    dock.redo();
    await tick();
    assert.equal(dock.body().stale.redo, how);
  }
  source.changed();
  await tick();
  assert.equal(source.asked, 1);
  [...source.live][0].current = { ...[...source.live][0].current, dirty: true };
  source.world.content = {};
  source.changed();
  await tick();
  assert.equal(source.asked, 2);
  dock.hold(true);
  source.world.content = {};
  source.changed();
  await tick();
  assert.equal(source.asked, 2);
  dock.hold(false);
  await tick();
  assert.equal(source.asked, 3);
});

test('按住滑杆时外框不藏界面，面板也知道；拨、采纳、还原交给开着的那一块', () => {
  const { chrome, source, dock } = setup(two());
  dock.open('p1');
  dock.hold(true);
  dock.input('gap', 3);
  dock.hold(false);
  dock.adopt();
  dock.reset();
  assert.deepEqual(chrome.holds, [true, false]);
  assert.deepEqual(source.calls.filter(([name]) => !['open', 'see'].includes(name)), [['hold', 'p1', true], ['set', 'p1', 'gap', 3], ['hold', 'p1', false], ['adopt', 'p1'], ['reset', 'p1']]);
});

test('拆掉时收起效果、撤掉那一块，之后再有变化也不管', () => {
  const { chrome, source, dock } = setup(two());
  dock.open('p1');
  dock.destroy();
  assert.deepEqual([openIds(source), chrome.offered], [[], null]);
  source.changed();
  assert.deepEqual([openIds(source), chrome.offered], [[], null]);
});

// ---- 随机：和笨办法对 ----

function random(seed) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2 ** 32;
  };
  return { chance: (p) => next() < p, below: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)] };
}

/** 笨办法：清单逐条找。 */
function naiveFirst(panels, selected, last) {
  for (const panel of panels) if (selected.has(panel.thread)) return panel.id;
  for (const panel of panels) if (!panel.seen) return panel.id;
  return naiveKept(panels, last) ?? panels[0]?.id ?? null;
}
function naiveKept(panels, one) {
  if (!one) return null;
  for (const panel of panels) if (panel.id === one.id) return panel.id;
  for (const panel of panels) if (panel.thread === one.thread) return panel.id;
  return null;
}

test('随机：开、换、收、选中、来新的、换新的、采纳、批注处理掉，开着的那一块和笨办法一致', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const dice = random(seed * 2654435761);
    const { chrome, source, dock } = setup();
    const { world } = source;
    let n = 0;
    let current = null;
    let last = null;
    const trail = [];
    const settle = () => {
      const panels = source.shelf().panels;
      const open = chrome.state.get().block === 'tune';
      const id = (open ? naiveKept(panels, current) : null) ?? naiveFirst(panels, world.selected, last);
      const found = panels.find((panel) => panel.id === id);
      current = found ? { id: found.id, thread: found.thread } : null;
      if (open && current) last = current;
    };
    const steps = {
      corner: () => chrome.set(chrome.state.get().block === 'tune' ? null : 'tune'),
      other: () => chrome.set('comments'),
      tab: () => {
        const panels = source.shelf().panels;
        if (panels.length === 0) return false;
        const panel = dice.pick(panels);
        current = { id: panel.id, thread: panel.thread };
        if (chrome.state.get().block !== 'tune') dock.open(panel.id);
        else chrome.offered.pick(panel.id);
        last = current;
        return 'done';
      },
      select: () => {
        world.selected = new Set(world.threads.filter(() => dice.chance(0.25)).map((one) => one.id));
        source.changed();
      },
      arrive: () => {
        n += 1;
        const reuse = world.threads.length > 0 && dice.chance(0.5);
        const id = reuse ? dice.pick(world.threads).id : `t${n}`;
        if (!reuse) world.threads = [...world.threads, thread(id)];
        world.proposals = [...world.proposals.filter((one) => one.thread !== id), proposal(`p${n}`, id, n)];
        source.changed();
      },
      adopt: () => {
        if (world.proposals.length === 0) return false;
        const target = dice.pick(world.proposals).id;
        world.proposals = world.proposals.map((one) => (one.id === target ? { ...one, adopted: [{}], seen: true } : one));
        source.changed();
      },
      resolve: () => {
        if (world.threads.length === 0) return false;
        const target = dice.pick(world.threads).id;
        world.threads = world.threads.map((one) => (one.id === target ? { ...one, status: one.status === 'open' ? 'resolved' : 'open' } : one));
        source.changed();
      },
    };
    for (let i = 0; i < 40; i += 1) {
      const name = dice.pick(Object.keys(steps));
      trail.push(name);
      const before = chrome.opens.length;
      const done = steps[name]();
      if (done !== false && done !== 'done') settle();
      const where = `种子 ${seed}：${trail.join(' ')}`;
      const open = chrome.state.get().block === 'tune';
      const panels = source.shelf().panels;
      assert.deepEqual(openIds(source), open && current ? [current.id] : [], where);
      assert.deepEqual(chrome.counts, { count: panels.filter((panel) => !panel.adopted).length, fresh: source.shelf().unseen > 0, ready: true }, where);
      assert.equal(chrome.offered.current ?? null, current?.id ?? null, where);
      assert.deepEqual(chrome.offered.tabs.map((tab) => tab.id), panels.map((panel) => panel.id), where);
      // 只有人点（这里是换名字那一步）才叫得动外框打开。
      if (name !== 'tab') assert.equal(chrome.opens.length, before, where);
    }
    dock.destroy();
    assert.equal(source.live.size, 0);
  }
});

test('开哪一块、数和名字：纯函数', () => {
  const panels = [{ id: 'a', thread: 't1', title: '甲', adopted: false, seen: true }, { id: 'b', thread: 't2', title: '乙', adopted: true, seen: false }];
  assert.deepEqual(tabsOf(panels), [{ id: 'a', label: '甲', done: false, fresh: false }, { id: 'b', label: '乙', done: true, fresh: true }]);
  assert.deepEqual([tuneCount(null), tuneCount({ pending: 2, unseen: 0 })], [{ count: 0, fresh: false, ready: false }, { count: 2, fresh: false, ready: true }], '清单没到手的 0 和真的 0 分得开');
  assert.equal(firstPanel([], { selected: new Set(), last: null }), null);
  assert.equal(firstPanel(panels, { selected: new Set(), last: null }).id, 'b');
  assert.equal(firstPanel(panels, { selected: new Set(['t1']), last: null }).id, 'a');
  assert.deepEqual(keptPanel({ id: 'gone', thread: 't2' }, panels), { id: 'b', thread: 't2' });
  assert.equal(keptPanel({ id: 'gone', thread: 'no' }, panels), null);
});

test('调整草稿跨开合和重载，发送只移除提交的文字', async () => {
  let kept = null;
  let finish;
  const draft = {read: () => kept, write: (next) => { kept = next; }};
  const source = fakeSource();
  source.wishDraft = draft;
  source.wish = () => new Promise((resolve) => { finish = resolve; });
  const make = () => tuneDock(fakeChrome(), source, () => () => {});
  const first = make();
  first.writeWish('原来写的');
  first.destroy();
  const second = make();
  assert.equal(second.body().text, '原来写的');
  const result = second.wish('原来写的');
  second.writeWish('原来写的，再补一句');
  finish(true);
  assert.equal(await result, true);
  assert.equal(second.body().text, '，再补一句');
  assert.equal(kept, '，再补一句');
  second.destroy();
});

test('「想怎么调」那句话带编号：没成再点、重新打开再点是同一个，改了字换一个，成了就丢掉', async () => {
  const memory = (kept = null) => ({ read: () => kept, write: (text) => { kept = text; } });
  const [draft, number] = [memory(), memory()];
  const asked = [];
  let ok = false;
  const make = () => tuneDock(fakeChrome(), Object.assign(fakeSource(), { wishDraft: draft, wishNumber: number, wish: async (_text, operation) => (asked.push(operation), ok) }), () => () => {});
  let dock = make();
  dock.writeWish('调亮一点');
  await dock.wish('调亮一点');
  await dock.wish('调亮一点');
  dock.destroy();
  dock = make();
  await dock.wish('调亮一点');
  assert.equal(typeof asked[0], 'string');
  assert.deepEqual([asked[1], asked[2]], [asked[0], asked[0]]);
  dock.writeWish('调暗一点');
  await dock.wish('调暗一点');
  assert.notEqual(asked[3], asked[0]);
  ok = true;
  await dock.wish('调暗一点');
  assert.equal(asked[4], asked[3]);
  assert.deepEqual([draft.read(), number.read()], [null, null]);
  dock.writeWish('调暗一点');
  await dock.wish('调暗一点');
  assert.notEqual(asked[5], asked[4]);
  dock.destroy();
  // 存着的编号是另一句话的（字在别的页改过）：不接着用。
  number.write(JSON.stringify({ text: '别的话', operation: 'c-other' }));
  dock = make();
  await dock.wish('调暗一点');
  assert.notEqual(asked[6], 'c-other');
  dock.destroy();
});
