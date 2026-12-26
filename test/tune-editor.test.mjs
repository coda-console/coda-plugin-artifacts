// 参数页编辑器里不碰页面的几份：画面那一行怎么说、框里的字读成什么、采纳改了哪几个、旧版本怎么说。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { statusOf } = await load('tune-editor/src/status');
const { readField } = await load('tune-editor/src/field');
const { adoptionOf, changesBetween, ownChange, stands, startOf } = await load('tune-editor/src/changes');
const { createTuneVersions, describeVersion, readOld } = await load('tune-editor/src/old-version');
const { canPick, chosenPart, panelFor, picking, stillThere } = await load('tune-editor/src/pointing');
const { anchorOf, keysOf, labelOf, readAnchor, sameKeys } = await load('tune-editor/src/anchors');

const live = (more) => ({ listening: true, problem: null, current: null, elsewhere: false, pending: [], allowed: [], pages: 0, trying: false, tryingBy: null, pickingBy: null, screens: [], unread: [], ...more });

test('画面那一行：六种情形，几样同时有时先说人现在最该知道的', () => {
  const kinds = [
    [null, 'wait', []],
    [live({}), 'none', []],
    [live({ pending: [5173] }), 'ask', ['allow', 'deny']],
    [live({ current: 5173, allowed: [5173], pages: 1 }), 'on', []],
    [live({ current: 5173, allowed: [5173] }), 'closed', []],
    [live({ elsewhere: true, allowed: [5173] }), 'elsewhere', ['allow']],
    [live({ elsewhere: true }), 'elsewhere', []],
    [live({ problem: { code: 'port_busy', message: '本机的转发口被占用了' } }), 'problem', []],
    // 同时
    [live({ pending: [5173], current: 3000, allowed: [3000], pages: 1 }), 'ask', ['allow', 'deny']],
    [live({ problem: { code: 'x', message: '坏了' }, pending: [5173] }), 'problem', []],
    [live({ elsewhere: true, pending: [5173] }), 'ask', ['allow', 'deny']],
  ];
  for (const [state, kind, acts] of kinds) {
    const status = statusOf(state);
    assert.equal(status.kind, kind, JSON.stringify(state));
    assert.deepEqual(status.acts.map((one) => one.do), acts);
    if (kind !== 'wait') assert.ok(status.text);
  }
  assert.match(statusOf(live({ pending: [5173, 3000] })).text, /5173/);
  assert.equal(statusOf(live({ elsewhere: true, allowed: [3000, 5173] })).acts[0].port, 5173, '换到最近点过头的那个');
});

const screenOf = (more) => ({ late: false, failed: null, parts: [], ...more });
const on = (more) => live({ current: 5173, allowed: [5173], pages: 1, screens: [screenOf()], ...more });
const [HERO, CRATE] = [{ name: '主角', keys: ['gravity', 'jumpSpeed'] }, { name: '箱子', keys: ['shake'] }];

test('画面那一行：没跟上、别人在试、在画面里选，正常时一个字不加', () => {
  const said = (state, more) => { const { kind, text, acts, names } = statusOf(state, more); return [kind, text, acts.map((one) => one.do), names ?? null]; };
  assert.deepEqual(said(on(), { view: 'a' }), ['on', '画面接上了', [], null]);
  assert.deepEqual(said(on({ screens: [screenOf(), screenOf({ late: true })] }), { view: 'a' }), ['behind', '画面没跟上', [], null]);
  assert.deepEqual(said(on({ screens: [screenOf({ failed: '不行' })] }), { view: 'a' }), ['behind', '画面没跟上', [], null]);
  assert.deepEqual(said(on({ trying: true, tryingBy: 'a' }), { view: 'a' })[1], '画面接上了', '自己在试的不说');
  assert.deepEqual(said(on({ trying: true, tryingBy: 'b' }), { view: 'a' })[1], '另一处正在试');
  assert.deepEqual(said(on(), { view: 'a', picking: { cancel: false } }), ['on', '在画面里点一下', [], null]);
  assert.deepEqual(said(on(), { view: 'a', picking: { cancel: true } }), ['on', '在画面里点一下', ['unpick'], null]);
  assert.deepEqual(said(on(), { view: 'a', found: { parts: [HERO, CRATE], at: 1 } }), ['on', '', [], { list: ['主角', '箱子'], at: 1 }]);
  assert.deepEqual(said(on(), { view: 'a', found: { parts: [], at: 0 } }), ['on', '这里没有登记过的东西', [], null]);
  // 又有画面来问，先说要人点头的。
  assert.equal(said(on({ pending: [3000] }), { view: 'a', picking: { cancel: true } })[0], 'ask');
});

