// 文档的批注和版本，宿主这一侧：锚和编辑器的字符串之间的换算、只在没被别人挪过时才挪、文字能力多出来的几问（都留、存完没有、是不是最新）、
// 两份文字并成一列给人看。接真实的缓冲层和批注，视图的 fetch 接到 files 服务的处理函数上。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { compareLines } from '../plugin/lib/text/compare.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { textComments, textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { WORDS } from '../vendor/open-artifacts/packages/markdown-editor/src/choices.ts';
import { DRAFT, createKeeper } from '../vendor/open-artifacts/packages/markdown-editor/src/keeper.ts';
import { post } from '../vendor/open-artifacts/packages/markdown-editor/src/posting.ts';
import { folded } from '../vendor/open-artifacts/packages/markdown-editor/src/folded.ts';
import { setup, waitFor } from './support/mock-coda.mjs';
import { SERVICE } from './support/view-db.mjs';
import { fakeEditor } from './support/sync-world.mjs';

const DOC = '# 安排\n\n我们周五发布。\n\n别的不动。\n';

/** `net.how(第几次写)`：这次写怎么坏，'request' 没送到、'answer' 收下了没回答、'late' 收下了回答扣着（`net.late()` 放行）；`net.deaf`：事件先不送到。 */
async function start(t, content = DOC, timing = {}) {
  const env = await setup();
  await writeFile(join(env.workspace, 'notes.md'), content);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  const handler = filesHandler(buffer, comments, env.state);
  const real = globalThis.fetch;
  const net = { sent: 0 };
  globalThis.fetch = async (input, init = {}) => {
    init.signal?.throwIfAborted();
    const how = String(input).endsWith('/write') ? net.how?.(++net.sent) : null;
    if (how === 'request') throw new TypeError('没送到');
    const response = await handler(new Request(`http://service/${String(input).slice(`${SERVICE}files/`.length)}`, init), { caller: { local: true } });
    if (how === 'answer') throw new TypeError('没有回答');
    if (how === 'late') await new Promise((done) => { net.late = done; });
    return response;
  };
  const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
  const raw = connectComments({ id, session: 's1', target: () => 's1' });
  const text = connectText({ id, session: 's1', path: TEXT_PATH, report: () => {}, tools, timing });
  const disconnect = await buffer.connect(id, {}, { send: (event) => { raw.take(event); if (!net.deaf) text.take(event); }, end: () => {} });
  text.take({ type: 'snapshot', ...(await buffer.snapshot(id)) });
  t.after(async () => {
    raw.close();
    disconnect();
    globalThis.fetch = real;
    await buffer.close();
  });
  const others = (next) => buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: next } }], { actor: 'agent', session: 's1' });
  const now = async () => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;
  return { buffer, comments, id, net, now, take: text.take, close: raw.close, view: textComments(raw.capability), text: text.capability, others };
}
const range = (text, quote) => ({ from: text.indexOf(quote), to: text.indexOf(quote) + quote.length });

test('锚：编辑器拿到一个字符串，模块里存在 location.text；整份的是空串和 location.whole', async (t) => {
  const { view, comments, id } = await start(t);
  const anchor = tools.anchor(DOC, range(DOC, '周五'));
  const one = await view.create({ anchor, label: '「周五」', text: '改一天？' });
  assert.equal(one.anchor, anchor);
  assert.equal(tools.quote(one.anchor), '周五');
  const whole = await view.create({ anchor: '', label: '整份文档', text: '太长' });
  assert.equal(whole.anchor, '');
  const { threads } = await comments.list(id);
  assert.deepEqual(threads.map((thread) => [thread.anchor, thread.location.text?.quote ?? null, thread.location.whole ?? false]).sort(), [['', null, true], ['', '周五', false]]);
  assert.deepEqual((await view.list()).map((thread) => thread.anchor).sort(), ['', anchor].sort());
  assert.equal((await view.reply(one.id, '再想想')).anchor, anchor);
});

