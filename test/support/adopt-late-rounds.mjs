// 随机地把面板上的事混在一起做，只核对一件：白板上有一次采纳的改动而撤销栈里没有它时，撤销不许退掉更早的编辑
// （view-adopt-random.test.mjs 里跑一组；多跑：node test/support/adopt-late-rounds.mjs <起始种子> <秒数> [等待缩短几倍]）。
// 常规动作：采纳、采纳的请求堵在路上（查过说没写进去）、堵着的这时才到、自己改、别人改、撤销、重做、删批注、换面板、断线、重连；
// 面板列表、查回执的回答有时扣着不放，撤销常常赶在改动刚到这一页的时候按。
// 每个动作写的都是没出现过的值，而且各写各的字段（自己改 a 的字，采纳挪 b，别人改 c 的颜色和高），所以撤销退的是哪一步，看白板就知道。
// 模型是一条撤销栈和一条重做栈。一次采纳在这一页的白板上看得见（或者这一页从头重读，版本跳过了它）起排进栈；迟到的写没写成问模块，不猜。
import { fileURLToPath } from 'node:url';
import { adoptPage, LOOKUP, panel, quicken } from './adopt-page.mjs';
import { waitFor } from './mock-coda.mjs';

const note = (x) => ({ type: 'note', x, y: 0, w: 160, h: 120, text: '起先', color: 'yellow' });
const BOARD = { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400) };
const COMPUTE = '(inputs) => (inputs.times > 1 ? [{ op: "update", path: "elements/b", patch: { x: 1000 + inputs.times } }] : [])';
const CONTROLS = [{ id: 'times', kind: 'slider', label: '挪到', min: 1, max: 999, step: 1, value: 1 }];

