// 两份圈是不是同一块：都铺成「哪几格、各多少」，留不留空边不算；比的是格数和摘要，不拿整张去 deepEqual（不相等时算差别，内存照格数的平方涨）。
import { createHash } from 'node:crypto';
const seen = (x0, y0, w, data) => {
  const out = new Map();
  for (let i = 0; i < data.length; i += 1) if (data[i]) out.set(`${x0 + (i % w)},${y0 + Math.floor(i / w)}`, data[i]);
  return `${out.size} 格 ${createHash('sha256').update([...out].sort(([a], [b]) => (a < b ? -1 : 1)).join(';')).digest('hex')}`;
};
/** 文件里的一圈。 */
export async function at(masks, area) {
  const { w, data } = await masks.wait(area), cell = area.box[2] / w;
  return seen(area.box[0] / cell, area.box[1] / cell, w, data);
}
/** 手上的一圈。 */
at.ring = ({ mask: { at: [x, y], w, data } }) => seen(x, y, w, data);
