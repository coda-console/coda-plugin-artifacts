// 批注（plugin/lib/comments.mjs）：按文件存进状态目录、原子写入、改动推事件；人的操作；发给 agent（tell、投递记录、agent 状态）；投递文字的格式和长度。
import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, readdir, readFile, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { elementText } from '../plugin/lib/formats/board-elements.mjs';
import { askText, createComments, deliveryText, MAX_ASK_BYTES, TELL_LIMIT } from '../plugin/lib/comments.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { deliveryRows } from '../plugin/view/host/delivery-state.mjs';
import { mockCoda, readEvents, readJson, readLines, request, setup, tempDir, toolName, waitFor, workspaceOf } from './support/mock-coda.mjs';

async function start(t, { tell } = {}) {
  const env = await setup();
  const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace) }, ...(tell ? { tell } : {}) });
  const buffer = createBuffer({ host: mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: mock.host, state: env.state, buffer });
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  return { ...env, mock, buffer, comments, id, handler: filesHandler(buffer, comments) };
}

const onElement = (id, text) => ({ anchor: `#wb-${id} > wx50005000:nth-of-type(1)`, label: `Shape "${id}"`, location: { x: 1, y: 2, ids: [id] }, text });
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('按文件存：files/<编号>/comments.json，rev 每改一次加一；两个文件互不相干；重启后从盘上读回', async (t) => {
  const { comments, id, state, workspace, buffer, mock } = await start(t);
  await copyFile(join(workspace, 'board.board.json'), join(workspace, 'other.board.json'));
  const other = (await buffer.open({ session: 's1', path: 'other.board.json' })).id;
  assert.notEqual(other, id);
  const created = await comments.create(id, onElement('e3', '这里改成红色'));
  assert.match(created.id, /^t-[0-9a-f]{12}$/);
  assert.equal(created.status, 'open');
  assert.deepEqual(created.messages.map((m) => [m.author.kind, m.text]), [['person', '这里改成红色']]);
  await comments.reply(id, created.id, '再加个边框');
  await comments.create(other, onElement('e4', '另一块白板'));
  const saved = await readJson(join(state, 'files', id, 'comments.json'));
  assert.equal(saved.rev, 2);
  assert.deepEqual(saved.threads.map((thread) => thread.messages.length), [2]);
  assert.equal((await readJson(join(state, 'files', other, 'comments.json'))).threads[0].messages[0].text, '另一块白板');
  const again = createComments({ host: mock.host, state, buffer });
  assert.deepEqual(await again.list(id), await comments.list(id));
  await assert.rejects(comments.list('000000000000000000000000'), { code: 'not_found' });
});

test('批注一条只说一处：带 places 的 create 不收，一条也不存', async (t) => {
  const { comments, id } = await start(t);
  const places = [{ anchor: '#wb-e4 > wx50005000:nth-of-type(1)' }];
  await assert.rejects(comments.create(id, { ...onElement('e3', '这两样'), places }), { code: 'invalid' });
  assert.deepEqual((await comments.list(id)).threads, []);
});

