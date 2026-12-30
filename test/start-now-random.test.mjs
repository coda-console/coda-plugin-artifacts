// 「当场开始」的随机先后：按、连点、两处一起点、说话、撤回、助手读和写、平台没答或答了说不准的、叫的那一刻重启、账没写成，混着来。
// 判据只看平台收下了什么：人说的一次话、同样那几条一起点，聊天里最多多出一条；答了「交出去了」的，那边一定有；网络好了再点一次就交得出去。
// 平台答过话、可还是说不准的（spent），那封不再拿来叫，再点另写一封：每有这样的一封，准多一条。
// 后一半是叫的途中有别的动作的，判据写在 roundAmid 上；说不准的时候关掉、改投、几组一起交的，写在 roundParts 上；带着写下那一句的编号再来的，写在 roundSaid 上。
// START_SEEDS=从-到 换一段种子跑；START_TRACE=1 红了时把每一步叫了谁、账上怎样一起打出来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { callId, createLetters } from '../plugin/lib/letters.mjs';
import { random } from './support/random.mjs';
import { failRename } from './support/faults.mjs';
import { report, writeText } from './support/items.mjs';
import { dequeue, draft, enqueue, handout, itemOf, itemsOf, ledgerPath, post, queueState, queued, withdraw } from './support/queue.mjs';
import { FILE } from './support/env.mjs';
import { archivedSessions, rowsOf, send, startable } from './support/start.mjs';

const [from, to] = (process.env.START_SEEDS ?? '1-24').split('-').map(Number);
const seen = { taken: 0, unknown: 0, crash: 0, merged: 0, unwritten: 0, 归档: 0, 一定没收: 0, 平台答了说不准: 0, 先没答再点时答没收: 0, 拿同一个编号问到真答案: 0, 另写的一封也收下了: 0, 归档时没等到回音的: 0, 原样叫的那一刻停了: 0 };

/**
 * `calls`（按先后）里平台答过话、可还是说不准的编号：它自己说不准；或者这回答没收，可同一个编号以前叫过，那次没等到回答，或者收下了、账却没写成
 * （账上有的不会再拿来叫）。`all`：叫过的全部，认得出以前是不是问过。
 */
function spent(calls, all) {
  return new Set(calls.filter((call) => call.answer === 'unsure' || (call.answer === 'refused' && all.some((each) => each !== call && each.id === call.id && ['silent', 'taken'].includes(each.answer)))).map(({ id }) => id));
}
/**
 * 网络好了、会话也不归档了，再点一次。归档时叫过、没等到回音的那封，平台存下的答案就是「归档了」：头一下拿到的是它，照说归档，再点才是新的一封。
 * 别的一下就要交得出去。
 */
async function atLast(env, one, more, why) {
  const { calls } = more.world;
  const before = calls.length;
  const { status } = await send(env, one, more.to ? { to: more.to } : {});
  if (status === 503 && calls.slice(before).some((call) => call.answer === 'archived')) {
    seen.归档时没等到回音的 += 1;
    assert.equal((await send(env, one, more.to ? { to: more.to } : {})).status, 200, why());
  } else assert.equal(status, 200, why());
}
/** 一定没收的那几封：信都丢了，不再算「叫过」。 */
const dropped = (calls) => new Set(calls.filter(({ id }) => calls.filter((each) => each.id === id).every(({ answer }) => ['refused', 'archived'].includes(answer))).map(({ id }) => id));
/** 数一数各种情形真碰到了没有。 */
function tally({ calls }) {
  for (const [n, call] of calls.entries()) {
    if (call.answer === 'archived') seen.归档 += 1;
    if (call.answer === 'unsure') seen.平台答了说不准 += 1;
    const before = calls.slice(0, n).filter(({ id }) => id === call.id);
    if (call.answer === 'refused') seen[before.length > 0 ? '先没答再点时答没收' : '一定没收'] += 1;
    if (call.answer === 'taken' && before.length > 0) seen.拿同一个编号问到真答案 += 1;
  }
  const gone = spent(calls, calls);
  for (const id of gone) {
    const old = calls.find((call) => call.id === id);
    if (calls.some((call) => call.id !== id && call.answer === 'taken' && call.session === old.session && call.message === old.message)) seen.另写的一封也收下了 += 1;
  }
}

