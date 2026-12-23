// 文档采纳占位的随机核对（view-tune-waiting.test.mjs 里跑一组；多跑：node test/support/tune-places.mjs <起始种子> <秒数>）。
// 正文和撤销历史是编辑器自己的（headless-markdown.mjs），采纳走编辑器交给同步核心的那几个接口（holding、step、keep、recheck）；
// 写没写成、改动到没到、越过依据没有，由这里直接拨。几次采纳可以一起挂着。
//
// 对照是和实现无关的模型（places-model.mjs）。每个动作之后核对：正文一字不差，撤销、重做能不能按和模型一样，按钮听说的和
// 实际的一样。
import { textTools } from '../../plugin/view/host/capabilities/text-comments.mjs';
import { changesBetween } from '../../plugin/lib/text/sync.mjs';
import { headlessEditor } from './headless-markdown.mjs';
import { placesModel } from './places-model.mjs';
import { rng, roundsCli, runRounds } from './rounds.mjs';

const WORDS = ['字', '一句中文', '带个表情 🙂', '家人 👨‍👩‍👧', 'plain words', `很长的一行${'，长到手机上要折好几行才放得下'.repeat(12)}`, '   两头有空格   ', '（括号）'];
const PEOPLE = 3;
const OTHERS = 2;
const ADOPTIONS = 5;
const SLOTS = PEOPLE + OTHERS + ADOPTIONS;

