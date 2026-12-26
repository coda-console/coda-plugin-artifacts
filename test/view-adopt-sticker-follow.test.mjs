// 挪了宿主，贴纸由模块在同一批里挪过去；页面照旧自己推显示位置，不再隔一会儿替它补写。
// 以前那一笔补写能盖掉别人在它之后写进去的东西：前两条照当时的先后摆。真的模块、编辑器的同步层和方案面板。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { adoptPage, changeElements, core } from './support/adopt-page.mjs';
import { editFile } from './support/baseline.mjs';
import { waitFor } from './support/mock-coda.mjs';

const note = (x) => ({ type: 'note', x, y: 1000, w: 300, h: 300, text: '垫子', color: 'pink' });
const elements = { 'elements/p': note(0), 'elements/q': note(500), 'elements/c': note(1000), 'elements/s': { type: 'sticker', x: 540, y: 1040, size: 48, art: 'star', on: ['q', 500, 1000, 540, 1040] } };
// 把贴纸从 q 挪到 p，顺手给另一张便签换色（用来看页面听到了没有、改动是不是只退了一半）。
const toP = [{ op: 'update', path: 'elements/s', patch: { x: 40, on: ['p', 0, 1000, 40, 1040] } }, { op: 'update', path: 'elements/c', patch: { color: 'blue' } }];
const still = `(inputs) => inputs.times === 1 ? [] : ${JSON.stringify(toP)}`;
// 页面以前在听到别人挪了宿主之后 1 到 3 秒发补写（发出去之前再攒 0.35 秒）：过了这么久还没有，就是不发。
const QUIET_MS = 3800;

async function scene(t, compute = still) {
  const env = await adoptPage(t, { compute, elements });
  const view = await env.open();
  const at = (id) => view.doc.value().content.elements.find((one) => one.id === id);
  const stored = async (id = 's') => (await env.docs())[`elements/${id}`];
  const place = async (id = 's') => {
    const { x, y, on } = await stored(id);
    return on ? [x, y, ...on] : [x, y];
  };
  /** 别人挪了宿主，页面听到了。 */
  const moveHost = async (patch = { x: 600 }) => {
    await env.others({ op: 'update', path: 'elements/q', patch });
    await waitFor(() => at('q').x === 600, '页面看到宿主挪了');
  };
  /** 从现在起扣住页面的写请求；回答「过了会补写的那一阵，发没发过」。 */
  const holdWrites = () => {
    const release = env.hold('/write', { before: true });
    let sent = false;
    release.reached.then(() => (sent = true));
    const passed = async () => {
      await Promise.race([release.reached, env.sleep(QUIET_MS)]);
      return sent;
    };
    return { release, passed };
  };
  return { env, view, at, stored, place, moveHost, holdWrites };
}

test('点了采纳、提交在路上时宿主挪过：页面不补写，采纳的改动不被盖', { timeout: 40_000 }, async (t) => {
  const { env, view, at, stored, moveHost, holdWrites } = await scene(t);
  await view.turn(2);
  const write = holdWrites();
  const commit = env.hold('/commit', { before: true });
  await moveHost();
  const adopting = view.adopt();
  await commit.reached;
  const sent = await write.passed();
  commit();
  await waitFor(async () => (await stored()).on[0] === 'p' && at('c').color === 'blue', '采纳进了模块、页面也听到了');
  write.release();
  await adopting;
  await view.quiet();
  const s = await stored();
  assert.deepEqual([s.on[0], s.x, (await stored('c')).color], ['p', 40, 'blue'], '贴纸留在采纳写的地方');
  assert.equal(sent, false, '页面不该为宿主挪了发写请求');
});

test('宿主挪过、助手接着改同一张贴纸：页面不补写，助手的改动不被盖', { timeout: 40_000 }, async (t) => {
  const { env, view, at, stored, moveHost, holdWrites } = await scene(t);
  const write = holdWrites();
  await moveHost();
  assert.equal(at('s').x, 640, '画面上跟过去了');
  const early = (await stored()).x; // 页面写之前模块里的样子
  const sent = await write.passed();
  await env.others(...toP);
  await waitFor(() => at('c').color === 'blue', '页面听到了助手的改动');
  write.release();
  await view.quiet();
  const s = await stored();
  assert.deepEqual([s.on[0], s.x, at('s').x], ['p', 40, 40], '贴纸留在后写的地方');
  assert.equal(sent, false, '页面不该为宿主挪了发写请求');
  assert.equal(early, 640, '挪宿主那一批里模块就挪了贴纸');
});