async function round(t, seed) {
  const { next: rand, pick } = random(seed);
  const chance = (p) => rand() < p;
  let dying = false;
  const env0 = await startable(t, {
    answers: () => (dying ? 'die' : pick(['ok', 'ok', 'ok', 'ok', 'mute', 'cut', 'muted', 'muted', 'lost', 'gone', 'refuse', 'reject'])),
  });
  const { world } = env0;
  let env = env0;
  /** 每条批注：给谁，这一次话以来（从第几次叫起）收下的几条，had：早先的一封里已经有了 */
  const threads = [];
  const words = (n) => `第 ${seed} 颗第 ${n} 句`;
  let said = 0;
  for (const [label, mark] of [['e3'], ['e4'], ['e5', { id: 'm5', session: 's2', say: '说一句' }]]) {
    said += 1;
    const made = mark
      ? (await post(env, 'comments/create', { anchor: '', label, location: {}, text: words(said), session: 's1', mark })).body.thread
      : await draft(env, label, { text: words(said) });
    threads.push({ id: made.id, to: mark?.session ?? 's1', taken: 0, from: 0 });
  }
  const trail = [];
  const trace = [];
  const why = () => `种子 ${seed}：${trail.join(' → ')}${trace.length ? `\n${trace.join('\n')}` : ''}`;
  /** 账上记着的信，各是哪一次叫。 */
  const bookedCalls = async () => new Set((await itemsOf(env)).flatMap((item) => item.letters.map(({ letter, to: whom }) => callId(letter, whom))));
  /** 叫过、账上没有的几封，各装着哪几条。 */
  const loose = async () => {
    const booked = await bookedCalls();
    const none = dropped(world.calls);
    return [...new Map(world.calls.filter(({ id }) => !booked.has(id) && !none.has(id)).map(({ id, message }) => [id, message])).values()].map((message) => threads.filter((one) => mentions(message, one)));
  };
  /** 写好了、存着的信，各是哪一次叫：写完还没来得及叫就停了的也在里面。 */
  const written = async () => new Set([...(await createLetters(env.state).list(env.id)).values()].map((card) => callId(card.letter, card.to)));
  const renew = (one) => Object.assign(one, { taken: 0, from: world.calls.length, had: true });
  /** 这一条最多准有几条。 */
  const most = (one) => 1 + [...spent(world.calls.slice(one.from), world.calls)].filter((id) => mentions(world.calls.find((call) => call.id === id).message, one)).length;
  /** 这一条重新算起：人又说了话、撤回了，或者助手做了。和它在同一封、还说不准收没收的那几条也重新算：那封信不再原样叫（docs/module-api.md 第 10 节）。 */
  async function again(one) {
    for (const each of [one, ...(await loose()).filter((list) => list.includes(one)).flat()]) renew(each);
  }
  /** 说不准的一封里只点了几条的，点的另写一封，整封的几条都重新算。`picks`：这次按下的各是哪几条。 */
  async function apart(picks) {
    for (const list of await loose()) {
      if (picks.some((pick) => list.some((one) => pick.includes(one)) && !list.every((one) => pick.includes(one)))) for (const one of list) renew(one);
    }
  }
  const mentions = (text, one) => text.includes(`${one.id}#`);

  /** 那一轮助手已经在做或报过结果：再点是催它、要它重做，另算一次。 */
  async function settled() {
    const items = await itemsOf(env);
    for (const one of threads) if (['processing', 'done', 'failed'].includes(items.findLast((item) => item.thread === one.id)?.state)) renew(one);
  }

  /** 按一次（或几处一起按），看后端那边多了什么。 */
  async function press({ crash = false, unwritten = false } = {}) {
    await settled();
    const takenBefore = world.taken.length;
    world.archived = chance(0.08) ? () => true : () => false;
    const jobs = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, n) => {
      if (chance(0.3)) return { all: true };
      return { one: pick(threads), session: pick(['s1', 's1', 's3']), operation: `op-${trail.length}-${chance(0.4) ? 0 : n}` };
    });
    const first = jobs[0].one;
    if (first && chance(0.6)) for (const job of jobs.slice(1)) if (job.one) job.one = first;
    if (jobs.some((job) => job.all)) await enqueue(env, threads.filter(() => chance(0.7)).map((one) => one.id).concat(threads[0].id));
    const waiting = await queued(env);
    await apart(jobs.map((job) => (job.all ? threads.filter(({ id }) => waiting.includes(id)) : [job.one])));
    trail.push(`${crash ? '停' : unwritten ? '账没写成' : '按'}[${jobs.map((job) => (job.all ? '全部' : threads.indexOf(job.one))).join()}]${world.archived() ? '(归档)' : ''}`);
    const [calledBefore, writtenBefore] = [world.calls.length, await written()];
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
    const fresh = world.taken.slice(takenBefore);
    const rows = await rowsOf(env);
    const booked = await bookedCalls();
    if (process.env.START_TRACE) {
      const calls = world.calls.slice(calledBefore).map(({ id, message, answer }) => `${id.slice(0, 4)} ${answer}${world.taken.some((each) => each.id === id) ? ' 收下' : ''}${booked.has(id) ? ' 记上' : ''} [${threads.flatMap((one, n) => (mentions(message, one) ? [n] : []))}]`);
      trace.push(`${trail.at(-1)}：叫 ${calls.join('、') || '没叫'}；答 ${answers.map((one) => one.status)}`);
    }
    for (const one of threads) {
      const got = fresh.filter((each) => mentions(each.message, one)).length;
      one.taken += got;
      assert.ok(one.taken <= most(one), `聊天里同样的话多了 ${one.taken} 条，最多准 ${most(one)} 条（${threads.indexOf(one)}）\n${why()}`);
      seen.taken += got;
    }
    for (const { job, status, body } of answers) {
      const handed = job.all ? (body.items ?? []).map((item) => item.split('#')[0]) : status === 200 ? [job.one.id] : [];
      for (const id of handed) {
        const one = threads.find((each) => each.id === id);
        assert.ok(one.taken > 0 || one.had, `答了交出去了，那边没有（${threads.indexOf(one)}）\n${why()}`);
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
      // 早先写好的信，这回原样叫的那一刻停了：上一次叫的是另一封、没送到，那一行还在，说的就是那一次。再点照样叫得到（最后都点一遍）。
      if (crash && writtenBefore.has(each.id)) {
        seen.原样叫的那一刻停了 += 1;
        continue;
      }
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
      const came = world.taken.filter((each) => !booked.has(each.id)).flatMap((each) => [...each.message.matchAll(/批注 (t-\S+#\d+)\]/g)].map(([, item]) => ({ item, to: each.session, thread: item.split('#')[0] })))
        .filter(({ thread }) => threads.find((one) => one.id === thread).taken > 0);
      const list = [...items, ...came.slice(-1)];
      if (list.length === 0) continue;
      const item = pick(list);
      const one = threads.find((each) => each.id === item.thread);
      const what = pick(['读', '写', '报', '撤']);
      trail.push(`${what}[${threads.indexOf(one)}]`);
      if (what === '读') await env.call('threads', { file: FILE, thread: item.item }, item.to);
      else if (what === '写') await writeText(env, words(step), { item: item.item, session: item.to }).then(() => again(one), () => {});
      else if (what === '报') await report(env, item.item, pick(['done', 'failed']), { session: item.to }).then(() => again(one), () => {});
      else if ((await withdraw(env, item.item)).status === 200) await again(one);
    }
  }
  // 最后网络好了：没交出去的都再点一次，全交得成，还是一条。
  world.answers = () => 'ok';
  trail.push('都好了');
  world.archived = () => false;
  for (const one of threads) {
    await settled();
    await apart([[one]]);
    const before = world.taken.length;
    await atLast(env, one, { world }, why);
    one.taken += world.taken.slice(before).filter((each) => mentions(each.message, one)).length;
    assert.ok(one.taken <= most(one), `最后再点，多了一条\n${why()}`);
  }
  tally(world);
}

for (let seed = from; seed <= to; seed += 1) test(`随机：一次话最多多出一条，种子 ${seed}`, (t) => round(t, seed));

// ---- 叫的途中有别的动作 ----

const AMID = ['说', '改', '删', '撤', '换会话', '归档', '关开', '移出', '读', '写', '报'];
const amid = Object.fromEntries(AMID.map((what) => [`途中${what}`, 0]));

/**
 * 信正叫着的时候：补话、改话、删话、撤回、换一个会话再交、会话归档、关掉再开、移出待交、助手来读来写来报。判据不看实现：
 * ① 途中没有别的动作时：同一个会话里，话没变过的一段，聊天里最多多一条；平台答过话还说不准的，每一封准多一条。说不准的一封里这次只点了几条的，那封里的几条从头算（apart）。人自己换了会话再换回来的放过。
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
    sessions,
    answers: async () => {
      const job = during;
      during = null;
      // 助手来读来写的要等这一次叫完，不能反过来干等它：给一小会儿，没完的后面再收。
      if (job) await Promise.race([amidst = job(), new Promise((resolve) => { setTimeout(resolve, 30); })]);
      return calm ? 'ok' : pick(['ok', 'ok', 'ok', 'ok', 'mute', 'muted', 'lost', 'gone', 'refuse']);
    },
  });
  const { world } = env0;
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
  const landed = new Map(); // 收下了几条
  let taken = 0;
  const arrivals = () => {
    const fresh = world.taken.slice(taken).map((one) => ({ text: one.message, to: one.session }));
    taken = world.taken.length;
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

  /** 说不准的一封里只点了几条的，点的另写一封（docs/module-api.md「再点一次」）：那封里的几条从头算。`picks`：这次按下的各是哪几条。 */
  async function apart(picks) {
    const booked = new Set((await itemsOf(env)).flatMap((item) => item.letters.map(({ letter, to: whom }) => callId(letter, whom))));
    const none = dropped(world.calls);
    const loose = new Map(world.calls.filter(({ id }) => !booked.has(id) && !none.has(id)).map(({ id, message }) => [id, threads.filter((one) => mentions(message, one))]));
    for (const list of loose.values()) {
      if (picks.some((some) => list.some((one) => some.includes(one)) && !list.every((one) => some.includes(one)))) for (const one of list) one.since += 1;
    }
  }

  async function step() {
    if (live().length === 0) return;
    const to = pick(['s1', 's1', 's1', 's2']);
    const jobs = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, n) => (chance(0.35) ? { all: true } : { one: pick(live()), operation: `op-${trail.length}-${chance(0.4) ? 0 : n}` }));
    if (jobs.some((job) => job.all)) await enqueue(env, live().filter(() => chance(0.7)).map((one) => one.id).concat(live()[0].id));
    const waiting = await queued(env);
    await apart(jobs.map((job) => (job.all ? threads.filter(({ id }) => waiting.includes(id)) : [job.one])));
    const what = chance(0.6) ? pick(AMID) : null;
    if (what) {
      const one = pick(live());
      during = async () => { amid[`途中${what}`] += 1; await act(what, one); };
    }
    trail.push(`按[${jobs.map((job) => (job.all ? '全部' : threads.indexOf(job.one)))}]给 ${to}${what ? `（途中${what}）` : ''}`);
    answers.length = 0;
    const calledBefore = world.calls.length;
    await Promise.all(jobs.map((job) => press(job, to)));
    during = null;
    await amidst;
    const over = [...spent(world.calls.slice(calledBefore), world.calls)].map((id) => world.calls.find((call) => call.id === id).message);
    const extra = (one) => over.filter((text) => mentions(text, one)).length;
    for (const { text, to: whom } of arrivals()) {
      for (const one of threads.filter((each) => mentions(text, each))) {
        if (what) { one.since += 1; continue; } // 前后的话分不清，只看 ②③
        if (one.last && one.last !== whom) one.since += 1;
        one.last = whom;
        const key = `${one.id}|${one.since}|${one.last}`;
        landed.set(key, (landed.get(key) ?? 0) + 1);
        assert.ok(landed.get(key) <= 1 + extra(one), `① 同样的话多了一条（${threads.indexOf(one)}）\n${why()}`);
      }
    }
    for (const one of threads) if (extra(one) > 0) one.since += 1;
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
    await atLast(env, one, { world, to: 's1' }, why);
    arrivals();
    assert.deepEqual(one.said.map(({ text }) => text).filter((text) => !one.got.includes(text)), [], `③ 到最后也没到（${threads.indexOf(one)}）\n${why()}`);
  }
  tally(world);
}