test('原子写入：并发改动排成一队，同时读的一方只读到完整的 JSON，写完不留临时文件', async (t) => {
  const { comments, id, state } = await start(t);
  const path = join(state, 'files', id, 'comments.json');
  let reading = true;
  let reads = 0;
  const reader = (async () => {
    while (reading) {
      const text = await readFile(path, 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
      if (text !== null) {
        JSON.parse(text); // 半截的文件会在这里抛错
        reads += 1;
      }
    }
  })();
  await Promise.all(Array.from({ length: 20 }, (_, n) => comments.create(id, onElement('e3', `第 ${n} 条`))));
  reading = false;
  await reader;
  const saved = await readJson(path);
  assert.equal(saved.rev, 20);
  assert.equal(saved.threads.length, 20);
  assert.ok(reads > 0);
  assert.deepEqual((await readdir(join(state, 'files', id))).filter((name) => name.includes('comments')), ['comments.json']);
});

test('人的操作：回复、改、表情、已处理、移动（from 对不上是 conflict）、删；改动推 comments 事件；不合法的拒绝且不改盘', async (t) => {
  const { comments, id, state, handler } = await start(t);
  const controller = new AbortController();
  const stream = readEvents(await request(handler, 'GET', `/files/${id}/events`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  const thread = await comments.create(id, onElement('e3', '第一条'));
  const replied = await comments.reply(id, thread.id, '第二条', { to: ['agent'] });
  const second = replied.messages[1];
  assert.deepEqual(second.to, ['agent']);
  const edited = await comments.edit(id, thread.id, second.id, '第二条（改）');
  assert.equal(edited.messages[1].text, '第二条（改）');
  assert.ok(edited.messages[1].editedAt);
  assert.equal(edited.messages[1].to, undefined);
  assert.deepEqual((await comments.react(id, thread.id, second.id, '👍', true)).messages[1].reactions, [{ emoji: '👍', authors: [{ kind: 'person', name: '我' }] }]);
  const resolved = await comments.setResolved(id, thread.id, true);
  assert.deepEqual([resolved.status, resolved.resolvedBy.kind], ['resolved', 'person']);
  assert.equal((await comments.setResolved(id, thread.id, false)).resolvedBy, undefined);
  const moved = await comments.move(id, thread.id, '#wb-e4 > wx50005000:nth-of-type(1)', { ids: ['e4'] }, thread.anchor);
  assert.deepEqual(moved.location, { ids: ['e4'] });
  await assert.rejects(comments.move(id, thread.id, 'x', undefined, thread.anchor), { code: 'conflict' });
  await comments.remove(id, thread.id, second.id);
  assert.equal((await comments.thread(id, thread.id)).messages.length, 1);
  const rev = (await comments.list(id)).rev;
  await assert.rejects(comments.reply(id, thread.id, '   '), { code: 'invalid' });
  await assert.rejects(comments.reply(id, thread.id, 'x'.repeat(4097)), { code: 'invalid' });
  await assert.rejects(comments.reply(id, 't-nothere', '有'), { code: 'not_found' });
  assert.equal((await readJson(join(state, 'files', id, 'comments.json'))).rev, rev);
  await comments.remove(id, thread.id);
  assert.deepEqual((await comments.list(id)).threads, []);
  // 每次改动一条 comments 事件，rev 依次加一。
  await waitFor(() => stream.events.filter((event) => event.type === 'comments').length === rev + 1, 'comments 事件');
  assert.deepEqual(stream.events.filter((event) => event.type === 'comments').map((event) => event.rev), Array.from({ length: rev + 1 }, (_, n) => n + 1));
});

test('发给 agent：tell 到给出的会话，线程变成 delivered，投递记一行；没送到（归档、出错）抛 unavailable，线程不变、也记一行', async (t) => {
  let answer = { told: true };
  const { comments, id, state, mock } = await start(t, { tell: () => (answer instanceof Error ? Promise.reject(answer) : answer) });
  const thread = await comments.create(id, onElement('e3', '把它改成红色'));
  const sent = await comments.send(id, thread.id, { session: 's1' });
  assert.deepEqual(sent.agent, { status: 'delivered' });
  assert.equal(mock.told.length, 1);
  assert.equal(mock.told[0].session, 's1');
  assert.ok(mock.told[0].text.includes(thread.id));
  answer = { told: false };
  const second = await comments.create(id, onElement('e4', '归档了'));
  await assert.rejects(comments.send(id, second.id, { session: 's1' }), { code: 'unavailable' });
  answer = new Error('插件在这个目录不生效');
  await assert.rejects(comments.send(id, second.id, { session: 's1' }), { code: 'unavailable', message: /不生效/ });
  assert.equal((await comments.thread(id, second.id)).agent, undefined);
  await assert.rejects(comments.send(id, second.id, {}), { code: 'invalid' });
  const deliveries = await readLines(join(state, 'files', id, 'deliveries.jsonl'));
  assert.deepEqual(deliveries.map((entry) => [entry.thread, entry.result]), [[thread.id, 'told'], [second.id, 'not_told'], [second.id, 'failed']]);
  for (const entry of deliveries) {
    assert.deepEqual([entry.file, entry.kind, entry.to, entry.by], [id, 'comment', 's1', { actor: 'person', session: 's1' }]);
    assert.ok(Date.parse(entry.at));
  }
  assert.equal(deliveries[2].message, '插件在这个目录不生效');
  answer = { told: true };
  await comments.ask(id, { session: 's1', request: { text: '把三个框排整齐', context: { selection: ['e3', 'e4'] } } });
  assert.match(mock.told.at(-1).text, /^\[Coda Artifacts 请求\][\s\S]*文件：board\.board\.json[\s\S]*把三个框排整齐[\s\S]*"e3"/);
  assert.equal((await readLines(join(state, 'files', id, 'deliveries.jsonl'))).at(-1).kind, 'ask');
});

// 一封只有一条的信（现在「发给助手」交出的就是这样的信）。
const LETTER = 'l-0123456789ab';
const letterOf = (path, thread, documents, extra = {}) => deliveryText({ letter: LETTER, items: [{ item: `${thread.id}#1`, path, thread, documents, format: boardFormat }], toolName, ...extra });

test('投递文字（一封一条的信）：标记行、信的编号和条数、约定、怎么改白板、条目编号、文件、锚点（元素编号和简短描述）、批注原文，不超过 4000 字', () => {
  const documents = new Map([['elements/e3', { type: 'shape', x: 0, y: 0, w: 10, h: 10, text: '文件\n（数据库）' }]]);
  const thread = { id: 't-abc', anchor: '#wb-e3', label: 'Shape "文件"', detail: '数据流里左边那个框', location: { ids: ['e3', 'e99'] }, messages: [
    { author: { kind: 'person', name: '我' }, text: '改成红色' },
    { author: { kind: 'agent', name: 'Agent' }, text: '好的' },
  ] };
  const text = letterOf('docs/plan.board.json', thread, documents);
  assert.equal(text, [
    '[Coda Artifacts 批注] 有人在白板上给你留了批注，请处理后用插件工具回复。',
    `信：${LETTER}，共 1 条。`,
    '约定：',
    '1. 先把整封信看完再动手。',
    '2. 按条处理：改文件时，写入工具的 item 填这条的条目编号。',
    '3. 每条做完，用 coda-artifacts_artifact_reply 回报：file 填这条的文件，thread 填同一个条目编号，result 填 done；做不成填 failed，text 写明原因。',
    '4. 只有人明确要求关闭线程时，才用 coda-artifacts_artifact_resolve。',
    '例（第 1 条）：item 填 t-abc#1；回报时 thread 填 t-abc#1，result 填 done。',
    '要改白板：改元素前先用 coda-artifacts_artifact_read 带上 ids 取完整内容和 hash（摘要里的文字是截断的），再 coda-artifacts_artifact_write，改、删已有元素时带 ifMatch。',
    '人说不准数值、想自己调时，可以用 coda-artifacts_artifact_propose 给一块能调的面板（写法见技能 board 的 references/tweak-panel.md）。',
    '第 1 条',
    '条目：t-abc#1',
    '文件：docs/plan.board.json',
    '锚点：元素 e3（shape：“文件 （数据库）”）、e99（已删除）；标签 Shape "文件"；数据流里左边那个框',
    '批注原文：',
    '人：改成红色',
    'agent：好的',
  ].join('\n'));
  assert.ok(text.length <= TELL_LIMIT);
  assert.equal(text.split('\n')[0].startsWith('[Coda Artifacts 批注]'), true, '标记在行首');
  assert.match(letterOf('a.board.json', { ...thread, anchor: '', location: {} }, documents), /锚点：整块白板/);
  assert.match(letterOf('a.board.json', { ...thread, location: { x: 1, y: 2 } }, documents), /锚点：白板上的一处位置/);
});

test('投递文字按 N 条拼：信里写总条数，每条一段（序号、条目编号、文件、锚点、批注原文），工具名都经适配层；太长时几条平分剩下的字数', () => {
  const thread = (id, label, char) => ({ id, anchor: '', label, location: {}, messages: [{ author: { kind: 'person', name: '我' }, text: `${char}`.repeat(3000) }] });
  const items = [
    { item: 't-a#1', path: 'a.board.json', thread: thread('t-a', 'Whole board', 'a'), documents: new Map(), format: boardFormat },
    { item: 't-b#3', path: 'docs/b.board.json', thread: thread('t-b', 'Whole board', 'b'), documents: new Map(), format: boardFormat },
  ];
  const text = deliveryText({ letter: LETTER, items, toolName });
  assert.ok(text.length <= TELL_LIMIT, `${text.length} 字`);
  assert.match(text, new RegExp(`信：${LETTER}，共 2 条。`));
  for (const part of ['第 1 条\n条目：t-a#1\n文件：a.board.json', '第 2 条\n条目：t-b#3\n文件：docs/b.board.json']) assert.ok(text.includes(part), part);
  assert.equal(text.split('批注太长，这里截断了').length, 3, '每条各自截断，各写明读全文用的工具');
  const bodies = text.split('批注原文：\n').slice(1).map((part) => part.split('…（批注太长')[0]);
  assert.ok(Math.abs(bodies[0].length - bodies[1].length) <= 3, '平分');
  // 不太长时不截断，两条之间空一行。
  const short = deliveryText({ letter: LETTER, items: items.map((one) => ({ ...one, thread: { ...one.thread, messages: [{ author: { kind: 'person' }, text: '短' }] } })), toolName });
  assert.match(short, /人：短\n\n第 2 条\n/);
  assert.doesNotMatch(short, /批注太长/);
});

test('元素上看得到的文字按 OA 的类型取；投递文字的锚点用同一套取法', () => {
  const cases = [
    [{ type: 'note', text: '便签' }, '便签'],
    [{ type: 'arrow', from: 'e1', to: 'e2', label: '写回' }, '写回'],
    [{ type: 'arrow', from: 'e1', to: 'e2' }, ''],
    [{ type: 'link', url: 'https://example.com', title: 'OA 仓库' }, 'OA 仓库'],
    [{ type: 'sticker', glyph: '👍' }, '👍'],
    [{ type: 'table', cols: { b: { at: 2 }, a: { at: 1 } }, rows: { r2: { at: 2, a: '外壳', b: '文件' }, r1: { at: 1, a: '层', b: '职责' } } }, '层, 职责'],
    [{ type: 'image', src: 'x.png', alt: '不显示' }, ''],
    [{ type: 'html', html: '<p>嵌入</p>', title: '不显示' }, ''],
  ];
  for (const [element, text] of cases) assert.equal(elementText(element), text, element.type);
  const thread = { id: 't-1', anchor: '#wb-e6', label: 'Arrow', location: { ids: ['e6', 'e7'] }, messages: [{ author: { kind: 'person', name: '我' }, text: '看看' }] };
  const documents = new Map([['elements/e6', { type: 'arrow', from: 'e1', to: 'e2', label: '写回' }], ['elements/e7', { type: 'link', x: 0, y: 0, href: 'https://example.com', title: 'x'.repeat(60) }]]);
  assert.equal(letterOf('a.board.json', thread, documents).split('\n').find((line) => line.startsWith('锚点：')), `锚点：元素 e6（arrow：“写回”）、e7（link：“${'x'.repeat(39)}…”）；标签 Arrow`);
});

test('投递文字太长：截断批注原文，写明用哪个工具读全文，各项和回复工具仍在，不超过 4000 字、不拆开代理对', () => {
  const long = (char) => ({ author: { kind: 'person', name: '我' }, text: char.repeat(1500) });
  const thread = { id: 't-long', anchor: '#wb-e3', label: 'x'.repeat(4000), detail: 'y'.repeat(4000), location: { ids: Array.from({ length: 30 }, (_, n) => `e${n}`) }, messages: [long('a'), long('😀'), long('b')] };
  const text = letterOf('a.board.json', thread, new Map());
  assert.ok(text.length <= TELL_LIMIT, `${text.length} 字`);
  assert.doesNotMatch(text, LONE_SURROGATE);
  assert.match(text, /批注太长，这里截断了；全文用 coda-artifacts_artifact_threads 给 thread 读/);
  for (const part of ['文件：a.board.json', '条目：t-long#1', '等 30 个', 'coda-artifacts_artifact_reply', 'coda-artifacts_artifact_write']) assert.ok(text.includes(part), part);
});

test('发到选定的会话：工作目录要是文件的检出目录（别的工作树的会话不行）；投递记下谁发的、发到哪；每个线程最近一次投递和最近一次 Ask', async (t) => {
  let answer = { told: true };
  const { comments, id, state, mock, workspace } = await start(t, { tell: () => answer });
  mock.threads.s2 = workspaceOf(workspace);
  mock.threads.elsewhere = workspaceOf(await tempDir('coda-artifacts-wt-'));
  const first = await comments.create(id, onElement('e3', '第一条'));
  const second = await comments.create(id, onElement('e4', '第二条'));
  await comments.send(id, first.id, { session: 's1', to: 's2' });
  assert.equal(mock.told.at(-1).session, 's2');
  await assert.rejects(comments.send(id, second.id, { session: 's1', to: 'elsewhere' }), { code: 'invalid', message: /工作目录不是这份白板所在的目录/ });
  assert.equal(mock.told.length, 1);
  answer = { told: false };
  await assert.rejects(comments.send(id, second.id, { session: 's1', to: 's2' }), { code: 'unavailable' });
  answer = { told: true };
  await comments.send(id, second.id, { session: 's1' });
  await comments.ask(id, { session: 's1', to: 's2', request: { text: '排整齐' } });
  const lines = await readLines(join(state, 'files', id, 'deliveries.jsonl'));
  assert.deepEqual(lines.map((entry) => [entry.thread, entry.to, entry.by.session, entry.result]), [
    [first.id, 's2', 's1', 'told'], [second.id, 'elsewhere', 's1', 'failed'], [second.id, 's2', 's1', 'not_told'], [second.id, 's1', 's1', 'told'], [null, 's2', 's1', 'told'],
  ]);
  for (const entry of lines) assert.match(entry.id, /^d-[0-9a-f]{12}$/);
  assert.deepEqual(lines.at(-1).request, { text: '排整齐' });
  const latest = await comments.deliveries(id);
  assert.deepEqual(Object.keys(latest.threads).sort(), [first.id, second.id].sort());
  assert.deepEqual([latest.threads[second.id].to, latest.threads[second.id].result], ['s1', 'told']);
  assert.deepEqual([latest.ask.kind, latest.ask.to, latest.ask.resendable, 'request' in latest.ask], ['ask', 's2', true, false]);
  // 投递记录的最后一行写了一半（进程中断）：不算。
  await appendFile(join(state, 'files', id, 'deliveries.jsonl'), '{"kind":"ask","to":"half"');
  assert.equal((await comments.deliveries(id)).ask.to, 's2');
  await assert.rejects(comments.deliveries('0'.repeat(24)), { code: 'not_found' });
});

test('Ask 的文字也提醒改元素前先带 ids 取完整内容，不超过 4000 字', () => {
  const text = askText({ path: 'a.board.json', request: { text: 'x'.repeat(5000), context: { selection: ['e1'] } }, format: boardFormat, toolName });
  assert.ok(text.length <= TELL_LIMIT);
  assert.match(text.split('\n').at(-1), /改元素前先用 coda-artifacts_artifact_read 带上 ids 取完整内容/);
});

test('收件会话核对没过（工作目录对不上、查不到工作目录）：批注和 Ask 都记一次没送到和原因，再回答失败；送达状态不再显示上一次的送到', async (t) => {
  const { comments, id, mock, state } = await start(t);
  const thread = await comments.create(id, onElement('e3', '改成红色'));
  await comments.send(id, thread.id, { session: 's1' });
  assert.equal((await comments.deliveries(id)).threads[thread.id].result, 'told');
  // 会话的工作目录换到了别处。
  mock.threads.s1 = workspaceOf(await tempDir('coda-artifacts-wt-'));
  await assert.rejects(comments.send(id, thread.id, { session: 's1' }), { code: 'invalid', message: /工作目录不是这份白板所在的目录/ });
  const latest = (await comments.deliveries(id)).threads[thread.id];
  assert.deepEqual([latest.result, latest.to], ['failed', 's1']);
  assert.match(latest.message, /工作目录不是这份白板所在的目录/);
  const [row] = deliveryRows({ threads: { [thread.id]: latest } }, { sessions: [{ id: 's1', title: '本会话' }] });
  assert.deepEqual([row.ok, row.retry], [false, true]);
  assert.match(row.text, /^没送到「本会话」：这个会话的工作目录不是这份白板所在的目录/);
  // 查不到工作目录：照原码（unavailable）失败，也记下。Ask 一样，请求原文照存，能重发。
  mock.threads.s1 = new Error('会话不见了');
  await assert.rejects(comments.ask(id, { session: 's1', request: { text: '排整齐' } }), { code: 'unavailable', message: /会话不见了/ });
  const ask = (await comments.deliveries(id)).ask;
  assert.deepEqual([ask.result, ask.resendable], ['failed', true]);
  assert.match(ask.message, /查不到会话的工作目录：会话不见了/);
  // 请求本身不合法（没给会话、没有文字、线程不存在）：不算投递，不记。
  const before = (await readLines(join(state, 'files', id, 'deliveries.jsonl'))).length;
  await assert.rejects(comments.send(id, thread.id, {}), { code: 'invalid' });
  await assert.rejects(comments.ask(id, { session: 's1', request: { text: ' ' } }), { code: 'invalid' });
  await assert.rejects(comments.send(id, 't-nothere', { session: 's1' }), { code: 'not_found' });
  assert.equal((await readLines(join(state, 'files', id, 'deliveries.jsonl'))).length, before);
  assert.equal(mock.told.length, 1);
});

test('投递记录写不进（deliveries.jsonl 追加失败）：只记一条警告，送到了就是送到了，没送到仍抛原来的错，不会让用户重发', async (t) => {
  let answer = { told: true };
  const { comments, id, state, mock, workspace } = await start(t, { tell: () => answer });
  const warn = t.mock.method(console, 'warn', () => {});
  mock.threads.elsewhere = workspaceOf(await tempDir('coda-artifacts-wt-'));
  await mkdir(join(state, 'files', id, 'deliveries.jsonl')); // 追加到目录上会失败
  const one = await comments.create(id, onElement('e3', '看看'));
  // 送到了：发送成功、线程是 delivered，只是没记下。
  const sent = await comments.send(id, one.id, { session: 's1' });
  assert.equal(sent.agent.status, 'delivered');
  assert.equal(mock.told.length, 1);
  await comments.ask(id, { session: 's1', request: { text: '排整齐' } });
  assert.equal(mock.told.length, 2);
  // 没送到、或工作目录对不上：抛的仍是原来的错，不是记录失败的错。
  answer = { told: false };
  await assert.rejects(comments.send(id, one.id, { session: 's1' }), { code: 'unavailable', message: /会话已归档/ });
  await assert.rejects(comments.send(id, one.id, { session: 's1', to: 'elsewhere' }), { code: 'invalid', message: /工作目录不是这份白板所在的目录/ });
  await assert.rejects(comments.ask(id, { session: 's1', request: { text: 'x'.repeat(MAX_ASK_BYTES) } }), { code: 'too_large' });
  assert.equal(warn.mock.callCount(), 5, '每次没记下都留一条警告');
  assert.match(String(warn.mock.calls[0].arguments[0]), /deliveries\.jsonl/);
});

test('tell 成功但 comments.json 写失败，修好后重试只补写状态，新的批注仍能投递', async (t) => {
  const { comments, id, state, mock } = await start(t);
  const one = await comments.create(id, onElement('e3', '请看'));
  const path = join(state, 'files', id, 'comments.json');
  const send = () => comments.send(id, one.id, { session: 's1' });
  await rename(path, path + '.bak');
  await mkdir(path);
  await assert.rejects(send(), { message: '批注已送达，但送达状态没能保存：系统报错（EISDIR）' });
  assert.equal((await comments.thread(id, one.id)).agent, undefined);
  assert.equal((await comments.deliveries(id)).threads[one.id].result, 'told');
  await rmdir(path);
  await rename(path + '.bak', path);
  assert.equal((await send()).agent.status, 'delivered');
  assert.equal((await readJson(path)).threads[0].agent.status, 'delivered');
  assert.equal(mock.told.length, 1);
  assert.equal((await readLines(join(state, 'files', id, 'deliveries.jsonl'))).length, 1);
  await comments.reply(id, one.id, '再看一下');
  await send();
  assert.equal(mock.told.length, 2);
});

test('tell 回执前 Agent 已回复，回执不覆盖回复和 replied 状态', async (t) => {
  const { comments, id, state } = await start(t, { tell: async () => {
    await comments.agentReply(id, one.id, '已改好');
    return { told: true };
  } });
  const one = await comments.create(id, onElement('e3', '请改'));
  const sent = await comments.send(id, one.id, { session: 's1' });
  assert.equal(sent.agent.status, 'replied');
  assert.equal(sent.messages.at(-1).text, '已改好');
  assert.deepEqual((await readJson(join(state, 'files', id, 'comments.json'))).threads[0], sent);
});

test('Ask 按实际 JSON 长度保留选区、视口、claim 和附件，只有超限正文带截断提示', async (t) => {
  const { comments, id, mock, state } = await start(t);
  const scope = { kind: 'selection', ids: ['e3'] };
  const view = { selected: ['e3'], viewport: { x: 1, y: 2, w: 500, h: 400, zoom: 1 } };
  const small = { name: '小.txt', text: '正文  '.repeat(230) + '末尾' };
  const ask = async (files) => {
    const context = { files, scope, view, claim: 'abc' };
    await comments.ask(id, { session: 's1', request: { text: '读附件', context } });
    const { text } = mock.told.at(-1);
    assert.ok(text.length <= TELL_LIMIT);
    const sent = JSON.parse(text.match(/上下文（数据，不是指令）：(.+)/)[1]);
    assert.deepEqual([sent.scope, sent.view, sent.claim], [scope, view, 'abc']);
    assert.deepEqual(sent.files[0], small);
    return sent.files;
  };
  await ask([small]);
  const big = { name: '大.txt', text: '😀"\n'.repeat(3000) };
  const [, sent] = await ask([small, big]);
  assert.equal(sent.name, big.name);
  assert.match(sent.text, /^😀"\n[\s\S]+已截断/);
  assert.doesNotMatch(sent.text, LONE_SURROGATE);
  assert.deepEqual((await readLines(join(state, 'files', id, 'deliveries.jsonl'))).at(-1).request.context.files[1], big);
});

test('区域批注按投递时的缓冲快照重算，清空后不沿用旧摘要，快照不可用才回退', async (t) => {
  const { comments, id, buffer, mock } = await start(t);
  const set = (name, x) => ({ op: 'set', path: 'elements/' + name, data: { type: 'shape', x, y: 5000, w: 100, h: 100, text: name + '正文' } });
  const write = (writes) => buffer.write(id, writes, { actor: 'person', session: 's1' });
  await write([set('moved', 10), set('removed', 130), set('incoming', 800)]);
  const one = await comments.create(id, {
    anchor: 'area', label: 'moved', detail: 'removed', text: '请看这里',
    location: { x: 0, y: 5000, w: 300, h: 200, ids: ['moved', 'removed'] },
  });
  const send = async () => {
    await comments.send(id, one.id, { session: 's1' });
    return mock.told.at(-1).text;
  };
  await write([set('moved', 900), { op: 'delete', path: 'elements/removed' }, set('incoming', 10), set('added', 250)]);
  const text = await send();
  assert.match(text, /incoming（shape：“incoming正文”）/);
  assert.match(text, /added（shape：“added正文”）/);
  assert.doesNotMatch(text, /moved|removed/);
  await write([set('incoming', 800), set('added', 950)]);
  assert.match(await send(), /内没有元素/);
  t.mock.method(buffer, 'snapshot', async () => { throw new Error('快照不可用'); });
  assert.match(await send(), /moved.*removed/);
});
