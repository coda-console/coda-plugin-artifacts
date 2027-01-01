// 图片的文档：图层存成什么样、哪些收、谁先谁后、在哪、占多大。页面和后台跑同一份，不引 node: 模块。怎么变成 core.mjs 吃的那一叠层在 scene.mjs。
//
// 三种路径：canvas 一份；frame 至多一份，裁剪（几何在 frame.mjs）；layers/<编号> 一层一份。坐标都是转正以后的画布像素，整数，左上角是 0。各字段的意思见 README.md。
// 「那一层自己的坐标」：原图、调色就是画布；字从 at（第一行基线上的对齐点）起算；小图是原料的像素。
import { BLENDS } from './core.mjs';
import { FAMILIES, usesBase } from './tone.mjs';

/** `side`、`pixels`：小图的原料一边多长、一共多少个点。`drawnSide`、`drawn`：它画出来的，盖得住最大的能改的照片（head.mjs 的 `MOST.edit`），每边再多一成；放不放得下另由内存那条线说。`cells`：圈的蒙版一边多少格，两边都到头也是 2400 万，和小图的原料一个量级。 */
export const LIMITS = Object.freeze({
  layers: 100, canvas: 1_000_000, side: 8192, cells: 4896, pixels: 24_000_000, drawnSide: 16_384, drawn: 61_000_000, textSide: 16_384, words: 500, lines: 20, points: 200, ord: 400,
});
export const FAR = 200_000; // 坐标最远能写到哪：画外也收，但不收没边的数

// ---- 一份文档收不收 ----
// 每个检查：对就回 undefined，不对回一句话，从字段名说起。
const whole = (low, high) => (v) => (Number.isInteger(v) && v >= low && v <= high ? undefined : `应为 ${low}～${high} 的整数`);
const between0 = (low, high) => (v) => (typeof v === 'number' && v >= low && v <= high ? undefined : `应为 ${low}～${high} 的数`);
const fine = (low, high) => (v) => (typeof v === 'number' && v >= low && v <= high && Math.round(v * 100) / 100 === v ? undefined : `应为 ${low}～${high} 的数，最多两位小数`);
const oneOf = (...list) => (v) => (list.includes(v) ? undefined : `应为 ${list.join('、')} 之一`);
const matching = (pattern, say) => (v) => (typeof v === 'string' && pattern.test(v) ? undefined : say);
const pair = (check) => (v) => (Array.isArray(v) && v.length === 2 ? check(v[0]) ?? check(v[1]) : '应为两个数 [x, y]');
const onlyTrue = (v) => (v === true ? undefined : '只在是 true 时才写，不是就去掉这一项');

/** 一个对象：`must` 里的都要有，`may` 里的可以有，多一个键都不收。 */
const shape = (must, may = {}) => (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return '应为一个对象';
  for (const key of Object.keys(value)) if (!Object.hasOwn(must, key) && !Object.hasOwn(may, key)) return `不认识的一项：${key}`;
  for (const key of Object.keys(must)) if (!Object.hasOwn(value, key)) return `缺 ${key}`;
  for (const [key, inner] of Object.entries(value)) {
    const wrong = (must[key] ?? may[key])(inner);
    if (wrong) return `${key} ${wrong}`;
  }
};
/** 按 `key` 的值分几种，各查各的。 */
const kinds = (key, table) => (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return '应为一个对象';
  if (typeof value[key] !== 'string' || !Object.hasOwn(table, value[key])) return `${key} 应为 ${Object.keys(table).join('、')} 之一`;
  return table[value[key]](value);
};

