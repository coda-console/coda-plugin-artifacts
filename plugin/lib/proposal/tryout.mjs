// 试跑一块面板里和文件格式无关、不碰文件和终端的部分：试哪些取值、预设写得对不对、毛病怎么归并。
// 命令行那一层在 ../try-cli.mjs；各格式自己的检查在各技能的 scripts/try-proposal.mjs。
import { coerceInputs, defaultInputs } from './schema.mjs';

export const MAX_COMBINATIONS = 400; // 组合超过这么多就抽着试

export const json = (value) => JSON.stringify(value);
export const brief = (value) => {
  const text = value === undefined ? '（无）' : json(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};
// 一组取值改出来的样子：比有没有效果看它，交回来却什么都没变的不算。
/** 一份东西里哪几项不一样：[[项, 前, 后]]，对象一层层往里比，别的当一个整体。 */
export function fields(before, after, prefix = '') {
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].flatMap((key) => {
    const [a, b] = [before?.[key], after?.[key]];
    if (json(a) === json(b)) return [];
    return isObject(a) && isObject(b) ? fields(a, b, `${prefix}${key}.`) : [[`${prefix}${key}`, a, b]];
  });
}
export const effect = (changed) => json([...changed].sort(([a], [b]) => (a < b ? -1 : 1)));

// ---- 试哪些取值 ----

const onStep = (control, value) => Math.min(control.max, Math.max(control.min, Math.round((control.min + Math.round((value - control.min) / control.step) * control.step) * 1e9) / 1e9));

// 一个控件要试的值：档数不多就每一档，多了取两端和三个中间点。
export function valuesOf(control) {
  if (control.kind === 'slider' || control.kind === 'stepper') {
    const steps = Math.round((control.max - control.min) / control.step);
    const list = steps <= 20
      ? Array.from({ length: steps + 1 }, (_, index) => onStep(control, control.min + index * control.step))
      : [0, 0.25, 0.5, 0.75, 1].map((part) => onStep(control, control.min + (control.max - control.min) * part));
    return [...new Set([...list, control.max])];
  }
  if (control.kind === 'pad') return [{ x: 0.5, y: 0.5 }, ...endsOf(control)];
  if (control.kind === 'choice') return control.options.map((option) => option.value);
  if (control.kind === 'toggle') return [false, true];
  if (control.kind === 'color') return control.swatches.map((swatch) => swatch.value);
  if (control.kind === 'seed') return [0, 1, 2, 7].map((more) => control.value + more);
  return [control.value, ...endsOf(control)];
}
// 一个控件能取的每一档；列不全的（文字、两维板、换一版、档数多得过分的）回答 null。说一个控件「不起作用」之前照它试全。
const LISTED = 1000;
export function allValuesOf(control) {
  if (control.kind === 'slider' || control.kind === 'stepper') {
    const steps = Math.floor((control.max - control.min) / control.step + 1e-9);
    if (steps > LISTED) return null;
    return [...new Set([...Array.from({ length: steps + 1 }, (_, index) => onStep(control, control.min + index * control.step)), control.max])];
  }
  return ['choice', 'toggle', 'color'].includes(control.kind) ? valuesOf(control) : null;
}
function endsOf(control) {
  if (control.kind === 'slider' || control.kind === 'stepper') return [control.min, control.max];
  if (control.kind === 'pad') return [0, 1].flatMap((x) => [0, 1].map((y) => ({ x, y })));
  if (control.kind === 'seed') return [control.value, control.value + 1];
  if (control.kind === 'text') return ['', '字'.repeat(control.maxLength)];
  return valuesOf(control);
}

const product = (lists) => lists.reduce((sets, { id, values }) => sets.flatMap((set) => values.map((value) => ({ ...set, [id]: value }))), [{}]);
const size = (lists) => lists.reduce((total, { values }) => total * values.length, 1);

// 让这个控件起作用：它的 when 指着的控件换成对得上的值（一层层往上）。
export function enable(proposal, control, inputs) {
  if (!control.when) return inputs;
  const { id, is, above } = control.when;
  const target = proposal.controls.find((one) => one.id === id);
  const fits = is ? is.includes(inputs[id]) : inputs[id] > above;
  return enable(proposal, target, fits ? inputs : { ...inputs, [id]: is ? is[0] : target.max });
}

