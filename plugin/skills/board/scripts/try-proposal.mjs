#!/usr/bin/env node
// 交方案之前先在自己这边跑一遍：node try-proposal.mjs <方案.json> <某.board.json> [--compute <函数.js>] [--inputs '<JSON>']
// 不带 --inputs：默认取值、各控件单独的两端和中间、控件之间的组合、预设都试一遍，列出要改的地方。
// 带 --inputs：只试这一组，逐字段打印改了什么。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（两种格式共用）；这里只有白板自己的检查。
// 有要改的地方退出码非 0。这里没有编辑器量出来的大小，文字元素和便签的高度按字数估算。
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ coerceInputs, defaultInputs }, { applyWrites }, { createRunner }, { boardFormat }, { normalizedElement }, { brief, enable, gather, json, same, valuesOf }, { tryProposal }, { nodeSpawn }] = await Promise.all(
  ['proposal/schema.mjs', 'proposal/apply.mjs', 'proposal/sandbox.mjs', 'formats/board.mjs', 'formats/board-elements.mjs', 'proposal/tryout.mjs', 'try-cli.mjs', 'node-spawn.mjs'].map(load),
);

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

const fields = (before, after) =>
  [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => json(before?.[key]) !== json(after?.[key]))
    .map((key) => `${key}: ${brief(before?.[key])} → ${brief(after?.[key])}`)
    .join('，');
const bare = (path) => path.replace('elements/', '');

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

// ---- 摊得太开 ----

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
  // 带 start 的面板，没拨过的控件由视图保证不写回去（lib/proposal/reach.mjs）；控件全拨过时不过滤，所以写死的字照报。
  const times = new Map();
  let runs = 0;
  try {
    for (const inputs of new Map(sets.map((one) => [json(one), one])).values()) {
      const result = await runner.run(inputs);
      if (!result.ok) {
        errors.push({ message: result.message, inputs });
        break;
      }
      const { changed } = applyWrites(edited, result.writes, { isPath: boardFormat.isPath, isLocked: boardFormat.isLocked, settled: boardFormat.settled });
      runs += 1;
      for (const [path, key, old] of originals) {
        const name = `${bare(path)} 的 ${key}`;
        if (changed.get(path)?.[key] !== old) continue;
        if (proposal.start) {
          times.set(name, (times.get(name) ?? 0) + 1);
          if (!found.has(name)) found.set(name, { old, inputs });
          continue;
        }
        if (found.has(name)) continue;
        const untouched = proposal.controls.some((one) => one.kind === 'text' && one.value === old && inputs[one.id] === old);
        if (same(inputs, defaults) || untouched) found.set(name, { old, inputs });
      }
    }
  } finally {
    runner.close();
  }
  if (proposal.start) for (const name of [...found.keys()]) if (times.get(name) < runs) found.delete(name);
  return { found, errors };
}

// ---- 接到共用的命令行上 ----

/** 这一组取值下攒下的毛病：丢掉的字段、重叠、出分区、摊得太开、锁着没动的、连带删掉的箭头。 */
function collector(opened) {
  const losses = new Map();
  const overlaps = new Map();
  const out = new Map();
  const locked = new Set();
  const connected = new Set();
  const { base } = opened;
  let spread = null; // 摊得最开的那一组
  return {
    add(tried, inputs) {
      const zoom = fitZoom(tried.frame);
      if (zoom < FAR && zoom < fitZoom(base.frame) / 2) {
        spread ??= { count: 0, zoom: Infinity };
        spread.count += 1;
        if (zoom < spread.zoom) Object.assign(spread, { zoom, frame: tried.frame, inputs });
      }
      for (const one of tried.skippedLocked) locked.add(one);
      for (const one of tried.connected) connected.add(one);
      for (const loss of new Set(tried.losses)) gather(losses, loss, 1, inputs);
      for (const one of tried.overlaps) gather(overlaps, one.key, one.by, inputs);
      for (const one of tried.out) gather(out, one.key, one.by, inputs);
    },
    early(where) {
      if (!spread) return [];
      const size = ({ w, h }) => `${w}×${h}`;
      return [`效果摊得太开：${where(spread)}，外框从 ${size(base.frame)} 变成 ${size(spread.frame)}，手机上要缩到约 ${Math.max(1, Math.round(spread.zoom * 100))}% 才看得全${spread.zoom < 0.05 ? '（最小只能缩到 5%）' : ''}。挨得太近的往下错一行，并限制最大范围`];
    },
    todo(where) {
      const found = [...losses].map(([message, entry]) => `${message}（${where(entry)}）`);
      for (const [map, name] of [[out, '最多出去'], [overlaps, '最深']]) {
        const sorted = [...map].sort(([, a], [, b]) => b.by - a.by);
        for (const [key, entry] of sorted.slice(0, 12)) found.push(`${key}：${name} ${Math.ceil(entry.by)}px（${where(entry)}）`);
        if (sorted.length > 12) found.push(`同类的还有 ${sorted.length - 12} 处`);
      }
      return found;
    },
    notes() {
      const found = [];
      if (locked.size > 0) found.push(`锁着没动：${[...locked].join('、')}`);
      if (connected.size > 0) found.push(`写进文件时还会连带删掉两端不在了的箭头：${[...connected].map(bare).join('、')}`);
      return found;
    },
    show(tried, inputs) {
      console.log(`取值 ${json(inputs)}：改了 ${tried.changed.size} 个元素，用时 ${tried.ms.toFixed(1)} 毫秒`);
      for (const [path, data] of tried.changed) {
        const before = opened.documents.get(path);
        const what = data === null ? '删除' : before === undefined ? `新增 ${brief(data)}` : fields(before, data);
        console.log(`  ${bare(path)}${data?.type ? `（${data.type}）` : ''}  ${what}`);
      }
    },
  };
}

const format = {
  fileHint: '某.board.json',
  spawn: nodeSpawn,
  kit: boardFormat.kit,
  unit: '个',
  panel: { room: 336, wide: 326 }, // 气泡最高约 420，减去助手那一句
  open(text) {
    const { documents } = boardFormat.parse(text);
    return { documents, base: baseline(documents) };
  },
  artifact: ({ documents, base }) => ({ docs: documents, boxes: base.boxes }),
  attempt: async (runner, { documents, base }, inputs) => {
    const tried = await attempt(runner, documents, base, inputs);
    return { ...tried, count: tried.changed?.size };
  },
  defaultChanged({ documents }, initial) {
    const what = [...initial.changed].slice(0, 6).map(([path, data]) => `${bare(path)} ${data === null ? '删除' : fields(documents.get(path), data)}`);
    return `默认取值下就改了 ${initial.changed.size} 个元素，默认值应当是现在的样子：${what.join('；')}${initial.changed.size > 6 ? ' 等' : ''}`;
  },
  collector,
  async after({ proposal, opened: { documents }, single }) {
    if (single) return {};
    const back = await rewritten(proposal, documents);
    const todo = [...back.found].slice(0, 6).map(([name, { old, inputs }]) => `人改过的字会被盖回去：把 ${name} 改过之后，取值 ${json(inputs)} 又写回了旧的 ${brief(old)}。没动过的控件别写东西`);
    if (back.found.size > 6) todo.push(`同类的还有 ${back.found.size - 6} 处`);
    for (const { message, inputs } of back.errors) todo.push(`把板上的字改过之后算出错：${message}（取值 ${json(inputs)}）`);
    return { todo };
  },
};

// 直接运行时才跑（测试只取 FIELDS）。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await tryProposal(process.argv.slice(2), format);
