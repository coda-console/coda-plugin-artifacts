// 批注界面要的数据：写了一半的话记在哪（editor-kit 的 comments.ts）、各处显示什么（talk.ts）、送到了没有（capabilities/comments.mjs）。
// 草稿那部分用随机操作测：开、收、换、打字、发、删、别处同时回复和删、刷新页面，和一本最笨的账对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments, deliveryNote } from '../plugin/view/host/capabilities/comments.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { start } from './support/view-db.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async (name) => globalThis.__capabilities?.[name] ?? null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { showMarksForComments } = await load('editor-kit/src/collab/side-panels');
const { commentCount, listRows, recipientRows, sendingTo, threadLine, unsentThreads } = await load('editor-kit/src/collab/talk');

const WHOLE = { place: '', turn: 0 };
const ME = { kind: 'person', name: '我' };
const AGENT = { kind: 'agent', name: '助手' };
const settled = () => new Promise((done) => setImmediate(done));

/** 宿主那边的批注：`held` 开着时，发出去的东西要等 `answer()` 才回答。 */
function fakeHost() {
  const listeners = new Set();
  const waiting = [];
  let made = 0;
  const host = {
    threads: [],
    held: false,
    /** 这一页删成了的整条。 */
    removed: new Set(),
    waiting,
    heard: () => {
      for (const listener of listeners) listener(structuredClone(host.threads));
    },
    message: (author, text) => ({ id: `m${(made += 1)}`, at: String(1000 + made).padStart(8, '0'), author, text }),
    thread(anchor, author, text) {
      const thread = { id: `t${(made += 1)}`, anchor, label: anchor, status: 'open', location: {}, messages: [host.message(author, text)] };
      host.threads.push(thread);
      return thread;
    },
    /** 回答等着的第 `at` 件：`ok` 照做，不然报错。 */
    async answer(at, ok) {
      const [one] = waiting.splice(at, 1);
      one.finish(ok);
      await one.done;
      await settled();
    },
  };
  /** 一次写：`work` 在回答时做，回答它给的线程。 */
  const write = (info, work) => {
    let finish;
    const promise = new Promise((resolve, reject) => {
      finish = (ok) => {
        if (!ok) return reject(new Error('没存上'));
        try {
          resolve(structuredClone(work()));
          host.heard();
        } catch (error) {
          reject(error);
        }
      };
    });
    const done = promise.then(() => {}, () => {});
    if (host.held) waiting.push({ ...info, finish, done });
    else finish(true);
    return promise;
  };
  const found = (id) => {
    const thread = host.threads.find((one) => one.id === id);
    if (!thread) throw new Error('没有这条了');
    return thread;
  };
  host.capability = {
    list: async () => structuredClone(host.threads),
    onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    create: ({ anchor, text }) => write({ verb: 'new' }, () => host.thread(anchor, ME, text)),
    reply: (id, text) => write({ verb: 'reply', id }, () => {
      found(id).messages.push(host.message(ME, text));
      return found(id);
    }),
    edit: (id, message, text) => write({ verb: 'edit', id }, () => {
      const one = found(id).messages.find((m) => m.id === message);
      if (!one) throw new Error('没有这句了');
      one.text = text;
      return found(id);
    }),
    remove: (id, message) => write({ verb: 'remove', id }, () => {
      if (message) found(id).messages = found(id).messages.filter((m) => m.id !== message);
      if (!message || found(id).messages.length === 0) host.threads = host.threads.filter((one) => one.id !== id);
      if (!message) host.removed.add(id);
      return null;
    }),
    setResolved: async (id, resolved) => {
      found(id).status = resolved ? 'resolved' : 'open';
      return structuredClone(found(id));
    },
  };
  return host;
}

/** 浏览器里记着的那一份：刷新页面后还在。 */
const memory = () => {
  let kept = null;
  return { read: () => kept, write: (text) => (kept = text) };
};

