// 一条批注说着几处（plugin/lib/places.mjs，docs/module-api.md 第 10 节「一句话说几处」）：收什么、账上怎么记、信里怎么写、助手写了以后怎么答、
// 旧版用过一阵再换回来。每一处跟没跟对，随机走的在 many-places-random.test.mjs。
import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { forgetBlobs } from '../plugin/lib/blobs.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { printOf } from '../plugin/lib/carry.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { BufferError } from '../plugin/lib/errors.mjs';
import { linesOf, quoteOf } from '../plugin/lib/place.mjs';
import { allPlaces } from '../plugin/lib/places.mjs';
import { WAKE_LIMIT } from '../plugin/lib/plugin-note.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { forgetHistory } from '../plugin/lib/history.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { placeLine } from '../plugin/lib/where.mjs';
import { fitted } from '../plugin/view/host/capabilities/focus.mjs';
import { textComments } from '../plugin/view/host/capabilities/text-comments.mjs';
import { failRead, failRename } from './support/faults.mjs';
import { learned } from './support/items.mjs';
import { said } from './support/place-said.mjs';
import { platform } from './support/platform.mjs';
import { SAMPLE, mockCoda, request, setup, toolName, workspaceOf } from './support/mock-coda.mjs';

const DOC = '# 清单\n\n- 验收：待定\n- 验收：待定\n- 验收：待定\n\n营地、晚餐和篝火。\n\n午餐和一段步道。\n';
const PAGE = '<!doctype html>\n<html><body>\n<h1>周末去露营</h1>\n<div class="card"><h3>两天一夜</h3><p>营地和晚餐</p></div>\n<div class="card"><h3>只待一天</h3><p>午餐和步道</p></div>\n<div id="list"></div>\n</body></html>\n';

/** 第 `nth` 个 `words`（从 1 数）。 */
const words = (text, wanted, nth = 1) => {
  let at = -1;
  for (let n = 0; n < nth; n += 1) at = text.indexOf(wanted, at + 1);
  assert.ok(at >= 0, wanted);
  return { text: saying(makeAnchor(text, at, at + wanted.length), wanted) };
};
const element = (text, tag, nth = 1, how = {}) => anchorOf(text, pageOf(text).byTag.get(tag)[nth - 1].n, how);

async function desk(t, { name = 'notes.md', text = DOC, from, world } = {}) {
  const env = from ?? await setup();
  if (!from) await writeFile(join(env.workspace, name), text);
  const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace), s2: workspaceOf(env.workspace) }, ...(world ? { platform: world } : {}) });
  const buffer = createBuffer({ host: mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, watchDelayMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: mock.host, state: env.state, buffer, pause: async () => {} });
  await registerTools(mock.host, { buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: name });
  const book = join(env.state, 'files', id, 'comments.json');
  const call = (operation, input = {}, kind = ARTIFACT_KIND, session = 's1') => mock.invoke(kind, operation, { file: name, ...input }, session);
  const one = {
    ...env, name, mock, buffer, comments, id, book, call, handler: filesHandler(buffer, comments, env.state),
    log: join(env.state, 'files', id, 'ops.jsonl'),
    now: async () => (await buffer.snapshot(id)).documents[0].data.text,
    put: (next, actor = 'person') => buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: next } }], { actor, session: 's2' }),
    /** 助手改几处。 */
    async edit(...edits) {
      await call('read', {}, TEXT_KIND);
      return call('write', { edits: edits.map(([old, next]) => ({ old, new: next })) }, TEXT_KIND);
    },
    say: ([location, ...places], more = {}) => comments.create(id, { anchor: '', label: '几处', location, ...(places.length > 0 ? { places } : {}), text: '一起改', ...more }),
    get: async (thread) => comments.thread(id, thread.id),
    saved: async () => JSON.parse(await readFile(book, 'utf8')),
    async change(fn) {
      const ledger = await one.saved();
      fn(ledger);
      await writeFile(book, JSON.stringify(ledger));
    },
    /** 关掉，盘上改两下，再打开。 */
    async again(between = () => {}) {
      await comments.list(id);
      await buffer.flush(id);
      await buffer.close();
      await between(one);
      return desk(t, { name, from: env });
    },
  };
  return one;
}
/** 助手看到的几处：在不在、原话、第几行。 */
const seen = (places) => places.map(said).map(({ gone, words, line }) => [gone ? '没了' : '在', words, line]);
const starts = ({ location, places = [] }) => [location, ...places].map((one) => one.text.start);
/** 全文里每个 `wanted` 在哪。 */
const all = (text, wanted) => [...text.matchAll(new RegExp(wanted, 'g'))].map(({ index }) => index);

test('账上：头一处照旧在 location，后几处在 places，另记照的是第几版；交出去的不带 placedAt；只有一处的一个键也不多', async (t) => {
  const env = await desk(t);
  const many = await env.say([words(DOC, '待定'), words(DOC, '待定', 3)]);
  const one = await env.say([words(DOC, '营地')]);
  const { threads, followed } = await env.saved();
  assert.deepEqual([threads[0].places.length, threads[0].placedAt], [1, followed]);
  assert.deepEqual(Object.keys(threads[1]), ['id', 'anchor', 'label', 'location', 'first', 'status', 'messages']);
  for (const shown of [many, await env.get(many), (await env.comments.list(env.id)).threads[0]]) {
    assert.equal('placedAt' in shown, false);
    assert.equal(shown.places.length, 1);
  }
  assert.equal('places' in one, false);
});

test('不收的：13 处、空的、不是数组、哪一项说不出在哪；白板给了也不收。整条都不记', async (t) => {
  const env = await desk(t);
  const at = words(DOC, '待定');
  const bad = [Array(12).fill(at), [], at, [at, null], [at, {}], [{ whole: true }], [{ text: { quote: '' } }], [{ text: { ...at.text, prefix: '长'.repeat(5000) } }]];
  for (const places of bad) await assert.rejects(env.comments.create(env.id, { anchor: '', label: '几处', location: at, places, text: '改' }), { code: 'invalid' }, JSON.stringify(places).slice(0, 80));
  assert.deepEqual((await env.comments.list(env.id)).threads, []);
  assert.equal((await env.say(Array(12).fill(at))).places.length, 11, '12 处收');
  const board = await desk(t, { name: 'a.board.json', text: await readFile(SAMPLE, 'utf8') });
  await assert.rejects(board.comments.create(board.id, { anchor: '#wb-e3', label: 'e3', location: { ids: ['e3'] }, places: [{ ids: ['e4'] }], text: '改' }), { code: 'invalid' });
});

test('说着几处的，每一处都得说得出在哪，头一处也一样：人写的、助手写的、助手问的、挪过去的都不收；空白处的一个点收，只说一处的整份照收', async (t) => {
  for (const [name, text, at] of [['notes.md', DOC, words(DOC, '待定')], ['a.html', PAGE, element(PAGE, 'div', 1)]]) {
    const env = await desk(t, { name, text });
    const { comments, id } = env;
    const mark = { session: 's1', choices: ['好', '不好'], at: ['待定'] };
    const ways = {
      人写的: (location, places) => comments.create(id, { anchor: '', label: '几处', location, places, text: '改' }),
      助手写的: (location, places) => comments.agentCreate(id, { anchor: '', label: '几处', location, places, text: '改' }),
      助手问的: (location, places) => comments.agentAsk(id, { anchor: '', label: '几处', location, places, text: '改', mark }),
    };
    const nowhere = [{ whole: true }, {}, undefined, { text: { quote: '' } }];
    for (const [way, make] of Object.entries(ways)) for (const location of nowhere) await assert.rejects(make(location, [at]), { code: 'invalid' }, `${name} ${way} ${JSON.stringify(location)}`);
    assert.deepEqual((await comments.list(id)).threads, [], '整条都不记');
    const many = await env.say([at, at]);
    for (const location of nowhere.filter(Boolean)) await assert.rejects(comments.move(id, many.id, '', location, undefined, undefined, 0), { code: 'invalid' }, JSON.stringify(location));
    assert.deepEqual(await env.get(many), many);
    const single = await env.say([at]);
    assert.deepEqual((await comments.move(id, single.id, '', { whole: true })).location, { whole: true });
    if (name === 'notes.md') continue;
    assert.deepEqual((await comments.move(id, many.id, '', blank(0.5), undefined, undefined, 0)).location, blank(0.5));
    assert.deepEqual((await env.say([blank(0.5), at])).places, [at]);
  }
});

