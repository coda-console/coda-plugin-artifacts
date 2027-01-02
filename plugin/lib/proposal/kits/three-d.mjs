// 三维面板的现成算法（docs/runtime.md 第 4.2 节的 kit）。坐标是模型的：x 左右、y 高、z 前后，单位照文件；每件的写法照零件表（lib/three-d/edit.mjs）。
// threeDKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面只能引用 threeDKit.uses 里写着的（文件末尾）。
// 挪、转、缩怎么记只问 edit.mjs 的 dragged，现在占多大只问 extent.mjs：和手柄、助手是同一份，这里不另算。
import { checkEdits, dragged, EDITS, fixedOf, KIT as EDIT, MODEL, middleOf, REFUSALS, setItem, sizeOf, tidy, upOf } from '../../three-d/edit.mjs';
import { extentsIn, KIT as EXTENT } from '../../three-d/extent.mjs';
import { clamp, contrast, hex, hsl, isGray, KIT as COLOR, lerp, mix, number, shift } from './color.mjs';

/**
 * `artifact`：{ docs: 零件表（路径 → 一件，带着改动）, boxes: 外形点（路径 → [x, y, z, …]，extent.mjs 的 outliner，照原件静止的样子） }。
 * 改东西的都回一组改动。几组照先后一样接一样做：后一样看到的是前一样做完的，所以先放大再挪、左右上下各挪一点，直接拼在一起就对。
 */
