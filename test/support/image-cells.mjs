// 随机的按像素存的圈：蒙版解开的样子，和文档里的那几项。不引三个图片库。
/** 一张随机的蒙版 { w, h, data }：几块实心的、一块渐变的、一块没圈着的，四边有的碰着有的不碰。 */
export function randomMask(r, w, h) {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < 4; i++) {
    const [x0, y0, x1, y1] = [r.int(w), r.int(h), r.int(w + 1), r.int(h + 1)], value = r.pick([255, 255, 128, 0, null]);
    for (let y = Math.min(y0, y1); y < Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x < Math.max(x0, x1); x++) data[y * w + x] = value ?? (x * 7 + y * 3) & 255;
  }
  return { w, h, data };
}
/** 摆在 `canvas` 上哪一块：{ of, box }，一格一到四个点，可以伸到画布外面。 */
export function randomBox(r, { w, h }) {
  const k = 1 + r.int(4), side = (long) => { const cells = 3 + r.int(Math.max(4, Math.ceil(long / k))); return [cells, Math.round((r.int(long + 20) - 20 - cells * k * 0.3) / k) * k + 0]; };
  const [[a, x], [b, y]] = [side(w), side(h)];
  return { of: [a, b], box: [x, y, a * k, b * k] };
}
