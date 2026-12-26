// 挪了宿主，贴纸由模块在同一批里挪过去（vendor 的 sticker-follow.ts，plugin/lib/formats/board.mjs 的 normalize）。
// 这里不开页面：读写经工具和缓冲层；页面那一侧在 view-adopt-sticker-follow.test.mjs。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselineEnv, editFile, failure } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';

const note = (x, y = 1000) => ({ type: 'note', x, y, w: 300, h: 300, text: '垫子', color: 'pink' });
const sticker = (x, y, host) => ({ type: 'sticker', x, y, size: 48, art: 'star', ...(host ? { on: [host, host === 'p' ? 0 : 500, 1000, x, y] } : {}) });
const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });

/** 白板上只有便签 p、q 和贴在 q 上的贴纸 s。 */
async function scene(t, extra = {}) {
  const env = await baselineEnv(t);
  const elements = { p: note(0), q: note(500), s: sticker(540, 1040, 'q'), ...extra };
  const docs = async () => Object.fromEntries((await env.buffer.snapshot(env.id)).documents.map(({ path, data }) => [path.replace('elements/', ''), data]));
  const old = Object.keys(await docs()).filter((id) => !id.startsWith('board/'));
  await env.buffer.write(env.id, [
    ...old.map((id) => ({ op: 'delete', path: `elements/${id}` })),
    ...Object.entries(elements).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
    { op: 'update', path: 'board/meta', patch: { order: Object.keys(elements) } },
  ], { actor: 'person', session: 's2' });
  await env.buffer.flush(env.id);
  const at = async (id) => {
    const { x, y, on } = (await docs())[id];
    return { x, y, ...(on ? { on } : {}) };
  };
  const version = async () => (await env.buffer.snapshot(env.id)).version;
  const read = async (id = 's') => (await env.call('read', { file: FILE, ids: [id] })).full[0];
  /** 助手照读到的 hash 改。 */
  const agent = async (...writes) => {
    const have = await env.call('read', { file: FILE, ids: writes.map((write) => write.path.replace('elements/', '')) });
    const hashes = Object.fromEntries(have.full.map((one) => [one.id, one.hash]));
    return env.call('write', { file: FILE, writes: writes.map((write) => ({ ...write, ifMatch: hashes[write.path.replace('elements/', '')] })) });
  };
  const person = (...writes) => env.buffer.write(env.id, writes, { actor: 'person', session: 's2' });
  const external = (change) => editFile(env, (value) => change(Object.fromEntries(value.items.map((item) => [item.id, item]))));
  const file = () => readFile(env.file, 'utf8');
  return { env, docs, at, version, read, agent, person, external, file };
}

test('没开着页面，助手挪宿主：读到的贴纸就在新位置，hash 变了，和宿主在同一个版本里，恢复一次一起回去', async (t) => {
  const { env, at, version, read, agent } = await scene(t);
  const before = { version: await version(), hash: (await read()).hash };
  await agent(update('q', { x: 600, y: 1100 }));
  const after = await read();
  assert.deepEqual([after.data.x, after.data.y, after.data.on], [640, 1140, ['q', 600, 1100, 640, 1140]]);
  assert.notEqual(after.hash, before.hash);
  assert.equal(await version(), before.version + 1, '一个版本');
  const restored = await env.buffer.restore(env.id, { version: before.version, actor: 'person' });
  assert.deepEqual([restored.changed.sort(), await at('q'), await at('s')], [['elements/q', 'elements/s'], { x: 500, y: 1000 }, { x: 540, y: 1040, on: ['q', 500, 1000, 540, 1040] }]);
});

test('助手只挪贴纸、不改 on：记下新宿主，以后跟新的走、不跟原来的', async (t) => {
  const { at, agent } = await scene(t);
  await agent(update('s', { x: 40 }));
  assert.deepEqual(await at('s'), { x: 40, y: 1040, on: ['p', 0, 1000, 40, 1040] });
  await agent(update('q', { x: 700 }));
  assert.equal((await at('s')).x, 40, '原来的宿主挪了不跟');
  await agent(update('p', { y: 1200 }));
  assert.deepEqual(await at('s'), { x: 40, y: 1240, on: ['p', 0, 1200, 40, 1240] });
});