const ID = /^[a-z0-9-]{1,40}$/;
const id = matching(ID, '应为 1～40 个小写字母、数字或横线');
const key = matching(/^[0-9a-f]{64}$/, '应为 64 位的内容编号');
export const color = matching(/^#[0-9a-f]{6}$/, '应为 #rrggbb，小写');
const spot = pair(whole(-FAR, FAR));
const any = () => undefined;
const percent = between0(-100, 100);

const curve = (points) => {
  if (!Array.isArray(points) || points.length < 2 || points.length > 16) return '应为 2～16 个点';
  for (const [i, point] of points.entries()) {
    const wrong = pair(whole(0, 255))(point);
    if (wrong) return `第 ${i + 1} 个点${wrong}`;
    if (i > 0 && point[0] <= points[i - 1][0]) return '的点要从左到右，「进」一个比一个大';
  }
};
const levels = shape({ type: any, black: whole(0, 255), white: whole(0, 255), outBlack: whole(0, 255), outWhite: whole(0, 255) });
// tone 里后加的几样：是 0 的不写，一种颜色要写就三个数写齐，同一个意思只有一种写法。写进来的先过 plainAdjust，不用自己顾这个。
const COLOUR = ['hue', 'saturation', 'lightness'], REST = ['shadows', 'highlights', 'vibrance'];
const some = (check) => (v) => check(v) ?? (v === 0 ? '是 0 就不写，去掉这一项' : undefined);
const colour = (v) => shape({ hue: between0(-180, 180), saturation: percent, lightness: percent })(v) ?? (COLOUR.every((key) => v[key] === 0) ? '三个都是 0 就整个不写' : undefined);
const adjust = kinds('type', {
  tone: shape({ type: any, light: percent, contrast: percent, warm: percent, saturation: percent }, Object.fromEntries([...REST.map((key) => [key, some(percent)]), ...FAMILIES.map((key) => [key, colour])])),
  'brightness/contrast': shape({ type: any }, { brightness: percent, contrast: percent }),
  'white balance': shape({ type: any }, { warm: percent, tint: percent }),
  'hue/saturation': shape({ type: any }, { hue: between0(-180, 180), saturation: percent, lightness: percent }),
  curves: shape({ type: any }, { rgb: curve, red: curve, green: curve, blue: curve }),
  levels: (value) => levels(value) ?? (value.black < value.white ? undefined : 'black 要比 white 小'),
  'black & white': shape({ type: any }),
  invert: shape({ type: any }),
});

/**
 * 合并好的整份调色 → 正写法：tone 里后加的几样，是 0 的去掉，一种颜色少写的数当 0 补齐、三个都是 0 的整个去掉。写进来的、人的动作、页面先画的都过它这一处。
 * 旧的四样不补也不去。键名写错的、不是数的不许跟着去掉，留给 problemOf 说。本来就对的原样还回来，不另抄一份。
 */
export function plainAdjust(adjust) {
  if (adjust?.type !== 'tone') return adjust;
  const next = { ...adjust };
  for (const key of REST) if (next[key] === 0) delete next[key];
  for (const key of FAMILIES) {
    const value = next[key];
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    if (!Object.keys(value).every((one) => COLOUR.includes(one))) continue;
    const three = COLOUR.map((one) => [one, !Object.hasOwn(value, one) || value[one] === 0 ? 0 : value[one]]); // -0 也收成 0
    if (three.every(([, v]) => v === 0)) delete next[key];
    else if (!three.every(([one, v]) => Object.hasOwn(value, one) && Object.is(value[one], v))) next[key] = Object.fromEntries(three);
  }
  return Object.keys(adjust).every((key) => next[key] === adjust[key]) ? adjust : next;
}

const glow = shape({ color, blur: whole(0, 200), opacity: fine(0, 1), dx: whole(-2000, 2000), dy: whole(-2000, 2000) });
const words = (t) => {
  if (typeof t !== 'string' || t === '') return '应为一段字，不能是空的';
  if (!t.isWellFormed() || /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/.test(t)) return '里有不能写的控制字符，换行用 \\n';
  if ([...t].length > LIMITS.words) return `最多 ${LIMITS.words} 个字`;
  if (t.split('\n').length > LIMITS.lines) return `最多 ${LIMITS.lines} 行`;
};
const type = shape({ t: words, size: whole(8, 2000), weight: whole(100, 900), color, align: oneOf('left', 'center', 'right'), line: fine(1, 3) });
const text = (value) => {
  const wrong = type(value);
  if (wrong) return wrong;
  const lines = value.t.split('\n'), wide = Math.max(...lines.map((line) => [...line].length)) * value.size, high = lines.length * value.size * value.line;
  if (wide > LIMITS.textSide || high > LIMITS.textSide || wide * high > LIMITS.pixels) return '排出来太大：字小一点，或者分几行、分几层';
};

const saw = (value) => (value && typeof value === 'object' && Object.hasOwn(value, 'px') ? shape({ px: key })(value) : shape({ text }, { glow })(value));
const six = (v) => (Array.isArray(v) && v.length === 6 && v.every(Number.isFinite) && v[0] * v[3] !== v[1] * v[2] ? undefined : '应为六个数');
const about = shape({ layer: id, was: six, saw });
const ringed = {
  type: any,
  feather: whole(0, 500),
  about: (v) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > LIMITS.layers) return '要写圈的是哪几层';
    if (new Set(v.map((one) => one?.layer)).size !== v.length) return '里同一层写了两次';
    for (const one of v) {
      const wrong = about(one);
      if (wrong) return wrong;
    }
  },
};
const cells = shape({
  ...ringed,
  px: key,
  of: pair(whole(1, LIMITS.cells)),
  box: (v) => (Array.isArray(v) && v.length === 4 && v.every(Number.isInteger) && v[2] >= 1 && v[3] >= 1 && [v[0], v[1], v[0] + v[2], v[1] + v[3]].every((one) => Math.abs(one) <= FAR) ? undefined
    : `应为 [x, y, 宽, 高]，整数，宽高至少 1，四边都在 -${FAR}～${FAR} 里`),
}, { invert: onlyTrue });
/** 一格是 k × k 个点，两个方向一样大，从原图的左上角数起。 */
const grid = ({ of, box }) => {
  const k = box[2] / of[0];
  if (!Number.isInteger(k) || box[3] !== k * of[1]) return `box 的宽高要是蒙版 ${of[0]} × ${of[1]} 格的同一个整数倍`;
  return box.every((v) => v % k === 0) ? undefined : `box 的四个数都要是一格（${k} 个点）的整数倍`;
};
const area = kinds('type', {
  polygon: shape({
    ...ringed,
    points: (v) => {
      if (!Array.isArray(v) || v.length < 3 || v.length > LIMITS.points) return `应为 3～${LIMITS.points} 个点`;
      for (const [i, point] of v.entries()) {
        const wrong = spot(point);
        if (wrong) return `第 ${i + 1} 个点${wrong}`;
      }
    },
  }, { invert: onlyTrue }),
  pixels: (value) => cells(value) ?? grid(value),
});
const NOT_YET = () => '现在不收：字还不能只露一块';