/** 一页：控制器接着同一个宿主、同一份记着的话。锚是 `{ place, turn }`，`place` 一样就是同一处。 */
async function page(host, drafts) {
  const comments = createComments({
    parse: (anchor) => ({ place: anchor.split('/')[0], turn: Number(anchor.split('/')[1]) }),
    serialize: (anchor) => `${anchor.place}/${anchor.turn}`,
    label: (anchor) => anchor.place,
    canComment: () => true,
    canSendToAgent: () => false,
    wholeArtifact: () => WHOLE,
    same: (a, b) => a.place === b.place,
    draftStore: () => drafts,
  });
  await comments.start(host.capability);
  return comments;
}
const words = (comments) => Object.fromEntries(comments.store.getState().drafts.map((one) => [one.anchor.place, one.text]));

test('清单到手没有另外说：没回来、没取到都不算，之后补来的那一次才算', async () => {
  const host = fakeHost();
  host.thread('a/0', AGENT, '早就答过了');
  const real = host.capability.list;
  let arrive;
  host.capability.list = () => new Promise((resolve, reject) => (arrive = { resolve: () => resolve(real()), reject }));
  const seen = async (finish) => {
    const comments = createComments({ parse: () => WHOLE, serialize: () => '', label: () => '', canComment: () => true, canSendToAgent: () => false });
    const states = [];
    const note = () => {
      const { available, listed, threads } = comments.store.getState();
      states.push([available, listed, threads.length].join());
    };
    note();
    comments.store.subscribe(note);
    const started = comments.start(host.capability);
    await settled();
    note();
    finish();
    await started;
    note();
    host.heard();
    note();
    return [...new Set(states)];
  };
  assert.deepEqual(await seen(() => arrive.resolve()), ['false,false,0', 'true,false,0', 'true,true,1']);
  assert.deepEqual(await seen(() => arrive.reject(new Error('没连上'))), ['false,false,0', 'true,false,0', 'true,true,1']);
});

test('写到一半的话按处记着：收掉、开别的、切批注模式、整份的框、同一处再开、刷新页面都还在', async () => {
  const host = fakeHost();
  const other = host.thread('z/0', AGENT, '看过了');
  const drafts = memory();
  let comments = await page(host, drafts);
  const state = () => comments.store.getState();
  state().setDraft({ place: 'a', turn: 1 });
  state().writeDraft({ place: 'a', turn: 1 }, '甲处的话');
  state().setDraft(null);
  state().setDraft({ place: 'b', turn: 2 });
  state().writeDraft({ place: 'b', turn: 2 }, '乙处的话');
  state().setActive(other.id);
  state().setReply(other.id, '回到一半');
  state().setActive(null);
  comments.composeWhole();
  state().writeDraft(WHOLE, '整份的话');
  state().setOn(true);
  state().setOn(false);
  state().setListOpen(true);
  state().setListOpen(false);
  const all = { a: '甲处的话', b: '乙处的话', '': '整份的话' };
  assert.deepEqual(words(comments), all);
  // 同一处再开一次（锚是新建的另一个）：话在，跟到新锚上。
  state().setDraft({ place: 'a', turn: 7 });
  assert.equal(state().drafts[comments.draftIndex(state().drafts, { place: 'a', turn: 7 })].text, '甲处的话');
  assert.deepEqual(state().drafts.find((one) => one.anchor.place === 'a').anchor, { place: 'a', turn: 7 });
  comments.stop();
  comments = await page(host, drafts);
  assert.deepEqual(words(comments), all);
  assert.deepEqual(comments.store.getState().replies, { [other.id]: '回到一半' });
  // 删光了字就不记了。
  comments.store.getState().writeDraft({ place: 'b', turn: 2 }, '');
  comments.store.getState().setReply(other.id, '');
  assert.deepEqual(words(comments), { a: '甲处的话', '': '整份的话' });
  comments.stop();
  assert.deepEqual(JSON.parse(drafts.read()).replies, {});
});

test('从列表点开一条不进批注模式（进了就改不了板，底边也没有退出的地方）；藏着的标记照样回来', async () => {
  const host = fakeHost();
  const thread = host.thread('z/0', AGENT, '看过了');
  const comments = await page(host, memory());
  let hidden = true;
  const stop = showMarksForComments(comments.store, () => hidden, () => (hidden = false));
  comments.show(comments.store.getState().threads[0]);
  const { active, on } = comments.store.getState();
  assert.deepEqual([active, on, hidden], [thread.id, false, false]);
  stop();
  comments.stop();
});