test('挪锚：还是原来那个才挪；别人先挪过了不盖掉', async (t) => {
  const { view, comments, id } = await start(t);
  const [first, second, third] = ['我们周五发布', '周五发布', '发布'].map((quote) => tools.anchor(DOC, range(DOC, quote)));
  const { id: thread, location } = await view.create({ anchor: first, label: 'x', text: 'y' });
  assert.equal((await view.move(thread, second, location, { from: first })).anchor, second);
  await assert.rejects(view.move(thread, third, location, { from: first }), { code: 'conflict' });
  assert.equal((await comments.thread(id, thread)).location.text.quote, '周五发布');
});

test('文字能力：settled 等到存下，caughtUp 知道编辑器里是不是最新，都留只收标记不动文件', async (t) => {
  const { text, buffer, id, others } = await start(t);
  const now = async () => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;
  const editor = fakeEditor(text.current());
  let conflicts = [];
  const binding = text.attach(editor, (state) => { conflicts = state.conflicts; });
  assert.equal(binding.caughtUp(), true);
  editor.replace(...Object.values(range(editor.text(), '周五')), '周四');
  binding.edited();
  assert.equal(binding.caughtUp(), false, '打了字还没存');
  assert.equal(await binding.settled(), true);
  assert.equal(await now(), DOC.replace('周五', '周四'));
  assert.equal(binding.caughtUp(), true);
  // 两边同时改同一句：两份都在，都留之后标记收掉、文字不变。
  editor.replace(...Object.values(range(editor.text(), '周四发布')), '周日发布');
  binding.edited();
  await others(DOC.replace('周五', '下周二'));
  await waitFor(() => conflicts.length === 1, '标出冲突');
  await binding.settled();
  const both = await now();
  assert.ok(both.includes('周日发布') && both.includes('下周二发布'), both);
  assert.equal(binding.resolve(conflicts[0].id, 'both'), true);
  assert.deepEqual([conflicts, binding.conflicts()], [[], []]);
  assert.equal(binding.resolve('没有这一处', 'both'), false);
  assert.equal(await binding.settled(), true);
  assert.equal(await now(), both);
  assert.equal(editor.text(), both);
  binding.detach();
});

/** 刚打了「（待定）」、马上选中它写批注。`send()` 交出去；`made` 是真去建的那几次，各记下那一刻模块里有没有引着的字。 */
async function writing(t, timing) {
  const env = await start(t, DOC, { idleMs: 60_000, retryMs: 20, ...timing });
  const editor = fakeEditor(env.text.current());
  let keeper = null;
  const binding = env.text.attach(editor, ({ status }) => { if (status === 'saved') keeper?.saved(); });
  t.after(() => binding.detach());
  const listeners = new Set();
  let draft = null;
  let place = 'open';
  keeper = createKeeper({ tools, text: () => editor.text(), threads: () => [], move: async () => {}, onSettled() {} });
  t.after(() => keeper.stop());
  const made = [];
  editor.replace(...Object.values(range(editor.text(), '周五')), '周五（待定）');
  keeper.moved([{ oldStart: 0, oldEnd: DOC.length, newStart: 0, newEnd: editor.text().length }], true, () => DOC);
  binding.edited();
  draft = tools.anchor(editor.text(), range(editor.text(), '（待定）'));
  keeper.hold({ draft, parked: null });
  return {
    ...env, editor, binding, made,
    leave(to) {
      place = to;
      for (const listener of listeners) listener();
    },
    listening: () => listeners.size,
    send: () => post({ anchor: draft, label: '「（待定）」', text: '定了吗？' }, {
      settled: () => binding.settled(),
      draft: () => place,
      subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
      keeper,
      async create(input) {
        made.push((await env.now()).includes(tools.quote(input.anchor)));
        return env.view.create(input);
      },
    }),
    stored: async () => (await env.comments.list(env.id)).threads.map((thread) => thread.location.text?.quote),
  };
}
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

