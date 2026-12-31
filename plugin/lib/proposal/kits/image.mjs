// 图片面板的现成算法（docs/runtime.md 第 4.2 节的 kit）。坐标、项的写法照图层文档（lib/image/doc.mjs）。
// imageKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面只能引用 imageKit.uses 里写着的（文件末尾）。
// 给数的（at、box、moveBy 的多少）一律是原图坐标；说方向、说边的（align、spread）照裁过、转过以后眼前的样子算。换算只问 image/frame.mjs。
import { KIT, insideOf, offsetOnPaper, offsetOnPlane, planeOf, spelled, tilted, visibleOf } from '../../image/frame.mjs';

export function imageKit(artifact) {
  const docs = artifact?.docs ?? {};
  const read = (id) => (docs instanceof Map ? docs.get(`layers/${id}`) : docs[`layers/${id}`]);
  const layerOf = (id) => {
    const layer = read(id);
    if (!layer) throw new Error(`没有图层 ${id}`);
    return layer;
  };
  /** 一层里的一项：`text.size`、`adjust.light`、`at`、`opacity` 这样写；没有是 undefined。 */
  const get = (id, item) => item.split('.').reduce((one, key) => one?.[key], layerOf(id));
  // 调色后加的几样只有一种写法：是 0 的不写；一种颜色是一整项，三个数写齐，三个都是 0 的不写（doc.mjs 的 plainAdjust）。
  // 一种颜色只交拨了的那几个数，拨回 0 的也照交：几颗旋钮各管一个数，拼齐了才知道是不是都回到 0。补齐、去掉在交回时一起做（tidy）。
  const LATER = ['shadows', 'highlights', 'vibrance'], NONE = { hue: 0, saturation: 0, lightness: 0 }, COLOURS = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
  /** 写成这样以后这一项是什么样，用来比改没改。 */
  const plain = (id, item, value) => {
    const [name, key, inner] = item.split('.');
    if (name !== 'adjust' || get(id, 'adjust')?.type !== 'tone') return value;
    if (COLOURS.includes(key) && inner !== undefined) throw new Error(`一种颜色是一整项，整个写 adjust.${key}：{ hue, saturation, lightness }`);
    if (LATER.includes(key)) return value === 0 ? null : value;
    if (!COLOURS.includes(key) || !isObject(value)) return value;
    const now = get(id, item), whole = { ...NONE, ...now, ...value };
    return Object.keys(whole).every((one) => whole[one] === 0) ? null : whole;
  };
  /** 改一层里的几项：和现在一样的不写，null 是去掉这一项。 */
  const set = (id, items) => {
    const patch = {};
    for (const [item, given] of Object.entries(items)) {
      const next = plain(id, item, given);
      if (same(get(id, item) ?? null, next)) continue;
      const keys = item.split('.');
      const last = keys.pop();
      keys.reduce((one, key) => (one[key] ??= {}), patch)[last] = isObject(given) ? given : next;
    }
    return Object.keys(patch).length > 0 ? [{ op: 'update', path: `layers/${id}`, patch }] : [];
  };

  // ---- 小工具 ----
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const lerp = (from, to, t) => from + (to - from) * t;
  const cents = (value) => Math.round(value * 100) / 100 + 0;
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  // 键的先后不算不一样。
  const same = (a, b) => a === b || (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null && Array.isArray(a) === Array.isArray(b)
    && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => Object.hasOwn(b, key) && same(a[key], b[key])));
  const number = (value, what) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what}要是一个数，现在是 ${JSON.stringify(value)}`);
    return value;
  };
  const listOf = (list) => [...new Set(Array.isArray(list) ? list : [list])];
  const entries = () => (docs instanceof Map ? [...docs] : Object.entries(docs));

  // ---- 读 ----
  /** 各层的编号，从下到上；给了种类就只要那几种：ids('text', 'picture')。 */
  const ids = (...kinds) => {
    const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return entries().filter(([path, data]) => path.startsWith('layers/') && data && (kinds.length === 0 || kinds.includes(data.kind)))
      .sort(([p, a], [q, b]) => (b.kind === 'photo') - (a.kind === 'photo') || order(a.place.ord, b.place.ord) || order(p, q))
      .map(([path]) => path.slice(7));
  };
  /** 圈了一块的调色层；给了编号就只要圈着那一层的。 */
  const spots = (id) => ids('adjust').filter((one) => layerOf(one).area && (id === undefined || layerOf(one).area.about.some(({ layer }) => layer === id)));
  const readPath = (path) => (docs instanceof Map ? docs.get(path) : docs[path]);
  const canvas = () => {
    const { w, h } = readPath('canvas') ?? {};
    return { x: 0, y: 0, w, h };
  };
  // 字没量过时估的框。全角算一个字宽；西文按宽窄分三档，和真画出来的差一成上下。
  const widthOf = (char) => (char.codePointAt(0) > 0x2e7f ? 1 : char === ' ' ? 0.24 : /[MWmw%@]/.test(char) ? 0.88 : /[A-Z0-9]/.test(char) ? 0.62 : 0.5);
  const guess = ({ at: [x, y], text: { t, size, align, line } }) => {
    const rows = t.split('\n');
    const w = Math.max(...rows.map((row) => [...row].reduce((sum, char) => sum + widthOf(char), 0))) * size;
    return { x: x - (align === 'left' ? 0 : align === 'right' ? w : w / 2), y: y - size * 0.86, w, h: Math.round((rows.length - 1) * size * line) + size * 0.95 };
  };
  /** 一层占的框 { x, y, w, h }，画布像素。字用页面量过的（artifact.boxes），没有就估；不算光晕。 */
  const box = (id) => {
    const layer = layerOf(id);
    if (layer.kind === 'picture') return { x: layer.at[0], y: layer.at[1], w: layer.size[0], h: layer.size[1] };
    if (layer.kind === 'photo') return canvas();
    if (layer.kind !== 'text') throw new Error(`「${layer.name}」是调色，没有自己的位置`);
    const { boxes } = artifact;
    return (boxes instanceof Map ? boxes.get(id) : boxes?.[id]) ?? guess(layer);
  };
  const union = (all) => {
    const x = Math.min(...all.map((one) => one.x)), y = Math.min(...all.map((one) => one.y));
    return { x, y, w: Math.max(...all.map((one) => one.x + one.w)) - x, h: Math.max(...all.map((one) => one.y + one.h)) - y };
  };
  // 眼前的样子：现算一次，记着。
  let plane;
  const planeNow = () => (plane ??= planeOf(canvas(), readPath('frame')));
  const tooFar = (id) => new Error(`「${layerOf(id).name}」放不到那儿：离照片太远`);
  /** 一层眼前占的框，在平面上。原图是照片露着的那一块，空着的不算。 */
  const seen = (id) => {
    if (layerOf(id).kind === 'photo') {
      const ring = visibleOf(canvas(), planeNow());
      if (ring.length === 0) throw new Error('裁完一点照片都没有，没法照着原图对齐');
      return union(ring.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
    }
    const one = box(id), by = offsetOnPlane(planeNow(), [one.x, one.y, one.w, one.h]);
    if (!by) throw tooFar(id);
    return { ...one, x: one.x + by[0], y: one.y + by[1] };
  };
  // 挪得动的：小图和字。调色跳过，它圈着谁就跟着谁走。
  const movable = (list) => listOf(list).filter((id) => {
    const { kind } = layerOf(id);
    if (kind === 'photo') throw new Error('原图挪不了');
    return kind !== 'adjust';
  });
  /** 几层合起来的框；一样能量的都没有时回 null。 */
  const bounds = (list) => {
    const all = listOf(list).filter((id) => layerOf(id).kind !== 'adjust').map(box);
    return all.length > 0 ? union(all) : null;
  };

  // ---- 颜色 ----
  const rgb = (color) => {
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`颜色要写成 #rrggbb，现在是 ${JSON.stringify(color)}`);
    return [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  };
  const hexOf = (channels) => `#${channels.map((one) => clamp(Math.round(one), 0, 255).toString(16).padStart(2, '0')).join('')}`;
  /** '#rrggbb' → { h: 0～360, s: 0～1, l: 0～1 }。 */
  const hsl = (color) => {
    const [r, g, b] = rgb(color).map((one) => one / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b), l = max - d / 2;
    if (d === 0) return { h: 0, s: 0, l };
    const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: d / (1 - Math.abs(2 * l - 1)), l };
  };
  /** { h, s, l } → '#rrggbb'；h 绕圈，s、l 夹在 0～1。 */
  const hex = ({ h, s, l }) => {
    const light = clamp(number(l, 'l '), 0, 1), reach = clamp(number(s, 's '), 0, 1) * Math.min(light, 1 - light), turn = ((number(h, 'h ') % 360) + 360) % 360;
    return hexOf([0, 8, 4].map((n) => {
      const k = (n + turn / 30) % 12;
      return (light - reach * clamp(Math.min(k - 3, 9 - k), -1, 1)) * 255;
    }));
  };
  /** 在一个颜色上加一点：shift('#336699', { h: 20, s: 0.1, l: -0.05 })。 */
  const shift = (color, { h = 0, s = 0, l = 0 } = {}) => {
    const was = hsl(color);
    return hex({ h: was.h + h, s: was.s + s, l: was.l + l });
  };
  /** 从 from 走到 to 的 t 成。 */
  const mix = (from, to, t) => {
    const end = rgb(to);
    return hexOf(rgb(from).map((one, i) => lerp(one, end[i], clamp(t, 0, 1))));
  };
  /** 两个颜色的对比度，1～21。 */
  const contrast = (one, other) => {
    const [a, b] = [one, other].map((color) => {
      const [r, g, b] = rgb(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
    });
    return Math.max(a, b) / Math.min(a, b);
  };

  // ---- 改样子 ----
  /** 换字色。to 是颜色，或 (现在的颜色, 编号) => 颜色；glow: true 连光晕一起换。 */
  const recolor = (list, to, { glow = false } = {}) => listOf(list).flatMap((id) => {
    const layer = layerOf(id);
    if (layer.kind !== 'text') throw new Error(`「${layer.name}」不是字，换不了颜色`);
    const next = (color) => hexOf(rgb(typeof to === 'function' ? to(color, id) : to));
    return set(id, { 'text.color': next(layer.text.color), ...(glow && layer.glow ? { 'glow.color': next(layer.glow.color) } : {}) });
  });
  /** 不透明度，0～1。没写过的就是 1，拨在 1 上不算改。 */
  const fade = (list, value) => listOf(list).flatMap((id) => {
    if (layerOf(id).kind === 'photo') throw new Error('原图改不了不透明度');
    const next = cents(clamp(number(value, '不透明度'), 0, 1));
    return next === (layerOf(id).opacity ?? 1) ? [] : set(id, { opacity: next });
  });
  /** 显示或藏起来。 */
  const show = (list, on) => listOf(list).flatMap((id) => set(id, { hidden: on ? null : true }));
  const PERCENT = [-100, 100];
  const KNOBS = {
    tone: { light: PERCENT, contrast: PERCENT, warm: PERCENT, saturation: PERCENT, shadows: PERCENT, highlights: PERCENT, vibrance: PERCENT },
    'brightness/contrast': { brightness: PERCENT, contrast: PERCENT },
    'white balance': { warm: PERCENT, tint: PERCENT },
    'hue/saturation': { hue: [-180, 180], saturation: PERCENT, lightness: PERCENT },
    levels: { black: [0, 254], white: [1, 255], outBlack: [0, 255], outWhite: [0, 255] },
    curves: { rgb: null, red: null, green: null, blue: null },
  };
  const colour = (key, value) => {
    if (!isObject(value)) throw new Error(`${key} 要写成 { hue, saturation, lightness }，写要拨的那几个就行`);
    const odd = Object.keys(value).find((one) => !Object.hasOwn(NONE, one));
    if (odd !== undefined) throw new Error(`${key} 没有 ${odd} 这一项`);
    return Object.fromEntries(Object.entries(value).map(([one, v]) => [one, clamp(number(v, `${key} 的 ${one} `), ...KNOBS['hue/saturation'][one]) + 0]));
  };
  /**
   * 拨一层已有的调色，整张的、圈了一块的都行：adjust('spot-1', { light: 20, warm: -5, feather: 60 })。
   * 收这一种调色自己的几项，圈了一块的另收 feather、invert（true 是只调圈外面）；超出范围的夹进来。曲线给一串 [进, 出]。
   * tone 另收六种颜色：adjust('tone', { greens: { saturation: 20 } })，没写的数照现在的，null 是整个去掉。
   */
  const adjust = (id, values) => {
    const layer = layerOf(id);
    if (layer.kind !== 'adjust') throw new Error(`「${layer.name}」不是调色层`);
    const now = layer.adjust, knobs = KNOBS[now.type] ?? {}, items = {};
    for (const [key, value] of Object.entries(values)) {
      if (key === 'feather' && layer.area) items['area.feather'] = Math.round(clamp(number(value, '羽化'), 0, 500));
      else if (key === 'invert' && layer.area) items['area.invert'] = value === true ? true : null;
      else if (now.type === 'tone' && COLOURS.includes(key)) items[`adjust.${key}`] = value === null ? null : colour(key, value);
      else if (!Object.hasOwn(knobs, key)) throw new Error(`「${layer.name}」（${now.type}）没有 ${key} 这一项`);
      else if (now.type === 'curves') {
        const points = value.map((point) => point.map((v) => Math.round(clamp(number(v, '曲线的点'), 0, 255))));
        if (points.length < 2 || points.length > 16 || points.some(([x], i) => i > 0 && x <= points[i - 1][0])) throw new Error('曲线要 2～16 个点，「进」一个比一个大');
        items[`adjust.${key}`] = points;
      } else {
        const next = clamp(number(value, `${key} `), ...knobs[key]) + 0;
        if (next !== (now[key] ?? 0)) items[`adjust.${key}`] = now.type === 'levels' ? Math.round(next) : next;
      }
    }
    // 黑场要比白场小：拨过头了停在差一的地方，两样都拨了就让白场。
    const black = items['adjust.black'] ?? now.black, white = items['adjust.white'] ?? now.white;
    if (black >= white) {
      if (values.black === undefined) items['adjust.white'] = black + 1;
      else if (values.white === undefined) items['adjust.black'] = white - 1;
      else Object.assign(items, { 'adjust.black': black, 'adjust.white': black + 1 });
    }
    return set(id, items);
  };

  // ---- 裁剪 ----
  const CROP = { box: ['at', 'size', 'tilt', 'quad'], pose: ['turn', 'mirror'], pad: null, round: null, size: ['w', 'h'], fill: null };
  /**
   * 裁剪那一份。不给就是读，没裁过的回 {}；给了就是改：frame({ box, size: null })，写了的那几项整个换，null 是去掉那一项。
   * 框里只写 quad 的，是拉正以后整张。一项里没给的写成 null：几次的改动拼起来，不会留下前一次的 quad、mirror。
   */
  const frame = (items) => {
    const now = readPath('frame') ?? {};
    if (items === undefined) return now;
    const patch = {};
    for (const [item, given] of Object.entries(items)) {
      if (!Object.hasOwn(CROP, item)) throw new Error(`裁剪没有 ${item} 这一项`);
      if (given === undefined) throw new Error(`裁剪的 ${item} 没有给数`);
      const value = item === 'box' && isObject(given) ? spelled(canvas(), given) : given;
      const whole = CROP[item] && isObject(value) ? { ...Object.fromEntries(CROP[item].map((key) => [key, null])), ...value } : value;
      if (!same(patched({}, { [item]: whole })[item] ?? null, now[item] ?? null)) patch[item] = whole;
    }
    return Object.keys(patch).length > 0 ? [{ op: 'update', path: 'frame', patch }] : [];
  };
  // 收不成的抛错，不回 null：null 接着给 frame({ box }) 就把框去掉了。
  const fits = (box, what) => {
    if (!box) throw new Error(`${what}，框里放不下照片`);
    return box;
  };
  /** 一个框往里收到不露空：正中不动，长宽比不变；本来就不露的原样回。 */
  const inside = (one) => fits(insideOf(canvas(), one), '收到不露空');
  /** 现在的框（没裁过是整张）摆到 `degrees` 度，收到不露空：frame({ box: tiltTo(3) })。原来就伸出照片的、四边加过边的只换角度。 */
  const tiltTo = (degrees) => {
    const to = Math.round(clamp(number(degrees, '角度'), -45, 45) * 10) / 10 + 0;
    return fits(tilted(canvas(), frame(), to), `转到 ${to} 度`);
  };

  // ---- 挪 ----
  const nudge = (id, dx, dy) => set(id, { at: layerOf(id).at.map((v, i) => clamp(Math.round(v + [dx, dy][i]), -200_000, 200_000) + 0) });
  /** 几层一起挪，彼此的距离不变。圈在它们身上的调色自己跟着，不用写进来。 */
  const moveBy = (list, dx = 0, dy = 0) => movable(list).flatMap((id) => nudge(id, number(dx, 'dx '), number(dy, 'dy ')));
  const EDGES = { left: ['x', 'w', 0], hcenter: ['x', 'w', 0.5], right: ['x', 'w', 1], top: ['y', 'h', 0], vcenter: ['y', 'h', 0.5], bottom: ['y', 'h', 1] };
  /** 在眼前横着、竖着挪 d。没歪没转没拉正的，眼前和原图上差的一样多，直接加；别的换回原图，没挪得更准就不动。 */
  const along = (axis, id, d) => {
    if (planeNow().key === null) return axis === 'x' ? nudge(id, d, 0) : nudge(id, 0, d);
    const { x, y, w, h } = box(id), was = seen(id), goal = was[axis] + d;
    const by = offsetOnPaper(planeNow(), [x, y, w, h], axis === 'x' ? [goal, was.y] : [was.x, goal]);
    if (!by) throw tooFar(id);
    const on = offsetOnPlane(planeNow(), [x + by[0], y + by[1], w, h]), now = axis === 'x' ? x + by[0] + on[0] : y + by[1] + on[1];
    return Math.abs(now - goal) < Math.abs(d) ? nudge(id, ...by) : [];
  };
  /**
   * 对齐：edge 是 left hcenter right top vcenter bottom。
   * to 不给是对齐它们合起来的框，'canvas' 是整张成品（加的边也算），也可以是另一层的编号；margin 是离那条边多远；together: true 当成一整块挪。
   */
  const align = (list, edge, { to, margin = 0, together = false } = {}) => {
    if (!Object.hasOwn(EDGES, edge)) throw new Error(`不认识的对齐：${edge}`);
    const all = movable(list);
    if (all.length === 0) return [];
    const [axis, side, share] = EDGES[edge], whole = union(all.map(seen)), target = to === undefined ? whole : to === 'canvas' ? { x: 0, y: 0, w: planeNow().w, h: planeNow().h } : seen(to);
    const line = target[axis] + target[side] * share + number(margin, 'margin ') * (1 - share * 2);
    return all.flatMap((id) => {
      const one = together ? whole : seen(id);
      return along(axis, id, line - one[axis] - one[side] * share);
    });
  };
  /** 隔开：照现在的先后，第一样不动，后面的隔 gap 排过去。不给 gap 就两头不动、中间匀开。axis 是 'x' 或 'y'。 */
  const spread = (list, { axis = 'y', gap } = {}) => {
    if (axis !== 'x' && axis !== 'y') throw new Error(`axis 是 x 或 y，不是 ${axis}`);
    const side = axis === 'x' ? 'w' : 'h', all = movable(list).map((id) => ({ id, ...seen(id) })).sort((a, b) => a[axis] - b[axis]);
    if (all.length < 2) return [];
    const last = all.at(-1), room = last[axis] + last[side] - all[0][axis] - all.reduce((sum, one) => sum + one[side], 0);
    const space = gap === undefined ? room / (all.length - 1) : number(gap, 'gap ');
    let next = all[0][axis];
    return all.flatMap((one) => {
      const d = next - one[axis];
      next += one[side] + space;
      return along(axis, one.id, d);
    });
  };

  // ---- 拼起来 ----
  // 合并补丁（RFC 7396）。keep：留着 null，用来把两条补丁拼成一条。
  const patched = (data, patch, keep = false) => {
    if (!isObject(patch)) return patch;
    const next = isObject(data) ? { ...data } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null && !keep) delete next[key];
      else next[key] = keep && !isObject(next[key]) ? value : patched(next[key], value, keep);
    }
    return next;
  };
  // 补丁里和现状一样的去掉。
  const differing = (data, patch) => Object.fromEntries(Object.entries(patch).flatMap(([key, value]) => {
    const old = data?.[key];
    if (isObject(value) && isObject(old)) {
      const inner = differing(old, value);
      return Object.keys(inner).length > 0 ? [[key, inner]] : [];
    }
    return same(old ?? null, value) ? [] : [[key, value]];
  }));
  // 从 from 改到 to 的合并补丁。
  const between = (from, to) => Object.fromEntries([...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((key) => {
    if (!Object.hasOwn(to, key)) return [[key, null]];
    const old = from[key], value = to[key];
    if (isObject(old) && isObject(value)) {
      const inner = between(old, value);
      return Object.keys(inner).length > 0 ? [[key, inner]] : [];
    }
    return same(old ?? null, value) ? [] : [[key, value]];
  }));
  const fine = ({ op, data, patch }) => op === 'delete' || (op === 'set' && isObject(data)) || (op === 'update' && isObject(patch));
  const byPath = (writes) => {
    const all = new Map();
    for (const write of writes) {
      if (!all.has(write.path)) all.set(write.path, []);
      all.get(write.path).push(write);
    }
    return all;
  };
  /**
   * 同一份上的几条，从现在的内容起按先后套一遍，规矩和 apply.mjs 一样：没有这份时改、删不算，只有裁剪能从空的接着写。
   * → { was 起点, now 套完, patch 几条 update 拼起来, set 最后那条 set, applied 有没有套得上的 }，没有这份是 null。
   */
  const run = (path, writes) => {
    const blank = path === 'frame' ? {} : null, was = readPath(path) ?? null;
    let now = was, patch = {}, set, applied = false;
    for (const write of writes.filter(fine)) {
      if (write.op === 'update') patch = patched(patch, write.patch, true);
      const from = now ?? blank;
      if (write.op !== 'set' && from === null) continue;
      applied = true;
      if (write.op === 'set') [now, set] = [write.data, write];
      else now = write.op === 'delete' ? null : patched(from, write.patch);
      if (blank !== null && now !== null && same(now, blank)) now = null;
    }
    return { was, now, patch, set, applied };
  };
  /** 一份上的几条压成一条交法：套完和起点比。 */
  const squeeze = ([path, writes]) => {
    if (!writes.every(fine)) return writes; // 写法不对的原样交，让下游说
    const { was, now, patch, set, applied } = run(path, writes);
    const last = (op) => writes.findLast((write) => write.op === op);
    // 一条都套不上的（图层没有这一层）也留一条，让下游说没有这份。
    if (!applied) return [last('delete') ?? { ...writes[0], patch }];
    if (now === null && was === null) return [];
    // 没说要删、一项项清空的（只有裁剪有）照旧逐项清，不换成整份删：采纳以前别处刚加的那一项不该跟着没。
    const gone = now === null && (last('delete') ?? (set && { op: 'delete', path }));
    if (gone) return [gone];
    if (was !== null && same(was, now)) return [];
    if (set) return [{ ...set, data: now }];
    // 拼起来的补丁套得出这个样子就交它：明写的 null 留着。套不出的（删过再写）照起点比。
    const from = was ?? {}, to = now ?? {}; // 没有起点、没有剩下的都只能是裁剪
    let out = was === null ? patch : differing(was, patch);
    if (!same(patched(from, out), to)) out = between(from, to);
    return [{ ...writes.find((write) => write.op === 'update'), patch: out }];
  };
  /** 几组改动拼成一组：同一份压成一条，和现状一样的不写。 */
  const merge = (...groups) => [...byPath(groups.flat())].flatMap(squeeze);
  /** 套完以后调色不是那一种写法的，补齐、去掉；写错的原样留着，让下游说。收完等于没改的不交。 */
  const tidy = (write) => {
    if (!isObject(write) || write.op === 'delete' || !fine(write)) return [write];
    const { was, now } = run(write.path, [write]), adjust = now?.adjust, fixed = {};
    if (!isObject(adjust) || adjust.type !== 'tone') return [write];
    for (const key of LATER) if (adjust[key] === 0) fixed[key] = null;
    for (const key of COLOURS) {
      if (!isObject(adjust[key]) || !Object.keys(adjust[key]).every((one) => Object.hasOwn(NONE, one))) continue;
      const whole = { ...NONE, ...adjust[key] };
      if (Object.values(whole).every((v) => v === 0)) fixed[key] = null;
      else if (Object.keys(adjust[key]).length < 3) fixed[key] = whole;
    }
    if (Object.keys(fixed).length === 0) return [write];
    if (same(was, patched(now, { adjust: fixed }))) return [];
    return [write.op === 'set' ? { ...write, data: patched(write.data, { adjust: fixed }) } : { ...write, patch: patched(write.patch, { adjust: fixed }, true) }];
  };
  /** compute 交回时过一遍（sandbox.mjs）：几组直接拼成一个数组的，同一层合成一条；调色收成一种写法。 */
  const settle = (writes) => {
    if (!Array.isArray(writes)) return writes;
    return (writes.length > 1 && writes.every((one) => isObject(one) && (one.op !== 'update' || isObject(one.patch))) ? merge(writes) : writes).flatMap(tidy);
  };
  /** 改完以后的样子上的 kit：先挪再对齐时用。const moved = kit.moveBy(…); return kit.merge(moved, kit.after(moved).align(…))。 */
  const after = (writes) => {
    const next = Object.fromEntries(entries()), sizes = Object.fromEntries(artifact.boxes instanceof Map ? artifact.boxes : Object.entries(artifact.boxes ?? {}));
    for (const [path, mine] of byPath([writes].flat())) {
      const old = next[path], id = path.slice(7), { now } = run(path, mine);
      if (now === null) delete next[path];
      else next[path] = now;
      const was = sizes[id];
      if (!was) continue;
      // 量过的字挪了就跟着挪；字变了的作废，照估的来。只换了颜色的不算变。
      if (old?.kind === 'text' && now?.kind === 'text' && same({ ...old.text, color: '' }, { ...now.text, color: '' })) sizes[id] = { ...was, x: was.x + now.at[0] - old.at[0], y: was.y + now.at[1] - old.at[1] };
      else delete sizes[id];
    }
    return imageKit({ docs: next, boxes: sizes });
  };
  return {
    get, set, ids, spots, box, bounds, frame, inside, tilted: tiltTo, hsl, hex, shift, mix, contrast, recolor, fade, show, adjust, moveBy, align, spread, merge, after, clamp, lerp, settle,
  };
}

/** 跟着源码一起送进 Worker 的函数：裁剪的几何，互相引用，一个都不能少。 */
imageKit.uses = KIT;