test('开着的那一条再从列表点一次也算点开：气泡开着时藏了标记，靠这一下回来；写着的修改框留着', async () => {
  const host = fakeHost();
  const thread = host.thread('z/0', AGENT, '看过了');
  const comments = await page(host, memory());
  let hidden = false;
  const stop = showMarksForComments(comments.store, () => hidden, () => (hidden = false));
  comments.show(comments.store.getState().threads[0]);
  const editing = { thread: thread.id, message: thread.messages[0].id };
  comments.store.getState().setEditing(editing);
  hidden = true;
  comments.show(comments.store.getState().threads[0]);
  const state = comments.store.getState();
  assert.deepEqual([state.active, state.editing, hidden], [thread.id, editing, false]);
  stop();
  comments.stop();
});

test('藏了标记以后，存完、没办成时自己打开的卡片不把标记放出来；发出去那一下才算人要看', async () => {
  const host = fakeHost();
  const comments = await page(host, memory());
  const state = () => comments.store.getState();
  let hidden = false;
  const stop = showMarksForComments(comments.store, () => hidden, () => (hidden = false));
  const a = { place: 'a', turn: 1 };
  host.held = true;
  // 发出去还没存完，人点了眼睛：存完时卡片照样打开，标记还藏着。
  state().setDraft(a);
  const sending = comments.create(a, '第一句');
  hidden = true;
  await host.answer(0, true);
  await sending;
  const [thread] = state().threads;
  assert.deepEqual([state().active, hidden], [thread.id, true]);
  // 人点开它，标成已处理，还没回来就藏了，又没办成：卡片自己再打开，标记还藏着。
  comments.show(thread);
  assert.equal(hidden, false);
  let refuse;
  host.capability.setResolved = () => new Promise((_, reject) => { refuse = () => reject(new Error('没办成')); });
  const closing = comments.resolve(thread.id, true);
  assert.equal(state().active, null);
  hidden = true;
  refuse();
  await closing;
  assert.deepEqual([state().active, hidden], [thread.id, true]);
  // 人从列表点它，或者藏着时发一条：当场就回来，不等存完。
  comments.show(state().threads[0]);
  assert.equal(hidden, false);
  hidden = true;
  const again = comments.create({ place: 'b', turn: 1 }, '第二句');
  assert.equal(hidden, false);
  await host.answer(0, true);
  await again;
  stop();
  comments.stop();
});

test('发的时候又接着打字：发出去的那句清掉，后打的留着；没发成一个字不少；别处删掉开着的那条说一声', async () => {
  const host = fakeHost();
  const comments = await page(host, memory());
  const state = () => comments.store.getState();
  const a = { place: 'a', turn: 1 };
  host.held = true;
  state().setDraft(a);
  state().writeDraft(a, '第一句');
  const sending = comments.create(a, '第一句');
  state().writeDraft(a, '第一句，还没说完');
  await host.answer(0, true);
  assert.equal(await sending, true);
  assert.deepEqual(words(comments), { a: '第一句，还没说完' });
  assert.equal(state().draft.place, 'a', '框里还有字，不换成新开的那条');
  const failing = comments.create(a, '第一句，还没说完');
  await host.answer(0, false);
  assert.equal(await failing, false);
  assert.deepEqual(words(comments), { a: '第一句，还没说完' });

  const [thread] = state().threads;
  state().setActive(thread.id);
  state().setReply(thread.id, '回复写到一半');
  host.threads = [];
  host.heard();
  assert.equal(state().active, null);
  assert.equal(state().gone.id, thread.id);
  assert.equal(state().replies[thread.id], '回复写到一半');
  state().dismissGone();
  assert.equal(state().gone, null);
  comments.stop();
});

