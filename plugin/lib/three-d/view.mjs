// 从哪看、哪一刻：写法只在这一处读和写；灯和镜头的数也放这里。页面、后台画图、模块共用，不引 node:、不引 three。
// 写法见 README.md「角度、时刻、点」。读不懂的回 { problem }，不抛。
import { matchParts } from './parts.mjs';

/** 竖直视场角（度）。页面和后台画图用同一个。 */
export const FOV = 32;
/** 一盏平行光加天地光，不加环境光。颜色是线性的；`dir` 从物体指向灯。 */
export const LIGHT = Object.freeze({
  dir: Object.freeze([0.45, 0.8, 0.6].map((v) => v / Math.hypot(0.45, 0.8, 0.6))),
  color: Object.freeze([2.2, 2.2, 2.2]),
  sky: Object.freeze([2, 2, 2]),
  ground: Object.freeze([0.35, 0.32, 0.3]),
});

const RAD = Math.PI / 180;
/** 整个放进画面时左右各留多少点。页面上下另有两条要让开，后台画图上下也照这个数。 */
export const MARGIN = 14;
/** 看那一点有没有被挡着：查到离它还差一点为止，贴着它的面不算挡。`far`：眼睛离那一点多远；`big`：整个模型的半径。 */
export const reach = (far, big) => far * 0.995 - big * 0.004;
/** 刚打开时的角度（弧度）。 */
export const OPEN = Object.freeze({ yaw: 30 * RAD, pitch: 18 * RAD });

/** `视角` 菜单那几个：头一个词是写出来用的，后面的读得进来。角度是弧度。 */
export const VIEWS = Object.freeze([
  { words: ['刚打开时', '打开'], ...OPEN },
  { words: ['正面', '正', '前'], yaw: 0, pitch: 0.08 },
  { words: ['背面', '背', '后'], yaw: Math.PI, pitch: 0.08 },
  { words: ['左面', '左'], yaw: -Math.PI / 2, pitch: 0.08 },
  { words: ['右面', '右'], yaw: Math.PI / 2, pitch: 0.08 },
  { words: ['顶上', '顶', '上'], yaw: 0, pitch: 1.55 },
  { words: ['底下', '底', '下'], yaw: 0, pitch: -1.55 },
].map(Object.freeze));

/** 从对着的那一点指向眼睛的方向（单位向量）。yaw 0 是从 +Z 看，正的往 +X 转；pitch 正的在上面。 */
export const directionOf = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];

/* ---- 从一个角度看过去：对着哪、离多远。页面和后台画图都问这里 ---- */

/** 整个放进来时边上再松一点；凑近一件时比贴着边退远多少，最近到模型半径的几分之几。 */
const LOOSE = 1.12, BACK_OFF = 1.35, NEAREST = 0.12;

/** 这个角度下镜头的右、上、后（从对着的那点指向眼睛），三个单位向量。头永远朝上。 */
export function axesOf(yaw, pitch) {
  const back = directionOf(yaw, pitch), right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  return { right, up, back };
}

