// 切得成项的格式接可调面板（editor-kit/src/dials）：拿一种现编的格式接一遍，公共的那几份不认识任何一种真格式。
// 这种格式一份文档是一个物件：路径就是它的号，没有「空的那份」，不量框，写进去会归整，一条批注说得着几件，手上同时选得着几件。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

/** 等排着的都跑完：这里没有计时的事。 */
const turns = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
};
const load = editorSource({
  'editor-kit/src/collab/TuneDock': 'export const connectTuneDock = (chrome, source) => { chrome.source = source; return { current: () => null, watch: () => () => {}, open() {}, destroy() {} }; };',
  'editor-kit/src/collab/comments': 'export const localDrafts = () => ({});',
});
const { changesOf, createPanels, same } = await load('editor-kit/src/dials/index');
const { connectDials } = await load('editor-kit/src/dials/connect');

/** `spot` 左右、高低各算一项，别的键各一项。 */
const code = {
  itemsOf: (_, { spot, ...rest }) => new Map([...Object.entries(rest), ...(spot ?? [0, 0]).map((value, axis) => [`spot.${axis}`, value])]),
  putItem(_, data, item, value) {
    const axis = /^spot\.(\d)$/.exec(item)?.[1];
    if (axis !== undefined) return { ...data, spot: (data.spot ?? [0, 0]).map((one, n) => (n === Number(axis) ? value ?? 0 : one)) };
    const { [item]: _gone, ...rest } = data;
    return value === undefined ? rest : { ...data, [item]: value };
  },
};
const rounded = (data) => data && { ...data, ...(data.spot ? { spot: data.spot.map((one) => Math.round(one * 10) / 10) } : {}) };

/** 一页：内容在内存里，`compute` 现给；采纳当场写进去。 */
function page(compute, docs = { a: { spot: [0.5, 0], dye: '红' }, b: { spot: [0, 0], dye: '蓝' } }) {
  const it = { docs: new Map(Object.entries(docs)), version: 1, covers: [], redraws: 0, learned: 0, adoptions: [] };
  const heard = { source: new Set(), host: new Set() };
  const proposal = { id: 'p', title: '摆一摆', thread: 't', version: 1, adopted: [], controls: [{ id: 'up', kind: 'slider', label: '高低', min: -10, max: 10, step: 0.01, value: 0 }] };
  it.source = { ready: () => true, readOnly: () => null, docs: () => it.docs, version: () => it.version, settled: async () => true, caughtUp: () => true, onChange: (run) => (heard.source.add(run), () => heard.source.delete(run)), words: { unsure: '说不准' } };
  it.host = {
    list: () => [proposal], shelf: () => ({ panels: [{ id: 'p', thread: 't', adopted: false, seen: true, title: '摆一摆' }], pending: 1, unseen: 0 }), version: () => it.version, isPast: () => false, isEnabled: () => true, release() {}, cleared() {},
    onChange: (run) => (heard.host.add(run), () => heard.host.delete(run)),
    adoptionsOf: async () => [], statesOf: async () => null, measure: async () => ({}),
    async compute(_, inputs, artifact, { settle }) {
      const { changes, unreadable } = settle(new Map(Object.entries(artifact.docs)), new Map(Object.entries(compute(inputs, artifact))));
      if (unreadable.length > 0) throw new Error(`${unreadable[0].what}：${unreadable[0].reason}`);
      return { changes: Object.fromEntries(changes), skippedLocked: 0 };
    },
  };
  it.format = {
    ...code, idOf: (path) => path,
    settle: (_, changes) => ({ changes: new Map([...changes].map(([path, data]) => [path, rounded(data)])), unreadable: [...changes].flatMap(([path, data]) => (data?.spot?.[1] > 9 ? [{ path, what: path, reason: '太高了' }] : [])) }),
    cover: (changes) => it.covers.push(changes),
  };
  it.change = (next, event = {}) => {
    it.docs = new Map(Object.entries(next));
    it.version += 1;
    for (const run of heard.source) run(event);
  };
  it.panels = (redraw = () => { it.redraws += 1; }, learned = () => { it.learned += 1; }) => createPanels(it.host, it.source, it.format, redraw, learned);
  return it;
}
const lift = ({ up }, { docs }) => ({ a: { ...docs.a, spot: [docs.a.spot[0], up] } });

