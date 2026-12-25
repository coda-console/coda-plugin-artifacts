// 几样一起说一句：批注锚到它们围成的区域，位置信息里记着是哪几样（锚点串里另存一份，旧版本按它钉在第一样上）。
// 编辑器一侧（comment-places.ts、comment-anchors.ts）直接载入 TypeScript 跑；模块一侧走批注接口和知会文字。
// 最后是随机操作：建、删、挪、分几次删、撤销，锚着的那几样、围成的区域、模块写给助手的话，都和笨办法算的比。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments, deliveryText, TELL_LIMIT } from '../plugin/lib/comments.mjs';
import { anchorWhere, NAMED_ELEMENTS, normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { mockCoda, request, setup, toolName, workspaceOf } from './support/mock-coda.mjs';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const places = await import('../vendor/open-artifacts/packages/whiteboard-editor/src/collab/comment-places.ts');
const core = await import('../vendor/open-artifacts/packages/whiteboard-core/src/comment-anchors.ts');
hooks.deregister();
const { anchorPlace, elementsCommentDraft, threadAnchor } = places;

const note = (id, x, y, text = id) => ({ id, type: 'note', x, y, w: 100, h: 100, text, color: 'yellow' });
const shape = (id, x, y, text = id) => ({ id, type: 'shape', kind: 'rect', x, y, w: 100, h: 60, text, color: 'blue' });
const arrow = (id, from, to) => ({ id, type: 'arrow', from, to });
const read = (list) => list.map((element) => normalizedElement(element.id, element));
const board = read([note('a', 0, 0, '预算'), note('b', 400, 50, '排期'), note('mid', 200, 0, '没选它'), shape('c', 100, 300, '上线'), arrow('ab', 'a', 'b'), arrow('cb', 'c', 'b'),
  { id: 's', type: 'container', x: -500, y: -500, w: 300, h: 300, text: '分区' }, note('inside', -450, -450)]);
const without = (...ids) => board.filter((element) => !ids.includes(element.id));
const threadOf = (draft) => ({ anchor: draft.anchor, location: structuredClone(draft.location) });
const placeOf = (thread, elements = board) => anchorPlace(threadAnchor(thread), elements);

test('选中几样：位置信息记下是哪几样（不带宽高），图钉在它们围成的区域右上角', () => {
  const draft = elementsCommentDraft(['a', 'b', 'c'], board);
  assert.equal(draft.anchor, '#wb-a > wg:a,b,c:nth-of-type(1)');
  assert.deepEqual(draft.location, { x: 0, y: 0, ids: ['a', 'b', 'c'], picked: true });
  assert.match(draft.label, /预算.*等 3 个/);
  for (const word of ['elements/a', 'elements/b', 'elements/c']) assert.ok(draft.detail.includes(word), word);
  assert.ok(!draft.detail.includes('elements/mid'), '框里没选的不算');
  assert.deepEqual(placeOf(threadOf(draft)), { point: { x: 500, y: 0 }, rect: { x: 0, y: 0, w: 500, h: 360 }, ids: ['a', 'b', 'c'] });
});

test('其中几样删了锚着剩下的（头一样删了也一样），全删了没有图钉；撤销删除自己回来；挪走跟着走', () => {
  const thread = threadOf(elementsCommentDraft(['a', 'b', 'c'], board));
  assert.deepEqual(placeOf(thread, without('b')).ids, ['a', 'c']);
  assert.deepEqual(placeOf(thread, without('a')).rect, { x: 100, y: 50, w: 400, h: 310 });
  assert.equal(placeOf(thread, without('a', 'b', 'c')), undefined);
  assert.deepEqual(placeOf(thread).ids, ['a', 'b', 'c']);
  const moved = board.map((element) => (['a', 'b', 'c'].includes(element.id) ? { ...element, x: element.x + 1000, y: element.y - 20 } : element));
  assert.deepEqual(placeOf(thread, moved).rect, { x: 1000, y: -20, w: 500, h: 360 });
});

test('箭头照样算一样，分区就是分区那一样；只有箭头也围得出区域；重复的、不存在的编号不算', () => {
  const draft = elementsCommentDraft(['ab', 'a', 'a', 'nope', 's'], board);
  assert.deepEqual(draft.location.ids, ['a', 's', 'ab'], '箭头排在后面：旧版本钉在第一样上，箭头钉不住');
  assert.ok(!draft.location.ids.includes('inside'), '分区里面的不展开');
  const arrows = elementsCommentDraft(['ab', 'cb'], board);
  assert.deepEqual(arrows.location.ids, ['ab', 'cb']);
  const rect = placeOf(threadOf(arrows)).rect;
  assert.ok(rect.w > 0 && rect.h > 0);
  assert.equal(elementsCommentDraft(['nope'], board), undefined);
  assert.equal(elementsCommentDraft([], board), undefined);
});

test('一样还是一样的老写法；超过 50 样按区域批注', () => {
  const one = elementsCommentDraft(['b', 'b'], board);
  assert.equal(one.anchor, '#wb-b > wx99990000:nth-of-type(1)');
  assert.deepEqual(one.location, { x: 500, y: 50, ids: ['b'] });
  const line = elementsCommentDraft(['ab'], board);
  assert.match(line.anchor, /^wp/);
  assert.deepEqual(line.location.ids, ['ab']);
  const many = read(Array.from({ length: 60 }, (_, n) => note(`n${n}`, n * 10, 0)));
  const fifty = elementsCommentDraft(many.slice(0, 50).map((element) => element.id), many);
  assert.equal(fifty.location.picked, true);
  const over = elementsCommentDraft(many.map((element) => element.id), many);
  assert.match(over.anchor, /^wa/);
  assert.equal(over.location.picked, undefined);
  assert.equal(over.location.ids.length, 50);
  assert.ok(over.location.w > 0);
});

test('两份编号对不上时以 location.ids 为准；锚点串不是这种写法、或位置信息坏了，按锚点串认得出的老规矩', () => {
  const thread = threadOf(elementsCommentDraft(['a', 'b', 'c'], board));
  const edited = { ...thread, location: { ...thread.location, ids: ['c', 'mid'] } };
  assert.equal(threadAnchor(edited), '#wb-c > wg:c,mid:nth-of-type(1)');
  assert.deepEqual(placeOf(edited).ids, ['mid', 'c'].sort((p, q) => edited.location.ids.indexOf(p) - edited.location.ids.indexOf(q)));
  // 旧版本拖过图钉：锚点串和位置信息都换成一样东西的。
  const dragged = { anchor: '#wb-mid > wx50005000:nth-of-type(1)', location: { x: 250, y: 50, ids: ['mid'] } };
  assert.equal(threadAnchor(dragged), dragged.anchor);
  assert.equal(placeOf(dragged).id, 'mid');
  // 手改过账：锚点串是单个的，位置信息还写着几样。
  const half = { anchor: dragged.anchor, location: thread.location };
  assert.equal(threadAnchor(half), dragged.anchor);
  assert.equal(placeOf(half).id, 'mid');
  for (const location of [undefined, null, {}, 'x', { picked: true }, { picked: true, ids: [] }, { picked: true, ids: 'a' }, { picked: true, ids: ['a', 'a'] }, { picked: true, ids: ['a b'] },
    { picked: true, ids: [1] }, { ids: ['mid'] }]) {
    assert.equal(threadAnchor({ anchor: thread.anchor, location }), thread.anchor, JSON.stringify(location));
  }
  // 串本身坏了：不崩，按老规矩（钉在开头那一样中间）。
  for (const anchor of ['#wb-a > wg::nth-of-type(1)', '#wb-a > wg:a,a:nth-of-type(1)', '#wb-a > wg:a,,b:nth-of-type(1)']) {
    assert.equal(core.commentAnchorMembers(anchor, thread.location), null, anchor);
    assert.equal(anchorPlace(anchor, board).id, 'a', anchor);
  }
});

test('编号里有点、冒号的照样存取；旧版本读新锚点：钉在第一样中间，第一样删了就脱落', () => {
  const odd = read([note('k.1', 0, 0), note('x:y', 200, 0)]);
  const draft = elementsCommentDraft(['k.1', 'x:y'], odd);
  assert.match(draft.anchor, /^wi[0-9a-f]{12}:nth-of-type\(1\) > wg:k\.1,x:y:nth-of-type\(1\)$/);
  assert.deepEqual(anchorPlace(draft.anchor, odd).ids, ['k.1', 'x:y']);
  // 旧版本的解析（decodeCommentAnchor）这次没动。
  const thread = elementsCommentDraft(['a', 'b'], board);
  assert.deepEqual(core.decodeCommentAnchor(thread.anchor, core.createAnchorIdLookup(['a', 'b'])), { kind: 'item', id: 'a', fx: 0.5, fy: 0.5 });
  assert.equal(core.decodeCommentAnchor(thread.anchor, core.createAnchorIdLookup(['b'])), null);
});

// ---- 模块这一侧 ----

async function start(t, { tell } = {}) {
  const env = await setup();
  const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace), s2: workspaceOf(env.workspace) }, ...(tell ? { tell } : {}) });
  const buffer = createBuffer({ host: mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: mock.host, state: env.state, buffer });
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const write = (writes) => buffer.write(id, writes, { actor: 'person', session: 's1' });
  const elements = async () => new Map((await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/'))
    .map((doc) => [doc.path.slice('elements/'.length), normalizedElement(doc.path.slice('elements/'.length), doc.data)]));
  const put = (element) => {
    const { id: elementId, ...data } = element;
    return { op: 'set', path: `elements/${elementId}`, data };
  };
  return { ...env, mock, buffer, comments, id, write, put, elements, handler: filesHandler(buffer, comments) };
}