test('在画面里选：登记过才能选；点到的东西还登记着才算，由谁管照新的；画面走了就不算', () => {
  assert.equal(canPick(null), false);
  assert.equal(canPick(on()), false);
  assert.equal(canPick(on({ screens: [screenOf(), screenOf({ parts: [HERO] })] })), true);
  assert.deepEqual([picking(null, 'a'), picking(on({ pickingBy: 'b' }), 'a'), picking(on({ pickingBy: 'a' }), 'a')], [false, false, true]);
  const found = { parts: [HERO, CRATE], at: 1 };
  assert.equal(chosenPart(null), null);
  assert.equal(chosenPart(found), CRATE);
  const both = on({ screens: [screenOf({ parts: [HERO] }), screenOf({ parts: [CRATE] })] });
  assert.equal(stillThere(found, both), found);
  assert.equal(stillThere(found, on({ screens: [screenOf({ parts: [HERO] })] })), null, '箱子没了');
  assert.equal(stillThere(found, live({})), null);
  const nothing = { parts: [], at: 0 };
  assert.equal(stillThere(nothing, on()), nothing);
  assert.equal(stillThere(nothing, live({})), null);
});

test('批注的锚：来回一样，认不出的当整份；指着同样几个参数就是同一处，不看先后和从哪点来', () => {
  assert.equal(anchorOf({ keys: [] }), '');
  assert.equal(anchorOf({ keys: [], from: '云' }), '', '没有参数归它管：说的是整份');
  for (const one of [{ keys: ['a'] }, { keys: ['a', '名字 "带引号"'], from: '主角' }]) assert.deepEqual(readAnchor(anchorOf(one)), one);
  for (const bad of ['', '{', 'null', '3', '{"keys":3}']) assert.deepEqual(keysOf(bad), [], bad);
  assert.equal(sameKeys(anchorOf({ keys: ['a', 'b'], from: '主角' }), anchorOf({ keys: ['b', 'a'] })), true);
  assert.equal(sameKeys(anchorOf({ keys: ['b', 'a'] }), anchorOf({ keys: ['a', 'b'] })), true);
  assert.equal(sameKeys(anchorOf({ keys: ['a'] }), ''), false);
  assert.equal(labelOf(''), '整份参数');
  assert.equal(labelOf(anchorOf({ keys: ['a', 'b', 'c', 'd'] })), 'a、b、c 等 4 个');
});

test('旧版本和现在比：值不一样的、现在没有了的、那以后才有的', async () => {
  const now = new Map(Object.entries({ same: 1, moved: 2, added: 3 }));
  const old = { same: 1, moved: 9, gone: 4 };
  const { viewer, open, close } = createTuneVersions();
  const listeners = new Set();
  const history = {
    list: async () => ({ versions: [{ n: 2, at: '2026-01-01T00:00:00Z', actor: 'person', files: [] }, { n: 1, at: '2026-01-01T00:00:00Z', actor: 'person', files: [] }], entries: [] }),
    files: async () => Object.fromEntries(Object.keys(old).map((name) => [`db/keys/${name}`, 'h'])), read: async (_n, path) => JSON.stringify({ value: old[path.slice(8)] }), onChange: () => () => {},
  };
  open({ now: (name) => now.get(name), names: () => [...now.keys()], onNow: (listener) => (listeners.add(listener), () => listeners.delete(listener)), settle: async () => true, set: (name, value) => now.set(name, value), show() {}, hide() {}, say() {} }, history);
  await viewer.show(1);
  assert.deepEqual([...viewer.store.getState().differences].sort(), ['added', 'gone', 'moved']);
  now.set('moved', 9);
  for (const listener of listeners) listener();
  assert.deepEqual([...viewer.store.getState().differences].sort(), ['added', 'gone'], '现在的变了要跟上');
  close();
});

test('框里的字：全角、逗号照认；不是数的说一句；没动过的不写', () => {
  const read = (raw, was = 5, shown = String(was)) => readField(raw, was, shown);
  for (const [raw, value] of [['12', 12], [' -3.5 ', -3.5], ['１２．５', 12.5], ['1,5', 1.5], ['−4', -4], ['.5', 0.5], ['1e3', 1000], ['+7', 7]]) assert.deepEqual(read(raw), { value }, raw);
  for (const raw of ['5', '5.0', '', '  ']) assert.deepEqual(read(raw), { same: true }, raw);
  for (const raw of ['abc', '1 2', '0x10', 'Infinity', '--1', '1e999']) assert.ok('problem' in read(raw), raw);
  assert.deepEqual(read('5', 9, '5'), { same: true }, '打开以后别人改成了 9：没动过就不写回 5');
  assert.deepEqual(readField('', '跳', '跳'), { value: '' });
  assert.deepEqual(readField('12', '跳', '跳'), { value: '12' });
});

