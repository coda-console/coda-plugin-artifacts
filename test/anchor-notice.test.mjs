// 锚点变更提示（任务场景 10）：助手带条目编号写入、或读一个线程时，这一条批注锚着的元素自该轮的基准版本以来被别人改过，结果里带 anchorNotice；
// 没改过、是自己改的、锚点没有元素编号（整块白板、一处位置）时结果不变。规则见 docs/module-api.md 第 13 节。
import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { handOut } from './support/items.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';

const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });
const person = (env, session, writes) => env.buffer.write(env.id, writes, { actor: 'person', session });
const hashIn = (read, id) => read.elements.find((element) => element.id === id).hash;
const thread = (env, id, session = 's1') => env.call('threads', { file: FILE, thread: id }, session);

test('10. 基准版本之后别人（人）改了锚点元素：读线程和带 item 写入的结果里提示被谁、哪个版本', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1'); // 基准版本 1
  const read = await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: '人改了锚点' })]); // 版本 2
  const seen = await thread(env, letter.id);
  assert.deepEqual(Object.keys(seen), ['file', 'thread', 'anchorNotice']);
  const { anchorNotice } = seen;
  assert.deepEqual({ ...anchorNotice, message: undefined }, {
    message: undefined,
    item: `${letter.id}#1`,
    base: 1,
    changed: [{ path: 'elements/e3', version: 2, actor: 'person', op: 'edited' }],
    total: 1,
  });
  assert.match(anchorNotice.message, new RegExp(`条目 ${letter.id}#1`));
  assert.match(anchorNotice.message, /coda-artifacts_artifact_compare/);
  // 条目编号也行；读线程不动读取位置，也不附改动告知。
  assert.deepEqual((await thread(env, `${letter.id}#1`)).anchorNotice.changed, anchorNotice.changed);
  assert.equal('changeNotice' in seen, false);
  // 带 item 写入（写别的元素）：人改过之后整批不写，结果里也提示，并且和改动告知并列；重读后写成，同样提示。
  const input = { file: FILE, item: `${letter.id}#1`, writes: [update('elements/e5', { text: '按批注处理' }, hashIn(read, 'e5'))] };
  const refused = await env.call('write', input);
  assert.deepEqual(Object.keys(refused), ['written', 'stale', 'message', 'basis', 'version', 'changeNotice', 'anchorNotice']);
  assert.deepEqual(refused.anchorNotice.changed, anchorNotice.changed);
  await env.call('read', { file: FILE });
  const written = await env.call('write', input);
  assert.deepEqual(Object.keys(written), ['written', 'seq', 'hashes', 'version', 'operation', 'item', 'anchor', 'anchorNotice']);
  assert.deepEqual(written.anchorNotice.changed, anchorNotice.changed);
  assert.equal(written.item, `${letter.id}#1`);
  // 写被拒绝（hash 对不上）也提示。
  const rejected = await env.call('write', { file: FILE, item: letter.id, writes: [update('elements/e3', { text: '旧 hash' }, hashIn(read, 'e3'))] });
  assert.equal(rejected.written, false);
  assert.deepEqual(rejected.anchorNotice.changed, anchorNotice.changed);
});

test('10. 别的会话的助手改了锚点元素：提示里写明是哪个会话', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1');
  const other = await env.call('read', { file: FILE }, 's2');
  await env.call('write', { file: FILE, writes: [update('elements/e3', { text: 's2 改' }, hashIn(other, 'e3'))] }, 's2');
  assert.deepEqual((await thread(env, letter.id)).anchorNotice.changed, [{ path: 'elements/e3', version: 2, actor: 'agent', session: 's2', op: 'edited' }]);
});

