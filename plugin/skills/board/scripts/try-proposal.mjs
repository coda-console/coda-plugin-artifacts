#!/usr/bin/env node
// 交方案之前先在自己这边跑一遍：node try-proposal.mjs <方案.json> <某.board.json> [--compute <函数.js>] [--inputs '<JSON>']
// 不带 --inputs：默认取值、各控件单独的两端和中间、控件之间的组合、预设都试一遍，列出要改的地方。
// 带 --inputs：只试这一组，逐字段打印改了什么。
// 有要改的地方退出码非 0。这里没有编辑器量出来的大小，文字元素和便签的高度按字数估算。
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeSpawn } from './node-spawn.mjs';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ checkProposal, coerceInputs, defaultInputs }, { applyWrites }, { createRunner }, { boardFormat }, { normalizedElement }] = await Promise.all(
  ['proposal/schema.mjs', 'proposal/apply.mjs', 'proposal/sandbox.mjs', 'formats/board.mjs', 'formats/board-elements.mjs'].map(load),
);

const MAX_COMBINATIONS = 400; // 组合超过这么多就抽着试
const TIME_BUDGET_MS = 8000;
const WHEN_BUDGET_MS = 2000; // 找 when 要补算几组，过了就只提一句

/** 每种元素能写的字段：别的字段写进文件时被丢掉。测试拿它和格式的规整对过。 */
export const FIELDS = {
  note: ['x', 'y', 'w', 'h', 'color', 'text', 'tilt', 'size', 'ink', 'textAlign', 'author', 'turn', 'locked'],
  shape: ['kind', 'x', 'y', 'w', 'h', 'color', 'text', 'size', 'ink', 'textAlign', 'stroke', 'hollow', 'solid', 'turn', 'locked'],
  container: ['x', 'y', 'w', 'h', 'color', 'text', 'lay', 'locked'],
  text: ['x', 'y', 'text', 'size', 'color', 'wrap', 'textAlign', 'placeholder', 'turn', 'locked'],
  arrow: ['from', 'to', 'fromSide', 'toSide', 'jog', 'bends', 'head', 'heads', 'dash', 'flow', 'color', 'label', 'locked'],
  stroke: ['x', 'y', 'points', 'color', 'width', 'widths', 'turn', 'locked'],
  image: ['x', 'y', 'w', 'h', 'src', 'crop', 'video', 'href', 'style', 'turn', 'locked'],
  sticker: ['x', 'y', 'w', 'h', 'glyph', 'art', 'on', 'turn', 'locked'],
  html: ['x', 'y', 'w', 'h', 'html', 'state', 'locked'],
  timer: ['x', 'y', 'durationMs', 'endsAt', 'remainingMs', 'locked'],
  link: ['x', 'y', 'href', 'title', 'kind', 'turn', 'locked'],
  table: ['x', 'y', 'cols', 'rows', 'fills', 'head', 'color', 'size', 'ink', 'textAlign', 'locked'],
};

