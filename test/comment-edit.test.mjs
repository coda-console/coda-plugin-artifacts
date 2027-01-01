// 批注里改一句：只有人自己写的、还没到过助手手里的能改（items.mjs 的 reachedAgent，comments.mjs 的 edit）。
// 「到过」的真值直接看发出去的信里有没有这句话、助手有没有在它后面说过话，不看账。
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { callsBooked, itemsIn } from './support/items.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { ledgerOf, ledgerPath } from './support/queue.mjs';
import { random } from './support/random.mjs';

const onElement = (text) => ({ anchor: '#wb-e3', label: 'Shape "e3"', location: { ids: ['e3'] }, text });

/** `how`：下一次投递怎么答——'ok' 送到，'fail' 会话归档了，'down' 这一次不通，'hold' 扣着，等 `pending` 里那一项被放开。`by`：按会话另定。 */
async function world(t) {
  const mail = { how: 'ok', delivered: [], pending: [] };
  const env = await baselineEnv(t, {
    tell: (session, text, call) => {
      const letter = { text, call };
      const how = mail.by?.[session] ?? mail.how;
      if (how === 'fail') return { told: false };
      if (how === 'down') throw new Error('暂时不通');
      if (how === 'ok') {
        mail.delivered.push(letter);
        mail.onTell?.();
        return { told: true };
      }
      return new Promise((done) => {
        mail.pending.push({ letter, answer: (told) => { if (told) mail.delivered.push(letter); done({ told }); } });
      });
    },
  });
  const thread = async (id) => (await env.comments.list(env.id)).threads.find((one) => one.id === id);
  const sentOf = async (id) => (await env.comments.forView(env.id, await thread(id))).messages.map((one) => Boolean(one.sent));
  const send = (id) => env.comments.send(env.id, id, { session: 's1' });
  const edit = (id, message, text) => env.comments.edit(env.id, id, message, text);
  return { env, mail, thread, sentOf, send, edit };
}

test('改一句：没发的能改；发过的不能（字没变的重交照常回答）；撤回了也算发过；新说的那句还能改', async (t) => {
  const { env, sentOf, send, edit } = await world(t);
  const made = await env.comments.create(env.id, onElement('第一句'));
  const [first] = made.messages;
  await edit(made.id, first.id, '第一句（改过）');
  assert.deepEqual(await sentOf(made.id), [false]);
  await send(made.id);
  assert.deepEqual(await sentOf(made.id), [true]);
  await assert.rejects(edit(made.id, first.id, '偷偷换掉'), { code: 'conflict', message: /已经发给助手了/ });
  assert.equal((await edit(made.id, first.id, '第一句（改过）')).messages[0].text, '第一句（改过）');
  await env.comments.withdraw(env.id, { item: `${made.id}#1`, session: 's1' });
  await assert.rejects(edit(made.id, first.id, '撤回以后换掉'), { code: 'conflict' });
  const after = await env.comments.reply(env.id, made.id, '第二句');
  assert.deepEqual(await sentOf(made.id), [true, false]);
  assert.equal((await edit(made.id, after.messages[1].id, '第二句（改过）')).messages[1].text, '第二句（改过）');
  // 盘上的形状没变：`sent` 是算出来的。
  assert.doesNotMatch(await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8'), /"sent"/);
});

test('改一句：没送到的还能改；助手在它后面说过话的不能；助手的话谁也改不了', async (t) => {
  const { env, mail, sentOf, send, edit } = await world(t);
  const made = await env.comments.create(env.id, onElement('先记着'));
  mail.how = 'fail';
  await assert.rejects(send(made.id), { code: 'unavailable' });
  assert.deepEqual(await sentOf(made.id), [false]);
  await edit(made.id, made.messages[0].id, '没送到，改一下');
  const answered = await env.comments.agentReply(env.id, made.id, '好的');
  assert.deepEqual(await sentOf(made.id), [true, false]);
  await assert.rejects(edit(made.id, made.messages[0].id, '再换'), { code: 'conflict' });
  await assert.rejects(edit(made.id, answered.messages[1].id, '换掉助手的话'), { code: 'invalid' });
});

test('正在发的那几句不让改；发的时候另说的一句不算发过（同一毫秒里说的也是）；没送到就放开', async (t) => {
  // 钟停住：取信和紧跟着说的一句落在同一毫秒。
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const told of [true, false]) {
    const { env, mail, sentOf, send, edit } = await world(t);
    const made = await env.comments.create(env.id, onElement('在路上'));
    mail.how = 'hold';
    const going = send(made.id).then(() => 'ok', () => 'fail');
    await waitFor(() => mail.pending.length === 1, '信发出去了');
    await assert.rejects(edit(made.id, made.messages[0].id, '路上改'), { code: 'conflict', message: /正在发给助手/ });
    // 马上跟着说的一句：信里没有它，时刻再近也不能算成发过。
    const more = await env.comments.reply(env.id, made.id, '路上又说一句');
    await edit(made.id, more.messages[1].id, '路上又说一句（改）');
    mail.pending[0].answer(told);
    assert.equal(await going, told ? 'ok' : 'fail');
    assert.deepEqual(await sentOf(made.id), [told, false]);
    if (!told) await edit(made.id, made.messages[0].id, '没送到，改得了');
  }
});

