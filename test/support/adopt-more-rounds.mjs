// 采纳、人改、撤、重做、再拨、再采纳打乱了来：页面走真的（工具、宿主、面板），旁边一本流水照那四条直写，每一步都对。
// 哪种格式都一样的在这里；怎么改、怎么接、算法直接怎么跑，由 three-d-adopt-random、image-adopt-random、music-adopt-random 交。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { removeTempDirs } from './mock-coda.mjs';
import { random } from './random.mjs';
import { runRounds } from './rounds.mjs';
import { stepLedger } from './step-ledger.mjs';
import { until } from './until.mjs';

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
export function quiet(busy) {
  let still = 0;
  return until(() => (still = busy() || short.size > 0 ? 0 : still + 1) > 6, '一直歇不下来');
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
 * 照四条直写。`docs` 是现在的，`adoptions` 是还在的几次采纳（{ before, after }，先后），`rest`、`to` 是停处、拨到处。
 * `kind`：{ itemsOf(path, data), putItem(path, data, item, value), run(取值, docs) → docs, join(item, from, to, now, { path, from, to, now, dialled }：停处、拨到处、现在的每一份，和 { rest, to } 两组取值) → 值 }。
 */
function bySteps({ itemsOf, putItem, run, join }, docs, adoptions, rest, to) {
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
 * 开头：先把旋钮都拨开、采纳一次，再走 `then`。第几颗走哪一种照种子编号定，八颗轮一遍，不靠碰；走完了 `tags` 要都走到，没走到就是不对。`needs`：要哪样的面板，'docs' 一次改两份，'items' 至少改两项。
 * 里头的 hand、other 都照刚才那次采纳改过的挑，restore 回到它之前、只要其中一份，restore all 整份都要。再往后随手点的，采纳完也常接着走这里的一种。
 */
const OPENINGS = [
  { then: ['restore'], tags: ['只恢复几样', '说不准照内容认'], needs: 'docs' },
  { then: ['restore', 'restore'], tags: ['只恢复几样', '分几回退'], needs: 'docs' },
  { then: ['other', 'undo'], tags: ['撤的时候跳过几项'], needs: 'items' },
  { then: ['undo', 'other', 'redo'], tags: ['重做的时候跳过几项'], needs: 'items' },
  { then: ['restore all', 'other', 'undo'], tags: ['撤恢复的时候跳过几项'], needs: 'items' },
  { then: ['undo', 'hand'], tags: ['撤采纳', '撤了采纳人另改'] },
  { then: ['hand', 'dial all', 'adopt', 'load'], tags: ['采纳以后人改', '改过再拨', '改过再采纳'] },
  { then: ['dial all', 'back', 'undo', 'redo'], tags: ['拨回停处', '撤采纳', '重做采纳'] },
];
/** 这块面板这种开头用得上吗。面板自己标：`wide` 一次改两份，`single` 只改一项。 */
const fits = ({ needs }) => ({ wide = false, single = false }) => (needs === 'docs' ? wide : needs !== 'items' || !single);

/**
 * 一颗种子。`kind` 另带：controls、open(t, r, 哪些面板用得上) → { it, kind }，it 有 e、id（真的工具和路由）、seen()（眼前的每一份）、docs()（存着的）、stored()（照存着的真编号，可没有：和 docs 一样）、panel、hand(r, aim)（随便改一下，给了 `aim` 就改那一项，回改了什么）、other(r, aim)（别的会话改一下）、
 * undo()、redo()，again()（重问下一步撤什么），stack（这一页的栈，问过才有），pathsOf(path)（这一份存着时叫什么，可没有：就叫这个），load()（重新载入，可没有）；touches(path)：这一份别的会话改不改得了，可没有：都改得了。same(path, item, a, b)：两个值算不算一样（差一点点的舍入）。
 */
export async function round(t, seed, open) {
  const r = random(seed), opening = OPENINGS[seed % OPENINGS.length], { it, kind } = await open(t, r, fits(opening)), log = [], problems = [], tags = new Set();
  const calm = () => quiet(() => it.going > 0 || it.panel.state().busy);
  await calm();
  const defaults = structuredClone(it.panel.state().inputs), version = async () => (await it.e.buffer.snapshot(it.id)).version, asked = async (route, body) => (await it.e.ask(body ? 'POST' : 'GET', `/files/${it.id}/${route}`, body)).json();
  const proposal = it.panel.proposal?.id ?? (await asked('proposals')).proposals[0].id, real = () => plain((it.stored ?? it.docs)()), book = stepLedger(kind, await version(), plain(it.docs()), real());
  const differ = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((path) => {
    const [x, y] = [a, b].map((all) => kind.itemsOf(path, all[path]));
    return [...new Set([...x.keys(), ...y.keys()])].filter((item) => !kind.same(item, x.get(item), y.get(item))).map((item) => `${path} ${item}：${text(x.get(item))}，该是 ${text(y.get(item))}`);
  });
  const exact = (docs) => text([...docs].map(([path, data]) => [path, [...kind.itemsOf(path, data)]]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const check = async (what) => {
    const { inputs, adopted, measured, dirty, ready, problem } = it.panel.state(), last = book.last(), { now } = book;
    const rest = { ...defaults, ...adopted, ...measured }, say = (words) => problems.push(`${what}：${words}`);
    if (problem) say(problem);
    for (const one of differ(plain(it.docs()), now)) say(`存着的 ${one}`);
    (await asked(`proposals/${proposal}/adoptions`)).adoptions.forEach(({ stands }, n) => {
      const want = book.all(n);
      if (stands !== want) say(`账上第 ${n + 1} 次采纳在不在说的是 ${stands}，该是 ${want}`);
      if (want === undefined) tags.add('说不准照内容认');
    });
    if (text(adopted) !== text(last.adopt)) say(`算采纳着的是 ${text(adopted)}，该是 ${text(last.adopt)}`);
    if (!last.adopt && Object.keys(measured ?? {}).length > 0) say(`当没采纳过，旋钮还跟着 ${text(measured)}`);
    const want = dirty ? bySteps(kind, now, last.on, rest, inputs) : now;
    for (const one of differ(plain(it.seen()), want)) say(`眼前 ${one}（停在 ${text(rest)}，拨到 ${text(inputs)}）`);
    if (dirty && ready !== differ(want, now).length > 0) say(`「采纳」${ready ? '点得着' : '点不着'}`);
    if (last.adopt && text(inputs) === text(rest) && exact(it.seen()) !== exact(it.docs())) say('停在停处，和现在不是一模一样');
  };
  /** 做完了：存着的要是 `want` 那样，照真存下的记。 */
  const landed = (what, want) => {
    const after = plain(it.docs());
    for (const one of differ(after, want)) problems.push(`${what}：存着的 ${one}`);
    return after;
  };
  const adopting = () => book.last().adopt !== null;
  const restores = new Set(); // 哪几步是恢复
  let [plan, opened] = [['dial all', 'adopt', ...opening.then], false];
  for (let n = 0; n < 16 && problems.length === 0; n += 1) {
    if (!opened && plan.length === 0) {
      opened = true;
      for (const tag of [...opening.tags, ...(it.load && opening.then.includes('load') ? ['采纳以后重新载入'] : [])]) if (!tags.has(tag)) problems.push(`开头没走到：${tag}`);
      if (problems.length > 0) break;
    }
    const aimed = plan.length > 0, [act, all] = (plan.shift() ?? r.pick(['dial', 'dial', 'dial', 'adopt', 'adopt', 'hand', 'hand', 'hand', 'other', 'undo', 'undo', 'redo', 'restore', 'back', 'reset', 'again', 'load'])).split(' ');
    const state = it.panel.state();
    let what = act;
    if (act === 'dial') {
      const turnTo = (one) => {
        for (;;) {
          const [control, value] = kind.dial(r, it.panel.state().inputs, one);
          if (!one || one.kind === 'toggle' || (value !== it.panel.state().inputs[control] && value !== defaults[control])) return [control, value];
        }
      };
      // 都拨的每颗都真拨开：滑杆不落在现在和原来的地方；拨出来正好还是现在这样的（挪到头了），再拨。
      let turns;
      do {
        turns = (all ? kind.controls : [undefined]).map(turnTo);
        for (const [control, value] of turns) it.panel.set(control, value);
        if (all) await calm();
      } while (all && !it.panel.state().ready);
      what = `拨 ${turns.map(([control, value]) => `${control} 到 ${text(value)}`).join('、')}`;
      if (!book.tip('undo')?.adopt && adopting()) tags.add('改过再拨');
    } else if (act === 'adopt') {
      if (!state.ready) continue;
      what = `采纳 ${text(state.inputs)}`;
      const seen = plain(it.seen());
      if (book.count() > 0 && !book.tip('undo')?.adopt) tags.add('改过再采纳');
      it.panel.adopt();
      await calm();
      book.write(await version(), landed(what, seen), { adopt: structuredClone(state.inputs), real: real() });
      if (plan.length === 0 && opened && r.int(2) === 0) plan = [...r.pick(OPENINGS).then];
    } else if (act === 'hand' || act === 'other') {
      const redo = book.tip('redo');
      what = `${act === 'hand' ? '改' : '别的会话改'} ${await it[act](r, aimed ? r.pick(book.latest().changes.filter(({ path }) => act === 'hand' || (kind.touches?.(path) ?? true))) : undefined)}`;
      await calm();
      const after = plain(it.docs());
      if (differ(after, book.now).length === 0) continue; // 改成的正好就是现在这样：不算一步
      if (adopting()) tags.add('采纳以后人改');
      if (act === 'hand' && redo?.adopt) tags.add('撤了采纳人另改');
      book.write(await version(), after, { ours: act === 'hand', real: real() });
    } else if (act === 'undo' || act === 'redo') {
      if (!book.tip(act)) continue;
      const one = book.turned(act), restored = restores.has(one.step);
      await it[act]();
      await calm();
      what = `${act}，倒回 ${one.landed.length}/${one.step.changes.length} 项`;
      book.turn(act, await version(), landed(what, one.want), one, real());
      if (one.step.adopt) tags.add(act === 'undo' ? '撤采纳' : '重做采纳');
      if (one.landed.length > 0 && one.landed.length < one.step.changes.length) tags.add(restored ? '撤恢复的时候跳过几项' : act === 'undo' ? '撤的时候跳过几项' : '重做的时候跳过几项');
    } else if (act === 'restore') {
      const to = aimed ? book.before() : r.pick(book.versions), paths = Object.keys({ ...to.docs, ...book.now }).filter((path) => text(to.docs[path]) !== text(book.now[path])), aim = aimed ? paths.filter((path) => book.latest().changes.some((change) => change.path === path)) : [], some = all || (!aimed && r.int(3) === 0) ? paths : [r.pick(aim.length > 0 ? aim : paths)];
      if (paths.length === 0) continue;
      if (!it.stack) {
        it.again();
        await calm();
      }
      what = `恢复到第 ${to.version} 版${some === paths ? '' : `，只要 ${some}`}`;
      const { error } = await asked('history/restore', { session: 's1', stack: it.stack, version: to.version, current: await version(), ...(some === paths ? {} : { paths: some.flatMap((path) => it.pathsOf?.(path) ?? [path]) }) });
      if (error) throw new Error(`${what}：${error.message}`);
      it.again();
      await calm();
      if (some.length < paths.length && adopting()) tags.add('只恢复几样');
      const was = book.count() > 0 && book.all(book.count() - 1);
      book.write(await version(), landed(what, { ...book.now, ...Object.fromEntries(some.map((path) => [path, to.docs[path]])) }), { to, real: real() });
      restores.add(book.tip('undo'));
      if (was === undefined && book.all(book.count() - 1) === false) tags.add('分几回退');
    } else if (act === 'back') {
      const { adopted, measured } = state;
      it.panel.preset({ ...defaults, ...adopted, ...measured });
      what = '拨回停处';
      if (adopted) tags.add('拨回停处');
    } else if (act === 'reset') it.panel.reset();
    else if (act === 'load') {
      if (!it.load) continue;
      it.stack = null;
      await it.load();
      book.anew();
      what = '重新载入';
      if (adopting()) tags.add('采纳以后重新载入');
    }
    else {
      it.reopen();
      what = '关了再打开';
    }
    await calm();
    log.push(what);
    await check(what);
  }
  return { problems, log, tags: [...tags] };
}

/** 一条测试跑几颗：每一步都等真的计时器，机器忙时一颗要两三秒，多了就跑过时限。 */
const EACH = 25;

/** 登记两百颗，二十五颗一条，各算各的时限：机器忙的时候也跑得完。`SEED`、`SEEDS` 是从第几颗起、跑几颗，给了就印出各样走到几次。 */
export function randomly(open) {
  const from = Number(process.env.SEED ?? 1), count = Number(process.env.SEEDS ?? 200);
  for (let seed = from; seed < from + count; seed += EACH) {
    const end = Math.min(seed + EACH, from + count);
    test(`随机第 ${seed}～${end - 1} 颗：拨的总是「从停处到拨到处」那一段，落在现在的样子上；撤了当没采纳过，重做了又算`, async () => {
      const { failed, tags } = await runRounds((t, one) => round(t, one, open), seed, (n) => n < end - seed, removeTempDirs);
      if (process.env.SEEDS) console.log([...tags]);
      assert.deepEqual(failed.slice(0, 3).map(({ seed: one, log, problems }) => ({ seed: one, log, problems: problems.slice(0, 4) })), []);
    });
  }
}
