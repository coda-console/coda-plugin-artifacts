// 「当场开始」的随机先后：按、连点、两处一起点、说话、撤回、助手读和写、回音丢了、叫的那一刻重启、账没写成，混着来。
// 判据只看后端收下了什么：人说的一次话，聊天里最多多出一条，也不会又叫又留话；答了「交出去了」的，那边一定有。
// 后一半是叫的途中有别的动作的，判据写在 roundAmid 上；说不准的时候关掉、改投、几组一起交的，写在 roundParts 上。
// START_SEEDS=从-到 换一段种子跑；START_TRACE=1 红了时把每一步叫了谁、账上怎样一起打出来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { callId } from '../plugin/lib/letters.mjs';
import { random } from './support/random.mjs';
import { failRename } from './support/faults.mjs';
import { report, writeText } from './support/items.mjs';
import { dequeue, draft, enqueue, handout, itemOf, itemsOf, ledgerPath, post, queueState, withdraw } from './support/queue.mjs';
import { FILE } from './support/env.mjs';
import { archivedSessions, rowsOf, send, startable } from './support/start.mjs';

const [from, to] = (process.env.START_SEEDS ?? '1-24').split('-').map(Number);
const seen = { taken: 0, told: 0, unknown: 0, crash: 0, merged: 0, unwritten: 0 };

