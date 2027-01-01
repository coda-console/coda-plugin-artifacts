// 助手手上正弄着的（point 带 work，plugin/lib/focus.mjs）：什么时候没、哪些东西归它。
// 两个会话随机圈、加、挪、删、撤销、结束，每一步和逐个元素记着「谁加的、哪一轮」的笨办法对一遍。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFocus, UNCONFIRMED_MS, UNTRACKED_MS } from '../plugin/lib/focus.mjs';
import { failure } from './support/baseline.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { setup, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const lib = await loadLib();
const BOARD = 'w.board.json';
const PLAN = '# 方案\n\n先发给一成的人，看一天。\n\n## 回滚\n\n由当天值班的人决定，不用再开会。\n';

/** 假时钟：`pass(毫秒)` 走过去，到点的依次叫。 */
function clock() {
  let at = 1000;
  let serial = 0;
  const due = new Map();
  return {
    now: () => at,
    timers: {
      setTimeout: (run, ms) => (due.set((serial += 1), { run, at: at + ms }), serial),
      clearTimeout: (id) => due.delete(id),
    },
    pass(ms) {
      const until = at + ms;
      for (;;) {
        const [id, next] = [...due].filter(([, one]) => one.at <= until).sort(([, a], [, b]) => a.at - b.at)[0] ?? [];
        if (!next) break;
        due.delete(id);
        at = next.at;
        next.run();
      }
      at = until;
    },
  };
}

const shape = (x, y, more = {}) => ({ type: 'shape', kind: 'rounded', x, y, w: 100, h: 60, color: 'blue', text: '', ...more });
const emptyBoard = `${JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: 't', items: [] })}\n`;

/** 一块空白板、一份文档，三个会话，一个假时钟。 */
async function start(t, options = {}) {
  const { workspace, state } = await setup();
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace) };
  await writeFile(join(workspace, BOARD), emptyBoard);
  await writeFile(join(workspace, 'plan.md'), PLAN);
  const time = clock();
  let focus;
  const env = await startEnv({ lib, workspace, state, threads, open: false, focus: (buffer) => (focus = createFocus({ buffer, now: time.now, timers: time.timers })), ...options });
  t.after(() => env.buffer.close().catch(() => {}));
  const id = (await env.buffer.open({ session: 's1', path: BOARD })).id;
  const doc = (await env.buffer.open({ session: 's1', path: 'plan.md' })).id;
  const work = async (file = id) => (await env.svc('GET', `/files/${file}/focus`)).body.work;
  const circle = (session, at, more = {}, turn) => env.call('point', { file: BOARD, at, work: true, ...more }, session, turn);
  const agent = (session, writes, turn) => env.call('write', { file: BOARD, writes }, session, turn);
  const add = (session, key, x, y, turn, more) => agent(session, [{ op: 'set', path: `elements/${key}`, data: shape(x, y, more) }], turn);
  const person = (writes) => env.buffer.write(id, writes, { actor: 'person', session: 's1' });
  const members = async (session) => (await work()).find((one) => one.session === session)?.ids?.slice().sort();
  return { ...env, time, focus, id, doc, work, circle, agent, add, person, members, turnIs: env.mock.turn };
}

test('圈一片，分三次加东西，框跟着长；这一轮结束框没了；人这时加的不算', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  const answer = await env.circle('s1', [0, 0, 200, 100], { say: '在画流程' }, 'T1');
  assert.equal(answer.framed, true);
  assert.equal(answer.shown, false);
  assert.match(answer.message, /没有画面开着/);
  assert.deepEqual((await env.work()).map(({ session, say, area, ids }) => ({ session, say, area, ids })), [{ session: 's1', say: '在画流程', area: { x: 0, y: 0, w: 200, h: 100 }, ids: [] }]);
  await env.add('s1', 'a1', 40, 20, 'T1'); // 框里
  await env.person([{ op: 'set', path: 'elements/p1', data: shape(60, 30) }]); // 人加的
  await env.add('s2', 'b1', 80, 40, 'U1'); // 别的会话加的
  await env.add('s1', 'a2', 40, 250, 'T1'); // 离框 150
  await env.add('s1', 'a3', 40, 460, 'T1'); // 离长大了的框 150
  await env.add('s1', 'far', 900, 900, 'T1');
  assert.deepEqual(await env.members('s1'), ['a1', 'a2', 'a3']);
  env.turnIs('s1', null);
  assert.deepEqual(await env.work(), []);
});

