// 面板在工程上按哪几项归、退、接着拨（editor-kit 的 dials/changes.ts 要的那几样）。规矩在那边，这里只说音乐怎么切、两段怎么接。
// 一条轨：音量、静音各一项，照听到的写：没改过的就是原件那个数。一步：说的是哪一段一项，怎么动它一项；编号、次序号、盖掉的由模块起，不算。
// 不引 node:，页面用。
import { long, narrow, q, sub, total, TICK } from '../timeline/q.mjs';
import { project, replay } from '../timeline/plan.mjs';
import { index } from './documents.mjs';
import { editsIn } from './say.mjs';

const EDIT = 'edits/', TRACK = 'tracks/';

/** 一步动的是哪一段：挪的只看挪谁，剪的就是剪哪儿。 */
const aboutOf = ({ op }) => JSON.stringify(op.paste ? { paste: op.paste } : op.move ? { move: op.move } : op);

/** 一步说的那一段，在这一版里从现在的哪一刻起；断成几处、有听不到的，说不准，回 undefined。 */
function startOf(plan, { paste, move }) {
  if (move) {
    const spans = plan.toNow(move);
    return spans.length === 1 && long(spans[0]) === total(move) ? spans[0][0] : undefined;
  }
  const starts = new Set();
  for (const { track, parts } of paste) for (const { part: { clip, time: { start, end } }, at } of parts) {
    let left = sub(end, start);
    for (const piece of plan.lanes.get(track)) {
      const hit = piece.clip === clip ? narrow(piece, 'was', 'now', [start, end]) : null;
      if (!hit) continue;
      left = sub(left, long(hit.was));
      starts.add(q(hit.now[0] - (hit.was[0] - start) - at));
    }
    if (left !== 0) return undefined;
  }
  return starts.size === 1 ? [...starts][0] : undefined;
}

/** `id` 这一步挪的那一段，后来有没有被别的步又挪走。 */
function movedOn(t, edits, id) {
  const { op, order } = edits.find((edit) => edit.id === id);
  const later = (edit) => edit.id !== id && (edit.order[0] - order[0] || edit.order[1] - order[1]) > 0;
  if (op.move) return edits.some((edit) => later(edit) && edit.op.move?.some(([start, end]) => op.move.some((span) => start < span[1] && span[0] < end)));
  const { lanes } = replay(t, edits);
  return op.paste.some(({ track, parts }) => parts.some(({ part: { clip, time } }) => lanes.get(track).some((piece) => piece.clip === clip && piece.by !== id && narrow(piece, 'was', 'on', [time.start, time.end]))));
}

/** 挪到哪从 `from` 拨到 `to`，这一段现在已经被人又挪过：从它现在的地方再走同样的拍数，走到头为止。没人再挪过的、说不准的回 undefined。 */
function further(path, from, to, docs) {
  const view = (at) => {
    const documents = new Map(Object.entries(at)), t = index(documents), edits = editsIn(documents);
    return { t, edits, plan: project(t, edits) };
  };
  const now = view(docs.now);
  if (!(from.move ?? from.paste) || !movedOn(now.t, now.edits, path.slice(EDIT.length))) return undefined;
  const [was, will, is] = [[view(docs.from).plan, from], [view(docs.to).plan, to], [now.plan, from]].map(([plan, op]) => startOf(plan, op));
  if (was === undefined || will === undefined || is === undefined) return undefined;
  const { plan } = now, room = total(from.move ?? from.onto), start = q(Math.min(Math.max(is + will - was, 0), plan.length - room));
  if (from.paste) return { paste: from.paste, onto: plan.toThen([start, q(start + room)]) };
  const before = start >= is ? q(start + room) : start; // 插到现在这一刻的前面：往后走的，要越过它自己
  return { move: from.move, before: before >= plan.length ? 'end' : plan.toThen([before, q(before + TICK)])[0][0] };
}

export const dialItems = Object.freeze({
  itemsOf(path, data) {
    if (path.startsWith(EDIT)) return new Map([['', aboutOf(data)], ['op', data.op]]);
    if (!path.startsWith(TRACK)) return new Map([['', data]]);
    const { gain, mute, ...facts } = data;
    return new Map([['', facts], ['gain', gain ?? facts.level ?? 1], ['mute', mute ?? facts.muted ?? false]]);
  },
  /** 和原件一样的不记。 */
  putItem(path, data, item, value) {
    if (path.startsWith(EDIT)) return { ...data, [item]: value };
    const { [item]: _, ...rest } = data, own = item === 'gain' ? data.level ?? 1 : data.muted ?? false;
    return value === undefined || value === own ? rest : { ...rest, [item]: value };
  },
  /** 响度按分贝加，就是线性的数乘同样的倍；两头有一头没声的接不上。挪到哪按拍数加。静音、剪哪儿接不上；换了一个方案（`picked`）的，没有「一段」可接，都接不上。 */
  onto(path, item, { from, to, now }, { picked, ...docs }) {
    if (picked) return undefined;
    if (item === 'gain') return from > 0 && now > 0 ? q((now * to) / from) : undefined;
    return item === 'op' ? further(path, from, to, docs) : undefined;
  },
  nameOf: (path, data) => (path.startsWith(EDIT) ? aboutOf(data) : path),
});