async function round(t, seed) {
  const { next: rand, pick } = random(seed);
  const chance = (p) => rand() < p;
  let dying = false;
  const env0 = await startable(t, {
    answerMs: 20,
    answers: () => (dying ? 'die' : pick(['ok', 'ok', 'ok', 'ok', 'lost', 'lost', 'gone', 'gone', 'mute', 'muted', 'refuse'])),
  });
  const { world } = env0;
  const flows = world.listing;
  let env = env0;
  const { told } = env0;
  /** 每条批注：给谁，这一次话以来收下的几条、留过的话几封，had：早先的一封里已经有了 */
  const threads = [];
  const words = (n) => `第 ${seed} 颗第 ${n} 句`;
  let said = 0;
  for (const [label, mark] of [['e3'], ['e4'], ['e5', { id: 'm5', session: 's2', say: '说一句' }]]) {
    said += 1;
    const made = mark
      ? (await post(env, 'comments/create', { anchor: '', label, location: {}, text: words(said), session: 's1', mark })).body.thread
      : await draft(env, label, { text: words(said) });
    threads.push({ id: made.id, to: mark?.session ?? 's1', taken: 0, told: 0 });
  }
  const trail = [];
  const trace = [];
  const why = () => `种子 ${seed}：${trail.join(' → ')}${trace.length ? `\n${trace.join('\n')}` : ''}`;
  const stale = new Set();
  /** 账上记着的信，各是哪一次叫。 */
  const bookedCalls = async () => new Set((await itemsOf(env)).flatMap((item) => item.letters.map(({ letter, to: whom }) => callId(letter, whom))));
  /**
   * 这一条重新算起：人又说了话、撤回了，或者助手做了。和它在同一封、还说不准收没收的那几条也重新算：那封信有一条变了，整封都不再原样叫（docs/module-api.md 第 10 节）。
   * 助手做的（`did`）是早先那一轮时，后来那封说不准的还在，收下了的仍然算一条；做的就是那一封里的，再点就是另一次了。
   */
  async function again(one, did) {
    const booked = await bookedCalls();
    const loose = world.taken.filter(({ message, id }) => mentions(message, one) && !booked.has(id) && !stale.has(id));
    if (!did) for (const { id } of loose) stale.add(id);
    for (const each of threads) if (each === one || (!did && loose.some(({ message }) => mentions(message, each)))) Object.assign(each, { taken: 0, told: 0 });
    one.had = loose.length > 0;
    if (did && loose.some(({ message }) => !message.includes(`批注 ${did}]`))) one.taken = 1;
  }
  const mentions = (text, one) => text.includes(`${one.id}#`);

  /** 话都交到了（没有说不准的信在路上）、那一轮助手已经在做或报过结果：再点是催它、要它重做，另算一次。几条合着的一封，点其中一条就都交到了。 */
  async function settled() {
    const [items, booked] = [await itemsOf(env), await bookedCalls()];
    for (const one of threads) {
      const loose = world.taken.some(({ message, id }) => mentions(message, one) && !booked.has(id) && !stale.has(id));
      if (!loose && ['processing', 'done', 'failed'].includes(items.findLast((item) => item.thread === one.id)?.state)) Object.assign(one, { taken: 0, told: 0, had: true });
    }
  }

  /** 按一次（或几处一起按），看后端那边多了什么。 */
  async function press({ crash = false, unwritten = false } = {}) {
    await settled();
    const [takenBefore, toldBefore] = [world.taken.length, told().length];
    world.listing = chance(0.12) ? { workflows: [] } : flows;
    const jobs = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, n) => {
      if (chance(0.3)) return { all: true };
      return { one: pick(threads), session: pick(['s1', 's1', 's3']), operation: `op-${trail.length}-${chance(0.4) ? 0 : n}` };
    });
    const first = jobs[0].one;
    if (first && chance(0.6)) for (const job of jobs.slice(1)) if (job.one) job.one = first;
    if (jobs.some((job) => job.all)) await enqueue(env, threads.filter(() => chance(0.7)).map((one) => one.id).concat(threads[0].id));
    trail.push(`${crash ? '停' : unwritten ? '账没写成' : '按'}[${jobs.map((job) => (job.all ? '全部' : threads.indexOf(job.one))).join()}]${world.listing === flows ? '' : '(叫不了)'}`);
    const calledBefore = world.calls.length;
    dying = crash;
    const restore = unwritten ? failRename(ledgerPath(env)) : null;
    const answers = [];
    const running = Promise.all(jobs.map(async (job) => {
      const answer = await (job.all ? handout(env, { session: 's1' }) : send(env, job.one, { session: job.session, to: 's1', operation: job.operation }));
      answers.push({ job, ...answer });
    }));
    if (crash) {
      let done = false;
      running.then(() => { done = true; });
      const calls = world.calls.length;
      while (!done && world.calls.length === calls) await new Promise((resolve) => { setImmediate(resolve); });
      env = await env0.restart();
      seen.crash += 1;
    } else await running;
    restore?.();
    dying = false;
    const [fresh, letters] = [world.taken.slice(takenBefore), told().slice(toldBefore)];
    const rows = await rowsOf(env);
    const booked = await bookedCalls();
    if (process.env.START_TRACE) {
      const calls = world.calls.slice(calledBefore).map(({ id, message }) => `${id.slice(0, 4)}${world.taken.some((each) => each.id === id) ? ' 收下' : ''}${booked.has(id) ? ' 记上' : ''} [${threads.flatMap((one, n) => (mentions(message, one) ? [n] : []))}]`);
      trace.push(`${trail.at(-1)}：叫 ${calls.join('、') || '没叫'}；答 ${answers.map((one) => one.status)}；留话 ${letters.length}`);
    }
    for (const one of threads) {
      const got = fresh.filter((each) => mentions(each.message, one)).length;
      const left = letters.filter((text) => mentions(text, one)).length;
      assert.ok(!(left > 0 && (one.taken > 0 || got > 0)), `收下了又留了一遍话（${threads.indexOf(one)}）\n${why()}`);
      one.taken += got;
      one.told += left;
      assert.ok(one.taken <= 1, `聊天里同样的话多了 ${one.taken} 条（${threads.indexOf(one)}）\n${why()}`);
      seen.taken += got;
      seen.told += left;
    }
    for (const { job, status, body } of answers) {
      const handed = job.all ? (body.items ?? []).map((item) => item.split('#')[0]) : status === 200 ? [job.one.id] : [];
      for (const id of handed) {
        const one = threads.find((each) => each.id === id);
        assert.ok(one.taken + one.told > 0 || one.had, `答了交出去了，那边没有（${threads.indexOf(one)}）\n${why()}`);
      }
      if (status !== 200) {
        seen.unknown += 1;
        if (!job.all) assert.notEqual(rows[job.one.id], undefined, `没交成，记录里也看不到\n${why()}`);
      }
    }
    if (answers.length > 1 && fresh.length === 1) seen.merged += 1;
    if (unwritten) seen.unwritten += 1;
    // 叫过而账上没有的，记录里都说得出「说不准」。
    for (const each of fresh) {
      if (booked.has(each.id)) continue;
      for (const one of threads.filter((candidate) => mentions(each.message, candidate))) assert.ok(['unknown', 'told'].includes(rows[one.id]?.result), `叫过了，哪儿都看不出来（${rows[one.id]?.result}）\n${why()}`);
    }
  }

  for (let step = 0; step < 14; step += 1) {
    if (process.env.START_TRACE) trace.push(`  账 ${(await itemsOf(env)).map((one) => `${threads.findIndex(({ id }) => id === one.thread)}#${one.round} ${one.state}`).join('、')}`);
    const dice = rand();
    if (dice < 0.5) await press();
    else if (dice < 0.58) await press({ crash: true });
    else if (dice < 0.64) await press({ unwritten: true });
    else if (dice < 0.76) {
      const one = pick(threads);
      said += 1;
      trail.push(`说[${threads.indexOf(one)}]`);
      assert.equal((await post(env, 'comments/reply', { thread: one.id, text: words(said), session: 's1' })).status, 200);
      await again(one);
    } else if (dice < 0.8) {
      trail.push('重启');
      env = await env0.restart();
    } else {
      const items = (await itemsOf(env)).filter((one) => one.state === 'delivered');
      // 收下了、账上还没有的，那边的助手也会拿着编号来。
      const booked = await bookedCalls();
      const loose = world.taken.filter((each) => !booked.has(each.id) && !stale.has(each.id)).flatMap((each) => [...each.message.matchAll(/批注 (t-\S+#\d+)\]/g)].map(([, item]) => ({ item, to: each.session, thread: item.split('#')[0] })))
        .filter(({ thread }) => threads.find((one) => one.id === thread).taken > 0);
      const list = [...items, ...loose.slice(-1)];
      if (list.length === 0) continue;
      const item = pick(list);
      const one = threads.find((each) => each.id === item.thread);
      const what = pick(['读', '写', '报', '撤']);
      trail.push(`${what}[${threads.indexOf(one)}]`);
      if (what === '读') await env.call('threads', { file: FILE, thread: item.item }, item.to);
      else if (what === '写') await writeText(env, words(step), { item: item.item, session: item.to }).then(() => again(one, item.item), () => {});
      else if (what === '报') await report(env, item.item, pick(['done', 'failed']), { session: item.to }).then(() => again(one, item.item), () => {});
      else if ((await withdraw(env, item.item)).status === 200) await again(one);
    }
  }
  // 最后网络好了：没交出去的都再点一次，全交得成，还是一条。
  world.answers = () => 'ok';
  trail.push('都好了');
  world.listing = flows;
  for (const one of threads) {
    await settled();
    const before = [world.taken.length, told().length];
    const { status } = await send(env, one);
    assert.equal(status, 200, why());
    one.taken += world.taken.slice(before[0]).filter((each) => mentions(each.message, one)).length;
    assert.ok(one.taken <= 1, `最后再点，多了一条\n${why()}`);
    assert.equal(told().length, before[1], `最后再点，改成了留话\n${why()}`);
  }
}

for (let seed = from; seed <= to; seed += 1) test(`随机：一次话最多多出一条，种子 ${seed}`, (t) => round(t, seed));

// ---- 叫的途中有别的动作 ----

const AMID = ['说', '改', '删', '撤', '换会话', '归档', '关开', '移出', '读', '写', '报'];
const amid = Object.fromEntries(AMID.map((what) => [`途中${what}`, 0]));

/**
 * 信正叫着的时候：补话、改话、删话、撤回、换一个会话再交、会话归档、关掉再开、移出待交、助手来读来写来报。判据不看实现：
 * ① 途中没有别的动作时：同一个会话里，话没变过的一段，聊天里最多多一条，也不会叫了又留话。两种放过：先留了话、网络好了又叫（那时页面上没有按钮）；人自己换了会话再换回来。
 * ② 答了「交出去了」的，那几句人的话真的都到过某个会话。
 * ③ 最后网络好了各点一次，还开着的批注，人说过的每一句都到过。
 */
async function roundAmid(t, seed) {
  const { next: rand, pick } = random(seed);
  const chance = (p) => rand() < p;
  let during = null;
  let amidst; // 途中的那件事做完没有
  let calm = false;
  const sessions = archivedSessions();
  const env0 = await startable(t, {
    answerMs: 20,
    sessions,
    answers: async () => {
      const job = during;
      during = null;
      // 助手来读来写的要等这一次叫完，不能反过来干等它：给一小会儿，没完的后面再收。
      if (job) await Promise.race([amidst = job(), new Promise((resolve) => { setTimeout(resolve, 30); })]);
      return calm ? 'ok' : pick(['ok', 'ok', 'ok', 'ok', 'lost', 'gone', 'mute', 'muted', 'refuse']);
    },
  });
  const { world, told } = env0;
  let env = env0;
  const trail = [];
  const why = () => `种子 ${seed}：${trail.join(' → ')}`;
  let count = 0;
  const words = () => `话${seed}_${(count += 1)}。`;
  const threads = [];
  for (const label of ['e3', 'e4', 'e5']) {
    const text = words();
    const made = await draft(env, label, { text });
    threads.push({ id: made.id, said: [{ id: made.messages[0].id, text }], gone: false, since: 0, got: '' });
  }
  const live = () => threads.filter((one) => !one.gone);
  const mentions = (text, one) => text.includes(`${one.id}#`);
  /** 有一条的话变了：和它在同一封里的也会另发一封（docs/module-api.md 第 10 节），都从头算。 */
  const afresh = () => { for (const one of live()) one.since += 1; };
  const landed = new Set();
  let [taken, left] = [0, 0];
  const arrivals = () => {
    const fresh = [...world.taken.slice(taken).map((one) => ({ text: one.message, to: one.session })), ...told().slice(left).map((text) => ({ text, to: null }))];
    [taken, left] = [world.taken.length, told().length];
    for (const { text } of fresh) for (const one of threads) if (mentions(text, one)) one.got += text;
    return fresh;
  };
  const answers = []; // 途中又交的一次也在里面
  const press = async (job, to) => {
    const before = new Map(threads.map((one) => [one.id, one.said.map(({ text }) => text)]));
    const answer = await (job.all ? handout(env, { to }) : send(env, job.one, { to, operation: job.operation }));
    answers.push({ job, before, ...answer });
  };

  async function act(what, one) {
    const resolve = (resolved) => post(env, 'comments/resolve', { thread: one.id, resolved, session: 's1' });
    if (what === '说') {
      const text = words();
      const { status, body } = await post(env, 'comments/reply', { thread: one.id, text, session: 's1' });
      assert.equal(status, 200, why());
      one.said.push({ id: body.thread.messages.at(-1).id, text });
      afresh();
    } else if (what === '改') {
      const last = one.said.at(-1);
      const text = words();
      if ((await post(env, 'comments/edit', { thread: one.id, message: last.id, text, session: 's1' })).status !== 200) return;
      last.text = text;
      afresh();
    } else if (what === '删') {
      // 有几句的删最后一句，只剩一句的整条删。
      const last = one.said.length > 1 ? one.said.at(-1) : null;
      if ((await post(env, 'comments/remove', { thread: one.id, ...(last ? { message: last.id } : {}), session: 's1' })).status !== 200) return;
      if (last) one.said.pop();
      else one.gone = true;
      afresh();
    } else if (what === '撤') {
      const item = (await itemsOf(env)).findLast((each) => each.thread === one.id);
      if (item && (await withdraw(env, item.item)).status === 200) afresh();
    } else if (what === '关开') {
      await resolve(true);
      await resolve(false);
    } else if (what === '移出') await dequeue(env, [one.id]);
    else if (what === '归档') sessions[0].status.archived = !sessions[0].status.archived;
    else if (what === '换会话') await press({ one, operation: `amid-${trail.length}` }, 's2');
    else {
      const letter = world.taken.findLast((each) => mentions(each.message, one));
      const item = letter && [...letter.message.matchAll(/批注 (t-\S+#\d+)\]/g)].map(([, each]) => each).find((each) => each.startsWith(one.id));
      if (!item) return;
      const { session } = letter;
      const doing = what === '读' ? env.call('threads', { file: FILE, thread: item }, session) : what === '写' ? writeText(env, words(), { item, session }) : report(env, item, pick(['done', 'failed']), { session });
      await doing.catch(() => {}); // 撤回了的、写撞了的
      if (what !== '读') afresh();
    }
  }

  async function step() {
    if (live().length === 0) return;
    const to = pick(['s1', 's1', 's1', 's2']);
    const jobs = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, n) => (chance(0.35) ? { all: true } : { one: pick(live()), operation: `op-${trail.length}-${chance(0.4) ? 0 : n}` }));
    if (jobs.some((job) => job.all)) await enqueue(env, live().filter(() => chance(0.7)).map((one) => one.id).concat(live()[0].id));
    const what = chance(0.6) ? pick(AMID) : null;
    if (what) {
      const one = pick(live());
      during = async () => { amid[`途中${what}`] += 1; await act(what, one); };
    }
    trail.push(`按[${jobs.map((job) => (job.all ? '全部' : threads.indexOf(job.one)))}]给 ${to}${what ? `（途中${what}）` : ''}`);
    answers.length = 0;
    await Promise.all(jobs.map((job) => press(job, to)));
    during = null;
    await amidst;
    for (const { text, to: whom } of arrivals()) {
      for (const one of threads.filter((each) => mentions(text, each))) {
        if (what) { one.since += 1; continue; } // 前后的话分不清，只看 ②③
        if (one.last && one.last !== (whom ?? to)) one.since += 1;
        one.last = whom ?? to;
        const key = `${one.id}|${one.since}|${one.last}`;
        assert.ok(!landed.has(key), `① ${whom ? '同样的话多了一条' : '叫了又留话'}（${threads.indexOf(one)}）\n${why()}`);
        if (whom) landed.add(key);
        else one.since += 1;
      }
    }
    if (what === '改' || what === '删') return; // 说过的字变了，② 认不出
    for (const { job, before, status, body } of answers) {
      const handed = job.all ? (body.items ?? []).map((item) => item.split('#')[0]) : status === 200 ? [job.one.id] : [];
      assert.equal(new Set(handed).size, handed.length, `一条答了两遍\n${why()}`);
      for (const id of handed) {
        const { got } = threads.find((one) => one.id === id);
        assert.deepEqual(before.get(id).filter((text) => !got.includes(text)), [], `② 答了交出去了，那边没有\n${why()}`);
      }
    }
  }

  for (let n = 0; n < 12; n += 1) {
    const dice = rand();
    if (dice < 0.6) await step();
    else if (dice < 0.66) {
      trail.push('重启');
      env = await env0.restart();
    } else if (live().length > 0) {
      const what = pick(['说', '说', '改', '撤', '关开', '移出', '读', '写', '报', '归档', '删']);
      const one = pick(live());
      trail.push(`${what}[${threads.indexOf(one)}]`);
      await act(what, one);
    }
  }
  calm = true;
  sessions[0].status.archived = false;
  trail.push('都好了');
  for (const one of live()) {
    assert.equal((await send(env, one, { to: 's1' })).status, 200, why());
    arrivals();
    assert.deepEqual(one.said.map(({ text }) => text).filter((text) => !one.got.includes(text)), [], `③ 到最后也没到（${threads.indexOf(one)}）\n${why()}`);
  }
}

// ---- 说不准的时候关掉、改投、几组一起交 ----

const parts = { 关着时又交: 0, 新收件人来认: 0, 几样都有: 0, 一组都没成: 0, 途中关掉: 0 };

/**
 * 四条批注分给三个会话，每个会话通不通各是各的：单条点、换个会话点、全部发给助手、关掉、打开、收下了的那边拿编号来读。判据：
 * ① 关着的批注不会跟着别的一起叫出去；叫着的时候关掉的，隔一会儿自己再叫时也不带。
 * ② 收下了的会话拿着编号来过，账上就有它收的那一封，不管这一轮先前给过谁。
 * ③ 全部发给助手：成了的、没听到回音的、真没送到的，每一条都答对，没听到回音靠记号认得出。
 * ④ 话没变过，一个会话里不会多一条。放过一种：说不准的一封里关掉或又打开过一条，同一封的别的几条可能再到一遍（它们已经另发过，原来那封又原样叫了）。
 */
async function roundParts(t, seed) {
  const { next: rand, pick } = random(seed);
  const chance = (p) => rand() < p;
  const sessions = archivedSessions();
  const isArchived = (id) => sessions.find((one) => one.id === id).status.archived;
  const mode = { s1: 'ok', s2: 'ok', s3: 'ok' };
  let during = null;
  const trail = [];
  const why = () => `种子 ${seed}：${trail.join(' → ')}`;
  const wrong = []; // 叫的那一刻就看，不在假后端里抛
  let closedFirst = new Set(); // 这一次按下之前就关着的
  const threads = [];
  const inside = (text) => threads.filter((one) => text.includes(`${one.id}#`));
  const env0 = await startable(t, {
    answerMs: 20,
    sessions,
    answers: async (n, { session, message, id }) => {
      const recalled = env0.world.calls.slice(0, -1).some((one) => one.id === id && one.at === trail.length);
      for (const one of inside(message)) if (one.closed && (closedFirst.has(one) || recalled)) wrong.push(threads.indexOf(one));
      env0.world.calls.at(-1).at = trail.length;
      const how = mode[session];
      const job = during;
      if (job && how !== 'ok') {
        during = null;
        await job(message);
      }
      return how;
    },
  });
  const { world, told } = env0;
  let env = env0;
  for (const [label, to] of [['e3'], ['e4'], ['e5', 's2'], ['e8', 's3']]) {
    const text = `第 ${seed} 颗 ${label}`;
    const made = to
      ? (await post(env, 'comments/create', { anchor: '', label, location: {}, text, session: 's1', mark: { id: `m-${label}`, session: to, say: '说一句' } })).body.thread
      : await draft(env, label, { text });
    threads.push({ id: made.id, to: to ?? 's1', text, closed: false, since: 0, last: null });
  }
  const landed = new Set();
  let taken = 0;
  const arrivals = () => {
    for (const { message, session, id } of world.taken.slice(taken)) {
      for (const one of inside(message)) {
        if (split.has(id)) continue;
        if (one.last && one.last !== session) one.since += 1;
        one.last = session;
        const key = `${one.id}|${one.since}|${session}`;
        assert.ok(!landed.has(key), `④ 同样的话多了一条（${threads.indexOf(one)}）\n${why()}`);
        landed.add(key);
      }
    }
    taken = world.taken.length;
    assert.deepEqual(wrong, [], `① 关着的又交出去了\n${why()}`);
    assert.equal(told().length, 0, why());
  };
  /** 关掉、打开：同一封里的别的几条，另发过的和原来那封都可能到，记下是哪几封。 */
  const split = new Set();
  const mates = (one) => {
    for (const { message, id } of world.calls.filter((call) => inside(call.message).includes(one) && inside(call.message).length > 1)) {
      split.add(id);
      for (const other of inside(message)) if (other !== one) other.since += 1;
    }
  };
  const turn = async (one, closed) => {
    assert.equal((await post(env, 'comments/resolve', { thread: one.id, resolved: closed, session: 's1' })).status, 200, why());
    one.closed = closed;
    mates(one);
  };
  const press = async (run) => {
    closedFirst = new Set(threads.filter((one) => one.closed));
    if (closedFirst.size > 0) parts.关着时又交 += 1;
    let shut = null;
    during = chance(0.25) ? async (message) => {
      shut = pick(inside(message).filter((one) => !one.closed));
      parts.途中关掉 += 1;
      await turn(shut, true);
    } : null;
    const answer = await run();
    during = null;
    if (shut) trail[trail.length - 1] += `（途中关[${threads.indexOf(shut)}]）`;
    arrivals();
    return { ...answer, shut };
  };

  async function all() {
    const stations = (await queueState(env)).threads;
    const ready = threads.filter((one) => !one.closed && ['draft', 'queued'].includes(stations[one.id].state) && chance(0.8));
    if (ready.length === 0) return;
    trail.push(`全部[${ready.map((one) => threads.indexOf(one))}]`);
    assert.equal((await enqueue(env, ready.map((one) => one.id))).status, 200, why());
    const { status, body, shut } = await press(() => handout(env, { threads: ready.map((one) => one.id) }));
    if (shut) return; // 关掉的那条算哪一样都行，只看 ①
    const want = { ok: [], quiet: [], missed: [] };
    for (const one of ready) {
      // 说不准的那封还给上次那个会话，所以给了谁看叫的是谁；没叫的只能是归档了。
      const to = world.calls.findLast((call) => call.at === trail.length && inside(call.message).includes(one))?.session;
      if (!to) assert.ok(isArchived('s1'), why());
      want[!to ? 'missed' : mode[to] === 'ok' ? 'ok' : 'quiet'].push(one.id);
    }
    const kinds = Object.values(want).filter((list) => list.length > 0).length;
    if (kinds > 1) parts.几样都有 += 1;
    if (status !== 200) parts.一组都没成 += 1;
    assert.equal(status === 200, want.ok.length > 0, why());
    const lost = status === 200 ? body.undelivered ?? [] : body.error.undelivered ?? (body.error.noEcho ? want.quiet : want.missed).map((thread) => ({ thread, noEcho: body.error.noEcho }));
    // 说不准的那封原样再叫，同一封里这次没点到的也跟着答：不算在里面。
    const asked = (list) => list.filter((thread) => ready.some((one) => one.id === thread));
    const said = { ok: asked((body.items ?? []).map((item) => item.split('#')[0])), quiet: asked(lost.filter((one) => one.noEcho === true).map((one) => one.thread)), missed: asked(lost.filter((one) => one.noEcho === undefined).map((one) => one.thread)) };
    for (const kind of Object.keys(want)) assert.deepEqual(said[kind].toSorted(), want[kind].toSorted(), `③ ${kind} 答得不对\n${why()}`);
  }

  for (let n = 0; n < 16; n += 1) {
    for (const id of Object.keys(mode)) mode[id] = pick(['ok', 'gone', 'lost']);
    const dice = rand();
    const open = threads.filter((one) => !one.closed);
    if (dice < 0.3) await all();
    else if (dice < 0.5 && open.length > 0) {
      const [one, to] = [pick(open), pick(['s1', 's2', 's3'])];
      trail.push(`按[${threads.indexOf(one)}]给 ${to}`);
      await press(() => send(env, one, { to }));
    } else if (dice < 0.68) {
      const one = pick(threads);
      trail.push(`${one.closed ? '开' : '关'}[${threads.indexOf(one)}]`);
      await turn(one, !one.closed);
    } else if (dice < 0.9 && world.taken.length > 0) {
      const { message, session } = pick(world.taken.slice(-3));
      const [, item] = pick([...message.matchAll(/批注 (t-\S+#\d+)\]/g)]);
      const one = threads.find(({ id }) => item.startsWith(`${id}#`));
      trail.push(`${session} 拿 [${threads.indexOf(one)}]${item.slice(item.indexOf('#'))} 来`);
      const before = (await itemOf(env, item))?.letters ?? [];
      if (before.length > 0 && !before.some((letter) => letter.to === session)) parts.新收件人来认 += 1;
      await env.call('threads', { file: FILE, thread: item }, session);
      const { letters } = await itemOf(env, item);
      assert.ok(letters.some((letter) => letter.to === session), `② 收下了、也来过，账上没有它\n${why()}`);
      one.since += 1; // 它在做了，再点是催它
    } else if (dice < 0.95) {
      const one = pick(sessions);
      one.status.archived = !one.status.archived;
      trail.push(`${one.id} ${one.status.archived ? '归档' : '回来'}`);
    } else {
      trail.push('重启');
      env = await env0.restart();
    }
  }
  trail.push('都好了');
  for (const id of Object.keys(mode)) mode[id] = 'ok';
  for (const one of sessions) one.status.archived = false;
  closedFirst = new Set();
  for (const one of threads) {
    if (one.closed) await turn(one, false);
  }
  for (const one of threads) {
    assert.equal((await send(env, one, { to: 's1' })).status, 200, why());
    arrivals();
    assert.ok(world.taken.some(({ message }) => message.includes(one.text)), `到最后也没到（${threads.indexOf(one)}）\n${why()}`);
  }
}

// 多半时间在等，几颗一起跑。
test('随机：叫的途中有别的动作', { concurrency: 6 }, async (t) => {
  await Promise.all(Array.from({ length: to - from + 1 }, (_, n) => t.test(`种子 ${from + n}`, (one) => roundAmid(one, from + n))));
});
test('随机：说不准的时候关掉、改投、几组一起交', { concurrency: 6 }, async (t) => {
  await Promise.all(Array.from({ length: to - from + 1 }, (_, n) => t.test(`种子 ${from + n}`, (one) => roundParts(one, from + n))));
});
test('随机：这些种子真的走到了各种情形', () => {
  if (to - from >= 20) for (const [name, count] of Object.entries({ ...seen, ...amid, ...parts })) assert.ok(count > 0, `一次都没碰到：${name}`);
});