test('批注等模块收下它引着的正文才建：事件先到、回答先到、回答丢了、断线重连之后都一样', async (t) => {
  const ways = {
    事件先到: { how: () => 'late' },
    回答先到: { deaf: true },
    回答丢了: { deaf: true, how: (n) => (n === 1 ? 'answer' : null) },
    断线重连: { deaf: true, how: () => 'request' },
  };
  for (const [name, way] of Object.entries(ways)) {
    const env = await writing(t, { retryMs: name === '断线重连' ? 5000 : 20 });
    Object.assign(env.net, way);
    const sending = env.send();
    if (name === '断线重连') {
      env.take({ type: 'connection', connected: false });
      await waitFor(() => env.net.sent === 1, '试过一次');
      await pause(50);
      assert.deepEqual([env.made, await env.stored()], [[], []], '正文没送到，批注先建了');
      Object.assign(env.net, { how: null, deaf: false });
      env.take({ type: 'snapshot', ...(await env.buffer.snapshot(env.id)) });
      env.take({ type: 'connection', connected: true });
    }
    const thread = await sending;
    assert.equal(tools.quote(thread.anchor), '（待定）', name);
    assert.deepEqual([name, env.made, await env.stored(), env.listening()], [name, [true], ['（待定）'], 0]);
    env.net.late?.();
  }
});

test('正文一直交不上：批注不建、说明原因；连上了再点一次就建好，只有一条', async (t) => {
  const env = await writing(t, { settleMs: 80 });
  env.net.how = () => 'request';
  await assert.rejects(env.send(), { message: WORDS.untaken });
  await pause(50);
  assert.deepEqual([env.made, await env.stored(), env.listening()], [[], [], 0]);
  env.net.how = null;
  await env.send();
  assert.deepEqual([env.made, await env.stored()], [[true], ['（待定）']]);
});

test('等的时候人取消了、搁下了：不再建，后来连上了也不会冒出来', async (t) => {
  for (const [to, message] of [['gone', WORDS.dropped], ['parked', WORDS.untaken]]) {
    const env = await writing(t);
    env.net.how = () => 'request';
    const sending = env.send();
    await waitFor(() => env.net.sent > 0, '试过一次');
    env.leave(to);
    await assert.rejects(sending, { message });
    env.net.how = null;
    await env.binding.settled();
    await pause(30);
    assert.deepEqual([env.made, await env.stored()], [[], []]);
  }
});

test('等的时候换了文件：收尾的那次交上了，批注照样建好', async (t) => {
  const env = await writing(t);
  env.net.how = (n) => (n < 3 ? 'request' : null);
  const sending = env.send();
  await waitFor(() => env.net.sent > 0, '试过一次');
  env.binding.detach();
  env.close();
  await sending;
  assert.deepEqual([env.made, await env.stored()], [[true], ['（待定）']]);
  assert.equal(await env.binding.settled(), true, '都交完了，问一句马上有回答');
});

test('和现在比：改了的行标出改了哪几个字；整行都换了、换行符不同的不乱标', () => {
  assert.deepEqual(compareLines('甲\n我们周五发内测\n乙\n', '甲\n我们周六发内测\n乙\n丙\n'), [
    { kind: 'same', text: '甲' },
    { kind: 'old', text: '我们周五发内测', marks: [[3, 4]] },
    { kind: 'new', text: '我们周六发内测', marks: [[3, 4]] },
    { kind: 'same', text: '乙' },
    { kind: 'new', text: '丙' },
  ]);
  assert.deepEqual(compareLines('一二三四\n', 'abcdefg\n'), [{ kind: 'old', text: '一二三四' }, { kind: 'new', text: 'abcdefg' }]);
  assert.ok(compareLines('a\r\nb\r\n', 'a\nb\n').every((row) => row.kind === 'same'));
  assert.deepEqual(compareLines('', ''), []);
});

test('对比里一长段没变的收起来，两头各留几行；只差几行的不收', () => {
  const same = (n) => Array.from({ length: n }, (_, k) => ({ kind: 'same', text: String(k) }));
  const changed = { kind: 'new', text: '新' };
  const shape = (rows) => folded(rows, 3).map((part) => ('rows' in part ? part.rows.length : -part.folded.length));
  assert.deepEqual(shape([...same(20), changed, ...same(20), changed, ...same(20)]), [-17, 3, 1, 3, -14, 3, 1, 3, -17]);
  assert.deepEqual(shape([...same(6), changed, ...same(9), changed]), [6, 1, 9, 1]);
  const rows = [...same(50), changed, ...same(50)];
  assert.deepEqual(folded(rows, 3).flatMap((part) => part.rows ?? part.folded), rows, '一行不少');
});