/** 随机一轮：和一本账对。账里只有三样：新批注的话按处、回复框按线程、改了一半的话按消息。 */
async function round(seed, steps) {
  const { next, int, pick } = random(seed);
  const host = fakeHost();
  const drafts = memory();
  let comments = await page(host, drafts);
  const state = () => comments.store.getState();
  const book = { fresh: {}, replies: {}, edits: {} };
  /** 这一页上在路上的写：回答时照着账改。 */
  let flying = [];
  const places = ['a', 'b', 'c'];
  const anchor = (place = pick([...places, ''])) => (place === '' ? WHOLE : { place, turn: int(3) });
  const phrase = () => (next() < 0.15 ? '' : `话${int(5)}`);
  const set = (record, key, value) => {
    if (value === '') delete record[key];
    else record[key] = value;
  };
  const mine = () => state().threads.flatMap((thread) => thread.messages.filter((m) => m.author.kind === 'person').map((m) => ({ thread: thread.id, message: m.id })));
  const sent = (kind, key, text) => () => {
    if (book[kind][key]?.trim() === text.trim()) delete book[kind][key];
  };
  /** 发一件出去：宿主这时扣着就记在 flying 里，不然马上算数。 */
  const send = async (promise, done, more) => {
    if (host.held) flying.push({ promise, done, more });
    else if (await promise) done();
  };

  const moves = {
    open: () => state().setDraft(anchor()),
    close: () => state().setDraft(null),
    again: () => {
      const place = pick(Object.keys(book.fresh));
      if (place !== undefined) state().setDraft(anchor(place));
    },
    type: () => {
      const at = next() < 0.25 ? WHOLE : state().draft;
      if (!at) return;
      const text = phrase();
      state().writeDraft(at, text);
      set(book.fresh, at.place, text);
    },
    whole: () => comments.composeWhole(),
    mode: () => state().setOn(next() < 0.5),
    list: () => state().setListOpen(next() < 0.5),
    look: () => state().setActive(state().threads.length && next() < 0.85 ? pick(state().threads).id : null),
    replying: () => {
      const id = state().active;
      if (!id) return;
      const text = phrase();
      state().setReply(id, text);
      set(book.replies, id, text);
    },
    editing: () => {
      const one = pick(mine());
      if (!one) return;
      const text = next() < 0.2 ? null : `改${int(5)}`;
      state().setEditing(one);
      state().writeEdit(one.thread, one.message, text);
      if (text === null) delete book.edits[one.message];
      else book.edits[one.message] = { thread: one.thread, text };
    },
    async create() {
      const place = pick(Object.keys(book.fresh));
      if (place === undefined) return;
      const text = book.fresh[place];
      await send(comments.create(anchor(place), text), sent('fresh', place, text), (added) => {
        state().writeDraft(anchor(place), added);
        set(book.fresh, place, added);
      });
    },
    async reply() {
      const id = pick(Object.keys(book.replies));
      if (id === undefined || !state().threads.some((t) => t.id === id)) return;
      const text = book.replies[id];
      await send(comments.reply(id, text), sent('replies', id, text), (added) => {
        state().setReply(id, added);
        set(book.replies, id, added);
      });
    },
    async save() {
      const id = pick(Object.keys(book.edits));
      const edit = book.edits[id];
      if (!edit || !mine().some((one) => one.message === id)) return;
      await send(comments.edit(edit.thread, id, edit.text), () => {
        if (book.edits[id]?.text.trim() === edit.text.trim()) delete book.edits[id];
      }, (added) => {
        state().writeEdit(edit.thread, id, added);
        book.edits[id] = { thread: edit.thread, text: added };
      });
    },
    async remove() {
      if (!state().threads.length) return;
      const { id } = pick(state().threads);
      await send(comments.remove(id).then(() => host.removed.has(id)), () => {
        delete book.replies[id];
        for (const [message, edit] of Object.entries(book.edits)) if (edit.thread === id) delete book.edits[message];
      });
    },
    async resolve() {
      if (state().threads.length) await comments.resolve(pick(state().threads).id, next() < 0.5);
    },
    // 别处：回一句、删一整条、新开一条。
    theirReply: () => {
      if (!host.threads.length) return;
      pick(host.threads).messages.push(host.message(next() < 0.5 ? AGENT : ME, '别处的话'));
      host.heard();
    },
    theirDelete: () => {
      if (!host.threads.length) return;
      const gone = pick(host.threads).id;
      const watching = state().active === gone && !state().writing.includes(`delete:${gone}`);
      host.threads = host.threads.filter((t) => t.id !== gone);
      host.heard();
      if (watching) assert.equal(state().gone?.id, gone, `${seed}：开着的那条没了，没说一声`);
    },
    theirNew: () => {
      host.thread(`${pick(places)}/0`, AGENT, '你看看');
      host.heard();
    },
    // 别处把一条交给了助手（或助手答过了），别处处理掉、重开一条。
    theirHand: () => {
      if (!host.threads.length) return;
      pick(host.threads).agent = { status: pick(['pending', 'delivered', 'replied']) };
      host.heard();
    },
    theirResolve: () => {
      if (!host.threads.length) return;
      const thread = pick(host.threads);
      thread.status = thread.status === 'open' ? 'resolved' : 'open';
      host.heard();
    },
    // 发出去还没回来，接着在那个框里打。
    more: () => pick(flying)?.more?.(`接着写${int(3)}`),
    async answer() {
      if (!host.waiting.length) return;
      const at = int(host.waiting.length);
      const one = flying[at];
      const ok = next() < 0.8;
      flying.splice(at, 1);
      await host.answer(at, ok);
      if (await one.promise) one.done();
    },
    async reload() {
      // 刷新页面：在路上的写照样会到宿主，这一页不再知道。
      comments.stop();
      while (host.waiting.length) await host.answer(0, false);
      flying = [];
      comments = await page(host, drafts);
    },
  };
  const names = Object.keys(moves).flatMap((name) => Array(['type', 'open', 'look', 'replying', 'reply', 'more', 'answer'].includes(name) ? 4 : name === 'reload' || name === 'theirDelete' ? 1 : 2).fill(name));

  const trail = [];
  for (let n = 0; n < steps; n += 1) {
    const name = pick(names);
    trail.push(name);
    if (next() < 0.2) host.held = !host.held && !flying.length;
    await moves[name]();
    await settled();
    const where = () => `种子 ${seed}，第 ${n} 步：${trail.slice(-8).join(' ')}`;
    const { drafts: kept, replies, edits, draft, active, threads } = state();
    assert.deepEqual(words(comments), book.fresh, where());
    assert.equal(kept.length, Object.keys(book.fresh).length, `${where()}：同一处记了两份`);
    assert.deepEqual(replies, book.replies, where());
    assert.deepEqual(edits, book.edits, where());
    assert.ok(!(draft && active), `${where()}：新批注的框和线程同时开着`);
    // 数字和手上这份列表一致，列表和宿主一致。
    const open = host.threads.filter((t) => t.status === 'open');
    assert.equal(commentCount(threads), open.length, where());
    const waiting = unsentThreads(threads, null, comments.canSendThread);
    const owed = open.filter((t) => t.messages.at(-1).author.kind === 'person' && (!t.agent || t.agent.status === 'replied'));
    assert.deepEqual(waiting.map((t) => t.id).sort(), owed.map((t) => t.id).sort(), `${where()}：还没发的那几条不对`);
    const rows = listRows(threads, { unsent: waiting, whole: '整份', isWhole: () => false, note: () => null });
    assert.deepEqual([rows.open.length, rows.resolved.length], [open.length, host.threads.length - open.length], where());
    assert.deepEqual(rows.open.filter((row) => row.unsent).map((row) => row.thread.id).sort(), owed.map((t) => t.id).sort(), where());
  }
  comments.stop();
}