/** 这几段数（x y z 连着排）合起来的外框中心和半径（半条对角线）；没有点、或缩成一个点的半径记 1。 */
export function extent(arrays) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const array of arrays) {
    for (let i = 0; i < array.length; i++) {
      const v = array[i], k = i % 3;
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  if (!(min[0] <= max[0])) return { center: [0, 0, 0], radius: 1 };
  const radius = Math.hypot(...max.map((v, k) => v - min[k])) / 2;
  return { center: min.map((v, k) => (v + max[k]) / 2), radius: Number.isFinite(radius) && radius > 0 ? radius : 1 };
}

/**
 * 从 `yaw`、`pitch` 看过去，把 `arrays` 里的点全放进 `w`×`h` 的画面：→ { yaw, pitch, dist, target }。
 * `insets`：{ top, right, bottom, left }，四边各留多少点，由调用的一方给；`big`：整个模型的半径。
 * 摆出来是：这些点投在画面正中，紧的那一头占留出来那一块的 1/1.12。要让正中落在不对称的留边中间，
 * 由调用的一方把画面中心挪过去（页面挪；后台四边留得一样多）。
 */
export function fit(arrays, { yaw, pitch, w, h, insets, big }) {
  const { right, up, back } = axesOf(yaw, pitch), slope = Math.tan((FOV * Math.PI) / 360);
  const halfW = (slope * Math.max(80, w - insets.left - insets.right)) / h / LOOSE;
  const halfH = (slope * Math.max(80, h - insets.top - insets.bottom)) / h / LOOSE;
  const from = extent(arrays).center;
  /** 每个点相对外框中心：往右多少、往上多少、朝眼睛这边多少。 */
  const each = (visit) => {
    for (const array of arrays) {
      for (let i = 0; i < array.length; i += 3) {
        const dx = array[i] - from[0], dy = array[i + 1] - from[1], dz = array[i + 2] - from[2];
        visit(dx * right[0] + dy * right[1] + dz * right[2], dx * up[0] + dy * up[1] + dz * up[2], dx * back[0] + dy * back[1] + dz * back[2]);
      }
    }
  };

  // 离多远一步算得出，不用试：眼睛离 far 时，横着能放下要有一个中心 c，使每个点 |x − c| ≤ halfW·(far − z)，
  // 也就是 far ≥ (max(x + halfW·z) − min(x − halfW·z)) / 2halfW；竖着同理。
  let a = -Infinity, b = Infinity, c = -Infinity, d = Infinity, front = -Infinity;
  each((x, y, z) => {
    a = Math.max(a, x + halfW * z);
    b = Math.min(b, x - halfW * z);
    c = Math.max(c, y + halfH * z);
    d = Math.min(d, y - halfH * z);
    front = Math.max(front, z);
  });
  if (!(front > -Infinity)) return { yaw, pitch, dist: big * 3, target: from }; // 一个点都没有
  const dist = Math.max((a - b) / 2 / halfW, (c - d) / 2 / halfH, front / 0.95, big * 0.06);

  // 再定对着哪：投出来的左右两头、上下两头各自对称。找当下顶在两头的那两个点解一次，顶着的换了就再来。
  const axis = () => ({ at: 0, low: -Infinity, high: Infinity, done: false });
  const across = axis(), along = axis();
  const solve = (one, most, least) => {
    const sum = most.p + least.p;
    if (sum > 0) one.low = one.at;
    else one.high = one.at;
    let next = (most.v / most.z + least.v / least.z) / (1 / most.z + 1 / least.z);
    one.done = Math.abs(next - one.at) <= big * 1e-9; // 解出来就是现在这儿：定了
    // 没定又跳出了已经夹住的那一段，退回对半分
    if (!one.done && !(next > one.low && next < one.high) && Number.isFinite(one.low + one.high)) next = (one.low + one.high) / 2;
    one.at = next;
  };
  for (let round = 0; round < 40 && !(across.done && along.done); round++) {
    const ends = [0, 1, 2, 3].map((n) => ({ p: n % 2 ? Infinity : -Infinity, v: 0, z: 1 }));
    const [east, west, top, bottom] = ends;
    each((x, y, z) => {
      const deep = dist - z, px = (x - across.at) / deep, py = (y - along.at) / deep;
      if (px > east.p) [east.p, east.v, east.z] = [px, x, deep];
      if (px < west.p) [west.p, west.v, west.z] = [px, x, deep];
      if (py > top.p) [top.p, top.v, top.z] = [py, y, deep];
      if (py < bottom.p) [bottom.p, bottom.v, bottom.z] = [py, y, deep];
    });
    solve(across, east, west);
    solve(along, top, bottom);
  }
  return { yaw, pitch, dist, target: from.map((v, k) => v + right[k] * across.at + up[k] * along.at) };
}

/** 凑近一件：`turn` 是刚好放进它的那一眼（{@link fit}），再退开一点，周围看得到一些。 */
export const closer = (turn, big) => ({ ...turn, dist: Math.max(turn.dist * BACK_OFF, big * NEAREST) });

/** 眼睛离对着的那点 `dist` 远时，近处、远处切在哪。 */
export const planes = (dist, big) => [Math.max(dist * 0.01, (dist - big * 3) * 0.5), dist + big * 4];

// ---- 数 ----

const NUMBER = /^-?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i;
const numberOf = (text) => (NUMBER.test(text) && Number.isFinite(Number(text)) ? Number(text) : null);
/** 四位有效数字；写出来再读回、再写一字不差。 */
const four = (value) => {
  if (!Number.isFinite(value)) throw new RangeError('坐标应为有限的数');
  return String(Number(value.toPrecision(4)) + 0); // +0：-0 写成 0
};

/** `[x,y,z]`：那一件自己的坐标，单位照文件。 */
export const writePoint = (point) => `[${point.map(four).join(',')}]`;
/** 方括号里的那段 → [x, y, z]；不是三个数回 null。 */
export function readPoint(inner) {
  const values = String(inner).split(',').map((one) => numberOf(one.trim()));
  return values.length === 3 && values.every((value) => value !== null) ? values : null;
}

// ---- 时刻 ----

const INDEXED = /^第([1-9]\d*)段$/;
/** 写进一行地址里会把那一行断开的字。 */
const BREAKS = /[\p{Cc}\u2028\u2029]/u;
/** 第 `index` 段动画叫什么：文件原名；没名字、重名、原名长得像「第2段」、或带着换行这类字的叫 `第N段`。`clips`：model.clips。 */
export function clipKey(clips, index) {
  const name = clips[index]?.name ?? '';
  return name !== '' && !INDEXED.test(name) && !BREAKS.test(name) && clips.filter((clip) => clip.name === name).length === 1 ? name : `第${index + 1}段`;
}
/** 叫这个的是第几段；没有回 -1。 */
export function clipIndex(clips, key) {
  const numbered = INDEXED.exec(key);
  if (numbered) return Number(numbered[1]) <= clips.length ? Number(numbered[1]) - 1 : -1;
  return clips.findIndex((clip, index) => clip.name === key && clipKey(clips, index) === key);
}
/**
 * 位置上记的那一份原件（`src`，原件哈希的前 16 位）是不是这张表的（`model.src`）。没记的当是。
 * 只在一版里作数的号照它分：零件的号、`第N段`。
 */
export const sameSource = (location, model) => location.src === undefined || (typeof model?.src === 'string' && typeof location.src === 'string' && model.src.startsWith(location.src));

/** 曲线一样的两段，动的是不是同样那几个（`match`：matchParts 的结果）：true、false，不知道是 undefined。 */
function sameMoved(a, b, match, sameForm) {
  if (!a.moves || !b.moves) return undefined;
  const hits = a.moves.map((group) => group.map((id) => match.get(`parts/${id}`)));
  const text = (groups) => JSON.stringify(groups.map((group) => group.sort()));
  const held = hits.flat().some((hit) => !hit?.to) ? undefined
    : !hits.flat().some((hit) => hit.into) && text(hits.map((group) => group.map((hit) => hit.to))) === text(b.moves.map((group) => group.map((id) => `parts/${id}`)));
  const [[at, name], [atNow, nameNow]] = [a.rest ?? [], b.rest ?? []];
  const named = name && nameNow ? name === nameNow : undefined;
  // 节点号只在 `form` 一样时作数；那时还可能在长得一样的几个之间对调，名字说的不一样就是不知道。
  const loose = !a.rest || (!sameForm ? named : named === undefined || named === (at === atNow) ? at === atNow : undefined);
  return held === false || loose === false ? false : held && loose;
}

/**
 * 换了文件，哪一段动画是从前哪一段：只有这一处答，凭什么见 README.md 那张表。`match`：这两张零件表 matchParts 的结果。
 * → Map：旧下标 → { to 新下标, changed 动作变了没有（有一边没记的不算变） }，说不准的不在里面。
 */
export function matchClips(before, after, match = matchParts(before, after)) {
  const [old, next] = [before.get('model'), after.get('model')], [was, now] = [old?.clips ?? [], next?.clips ?? []];
  // 同一份原件（只是改过几样）：段就是那几段，不用认。
  if (old?.src && old.src === next?.src) return new Map(was.slice(0, now.length).map((_, i) => [i, { to: i, changed: false }]));
  const sameForm = Boolean(old?.form) && old.form === next?.form;
  const matched = new Map(), used = new Set();
  /** 还没配上的里，两边各有哪几段对得上：各一段就配；`inOrder`：几段一样多的按先后配。 */
  const pair = (fits, inOrder = false) => {
    const [left, right] = [[...was.keys()].filter((i) => !matched.has(i)), [...now.keys()].filter((i) => !used.has(i))];
    for (const i of left) {
      const to = right.filter((j) => fits(was[i], now[j])), from = to.length > 0 ? left.filter((k) => fits(was[k], now[to[0]])) : [];
      if (to.length !== from.length || !(to.length === 1 || (inOrder && to.length > 0))) continue;
      const j = to[from.indexOf(i)];
      matched.set(i, { to: j, changed: Boolean(was[i].curves && now[j].curves) && (was[i].curves !== now[j].curves || sameMoved(was[i], now[j], match, sameForm) === false) });
      used.add(j);
    }
  };
  const curves = (a, b) => a.curves !== undefined && a.curves === b.curves, named = (a, b) => a.name === b.name, long = (a, b) => a.long === b.long;
  const same = (a, b) => curves(a, b) && sameMoved(a, b, match, sameForm) === true;
  const once = (clips, one) => clips.filter((clip) => curves(clip, one)).length === 1;
  pair((a, b) => same(a, b) && named(a, b) && long(a, b), true);
  pair(same);
  pair((a, b) => curves(a, b) && once(was, a) && once(now, b) && sameMoved(a, b, match, sameForm) !== false);
  pair((a, b) => named(a, b) && long(a, b));
  pair(named);
  return matched;
}

/**
 * 换了文件：从前叫 `key` 的那一段（{@link matchClips}）现在叫什么；认不出回 ''（{@link momentAt} 当它没了）。
 * 没有从前那张表（`before` 没给）时号认不了，名字还照旧。
 */
export function clipNow(before, after, key, match) {
  if (!before) return INDEXED.test(key) ? '' : key;
  const hit = matchClips(before, after, match).get(clipIndex(before.get('model').clips, key));
  return hit ? clipKey(after.get('model').clips, hit.to) : '';
}

/** 写到百分之一；这样写成 0 的写到百万分之一：「0 秒」只留给开头。写过的再写一遍不变。 */
const written = (time) => {
  const fine = Math.round(time * 1e6) / 1e6;
  return Math.round(time * 100) / 100 || Math.round(fine * 100) / 100 || fine + 0;
};
/** 秒数的写法。 */
export const roundTime = (time) => {
  if (!(time >= 0 && time < 1e7)) throw new RangeError('时刻应为 0 到一千万秒');
  return written(time);
};
/**
 * 此刻停在哪：第 `index` 段的第 `time` 秒 → { clip, time }，批注、焦点、地址记的都是它；没有这一段回 {}。
 * 表里的长短只有 6 位有效数字：真停在末尾的，照表里的长短写。
 */
export const thisMoment = (clips, index, time) => (clips[index] ? { clip: clipKey(clips, index), time: roundTime(time >= clips[index].long * (1 - 1e-5) ? clips[index].long : time) } : {});

// `%`、`]`、`「` 和控制字符按 URL 的写法；空格原样（最后一个空格后面是秒数）。
const escapeName = (name) => name.replace(/[%\]「\u0000-\u001f\u007f\u2028\u2029]/g, (one) => encodeURIComponent(one));
const unescapeName = (name) => name.replace(/(%[0-9a-f]{2})+/gi, (run) => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
});