/** 跑一轮；回答 { problems, tags, log }。 */
export async function round(t, seed) {
  let state = (seed * 7919 + 17) % 2147483647;
  const random = (n) => (state = (state * 48271) % 2147483647) % n;
  const chance = (percent) => random(100) < percent;
  const [log, problems, tags] = [[], [], new Set()];
  const env = await adoptPage(t, { compute: COMPUTE, elements: BOARD, controls: CONTROLS });
  const view = await env.open();
  let fresh = 1;
  const at = { a: '起先', b: 200, c: 120 }; // 白板现在该是什么样
  let done = []; // 撤销栈，后做的在后：{ field, from, to }
  let redo = [];
  let waiting = 0; // 撤销里还没动手、等着查清的有几个（redo 末尾那几步）
  let unknown = () => false; // 它们等的那个位置还空着没有
  let older = []; // 采纳到了、还没查清时，之前撤销过的几步还能重做；查清了才清掉
  let open = () => false; // 那个位置还空着没有
  let late = null; // 堵在路上、说过没写进去的：{ deliver, to }
  let coming = null; // 写成了、还没排进栈的一次采纳：{ to, place }，`place`：它的位置还空着没有（不给：最后占的那个）
  let cut = false;
  let where = { proposal: env.proposal, thread: env.thread }; // 现在的面板；null：批注删了
  const holds = new Set();
  const hold = (...given) => {
    const release = env.hold(...given);
    holds.add(release);
    return () => (holds.delete(release), release());
  };
  const release = () => [...holds].forEach((one) => (holds.delete(one), one()));
  t.after(release);

  const board = () => {
    const docs = view.docs();
    return { a: docs['elements/a'].text, b: docs['elements/b'].x, c: docs['elements/c'].h };
  };
  /** 等着的撤销：查清了就已经退了；`off`：没查清的不算了。 */
  const waits = (off) => {
    if (!unknown()) waiting = 0;
    if (off) for (; waiting > 0; waiting -= 1) forward();
    return waiting > 0;
  };
  const forward = () => {
    const step = redo.pop();
    own ||= step.field === 'b';
    at[step.field] = step.to;
    done.push(step);
  };
  let own = false; // 自己撤销、重做过采纳，可能还没存：这时迟到的采纳落进去，同一处谁盖谁说不准
  const push = (step) => (waits(true), (step.from = at[step.field]), (at[step.field] = step.to), done.push(step), (redo = []), (older = []));
  /** 一次采纳到了这一页：不管这时手里有什么，它是最后做的。 */
  const join = () => {
    const undone = redo.slice(0, redo.length - (waits() ? waiting : 0));
    push({ field: 'b', to: coming.to });
    [older, open] = [undone, coming.place ?? (view.places() > 0 ? view.lastPlace() : () => false)];
    coming = null;
  };
  /** 现在这块面板的状态。 */
  const now = () => panel.useProposals.getState().panels[where.proposal];
  /** 采纳到了就算上。`wait`：等它到。 */
  const seen = async (wait) => {
    if (!coming || cut) return;
    const until = performance.now() + 3000;
    while (wait && board().b !== coming.to && performance.now() < until) await new Promise(setImmediate);
    if (board().b === coming.to) join();
    else if (wait) problems.push(`采纳的改动没到这一页：b 是 ${board().b}，应该是 ${coming.to}`);
  };
  /** 都停下来，和模型比。 */
  const agreed = async (what) => {
    release();
    await seen(true);
    await waitFor(() => view.places() === 0, '查清').catch(() => {});
    waiting = 0;
    // 自己的改动存下去，白板才越过依据、才去补查：停下来之后再等一次。
    for (const _ of [1, 2]) {
      await view.quiet().catch((error) => problems.push(`${what}：停不下来（${error.message}）`));
      await waitFor(() => view.places() === 0 && !(Object.values(panel.useProposals.getState().panels).some(({ unsure }) => unsure > 0)), '占的位置都有着落').catch(() => problems.push(`${what}：还占着 ${view.places()} 个位置`));
    }
    const is = board();
    if (JSON.stringify(is) !== JSON.stringify(at)) problems.push(`${what}：白板是 ${JSON.stringify(is)}，应该是 ${JSON.stringify(at)}`);
    const { canUndo, redoDepth } = view.history();
    if (canUndo !== done.length > 0 || redoDepth !== redo.length) problems.push(`${what}：该能撤销 ${done.length} 步、重做 ${redo.length} 步，是 ${canUndo ? '能' : '不能'}撤销、重做 ${redoDepth} 步`);
    await waitFor(() => view.listed().join() === (where?.proposal ?? ''), '面板列表刷新').catch(() => problems.push(`${what}：列表上是 ${view.listed()}`));
    if (view.kept().some((id) => id !== where?.proposal)) problems.push(`${what}：给没了的面板留着状态`);
  };
  const back = () => {
    if (coming && done.at(-1)?.field === 'b') return; // 断着时已经在模块里的采纳，和这一步写同一处：谁盖谁说不准
    if (done.length === 0 && view.places() > 1) return; // 两个位置都没查清：能撤的有几步，这时谁也说不准，多按的一次算不算也就说不准
    const depth = view.history().redoDepth;
    view.undo();
    const step = done.pop();
    if (!step) return;
    // 没有当场退：结果还没查清，等着。
    if (view.history().redoDepth === depth) {
      if (!waits()) unknown = view.lastPlace();
      waiting += 1;
      tags.add('撤销等着');
    }
    own ||= step.field === 'b';
    at[step.field] = step.from;
    redo.push(step);
  };
  const forth = () => {
    if ((coming || open()) && !waits() && [redo, older].some((steps) => steps.at(-1)?.field === 'b')) return;
    // 隔着后来的采纳重做更早的采纳：那一处已经是别的样子，不动它。这里不算。
    if (!waits() && redo.at(-1)?.field === 'b' && redo.at(-1).from !== at.b) return;
    if (waits()) (waiting -= 1), tags.add('重做取消了等着的撤销');
    else if (older.length > 0 && open()) [redo, older] = [older, []];
    view.redo();
    if (redo.length > 0) forward();
  };
  const online = async () => {
    if (!cut) return;
    const read = await view.resync();
    cut = false;
    if (coming) join(); // 版本这时就跳过了它，白板要等读完才变
    read();
    log.push('重连');
  };
  /** 面板停在 `to` 上，等着采纳；开不了（没有面板）就回答 false。 */
  const ready = async (to) => {
    if (!where) return false;
    await waitFor(() => view.listed().includes(where.proposal), '面板列出来');
    panel.setOpen(panel.useProposals.getState().proposals.find(({ id }) => id === where.proposal));
    await view.turn(to - 1000);
    return true;
  };

  const ACTIONS = {
    自己改: () => {
      const to = `自己${(fresh += 1)}`;
      view.edit((elements) => elements.map((one) => (one.id === 'a' ? { ...one, text: to } : one)));
      push({ field: 'a', to });
    },
    别人改: async () => {
      at.c = 120 + (fresh += 1);
      await env.others({ op: 'update', path: 'elements/c', patch: { h: at.c } });
    },
    撤销: back,
    重做: forth,
    采纳: async () => {
      await online();
      await agreed('采纳之前');
      const to = 1000 + (fresh += 1);
      if (problems.length > 0 || !(await ready(to))) return;
      // 改动先到，回执扣着；撤销这时按下也要退它。
      const answer = chance(50) ? hold('/commit') : null;
      const place = view.nextPlace(); // 这时还会替堵着的那次占一个，不是它的
      const adopting = view.adopt();
      coming = { to, place };
      await seen(true);
      late = null; // 依据变了，堵着的那次再到也写不进去
      if (answer) {
        if (chance(60)) (tags.add('回执没到时撤销'), back());
        answer();
      }
      await adopting;
    },
    堵住: async () => {
      await online();
      await agreed('堵住之前');
      const to = 1000 + (fresh += 1);
      if (problems.length > 0 || !(await ready(to))) return;
      const outage = env.outage('late', { bridge: chance(50) });
      await view.adopt();
      outage.over();
      // 有时那次「没有」还在路上，提交就落进去了。
      if (chance(25)) {
        const lookup = hold(LOOKUP);
        await env.sleep(random(30));
        late = { deliver: outage.deliver, to, lookup };
        tags.add('「没有」还在路上');
        return ACTIONS.迟到();
      }
      await waitFor(() => view.places() === 0 && !(now().unsure > 0), '说没写进去');
      if (!/没写进去/.test(now().news)) problems.push(`没说没写进去：${now().news}`);
      late = { deliver: outage.deliver, to };
      if (chance(25)) ACTIONS.断线();
    },
    迟到: async () => {
      if (!late) return;
      const { deliver, to } = late;
      late = null;
      if (own) await view.doc.flush();
      own = false;
      const list = chance(70);
      if (list) hold('/proposals', { before: true });
      if (chance(40)) hold(LOOKUP);
      if (!(await deliver())) return void tags.add('迟到的没写进去');
      tags.add(`迟到的写进去了${cut ? '（断着）' : ''}`);
      coming = { to };
      if (!cut) await seen(true);
      if (list && chance(35)) {
        const what = chance(50) ? '删批注' : '换面板';
        tags.add(`列表刷新前${what}`);
        await ACTIONS[what]();
      }
      if (chance(60) && !coming) {
        tags.add('一到就撤销');
        for (let count = 1 + random(2); count > 0; count -= 1) back();
      }
    },
    删批注: async () => {
      if (!where) return;
      // 面板没了，堵着的那次再到就写不进去；已经写进去的照样要认得。
      await env.discard(where.thread);
      where = null;
      panel.setOpen(null);
    },
    换面板: async () => {
      where = await env.renew(where?.thread ?? null);
    },
    断线: () => {
      if (cut) return;
      view.cut();
      cut = true;
    },
    重连: online,
    放行: release,
  };
  const often = ['自己改', '自己改', '别人改', '撤销', '撤销', '撤销', '重做', '采纳', '堵住', '堵住', '堵住', '迟到', '迟到', '迟到', '删批注', '换面板', '断线', '重连', '放行'];

  ACTIONS.自己改();
  for (let left = 10 + random(12); left > 0 && problems.length === 0; left -= 1) {
    const what = often[random(often.length)];
    log.push(what);
    await seen(false);
    // 断着时采纳的改动先在模块里，这一页还没有它：撤销、重做、自己改都照旧。
    await ACTIONS[what]();
    if (chance(25)) await env.sleep(random(40));
    if (!cut && chance(30)) await agreed(`${what}之后`);
  }
  await online();
  await agreed('最后');
  const total = done.length;
  for (let count = 0; count < total && problems.length === 0; count += 1) back();
  await agreed('撤销到底');
  for (let count = 0; count < total && problems.length === 0; count += 1) forth();
  await agreed('重做到底');
  return { problems, tags, log };
}