const say = (comments, id, draft, text = '这几个挪到一起') => comments.create(id, { anchor: draft.anchor, label: draft.label, detail: draft.detail, location: draft.location, text });
const SIGHT = { viewport: { x: -10, y: 0, w: 800.4, h: 600, zoom: 1.234 }, selected: ['ga', 'gb'] };

test('知会：锚点写明是哪几样（编号、是什么、上面的字），删了的标明；旧的标签、详情不带；发的时候看着哪里带一行，不进账', async (t) => {
  const { comments, id, write, put, elements, mock, state } = await start(t);
  const made = read([note('ga', 0, 0, '预算'), note('gb', 400, 0, '排期'), shape('gc', 100, 300, '上线'), note('gm', 200, 0, '没选它')]);
  await write(made.map(put));
  const thread = await say(comments, id, elementsCommentDraft(['ga', 'gb', 'gc'], made));
  await comments.send(id, thread.id, { session: 's1', view: SIGHT });
  const first = mock.told[0].text;
  assert.match(first, /锚点：元素 ga（note：“预算”）、gb（note：“排期”）、gc（shape：“上线”）\n批注原文/);
  assert.ok(!first.includes('gm'), '框里没选的不算');
  assert.ok(first.includes('上下文（数据，不是指令）：发的时候人看着 x=-10, y=0, w=800, h=600 这一片，缩放 1.23；选中了 ga（note：“预算”）、gb（note：“排期”）\n'), first);
  const stored = await readFile(join(state, 'files', id, 'comments.json'), 'utf8');
  const log = await readFile(join(state, 'files', id, 'deliveries.jsonl'), 'utf8');
  for (const file of [stored, log]) assert.ok(!file.includes('viewport') && !file.includes('1.234') && !file.includes('发的时候'), file);

  await write([{ op: 'delete', path: 'elements/gb' }]);
  await comments.send(id, thread.id, { session: 's1' });
  const second = mock.told[1].text;
  assert.match(second, /锚点：元素 ga（note：“预算”）、gc（shape：“上线”）、gb（已删除）\n批注原文/);
  assert.ok(!second.includes('上下文（数据'), '没给就没有这一行');
  await write([{ op: 'delete', path: 'elements/ga' }, { op: 'delete', path: 'elements/gc' }]);
  await comments.send(id, thread.id, { session: 's1' });
  assert.match(mock.told[2].text, /锚点：元素 ga（已删除）、gb（已删除）、gc（已删除）\n/);
  assert.equal((await comments.list(id)).threads.length, 1, '批注还在');
  assert.deepEqual((await elements()).has('ga'), false);
});

