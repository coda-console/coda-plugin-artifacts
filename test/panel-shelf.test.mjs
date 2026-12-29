// 面板的账：一份文件的全部面板怎么排、怎么计数，看过没有，请助手重做，「想自己调」的标记，拖动前后的样子交给算法。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkArranged, checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { REDO_WORDS, panelShelf } from '../plugin/lib/proposal/shelf.mjs';
import { PROPOSALS_FILE, proposalsFor } from '../plugin/lib/proposals.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { markdown } from '../plugin/view/host/formats/markdown.mjs';
import { baselineEnv, failure } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { handOut, onElement } from './support/items.mjs';
import { waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { viaModule } from './support/view-host.mjs';

const lib = await loadLib();
after(registerFormat(markdownFormat));
const format = await board.proposal();

const controls = [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }];
const panel = (title) => ({ title, compute: '() => []', controls });
const propose = (env, more, title = '松紧') => env.call('propose', { file: FILE, ...panel(title), ...more });

async function setup(t, options) {
  const env = await baselineEnv(t, options);
  env.store = proposalsFor(env.buffer, env.state);
  env.records = async () => (await env.svc('GET', `/files/${env.id}/proposals`)).body;
  env.threads = async () => (await env.comments.list(env.id)).threads;
  /** 模块这边算的面板清单。 */
  env.shelf = async () => panelShelf((await env.records()).proposals, await env.threads());
  env.see = (proposal) => env.svc('POST', `/files/${env.id}/proposals/${proposal}/seen`, {});
  viaModule(t, env); // 页面的请求接到这个模块上
  return env;
}

/** 一个开着的页面：真的批注能力和面板能力，接在模块上。 */
async function page(t, env, { session = 's1' } = {}) {
  const comments = connectComments({ id: env.id, session });
  const link = connectProposals({ id: env.id, session, format, comments: comments.capability, spawn: nodeSpawn });
  const take = (event) => {
    comments.take(event);
    link.take(event);
  };
  const disconnect = await env.buffer.connect(env.id, {}, { send: take, end() {} });
  t.after(() => {
    disconnect?.();
    link.close();
    comments.close();
  });
  take({ type: 'snapshot', ...(await env.buffer.snapshot(env.id)) });
  return { ...link, comments: comments.capability };
}

/** 页面的面板清单变成 `expected`（事件要走一圈）。 */
async function shows(view, expected, what) {
  let last;
  await waitFor(() => JSON.stringify((last = view.capability.shelf())) === JSON.stringify(expected), what, 3000).catch(() => assert.deepEqual(last, expected, what));
}

/** 视图按一块面板采纳：依据是现在的版本。 */
async function adopt(env, proposal, operation) {
  const { version } = await env.buffer.snapshot(env.id);
  const writes = [{ op: 'update', path: 'elements/e3', patch: { text: operation } }];
  const answer = await env.svc('POST', `/files/${env.id}/commit`, { session: 's1', basis: { kind: 'artifact', version }, operation, proposal, inputs: { gap: 32 }, writes });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
}

const titles = (shelf) => shelf.panels.map((one) => `${one.title}${one.adopted ? '✓' : ''}${one.seen ? '' : '•'}`);

test('排法：没采纳的在前、采纳过的在后，各自新给的在前；批注关了的、不在清单里的不列；旧数据按看过算', () => {
  const one = (id, thread, more = {}) => ({ id, thread, title: id, at: '2026-12-24T00:00:00.000Z', adopted: [], ...more });
  const thread = (id, status = 'open') => ({ id, status, anchor: `a-${id}`, label: `标签 ${id}`, location: { ids: [id] } });
  const proposals = [one('p1', 't1'), one('p2', 't2', { adopted: [{}] }), one('p3', 't3', { seen: false }), one('p4', 't4', { seen: true }), one('p5', 't5', { adopted: [{}], seen: false }), one('p6', 't-gone', { seen: false }), one('p7', 't7', { seen: false })];
  const threads = [thread('t1'), thread('t2'), thread('t3'), thread('t4'), thread('t5'), thread('t7', 'resolved')];
  const shelf = panelShelf(proposals, threads);
  assert.deepEqual(titles(shelf), ['p4', 'p3•', 'p1', 'p5✓•', 'p2✓']);
  assert.deepEqual([shelf.pending, shelf.unseen], [3, 2]);
  assert.deepEqual(shelf.panels[0], { id: 'p4', thread: 't4', title: 'p4', at: '2026-12-24T00:00:00.000Z', adopted: false, seen: true, anchor: 'a-t4', label: '标签 t4', location: { ids: ['t4'] } });
  assert.deepEqual(panelShelf([], threads), { panels: [], pending: 0, unseen: 0 });
  // 几样一起说的批注：location 带全部编号，原样给出去。
  const many = { ...thread('t1'), location: { x: 1, y: 2, ids: ['e1', 'e2'], picked: true } };
  assert.deepEqual(panelShelf([proposals[0]], [many]).panels[0].location, many.location);
  assert.deepEqual(proposals.map((each) => each.id), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], '不改给进来的清单');
});

