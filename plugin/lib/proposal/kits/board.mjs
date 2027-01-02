// 白板的现成算法（docs/runtime.md 第 4.2 节的 kit）。
// boardKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面只能引用 boardKit.uses 里写着的（跟着一起送进去）。
// 元素多大、能不能转和缩、字号和颜色有哪些、存下来收成什么样，一律问白板自己的规则（boardRules），这里不另写一份。
// 用法、每个方法的意思见 skills/board/references/tweak-panel.md。
//
// 每个排布方法回答一组 writes（和 write 工具的写法一样，不带 ifMatch），只含和现在不一样的字段：
// 差不到半个单位的位置和大小当作没变，所以取值就是现状时回答 []。交出的值就是写进文件后的样子（取整、限幅照白板的规整）。
import { boardRules } from '../../oa/board-rules.mjs';

export function boardKit(artifact) {
  const rules = artifact?.rules ?? boardRules();
  const PREFIX = 'elements/';
  const FILLED = ['note', 'shape', 'container', 'table'];
  const INKED = ['text', 'arrow', 'stroke'];
  const TITLE_BAND = rules.containerTitleBandHeight; // 分区的标题画在框的上方
  const WIDE = /[⺀-鿿가-힯豈-﫿＀-｠]/;

  const docs = artifact?.docs ?? {};
  const boxes = artifact?.boxes ?? {};
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const read = (store, key) => (store instanceof Map ? store.get(key) : own(store, key) ? store[key] : undefined);
  const num = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, num(value, min)));
  const lerp = (a, b, t) => a + (b - a) * t;
  // 末尾的 + 0 把 -0 变成 0：写进文件读回来是 0，不该算改动。
  const round = (value) => Math.round(value * 100) / 100 + 0;
  const coordinate = (value) => rules.keptCoordinate(round(value)) ?? 0;
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const same = (a, b) => {
    if (a === b) return true;
    if (!isObject(a) && !Array.isArray(a)) return false;
    if (typeof b !== 'object' || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => own(b, key) && same(a[key], b[key]));
  };
  const mergePatch = (target, patch) => {
    if (!isObject(patch)) return patch;
    const result = isObject(target) ? { ...target } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete result[key];
      else result[key] = mergePatch(result[key], value);
    }
    return result;
  };
  // 两个补丁接起来：null（删掉这个键）要保留到最后。
  const joinPatch = (first, second) => {
    const result = { ...first };
    for (const [key, value] of Object.entries(second)) result[key] = isObject(value) && isObject(result[key]) ? joinPatch(result[key], value) : value;
    return result;
  };

  // ---- 读元素 ----

  const element = (id) => read(docs, PREFIX + id);
  const need = (id) => {
    const found = element(id);
    if (!found) throw new Error(`没有元素 ${id}（可能已经删了）`);
    return found;
  };
  const paths = () => (docs instanceof Map ? [...docs.keys()] : Object.keys(docs));
  /** 元素编号，按绘制顺序。`filter`：类型名，或 (元素, 编号) => 真假。 */
  const ids = (filter) => {
    const all = paths().filter((path) => path.startsWith(PREFIX)).map((path) => path.slice(PREFIX.length)).sort();
    const order = read(docs, 'board/meta')?.order ?? [];
    const sorted = [...new Set([...order, ...all])].filter((id) => element(id) !== undefined);
    if (filter === undefined) return sorted;
    return sorted.filter((id) => (typeof filter === 'string' ? element(id).type === filter : filter(element(id), id)));
  };

  // ---- 大小和位置 ----

  const textPx = (size) => rules.textStyleForSize(rules.normalizeBoardTextSize(size) ?? 'body').px;
  const lineWidth = (line, px) => [...line].reduce((sum, char) => sum + (WIDE.test(char) ? px : px * 0.55), 0);
  const textSize = (data) => {
    const px = textPx(data.size);
    const lines = String(data.text || data.placeholder || '').split('\n');
    const longest = Math.max(px, ...lines.map((line) => lineWidth(line, px)));
    const wrap = num(data.wrap, undefined);
    const rows = wrap === undefined ? lines.length : lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(lineWidth(line, px) / wrap)), 0);
    return { w: wrap ?? longest, h: rows * px * 1.35 };
  };
  const noteHeight = (data, w) => {
    const px = data.size === undefined ? 15 : textPx(data.size);
    const inner = Math.max(px, w - 32);
    const lines = String(data.text || '') === '' ? [] : String(data.text).split('\n');
    const rows = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(lineWidth(line, px) / inner)), 0);
    return 16 + rows * px * 1.35 + (data.author ? 30 : 12);
  };
  // 没量过的表格要一格一格估，格子多了很慢：同样的行、列宽、字号只估一次，改过之后的那些 kit 也接着用。
  const tableSizes = artifact?.tableSizes ?? new WeakMap();
  const tableSize = ({ cols = {}, rows = {}, size }) => {
    const known = tableSizes.get(rows);
    if (known && known.size === size && same(known.cols, cols)) return known;
    const table = { cols, rows, size };
    const found = { cols, size, w: rules.tableWidth(table), h: rules.tableTotalHeight(table) };
    tableSizes.set(rows, found);
    return found;
  };
  const measured = (id) => read(boxes, id) ?? read(boxes, PREFIX + id);
  // 有外框的元素现在画出来的样子：量过的用量的宽高，没量过的用自带的、按类型的固定大小或估算。位置一律从文档算。
  const boxOf = (data, id) => {
    const seen = measured(id);
    const at = { x: num(data.x, 0), y: num(data.y, 0) };
    switch (data.type) {
      case 'note': {
        const { w, h } = rules.frameSize(data);
        return { ...at, w, h: Math.max(h, num(seen?.h, noteHeight(data, w))) };
      }
      case 'container': {
        const { w, h } = rules.frameSize(data);
        return { ...at, w, h: Math.max(h, num(seen?.h, 0)) };
      }
      case 'table': {
        if (Number.isFinite(seen?.w) && Number.isFinite(seen?.h)) return { ...at, w: seen.w, h: seen.h };
        const { w, h } = tableSize(data);
        return { ...at, w: num(seen?.w, w), h: num(seen?.h, h) };
      }
      case 'stroke': {
        const points = Array.isArray(data.points) ? data.points : [];
        const xs = points.filter((_, index) => index % 2 === 0);
        const ys = points.filter((_, index) => index % 2 === 1);
        const width = rules.keptStrokeWidth(data.width) * rules.strokeWidestFactor({ ...data, points }); // 带笔压的按最粗的地方
        if (xs.length === 0 || ys.length === 0) return { ...at, w: width, h: width };
        const left = Math.min(...xs);
        const top = Math.min(...ys);
        return { x: at.x + left - width / 2, y: at.y + top - width / 2, w: Math.max(...xs) - left + width, h: Math.max(...ys) - top + width };
      }
      default: {
        const framed = rules.frameSize(data);
        if (framed) return { ...at, ...framed };
        const estimate = textSize(data);
        return { ...at, w: num(data.wrap, num(seen?.w, estimate.w)), h: num(seen?.h, estimate.h) };
      }
    }
  };
  const union = (list) => {
    if (list.length === 0) return undefined;
    const x = Math.min(...list.map((one) => one.x));
    const y = Math.min(...list.map((one) => one.y));
    return { x, y, w: Math.max(...list.map((one) => one.x + one.w)) - x, h: Math.max(...list.map((one) => one.y + one.h)) - y };
  };
  /** 一个元素的位置和大小 { x, y, w, h }；箭头是两端（元素中心或自由端点）围出来的。 */
  const box = (id) => {
    const data = need(id);
    if (data.type !== 'arrow') return boxOf(data, id);
    const points = [data.from, data.to].map((end) => {
      if (Array.isArray(end)) return { x: num(end[0], 0), y: num(end[1], 0), w: 0, h: 0 };
      const target = element(end);
      if (!target) return { x: 0, y: 0, w: 0, h: 0 };
      const one = boxOf(target, end);
      return { x: one.x + one.w / 2, y: one.y + one.h / 2, w: 0, h: 0 };
    });
    return union(points);
  };
  const flat = (list) => [list].flat(Infinity);
  /** 一组元素的外框；一个都没有时为 undefined。 */
  const bounds = (list) => union(flat(list).map(box));

  // ---- 画出来占的地方 ----

  // 画出来转了几度：turn（能转的类型）加便签纸自己的 tilt。正数是顺时针。
  const angleOf = (data) => rules.shownTurn({ tilt: 0, ...data });
  // 一个转过的矩形在方向 (nx, ny) 上的半长。
  const reach = (w, h, degrees, nx, ny) => {
    const radians = (degrees * Math.PI) / 180;
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    return (w / 2) * Math.abs(nx * cos + ny * sin) + (h / 2) * Math.abs(ny * cos - nx * sin);
  };
  // 转过之后的横平竖直外框。
  const extentOf = (rect, degrees) => {
    if (!degrees) return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    const halfW = reach(rect.w, rect.h, degrees, 1, 0);
    const halfH = reach(rect.w, rect.h, degrees, 0, 1);
    return { x: rect.x + rect.w / 2 - halfW, y: rect.y + rect.h / 2 - halfH, w: halfW * 2, h: halfH * 2 };
  };
  // 两个转过的矩形压进去多深（分离轴）；不压是 0 或负数。
  const depthOf = (a, b) => {
    const dx = b.rect.x + b.rect.w / 2 - (a.rect.x + a.rect.w / 2);
    const dy = b.rect.y + b.rect.h / 2 - (a.rect.y + a.rect.h / 2);
    let depth = Infinity;
    for (const degrees of [a.angle, a.angle + 90, b.angle, b.angle + 90]) {
      const radians = (degrees * Math.PI) / 180;
      const [nx, ny] = [Math.cos(radians), Math.sin(radians)];
      depth = Math.min(depth, reach(a.rect.w, a.rect.h, a.angle, nx, ny) + reach(b.rect.w, b.rect.h, b.angle, nx, ny) - Math.abs(dx * nx + dy * ny));
    }
    return depth;
  };
  // outer 是不是把 inner 整个盖住（按 outer 自己的方向量）。
  const covers = (outer, inner) => {
    const radians = (outer.angle * Math.PI) / 180;
    const axes = [[Math.cos(radians), Math.sin(radians)], [-Math.sin(radians), Math.cos(radians)]];
    const dx = inner.rect.x + inner.rect.w / 2 - (outer.rect.x + outer.rect.w / 2);
    const dy = inner.rect.y + inner.rect.h / 2 - (outer.rect.y + outer.rect.h / 2);
    return axes.every(([nx, ny], index) => Math.abs(dx * nx + dy * ny) + reach(inner.rect.w, inner.rect.h, inner.angle, nx, ny) <= (index === 0 ? outer.rect.w : outer.rect.h) / 2 + 0.5);
  };

  // ---- 分区 ----

  // 和编辑器一样：中心在分区里算里面的（便签按自带的高度取中心），分区要整个在里面。箭头不算。
  const inside = (area, data, id) => {
    const one = boxOf(data, id);
    if (data.type === 'container') return one.x >= area.x && one.y >= area.y && one.x + one.w <= area.x + area.w && one.y + one.h <= area.y + area.h;
    const x = one.x + one.w / 2;
    const y = one.y + (data.type === 'note' ? rules.frameSize(data).h : one.h) / 2;
    return x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h;
  };
  /** 分区里现在有哪些元素。 */
  const members = (containerId) => {
    const data = need(containerId);
    if (data.type !== 'container') return [];
    const area = boxOf(data, containerId);
    return ids((other, id) => id !== containerId && other.type !== 'arrow' && inside(area, other, id));
  };

  // ---- 交出改动 ----

  // 补丁里和现状不同的字段。null 表示删掉这个键；turn: 0 就是没有 turn（存进文件时本来就不记）。
  const differing = (data, patch) => Object.fromEntries(Object.entries(patch)
    .map(([key, value]) => [key, key === 'turn' && value === 0 ? null : value])
    .filter(([key, value]) => value !== undefined && !same(mergePatch(data, { [key]: value })[key], data[key])));
  // 只留和现状不同的字段；一个都没有时不出这条。
  const update = (id, patch) => {
    const data = need(id);
    const changed = differing(data, patch);
    return Object.keys(changed).length > 0 ? [{ op: 'update', path: PREFIX + id, patch: changed }] : [];
  };

  // 平移一批元素（moves：编号 → { dx, dy }）。分区带着里面的元素、贴着的贴纸和里面的箭头自由端点一起走（点名的箭头挪它的自由端点）；
  // 点名要动的按自己的走。箭头连着元素的那一端跟着元素，不用写。
  const shift = (moves) => {
    const step = (value) => (Math.abs(num(value, 0)) < 0.5 ? 0 : value);
    const all = new Map();
    for (const [id, { dx, dy }] of moves) all.set(id, { dx: step(dx), dy: step(dy) });
    const sections = [...all]
      .filter(([id, { dx, dy }]) => element(id)?.type === 'container' && (dx || dy))
      .map(([id, move]) => ({ id, move, area: boxOf(element(id), id), inner: new Set(members(id).filter((one) => artifact?.carries?.(id, one) ?? true)) }))
      .sort((a, b) => a.area.w * a.area.h - b.area.w * b.area.h);
    for (const section of sections) for (const id of section.inner) if (!all.has(id)) all.set(id, section.move);
    for (const id of ids('sticker')) {
      const host = element(id).on?.[0];
      if (!all.has(id) && host !== undefined && all.has(host)) all.set(id, all.get(host));
    }
    const writes = [];
    for (const id of ids()) {
      const data = element(id);
      if (data.type === 'arrow') {
        const patch = {};
        for (const end of ['from', 'to']) {
          if (!Array.isArray(data[end])) continue;
          const [x, y] = data[end];
          const move = all.get(id) ?? sections.find(({ area }) => x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h)?.move;
          if (move) patch[end] = [coordinate(x + move.dx), coordinate(y + move.dy)];
        }
        writes.push(...update(id, patch));
        continue;
      }
      const move = all.get(id);
      if (!move || (!move.dx && !move.dy)) continue;
      const patch = { x: coordinate(data.x + move.dx), y: coordinate(data.y + move.dy) };
      if (data.type === 'sticker' && Array.isArray(data.on) && all.has(data.on[0])) {
        const [host, hostX, hostY, stickerX, stickerY, ...offset] = data.on;
        const carried = all.get(host);
        patch.on = [host, coordinate(hostX + carried.dx), coordinate(hostY + carried.dy), coordinate(stickerX + move.dx), coordinate(stickerY + move.dy), ...offset];
      }
      writes.push(...update(id, patch));
    }
    return writes;
  };

  // 排布的单位：一个编号，或几个编号的数组（当一整块排）。箭头跟着元素走，不参与排布。
  const units = (list) => {
    if (!Array.isArray(list)) throw new Error('要给元素编号的数组');
    return list
      .map((entry) => flat(entry).filter((id) => need(id).type !== 'arrow'))
      .filter((group) => group.length > 0)
      .map((group) => ({ ids: group, ...union(group.map(box)) }));
  };
  // place(单位, 序号) → 它的新左上角。
  const arrange = (list, place) => {
    const moves = new Map();
    list.forEach((unit, index) => {
      const { x = unit.x, y = unit.y } = place(unit, index);
      for (const id of unit.ids) moves.set(id, { dx: x - unit.x, dy: y - unit.y });
    });
    return shift(moves);
  };
  const offsetIn = (align, space) => (align === 'center' || align === 'middle' || align === 'hcenter' || align === 'vcenter' ? space / 2 : align === 'right' || align === 'bottom' ? space : 0);

  /** 按给的顺序排成一行。x、y 默认是这组元素现在的左上角；align：top（默认）、center、bottom、keep（不动上下）。 */
  const row = (list, { gap = 24, x, y, align = 'top' } = {}) => {
    const all = units(list);
    if (all.length === 0) return [];
    const area = union(all);
    const height = Math.max(...all.map((unit) => unit.h));
    let cursor = x ?? area.x;
    return arrange(all, (unit) => {
      const place = { x: cursor, y: align === 'keep' ? unit.y : (y ?? area.y) + offsetIn(align, height - unit.h) };
      cursor += unit.w + gap;
      return place;
    });
  };
  /** 按给的顺序排成一列。align：left（默认）、center、right、keep（不动左右）。 */
  const column = (list, { gap = 24, x, y, align = 'left' } = {}) => {
    const all = units(list);
    if (all.length === 0) return [];
    const area = union(all);
    const width = Math.max(...all.map((unit) => unit.w));
    let cursor = y ?? area.y;
    return arrange(all, (unit) => {
      const place = { x: align === 'keep' ? unit.x : (x ?? area.x) + offsetIn(align, width - unit.w), y: cursor };
      cursor += unit.h + gap;
      return place;
    });
  };
  /** 按行排成网格：每列取这一列最宽的、每行取这一行最高的。align 是格子里的左右对齐。 */
  const grid = (list, { columns, gap = 24, gapX = gap, gapY = gap, x, y, align = 'left' } = {}) => {
    const all = units(list);
    if (all.length === 0) return [];
    const count = Math.round(clamp(columns ?? Math.ceil(Math.sqrt(all.length)), 1, all.length));
    const widths = Array.from({ length: count }, (_, at) => Math.max(...all.filter((_, index) => index % count === at).map((unit) => unit.w)));
    const heights = Array.from({ length: Math.ceil(all.length / count) }, (_, at) => Math.max(...all.slice(at * count, (at + 1) * count).map((unit) => unit.h)));
    const before = (sizes, at, space) => sizes.slice(0, at).reduce((sum, size) => sum + size + space, 0);
    const area = union(all);
    return arrange(all, (unit, index) => ({
      x: (x ?? area.x) + before(widths, index % count, gapX) + offsetIn(align, widths[index % count] - unit.w),
      y: (y ?? area.y) + before(heights, Math.floor(index / count), gapY),
    }));
  };
  /** 等距：头尾两个不动，中间的让间隔一样大。axis：x（默认）或 y。 */
  const spread = (list, { axis = 'x' } = {}) => {
    const size = axis === 'x' ? 'w' : 'h';
    const all = units(list).sort((a, b) => a[axis] + a[size] / 2 - (b[axis] + b[size] / 2));
    if (all.length < 3) return [];
    const first = all[0];
    const last = all[all.length - 1];
    const gap = (last[axis] + last[size] - first[axis] - all.reduce((sum, unit) => sum + unit[size], 0)) / (all.length - 1);
    let cursor = first[axis];
    return arrange(all, (unit) => {
      const place = { [axis]: cursor };
      cursor += unit[size] + gap;
      return place;
    });
  };
  /** 对齐这组元素的一条边或中线：left、hcenter、right、top、vcenter、bottom。 */
  const align = (list, edge) => {
    const all = units(list);
    if (all.length === 0) return [];
    const area = union(all);
    const horizontal = ['left', 'hcenter', 'right'].includes(edge);
    if (!horizontal && !['top', 'vcenter', 'bottom'].includes(edge)) throw new Error(`不认识的对齐：${edge}`);
    return arrange(all, (unit) => (horizontal ? { x: area.x + offsetIn(edge, area.w - unit.w) } : { y: area.y + offsetIn(edge, area.h - unit.h) }));
  };
  /** 按中心缩放位置（不改大小）：factor 大于 1 散开、小于 1 收拢，可以是 { x, y }。center 默认是这组的中心。 */
  const scalePositions = (list, factor, { center } = {}) => {
    const all = units(list);
    if (all.length === 0) return [];
    const fx = num(isObject(factor) ? factor.x : factor, 1);
    const fy = num(isObject(factor) ? factor.y : factor, 1);
    const area = union(all);
    const middle = center ?? { x: area.x + area.w / 2, y: area.y + area.h / 2 };
    return arrange(all, (unit) => ({
      x: unit.x + (unit.x + unit.w / 2 - middle.x) * (fx - 1),
      y: unit.y + (unit.y + unit.h / 2 - middle.y) * (fy - 1),
    }));
  };
  /** 移到指定的左上角：{ 编号: { x?, y? } }。 */
  const moveTo = (positions) => {
    const moves = new Map();
    for (const [id, position] of Object.entries(positions)) {
      const at = box(id);
      moves.set(id, { dx: (position.x ?? at.x) - at.x, dy: (position.y ?? at.y) - at.y });
    }
    return shift(moves);
  };
  /** 整组平移。 */
  const moveBy = (list, dx = 0, dy = 0) => shift(new Map(flat(list).map((id) => (need(id), [id, { dx, dy }]))));

  // ---- 沿曲线摆 ----

  /** 现成的曲线：圆（从正上方起顺时针）。 */
  const circle = () => (t) => ({ x: Math.sin(2 * Math.PI * t), y: -Math.cos(2 * Math.PI * t) });
  /** 拱（∩）：height 是拱高占宽度的几成，0 是一条直线。 */
  const arch = (height = 0.3) => (t) => ({ x: t, y: -height * 4 * t * (1 - t) });
  /** 波浪：height 是浪高占宽度的几成，waves 是几个起伏。 */
  const wave = (height = 0.15, waves = 1) => (t) => ({ x: t, y: -height * Math.sin(2 * Math.PI * waves * t) });

  /**
   * 沿曲线按顺序摆开。curve(t)（t 从 0 到 1）回答 { x, y }，只管形状，单位随意（y 向下）。
   * 按弧长均匀放，整条曲线放大或缩小到任意两个都不压、间距不小于 gap 的最小尺寸；首尾相接的曲线当闭合的摆。
   * turn 0 到 1：0 全部正着，1 完全顺着曲线的走向（超过竖直就翻回来，字不会倒着）。
   * anchor：'center'（默认）中心留在原处；'top-left' 左上角留在原处，只往右、往下长。
   */
  const along = (list, curve, { gap = 24, turn = 0, anchor = 'center' } = {}) => {
    if (typeof curve !== 'function') throw new Error('along 的第二个参数是曲线函数 t => ({ x, y })，现成的有 kit.circle()、kit.arch()、kit.wave()');
    if (anchor !== 'center' && anchor !== 'top-left') throw new Error(`不认识的 anchor：${anchor}（可用：center、top-left）`);
    const all = units(list);
    if (all.length === 0) return [];
    const STEPS = 1000;
    const points = Array.from({ length: STEPS + 1 }, (_, index) => {
      const point = curve(index / STEPS);
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error(`曲线在 t=${index / STEPS} 处没有给出 { x, y }`);
      return { x: point.x, y: point.y };
    });
    const lengths = [0];
    for (let index = 1; index <= STEPS; index += 1) lengths.push(lengths[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
    const total = lengths[STEPS];
    if (!(total > 0)) throw new Error('曲线只是一个点，摆不开');
    const at = (distance) => {
      let low = 1;
      let high = STEPS;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (lengths[middle] < distance) low = middle + 1;
        else high = middle;
      }
      const span = lengths[low] - lengths[low - 1];
      const part = span > 0 ? clamp((distance - lengths[low - 1]) / span, 0, 1) : 0;
      return { x: lerp(points[low - 1].x, points[low].x, part), y: lerp(points[low - 1].y, points[low].y, part) };
    };
    const closed = Math.hypot(points[STEPS].x - points[0].x, points[STEPS].y - points[0].y) <= total * 1e-3;
    const places = all.map((unit, index) => {
      const distance = total * (closed ? index / all.length : all.length === 1 ? 0.5 : index / (all.length - 1));
      const step = total / STEPS;
      const before = at(closed ? (distance - step + total) % total : Math.max(0, distance - step));
      const after = at(closed ? (distance + step) % total : Math.min(total, distance + step));
      let slope = (Math.atan2(after.y - before.y, after.x - before.x) * 180) / Math.PI;
      if (slope > 90) slope -= 180;
      else if (slope <= -90) slope += 180;
      // 角度先定下来（和曲线放多大无关），再按转过之后的样子求放大多少。
      const data = unit.ids.length === 1 ? element(unit.ids[0]) : null;
      const turned = data && rules.isRotatableElement(data) ? Math.round(clamp(turn, 0, 1) * slope) : null;
      const angle = data ? angleOf({ ...data, turn: turned ?? 0 }) : 0;
      return { ...at(distance), w: unit.w, h: unit.h, turned, angle };
    });
    let scale = 0;
    for (let i = 0; i < places.length; i += 1) {
      for (let j = i + 1; j < places.length; j += 1) {
        const [a, b] = [places[i], places[j]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        // 沿哪个方向分开都行，取放大得最少的那个。多留 1px：差不到半个单位的挪动会被当作没动。
        let need = Infinity;
        for (const degrees of [a.angle, a.angle + 90, b.angle, b.angle + 90]) {
          const radians = (degrees * Math.PI) / 180;
          const [nx, ny] = [Math.cos(radians), Math.sin(radians)];
          const apart = Math.abs(dx * nx + dy * ny);
          if (apart > 1e-9) need = Math.min(need, (reach(a.w, a.h, a.angle, nx, ny) + reach(b.w, b.h, b.angle, nx, ny) + Math.max(0, num(gap, 24)) + 1) / apart);
        }
        scale = Math.max(scale, need);
      }
    }
    if (!(scale * total <= 1e5)) throw new Error('曲线上有两个位置几乎重合（自己交叉或折返），摆不开：换一条曲线');
    const placed = places.map((place) => ({ x: place.x * scale - place.w / 2, y: place.y * scale - place.h / 2, w: place.w, h: place.h }));
    // 中心、左上角按画出来的样子（转过的取转过之后的外框）对齐，免得转起来的角戳到上面去。
    const now = union(placed.map((one, index) => extentOf(one, places[index].angle)));
    const old = union(all.map((unit) => (unit.ids.length === 1 ? extentOf(unit, angleOf(element(unit.ids[0]))) : unit)));
    const dx = anchor === 'center' ? old.x + old.w / 2 - (now.x + now.w / 2) : old.x - now.x;
    const dy = anchor === 'center' ? old.y + old.h / 2 - (now.y + now.h / 2) : old.y - now.y;
    const moves = arrange(all, (_, index) => ({ x: placed[index].x + dx, y: placed[index].y + dy }));
    return merge(moves, all.flatMap((unit, index) => (places[index].turned === null ? [] : update(unit.ids[0], { turn: places[index].turned || null }))));
  };

  // ---- 大小、颜色、文字 ----

  // 这个元素要改成这么大时，存下来是多大（整数，边界照白板的规整）。
  const sized = (data, w, h) => {
    const kept = rules.keptSize({ ...data, w, h });
    return { w: Math.round(kept.w), h: Math.round(kept.h) };
  };
  // 中心不动地缩放一个元素。文字元素改字号（和换行宽度）。改不了大小的（表格、小链接卡、计时器、笔画、箭头）不动。
  const resizeOne = (id, fx, fy) => {
    const data = need(id);
    if (data.type === 'text') {
      const factor = Math.sqrt(fx * fy);
      const before = textPx(data.size);
      const px = Math.round(clamp(before * factor, rules.TEXT_SIZE_PIXEL_RANGE.min, rules.TEXT_SIZE_PIXEL_RANGE.max));
      if (px === before) return [];
      const ratio = px / before;
      const now = boxOf(data, id);
      const patch = {
        size: rules.normalizeBoardTextSize(px),
        x: coordinate(data.x - (now.w * (ratio - 1)) / 2),
        y: coordinate(data.y - (now.h * (ratio - 1)) / 2),
      };
      if (data.wrap !== undefined) patch.wrap = Math.round(rules.keptWrap(data.wrap * ratio));
      return update(id, patch);
    }
    // 能缩放、自己又存着宽高的才改（表格、笔画的大小是从内容来的）。
    const { w: width, h: height } = rules.keptSize(data);
    if (width === undefined || !rules.isResizableElement(data)) return [];
    const { w, h } = sized(data, width * fx, height * fy);
    const dw = Math.abs(w - width) < 0.5 ? 0 : w - width;
    const dh = Math.abs(h - height) < 0.5 ? 0 : h - height;
    if (!dw && !dh) return [];
    return update(id, { ...(dw ? { w, x: coordinate(data.x - dw / 2) } : {}), ...(dh ? { h, y: coordinate(data.y - dh / 2) } : {}) });
  };
  /** 按中心缩放大小：factor 是倍数，或 { w, h }。 */
  const resize = (list, factor) => {
    const fx = num(isObject(factor) ? factor.w : factor, 1);
    const fy = num(isObject(factor) ? factor.h : factor, 1);
    return flat(list).flatMap((id) => resizeOne(id, fx, fy));
  };
  /**
   * 按主次给大小：list 从最主要排到最次要（一项也可以是几个同级的编号）。strength 0 到 1，0 是现在的样子；
   * 1 时最主要的变成 first 倍、最次要的变成 last 倍，中间的均匀过渡。各自原地缩放，不挪位置，可能压到邻居。
   */
  const emphasize = (list, strength, { first = 1.4, last = 0.85 } = {}) =>
    list.flatMap((entry, rank) => {
      const t = list.length > 1 ? rank / (list.length - 1) : 0;
      const factor = 1 + clamp(strength, 0, 1) * (lerp(first, last, t) - 1);
      return resize([entry], factor);
    });
  /** 改颜色。便签、形状、分区、表格用底色（yellow、peach、pink、green、blue、purple、white），文字、箭头、笔画用墨色（ink、terracotta、blue、green、purple），也可以是 #rrggbb。 */
  const recolor = (list, color) =>
    flat(list).flatMap((id) => {
      const { type } = need(id);
      const palette = FILLED.includes(type) ? rules.NOTE_COLORS : INKED.includes(type) ? rules.INK_COLOR_NAMES : null;
      if (!palette) return [];
      const hex = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
      if (!hex && !palette.includes(color)) throw new Error(`${id}（${type}）没有 ${color} 这种颜色（可用：${palette.join('、')}）`);
      return update(id, { color: hex ? color.toLowerCase() : color });
    });
  /** 改几个字段（合并补丁，null 删掉这个键）。 */
  const set = (id, patch) => update(id, patch);
  /** 换文字：{ 编号: 文字 }；箭头换的是标签。 */
  const texts = (byId) => Object.entries(byId).flatMap(([id, text]) => (need(id).type === 'arrow' ? update(id, { label: text || null }) : update(id, { text })));

  // ---- 随机 ----

  /** 带种子的随机数：random(seed) 回答一个函数，每次给 0（含）到 1（不含）。 */
  const random = (seed) => {
    let state = 2166136261;
    for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 16777619) >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /**
   * 从整齐到随意：按 amount（0 到 1）在现在的位置上加偏移和倾斜，同一个 seed 结果一样。
   * shift 是 amount 为 1 时每个方向最多偏多少（要小于间距的一半才不会撞），turn 是最多转几度。amount 0 是现在的样子。
   */
  const jitter = (list, { amount = 0, seed = 1, shift: distance = 10, turn = 4 } = {}) => {
    const strength = clamp(amount, 0, 1);
    const moves = new Map();
    const turns = [];
    for (const unit of units(list)) {
      const next = random(`${seed}/${unit.ids[0]}`);
      const dx = (next() * 2 - 1) * distance * strength;
      const dy = (next() * 2 - 1) * distance * strength;
      const degrees = (next() * 2 - 1) * turn * strength;
      for (const id of unit.ids) {
        moves.set(id, { dx, dy });
        const data = element(id);
        const rounded = Math.round(degrees);
        if (rounded === 0 || !rules.isRotatableElement(data)) continue;
        turns.push(...update(id, { turn: rules.normalizeTurnDegrees(num(data.turn, 0) + rounded) || null }));
      }
    }
    return merge(shift(moves), turns);
  };

  // ---- 组合 ----

  /** 把几组改动拼成一组：同一路径合成一条，后面的盖过前面的；和现状一样的字段去掉。 */
  const merge = (...groups) => {
    const byPath = new Map();
    for (const write of groups.flat()) {
      const old = byPath.get(write.path);
      if (!old || write.op === 'delete' || write.op === 'set') byPath.set(write.path, write);
      else if (old.op === 'delete') continue;
      else if (old.op === 'set') byPath.set(write.path, { ...old, data: mergePatch(old.data, write.patch) });
      else byPath.set(write.path, { ...old, patch: joinPatch(old.patch, write.patch) });
    }
    return [...byPath.values()].flatMap((write) => {
      if (write.op !== 'update') return [write];
      const data = read(docs, write.path);
      if (data === undefined) return [write];
      const patch = differing(data, write.patch);
      return Object.keys(patch).length > 0 ? [{ ...write, patch }] : [];
    });
  };
  /**
   * 套上 writes 之后的样子上的 kit（位置、大小、角度已经照保存的规则收过，和写进文件后的一样）：先改大小再排布时用，例如
   * const sized = kit.resize(cards, 1.2); return kit.merge(sized, kit.after(sized).row(cards, { gap: 24 }));
   */
  const after = (writes, carries) => {
    const next = Object.fromEntries(paths().map((path) => [path, read(docs, path)]));
    const sizes = Object.fromEntries(boxes instanceof Map ? boxes : Object.entries(boxes));
    for (const write of writes) {
      const old = next[write.path];
      if (write.op === 'delete') delete next[write.path];
      else next[write.path] = write.op === 'set' ? write.data : mergePatch(old, write.patch);
      if (!write.path.startsWith(PREFIX) || !next[write.path]) continue;
      const now = (next[write.path] = rules.keptFrame(next[write.path]));
      const id = write.path.slice(PREFIX.length);
      // 已经画出来量过了（面板查毛病时给，lib/formats/board-troubles.mjs）：照量的。
      if (artifact?.drawn?.[id]) {
        sizes[id] = artifact.drawn[id];
        continue;
      }
      if (!old) continue;
      // 大小或文字变了的元素，量过的大小跟着换算或作废。
      const seen = measured(id);
      if (!seen || ['w', 'h', 'size', 'text', 'wrap', 'rows', 'cols'].every((key) => same(old[key], now[key]))) continue;
      delete sizes[id];
      delete sizes[write.path];
      if (old.type === 'text' && old.text === now.text) {
        const ratio = textPx(now.size) / textPx(old.size);
        sizes[id] = { ...seen, w: seen.w * ratio, h: seen.h * ratio };
      }
    }
    return boardKit({ docs: next, boxes: sizes, carries, rules, tableSizes });
  };
  /**
   * 让分区跟着里面的元素变大变小：按现在四边和内容的距离，回答套上 writes 之后分区该有的位置和大小。
   * 用法：const moves = kit.row(cards, { gap }); return kit.merge(moves, kit.refit('s1', moves));
   */
  const refit = (containerId, writes) => {
    const inner = members(containerId);
    if (inner.length === 0) return [];
    const data = need(containerId);
    const frame = boxOf(data, containerId);
    const before = union(inner.map((id) => extentOf(box(id), angleOf(element(id)))));
    const next = after(writes);
    const now = union(inner.map((id) => extentOf(next.box(id), angleOf(next.element(id)))));
    const left = now.x - (before.x - frame.x);
    const top = now.y - (before.y - frame.y);
    const right = now.x + now.w + (frame.x + frame.w - before.x - before.w);
    const bottom = now.y + now.h + (frame.y + frame.h - before.y - before.h);
    const current = next.box(containerId);
    const patch = {};
    const differs = (a, b) => Math.abs(a - b) >= 0.5;
    if (differs(left, current.x)) patch.x = coordinate(left);
    if (differs(top, current.y)) patch.y = coordinate(top);
    const { w, h } = sized(data, right - left, bottom - top);
    if (differs(right - left, current.w)) patch.w = w;
    if (differs(bottom - top, current.h)) patch.h = h;
    return next.set(containerId, patch);
  };

  // ---- 走到一半 ----

  // 一个字段从 from 走到 to 的 t 成。undefined 是没有这个字段。
  const between = (key, from, to, t) => {
    const late = t > 0.5;
    if (key === 'turn') {
      const start = num(from, 0);
      const step = ((((num(to, 0) - start + 180) % 360) + 360) % 360) - 180;
      return rules.normalizeTurnDegrees(start + step * t) || undefined;
    }
    if (key === 'tilt') return round(lerp(num(from, 0), num(to, 0), t));
    if (key === 'size' && from !== undefined && to !== undefined) {
      const px = Math.round(lerp(textPx(from), textPx(to), t));
      if (px === textPx(from)) return from;
      return rules.normalizeBoardTextSize(px);
    }
    if (typeof from === 'number' && typeof to === 'number') return key === 'w' || key === 'h' || key === 'wrap' ? Math.round(lerp(from, to, t)) : round(lerp(from, to, t));
    if (Array.isArray(from) && Array.isArray(to) && from.length === to.length && from.every((one, index) => typeof one === 'number' || same(one, to[index]))) {
      return from.map((one, index) => (typeof one === 'number' && typeof to[index] === 'number' ? round(lerp(one, to[index], t)) : one));
    }
    if (isObject(from) && isObject(to)) return Object.fromEntries([...new Set([...Object.keys(from), ...Object.keys(to)])].map((name) => [name, between(name, from[name], to[name], t)]).filter(([, value]) => value !== undefined));
    return late ? to : from;
  };
  /**
   * 从现在的样子往「writes 之后的样子」走 t 成（0 到 1）。0 时一点不变，1 时就是 writes；
   * 位置、大小、角度、字号按比例过渡，颜色、文字这类过半才换，新加和删掉的元素过半才出现、消失。
   */
  const toward = (writes, t) => {
    const amount = clamp(t, 0, 1);
    if (amount <= 0) return [];
    const target = merge(writes);
    if (amount >= 1) return target;
    return target.flatMap((write) => {
      const old = read(docs, write.path);
      if (write.op === 'delete' || old === undefined) return amount > 0.5 ? [write] : [];
      const goal = write.op === 'set' ? write.data : mergePatch(old, write.patch);
      if (!write.path.startsWith(PREFIX) || old.type !== goal.type) return amount > 0.5 ? [write] : [];
      const patch = {};
      for (const key of new Set([...Object.keys(old), ...Object.keys(goal)])) {
        if (same(old[key], goal[key])) continue;
        const value = between(key, old[key], goal[key], amount);
        if (!same(value, old[key])) patch[key] = value === undefined ? null : value;
      }
      return Object.keys(patch).length > 0 ? [{ op: 'update', path: write.path, patch }] : [];
    });
  };

  // ---- 压没压、腾地方 ----

  // 参与比对的一块：便签按量出来的高度，转过的带角度。`state` 是要查的那个样子（现在的，或套上改动之后的）。
  const piece = (state, id) => {
    const data = state.element(id);
    return { id, data, rect: state.box(id), angle: angleOf(data) };
  };
  // 分区带标题时，标题那一条也算它占的地方。
  const titled = (one) => (one.data.type === 'container' && one.data.text ? { ...one, rect: { ...one.rect, y: one.rect.y - TITLE_BAND, h: one.rect.h + TITLE_BAND } } : one);
  const differs = (a, b, keys) => keys.some((key) => Math.abs(a[key] - b[key]) >= 0.5);
  // 原来不在里面、自己也没挪，是外面那个变大或挪过来把它吞进去的：这不算「本来就在里面」。
  const swallowed = (outer, inner) => {
    const [was, held] = [element(outer.id), element(inner.id)];
    if (!was || !held || !differs(box(outer.id), outer.rect, ['x', 'y', 'w', 'h']) || differs(box(inner.id), inner.rect, ['x', 'y'])) return false;
    return was.type === 'container' ? !inside(boxOf(was, outer.id), held, inner.id) : !covers(piece(here, outer.id), piece(here, inner.id));
  };
  // 垫底的牌子：画在下面、明显比上面大的形状或图片。一样大的叠在一起是压住了。
  const backs = (below, above) => (below.data.type === 'shape' || below.data.type === 'image') && below.rect.w * below.rect.h >= above.rect.w * above.rect.h * 1.2 && covers(below, above) && !swallowed(below, above);
  const holds = (container, one) => container.data.type === 'container' && covers(container, one) && !swallowed(container, one);
  const pairDepth = (below, above) => {
    if (below.data.type === 'sticker' && below.data.on?.[0] === above.id) return 0;
    if (above.data.type === 'sticker' && above.data.on?.[0] === below.id) return 0;
    if (holds(below, above) || holds(above, below) || backs(below, above)) return 0;
    return depthOf(titled(below), titled(above));
  };
  const here = { element, box };
  /**
   * 哪几对压住了：回答 [{ a, b, depth }]（depth 是压进去多少像素，深的在前），算上转过的角度。
   * list 不给就查全部（箭头除外）；writes 给了就查套上之后的样子。
   * 不算：本来就在分区里的元素、垫在下面明显更大的形状或图片、贴纸和它贴着的元素。
   */
  const overlaps = (list, writes) => {
    if (Array.isArray(list) && (list.length === 0 || list[0]?.op !== undefined)) return overlaps(undefined, list.length === 0 ? writes : list);
    const state = writes !== undefined && writes.length > 0 ? after(writes) : { element, box, ids };
    const wanted = list === undefined || list === null ? null : new Set(flat(list).map((id) => (state.element(id) ? id : need(id))));
    const pieces = state.ids((data, id) => data.type !== 'arrow' && (wanted === null || wanted.has(id))).map((id) => piece(state, id));
    // 外框都不碰的不用细算：板子大时几乎都是。
    const frames = pieces.map((one) => extentOf(titled(one).rect, one.angle));
    const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    const found = [];
    for (let i = 0; i < pieces.length; i += 1) {
      for (let j = i + 1; j < pieces.length; j += 1) {
        if (apart(frames[i], frames[j])) continue;
        const depth = pairDepth(pieces[i], pieces[j]);
        if (depth > 0.5) found.push({ a: pieces[i].id, b: pieces[j].id, depth: round(depth) });
      }
    }
    return found.sort((one, other) => other.depth - one.depth);
  };

  /**
   * 元素或分区变大、挪到别处之后，把被挤到的下面和右边的内容推开（左上角没挪的才会被推，换了字的也算）。回答 writes 加上推开的改动（直接当结果交出去就行）。
   * 装不下里面东西的分区自动撑开（只撑不缩，要缩用 refit）；被推的内容之间相对位置不变。原来挨着的保持原来的距离，原来离得远的够得开（gap，默认 48）就不动。
   * 只往下、往右推；新加的元素不算「变大」，箭头不用管。
   */
  const makeRoom = (writes, { gap = 48 } = {}) => {
    let all = merge(writes);
    if (all.length === 0) return [];
    const sections = ids('container')
      .map((id) => ({ id, area: boxOf(element(id), id), inner: members(id) }))
      .sort((a, b) => a.area.w * a.area.h - b.area.w * b.area.h);
    const parent = new Map();
    for (const section of sections) for (const id of section.inner) if (!parent.has(id)) parent.set(id, section.id);
    // 推开分区时带谁：原来的成员，加上改动里新增或挪过的。只是撑大后才盖住的不带走，不然它跟着一起跑。
    const moved = after(all);
    const untouched = new Set(ids().filter((id) => moved.element(id) !== undefined && !differs(box(id), moved.box(id), ['x', 'y'])));
    const originals = new Map(sections.map((section) => [section.id, new Set(section.inner)]));
    const drawn = new Map(moved.ids().map((id, order) => [id, order])); // 绘制顺序，腾地方时不变
    const carries = (section, id) => !untouched.has(id) || originals.get(section)?.has(id) === true;
    const stuck = (id) => element(id).type === 'sticker' && element(element(id).on?.[0] ?? '') !== undefined;
    const spot = (kit, id) => {
      const data = kit.element(id);
      const rect = extentOf(kit.box(id), angleOf(data));
      return data.type === 'container' && data.text ? { ...rect, y: rect.y - TITLE_BAND, h: rect.h + TITLE_BAND } : rect;
    };
    const overlapsOn = (a, b, axis, size) => a[axis] < b[axis] + b[size] - 0.5 && b[axis] < a[axis] + a[size] - 0.5;
    // 挪过来的算进了它里面、不用它让的：推分区时会跟着分区走的（让了也是白让），或者整个落在垫在下面、明显更大的形状、图片上
    //（画在上面的会把它盖住，照样要让；和 overlaps 的口径一样）。
    const receiver = (outer, there, state) => {
      const { type } = element(outer);
      if (type === 'container') {
        const held = new Set(state.members(outer).filter((id) => carries(outer, id)));
        return (grown) => held.has(grown.id);
      }
      if (type !== 'shape' && type !== 'image') return () => false;
      return (grown, rect) => drawn.get(outer) < drawn.get(grown.id) && rect.x >= there.x - 0.5 && rect.y >= there.y - 0.5
        && rect.x + rect.w <= there.x + there.w + 0.5 && rect.y + rect.h <= there.y + there.h + 0.5 && there.w * there.h >= rect.w * rect.h * 1.2;
    };
    // 推不动的：锁着的，和里面有锁着的分区（推走分区，锁着的留在原地，就到外面去了）。
    const fixed = (id) => element(id).locked === true || (originals.get(id) !== undefined && [...originals.get(id)].some((one) => element(one)?.locked === true));
    // 锁着的推不动：压到它的从右边或下面（近的那头）让过去，排在后面的一起挪同样多，所以没锁的之间不会因此压上。
    // 每一对最多让一回（只往右、往下），一定停得下来。回答各挪多少。
    const around = (walls, free, lies) => {
      const hits = (a, b) => overlapsOn(a, b, 'x', 'w') && overlapsOn(a, b, 'y', 'h');
      const all = free.map((one) => ({ ...one, from: one.now }));
      const hit = () => {
        for (const wall of walls) for (const one of all) if (hits(one.now, wall.now) && !hits(one.old, wall.old) && !lies(wall, one)) return [wall.now, one.now];
        return null;
      };
      for (let found = hit(); found; found = hit()) {
        const [wall, at] = found;
        const past = { x: wall.x + wall.w + Math.min(24, gap) - at.x, y: wall.y + wall.h + Math.min(24, gap) - at.y };
        const axis = past.x <= past.y ? 'x' : 'y';
        for (const one of all) if (one.now[axis] >= at[axis] - 0.5) one.now = { ...one.now, [axis]: one.now[axis] + past[axis] };
      }
      return all.map(({ id, now, from }) => ({ id, x: now.x - from.x, y: now.y - from.y })).filter(({ x, y }) => x || y);
    };
    // 分区装不下里面的东西了才撑开（不缩）：超出的那一边留白按原来的，最多 gap。
    const grow = (id, state) => {
      const inner = members(id).filter((one) => state.element(one) !== undefined);
      if (inner.length === 0) return [];
      const extent = (kit, one) => extentOf(kit.box(one), angleOf(kit.element(one)));
      const [was, now, frame, current] = [union(inner.map((one) => extent(here, one))), union(inner.map((one) => extent(state, one))), box(id), state.box(id)];
      const room = (pad) => Math.min(Math.max(0, pad), gap);
      const side = (low, size) => {
        const [before, after] = [room(was[low] - frame[low]), room(frame[low] + frame[size] - was[low] - was[size])];
        const start = now[low] < current[low] - 0.5 ? now[low] - before : current[low];
        const end = now[low] + now[size] > current[low] + current[size] + 0.5 ? now[low] + now[size] + after : current[low] + current[size];
        return { [low]: coordinate(start), [size]: end - start };
      };
      const [across, down] = [side('x', 'w'), side('y', 'h')];
      return state.set(id, { ...across, ...down, ...sized(element(id), across.w, down.h) });
    };
    // 从最小的分区起，最后是最外层。
    for (const level of [...sections.map((section) => section.id), null]) {
      let state = after(all, carries);
      const items = ids((data, id) => data.type !== 'arrow' && (parent.get(id) ?? null) === level && !stuck(id))
        .filter((id) => state.element(id) !== undefined)
        .map((id) => ({ id, old: spot(here, id), now: spot(state, id) }));
      // 外框变了的会挤到别人；左上角没挪的可以被推（换了字、变大了的也算，它自己没要挪地方）。
      const changed = items.filter(({ old, now }) => ['x', 'y', 'w', 'h'].some((key) => Math.abs(old[key] - now[key]) >= 0.5));
      const stays = items.filter(({ id, old, now }) => !fixed(id) && Math.abs(old.x - now.x) < 0.5 && Math.abs(old.y - now.y) < 0.5);
      if (changed.length > 0 && stays.length > 0) {
        // 一个方向上从前往后算一遍：谁压过来了、要让多少；位置靠后的至少让得一样多，没动过的之间先后和间距就都不变。
        const offsets = (axis, size, cross, crossSize, base, skip) => {
          const result = new Map();
          // 已经决定要让开的，按让开之后的位置算它压到谁。
          const at = (item) => ({ ...base(item), [axis]: base(item)[axis] + (result.get(item.id) ?? 0) });
          let running = 0;
          for (const other of [...stays].sort((a, b) => a.old[axis] - b.old[axis])) {
            const there = base(other);
            const receives = receiver(other.id, there, state);
            const facing = changed.filter((grown) => grown !== other && !skip(other, grown) && !receives(grown, at(grown)) && overlapsOn(at(grown), there, cross, crossSize));
            const distanceTo = (grown) => other.old[axis] - (grown.old[axis] + grown.old[size]);
            const past = (grown, spacing) => at(grown)[axis] + at(grown)[size] + spacing - there[axis];
            // 原来就在它后面：保持原来的距离（最多 gap）。
            const kept = (grown) => past(grown, Math.min(Math.max(0, distanceTo(grown)), gap));
            for (const grown of facing) {
              const from = at(grown);
              if (from[axis] > there[axis] + 0.5) continue;
              if (distanceTo(grown) >= -1) running = Math.max(running, kept(grown));
              // 原来不在、现在挤到一起了：隔开一点。
              else if (overlapsOn(from, there, axis, size) && !overlapsOn(grown.old, other.old, axis, size)) running = Math.max(running, past(grown, Math.min(24, gap)));
            }
            // 原来在它前面、挪到了它原来位置之后的：让开一段又撞上（或本来就落在它身上），接着让过去。
            const behind = facing.filter((grown) => distanceTo(grown) >= -1);
            const collides = (grown) => overlapsOn(at(grown), { ...there, [axis]: there[axis] + running }, axis, size);
            for (let hit = behind.find(collides); hit; hit = behind.find(collides)) running = kept(hit);
            result.set(other.id, running > 0.5 ? running : 0);
          }
          return result;
        };
        const down = offsets('y', 'h', 'x', 'w', (item) => item.now, () => false);
        const lowered = (item) => ({ ...item.now, y: item.now.y + (down.get(item.id) ?? 0) });
        const right = offsets('x', 'w', 'y', 'h', lowered, (other, grown) => other.old.y >= grown.old.y + grown.old.h - 1);
        // 一次挪完：一个一个挪的话，元素一多就超时了。
        const moves = stays.filter(({ id }) => down.get(id) || right.get(id)).map(({ id }) => {
          const at = state.box(id);
          return [id, { x: at.x + (right.get(id) ?? 0), y: at.y + (down.get(id) ?? 0) }];
        });
        if (moves.length > 0) all = merge(all, state.moveTo(Object.fromEntries(moves)));
        state = after(all, carries);
      }
      const walls = changed.length > 0 ? items.filter(({ id }) => fixed(id)).map(({ id, old }) => ({ id, old, now: element(id).locked === true ? old : spot(state, id) })) : [];
      if (walls.length > 0) {
        const moves = around(walls, items.filter((item) => !fixed(item.id)).map(({ id, old }) => ({ id, old, now: spot(state, id) })), (wall, one) => receiver(wall.id, wall.now, state)(one, one.now));
        if (moves.length > 0) all = merge(all, state.moveTo(Object.fromEntries(moves.map(({ id, x, y }) => [id, { x: state.box(id).x + x, y: state.box(id).y + y }]))));
        state = after(all, carries);
      }
      if (level !== null && changed.length > 0) all = merge(all, grow(level, state));
    }
    return all;
  };

  return {
    // 读
    element,
    ids,
    box,
    bounds,
    members,
    // 排布
    row,
    column,
    grid,
    spread,
    align,
    scalePositions,
    moveTo,
    moveBy,
    along,
    circle,
    arch,
    wave,
    // 腾地方、查重叠
    makeRoom,
    overlaps,
    // 大小、颜色、文字
    resize,
    emphasize,
    recolor,
    set,
    texts,
    // 随机、插值
    random,
    jitter,
    lerp,
    clamp,
    pick: (t, list) => list[Math.round(clamp(t, 0, 1) * (list.length - 1))],
    // 组合
    merge,
    after,
    refit,
    toward,
  };
}
boardKit.uses = { boardRules };
