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

test('锁着的贴纸贴在宿主上：助手挪宿主整批拒绝，人挪照跟', async (t) => {
  const { at, version, agent, person } = await scene(t, { s: { ...sticker(540, 1040, 'q'), locked: true } });
  const before = await version();
  const error = await failure(() => agent(update('q', { x: 600 })));
  assert.equal(error.code, 'locked');
  assert.match(error.message, /元素 s /);
  assert.deepEqual([await version(), (await at('q')).x, (await at('s')).x], [before, 500, 540]);
  await person(update('q', { x: 600 }));
  assert.equal((await at('s')).x, 640);
});

test('锁着的贴纸记的位置是旧的（文件从外面改过）：助手照样能单独解锁', async (t) => {
  const { at, agent, external } = await scene(t, { s: { ...sticker(540, 1040, 'q'), locked: true } });
  await external((items) => (items.q.x = 600));
  const answer = await agent(update('s', { locked: false }));
  assert.equal(answer.written, true);
  assert.equal((await at('s')).x, 540);
});