test('看过没有：新给的没看过；看过记在模块里、推事件、别的页面也知道；换掉旧面板又算没看过', async (t) => {
  const env = await setup(t);
  const events = [];
  await env.buffer.connect(env.id, {}, { send: (event) => event.type === 'proposals' && events.push(event.rev), end() {} });
  const first = await propose(env, { at: ['e3'] });
  assert.equal((await env.records()).proposals[0].seen, false);
  assert.equal((await env.shelf()).unseen, 1);
  const [one, other] = [await page(t, env), await page(t, env, { session: 's2' })];
  await shows(one, await env.shelf(), '第一页');
  await shows(other, await env.shelf(), '第二页');
  const rev = (await env.records()).rev;
  await one.capability.see(first.proposal);
  assert.equal((await env.records()).proposals[0].seen, true);
  assert.equal((await env.records()).rev, rev + 1);
  assert.deepEqual(events.at(-1), rev + 1);
  await waitFor(() => other.capability.shelf().unseen === 0, '别的页面的蓝点灭了');
  // 再看一次、看一块已经不在的：什么都不动。
  assert.deepEqual((await env.see(first.proposal)).body, { rev: rev + 1 });
  assert.deepEqual((await env.see('p-000000000000')).body, { rev: rev + 1 });
  // 同一条批注上再给一块：新的算没看过，晚到的「看过」记在旧编号上不算。
  const again = await propose(env, { thread: first.thread });
  assert.deepEqual((await env.see(first.proposal)).status, 200);
  assert.deepEqual((await env.records()).proposals.map((each) => [each.id, each.seen]), [[again.proposal, false]]);
});

test('记录重写不丢看过没有；没有这一项的旧记录按看过算；重启后还在', async (t) => {
  const env = await setup(t);
  const seen = await propose(env, { at: ['e3'] }, '甲');
  const fresh = await propose(env, { at: ['e4'] }, '乙');
  await env.see(seen.proposal);
  await env.store.trouble(env.id, fresh.proposal, { reason: 'error', message: '坏了' });
  await env.store.trouble(env.id, seen.proposal, { reason: 'timeout' });
  assert.deepEqual((await env.records()).proposals.map((one) => one.seen), [true, false]);
  const path = join(env.state, 'files', env.id, PROPOSALS_FILE);
  const stored = JSON.parse(await readFile(path, 'utf8'));
  await env.buffer.close();
  await seenFor(env.buffer, env.state).settled();
  delete stored.proposals[1].seen; // 以前的版本写下的记录
  await writeFile(path, JSON.stringify(stored));
  const again = await startEnv({ lib, workspace: env.workspace, state: env.state, threads: { s1: workspaceOf(env.workspace) } });
  t.after(() => again.buffer.close().catch(() => {}));
  const proposals = (await again.svc('GET', `/files/${again.id}/proposals`)).body.proposals;
  const shelf = panelShelf(proposals, (await again.comments.list(again.id)).threads);
  assert.deepEqual([titles(shelf), shelf.unseen], [['乙', '甲'], 0]);
});

