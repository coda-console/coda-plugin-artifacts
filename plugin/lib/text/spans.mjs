// 写的人确切换了哪几处：[[从, 到, 新长度], …]，坐标是改之前那份的（换行一律当 \n），从前到后、互不重叠；换上的字不另记，改后那份里有。
// 版本记录的一行带着它（可选的 `s`，docs/protocol.md），批注照它平移，不用比两份文字去猜。纯函数，视图里也能用。

const MOST = 500; // 一次写入最多记这么多处，再多就不记

/** 对照用的段（diff.mjs 的 hunks）→ 上面这种写法，反过来是 {@link hunksOf}。 */
export const spansOf = (hunks) => hunks.map(({ oldStart, oldEnd, newStart, newEnd }) => [oldStart, oldEnd, newEnd - newStart]);
export function hunksOf(spans) {
  let shift = 0;
  return spans.map(([from, to, size]) => {
    const newStart = from + shift;
    shift += size - (to - from);
    return { oldStart: from, oldEnd: to, newStart, newEnd: newStart + size };
  });
}

/** 这几处套到 `before` 上正好得到 `after`：样子合法，没换的几截一字不差。 */
export function fits(before, after, spans) {
  if (!Array.isArray(spans) || spans.length === 0 || spans.length > MOST) return false;
  let [at, to] = [0, 0];
  for (const span of spans) {
    if (!Array.isArray(span) || span.length !== 3 || !span.every((one) => Number.isInteger(one) && one >= 0)) return false;
    const [start, end, size] = span;
    if (start < at || end < start || end > before.length || before.slice(at, start) !== after.slice(to, to + start - at)) return false;
    [at, to] = [end, to + start - at + size];
  }
  return to <= after.length && before.slice(at) === after.slice(to);
}

/** 先改 `first`、再改 `second`（坐标是中间那份的）合成一笔。接着刚写的字往下写的算同一处；只是挨着的一插一删各记各的：删掉的没有变成插进来的。 */
export function compose(first, second) {
  let out = first;
  for (const [from, to, size] of second.toReversed()) { // 从后往前套，前面的坐标还没动
    const all = hunksOf(out);
    const meets = ({ oldStart, oldEnd, newStart, newEnd }) => (newStart < to && newEnd > from) || (from === to && newStart <= from && newEnd >= from)
      || (size === 0 && newStart === newEnd && newStart >= from && newStart <= to && oldEnd > oldStart);
    const hit = all.filter(meets);
    const [head, tail] = [hit[0], hit.at(-1)];
    // 排在它前面的几处；中间那份和最早那份在这里差多少个字。
    const ahead = head ? all.indexOf(head) : all.filter((one) => one.newEnd <= from).length;
    const shift = ahead > 0 ? all[ahead - 1].oldEnd - all[ahead - 1].newEnd : 0;
    const start = head && head.newStart <= from ? [head.oldStart, head.newStart] : [from + shift, from];
    const end = tail && tail.newEnd >= to ? [tail.oldEnd, tail.newEnd] : [to + (tail ? tail.oldEnd - tail.newEnd : shift), to];
    out = out.toSpliced(ahead, hit.length, [start[0], end[0], end[1] - start[1] - (to - from) + size]);
  }
  return out.filter(([from, to, size]) => to > from || size > 0);
}

/** 一次输入换了哪一处：两头一样的去掉。前后有一样的字时说不清是哪几个，照光标 `caret`（改完后停在哪）认。 */
export function spanAt(before, after, caret = -1) {
  const most = Math.min(before.length, after.length);
  let tail = after.length - caret;
  if (caret < 0 || tail < 0 || tail > most || before.slice(before.length - tail) !== after.slice(caret)) {
    let same = 0;
    while (same < most && before[same] === after[same]) same += 1;
    tail = 0;
    while (tail < most - same && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
  }
  let head = 0;
  while (head < most - tail && before[head] === after[head]) head += 1;
  while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
  return [head, before.length - tail, after.length - tail - head];
}

/** 从上次交出去到现在，人在这一段字里换了哪几处。别处的改动不经过这里：掺进来过的，交出去时对不上，模块不记。 */
export function createTrail() {
  let [from, spans, last] = [null, [], null];
  return {
    /** 又打了几处。`before()` 取这一笔之前的字，只在头一笔时取。 */
    typed(more, before) {
      if (spans.length === 0) from = before();
      spans = spans.length > MOST ? spans : more.length > MOST ? more : compose(spans, more); // 超过上限的交出去时不算数
    },
    /** 要把 `after` 交出去了（底稿是 `before`）：换了哪几处，说不准回答 undefined。`id`：这次写入的编号，重发时回答和头一次一样。 */
    take(id, before, after) {
      if (last?.id === id) return last.spans;
      const own = from === before && fits(before, after, spans) ? spans : undefined;
      [from, spans, last] = [null, [], { id, spans: own }];
      return own;
    },
  };
}
