// 三维的面板从交出到采纳，走真的工具和路由：采纳和人的一步存下的一样、该拒的一样拒、换了原件停下来、件数太多的不收；归整不碰打开。
import assert from 'node:assert/strict';
import { readFile, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { baseOf, REPLACED } from '../plugin/lib/three-d/acts.mjs';
import { sizeOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';
import { bench, outlinesIn, partNamed, tableIn } from './support/three-d-bench.mjs';
import { skip } from './support/three-d-draw.mjs';
import { env } from './support/three-d-env.mjs';

const EDITS = ['move', 'rotate', 'scale', 'paint'], FILE = 'a.glb';
const controls = [{ id: 'n', kind: 'slider', label: '大小', min: 1, max: 2, step: 0.01, value: 1 }];
const json = async (response) => response.json();
let many = 0;

/** 一份开着的文件；`offer(compute)` 助手读一遍再交一块面板，`adopt` 照页面那样采纳。 */
async function bed(t, bytes = bench(), format = threeDFormat) {
  const e = await env(t, { [FILE]: bytes }, { format });
  await e.open(FILE);
  const id = e.id(FILE), head = async () => { const { version, log } = await e.buffer.snapshot(id); return { kind: 'artifact', version, ...(log ? { log } : {}) }; };
  return Object.assign(e, {
    head,
    async offer(compute = `(inputs, artifact, kit) => kit.scale('left', inputs.n)`, { read = true, controls: given = controls } = {}) {
      const answer = read ? await e.call('read', { file: FILE }) : null;
      return e.call('propose', { file: FILE, at: answer?.parts[0]?.at ?? `${FILE}@1`, title: '调一调', controls: given, compute });
    },
    async adopt(proposal, writes, { basis, docs } = {}) {
      const from = docs ?? await e.documents(FILE), { changed } = applyWrites(from, writes, { isPath: format.isPath });
      const to = new Map([...from, ...changed]);
      const answer = await e.ask('POST', `/files/${id}/commit`, { session: 's1', stack: 'st', basis: basis ?? await head(), operation: `view-${many += 1}`, proposal, inputs: { n: 1 }, writes: diffWrites(from, to) });
      return { status: answer.status, ...(await json(answer)) };
    },
    async act(set, { stack = 'st', ...more } = { do: 'put', set }) {
      return json(await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${many += 1}`, stack, src: baseOf(await e.documents(FILE)), do: 'put', ...(set ? { set } : {}), ...more }));
    },
    async written() {
      await e.buffer.flush(id);
      return e.disk(FILE);
    },
  });
}
const editsIn = (documents) => Object.fromEntries([...documents].flatMap(([path, data]) => {
  const mine = EDITS.filter((key) => data[key] !== undefined).map((key) => [key, data[key]]);
  return mine.length > 0 ? [[path, Object.fromEntries(mine)]] : [];
}));
const plain = (documents) => JSON.stringify([...documents].sort(([a], [b]) => (a < b ? -1 : 1)));

test('同一组数，采纳和人的一步存下的逐字一样，写出的文件也一样；面板交回没归整的也一样', async (t) => {
  const r = random(21), bytes = bench(), table = tableIn(bytes), movable = [...table.keys()].filter((path) => path !== 'model');
  for (let round = 0; round < 6; round += 1) {
    const [one, other] = await Promise.all([bed(t, bytes), bed(t, bytes)]), { proposal } = await one.offer('(inputs, artifact, kit) => []');
    for (let step = 0; step < 3; step += 1) {
      const set = {}, writes = [];
      for (const path of movable.filter(() => r.chance(0.5)).slice(0, 3)) {
        const v = () => r.next() * 2 - 1, now = (await one.documents(FILE)).get(path), patch = {}, items = {};
        if (r.chance(0.6)) { patch.move = [v(), v(), r.chance(0.5) ? 0 : v()]; patch.move.forEach((n, k) => { items[`move.${k}`] = n; }); }
        if (r.chance(0.4)) items.rotate = patch.rotate = r.chance(0.3) ? [180, 180, 180] : [v() * 180, v() * 180, v() * 180];
        if (r.chance(0.4)) items.scale = patch.scale = r.chance(0.3) ? 1 : 1 + v() * 0.5;
        if (now.looks?.length && r.chance(0.6)) {
          patch.paint = { 0: { color: r.pick(['#ABCDEF', '#123456', now.looks[0].color]), rough: r.pick([now.looks[0].rough, r.next()]) } };
          for (const [key, value] of Object.entries(patch.paint[0])) items[`paint.0.${key}`] = value;
        }
        if (Object.keys(patch).length === 0) continue;
        writes.push({ op: 'update', path, patch });
        set[path] = items;
      }
      if (writes.length === 0) continue;
      const [adopted, acted] = [await one.adopt(proposal, writes), await other.act(set)];
      assert.equal(adopted.error, undefined, JSON.stringify(adopted.error));
      assert.equal(acted.error, undefined, JSON.stringify(acted.error));
      assert.ok(plain(await one.documents(FILE)) === plain(await other.documents(FILE)), `${JSON.stringify(editsIn(await one.documents(FILE)))} ≠ ${JSON.stringify(editsIn(await other.documents(FILE)))}`);
    }
    assert.ok((await one.written()).equals(await other.written()), '写出的文件不一样');
    await Promise.all([one.close(), other.close()]);
  }
});

test('采纳三件是一版、一步：撤一次全回去，别人后来改过的那一项不盖', { skip }, async (t) => {
  const bytes = bench(), e = await bed(t, bytes), { proposal } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE);
  const kit = threeDKit({ docs, boxes: await outlinesIn(bytes, tableIn(bytes)) }), list = ['left', 'middle', 'right'].map((name) => partNamed(docs, name));
  const done = await e.adopt(proposal, kit.settle(kit.scale(list, 1.5)));
  assert.equal(done.version, 2);
  assert.deepEqual(Object.keys(editsIn(await e.documents(FILE))).sort(), [...list].sort());
  const { undo } = await json(await e.ask('GET', `/files/${e.id(FILE)}/steps?stack=st`));
  assert.match(undo.say, /调一调/);
  assert.equal((await e.act({ [list[1]]: { scale: 1.2 } }, { stack: 'other' })).error, undefined);
  const undone = await e.act(null, { do: 'undo' });
  assert.equal(undone.error, undefined, JSON.stringify(undone));
  assert.deepEqual(editsIn(await e.documents(FILE)), { [list[1]]: { scale: 1.2 } });
  await e.act({ [list[1]]: { scale: null } });
  assert.ok((await e.written()).equals(bytes));
});

test('人的一步不收的，采纳也不收，文件不变：缩出界、没这种料、颜色写错、改了认的那半、加件、删件', async (t) => {
  const bytes = bench(), e = await bed(t, bytes), { proposal } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE), path = partNamed(docs, 'left');
  for (const [set, patch] of [[{ scale: 500 }, { scale: 500 }], [{ 'paint.9.color': '#000000' }, { paint: { 9: { color: '#000000' } } }], [{ 'paint.0.color': 'red' }, { paint: { 0: { color: 'red' } } }]]) {
    assert.equal((await e.act({ [path]: set })).error.code, 'invalid');
    assert.equal((await e.adopt(proposal, [{ op: 'update', path, patch }])).error.code, 'invalid', JSON.stringify(patch));
  }
  assert.match((await e.adopt(proposal, [{ op: 'update', path, patch: { name: '改名' } }])).error.message, /面板只能挪、转、改大小、换颜色和质感/);
  const gone = await e.ask('POST', `/files/${e.id(FILE)}/commit`, { session: 's1', basis: await e.head(), operation: 'x1', proposal, inputs: {}, writes: [{ op: 'delete', path }] });
  assert.match((await json(gone)).error.message, /零件删不了/);
  const more = await e.ask('POST', `/files/${e.id(FILE)}/commit`, { session: 's1', basis: await e.head(), operation: 'x2', proposal, inputs: {}, writes: [{ op: 'set', path: 'parts/999', data: docs.get(path) }] });
  assert.match((await json(more)).error.message, /面板不能新加零件/);
  assert.equal((await e.head()).version, 1);
  assert.ok((await e.disk(FILE)).equals(bytes));
});

test('换了原件：晚一步的那端采纳被拒，不管它看到的是不是最新；说的是那一句，文件一个字节不动，同号的别的件没动；换回来又能用', async (t) => {
  const bytes = bench(), swapped = bench({ first: 1 }), e = await bed(t, bytes), { proposal } = await e.offer('(inputs, artifact, kit) => []');
  const old = { basis: await e.head(), docs: await e.documents(FILE) }, path = partNamed(old.docs, 'left'), writes = [{ op: 'update', path, patch: { scale: 1.5 } }];
  const [listed] = (await json(await e.ask('GET', `/files/${e.id(FILE)}/proposals`))).proposals;
  assert.equal(listed.base, baseOf(old.docs), '页面照它停');
  await e.replace(FILE, swapped);
  const now = await e.documents(FILE);
  assert.notEqual(now.get(path).name, 'left', '同一个号已经是别的件');
  const at = (await stat(join(e.checkout, FILE))).mtimeMs, head = await e.head();
  for (const late of [old, {}]) {
    const answer = await e.adopt(proposal, writes, late);
    assert.deepEqual([answer.status, answer.error.code, answer.error.message], [409, 'replaced', REPLACED]);
  }
  assert.deepEqual([await e.head(), plain(await e.documents(FILE))], [head, plain(now)]);
  assert.ok((await e.written()).equals(swapped));
  assert.equal((await stat(join(e.checkout, FILE))).mtimeMs, at);
  await e.replace(FILE, bytes);
  assert.equal((await e.adopt(proposal, writes)).error, undefined);
  assert.deepEqual(editsIn(await e.documents(FILE)), { [path]: { scale: 1.5 } });
});

test('撤没撤掉看那一步，不看值：人把它改过的那一项又改了、正好改回去了，都还在；撤了就不在，撤完人自己动同一项也不在；重做又在', async (t) => {
  const e = await bed(t), { proposal, thread } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE), path = partNamed(docs, 'left'), id = e.id(FILE);
  const undone = async () => (await e.call('threads', { file: FILE, thread })).panel.undone ?? false;
  const listed = async () => (await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`))).adoptions.map(({ version, stands }) => [version, stands]);
  const move = async () => editsIn(await e.documents(FILE))[path]?.move;
  const kit = threeDKit({ docs }), up = async (by) => e.adopt(proposal, threeDKit({ docs: await e.documents(FILE) }).move(path, [0, by, 0]));
  assert.equal((await e.adopt(proposal, kit.settle(kit.move(path, [0, 0.5, 0])))).error, undefined);
  assert.deepEqual([await undone(), await listed()], [false, [[2, true]]]);
  await e.act({ [path]: { 'move.0': 0.25 } });
  await e.act({ [path]: { 'move.1': 0 } });
  assert.deepEqual([await move(), await undone()], [[0.25, 0, 0], false], '高低是人自己放回去的，那一步没撤');
  for (let n = 0; n < 3; n += 1) await e.act(null, { do: 'undo' });
  assert.deepEqual([await move(), await undone(), await listed()], [undefined, true, [[2, false]]]);
  await e.act(null, { do: 'redo' });
  assert.deepEqual([await move(), await undone()], [[0, 0.5, 0], false], '重做了又在');
  await e.act(null, { do: 'undo' });
  await e.act({ [path]: { 'move.1': 0.3 } });
  assert.deepEqual([await move(), await undone()], [[0, 0.3, 0], true], '撤完人自己抬的，和采纳后人再抬，值上分不出来');
  // 采纳两次：撤掉后一次，前一次还在。
  await up(0.1);
  await up(0.2);
  assert.deepEqual(await listed(), [[2, false], [11, true], [12, true]]);
  await e.act(null, { do: 'undo' });
  assert.deepEqual([await listed(), await undone()], [[[2, false], [11, true], [12, false]], false]);
  // 回到从前某一版：那时在的还在，那时没有的就不在；这一下也撤得掉。
  const restore = async (version) => json(await e.ask('POST', `/files/${id}/history/restore`, { session: 's1', stack: 'st', version, current: (await e.head()).version }));
  await restore(2);
  assert.deepEqual([await move(), await listed()], [[0, 0.5, 0], [[2, true], [11, false], [12, false]]]);
  await e.act(null, { do: 'undo' });
  assert.deepEqual(await listed(), [[2, false], [11, true], [12, false]]);
  await restore(1);
  assert.deepEqual([await move(), await undone()], [undefined, true]);
});

/** 一块面板采纳过一次：left、right 都放大到两倍（`more`：这一次另外还改了什么），人手上的是 'st' 那条栈，'other' 是别的会话。 */
async function bothDoubled(t, more = {}) {
  const e = await bed(t), { proposal, thread } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE), id = e.id(FILE);
  const [A, B] = ['left', 'right'].map((name) => partNamed(docs, name));
  const writes = [A, B].map((path) => ({ op: 'update', path, patch: { scale: 2, ...more[path === A ? 'A' : 'B'] } }));
  assert.equal((await e.adopt(proposal, writes)).version, 2);
  return Object.assign(e, {
    A, B,
    /** [A 几倍, B 几倍, 账上怎么说这次采纳, 面板算不算没采纳过]。 */
    async now() {
      const edits = editsIn(await e.documents(FILE)), { adoptions } = await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`));
      return [edits[A]?.scale ?? 1, edits[B]?.scale ?? 1, adoptions[0].stands, (await e.call('threads', { file: FILE, thread })).panel.undone ?? false];
    },
    async restore(version, paths, stack = 'st') {
      const answer = await json(await e.ask('POST', `/files/${id}/history/restore`, { session: 's1', stack, version, current: (await e.head()).version, ...(paths ? { paths } : {}) }));
      assert.equal(answer.error, undefined, JSON.stringify(answer.error));
      return answer;
    },
    other: async (set) => assert.equal((await e.act(set, { stack: 'other' })).error, undefined),
    async step(what) {
      const { undone, error } = await e.act(null, { do: what });
      assert.equal(error, undefined, JSON.stringify(error));
      return undone.skipped.length;
    },
  });
}
const UNSURE = undefined;

test('只恢复一件：采纳还有一半在，账上说不准，面板照内容认它还在；另一件也单独恢复了，才算不在', async (t) => {
  const e = await bothDoubled(t);
  await e.restore(1, [e.A]);
  assert.deepEqual(await e.now(), [1, 2, UNSURE, false]);
  await e.step('undo');
  assert.deepEqual(await e.now(), [2, 2, true, false], '这一下恢复撤掉了，又整个在了');
  await e.step('redo');
  await e.restore(1, [e.B]);
  assert.deepEqual(await e.now(), [1, 1, false, true]);
  await e.act({ [e.A]: { scale: 1.3 } });
  assert.deepEqual(await e.now(), [1.3, 1, false, true], '退干净以后人自己放大的，不算它又回来了');
  await e.restore(2, [e.A]);
  assert.deepEqual(await e.now(), [2, 1, UNSURE, false]);
  await e.restore(2, [e.B]);
  assert.deepEqual(await e.now(), [2, 2, true, false], '一件一件放回采纳后的样子，又在了');
});

test('撤采纳时跳过了别人改过的那一项：只退了一部分，说不准；重做回来又在；整步都退回来的照旧', async (t) => {
  const e = await bothDoubled(t);
  await e.other({ [e.B]: { scale: 3 } });
  assert.equal(await e.step('undo'), 1);
  assert.deepEqual(await e.now(), [1, 3, UNSURE, false]);
  assert.equal(await e.step('redo'), 0);
  assert.deepEqual(await e.now(), [2, 3, true, false], '和撤之前一样');
  // 整个退掉，别人又动了 B：重做只回来一部分。
  const again = await bothDoubled(t);
  assert.equal(await again.step('undo'), 0);
  assert.deepEqual(await again.now(), [1, 1, false, true]);
  await again.other({ [again.B]: { scale: 3 } });
  assert.equal(await again.step('redo'), 1);
  assert.deepEqual(await again.now(), [2, 3, UNSURE, false]);
  assert.equal(await again.step('undo'), 0);
  assert.deepEqual(await again.now(), [1, 3, false, true], '回来的那一部分又整个退掉了');
});

test('同一份文档里跳过一项，也是只退了一部分', async (t) => {
  const e = await bothDoubled(t, { A: { move: [0, 0.5, 0] } });
  await e.other({ [e.A]: { 'move.1': 0.9 } });
  assert.equal(await e.step('undo'), 1);
  assert.deepEqual(await e.now(), [1, 1, UNSURE, false]);
  await e.other({ [e.A]: { 'move.1': 0 } });
  assert.deepEqual(await e.now(), [1, 1, UNSURE, true], '剩下的那一项也放回去了：照内容认它不在');
});

test('整份恢复，有一件本来就和那一版一样、这一批没写它：也是整步退回来了', async (t) => {
  const e = await bothDoubled(t);
  await e.other({ [e.B]: { scale: null } });
  assert.deepEqual(await e.now(), [2, 1, true, false], '人自己放回去的，那一步没撤');
  assert.deepEqual((await e.restore(1)).changed, [e.A]);
  assert.deepEqual(await e.now(), [1, 1, false, true]);
  await e.act({ [e.A]: { scale: 1.3 } });
  assert.deepEqual(await e.now(), [1.3, 1, false, true]);
});

test('撤的是一次恢复：整个撤回来就照恢复之前算，跳过了一项就说不准', async (t) => {
  for (const meddled of [false, true]) {
    const e = await bothDoubled(t);
    await e.restore(1);
    assert.deepEqual(await e.now(), [1, 1, false, true]);
    if (meddled) await e.other({ [e.B]: { scale: 3 } });
    assert.equal(await e.step('undo'), meddled ? 1 : 0);
    assert.deepEqual(await e.now(), meddled ? [2, 3, UNSURE, false] : [2, 2, true, false]);
  }
});

test('先退一件，人又自己动了它，再退另一件：采纳已经退干净了，不因为值对不上又算它在', async (t) => {
  const e = await bothDoubled(t);
  await e.restore(1, [e.A]);
  await e.act({ [e.A]: { scale: 1.3 } });
  assert.deepEqual(await e.now(), [1.3, 2, UNSURE, false]);
  await e.restore(1, [e.B]);
  assert.deepEqual(await e.now(), [1.3, 1, false, true]);
});

test('别人先恢复了一件，人再撤采纳，只剩另一件可退：合起来整步都退了；重做只回来一件，说不准', async (t) => {
  const e = await bothDoubled(t);
  await e.restore(1, [e.A], 'other');
  assert.equal(await e.step('undo'), 1);
  assert.deepEqual(await e.now(), [1, 1, false, true]);
  await e.step('redo');
  assert.deepEqual(await e.now(), [1, 2, UNSURE, false]);
});

test('采纳两次，一件一件退到各自不同的版本：后一次的两件都退了，就不在', async (t) => {
  const e = await bed(t), { proposal, thread } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE), id = e.id(FILE), [A, B] = ['left', 'right'].map((name) => partNamed(docs, name));
  const listed = async () => (await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`))).adoptions.map(({ stands }) => stands);
  const restore = async (version, path) => json(await e.ask('POST', `/files/${id}/history/restore`, { session: 's1', stack: 'st', version, current: (await e.head()).version, paths: [path] }));
  await e.adopt(proposal, [{ op: 'update', path: A, patch: { scale: 2 } }]);
  await e.adopt(proposal, [{ op: 'update', path: A, patch: { scale: 3 } }, { op: 'update', path: B, patch: { scale: 3 } }]);
  await restore(1, A);
  assert.deepEqual(await listed(), [false, undefined]);
  await restore(2, B);
  assert.deepEqual([await listed(), (await e.call('threads', { file: FILE, thread })).panel.undone], [[false, false], true]);
});

