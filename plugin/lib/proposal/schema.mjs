// 方案的核对和补全（docs/runtime.md 第 4.1、4.2 节）：模块收下助手的方案时、视图装入时、技能里的脚本试跑时用同一份。
// compute 是别人写的代码：这里只核对大小和语法，任何时候都不执行它。
import { BufferError } from '../errors.mjs';
import { oneLine } from '../text.mjs';
import { sourceProblem } from './source.mjs';
import { entriesOf, equal, isPlainObject, utf8Bytes } from './values.mjs';

export const LIMITS = Object.freeze({
  computeBytes: 48 * 1024, // compute 的大小：文字面板里大半是预先写好的话
  proposalBytes: 64 * 1024, // 整个方案的大小
  writes: 200, // 一次交出的改动条数
  controls: 8,
  presets: 4,
  options: 8, // choice 的选项
  swatches: 12, // color 的颜色
  textLength: 2000, // text 控件的 maxLength 上限
  smoothMs: 250, // 一次算在这以内，人拖着才跟手。只拿来提醒（try-cli.mjs），不拿它停
  stopMs: 5000, // 到这还没算完当它跑飞了，停掉。按真的时间掐：机器忙时起 Worker、轮到它算都慢许多倍，掐紧了好好的面板也会被说成坏的
});

/** 面板算不出来时，报错原文最多留这么多字。 */
export const MAX_TROUBLE_MESSAGE = 500;
/** 报错原文记下来的样子：折成一行、截短。模块记、视图认「是不是列表上那个问题」都用它。 */
export const troubleWords = (message) => oneLine(message, MAX_TROUBLE_MESSAGE);

const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const MAX_SEED = 1_000_000_000;
const MAX_DEPTH = 32;

const fail = (where, message) => {
  throw new BufferError('invalid', `${where}：${message}`);
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function object(value, where) {
  if (!isPlainObject(value)) fail(where, '应为对象');
  return value;
}

function onlyKeys(value, keys, where) {
  const unknown = Object.keys(value).filter((key) => value[key] !== undefined && !keys.includes(key));
  if (unknown.length > 0) fail(where, `不认识的字段 ${unknown.join('、')}（可用：${keys.join('、')}）`);
}

function words(value, where, max, { empty = false } = {}) {
  if (typeof value !== 'string' || (!empty && value.trim() === '')) fail(where, empty ? '应为字符串' : '应为非空字符串');
  if (value.length > max) fail(where, `最长 ${max} 个字符`);
  return value;
}

function list(value, where, min, max) {
  if (!Array.isArray(value)) fail(where, '应为数组');
  if (value.length < min || value.length > max) fail(where, `应有 ${min} 到 ${max} 项，现在是 ${value.length} 项`);
  return value;
}

function number(value, where) {
  if (!isNumber(value)) fail(where, '应为有限的数');
  return value;
}

function integer(value, where) {
  if (!Number.isSafeInteger(value)) fail(where, '应为整数');
  return value;
}

/** 复制一个 JSON 值：undefined 的键丢掉；别的 JSON 里没有的东西（NaN、函数、Map……）报错。 */
function jsonValue(value, where, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return number(value, where);
  if (depth > MAX_DEPTH) fail(where, '嵌套太深');
  if (Array.isArray(value)) return Array.from(value, (one, index) => jsonValue(one, `${where}[${index}]`, depth + 1));
  if (!isPlainObject(value)) fail(where, '不是能写进文件的值');
  return Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined).map(([key, one]) => [key, jsonValue(one, `${where}.${key}`, depth + 1)]));
}

/**
 * 一组改动：和 write 工具的 writes 一样，不带 ifMatch。只看写法，路径对不对由格式决定（apply.mjs 的 isPath）。
 * 回答复制出来的一份；不对抛 BufferError('invalid')。
 */
