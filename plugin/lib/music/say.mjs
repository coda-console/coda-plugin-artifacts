// 一步说成一句给人看的话，和做完以后要多说的那几句。拍数都是动手那一刻看见的。不引 node:。
import { index } from './documents.mjs';
import { SAY } from './daw.mjs';
import { timesOf } from './edit.mjs';
import { project, sliced } from '../timeline/plan.mjs';
import { gather, narrow, spanFrom, spanOf, TICK } from '../timeline/q.mjs';
import { held } from '../timeline/record.mjs';
import { split } from '../timeline/split.mjs';

/** 一次最多说几步。 */
export const LISTED = 50;
/** 一句里最多点名几处、几条轨。 */
const NAMED = 3;
const isEdit = (path) => path.startsWith('edits/');
export const editsIn = (documents) => [...documents].flatMap(([path, data]) => (isEdit(path) && data ? [data] : []));

const short = (x) => String(Math.round(x * 1000) / 1000);
const few = (list, sep = '、') => `${list.slice(0, NAMED).join(sep)}${list.length > NAMED ? `等 ${list.length} 处` : ''}`;
/** 几段时间，连单位。 */
const spoken = (spans, unit) => `第 ${few(spans.map(([start, end]) => `${short(start)}～${short(end)}`))} ${unit === 'b' ? '拍' : '秒'}`;
const moment = (at, unit) => `第 ${short(at)} ${unit === 'b' ? '拍' : '秒'}`;
const nameIn = (documents, key) => documents.get(`tracks/${key}`)?.name || key;
const tracksSaid = (documents, keys) => `${keys.slice(0, NAMED).map((key) => `「${nameIn(documents, key)}」`).join('')}${keys.length > NAMED ? `等 ${keys.length} 条轨` : ''}`;

/** 剪、挪的一步，照 `documents`（做它之前的）说。 */
export function editSaid(edit, documents) {
  const { op } = edit, small = sliced(index(documents), editsIn(documents).filter(({ id }) => id !== edit.id), [...op.clear ?? [], ...op.paste ?? []].map(({ track }) => track));
  const { t } = small, plan = project(t, small.edits);
  const say = (spans) => (spans.length > 0 ? spoken(spans, t.unit) : '一段已经听不到的');
  const at = (x) => plan.toNow([spanFrom(x, TICK)])[0]?.[0];
  const heard = (parts) => gather(parts.flatMap(({ track, clip, time }) => plan.lanes.get(track).flatMap((piece) => (piece.clip === clip ? narrow(piece, 'was', 'now', spanOf(time)) ?? [] : []))).map(({ now }) => now));
  if (op.cut) return `剪掉${say(plan.toNow(op.cut))}，后面的往前合`;
  if (op.clear) return `剪掉${tracksSaid(documents, [...new Set(op.clear.map(({ track }) => track))])}${say(heard(op.clear))}，那里空着`;
  if (op.move) {
    const to = op.before === 'end' ? undefined : at(op.before);
    return `把${say(plan.toNow(op.move))}挪到${op.before === 'end' ? '最后' : to === undefined ? '后面' : moment(to, t.unit)}`;
  }
  const spans = heard(op.paste.flatMap(({ parts }) => parts.map(({ part }) => part))), onto = plan.toNow(op.onto)[0]?.[0];
  const who = tracksSaid(documents, op.paste.map(({ track }) => track));
  return `把${who}${spans.length > 0 ? say(spans) : '的一段空白'}挪到${onto === undefined ? '后面' : moment(onto, t.unit)}`;
}

/** 这一版里在场的几步，照做的先后：[{ path, say }]，各照做它之前的样子说；只说最近 `most` 步，再早的 `say` 是空的（说一步要重放一遍）。 */
export function stepsSaid(documents, most = LISTED) {
  const edits = editsIn(documents).sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || (a.id < b.id ? -1 : 1));
  const before = new Map([...documents].filter(([path]) => !isEdit(path)));
  return edits.map((edit, n) => {
    const path = `edits/${edit.id}`, say = n < edits.length - most ? '' : editSaid(edit, before);
    before.set(path, edit);
    return { path, say };
  });
}