const place = shape({
  in: (v) => (v === null ? undefined : '现在只收 null'),
  ord: matching(new RegExp(`^\\d{0,${LIMITS.ord - 1}}[1-9]$`), `应为一串数字，不超过 ${LIMITS.ord} 位，末一位不是 0`),
});
const common = {
  kind: any,
  name: (v) => (typeof v === 'string' && v.isWellFormed() && v.trim() !== '' && [...v].length <= 60 && !/[\u0000-\u001f\u007f]/.test(v) ? undefined : '应为 1～60 个字，不换行'),
  place,
  by: oneOf('file', 'agent', 'person'),
};
const looks = { hidden: onlyTrue, locked: onlyTrue, opacity: fine(0, 1), blend: oneOf(...BLENDS) };
const across = (most) => pair(whole(1, most)), pointsOf = ([w, h]) => w * h;
const picture = shape({ ...common, px: key, of: across(LIMITS.side), at: spot, size: across(LIMITS.drawnSide) }, { ...looks, area });
const layer = kinds('kind', {
  photo: shape({ ...common, px: key }, { hidden: onlyTrue, area }),
  picture: (value) => picture(value)
    ?? (pointsOf(value.of) > LIMITS.pixels ? '原料太大：不能超过 2400 万像素' : pointsOf(value.size) > LIMITS.drawn ? '画得太大：不能超过 6100 万像素' : undefined),
  text: shape({ ...common, at: spot, text }, { ...looks, glow, area: NOT_YET }),
  adjust: shape({ ...common, adjust }, { ...looks, area }),
});
const canvas = shape({
  v: (v) => (v === 1 ? undefined : '是更新的写法'),
  w: whole(1, LIMITS.canvas), h: whole(1, LIMITS.canvas), src: key,
  kind: oneOf('jpeg', 'png', 'webp', 'cmyk', 'heic'), space: oneOf('srgb', 'p3', 'other'),
});

