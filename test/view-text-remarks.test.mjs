// 文档的批注和版本，宿主这一侧：锚和编辑器的字符串之间的换算、只在没被别人挪过时才挪、文字能力多出来的几问（都留、存完没有、是不是最新）、
// 两份文字并成一列给人看。接真实的缓冲层和批注，视图的 fetch 接到 files 服务的处理函数上。
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { fits, makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { compareLines } from '../plugin/lib/text/compare.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { textComments, textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { WORDS } from '../vendor/open-artifacts/packages/markdown-editor/src/choices.ts';
import { createTracker, draftSlot } from '../vendor/open-artifacts/packages/markdown-editor/src/tracker.ts';
import { post } from '../vendor/open-artifacts/packages/markdown-editor/src/posting.ts';
import { setup, waitFor } from './support/mock-coda.mjs';
import { SERVICE } from './support/view-db.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { fakeEditor } from './support/sync-world.mjs';

const DOC = '# 安排\n\n我们周五发布。\n\n别的不动。\n';

/** `net.wait`：批注清单等到它落定才回答。`net.how(第几次写)`：这次写怎么坏，'request' 没送到、'answer' 收下了没回答、'late' 收下了回答扣着（`net.late()` 放行）；`net.deaf`：事件先不送到；`net.stuck(地址)` 为真的一直没有回答，中止才结束。 */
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
    if (net.stuck?.(String(input))) return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
    if (String(input).endsWith('/comments')) await net.wait;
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
  const first = { type: 'snapshot', ...(await buffer.snapshot(id)) };
  for (const one of [raw, text]) one.take(first);
  t.after(async () => {
    raw.close();
    disconnect();
    globalThis.fetch = real;
    await buffer.close();
  });
  const others = (next) => buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: next } }], { actor: 'agent', session: 's1' });
  const now = async () => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;
  return { file: join(env.workspace, 'notes.md'), buffer, comments, id, net, now, take: text.take, close: raw.close, view: textComments(raw.capability), text: text.capability, others };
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

test('从前在 Windows 换行的文件里记下的长引文：账上换成照编辑器里的字记的', async (t) => {
  const lines = Array.from({ length: 45 }, (_, i) => `第 ${i} 行，这里写着一些说明，凑够一整行的长度。0123456789`);
  const raw = `开头\r\n${lines.join('\r\n')}\r\n结尾\r\n`;
  const { view, comments, id, text, others } = await start(t, raw);
  const [from, to] = [raw.indexOf('第 0 行'), raw.lastIndexOf('\r\n结尾')];
  const legacy = saying(makeAnchor(raw, from, to), raw.slice(from, to));
  assert.ok(legacy.tail, '够长，只记了两头');
  const { id: thread } = await comments.create(id, { anchor: '', label: 'x', location: { text: legacy }, text: 'y' });
  const now = text.current();
  const [one] = await view.list();
  assert.deepEqual(tools.locate(now, one.anchor), { from: now.indexOf('第 0 行'), to: now.indexOf('\n结尾'), sure: true });
  assert.equal(tools.said(one.anchor, lines.join('\n')), null);
  assert.ok(fits(now, (await comments.thread(id, thread)).location.text));
  // 正文在别处改过以后也一样。
  await others(`${raw}又一行\r\n`);
  assert.deepEqual(tools.locate(text.current(), (await view.list())[0].anchor), { from: now.indexOf('第 0 行'), to: now.indexOf('\n结尾'), sure: true });
});