export function threeDKit(artifact) {
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const mapOf = (given) => (given instanceof Map ? given : new Map(Object.entries(given ?? {})));
  const table = mapOf(artifact?.docs), points = mapOf(artifact?.boxes), size = sizeOf(table.get(MODEL));
  const AXES = { x: 0, y: 1, z: 2 };

  // ---- 说的是哪一件 ----
  /** 编号（12、'12'）、整个地址（'parts/12'）、'model' 都认。 */
  const pathOf = (part) => {
    const path = part === MODEL || String(part).startsWith('parts/') ? part : `parts/${part}`;
    if (!table.has(path)) throw new Error(`没有这一件：${part}`);
    return path;
  };
  const pathsOf = (list) => [...new Set((Array.isArray(list) ? list : [list]).map(pathOf))];
  const nameOf = (path) => (path === MODEL ? '整个模型' : `「${table.get(path).name || '没名字的一件'}」（${path.slice(6)}）`);
  const axisOf = (axis) => {
    if (!Object.hasOwn(AXES, axis)) throw new Error(`轴是 x、y 或 z，不是 ${JSON.stringify(axis)}`);
    return AXES[axis];
  };
  /** 一排东西朝哪边排：x、z 里几个中心摆得更开的那一根。 */
  const rowOf = (boxes) => {
    const wide = (k) => Math.max(...boxes.map((one) => one.center[k])) - Math.min(...boxes.map((one) => one.center[k]));
    return wide(2) > wide(0) ? 2 : 0;
  };
  /** 排好先后的几段 [[头, 尾]…]，相邻两段平均隔多远。 */
  const apartIn = (row) => row.slice(1).reduce((sum, [low], n) => sum + low - row[n][1], 0) / (row.length - 1);
  const along = (k, value) => [0, 1, 2].map((one) => (one === k ? value : 0));

  // ---- 读 ----
  /** 有哪几件的编号；给了一件就只要它直接底下的。 */
  const ids = (up) => {
    const under = up === undefined ? undefined : pathOf(up);
    return [...table.keys()].filter((path) => path !== MODEL && (under === undefined || upOf(table, path) === under)).map((path) => path.slice(6));
  };
  /**
   * 一件现在的样子：{ name, up, move, rotate, scale, looks: [{ color, rough, metal, plain, pic, fixed? }] }；没改过的是 [0, 0, 0]、1 和料原来的。
   * 给了 `item` 就只要那一项：get(12, 'scale')、get(12, 'move.1')、get(12, 'looks.0.color')。
   */
  const get = (part, item) => {
    const { name, up, move = [0, 0, 0], rotate = [0, 0, 0], scale = 1, looks = [], paint = {} } = table.get(pathOf(part));
    const all = {
      name, up: up ?? null, move, rotate, scale,
      looks: looks.map((look, k) => ({
        color: look.color, rough: look.rough, metal: look.metal, plain: false, ...paint[k], pic: Boolean(look.pic) && !(paint[k]?.plain && !look.keep), ...(look.fixed ? { fixed: fixedOf(look) } : {}),
      })),
    };
    return item === undefined ? all : String(item).split('.').reduce((one, key) => one?.[key], all);
  };
  /** 几件合起来真占的框 { min, max, size, center }，连底下的，转过也准。`writes`：还没写的改动，给了就量改完的。 */
  const box = (list, writes) => {
    if (writes !== undefined) return after(writes).box(list);
    const paths = pathsOf(list), all = [...extentsIn(table, points, paths).values()];
    if (all.length === 0) throw new Error(`${nameOf(paths[0])}没有量好的外形，量不了多大`);
    const min = [0, 1, 2].map((k) => Math.min(...all.map((one) => one[k]))), max = [0, 1, 2].map((k) => Math.max(...all.map((one) => one[k + 3])));
    return { min, max, size: max.map((v, k) => v - min[k]), center: max.map((v, k) => (v + min[k]) / 2) };
  };

  // ---- 一样一样做 ----
  /** 从 `from` 改到 `to` 的补丁，只有改的那四样；没改是空的。 */
  const between = (from, to) => {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), patch = {};
    for (const key of EDITS) if (key !== 'paint' && !same(from[key], to[key])) patch[key] = to[key] ?? null;
    const was = from.paint ?? {}, now = to.paint ?? {}, paint = {};
    for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (!now[k]) paint[k] = null;
      else {
        const entry = {};
        for (const key of new Set([...Object.keys(was[k] ?? {}), ...Object.keys(now[k])])) if (!same(was[k]?.[key], now[k][key])) entry[key] = now[k][key] ?? null;
        if (Object.keys(entry).length > 0) paint[k] = entry;
      }
    }
    if (from.paint && !to.paint) patch.paint = null;
    else if (Object.keys(paint).length > 0) patch.paint = paint;
    return patch;
  };
  /** 合并补丁（RFC 7396）。 */
  const patched = (data, patch) => {
    if (!isObject(patch)) return patch;
    const next = isObject(data) ? { ...data } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete next[key];
      else next[key] = patched(next[key], value);
    }
    return next;
  };
  const fine = (path, data) => {
    const wrong = checkEdits(path, data);
    if (wrong) throw new Error(`${nameOf(path)}：${wrong}`);
    return tidy(data, size);
  };
  const withItems = (path, data, items) => fine(path, Object.entries(items).reduce((one, [item, value]) => setItem(one, item, value ?? undefined), data));
  /** 做一样：`step(那时的表)` → Map(路径 → { 项: 值 })。这一样记在改动上，拼起来时照那时的表重做一遍。 */
  const doing = (step) => [...step(table)].map(([path, items]) => ({ op: 'update', path, patch: between(table.get(path), withItems(path, table.get(path), items)), step }));
  /** 几组改动照先后做完 → { now: 做完的表, odd: 认不得的、改到那四样以外的，原样交给下游说 }。 */
  const play = (writes) => {
    const now = new Map(table), ran = new Map(), odd = [];
    for (const write of writes) {
      const data = now.get(write?.path);
      if (!data || write.op !== 'update' || !isObject(write.patch) || !Object.keys(write.patch).every((key) => EDITS.includes(key))) odd.push(write);
      else if (!write.step) now.set(write.path, fine(write.path, patched(data, write.patch)));
      else {
        if (!ran.has(write.step)) ran.set(write.step, write.step(new Map(now)));
        now.set(write.path, withItems(write.path, data, ran.get(write.step).get(write.path) ?? {}));
      }
    }
    return { now, odd };
  };
  /** 几组改动合成一组：同一件一条，停在现在的样子上的不写。 */
  const merge = (...groups) => {
    const { now, odd } = play(groups.flat(Infinity));
    return [...odd, ...[...now].flatMap(([path, data]) => {
      const patch = data === table.get(path) ? {} : between(table.get(path), data);
      return Object.keys(patch).length > 0 ? [{ op: 'update', path, patch }] : [];
    })];
  };
  /** compute 交回时过一遍（sandbox.mjs）。 */
  const settle = (writes) => (Array.isArray(writes) ? merge(writes) : writes);
  /** 改完以后的 kit：要照改完的样子读数、量大小时用。 */
  const after = (...groups) => threeDKit({ docs: play(groups.flat(Infinity)).now, boxes: points });

  // ---- 改 ----
  /** 连着骨骼、单挪不了的，说是哪一件。 */
  const movable = (path) => { if (table.get(path).carrier !== undefined) throw new Error(`${nameOf(path)}：${REFUSALS.carrier}`); };
  /** 直接写几项，改到多少：set(12, { 'paint.0.color': '#336699', scale: 1.2, 'move.1': 0.03 })；null 退回原件的样子。 */
  const set = (part, items) => {
    const path = pathOf(part), all = {};
    for (const [item, value] of Object.entries(items)) {
      if (item === 'move') for (const k of [0, 1, 2]) all[`move.${k}`] = value === null ? null : value[k];
      else if (/^(move\.[012]|rotate|scale|paint\.\d+\.(color|rough|metal|plain))$/.test(item)) all[item] = value;
      else throw new Error(`没有 ${item} 这一项`);
      if (value !== null && /^(move|rotate|scale)/.test(item)) movable(path);
    }
    return doing(() => new Map([[path, all]]));
  };
  /** 换一种料的颜色、粗糙、金属，只写要改的：paint(12, 0, { color: '#336699' })。`slot` 是第几种料；'all' 是这件上换得了的每一种。 */
  const paint = (list, slot, look) => pathsOf(list).flatMap((path) => {
    const looks = table.get(path).looks ?? [], can = looks.flatMap((one, k) => (one.fixed ? [] : [k])), slots = slot === 'all' ? can : [slot];
    if (slots.length === 0) throw new Error(`${nameOf(path)}${looks.length > 0 ? `换不了色：${fixedOf(looks[0])}` : '自己没有料，换它底下的'}`);
    return set(path, Object.fromEntries(slots.flatMap((k) => Object.entries(look).map(([key, value]) => [`paint.${k}.${key}`, value]))));
  });
  /** 这几件连底下的，换得了的是哪几种料 → [[路径, 第几种]…]。玻璃、清漆、反光的不算：改了看不准。 */
  const coatsOf = (paths) => {
    const within = (path) => { for (let at = path; at !== null; at = upOf(table, at)) if (paths.includes(at)) return true; return false; };
    const can = [...table].filter(([path, { lacks }]) => within(path) && !lacks?.length).flatMap(([path, { looks = [] }]) => looks.flatMap((one, k) => (one.fixed ? [] : [[path, k]])));
    if (can.length === 0) throw new Error(`${nameOf(paths[0])}没有换得了的料`);
    return can;
  };
  /**
   * 换得了的每一种料各算一次，连底下几件的：dress(12, (look) => ({ rough: look.rough * 0.4 }))。
   * `look` 是那时的 { color, rough, metal, pic（带花纹）, gray（本来就是灰的） }；这一种不改就回 false。
   */
  const dress = (list, how) => {
    const can = coatsOf(pathsOf(list));
    return doing((now) => {
      const kit = threeDKit({ docs: now }), out = new Map();
      for (const [path, k] of can) {
        const look = kit.get(path).looks[k];
        for (const [key, value] of Object.entries(how({ ...look, gray: isGray(look.color) }) || {})) out.set(path, { ...out.get(path), [`paint.${k}.${key}`]: value });
      }
      return out;
    });
  };
  /**
   * 配成一套：`list` 每一件换成 `main` 的颜色和质感。料一样多的一对一（瓶身照瓶身，瓶口照瓶口），不一样多的都照 `main` 的头一种。带花纹的不碰。
   */
  const match = (main, list) => {
    const from = coatsOf(pathsOf(main)), pairs = pathsOf(list).flatMap((path) => { const can = coatsOf([path]); return can.map(([at, k], n) => [at, k, ...from[can.length === from.length ? n : 0]]); });
    return doing((now) => {
      const kit = threeDKit({ docs: now }), out = new Map();
      for (const [path, k, mainly, n] of pairs) {
        const [was, look] = [kit.get(path).looks[k], kit.get(mainly).looks[n]];
        if (!was.pic && !look.pic) out.set(path, { ...out.get(path), ...Object.fromEntries(['color', 'rough', 'metal'].map((key) => [`paint.${k}.${key}`, look[key]])) });
      }
      return out;
    });
  };
  /** 手柄那样的一下：`dragOf(那时的表, 几件)`。 */
  const drag = (list, dragOf) => {
    const paths = pathsOf(list);
    return doing((now) => {
      for (const path of paths) movable(path);
      const made = dragged(now, paths, dragOf(now, paths)), out = new Map();
      if (Object.keys(made).length === 0) throw new Error(`${nameOf(paths[0])}：${REFUSALS.flat}`);
      for (const [path, { move, ...more }] of Object.entries(made)) out.set(path, { ...more, ...(move ? { 'move.0': move[0], 'move.1': move[1], 'move.2': move[2] } : {}) });
      return out;
    });
  };
  const still = (now, paths) => threeDKit({ docs: now, boxes: points }).box(paths);
  /** 从现在的地方挪 [x, y, z]，照模型的方向；上一层转过也对。几件一起挪，彼此不变。 */
  const move = (list, by) => {
    if (!Array.isArray(by) || by.length !== 3) throw new Error('挪多少写三个数 [x, y, z]');
    const to = by.map((v) => number(v, '挪多少'));
    return drag(list, () => ({ move: to }));
  };
  /** 从现在的样子绕竖着（y）、左右（x）、前后（z）的轴再转几度，绕着它的中心；几件一起转是绕着正中间。 */
  const turn = (list, axis, degrees) => {
    const by = along(axisOf(axis), number(degrees, '几度'));
    return drag(list, (now, paths) => ({ rotate: by, pivot: middleOf(now, paths) }));
  };
  /** 放大缩小到现在的几倍，底不动；几件一起是当一整块。有一件到了上限、下限就都停在那儿，底照样不动。 */
  const scale = (list, times) => {
    const by = number(times, '几倍');
    if (!(by > 0)) throw new Error('几倍要大于 0');
    return drag(list, (now, paths) => {
      const { min, center } = still(now, paths);
      return { scale: by, pivot: [center[0], min[1], center[2]] };
    });
  };
  /** 转歪的摆回原件的样子。转都是绕它自己的正中（edit.mjs 的 middleOf，`move` 记的就是这个正中挪了多少），去掉转就是绕同一处转回来：位置、大小一个数不用补。 */
  const upright = (list) => pathsOf(list).flatMap((path) => set(path, { rotate: null }));
  /** 几件各挪各的：`stepsOf([[路径, 框]…])` → [[路径, 沿哪根轴, 挪多少]…]。 */
  const shiftEach = (list, stepsOf) => {
    const paths = pathsOf(list);
    for (const path of paths) for (let up = upOf(table, path); up !== null; up = upOf(table, up)) if (paths.includes(up)) throw new Error(`${nameOf(path)}在${nameOf(up)}底下，不能各挪各的`);
    return doing((now) => {
      const kit = threeDKit({ docs: now, boxes: points }), out = new Map();
      for (const [path, k, by] of stepsOf(paths.map((path) => [path, kit.box(path)]))) {
        for (const { path: one, patch } of kit.move(path, along(k, by))) out.set(one, { ...(patch.move === null ? { 'move.0': null, 'move.1': null, 'move.2': null } : patch.move ? Object.fromEntries(patch.move.map((v, n) => [`move.${n}`, v])) : {}) });
      }
      return out;
    });
  };
  /**
   * 靠拢、分开：照现在的先后，相邻两件的框隔 `gap`，合起来的正中不动。不给 gap 就两头不动、中间匀开。
   * 叠得太深、大小又不一样，摆完先后会变的，报错，不摆。
   * `axis` 不给是 x、z 里摆得更开的那一根。`keep`：哪一件不动，别的从它往两边让（给了间距才有这回事）。
   */
  const gather = (list, gap, { axis, keep } = {}) => {
    const given = axis === undefined ? null : axisOf(axis), space = gap === undefined ? null : number(gap, '间距'), held = keep === undefined ? null : pathOf(keep);
    if (held !== null && !pathsOf(list).includes(held)) throw new Error(`${nameOf(held)}不在这几件里，没法拿它当不动的`);
    if (held !== null && space === null) throw new Error('写了 keep 就要给间距：不给间距是两头不动、中间匀开');
    return shiftEach(list, (boxes) => {
      if (boxes.length < 2) return [];
      const k = given ?? rowOf(boxes.map(([, one]) => one)), row = [...boxes].sort(([, a], [, b]) => a.center[k] - b.center[k]);
      const now = row.map(([, one]) => [one.min[k], one.max[k]]), apart = space ?? apartIn(now), middleOfAll = (all) => (Math.min(...all.map(([low]) => low)) + Math.max(...all.map(([, high]) => high))) / 2;
      // 先从 0 排起，再整排挪到该在的地方：不给间距时头一件不动，有不动的照它，不然正中不动（大的把小的包在里头时，正中不是头尾两件说了算）。
      let end = -apart;
      const laid = now.map(([low, high]) => { const start = end + apart; return [start, (end = start + high - low)]; }), n = space === null ? 0 : row.findIndex(([path]) => path === held);
      // 中心本来就一样的，谁先谁后都行。一样不一样只看这几件自己有多大，和离原点多远没关系；离得太远时另让出坐标本身的舍入。
      const middle = ([low, high]) => (low + high) / 2, ends = now.flat(), slack = 1e-9 * (Math.max(...ends) - Math.min(...ends)) + 16 * Number.EPSILON * Math.max(...ends.map(Math.abs));
      const turned = laid.some((one, j) => laid.slice(0, j).some((before, i) => middle(now[j]) - middle(now[i]) > slack && middle(before) - middle(one) > slack));
      if (turned) throw new Error('这几件叠得太深，照这样摆先后会乱：先分开，或者换个间距');
      const by = n < 0 ? middleOfAll(now) - middleOfAll(laid) : now[n][0] - laid[n][0];
      return row.map(([path], i) => [path, k, laid[i][0] + by - now[i][0]]);
    });
  };
  /** 相邻两件现在隔多远，几件的取平均；负的是叠着。先后、`axis` 和 gather 一样。 */
  const gap = (list, { axis } = {}) => {
    const row = pathsOf(list).map((path) => box(path)), k = axis === undefined ? rowOf(row) : axisOf(axis);
    return row.length < 2 ? 0 : apartIn(row.sort((a, b) => a.center[k] - b.center[k]).map((one) => [one.min[k], one.max[k]]));
  };
  /**
   * 对齐：几件在 `axis` 这根轴上停到同一处；不给 `axis` 就对成一条线：左右排的对齐前后，前后排的对齐左右。`edge`：'center' 中心，'min' 小的那一头（y 就是底），'max' 大的。
   * 有挪过的也有没挪过的（照文件里现在的）：没挪过的一律不动，挪过的都对到同一件没挪过的上，取它们加起来走得最少的那一件（一样少的取写在前面的）。
   * 都挪过、都没挪过的：'center' 停在现在的正中间，'min'、'max' 对到最靠头的那一件。
   */
  const align = (list, axis, edge = 'center') => {
    const given = axis === undefined ? null : axisOf(axis);
    if (!['center', 'min', 'max'].includes(edge)) throw new Error(`对齐哪一头写 center、min 或 max，不是 ${JSON.stringify(edge)}`);
    return shiftEach(list, (boxes) => {
      const k = given ?? 2 - rowOf(boxes.map(([, one]) => one)), at = boxes.map(([, one]) => one[edge][k]), [kept, moved] = [[], []];
      boxes.forEach(([path], n) => (table.get(path).move ? moved : kept).push(at[n]));
      const mixed = kept.length > 0 && moved.length > 0, far = (to) => moved.reduce((sum, v) => sum + Math.abs(to - v), 0);
      const to = mixed ? kept.reduce((best, one) => (far(one) < far(best) ? one : best)) : edge === 'center' ? (Math.min(...at) + Math.max(...at)) / 2 : edge === 'min' ? Math.min(...at) : Math.max(...at);
      return boxes.map(([path], n) => [path, k, mixed && !table.get(path).move ? 0 : to - at[n]]);
    });
  };
  return { ids, get, box, gap, set, paint, dress, match, move, turn, upright, scale, gather, align, merge, after, settle, shift, mix, contrast, hsl, hex, clamp, lerp };
}

/** 跟着源码一起送进 Worker 的：颜色、改动的几何、量外框，互相引用，一个都不能少。 */
threeDKit.uses = { ...COLOR, ...EDIT, ...EXTENT };
