// 采纳、撤销、重做、别处改动，同时页面和模块之间的请求、回执、事件流任意扣住、晚放、丢回执、断流（support/wire-gate.mjs）。
// adopt-rounds.mjs 每做完一步都等页面和模块一样了才做下一步，走不到「上一步还在路上就做下一步」的那些先后；这里只在最后等。
// 核对两样：
// 1. 全放完、停手以后，页面和模块里的文档一样，写回的文件也一样；
// 2. 撤销、重做时手上没有还没做完的采纳的话，四张卡片的间距就是按撤销栈算出来的那一个（两边一起错在这里露出来）。
// 多跑：node test/support/adopt-wire-rounds.mjs <起始种子> <秒数> [等待缩短几倍]
import { readFile } from 'node:fs/promises';
// 不被 quicken 缩短的睡：攒批的时限按真实时钟算（live-store 记的是时刻），缩短了的睡到不了它。
import { setTimeout as real } from 'node:timers/promises';
import { parseBoardText } from '../../plugin/lib/board-format.mjs';
import { adoptPage, core } from './adopt-page.mjs';
import { waitFor, sleep } from './mock-coda.mjs';
import { hurry, rng, roundsCli, runRounds } from './rounds.mjs';
import { wireGate } from './wire-gate.mjs';

const BASE = 48;
const COMPUTE = `(inputs, artifact, kit) => {
  const gap = kit.box('c2').x - kit.box('c1').x - kit.box('c1').w;
  return kit.row(['c1', 'c2', 'c3', 'c4'], { gap: gap * inputs.times, align: 'keep' });
}`;
const elements = Object.fromEntries([
  ...[0, 1, 2, 3].map((n) => [`elements/c${n + 1}`, { type: 'shape', kind: 'rect', text: '', x: 40 + n * (200 + BASE), y: 100, w: 200, h: 120 }]),
  ['elements/t', { type: 'note', text: '别处', color: 'yellow', x: 40, y: 600, w: 160, h: 120 }],
]);
// 每一页给一份真的留底（客户端那一格照 kept.mjs）；主分支上还没有这个场地，那时不给。
const { slot } = await import('./kept.mjs').catch(() => ({}));
export const keeping = () => {
  const kept = slot?.();
  return kept && ((id) => {
    const { unsent } = kept.page();
    unsent.opened(id, { session: 's1', path: 'board.board.json' });
    return unsent;
  });
};
/** 停手以后不催（不调 flush），页面自己把攒着的发完、和模块一样。 */
export const still = (page, one) => waitFor(async () => one.doc.getSnapshot().pending === 0 && core.canonicalValuesEqual(one.docs(), await page.docs()), '不催它，页面自己发完、和模块一样', 8000);
/** 轮次里掺不掺「断到写放弃」。 */
const OUTAGES = false;
const gapOf = (docs) => docs['elements/c2'].x - docs['elements/c1'].x - docs['elements/c1'].w;