test('「整页里的一处」只认格式说了算的那几种：网页空白处要带全 at、of，没说是空白处、也不是脚本画出来的就是整页，不收；文档带着齐全的 view 也不收', async (t) => {
  const full = { empty: true, at: [0.5, 0.5], of: [800, 600], wide: 800 };
  const { empty: _empty, ...page } = full; // 走到整页那一圈时页面给的就是这样
  const bad = [{}, { ...full, at: ['0.5', 0.5] }, { ...full, at: [0.5] }, { ...full, of: null }, page, { ...page, empty: false }];
  for (const [name, text, at, refused] of [
    ['a.html', PAGE, element(PAGE, 'div', 1), [...bad.map((view) => ({ whole: true, view })), { whole: true, seen: { words: '弹出来的' }, view: page }]],
    ['notes.md', DOC, words(DOC, '待定'), [{ whole: true, view: full }]],
  ]) {
    const env = await desk(t, { name, text });
    const { comments, id } = env;
    const make = (location, places) => comments.create(id, { anchor: '', label: '几处', location, places, text: '改' });
    for (const location of refused) {
      await assert.rejects(make(location, [at]), { code: 'invalid' }, `${name} 头一处 ${JSON.stringify(location)}`);
      await assert.rejects(make(at, [location]), { code: 'invalid' }, `${name} 后几处 ${JSON.stringify(location)}`);
    }
    assert.deepEqual((await comments.list(id)).threads, [], '整条都不记');
    const many = await env.say([at, at]);
    for (const location of refused) for (const nth of [0, 1]) await assert.rejects(comments.move(id, many.id, '', location, undefined, undefined, nth), { code: 'invalid' }, `${name} 挪第 ${nth} 处 ${JSON.stringify(location)}`);
    assert.deepEqual(await env.get(many), many);
  }
  const env = await desk(t, { name: 'a.html', text: PAGE });
  assert.deepEqual((await env.say([blank(0.5), blank(0.8)])).places, [blank(0.8)], '好的空白点照收');
  // 源码里没有标签装着它的，脚本画出来的一样照收，写给助手的哪一句都不叫它整页。
  const drawn = { whole: true, seen: { words: '弹出来的', trail: [['body', 0, 1], ['div', 0, 1]] }, view: page };
  const many = await env.say([blank(0.5), drawn]);
  assert.deepEqual(many.places, [drawn]);
  const drawnAs = '是脚本画的「弹出来的」';
  for (const documents of [new Map([['text/body', { text: PAGE }]]), undefined]) assert.deepEqual(linesOf(formatOf('a.html'), many, { file: 'a.html', v: 1, documents })[1], { at: `${many.id}:2`, note: drawnAs });
  // 锚着整份的只看外面那一层：多带了一个空的 element，也不能让整份列表读不出来。
  const { id } = await env.say([{ ...drawn, element: null }, { ...blank(0.5), element: null }]);
  assert.deepEqual((await env.call('threads')).threads.at(-1).places.map((one) => one.at), ['1', '2'].map((nth) => `${id}:${nth}`));
});

test('盘上已经有一条头一处是整份的：照样读、跟着走、回复、交出，挪后面的也行，别的批注照样写', async (t) => {
  const before = await desk(t);
  const { id: many } = await before.say([words(DOC, '待定'), words(DOC, '营地')]);
  const env = await before.again((one) => one.change((ledger) => (ledger.threads[0].location = { whole: true })));
  const next = `先看这一行。\n${DOC}`;
  await env.put(next);
  const now = await env.get({ id: many });
  assert.deepEqual([now.location, now.places[0].text.start], [{ whole: true }, next.indexOf('营地')]);
  await env.comments.reply(env.id, many, '好了吗');
  await env.comments.send(env.id, many, { session: 's1' });
  await env.comments.move(env.id, many, '', words(next, '午餐'), undefined, undefined, 1);
  await env.say([words(next, '待定'), words(next, '营地')]);
  assert.equal((await (await env.again()).comments.list(env.id)).threads.length, 2);
});

test('盘上已经有一处不合收进来的规矩，不论是第几处：挪别的照样行，它原样留着；挪它自己、挪过去的，照样要说得出在哪', async (t) => {
  // 这几种现在都不收，早先写进账里的可以有：整份的、文档里带着 view 的、网页里 view 不全的。
  const full = blank(0.5).view;
  for (const [name, text, to, odd] of [
    ['notes.md', DOC, words(DOC, '午餐'), [{ whole: true }, { whole: true, view: full }]],
    ['a.html', PAGE, element(PAGE, 'p', 2), [{ whole: true }, { whole: true, view: { ...full, of: null } }]],
  ]) {
    const three = name === 'notes.md' ? [1, 2, 3].map((nth) => words(DOC, '待定', nth)) : [element(PAGE, 'div', 1), element(PAGE, 'div', 2), element(PAGE, 'h1')];
    for (const old of odd) for (const at of [0, 1, 2]) {
      const what = `${name} 第 ${at} 处是 ${JSON.stringify(old)}`;
      const before = await desk(t, { name, text });
      const { id: many } = await before.say(three);
      const env = await before.again((one) => one.change(({ threads: [one] }) => (at === 0 ? (one.location = old) : (one.places[at - 1] = old))));
      const move = (nth, place) => env.comments.move(env.id, many, '', place, undefined, undefined, nth);
      const other = at === 2 ? 1 : 2;
      const want = allPlaces(await env.get({ id: many })).with(other, to);
      assert.deepEqual(want[at], old, what);
      assert.deepEqual(allPlaces(await move(other, to)), want, what);
      for (const nth of [at, other]) await assert.rejects(move(nth, old), { code: 'invalid' }, `${what}，挪第 ${nth} 处过去`);
      assert.deepEqual(allPlaces(await move(at, to)), want.with(at, to), `${what}，挪它自己`);
    }
  }
});

test('挪其中一处：只和那一处比，锚不动，别处不动；没有的那一处不收', async (t) => {
  const env = await desk(t);
  const thread = await env.say([words(DOC, '待定'), words(DOC, '待定', 2), words(DOC, '待定', 3)]);
  const to = words(DOC, '营地');
  const post = (body) => request(env.handler, 'POST', `/files/${env.id}/comments/move`, { session: 's1', thread: thread.id, anchor: 'x', ...body });
  assert.equal((await post({ location: to, was: thread.places[0], nth: 1 })).status, 200);
  const now = await env.get(thread);
  assert.deepEqual([now.anchor, now.location, ...now.places], ['', thread.location, to, thread.places[1]]);
  await assert.rejects(env.comments.move(env.id, thread.id, '', to, undefined, thread.places[0], 1), { code: 'conflict' }, '那一处已经不是它了');
  for (const nth of [3, -1, 0.5, '1']) await assert.rejects(env.comments.move(env.id, thread.id, '', to, undefined, undefined, nth), { code: 'invalid' });
  await assert.rejects(env.comments.move(env.id, thread.id, '', undefined, undefined, undefined, 1), { code: 'invalid' });
  // 页面那一头的换算：每处的锚换成编辑器认的字符串，收回来时拆开。
  const calls = [];
  const inner = { list: async () => [now], create: async (input) => (calls.push(input), now), move: async (...args) => (calls.push(args), now) };
  const outer = textComments(inner);
  const [shown] = await outer.list();
  assert.deepEqual(shown.places, now.places.map((location) => ({ anchor: JSON.stringify(location.text), location })));
  await outer.create({ anchor: shown.anchor, places: shown.places, text: '再说' });
  await outer.move(shown.id, JSON.stringify(to.text), shown.places[1].location, { from: shown.places[1].anchor, nth: 2 });
  assert.deepEqual(calls, [{ text: '再说', anchor: '', location: { text: now.location.text }, places: now.places }, [now.id, '', to, { was: now.places[1], nth: 2 }]]);
  calls.length = 0;
  await outer.create({ anchor: shown.anchor, text: '一处' });
  await outer.move(shown.id, shown.anchor, now.location);
  assert.deepEqual(calls, [{ text: '一处', anchor: '', location: { text: now.location.text } }, [now.id, '', now.location, {}]], '一处的不多带');
});

// ---- 旧版用过一阵 ----