test('撤掉的采纳，外面换过文件也还是撤掉的：人后来自己动同一项，不算它又回来了；没撤的换过以后说不准', async (t) => {
  for (const before of [[], [0.1]]) { // 前面还有没有一次没撤的
    const e = await bed(t), { proposal, thread } = await e.offer('(inputs, artifact, kit) => []'), id = e.id(FILE), left = async () => partNamed(await e.documents(FILE), 'left');
    const listed = async () => (await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`))).adoptions.map(({ stands }) => stands);
    for (const by of [...before, 0.5]) assert.equal((await e.adopt(proposal, threeDKit({ docs: await e.documents(FILE) }).move(await left(), [0, by, 0]))).error, undefined);
    await e.act(null, { do: 'undo' });
    assert.deepEqual(await listed(), [...before.map(() => true), false]);
    await e.replace(FILE, bench({ size: 0.3 }));
    await e.documents(FILE);
    assert.deepEqual(await listed(), [...before.map(() => undefined), false]);
    if (before.length > 0) continue;
    await e.act({ [await left()]: { 'move.1': 0.3 } });
    assert.deepEqual([(await e.call('threads', { file: FILE, thread })).panel.undone, await listed()], [true, [false]]);
  }
});

test('外面换成见过的那一份：照那一版里采纳在不在算，和画面上有没有是一回事', async (t) => {
  const bytes = bench(), e = await bed(t, bytes), { proposal } = await e.offer('(inputs, artifact, kit) => []'), id = e.id(FILE), path = partNamed(await e.documents(FILE), 'left');
  const now = async () => [editsIn(await e.documents(FILE)), (await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`))).adoptions.map(({ stands }) => stands)];
  assert.equal((await e.adopt(proposal, threeDKit({ docs: await e.documents(FILE) }).move(path, [0, 0.5, 0]))).error, undefined);
  const mine = await e.written();
  await e.replace(FILE, bytes);
  assert.deepEqual(await now(), [{}, [false]], '换回原件：抬高的没了');
  await e.replace(FILE, mine);
  assert.deepEqual(await now(), [{ [path]: { move: [0, 0.5, 0] } }, [true]], '换回采纳后写出的那份：又在了');
});