test('随机 1–200：开、收、换、打字、发、删、别处同时回复和删、刷新页面，写到一半的话和数字始终对', async () => {
  for (let seed = 1; seed <= 200; seed += 1) await round(seed, 80);
});

test('各处显示什么：线程底下那一行、全部批注的两段、发给谁', () => {
  const thread = (id, over = {}) => ({ id, label: `「${id}」`, status: 'open', messages: [{ at: id, author: ME, text: '一  句\n话' }], ...over });
  const facts = { unsent: false, sendable: true, queued: '等着', drafted: '写了草稿' };
  const line = (over, more) => threadLine(thread('t', over), { ...facts, ...more });
  assert.deepEqual(line({}, { unsent: true }), { text: '先记下了，还没发给助手', action: 'send' });
  assert.equal(line({}, { unsent: true, sendable: false }), null);
  assert.deepEqual(line({ agent: { status: 'pending' } }, {}), { text: '等着' });
  assert.deepEqual(line({ agent: { status: 'delivered' } }, {}), { text: '等着' }, '没有证据不说在做');
  assert.deepEqual(line({ agent: { status: 'delivered', how: 'start' } }, {}), { text: '交给它了' });
  assert.deepEqual(line({ agent: { status: 'delivered', how: 'tell' } }, {}), { text: '它下一轮会读到' });
  assert.deepEqual(line({ agent: { status: 'delivered', drafted: true } }, {}), { text: '写了草稿' });
  assert.deepEqual(line({ agent: { status: 'pending' } }, { delivery: { ok: true, text: '已送到' } }), { text: '已送到' });
  assert.deepEqual(line({ agent: { status: 'pending' } }, { delivery: { ok: false, text: '没送到：原因' } }), { text: '没送到：原因', action: 'retry' });
  assert.equal(line({ status: 'resolved' }, { unsent: true }), null);
  assert.equal(line({ messages: [{ at: '1', author: AGENT, text: '好' }] }, {}), null);

  const threads = [thread('1'), thread('3', { status: 'resolved' }), thread('2', { anchor: 'whole', messages: [{ at: '2', author: ME, text: '问' }, { at: '4', author: AGENT, text: '答' }] }), thread('5', { messages: [] })];
  const unsent = unsentThreads(threads, ['1'], () => true);
  const rows = listRows(threads, { unsent, whole: '整份文档', isWhole: (one) => one.anchor === 'whole', note: (one) => (one.id === '1' ? '原文已改动' : null) });
  assert.deepEqual(rows.open.map(({ where, text, unsent: waiting, answered }) => [where, text, waiting, answered]), [['整份文档', '答', false, true], ['「1」 · 原文已改动', '一 句 话', true, false]]);
  // 带一句话的那一行另记着这句话，清单把它写全。
  assert.deepEqual(rows.open.map((row) => row.remark), [undefined, '原文已改动']);
  assert.deepEqual(rows.resolved.map((row) => row.thread.id), ['3']);
  assert.equal(commentCount(threads), 2);

  const recipients = { options: [{ id: 's1', label: '本会话' }, { id: 's2', label: '「评审」' }], chosen: 's2', listed: true };
  assert.equal(sendingTo(recipients), '发给 「评审」');
  assert.equal(sendingTo(null), '发给 本会话');
  assert.deepEqual(recipientRows(recipients).options.map((one) => one.chosen), [false, true]);
  assert.equal(recipientRows(recipients).reason, null);
  assert.equal(recipientRows({ options: [recipients.options[0]], chosen: 's1', listed: false, reason: '连不上' }).reason, '别的会话没列出来：连不上');
});

