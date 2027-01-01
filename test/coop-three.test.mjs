// 协作层答「按记录重放」那种格式的三处：改动之后当场要看整份的（声明了 wholeChanges），跨很多版直接从两端算的（声明了 direct），
// 撤和重做之前让格式自己说行不行（heldBy 的 { stay }）。假格式见 support/edit-format.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { focusFor } from '../plugin/lib/focus.mjs';
import { walk } from '../plugin/lib/place.mjs';
import { editFormat, song } from './support/edit-format.mjs';
import { madeHistory } from './support/place-history.mjs';
import { env as room } from './support/three-d-env.mjs';

const FILE = 'a.fake.edit';
const person = { actor: 'person', session: 's1' };
const cutting = (id, span) => [{ op: 'set', path: `edits/${id}`, data: { cut: span }, ifMatch: null }];

async function stage(t, flags) {
  const format = editFormat(flags);
  const env = await room(t, { [FILE]: song() }, { format });
  await env.open(FILE);
  const id = env.id(FILE);
  const focus = focusFor(env.buffer, env.state);
  focus.connect(id, 'v1');
  focus.report(id, { view: 'v1', n: 1, session: 's1', visible: true, idle: false });
  const commits = [];
  env.buffer.onCommit((commit) => commits.push(commit));
  return Object.assign(env, {
    format, commits,
    pointAt: (...beats) => focus.point(id, { session: 's1', say: '', spots: beats.map((at) => ({ anchor: '', label: `第 ${at} 拍`, location: { at } })) }),
    pointed: () => focus.current(id, 's1', 'v1').point?.spots.map(({ location }) => location.at) ?? [],
    write: (writes, how = person) => env.buffer.write(id, writes, how),
  });
}

// ---- 一、改动附上整份 ----

test('剪在另一份文档里：指着的那一拍当场收掉，没剪到的还指着', async (t) => {
  const env = await stage(t, { wholeChanges: true });
  env.pointAt(11, 20);
  await env.write(cutting('x', [10, 12]));
  assert.deepEqual(env.pointed(), [20]);
});

test('外面换了文件，剪进来的那一拍同样收掉', async (t) => {
  const env = await stage(t, { wholeChanges: true });
  env.pointAt(11, 20);
  await env.replace(FILE, song({ y: { cut: [19, 21] } }));
  assert.deepEqual(env.pointed(), [11]);
});

test('整份只附在这一批的头一条上，前后和版本记录里那两版一样', async (t) => {
  const env = await stage(t, { wholeChanges: true });
  await env.write(cutting('a', [0, 2]));
  await env.write([...cutting('b', [4, 6]), ...cutting('c', [8, 9]), { op: 'delete', path: 'edits/a' }]);
  await env.replace(FILE, song({ d: { cut: [1, 2] } }));
  for (const [n, { changes, version }] of env.commits.entries()) {
    assert.deepEqual(changes.slice(1).filter((one) => 'documents' in one), [], `第 ${n + 1} 批`);
    const { before, after } = changes[0].documents;
    assert.deepEqual([before, after], [await env.at(FILE, version - 1), await env.at(FILE, version)], `第 ${n + 1} 批（第 ${version} 版）`);
  }
  assert.equal(env.commits.length, 3);
});

test('没声明的格式什么都不附', async (t) => {
  const plain = await stage(t, {});
  await plain.write(cutting('x', [10, 12]));
  assert.deepEqual(plain.commits.map(({ changes }) => changes.map((one) => 'documents' in one)), [[false]]);
});

// ---- 二、跨很多版直接算 ----

/** 六版：一版多剪一刀。`walk` 走多远照字数算，所以份里带着几个字。 */
const versions = () => Array.from({ length: 6 }, (_, v) => new Map([['timeline', { length: 40, name: '一首歌' }], ...Array.from({ length: v }, (_, n) => [`edits/e${n}`, { cut: [30 + n, 31 + n] }])]));

test('声明了 direct 的：从起点版一步比到终点版，不标推的；逐版碰没碰过照样只说得出「这一版改过」', async () => {
  const states = versions(), seen = [];
  const format = editFormat({ direct: true });
  const recorded = { ...format, follow: (location, change) => (seen.push(change), format.follow(location, change)) };
  const went = await walk(recorded, { at: 32 }, { from: 1, to: 6, history: madeHistory(states), far: 1 });
  assert.deepEqual(went, { location: { at: 32 }, touched: [2, 3, 4, 5, 6].map((v) => ({ v, path: 'timeline', rough: true })) });
  assert.deepEqual(seen.map(({ documents }) => [documents.before, documents.after]), [[states[0], states[5]]]);
  // 倒着走也是一步。
  seen.length = 0;
  assert.equal((await walk(recorded, { at: 32 }, { from: 6, to: 2, history: madeHistory(states) })).sure, undefined);
  assert.deepEqual(seen.map(({ documents }) => [documents.before, documents.after]), [[states[5], states[1]]]);
});

test('没声明的照旧：走太远了后几版一次比完，标推的', async () => {
  const went = await walk(editFormat(), { at: 32 }, { from: 1, to: 6, history: madeHistory(versions()), far: 1 });
  assert.equal(went.sure, 'likely');
});