/**
 * 批注记的那一刻（place.clip、place.time）在这一版里是哪一刻：→ { index, clip, time, changed }。没记那一刻回 null。
 * `changed`：null 还是那一刻；'short' 那一段变短了，停在末尾；'gone' 那一段没了，停在第一段开头（一段都没有了：index -1、没有 clip）。
 * 后台画图、一行地址、页面都只问这里。长短照写进地址的精度比。`model`：手上这一版的 `model` 那一份（`src`、`clips`）。
 * 记的是 `第N段`、`place.src` 又对不上 `model.src` 的，算 'gone'：那个号换了文件不照着取。
 */
export function momentAt(model, place) {
  if (typeof place?.clip !== 'string') return null;
  const { clips } = model;
  // `第N段` 只在记它的那一版里作数：换过了的当那一段没了，不照号取。
  const time = place.time ?? 0, at = INDEXED.test(place.clip) && !sameSource(place, model) ? -1 : clipIndex(clips, place.clip);
  if (at < 0) return clips.length === 0 ? { index: -1, time: 0, changed: 'gone' } : { index: 0, clip: clipKey(clips, 0), time: 0, changed: 'gone' };
  const { long } = clips[at];
  if (!Number.isFinite(long) || !(written(time) >= written(long))) return { index: at, clip: place.clip, time, changed: null };
  return { index: at, clip: place.clip, time: long, changed: written(time) > written(long) ? 'short' : null };
}
/** 换过的那一句：地址后面、图底下那条字、页面的提示说的是同一句。 */
export const momentNote = (changed) => (changed === 'gone' ? '当时那段动画找不到了' : '当时那段动画变短了');