test('同一批里先写远的、后写近的，一个带一个进框', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  await env.agent('s1', [['c', 440], ['b', 220], ['a', 0]].map(([key, y]) => ({ op: 'set', path: `elements/${key}`, data: shape(0, y) })), 'T1');
  assert.deepEqual(await env.members('s1'), ['a', 'b', 'c']);
});

test('名单比圈晚到、停在上一轮、把中间几步并在一起：框照圈的那一轮算', async (t) => {
  const env = await start(t);
  // 名单还没有这个会话。
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  env.turnIs('s1', 'T1');
  assert.equal((await env.work()).length, 1, '名单晚到一步，不能当场收掉');
  env.turnIs('s1', null);
  assert.equal((await env.work()).length, 0);
  // 名单停在上一轮。
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60], {}, 'T2');
  env.turnIs('s1', null);
  assert.equal((await env.work()).length, 1, '这是上一轮结束的消息');
  env.turnIs('s1', 'T2');
  assert.equal((await env.work()).length, 1);
  env.turnIs('s1', 'T3'); // T2 到 T3 中间的「没在跑」没单独报
  assert.equal((await env.work()).length, 0);
  // 名单还说没在跑，圈的这一轮整个没露面，直接见到下一轮。
  env.turnIs('s1', null);
  await env.circle('s1', [0, 0, 100, 60], {}, 'T4');
  env.turnIs('s1', 'T5');
  assert.equal((await env.work()).length, 0);
});

test('调用不带是哪一轮：名单里在跑就认它；还不知道就等第一次知道的那个', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60]);
  env.turnIs('s1', 'T1'); // 别的变化（标题、要不要人处理）不收
  assert.equal((await env.work()).length, 1);
  env.turnIs('s1', null);
  assert.equal((await env.work()).length, 0);
  await env.circle('s1', [0, 0, 100, 60]); // 名单说没在跑：是晚到的
  env.turnIs('s1', null);
  assert.equal((await env.work()).length, 1);
  env.turnIs('s1', 'T2');
  assert.equal((await env.work()).length, 1);
  env.turnIs('s1', null);
  assert.equal((await env.work()).length, 0);
});

test('会话归档、从名单里没了：框收掉', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  env.turnIs('s1', undefined);
  assert.equal((await env.work()).length, 0);
});

test('会话一直不在名单里：最后一次写入以后满时限才收', async (t) => {
  const env = await start(t);
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  env.time.pass(UNTRACKED_MS - 1000);
  await env.add('s1', 'a1', 0, 100, 'T1');
  env.time.pass(UNTRACKED_MS - 1000);
  assert.equal((await env.work()).length, 1, '又写过一次，从那时起算');
  await env.add('s2', 'b1', 0, 200, 'U1'); // 别人写的不续
  env.time.pass(2000);
  assert.equal((await env.work()).length, 0);
});

test('名单里有这个会话、却一直没说过这一轮：15 秒收；晚两秒说了就跟着它；一直在写不收', async (t) => {
  const env = await start(t);
  env.turnIs('s1', null);
  const circle = (turn) => env.circle('s1', [0, 0, 100, 60], {}, turn);
  const left = async () => (await env.work()).length;
  // 名单晚两秒才说这一轮：框还在，之后跟着它收。
  await circle('T1');
  env.time.pass(2000);
  env.turnIs('s1', 'T1');
  env.time.pass(UNTRACKED_MS * 2);
  assert.equal(await left(), 1);
  env.turnIs('s1', null);
  assert.equal(await left(), 0);
  // 开始和结束并成了一步：名单从空闲直接到空闲。
  await circle('T2');
  env.turnIs('s1', null);
  env.time.pass(UNCONFIRMED_MS - 100);
  assert.equal(await left(), 1);
  env.time.pass(200);
  assert.equal(await left(), 0);
  // 那一轮已经完了，这次调用才做完、圈上。
  env.turnIs('s1', 'T3');
  env.turnIs('s1', null);
  await circle('T3');
  env.time.pass(UNCONFIRMED_MS + 100);
  assert.equal(await left(), 0);
  // 助手一直在写：每写一次从那时起算。
  await circle('T4');
  for (let i = 0; i < 4; i += 1) {
    env.time.pass(UNCONFIRMED_MS - 2000);
    await env.add('s1', `k${i}`, 0, 100 + 100 * i, 'T4');
  }
  assert.equal(await left(), 1);
  env.time.pass(UNCONFIRMED_MS + 100);
  assert.equal(await left(), 0);
  // 圈的时候名单里还没有它，后来才出现、没在跑：从出现起照这条算。
  env.turnIs('s2', undefined);
  await env.circle('s2', [0, 0, 100, 60], {}, 'U1');
  env.time.pass(UNCONFIRMED_MS * 4);
  assert.equal(await left(), 1, '不在名单里的照旧');
  env.turnIs('s2', null);
  assert.equal(await left(), 0, '最后一次写入早就超过 15 秒');
});

