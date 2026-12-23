// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手指点一下就放：放在哪。看得见的范围里离中间最近的一块空处，和别的东西隔开 `gap`；一块也没有，就从中间往下找第一块空处，由调用的人把画面挪过去。
 * 找得到就一定不压着东西：不是隔几格试一次，是把每一样占的范围排开以后算出来的。
 */

import { arrowHeads, arrowPolyline, elementBoundsWithTitle, measuredArrowGeometry, measuredArrowLabelBox, type BoardElement, type Box, type ElementMeasures } from '@openartifactsai/whiteboard-core';

export interface Spot {
  /** 左上角。 */
  x: number;
  y: number;
  /** 整个都在看得见的范围里。 */
  seen: boolean;
}

/** `want` 附近、不落在任何一段里面的最近的值（段是开的，贴着边算空处）；`down` 只往大的方向找。 */
function nearestFree(want: number, spans: [number, number][], down: boolean): number[] {
  spans.sort((a, b) => a[0] - b[0]);
  let [low, high] = [want, want];
  let hit = false;
  for (const [from, to] of spans) {
    if (from < high && to > high) [high, hit] = [to, true];
  }
  if (!hit || down) return [high];
  for (const [from, to] of spans.sort((a, b) => b[1] - a[1])) if (from < low && to > low) low = from;
  return [low, high];
}

export function freeSpot(size: { w: number; h: number }, view: Box, taken: readonly Box[], gap: number): Spot {
  const { w, h } = size;
  const middle = { x: view.x + view.w / 2 - w / 2, y: view.y + view.h / 2 - h / 2 };
  // 左上角不能落进去的范围：每一样往外撑开间隔和自己的大小。
  const blocks = taken.map((box) => ({ x0: box.x - gap - w, x1: box.x + box.w + gap, y0: box.y - gap - h, y1: box.y + box.h + gap }));
  const across = (x: number): [number, number][] => blocks.filter((block) => x > block.x0 && x < block.x1).map((block) => [block.y0, block.y1]);
  const room = { x0: view.x, x1: view.x + view.w - w, y0: view.y, y1: view.y + view.h - h };
  if (room.x1 >= room.x0 && room.y1 >= room.y0) {
    // 最近的一处要么就在中间那一列，要么贴着某一样的左边或右边。
    const columns = [middle.x, ...blocks.flatMap((block) => [block.x0, block.x1])].filter((x) => x >= room.x0 && x <= room.x1).sort((a, b) => Math.abs(a - middle.x) - Math.abs(b - middle.x));
    let best: { x: number; y: number; far: number } | undefined;
    for (const x of columns) {
      if (best !== undefined && Math.abs(x - middle.x) >= best.far) break;
      for (const y of nearestFree(middle.y, across(x), false)) {
        const far = Math.hypot(x - middle.x, y - middle.y);
        if (y >= room.y0 && y <= room.y1 && (best === undefined || far < best.far)) best = { x, y, far };
      }
    }
    if (best !== undefined) return { x: best.x, y: best.y, seen: true };
  }
  const [y] = nearestFree(middle.y, across(middle.x), true);
  return { x: middle.x, y: y!, seen: false };
}

/**
 * 白板上哪些地方算占着。画的线不算（在上面加字是常事）；整个包住眼前的分区不算，放进去正是要的；
 * 箭头按它走的线和线上的字算，斜的切成小段，不把整个外框都占掉。
 */
export function takenBoxes(elements: readonly BoardElement[], view: Box, measures: ElementMeasures, zoom: number): Box[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  return elements.flatMap((element): Box[] => {
    if (element.type === 'stroke') return [];
    if (element.type === 'arrow') {
      const line = measuredArrowGeometry(element, byId, measures);
      const label = line && measuredArrowLabelBox(element, line, byId, measures);
      return line ? [...lineBoxes(arrowPolyline(line, arrowHeads(element))), ...(label ? [label] : [])] : [];
    }
    const box = elementBoundsWithTitle(element, measures, 'editor', zoom);
    if (box === undefined) return [];
    const holds = element.type === 'container' && box.x <= view.x && box.y <= view.y && box.x + box.w >= view.x + view.w && box.y + box.h >= view.y + view.h;
    return holds ? [] : [box];
  });
}

/** 一条折线切成的小框：横竖的一段一个，斜的每 32 一个。 */
export function lineBoxes(points: readonly number[]): Box[] {
  const boxes: Box[] = [];
  for (let index = 2; index + 1 < points.length; index += 2) {
    const [x0, y0, x1, y1] = [points[index - 2]!, points[index - 1]!, points[index]!, points[index + 1]!];
    const parts = x0 === x1 || y0 === y1 ? 1 : Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 32));
    for (let part = 0; part < parts; part += 1) {
      const [ax, ay] = [x0 + ((x1 - x0) * part) / parts, y0 + ((y1 - y0) * part) / parts];
      const [bx, by] = [x0 + ((x1 - x0) * (part + 1)) / parts, y0 + ((y1 - y0) * (part + 1)) / parts];
      boxes.push({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
    }
  }
  return boxes;
}