test('步骤账上说不准的照值认：没记着算谁一步的老记录，改过的那几项全回到采纳前才算撤掉', async (t) => {
  const e = await bed(t), { proposal, thread } = await e.offer('(inputs, artifact, kit) => []'), docs = await e.documents(FILE), path = partNamed(docs, 'left'), id = e.id(FILE);
  const undone = async () => (await e.call('threads', { file: FILE, thread })).panel.undone ?? false, kit = threeDKit({ docs });
  const { changed } = applyWrites(docs, kit.settle(kit.move(path, [0, 0.5, 0])), { isPath: threeDFormat.isPath });
  const answer = await e.ask('POST', `/files/${id}/commit`, { session: 's1', basis: await e.head(), operation: 'view-old', proposal, inputs: { n: 1 }, writes: diffWrites(docs, new Map([...docs, ...changed])) });
  assert.equal(answer.status, 200);
  assert.deepEqual((await json(await e.ask('GET', `/files/${id}/proposals/${proposal}/adoptions`))).adoptions, [{ operation: 'view-old', version: 2 }], '没有这一格');
  await e.act({ [path]: { 'move.0': 0.25 } });
  assert.equal(await undone(), false);
  await e.act({ [path]: { 'move.1': 0 } });
  assert.equal(await undone(), true);
});