const USAGE = "用法：node try-proposal.mjs <方案.json> <某.board.json> [--compute <函数.js>] [--inputs '<JSON>']";
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const json = (value) => JSON.stringify(value);
const brief = (value) => {
  const text = value === undefined ? '（无）' : json(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};
const fields = (before, after) =>
  [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => json(before?.[key]) !== json(after?.[key]))
    .map((key) => `${key}: ${brief(before?.[key])} → ${brief(after?.[key])}`)
    .join('，');
const bare = (path) => path.replace('elements/', '');

// ---- 试哪些取值 ----

const onStep = (control, value) => Math.min(control.max, Math.max(control.min, Math.round((control.min + Math.round((value - control.min) / control.step) * control.step) * 1e9) / 1e9));

// 一个控件要试的值：档数不多就每一档，多了取两端和三个中间点。
function valuesOf(control) {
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
function enable(proposal, control, inputs) {
  if (!control.when) return inputs;
  const { id, is, above } = control.when;
  const target = proposal.controls.find((one) => one.id === id);
  const fits = is ? is.includes(inputs[id]) : inputs[id] > above;
  return enable(proposal, target, fits ? inputs : { ...inputs, [id]: is ? is[0] : target.max });
}

function inputSets(proposal) {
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
  for (const control of proposal.controls) for (const value of valuesOf(control)) add(enable(proposal, control, { ...defaults, [control.id]: value }));
  for (const preset of proposal.presets) add(preset.inputs);
  // 挑一个的和连续的两两配：每种排法下把滑块走一遍。
  const picks = proposal.controls.filter((control) => control.kind === 'choice' || control.kind === 'toggle');
  for (const pick of picks) {
    for (const control of proposal.controls.filter((one) => one.kind === 'slider' || one.kind === 'stepper' || one.kind === 'pad')) {
      for (const choice of valuesOf(pick)) for (const value of valuesOf(control)) add({ ...enable(proposal, control, defaults), [pick.id]: choice, [control.id]: value });
    }
  }
  // 靠着另一个滑块的，两个配着走一遍。
  for (const control of proposal.controls.filter((one) => one.when?.above !== undefined)) {
    const target = proposal.controls.find((one) => one.id === control.when.id);
    for (const first of valuesOf(target)) for (const value of valuesOf(control)) add({ ...enable(proposal, control, defaults), [target.id]: first, [control.id]: value });
  }
  let lists = proposal.controls.map((control) => ({ id: control.id, values: valuesOf(control) }));
  if (size(lists) > MAX_COMBINATIONS) lists = proposal.controls.map((control) => ({ id: control.id, values: endsOf(control) }));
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

// ---- 一组取值查什么 ----

// 画出来占的地方：转过的元素取转过之后的外框。
function extent(kit, id) {
  const box = kit.box(id);
  const element = kit.element(id);
  const radians = (((element.turn ?? 0) + (element.type === 'note' ? (element.tilt ?? 0) : 0)) * Math.PI) / 180;
  const [sin, cos] = [Math.abs(Math.sin(radians)), Math.abs(Math.cos(radians))];
  const w = box.w * cos + box.h * sin;
  const h = box.w * sin + box.h * cos;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
const outside = (frame, one) => Math.max(frame.x - one.x, frame.y - one.y, one.x + one.w - frame.x - frame.w, one.y + one.h - frame.y - frame.h);

// ---- 手机上看得全吗、放得下吗 ----

// 390 宽的手机上，气泡上面能看白板的那一块大约这么大（pt），缩放最小 5%。要缩到 FAR 以下才看得全、又比原来远了一倍，算摊得太开。
const PHONE_VIEW = { w: 358, h: 240 };
const FAR = 0.06;
const fitZoom = ({ w, h }) => Math.min(1, PHONE_VIEW.w / w, PHONE_VIEW.h / h);

/** 整块内容的外框。 */
function frameOf(kit) {
  const all = kit.ids().map((id) => extent(kit, id));
  if (all.length === 0) return { w: 0, h: 0 };
  return {
    w: Math.round(Math.max(...all.map((one) => one.x + one.w)) - Math.min(...all.map((one) => one.x))),
    h: Math.round(Math.max(...all.map((one) => one.y + one.h)) - Math.min(...all.map((one) => one.y))),
  };
}

// 照 TunePanel.tsx 和 comments.css 里手指那一段估面板高（pt），和十二块真面板的截图差不到 10。
const PANEL_WIDE = 326;
const PANEL_ROOM = 336; // 气泡最高约 420，减去助手那一句
// 同 TunePanel.tsx：一个汉字算 1。
const widthOf = (text) => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) < 0x2e80 ? 0.55 : 1), 0);
const linesOf = (text, each, wide) => Math.max(1, Math.ceil((widthOf(text) * each) / wide));

function choiceHeight({ options, look }) {
  if (look !== 'cards') return 64 + 16 * (Math.max(...options.map((one) => linesOf(one.label, 12, PANEL_WIDE / options.length - 12))) - 1);
  // 卡片：都没有说明、名字又短就两个一排。
  if (options.every((one) => !one.note && widthOf(one.label) <= 9)) return 16 + 48 * Math.ceil(options.length / 2);
  return options.reduce((sum, one) => sum + 48 + 16 * (linesOf(one.label, 12, 310) - 1) + 14 * (linesOf(one.note ?? '', 11, 310) - 1), 16);
}
function controlHeight(control) {
  if (control.kind === 'choice') return choiceHeight(control);
  if (control.kind === 'color') return 20 + 46 * Math.ceil(control.swatches.length / 7);
  return { slider: 45, pad: 156, text: 64 }[control.kind] ?? 44;
}
function panelHeight({ title, controls, presets = [] }) {
  const row = presets.reduce((sum, one) => sum + Math.max(44, widthOf(one.label) * 12 + 18) + 8, 0);
  // 标题和预设放得下就在一行，放不下预设另起。
  const top = widthOf(title) * 12 + row <= PANEL_WIDE ? 32 : 20 + 38 * Math.max(1, Math.ceil((row - 8) / PANEL_WIDE));
  return 72 + top + controls.reduce((sum, control) => sum + 10 + controlHeight(control), 0);
}

/** 手机上放不下时说一句省哪里；放得下回答 null。 */
function tooTall(proposal) {
  const now = panelHeight(proposal);
  if (now <= PANEL_ROOM) return null;
  const unnoted = { ...proposal, controls: proposal.controls.map((control) => (control.kind === 'choice' ? { ...control, options: control.options.map(({ note: _note, ...option }) => option) } : control)) };
  const cuts = [['选项说明', now - panelHeight(unnoted)], ['预设', now - panelHeight({ ...proposal, presets: [] })]]
    .filter(([, by]) => by > 0)
    .map(([what, by]) => `${what}（省约 ${by}）`);
  if (panelHeight({ ...unnoted, presets: [] }) > PANEL_ROOM) cuts.push(cuts.length > 0 ? '还不够就少一个控件' : '少一个控件');
  return `手机上面板约高 ${now}pt，超过一屏能放的 ${PANEL_ROOM}，要滚。能省的：${cuts.join('、')}`;
}

/** 现在的白板上本来就有的重叠和分区里本来装着的元素：只报新出现的。 */
function baseline(documents) {
  const kit = boardFormat.kit({ docs: Object.fromEntries(documents) });
  const sections = kit.ids('container').map((id) => ({ id, inner: kit.members(id).filter((one) => outside(kit.box(id), extent(kit, one)) <= 0.5) }));
  return {
    kit,
    frame: frameOf(kit),
    boxes: Object.fromEntries(kit.ids().map((id) => [id, kit.box(id)])),
    overlaps: new Set(kit.overlaps().map(({ a, b }) => json([a, b].sort()))),
    sections,
  };
}

// 只换了写法、意思没变的（大写的颜色和首尾空格、像素写的字号、超出一圈的角度）不算写丢。after 是存下来的样子。
function respelled(id, key, written, after) {
  if (typeof written === 'string') return after[key] === written.toLowerCase() || after[key] === written.trim();
  if (typeof written !== 'number') return false;
  // 字号在 OA 认的范围里：拿便签问，超范围的规整完就没有 size。
  if (key === 'size') return after.size !== undefined && normalizedElement(id, { type: 'note', x: 0, y: 0, size: written }).size !== undefined;
  return key === 'turn' && normalizedElement(id, { ...after, turn: 90 }).turn === 90; // 这种元素能转
}

// 写进去之后和交回来的不一样的地方：丢掉的字段、被改掉的值。
function lossesOf(next, changed, writes) {
  const stored = boardFormat.normalize(next, [...changed.keys()]);
  const written = new Map();
  for (const write of writes) {
    if (write.op === 'delete') written.delete(write.path);
    else written.set(write.path, new Set([...(write.op === 'set' ? [] : (written.get(write.path) ?? [])), ...Object.keys(write.op === 'set' ? write.data : write.patch)]));
  }
  const losses = [];
  const connected = [];
  for (const [path, after] of stored) {
    if (path === 'board/meta') continue;
    const data = next.get(path);
    if (after === null) {
      connected.push(path);
      continue;
    }
    if (!changed.has(path)) continue;
    const editable = (FIELDS[after.type] ?? []).join(' ');
    for (const key of written.get(path) ?? []) {
      // 写的本来就是缺省值（turn 0、false、空串）时丢掉不算。
      if (data?.[key] === undefined || [0, false, ''].includes(data[key]) && after[key] === undefined) continue;
      if (respelled(bare(path), key, data[key], after)) continue;
      if (after[key] === undefined) losses.push(`${bare(path)}（${after.type}）：字段 ${key} 会被丢掉。${after.type} 能写的字段：${editable}`);
      else if (json(after[key]) !== json(data[key])) losses.push(`${bare(path)}（${after.type}）：${key} 写的是 ${brief(data[key])}，存下来是 ${brief(after[key])}`);
    }
  }
  return { losses, connected };
}

// 套上一次计算的结果，回答套完的文档和发现的毛病。
async function attempt(runner, documents, base, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const { changed, skippedLocked, problems } = applyWrites(documents, result.writes, { isPath: boardFormat.isPath, isLocked: boardFormat.isLocked, settled: boardFormat.settled });
  const next = new Map(documents);
  for (const [path, data] of changed) data === null ? next.delete(path) : next.set(path, data);
  const errors = problems.map((problem) => problem.message);
  for (const [path, data] of changed) {
    const reason = (data === null ? undefined : boardFormat.validate(path, data)) ?? boardFormat.refusesProposal(path, documents.get(path) ?? null, data);
    if (reason !== undefined) errors.push(reason);
  }
  if (errors.length > 0) return { errors };
  const { losses, connected } = lossesOf(next, changed, result.writes);
  // 写了又会被规整删掉的是连不上盒子的箭头：采纳时模块整批不收（删掉一端、连带走的那些不在 changed 里写着内容）。
  const dangling = connected.filter((path) => changed.get(path));
  if (dangling.length > 0) return { errors: dangling.map((path) => `${bare(path)}：箭头两端要连着白板上的盒子，采纳时整批不收`) };
  const kit = boardFormat.kit({ docs: Object.fromEntries(next) });
  const out = [];
  for (const { id, inner } of base.sections) {
    if (!kit.element(id)) continue;
    for (const one of inner) {
      if (!kit.element(one)) continue;
      const by = outside(kit.box(id), extent(kit, one));
      if (by > 0.5) out.push({ key: `${bare(one)} 跑出了分区 ${id}`, by, pair: json([id, one].sort()) });
    }
  }
  const gone = new Set(out.map((one) => one.pair));
  // 在改动前的 kit 上查改动后的样子：分区长大把外面的东西吞进去，也要报。
  const after = [...changed].map(([path, data]) => (data === null ? { op: 'delete', path } : { op: 'set', path, data }));
  const overlaps = base.kit.overlaps(undefined, after)
    .map(({ a, b, depth }) => ({ key: `${a} × ${b} 压住了`, by: depth, pair: json([a, b].sort()) }))
    .filter((one) => !base.overlaps.has(one.pair) && !gone.has(one.pair));
  return { writes: result.writes, changed, skippedLocked, connected, losses, overlaps, out, frame: frameOf(kit), ms: result.ms, errors };
}

// 一组取值改出来的样子：比有没有效果看它，交回来却什么都没变的不算。
const effect = (changed) => json([...changed].sort(([a], [b]) => (a < b ? -1 : 1)));

// 只动 control 没有效果时，找出让它起作用的那个控件，回答能抄的 when；找不出回答 null。
// gates 是自己单独动就有效果的控件，所以给出来的 when 不会绕成圈。过了 deadline 就不找了。
async function whenFor(proposal, control, gates, effectOf, deadline) {
  const defaults = defaultInputs(proposal);
  for (const gate of gates) {
    if (gate === control || !['slider', 'stepper', 'choice', 'toggle'].includes(gate.kind)) continue;
    const alive = [];
    const dead = [];
    for (const value of new Set([gate.value, ...valuesOf(gate)])) {
      const seen = new Set();
      for (const own of valuesOf(control)) {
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

// 人后来自己改过的字，不该被没动过的控件写回旧的：把板上的字都改一处，再跑默认取值和各控件单独动的几组。
// 默认取值下写回旧字就算；别的几组只算「打开时就是这段字的 text 控件，没动它也写了」（换语气之类本来就是要写字）。
async function rewritten(proposal, documents) {
  const edited = new Map(documents);
  const originals = []; // [路径, 字段, 原来的字]
  for (const [path, data] of documents) {
    if (!path.startsWith('elements/') || boardFormat.isLocked(path, data)) continue;
    const keys = ['text', 'label'].filter((key) => typeof data[key] === 'string' && data[key] !== '');
    if (keys.length === 0) continue;
    edited.set(path, { ...data, ...Object.fromEntries(keys.map((key) => [key, `${data[key]}·改过`])) });
    for (const key of keys) originals.push([path, key, data[key]]);
  }
  const found = new Map(); // 元素和字段 → 第一组写回它的取值
  const errors = [];
  if (originals.length === 0) return { found, errors };
  const kit = boardFormat.kit({ docs: Object.fromEntries(edited) });
  const runner = createRunner({ spawn: nodeSpawn, kit: boardFormat.kit });
  runner.load({ proposal, artifact: { docs: edited, boxes: Object.fromEntries(kit.ids().map((id) => [id, kit.box(id)])) } });
  const defaults = defaultInputs(proposal);
  const sets = [defaults, ...proposal.controls.flatMap((control) => valuesOf(control).map((value) => coerceInputs(proposal, enable(proposal, control, { ...defaults, [control.id]: value }))))];
  try {
    for (const inputs of new Map(sets.map((one) => [json(one), one])).values()) {
      const result = await runner.run(inputs);
      if (!result.ok) {
        errors.push({ message: result.message, inputs });
        break;
      }
      const { changed } = applyWrites(edited, result.writes, { isPath: boardFormat.isPath, isLocked: boardFormat.isLocked, settled: boardFormat.settled });
      for (const [path, key, old] of originals) {
        const name = `${bare(path)} 的 ${key}`;
        if (found.has(name) || changed.get(path)?.[key] !== old) continue;
        const untouched = proposal.controls.some((one) => one.kind === 'text' && one.value === old && inputs[one.id] === old);
        if (same(inputs, defaults) || untouched) found.set(name, { old, inputs });
      }
    }
  } finally {
    runner.close();
  }
  return { found, errors };
}

// 预设里写了、但会被悄悄收掉或丢掉的取值。
function presetProblems(proposal, raw) {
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
const same = (a, b) => (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null ? json(Object.entries(a).sort()) === json(Object.entries(b).sort()) : a === b);

// 同一个毛病在很多组取值下出现时并成一条：最严重的程度、几组、举一组例子。
function gather(found, key, by, inputs) {
  const entry = found.get(key) ?? { count: 0, by: 0, inputs };
  entry.count += 1;
  if (by > entry.by) Object.assign(entry, { by, inputs });
  found.set(key, entry);
}

async function main(args) {
  const option = (name) => {
    const at = args.indexOf(name);
    if (at < 0) return undefined;
    const [, value] = args.splice(at, 2);
    if (value === undefined) stop(`${name} 后面要跟一个值\n${USAGE}`);
    return value;
  };
  const inputsText = option('--inputs');
  const computeFile = option('--compute');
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
  let documents;
  let rawPresets;
  try {
    // 交方案时一起给的 file、thread、at、say 不属于方案本身。
    const { file: _file, thread: _thread, at: _at, say: _say, ...input } = JSON.parse(await readFile(args[0], 'utf8'));
    if (computeFile !== undefined) {
      if (input.compute !== undefined) throw new Error('方案里已经有 compute，--compute 就不要再给了');
      input.compute = (await readFile(computeFile, 'utf8')).replace(/^﻿/, '').replace(/^[ \t]*export[ \t]+default[ \t]+/m, '');
    }
    rawPresets = input.presets;
    proposal = checkProposal(input);
    ({ documents } = boardFormat.parse(await readFile(args[1], 'utf8')));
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

  const base = baseline(documents);
  const runner = createRunner({ spawn: nodeSpawn, kit: boardFormat.kit });
  runner.load({ proposal, artifact: { docs: documents, boxes: base.boxes } });
  const todo = presetProblems(proposal, rawPresets);
  const tall = tooTall(proposal);
  const notes = tall ? [tall] : [];

  try {
    const initial = await attempt(runner, documents, base, defaultInputs(proposal));
    if (initial.errors.length > 0) throw new Error(`默认取值就出错了：${initial.errors.join('；')}`);
    if (initial.changed.size === 0) console.log('默认取值下没有任何改动。');
    else {
      const what = [...initial.changed].slice(0, 6).map(([path, data]) => `${bare(path)} ${data === null ? '删除' : fields(documents.get(path), data)}`);
      todo.push(`默认取值下就改了 ${initial.changed.size} 个元素，默认值应当是现在的样子：${what.join('；')}${initial.changed.size > 6 ? ' 等' : ''}`);
    }

    const { sets, skipped } = single ? { sets: [coerceInputs(proposal, given)], skipped: 0 } : inputSets(proposal);
    const started = performance.now();
    const results = [];
    const errors = new Map();
    const losses = new Map();
    const overlaps = new Map();
    const out = new Map();
    let slowest = 0;
    let spread = null; // 摊得最开的那一组
    let locked = new Set();
    let connected = new Set();
    for (const inputs of sets) {
      if (performance.now() - started > TIME_BUDGET_MS) break;
      const tried = await attempt(runner, documents, base, inputs);
      results.push({ inputs, tried });
      if (tried.errors.length > 0) {
        gather(errors, tried.errors.join('；'), 1, inputs);
        continue;
      }
      slowest = Math.max(slowest, tried.ms);
      const zoom = fitZoom(tried.frame);
      if (zoom < FAR && zoom < fitZoom(base.frame) / 2) {
        spread ??= { count: 0, zoom: Infinity };
        spread.count += 1;
        if (zoom < spread.zoom) Object.assign(spread, { zoom, frame: tried.frame, inputs });
      }
      locked = new Set([...locked, ...tried.skippedLocked]);
      connected = new Set([...connected, ...tried.connected]);
      for (const loss of new Set(tried.losses)) gather(losses, loss, 1, inputs);
      for (const one of tried.overlaps) gather(overlaps, one.key, one.by, inputs);
      for (const one of tried.out) gather(out, one.key, one.by, inputs);
    }

    const where = ({ count, inputs }) => `${single ? '' : `${count} 组取值下，如 `}${json(inputs)}`;
    if (spread) {
      const size = ({ w, h }) => `${w}×${h}`;
      notes.push(`效果摊得太开：${where(spread)}，外框从 ${size(base.frame)} 变成 ${size(spread.frame)}，手机上要缩到约 ${Math.max(1, Math.round(spread.zoom * 100))}% 才看得全${spread.zoom < 0.05 ? '（最小只能缩到 5%）' : ''}。挨得太近的往下错一行，并限制最大范围`);
    }
    for (const [message, entry] of errors) todo.push(`算出错：${message}（${where(entry)}）`);
    for (const [message, entry] of losses) todo.push(`${message}（${where(entry)}）`);
    for (const [found, name] of [[out, '最多出去'], [overlaps, '最深']]) {
      const sorted = [...found].sort(([, a], [, b]) => b.by - a.by);
      for (const [key, entry] of sorted.slice(0, 12)) todo.push(`${key}：${name} ${Math.ceil(entry.by)}px（${where(entry)}）`);
      if (sorted.length > 12) todo.push(`同类的还有 ${sorted.length - 12} 处`);
    }

    if (single) {
      const [{ inputs, tried }] = results;
      if (tried.errors.length === 0) {
        console.log(`取值 ${json(inputs)}：改了 ${tried.changed.size} 个元素，用时 ${tried.ms.toFixed(1)} 毫秒`);
        for (const [path, data] of tried.changed) {
          const before = documents.get(path);
          const what = data === null ? '删除' : before === undefined ? `新增 ${brief(data)}` : fields(before, data);
          console.log(`  ${bare(path)}${data?.type ? `（${data.type}）` : ''}  ${what}`);
        }
      }
    } else {
      const left = sets.length - results.length;
      console.log(`试了 ${results.length} 组取值（默认、各控件两端和中间、控件组合、预设），用时 ${((performance.now() - started) / 1000).toFixed(1)} 秒，最慢的一次计算 ${slowest.toFixed(0)} 毫秒。`);
      if (left > 0) notes.push(`时间到了，还有 ${left} 组没试`);
      if (skipped > 0) notes.push(`组合太多，跳过了 ${skipped} 种（两两组合和单独的两端都试了）`);
      // 每个控件单独动：改了几个元素。全程没有任何效果的要指出来。
      const defaults = defaultInputs(proposal);
      const idle = []; // 只动它没效果、又没写 when 的
      const gates = []; // 只动它就有效果的
      for (const control of proposal.controls) {
        const alone = valuesOf(control).flatMap((value) => {
          const key = json(coerceInputs(proposal, enable(proposal, control, { ...defaults, [control.id]: value })));
          const found = results.find((one) => json(one.inputs) === key);
          return found && found.tried.errors.length === 0 ? [{ value, effect: effect(found.tried.changed), count: found.tried.changed.size }] : [];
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
        const shown = [...picked].map((index) => `${brief(alone[index].value)} 改 ${alone[index].count} 个`);
        console.log(`  单独动「${control.label}」：${shown.join('，')}`);
        if ([...groups.values()].every((group) => group.size === 1)) todo.push(`控件「${control.label}」（${control.id}）怎么调都没有效果`);
        else if (new Set(alone.map((one) => one.effect)).size === 1) idle.push(control);
        else gates.push(control);
      }
      const known = new Map(results.map(({ inputs, tried }) => [json(inputs), tried]));
      const effectOf = async (inputs) => {
        const tried = known.get(json(inputs)) ?? (await attempt(runner, documents, base, inputs));
        known.set(json(inputs), tried);
        return tried.errors.length > 0 ? tried.errors.join('；') : effect(tried.changed);
      };
      const deadline = performance.now() + WHEN_BUDGET_MS;
      for (const control of idle) {
        const when = control.when ? null : await whenFor(proposal, control, gates, effectOf, deadline);
        const gate = when && proposal.controls.find((one) => one.id === JSON.parse(when).id);
        if (when) notes.push(`只动「${control.label}」没有效果，要「${gate.label}」先动过：给它写上 "when": ${when}，界面会置灰`);
        else notes.push(`只动「${control.label}」没有效果，要别的控件先动过（${control.when ? '它的 when 没说全' : '给它写上 when，界面会置灰'}）`);
      }
      const back = await rewritten(proposal, documents);
      for (const [name, { old, inputs }] of [...back.found].slice(0, 6)) todo.push(`人改过的字会被盖回去：把 ${name} 改过之后，取值 ${json(inputs)} 又写回了旧的 ${brief(old)}。没动过的控件别写东西`);
      if (back.found.size > 6) todo.push(`同类的还有 ${back.found.size - 6} 处`);
      for (const { message, inputs } of back.errors) todo.push(`把板上的字改过之后算出错：${message}（取值 ${json(inputs)}）`);
    }
    if (locked.size > 0) notes.push(`锁着没动：${[...locked].join('、')}`);
    if (connected.size > 0) notes.push(`写进文件时还会连带删掉两端不在了的箭头：${[...connected].map(bare).join('、')}`);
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

// 直接运行时才跑（测试只取 FIELDS）。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
