// 写成以后每处现在在哪：白板、图片的 write 回执和文字那两种（markdown-tools、html-tools 的测试）说同一套——
// `anchor`（这次处理的那一条）、`touchedAnchors`（这一版碰到了的别的几条）、`anchorFailures`（写成了，只是这几条没算出来）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { askedOf } from '../plugin/lib/where.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { handOut } from './support/items.mjs';
import { random } from './support/random.mjs';

const SAID = ['anchor', 'touchedAnchors', 'anchorFailures'];
const said = (result) => SAID.filter((key) => key in result);
const comment = (env, location, text = '看一下') => env.comments.create(env.id, { anchor: '', label: '这一处', location, text });
/** 读批注时说的那几处；当初的地址（firstAt）只有读才给。 */
const readPlaces = async (env, thread, call) => (await call('threads', { thread: thread.id })).thread.places.map(({ firstAt: _firstAt, ...place }) => place);

async function board(t) {
  const env = await baselineEnv(t);
  const read = await env.call('read', { file: FILE });
  const hashes = new Map(read.elements.map(({ id, hash }) => [id, hash]));
  /** 改几个元素（text 为 null 是删掉），照手上最新的 hash。 */
  const write = async (changes, more = {}) => {
    const writes = Object.entries(changes).map(([id, text]) => (text === null
      ? { op: 'delete', path: `elements/${id}`, ifMatch: hashes.get(id) }
      : { op: 'update', path: `elements/${id}`, patch: { text }, ifMatch: hashes.get(id) }));
    const done = await env.call('write', { file: FILE, writes, ...more });
    for (const [path, hash] of Object.entries(done.hashes ?? {})) hashes.set(path.slice('elements/'.length), hash);
    return done;
  };
  const call = (operation, input) => env.call(operation, { file: FILE, ...input });
  return { env, write, call, hashes };
}

test('白板：带 item 写成，回执说这一条的每一处现在在哪，和读批注说的一样；碰到别的开着的批注一并说，删掉的说没了', async (t) => {
  const { env, write, call } = await board(t);
  const own = await handOut(env, 'e3', 's1');
  const [other, closed] = [await comment(env, { ids: ['e4'] }), await comment(env, { ids: ['e4'] })];
  await call('resolve', { thread: closed.id });
  await comment(env, {}); // 说着整块白板的一直在，不另说
  const done = await write({ e3: '按批注改好了' }, { item: `${own.id}#1` });
  assert.equal(done.written, true);
  assert.deepEqual(said(done), ['anchor']);
  assert.deepEqual(done.anchor, { places: await readPlaces(env, own, call) });
  assert.match(done.anchor.places[0].at, new RegExp(`@${done.version}#elements/e3$`));
  await call('reply', { thread: `${own.id}#1`, text: '好了', result: 'done' }); // 处理完了：之后的写入不再算到它名下
  const hit = await write({ e4: '顺手改了' });
  assert.deepEqual(said(hit), ['touchedAnchors']);
  assert.deepEqual(hit.touchedAnchors, [{ thread: other.id, places: await readPlaces(env, other, call) }]);
  const gone = await write({ e4: null });
  assert.deepEqual(gone.touchedAnchors.map(({ thread, places }) => [thread, places.map(({ gone: lost }) => lost)]), [[other.id, [true]]]);
  // 早就没了的：以后的写入没再碰到它，不再说。
  assert.deepEqual(said(await write({ e5: '别处' })), []);
});

test('白板：一起选中的几样各算一处，碰到第几处就说第几处', async (t) => {
  const { env, write } = await board(t);
  const both = await comment(env, { ids: ['e3', 'e4'] });
  const done = await write({ e4: '改第二样' });
  assert.deepEqual(done.touchedAnchors.map(({ thread, places, touched }) => [thread, places.length, touched]), [[both.id, 2, [2]]]);
});