// ---- 裁剪那一份 ----
const LEAST = 24; // 四角拉正：每条边至少多长；挨着的三个点围出来的也不能更窄
/** 四角拉正的四个点，只看它们自己。挨着的三个点一路右拐才拉得正；两左两右是打结，一个和别的反着是瘪进去。 */
const quad = (v) => {
  if (!Array.isArray(v) || v.length !== 4) return '应为四个点，从左上起顺时针';
  for (const [i, point] of v.entries()) {
    const wrong = spot(point);
    if (wrong) return `第 ${i + 1} 个点${wrong}`;
  }
  const next = (i, by) => v[(i + by) % 4], bends = v.map((p, i) => (next(i, 1)[0] - p[0]) * (next(i, 2)[1] - p[1]) - (next(i, 1)[1] - p[1]) * (next(i, 2)[0] - p[0]));
  const left = bends.filter((bend) => bend < 0).length, right = bends.filter((bend) => bend > 0).length;
  if (left === 2 && right === 2) return '的四个点打结了：从左上起顺时针挨着写，边不能交叉';
  if (left > 0 && right > 0) return '有一个角瘪进去了，拉不正';
  const square = (n) => n * n;
  if (v.some((p, i) => square(p[0] - next(i, 1)[0]) + square(p[1] - next(i, 1)[1]) < square(LEAST)) || bends.some((bend) => Math.abs(bend) <= square(LEAST))) return `围的地方太小、太窄，拉不正：每条边至少 ${LEAST} 个点`;
  if (left > 0) return '的四个点写反了：从左上起，顺时针写';
};
const edge = shape({ at: spot, size: pair(whole(16, FAR)), tilt: (v) => (typeof v === 'number' && v >= -45 && v <= 45 && Math.round(v * 10) / 10 === v ? undefined : '应为 -45～45 的数，最多一位小数') }, { quad });
/** 有 `quad` 的先看那四个点；`at`、`size`、`tilt` 没写全的，说清楚两种写法。 */
const box = (v) => {
  if (!Array.isArray(v?.quad)) return edge(v);
  const wrong = quad(v.quad);
  if (wrong) return `quad ${wrong}`;
  return ['at', 'size', 'tilt'].some((key) => (v[key] ?? null) === null) ? '有 quad 的只有两种写法：只写 quad，留拉正以后的整张；或者 at、size、tilt 也都写上，说的是拉正以后那张图上的位置' : edge(v);
};
const only = (v) => (v !== null && typeof v === 'object' && Object.hasOwn(v, 'w') && Object.hasOwn(v, 'h') ? '的 w、h 只写一样，另一边照比例算：换成写另一样时，原来那样写 null' : undefined);
const frame = shape({}, {
  box,
  pose: shape({ turn: whole(0, 3) }, { mirror: onlyTrue }),
  pad: (v) => (Array.isArray(v) && v.length === 4 && v.every((one) => whole(0, FAR)(one) === undefined) ? undefined : `应为四个 0～${FAR} 的整数：上、右、下、左`),
  round: whole(0, 100),
  size: (v) => only(v) ?? shape({}, { w: whole(1, 1_000_000), h: whole(1, 1_000_000) })(v) ?? (Object.keys(v).length === 1 ? undefined : '要写 w 或 h'),
  fill: (v) => (v === 'blur' ? undefined : color(v) && '应为 #rrggbb（小写）或 "blur"'),
});

/** 没有这份文档时当什么：frame 一项都不写和没有是一回事，所以一项都不剩的不存，也没有「加了」「删了」整份的说法。别的路径没有这回事，回 undefined。 */
export const blankOf = (path) => (path === 'frame' ? {} : undefined);

/** 裁剪换几项，`null` 是去掉那一项；一项都不剩回 null。页面先画的和模块收下的是同一个；对不对由 problemOf 说。 */
export function framed(now, set) {
  const next = { ...now };
  for (const [item, value] of Object.entries(set)) {
    if (value === null) delete next[item];
    else next[item] = value;
  }
  return Object.keys(next).length > 0 ? next : null;
}

/** 一层再挪开一点：`offset` 加到它现在的 `at` 上，不管那一刻它在哪。 */
export const shifted = (layer, offset) => ({ ...layer, at: layer.at.map((v, i) => v + offset[i]) });

/** 照片、小图只露一块（调色的圈是只调一块）：圈的只能是照片，或者自己。 */
function cutOut({ kind, area }, id) {
  if (kind === 'adjust' || !area || (area.about.length === 1 && ['photo', id].includes(area.about[0].layer))) return undefined;
  return kind === 'photo' ? 'area 圈着照片自己才行：about 写 photo，或者不写' : `area 小图只露一块，只能圈着照片（about 写 photo，或者不写）或者圈着自己（about 写 ${id}）`;
}

export const isPath = (path) => path === 'canvas' || path === 'frame' || (path.startsWith('layers/') && ID.test(path.slice(7)));
export const idOf = (path) => (path.startsWith('layers/') ? path.slice(7) : null);

/** 这份文档写得对不对：对就是 undefined，不对是一句话。每一级多出来的键都不收。 */
export function problemOf(path, data) {
  if (path === 'canvas') return canvas(data);
  if (path === 'frame') return frame(data);
  if (!isPath(path)) return '不认识的路径';
  const wrong = layer(data);
  if (wrong) return wrong;
  if ((data.kind === 'photo') !== (path === 'layers/photo')) return data.kind === 'photo' ? '原图只有一层，编号是 photo' : '编号 photo 只给原图用';
  return cutOut(data, idOf(path));
}

