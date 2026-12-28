// 「当场开始」的随机先后：按、连点、两处一起点、说话、撤回、助手读和写、回音丢了、叫的那一刻重启、账没写成，混着来。
// 判据只看后端收下了什么：人说的一次话，聊天里最多多出一条，也不会又叫又留话；答了「交出去了」的，那边一定有。
// START_SEEDS=从-到 换一段种子跑；START_TRACE=1 红了时把每一步叫了谁、账上怎样一起打出来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { callId } from '../plugin/lib/letters.mjs';
import { random } from './support/random.mjs';
import { failRename } from './support/faults.mjs';
import { report, writeText } from './support/items.mjs';
import { draft, enqueue, handout, itemsOf, ledgerPath, post, withdraw } from './support/queue.mjs';
import { FILE } from './support/env.mjs';
import { rowsOf, send, startable } from './support/start.mjs';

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

  /** 送到时助手已经在做的那一轮（没有说不准的信在路上）：再点是催它，另算一次。 */
  async function settled() {
    const [items, booked] = [await itemsOf(env), await bookedCalls()];
    for (const one of threads) {
      const loose = world.taken.some(({ message, id }) => mentions(message, one) && !booked.has(id) && !stale.has(id));
      if (!loose && items.findLast((item) => item.thread === one.id)?.state === 'processing') Object.assign(one, { taken: 0, told: 0, had: true });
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
  await settled();
  for (const one of threads) {
    const before = [world.taken.length, told().length];
    const { status } = await send(env, one);
    assert.equal(status, 200, why());
    one.taken += world.taken.slice(before[0]).filter((each) => mentions(each.message, one)).length;
    assert.ok(one.taken <= 1, `最后再点，多了一条\n${why()}`);
    assert.equal(told().length, before[1], `最后再点，改成了留话\n${why()}`);
  }
}

for (let seed = from; seed <= to; seed += 1) test(`随机：一次话最多多出一条，种子 ${seed}`, (t) => round(t, seed));
test('随机：这些种子真的走到了各种情形', () => {
  if (to - from >= 20) for (const [name, count] of Object.entries(seen)) assert.ok(count > 0, `一次都没碰到：${name}`);
});