export async function round(t, seed) {
  const { random, chance, pick } = rng(seed);
  const [log, problems, tags] = [[], [], new Set()];
  let serial = 0;
  const words = () => `${pick(WORDS)}${(serial += 1)}`;

  /* ---------- 正文 ---------- */
  const kind = pick(['empty', 'newlines', 'filled', 'filled']);
  tags.add({ empty: '从空文件起', newlines: '只有换行的文件', filled: '有字的文件' }[kind]);
  /** 模型里每一行现在是什么。 */
  const values = Array.from({ length: SLOTS }, () => (kind === 'filled' ? words() : ''));
  let now = 0;
  const editor = headlessEditor(kind === 'empty' ? '' : values.join('\n'), { now: () => (now += 1000), tools: textTools, onChange: () => {} });
  const { port } = editor;
  if (kind === 'empty') port.apply([{ from: 0, to: 0, insert: values.join('\n') }], { actor: 'agent' });
  const lines = () => port.text().split('\n');
  /** 把第 `slot` 行换成 `value`，在 `text` 上是哪一处改动。 */
  const change = (text, slot, value) => {
    const all = text.split('\n');
    const from = all.slice(0, slot).reduce((sum, line) => sum + line.length + 1, 0);
    return { from, to: from + all[slot].length, insert: value };
  };
  const replaced = (text, slot, value) => text.split('\n').map((line, at) => (at === slot ? value : line)).join('\n');
  const turns = (slot, from, to) => ({
    back: (text) => (text.split('\n')[slot] === to ? replaced(text, slot, from) : null),
    forth: (text) => (text.split('\n')[slot] === from ? replaced(text, slot, to) : null),
    between: changesBetween,
  });

  /* ---------- 动作 ---------- */
  const model = placesModel(values);
  /** 模型里占的那一个 → { handle（编辑器给的）, there（越过没有） }。 */
  const real = new Map();
  const settle = async () => {
    for (let n = 0; n < 3; n += 1) await new Promise(setImmediate);
  };
  const check = async (what) => {
    await settle();
    const text = values.join('\n');
    if (port.text() !== text) problems.push(`${what}：正文是 ${JSON.stringify(lines())}，应该是 ${JSON.stringify(values)}`);
    const can = model.can();
    const is = editor.steps();
    if (is.undo !== can.undo || is.redo !== can.redo) problems.push(`${what}：能撤销、重做的是 ${JSON.stringify(is)}，应该是 ${JSON.stringify(can)}`);
    const told = editor.told();
    if (told.undo !== is.undo || told.redo !== is.redo) problems.push(`${what}：按钮听说的是 ${JSON.stringify(told)}，实际是 ${JSON.stringify(is)}`);
  };
  const typing = (slot = random(PEOPLE)) => {
    const to = values[slot] !== '' && chance(15) ? '' : words();
    if (values[slot] === to) return;
    log.push(`打字 第 ${slot} 行`);
    const { from, to: end, insert } = change(port.text(), slot, to);
    model.typed(slot, to);
    editor.type(from, end, insert);
  };
  const others = () => {
    const slot = PEOPLE + random(OTHERS);
    log.push(`别人改 第 ${slot} 行`);
    values[slot] = words();
    port.apply([change(port.text(), slot, values[slot])], { actor: 'agent' });
  };
  const undo = () => (editor.undo(), model.undo());
  const redo = () => (editor.redo(), model.redo());
  let adoptions = 0;
  const next = () => {
    if (adoptions >= ADOPTIONS) return null;
    const slot = PEOPLE + OTHERS + adoptions;
    adoptions += 1;
    return { slot, from: values[slot], to: `采纳${adoptions}：${words()}` };
  };
  const keep = (one, top) => {
    const own = { there: one.visible };
    real.set(one, own);
    own.handle = port.keep(() => own.there, top);
  };
  /** 改动到了正文（别人的改动一样套进来）。 */
  const arrive = (one) => port.apply([change(port.text(), one.slot, one.to)], { actor: 'agent' });
  const show = (one = pick(model.pending())) => {
    if (!one) return;
    // 按着时不套别人的字。
    const arrives = !model.holding && !one.seen && chance(70);
    log.push(`第 ${one.slot} 行的改动${arrives ? '到了' : '可能到了'}`);
    if (arrives) arrive(one);
    model.show(one, arrives);
    real.get(one).there = true;
    port.recheck();
  };
  const resolve = (one = pick(model.pending())) => {
    if (!one) return;
    const wrote = one.seen || chance(55);
    // 查清写成了的时候改动一定已经在正文里（面板等到了才放）；按着时套不进来的，先不清。
    if (wrote && !one.seen && model.holding) return;
    log.push(`第 ${one.slot} 行查清：${wrote ? '写成了' : '没写成'}`);
    if (one.owed > 0) tags.add(wrote ? '欠着撤销时写成了' : '欠着撤销时没写成');
    const own = real.get(one);
    if (wrote) {
      if (!one.seen) {
        arrive(one);
        model.show(one, true);
        own.there = true;
        port.recheck();
      }
      model.written(one);
      own.handle.fill(turns(one.slot, one.from, one.to));
    } else {
      model.dropped(one);
      own.handle.drop();
    }
  };
  /** 正文越过了先前当作没写成的那次的依据：最上面再占一步。 */
  const again = () => {
    const step = next();
    if (!step) return;
    log.push(`越过依据，最上面占位 第 ${step.slot} 行`);
    tags.add(model.holding ? '按着时最上面占位' : model.canRedoSteps() ? '有能重做的时占位' : '最上面占位');
    keep(model.again(step), true);
  };
  /** 提交：按着，打几个字、按几下撤销键（不响应），然后回执到了（记下一步）或回答丢了（占位）。 */
  const submit = async () => {
    const step = next();
    if (!step) return;
    const base = port.text();
    log.push(`提交 第 ${step.slot} 行`);
    model.hold();
    port.holding(true);
    let typedMeanwhile = false;
    for (let left = random(3); left > 0; left -= 1) {
      const what = pick(['type', 'type', 'undo', 'redo', 'top', 'resolve']);
      if (what === 'type') (typing(), (typedMeanwhile = true));
      if (what === 'undo') (log.push('按着时撤销'), undo());
      if (what === 'redo') (log.push('按着时重做'), redo());
      if (what === 'top') again();
      if (what === 'resolve') resolve();
      await check(`按着时 ${what}`);
    }
    if (chance(60)) {
      log.push('回答丢了，占在提交开始处');
      tags.add(typedMeanwhile ? '占位下面垫着打的字' : '占位');
      keep(model.lost(step), false);
      port.holding(false);
    } else {
      log.push('回执到了');
      tags.add('平常采纳');
      const written = replaced(base, step.slot, step.to);
      const current = port.text();
      const result = replaced(current, step.slot, step.to);
      port.step(changesBetween(current, result), changesBetween(base, written), result, turns(step.slot, step.from, step.to));
      port.holding(false);
      model.landed(step);
    }
  };

  await check('打开');
  for (let left = 8 + random(30); left > 0 && problems.length === 0; left -= 1) {
    const what = pick(['type', 'type', 'type', 'undo', 'undo', 'undo', 'redo', 'redo', 'others', 'submit', 'submit', 'again', 'show', 'show', 'resolve', 'resolve']);
    if (what === 'type') typing();
    if (what === 'undo') {
      log.push('撤销');
      if (model.waitingOnTop()) tags.add('撤销停在占位上');
      undo();
    }
    if (what === 'redo') {
      log.push('重做');
      if (model.pending().some((one) => one.owed > 0)) tags.add('重做取消等待');
      redo();
    }
    if (what === 'others') others();
    if (what === 'submit') await submit();
    else if (what === 'again') again();
    else if (what === 'show') show();
    else if (what === 'resolve') resolve();
    await check(what);
  }
  // 收尾：都查清，再一路撤到底、重做到底。
  while (model.pending().length > 0 && problems.length === 0) {
    resolve(model.pending()[0]);
    await check('收尾查清');
  }
  for (let n = 0; n < 80 && problems.length === 0 && editor.steps().undo; n += 1) {
    log.push('撤到底');
    undo();
    await check('撤到底');
  }
  for (let n = 0; n < 80 && problems.length === 0 && editor.steps().redo; n += 1) {
    log.push('重做到底');
    redo();
    await check('重做到底');
  }
  return { problems, log, tags };
}

export const rounds = (seed, more) => runRounds(round, seed, more);

await roundsCli(import.meta.url, round);