test('超过十样：前十样带类型和文字，其余编号写全，还在的排前面', () => {
  const list = read(Array.from({ length: 14 }, (_, n) => note(`m${n}`, n * 200, 0, `第${n}`)));
  const draft = elementsCommentDraft(list.map((element) => element.id), list);
  const left = new Map(list.filter((element) => element.id !== 'm0' && element.id !== 'm12').map((element) => [element.id, element]));
  const text = anchorWhere(draft, left);
  assert.equal(NAMED_ELEMENTS, 10);
  assert.match(text, /^元素 m1（note：“第1”）、/);
  assert.ok(text.endsWith(' 等 14 个，其余编号 m11、m13、m0（已删除）、m12（已删除）'), text);
});

test('锚点提示和列表摘要按这几样算；面板新开的批注点了几个元素也是这个形状', async (t) => {
  const { write, put } = await start(t);
  const made = read([note('ga', 0, 0, '预算'), note('gb', 400, 0, '排期'), arrow('gl', 'ga', 'gb')]);
  await write(made.map(put));
  const thread = { ...threadOf(elementsCommentDraft(['ga', 'gb'], made)) };
  const hand = { ...thread, location: { ...thread.location, ids: ['gb'] } };
  assert.deepEqual(boardFormat.anchorPaths(hand), ['elements/gb']);
  assert.deepEqual(boardFormat.anchorSummary(hand), { ids: ['gb'] });
  const broken = { ...thread, location: {} };
  assert.deepEqual(boardFormat.anchorPaths(broken), ['elements/ga', 'elements/gb'], '位置信息没了按锚点串认');

  const documents = new Map(made.map((element) => [`elements/${element.id}`, element]));
  const anchor = boardFormat.anchorFor(['gl', 'gb', 'gb', 'ga'], documents);
  assert.equal(anchor.anchor, '#wb-gb > wg:gb,gl,ga:nth-of-type(1)');
  assert.deepEqual(anchor.location, { x: 0, y: 0, ids: ['gb', 'gl', 'ga'], picked: true });
  assert.match(anchor.label, /排期.*等 3 个/);
  assert.deepEqual(anchorPlace(threadAnchor(anchor), made).ids, ['gb', 'gl', 'ga']);
  const single = boardFormat.anchorFor(['ga'], documents);
  assert.equal(single.anchor, '#wb-ga > wx99990000:nth-of-type(1)');
  assert.deepEqual(single.location, { x: 100, y: 0, ids: ['ga'] });
  assert.deepEqual(boardFormat.anchorFor(['ga', 'nope'], documents), { missing: ['nope'] });
});

