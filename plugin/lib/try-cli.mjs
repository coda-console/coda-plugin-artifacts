// 试跑脚本的命令行一层，两种格式共用：读方案和文件、按取值组合调 Worker、归并毛病、打印、给退出码。
// 各技能的 scripts/try-proposal.mjs 只给一个 `format`，写自己的检查：
//   fileHint            用法里第二个参数叫什么
//   kit、spawn           Worker 里的现成算法和起 Worker 的方法
//   open(文件内容)        → opened（自定，至少能交给下面几个）；文件不是文字的给 openPath(路径)，自己读，可以是异步的
//   artifact(opened)     → 装进 Worker 的快照
//   attempt(runner, opened, inputs) → { errors: [] , changed: Map, count, ms, … }；算不出来时只要 errors
//   defaultChanged(opened, tried)   → 默认取值就有改动时的那一条
//   values?({ proposal, runner, opened })  → (控件) => 要试的值
//   collector(opened)    → { add(tried, inputs), early?(where), todo(where), notes(where), show(tried) }
//                          early 是排在「时间到了」「缺 when」这些提示前面的那几条
//   panel                { room, wide }：手机上一屏能放的面板高和面板里一行的宽，估放不放得下用
//   after?({ proposal, opened, inputs, single, values }) → { todo?, notes? }（默认取值算得出来之后另做的检查）
//   units?               文字里怎么算一处（proposal/reach.mjs 的 asSeen），不给就按行
//   items?               一份文档切成哪几项（同上，{ itemsOf, putItem }），不给就不切
//   unit                 「单独动某控件改了几什么」的单位
//   switches?            本格式另认的开关（如 ['--full']），只和 --inputs 一起用；交给 collector.show 的第三个参数
import { readFile } from 'node:fs/promises';
import { readProposalFiles } from './proposal/file.mjs';
import { tooTall } from './proposal/panel-height.mjs';
import { createRunner } from './proposal/sandbox.mjs';
import { contested } from './proposal/probe.mjs';
import { LIMITS, checkProposal, coerceInputs, defaultInputs, isEnabled } from './proposal/schema.mjs';
import { allValuesOf, brief, effect, enable, gather, inputSets, json, presetProblems, same, valuesOf, whenFor } from './proposal/tryout.mjs';

const TIME_BUDGET_MS = 8000;
const WHEN_BUDGET_MS = 2000; // 找 when 要补算几组，过了就只提一句
const SWAY_BUDGET_MS = 3000; // 说一个控件没有效果之前把它每一档都试一遍
const CONTEST_BUDGET_MS = 3000; // 查两个控件抢不抢同一处，两两都要换着试
const CONTESTS = 6; // 最多报这么多对

/** 改到的一处叫什么：对象说元素和字段，文字引那一段。 */
function placeName({ keys, was }) {
  const [path, ...inner] = keys;
  if (typeof was === 'string' && path === 'text/body') return `「${was.trim().replace(/\s+/g, ' ').slice(0, 40)}」`;
  return ' ' + [path.replace('elements/', ''), ...(inner.length > 0 ? [inner.join('.')] : [])].join(' 的 ');
}
/** 两个控件抢同一处的，写成要改的几条。 */
function contestWords(found) {
  const said = found.slice(0, CONTESTS).map(({ loser, winner, value, places }) =>
    `「${loser.label}」（${loser.id}）和「${winner.label}」（${winner.id}）抢同一处：「${winner.label}」是 ${brief(value)} 时怎么拨「${loser.label}」都动不了${placeName(places[0])}${places.length > 1 ? ` 等 ${places.length} 处` : ''}，听「${winner.label}」的`);
  if (found.length > CONTESTS) said.push(`同类的还有 ${found.length - CONTESTS} 对`);
  if (said.length > 0) said.push('抢同一处的这样改，照先后挑头一个说得通的：一个管整体、一个管细处的，管整体的写成预设（点一下把细处拨过去）；一个只在另一个取某些值时有用的，给它写 when；本来是一件事的，合成一个控件');
  return said;
}