test('人改过、助手又写过，不算换原件：面板照样采纳', async (t) => {
  const e = await bed(t), { proposal } = await e.offer('(inputs, artifact, kit) => []'), path = partNamed(await e.documents(FILE), 'left');
  await e.act({ [path]: { 'move.0': 0.5 } });
  await e.written();
  const other = partNamed(await e.documents(FILE), 'right'), { parts } = await e.call('read', { file: FILE }, 's2');
  await e.call('write', { file: FILE, writes: [{ op: 'update', path: other, ifMatch: parts.find(({ at }) => at.includes(`#${other}「`)).hash, patch: { scale: 2 } }] }, 's2');
  assert.equal((await e.adopt(proposal, [{ op: 'update', path, patch: { scale: 1.5 } }])).error, undefined);
  assert.deepEqual(editsIn(await e.documents(FILE)), { [path]: { move: [0.5, 0, 0], scale: 1.5 }, [other]: { scale: 2 } });
});

test('助手读过以后文件换了才交：不收，让它重读；重读再交就收', async (t) => {
  const e = await bed(t), old = await e.call('read', { file: FILE });
  await e.replace(FILE, bench({ first: 1 }));
  const given = { file: FILE, at: old.parts[0].at, title: '调一调', controls, compute: '(inputs, artifact, kit) => []' };
  await assert.rejects(e.call('propose', given), (error) => error.code === 'replaced' && /先重读一遍/.test(error.message) && !/三维/.test(error.message));
  assert.deepEqual((await json(await e.ask('GET', `/files/${e.id(FILE)}/proposals`))).proposals, []);
  await e.offer('(inputs, artifact, kit) => []');
});

