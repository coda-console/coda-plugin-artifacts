// 调整面板的两个纯函数：交给外框什么（tune/nav.ts）、里头显示什么（tune/body.ts）。清单用模块那一份排法造。
import assert from 'node:assert/strict';
import test from 'node:test';
import { panelShelf } from '../plugin/lib/proposal/shelf.mjs';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { aboutElements, aboutRange, noLatch, tuneNav, tunePick } = await load('editor-kit/src/tune/nav');
const { fromWords, panelBody, wishOf } = await load('editor-kit/src/tune/body');
const { panelStore } = await load('editor-kit/src/proposals');

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const proposal = (id, thread, n, more = {}) => ({ id, thread, title: `板 ${id}`, at: at(n), adopted: [], seen: false, controls: [], ...more });
const thread = (id, ids, more = {}) => ({ id, status: 'open', anchor: '', label: id, location: { ids }, messages: [], ...more });
const nobody = () => false;
const step = (shelf, more = {}) => tuneNav(shelf, { open: false, about: nobody, latch: noLatch, ...more });

const THREADS = [thread('t1', ['a']), thread('t2', ['b', 'c']), thread('t3', ['d'])];

test('清单没读到和一块都没有是两回事：按钮都在，数是 0', () => {
  const loading = step(null);
  assert.equal(loading.loading, true);
  assert.deepEqual(loading.counts, { count: 0, fresh: false });
  const empty = step(panelShelf([], THREADS));
  assert.equal(empty.loading, false);
  assert.deepEqual([empty.tabs, empty.current, empty.see, empty.counts], [[], null, null, { count: 0, fresh: false }]);
});

test('先开哪一块：选中的那样东西的 → 有蓝点的 → 上次开着的 → 最新的', () => {
  const seen = [proposal('p1', 't1', 1, { seen: true }), proposal('p2', 't2', 2, { seen: true }), proposal('p3', 't3', 3, { seen: true, adopted: [{}] })];
  const shelf = panelShelf(seen, THREADS);
  // 最新的：按给出的时间，不按排的先后（采纳过的排在后面，但它最新）。
  assert.equal(step(shelf).current.id, 'p3');
  assert.equal(step(shelf, { latch: { current: null, last: 't1' } }).current.id, 'p1');
  const dotted = panelShelf([seen[0], { ...seen[1], seen: false }, seen[2]], THREADS);
  assert.equal(step(dotted, { latch: { current: null, last: 't1' } }).current.id, 'p2');
  const about = aboutElements(['d', 'z']);
  const chosen = step(dotted, { latch: { current: null, last: 't1' }, about });
  assert.equal(chosen.current.id, 'p3');
  assert.equal(chosen.selected.id, 'p3');
  // 几样一起说的批注：选中其中一样就算。
  assert.equal(step(shelf, { about: aboutElements(['c']) }).selected.id, 'p2');
  assert.equal(step(shelf, { about: aboutElements([]) }).selected, null);
});

test('开着的时候钉住：选别的不换；同一条批注换了新的就跟过去；那条没了才另挑', () => {
  const first = [proposal('p1', 't1', 1, { seen: true }), proposal('p2', 't2', 2, { seen: true })];
  const shelf = panelShelf(first, THREADS);
  const latch = tunePick(shelf, noLatch, 'p1');
  const open = step(shelf, { open: true, latch, about: aboutElements(['b']) });
  assert.equal(open.current.id, 'p1');
  assert.equal(open.selected.id, 'p2');
  assert.equal(open.see, null);
  // 关着时照规矩重挑。
  assert.equal(step(shelf, { latch, about: aboutElements(['b']) }).current.id, 'p2');
  // 助手在 t1 上换了一块：跟到新的上，记成看过。
  const replaced = panelShelf([proposal('p9', 't1', 9), first[1]], THREADS);
  const followed = step(replaced, { open: true, latch: open.latch });
  assert.deepEqual([followed.current.id, followed.see], ['p9', 'p9']);
  // 来了别的新的：不换，只带点。
  const added = panelShelf([...first, proposal('p3', 't3', 3)], THREADS);
  const stayed = step(added, { open: true, latch: open.latch });
  assert.deepEqual([stayed.current.id, stayed.see, stayed.counts.fresh, stayed.tabs.filter((tab) => tab.fresh).map((tab) => tab.id)], ['p1', null, true, ['p3']]);
  // 那条批注处理掉了。
  const gone = panelShelf(first, [{ ...THREADS[0], status: 'resolved' }, THREADS[1]]);
  assert.equal(step(gone, { open: true, latch: open.latch }).current.id, 'p2');
});