test('视图的清单：两份都到手了才有；关掉、重开批注跟着变并通知；只是回一句话不通知', async (t) => {
  const env = await setup(t);
  const made = await propose(env, { at: ['e3'] });
  const comments = connectComments({ id: env.id, session: 's1' });
  const alone = connectProposals({ id: env.id, session: 's1', format, spawn: nodeSpawn });
  const view = await page(t, env);
  t.after(() => {
    alone.close();
    comments.close();
  });
  await shows(view, await env.shelf(), '有一块');
  alone.take({ type: 'snapshot', ...(await env.buffer.snapshot(env.id)) });
  await waitFor(() => alone.capability.list().length === 1, '面板清单到了');
  assert.equal(alone.capability.shelf(), null, '没接批注的没有清单');
  assert.equal(await alone.capability.askRedo(made.proposal), false);
  let told = 0;
  view.capability.onChange(() => (told += 1));
  await env.comments.reply(env.id, made.thread, '看一下');
  await waitFor(async () => (await view.comments.list())[0].messages.length === 2, '回复到了页面');
  assert.equal(told, 0);
  await env.comments.setResolved(env.id, made.thread, true);
  await shows(view, { panels: [], pending: 0, unseen: 0 }, '处理掉就不列');
  assert.equal(told, 1);
  await env.comments.setResolved(env.id, made.thread, false);
  await waitFor(() => view.capability.shelf().panels.length === 1, '重新打开又回来');
  assert.equal(told, 2);
  // 给出去的清单是一份拷贝。
  view.capability.shelf().panels[0].location.ids.push('改了');
  assert.deepEqual(view.capability.shelf(), await env.shelf());
});

test('两种格式接上文件时都带面板清单；文档的锚和编辑器看到的一样', async (t) => {
  const env = await setup(t);
  await writeFile(join(env.workspace, 'note.md'), '# 标题\n\n一段话。\n');
  const id = (await env.buffer.open({ session: 's1', path: 'note.md' })).id;
  for (const [adapter, file] of [[board, env.id], [markdown, id]]) {
    const thread = await env.comments.create(file, adapter === board ? onElement(['e3'], '松一点') : { anchor: '', label: '全文', location: { whole: false, text: { quote: '一段话', prefix: '', suffix: '', start: 6 } }, text: '短一点' });
    await env.store.add(file, { thread: thread.id, item: null, session: 's1', panel: checkProposal(panel('松紧')) });
    const comments = connectComments({ id: file, session: 's1' });
    const own = await adapter.connect({ id: file, session: 's1', comments, reportAs: () => () => {} });
    t.after(() => {
      for (const part of Object.values(own)) part.close?.();
      comments.close();
    });
    own.proposals.take({ type: 'snapshot', ...(await env.buffer.snapshot(file)) });
    await waitFor(() => own.proposals.capability.shelf()?.panels.length === 1, `${adapter.name} 的面板清单`);
    const [listed] = own.proposals.capability.shelf().panels;
    const [shown] = await (own.comments?.capability ?? comments.capability).list();
    assert.equal(listed.anchor, shown.anchor);
    assert.ok(listed.anchor.length > 0, `${adapter.name} 的锚`);
  }
});

test('请助手照现在的重做：发一句、交给助手；连点只发一次；没送到的补送、不重发那句话', async (t) => {
  let down = false;
  const env = await setup(t, { tell: () => ({ told: !down }) });
  const made = await propose(env, { at: ['e3'] });
  const view = await page(t, env);
  await waitFor(() => view.capability.shelf()?.panels.length === 1, '清单');
  const words = async () => (await env.threads())[0].messages.filter((one) => one.text === REDO_WORDS).length;
  const letters = () => env.mock.told.length;

  down = true;
  assert.equal(await view.capability.askRedo(made.proposal), false);
  assert.deepEqual([await words(), letters()], [1, 1]);
  assert.equal(await view.capability.askRedo(made.proposal), false);
  assert.deepEqual([await words(), letters()], [1, 2], '话记下了，只补送');

  down = false;
  const both = [view.capability.askRedo(made.proposal), view.capability.askRedo(made.proposal)];
  assert.equal(both[0], both[1], '进行中的是同一次');
  assert.deepEqual(await Promise.all(both), [true, true]);
  assert.deepEqual([await words(), letters()], [1, 3]);
  assert.match(env.mock.told.at(-1).text, new RegExp(REDO_WORDS));
  assert.equal((await env.threads())[0].agent.status, 'delivered');
  assert.equal(await view.capability.askRedo(made.proposal), true);
  assert.deepEqual([await words(), letters()], [1, 3], '送到过的不再发');

  // 助手回过话了：再点是新的一次。
  await env.call('reply', { file: FILE, thread: made.thread, text: '这就改' });
  assert.equal(await view.capability.askRedo(made.proposal), true);
  assert.deepEqual([await words(), letters()], [2, 4]);

  // 没听到回音的不当没送到：带着记号失败，面板据此换一句。
  await env.call('reply', { file: FILE, thread: made.thread, text: '又改了' });
  let quiet = true;
  viaModule(t, env, { override: (path) => (quiet && path.endsWith('/comments/send') ? { status: 503, body: { error: { code: 'unavailable', message: '随便什么话', noEcho: true } } } : undefined) });
  await assert.rejects(view.capability.askRedo(made.proposal), { noEcho: true });
  quiet = false;
  assert.equal(await view.capability.askRedo(made.proposal), true);

  assert.equal(await view.capability.askRedo('p-000000000000'), false);
  await env.comments.setResolved(env.id, made.thread, true);
  assert.equal(await view.capability.askRedo(made.proposal), false);
  assert.deepEqual([await words(), letters()], [3, 5]);
});