test('几个小函数就接得上：拨了盖在画面上（归整过的），收起来就收掉；没写进内容', async (t) => {
  const it = page(lift);
  const panels = it.panels();
  t.after(panels.stop);
  const panel = panels.open('p', () => {});
  await turns();
  panel.set('up', 2.04);
  await turns();
  assert.deepEqual(it.covers.at(-1), { a: { spot: [0.5, 2], dye: '红' } });
  assert.equal(panels.trying(), '摆一摆');
  assert.deepEqual(it.docs.get('a').spot, [0.5, 0]);
  panel.close();
  assert.deepEqual([it.covers.at(-1), panels.trying()], [null, null]);
});

test('写不进去的照格式说的那句说，画面不动', async (t) => {
  const it = page(lift);
  const panels = it.panels();
  t.after(panels.stop);
  const panel = panels.open('p', () => {});
  await turns();
  panel.set('up', 9.5);
  await turns();
  assert.match(panel.state().problem, /a：太高了/);
  assert.equal(it.covers.filter(Boolean).length, 0);
});

test('不量框的没有框；量框的没量齐就再问，给过的照旧', async (t) => {
  let asked;
  const seen = (_, artifact) => ((asked = artifact.boxes), {});
  const go = async (panels, up) => {
    const panel = panels.open('p', () => {});
    await turns();
    panel.set('up', up);
    await turns();
    return asked;
  };
  const bare = page(seen).panels();
  t.after(bare.stop);
  assert.deepEqual(await go(bare, 1), {});
  const it = page(seen);
  let come = ['a'];
  it.format.boxes = (docs, had) => ({ boxes: Object.fromEntries(come.map((id) => [id, had[id] ?? { center: come.length }])), whole: come.length === docs.size });
  const panels = it.panels();
  t.after(panels.stop);
  assert.deepEqual(await go(panels, 1), { a: { center: 1 } });
  come = ['a', 'b'];
  assert.deepEqual(await go(panels, 2), { a: { center: 1 }, b: { center: 2 } }, 'a 是给过的，样子不变');
  it.format.boxes = () => assert.fail('量齐了就不再问');
  assert.deepEqual(Object.keys(await go(panels, 3)), ['a', 'b']);
});

test('框照原样量、不跟着内容变的格式：从采纳前的样子算起时也有框；跟着变的没有', async (t) => {
  for (const still of [true, false]) {
    const given = [];
    const it = page((inputs, artifact) => (given.push(artifact), lift(inputs, artifact)));
    Object.assign(it.format, { still, boxes: () => ({ boxes: { a: [1, 2, 3] }, whole: true }) });
    const before = it.docs, after = new Map([...it.docs, ['a', { spot: [0.5, 3], dye: '红' }]]);
    it.host.list()[0].adopted.push({ operation: 'op', version: 2, inputs: { up: 3 } });
    Object.assign(it.host, { adoptionsOf: async () => [{ operation: 'op', version: 2 }], statesOf: async () => ({ inputs: { up: 3 }, before: Object.fromEntries(before), after: Object.fromEntries(after) }), reverted: async () => false });
    [it.docs, it.version] = [after, 2];
    const panels = it.panels();
    t.after(panels.stop);
    await turns();
    const panel = panels.open('p', () => {});
    await turns();
    panel.set('up', 5);
    await turns();
    const from = given.findLast(({ docs }) => docs.a.spot[1] === 0);
    assert.ok(from, '是从采纳前的样子算起的');
    assert.deepEqual(from.boxes, still ? { a: [1, 2, 3] } : {});
  }
});

test('照着出的那份内容整个换过了：说那一句，效果收掉，再拨、采纳都不起作用；没换的照用', async (t) => {
  const it = page(lift);
  let gone = null;
  it.source.ended = ({ id }) => (id === 'p' ? gone : null);
  const panels = it.panels();
  t.after(panels.stop);
  const panel = panels.open('p', () => {});
  await turns();
  panel.set('up', 2);
  await turns();
  assert.deepEqual([panel.ended(), it.covers.at(-1)?.a.spot], [null, [0.5, 2]]);
  panel.tapped();
  panel.preset({ up: 3 });
  for (let n = 0; n < 50 && panels.lit().length === 0; n += 1) await turns();
  assert.deepEqual(panels.lit(), ['a'], '刚拨的改了哪几处，描一小会儿');
  gone = '整个换过了';
  it.change({ a: { spot: [7, 7], dye: '绿' } });
  await turns();
  assert.deepEqual([panel.ended(), it.covers.at(-1), panels.trying(), panels.lit()], ['整个换过了', null, null, []]);
  const [many, wrote] = [it.covers.length, it.adoptions.length];
  panel.set('up', 4);
  await turns();
  panel.adopt();
  await turns();
  assert.deepEqual([it.covers.slice(many).filter(Boolean), it.adoptions.length - wrote, it.docs.get('a').spot], [[], 0, [7, 7]]);
});