export function checkWrites(writes, where = 'writes') {
  if (!Array.isArray(writes)) fail(where, '应为数组');
  if (writes.length > LIMITS.writes) fail(where, `最多 ${LIMITS.writes} 条改动，现在是 ${writes.length} 条`);
  return Array.from(writes, (write, index) => {
    const at = `${where}[${index}]`;
    object(write, at);
    if (!['set', 'update', 'delete'].includes(write.op)) fail(at, `op 应为 set、update 或 delete，现在是 ${JSON.stringify(write.op)}`);
    const field = write.op === 'set' ? 'data' : write.op === 'update' ? 'patch' : null;
    onlyKeys(write, field ? ['op', 'path', field] : ['op', 'path'], at);
    if (typeof write.path !== 'string' || write.path === '') fail(at, 'path 应为非空字符串');
    if (!field) return { op: write.op, path: write.path };
    if (!isPlainObject(write[field])) fail(at, `${write.op} 要带对象 ${field}`);
    return { op: write.op, path: write.path, [field]: jsonValue(write[field], `${at}.${field}`) };
  });
}

function ends(value, where) {
  if (!Array.isArray(value) || value.length !== 2) fail(where, '应为 [左, 右] 两个词');
  return value.map((one, index) => words(one, `${where}[${index}]`, 20));
}

function range(control, where, check) {
  const min = check(control.min, `${where}.min`);
  const max = check(control.max, `${where}.max`);
  if (!(min < max)) fail(where, 'min 要小于 max');
  const value = check(control.value, `${where}.value`);
  if (value < min || value > max) fail(where, `value ${value} 要在 min ${min} 和 max ${max} 之间`);
  return { min, max, value };
}

const optionValue = (value) => (typeof value === 'string' && value !== '') || typeof value === 'boolean' || isNumber(value);