/** `Walking 1.3s`：一行地址的方括号里装的这一段，转义归写地址的那一处。`clip` 是 {@link clipKey} 给的那个叫法。 */
export const plainMoment = (clip, time) => `${clip} ${roundTime(time)}s`;
/** `[Walking 1.3s]`：`area` 里写的样子。 */
export const writeMoment = (clip, time) => `[${escapeName(plainMoment(clip, time))}]`;
/**
 * 解过转义的 `段名 1.3s` → { clip, time }。一行地址里拆出来的方括号走这个。
 * 不是时刻回 null；段名在 `clips` 里没有、或超过了那一段的长度，回 { problem }。长短照写进地址的精度比：停在末尾写出来的数得收。
 */
export function momentIn(plain, clips) {
  const found = /^([\s\S]+) ([^ ]+)s$/.exec(String(plain));
  const time = found && numberOf(found[2]);
  if (time === null || !(time >= 0 && time < 1e7)) return null;
  const clip = found[1];
  const at = clipIndex(clips, clip);
  if (at < 0) return { problem: `没有叫「${clip}」的动画` };
  const { long } = clips[at];
  if (Number.isFinite(long) && written(time) > written(long)) return { problem: `「${clip}」一共 ${written(long)} 秒，没有 ${roundTime(time)} 秒` };
  return { clip, time: roundTime(time) };
}
/** 方括号里的原文（`area` 里写的，还没解转义）→ 同 {@link momentIn}。 */
export const readMoment = (inner, clips) => momentIn(unescapeName(String(inner)), clips);