test('认得出是哪一轮的不受时限：干多久都在', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  env.time.pass(UNTRACKED_MS * 3);
  assert.equal((await env.work()).length, 1);
});

test('监听装不上：工具照常登记，框靠时限收', async (t) => {
  const env = await start(t, { watchError: new Error('没有这个权限') });
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  assert.equal((await env.work()).length, 1);
  env.time.pass(UNTRACKED_MS + 1);
  assert.equal((await env.work()).length, 0);
});

test('两个会话各圈一片：互不顶，一个结束另一个还在；各会话一份文件只有一块', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  env.turnIs('s2', 'U1');
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  await env.circle('s2', [2000, 0, 100, 60], {}, 'U1');
  await env.add('s1', 'a1', 0, 100, 'T1');
  await env.add('s2', 'a2', 2000, 100, 'U1');
  await env.add('s2', 'x', 0, 180, 'U1'); // 落在别人的框边上
  assert.deepEqual([await env.members('s1'), await env.members('s2')], [['a1'], ['a2']]);
  await env.circle('s1', [4000, 0, 100, 60], {}, 'T1'); // 挪过去
  assert.equal((await env.work()).length, 2);
  assert.deepEqual(await env.members('s1'), []);
  env.turnIs('s1', null);
  assert.deepEqual((await env.work()).map((one) => one.session), ['s2']);
});

test('收掉：work 的 at: [] 只收自己的框；不带 work 的 at: [] 只收「看这儿」', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  env.turnIs('s2', 'U1');
  await env.add('s1', 'a1', 0, 0, 'T1');
  await env.circle('s1', ['a1'], {}, 'T1');
  await env.circle('s2', [500, 500, 100, 60], {}, 'U1');
  assert.deepEqual(await env.call('point', { file: BOARD, at: [] }, 's1', 'T1'), { file: BOARD, cleared: false });
  assert.equal((await env.work()).length, 2);
  assert.deepEqual(await env.call('point', { file: BOARD, at: [], work: true }, 's1', 'T1'), { file: BOARD, cleared: true });
  assert.deepEqual((await env.work()).map((one) => one.session), ['s2']);
  assert.deepEqual(await env.call('point', { file: BOARD, at: [], work: true }, 's1', 'T1'), { file: BOARD, cleared: false });
});

test('框里的字改了、挪了：框还在；删光了又没圈空地的收掉，圈了空地的留着', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.person([{ op: 'set', path: 'elements/a', data: shape(0, 0) }, { op: 'set', path: 'elements/b', data: shape(0, 100) }]);
  await env.circle('s1', ['a', 'b'], {}, 'T1');
  await env.person([{ op: 'update', path: 'elements/a', patch: { text: '改过', x: 3000 } }]);
  assert.deepEqual(await env.members('s1'), ['a', 'b']);
  await env.person([{ op: 'delete', path: 'elements/a' }]);
  assert.equal((await env.work()).length, 1);
  await env.person([{ op: 'delete', path: 'elements/b' }]);
  assert.equal((await env.work()).length, 0);
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  await env.add('s1', 'c', 0, 0, 'T1');
  await env.person([{ op: 'delete', path: 'elements/c' }]);
  assert.equal((await env.work()).length, 1);
});

test('箭头：两头都在框里的跟着进；连到远处旧东西上的按离框多远算', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.person([{ op: 'set', path: 'elements/old', data: shape(3000, 0) }]);
  await env.circle('s1', [0, 0, 100, 60], {}, 'T1');
  const arrow = (key, from, to) => ({ op: 'set', path: `elements/${key}`, data: { type: 'arrow', from, to, head: 'end', dash: false, color: 'ink' } });
  await env.agent('s1', [arrow('ab', 'a', 'b'), { op: 'set', path: 'elements/a', data: shape(0, 0) }, { op: 'set', path: 'elements/b', data: shape(0, 200) }], 'T1');
  assert.deepEqual(await env.members('s1'), ['a', 'ab', 'b']);
  await env.agent('s1', [arrow('out', 'b', 'old')], 'T1');
  assert.ok((await env.members('s1')).includes('out'), '从框里连出去的箭头贴着框');
});