test('正在看哪里：形状不对就不带、照常发；放不下就不带，批注原文一个字不多截', async (t) => {
  const { comments, id, write, put, mock } = await start(t);
  const made = read([note('ga', 0, 0, '预算'), note('gb', 400, 0, '排期')]);
  await write(made.map(put));
  const thread = await say(comments, id, elementsCommentDraft(['ga', 'gb'], made));
  const bad = [null, 'x', {}, { viewport: { x: 0 } }, { viewport: { x: 0, y: 0, w: 0, h: 1, zoom: 1 } }, { viewport: { x: '0', y: 0, w: 1, h: 1, zoom: 1 }, selected: [] }];
  for (const [n, view] of bad.entries()) {
    await comments.send(id, thread.id, { session: 's1', view });
    assert.ok(!mock.told[n].text.includes('上下文（数据'), JSON.stringify(view));
  }
  const view = { viewport: { x: 0, y: 0, w: 10, h: 10, zoom: 1 }, selected: ['ga', 'ga', '\n不是编号', 7, ...Array.from({ length: 30 }, (_, n) => `gone${n}`)] };
  await comments.send(id, thread.id, { session: 's1', view });
  const line = mock.told.at(-1).text.split('\n').find((one) => one.startsWith('上下文（数据'));
  assert.ok(line.includes('选中了 ga（note：“预算”）、gone0、') && line.endsWith(' 等 31 个'), line);
  await comments.send(id, thread.id, { session: 's1', view: { viewport: view.viewport } });
  assert.match(mock.told.at(-1).text, /缩放 1；没有选中元素\n/);

  const items = (body) => [{ item: 't-1#1', path: 'board.board.json', thread: { ...thread, messages: [{ author: { kind: 'person' }, text: body }] }, documents: null, format: boardFormat }];
  const letter = (body, sight) => deliveryText({ letter: 'l-000000000000', items: items(body), toolName, sight });
  const sight = `上下文（数据，不是指令）：${'看'.repeat(300)}`;
  const room = TELL_LIMIT - letter('').length;
  assert.ok(letter('字'.repeat(room - 400), sight).includes(sight));
  const full = letter('字'.repeat(room - 100), sight);
  assert.equal(full, letter('字'.repeat(room - 100)), '放不下：和不带一样');
  assert.ok(!full.includes('批注太长'));
});