/** 一条轨上改的音量、静音。 */
function levelSaid(before, after) {
  const words = [];
  if (before.gain !== after.gain) words.push(after.gain === undefined ? '音量退回原样' : `音量 ${short(after.gain)} 倍${after.level > 0 && after.level !== 1 ? `，原来的 ${Math.round(timesOf(after) * 100)}%` : ''}`);
  if (before.mute !== after.mute) words.push(after.mute ?? after.muted ? '静音' : '取消静音');
  return words.length > 0 ? `「${after.name}」${words.join('、')}` : undefined;
}

const MOVES = [SAY.volumeMoves, SAY.muteMoves, SAY.otherMoves];
/**
 * 这一份文档变了以后要多说的几句：只动几条轨的，轨上的自动化留在原处；去掉一步，原来连着的散开了。
 * 自动化在哪几拍不进文档，所以只说得出是哪条轨。
 */
function alsoSaid(path, after, documents) {
  if (after) {
    const keys = [...new Set([...after.op.clear ?? [], ...after.op.paste ?? []].map(({ track }) => track))].filter((key) => documents.get(`tracks/${key}`)?.lacks?.some((lack) => MOVES.includes(lack)));
    return keys.length > 0 ? [`${tracksSaid(documents, keys)}有自动化，留在原处，没跟着内容走`] : [];
  }
  const t = index(documents), was = editsIn(documents);
  return split(t, was, was.filter(({ id }) => `edits/${id}` !== path))
    .map(({ tracks, now }) => `${tracks.length === t.tracks.length && tracks.length > 1 ? '' : tracksSaid(documents, tracks)}原来连着的，现在分成了 ${now.length} 处：${spoken(now, t.unit)}`);
}

/** 记版本时随这一份存下的：{ path, say, also? }。`documents` 是动之前的全部文档。 */
export function annotate(path, before, after, documents) {
  if (path === 'timeline' || !documents?.has('timeline')) return undefined;
  if (!isEdit(path)) {
    const say = before && after && levelSaid(before, after);
    return say ? { path, say } : undefined;
  }
  const edit = after ?? before;
  if (!edit?.op || edit.src !== documents.get('timeline').src) return undefined;
  const say = editSaid(edit, documents), also = alsoSaid(path, after, documents);
  return { path, say: after ? say : `去掉一步：${say}`, ...(also.length > 0 ? { also } : {}) };
}
/** 一批里各份的话连成一句；`also` 是要多说的几句。 */
export function joined(notes) {
  const says = [...new Set(notes.flatMap(({ say }) => say ?? []))], also = [...new Set(notes.flatMap(({ also: more }) => more ?? []))];
  return { ...(says.length > 0 ? { say: `${says.slice(0, NAMED).join('；')}${says.length > NAMED ? `；等 ${says.length} 处` : ''}` } : {}), ...(also.length > 0 ? { also } : {}) };
}

/**
 * 去掉、放回几步之前问的：`was`、`next` 是动之前、动完的全部文档。做得了回 null；不然 { why, held: [{ by?, track, at }] }：
 * `by` 是占着的那一步的路径（内容退回原位、没有哪一步可说的不带），`at` 是占着原件上的哪一段。
 */
export function blocked(was, next) {
  if (was.get('timeline')?.src !== next.get('timeline')?.src) return null;
  const t = index(was), found = held(t, editsIn(was), editsIn(next));
  if (!found) return null;
  const rows = [...Map.groupBy(found, ({ by, track }) => JSON.stringify([by, track])).values()].map((list) => {
    const [{ by, track }] = list, op = by === null ? null : next.get(`edits/${by}`)?.op;
    return `「${nameIn(was, track)}」原来的${spoken(list.map(({ at }) => at), t.unit)}${op?.cut ? '后来剪掉了' : by === null ? '现在放着退回来的内容' : '后来放了别的'}`;
  });
  return { why: `没做：${few(rows, '；')}，做了会有一段听不到`, held: found.map(({ by, track, at }) => ({ ...(by === null ? {} : { by: `edits/${by}` }), track, at })) };
}