test('想自己调的标记记在线程上：知会里多一句，挪了图钉还在；面板给了就不再说；不带标记的信一个字不变', async (t) => {
  const env = await setup(t);
  const ask = '人想要一块能自己调的面板';
  const letter = async (thread) => {
    await env.comments.send(env.id, thread, { session: 's1', to: 's1' });
    return env.mock.told.at(-1).text;
  };
  const plain = await env.comments.create(env.id, { ...onElement(['e3'], '松一点'), session: 's1' });
  const wanted = await env.comments.create(env.id, { ...onElement(['e3'], '松一点'), session: 's1', wants: 'panel' });
  assert.equal(wanted.wants, 'panel');
  assert.ok(!('wants' in plain));
  const before = await letter(plain.id);
  assert.ok(!before.includes(ask));
  const marked = await letter(wanted.id);
  assert.equal(marked.split('\n').filter((line) => line === ask).length, 1);
  const strip = (text) => text.replaceAll(wanted.id, plain.id).replace(/l-[0-9a-f]{12}/, 'L');
  assert.equal(strip(marked).replace(`${ask}\n`, ''), strip(before), '只多这一行');

  await env.comments.move(env.id, wanted.id, '#wb-e4', { x: 1, y: 2 });
  const moved = (await env.comments.list(env.id)).threads.find((one) => one.id === wanted.id);
  assert.deepEqual([moved.wants, moved.location], ['panel', { x: 1, y: 2 }]);
  await env.comments.reply(env.id, wanted.id, '快一点');
  assert.ok((await letter(wanted.id)).includes(ask), '挪了图钉、又说了话，标记还在');
  // 待交队列交出的信也一样。
  await env.comments.reply(env.id, wanted.id, '再说一句');
  await env.comments.enqueue(env.id, { threads: [wanted.id], session: 's1' });
  await env.comments.handout(env.id, { session: 's1' });
  assert.ok(env.mock.told.at(-1).text.includes(ask));

  await propose(env, { thread: wanted.id });
  await env.comments.reply(env.id, wanted.id, '再松一点');
  assert.ok(!(await letter(wanted.id)).includes(ask), '面板给了就不说了');
  assert.equal((await failure(() => env.comments.create(env.id, { ...onElement(['e3'], 'x'), wants: 'page' }))).code, 'invalid');
});