test('采纳改了哪几处按项记：人后来动了同一份里的别的项，采纳的还在；退回只退那一项', () => {
  const { ownChange, stands, startOf, follow } = changesOf(code);
  const own = ownChange({ version: 2, inputs: { up: 2 } }, { a: { spot: [0.5, 0], dye: '红' } }, { a: { spot: [0.5, 2], dye: '红' } });
  assert.deepEqual(own.pairs.map(({ path, item }) => [path, item]), [['a', 'spot.1']]);
  const later = { a: { spot: [3, 2], dye: '绿' } };
  assert.equal(stands(own, later), true);
  assert.deepEqual(startOf(own, { docs: later, boxes: {} }).docs, { a: { spot: [3, 0], dye: '绿' } });
  const controls = [{ id: 'up', kind: 'slider', min: -10, max: 10, value: 0 }];
  assert.deepEqual(follow({ controls }, own, { a: { spot: [3, 4], dye: '红' } }), { up: 4 });
  // 没有「空的那份」：整份加上的，退回去就没有了。
  const added = ownChange({ version: 2, inputs: {} }, {}, { c: { dye: '黄' } });
  assert.deepEqual([added.pairs.map(({ item }) => item), startOf(added, { docs: { c: { dye: '黄' } }, boxes: {} }).docs], [[''], {}]);
});

test('一条批注说着几件、手上选着几件，碰上一件就算；先后、重复都不多叫', (t) => {
  globalThis.requestAnimationFrame ??= () => 0;
  const it = page(lift);
  const spots = new Set();
  const chrome = { layout: { get: () => ({ covered: {}, dock: '' }), subscribe: () => () => {} }, state: { subscribe: () => () => {} } };
  const threads = [{ id: 't', anchor: 'a', places: [{ anchor: 'b' }] }];
  const dials = connectDials({
    scope: 's', chrome, source: it.source, host: it.host, capability: {}, comments: { store: { getState: () => ({ threads }), subscribe: () => () => {} }, canComment: () => true },
    desk: { release() {}, undo() {}, redo() {}, viewing: () => false, onChange: () => () => {}, picked: (changed) => (spots.add(changed), () => spots.delete(changed)) },
    panels: it.panels, saidOf: ({ anchor, places = [] }) => [anchor, ...places.map((one) => one.anchor)], rectOf: () => null,
    content: { addEventListener() {}, removeEventListener() {} }, reveal() {}, redraw() {}, leave() {},
  });
  t.after(dials.stop);
  let told = 0;
  chrome.source.subscribe(() => { told += 1; });
  const pick = (ids) => [...spots].forEach((run) => run(ids));
  pick([]);
  assert.deepEqual([told, [...chrome.source.selected()]], [0, []]);
  pick(['c', 'b']);
  pick(['c', 'b']);
  assert.deepEqual([told, [...chrome.source.selected()]], [1, ['t']]);
  pick(['c']);
  assert.deepEqual([told, [...chrome.source.selected()]], [2, []]);
  assert.deepEqual([dials.about('b'), dials.about('c')], ['p', null]);
});