test('要动的件不在，交的时候就说是哪一件；照字面认得出编号、地址、几件一起', async (t) => {
  const e = await bed(t), path = partNamed(await e.documents(FILE), 'left'), id = path.slice(6);
  await assert.rejects(e.offer(`(inputs, artifact, kit) => [...kit.scale(${id}, inputs.n), ...kit.move('parts/98', [0, 1, 0]), ...kit.after([]).gather([${id}, 97, '96'], 0.1)]`), (error) => {
    assert.equal(error.code, 'not_found');
    assert.match(error.message, /^面板要动的零件不在：parts\/98、97、96。/);
    return true;
  });
  await e.offer(`(inputs, artifact, kit) => kit.scale(${id}, inputs.n)`);
});

test('超过 2,000 件：面板不收，说的是那一句', async (t) => {
  const b = builder(), mesh = b.mesh([b.shape()]);
  b.roots(b.node({ name: 'room' }, Array.from({ length: 2001 }, (_, n) => b.node({ name: `p${n}`, mesh, translation: [n, 0, 0] }))));
  const e = await bed(t, b.bytes());
  await assert.rejects(e.offer('(inputs, artifact, kit) => []'), { code: 'read_only', message: '超过 2,000 件，只能看和说' });
});

test('打开一份改过的文件：记录里存着没归整的数也不多一版、不多写一次，字节和修改时间不变；恢复到那一版是原样', async (t) => {
  // 旧版本存下的样子：归整会动它（装成那时还没有归整的格式写进去的）。
  const raw = { ...threeDFormat, normalize: () => new Map() }, e = await bed(t, bench(), raw), path = partNamed(await e.documents(FILE), 'left'), { proposal } = await e.offer('(inputs, artifact, kit) => []');
  assert.equal((await e.adopt(proposal, [{ op: 'update', path, patch: { move: [0.123456789, 0, 0] } }])).error, undefined);
  const bytes = await e.written(), then = new Date(Date.now() - 60_000), file = join(e.checkout, FILE), documents = await e.documents(FILE);
  assert.notDeepEqual(tidy(documents.get(path), sizeOf(documents.get('model'))), documents.get(path), '这份要是归整得动的才考得出');
  await utimes(file, then, then);
  await e.close();
  t.after(registerFormat(threeDFormat));
  await e.restart();
  await e.open(FILE);
  await e.call('read', { file: FILE });
  assert.equal((await e.head()).version, 2);
  assert.equal(plain(await e.documents(FILE)), plain(documents));
  assert.ok((await e.written()).equals(bytes));
  assert.equal((await stat(file)).mtimeMs, then.getTime());
  // 恢复到那一版：就是那一版原样，归整不插手。
  await e.act({ [path]: { scale: 2 } });
  await e.call('restore', { file: FILE, version: 2, current: 3 });
  assert.equal(plain(await e.documents(FILE)), plain(documents));
  assert.ok((await e.written()).equals(bytes));
  await e.buffer.close();
});

test('没写 panelReplaced 的格式（图片这些）：不记照哪份原件出的，换了原件面板照样采纳得了', async (t) => {
  const e = await bed(t, bench(), { ...threeDFormat, panelReplaced: undefined }), left = partNamed(tableIn(bench()), 'left');
  const { proposal } = await e.offer('(inputs, artifact, kit) => []');
  assert.equal(JSON.parse(await readFile(join(e.state, 'files', e.id(FILE), 'proposals.json'), 'utf8')).proposals[0].base, undefined);
  await e.replace(FILE, bench({ size: 0.25 }));
  const answer = await e.adopt(proposal, [{ op: 'update', path: left, patch: { scale: 1.5 } }]);
  assert.equal(answer.error, undefined);
  assert.equal((await e.documents(FILE)).get(left).scale, 1.5);
});
