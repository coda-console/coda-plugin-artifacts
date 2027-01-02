// 采纳、人改、撤、重做、再拨、再采纳打乱了来：页面走真的（工具、宿主、面板），旁边一本流水照那四条直写，每一步都对。
// 哪种格式都一样的在这里；怎么改、怎么接、算法直接怎么跑，由 three-d-adopt-random、image-adopt-random、music-adopt-random 交。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { removeTempDirs } from './mock-coda.mjs';
import { random } from './random.mjs';
import { runRounds } from './rounds.mjs';

/** 面板、宿主等停顿、攒一批用的短的那几样（不到 1 秒）赶着跑，还没到点的记着数；长的（超时、心跳）照旧，不拖着进程。 */
const real = globalThis.setTimeout, realClear = globalThis.clearTimeout, short = new Set();
globalThis.setTimeout = (run, wait = 0, ...rest) => {
  if (wait === 0) return real(run, 0, ...rest);
  if (wait >= 1000) return real(run, wait, ...rest).unref();
  const timer = real(() => (short.delete(timer), run(...rest)), wait / 50);
  short.add(timer);
  return timer;
};
globalThis.clearTimeout = (timer) => (short.delete(timer), realClear(timer));
/** 都歇下来了：`busy` 说没有，短的那几样也都到点了，连着几拍都是。 */
export async function quiet(busy) {
  for (let still = 0, beats = 0; still < 6; still = busy() || short.size > 0 ? 0 : still + 1) {
    if ((beats += 1) > 20_000) throw new Error('一直歇不下来');
    await new Promise((done) => setImmediate(done));
  }
}

/** 算法在同一个线程里跑：起线程太慢。脚本还是那一份，全局是另开的。 */
export function vmSpawn(source) {
  let listener, gone = false;
  const own = { onmessage: null, onerror: null, terminate: () => { gone = true; } };
  const scope = vm.createContext({ postMessage: (message) => { const data = structuredClone(message); setImmediate(() => gone || own.onmessage?.({ data })); }, addEventListener: (_, run) => { listener = run; } });
  vm.runInContext(source, scope);
  own.postMessage = (message) => { const data = JSON.stringify(message); setImmediate(() => gone || listener({ data: vm.runInContext(`(${data})`, scope) })); };
  return own;
}

const plain = (docs) => Object.fromEntries([...(docs instanceof Map ? docs : Object.entries(docs))].map(([path, data]) => [path, structuredClone(data)]));
const text = JSON.stringify;

/**
 * 照四条直写。`docs` 是现在的，`done` 是没撤的几步（{ adopt?: 取值, before, after }，先后），`rest`、`to` 是停处、拨到处。
 * `kind`：{ itemsOf(path, data), putItem(path, data, item, value), run(取值, docs) → docs, join(item, from, to, now, { path, from, to, now, dialled }：停处、拨到处、现在的每一份，和 { rest, to } 两组取值) → 值 }。
 */
export function bySteps({ itemsOf, putItem, run, join }, docs, done, rest, to) {
  const adoptions = done.filter(({ adopt }) => adopt);
  if (adoptions.length === 0) return run(to, docs); // 4. 当没采纳过：就从现在算
  // 1. 起点：采纳改过的每一项退回头一次改它之前。
  const start = structuredClone(docs), first = new Map();
  for (const { before, after } of adoptions) for (const path of Object.keys(after)) {
    const [was, now] = [itemsOf(path, before[path]), itemsOf(path, after[path])];
    for (const item of new Set([...was.keys(), ...now.keys()])) if (text(was.get(item)) !== text(now.get(item)) && !first.has(`${path} ${item}`)) first.set(`${path} ${item}`, [path, item, was.get(item)]);
  }
  for (const [path, item, was] of first.values()) start[path] = putItem(path, start[path], item, was);
  // 2. 停处、3. 落下去。
  const [stop, will, out] = [run(rest, start), run(to, start), structuredClone(docs)];
  for (const path of new Set([stop, will].flatMap(Object.keys))) {
    const [from, next, now] = [stop, will, docs].map((all) => itemsOf(path, all[path]));
    for (const item of new Set([...from.keys(), ...next.keys()])) {
      if (text(from.get(item)) === text(next.get(item))) continue;
      out[path] = putItem(path, out[path], item, join(item, from.get(item), next.get(item), now.get(item), { path, from: stop, to: will, now: docs, dialled: { rest, to } }));
    }
  }
  return out;
}

/**
 * 一颗种子。`kind` 另带：open(t, r) → { it, kind }，it 有 seen()（眼前的每一份）、docs()（存着的）、panel、hand(r)（随便改一下，回改了什么，没改成是 null）、undo()、redo()，load()（重新载入，可没有）；
 * same(path, item, a, b)：两个值算不算一样（差一点点的舍入）。
 */