// 每种控件：除 id、kind、label 外认的字段，和补全出来的样子。
const CONTROLS = {
  slider: {
    keys: ['min', 'max', 'step', 'unit', 'ends', 'value'],
    check(control, where) {
      const { min, max, value } = range(control, where, number);
      const step = control.step === undefined ? (max - min) / 100 : number(control.step, `${where}.step`);
      if (!(step > 0 && step <= max - min)) fail(`${where}.step`, '要大于 0、不超过 max - min');
      return {
        min,
        max,
        step,
        ...(control.unit === undefined ? {} : { unit: words(control.unit, `${where}.unit`, 12, { empty: true }) }),
        ...(control.ends === undefined ? {} : { ends: ends(control.ends, `${where}.ends`) }),
        value,
      };
    },
    coerce: (control, input) => (isNumber(input) ? clamp(input, control.min, control.max) : control.value),
    reads: (control, input) => isNumber(input),
    others: (control, value) => [value - control.min > control.max - value ? control.min : control.max],
  },
  pad: {
    keys: ['x', 'y', 'value'],
    check(control, where) {
      const axis = (name) => {
        const one = object(control[name], `${where}.${name}`);
        onlyKeys(one, ['ends'], `${where}.${name}`);
        return { ends: ends(one.ends, `${where}.${name}.ends`) };
      };
      const value = object(control.value, `${where}.value`);
      onlyKeys(value, ['x', 'y'], `${where}.value`);
      for (const name of ['x', 'y']) {
        const one = number(value[name], `${where}.value.${name}`);
        if (one < 0 || one > 1) fail(`${where}.value.${name}`, '要在 0 到 1 之间');
      }
      return { x: axis('x'), y: axis('y'), value: { x: value.x, y: value.y } };
    },
    coerce(control, input) {
      const part = (name) => (isPlainObject(input) && isNumber(input[name]) ? clamp(input[name], 0, 1) : control.value[name]);
      return { x: part('x'), y: part('y') };
    },
    reads: (control, input) => isPlainObject(input) && isNumber(input.x) && isNumber(input.y),
    others: (control, value) => [{ x: value.x > 0.5 ? 0 : 1, y: value.y > 0.5 ? 0 : 1 }],
  },
  choice: {
    keys: ['options', 'look', 'value'],
    check(control, where) {
      if (control.look !== undefined && control.look !== 'cards') fail(`${where}.look`, '只认 "cards"（不要卡片就不写）');
      const options = list(control.options, `${where}.options`, 2, LIMITS.options).map((option, index) => {
        const at = `${where}.options[${index}]`;
        object(option, at);
        onlyKeys(option, ['value', 'label', 'note', 'writes'], at);
        if (!optionValue(option.value)) fail(`${at}.value`, '应为非空字符串、数或真假');
        return {
          value: option.value,
          label: words(option.label, `${at}.label`, 40),
          ...(option.note === undefined ? {} : { note: words(option.note, `${at}.note`, 200, { empty: true }) }),
          ...(option.writes === undefined ? {} : { writes: checkWrites(option.writes, `${at}.writes`) }),
        };
      });
      if (new Set(options.map((option) => option.value)).size !== options.length) fail(`${where}.options`, 'value 重复了');
      if (!options.some((option) => option.value === control.value)) fail(`${where}.value`, '要是某个选项的 value（现在的样子是哪一项）');
      return { options, ...(control.look === undefined ? {} : { look: control.look }), value: control.value };
    },
    coerce: (control, input) => (control.options.some((option) => option.value === input) ? input : control.value),
    reads: (control, input) => control.options.some((option) => option.value === input),
    others: (control, value) => [control.options.find((option) => option.value !== value)?.value],
  },
  toggle: {
    keys: ['value'],
    check(control, where) {
      if (control.value !== undefined && typeof control.value !== 'boolean') fail(`${where}.value`, '应为 true 或 false');
      return { value: control.value ?? false };
    },
    coerce: (control, input) => (typeof input === 'boolean' ? input : control.value),
    reads: (control, input) => typeof input === 'boolean',
    others: (control, value) => [!value],
  },
  stepper: {
    keys: ['min', 'max', 'step', 'value'],
    check(control, where) {
      const { min, max, value } = range(control, where, integer);
      const step = control.step === undefined ? 1 : integer(control.step, `${where}.step`);
      if (step < 1) fail(`${where}.step`, '应为正整数');
      return { min, max, step, value };
    },
    coerce: (control, input) => (isNumber(input) ? clamp(Math.round(input), control.min, control.max) : control.value),
    reads: (control, input) => isNumber(input),
    others: (control, value) => [value - control.min > control.max - value ? control.min : control.max],
  },
  color: {
    keys: ['swatches', 'value'],
    check(control, where) {
      const swatches = list(control.swatches, `${where}.swatches`, 2, LIMITS.swatches).map((swatch, index) => {
        const at = `${where}.swatches[${index}]`;
        object(swatch, at);
        onlyKeys(swatch, ['value', 'label', 'asIs'], at);
        if (swatch.asIs !== undefined && typeof swatch.asIs !== 'boolean') fail(`${at}.asIs`, '应为 true 或 false');
        return { value: words(swatch.value, `${at}.value`, 40), label: words(swatch.label, `${at}.label`, 40), ...(swatch.asIs ? { asIs: true } : {}) };
      });
      if (swatches.filter((swatch) => swatch.asIs).length > 1) fail(`${where}.swatches`, '「保持现在的颜色」（asIs）只能有一项');
      if (new Set(swatches.map((swatch) => swatch.value)).size !== swatches.length) fail(`${where}.swatches`, 'value 重复了');
      if (!swatches.some((swatch) => swatch.value === control.value)) fail(`${where}.value`, '要是某个颜色的 value（现在是什么颜色）');
      return { swatches, value: control.value };
    },
    coerce: (control, input) => (control.swatches.some((swatch) => swatch.value === input) ? input : control.value),
    reads: (control, input) => control.swatches.some((swatch) => swatch.value === input),
    others: (control, value) => [control.swatches.find((swatch) => swatch.value !== value)?.value],
  },
  text: {
    keys: ['maxLength', 'placeholder', 'value'],
    check(control, where) {
      const maxLength = integer(control.maxLength, `${where}.maxLength`);
      if (maxLength < 1 || maxLength > LIMITS.textLength) fail(`${where}.maxLength`, `应为 1 到 ${LIMITS.textLength}`);
      return {
        maxLength,
        ...(control.placeholder === undefined ? {} : { placeholder: words(control.placeholder, `${where}.placeholder`, 100, { empty: true }) }),
        value: control.value === undefined ? '' : words(control.value, `${where}.value`, maxLength, { empty: true }),
      };
    },
    coerce(control, input) {
      if (typeof input !== 'string') return control.value;
      // 按 UTF-16 长度截（和核对一致），不把一个字符切成两半。
      let cut = '';
      for (const char of input) {
        if (cut.length + char.length > control.maxLength) break;
        cut += char;
      }
      return cut;
    },
    reads: (control, input) => typeof input === 'string',
    others: (control, value) => [value === '' ? 'x' : ''],
  },
  seed: {
    keys: ['value'],
    check(control, where) {
      const value = control.value === undefined ? 0 : integer(control.value, `${where}.value`);
      if (value < 0 || value > MAX_SEED) fail(`${where}.value`, `应为 0 到 ${MAX_SEED}`);
      return { value };
    },
    coerce: (control, input) => (isNumber(input) ? clamp(Math.round(input), 0, MAX_SEED) : control.value),
    reads: (control, input) => isNumber(input),
    others: (control, value) => [value === 0 ? 1 : value - 1],
  },
};