test('送达那一行：照这一次怎么交的写；读到了、有版本了才说在做；没交成的四种', () => {
  const names = { session: 's1', label: (id) => `会话 ${id}` };
  assert.deepEqual(deliveryNote(null, 'processing', names), { ok: true, text: '在做' });
  assert.deepEqual(deliveryNote({ to: 's1', result: 'told', how: 'start' }, 'read', names), { ok: true, text: '在做' });
  assert.equal(deliveryNote(null, undefined, names), null);
  assert.deepEqual(deliveryNote({ to: 's1', result: 'told' }, undefined, names), { ok: true, text: '它下一轮会读到' });
  assert.deepEqual(deliveryNote({ to: 's1', result: 'told', how: 'start' }, 'delivered', names), { ok: true, text: '交给它了' });
  assert.deepEqual(deliveryNote({ to: 's2', result: 'told', how: 'start' }, 'delivered', names), { ok: true, text: '交给「会话 s2」了' });
  const asleep = { to: 's1', result: 'told', how: 'start', asleep: true };
  assert.deepEqual(deliveryNote(asleep, 'delivered', names), { ok: true, asleep: true, text: '「会话 s1」还没开始。在会话里发一句话，它就会接着做' });
  for (const [label, title] of [['本会话 · 架构梳理', '架构梳理'], ['本会话', '当前会话']]) assert.equal(deliveryNote(asleep, 'delivered', { ...names, label: () => label }).text, `「${title}」还没开始。在会话里发一句话，它就会接着做`, '和左上写得一样');
  assert.deepEqual(deliveryNote(asleep, 'read', names), { ok: true, text: '在做' });
  assert.deepEqual(deliveryNote({ to: 's1', result: 'unknown', message: '没有回音' }, undefined, names), { ok: false, text: '没听到回音，先记下了' });
  assert.deepEqual(deliveryNote({ to: 's1', result: 'not_told' }, undefined, names), { ok: false, text: '这个会话归档了，换一个' });
  assert.deepEqual(deliveryNote({ to: 's2', result: 'told' }, undefined, names), { ok: true, text: '「会话 s2」下一轮会读到' });
  assert.deepEqual(deliveryNote({ to: 's2', result: 'not_told' }, undefined, names), { ok: false, text: '「会话 s2」归档了，换一个' });
  assert.deepEqual(deliveryNote({ to: 's1', result: 'failed', message: '查不到工作目录' }, undefined, names), { ok: false, text: '没送到：查不到工作目录' });
});