test('信送到了、账没写进去：这几句照样算发过、不能改；再点只补账；又添一句再发，新旧都算', async (t) => {
  for (const queued of [false, true]) {
    const { env, mail, thread, sentOf, send, edit } = await world(t);
    const dir = join(env.state, 'files', env.id);
    t.after(() => chmodSync(dir, 0o700));
    const made = await env.comments.create(env.id, onElement('第一句'));
    await env.comments.agentReply(env.id, made.id, '好的');
    await env.comments.reply(env.id, made.id, '第二句');
    if (queued) await env.comments.enqueue(env.id, { thread: made.id, session: 's1' });
    const hand = () => (queued ? env.comments.handout(env.id, { session: 's1' }) : send(made.id));
    const refused = async () => {
      for (const one of (await thread(made.id)).messages.filter((message) => message.author.kind === 'person')) {
        await assert.rejects(edit(made.id, one.id, '偷偷换掉'), { code: 'conflict', message: /已经发给助手了/ });
      }
    };
    mail.onTell = () => chmodSync(dir, 0o500); // 信发出去的那一刻起账写不进
    await assert.rejects(hand(), { code: 'internal' });
    mail.onTell = null;
    assert.deepEqual(await sentOf(made.id), [true, false, true], '账还写不进的时候');
    await refused();
    chmodSync(dir, 0o700);
    await hand();
    assert.equal(mail.delivered.length, 1, '还是那一封信');
    assert.match(await readFile(join(dir, 'comments.json'), 'utf8'), /"letters"/, '账补上了');
    await refused();
    await env.comments.reply(env.id, made.id, '第三句');
    assert.deepEqual(await sentOf(made.id), [true, false, true, false]);
    if (queued) await env.comments.enqueue(env.id, { thread: made.id, session: 's1' });
    await hand();
    assert.equal(mail.delivered.length, 2);
    assert.deepEqual(await sentOf(made.id), [true, false, true, true]);
    await refused();
  }
});