/** 旧版本写过的账：头一处跟到了现在，后几处停在 `was` 里的样子，followed 往前推了。 */
const leftBehind = (was, placedAt) => (ledger) => {
  ledger.threads[0].places = was.threads[0].places;
  if (placedAt === undefined) delete ledger.threads[0].placedAt;
  else ledger.threads[0].placedAt = placedAt;
};
// 十四行一模一样：中间的几行，前后文也一字不差。
const ROWS = `# 清单\n\n${'- 验收：待定\n'.repeat(14)}\n营地、晚餐和篝火。\n`;
/** 说着头一行和第八行，再往前面加两回一样长的一行：第八行原来的地方，这时正好是第六行。只凭字认会认到它。 */
async function behind(t, placedAt = (was) => was.followed, tail = '') {
  const rows = ROWS + tail;
  const env = await desk(t, { text: rows });
  const thread = await env.say([words(rows, '待定', 1), words(rows, '待定', 8)]);
  const was = await env.saved();
  const first = rows.replace('- 验收', '- 营地：定了\n- 验收');
  const final = first.replace('- 营地', '- 带队：有人\n- 营地');
  await env.put(first);
  await env.put(final);
  await env.comments.list(env.id);
  const next = await env.again((one) => one.change(leftBehind(was, placedAt(was))));
  return { env: next, thread, was, rows, first, final, right: [all(final, '待定')[0], all(final, '待定')[7]] };
}

test('旧版用过一阵再换回来：后几处照记录补上，一模一样的几句不认到隔壁；去掉 placedAt 只靠重认，就认错', async (t) => {
  const { env, thread, right, final } = await behind(t);
  assert.deepEqual(starts(await env.get(thread)), right);
  await env.put(`先看这一行。\n${final}`);
  assert.deepEqual(starts(await env.get(thread)), right.map((at) => at + 7), '补过的不再补一遍');
  await env.comments.reply(env.id, thread.id, '好了吗');
  const { threads: [saved], followed } = await env.saved();
  assert.equal(saved.placedAt, followed);
  const lost = await behind(t, () => undefined);
  assert.deepEqual(starts(await lost.env.get(lost.thread)), [lost.right[0], all(final, '待定')[5]], '没记照的是第几版的，只能照字认，认到了前面第二行');
});

test('placedAt 比账新、不是数、记录里已经没有那几版：在账照着的那一版里重新认，认得准的认上，不抛错', async (t) => {
  for (const placedAt of [99, 'x', -1, null, 1.5]) {
    const env = await desk(t);
    const thread = await env.say([words(DOC, '待定'), words(DOC, '营地')]);
    const was = await env.saved();
    const final = `先看这一行。\n${DOC}`;
    await env.put(final);
    await env.comments.list(env.id);
    const next = await env.again((one) => one.change(leftBehind(was, placedAt)));
    assert.deepEqual(starts(await next.get(thread)), [final.indexOf('待定'), final.indexOf('营地')], String(placedAt));
    await next.comments.reply(next.id, thread.id, '好了吗');
    const { threads: [saved], followed } = await next.saved();
    assert.equal(saved.placedAt, followed);
  }
});

test('照的那一版里就没对准的：先在那一版里认一次，再往后走', async (t) => {
  const { env, thread, right } = await behind(t);
  const fresh = await env.again((one) => one.change((ledger) => {
    // 停在头一版，又差着两个字。
    ledger.threads[0].places = [words(ROWS, '待定', 8)];
    ledger.threads[0].places[0].text.start += 2;
    ledger.threads[0].placedAt = 1;
  }));
  assert.deepEqual(starts(await fresh.get(thread)), right);
});

test('没欠着、只是没对准的：打开时每一处都在账照着的那一版里认一次', async (t) => {
  const env = await desk(t);
  const thread = await env.say([words(DOC, '待定', 2), words(DOC, '营地')]);
  const next = await env.again((one) => one.change((ledger) => (ledger.threads[0].places[0].text.start += 2)));
  assert.deepEqual(await next.get(thread), thread);
});

test('补上的只是平移：页面手里的是没补的样子，也要告诉它（rev 往前走）', async (t) => {
  const env = await desk(t);
  const thread = await env.say([words(DOC, '午餐'), words(DOC, '营地')]);
  const was = await env.saved();
  await env.put(`先看这一行。\n${DOC}`);
  await env.comments.reply(env.id, thread.id, '好了吗'); // 平移不写账，说一句才写
  const { rev } = await env.saved();
  const next = await env.again((one) => one.change(leftBehind(was, was.followed)));
  assert.equal((await next.comments.list(next.id)).rev, rev + 1);
});

test('版本记录一时读不了：头一处照旧，后几处接着欠着、写账也不往前推、挪不了；读得了了补上，只补一遍', async (t) => {
  const { env: warm, thread, was, right, final } = await behind(t);
  const warned = t.mock.method(console, 'warn', () => {});
  const listeners = [];
  // 缓冲层照常，只有批注另起一套：它读记录的时候读不了。
  const buffer = Object.assign(Object.create(warm.buffer), { onCommit: (fn) => listeners.push(fn), onRelease() {}, onReplace() {}, publish() {} });
  for (const name of ['version', 'snapshot', 'itemVersions']) buffer[name] = (...args) => warm.buffer[name](...args);
  const env = { ...warm, comments: createComments({ host: warm.mock.host, state: warm.state, buffer }) };
  forgetHistory(env.state, env.id);
  const unread = failRead(env.log, 'EACCES');
  try {
    const { threads: [now] } = await env.comments.list(env.id);
    assert.deepEqual(starts(now), [right[0], was.threads[0].places[0].text.start]);
    assert.equal('placedAt' in now, false);
    await env.comments.reply(env.id, thread.id, '先记一句');
    const { threads: [saved], followed } = await env.saved();
    assert.deepEqual([saved.placedAt, followed > saved.placedAt], [was.followed, true], '欠着的原样写回去');
    await assert.rejects(env.comments.move(env.id, thread.id, '', words(final, '营地'), undefined, undefined, 1), { code: 'conflict' });
    assert.match(warned.mock.calls.map(({ arguments: [line] }) => line).join('\n'), /后几处没补上/);
  } finally {
    unread();
  }
  const { rev } = await env.comments.list(env.id);
  const next = `先看这一行。\n${final}`;
  const format = formatOf(env.name);
  const version = (await warm.buffer.snapshot(env.id)).version;
  listeners[0]({ id: env.id, format, version: version + 1, changes: [{ path: 'text/body', before: { text: final }, after: { text: next } }] });
  const list = await env.comments.list(env.id);
  assert.deepEqual(starts(list.threads[0]), right.map((at) => at + 7));
  assert.ok(list.rev > rev, '页面手里的是没补的，要告诉它');
  await env.comments.reply(env.id, thread.id, '再记一句');
  const { threads: [saved], followed } = await env.saved();
  assert.deepEqual([saved.placedAt, starts(saved)], [followed, right.map((at) => at + 7)]);
});

test('补上了、账却写不成，进程没了：下次照盘上那一份再补，结果一样', async (t) => {
  const { env, thread, right, final } = await behind(t);
  t.mock.method(console, 'warn', () => {});
  const broken = failRename(env.book);
  const next = `先看这一行。\n${final}`;
  await env.put(next);
  assert.deepEqual(starts(await env.get(thread)), right.map((at) => at + 7));
  await env.buffer.flush(env.id);
  await env.buffer.close();
  broken();
  const cold = await desk(t, { from: env });
  assert.deepEqual(starts(await cold.get(thread)), right.map((at) => at + 7));
});