test('批注能力说得出每条交出去后送到没有：交了、没送到、重试后送到', async (t) => {
  const { db, id, mock, takers, workspace } = await start(t);
  mock.threads.s2 = { path: workspace, state: 'ready', project: { id: 'project-1', name: '示例项目' } };
  let target = 's2';
  const view = connectComments({ id, session: 's1', target: () => target });
  t.after(view.close);
  view.take(db.initial);
  takers.add(view.take);
  let notes = {};
  view.capability.delivery.onChange(() => (notes = view.capability.delivery.get()));
  const created = await view.capability.create({ anchor: '', label: '整块白板', text: '看看' });
  await view.capability.list();
  await view.capability.sendToAgent(created.id);
  const settled = (ok) => notes[created.id]?.ok === ok && !notes[created.id].handing;
  await waitFor(() => settled(true), '送到了');
  assert.match(notes[created.id].text, /^交给「.*」了$/);
  mock.threads.s3 = new Error('查不到工作目录');
  target = 's3';
  await view.capability.reply(created.id, '再看看');
  await view.capability.sendToAgent(created.id).catch(() => {});
  await waitFor(() => notes[created.id]?.ok === false, '没送到');
  assert.match(notes[created.id].text, /^没送到.*查不到工作目录/);
  target = 's2';
  await view.capability.sendToAgent(created.id);
  await waitFor(() => settled(true), '重试后送到');
});

test('新建并发送时切文件，回执返回后仍向原助手发原文件的批注', async () => {
  const created = Promise.withResolvers();
  const calls = [];
  let recipient = '甲';
  const cap = (file) => ({
    list: async () => [],
    onChange: () => () => {},
    create: () => created.promise,
    async sendToAgent(id, options) {
      calls.push([file, options?.to ?? recipient, id]);
      return { id, messages: [] };
    },
    prepareSend() {
      const to = recipient;
      return { to, send: (id) => this.sendToAgent(id, { to }) };
    },
  });
  const comments = createComments({
    parse: (anchor) => anchor, serialize: (anchor) => anchor,
    label: (anchor) => anchor, canComment: () => true, canSendToAgent: () => true,
  });
  await comments.start(cap('A'));
  const posted = comments.create('anchor', '请做面板', { send: true });
  comments.stop();
  recipient = '乙';
  await comments.start(cap('B'));
  created.resolve({ id: 't-A', anchor: 'anchor', messages: [] });
  assert.equal(await posted, true);
  assert.deepEqual(calls, [['A', '甲', 't-A']]);
  assert.deepEqual(comments.store.getState().threads, []);
  comments.stop();
});