/** 底子对不对：一份 canvas、一层原图，两边说的是同一张。 */
export function problemOfBase(documents) {
  const base = documents.get('canvas'), photo = documents.get('layers/photo');
  if (!base || !photo) return '缺画布或原图';
  if (photo.px !== base.src) return '画布和原图说的不是同一张图';
}

/** 合起来对不对：底子对，不超过 100 层。 */
export function problemOfAll(documents) {
  const wrong = problemOfBase(documents);
  if (wrong) return wrong;
  if ([...documents.keys()].filter((path) => path.startsWith('layers/')).length > LIMITS.layers) return `最多 ${LIMITS.layers} 层`;
}

/**
 * 这一版认不认得这份文档：路径、种类、每一级的键、每个值，有一样不认得就是 false。
 * 和写进来时查的是同一处代码，所以「收得下」和「认得」不会各说各的。
 */
export const known = (path, data) => problemOf(path, data) === undefined;

// ---- 先后 ----
const END = BigInt(`1${'0'.repeat(LIMITS.ord)}`);
const wide = (ord) => BigInt(ord.padEnd(LIMITS.ord, '0'));

/**
 * `low`、`high` 之间匀开的 `count` 个先后，从小到大，写得尽量短；到头的一边给 null。夹不出这么多个、不超过 `LIMITS.ord` 位的，回 null。
 * 先后只有数字、末一位不是 0，按字符串比和补成一样长当整数比是一回事，所以放不放得下减一减就知道。
 */
export function between(low, high, count = 1) {
  const from = low == null ? 0n : wide(low), to = high == null ? END : wide(high), n = BigInt(count);
  if (to - from <= n) return null;
  for (let digits = 1, unit = END / 10n; ; digits++, unit /= 10n) {
    const a = from / unit, b = (to + unit - 1n) / unit; // 这么多位的，a 和 b 之间的都夹得进去
    if (b - a > n) return Array.from({ length: count }, (_, i) => String(a + ((b - a) * BigInt(i + 1)) / (n + 1n)).padStart(digits, '0').replace(/0+$/, ''));
  }
}

/** 所有的层，从下到上，原图永远第一。先后一样的按编号排，哪边算都一样。 */
export function layersOf(documents) {
  const layers = [];
  for (const [path, data] of documents) if (path.startsWith('layers/')) layers.push({ ...data, id: path.slice(7) });
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return layers.sort((a, b) => (b.kind === 'photo') - (a.kind === 'photo') || order(a.place.ord, b.place.ord) || order(a.id, b.id));
}

/**
 * 把 `id` 那一层（还没有的也行）放到 `after` 的紧上面，不给 `after` 就是放最上面：哪几层的 place 要换成什么，Map(路径 → place)，它自己排第一。
 * 夹得进去的只动它自己；夹不进去（两边先后一样、中间写不出不太长的）就让紧上面的跟着重排，一层不够再加一层；一直让到最上面还不行，是下面那层顶到头了，原图上面的整摞从头编号。
 * 哪一种，别的层相互的先后都不变。没有 `after` 那一层、放到自己上面的回 null。
 */
export function placesOver(documents, id, after) {
  const all = layersOf(documents).filter((layer) => layer.id !== id), at = after === undefined ? all.length - 1 : all.findIndex((layer) => layer.id === after);
  if (at < 0) return null;
  const above = all.slice(at + 1), low = all[at].kind === 'photo' ? null : all[at].place.ord; // 原图永远在最下面，它的先后不算数
  const placed = (ids, ords) => new Map([[id, ords[ids.indexOf(id)]], ...ids.map((one, i) => [one, ords[i]])].map(([one, ord]) => [`layers/${one}`, { in: null, ord }]));
  for (let k = 0; k <= above.length; k++) {
    const ords = between(low, above[k]?.place.ord, k + 1);
    if (ords) return placed([id, ...above.slice(0, k).map((layer) => layer.id)], ords);
  }
  const stack = all.filter((layer) => layer.kind !== 'photo').map((layer) => layer.id);
  stack.splice(stack.indexOf(all[at].id) + 1, 0, id);
  return placed(stack, between(null, null, stack.length));
}