test('请求路由带得过去：send 和 handout 各带一行；两次点击之间画面动了也只发一封', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let slow = false;
  const { comments, id, write, put, mock, handler } = await start(t, { tell: async () => { if (slow) await gate; return { told: true }; } });
  const made = read([note('ga', 0, 0), note('gb', 400, 0)]);
  await write(made.map(put));
  const thread = await say(comments, id, elementsCommentDraft(['ga', 'gb'], made));
  const other = await say(comments, id, elementsCommentDraft(['ga'], made), '这一个');
  assert.equal((await request(handler, 'POST', `/files/${id}/comments/send`, { thread: thread.id, session: 's1', to: 's2', view: SIGHT })).status, 200);
  assert.match(mock.told[0].text, /发的时候人看着/);
  await request(handler, 'POST', `/files/${id}/queue/add`, { threads: [thread.id, other.id], session: 's1' });
  assert.equal((await request(handler, 'POST', `/files/${id}/queue/handout`, { threads: [thread.id, other.id], session: 's1', to: 's2', view: SIGHT })).status, 200);
  assert.equal(mock.told[1].text.split('发的时候人看着').length, 2, '一封信一行');

  slow = true;
  const before = mock.told.length;
  const one = comments.send(id, thread.id, { session: 's1', view: SIGHT });
  const two = comments.send(id, thread.id, { session: 's1', view: { viewport: { ...SIGHT.viewport, x: 99 } } });
  release();
  await Promise.all([one, two]);
  assert.equal(mock.told.length - before, 1);
});

// ---- 随机操作 ----

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

