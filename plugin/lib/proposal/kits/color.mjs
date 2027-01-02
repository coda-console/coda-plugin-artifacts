// 颜色和夹数：几个格式的 kit 共用，照源码经 `uses` 送进 Worker（../sandbox.mjs），只能用彼此和内置的东西。
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const lerp = (from, to, t) => from + (to - from) * t;
export const number = (value, what) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what}要是一个数，现在是 ${JSON.stringify(value)}`);
  return value;
};

export const rgb = (color) => {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`颜色要写成 #rrggbb，现在是 ${JSON.stringify(color)}`);
  return [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
};
export const hexOf = (channels) => `#${channels.map((one) => clamp(Math.round(one), 0, 255).toString(16).padStart(2, '0')).join('')}`;
/** '#rrggbb' → { h: 0～360, s: 0～1, l: 0～1 }。 */
export const hsl = (color) => {
  const [r, g, b] = rgb(color).map((one) => one / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b), l = max - d / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: d / (1 - Math.abs(2 * l - 1)), l };
};
/** { h, s, l } → '#rrggbb'；h 绕圈，s、l 夹在 0～1。 */
export const hex = ({ h, s, l }) => {
  const light = clamp(number(l, 'l '), 0, 1), reach = clamp(number(s, 's '), 0, 1) * Math.min(light, 1 - light), turn = ((number(h, 'h ') % 360) + 360) % 360;
  return hexOf([0, 8, 4].map((n) => {
    const k = (n + turn / 30) % 12;
    return (light - reach * clamp(Math.min(k - 3, 9 - k), -1, 1)) * 255;
  }));
};
/** 在一个颜色上加一点：shift('#336699', { h: 20, s: 0.1, l: -0.05 })。 */
export const shift = (color, { h = 0, s = 0, l = 0 } = {}) => {
  const was = hsl(color);
  return hex({ h: was.h + h, s: was.s + s, l: was.l + l });
};
/** 看着就是灰的（最大和最小差不到 24）：调浓只会冒出一种没来由的颜色。 */
export const isGray = (color) => {
  const all = rgb(color);
  return Math.max(...all) - Math.min(...all) < 24;
};
/** 从 from 走到 to 的 t 成。 */
export const mix = (from, to, t) => {
  const end = rgb(to);
  return hexOf(rgb(from).map((one, i) => lerp(one, end[i], clamp(t, 0, 1))));
};
/** 两个颜色的对比度，1～21。 */
export const contrast = (one, other) => {
  const [a, b] = [one, other].map((color) => {
    const [r, g, b] = rgb(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  });
  return Math.max(a, b) / Math.min(a, b);
};

/** 互相引用，一个都不能少。 */
export const KIT = Object.freeze({ clamp, lerp, number, rgb, hexOf, hsl, hex, shift, isGray, mix, contrast });