const docsOf = (values) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`keys/${name}`, { value }]));
const own = { version: 2, inputs: {} };

test('采纳改了哪几个：退回第一次之前；还停着的才算停着', () => {
  const [a, b, c] = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 5 }].map(docsOf);
  const first = ownChange(own, a, b);
  assert.deepEqual([...first.pairs], [['keys/x', [1, 2]]]);
  const second = adoptionOf(own, b, c, first);
  assert.deepEqual(Object.fromEntries(second.pairs), { 'keys/x': [1, 3], 'keys/y': [1, 5] });
  assert.equal(stands(second, c), true);
  assert.equal(stands(second, b), false);
  assert.deepEqual(startOf(second, { docs: { ...c, 'keys/z': { value: 9 } }, boxes: {} }).docs, { ...a, 'keys/z': { value: 9 } });
  assert.deepEqual(startOf(ownChange(own, {}, a), { docs: a, boxes: {} }).docs, {}, '采纳加的，退回去就没有');
});

test('随机：差异套回去就是后来那份；连着采纳几次，退回去就是第一次之前（期间别人动的留着）', () => {
  let s = 7;
  const roll = (n) => Math.floor(((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
  const some = () => Object.fromEntries(['a', 'b', 'c', 'd'].flatMap((name) => (roll(5) === 0 ? [] : [[name, roll(3)]])));
  const over = (docs, changes) => {
    const next = { ...docs };
    for (const [path, data] of Object.entries(changes)) data === null ? delete next[path] : (next[path] = data);
    return next;
  };
  for (let round = 0; round < 2000; round += 1) {
    const steps = [some(), some(), some(), some()].map(docsOf);
    let adoption;
    for (let i = 1; i < steps.length; i += 1) {
      assert.deepEqual(over(steps[i - 1], changesBetween(steps[i - 1], steps[i])), steps[i]);
      adoption = adoptionOf(own, steps[i - 1], steps[i], adoption);
    }
    assert.equal(stands(adoption, steps.at(-1)), true);
    const now = { ...steps.at(-1), 'keys/别人加的': { value: round } };
    assert.deepEqual(startOf(adoption, { docs: now, boxes: {} }).docs, { ...steps[0], 'keys/别人加的': { value: round } });
  }
});

test('版本列表那一行：改了哪几个，多了只说个数；恢复出来的由列表写', () => {
  const files = (names, op = 'modified') => names.map((name) => ({ path: `db/keys/${name}`, op }));
  assert.equal(describeVersion({ files: files(['gravity']) }), '改了 gravity');
  assert.equal(describeVersion({ files: files(['a', 'b'], 'added') }), '加了 a、b');
  assert.equal(describeVersion({ files: files(['a', 'b', 'c'], 'deleted') }), '去掉了 3 个参数');
  assert.equal(describeVersion({ files: [...files(['a'], 'added'), ...files(['b'])] }), '改了 a、b');
  assert.equal(describeVersion({ files: files(['a']), restoredFrom: 2 }), '');
  assert.equal(describeVersion({ files: [] }), '');
});

test('读旧版本：只认参数，值照原来的类型；恢复一个走就地改那条路', async () => {
  const old = { 'db/keys/gravity': { value: 900 }, 'db/keys/trail': { value: false }, 'db/other': {} };
  const history = { files: async () => Object.fromEntries(Object.keys(old).map((path) => [path, 'h'])), read: async (_n, path) => JSON.stringify(old[path]) };
  assert.deepEqual([...(await readOld(history, 3))], [['gravity', 900], ['trail', false]]);
  assert.equal(typeof createTuneVersions().open, 'function');
});

test('点到的归哪一块面板调：有同名控件的先，挂在那几个参数上的后；现在这块管得着就不换，谁都不管也不换', () => {
  const panels = [{ id: '新', controls: ['shake'], about: ['gravity'] }, { id: '旧', controls: ['gravity', 'crisp'], about: ['shake'] }];
  assert.equal(panelFor(['gravity'], panels, '新'), '旧', '有滑杆的比只提到的合适');
  assert.equal(panelFor(['gravity', 'shake'], panels, '旧'), '旧');
  assert.equal(panelFor(['gravity', 'shake'], panels, null), '新');
  assert.equal(panelFor(['hitstop'], panels, '旧'), '旧');
  assert.equal(panelFor([], panels, '新'), '新');
  assert.equal(panelFor(['hitstop'], [], null), null);
  assert.equal(panelFor(['music'], [...panels, { id: '曲', controls: ['x'], about: ['music'] }], '新'), '曲');
});