test('回复、改完就发、全部发给助手，做到一半换了文件：都做完，发给原来的助手，不碰新的那份', async (t) => {
  const { db, id, mock, takers, workspace } = await start(t);
  mock.threads.s2 = { path: workspace, state: 'ready', project: { id: 'project-1', name: '示例项目' } };
  mock.threads.s3 = mock.threads.s2;
  const plain = globalThis.fetch;
  let held = null; // { part, gate }：扣住这一种请求；页面放掉它（signal 中止）就当没送到
  globalThis.fetch = async (url, init = {}) => {
    if (held && String(url).endsWith(held.part)) {
      held.reached.resolve();
      await Promise.race([held.gate.promise, new Promise((_, stop) => init.signal?.addEventListener('abort', () => stop(init.signal.reason)))]);
      init.signal?.throwIfAborted();
    }
    return plain(url, init);
  };
  t.after(() => { globalThis.fetch = plain; });
  const elsewhere = { list: async () => [{ id: 't-B', anchor: '', status: 'open', messages: [] }], onChange: () => () => {} };
  const actions = {
    '/comments/reply': (one, thread) => one.reply(thread, '接着说', { send: true }),
    '/comments/resolve': (one, thread) => one.reply(thread, '再说一句', { send: true }), // 回复关掉的那条，先存再重新打开
    '/comments/edit': (one, thread, message) => one.edit(thread, message, '改过的话', { send: true }),
    '/queue/add': (one) => one.sendAllToAgent(),
    '/queue/handout': (one) => one.sendAllToAgent(),
  };
  for (const [part, act] of Object.entries(actions)) {
    let target = 's2';
    const view = connectComments({ id, session: 's1', target: () => target });
    view.take(db.initial);
    takers.add(view.take);
    const one = createComments({ parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => anchor, canComment: () => true, canSendToAgent: () => true });
    const thread = await view.capability.create({ anchor: '', label: '整块白板', text: `看看 ${part}` });
    if (part === '/comments/resolve') await view.capability.setResolved(thread.id, true);
    await one.start(view.capability);
    await waitFor(() => one.store.getState().threads.some((row) => row.id === thread.id), '列出来');
    if (part.startsWith('/queue')) await waitFor(() => view.capability.handout.ready().includes(thread.id), '可以交');
    const before = mock.told.length;
    held = { part, gate: Promise.withResolvers(), reached: Promise.withResolvers() };
    const done = act(one, thread.id, thread.messages[0].id);
    await held.reached.promise;
    one.stop();
    view.close();
    target = 's3';
    await one.start(elsewhere);
    held.gate.resolve();
    held = null;
    await done;
    await waitFor(() => mock.told.length > before, `${part}：交给助手`);
    assert.equal(mock.told.at(-1).session, 's2', part);
    assert.deepEqual(one.store.getState().threads.map((row) => row.id), ['t-B'], `${part}：新的那份里混进了旧的`);
    one.stop();
  }
});

test('挪标记没成、重取列表时换了文件：旧文件的列表不放进新的', async () => {
  const listed = Promise.withResolvers();
  let asked = 0;
  const row = (id) => ({ id, anchor: 'a', status: 'open', messages: [] });
  const cap = (list) => ({ list, onChange: () => () => {}, move: async () => { throw new Error('已经不在那里'); } });
  const one = createComments({ parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => anchor, canComment: () => true, canSendToAgent: () => true });
  await one.start(cap(() => ((asked += 1) === 1 ? Promise.resolve([row('t-A')]) : listed.promise)));
  const moved = one.move('t-A', 'b', { checked: true });
  await waitFor(() => asked === 2, '重取列表');
  one.stop();
  await one.start(cap(async () => [row('t-B')]));
  listed.resolve([row('t-A')]);
  await moved;
  assert.deepEqual(one.store.getState().threads.map((thread) => thread.id), ['t-B']);
});

test('要给位置单占一行的那几条，列表行带 wrap；别的行不带', () => {
  const thread = (id, part) => ({ id, status: 'open', label: `便签里的「${id}」`, location: part ? { part } : {}, messages: [{ id: 'm', at: '2026-01-01T00:00:00Z', text: '看看', author: ME }] });
  const rows = listRows([thread('a', 'text'), thread('b')], { unsent: [], whole: '整份', isWhole: () => false, note: () => null, wraps: (one) => Boolean(one.location.part) });
  assert.deepEqual(Object.fromEntries(rows.open.map((row) => [row.thread.id, row.wrap ?? false])), { a: true, b: false });
});