// ---- area ----

const degrees = (radians) => {
  const turned = Math.round((radians / RAD) * 10) / 10 + 0;
  return turned;
};
/** 绕转的度数收到 (-180, 180]、到 0.1 度。先舍入再判半圈：-179.96 舍成 -180，也得写 180。 */
const wrap = (value) => {
  const turned = Math.round(((((value + 180) % 360) + 360) % 360 - 180) * 10) / 10 + 0;
  return turned === -180 ? 180 : turned;
};
const sameAngle = (preset, yaw, pitch) => wrap(preset.yaw / RAD) === yaw && degrees(preset.pitch) === pitch;

function readAngle(word) {
  const preset = VIEWS.find((view) => view.words.includes(word));
  if (preset) return { yaw: preset.yaw, pitch: preset.pitch };
  const pair = word.split(/[,，]/).map(numberOf);
  if (pair.length !== 2 || pair.some((value) => value === null)) return null;
  const [yaw, pitch] = pair;
  return Math.abs(pitch) <= 90 ? { yaw: wrap(yaw) * RAD, pitch: pitch * RAD } : { problem: '抬高多少度要在 -90 到 90 之间' };
}

/**
 * `area` 那一串：`左`、`35,20`（绕着转多少度、抬高多少度）、`[Walking 1.3s]`，两样都写用空格隔开。
 * → { yaw?, pitch?（弧度）, clip?, time? }；读不懂回 { problem }。空串回 {}。
 */
export function readArea(text, clips = []) {
  const out = {};
  let rest = String(text);
  const open = rest.indexOf('[');
  if (open >= 0) {
    const close = rest.indexOf(']', open);
    if (close < 0) return { problem: '时刻的方括号没收住' };
    const moment = readMoment(rest.slice(open + 1, close), clips);
    if (moment === null) return { problem: '时刻写成 [段名 1.3s]' };
    if (moment.problem) return moment;
    Object.assign(out, moment);
    rest = `${rest.slice(0, open)} ${rest.slice(close + 1)}`;
  }
  const word = rest.trim().replace(/\s*([,，])\s*/g, '$1');
  if (word === '') return out;
  const angle = readAngle(word);
  if (angle === null) return { problem: `认不得「${word}」：写 ${VIEWS.map((view) => view.words[0]).join('、')}，或两个度数如 35,20` };
  return angle.problem ? angle : { ...angle, ...out };
}

/** {@link readArea} 反过来：和菜单对得上的写词，别的写两个度数（到 0.1 度）。 */
export function writeArea({ yaw, pitch, clip, time }) {
  const parts = [];
  if (yaw !== undefined && pitch !== undefined) {
    const [a, b] = [wrap(yaw / RAD), degrees(pitch)];
    parts.push(VIEWS.find((view) => sameAngle(view, a, b))?.words[0] ?? `${a},${b}`);
  }
  if (clip !== undefined && time !== undefined) parts.push(writeMoment(clip, time));
  return parts.join(' ');
}

// ---- 给人看的方位 ----

const SIDES = ['后', '左后', '左', '左前', '前', '右前', '右', '右后', '后'];
/** 从哪看的，照 view.mjs 的角度说：0 是正面，正的往右转，抬高正的在上面。 */
export function fromWhere(turn) {
  if (!Number.isFinite(turn?.yaw) || !Number.isFinite(turn?.pitch)) return undefined;
  const degrees = 180 / Math.PI, pitch = turn.pitch * degrees;
  if (pitch >= 60) return '顶上';
  if (pitch <= -60) return '底下';
  const yaw = ((turn.yaw * degrees % 360) + 540) % 360 - 180;
  return `${SIDES[Math.round(yaw / 45) + 4]}${pitch >= 20 ? '上' : pitch <= -20 ? '下' : ''}方`;
}
