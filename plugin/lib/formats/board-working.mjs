// 白板上「我在改这儿」的框归哪些东西（focus.mjs 用）：圈的时候给的，加上这个会话这一轮里新加、落在框里或离框不远的。
// 框是圈的空地和归它的元素合起来的一块；画出来多大由画面按量到的尺寸定，这里只定归谁（没量过的文字按估的大小算）。
import { OUTSIDE_CLAIM_JOIN_PX, arrowBoundsBox, claimItemsBounds, claimRectGap, elementBounds, indexElementsById, normalizeElement, unionClaimBoxes } from '../oa/board-core.mjs';
import { areaOf } from './board-places.mjs';

const ELEMENTS = 'elements/';

export const boardWorking = Object.freeze({
  /** 指着的一处是一块空地：框就从那块矩形长起；不是回答 null。 */
  area: (spot) => areaOf(spot.location),
  /** 指着的一处是哪几个元素。 */
  ids: (spot) => spot.location.ids ?? [],

  /** 这个框的会话写的一批里新加的，哪几样归它（加进 `frame.ids`）；回答有没有加。`read(路径)`：文档现在的内容。 */
  join(frame, changes, read) {
    const waiting = new Set(changes.flatMap(({ path, before, after }) => (path.startsWith(ELEMENTS) && !before && after && !frame.ids.has(path.slice(ELEMENTS.length)) ? [path.slice(ELEMENTS.length)] : [])));
    if (waiting.size === 0) return false;
    const read1 = new Map();
    const element = (id) => {
      if (!read1.has(id)) {
        const data = read(`${ELEMENTS}${id}`);
        read1.set(id, data ? normalizeElement({ ...data, id }) : undefined);
      }
      return read1.get(id);
    };
    // 连着两样东西的箭头照它们算出来。
    const boxOf = (one) => (one.type === 'arrow'
      ? arrowBoundsBox(one, indexElementsById([one, ...[one.from, one.to].flatMap((end) => (typeof end === 'string' ? element(end) ?? [] : []))]))
      : elementBounds(one));
    const frameBox = () => {
      const items = claimItemsBounds([...frame.ids], [...frame.ids].flatMap((id) => element(id) ?? []), boxOf);
      return unionClaimBoxes([...(frame.area ? [frame.area] : []), ...(items ? [items] : [])]);
    };
    let box = frameBox();
    let joined = false;
    // 框长大了，够得着的又多了：过到没有新进来的为止。
    for (let grew = true; grew && box;) {
      grew = false;
      for (const id of waiting) {
        const one = element(id);
        const near = one && boxOf(one);
        if (!near || claimRectGap(near, box) > OUTSIDE_CLAIM_JOIN_PX) continue;
        frame.ids.add(id);
        waiting.delete(id);
        box = frameBox();
        grew = joined = true;
      }
    }
    return joined;
  },

  /** 没圈空地、归它的东西又一样都不在了。 */
  empty: (frame, read) => !frame.area && [...frame.ids].every((id) => !read(`${ELEMENTS}${id}`)),
});