test('先挪宿主、再挪贴纸，同一批里两样都挪：贴纸都停在写的地方', async (t) => {
  const { at, agent } = await scene(t);
  await agent(update('q', { x: 600 }));
  await agent(update('s', { x: 40 }));
  assert.deepEqual(await at('s'), { x: 40, y: 1040, on: ['p', 0, 1000, 40, 1040] });
  await agent(update('p', { x: 100 }), update('s', { x: 160 }));
  assert.deepEqual(await at('s'), { x: 160, y: 1040, on: ['p', 100, 1000, 160, 1040] });
});

test('没记着宿主的贴纸不跟（和页面一样）', async (t) => {
  const { at, agent } = await scene(t, { s: sticker(540, 1040) });
  await agent(update('q', { x: 600 }));
  assert.deepEqual(await at('s'), { x: 540, y: 1040 });
});

test('文件从外面改了、贴纸没跟上：合并时不为它改文件；和它无关的写入不带上它，写到宿主那一批才挪', async (t) => {
  const { env, at, external, file, person } = await scene(t);
  await external((items) => (items.q.x = 600));
  const written = await file();
  assert.equal((await at('s')).x, 540);
  await env.buffer.flush(env.id);
  assert.equal(await file(), written, '文件原样');
  await person(update('p', { color: 'blue' }));
  assert.equal((await at('s')).x, 540, '无关的写入不带上它');
  await person(update('q', { color: 'blue' }));
  assert.deepEqual(await at('s'), { x: 640, y: 1040, on: ['q', 600, 1000, 640, 1040] });
});

test('恢复到贴纸还没跟上的那一版：再恢复一次回答已经一样，不添版本、不添记录', async (t) => {
  const { env, at, version, external, agent } = await scene(t);
  await external((items) => (items.q.x = 600));
  const stale = await version(); // 这一版里 q 在 600、贴纸还在 540
  await agent(update('q', { x: 700 }));
  await env.buffer.restore(env.id, { version: stale, actor: 'person' });
  assert.deepEqual(await at('s'), { x: 640, y: 1040, on: ['q', 600, 1000, 640, 1040] }, '恢复时贴纸跟上');
  const now = await version();
  const log = () => readFile(`${env.state}/files/${env.id}/ops.jsonl`, 'utf8');
  const recorded = await log();
  for (const paths of [undefined, ['elements/s']]) {
    assert.deepEqual(await env.buffer.restore(env.id, { version: stale, actor: 'person', paths }), { version: null, changed: [] });
  }
  assert.deepEqual([await version(), await log()], [now, recorded]);
});

const locked = () => ({ ...sticker(540, 1040, 'q'), locked: true });

test('锁着的贴纸照样跟着助手挪的宿主走；直接挪它、连着锁着的箭头还是拒绝', async (t) => {
  const arrow = { type: 'arrow', from: 'p', to: 'r', head: 'end', dash: false, color: 'ink', locked: true };
  const { at, version, agent } = await scene(t, { s: locked(), r: note(1000), a: arrow });
  await agent(update('q', { x: 600 }));
  assert.deepEqual(await at('s'), { x: 640, y: 1040, on: ['q', 600, 1000, 640, 1040] });
  const before = await version();
  for (const [writes, named] of [
    [[update('s', { x: 40 })], /元素 s 现在是锁着的/],
    // 删掉端点会让锁着的箭头跟着没了：和挪宿主写在一批里也一样拒绝，说的是箭头不是贴纸。
    [[update('q', { x: 700 }), { op: 'delete', path: 'elements/p' }], /元素 a 现在是锁着的/],
  ]) {
    const error = await failure(() => agent(...writes));
    assert.deepEqual([error.code, await version()], ['locked', before]);
    assert.match(error.message, named);
  }
  // 解锁和挪宿主写在一批里：解锁是这一批写的，挪是跟着走的。
  assert.equal((await agent(update('s', { locked: false }), update('q', { x: 700 }))).written, true);
  assert.deepEqual([(await at('s')).x, (await at('q')).x], [740, 700]);
});