export async function wireRound(t, seed) {
  const { random, chance, pick } = rng(seed);
  // 一部分轮次里写很快就放弃（断得久一点就是结果不明地失败）。
  const short = OUTAGES && seed % 4 === 2;
  const page = await adoptPage(t, { compute: COMPUTE, elements, unsent: keeping(), writing: short ? { attemptMs: 2000, limitMs: 500 } : {} });
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  let one = await page.open();
  wire.start();

  const log = [];
  const tags = [];
  const problems = [];
  // 按撤销栈算出来的：stack[cursor] 是现在该有的间距倍数。
  let stack = [1];
  let cursor = 0;
  let exact = true; // 还能按撤销栈核对
  let adopting = null;
  let painted = null; // 最后改的颜色（之后撤销、重做过就不核对了）
  let elsewhere = 0;
  // 一半的轮次每次采纳都先放到底（撤销栈算得准），另一半让采纳也挂在路上。
  const calm = seed % 2 === 0;
  const drain = async (done) => {
    for (let n = 0; n < 400 && !done(); n += 1) {
      wire.releaseAll(/./);
      await flush(5);
    }
  };
  const flush = (ms) => sleep(ms);

  let relisting = null; // 重连后续不上、从头重读着：放它读到
  const read = () => (relisting?.(), (relisting = null));
  /** 按撤销栈、按最后改的颜色，页面上该是什么。 */
  const intended = (when) => {
    const mine = one.docs();
    if (painted && mine['elements/c1'].color !== painted) problems.push(`${when}最后改的颜色丢了：应为 ${painted}，页面 ${mine['elements/c1'].color}`);
    if (!exact) return;
    tags.push('按撤销栈核对过');
    if (gapOf(mine) !== BASE * stack[cursor]) problems.push(`${when}间距应为 ${BASE * stack[cursor]}（撤销栈 ${JSON.stringify(stack)} 第 ${cursor} 个），页面 ${gapOf(mine)}`);
  };
  const say = (words) => {
    if (wire.waiting().includes('事件')) tags.push('扣住过事件');
    log.push(`${words}　扣着 [${wire.waiting().join(', ')}]`);
  };
  const actions = {
    async adopt() {
      if (adopting) return;
      const times = 1 + random(5);
      await one.turn(times);
      if (!one.panel().shown || Object.keys(one.effect() ?? {}).length === 0) return;
      say(`采纳 ${times}`);
      const run = { times, done: false };
      adopting = run;
      run.promise = one.adopt().then(async () => {
        const { problem = null, news = null, unsure = null } = one.state() ?? {};
        const wrote = gapOf(await page.docs()) === BASE * times;
        run.done = true;
        if (adopting === run) adopting = null;
        if (wrote) {
          stack = [...stack.slice(0, cursor + 1), times];
          cursor += 1;
          return;
        }
        // 没写进去的，面板得说一声；说了的（没跟上、刚变了……）栈不动。
        say(`没写进去：${JSON.stringify({ problem, news, unsure })}`);
        tags.push('采纳没写进去、说了');
        if (exact && !problem && !news && !unsure) problems.push(`采纳 ${times} 没写进去，面板一句话没说`);
        exact = false;
      });
      if (calm) await drain(() => run.done);
      else await flush(random(20));
    },
    /** 撤销的请求到了模块、回执还扣着，就重做。 */
    async undoRedo() {
      if (adopting || !one.history().canUndo) return;
      const before = gapOf(await page.docs());
      const held = chance(50) ? /^发/ : /./;
      say(`撤销，模块写进去了就重做（放 ${held.source}）`);
      painted = null;
      one.undo();
      for (let n = 0; n < 60 && gapOf(await page.docs()) === before; n += 1) {
        wire.releaseAll(held);
        await flush(5);
      }
      if (chance(50)) await flush(random(60));
      if (wire.waiting().includes('回 write')) tags.push('回执扣着就重做');
      one.redo();
      await flush(random(30));
    },
    async undo() {
      if (adopting) (exact = false), tags.push('采纳没完就撤销');
      if (!one.history().canUndo) return void (exact && !adopting && cursor > 0 && problems.push(`撤销栈该有上一步（第 ${cursor} 个），撤销键却灰着`));
      say('撤销');
      painted = null;
      one.undo();
      if (!adopting && cursor > 0) cursor -= 1;
    },
    async redo() {
      if (adopting) exact = false;
      if (!one.history().canRedo) return void (exact && !adopting && cursor < stack.length - 1 && problems.push(`撤销栈该有下一步（第 ${cursor} 个，共 ${stack.length}），重做键却灰着`));
      say('重做');
      painted = null;
      if (wire.waiting().some((label) => label.endsWith('write'))) tags.push('写还在路上就重做');
      one.redo();
      if (!adopting && cursor < stack.length - 1) cursor += 1;
    },
    async release() {
      const waiting = wire.waiting();
      if (waiting.length === 0) return flush(10 + random(50));
      const n = chance(60) ? 0 : random(waiting.length);
      say(`放 ${waiting[n]}`);
      wire.release(n);
      await flush(random(15));
    },
    async releaseKind() {
      const kind = pick([/^发/, /^回/, /事件/]);
      say(`放掉所有 ${kind.source}`);
      wire.releaseAll(kind);
      await flush(random(30));
    },
    /** 做一步，它的写到了模块之后什么都过不去，直到页面放弃这一批；期间多半做反过来的那一步（撤销了又重做、改了色又改回来）。 */
    async outage() {
      if (!short) return;
      // 先让手上的采纳和写都落定。
      if (adopting) await drain(() => !adopting);
      wire.releaseAll(/./);
      await flush(30);
      wire.releaseAll(/./);
      const first = pick([...(one.history().canUndo ? ['undo', 'undo'] : []), ...(one.history().canRedo ? ['redo'] : []), 'paint']);
      read();
      await actions[first]();
      for (let n = 0; n < 200 && !wire.waiting().includes('发 write'); n += 1) await real(5);
      if (!wire.waiting().includes('发 write')) return;
      say('写到了模块，然后断到放弃');
      tags.push('写放弃过');
      wire.releaseAll(/^发 write$/);
      await flush(10);
      const back = async () => chance(80) && actions[{ undo: 'redo', redo: 'undo', paint: 'paint' }[first]]();
      // 放弃之前做，或者放弃之后、读到现状之前做。
      const early = chance(60);
      if (early) await back();
      // 放弃了的话页面会去读快照。
      for (let n = 0; n < 300 && !wire.waiting().includes('发 snapshot'); n += 1) await real(10);
      if (!early) await back();
      await flush(random(20));
      // 当场核对一次：拖到最后，后面的采纳、改动会把丢掉的那一步盖过去。
      say('网络回来，核对');
      read();
      wire.open();
      await still(page, one);
      intended('网络回来以后');
      wire.start();
    },
    /** 自己改一张卡片的颜色（在两种之间来回）：之后没再撤销、重做的话，最后改成什么，停手后就该是什么。 */
    async paint() {
      if (adopting) return;
      const color = one.docs()['elements/c1'].color === 'blue' ? 'green' : 'blue';
      say(`改颜色 ${color}`);
      one.edit((list) => list.map((element) => (element.id === 'c1' ? { ...element, color } : element)));
      painted = color;
      exact = false;
      await flush(random(20));
    },
    async pause() {
      const ms = pick([1, 5, 20, 60, 400]);
      say(`停 ${ms}`);
      await real(ms);
    },
    async elsewhere() {
      elsewhere += 1;
      say('别处改便签');
      await page.others({ op: 'update', path: 'elements/t', patch: { x: 40 + elsewhere * 3 } });
      await flush(random(10));
    },
    async loseReceipt() {
      say('下一个写的回执丢掉');
      wire.loseNextReceipt();
      tags.push('丢回执');
    },
    async cutStream() {
      say('掐断事件流');
      if (wire.cut() > 0) tags.push('断过事件流');
      await flush(random(20));
    },
    async resync() {
      if (relisting) return say('重读到了'), read(), flush(random(20));
      say('续不上，从头重读');
      tags.push('重读');
      relisting = await one.resync();
      await flush(random(20));
    },
    async reload() {
      if (adopting) return;
      say('放完、重新载入');
      read();
      wire.open();
      await still(page, one);
      await one.quiet();
      one = await page.open();
      wire.start();
      stack = [stack[cursor]];
      cursor = 0;
    },
  };
  const deck = [
    ...Array(5).fill('adopt'), ...Array(5).fill('undoRedo'), ...Array(6).fill('undo'), ...Array(6).fill('redo'), ...Array(9).fill('release'), ...Array(3).fill('releaseKind'),
    ...Array(5).fill('pause'), ...Array(2).fill('elsewhere'), 'loseReceipt', 'cutStream', 'reload', 'resync', 'resync', ...(short ? [...Array(6).fill('outage'), ...Array(3).fill('paint')] : []),
  ];
  let step = '开头';
  try {
    for (let n = 0; n < 30 && problems.length === 0; n += 1) {
      step = n === 0 ? 'adopt' : pick(deck);
      await actions[step]();
    }
    step = '收尾';
    say('全放完、停手');
    read();
    wire.open();
    if (adopting) await adopting.promise;
    await still(page, one);
    const { version } = await page.env.buffer.snapshot(page.id);
    await one.quiet();
    if ((await page.env.buffer.snapshot(page.id)).version !== version) problems.push('催了一下（flush）模块又变了：有攒着没发的');
    const module = await page.docs();
    const mine = one.docs();
    if (!core.canonicalValuesEqual(mine, module)) problems.push(`页面和模块不一样：${JSON.stringify({ mine, module })}`);
    await page.env.buffer.flush(page.id);
    const stored = Object.fromEntries(parseBoardText(await readFile(page.env.file, 'utf8')).documents);
    if (!core.canonicalValuesEqual(stored, mine)) problems.push(`文件和页面不一样：${JSON.stringify({ stored, mine })}`);
    intended('');
  } catch (error) {
    const module = await page.docs().catch(() => null);
    problems.push(`${step}：${error.message}；页面间距 ${module && gapOf(one.docs())}，模块间距 ${module && gapOf(module)}；页面状态 ${JSON.stringify(one.doc.getSnapshot())}`);
  } finally {
    read();
    wire.open();
  }
  return { problems, log, tags: [...new Set(tags)] };
}

export const wireRounds = async (seed, more) => {
  const restore = hurry(3000);
  try {
    return await runRounds(wireRound, seed, more);
  } finally {
    restore();
  }
};

await roundsCli(import.meta.url, wireRound);