export async function round(t, seed, open) {
  const r = random(seed), { it, kind } = await open(t, r), log = [], problems = [], tags = new Set();
  const calm = () => quiet(() => it.going > 0 || it.panel.state().busy);
  await calm();
  const defaults = structuredClone(it.panel.state().inputs);
  let done = [], undone = [], loaded = 0, now = plain(it.docs());
  const differ = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((path) => {
    const [x, y] = [a, b].map((all) => kind.itemsOf(path, all[path]));
    return [...new Set([...x.keys(), ...y.keys()])].filter((item) => !kind.same(item, x.get(item), y.get(item))).map((item) => `${path} ${item}：${text(x.get(item))}，该是 ${text(y.get(item))}`);
  });
  const exact = (docs) => text([...docs].map(([path, data]) => [path, [...kind.itemsOf(path, data)]]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const check = (what) => {
    const { inputs, adopted, measured, dirty, ready, problem } = it.panel.state(), last = done.findLast(({ adopt }) => adopt);
    const rest = { ...defaults, ...adopted, ...measured }, say = (words) => problems.push(`${what}：${words}`);
    if (problem) say(problem);
    for (const one of differ(plain(it.docs()), now)) say(`存着的 ${one}`);
    if (text(adopted) !== text(last?.adopt ?? null)) say(`算采纳着的是 ${text(adopted)}，该是 ${text(last?.adopt ?? null)}`);
    if (!last && Object.keys(measured ?? {}).length > 0) say(`当没采纳过，旋钮还跟着 ${text(measured)}`);
    const want = dirty ? bySteps(kind, now, done, rest, inputs) : now;
    for (const one of differ(plain(it.seen()), want)) say(`眼前 ${one}（停在 ${text(rest)}，拨到 ${text(inputs)}）`);
    if (dirty && ready !== differ(want, now).length > 0) say(`「采纳」${ready ? '点得着' : '点不着'}`);
    if (last && text(inputs) === text(rest) && exact(it.seen()) !== exact(it.docs())) say('停在停处，和现在不是一模一样');
  };
  for (let n = 0; n < 16 && problems.length === 0; n += 1) {
    const act = r.pick(['dial', 'dial', 'dial', 'adopt', 'adopt', 'hand', 'hand', 'hand', 'undo', 'undo', 'redo', 'back', 'reset', 'again', ...(it.load ? ['load'] : [])]);
    const state = it.panel.state();
    let what = act;
    if (act === 'dial') {
      const [control, value] = kind.dial(r, state.inputs);
      it.panel.set(control, value);
      what = `拨 ${control} 到 ${text(value)}`;
      if (!done.at(-1)?.adopt && done.some(({ adopt }) => adopt)) tags.add('改过再拨');
    } else if (act === 'adopt') {
      if (!state.ready) continue;
      what = `采纳 ${text(state.inputs)}`;
      const seen = plain(it.seen());
      it.panel.adopt();
      await calm();
      done.push({ adopt: structuredClone(state.inputs), before: now, after: seen });
      [undone, now] = [[], seen];
      if (done.some((one, k) => k < done.length - 1 && !one.adopt)) tags.add('改过再采纳');
    } else if (act === 'hand') {
      what = `改 ${await it.hand(r)}`;
      await calm();
      const after = plain(it.docs());
      if (differ(after, now).length === 0) continue; // 改成的正好就是现在这样：不算一步
      if (done.some(({ adopt }) => adopt)) tags.add('采纳以后人改');
      if (undone.some(({ adopt }) => adopt)) tags.add('撤了采纳人另改');
      done.push({ before: now, after });
      [undone, now] = [[], after];
    } else if (act === 'undo' || act === 'redo') {
      const [from, to] = act === 'undo' ? [done, undone] : [undone, done];
      if (from.length === (act === 'undo' ? loaded : 0)) continue;
      await it[act]();
      const one = from.pop();
      to.push(one);
      now = act === 'undo' ? one.before : one.after;
      if (one.adopt) tags.add(act === 'undo' ? '撤采纳' : '重做采纳');
    } else if (act === 'back') {
      const { adopted, measured } = state;
      it.panel.preset({ ...defaults, ...adopted, ...measured });
      what = '拨回停处';
      if (adopted) tags.add('拨回停处');
    } else if (act === 'reset') it.panel.reset();
    else if (act === 'load') {
      await it.load();
      [undone, loaded] = [[], done.length]; // 重新载入的一页另起一栈：从前的几步撤不着
      what = '重新载入';
      if (done.some(({ adopt }) => adopt)) tags.add('采纳以后重新载入');
    }
    else {
      it.reopen();
      what = '关了再打开';
    }
    await calm();
    log.push(what);
    check(what);
  }
  return { problems, log, tags: [...tags] };
}

const TAGS = ['采纳以后人改', '改过再拨', '改过再采纳', '撤采纳', '重做采纳', '撤了采纳人另改', '拨回停处'];
/** 一条测试跑几颗：每一步都等真的计时器，机器忙时一颗要两三秒，多了就跑过时限。 */
const EACH = 25;

/** 登记两百颗，二十五颗一条，各算各的时限：机器忙的时候也跑得完。`SEED`、`SEEDS` 是从第几颗起、跑几颗。`also`：还要走到的几样。 */
export function randomly(open, also = []) {
  const from = Number(process.env.SEED ?? 1), count = Number(process.env.SEEDS ?? 200), all = new Map();
  for (let seed = from; seed < from + count; seed += EACH) {
    const end = Math.min(seed + EACH, from + count);
    test(`随机第 ${seed}～${end - 1} 颗：拨的总是「从停处到拨到处」那一段，落在现在的样子上；撤了当没采纳过，重做了又算`, async () => {
      const { failed, tags } = await runRounds((t, one) => round(t, one, open), seed, (n) => n < end - seed, removeTempDirs);
      for (const [tag, times] of tags) all.set(tag, (all.get(tag) ?? 0) + times);
      assert.deepEqual(failed.slice(0, 3).map(({ seed: one, log, problems }) => ({ seed: one, log, problems: problems.slice(0, 4) })), []);
    });
  }
  if (count >= 200) test('随机：该走到的都走到了', () => { for (const tag of [...TAGS, ...also]) assert.ok((all.get(tag) ?? 0) > 2, `没走到：${tag}`); });
}