test('采纳怎么记、怎么退格式自己给也行：从它退掉以后的样子起，不照现在的数停，也不去问动的是哪几样', async (t) => {
  const it = page(({ up }, { docs }) => ({ a: { ...docs.a, spot: [docs.a.spot[0], docs.a.spot[1] + up] } })), asked = [];
  const { itemsOf, putItem, ...ways } = it.format;
  const kept = (own, before, after, earlier) => ({ ...own, first: earlier?.first ?? before.a, last: after.a });
  it.format = { ...ways, adoptions: { ownChange: kept, adoptionOf: kept, stands: ({ last }, docs) => same(docs.a, last), startOf: ({ first }, now) => ({ ...now, docs: { ...now.docs, a: first } }) } };
  it.host.statesOf = async (operation) => (asked.push(operation), { inputs: { up: 2 }, before: { a: { spot: [0, 1] } }, after: { a: { spot: [0, 3] } } });
  it.host.list = () => [{ id: 'p', title: '摆一摆', thread: 't', version: 1, adopted: [{ operation: 'o', version: 2, inputs: { up: 2 } }], controls: [{ id: 'up', kind: 'slider', label: '高低', min: -10, max: 10, step: 0.01, value: 0 }] }];
  it.host.adoptionsOf = async () => [{ operation: 'o', version: 2 }];
  it.host.reverted = async () => false;
  it.docs = new Map([['a', { spot: [0, 3] }]]);
  it.version = 2;
  const panels = it.panels();
  t.after(panels.stop);
  await turns();
  assert.deepEqual([asked, panels.about('p')], [[], []], '没人打开就不去问');
  const panel = panels.open('p', () => {});
  await turns();
  assert.deepEqual(panel.state().inputs, { up: 2 });
  panel.set('up', 5);
  await turns();
  assert.deepEqual(it.covers.at(-1), { a: { spot: [0, 6] } }, '从采纳前的 1 起，不叠在 3 上');
});

test('要先取到手的：没取到不算、说一句、隔一会儿再要；取到了接着算，拨过的还在，取来的交给 settle', async (t) => {
  const it = page(lift), given = [];
  let [down, tries] = [true, 0];
  it.source.words.unfetched = '还没读到，正在重试';
  const { settle } = it.format;
  it.format = {
    ...it.format,
    fetch: async ({ id }) => { tries += 1; if (down) throw new Error('断着'); return `${id} 的`; },
    settle: (docs, changes, proposal, fetched) => (given.push([proposal.id, fetched]), settle(docs, changes)),
  };
  const panels = it.panels();
  t.after(panels.stop);
  const panel = panels.open('p', () => {});
  panel.set('up', 3);
  await turns();
  assert.deepEqual([panel.state().problem, it.covers, given], ['还没读到，正在重试', [], []]);
  down = false;
  for (let n = 0; n < 200 && it.covers.length === 0; n += 1) await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual([it.covers.at(-1).a.spot, panel.state().problem, given[0], tries], [[0.5, 3], null, ['p', 'p 的'], 2]);
  panel.close();
  panels.open('p', () => {});
  await turns();
  assert.equal(tries, 2, '取到过的不再取');
});

test('盖上去时说得出是哪一块、照哪组取值；换到的那一格没有什么可盖、算不出来，都叫一声', async (t) => {
  const it = page(lift), told = [];
  it.format = { ...it.format, cover: (changes, by) => told.push(changes ? [by.proposal.id, by.inputs] : null), bare: () => told.push('没有可盖的') };
  const panels = it.panels();
  t.after(panels.stop);
  const panel = panels.open('p', () => {});
  await turns();
  told.length = 0;
  for (const up of [2, 0, 9.5]) {
    panel.set('up', up);
    await turns();
  }
  assert.deepEqual(told.slice(0, 3), [['p', { up: 2 }], null, '没有可盖的']);
  assert.match(panel.state().problem, /太高了/);
  assert.deepEqual([...new Set(told.slice(3))], ['没有可盖的']);
});

test('同一样有几种写法的：批注说着的和手上选着的照格式说的比', (t) => {
  const it = page(lift), spots = new Set();
  const chrome = { layout: { get: () => ({ covered: {}, dock: '' }), subscribe: () => () => {} }, state: { subscribe: () => () => {} } };
  const dials = connectDials({
    scope: 's', chrome, source: it.source, host: it.host, capability: {}, comments: { store: { getState: () => ({ threads: [{ id: 't', anchor: 'A' }] }), subscribe: () => () => {} }, canComment: () => true },
    desk: { release() {}, undo() {}, redo() {}, viewing: () => false, onChange: () => () => {}, picked: (changed) => (spots.add(changed), () => spots.delete(changed)) },
    panels: it.panels, saidOf: ({ anchor }) => [anchor], sameId: (a, b) => a.toLowerCase() === b.toLowerCase(), rectOf: () => null,
    content: { addEventListener() {}, removeEventListener() {} }, reveal() {}, redraw() {}, leave() {},
  });
  t.after(dials.stop);
  chrome.source.subscribe(() => {});
  for (const run of spots) run(['a']);
  assert.deepEqual([[...chrome.source.selected()], dials.about('a'), dials.about('b')], [['t'], 'p', null]);
});