test('圈的参数：空地只有白板有，画框、指一下都能给；没有大小的不收', async (t) => {
  const env = await start(t);
  const code = async (input) => (await failure(() => env.call('point', input, 's1', 'T1'))).code;
  assert.equal(await code({ file: 'plan.md', at: [0, 0, 10, 10], work: true }), 'invalid');
  assert.equal(await code({ file: 'plan.md', at: [0, 0, 10, 10] }), 'invalid');
  assert.deepEqual((await env.call('point', { file: BOARD, at: [0, 0, 10, 10] }, 's1', 'T1')).places, [{ at: `${BOARD}@1#[0,0,10,10]`, note: '区域，里面没有东西' }]);
  assert.equal(await code({ file: BOARD, at: [0, 0, 0, 10], work: true }), 'invalid');
  assert.equal(await code({ file: BOARD, at: ['nothing'], work: true }), 'not_found');
});

test('空地圈多大框就照多大长，不取整；照抄回答里的地址再圈还是同一个框', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  const { places: [{ at }] } = await env.circle('s1', [10, 20, 0.4, 10], {}, 'T1');
  assert.equal(at, `${BOARD}@1#[10,20,0.4,10]`);
  const [before] = await env.work();
  assert.deepEqual(before.area, { x: 10, y: 20, w: 0.4, h: 10 });
  await env.circle('s1', at, {}, 'T1');
  assert.deepEqual(await env.work(), [before]);
  await env.add('s1', 'far', 170.75, 20, 'T1'); // 离框 160.35，够不着；框取整成 1 宽就够得着了
  assert.deepEqual(await env.members('s1'), []);
  await env.add('s1', 'near', 170.25, 20, 'T1');
  assert.deepEqual(await env.members('s1'), ['near']);
});

test('空地的数写成地址只留两位：照抄回来的还是那个框，归它的都在；挪开一点就是另一个', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  const { places: [{ at }] } = await env.circle('s1', [10.123456, 20, 0.004, 10], {}, 'T1');
  assert.equal(at, `${BOARD}@1#[10.12,20,0.01,10]`);
  await env.add('s1', 'near', 60, 20, 'T1');
  const [before] = await env.work();
  assert.deepEqual(before.ids, ['near']);
  await env.circle('s1', at, {}, 'T1');
  const [same, ...more] = await env.work();
  const area = { x: 10.12, y: 20, w: 0.01, h: 10 };
  assert.deepEqual([same.id, same.ids, same.area, more], [before.id, ['near'], area, []], '框就是地址上写的那一块');
  // 给的数差得比地址写得出的还细：地址一样就是同一块，框、回这一句时批注落在哪儿都是它。
  await env.circle('s1', [10.124, 20, 0.004, 10], {}, 'T1');
  const [again] = await env.work();
  const { x, y, w, h } = again.anchor.location;
  assert.deepEqual([again.id, again.ids, again.area, { x, y, w, h }], [before.id, ['near'], area, area]);
  await env.circle('s1', [10.14, 20, 0.004, 10], {}, 'T1');
  const [other] = await env.work();
  assert.notEqual(other.id, before.id);
  assert.deepEqual(other.ids, []);
});

test('同一个圈法再调一次：框和归它的东西原样', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.circle('s1', [0, 0, 100, 60], { say: '在画' }, 'T1');
  await env.add('s1', 'a', 0, 100, 'T1');
  const [before] = await env.work();
  await env.circle('s1', [0, 0, 100, 60], { say: '在画' }, 'T1');
  assert.deepEqual(await env.work(), [before]);
});