/** 现有的控件种类（两份面板说明书的表要列全，测试拿它核对）。 */
export const CONTROL_KINDS = Object.freeze(Object.keys(CONTROLS));

function checkControl(input, index, ids) {
  const where = `controls[${index}]`;
  object(input, where);
  if (!has(CONTROLS, input.kind)) fail(`${where}.kind`, `应为 ${Object.keys(CONTROLS).join('、')} 之一，现在是 ${JSON.stringify(input.kind)}`);
  const kind = CONTROLS[input.kind];
  onlyKeys(input, ['id', 'kind', 'label', 'when', ...kind.keys], where);
  if (typeof input.id !== 'string' || !ID_PATTERN.test(input.id) || input.id === '__proto__') fail(`${where}.id`, '应为字母开头的字母、数字、下划线，最长 40');
  if (ids.has(input.id)) fail(`${where}.id`, `和前面的控件重复：${input.id}`);
  ids.add(input.id);
  return {
    id: input.id,
    kind: input.kind,
    label: words(input.label, `${where}.label`, 40),
    ...kind.check(input, where),
    ...(input.when === undefined ? {} : { when: checkWhen(input.when, `${where}.when`) }),
  };
}

function checkWhen(input, where) {
  object(input, where);
  onlyKeys(input, ['id', 'is', 'above'], where);
  if (typeof input.id !== 'string') fail(`${where}.id`, '应为另一个控件的 id');
  if ((input.is === undefined) === (input.above === undefined)) fail(where, 'is 和 above 要给一个，也只能给一个');
  if (input.above !== undefined) return { id: input.id, above: number(input.above, `${where}.above`) };
  if (!Array.isArray(input.is) || input.is.length === 0) fail(`${where}.is`, '应为非空数组（那个控件取哪些值时这个才有用）');
  return { id: input.id, is: [...input.is] };
}

// when 指着的控件要在、要是 choice 或 toggle、值要是它取得到的，绕一圈指回自己的不收。全部控件核对完再做：可以指后面的。
function checkConditions(controls) {
  const byId = new Map(controls.map((control) => [control.id, control]));
  controls.forEach((control, index) => {
    if (!control.when) return;
    const where = `controls[${index}].when`;
    const target = byId.get(control.when.id);
    if (!target) fail(`${where}.id`, `没有叫 ${control.when.id} 的控件`);
    if (target === control) fail(`${where}.id`, '不能指自己');
    if (control.when.above === undefined) {
      if (target.kind !== 'choice' && target.kind !== 'toggle') fail(`${where}.id`, `is 只能指 choice 或 toggle，${target.id} 是 ${target.kind}${target.kind === 'slider' || target.kind === 'stepper' ? '（指它用 above）' : ''}`);
      const values = target.kind === 'toggle' ? [false, true] : target.options.map((option) => option.value);
      for (const value of control.when.is) {
        if (!values.includes(value)) fail(`${where}.is`, `${target.id} 取不到 ${JSON.stringify(value)}（可取：${values.map((one) => JSON.stringify(one)).join('、')}）`);
      }
    } else {
      if (target.kind !== 'slider' && target.kind !== 'stepper') fail(`${where}.id`, `above 只能指 slider 或 stepper，${target.id} 是 ${target.kind}`);
      if (control.when.above >= target.max) fail(`${where}.above`, `${target.id} 最大是 ${target.max}，永远大不过 ${control.when.above}`);
    }
    const seen = new Set([control.id]);
    for (let next = target; next?.when; next = byId.get(next.when.id)) {
      if (seen.has(next.id)) fail(where, `和别的控件的 when 绕成了圈（经过 ${next.id}）`);
      seen.add(next.id);
    }
  });
}

