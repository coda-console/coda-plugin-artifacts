// 测试里自己量「压没压」：和 kit 的实现分开写，免得错在一起。
export const angleOf = (element) => (element.turn ?? 0) + (element.type === 'note' ? (element.tilt ?? 0) : 0);

export function cornersOf(box, degrees = 0) {
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const [dx, dy] = [(i * box.w) / 2, (j * box.h) / 2];
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
  });
}

/** 两个转过的矩形隔开多远（沿四条边的法线里最大的那个间隔）；负数是压进去的深度。 */
export function separation(a, b) {
  let widest = -Infinity;
  for (const polygon of [a, b]) {
    for (let side = 0; side < 2; side += 1) {
      const [from, to] = [polygon[side], polygon[side + 1]];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const normal = [-(to[1] - from[1]) / length, (to[0] - from[0]) / length];
      const project = (points) => points.map(([x, y]) => x * normal[0] + y * normal[1]);
      const [p, q] = [project(a), project(b)];
      widest = Math.max(widest, Math.max(...p) - Math.max(...q) > 0 ? Math.min(...p) - Math.max(...q) : Math.min(...q) - Math.max(...p));
    }
  }
  return widest;
}

export const shapeOf = (kit, id) => cornersOf(kit.box(id), angleOf(kit.element(id)));