test('白板：没改出新版本、没写成、重交同一个编号，都不另说', async (t) => {
  const { env, write, hashes } = await board(t);
  const own = await handOut(env, 'e3', 's1');
  await comment(env, { ids: ['e4'] });
  const writes = ['e3', 'e4'].map((id) => ({ op: 'update', path: `elements/${id}`, patch: { text: '改一次' }, ifMatch: hashes.get(id) }));
  const input = { file: FILE, item: `${own.id}#1`, writes, operation: 'op-again-0001' };
  const first = await env.call('write', input);
  assert.deepEqual(said(first), ['anchor', 'touchedAnchors']);
  for (const [path, hash] of Object.entries(first.hashes)) hashes.set(path.slice('elements/'.length), hash);
  const again = await env.call('write', input);
  assert.deepEqual([again.written, again.version, said(again)], [true, first.version, []]);
  await env.call('reply', { file: FILE, thread: `${own.id}#1`, text: '好了', result: 'done' });
  const same = await write({ e4: '改一次' }); // 和现在一样：不出新版本，上一版碰到的不算在这一次头上
  assert.deepEqual([same.written, same.version, said(same)], [true, first.version, []]);
  hashes.set('e3', '0'.repeat(64));
  const refused = await write({ e3: '对不上' }, { item: `${own.id}#1` });
  assert.deepEqual([refused.written, said(refused)], [false, []]);
});

test('白板：写成了、位置没算出来，不让写成的看着像没写，列在 anchorFailures 里', async (t) => {
  const { env, write } = await board(t);
  const warned = t.mock.method(console, 'warn', () => {});
  const own = await handOut(env, 'e3', 's1');
  const { agentWrite } = env.comments;
  let broken = false;
  env.comments.agentWrite = async (...args) => {
    const done = await agentWrite.apply(env.comments, args);
    broken = true;
    return done;
  };
  const { snapshot } = env.buffer;
  env.buffer.snapshot = async (...args) => {
    if (broken) throw new Error('磁盘读不出来');
    return snapshot.apply(env.buffer, args);
  };
  const done = await write({ e3: '照样写成' }, { item: `${own.id}#1` });
  broken = false;
  assert.deepEqual([done.written, said(done), done.anchorFailures], [true, ['anchorFailures'], [{ thread: own.id, message: '磁盘读不出来' }]]);
  assert.ok(warned.mock.calls.some(({ arguments: [line] }) => line.includes(own.id)));
});

test('认不了写明版本的地址时，说的是这种文件里没有地址时各写什么', async () => {
  for (const [format, name, what] of [[boardFormat, '图.board.json', '元素编号'], [markdownFormat, '计划.md', '原文片段']]) {
    const now = { file: name, v: null, documents: new Map(), history: async () => null };
    await assert.rejects(askedOf(format, [`${name}@2#`], now, { names: [name] }), { code: 'log_failed', message: `版本记录读不了，写明第几版的地址现在认不了。写${what}` });
  }
});

const PNG = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Uint8Array.from({ length: 60 * 40 * 4 }, (_, i) => (i * 37) % 251) }, random(1));
const tone = (light, more = {}) => ({ op: 'set', path: 'layers/tone', data: { kind: 'adjust', name: '调亮', adjust: { type: 'tone', light, contrast: 0, warm: 0, saturation: 0 } }, ...more });

test('图片：同一套话——这一条的每处现在在哪、别的被碰到的；层删掉了说没了', async (t) => {
  const env = await imageEnv(t, { 'a.png': PNG });
  await env.open();
  await env.call('read');
  await env.call('write', { writes: [tone(10)] });
  const src = (await env.documents()).get('canvas').src.slice(0, 16);
  const [own, other] = [await comment(env, { layer: 'tone', src }, '再亮一点'), await comment(env, { layer: 'tone', src }, '同一层')];
  await env.comments.send(env.id, own.id, { session: 's1' });
  const layer = async () => (await env.call('read')).layers.find((one) => one.id === 'tone');
  const done = await env.call('write', { item: `${own.id}#1`, writes: [tone(20, { ifMatch: (await layer()).hash })] });
  assert.equal(done.written, true);
  assert.deepEqual(done.anchor, { places: await readPlaces(env, own, env.call) });
  assert.deepEqual(done.touchedAnchors, [{ thread: other.id, places: await readPlaces(env, other, env.call) }]);
  await env.call('reply', { thread: `${own.id}#1`, text: '亮了', result: 'done' });
  const gone = await env.call('write', { writes: [{ op: 'delete', path: 'layers/tone', ifMatch: (await layer()).hash }] });
  assert.deepEqual(gone.touchedAnchors.map(({ places }) => places.map(({ gone: lost }) => lost)), [[true], [true]]);
});