test('10. 外部程序改了、元素被删了：照样提示（op 是 deleted）', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1');
  await person(env, 's2', [{ op: 'delete', path: 'elements/e3' }]);
  const { anchorNotice } = await thread(env, letter.id);
  assert.deepEqual(anchorNotice.changed, [{ path: 'elements/e3', version: 2, actor: 'person', op: 'deleted' }]);
  // 没了的说没了，不说成「改过」。
  assert.equal(anchorNotice.message, `条目 ${letter.id}#1 的批注锚着的内容已经没了（自这一条交出时的版本 1 以来别人改过 1 处，最近一次的版本和是谁见 changed）。改之前先读最新的内容；要看改了什么，用 coda-artifacts_artifact_compare 比较版本 1 和现在。`);
});

test('10. 一起选中的几样删掉一样：还有在的，照旧说被别人改过；全删了才说已经没了', async (t) => {
  const env = await baselineEnv(t);
  const made = await env.comments.create(env.id, { anchor: '#wb-e3', label: '两样', location: { ids: ['e3', 'e4'] }, text: '一起改' });
  await env.comments.send(env.id, made.id, { session: 's1', to: 's1' });
  await person(env, 's2', [{ op: 'delete', path: 'elements/e3' }]);
  assert.match((await thread(env, made.id)).anchorNotice.message, /锚着的内容，自这一条交出时的版本 1 以来被别人改过（1 处/);
  await person(env, 's2', [{ op: 'delete', path: 'elements/e4' }]);
  assert.match((await thread(env, made.id)).anchorNotice.message, /锚着的内容已经没了（/);
});