// 语法核对：CreateDynamicFunction 只编译不执行，而且函数体单独解析，写不出能在这里跑起来的代码。
// 页面的内容安全策略不让动态编译时（EvalError）跳过：那不是语法错，Worker 里装入时还会报。
function checkSyntax(source, name, example) {
  try {
    new Function(`return (${source}\n)`); // eslint-disable-line no-new-func
  } catch (error) {
    if (error.name === 'SyntaxError') fail(name, `语法错误：${error.message}（应是一个函数表达式，如 "${example}"）`);
    if (error.name !== 'EvalError') throw error;
  }
}

// compute 和 start 是同一套规矩：一段函数的源码。`limit`：这一段还能有多大（两段合着算）。
function checkSource(input, name, example, limit = LIMITS.computeBytes) {
  if (typeof input !== 'string' || input.trim() === '') fail(name, '应为一段函数的源码（字符串）');
  if (utf8Bytes(input) > limit) fail(name, limit === LIMITS.computeBytes ? `最大 ${LIMITS.computeBytes} 字节` : `compute 和 start 一共最大 ${LIMITS.computeBytes} 字节`);
  const source = input.trim().replace(/[\s;]+$/, '');
  if (/^async\b/.test(source)) fail(name, '要直接回答结果，不能是 async 函数');
  if (sourceProblem(source)) fail(name, sourceProblem(source));
  checkSyntax(source, name, example);
  return source;
}

/**
 * 核对并补全一个方案 { title, controls, compute?, start?, presets? }：回答补全后的一份（presets 总是数组，没有 compute、start 时不带那个键）。
 * 不对抛 BufferError('invalid')，写明哪一处。
 */
export function checkProposal(input) {
  object(input, '方案');
  onlyKeys(input, ['title', 'controls', 'compute', 'start', 'presets'], '方案');
  const title = words(input.title, 'title', 100);
  const ids = new Set();
  const controls = list(input.controls, 'controls', 1, LIMITS.controls).map((control, index) => checkControl(control, index, ids));
  checkConditions(controls);
  const compute = input.compute === undefined || input.compute === null ? undefined : checkSource(input.compute, 'compute', 'function (inputs, artifact, kit) { return []; }');
  const start = input.start === undefined || input.start === null ? undefined
    : checkSource(input.start, 'start', 'function (artifact, kit) { return {}; }', LIMITS.computeBytes - (compute === undefined ? 0 : utf8Bytes(compute)));
  if (compute === undefined) {
    if (controls.length !== 1 || controls[0].kind !== 'choice') fail('compute', '没有 compute 时，控件要恰好是一个 choice');
    const bare = controls[0].options.findIndex((option) => option.writes === undefined);
    if (bare >= 0) fail(`controls[0].options[${bare}]`, '没有 compute 时，每个选项都要带 writes（现在的样子那一项写 []）');
  } else {
    controls.forEach((control, index) => {
      if (control.options?.some((option) => option.writes !== undefined)) fail(`controls[${index}].options`, '有 compute 时选项不带 writes，改动由 compute 回答');
    });
  }
  const presets = (input.presets === undefined ? [] : list(input.presets, 'presets', 0, LIMITS.presets)).map((preset, index) => {
    const where = `presets[${index}]`;
    object(preset, where);
    onlyKeys(preset, ['label', 'inputs'], where);
    return { label: words(preset.label, `${where}.label`, 20), inputs: coerceInputs({ controls }, object(preset.inputs, `${where}.inputs`)) };
  });
  const proposal = { title, controls, ...(compute === undefined ? {} : { compute }), ...(start === undefined ? {} : { start }), presets };
  const bytes = utf8Bytes(JSON.stringify(proposal));
  if (bytes > LIMITS.proposalBytes) fail('方案', `一共 ${bytes} 字节，最大 ${LIMITS.proposalBytes}`);
  return proposal;
}