test('文档：圈一段，改里面的字框跟着走；整段重写认不回来，记成丢了、框和那句话还在', async (t) => {
  const env = await start(t);
  env.turnIs('s1', 'T1');
  await env.call('point', { file: 'plan.md', at: '由当天值班的人决定', work: true, say: '在改这段' }, 's1', 'T1');
  await env.call('point', { file: 'plan.md', at: '由当天值班的人决定', say: '看这儿' }, 's1', 'T1');
  const spot = async () => (await env.work(env.doc))[0]?.spots[0].location.text;
  assert.ok(await spot());
  await env.buffer.write(env.doc, [{ op: 'update', path: 'text/body', patch: { text: PLAN.replace('值班的人决定', '值班的那个人决定') } }], { actor: 'agent', session: 's1' });
  const moved = await spot();
  assert.equal(moved.lost, undefined);
  assert.match(moved.quote, /值班的那个人决定/);
  await env.buffer.write(env.doc, [{ op: 'update', path: 'text/body', patch: { text: '# 新方案\n\n全部重来。\n' } }], { actor: 'agent', session: 's1' });
  assert.equal((await spot()).lost, true);
  assert.equal((await env.work(env.doc))[0].say, '在改这段');
});

const UNSEEN = [
  ['白板', BOARD, null, [0, 0, 200, 100]],
  ['文档', 'plan.md', null, '由当天值班的人决定'],
  ['网页', 'p.html', '<!doctype html>\n<meta charset="utf-8">\n<p>由当天值班的人决定。</p>\n', '<p>由当天值班的人决定。</p>'],
];
for (const [what, file, content, at] of UNSEEN) {
  test(`${what}：开着的画面都把框藏着，不说已经显示；有一个画得出就算显示`, async (t) => {
    const env = await start(t);
    if (content) await writeFile(join(env.workspace, file), content);
    const opened = (await env.buffer.open({ session: 's1', path: file })).id;
    let n = 0;
    const says = (view, more = {}) => env.svc('POST', `/files/${opened}/focus`, { view, n: (n += 1), visible: true, seeing: null, selected: null, session: 's1', ...more });
    const circle = () => env.call('point', { file, at, work: true }, 's1', 'T1');
    const hidden = async (more, why) => {
      await says('v1', more);
      const answer = await circle();
      assert.deepEqual([answer.framed, answer.shown], [true, false], JSON.stringify(more));
      assert.match(answer.message, why);
      assert.match(answer.message, /框记着了/);
    };
    await hidden({ old: true }, /旧版本/);
    await hidden({ trying: '换个色' }, /换个色/);
    await hidden({ trying: '' }, /效果/);
    await hidden({ blank: '网页没在跑' }, /网页没在跑/);
    assert.equal((await env.work(opened)).length, 1);
    await says('v2');
    const answer = await circle();
    assert.deepEqual([answer.framed, answer.shown, answer.message], [true, true, undefined]);
  });
}

test('调整面板上不画框：记着，可是不说已经显示', async (t) => {
  const env = await start(t);
  await writeFile(join(env.workspace, 'k.tune'), '{"speed": 3}\n');
  const opened = (await env.buffer.open({ session: 's1', path: 'k.tune' })).id;
  await env.svc('POST', `/files/${opened}/focus`, { view: 'v1', n: 1, visible: true, seeing: null, selected: null, session: 's1' });
  const answer = await env.call('point', { file: 'k.tune', at: 'speed', work: true }, 's1', 'T1');
  assert.deepEqual([answer.framed, answer.shown], [true, false]);
  assert.match(answer.message, /不画框/);
});

test('随机：两个会话圈、加、挪、删、撤销、结束，归框的和逐个记谁加的、哪一轮的笨办法一样', async (t) => {
  const from = Number(process.env.FROM ?? 0);
  const seeds = Number(process.env.SEEDS ?? 40);
  for (let seed = from; seed < from + seeds; seed += 1) await t.test(`种子 ${seed}`, (one) => trial(one, seed));
});