// 正文长到存成了单独的文件，补账要的那几份一份一份读。
const TAIL = `\n${'别的话。'.repeat(1500)}\n`;
/** 那一份正文存在哪个文件里。 */
async function bodyFile(env, text) {
  const dir = join(env.state, 'files', env.id, 'blobs');
  const found = (await readdir(dir)).filter((one) => one.startsWith(sha256(text)));
  assert.equal(found.length, 1, String(found));
  return join(dir, found[0]);
}
for (const [what, placedAt, hurt] of [
  // 照的那一版要认一次：停在哪一版没记对，只在账照着的那一版里认，往后一版都不用走。
  ['照着的那一版', () => 99, async (_t, env, { final }) => failRead(await bodyFile(env, final), 'EACCES')],
  ['走到的那一版', undefined, async (_t, env, { final }) => failRead(await bodyFile(env, final), 'EACCES')],
  // 头一回读到了，走下一版时又要读：这中间让出去过，正好那一次没读成。改后的照样读得到，只凭字认就认到隔壁一行。
  ['走之前的那一版', undefined, async (t, env, { first }) => {
    let clock = 0;
    const jump = t.mock.method(performance, 'now', () => (clock += 60_000)); // 每走一条都让出去一次
    let going = true;
    const squeeze = () => {
      forgetBlobs(); // 让出去的时候别处读了一堆，读过的挤掉了
      if (going) setImmediate(squeeze);
    };
    squeeze();
    const undo = failRead(await bodyFile(env, first), 'EACCES', 3); // 先是账照着的那一版（它接在这一份后面）、走到这一版，再是从这一版往后走
    return Object.assign(() => ((going = false), undo(), jump.mock.restore()), { state: undo.state });
  }],
]) for (const later of ['又来了改动', '又载入一次']) {
  test(`补账时${what}的正文一时读不出：几处和照的是第几版都不动；读得出了、${later}，补到和一直是新版的一样`, async (t) => {
    const warned = t.mock.method(console, 'warn', () => {});
    const made = await behind(t, placedAt, TAIL);
    const { thread, was, right, final } = made;
    let { env } = made;
    const at = placedAt?.() ?? was.followed;
    if (placedAt) env = await env.again((one) => one.change((ledger) => { // 差着两个字
      ledger.threads[0].places = [words(final, '待定', 8)];
      ledger.threads[0].places[0].text.start += 2;
      ledger.threads[0].placedAt = at;
    }));
    const { threads: [{ places: before }] } = await env.saved();
    forgetBlobs();
    forgetHistory(env.state, env.id);
    const undo = await hurt(t, env, made);
    try {
      const now = await env.get(thread);
      assert.ok(undo.state.count > 0, '真拦到了');
      assert.deepEqual([now.location.text.start, now.places], [right[0], before], '头一处照旧，后面的一处都不动');
      await env.comments.reply(env.id, thread.id, '先记一句');
      const { threads: [saved], followed } = await env.saved();
      assert.deepEqual([saved.placedAt, saved.places, followed === at], [at, before, false], '还欠着');
      assert.match(warned.mock.calls.map(({ arguments: [line] }) => line).join('\n'), /后几处没补上/);
    } finally {
      undo();
    }
    if (later === '又载入一次') env = await env.again();
    else await env.put(`先看这一行。\n${final}`);
    const moved = later === '又载入一次' ? 0 : 7;
    assert.deepEqual(starts(await env.get(thread)), right.map((one) => one + moved));
    await env.comments.reply(env.id, thread.id, '再记一句');
    const { threads: [saved], followed } = await env.saved();
    assert.equal(saved.placedAt, followed);
  });
}

test('补账要看现在的内容时读不出来：不论因为什么都不算补齐，读得出了再补', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const first = await desk(t);
  const thread = await first.say([words(DOC, '待定'), words(DOC, '待定', 2)]);
  const env = await first.again((one) => one.change((ledger) => { // 差着两个字
    ledger.threads[0].places[0].text.start += 2;
    ledger.threads[0].placedAt = 99;
    delete ledger.followed;
  }));
  await rm(env.log); // 打开以后版本记录没了：里头找不到它的字，只好看现在的
  forgetHistory(env.state, env.id);
  const { threads: [{ places }] } = await env.saved();
  const { snapshot } = env.buffer;
  const broken = t.mock.method(env.buffer, 'snapshot', () => Promise.reject(new BufferError('bad_file', '读不懂')));
  assert.deepEqual((await env.get(thread)).places, places);
  assert.ok(broken.mock.callCount() > 0);
  broken.mock.restore();
  assert.equal(env.buffer.snapshot, snapshot);
  await env.comments.reply(env.id, thread.id, '先记一句');
  const { threads: [saved] } = await env.saved();
  assert.deepEqual([saved.placedAt, saved.places], [99, places], '还欠着');
  assert.deepEqual(await (await env.again()).get(thread).then((now) => now.places), thread.places);
});

test('补账要的正文真没了、坏了：跳过那一版，照样补完，不一直欠着', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const break_ of [(file) => rm(file), (file) => writeFile(file, '坏了')]) for (const which of ['rows', 'first', 'final']) {
    const made = await behind(t, undefined, TAIL);
    const { env, thread } = made;
    await break_(await bodyFile(env, made[which]));
    forgetBlobs();
    forgetHistory(env.state, env.id);
    await env.comments.list(env.id);
    await env.comments.reply(env.id, thread.id, '好了吗');
    const { threads: [saved], followed } = await env.saved();
    assert.equal(saved.placedAt, followed, which);
  }
});

// ---- 平常跟着走，有正文一时读不出：后几处记成欠着 ----

/** 账停在旧的一版：记录里往后还有两版，账上的位置、followed、placedAt 都是老样子（没经过旧版插件）。 */
async function stale(t) {
  const made = await behind(t, undefined, TAIL);
  const { was } = made;
  const env = await made.env.again((one) => one.change((ledger) => Object.assign(ledger, { threads: was.threads, followed: was.followed })));
  forgetBlobs();
  forgetHistory(env.state, env.id);
  return { ...made, env };
}
/** 挪第二处：欠着的时候不收。 */
const nudge = (env, thread) => env.comments.move(env.id, thread.id, '', thread.places[0], undefined, undefined, 1);
/** 读得出了以后：又来了改动的、又载入一次的，各走一遍；几处和一直读得到的一样。 */
async function caught(env, thread, { right, final }, later) {
  if (later === '又载入一次') env = await env.again();
  else await env.put(`先看这一行。\n${final}`);
  const moved = later === '又载入一次' ? 0 : 7;
  assert.deepEqual(starts(await env.get(thread)), right.map((one) => one + moved));
  await env.comments.reply(env.id, thread.id, '再记一句');
  const { threads: [saved], followed } = await env.saved();
  assert.equal(saved.placedAt, followed, '补上了');
}

for (const hurt of ['rows', 'first']) for (const later of ['又来了改动', '又载入一次']) {
  test(`载入时跟着走，${hurt === 'rows' ? '改前' : '改后'}的正文一时读不出：后一处不动、记成欠着；读得出了、${later}，补到和一直读得到的一样`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    const made = await stale(t);
    const { env, thread, was } = made;
    const before = was.threads[0].places;
    const undo = failRead(await bodyFile(env, made[hurt]), 'EACCES');
    try {
      const now = await env.get(thread);
      assert.ok(undo.state.count > 0, '真拦到了');
      assert.deepEqual(now.places, before, '后一处没动'); // 头一处照原来的做法走，这时可能认到别的行
      await env.comments.reply(env.id, thread.id, '先记一句');
      const { threads: [saved], followed } = await env.saved();
      assert.deepEqual([saved.placedAt, saved.places, followed > was.followed], [was.followed, before, true], '盘上照的还是原来那一版');
    } finally {
      undo();
    }
    await caught(env, thread, made, later);
  });
}

for (const [what, start] of [
  ['版本记录读不了', async (env) => failRead(env.log, 'EACCES')],
  ['对一遍要的正文读不出', null],
]) for (const later of ['又来了改动', '又载入一次']) {
  test(`载入时${what}：后几处欠着、这期间挪不了；读得到了、${later}，补上`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    let made;
    let env;
    let undo;
    if (start) {
      made = await stale(t);
      ({ env } = made);
      undo = await start(env);
    } else {
      // 账照着最新的一版，记的后一处差两个字：打开时要在那一版里认一次。
      made = await behind(t, undefined, TAIL);
      const { final } = made;
      await made.env.comments.list(made.env.id);
      env = await made.env.again((one) => one.change((ledger) => {
        ledger.threads[0].places = [words(final, '待定', 8)];
        ledger.threads[0].places[0].text.start += 2;
        ledger.threads[0].placedAt = ledger.followed;
      }));
      forgetBlobs();
      forgetHistory(env.state, env.id);
      undo = failRead(await bodyFile(env, final), 'EACCES');
    }
    const { thread } = made;
    const { threads: [{ places: before }], followed: at } = await env.saved();
    try {
      const now = await env.get(thread);
      assert.ok(undo.state.count > 0, '真拦到了');
      assert.deepEqual(now.places, before);
      await assert.rejects(nudge(env, now), { code: 'conflict' }, '欠着的挪不了');
      await env.comments.reply(env.id, thread.id, '先记一句');
      const { threads: [saved] } = await env.saved();
      assert.deepEqual([saved.placedAt, saved.places], [at, before], '照原样写回');
    } finally {
      undo();
    }
    await caught(env, thread, made, later);
  });
}