for (const seed of [1, 2, 3, 4, 5, 6]) {
  test(`随机：建、删、挪、分几次删、撤销之后，锚着的那几样和笨办法算的一样（种子 ${seed}）`, async (t) => {
    const next = random(seed);
    const pick = (list) => list[Math.floor(next() * list.length)];
    const some = (list, most) => [...list].sort(() => next() - 0.5).slice(0, 1 + Math.floor(next() * most));
    const { comments, id, write, put, elements } = await start(t);
    const live = new Map(); // 笨办法的那一份：编号 → 元素
    const undo = []; // 每一步的退法：[编号, 之前的样子或 null]
    const threads = []; // { thread, picked: 当时点的那几样 }
    let made = 0;
    const fresh = () => shape(`r${++made}`, Math.floor(next() * 2000) - 1000, Math.floor(next() * 2000) - 1000);
    // 新建的文件带着示例内容：先清空。
    await write([...(await elements()).keys()].map((key) => ({ op: 'delete', path: `elements/${key}` })));
    const apply = async (changes) => {
      undo.push(changes.map(([key]) => [key, live.get(key) ?? null]));
      await write(changes.map(([key, value]) => (value ? put(value) : { op: 'delete', path: `elements/${key}` })));
      for (const [key, value] of changes) value ? live.set(key, value) : live.delete(key);
    };
    await apply(Array.from({ length: 8 }, () => fresh()).map((element) => [element.id, element]));
    undo.length = 0;
    const tally = { partly: 0, none: 0, back: 0 };
    for (let step = 0; step < 120; step += 1) {
      const op = next();
      const ids = [...live.keys()];
      if (op < 0.12 && ids.length >= 2 && threads.length < 12) {
        const picked = some(ids, 5);
        if (picked.length >= 2) {
          const draft = elementsCommentDraft(picked, read([...live.values()]));
          threads.push({ thread: await say(comments, id, draft), picked });
        }
      } else if (op < 0.3) {
        const element = fresh();
        await apply([[element.id, element]]);
      } else if (op < 0.55 && ids.length > 0) {
        await apply(some(ids, next() < 0.5 ? 1 : 4).map((key) => [key, null]));
      } else if (op < 0.75 && ids.length > 0) {
        const by = [Math.floor(next() * 400) - 200, Math.floor(next() * 400) - 200];
        const moved = threads.length && next() < 0.6 ? pick(threads).picked.filter((key) => live.has(key)) : some(ids, 4);
        if (moved.length) await apply(moved.map((key) => [key, { ...live.get(key), x: live.get(key).x + by[0], y: live.get(key).y + by[1] }]));
      } else if (undo.length > 0) {
        const back = undo.pop();
        if (back.some(([key, value]) => value && !live.has(key))) tally.back += 1;
        await write(back.map(([key, value]) => (value ? put(value) : { op: 'delete', path: `elements/${key}` })));
        for (const [key, value] of back) value ? live.set(key, value) : live.delete(key);
      }
      const now = await elements();
      assert.deepEqual([...now.keys()].sort(), [...live.keys()].sort(), `第 ${step} 步`);
      const stored = (await comments.list(id)).threads;
      for (const { thread, picked } of threads) {
        const saved = stored.find((one) => one.id === thread.id);
        assert.deepEqual(saved.location.ids, picked, '记下的从不改写');
        const left = picked.filter((key) => live.has(key));
        const place = anchorPlace(threadAnchor(saved), [...now.values()]);
        const said = anchorWhere(saved, now);
        const gone = picked.filter((key) => !live.has(key));
        assert.equal(said, `元素 ${[...left.map((key) => `${key}（shape：“${key}”）`), ...gone.map((key) => `${key}（已删除）`)].join('、')}`, `第 ${step} 步`);
        if (left.length === 0) {
          tally.none += 1;
          assert.equal(place, undefined, `第 ${step} 步`);
          continue;
        }
        if (gone.length) tally.partly += 1;
        const xs = left.map((key) => live.get(key));
        const rect = { x: Math.min(...xs.map((e) => e.x)), y: Math.min(...xs.map((e) => e.y)) };
        rect.w = Math.max(...xs.map((e) => e.x + e.w)) - rect.x;
        rect.h = Math.max(...xs.map((e) => e.y + e.h)) - rect.y;
        assert.deepEqual([...place.ids].sort(), [...left].sort(), `第 ${step} 步`);
        assert.deepEqual(place.rect, rect, `第 ${step} 步`);
        assert.deepEqual(place.point, { x: rect.x + rect.w, y: rect.y }, `第 ${step} 步`);
      }
    }
    // 走到过该走到的地方。
    assert.ok(threads.length >= 3 && tally.partly > 0 && tally.back > 0, JSON.stringify({ threads: threads.length, ...tally }));
  });
}

test('面板挂在几样一起说的批注上：propose 给它的线程，锚点原样；删掉一样还挂着，说的是剩下的', async (t) => {
  const env = await baselineEnv(t);
  const made = read([note('ga', 0, 0, '预算'), note('gb', 400, 0, '排期')]);
  const by = { actor: 'person', session: 's1' };
  await env.buffer.write(env.id, made.map(({ id, ...data }) => ({ op: 'set', path: `elements/${id}`, data })), by);
  const thread = await say(env.comments, env.id, elementsCommentDraft(['ga', 'gb'], made));
  const panel = { title: '间距', compute: '() => []', controls: [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }] };
  const result = await env.call('propose', { file: FILE, thread: thread.id, ...panel }, 's1');
  assert.equal(result.thread, thread.id);
  const { body } = await env.svc('GET', `/files/${env.id}/proposals`);
  assert.deepEqual(body.proposals.map((one) => one.thread), [thread.id]);
  await env.buffer.write(env.id, [{ op: 'delete', path: 'elements/ga' }], by);
  const [now] = (await env.comments.list(env.id)).threads;
  assert.deepEqual([now.anchor, now.location], [thread.anchor, thread.location]);
  assert.deepEqual(boardFormat.anchorSummary(now), { ids: ['ga', 'gb'] });
  assert.deepEqual(anchorPlace(threadAnchor(now), [made[1]]).ids, ['gb']);
});