// ---- 说不准的时候关掉、改投、几组一起交 ----

const parts = { 关着时又交: 0, 新收件人来认: 0, 几样都有: 0, 一组都没成: 0, 途中关掉: 0, 接着又按: 0, '先读一条再读另一条，中间那条另写过、没到': 0, '到的是几条的一封，后来短的那封带着补的话、没到': 0, '没到的一封里只点了几条': 0, '改交的那次没回音，先前那个会话来认': 0, '改回原来那个会话也没回音，中间那个来认': 0 };

/**
 * 四条批注分给两个会话，每封信通不通各是各的：单条点、换个会话点、挑几条、全部发给助手、说改删、关掉打开、移出待交、撤回、归档、重启，
 * 会话拿着真收下的随便哪一封里的随便哪个编号来读、写、报。假平台知道哪几封真收下了，照真相对账：
 * 甲 没到的不说到过：标着到过的、投递清单里说不用再试的，每一句都在哪个会话真收下的、带着这一条编号的一份里，而且是现在的字（助手在后面说过话的除外）。
 * 乙 到过的都认得：收下了的会话拿着编号来过，账上那一轮就有给它的信；没结束的有附注，也写得进去。
 * 丙 只交点到的：叫出去的每一封里都是这一次点的。
 * 丁 关着的不叫。
 * 戊 同样的几条、同一个收信的，接连按几次、中间没有别的动作：聊天里每一条最多多一份；平台答过话还说不准的，每一封准多一份。
 * 己 最后网络好了，还在的每一句都到过。
 * 辛 最后一次交给的那个会话没回音（到没到都一样），之后人没再动它、那个会话也没拿编号来过：投递清单说的还是那一次、还能再试；从待交里交的，待交里还有它。
 * 另外：每一条答的是成了、没听到回音还是没送到，都对，没听到回音靠记号认得出。
 */