// ---- 后几处欠着的时候交出去 ----

/** 两种读不出来的：账停在旧的一版，载入那一下没读成；读得出了，但还没有新的改动、也没再载入。 */
async function owed(t, hurt) {
  t.mock.method(console, 'warn', () => {});
  const made = await stale(t);
  const { env, thread } = made;
  const undo = failRead(hurt === '版本记录' ? env.log : await bodyFile(env, made.first), 'EACCES');
  try {
    await env.get(thread);
    assert.ok(undo.state.count > 0, '真拦到了');
  } finally {
    undo();
  }
  return made;
}
/** 信里的一处：地址，第几行。 */
const letterLine = (text, v, start) => `notes.md@${v}#text/body[${start}:${start + 2}]「待定」；第 ${text.slice(0, start).split('\n').length} 行`;
const unnumbered = (letter) => rowsIn(letter).map((line) => line.replace(/^ {2}\d+\. /, ''));
for (const [way, hurt, send] of [
  ['直接交', '正文', ({ env, thread }) => env.comments.send(env.id, thread.id, { session: 's1' })],
  ['从队列里交', '正文', async ({ env, thread }) => {
    env.comments.enqueue(env.id, { session: 's1', threads: [thread.id] });
    await env.comments.handout(env.id, { session: 's1' });
  }],
  ['直接交', '版本记录', ({ env, thread }) => env.comments.send(env.id, thread.id, { session: 's1' })],
]) {
  test(`载入时${hurt}读不出、后一处欠着，${way}：送得到，附注和工具照记录补到现在说，不指到隔壁；账还欠着，这一轮只记头一处；补上以后再交几处都记`, async (t) => {
    const made = await owed(t, hurt);
    const { env, thread, right } = made;
    await send(made);
    const [head, second] = unnumbered(await learned(env));
    assert.deepEqual([head, second], right.map((start) => letterLine(made.final, 3, start)), '后一处不指到隔壁那一句');
    const [round] = (await env.saved()).rounds[thread.id];
    assert.deepEqual(['location' in round, 'places' in round], [true, false]);
    const { thread: told } = await env.call('threads', { thread: thread.id });
    assert.deepEqual(told.places.map(placeLine), [head, second], '工具说的和附注里一样');
    assert.equal('placedAt' in told, false);
    // 又来了改动，补上了：这一轮照只有头一处的办。
    await env.put(`先看这一行。\n${made.final}`);
    assert.deepEqual(starts(await env.get(thread)), right.map((one) => one + 7));
    await env.call('reply', { thread: `${thread.id}#1`, text: '改好了', result: 'done' });
    assert.equal('places' in (await env.saved()).rounds[thread.id][0], false);
    await env.comments.reply(env.id, thread.id, '再看看');
    await env.comments.send(env.id, thread.id, { session: 's1' });
    const [, again] = (await env.saved()).rounds[thread.id];
    assert.deepEqual(again.places, (await env.get(thread)).places, '再交一轮几处都记');
    assert.equal(unnumbered(await learned(env))[1], letterLine(await env.now(), 4, right[1] + 7));
  });
}

for (const hurt of ['正文', '版本记录']) test(`后一处欠着、${hurt}这会儿还读不出：说不知道现在在哪，不给地址，也不说没了；照它的第几处来指不收`, async (t) => {
  t.mock.method(console, 'warn', () => {});
  const made = await stale(t);
  const { env, thread, right, final } = made;
  const undo = failRead(hurt === '版本记录' ? env.log : await bodyFile(env, made.first), 'EACCES');
  t.after(undo);
  const { thread: told } = await env.call('threads', { thread: thread.id });
  // 版本记录读不出，账一步也走不了，头一处也不知道；只是有一版的正文读不出，头一处早跟到了现在。
  if (hurt === '正文') assert.equal(said(told.places[0]).line, final.slice(0, right[0]).split('\n').length);
  else assert.equal(told.places[0].at, undefined);
  // 说得出是哪一版的就说出来，和拿当初的地址来问是同一句。
  const why = hurt === '正文' ? '第 2 版的记录已经不在了，或者读不出来，不知道它现在在哪' : '后来的改动没跟上，不知道现在在哪';
  assert.deepEqual(told.places[1], { note: `${why}；上次记的是「待定」`, ...(told.places[1].firstAt ? { firstAt: told.places[1].firstAt } : {}) });
  await assert.rejects(env.call('point', { at: [`${thread.id}:1`, `${thread.id}:2`] }), { code: 'not_found', message: /:[12]：(后来的改动没跟上|第 2 版的记录).*一处都没亮/ });
  if (hurt === '正文') await assert.rejects(env.call('point', { at: told.places[1].firstAt }), { code: 'not_found', message: new RegExp(`^${why}`) });
});

test('信在路上的时候补上了：附注照拼的那一刻写，账和 base 一样照落账那一刻，几处都记；之后别人改了第二处照样说，改了隔壁一模一样的一句不算', async (t) => {
  const made = await owed(t, '正文');
  const { env, thread, right, final } = made;
  const { wake } = env.mock.host;
  t.mock.method(env.mock.host, 'wake', async (...args) => {
    await env.put(`先看这一行。\n${final}`); // 平台还没答，又来了一次改动，欠着的补上了
    assert.deepEqual(starts(await env.get(thread)), right.map((one) => one + 7));
    return wake(...args);
  }, { times: 1 });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal(unnumbered(await learned(env))[1], letterLine(final, 3, right[1]));
  const [round] = (await env.saved()).rounds[thread.id];
  const now = await env.get(thread);
  assert.deepEqual([round.base, round.location, round.places], [(await env.buffer.snapshot(env.id)).version, now.location, now.places]);
  const text = await env.now();
  const [, second] = starts(now);
  const beside = text.indexOf('待定', second + 1);
  await env.put(`${text.slice(0, beside)}改期${text.slice(beside + 2)}`);
  assert.equal(await notice(env, thread.id), undefined, '改的是下面一模一样的一句');
  await env.put((await env.now()).slice(0, second) + '下午三点' + (await env.now()).slice(second + 2));
  assert.deepEqual(nths(await notice(env, thread.id)), [[2, round.base + 2]]);
});

test('欠着的那一处记着已经没了的，照旧写「已经没了」', () => {
  const [head, gone] = [words(DOC, '待定'), words(DOC, '营地')];
  gone.text.lost = true;
  const format = formatOf('a.md');
  const documents = new Map([['text/body', { text: DOC }]]);
  const lines = linesOf(format, { id: 't', location: head, places: [gone] }, { file: 'a.md', v: 1, documents });
  assert.deepEqual(lines.slice(1), [{ note: '原来说的是「营地」', gone: true }]);
});

// ---- 写给助手看的 ----

const CLASSES = 'card rounded-2xl border border-slate-200 bg-white/80 p-6 shadow-lg shadow-slate-900/5';
/** 十二张卡片，字各不一样；标签写得长。 */
const longPage = (extra = '') => `<!doctype html>\n<html><body>\n${Array.from({ length: 12 }, (_, n) => `<div class="${CLASSES}${extra}"><h3>第 ${n + 1} 种走法</h3><p>${'营地、晚餐、篝火和一段沿着溪谷走的步道，带孩子也走得动，'.repeat(3)}</p></div>\n`).join('')}</body></html>\n`;
/** 位置都只能猜（最长的那种说法）的十二处。 */
function guesses() {
  const page = longPage();
  const places = Array.from({ length: 12 }, (_, n) => element(page, 'div', n + 1));
  const changed = page.replaceAll('营地、晚餐', '帐篷、早饭').replaceAll('种走法', '条路线').replaceAll('rounded-2xl', 'rounded-3xl');
  return { page, places: places.map((one) => formatOf('a.html').follow(one, { path: 'text/body', before: { text: page }, after: { text: changed } }).location), documents: new Map([['text/body', { text: changed }]]) };
}
const threadOf = ([location, ...places], body = '一起改') => ({ id: 't-000000000000', anchor: '', label: '「两天一夜」 等几处', location, places, status: 'open', messages: [{ id: 'm-1', author: { kind: 'person' }, text: body }] });
const rowsIn = (letter) => letter.split('\n').filter((line) => /^ {2}\d+\. /.test(line));