test('没开着不记看过；名字一排照清单的顺序，带勾和点；数只数没采纳的', () => {
  const shelf = panelShelf([proposal('p1', 't1', 1, { adopted: [{}] }), proposal('p2', 't2', 2, { seen: true }), proposal('p3', 't3', 3)], THREADS);
  const nav = step(shelf);
  assert.deepEqual(nav.tabs, [
    { id: 'p3', label: '板 p3', done: false, fresh: true },
    { id: 'p2', label: '板 p2', done: false, fresh: false },
    { id: 'p1', label: '板 p1', done: true, fresh: true },
  ]);
  assert.deepEqual([nav.counts, nav.see], [{ count: 2, fresh: true }, null]);
  assert.equal(step(shelf, { open: true, latch: nav.latch }).see, 'p3');
  assert.equal(tunePick(shelf, nav.latch, '没有这一块'), nav.latch);
});

test('文档：光标停在引文里或两头、选的那段沾着引文，都算说的是它', () => {
  const range = { from: 10, to: 20 };
  const is = (selection, found = range) => aboutRange(selection, () => found)({});
  assert.deepEqual([9, 10, 15, 20, 21].map((from) => is({ from, to: from })), [false, true, true, true, false]);
  assert.deepEqual([[0, 10], [0, 11], [19, 30], [20, 30], [0, 30], [12, 13]].map(([from, to]) => is({ from, to })), [false, true, true, false, true, true]);
  assert.equal(is({ from: 12, to: 13 }, null), false);
  assert.equal(is(null), false);
});

/* ------------------------------------------------------------------------ */
/* 随机：几块面板随手开、换、看、采纳、撤批注、来新的、换选中，和笨办法对照      */
/* ------------------------------------------------------------------------ */

function random(seed) {
  let state = seed >>> 0 || 1;
  return (bound) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % bound;
  };
}

/** 笨办法：直接从原始的几张表里一步步挑。 */
function expected({ panels, resolved, ids, selected, open, current, last }) {
  const live = [...panels.values()].filter((one) => !resolved.has(one.thread));
  const newestFirst = [...live].sort((a, b) => b.n - a.n);
  const order = [...newestFirst.filter((one) => !one.adopted), ...newestFirst.filter((one) => one.adopted)];
  const touched = order.filter((one) => ids.get(one.thread).some((id) => selected.has(id)));
  const sel = touched.filter((one) => !one.seen)[0] ?? touched[0];
  let shown = open ? order.filter((one) => one.thread === current)[0] : undefined;
  shown ??= sel;
  shown ??= order.filter((one) => !one.seen)[0];
  shown ??= order.filter((one) => one.thread === last)[0];
  shown ??= newestFirst[0];
  return {
    order: order.map((one) => one.id),
    counts: { count: order.filter((one) => !one.adopted).length, fresh: order.some((one) => !one.seen) },
    current: shown?.id ?? null,
    selected: sel?.id ?? null,
    see: open && shown && !shown.seen ? shown.id : null,
    latch: { current: shown?.thread ?? null, last: open && shown ? shown.thread : last },
  };
}

for (const seed of [20261224, 11, 97, 4040]) {
  test(`随机开、换、看、采纳、处理批注、来新的（种子 ${seed}）：和笨办法一样`, () => {
    const roll = random(seed);
    const elements = ['a', 'b', 'c', 'd', 'e', 'f'];
    const names = ['t1', 't2', 't3', 't4', 't5'];
    const ids = new Map(names.map((name) => [name, [elements[roll(6)], elements[roll(6)]]]));
    const panels = new Map();
    const resolved = new Set();
    let selected = new Set();
    let open = false;
    let latch = noLatch;
    let n = 0;
    const tally = { followed: 0, repicked: 0, seen: 0 };
    let shownBefore = null;
    for (let turn = 0; turn < 600; turn += 1) {
      const name = names[roll(names.length)];
      const what = roll(9);
      if (what <= 1) {
        n += 1;
        panels.set(name, { id: `p${n}`, thread: name, n, adopted: false, seen: false });
      } else if (what === 2 && panels.has(name)) panels.get(name).adopted = true;
      else if (what === 3) resolved[resolved.has(name) ? 'delete' : 'add'](name);
      else if (what === 4) selected = new Set(roll(3) === 0 ? [] : [elements[roll(6)]]);
      else if (what === 5) open = !open;
      else if (what === 6) panels.delete(name);
      const shelf = panelShelf(
        [...panels.values()].sort((a, b) => a.n - b.n).map((one) => proposal(one.id, one.thread, one.n, { seen: one.seen, adopted: one.adopted ? [{}] : [] })),
        names.map((each) => thread(each, ids.get(each), { status: resolved.has(each) ? 'resolved' : 'open' })),
      );
      // 点名字、点标记：指名看一块。
      if (what === 7 && shelf.panels.length > 0) {
        latch = tunePick(shelf, latch, shelf.panels[roll(shelf.panels.length)].id);
        open = true;
      }
      const want = expected({ panels, resolved, ids, selected, open, current: latch.current, last: latch.last });
      const nav = tuneNav(shelf, { open, about: aboutElements(selected), latch });
      assert.deepEqual(
        { order: nav.tabs.map((tab) => tab.id), counts: nav.counts, current: nav.current?.id ?? null, selected: nav.selected?.id ?? null, see: nav.see, latch: nav.latch },
        want,
        `第 ${turn} 步`,
      );
      if (open && shownBefore && nav.current) {
        if (nav.current.thread === shownBefore.thread && nav.current.id !== shownBefore.id) tally.followed += 1;
        if (nav.current.thread !== shownBefore.thread && what !== 7) tally.repicked += 1;
      }
      shownBefore = open ? nav.current : null;
      latch = nav.latch;
      if (nav.see) {
        tally.seen += 1;
        [...panels.values()].find((one) => one.id === nav.see).seen = true;
      }
    }
    // 每种情形都真的碰到过。
    assert.ok(tally.followed > 0 && tally.repicked > 0 && tally.seen > 0, JSON.stringify(tally));
  });
}