test('交上来的那一刻正文刚在别处变过：从它照的那一版照记录走过来；照的是页面上还没存的字，也认得出', async (t) => {
  const { comments, id, others } = await start(t);
  const place = async (text, quote) => (await comments.create(id, { anchor: '', label: 'x', location: { text: JSON.parse(tools.anchor(text, range(text, quote))) }, text: 'y' })).location.text;
  const says = (text, anchor) => { const at = tools.locate(text, JSON.stringify(anchor)); return at && text.slice(at.from, at.to); };
  const first = `附注。\n${DOC}`;
  const next = first.replace('周五', '下周二');
  await others(first);
  await others(next);
  const moved = await place(DOC, '周五');
  assert.deepEqual([says(next, moved), moved.said, fits(next, moved)], ['下周二', '周五', true]);
  const typed = await place(DOC.replace('周五发布', '周五发布（待定）'), '我们周五');
  assert.deepEqual([says(next, typed), fits(next, typed)], ['我们下周二', true]);
  await others(next.replace('下周二', ''));
  assert.equal((await place(DOC, '周五')).lost, true, '刚删掉的，建成就是没了');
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

test('caughtUp 变了就说一声，状态没变也说：自己写的那一版事件晚到，采纳按住、放开', async (t) => {
  const { text, net, take, buffer, id } = await start(t);
  const editor = fakeEditor(text.current());
  const heard = [];
  const binding = text.attach(editor, ({ status }) => heard.push(`${status} ${binding.caughtUp()}`));
  net.deaf = true;
  editor.replace(...Object.values(range(editor.text(), '周五')), '周四');
  binding.edited();
  assert.equal(await binding.settled(), true);
  assert.equal(heard.at(-1), 'saved false', '存下了，事件还没到');
  take({ type: 'snapshot', ...(await buffer.snapshot(id)) });
  assert.equal(heard.at(-1), 'saved true');
  const held = binding.hold();
  assert.equal(binding.caughtUp(), false);
  heard.length = 0;
  held.release();
  assert.deepEqual(heard, ['saved true']);
  binding.detach();
});

/** 刚打了「（待定）」、马上选中它写批注。`send()` 交出去；`made` 是真去建的那几次，各记下那一刻模块里有没有引着的字。 */
async function writing(t, timing) {
  const env = await start(t, DOC, { idleMs: 60_000, retryMs: 20, ...timing });
  const editor = fakeEditor(env.text.current());
  const binding = env.text.attach(editor, () => {});
  t.after(() => binding.detach());
  const listeners = new Set();
  let draft = null;
  let place = 'open';
  const tracker = createTracker(tools);
  const made = [];
  editor.replace(...Object.values(range(editor.text(), '周五')), '周五（待定）');
  binding.edited();
  draft = tools.anchor(editor.text(), range(editor.text(), '（待定）'));
  tracker.hold([{ id: draftSlot(draft), anchor: draft }], editor.text());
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
      anchorOf: (slot) => tracker.anchorOf(slot, editor.text()),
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

test('一次写、一次重读一直没有回答：到点自己再来，不停在那里', async (t) => {
  const { text, net, now, others } = await start(t, DOC, { writeMs: 100, readMs: 100 });
  const editor = fakeEditor(text.current());
  const binding = text.attach(editor);
  t.after(() => binding.detach());
  const once = (end) => {
    let seen = 0;
    net.stuck = (input) => input.endsWith(end) && (seen += 1) === 1;
    return () => seen;
  };
  const writes = once('/write');
  editor.replace(0, 0, '甲');
  binding.edited();
  binding.flush();
  await waitFor(async () => (await now()).startsWith('甲'), '写又交了一次');
  assert.ok(writes() >= 2);
  assert.equal(await binding.settled(), true);
  // 别人改了、事件没到：写被拒，重读到的才合得上。
  net.deaf = true;
  await others(`${await now()}乙\n`);
  const reads = once('/snapshot');
  editor.replace(0, 0, '丙');
  binding.edited();
  binding.flush();
  await waitFor(async () => /^丙甲[^]*乙\n$/.test(await now()), '重读又来了一次');
  assert.ok(reads() >= 2);
});

test('等的时候人取消了、搁下了：不再建，后来连上了也不会冒出来', async (t) => {
  for (const [to, message] of [['gone', WORDS.dropped], ['put away', WORDS.untaken]]) {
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

test('文件不在了：接着的编辑器听到 gone，放回来再听到一次；字照样交给模块', async (t) => {
  const { file, text, now } = await start(t);
  const editor = fakeEditor(text.current());
  const seen = [];
  const binding = text.attach(editor, ({ status, gone }) => seen.push([status, gone]));
  await rm(file);
  await waitFor(() => seen.at(-1)?.[1] === true, '听到文件不在了');
  editor.replace(0, 0, '新');
  binding.edited();
  assert.equal(await binding.settled(), true, '模块收下了，只是写不进文件');
  assert.equal(await now(), `新${DOC}`);
  assert.deepEqual(seen.at(-1), ['saved', true]);
  await writeFile(file, DOC);
  await waitFor(() => seen.at(-1)[1] === false, '听到文件回来了');
});

/* ---------- 一样的话不止一份，这里又有没存的字：位置只在它照的就是这份正文时才照模块的 ---------- */

const ROW = '本次变更涉及生产环境，值班同学需要提前确认版本、备份、告警和回滚流程。请核对审批结果，并将复核情况同步给发布负责人和值班同事，确认无误后按既定窗口执行。\n\n';
const QUOTE = '核对审批结果';
/** 一篇文档、一句批注，页面接着真的编辑器、同步核心和批注清单（怎么接照 document.tsx、remarks.ts）。`seen`：指着的位置每变一次记一次。 */
async function page(t, doc = `${ROW}结尾。\n`) {
  const env = await start(t, doc, { idleMs: 60_000 });
  const tracker = createTracker(tools);
  let threads = [];
  let binding = null;
  const seen = [];
  const at = () => tracker.at(threads[0]?.id)?.from ?? null;
  const look = () => seen.at(-1) !== at() && seen.push(at());
  const version = () => (binding?.caughtUp() ? binding.version() ?? null : null);
  const hold = () => {
    tracker.hold(threads, editor.text(), version() !== null && version() === env.view.placedAt?.());
    look();
  };
  const editor = headlessEditor(env.text.current(), {
    now: () => 0,
    tools,
    onChange({ hunks, mine, edited, spans, before, after }) {
      tracker.moved(hunks, mine, () => after, () => before);
      look();
      if (edited) binding.edited(spans, () => before);
    },
  });
  await env.view.create({ anchor: tools.anchor(doc, range(doc, QUOTE)), label: 'x', text: 'y' });
  threads = await env.view.list();
  binding = env.text.attach(editor.port, () => version() !== null && hold());
  t.after(() => binding.detach());
  let lists = 0;
  env.view.onChange((next) => {
    [threads, lists] = [next, lists + 1];
    hold();
  });
  hold();
  return { ...env, editor, at, hold, seen, binding, lists: () => lists, told: async () => (await env.comments.list(env.id)).threads[0].location.text.start };
}

for (const missed of [false, true]) {
  test(`前面贴一份一样的、还没存，别处又改了${missed ? '两版，并成一份快照到' : '一版'}：指着原来那一份，撤销、重取清单都还在`, async (t) => {
    const w = await page(t);
    const [home, text] = [w.at(), w.editor.text()];
    w.editor.type(0, 0, ROW, 'input.paste');
    assert.equal(w.at(), home + ROW.length);
    w.net.deaf = missed;
    if (missed) await w.others(`${text}别处第一版。\n`);
    await w.others(`${text}别处第二版。\n`);
    if (missed) w.take({ type: 'snapshot', ...(await w.buffer.snapshot(w.id)) });
    await waitFor(() => w.editor.text().includes('第二版'), '合进来了');
    assert.equal(w.at(), home + ROW.length);
    w.hold();
    assert.equal(w.at(), home + ROW.length, '没存时重取清单');
    w.editor.undo();
    assert.equal(w.at(), home);
    w.hold();
    assert.equal(w.at(), home);
    assert.equal(w.editor.text(), await w.now());
  });
}

test('前面贴了一份、还没存时，模块说别处又多出一份：先自己跟，存完照模块的', async (t) => {
  const w = await page(t);
  const [home, text] = [w.at(), w.editor.text()];
  w.editor.type(0, 0, ROW, 'input.paste');
  await w.others(`${text}${ROW}`);
  await waitFor(() => w.lists() > 0 && w.editor.text().endsWith(ROW), '字和清单都到了');
  assert.equal(await w.told(), home, '模块那份字里还在原处');
  assert.deepEqual([w.binding.caughtUp(), w.seen], [false, [home, home + ROW.length]]);
  w.editor.type(0, 0, '附注。\n');
  assert.equal(await w.binding.settled(), true);
  await waitFor(() => w.view.placedAt() === w.binding.version(), '存下的这一版，模块说了');
  assert.equal(w.at(), await w.told());
});

test('前面贴一份一样的、存完，清单还没到：那一份正好落在旧的位置上，不闪过去；别处这时又改了也一样', async (t) => {
  const w = await page(t);
  const home = w.at();
  let release;
  w.net.wait = new Promise((done) => { release = done; });
  w.editor.type(0, 0, ROW, 'input.paste');
  assert.equal(await w.binding.settled(), true);
  await w.others(`${await w.now()}别处写的。\n`);
  await waitFor(() => w.editor.text().includes('别处写的') && w.binding.caughtUp(), '合进来了');
  assert.deepEqual([w.lists(), w.at()], [0, home + ROW.length]);
  release();
  await waitFor(() => w.lists() > 0, '清单重取了');
  assert.deepEqual([w.seen, w.at(), await w.told()], [[home, home + ROW.length], home + ROW.length, home + ROW.length]);
});

test('正文里多出一份一样的，锚一个字没变：清单照样再交一次，说位置照的是哪一版', async (t) => {
  const w = await page(t);
  const [before] = await w.view.list();
  const text = w.editor.text();
  await w.buffer.write(w.id, [{ op: 'set', path: TEXT_PATH, data: { text: `${text}\n${text}` }, s: [[text.length, text.length, text.length + 1]] }], { actor: 'person', session: 's1' });
  await waitFor(() => w.lists() > 0, '又交了一次');
  assert.deepEqual([(await w.view.list())[0].anchor, w.view.placedAt()], [before.anchor, await w.buffer.version(w.id)]);
});
