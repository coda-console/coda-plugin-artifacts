// 采纳、撤销、重做、别处改动，同时页面和模块之间的请求、回执、事件流任意扣住、晚放、丢回执、断流（support/wire-gate.mjs）。
// adopt-rounds.mjs 每做完一步都等页面和模块一样了才做下一步，走不到「上一步还在路上就做下一步」的那些先后；这里只在最后等。
// 核对两样：
// 1. 全放完、停手以后，页面和模块里的文档一样，写回的文件也一样；
// 2. 撤销、重做时手上没有还没做完的采纳的话，四张卡片的间距就是按撤销栈算出来的那一个（两边一起错在这里露出来）。
// 多跑：node test/support/adopt-wire-rounds.mjs <起始种子> <秒数> [等待缩短几倍]
import { readFile } from 'node:fs/promises';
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
const gapOf = (docs) => docs['elements/c2'].x - docs['elements/c1'].x - docs['elements/c1'].w;

export async function wireRound(t, seed) {
  const { random, chance, pick } = rng(seed);
  const page = await adoptPage(t, { compute: COMPUTE, elements });
  let one = await page.open();
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  wire.start();

  const log = [];
  const tags = [];
  const problems = [];
  // 按撤销栈算出来的：stack[cursor] 是现在该有的间距倍数。
  let stack = [1];
  let cursor = 0;
  let exact = true; // 还能按撤销栈核对
  let adopting = null;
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
  const say = (words) => log.push(`${words}　扣着 [${wire.waiting().join(', ')}]`);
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
      if (!one.history().canUndo) return;
      say('撤销');
      one.undo();
      if (!adopting && cursor > 0) cursor -= 1;
    },
    async redo() {
      if (adopting) exact = false;
      if (!one.history().canRedo) return;
      say('重做');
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
    async pause() {
      const ms = pick([1, 20, 45, 80, 200]);
      say(`停 ${ms}`);
      await flush(ms);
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
      wire.cut();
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
      await one.quiet();
      one = await page.open();
      wire.start();
      stack = [stack[cursor]];
      cursor = 0;
    },
  };
  const deck = [
    ...Array(5).fill('adopt'), ...Array(5).fill('undoRedo'), ...Array(6).fill('undo'), ...Array(6).fill('redo'), ...Array(9).fill('release'), ...Array(3).fill('releaseKind'),
    ...Array(5).fill('pause'), ...Array(2).fill('elsewhere'), 'loseReceipt', 'cutStream', 'reload',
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
    await sleep(50);
    await one.quiet();
    const module = await page.docs();
    const mine = one.docs();
    if (!core.canonicalValuesEqual(mine, module)) problems.push(`页面和模块不一样：${JSON.stringify({ mine, module })}`);
    await page.env.buffer.flush(page.id);
    const disk = JSON.parse(await readFile(page.env.file, 'utf8'));
    for (const element of disk.elements ?? []) {
      const held = mine[`elements/${element.id}`];
      if (!held || held.x !== element.x) problems.push(`文件和页面不一样：${element.id} 文件 ${element.x}，页面 ${held?.x}`);
    }
    if (exact) {
      tags.push('按撤销栈核对过');
      if (gapOf(mine) !== BASE * stack[cursor]) problems.push(`间距应为 ${BASE * stack[cursor]}（撤销栈 ${JSON.stringify(stack)} 第 ${cursor} 个），页面 ${gapOf(mine)}，模块 ${gapOf(module)}`);
    }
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