/* ------------------------------------------------------------------------ */
/* 里头显示什么                                                              */
/* ------------------------------------------------------------------------ */

const CONTROLS = [
  { id: 'gap', kind: 'slider', label: '间距', min: 0, max: 100, step: 1, value: 40, unit: 'px' },
  { id: 'link', kind: 'toggle', label: '连线', value: false },
];
const given = proposal('p1', 't1', 1, { controls: CONTROLS });
const said = (...texts) => texts.map(([kind, text], n) => ({ id: `m${n}`, author: { kind, name: kind }, text, at: at(n) }));
const talk = thread('t1', ['a'], { messages: said(['person', '  太挤了，\n松一点  '], ['agent', '给你一块面板']) });
const fresh = () => panelStore(() => undefined, () => {}, () => true).panelOf(given);
const body = (change = {}, more = {}) =>
  panelBody({ proposal: given, thread: talk, state: { ...fresh(), ...change }, stands: false, restChanges: null, version: 1, redo: 'idle', canEdit: true, unsure: '还不确定', enabled: () => true, ...more });

test('来自批注：人先说的那句，压成一行；助手自己开的批注用助手那句', () => {
  assert.equal(fromWords(talk), '太挤了， 松一点');
  assert.equal(fromWords(thread('t', [], { messages: said(['agent', '这几张有点挤']) })), '这几张有点挤');
  assert.equal(fromWords(undefined), '');
});

test('没动过：还原、采纳都不能点；动了并算出改动才能采纳', () => {
  assert.deepEqual([body().canReset, body().canAdopt, body().adopted, body().note, body().stale], [false, false, null, null, null]);
  const moved = body({ dirty: true, ready: true, inputs: { gap: 60, link: false } });
  assert.deepEqual([moved.canReset, moved.canAdopt], [true, true]);
  const busy = body({ dirty: true, ready: true, busy: true });
  assert.deepEqual([busy.canReset, busy.canAdopt, busy.busy], [false, false, true]);
  const viewer = body({ dirty: true, ready: true }, { canEdit: false });
  assert.deepEqual([viewer.canReset, viewer.canAdopt, viewer.readOnly], [false, false, true]);
});

test('停在采纳过、还立着的取值上给「已采纳」；撤销以后给「上次采纳」；拨开了给按钮', () => {
  const inputs = { gap: 60, link: true };
  const adopted = { inputs, adopted: inputs, last: { inputs, version: 3 } };
  const stands = body(adopted, { stands: true });
  assert.equal(stands.adopted, '间距：60 px · 连线：开');
  assert.deepEqual([stands.note, stands.canReset], [null, false]);
  // 没用的控件不写进那一行。
  assert.equal(body(adopted, { stands: true, enabled: (id) => id !== 'link' }).adopted, '间距：60 px');
  // 撤销了：控件回到默认值，还说上次采纳的是什么。
  const undone = body({ last: { inputs, version: 3 } });
  assert.equal(undone.adopted, null);
  assert.equal(undone.note.text, '上次采纳 · 间距：60 px · 连线：开');
  const moved = body({ ...adopted, inputs: { gap: 70, link: true }, dirty: true, ready: true }, { stands: true });
  assert.deepEqual([moved.adopted, moved.note, moved.canReset, moved.canAdopt], [null, null, true, true]);
  // 采纳过但当时的值读不到了。
  assert.equal(body({ last: { inputs: {}, version: 3 } }, { stands: true }).adopted, '');
});