/** `values(control)`：单独动和组合时试哪些值（默认按种类取几个，格式可以换成自己的）。 */
export function inputSets(proposal, values = valuesOf) {
  const ends = (control) => (values === valuesOf ? endsOf(control) : values(control));
  const defaults = defaultInputs(proposal);
  const sets = [];
  const seen = new Set();
  const add = (inputs) => {
    const whole = coerceInputs(proposal, inputs);
    const key = json(whole);
    if (!seen.has(key)) {
      seen.add(key);
      sets.push(whole);
    }
  };
  add(defaults);
  for (const control of proposal.controls) for (const value of values(control)) add(enable(proposal, control, { ...defaults, [control.id]: value }));
  for (const preset of proposal.presets) add(preset.inputs);
  // 挑一个的和连续的两两配：每种排法下把滑块走一遍。
  const picks = proposal.controls.filter((control) => control.kind === 'choice' || control.kind === 'toggle');
  for (const pick of picks) {
    for (const control of proposal.controls.filter((one) => one.kind === 'slider' || one.kind === 'stepper' || one.kind === 'pad')) {
      for (const choice of values(pick)) for (const value of values(control)) add({ ...enable(proposal, control, defaults), [pick.id]: choice, [control.id]: value });
    }
  }
  // 靠着另一个滑块的，两个配着走一遍。
  for (const control of proposal.controls.filter((one) => one.when?.above !== undefined)) {
    const target = proposal.controls.find((one) => one.id === control.when.id);
    for (const first of values(target)) for (const value of values(control)) add({ ...enable(proposal, control, defaults), [target.id]: first, [control.id]: value });
  }
  let lists = proposal.controls.map((control) => ({ id: control.id, values: values(control) }));
  if (size(lists) > MAX_COMBINATIONS) lists = proposal.controls.map((control) => ({ id: control.id, values: ends(control) }));
  let skipped = 0;
  const total = size(lists);
  if (total <= MAX_COMBINATIONS) product(lists).forEach(add);
  else {
    // 太多：按固定的间隔抽，连同全取头、全取尾。
    const nth = (index) => Object.fromEntries(lists.reduceRight(([rest, entries], { id, values }) => [Math.floor(rest / values.length), [...entries, [id, values[rest % values.length]]]], [index, []])[1]);
    for (let at = 0; at < MAX_COMBINATIONS; at += 1) add(nth(Math.floor((at * total) / MAX_COMBINATIONS)));
    add(nth(total - 1));
    skipped = total - MAX_COMBINATIONS;
  }
  return { sets, skipped };
}

// 预设里写了、但会被悄悄收掉或丢掉的取值。
export function presetProblems(proposal, raw) {
  const found = [];
  for (const preset of Array.isArray(raw) ? raw : []) {
    const given = preset?.inputs ?? {};
    const used = coerceInputs(proposal, given);
    for (const [key, value] of Object.entries(given)) {
      if (!(key in used)) found.push(`预设「${preset.label}」：没有叫 ${key} 的控件`);
      else if (!same(used[key], value)) found.push(`预设「${preset.label}」：${key} 的 ${brief(value)} 不在能取的范围里（会收成 ${brief(used[key])}）`);
    }
  }
  return found;
}
export const same = (a, b) => (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null ? json(Object.entries(a).sort()) === json(Object.entries(b).sort()) : a === b);

// ---- 缺 when ----

/**
 * 只动 control 没有效果时，找出让它起作用的那个控件，回答能抄的 when；找不出回答 null。
 * gates 是自己单独动就有效果的控件，所以给出来的 when 不会绕成圈。`effectOf(取值)` 回答这组取值改出来的样子；
 * `values(控件)` 同 inputSets；过了 deadline（performance.now() 的毫秒）就不找了。
 */
export async function whenFor(proposal, control, { gates, effectOf, deadline, values = valuesOf }) {
  const defaults = defaultInputs(proposal);
  for (const gate of gates) {
    if (gate === control || !['slider', 'stepper', 'choice', 'toggle'].includes(gate.kind)) continue;
    const alive = [];
    const dead = [];
    for (const value of new Set([gate.value, ...values(gate)])) {
      const seen = new Set();
      for (const own of values(control)) {
        if (performance.now() > deadline) return null;
        seen.add(await effectOf(coerceInputs(proposal, enable(proposal, gate, { ...defaults, [gate.id]: value, [control.id]: own }))));
      }
      (seen.size > 1 ? alive : dead).push(value);
    }
    if (alive.length === 0 || dead.length === 0) continue;
    if (gate.kind === 'choice' || gate.kind === 'toggle') return `{ "id": ${json(gate.id)}, "is": [${alive.map(json).join(', ')}] }`;
    const above = Math.max(...dead);
    if (alive.every((value) => value > above)) return `{ "id": ${json(gate.id)}, "above": ${above} }`;
  }
  return null;
}

// 同一个毛病在很多组取值下出现时并成一条：最严重的程度、几组、举一组例子。
export function gather(found, key, by, inputs) {
  const entry = found.get(key) ?? { count: 0, by: 0, inputs };
  entry.count += 1;
  if (by > entry.by) Object.assign(entry, { by, inputs });
  found.set(key, entry);
}