test('随机：建、回、改、发（送到、没送到、扣着）、攒着一起交、撤回、助手回话混着来，和看信的笨办法一致', async (t) => {
  let partly = 0; // 一起交时有的组送到、有的没送到的次数
  let unbooked = 0; // 一起交时送到了、这一次一组都没记上的次数
  let half = 0; // 一起交时有的组记上了、有的送到了没记上的次数
  const SEEDS = Number(process.env.SEEDS) || 40;
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const { env, mail, send, edit } = await world(t);
    const rand = random(seed);
    let said = 0;
    /** 一句话带一个不重样的记号，改了字记号还在：信里有没有它，一眼看得出。 */
    const words = (mark) => `话${mark}; 第${rand.int(1000)}稿`;
    const marks = new Map(); // 批注编号 → 记号
    const reached = new Set(); // 记号
    const note = ({ text }) => { for (const [, mark] of text.matchAll(/话(\d+);/g)) reached.add(Number(mark)); };
    const threads = async () => (await env.comments.list(env.id)).threads;
    const flying = []; // 扣着的投递：{ answer, done, marks }
    const log = [];
    const why = () => `种子 ${seed}：\n${log.join('\n')}`;
    let seen = 0;
    const settle = () => { while (seen < mail.delivered.length) note(mail.delivered[seen++]); };
    const tellHow = () => (mail.how = rand.pick(flying.length ? ['ok', 'fail'] : ['ok', 'ok', 'fail', 'hold']));

    for (let step = 0; step < 30; step += 1) {
      const all = await threads();
      const open = all.filter((one) => one.status === 'open');
      // 收过了、之后谁也没再说话的，再交不另写信（start-now-random 管）：这里不交它。
      const { rounds: kept = {} } = await ledgerOf(env).catch(() => ({}));
      const heard = (one, to) => one.agent?.status === 'delivered' && one.messages.every(({ id }) => !marks.has(id) || reached.has(marks.get(id)))
        && !kept[one.id]?.at(-1)?.end && kept[one.id]?.at(-1)?.letters.some((letter) => [one.mark?.session, to].includes(letter.to));
      const op = all.length === 0 ? 'create' : rand.pick(['create', 'reply', 'reply', 'edit', 'edit', 'edit', 'send', 'handout', 'handout', 'withdraw', 'agent', 'land']);
      if (op === 'create' && all.length < 4) {
        // 一半带记号：交出时给记号上的会话。
        const asker = rand.int(2) ? rand.pick(['s1', 's2', 's3']) : undefined;
        const made = await env.comments.create(env.id, { ...onElement(words(++said)), ...(asker ? { mark: { id: `m${said}`, session: asker } } : {}) });
        marks.set(made.messages[0].id, said);
        log.push(`${step} 新建 话${said}${asker ? ` 记着 ${asker}` : ''}`);
      } else if (op === 'reply' && open.length) {
        const one = rand.pick(open);
        const out = await env.comments.reply(env.id, one.id, words(++said));
        marks.set(out.messages.at(-1).id, said);
        log.push(`${step} 回一句 话${said}`);
      } else if (op === 'agent' && open.length) {
        const one = rand.pick(open);
        await env.comments.agentReply(env.id, one.id, '助手的话');
        for (const message of one.messages) if (marks.has(message.id)) reached.add(marks.get(message.id));
        log.push(`${step} 助手回 ${one.id.slice(0, 6)}`);
      } else if (op === 'edit') {
        const one = rand.pick(all);
        const mine = one.messages.filter((message) => message.author.kind === 'person');
        if (!mine.length) continue;
        const target = rand.pick(mine);
        const mark = marks.get(target.id);
        const next = rand.int(5) === 0 ? target.text : words(mark);
        const locked = reached.has(mark) || flying.some((going) => going.marks.has(mark));
        const outcome = await edit(one.id, target.id, next).then(() => 'ok', (error) => error.code);
        assert.equal(outcome, locked && next !== target.text ? 'conflict' : 'ok', `${why()}\n改 话${mark}`);
        log.push(`${step} 改 话${mark} → ${outcome}`);
      } else if (op === 'send') {
        // 内容没变时再点一次发送，共用扣着的那一次投递（不会另发一封）：这里不等它，扣着的线程先不发。
        const free = open.filter((one) => !heard(one, 's1') && !flying.some((going) => going.thread === one.id));
        if (!free.length) continue;
        const one = rand.pick(free);
        const how = tellHow();
        const before = mail.pending.length;
        const done = send(one.id).then(() => true, () => false);
        if (how === 'hold') {
          await waitFor(() => mail.pending.length > before, why());
          const held = mail.pending.at(-1);
          flying.push({ thread: one.id, answer: held.answer, done, marks: new Set([...held.letter.text.matchAll(/话(\d+);/g)].map(([, mark]) => Number(mark))) });
        } else await done;
        log.push(`${step} 发 ${one.id.slice(0, 6)}（${how}）`);
      } else if (op === 'handout' && open.length && !flying.length) {
        const to = rand.pick(['s1', 's2', 's3']);
        for (const one of open.filter((one) => rand.int(2) && !heard(one, to))) await env.comments.enqueue(env.id, { thread: one.id, session: 's1' });
        const waiting = (await env.comments.queue(env.id)).queue.map((one) => one.thread);
        if (open.some((one) => waiting.includes(one.id) && heard(one, to))) continue; // 上次给别人没送到、留下来的
        const all = await threads();
        const talked = new Map(all.map((one) => [one.id, one.messages.filter((message) => marks.has(message.id)).map((message) => marks.get(message.id))]));
        const marksIn = (letters) => new Set(letters.flatMap((letter) => [...letter.text.matchAll(/话(\d+);/g)].map(([, mark]) => Number(mark))));
        const outcomes = () => Object.fromEntries(['s1', 's2', 's3'].map((one) => [one, rand.pick(['ok', 'ok', 'fail', 'down'])]));
        const deliver = () => env.comments.handout(env.id, { session: 's1', to }).then((answer) => answer, (error) => error.code);
        const from = mail.delivered.length;
        mail.how = 'ok';
        mail.by = outcomes();
        let out;
        // 有时账写不成：扣住一组的收件会话，等别的组各自记完账，锁住目录再放开它。记上的照记，这一组账和队列不动，马上再点只补记、不重送。
        if (waiting.length && rand.int(2)) {
          const askerOf = (thread) => all.find((one) => one.id === thread).mark?.session ?? to;
          const held = rand.pick(waiting.map(askerOf));
          mail.by[held] = 'hold';
          // 每一组最后落到哪一种：问话的会话再也收不到了（fail）就改给 `to`。
          const fate = (thread) => mail.by[mail.by[askerOf(thread)] === 'fail' ? to : askerOf(thread)];
          const landing = new Set(waiting.filter((thread) => fate(thread) === 'ok').map(askerOf)).size;
          const stuck = waiting.filter((thread) => fate(thread) === 'hold');
          const recorded = async () => {
            const booked = callsBooked((await ledgerOf(env)).rounds);
            return mail.delivered.slice(from).every(({ call }) => booked.includes(call));
          };
          let answered = mail.pending.length;
          let over = false;
          const going = deliver().finally(() => { over = true; });
          await waitFor(() => mail.pending.length > answered || over, why());
          await waitFor(async () => mail.delivered.length - from === landing && await recorded(), why());
          const before = await readFile(ledgerPath(env), 'utf8');
          const dir = join(env.state, 'files', env.id);
          chmodSync(dir, 0o500);
          try {
            while (!over) {
              while (answered < mail.pending.length) mail.pending[answered++].answer(true);
              await new Promise((done) => setTimeout(done, 1));
            }
            out = await going;
          } finally {
            chmodSync(dir, 0o700);
          }
          assert.equal(await readFile(ledgerPath(env), 'utf8'), before, `${why()}\n没记上的那组账和队列不动`);
          if (landing) {
            assert.deepEqual(out.unrecorded?.map((one) => one.thread).toSorted(), stuck.toSorted(), `${why()}\n送到了没记上的照实列`);
            half += 1;
          } else {
            assert.equal(out, 'internal', `${why()}\n一组都没记上`);
            unbooked += 1;
          }
          const got = marksIn(mail.delivered.slice(from));
          const again = mail.delivered.length;
          mail.by = outcomes();
          out = await deliver();
          assert.deepEqual([...marksIn(mail.delivered.slice(again))].filter((mark) => got.has(mark)), [], `${why()}\n送到过的重送了`);
          log.push(`${step} 一起交给 ${to}，账没写成（扣着 ${held}，先记上 ${landing} 组）`);
        } else {
          out = await deliver();
        }
        mail.by = undefined;
        // 信里有它的话的移出队列，没有的原样留着。
        const went = marksIn(mail.delivered.slice(from));
        const left = (await env.comments.queue(env.id)).queue.map((one) => one.thread);
        assert.deepEqual(left.toSorted(), waiting.filter((thread) => !talked.get(thread).some((mark) => went.has(mark))).toSorted(), `${why()}\n一起交给 ${to}`);
        // 送到的每一封都记在它信里那几条的那一轮上；一封信只送一次。
        const { rounds } = await ledgerOf(env);
        for (const { text, call } of mail.delivered.slice(from)) {
          for (const item of itemsIn(text)) {
            const [thread, round] = item.split('#');
            assert.ok(callsBooked({ [thread]: rounds?.[thread]?.filter((one) => one.round === Number(round)) ?? [] }).includes(call), `${why()}\n账上没有 ${call} ${item}`);
          }
        }
        assert.equal(new Set(mail.delivered.map(({ call }) => call)).size, mail.delivered.length, `${why()}\n同一封送了两次`);
        if (out.undelivered) {
          partly += 1;
          assert.deepEqual(out.undelivered.map((one) => one.thread).toSorted(), left.toSorted(), `${why()}\n没送到的就是留下的`);
        }
        log.push(`${step} 一起交给 ${to} → ${typeof out === 'string' ? out : `${out.items.length} 条，没送到 ${out.undelivered?.length ?? 0}`}`);
      } else if (op === 'withdraw' && !flying.length) {
        const { threads: stations } = await env.comments.queue(env.id);
        const out = Object.values(stations).map((one) => one.round).filter((round) => round?.state === 'delivered');
        if (!out.length) continue;
        const round = rand.pick(out);
        await env.comments.withdraw(env.id, { item: round.item, session: 's1' });
        log.push(`${step} 撤回 ${round.item.slice(0, 6)}`);
      } else if (op === 'land' && flying.length) {
        const going = flying.shift();
        const told = rand.int(3) > 0;
        mail.how = rand.pick(['ok', 'fail']); // 带记号的那一封：提问的会话归档了还要改投，这一次别再扣着
        going.answer(told);
        await going.done;
        log.push(`${step} 扣着的那封${told ? '送到了' : '没送到'}`);
      }
      settle();
      for (const one of await threads()) {
        const shown = await env.comments.forView(env.id, one);
        for (const [at, message] of shown.messages.entries()) {
          if (!marks.has(message.id)) continue;
          assert.equal(Boolean(message.sent), reached.has(marks.get(message.id)), `${why()}\n线程 ${one.id} 第 ${at} 句（话${marks.get(message.id)}）`);
        }
      }
    }
    mail.how = 'fail';
    for (const going of flying) {
      going.answer(false);
      await going.done;
    }
    await env.buffer.close(); // 一颗一关：二百个都开着盯目录，机器吃不住
  }
  assert.ok(partly > SEEDS / 20, `有的送到、有的没送到只碰上 ${partly} 次`);
  assert.ok(unbooked > SEEDS / 20, `只碰上 ${unbooked} 次一组都没记上`);
  assert.ok(half > SEEDS / 20, `只碰上 ${half} 次记上一部分`);
});

test('「编辑」给谁：自己的、还没发的；不按显示的名字认', async () => {
  const { createComments } = await editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' })('editor-kit/src/collab/comments');
  const comments = createComments({ canComment: () => true, viewerName: () => '你' });
  await comments.start({ onChange: () => () => {}, list: async () => [] });
  const mine = { author: { kind: 'person', name: '我' }, text: 'x' };
  assert.equal(comments.canEdit(mine), true);
  assert.equal(comments.canEdit({ ...mine, sent: true }), false);
  assert.equal(comments.canEdit({ ...mine, author: { kind: 'agent', name: '助手' } }), false);
  comments.store.setState({ self: { id: 'owner', name: '你' } });
  assert.equal(comments.canEdit({ ...mine, author: { kind: 'person', name: '别的叫法', id: 'owner' } }), true);
  assert.equal(comments.canEdit({ ...mine, author: { kind: 'person', name: '你', id: 'someone' } }), false);
});

test('没发出去的批注署名是「我」，和发出去的一样', async () => {
  const { createComments } = await editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' })('editor-kit/src/collab/comments');
  assert.equal(createComments({ canComment: () => true }).viewerName(), '我');
});