test('文件从外面改了宿主：页面照样画跟过去的样子，不为它写文件', { timeout: 40_000 }, async (t) => {
  const { env, view, at, place, holdWrites } = await scene(t);
  await env.env.buffer.flush(env.id);
  const write = holdWrites();
  await editFile(env.env, (value) => (value.items.find((item) => item.id === 'q').x = 600));
  await waitFor(() => at('q').x === 600, '页面看到宿主挪了');
  const file = await readFile(env.env.file, 'utf8');
  assert.equal(at('s').x, 640, '画面上跟过去了');
  assert.equal(await write.passed(), false, '页面不该发写请求');
  write.release();
  await view.doc.flush(); // 不用 quiet()：这里画着的和存着的本来就不一样
  await env.env.buffer.flush(env.id);
  assert.deepEqual([(await place())[0], await readFile(env.env.file, 'utf8')], [540, file]);
});

// 人放下的落点是一件事：贴纸换了宿主，页面两个坐标一起写；只写变了的那个，会和模块刚替贴纸挪过的另一个拼在一起。
for (const [name, x, on] of [
  ['横着拖到另一张便签上', 40, ['p', 0, 1000, 40, 1040]],
  ['横着拖到空白处', 380, undefined],
]) {
  test(`写请求还在路上、原来的宿主被竖着挪了：人把贴纸${name}，存的是人放下的地方`, { timeout: 40_000 }, async (t) => {
    const { env, view, at, place } = await scene(t);
    const write = env.hold('/write', { before: true });
    changeElements((all) => all.map((one) => {
      if (one.id !== 's') return one;
      const { on: _was, ...rest } = one;
      return { ...rest, x, ...(on ? { on } : {}) };
    }));
    await write.reached;
    await env.others({ op: 'update', path: 'elements/q', patch: { y: 1100 } });
    await waitFor(() => at('q').y === 1100, '页面看到宿主挪了');
    write();
    await view.quiet();
    assert.deepEqual(await place(), on ? [x, 1040, ...on] : [x, 1040]);
  });
}

test('两个页面同时开着，别人挪宿主：都不补写，画的和存的一样', { timeout: 40_000 }, async (t) => {
  const { env, view, at, place, moveHost, holdWrites } = await scene(t);
  const db = await connectDb({ id: env.id, session: 's3', report: () => {} });
  const second = core.createLiveBoardDocument({ transport: db.capability, storeFollowedStickers: false });
  t.after(() => (second.dispose(), db.close()));
  await waitFor(() => second.getSnapshot().loadState === 'live', '第二个页面载入');
  const there = () => second.value().content.elements.find((one) => one.id === 's');
  const write = holdWrites();
  const version = (await env.env.buffer.snapshot(env.id)).version;
  await moveHost();
  await waitFor(() => there().x === 640, '第二个页面看到贴纸跟过去');
  assert.equal(await write.passed(), false, '两个页面都不该发写请求');
  write.release();
  await view.quiet();
  assert.deepEqual([at('s').x, there().x, await place()], [640, 640, [640, 1040, 'q', 600, 1000, 640, 1040]]);
  assert.equal((await env.env.buffer.snapshot(env.id)).version, version + 1, '只有挪宿主那一个版本');
});

const nudge = (id, dx, dy = 0) => (all) => all.map((one) => (one.id === id ? { ...one, x: one.x + dx, y: one.y + dy } : one));

test('页面上拖宿主：同一批里已经写了贴纸，模块不再挪第二次', { timeout: 40_000 }, async (t) => {
  const { env, view, at, place } = await scene(t);
  const version = (await env.env.buffer.snapshot(env.id)).version;
  view.edit(nudge('q', 100));
  assert.equal(at('s').x, 640);
  await view.quiet();
  assert.deepEqual(await place(), [640, 1040, 'q', 600, 1000, 640, 1040]);
  assert.equal((await env.env.buffer.snapshot(env.id)).version, version + 1);
});

