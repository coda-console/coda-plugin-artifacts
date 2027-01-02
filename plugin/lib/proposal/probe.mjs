// 换着试：把一个控件换成别的取值各算一遍，看结果变不变、哪几处跟着变（docs/runtime.md 第 4.1、4.5 节）。
// 「哪个控件管着哪几处」只在这里算一份，四处共用，不认识任何一种格式：
// - 拨过几个控件时只让跟着它们变的生效（reaching，交给 reach.mjs 归）；
// - 停在一项的名字上，描它管着哪几样（governs）；
// - 面板上「这会儿不起作用，被「紧凑」挡着」（overruled）；
// - 交面板前查两个控件抢同一处（contested，试跑脚本用）。
// `ask(取值, 选项)` 由调用的给：回答这组取值的结果（改动：路径 → 写后的文档），算过的记着，算不出来就抛。
import { comparedPlaces } from './places.mjs';
import { defaultInputs, isEnabled, otherValues } from './schema.mjs';
import { allValuesOf, enable, valuesOf } from './tryout.mjs';
import { equal } from './values.mjs';

/** 让给更新的一次、面板关了、时间到了：整轮不算数，往外抛。别的算不出来只是这一档不能取。 */
const givenUp = ({ code } = {}) => code === 'superseded' || code === 'closed';

/** `control` 换成 `values` 里的每一个各算一遍：{ value, result }，那一档算不出来的是 { value, failed: true }。 */
async function* swings(ask, inputs, control, values) {
  for (const value of values) {
    let result;
    try {
      result = await ask({ ...inputs, [control]: value }, { quiet: true });
    } catch (error) {
      if (givenUp(error)) throw error;
      yield { value, failed: true };
      continue;
    }
    yield { value, result };
  }
}

const without = (values, ...gone) => values.filter((value) => !gone.some((one) => equal(one, value)));
const controlOf = (proposal, id) => proposal.controls.find((one) => one.id === id);

/**
 * 拨过的 `moved` 各定了哪几处，要的几份试算：`still` 全放回原处算的（本来就都在原处是 null），`by` [[控件编号, [只换它一个算的]]]，
 * `probes` 是它们合起来，`untold`：有一档算不出来，说不准还有没有别的归它们。
 * `still` 算不出来就抛（不带 quiet）：说不出拨动做了什么，宁可没有效果。
 */
export async function reaching(proposal, { moved, inputs, rest }, ask) {
  const put = { ...inputs, ...Object.fromEntries(moved.map((id) => [id, rest[id]])) };
  const still = equal(put, inputs) ? null : await ask(put, { quiet: false });
  const by = [];
  let untold = false;
  for (const id of moved) {
    const own = [];
    const values = otherValues(proposal, id, inputs, rest).filter((value) => !equal({ ...inputs, [id]: value }, put));
    for await (const { result, failed } of swings(ask, inputs, id, values)) {
      if (failed) untold = true;
      else own.push(result);
    }
    by.push([id, own]);
  }
  return { still, by, untold, probes: [...(still ? [still] : []), ...by.flatMap(([, own]) => own)] };
}

/** 要试的次序：先是离得最远的那一两个（多半一下就看得出来），再是别的每一档（档数多的取几个点）。 */
function around(proposal, id, inputs, rest) {
  const first = otherValues(proposal, id, inputs, rest);
  return [...first, ...without(valuesOf(controlOf(proposal, id)), inputs[id], ...first)];
}

/**
 * 控件 `id` 换成别的取值时，和现在不一样的那几份结果；一份也没有就是这会儿怎么拨都不变。
 * 挑一个的、开关每一档都给（各档动的常不是同一处），别的一样的往下找、找到不一样的那一头就够。
 */
export async function governs(proposal, id, { inputs, rest }, ask) {
  const here = await ask(inputs, { quiet: true });
  const { kind } = controlOf(proposal, id);
  const near = otherValues(proposal, id, inputs, rest);
  const found = [];
  let tried = 0;
  for await (const { result, failed } of swings(ask, inputs, id, around(proposal, id, inputs, rest))) {
    tried += 1;
    if (!failed && !equal(result, here)) found.push(result);
    if (found.length > 0 && tried >= near.length && kind !== 'choice' && kind !== 'color') break;
  }
  return found;
}