test('恢复版本：锁着的贴纸跟着宿主回去，不算被跳过；自己挪过地方的照旧跳过', async (t) => {
  const { env, at, version, person } = await scene(t, { s: locked() });
  const start = await version();
  await person(update('q', { x: 600 }));
  const restore = () => env.buffer.restore(env.id, { version: start, actor: 'agent', session: 's1' });
  const first = await restore();
  assert.deepEqual([first.changed, first.skippedLocked], [['elements/q'], undefined]);
  assert.deepEqual([await at('q'), await at('s')], [{ x: 500, y: 1000 }, { x: 540, y: 1040, on: ['q', 500, 1000, 540, 1040] }]);
  assert.deepEqual(await restore(), { version: null, changed: [] });
  await person(update('q', { x: 600 }), update('s', { x: 40 }));
  const second = await restore();
  assert.deepEqual([second.changed, second.skippedLocked, (await at('s')).x], [['elements/q'], ['s'], 40]);
});

const stick = (id, x, y = 1040) => ({ op: 'set', path: `elements/${id}`, data: { type: 'sticker', x, y, w: 48, h: 48, glyph: '⭐' } });

test('助手新建的贴纸当场记上贴着谁，以后跟着走；人放的、空白处的照旧', async (t) => {
  const { env, at, agent } = await scene(t);
  const create = (actor, ...writes) => env.buffer.write(env.id, writes, { actor, session: 's1' });
  await create('agent', stick('k1', 40), stick('k2', 3000));
  assert.deepEqual([await at('k1'), await at('k2')], [{ x: 40, y: 1040, on: ['p', 0, 1000, 40, 1040] }, { x: 3000, y: 1040 }]);
  await agent(update('p', { x: 100 }));
  assert.equal((await at('k1')).x, 140);
  // 人放的：页面放的时候自己记（量得到字宽），模块不替它记。
  await create('person', stick('k3', 640));
  assert.deepEqual(await at('k3'), { x: 640, y: 1040 });
  // 宿主和贴纸同一批新建：没列进先后的按编号排，排在宿主后面（画在上面）的才贴得上。
  const box = (id) => ({ op: 'set', path: `elements/${id}`, data: note(4000) });
  await create('agent', box('m'), stick('n', 4040), stick('a', 4100));
  assert.deepEqual([(await at('n')).on?.[0], (await at('a')).on], ['m', undefined]);
});

test('已有的贴纸写成没有 on 不替它补；恢复出来的、撤回来的也不补', async (t) => {
  const { env, at, version, agent } = await scene(t);
  const off = { type: 'sticker', x: 540, y: 1040, w: 48, h: 48, glyph: '⭐' };
  await agent({ op: 'set', path: 'elements/s', data: off });
  assert.equal((await at('s')).on, undefined);
  await agent(update('q', { x: 510 }));
  assert.deepEqual(await at('s'), { x: 540, y: 1040 });
  const kept = await version();
  await agent({ op: 'delete', path: 'elements/s' });
  // 人撤回删除。
  await env.buffer.write(env.id, [{ op: 'set', path: 'elements/s', data: off }], { actor: 'person', session: 's2' });
  assert.equal((await at('s')).on, undefined);
  await agent({ op: 'delete', path: 'elements/s' });
  const restore = () => env.buffer.restore(env.id, { version: kept, actor: 'agent', session: 's1' });
  await restore();
  assert.deepEqual(await at('s'), { x: 540, y: 1040 });
  assert.deepEqual(await restore(), { version: null, changed: [] });
});

test('锁着的贴纸记的位置是旧的（文件从外面改过）：助手照样能单独解锁', async (t) => {
  const { at, agent, external } = await scene(t, { s: { ...sticker(540, 1040, 'q'), locked: true } });
  await external((items) => (items.q.x = 600));
  const answer = await agent(update('s', { locked: false }));
  assert.equal(answer.written, true);
  assert.equal((await at('s')).x, 540);
});