test('拖宿主的那一笔还在路上，助手竖着挪了同一个宿主：贴纸还在原来的相对位置，画的和存的一样', { timeout: 40_000 }, async (t) => {
  const { env, view, at, stored, place } = await scene(t);
  const write = env.hold('/write', { before: true });
  view.edit(nudge('q', 100)); // 人只横着拖
  view.doc.flush().catch(() => {});
  await write.reached;
  await env.others({ op: 'update', path: 'elements/q', patch: { y: 1200 } });
  write();
  await view.quiet();
  const q = await stored('q');
  assert.deepEqual([q.x, q.y], [600, 1200]);
  assert.deepEqual(await place(), [640, 1240, 'q', 600, 1200, 640, 1240]);
  assert.deepEqual([at('s').x, at('s').y], [640, 1240]);
});

// 三种算法把宿主挪 100：kit 带着贴纸一起走；只挪宿主；自己挪了贴纸但没改 on。
const MOVES = {
  '算法带着贴纸走（kit.moveBy）': `kit.moveBy(['q'], 100, 0)`,
  '算法只挪宿主': `[{ op: 'update', path: 'elements/q', patch: { x: artifact.docs['elements/q'].x + 100 } }]`,
  '算法挪了贴纸、没改 on': `['q', 's'].map((id) => ({ op: 'update', path: 'elements/' + id, patch: { x: artifact.docs['elements/' + id].x + 100 } }))`,
};
for (const [name, moved] of Object.entries(MOVES)) {
  test(`采纳：${name}，贴纸只挪一次，面板认得自己那次，拨回去能退`, { timeout: 40_000 }, async (t) => {
    const { view, at, place } = await scene(t, `(inputs, artifact, kit) => inputs.times === 1 ? [] : ${moved}`);
    await view.turn(2);
    assert.equal(view.effect()['elements/s']?.x, 640, '看的就是会写进去的');
    await view.adopt();
    await view.quiet();
    assert.deepEqual(await place(), [640, 1040, 'q', 600, 1000, 640, 1040]);
    assert.equal(at('s').x, 640);
    assert.deepEqual([view.state().adopted, view.state().news ?? null, view.state().problem], [{ times: 2 }, null, null]);
    await view.turn(1);
    await view.adopt();
    await view.quiet();
    assert.deepEqual(await place(), [540, 1040, 'q', 500, 1000, 540, 1040]);
  });
}

// 锁着的贴纸照样跟：面板采纳（按助手的写入查锁）挪了它的宿主，整批照写。
for (const [name, moved] of Object.entries(MOVES).slice(0, 2)) {
  test(`采纳，贴纸锁着：${name}，照样写进去、贴纸跟着，拨回去能退`, { timeout: 40_000 }, async (t) => {
    const { env, view, place, stored } = await scene(t, `(inputs, artifact, kit) => inputs.times === 1 ? [] : ${moved}`);
    await env.others({ op: 'update', path: 'elements/s', patch: { locked: true } });
    await view.quiet();
    await view.turn(2);
    await view.adopt();
    assert.equal(view.state().problem, null);
    await view.quiet();
    assert.deepEqual([await place(), (await stored()).locked, view.state().adopted], [[640, 1040, 'q', 600, 1000, 640, 1040], true, { times: 2 }]);
    await view.turn(1);
    await view.adopt();
    await view.quiet();
    assert.deepEqual([await place(), (await stored()).locked, view.state().problem], [[540, 1040, 'q', 500, 1000, 540, 1040], true, null]);
  });
}

test('采纳：面板新加的贴纸记上贴着谁', { timeout: 40_000 }, async (t) => {
  const added = `[{ op: 'set', path: 'elements/n', data: { type: 'sticker', x: 1040, y: 1040, w: 48, h: 48, glyph: '⭐' } }]`;
  const { view, place } = await scene(t, `(inputs) => inputs.times === 1 ? [] : ${added}`);
  await view.turn(2);
  assert.equal(view.effect()['elements/n'].on?.[0], 'c', '看的就是会写进去的');
  await view.adopt();
  await view.quiet();
  assert.deepEqual([await place('n'), view.state().adopted, view.state().problem], [[1040, 1040, 'c', 1000, 1000, 1040, 1040], { times: 2 }, null]);
});