/**
 * 挑出来试的那些取值下都没动过东西的控件，到底动不动得了：它的每一档（allValuesOf）在 `bases` 每一组上试一遍，`bases` 头一个是只动它的那一组。
 * 'alone' 只动它就动得了；'elsewhere' 只动它不行、别的控件换了才行；'dead' 每一档都试过、都一样；
 * 'unsure' 说不准（列不全，或有一档算不出来）；'late' 到点了没试完（`expired` 每试一档之前问一次）。
 */
export async function swayOf(proposal, control, { bases, attemptOf, expired }) {
  const all = allValuesOf(control);
  if (!all) return 'unsure';
  let unsure = false;
  for (const [index, base] of bases.entries()) {
    const here = await attemptOf(base);
    if (here.errors.length > 0) {
      unsure = true;
      continue;
    }
    for (const value of all) {
      if (expired()) return 'late';
      const tried = await attemptOf({ ...base, [control.id]: value });
      if (tried.errors.length > 0) unsure = true;
      else if (effect(tried.changed) !== effect(here.changed)) return index === 0 ? 'alone' : unsure ? 'unsure' : 'elsewhere';
    }
  }
  return unsure ? 'unsure' : 'dead';
}

export async function tryProposal(args, format) {
  const extra = (format.switches ?? []).map((name) => ` [${name}]`).join('');
  const USAGE = `用法：node try-proposal.mjs <方案.json> <${format.fileHint}> [--compute <函数.js>] [--start <函数.js>] [--inputs '<JSON>']${extra}`;
  const stop = (message) => {
    console.error(message);
    process.exit(1);
  };
  const option = (name) => {
    const at = args.indexOf(name);
    if (at < 0) return undefined;
    const [, value] = args.splice(at, 2);
    if (value === undefined) stop(`${name} 后面要跟一个值\n${USAGE}`);
    return value;
  };
  const inputsText = option('--inputs');
  const computeFile = option('--compute');
  const startFile = option('--start');
  const switches = {};
  for (const name of format.switches ?? []) {
    const at = args.indexOf(name);
    if (at < 0) continue;
    args.splice(at, 1);
    if (inputsText === undefined) stop(`${name} 要和 --inputs 一起给\n${USAGE}`);
    switches[name.slice(2)] = true;
  }
  let given;
  if (inputsText !== undefined) {
    try {
      given = JSON.parse(inputsText);
    } catch (error) {
      stop(`--inputs 不是合法的 JSON：${error.message}`);
    }
  }
  if (args.length !== 2 || args.some((one) => one.startsWith('--'))) stop(USAGE);

  let proposal;
  let opened;
  let rawPresets;
  try {
    // 和 propose 读那两份文件是同一个读法。
    const input = await readProposalFiles({ proposal: args[0], compute: computeFile, start: startFile }, (path) => readFile(path), { proposal: '方案 JSON', compute: '--compute', start: '--start' });
    rawPresets = input.presets;
    proposal = checkProposal(input);
    opened = format.openPath ? await format.openPath(args[1]) : format.open(await readFile(args[1], 'utf8'));
  } catch (error) {
    stop(`出错：${error.message}`);
  }

  console.log(`方案核对通过：「${proposal.title}」`);
  for (const control of proposal.controls) console.log(`  ${control.id}（${control.kind}，${control.label}）现在：${json(control.value)}`);
  const single = given !== undefined;
  if (single) {
    const used = coerceInputs(proposal, given);
    for (const [key, value] of Object.entries(given)) {
      if (!(key in used)) console.log(`注意：没有叫 ${key} 的控件，这个取值丢掉了`);
      else if (!same(used[key], value)) console.log(`注意：${key} 的取值 ${json(value)} 收成了 ${json(used[key])}`);
    }
  }

  const collector = format.collector(opened);
  const runner = createRunner({ spawn: format.spawn, kit: format.kit });
  runner.load({ proposal, artifact: format.artifact(opened) });
  const todo = presetProblems(proposal, rawPresets);
  const tall = tooTall(proposal, format.panel);
  const notes = tall ? [tall] : [];

  try {
    const initial = await format.attempt(runner, opened, defaultInputs(proposal));
    if (initial.errors.length > 0) throw new Error(`默认取值就出错了：${initial.errors.join('；')}`);
    if (proposal.start) {
      // 带 start 的面板打开时控件停在它答的地方，value 只是它答不上来时的底。
      const measured = await runner.measure();
      if (!measured.ok) todo.push(`start 出错：${measured.message}（出错时各控件照 value，量不出现状）`);
      else {
        console.log(`start 照现在的内容答：${json(measured.values)}`);
        const silent = proposal.controls.filter((control) => !(control.id in measured.values)).map((control) => control.id);
        if (silent.length > 0) notes.push(`start 没有答 ${silent.join('、')}（编号、类型或选项对不上的也算没答），照 value`);
        const still = await format.attempt(runner, opened, { ...defaultInputs(proposal), ...measured.values });
        if (still.errors.length > 0) todo.push(`照 start 的取值算出错：${still.errors.join('；')}`);
        else if (still.changed.size > 0) notes.push(`照 start 的取值算，文件还有 ${still.changed.size} 处会变：start 量得和 compute 不是一回事（没拨过的控件不会生效，但拨过以后同一处可能跳一下）`);
      }
    } else if (initial.changed.size === 0) console.log('默认取值下没有任何改动。');
    else todo.push(format.defaultChanged(opened, initial));

    const values = (await format.values?.({ proposal, runner, opened })) ?? valuesOf;
    const { sets, skipped } = single ? { sets: [coerceInputs(proposal, given)], skipped: 0 } : inputSets(proposal, values);
    const started = performance.now();
    const results = [];
    const errors = new Map();
    let slowest = 0;
    for (const inputs of sets) {
      if (performance.now() - started > TIME_BUDGET_MS) break;
      const tried = await format.attempt(runner, opened, inputs);
      results.push({ inputs, tried });
      if (tried.errors.length > 0) {
        gather(errors, tried.errors.join('；'), 1, inputs);
        continue;
      }
      slowest = Math.max(slowest, tried.ms);
      collector.add(tried, inputs);
    }

    if (slowest > LIMITS.smoothMs) notes.push(`最慢的一次算了 ${slowest.toFixed(0)} 毫秒，超过 ${LIMITS.smoothMs} 毫秒人拖着就不跟手。机器忙时也会这样，再跑一遍看看；还是慢就少算一点，能先做的挪到函数外面`);
    const where = ({ count, inputs }) => `${single ? '' : `${count} 组取值下，如 `}${json(inputs)}`;
    notes.push(...(collector.early?.(where) ?? []));
    for (const [message, entry] of errors) todo.push(`算出错：${message}（${where(entry)}）`);
    todo.push(...collector.todo(where));

    if (single) {
      const [{ inputs, tried }] = results;
      if (tried.errors.length === 0) collector.show(tried, inputs, switches);
    } else {
      const left = sets.length - results.length;
      console.log(`试了 ${results.length} 组取值（默认、各控件两端和中间、控件组合、预设），用时 ${((performance.now() - started) / 1000).toFixed(1)} 秒，最慢的一次计算 ${slowest.toFixed(0)} 毫秒。`);
      if (left > 0) notes.push(`时间到了，还有 ${left} 组没试`);
      if (skipped > 0) notes.push(`组合太多，跳过了 ${skipped} 种（两两组合和单独的两端都试了）`);
      // 每个控件单独动：改了多少。全程没有任何效果的要指出来。
      const defaults = defaultInputs(proposal);
      const idle = []; // 只动它没效果的
      const gates = []; // 只动它就有效果的
      const known = new Map(results.map(({ inputs, tried }) => [json(inputs), tried]));
      const attemptOf = async (inputs) => {
        const whole = coerceInputs(proposal, inputs);
        const tried = known.get(json(whole)) ?? (await format.attempt(runner, opened, whole));
        known.set(json(whole), tried);
        return tried;
      };
      let swayEnd; // 头一次要试时才开始算
      const expired = () => performance.now() > (swayEnd ??= performance.now() + SWAY_BUDGET_MS);
      for (const control of proposal.controls) {
        const alone = values(control).flatMap((value) => {
          const key = json(coerceInputs(proposal, enable(proposal, control, { ...defaults, [control.id]: value })));
          const found = results.find((one) => json(one.inputs) === key);
          return found && found.tried.errors.length === 0 ? [{ value, effect: effect(found.tried.changed), count: found.tried.count }] : [];
        });
        const groups = new Map();
        for (const { inputs, tried } of results) {
          if (tried.errors.length > 0) continue;
          const { [control.id]: _value, ...others } = inputs;
          const group = groups.get(json(others)) ?? new Set();
          groups.set(json(others), group.add(effect(tried.changed)));
        }
        if (alone.length === 0) continue;
        // 挑一个的每一项都列，别的列头、中、尾。
        const picked = ['choice', 'toggle', 'color'].includes(control.kind) ? alone.keys() : new Set([0, alone.length >> 1, alone.length - 1]);
        const shown = [...picked].map((index) => `${brief(alone[index].value)} 改 ${alone[index].count} ${format.unit}`);
        console.log(`  单独动「${control.label}」：${shown.join('，')}`);
        if ([...groups.values()].every((group) => group.size === 1)) {
          // 挑的那几个点都没动过东西，还不能说它没有效果：每一档都试过才说。
          const bases = [enable(proposal, control, defaults), ...results.filter(({ tried }) => tried.errors.length === 0).map(({ inputs }) => ({ ...inputs, [control.id]: defaults[control.id] }))];
          const distinct = [...new Map(bases.filter((base) => isEnabled(proposal, control.id, base)).map((base) => [json(coerceInputs(proposal, base)), base])).values()];
          const sway = await swayOf(proposal, control, { bases: distinct, attemptOf, expired });
          if (sway === 'dead') todo.push(`控件「${control.label}」（${control.id}）怎么调都没有效果`);
          else if (sway === 'elsewhere') idle.push(control);
          else if (sway === 'late') notes.push(`「${control.label}」（${control.id}）看着没有效果，时间到了没试全`);
        } else if (new Set(alone.map((one) => one.effect)).size === 1) idle.push(control);
        else gates.push(control);
      }
      const effectOf = async (inputs) => {
        const tried = await attemptOf(inputs);
        return tried.errors.length > 0 ? tried.errors.join('；') : effect(tried.changed);
      };
      const deadline = performance.now() + WHEN_BUDGET_MS;
      for (const control of idle) {
        const when = control.when ? null : await whenFor(proposal, control, { gates, effectOf, deadline, values });
        const gate = when && proposal.controls.find((one) => one.id === JSON.parse(when).id);
        if (when) notes.push(`只动「${control.label}」没有效果，要「${gate.label}」先动过：给它写上 "when": ${when}，界面会置灰`);
        else notes.push(`只动「${control.label}」没有效果，要别的控件先动过（${control.when ? '它的 when 没说全' : '给它写上 when，界面会置灰'}）`);
      }
      const until = performance.now() + CONTEST_BUDGET_MS;
      const ask = async (inputs) => {
        const tried = await attemptOf(inputs);
        if (tried.errors.length > 0) throw new Error(tried.errors.join('；'));
        return Object.fromEntries(tried.changed);
      };
      const fights = await contested(proposal, { docs: format.artifact(opened).docs, units: format.units, items: format.items, values, ask, expired: () => performance.now() > until });
      todo.push(...contestWords(fights.found));
      for (const { loser, winner } of fights.unsure.slice(0, CONTESTS)) notes.push(`「${loser.label}」（${loser.id}）和「${winner.label}」（${winner.id}）看着像抢同一处，没试全`);
      if (fights.left > 0) notes.push(`时间到了，还有 ${fights.left} 对控件没查抢不抢同一处`);
    }
    const more = await format.after?.({ proposal, opened, inputs: results.map((one) => one.inputs), single, values });
    todo.push(...(more?.todo ?? []));
    notes.push(...(more?.notes ?? []), ...collector.notes(where));
  } catch (error) {
    console.error(`出错：${error.message}`);
    process.exitCode = 1;
  } finally {
    runner.close();
  }

  for (const note of notes) console.log(`注意：${note}`);
  if (todo.length > 0) {
    console.log(`要改的地方（${todo.length}）：`);
    for (const one of todo) console.log(`- ${one}`);
    process.exitCode = 1;
  } else if (!process.exitCode) console.log('没发现要改的地方。');
}