test('附注里几处各占一行，次序和存的一样；没了的那一行写「已经没了」', async (t) => {
  const env = await desk(t, { name: 'a.html', text: PAGE });
  const thread = await env.say([element(PAGE, 'div', 1), element(PAGE, 'div', 2), { ...element(PAGE, 'div', 3, { seen: { words: '还剩 3 个名额', trail: [['p', 0, 1]] } }) }], { label: '「两天一夜」 等 3 处' });
  await env.put(PAGE.replace(/<div class="card"><h3>只待一天.*\n/, ''));
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const text = await learned(env);
  assert.match(text, /^- 锚点：这句话说的是 3 处；标签 「两天一夜」$/m);
  const rows = rowsIn(text);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows, [
    '  1. a.html@2#dom/n3「两天一夜营地和晚餐」；位置是照改动推的；第 4 行 <div>',
    '  2. a.html@1#dom/n6「只待一天午餐和步道」；已经没了；原来是 <div>「只待一天午餐和步道」',
    `  3. ${thread.id}:3；是脚本画的「还剩 3 个名额」；装着它的 <div> 在第 5 行`,
  ]);
});

test('附注没有字数上限：十二处各占一行，说不准的给第几处，不给地址', async (t) => {
  const { page, places } = guesses();
  const env = await desk(t, { name: 'a.html', text: page, world: platform() });
  const thread = await env.say(places, { label: '「第 1 种走法」 等 12 处' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const { thread: { messages: [{ pluginNote }] } } = await env.call('threads', { thread: `${thread.id}#1` });
  assert.match(pluginNote, /锚点：这句话说的是 12 处；标签 「第 1 种走法」\n/);
  const rows = rowsIn(pluginNote);
  rows.forEach((row, n) => assert.match(row, new RegExp(`^ {2}${n + 1}\\. ${thread.id}:${n + 1}；说不准，可能是「第 ${n + 1} 种走法.*；第 ${n + 3} 行 <div>$`)));
  assert.equal(rows.length, 12);
});

test('人写得很长、一次交几条带十二处的：聊天里一处位置也不列，截的只是人的话，全文和十二处都在附注里', async (t) => {
  const { page, places } = guesses();
  const env = await desk(t, { name: 'a.html', text: page, world: platform() });
  const threads = [];
  for (const n of [1, 2, 3]) threads.push(await env.say(places, { label: '「第 1 种走法」 等 12 处', text: `第 ${n} 件。${'要紧'.repeat(600)}` }));
  await env.comments.enqueue(env.id, { threads: threads.map((one) => one.id), session: 's1' });
  await env.comments.handout(env.id, { session: 's1' });
  const [{ text: message }] = env.mock.told;
  assert.ok(message.length <= WAKE_LIMIT, String(message.length));
  assert.deepEqual([rowsIn(message).length, message.includes('这句话说的是')], [0, false]);
  for (const [n, one] of threads.entries()) {
    assert.ok(message.includes(`第 ${n + 1} 件。`));
    const { thread } = await env.call('threads', { thread: `${one.id}#1` });
    assert.ok(thread.messages[0].text.endsWith('要紧'.repeat(600)));
    assert.equal(rowsIn(thread.messages[0].pluginNote).length, 12);
  }
});

test('读不出文件现在什么样：说不准的几处照样各占一行，给第几处和原话', () => {
  const { places } = guesses();
  const lines = linesOf(formatOf('a.html'), threadOf(places.slice(0, 2)), { file: 'a.html', v: null });
  assert.deepEqual(lines, [1, 2].map((n) => ({ at: `t-000000000000:${n}`, note: `上次记的是「${quoteOf(places[n - 1].element.words)}」` })));
  assert.match(lines[0].note, /第 1 种走法/);
});

test('头一处没了，后面是一段字：后面的照样跟、照样说', async (t) => {
  const env = await desk(t);
  const gone = await env.say([words(DOC, '营地'), words(DOC, '午餐')]);
  const next = `先看这一行。\n${DOC.replace('营地、晚餐和篝火。\n\n', '')}`;
  await env.put(next);
  const now = await env.get(gone);
  assert.deepEqual([now.location.text.lost, now.places[0].text.start], [true, next.indexOf('午餐')]);
  const answer = await env.edit(['午餐', '晚餐']);
  assert.deepEqual(answer.touchedAnchors.map(({ thread, places, touched }) => [thread, seen(places), touched]), [[gone.id, [['没了', '营地', undefined], ['在', '晚餐', 8]], [2]]]);
  // 全没了，才算这条指着的没了。
  await env.put('# 清单\n');
  await env.comments.send(env.id, gone.id, { session: 's1' });
  const { anchor } = await env.edit(['清单', '单子']).then(async () => {
    await env.call('read', {}, TEXT_KIND);
    return env.call('write', { item: gone.id, edits: [{ old: '单子', new: '清单' }] }, TEXT_KIND);
  });
  assert.deepEqual(anchor.places.map(({ gone: lost }) => lost), [true, true]);
});

for (const [name, text, places, [old, next], line] of [
  ['notes.md', DOC, [words(DOC, '营地'), words(DOC, '午餐')], ['午餐', '晚饭'], 9],
  ['a.html', PAGE, [element(PAGE, 'div', 1), element(PAGE, 'div', 2)], ['午餐和步道', '晚饭和步道'], 5],
]) test(`助手写到了第二处：自己这条、别的一条都说得对；读这一条时的提示也认第二处（${name}）`, async (t) => {
  const before = await desk(t, { name, text });
  const [own, other] = [await before.say(places), await before.say(places)];
  await before.comments.send(before.id, own.id, { session: 's1' });
  const env = await before.again();
  const theirs = old.replace('餐', '后餐');
  await env.put(text.replace(old, theirs)); // 别人先碰了第二处
  const { anchorNotice } = await env.call('threads', { thread: own.id });
  assert.equal(anchorNotice.total, 1, '第二处被别人改过');
  assert.deepEqual(anchorNotice.places, [{ place: 2, path: 'text/body', version: 2, actor: 'person', op: 'edited' }]);
  await env.call('read', {}, TEXT_KIND);
  const answer = await env.call('write', { item: own.id, edits: [{ old: theirs, new: next }] }, TEXT_KIND);
  assert.deepEqual(answer.anchor.places.map((one) => said(one).line), [name === 'notes.md' ? 7 : 4, line]);
  assert.deepEqual(answer.anchor.touched, [2], '头一处没动');
  const [touched, ...more] = answer.touchedAnchors;
  assert.deepEqual([more.length, touched.thread, touched.touched, touched.places], [0, other.id, [2], answer.anchor.places.map(({ at, ...one }) => ({ at: at.replace(own.id, other.id), ...one }))], '一条批注只列一次');
  // 头一处删了、第二处还在：不说这条没了。
  await env.call('read', {}, TEXT_KIND);
  const cut = name === 'notes.md' ? '营地、晚餐和篝火。\n\n' : text.split('\n')[3] + '\n';
  const after = await env.call('write', { item: own.id, edits: [{ old: cut, new: '' }] }, TEXT_KIND);
  assert.deepEqual(after.anchor.places.map(({ gone = false }) => gone), [true, false]);
  assert.deepEqual(after.touchedAnchors.map(({ thread, places: all }) => [thread, all.map(({ gone = false }) => gone)]), [[other.id, [true, false]]]);
});

// ---- 交出以后别人改了哪一处 ----

const LINES = '# 清单\n\n第一样：苹果。\n\n第二样：香蕉。\n\n第三样：樱桃。\n';
const FRUIT = ['苹果', '香蕉', '樱桃'];
const fruit = (text = LINES) => FRUIT.map((one) => words(text, one));
/** 会话 `session` 读这一条时的提示；没有是 undefined。 */
const notice = async (env, thread, session = 's1') => (await env.call('threads', { thread }, ARTIFACT_KIND, session)).anchorNotice;
const nths = (told) => told?.places?.map(({ place, version, session }) => [place, version, ...(session ? [session] : [])]);
const swap = async (env, old, next, actor) => env.put((await env.now()).replace(old, next), actor);

test('直接交出：这一刻的几处都记在这一轮上，之后挪了也照当时的往后跟；别人改了第几处就说第几处，自己改的不算', async (t) => {
  const env = await desk(t, { text: LINES });
  const thread = await env.say(fruit());
  await swap(env, '# 清单\n', '# 清单\n\n前面多一行。\n'); // 交出之前挪过
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const [round] = (await env.saved()).rounds[thread.id];
  const now = await env.get(thread);
  assert.deepEqual([round.base, round.location, round.places], [2, now.location, now.places]);
  assert.equal(await notice(env, thread.id), undefined);
  await swap(env, '前面多一行', '前面多了很长很长的一行');
  assert.equal(await notice(env, thread.id), undefined, '只是平移');
  await swap(env, '樱桃', '樱小桃');
  const told = await notice(env, `${thread.id}#1`);
  assert.deepEqual(nths(told), [[3, 4]]);
  assert.equal(told.message, `条目 ${thread.id}#1 的批注说着 3 处。自这一条交出时的版本 2 以来，第 3 处被别人改过（最近一次的版本和是谁见 places）。改之前先读最新的内容；要看改了什么，用 coda-artifacts_artifact_compare 比较版本 2 和现在。`);
  await env.edit(['香蕉', '芭蕉']); // 这个会话自己改的
  assert.deepEqual(nths(await notice(env, thread.id)), [[3, 4]]);
  assert.deepEqual(nths(await notice(env, thread.id, 's2')), [[2, 5, 's1'], [3, 4]], '别的会话看，它改的也是别人改的');
  const { read: _read, ...kept } = (await env.saved()).rounds[thread.id][0];
  assert.deepEqual(kept, round, '一轮上记的不跟着改');
});

test('别人删掉一处、改了另一处：没了的说「已经没了」、那一项带 gone，改过的照旧说改过', async (t) => {
  const env = await desk(t, { text: LINES });
  const thread = await env.say(fruit());
  await env.comments.send(env.id, thread.id, { session: 's1' });
  await swap(env, '香蕉', '');
  await swap(env, '樱桃', '樱小桃');
  const told = await notice(env, thread.id);
  assert.deepEqual(told.places.map(({ place, gone, rough }) => [place, gone, rough]), [[2, true, undefined], [3, undefined, undefined]]);
  assert.equal(told.message, `条目 ${thread.id}#1 的批注说着 3 处。自这一条交出时的版本 1 以来，第 2 处已经没了；第 3 处被别人改过（最近一次的版本和是谁见 places）。改之前先读最新的内容；要看改了什么，用 coda-artifacts_artifact_compare 比较版本 1 和现在。`);
  const { thread: read } = await env.call('threads', { thread: thread.id });
  assert.deepEqual(read.places.map(({ gone }) => gone === true), [false, true, false], '和读批注说的是同一个答案');
});

test('会话拿着编号来认收到：几处记的是认下的那一刻，之后别人改了第二处照样说', async (t) => {
  const world = platform({ answers: () => 'lost' });
  const env = await desk(t, { text: LINES, world });
  const thread = await env.say(fruit());
  await assert.rejects(env.comments.send(env.id, thread.id, { session: 's1' }), { noEcho: true });
  assert.equal((await env.saved()).rounds, undefined, '没听到回音的不记');
  await swap(env, '# 清单\n', '# 清单\n\n前面多一行。\n');
  assert.equal(await notice(env, `${thread.id}#1`), undefined);
  const [round] = (await env.saved()).rounds[thread.id];
  const now = await env.get(thread);
  assert.deepEqual([round.base, round.letters.map(({ to }) => to), round.location, round.places], [2, ['s1'], now.location, now.places]);
  await swap(env, '香蕉', '香小蕉');
  assert.deepEqual(nths(await notice(env, `${thread.id}#1`)), [[2, 3]]);
});

for (const between of [false, true]) test(`交给甲没听到回音、改交了乙，其实两边都收到：各自看到的第二处被改过都对${between ? '（两次交出之间文件变过）' : ''}`, async (t) => {
  const world = platform({ answers: (_, { session }) => (session === 's1' ? 'lost' : 'ok') });
  const env = await desk(t, { text: LINES, world });
  const thread = await env.say(fruit());
  const item = `${thread.id}#1`;
  await assert.rejects(env.comments.send(env.id, thread.id, { session: 's1', to: 's1' }), { noEcho: true });
  if (between) await swap(env, '# 清单\n', '# 清单\n\n前面多一行。\n');
  const base = between ? 2 : 1;
  await env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  const [round] = (await env.saved()).rounds[thread.id];
  assert.deepEqual([round.base, round.places], [base, (await env.get(thread)).places]);
  await swap(env, '香蕉', '香小蕉'); // 人改了第二处，甲这时才来
  assert.deepEqual(nths(await notice(env, item, 's1')), [[2, base + 1]]);
  assert.deepEqual(nths(await notice(env, item, 's2')), [[2, base + 1]]);
  const [after, ...more] = (await env.saved()).rounds[thread.id];
  assert.deepEqual([more.length, after.letters.map(({ to }) => to)], [0, ['s2', 's1']], '还是同一轮，多记一封');
  assert.deepEqual([after.base, after.location, after.places], [round.base, round.location, round.places], '后来认下的不改这一轮记着的');
  await env.edit(['樱桃', '樱小桃']); // 甲改了第三处
  assert.deepEqual(nths(await notice(env, item, 's1')), [[2, base + 1]]);
  assert.deepEqual(nths(await notice(env, item, 's2')), [[2, base + 1], [3, base + 2, 's1']]);
});

test('旧版本记的轮次没有后几处：照只有头一处的办，不报错、不补；只说一处的，账上和提示一字不变', async (t) => {
  const before = await desk(t, { text: LINES });
  const [many, one] = [await before.say(fruit()), await before.say(fruit().slice(0, 1))];
  for (const { id } of [many, one]) await before.comments.send(before.id, id, { session: 's1' });
  assert.deepEqual(Object.keys((await before.saved()).rounds[one.id][0]), ['round', 'base', 'letters', 'end', 'location']);
  const env = await before.again((it) => it.change((ledger) => delete ledger.rounds[many.id][0].places));
  await swap(env, '香蕉', '香小蕉');
  assert.equal(await notice(env, many.id), undefined);
  await swap(env, '苹果', '苹小果');
  const told = await notice(env, one.id);
  assert.deepEqual({ ...told, message: undefined }, { message: undefined, item: `${one.id}#1`, base: 1, changed: [{ path: 'text/body', version: 3, actor: 'person', op: 'edited' }], total: 1 });
  assert.equal(told.message, `条目 ${one.id}#1 的批注锚着的内容，自这一条交出时的版本 1 以来被别人改过（1 处，最近一次的版本和是谁见 changed）。改之前先读最新的内容；要看改了什么，用 coda-artifacts_artifact_compare 比较版本 1 和现在。`);
  assert.deepEqual(await notice(env, many.id), { ...told, item: `${many.id}#1`, message: told.message.replace(one.id, many.id) });
  assert.equal('places' in (await env.saved()).rounds[many.id][0], false);
});

/** 页面空白处的一个点，不跟着内容挪。 */
const blank = (y) => ({ whole: true, view: { empty: true, at: [0.5, y], of: [800, 600], wide: 800 } });

test('有一处不知道出自哪段源码：那一处说说不准，别的照样逐处说；头一处不会挪也一样都记', async (t) => {
  const env = await desk(t, { name: 'a.html', text: PAGE });
  const drawn = element(PAGE, 'div', 3, { seen: { words: '脚本画的一行', trail: [['li', 0, 1]] } });
  const thread = await env.say([blank(0.5), element(PAGE, 'div', 1), element(PAGE, 'div', 2), drawn]);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal((await env.saved()).rounds[thread.id][0].places.length, 3);
  await swap(env, '午餐', '晚饭');
  const told = await notice(env, thread.id);
  assert.deepEqual(told.places.map(({ place, rough }) => [place, rough]), [[1, true], [3, undefined], [4, true]]);
  assert.match(told.message, /第 3 处被别人改过；第 1、4 处说不准，只知道所在的文件被别人改过（/);
});

test('几处都不会跟着内容挪：和只说一处时一样，这一轮上不记位置；提醒照样说着几处', async (t) => {
  const env = await desk(t, { name: 'a.html', text: PAGE });
  const [many, one] = [await env.say([blank(0.5), blank(0.8)]), await env.say([blank(0.5)])];
  for (const { id } of [many, one]) await env.comments.send(env.id, id, { session: 's1' });
  const { rounds } = await env.saved();
  for (const { id } of [many, one]) assert.deepEqual(Object.keys(rounds[id][0]), ['round', 'base', 'letters', 'end']);
  await swap(env, '午餐', '晚饭');
  assert.deepEqual((await notice(env, many.id)).places.map(({ place, rough }) => [place, rough]), [[1, true], [2, true]]);
});

test('交出以后人把指着空白的那一处拖到几个字上：这一轮照交出时的说说不准，别的照样逐处说', async (t) => {
  const env = await desk(t, { name: 'a.html', text: PAGE });
  const thread = await env.say([blank(0.5), words(PAGE, '营地和晚餐'), words(PAGE, '午餐和步道')]);
  await env.comments.send(env.id, thread.id, { session: 's1' });
  await env.comments.move(env.id, thread.id, '', words(PAGE, '周末去露营'), undefined, undefined, 0);
  await swap(env, '营地和晚餐', '营地和夜宵');
  assert.deepEqual((await notice(env, thread.id)).places.map(({ place, rough }) => [place, rough]), [[1, true], [2, undefined]]);
});

test('有一版的内容读不出来：几处都说说不准，不漏提醒，也不咬定是哪一处', async (t) => {
  const env = await desk(t, { text: `${LINES}\n${'别的话。'.repeat(1500)}\n` });
  const thread = await env.say(fruit(await env.now()));
  await env.comments.send(env.id, thread.id, { session: 's1' });
  await swap(env, '香蕉', '香小蕉');
  await rm(join(env.state, 'files', env.id, 'blobs'), { recursive: true });
  const told = await notice(env, thread.id);
  assert.deepEqual(told.places.map(({ place, rough }) => [place, rough]), [[1, true], [2, true], [3, true]]);
  assert.match(told.message, /以来，第 1、2、3 处说不准，只知道所在的文件被别人改过（/);
});

test('列表和读一条：几处都说得出来，没了的标出来、占着位；账里的位置、画面上的锚不给；回复、关掉的回答也一样', async (t) => {
  const env = await desk(t);
  const thread = await env.say([words(DOC, '待定', 2), words(DOC, '营地'), words(DOC, '午餐')]);
  await env.say([words(DOC, '篝火')]);
  await env.put(DOC.replace('营地、晚餐和篝火。\n\n', ''));
  const { threads: [many, one] } = await env.call('threads');
  const lines = [['在', '待定', 4], ['没了', '营地', undefined], ['在', '午餐', 7]];
  assert.deepEqual([seen(many.places), many.places[1].at.startsWith('notes.md@1#')], [lines, true], '没了的给当初的地址');
  assert.equal(one.places.length, 1);
  const fine = ({ thread: told }) => {
    assert.deepEqual(seen(told.places), lines);
    for (const key of ['placedAt', 'location', 'anchor', 'first']) assert.equal(key in told, false, key);
  };
  fine(await env.call('threads', { thread: thread.id }));
  fine(await env.call('reply', { thread: thread.id, text: '在改' }));
  fine(await env.call('reply', { thread: thread.id, text: '改好了', result: 'done' }));
  fine(await env.call('resolve', { thread: thread.id }));
});

test('助手一次给几段：一段一处；给 30 段标前 12 处，回答里说清', async (t) => {
  const rows = Array.from({ length: 30 }, (_, n) => `第 ${n + 1} 件事要定`);
  for (const [name, text] of [['notes.md', `# 清单\n\n${rows.join('\n\n')}\n`], ['a.html', `<!doctype html>\n<html><body>\n${rows.map((row) => `<p>${row}</p>\n`).join('')}</body></html>\n`]]) {
    const env = await desk(t, { name, text });
    const panel = { title: '调一调', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 1, step: 0.1, value: 0 }], compute: '() => []' };
    const few = await env.call('propose', { at: rows.slice(0, 3), ...panel });
    assert.equal('message' in few, false);
    const many = await env.call('propose', { at: rows, ...panel });
    assert.match(many.message, /一共给了 30 处.*前 12 处/);
    const asked = await env.call('point', { at: rows, say: '这样行吗', choices: ['行', '不行'] });
    assert.match(asked.message, /一共给了 30 处.*前 12 处/);
    assert.doesNotMatch((await env.call('point', { at: rows.slice(0, 2), say: '那这样呢', choices: ['行', '不行'] })).message, /一共给了/);
    const list = (await env.comments.list(env.id)).threads;
    assert.deepEqual(list.map(({ places = [] }) => places.length + 1), [3, 12, 12, 2]);
    assert.match(list[1].label, /等 30 处/);
    const one = await env.call('propose', { at: rows[0], ...panel });
    assert.equal('places' in await env.comments.thread(env.id, one.thread), false);
  }
});