/**
 * 换成别的取值，结果变不变：true 有一档不一样（找到就够）；false 每一档都试过、都一样；
 * null 说不准（列不全，或有一档算不出来）。
 */
async function works(proposal, id, inputs, rest, ask) {
  const here = await ask(inputs, { quiet: true });
  const quick = around(proposal, id, inputs, rest);
  const all = allValuesOf(controlOf(proposal, id));
  let unsure = !all;
  for (const values of [quick, without(all ?? [], inputs[id], ...quick)]) {
    for await (const { result, failed } of swings(ask, inputs, id, values)) {
      if (failed) unsure = true;
      else if (!equal(result, here)) return true;
    }
  }
  return unsure ? null : false;
}

/**
 * 拨离原处的控件里，这会儿不起作用的（别的不动、只换它一个，结果都不变），各被谁挡着：把那一个放回原处它就又起作用。
 * 查到的只有这一件，可能是它盖掉了同一处，也可能是它让这一个写不出来，面板的话不说是哪种。
 * 回答 { 控件编号: 挡着它的控件编号 或 null（找不出） }。只拨了一个的、被 when 关着的不看。
 */
export async function overruled(proposal, { inputs, rest }, ask) {
  const moved = proposal.controls.map(({ id }) => id).filter((id) => !equal(inputs[id], rest[id]));
  const found = {};
  if (moved.length < 2) return found;
  for (const id of moved) {
    if (!isEnabled(proposal, id, inputs) || (await works(proposal, id, inputs, rest, ask)) !== false) continue;
    found[id] = null;
    for (const other of moved) {
      if (other === id) continue;
      const back = { ...inputs, [other]: rest[other] };
      if (!isEnabled(proposal, id, back)) continue;
      let again;
      try {
        again = await works(proposal, id, back, rest, ask);
      } catch (error) {
        if (givenUp(error)) throw error;
        continue; // 放回这一个就算不出来：说不准
      }
      if (again !== true) continue;
      found[id] = other;
      break;
    }
  }
  return found;
}

/* -------------------------------------------------------------------------- */
/* 交面板前：两个控件抢同一处                                                     */
/* -------------------------------------------------------------------------- */

const picks = ({ kind }) => kind === 'choice' || kind === 'toggle' || kind === 'color';
const GRID = 5; // 两两配着试时一个控件最多取这么多点

/** 一个控件试的几档：挑一个的全试，档数多的匀着取几个，两头都在。 */
function spread(control, values) {
  const all = values(control);
  if (picks(control) || all.length <= GRID) return all;
  return Array.from({ length: GRID }, (_, n) => all[Math.round((n * (all.length - 1)) / (GRID - 1))]);
}

/**
 * 两个控件各自都动得了同一处，一起拨时其中一个怎么拨那一处都不变：回答 [{ loser, winner, value（winner 拨到这一档时）, places }]。
 * 两个都起作用的（间距乘上整体缩放）不算；winner 把那样东西、那几句整个拿走的不算；那一档下 loser 被 when 关着的不算；
 * 那一档两个都写的几处里，多半还是两个都起作用的不算：摆成拱形时打头的那一张挪不动，不是谁压着谁。
 * 挑一个的有一档压住就算；连续的要拨离现在以后处处都压住才算：缩放拨到 0 时谁都不起作用，那不是抢。
 * `docs`：改之前的文档；`ask` 的结果是对它的改动；`units`、`items`：文字里怎么算一处、一份文档切成哪几项（见 reach.mjs 的 asSeen）；`expired()` 真了就停，`left` 是没查完的几对。
 * `values` 只用来粗看；说「怎么拨都动不了」之前 loser 的每一档都试（allValuesOf）。试不全、有算不出来的不进 `found`，在 `unsure` 里。
 */