/** 两个框离得很远，各自在自己的一列里加东西：笨办法只看「谁、哪一轮、离框多远」。 */
async function trial(t, seed) {
  const { next, int } = random(seed);
  const env = await start(t);
  const sessions = ['s1', 's2'];
  const column = { s1: 0, s2: 5000 };
  const turns = { s1: null, s2: null };
  let serial = 0;
  /** 笨办法：元素编号 → { box, there }；框 → { area, ids }。 */
  const things = new Map();
  const frames = new Map();
  const padded = (box) => ({ x: box.x - 12, y: box.y - 12, w: box.w + 24, h: box.h + 24 });
  const union = (boxes) => {
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  };
  const gap = (a, b) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));
  const frameBox = (frame) => {
    const live = [...frame.ids].filter((key) => things.get(key).there).map((key) => things.get(key).box);
    return union([...(frame.area ? [frame.area] : []), ...(live.length ? [padded(union(live))] : [])]);
  };
  const dropEmpty = () => {
    for (const [session, frame] of frames) if (!frame.area && ![...frame.ids].some((key) => things.get(key).there)) frames.delete(session);
  };
  const made = async (session, box) => {
    const key = `n${(serial += 1)}`;
    things.set(key, { box, there: true });
    return key;
  };
  const trace = [];
  for (let step = 0; step < 40; step += 1) {
    const session = sessions[int(2)];
    const what = int(9);
    const live = [...things].filter(([, thing]) => thing.there).map(([key]) => key);
    if (what === 0) { // 开始新的一轮
      turns[session] = `${session}-${(serial += 1)}`;
      frames.delete(session);
      env.turnIs(session, turns[session]);
      trace.push(`${session} 开轮`);
    } else if (what === 1) { // 结束
      turns[session] = null;
      frames.delete(session);
      env.turnIs(session, null);
      trace.push(`${session} 结束`);
    } else if (what === 2 && turns[session]) { // 圈
      // 有时照上次的原样再圈一次：还是那一块，归它的留着。
      const again = frames.get(session);
      const at = again && next() < 0.3 && again.at.every((one) => typeof one === 'number' || things.get(one).there) ? again.at
        : live.length === 0 || next() < 0.6 ? [column[session] + int(300), int(600), 50 + int(150), 40 + int(100)] : [live[int(live.length)]];
      if (!again || String(again.at) !== String(at)) {
        const area = typeof at[0] === 'number' ? { x: at[0], y: at[1], w: at[2], h: at[3] } : null;
        frames.set(session, { at, area, ids: new Set(area ? [] : at) });
      }
      await env.circle(session, at, {}, turns[session]);
      trace.push(`${session} 圈 ${at}`);
    } else if ((what === 3 || what === 4) && turns[session]) { // 助手加一到三个
      const batch = [];
      for (let n = 0; n <= int(3); n += 1) {
        const box = { x: column[session] + int(500), y: int(1200), w: 100, h: 60 };
        batch.push([await made(session, box), box]);
      }
      await env.agent(session, batch.map(([key, box]) => ({ op: 'set', path: `elements/${key}`, data: shape(box.x, box.y) })), turns[session]);
      const frame = frames.get(session);
      if (frame) {
        for (let grew = true; grew;) {
          grew = false;
          for (const [key, box] of batch) {
            if (!frame.ids.has(key) && gap(box, frameBox({ ...frame, ids: frame.ids }) ?? box) <= 160) {
              frame.ids.add(key);
              grew = true;
            }
          }
        }
      }
      trace.push(`${session} 加 ${batch.map(([key, box]) => `${key}@${box.x},${box.y}`)}`);
    } else if (what === 5) { // 人加
      const box = { x: column[session] + int(400), y: int(900), w: 100, h: 60 };
      const key = await made('person', box);
      await env.person([{ op: 'set', path: `elements/${key}`, data: shape(box.x, box.y) }]);
      trace.push(`人加 ${key}`);
    } else if (what === 6 && live.length) { // 挪
      const key = live[int(live.length)];
      const thing = things.get(key);
      thing.box = { ...thing.box, x: thing.box.x + int(80) - 40, y: thing.box.y + int(80) - 40 };
      await env.person([{ op: 'update', path: `elements/${key}`, patch: { x: thing.box.x, y: thing.box.y } }]);
      trace.push(`挪 ${key}`);
    } else if (what === 7 && live.length) { // 删
      const key = live[int(live.length)];
      things.get(key).there = false;
      await env.person([{ op: 'delete', path: `elements/${key}` }]);
      trace.push(`删 ${key}`);
    } else if (what === 8) { // 撤销一次删除
      const gone = [...things].filter(([, thing]) => !thing.there).map(([key]) => key);
      if (!gone.length) continue;
      const key = gone[int(gone.length)];
      const thing = things.get(key);
      thing.there = true;
      await env.person([{ op: 'set', path: `elements/${key}`, data: shape(thing.box.x, thing.box.y) }]);
      trace.push(`撤销删 ${key}`);
    }
    dropEmpty();
    const told = Object.fromEntries((await env.work()).map((one) => [one.session, one.ids.filter((key) => things.get(key).there).sort()]));
    const want = Object.fromEntries([...frames].map(([name, frame]) => [name, [...frame.ids].filter((key) => things.get(key).there).sort()]));
    assert.deepEqual(told, want, `种子 ${seed} 第 ${step} 步\n${trace.join('\n')}`);
  }
}
