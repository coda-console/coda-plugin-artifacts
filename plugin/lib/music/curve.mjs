// 一组自动化的点（速度、拍号、音量、别的参数）当成一条随时间变的线来读。不引 node:。
import { number, text } from './daw.mjs';
import { q } from '../timeline/q.mjs';

const POINTS = new Set(['RealPoint', 'BoolPoint', 'EnumPoint', 'IntegerPoint', 'TimeSignaturePoint']);

/** 一点上写着的值，连着元素名；不算时间和怎么连到下一点。`set` 盖过几个属性。 */
export function valueOf(child, set = {}) {
  const all = new Map([...child.attrs].map(([name, { value }]) => [name, value]));
  for (const [name, value] of Object.entries(set)) all.set(name, String(value));
  return [child.name, ...[...all].filter(([name]) => name !== 'time' && name !== 'interpolation').map(([name, value]) => `${name}=${value}`).sort()].join(' ');
}

/** 照先后的几点：[{ child, p（它自己的单位）, at（编排里的哪一刻）, line: 直着变到下一点 }]；读不准的回一句话。 */
export function curveOf({ element, unit }, clock) {
  const list = [];
  for (const child of element.children) {
    if (child.name === 'Target') continue;
    const p = number(child, 'time'), shape = text(child, 'interpolation');
    if (!POINTS.has(child.name) || typeof p !== 'number' || p < 0) return '里有认不得的点';
    if (shape !== undefined && shape !== 'linear' && shape !== 'hold') return `里有一种曲线（${shape.slice(0, 20)}），切开以后补不准`;
    list.push({ child, p, at: q(clock.from[unit](p)), line: shape === 'linear' });
  }
  list.sort((a, b) => a.p - b.p);
  // 最后一点后面没有可去的，写着 linear 也是停着：时间搬动以后它后面会有点，照写就成了变过去。
  if (list.length > 0) list.at(-1).line = false;
  return list;
}

/** 两点之间直着变，第 `p` 刻是多少；有一头不是数的（比如负无穷分贝）算不出来，回 null。 */
export function between(a, b, p) {
  const [from, to] = [a, b].map(({ child }) => number(child, 'value'));
  if (typeof from !== 'number' || typeof to !== 'number') return null;
  return p >= b.p ? to : from + ((to - from) * (p - a.p)) / (b.p - a.p);
}