async function roundParts(t, seed) {
  const { next: rand, pick } = random(seed);
  const chance = (p) => rand() < p;
  const sessions = archivedSessions();
  let calm = false;
  let cut = false; // 这一阵多半不通
  let during = null;
  const trail = [];
  const why = () => `种子 ${seed}：${trail.join(' → ')}`;
  const wrong = []; // 叫的那一刻就看，不在假平台里抛
  let closedFirst = new Set(); // 这一次按下之前就关着的
  let asked = [];
  const threads = [];
  const name = (one) => threads.indexOf(one);
  const inside = (text) => threads.filter((one) => text.includes(`${one.id}#`));
  const env0 = await startable(t, {
    sessions,
    answers: async (n, call) => {
      for (const one of inside(call.message)) {
        if (one.closed && closedFirst.has(one)) wrong.push(`丁 关着的又交出去了（${name(one)}）`);
        if (!asked.includes(one)) wrong.push(`丙 没点到的跟着交出去了（${name(one)}）`);
      }
      const fate = calm ? 'ok' : cut && chance(0.85) ? pick(['muted', 'muted', 'muted', 'gone']) : pick(['ok', 'ok', 'muted', 'muted', 'muted', 'mute', 'mute', 'cut', 'gone', 'lost', 'refuse']);
      Object.assign(call, { at: trail.length, how: fate });
      const job = during;
      if (job && call.how !== 'ok') {
        during = null;
        await job(call.message);
      }
      return call.how;
    },
  });
  const { world } = env0;
  let env = env0;
  let count = 0;
  const words = () => `话${seed}_${(count += 1)}。`;
  for (const [label, to] of [['e3'], ['e4'], ['e5'], ['e8', 's2']]) {
    const text = words();
    const made = to
      ? (await post(env, 'comments/create', { anchor: '', label, location: {}, text, session: 's1', mark: { id: `m-${label}`, session: to, say: '说一句' } })).body.thread
      : await draft(env, label, { text });
    threads.push({ id: made.id, closed: false });
  }
  const open = () => threads.filter((one) => !one.closed);
  const talk = async () => new Map((await env.svc('GET', `/files/${env.id}/comments`)).body.threads.map((one) => [one.id, one.messages]));
  const received = (one, text) => world.taken.some(({ message }) => message.includes(`${one.id}#`) && message.includes(text));

  async function truth() {
    assert.deepEqual(wrong, [], why());
    const [said, rows, waiting] = [await talk(), await rowsOf(env), await queued(env)];
    for (const one of threads) {
      if (!one.last) continue;
      assert.deepEqual([rows[one.id]?.to, rows[one.id]?.result], [one.last.to, 'unknown'], `辛 清单说的不是最后那一次（${name(one)}）\n${why()}`);
      assert.ok(!one.last.queued || waiting.includes(one.id), `辛 待交里没有它了（${name(one)}）\n${why()}`);
      assert.ok(one.closed || rows[one.id].owed !== false, `辛 说不用再试（${name(one)}）\n${why()}`);
    }
    for (const one of threads) {
      const messages = said.get(one.id);
      messages.forEach((each, n) => {
        if (each.author.kind !== 'person' || received(one, each.text)) return;
        if (messages.slice(n + 1).some(({ author }) => author.kind === 'agent')) return;
        assert.ok(!each.sent, `甲 说到过，其实没到（${name(one)} ${each.text}）\n${why()}`);
        assert.ok(one.closed || rows[one.id]?.owed !== false, `甲 说不用再试，其实没到（${name(one)} ${each.text}）\n${why()}`);
      });
    }
  }
  const turn = async (one, closed) => {
    assert.equal((await post(env, 'comments/resolve', { thread: one.id, resolved: closed, session: 's1' })).status, 200, why());
    one.closed = closed;
    one.last = null;
  };
  const alive = (item) => itemOf(env, item).then((found) => found?.state !== 'withdrawn');
  /** 这一次答的是没听到回音：没答、答了说不准，或以前叫过、这回答没收。 */
  const quiet = (call) => ['silent', 'unsure'].includes(call.answer) || (call.answer === 'refused' && world.calls.some((each) => each !== call && each.id === call.id && each.answer === 'silent'));
  /** 按一次 `list`：看叫了谁、每一条答得对不对。 */
  async function press(list, to, single) {
    asked = list;
    closedFirst = new Set(threads.filter((one) => one.closed));
    if (closedFirst.size > 0) parts.关着时又交 += 1;
    for (const call of world.calls) {
      const mates = inside(call.message);
      if (!world.taken.includes(call) && !world.taken.some(({ id }) => id === call.id) && mates.some((one) => list.includes(one)) && mates.some((one) => !one.closed && !list.includes(one))) { parts.没到的一封里只点了几条 += 1; break; }
    }
    let shut = null;
    during = chance(0.15) ? async (message) => {
      shut = pick(inside(message).filter((one) => !one.closed));
      parts.途中关掉 += 1;
      await turn(shut, true);
    } : null;
    if (!single) assert.equal((await enqueue(env, list.map((one) => one.id))).status, 200, why());
    const { status, body } = await (single ? send(env, list[0], { to }) : handout(env, { threads: list.map((one) => one.id), to }));
    during = null;
    for (const one of list) {
      const call = world.calls.findLast(({ at, message }) => at === trail.length && inside(message).includes(one));
      one.last = call && quiet(call) && !shut ? { to: call.session, queued: !single } : null;
    }
    if (shut) {
      trail[trail.length - 1] += `（途中关[${name(shut)}]）`;
      return false; // 关掉的那条算哪一样都行
    }
    if (single) return true;
    const good = new Set((body.items ?? []).map((item) => item.split('#')[0]));
    const want = { ok: [], quiet: [], missed: [] };
    for (const one of list) {
      const call = world.calls.findLast((each) => each.at === trail.length && inside(each.message).includes(one));
      if (!call) assert.ok(good.has(one.id), `没叫、也没说成\n${why()}`);
      if (!call && good.has(one.id)) assert.ok((await itemsOf(env)).findLast((item) => item.thread === one.id).letters.length > 0, why());
      want[!call || call.answer === 'taken' ? 'ok' : quiet(call) ? 'quiet' : 'missed'].push(one.id);
    }
    if (Object.values(want).filter((some) => some.length > 0).length > 1) parts.几样都有 += 1;
    if (status !== 200) parts.一组都没成 += 1;
    assert.equal(status === 200, want.ok.length > 0, why());
    const lost = status === 200 ? body.undelivered ?? [] : body.error.undelivered ?? (body.error.noEcho ? want.quiet : want.missed).map((thread) => ({ thread, noEcho: body.error.noEcho }));
    const said = { ok: [...good], quiet: lost.filter((one) => one.noEcho === true).map((one) => one.thread), missed: lost.filter((one) => one.noEcho === undefined).map((one) => one.thread) };
    for (const kind of Object.keys(want)) assert.deepEqual(said[kind].toSorted(), want[kind].toSorted(), `${kind} 答得不对\n${why()}`);
    return true;
  }
  /** 按下，再照样按几次。 */
  async function run(list, to, single) {
    const before = world.taken.length;
    const calledBefore = world.calls.length;
    for (let left = pick([1, 1, 2, 3]), first = true; left > 0; left -= 1, first = false) {
      trail.push(`${first ? '' : '再'}${single ? '按' : '交'}[${list.map(name)}]给 ${to}`);
      if (!first) parts.接着又按 += 1;
      const steady = await press(list, to, single);
      trail[trail.length - 1] += `：${world.calls.filter((call) => call.at === trail.length).map((call) => `${call.id.slice(0, 4)}[${inside(call.message).map(name)}]${call.how} ${call.answer}`).join(' ') || '没叫'}`;
      await truth();
      if (!steady) break;
    }
    for (const one of list) for (const { id } of sessions) {
      const copies = world.taken.slice(before).filter((each) => each.session === id && inside(each.message).includes(one)).length;
      const over = [...spent(world.calls.slice(calledBefore), world.calls)].map((each) => world.calls.find((call) => call.id === each)).filter((call) => call.session === id && inside(call.message).includes(one)).length;
      assert.ok(copies <= 1 + over, `戊 接连按，多了 ${copies} 条（${name(one)}）\n${why()}`);
    }
  }
  /** 收下了 `letter` 的会话拿着里头一条的编号来。 */
  async function come(letter, item, what) {
    const { session } = letter;
    const one = threads.find(({ id }) => item.startsWith(`${id}#`));
    trail.push(`${session} 拿 ${letter.id.slice(0, 4)} 的 [${name(one)}]${item.slice(item.indexOf('#'))} 来${what}`);
    const before = await itemOf(env, item);
    const known = before?.letters.some((each) => each.to === session);
    if (!known && one.last && one.last.to !== session) {
      parts['改交的那次没回音，先前那个会话来认'] += 1;
      const newest = world.calls.findLast((call) => inside(call.message).includes(one));
      if (world.calls.some((call) => call.id === newest.id && call.at < letter.at)) parts['改回原来那个会话也没回音，中间那个来认'] += 1;
    }
    for (const each of threads) if (each.last?.to === session) each.last = null;
    if (before?.letters.length > 0 && !known) parts.新收件人来认 += 1;
    const start = world.taken.indexOf(letter);
    const missing = world.calls.filter((call) => call.session === session && call.at > letter.at && !world.taken.some(({ id }) => id === call.id));
    if (!known && missing.length > 0) {
      const mates = inside(letter.message);
      if (letter.visited?.some((other) => other !== one && missing.some((call) => inside(call.message).includes(other)))) parts['先读一条再读另一条，中间那条另写过、没到'] += 1;
      const more = new Map([...await talk()].map(([id, messages]) => [id, messages.some((each) => each.author.kind === 'person' && !letter.message.includes(each.text))]));
      if (missing.some((call) => inside(call.message).length < mates.length && inside(call.message).includes(one) && inside(call.message).some((other) => other !== one && mates.includes(other) && more.get(other.id)))) parts['到的是几条的一封，后来短的那封带着补的话、没到'] += 1;
    }
    assert.ok(start >= 0);
    (letter.visited ??= []).push(one);
    const live = await alive(item);
    const ended = before && !['delivered', 'processing'].includes(before.state);
    if (what === '写') {
      const wrote = await writeText(env, words(), { item, session }).then(() => null, (error) => error);
      if (live && !ended) assert.equal(wrote, null, `乙 收下了，写不进去\n${why()}`);
    } else if (what === '报') await report(env, item, pick(['done', 'failed']), { session }).catch((error) => assert.ok(!live || ended, `乙 收下了，报不了：${error.message}\n${why()}`));
    else if (what === '回') await env.call('reply', { file: FILE, thread: item, text: words() }, session).catch((error) => assert.ok(!live, `乙 收下了，回不了：${error.message}\n${why()}`));
    const answer = await env.call('threads', { file: FILE, thread: item }, session);
    const now = await itemOf(env, item);
    if (now?.state !== 'withdrawn') {
      assert.ok(now?.letters.some((each) => each.to === session), `乙 收下了、也来过，账上没有它\n${why()}`);
      if (['delivered', 'processing'].includes(now.state)) assert.ok(answer.thread.messages.some((each) => each.pluginNote), `乙 没有附注\n${why()}`);
    }
    await truth();
  }

  /** 多半一条一条都来一遍，次序随便。 */
  const visit = async (letter) => {
    const items = [...letter.message.matchAll(/批注 (t-\S+#\d+)\]/g)].map(([, item]) => item);
    for (const item of chance(0.6) ? items.toSorted(() => rand() - 0.5) : [pick(items)]) await come(letter, item, pick(['读', '读', '读', '写', '报', '回']));
  };
  /** 真收下了、里头还有哪一条账上没有的几封。 */
  const loose = async () => {
    const items = await itemsOf(env);
    return world.taken.filter((each) => inside(each.message).some((one) => !items.some((item) => item.thread === one.id && each.message.includes(`${item.item}]`) && item.letters.some(({ to }) => to === each.session))));
  };

  for (let n = 0; n < 22; n += 1) {
    const dice = rand();
    const list = open();
    // 收下了、没听到回音的那几条里，动一条再交其中几条：三条意见都从这里来。
    const last = (await loose()).findLast((each) => inside(each.message).filter((one) => !one.closed).length > 1);
    if (last && chance(0.45)) {
      const all = inside(last.message).filter((each) => !each.closed);
      const one = pick(all);
      const short = all.length > 2 && chance(0.7); // 三条的一封：一条补了话，只再交其中两条
      const what = short ? '说' : pick(['说', '说', '关', '都不动']);
      trail.push(`${what}[${name(one)}]`);
      one.last = null;
      if (what === '说') await post(env, 'comments/reply', { thread: one.id, text: words(), session: 's1' });
      else if (what === '关') await turn(one, true);
      const mates = inside(last.message).filter((each) => !each.closed && each !== one).toSorted(() => rand() - 0.5);
      const some = [...(one.closed ? [] : [one]), ...mates.slice(0, short ? 1 : pick([0, 1, 1, 2]))];
      cut = true;
      if (some.length > 0) await run(some, last.session, some.length === 1 && chance(0.5));
      cut = false;
      if (chance(0.75)) await visit(last);
      continue;
    }
    // 收下了、没听到回音的，改交给别的会话、有时又改回来，还是没回音，先前的哪一个才来认：辛说的先后都从这里来。
    const lone = (await loose()).findLast((each) => inside(each.message).some((one) => !one.closed));
    if (lone && chance(0.3)) {
      const other = pick(['s1', 's2', 's3'].filter((id) => id !== lone.session));
      const path = pick([[other], [other, lone.session]]);
      for (const [nth, to] of path.entries()) {
        cut = nth === path.length - 1;
        const some = inside(lone.message).filter((each) => !each.closed);
        if (some.length > 0) await run(some, to, some.length === 1 && chance(0.5));
      }
      cut = false;
      const early = (await loose()).filter((each) => each.session !== path.at(-1));
      if (early.length > 0) await visit(early.at(-1));
      continue;
    }
    if (dice < 0.12) {
      const stations = (await queueState(env)).threads;
      const ready = list.filter((one) => ['draft', 'queued'].includes(stations[one.id].state));
      if (ready.length > 0) await run(ready, 's1');
    } else if (dice < 0.34) {
      const some = list.filter(() => chance(0.7));
      if (some.length > 0) await run(some, chance(0.85) ? 's1' : 's3');
    } else if (dice < 0.44 && list.length > 0) await run([pick(list)], pick(['s1', 's1', 's2', 's3']), true);
    else if (dice < 0.6) {
      const one = pick(threads);
      const messages = (await talk()).get(one.id).filter(({ author }) => author.kind === 'person');
      const last = messages.at(-1);
      const what = pick(['说', '说', '改', '改回', '删']);
      trail.push(`${what}[${name(one)}]`);
      one.last = null;
      if (what === '说') await post(env, 'comments/reply', { thread: one.id, text: words(), session: 's1' });
      else if (what === '删' && messages.length > 1) await post(env, 'comments/remove', { thread: one.id, message: last.id, session: 's1' });
      else if (what === '改') await post(env, 'comments/edit', { thread: one.id, message: last.id, text: words(), session: 's1' });
      else if (what === '改回') {
        await post(env, 'comments/edit', { thread: one.id, message: last.id, text: words(), session: 's1' });
        await post(env, 'comments/edit', { thread: one.id, message: last.id, text: last.text, session: 's1' });
      }
    } else if (dice < 0.7) {
      const one = pick(threads);
      trail.push(`${one.closed ? '开' : '关'}[${name(one)}]`);
      await turn(one, !one.closed);
    } else if (dice < 0.9 && world.taken.length > 0) {
      // 多半挑还没听到回音的、装着几条的：要紧的都在那里。
      const some = (await loose()).filter((each) => inside(each.message).length > 1);
      const letter = pick(some.length > 0 && chance(0.7) ? some : world.taken);
      await visit(letter);
    } else if (dice < 0.93) {
      const item = pick([...(await itemsOf(env)), null]);
      if (item) {
        trail.push(`撤[${threads.findIndex(({ id }) => id === item.thread)}]`);
        threads.find(({ id }) => id === item.thread).last = null;
        await withdraw(env, item.item);
      }
    } else if (dice < 0.95) {
      const one = pick(threads);
      trail.push(`移出[${name(one)}]`);
      one.last = null;
      await dequeue(env, [one.id]);
    } else if (dice < 0.97) {
      const one = pick(sessions);
      one.status.archived = !one.status.archived;
      trail.push(`${one.id} ${one.status.archived ? '归档' : '回来'}`);
    } else {
      trail.push('重启');
      env = await env0.restart();
    }
    await truth();
  }
  trail.push('都好了');
  calm = true;
  for (const one of sessions) one.status.archived = false;
  for (const one of threads) if (one.closed) await turn(one, false);
  for (const one of threads) {
    [asked, closedFirst] = [[one], new Set()];
    one.last = null;
    await atLast(env, one, { world, to: 's1' }, why);
    await truth();
    for (const each of (await talk()).get(one.id)) if (each.author.kind === 'person') assert.ok(received(one, each.text), `己 到最后也没到（${name(one)} ${each.text}）\n${why()}`);
  }
  tally(world);
}

// ---- 带着写下那一句的编号再来 ----

const said = { 交过了不再叫: 0, 换一个会话照交: 0, 补了话照交: 0, 撤回了照交: 0, 关着答交过了: 0, 关着还有没交的也答交过了: 0, 关着换一个会话不收: 0, 给过记号的会话不再给备用的: 0, 备用的换一个照交: 0, 点的那句给过别人又有没交过的: 0, 点的那句给过别人又不是最后一句: 0 };
/**
 * 写下就发、没看到回答，人再点：带的是写下那一句的编号。一条批注，几句话，两个会话轮着选，关掉打开、撤回、重启混着来；有的带着记号，先给 s3，它归档了才给选中的。
 * 判据只有一条：答「交过了」又没有叫的，这次要给的会话（先给的、备用的，中一个就算）手里真有那一句，那一轮没撤回；还开着的，每一句也都交出去了。
 * 不是这样的：开着就照交，关着就一个都不叫、说先重新打开。
 * 照交的，聊天里写的正好是还没交过的几句，加上点的那一句（这次要给的会话已经有了的不加）；一句都没有的写最后一句。原样再叫的是先前那一封，字不变（变了假平台不认）。
 */
async function roundSaid(t, seed) {
  const { next: rand, int, pick } = random(seed);
  const chance = (p) => rand() < p;
  let how = 'ok';
  const root = await startable(t, { answers: () => how });
  let env = root;
  const { calls } = root.world;
  const gone = new Set();
  root.world.archived = (id) => gone.has(id);
  const mark = chance(0.5) ? { id: 'm1', session: 's3' } : undefined;
  if (mark && chance(0.5)) gone.add('s3'); // 一开头就收不到，交到备用的那里
  const words = []; // 每一句的编号，按先后
  let letters = []; // 账上有的信：{ to, holds（装着前几句）, round }；撤回了的拿掉
  let closed = false;
  let withdrawn = false;
  const story = [];
  const write = async (path, body) => {
    words.push(`w${words.length}`);
    const { status, body: { thread } } = await post(env, `comments/${path}`, { text: `第 ${words.length} 句`, session: 's1', operation: words.at(-1), ...body });
    assert.equal(status, 200);
    return thread.id;
  };
  const thread = await write('create', { anchor: '#wb-e4', label: '便签', location: { ids: ['e4'] }, ...(mark ? { mark } : {}) });
  const lastRound = async () => (await itemsOf(env)).filter((one) => one.thread === thread).at(-1);
  const turn = async () => {
    closed = !closed;
    story.push(closed ? '关' : '开');
    assert.equal((await post(env, 'comments/resolve', { thread, resolved: closed, session: 's1' })).status, 200);
  };
  for (let step = 0; step < 32; step += 1) {
    const act = rand();
    if (act < 0.15 && !closed) {
      await write('reply', { thread });
      story.push(`补 ${words.at(-1)}`);
      if (chance(0.3)) await turn(); // 只记下，紧接着就关掉
    } else if (act < 0.24) await turn();
    else if (act < 0.3) {
      const last = await lastRound();
      if (last?.state !== 'delivered') continue;
      story.push(`撤回 ${last.round}`);
      assert.equal((await withdraw(env, `${thread}#${last.round}`)).status, 200);
      letters = letters.filter((one) => one.round !== last.round);
      withdrawn = true;
    } else if (act < 0.34) {
      story.push('重启');
      env = await root.restart();
    } else if (act < 0.4 && mark) {
      if (!gone.delete('s3')) gone.add('s3');
      story.push(gone.size > 0 ? 's3 归档' : 's3 回来');
    } else {
      how = pick(['ok', 'ok', 'ok', 'cut', 'mute', 'refuse', 'lost']);
      const to = pick(['s1', 's1', 's2', 's2']);
      const n = chance(0.4) ? words.length - 1 : int(words.length);
      const whom = [mark?.session ?? to, to];
      const holding = letters.filter((one) => one.holds > n);
      const got = holding.some((one) => whom.includes(one.to));
      const owed = words.some((_, at) => !letters.some((one) => one.holds > at));
      story.push(`${words[n]} 给 ${to}（${how}）`);
      const why = () => `种子 ${seed}：${mark ? '带记号；' : ''}${story.join('；')}\n账上 ${JSON.stringify(letters)}`;
      const before = calls.length;
      const { status, body } = await send(env, thread, { to, operation: words[n] });
      const fresh = calls.slice(before);
      for (const one of fresh) assert.ok(whom.includes(one.session), why());
      if (got && (closed || !owed)) {
        assert.deepEqual([status, fresh.length], [200, 0], why());
        said[closed ? '关着答交过了' : '交过了不再叫'] += 1;
        if (closed && owed) said.关着还有没交的也答交过了 += 1;
        if (mark && !holding.some((one) => one.to === to)) said.给过记号的会话不再给备用的 += 1;
      } else if (closed) {
        assert.deepEqual([status, body.error?.code, fresh.length], [409, 'conflict', 0], why());
        if (holding.length > 0) said.关着换一个会话不收 += 1;
      } else {
        assert.ok(fresh.length > 0, `没交到，也没去叫（${status}）\n${why()}`);
        const due = words.flatMap((_, at) => ((at === n && !got) || !letters.some((one) => one.holds > at) ? [at + 1] : []));
        for (const one of fresh) {
          if (calls.slice(0, before).some(({ id }) => id === one.id)) continue; // 原样再叫
          assert.deepEqual([...one.message.matchAll(/第 (\d+) 句/g)].map(([, at]) => Number(at)), due.length > 0 ? due : [words.length], why());
          if (holding.length > 0 && !got) {
            if (owed) said.点的那句给过别人又有没交过的 += 1;
            else if (n < words.length - 1) said.点的那句给过别人又不是最后一句 += 1;
          }
        }
        assert.equal(status, fresh.at(-1).answer === 'taken' ? 200 : 503, why());
        if (status !== 200) continue;
        letters.push({ to: fresh.at(-1).session, holds: words.length, round: (await lastRound()).round });
        if (owed && letters.length > 1) said.补了话照交 += 1;
        else if (holding.length > 0) said[mark ? '备用的换一个照交' : '换一个会话照交'] += 1;
        if (withdrawn) said.撤回了照交 += 1;
        withdrawn = false;
      }
    }
  }
}

// 多半时间在等，几颗一起跑。
test('随机：叫的途中有别的动作', { concurrency: 6 }, async (t) => {
  await Promise.all(Array.from({ length: to - from + 1 }, (_, n) => t.test(`种子 ${from + n}`, (one) => roundAmid(one, from + n))));
});
// 三条意见的摆法要凑得巧才碰到：没指定种子时多跑几倍，一颗几十毫秒。
const [PARTS, SAID] = process.env.START_SEEDS ? [1, 1] : [8, 3];
test('随机：说不准的时候关掉、改投、几组一起交', { concurrency: 6 }, async (t) => {
  await Promise.all(Array.from({ length: (to - from + 1) * PARTS }, (_, n) => t.test(`种子 ${from + n}`, (one) => roundParts(one, from + n))));
});
test('随机：带着写下那一句的编号再来', { concurrency: 6 }, async (t) => {
  await Promise.all(Array.from({ length: (to - from + 1) * SAID }, (_, n) => t.test(`种子 ${from + n}`, (one) => roundSaid(one, from + n))));
});
test('随机：这些种子真的走到了各种情形', () => {
  if (process.env.START_TRACE) console.log(said);
  if (to - from >= 20) for (const [name, count] of Object.entries({ ...seen, ...amid, ...parts, ...said })) assert.ok(count > 0, `一次都没碰到：${name}`);
});