test('拖动前后的样子交给 compute：拖过才有 artifact.arranged，认不出的框丢掉', async (t) => {
  const box = { x: 1, y: 2, w: 3, h: 4 };
  assert.deepEqual(checkArranged({ before: new Map([['a', { ...box, more: 1 }]]), after: { a: box, b: { x: 1 }, c: null } }), { before: { a: box }, after: { a: box } });
  for (const bad of [undefined, null, 'x', {}, { before: { a: box } }, { before: {}, after: { a: box } }, { before: { a: box }, after: { a: { ...box, x: NaN } } }]) assert.equal(checkArranged(bad), undefined);
  const runner = createRunner({ spawn: nodeSpawn, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  const proposal = checkProposal({ title: '看', controls, compute: '(inputs, artifact) => [{ op: "update", path: "elements/a", patch: { has: "arranged" in artifact, seen: artifact.arranged ?? null, frozen: Object.isFrozen(artifact.arranged?.after.a) } }]' });
  const run = async (artifact) => {
    runner.load({ proposal, artifact });
    const result = await runner.run({ gap: 1 });
    assert.equal(result.ok, true, result.message);
    return result.writes[0].patch;
  };
  const docs = { 'elements/a': {} };
  const arranged = { before: { a: box }, after: { a: { ...box, x: 9 } } };
  assert.deepEqual(await run({ docs, boxes: {}, arranged }), { has: true, seen: arranged, frozen: true });
  assert.deepEqual(await run({ docs, boxes: {} }), { has: false, seen: null, frozen: true });
  assert.deepEqual((await run({ docs, arranged: { before: {}, after: {} } })).has, false);
});

/** 笨办法的账：面板按给的先后排着，批注记着开没开。 */
function naive(model) {
  const listed = [];
  for (let i = model.panels.length - 1; i >= 0; i -= 1) {
    const one = model.panels[i];
    const thread = model.threads.get(one.thread);
    if (thread?.open) listed.push({ id: one.id, thread: one.thread, title: one.title, at: one.at, adopted: one.adopted, seen: one.seen, anchor: thread.anchor, label: thread.label, location: thread.location });
  }
  let pending = 0;
  let unseen = 0;
  for (const one of listed) {
    if (!one.adopted) pending += 1;
    if (!one.seen) unseen += 1;
  }
  return { panels: [...listed.filter((one) => !one.adopted), ...listed.filter((one) => one.adopted)], pending, unseen };
}

for (const seed of [20261224, 7, 8]) {
  test(`随机操作：模块和页面的清单都和笨办法一样（种子 ${seed}）`, async (t) => {
    const r = random(seed);
    const env = await setup(t);
    const view = await page(t, env);
    const model = { panels: [], threads: new Map() };
    const stale = []; // 换掉、删掉了的面板编号
    const done = [];
    const note = async (id) => {
      const found = (await env.threads()).find((one) => one.id === id);
      model.threads.set(id, { open: found.status === 'open', anchor: found.anchor, label: found.label, location: found.location });
    };
    const hang = async (result, title) => {
      for (const one of model.panels.filter((each) => each.thread === result.thread)) stale.push(one.id);
      model.panels = model.panels.filter((each) => each.thread !== result.thread);
      const { at } = (await env.records()).proposals.find((one) => one.id === result.proposal);
      model.panels.push({ id: result.proposal, thread: result.thread, title, at, adopted: false, seen: false });
      await note(result.thread);
    };
    const count = {};
    for (let step = 0; step < 45; step += 1) {
      const threads = [...model.threads.keys()];
      const kinds = ['开一条带面板的', '开一条批注', ...(threads.length > 0 ? ['给面板', '给面板', '回一句', '开关', '开关', ...(r.int(3) === 0 ? ['删批注'] : [])] : []), ...(model.panels.length > 0 ? ['看过', '看过', '采纳', '采纳'] : [])];
      const kind = r.pick(kinds);
      const title = `面板${step}`;
      count[kind] = (count[kind] ?? 0) + 1;
      if (kind === '开一条带面板的') await hang(await propose(env, { at: [`e${r.int(5) + 3}`] }, title), title);
      else if (kind === '开一条批注') await note((await env.comments.create(env.id, onElement([`e${r.int(5) + 3}`], title))).id);
      else if (kind === '给面板') {
        const thread = r.pick(threads);
        await hang(await propose(env, { thread }, title), title);
      } else if (kind === '回一句') await env.comments.reply(env.id, r.pick(threads), title);
      else if (kind === '开关') {
        const id = r.pick(threads);
        const open = !model.threads.get(id).open;
        await env.comments.setResolved(env.id, id, !open);
        model.threads.get(id).open = open;
      } else if (kind === '删批注') {
        const id = r.pick(threads);
        await env.comments.remove(env.id, id);
        model.threads.delete(id);
        for (const one of model.panels.filter((each) => each.thread === id)) stale.push(one.id);
        model.panels = model.panels.filter((each) => each.thread !== id);
      } else if (kind === '看过') {
        const gone = stale.length > 0 && r.int(4) === 0;
        const target = gone ? { id: r.pick(stale) } : r.pick(model.panels);
        if (gone) await env.see(target.id);
        else await view.capability.see(target.id);
        target.seen = true;
      } else if (kind === '采纳') {
        const target = r.pick(model.panels);
        await adopt(env, target.id, `adopt-${seed}-${step}`);
        target.adopted = true;
      }
      done.push(`${step} ${kind}`);
      const expected = naive(model);
      assert.deepEqual(await env.shelf(), expected, `模块：${done.slice(-6).join('、')}`);
      await shows(view, expected, `页面：${done.slice(-6).join('、')}`);
    }
    for (const kind of ['开一条带面板的', '给面板', '开关', '删批注', '看过', '采纳']) assert.ok(count[kind] > 0, `这一遍没做过「${kind}」`);
  });
}