// ---- 三、撤、重做之前先问 ----

const STAY = (more) => [{ stay: true, why: '会有东西听不到', ...more }];
const HELD = [{ track: '鼓', at: [4, 8] }];
const A = { stack: 's-a' };
const B = { stack: 's-b' };

/** `rule(result, path, was)`：换掉 heldBy 的答案；`asked` 记下问过什么。 */
async function steps(t) {
  const env = await stage(t, { wholeChanges: true, direct: true });
  const asked = [];
  let n = 0, rule = () => [];
  env.format.rule = (result, path, was) => {
    asked.push({ path, was: was?.has(path), result: result.has(path), edits: [...was?.keys() ?? []].filter((one) => one.startsWith('edits/')) });
    return rule(result, path, was);
  };
  const id = env.id(FILE);
  const act = async (tab, action) => env.buffer.act(id, { session: 's1', writeId: `w-${(n += 1)}`, src: 'base', ...tab, action });
  return Object.assign(env, {
    asked,
    rules: (next) => (rule = next),
    add: (tab, name, at) => act(tab, { id: name, span: [at, at + 2] }),
    undo: (tab = A) => act(tab, { do: 'undo' }),
    redo: (tab = A) => act(tab, { do: 'redo' }),
    edits: async () => [...(await env.documents(FILE)).keys()].filter((path) => path.startsWith('edits/')).sort(),
    top: async (tab = A) => {
      const { undo, redo } = await env.buffer.steps(id, tab.stack);
      return [undo?.say ?? null, redo?.say ?? null];
    },
  });
}

test('格式说这步不能撤：整步不做、原因照它的，那一步照旧出栈，再按一次退更早的一步', async (t) => {
  const env = await steps(t);
  await env.add(A, 'a', 0);
  await env.add(A, 'b', 4);
  // 占着的是自己的那一步：照样拦，不问是谁的。
  env.rules((result, path, was) => (was?.has('edits/b') && !result.has('edits/b') ? STAY({ by: 'edits/a', held: HELD }) : []));
  const back = await env.undo();
  assert.deepEqual(back.undone, { done: false, of: back.undone.of, say: 'add b', skipped: [{ layer: 'edits/b', item: null, by: 'person', why: '会有东西听不到', holder: 'edits/a', held: HELD }] });
  assert.deepEqual(await env.edits(), ['edits/a', 'edits/b']);
  assert.deepEqual(env.asked.filter(({ path }) => path === 'edits/b').at(0), { path: 'edits/b', was: true, result: false, edits: ['edits/a', 'edits/b'] });
  assert.deepEqual(await env.top(), ['add a', null]);
  // 重启以后账一样。
  await env.restart();
  env.format.rule = () => [];
  await env.open(FILE);
  assert.deepEqual(await env.top(), ['add a', null]);
});

test('重做也先问：放回来的那一份问得到，拦下照旧出栈，再按一次重做下一步', async (t) => {
  const env = await steps(t);
  await env.add(A, 'a', 0);
  await env.add(A, 'b', 4);
  await env.undo();
  await env.undo();
  assert.deepEqual(await env.top(), [null, 'add a']);
  env.rules((result, path, was) => (was && !was.has('edits/a') && result.has('edits/a') ? STAY() : []));
  const again = await env.redo();
  assert.deepEqual([again.undone.done, again.undone.skipped], [false, [{ layer: 'edits/a', item: null, by: null, why: '会有东西听不到' }]]);
  assert.deepEqual(await env.edits(), []);
  assert.deepEqual(await env.top(), [null, 'add b']);
  assert.equal((await env.redo()).undone.done, true);
  assert.deepEqual(await env.edits(), ['edits/b']);
});

test('路径那种回答照旧只管去掉的：放回来的不因为它拦下；去掉时别人占着还是「有一块圈着它」', async (t) => {
  const env = await steps(t);
  await env.add(B, 'z', 20);
  await env.add(A, 'a', 0);
  await env.undo();
  // 撤掉以后别人又动过那一份：重做「删掉」时看的就是这种，放回来的不看。
  await env.write([{ op: 'set', path: 'edits/z', data: { cut: [21, 23] } }], { actor: 'agent', session: 's2' });
  env.rules((result, path) => (path === 'edits/z' ? [] : ['edits/z']));
  assert.equal((await env.redo()).undone.done, true);
  assert.deepEqual(await env.edits(), ['edits/a', 'edits/z']);
  const back = await env.undo();
  assert.deepEqual(back.undone.skipped, [{ layer: 'edits/a', item: null, by: 'agent', why: '有一块圈着它' }]);
});

test('两种回答一起来：听说原因的那个', async (t) => {
  const env = await steps(t);
  await env.add(B, 'z', 20);
  await env.add(A, 'a', 0);
  env.rules((result, path) => (path === 'edits/a' ? ['edits/z', ...STAY()] : []));
  assert.deepEqual((await env.undo()).undone.skipped.map(({ why }) => why), ['会有东西听不到']);
  assert.deepEqual(await env.edits(), ['edits/a', 'edits/z']);
});