test('10. 锚点元素没被改过（别的元素被改、或只是改成原值）：结果不变，没有 anchorNotice', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1');
  await person(env, 's2', [update('elements/e4', { text: '别的元素' })]);
  await person(env, 's2', [update('elements/e3', { text: (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e3').data.text })]); // 原值：不产生版本
  const seen = await thread(env, letter.id);
  assert.deepEqual(Object.keys(seen), ['file', 'thread']);
  const read = await env.call('read', { file: FILE });
  const written = await env.call('write', { file: FILE, item: letter.id, writes: [update('elements/e5', { text: 'x' }, hashIn(read, 'e5'))] });
  assert.equal('anchorNotice' in written, false);
});

test('10. 锚点元素只有自己（这个会话的助手）改过：不提示；别人改过之后自己又改了，照样提示别人最近一次的改动；自己改过之后别人又改了，提示别人的', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1');
  const read = await env.call('read', { file: FILE });
  const own = await env.call('write', { file: FILE, item: letter.id, writes: [update('elements/e3', { text: '自己改' }, hashIn(read, 'e3'))] });
  assert.equal('anchorNotice' in own, false);
  assert.equal('anchorNotice' in await thread(env, letter.id), false, '只有自己改过');
  await person(env, 's2', [update('elements/e3', { text: '人改' })]); // 版本 3
  assert.deepEqual((await thread(env, letter.id)).anchorNotice.changed, [{ path: 'elements/e3', version: 3, actor: 'person', op: 'edited' }], '自己改过之后别人又改了');
  // 助手读到新哈希后自己又改 e3（带条目）：别人改过这件事还在，提示别人最近一次的改动（版本 3、人），不被自己的后续写入抹掉。
  const fresh = await env.call('read', { file: FILE, ids: ['e3'] });
  const again = await env.call('write', { file: FILE, item: letter.id, writes: [update('elements/e3', { text: '自己又改' }, fresh.full[0].hash)] });
  assert.deepEqual(again.anchorNotice.changed, [{ path: 'elements/e3', version: 3, actor: 'person', op: 'edited' }]);
  assert.deepEqual((await thread(env, letter.id)).anchorNotice.changed, [{ path: 'elements/e3', version: 3, actor: 'person', op: 'edited' }]);
  // 别人又改了一次：最近一次别人的改动是这一次。
  await person(env, 's2', [update('elements/e3', { text: '人又改' })]); // 版本 5
  assert.equal((await thread(env, letter.id)).anchorNotice.changed[0].version, 5);
  // 别的会话的助手读同一个线程：s1 的改动对它是别人的，最近一次别人的改动是人的版本 5。
  assert.deepEqual((await thread(env, letter.id, 's2')).anchorNotice.changed.map(({ actor, version }) => [actor, version]), [['person', 5]]);
});

test('10. 锚点是整块白板或一处位置（没有元素编号）：不提示，不管别人改了什么', async (t) => {
  const env = await baselineEnv(t);
  const whole = await env.comments.create(env.id, { anchor: '', label: 'Whole board', text: '整体再松一点' });
  const spot = await env.comments.create(env.id, { anchor: '#wb-board', label: 'Board position', location: { x: 40, y: 170 }, text: '这里空着' });
  const area = await env.comments.create(env.id, { anchor: '#wb-area', label: 'Area', location: { x: 0, y: 0, w: 2000, h: 2000 }, text: '这一片' });
  for (const one of [whole, spot, area]) await env.comments.send(env.id, one.id, { session: 's1' });
  await person(env, 's2', [update('elements/e3', { text: '人改' }), update('board/meta', { title: '新标题' })]);
  for (const one of [whole, spot, area]) assert.deepEqual(Object.keys(await thread(env, one.id)), ['file', 'thread', 'others'], one.label);
  const read = await env.call('read', { file: FILE });
  const written = await env.call('write', { file: FILE, item: `${whole.id}#1`, writes: [update('elements/e5', { text: 'x' }, hashIn(read, 'e5'))] });
  assert.equal('anchorNotice' in written, false);
});

test('10. 改动发生在基准版本之前（人先改了，然后才交出）：不提示；线程没交出过、没有轮次：不提示', async (t) => {
  const env = await baselineEnv(t);
  await person(env, 's2', [update('elements/e3', { text: '交出之前的改动' })]);
  const letter = await handOut(env, 'e3', 's1');
  assert.equal('anchorNotice' in await thread(env, letter.id), false);
  const draft = await env.comments.create(env.id, { anchor: '#wb-e4', label: 'Shape "e4"', location: { ids: ['e4'] }, text: '草稿' });
  await person(env, 's2', [update('elements/e4', { text: '人改' })]);
  assert.equal('anchorNotice' in await thread(env, draft.id), false);
  assert.equal('anchorNotice' in await thread(env, 't-000000000000').catch(() => ({})), false);
});

test('10. 交出去以后批注被人拖到别处、那里又删了：说的还是那一轮锚着的几个字，它们还在就不说没了', async (t) => {
  const env = await baselineEnv(t);
  const { text } = (await env.buffer.snapshot(env.id)).documents.find(({ path }) => path === 'elements/e3').data;
  const made = await env.comments.create(env.id, { anchor: '#wb-e3', label: text, location: { ids: ['e3'], part: 'text', text: saying(makeAnchor(text, 0, text.length), text) }, text: '换个说法' });
  await env.comments.send(env.id, made.id, { session: 's1', to: 's1' });
  await person(env, 's2', [update('elements/e3', { text: `${text.slice(0, 1)}再${text.slice(1)}` })]); // 版本 2：改了里面一个字，几个字还在
  await env.comments.move(env.id, made.id, '#wb-e4', { ids: ['e4'] }, '#wb-e3');
  await person(env, 's2', [{ op: 'delete', path: 'elements/e4' }]); // 版本 3
  const { anchorNotice } = await thread(env, `${made.id}#1`);
  assert.deepEqual(anchorNotice.changed.map(({ path, op }) => [path, op]), [['elements/e3', 'edited']]);
  assert.match(anchorNotice.message, /被别人改过/);
  await person(env, 's2', [{ op: 'delete', path: 'elements/e3' }]); // 版本 4：这下那一轮锚着的真没了
  assert.match((await thread(env, `${made.id}#1`)).anchorNotice.message, /锚着的内容已经没了（/);
});

test('10. 删掉以后在外面恢复了，这一笔没记进版本记录：还在不在看眼前的内容，不说没了；照内容跟的说不准，也不说没了', async (t) => {
  const env = await baselineEnv(t);
  const path = join(env.workspace, FILE), whole = await readFile(path, 'utf8');
  const { text } = (await env.buffer.snapshot(env.id)).documents.find((one) => one.path === 'elements/e3').data;
  const letter = await handOut(env, 'e3', 's1');
  const words = await env.comments.create(env.id, { anchor: '#wb-e3', label: text, location: { ids: ['e3'], part: 'text', text: saying(makeAnchor(text, 0, text.length), text) }, text: '换个说法' });
  await env.comments.send(env.id, words.id, { session: 's1', to: 's1' });
  const other = await env.call('read', { file: FILE }, 's2');
  await env.call('write', { file: FILE, writes: [{ op: 'delete', path: 'elements/e3', ifMatch: hashIn(other, 'e3') }] }, 's2'); // 版本 2
  await env.buffer.flush(env.id);
  for (const one of [letter, words]) assert.match((await thread(env, one.id)).anchorNotice.message, /已经没了/);
  const log = join(env.state, 'files', env.id, 'ops.jsonl');
  await chmod(log, 0o444);
  t.after(() => chmod(log, 0o644));
  await writeFile(path, whole);
  assert.equal((await env.buffer.snapshot(env.id, { checkDisk: true })).unrecorded, true);
  for (const one of [letter, words]) {
    const { anchorNotice } = await thread(env, one.id);
    assert.doesNotMatch(anchorNotice.message, /没了/);
    assert.match(anchorNotice.message, /被别人改过/);
  }
});

test('10. 追问是新的一轮，有自己的基准版本：提示按这一轮的基准算', async (t) => {
  const env = await baselineEnv(t);
  const first = await handOut(env, 'e3', 's1');
  await person(env, 's2', [update('elements/e3', { text: '第一轮之后的改动' })]); // 版本 2
  assert.equal((await thread(env, first.id)).anchorNotice.base, 1);
  await env.comments.reply(env.id, first.id, '再改一下', { to: ['Agent'] });
  await env.comments.send(env.id, first.id, { session: 's1' }); // 第二轮，基准版本 2
  assert.equal('anchorNotice' in await thread(env, `${first.id}#2`), false, '第二轮的基准在改动之后');
  assert.equal((await thread(env, `${first.id}#1`)).anchorNotice.base, 1, '第一轮的条目编号指第一轮');
  await person(env, 's2', [update('elements/e3', { text: '第二轮之后' })]); // 版本 3
  assert.deepEqual((await thread(env, first.id)).anchorNotice.changed, [{ path: 'elements/e3', version: 3, actor: 'person', op: 'edited' }], '只给线程编号：当前一轮');
});

test('10. 锚点算不出来（批注记录读不了等）：读线程、写入的结果照旧，不因为提示报错', async (t) => {
  const env = await baselineEnv(t);
  const letter = await handOut(env, 'e3', 's1');
  const read = await env.call('read', { file: FILE });
  await person(env, 's2', [update('elements/e3', { text: '人改' })]);
  await env.call('read', { file: FILE }); // 人改过：读过才能接着写
  t.mock.method(console, 'warn', () => {});
  const original = env.comments.anchorOf;
  env.comments.anchorOf = async () => {
    throw new Error('坏了');
  };
  const written = await env.call('write', { file: FILE, item: letter.id, writes: [update('elements/e5', { text: 'x' }, hashIn(read, 'e5'))] });
  assert.equal(written.written, true);
  assert.equal('anchorNotice' in written, false);
  assert.deepEqual(Object.keys(await thread(env, letter.id)), ['file', 'thread']);
  env.comments.anchorOf = original;
  assert.equal((await thread(env, letter.id)).anchorNotice.total, 1, '恢复之后照常提示');
});