export async function contested(proposal, { docs, units, items, values = valuesOf, ask, expired = () => false }) {
  const defaults = defaultInputs(proposal);
  const found = [];
  const unsure = [];
  let left = 0;
  const sweep = async (id, base, list) => {
    const got = [];
    for await (const one of swings(ask, base, id, list)) if (!one.failed) got.push(one);
    return got;
  };
  /** 单独拨它各是什么样；`base`：让它起作用的那一组。 */
  const alone = [];
  for (const control of proposal.controls) {
    if (expired()) break;
    const base = enable(proposal, control, defaults);
    alone.push({ control, base, swept: await sweep(control.id, base, [...without(spread(control, values), base[control.id]), base[control.id]]) });
  }
  const alike = (a, b) => a.gone === b.gone && equal(a.value, b.value);
  const differs = (list) => list.some((one) => !alike(one, list[0]));
  /** 一处文字：`list` 改到的几截，在 `one` 里整截都删掉了。 */
  const cutAway = (list, { cuts }) => cuts !== undefined && list.every(({ spans = [] }) => spans.every(([from, to]) => cuts.some((cut) => cut[0] <= from && to <= cut[1])));
  for (const { control: loser, base: apart, swept: own } of alone) {
    for (const { control: winner, swept: theirs } of alone) {
      if (loser === winner || own.length === 0 || theirs.length === 0) continue;
      if (expired()) {
        left += 1;
        continue;
      }
      const shared = (extra) => comparedPlaces(docs, [...own, ...theirs, ...extra].map(({ result }) => result), { units, items })
        .map(({ keys, was, values: all }) => ({ keys, was, own: all.slice(0, own.length), theirs: all.slice(own.length, own.length + theirs.length), both: all.slice(own.length + theirs.length) }))
        .filter((place) => differs(place.own) && differs(place.theirs));
      if (shared([]).length === 0) continue;
      const base = enable(proposal, winner, apart);
      const pressed = []; // [拨到哪一档, 压住的几处]
      const maybe = []; // 同样，可是 loser 没试全
      let free = 0; // 拨离了现在、loser 照样起作用的档数
      for (const value of without(spread(winner, values), base[winner.id])) {
        const at = { ...base, [winner.id]: value };
        if (!isEnabled(proposal, loser.id, at)) continue;
        const now = theirs.findIndex((one) => equal(one.value, value));
        const still = (got) => {
          const written = now < 0 ? [] : shared(got).filter((place) => got.length > 1 && !alike(place.theirs[now], place.theirs.at(-1)) && !place.both[0].gone && !cutAway(place.own, place.both[0]));
          const dead = written.filter(({ both }) => !differs(both));
          return dead.length * 2 >= written.length ? dead : [];
        };
        let places = still(await sweep(loser.id, at, spread(loser, values)));
        // 只取了几个点的，每一档都试过才算数。
        let whole = true;
        if (places.length > 0) {
          const all = allValuesOf(loser);
          const got = [];
          for (const one of all ?? []) {
            if (expired()) break;
            got.push(...(await sweep(loser.id, at, [one])));
          }
          whole = all !== null && got.length === all.length;
          // 到点打断、只拿到一个结果的比不出「变不变」：粗看那一遍说的留着。
          if (whole || got.length > 1) places = still(got);
        }
        if (places.length > 0) (whole ? pressed : maybe).push([value, places.map(({ keys, was }) => ({ keys, was }))]);
        else free += 1;
        if (pressed.length > 0 && picks(winner)) break;
        if (free > 0 && !picks(winner)) break;
      }
      if (!picks(winner) && free > 0) continue;
      // 连续的要处处压住才算：有一档没试全就还说不准。
      const sure = pressed.length > 0 && (picks(winner) || maybe.length === 0);
      const [first] = sure ? pressed : maybe;
      if (first) (sure ? found : unsure).push({ loser, winner, value: first[0], places: first[1] });
    }
  }
  return { found, unsure, left };
}
