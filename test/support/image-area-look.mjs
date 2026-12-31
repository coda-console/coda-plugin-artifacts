// 两份圈是不是同一块：都铺成「哪几格、各多少」来比，留不留空边不算。
const seen = (x0, y0, w, data) => {
  const out = new Map();
  for (let i = 0; i < data.length; i += 1) if (data[i]) out.set(`${x0 + (i % w)},${y0 + Math.floor(i / w)}`, data[i]);
  return Object.fromEntries([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
};
/** 文件里的一圈。 */
export async function at(masks, area) {
  const { w, data } = await masks.wait(area), cell = area.box[2] / w;
  return seen(area.box[0] / cell, area.box[1] / cell, w, data);
}
/** 手上的一圈。 */
at.ring = ({ mask: { at: [x, y], w, data } }) => seen(x, y, w, data);