test('焦点：选着几处的逐处说；十二处太长时从后面截短、带上一共几处，不会变成「不知道选着什么」', async (t) => {
  const page = `<!doctype html>\n<html><body>\n${Array.from({ length: 12 }, (_, n) => `<p>${n}${'营地、晚餐、篝火和一段沿着溪谷走的步道，带孩子也走得动，'.repeat(40)}</p>\n`).join('')}</body></html>\n`;
  const env = await desk(t, { name: 'a.html', text: page });
  const [head, ...places] = Array.from({ length: 12 }, (_, n) => element(page, 'p', n + 1));
  const report = async (selected) => {
    const response = await request(env.handler, 'POST', `/files/${env.id}/focus`, { view: 'v-1', n: (report.n = (report.n ?? 0) + 1), session: 's1', visible: true, idle: 0, version: 1, seeing: { from: 1, to: 3 }, selected });
    assert.equal(response.status, 200);
    return (await env.call('focus')).open[0].selected;
  };
  const two = await report({ ...head, places: places.slice(0, 1) });
  assert.deepEqual([two.places.map((one) => said(one).line), 'total' in two], [[3, 4], false]);
  assert.deepEqual((await report(head)).places, two.places.slice(0, 1));
  const raw = { seeing: { from: 1, to: 3 }, selected: { ...head, places } };
  assert.ok(JSON.stringify(raw).length > 16_384, '真的超了');
  const { selected } = fitted(raw);
  assert.ok(JSON.stringify(fitted(raw)).length <= 16_384);
  const cut = await report(selected);
  assert.equal(cut.total, 12);
  assert.ok(cut.places.length > 1 && cut.places.length < 12);
  assert.equal(cut.unknown, undefined);
  const small = { seeing: null, selected: { ...head, places: places.slice(0, 2) } };
  assert.equal(fitted(small), small);
});