test('算不出来、不确定写没写进去、锁着的没动：各说各的，先说要紧的', () => {
  // 两句都有时都看得见，「刚才那次怎样了」在前。
  assert.deepEqual(body({ problem: '算太久了', news: '没写进去' }).note, { text: '没写进去；算太久了', tone: 'problem' });
  assert.deepEqual(body({ problem: '算太久了' }).note, { text: '算太久了', tone: 'problem' });
  assert.deepEqual(body({ unsure: 1, news: 'x' }).note, { text: '还不确定' });
  assert.deepEqual(body({ news: '内容刚变了', skipped: 2 }).note, { text: '内容刚变了；有 2 个锁着的没动' });
  assert.deepEqual(body({ dirty: true, ready: true, vague: true }).note, { text: '有几处说不准该不该跟着变，先没动' });
  const inputs = { gap: 60, link: false };
  // 有毛病、还不知道写没写进去时不给「已采纳」。
  const settled = { inputs, adopted: inputs, last: { inputs, version: 1 } };
  assert.equal(body({ ...settled, problem: '坏了' }, { stands: true }).adopted, null);
  assert.equal(body({ ...settled, unsure: 1 }, { stands: true }).adopted, null);
});

test('控件停的地方不是原处（效果收起来了）：还能还原', () => {
  assert.equal(body({ inputs: { gap: 70, link: false }, dirty: false }).canReset, true);
});

test('内容变过：还没算出来不说；说了以后控件照样能用，按钮跟着送没送到变', () => {
  assert.equal(body({}, { restChanges: null }).stale, null);
  assert.equal(body({}, { restChanges: false }).stale, null);
  for (const redo of ['idle', 'sending', 'sent', 'failed']) assert.deepEqual(body({}, { restChanges: true, redo }).stale, { redo, started: false });
  const asked = { ...thread('t1', []), agent: { status: 'delivered', how: 'start' } };
  assert.equal(body({}, { restChanges: true, redo: 'sent', thread: asked }).stale.started, true);
  assert.equal(body({ dirty: true, ready: true }, { restChanges: true }).canAdopt, true);
});

test('算得出改动还要内容比给面板时新，才算变过了；没记版本的旧面板只看算不算得出改动', () => {
  const at = (givenVersion, version, restChanges) => body({}, { proposal: givenVersion === undefined ? given : { ...given, givenVersion }, version, restChanges }).stale !== null;
  // 默认取值本来就改内容：刚给的不说变过。
  assert.equal(at(3, 3, true), false);
  assert.equal(at(3, 2, true), false, '这一页还没读到给面板那时的版本');
  assert.equal(at(3, 4, true), true);
  assert.equal(at(3, undefined, true), false, '还不知道是第几版时不说');
  assert.equal(at(3, 4, false), false, '内容变了但这块不受影响');
  assert.equal(at(undefined, 1, true), true);
  assert.equal(at(undefined, undefined, true), true);
  assert.equal(at(undefined, 9, false), false);
});

test('还没有面板时那句话到哪了：从批注上看', () => {
  const shelf = panelShelf([], []);
  const wish = (more) => thread('t7', [], { wants: 'panel', ...more });
  assert.equal(wishOf([thread('t1', [])], shelf), null);
  assert.deepEqual(wishOf([wish()], shelf), { thread: 't7', state: 'unsent' });
  assert.deepEqual(['pending', 'delivered', 'replied'].map((status) => wishOf([wish({ agent: { status } })], shelf).state), ['sent', 'sent', 'replied']);
  // 最近一次没交成的，照批注底下那一行说、能再发：先前给过的会话认下了、改交的那次没听到回音，账上是已交出。助手在做着、回了话的不盖过。
  const [quiet, doing] = [{ ok: false, text: '没听到回音，先记下了' }, { ok: true, text: '在做' }];
  for (const status of [undefined, 'pending', 'delivered']) assert.deepEqual(wishOf([wish(status && { agent: { status } })], shelf, { t7: quiet }), { thread: 't7', state: 'unsent', why: quiet.text }, status);
  assert.equal(wishOf([wish({ agent: { status: 'delivered' } })], shelf, { t7: doing }).state, 'sent');
  assert.deepEqual(wishOf([wish({ agent: { status: 'replied' } })], shelf, { t7: quiet }), { thread: 't7', state: 'replied' });
  assert.equal(wishOf([wish({ status: 'resolved' })], shelf), null);
  // 面板给了就不再说；几条里说最后一条。
  assert.equal(wishOf([wish()], panelShelf([proposal('p1', 't7', 1)], [wish()])), null);
  assert.equal(wishOf([wish(), thread('t8', [], { wants: 'panel' })], null).thread, 't8');
});