/** 从 `seed` 起跑到 `more(跑了几轮)` 说停；回答 { rounds, failed: [{ seed, problems, log }], tags }。 */
export async function lateRounds(seed, more) {
  const failed = [];
  const tags = new Map();
  let count = 0;
  for (; more(count); count += 1) {
    const cleanups = [];
    let result;
    try {
      result = await round({ after: (run) => cleanups.unshift(run) }, seed + count);
    } catch (error) {
      result = { problems: [`出错：${error.stack}`], log: [], tags: [] };
    }
    for (const run of cleanups) await run();
    for (const tag of result.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    if (result.problems.length > 0) failed.push({ seed: seed + count, problems: result.problems, log: result.log });
  }
  return { rounds: count, failed, tags };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [seed, seconds, times = 10] = process.argv.slice(2, 5).map(Number);
  quicken(times);
  const until = performance.now() + seconds * 1000;
  const { rounds, failed, tags } = await lateRounds(seed, () => performance.now() < until);
  for (const one of failed.slice(0, 5)) console.log(`✖ ${one.seed}\n  ${[one.log.join(' '), ...one.problems.map((problem) => `→ ${problem}`)].join('\n  ')}`);
  console.log(`从 ${seed} 起 ${rounds} 轮，${failed.length} 轮不对；${[...tags].map(([tag, times]) => `${tag} ${times}`).join('，')}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