// ---- 坐标 ----
// 六个数 a b c d e f：点 [x, y] 到 [a*x + c*y + e, b*x + d*y + f]。
export const apply = ([a, b, c, d, e, f], [x, y]) => [a * x + c * y + e, b * x + d * y + f];
const after = (m, n) => [ // 先 n 后 m
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export function inverse([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** 那一层自己的坐标 → 画布。 */
export function matrixOf(layer) {
  if (layer.kind === 'text') return [1, 0, 0, 1, ...layer.at];
  if (layer.kind === 'picture') return [layer.size[0] / layer.of[0], 0, 0, layer.size[1] / layer.of[1], ...layer.at];
  return [1, 0, 0, 1, 0, 0];
}

/**
 * 小图圈着自己时，那一刻记的是它的框：长宽各为 1 的一格 → 画布。
 * 不能用 matrixOf：那是从原料的像素算起的，换一份大小不一样的原料，框没动，那六个数却变了。
 */
const boxMatrix = ({ size, at }) => [size[0], 0, 0, size[1], ...at];

/** 圈的时候那一层是什么样：以后比的就是这个，比数据、不比像素。 */
export const sawOf = (layer) => (layer.kind === 'text' ? { text: layer.text, ...(layer.glow ? { glow: layer.glow } : {}) } : { px: layer.px });

/** 两样东西一样不一样，按内容比：键写的先后不算。 */
export const equal = (a, b) => a === b || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && equal(a[k], b[k])));

/** 圈的那一块的一圈点，圈的那一刻的坐标：按点存的就是那些点，按像素存的是蒙版那个框的四个角。 */
export function ringOf(area) {
  if (area.type !== 'pixels') return area.points;
  const [x, y, w, h] = area.box;
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

// ---- 圈的是谁、那一刻什么样 ----
/** 不写圈的是谁，就是圈在原图上。 */
export const PHOTO = Object.freeze([Object.freeze({ layer: 'photo' })]);
/** 形状：羽化、反过来、圈着谁都不算，别的都算。`of` 是模块照 `px` 填的，不用比；一格多大变了，`box` 就变了。 */
const outline = ({ feather, invert, about, of, ...shape }) => shape;
/** 两圈是不是一个形状：按点存的比点，按像素存的比蒙版和框。 */
export const sameRing = (a, b) => equal(outline(a), outline(b));

/**
 * 写进来的一圈 `area`，`about` 该记成什么：回那份名单，圈不了的回一句话。`old`：账上原来那一圈，没有就不给。`documents` 是写完以后的。
 * - 形状没换、圈的还是那几层：原来那份一个字不动。只改羽化、反过来的都是这样。
 * - 换了形状，又把账上的 `was` 一字不差地带回来（几层的要都带回来）：点说的还是原来圈的那一刻，`was` 留着，`saw` 照现在的填。
 * - 别的照现在这一刻重记。`was`、`saw` 写了什么都不认。
 * `own`：圈是哪一层的。小图圈着自己，`was` 记的是它的框（boxMatrix），和调色圈着它时记的不是一样东西。
 */
export function aboutOf(documents, area, old, own) {
  const asked = area.about ?? PHOTO, layers = asked.map(({ layer }) => layer), same = old && equal(old.about.map(({ layer }) => layer), layers);
  if (same && sameRing(area, old) && asked.every(({ was, saw }) => was && saw)) return old.about;
  const keep = same && asked.every(({ was }, i) => equal(was, old.about[i].was)), out = [];
  for (const [i, layer] of layers.entries()) {
    const it = documents.get(`layers/${layer}`);
    if (!it) return `圈的那一层不在：${layer}`;
    if (it.kind === 'adjust') return `圈不了调色层（${layer}）：圈原图、字或小图`;
    out.push({ layer, was: keep ? old.about[i].was : layer === own && it.kind === 'picture' ? boxMatrix(it) : matrixOf(it), saw: sawOf(it) });
  }
  return out;
}

/**
 * 人圈的一块：回写全了 `about` 的那一圈，圈不了的回一句话。新圈的圈着照片，明写着圈自己（`own`，圈是哪一层的）的除外；原来就有圈的，圈着谁不换，那一刻照 aboutOf。
 * 模块收下的和页面先画的是同一个。`documents` 里 `own` 那一层在哪、多大，要是改完的样子。
 */
export function circled(documents, area, old, own) {
  if (old && sameRing(area, old)) return { ...area, about: old.about };
  const given = Array.isArray(area.about) ? area.about : [];
  const self = own !== undefined && given.length === 1 && given[0]?.layer === own;
  const about = aboutOf(documents, { ...area, about: old ? old.about.map(({ layer }) => ({ layer, was: given.find((one) => one?.layer === layer)?.was })) : self ? [{ layer: own }] : PHOTO }, old, own);
  return typeof about === 'string' ? about : { ...area, about };
}

/**
 * 圈的那一块现在该照在哪：{ ok: true, map }（圈的时候的画布 → 现在的画布），或 { ok: false, why }。
 * 照片、小图只露一块的圈从不停用：它说的是露出哪一块，不是调哪一样东西。圈着照片的（照片的都是）不动；小图圈着自己的跟着自己挪、跟着变大变小。
 * 调色的圈：圈着的几样一起挪了就跟着挪；散了、藏了、换了样子就先停用。每次现算、不改文档，所以变回来它自己就好。
 */
export function aim(documents, layer) {
  if (!layer.area) return { ok: true, map: [1, 0, 0, 1, 0, 0] };
  const { about } = layer.area;
  if (layer.kind !== 'adjust') {
    const now = about[0].layer === 'photo' ? about[0].was : boxMatrix(layer);
    return { ok: true, map: equal(now, about[0].was) ? [1, 0, 0, 1, 0, 0] : after(now, inverse(about[0].was)) }; // 没动过的一位不差
  }
  const points = ringOf(layer.area);
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const corners = [Math.min(...xs), Math.max(...xs)].flatMap((x) => [Math.min(...ys), Math.max(...ys)].map((y) => [x, y]));
  let map = null;
  for (const { layer: id, was, saw } of about) {
    const it = documents.get(`layers/${id}`);
    if (!it) return { ok: false, why: '圈的那层不在了' };
    if (it.hidden || it.opacity === 0) return { ok: false, why: `圈的「${it.name}」藏起来了` };
    if (!equal(sawOf(it), saw)) return { ok: false, why: `圈的「${it.name}」变了样` };
    const moved = after(matrixOf(it), inverse(was));
    // 大小存的是整数，几样一起缩放会差一点点：圈的四个角都差不到一个像素，就算一起动的。
    if (map && corners.some((corner) => {
      const [a, b] = [apply(map, corner), apply(moved, corner)];
      return Math.abs(a[0] - b[0]) >= 1 || Math.abs(a[1] - b[1]) >= 1;
    })) return { ok: false, why: '圈的几样挪散了' };
    map ??= moved;
  }
  return { ok: true, map };
}

/** 这一层此刻画不画：藏了的、圈的那块停用了的不画。 */
export const shown = (documents, layer) => !layer.hidden && aim(documents, layer).ok;
/** 画这一层要不要另备一张底图（base.mjs）：阴影或高光不是 0、不是全透明、没藏着、圈着的东西没停用。 */
export const wantsBase = (documents, layer) => based(layer) && shown(documents, layer);
const based = ({ kind, adjust, opacity }) => kind === 'adjust' && usesBase(adjust) && opacity !== 0;

// ---- 占多大 ----
/**
 * 那一层在画布上占的框 [x, y, 宽, 高]。字多大问 `sizeOf(层)` → { w, h, at }（n 为 1 的）；字的框只算字，不算光晕。
 * 整张的调色、整张的照片、反过来的圈是整张画布；圈了一块的是那一圈，停用了的、没有这一层的回 null。小图带不带圈都是它整张的框：挪到哪、跟着照片的哪一处走，照的是它。
 */
export function boxOf(documents, id, sizeOf) {
  const found = documents.get(`layers/${id}`), { w, h } = documents.get('canvas');
  if (!found) return null;
  if (found.kind === 'picture') return [...found.at, ...found.size];
  if (found.kind === 'text') {
    const size = sizeOf(found);
    return size && [found.at[0] + size.at[0], found.at[1] + size.at[1], size.w, size.h];
  }
  if (!found.area) return [0, 0, w, h];
  const { ok, map } = aim(documents, found);
  if (!ok) return null;
  if (found.area.invert) return [0, 0, w, h];
  const points = ringOf(found.area).map((point) => apply(map, point)), xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
  return [x, y, Math.ceil(Math.max(...xs)) - x, Math.ceil(Math.max(...ys)) - y];
}

/** 这个框出没出画：`part` 有一部分在外面，`all` 全在外面，没出是 undefined。 */
export function outOf({ w, h }, [x, y, bw, bh]) {
  if (x >= w || y >= h || x + bw <= 0 || y + bh <= 0) return 'all';
  if (x < 0 || y < 0 || x + bw > w || y + bh > h) return 'part';
}

/** 一张底图占的，合一层整张像素的几分之一：缩 8 倍、每格两个 Float32，原图一个点合八分之一个字节；整张像素一个点四个字节。 */
const BASE_SHARE = 32;
/** 按像素存的圈占的：一格一个字节，连缩小的几档多三分之一；一个点四个字节，所以是格子数的三分之一。照片、小图、调色都可以有。 */
const masked = ({ area }) => (area?.type === 'pixels' ? (area.of[0] * area.of[1]) / 3 : 0);
/** 一张小图缩到 `n` 分之一是多大。 */
export const sizeAt = (size, n) => size.map((side) => Math.max(1, Math.round(side / n)));
/** 这一档单给不给：缩完还超过 2400 万点的不给，页面停在粗一档。看一眼、写回不经过这里，该多清楚就多清楚。 */
export const sizeGiven = (size, n) => pointsOf(sizeAt(size, n)) <= LIMITS.pixels;
/** 自己的像素要占多少个点。字按最宽最高算；原图、调色没有。 */
function pixelsOf(layer) {
  if (layer.kind === 'picture') return Math.max(layer.of[0] * layer.of[1], layer.size[0] * layer.size[1]);
  if (layer.kind !== 'text') return 0;
  const { t, size, line } = layer.text, rows = t.split('\n');
  return Math.min(LIMITS.pixels, Math.max(...rows.map((row) => row.length)) * size * rows.length * size * line);
}

/** 一层要占的三样：自己的像素、圈、底图（有没有）。 */
const partsOf = (layer) => [pixelsOf(layer), masked(layer), based(layer) ? 1 : 0];
/** 一层合起来占多少个点，估内存用；`whole` 是整张有多少个点。 */
const areaOf = (layer, whole) => (([own, mask, base]) => own + mask + (base * whole) / BASE_SHARE)(partsOf(layer));

/** 这一份是不是只变轻了：删了、藏了、变小了。三样各比各的，一样轻了、一样重了的不算。小图画得小一点也算，哪怕占的是原料那么多。裁剪一律算：它用剩下的，不够就把成品收小（frame.mjs），从来不多占。 */
export function lighter(before, after, path) {
  if (after === null || path === 'frame') return true;
  if (before === null || (before.hidden && !after.hidden)) return false;
  if (after.hidden && !before.hidden) return true;
  const [was, now] = [before, after].map(partsOf);
  if (now.some((v, i) => v !== was[i])) return now.every((v, i) => v <= was[i]);
  if (before.kind !== 'picture' || after.kind !== 'picture') return false;
  return after.size.every((side, i) => side <= before.size[i]) && after.size.some((side, i) => side < before.size[i]);
}

/** 小图、字、圈和底图合起来有几张整图那么大，估内存用。圈停用了的也算：它自己会好，好的那一下没人再问放不放得下。 */
export function layersIn(documents) {
  const { w, h } = documents.get('canvas');
  let area = 0;
  for (const [path, layer] of documents) {
    if (path.startsWith('layers/') && !layer.hidden) area += areaOf(layer, w * h);
  }
  return area / (w * h);
}

/** 存成这种格式，每边最多多少个点；没有自己的限的照画布的。原图就超了的只能看（head.mjs），裁剪做出来的收到它以内（frame.mjs）。 */
export const sideOf = (kind) => ({ jpeg: 65_535, webp: 16_383 })[kind] ?? LIMITS.canvas;
/** 写回时估出来最多多少 MB（2.3 GB）：超了的，这一层就不收。 */
export const MEGABYTES = 2355;
/** 写回时每一百万像素要多少 MB，照噪点最重的图量的：[合成那一步（没算层）, 别的步子里最费的那一步]。 */
export const EACH = { jpeg: [13, 23], png: [18, 26], deep: [25, 33], webp: [11, 34] };
const BASE = 230, LAYER = 4; // 什么都没做先占的；一层整张大的像素，每一百万点占的
/**
 * 改这张图再写回去，最多大约要多少 MB。`layers` 是有几层整张大的像素，小的按面积折。
 * 写回是一步一步接着做的（file.mjs 的 relay），看两步里高的那个：层只在合成时占着，编码时已经放掉了。
 */
export function megabytesOf({ kind, bits = 8, w, h }, layers = 0) {
  const [stack, rest] = EACH[kind === 'png' && bits === 16 ? 'deep' : kind] ?? EACH.png;
  return BASE + ((w * h) / 1e6) * Math.max(stack + LAYER * layers, rest);
}
/** 反过来问：层照旧占着，合成那张画布最多能有多少个点。原图那么多一定放得下，收层的时候就是照它问的。PNG 是几位这里不知道，照 16 位的算。 */
export function pointsFor(documents) {
  const { kind, w, h } = documents.get('canvas'), [stack] = EACH[kind === 'png' ? 'deep' : kind] ?? EACH.deep;
  return Math.max(w * h, Math.floor(((MEGABYTES - BASE) * 1e6 - LAYER * layersIn(documents) * w * h) / stack));
}