test('接着用要认的指纹：几处跟着内容挪了不算有人动过，人拖了其中一处算', async (t) => {
  const env = await desk(t);
  const thread = await env.say([words(DOC, '午餐'), words(DOC, '待定', 2)]);
  const format = formatOf(env.name);
  const before = printOf(await env.saved(), format);
  await env.put(`先看这一行。\n${DOC.replace('待定', '已定')}`);
  await env.comments.list(env.id);
  const moved = await env.saved();
  assert.equal(printOf(moved, format), before);
  assert.notDeepEqual(moved.threads[0].places, thread.places);
  await env.comments.move(env.id, thread.id, '', words(await env.now(), '营地'), undefined, undefined, 1);
  assert.notEqual(printOf(await env.saved(), format), before);
});

test('网页空着的地方：处理它的写入照样说它在哪；别处的改动不算碰到它（光知道文件变了）', async (t) => {
  const env = await desk(t, { name: 'a.html', text: PAGE });
  const spot = await env.say([blank(0.5)]);
  const far = await env.edit(['午餐', '晚饭']);
  assert.deepEqual([far.written, 'touchedAnchors' in far, 'anchor' in far], [true, false, false]);
  await env.comments.send(env.id, spot.id, { session: 's1' });
  const done = await env.call('write', { item: `${spot.id}#1`, edits: [{ old: '步道', new: '山路' }] }, TEXT_KIND);
  assert.deepEqual([done.written, done.anchor.places.map(({ at }) => at)], [true, [`${spot.id}:1`]]);
});
