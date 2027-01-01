// 一步改了什么，一句话：撤销按钮、版本列表、来信说的是同一句（`座面往上 3 厘米`、`3 件一起挪了`）。不引 node:。
// 两样分开：`changeOf` 从一件前后两份文档里认出改了什么（记版本时算好，随版本记下）；`sentence` 把几件的合成一句。
import { equal } from '../proposal/values.mjs';
import { factsIn, sameTurn } from './edit.mjs';

/** x 左右、y 高、z 前后：正着看模型，往正的那头是右、上、前。 */
const WAYS = [['往左', '往右'], ['往下', '往上'], ['往后', '往前']];
const neat = (value, places) => Number(value.toFixed(places));
const length = (metres) => (metres >= 1 ? `${neat(metres, 2)} 米` : metres >= 0.01 ? `${neat(metres * 100, 1)} 厘米` : `${neat(metres * 1000, 1)} 毫米`);

/** `#rrggbb` 大概叫什么颜色。 */
export function colorName(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const high = Math.max(r, g, b), low = Math.min(r, g, b), spread = high - low, light = (high + low) / 2;
  if (light < 0.12) return '黑色';
  if (light > 0.9) return '白色';
  if (spread < 0.08 || spread / (1 - Math.abs(2 * light - 1)) < 0.15) return light > 0.6 ? '浅灰色' : light < 0.35 ? '深灰色' : '灰色';
  const hue = 60 * (high === r ? ((g - b) / spread + 6) % 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4);
  if (hue >= 12 && hue < 45 && light < 0.42) return '棕色';
  const ends = [[15, '红色'], [40, '橙色'], [65, '黄色'], [170, '绿色'], [200, '青色'], [255, '蓝色'], [290, '紫色'], [345, '粉色']];
  return ends.find(([end]) => hue < end)?.[1] ?? '红色';
}

/** 方向照矩阵转一下、缩一下（不带平移）。 */
const carried = (v, m) => [0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2]);

/**
 * 一件前后两份文档 → `{ path, name, move?, rotate?, scale?, color?, surface?, pic? }`；改的那几样没变的回答 null。
 * 认的那半不一样的（外面换了原件）不是谁改了这一件，也是 null。
 * `about()`（只在真改了东西时才问）：{ name: 这一件现在的叫法, above: 上面改过的几层各自的矩阵，从上一层到整个模型 }。
 * `move` 记的是过了上面几层以后、画面上看到的那一下：上面转过、缩过，存的三个轴跟着转、跟着缩。
 */
export function changeOf(path, before, after, about = () => ({})) {
  if (!before || !after || !equal(factsIn(before), factsIn(after))) return null;
  const out = {};
  const move = [0, 1, 2].map((k) => (after.move?.[k] ?? 0) - (before.move?.[k] ?? 0));
  if (move.some((d) => d !== 0)) out.move = move;
  const turn = [0, 1, 2].map((k) => { const d = ((after.rotate?.[k] ?? 0) - (before.rotate?.[k] ?? 0)) % 360; return Math.abs(d) > 180 ? d - Math.sign(d) * 360 : d; });
  if (!sameTurn(before.rotate, after.rotate)) out.rotate = turn;
  const [was, now] = [before.scale ?? 1, after.scale ?? 1];
  if (was !== now) out.scale = [was, now];
  const kinds = new Set([...Object.keys(before.paint ?? {}), ...Object.keys(after.paint ?? {})]);
  for (const k of kinds) {
    const [a, b] = [before.paint?.[k] ?? {}, after.paint?.[k] ?? {}];
    // null 是退回原件的颜色。
    if (a.color !== b.color) out.color = [...(out.color ?? []), b.color ?? null];
    if (a.rough !== b.rough || a.metal !== b.metal) out.surface = true;
    if (Boolean(a.plain) !== Boolean(b.plain)) out.pic = !b.plain;
  }
  if (!Object.keys(out).length) return null;
  const { name, above = [] } = about();
  if (out.move) out.move = above.reduce(carried, out.move);
  return { path, name: name ?? (path === 'model' ? '整个模型' : before.name || '一件'), ...out };
}

const colorOf = (colors) => {
  if (colors.every((one) => one === null)) return '换回原来的颜色';
  const names = new Set(colors.map((one) => one && colorName(one)));
  const [only] = names;
  return names.size === 1 && only ? `换成${only}` : '换了颜色';
};

function one({ move, rotate, scale, color, surface, pic }) {
  const said = [];
  if (move) {
    // 转过以后算出来的别的轴不会正好是零。
    const moved = [0, 1, 2].filter((k) => Math.abs(move[k]) > 1e-6);
    said.push(moved.length === 1 ? `${WAYS[moved[0]][move[moved[0]] > 0 ? 1 : 0]} ${length(Math.abs(move[moved[0]]))}` : `挪了 ${length(Math.hypot(...move))}`);
  }
  if (rotate) {
    const turned = rotate.filter((d) => d !== 0);
    said.push(turned.length === 1 ? `转了 ${neat(Math.abs(turned[0]), 1)} 度` : '转了个角度');
  }
  if (scale) said.push(scale[1] === 1 ? '改回原来大小' : `${scale[1] > scale[0] ? '放大' : '缩小'}到 ${neat(scale[1], 2)} 倍`);
  if (color) said.push(colorOf(color));
  if (surface) said.push('改了质感');
  if (pic !== undefined) said.push(pic ? '开回花纹' : '改成只用颜色');
  return said.join('、');
}

/** 几件的合成一句；一样都没改的回答空串。几件一起转、一起缩，各件还各挪了一点：照转、缩说。 */
export function sentence(changes) {
  const list = changes.filter(Boolean);
  if (list.length === 0) return '';
  // 叫法是文件里写的，长的截一截；末尾是数字、字母的和后面隔一格（`腿 2 往上 1 米`）。
  const named = (name) => (name.length > 20 ? `${name.slice(0, 20)}…` : /[\w]$/.test(name) ? `${name} ` : name);
  if (list.length === 1) return `${named(list[0].name)}${one(list[0])}`;
  const kinds = new Set(list.flatMap((change) => Object.keys(change).filter((key) => key !== 'path' && key !== 'name')));
  const only = (...allowed) => kinds.has(allowed[0]) && [...kinds].every((kind) => allowed.includes(kind));
  const many = `${list.length} 件`;
  if (only('rotate', 'move')) return `${many}一起转了`;
  if (only('scale', 'move')) return `${many}一起改了大小`;
  if (only('move')) return `${many}一起挪了`;
  if (only('color')) return `${many}${colorOf(list.flatMap((change) => change.color))}`;
  return `改了 ${many}`;
}