/**
 * 这组取值下 id 这个控件有没有用（没有的界面置灰；取值照留、照样传给 compute）。`proposal` 是核对过的。
 * 指着的控件自己没用时，这个也没用。
 */
export function isEnabled(proposal, id, inputs) {
  const control = proposal.controls.find((one) => one.id === id);
  if (!control?.when) return control !== undefined;
  const { id: other, is, above } = control.when;
  const value = coerceInputs(proposal, inputs)[other];
  return (is ? is.includes(value) : value > above) && isEnabled(proposal, other, inputs);
}

/**
 * 人在预览里拖过之后看到的样子（compute 的 artifact.arranged）：{ before, after }，各是 元素编号 → { x, y, w, h }，拖之前、拖之后画在哪。
 * Map 或普通对象都行。四个数不齐的框丢掉；两边有一边一个框也认不出的，回答 undefined（当没拖过）。
 */
export function checkArranged(value) {
  const boxes = (given) => {
    const kept = entriesOf(given).filter(([, box]) => ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(box?.[key])));
    return kept.length > 0 ? Object.fromEntries(kept.map(([id, { x, y, w, h }]) => [id, { x, y, w, h }])) : null;
  };
  const [before, after] = [boxes(value?.before), boxes(value?.after)];
  return before && after ? { before, after } : undefined;
}

/** 各控件的默认取值（现在的样子）。 */
export function defaultInputs(proposal) {
  return Object.fromEntries(proposal.controls.map((control) => [control.id, control.kind === 'pad' ? { ...control.value } : control.value]));
}

/** 补齐、收拢一组取值：越界收到范围内，类型不对的用默认值，不认识的键丢掉。回答每个控件都有值的一份。 */
export function coerceInputs(proposal, inputs) {
  const given = isPlainObject(inputs) ? inputs : {};
  return Object.fromEntries(proposal.controls.map((control) => [control.id, CONTROLS[control.kind].coerce(control, has(given, control.id) ? given[control.id] : undefined)]));
}

/**
 * `start` 交回的东西收拢成 { 控件编号: 值 }：超范围的夹进来；编号不认识的、类型不对的、选项不存在的不要（那个控件照 `value`，或照采纳过的）。
 * 回答里只有认下的那几个。`given` 不是对象抛 BufferError('invalid')。
 */
export function readInputs(proposal, given) {
  if (!isPlainObject(given)) fail('start', '要回答一个对象 { 控件编号: 值 }');
  return Object.fromEntries(proposal.controls.flatMap((control) => {
    const kind = CONTROLS[control.kind];
    return has(given, control.id) && kind.reads(control, given[control.id]) ? [[control.id, kind.coerce(control, given[control.id])]] : [];
  }));
}

/**
 * 拨过的控件 `id` 换一下试试的取值（最多两个，都和 `inputs` 里的不一样）：`rest` 里停着的那个，和离得最远的那个。
 * 视图拿它看哪几处的结果跟着这个控件变（lib/proposal/reach.mjs）。
 */
export function otherValues(proposal, id, inputs, rest) {
  const control = proposal.controls.find((one) => one.id === id);
  if (!control) return [];
  const value = inputs[id];
  const found = [rest[id], ...CONTROLS[control.kind].others(control, value)].filter((other) => other !== undefined);
  return found.filter((other, index) => !equal(other, value) && found.findIndex((one) => equal(one, other)) === index);
}
