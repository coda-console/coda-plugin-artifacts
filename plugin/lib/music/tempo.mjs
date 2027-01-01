// 数和拍秒换算。不引 node:。

/** 时间一律取六位小数。 */
export const q = (value) => Math.round(value * 1e6) / 1e6 + 0;

/**
 * 拍和秒互换。`points` 是按位置排好的 [{ p, bpm, line }]，`p` 按 `unit`（'beats' | 'seconds'）记；
 * line 表示到下一个点之间速度直着变。第一个点之前、最后一个点之后速度不变。
 */
export function tempoMap(points, unit) {
  const list = points.length > 0 ? points : [{ p: 0, bpm: 120, line: false }];
  const beats = unit === 'beats';
  /** 每段斜率：每单位位置 bpm 变多少。 */
  const slope = list.map((one, i) => {
    const next = list[i + 1];
    return one.line && next !== undefined && next.p > one.p && next.bpm !== one.bpm ? (next.bpm - one.bpm) / (next.p - one.p) : 0;
  });
  /** 从第 i 个点走 d（按 unit），另一种单位走了多少。 */
  const across = (i, d) => {
    const { bpm } = list[i];
    const k = d < 0 ? 0 : slope[i];
    if (beats) return k === 0 ? (60 * d) / bpm : (60 / k) * Math.log((bpm + k * d) / bpm);
    return (bpm * d + (k * d * d) / 2) / 60;
  };
  /** 反过来：另一种单位走了 e，unit 上走了多少。 */
  const back = (i, e) => {
    const { bpm } = list[i];
    const k = e < 0 ? 0 : slope[i];
    if (beats) return k === 0 ? (e * bpm) / 60 : (bpm * Math.expm1((k * e) / 60)) / k;
    return k === 0 ? (60 * e) / bpm : (Math.sqrt(bpm * bpm + 120 * k * e) - bpm) / k;
  };
  /** 每个点在另一种单位里的位置。 */
  const other = new Array(list.length);
  other[0] = beats ? (60 * list[0].p) / list[0].bpm : (list[0].bpm * list[0].p) / 60;
  for (let i = 1; i < list.length; i += 1) other[i] = other[i - 1] + across(i - 1, list[i].p - list[i - 1].p);
  /** 最后一个不超过 value 的点。 */
  const before = (key, value) => {
    let low = 0;
    let high = list.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (key(mid) <= value) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const forward = (p) => {
    const i = before((n) => list[n].p, p);
    return other[i] + across(i, p - list[i].p);
  };
  const reverse = (e) => {
    const i = before((n) => other[n], e);
    return list[i].p + back(i, e - other[i]);
  };
  return beats ? { toSec: forward, toBeat: reverse } : { toSec: reverse, toBeat: forward };
}
