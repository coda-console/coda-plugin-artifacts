// 人、助手在工程上的一个动作 → 哪几份文档变成什么样。收不收、怎么记都在这里；写不写得进文件另问 put.mjs 的 refusal。不引 node:。
// 动作两种：
//   { do: 'edit', edit: { src, id, op } }      剪、挪一段：op 是 timeline/record.mjs 的 record 照动手时看见的样子记的。次序号和 hid 在这里写，外面给的不要
//   { do: 'level', track, set: { gain?, mute? } }   音量（线性）、静音；null 是退回原件的样子。一起动几条轨写 tracks: [键, …]，算一步；音量写 times（原来的几倍）时各照各的原样算
import { BufferError } from '../errors.mjs';
import { index } from './documents.mjs';
import { equal } from '../proposal/values.mjs';
import { SAY } from './daw.mjs';
import { heard, replay } from '../timeline/plan.mjs';
import { gather, isSpan, q, spanOf, sub, total, without } from '../timeline/q.mjs';

/** 一步最多记多少字节：版本记录里每一版都带着它。 */
export const MOST_EDIT = 32 * 1024;
/** 音量最多几倍。文件自己写了上限的，写的时候照文件的。 */
export const MOST_GAIN = 4;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value) => Array.isArray(value) && value.length > 0;
const invalid = (message) => new BufferError('invalid', message);
const need = (ok, message) => {
  if (!ok) throw invalid(message);
};

/** 几段各在 [0, length] 里、互不叠着。 */
function spansIn(list, length, what) {
  need(isList(list) && list.every((span) => isSpan(span) && span[0] >= 0 && span[1] <= length), `${what}写成 [[起, 止], …]，在原件的 0 到 ${length} 之间`);
  need(total(gather(list)) === total(list), `${what}里有两段叠在一起`);
  return list.map(([start, end]) => [start, end]);
}

/** 一截内容：哪条轨的哪个片段、原件上从哪到哪。照它认的那几项重抄一份，多写的不要。 */
function partIn(t, part) {
  const clip = isObject(part) && t.clips.find(({ key }) => key === part.clip), { start, end } = (isObject(part?.time) && part.time) || {};
  need(clip && clip.track === part.track, '要动的片段这份工程里没有，或不在那条轨上');
  need(isSpan([start, end]) && start >= clip.at[0] && end <= clip.at[1], `要动的一截不在片段 ${clip.key} 里`);
  need(part.pass === undefined || (clip.loop && Number.isInteger(part.pass) && part.pass > 0), `片段 ${clip.key} 没有第 ${part.pass} 遍`);
  return { time: { start, end }, track: clip.track, clip: clip.key, ...(part.pass === undefined ? {} : { pass: part.pass }) };
}
/** 同一截内容不许写两回：铺的时候会多出一份来。 */
function once(parts) {
  for (const list of Map.groupBy(parts, ({ clip }) => clip).values()) spansIn(list.map(({ time }) => spanOf(time)), Infinity, '要动的内容');
  return parts;
}

/** 收进来的 `op` 核过、重抄一份。 */
function opIn(t, op) {
  const kinds = isObject(op) ? Object.keys(op).sort().join(' ') : '';
  if (kinds === 'cut') return { cut: spansIn(op.cut, t.length, '要剪的') };
  if (kinds === 'clear') {
    need(isList(op.clear), '要剪的内容是空的');
    return { clear: once(op.clear.map((part) => partIn(t, part))) };
  }
  if (kinds === 'before move') {
    const move = spansIn(op.move, t.length, '要挪的'), { before } = op;
    need(before === 'end' || (Number.isFinite(before) && q(before) === before && before >= 0 && before < t.length), `插到哪写原件上的一刻（0 到 ${t.length}），或 end`);
    // 抽出来以后那一刻跟着走了，就没有地方可插。
    need(!move.some(([start, end]) => start <= before && before < end), '不能插到自己里面');
    return { move, before };
  }
  need(kinds === 'onto paste', '一步只能是剪（cut、clear）或挪（move、paste）');
  const onto = spansIn(op.onto, t.length, '落处'), room = total(onto), keys = new Set(t.tracks.map(({ key }) => key));
  need(isList(op.paste) && op.paste.every((row) => isObject(row) && keys.has(row.track) && Array.isArray(row.parts)), '要挪的轨这份工程里没有');
  need(new Set(op.paste.map(({ track }) => track)).size === op.paste.length, '同一条轨写了两回');
  const paste = op.paste.map(({ track, parts }) => ({
    track,
    parts: parts.map((seat) => {
      const part = partIn(t, seat?.part), { at } = seat;
      need(part.track === track, '内容不能换到别的轨上');
      need(Number.isFinite(at) && q(at) === at && at >= 0 && q(at + sub(part.time.end, part.time.start)) <= room, '挪过去放不下');
      return { part, at };
    }),
  }));
  once(paste.flatMap(({ parts }) => parts.map(({ part }) => part)));
  return { paste, onto };
}

/** 做之前听得到、做完听不到的：[{ part, at: 那时在原件的哪一刻 }]。 */
function hidden(t, edits, edit) {
  const [before, after] = [edits, [...edits, edit]].map((list) => replay(t, list));
  return [...before.lanes].flatMap(([track, pieces]) => {
    const still = Map.groupBy(heard(after.lanes.get(track), after.axis), ({ clip }) => clip);
    return heard(pieces, before.axis).flatMap((piece) => without([piece], 'was', 'on', (still.get(piece.clip) ?? []).map(({ was }) => was)))
      .map(({ clip, was: [start, end], on }) => ({ part: { time: { start, end }, track, clip }, at: on[0] }));
  });
}

/** 收一步：核过，补上次序号和 hid。`edits` 是在场的几步。 */
function taken(t, edits, given) {
  need(isObject(given) && typeof given.id === 'string' && ID.test(given.id), '一步要有编号：1～64 个字母、数字、横线');
  if (given.src !== t.src) throw new BufferError('stale', '工程换过了，这一步是照从前那份记的，没做');
  const edit = { src: t.src, id: given.id, order: [1 + Math.max(0, ...edits.map(({ order }) => order[0])), 0], hid: [], op: opIn(t, given.op) };
  edit.hid = hidden(t, edits, edit);
  // 落处刚被别人剪掉了：铺下去谁也听不到，等于丢了。
  const moved = new Map((edit.op.paste ?? []).flatMap(({ parts }) => parts.map(({ part }) => part)).map((part) => [part, spanOf(part.time)]));
  const lost = edit.hid.find(({ part }) => [...moved].some(([{ clip }, [start, end]]) => clip === part.clip && start < part.time.end && part.time.start < end));
  if (lost) throw new BufferError('stale', '要挪到的那几拍刚被剪掉了，挪过去就听不到了，这一步没做');
  const size = new TextEncoder().encode(JSON.stringify(edit)).length;
  need(size <= MOST_EDIT, `这一步要记的内容太多（${Math.ceil(size / 1024)} KB，最多 ${MOST_EDIT / 1024} KB）：圈短一点，或少圈几条轨`);
  return edit;
}

/** 「原来的几倍」照哪个数算：原件里多响；原来就是零的照一倍，不然怎么拨都没声。 */
export const base = ({ level }) => level || 1;
/** 一条轨现在是原来的几倍，和这么多倍是多大：人拨的是前一个，文件里记的是后一个。 */
export const timesOf = (track) => q((track.gain ?? track.level ?? 1) / base(track));
export const gainAt = (track, times) => q(base(track) * times);

/** 音量改不改得了：有自动化管着的、写法认不得的改不了（{@link levelled} 里说得出是哪一种）。 */
export const adjustable = ({ lacks = [] }) => !lacks.includes(SAY.volumeMoves) && !lacks.includes(SAY.volumeUnit);

/** 一条轨换了音量、静音以后的样子。和原件一样的不记。 */
function levelled(track, asked) {
  const { times, ...set } = isObject(asked) ? asked : {};
  if (times !== undefined) {
    need(!('gain' in set), 'gain（改到多大）和 times（原来的几倍）只写一样');
    need(Number.isFinite(times) && times >= 0, `音量是 0 到 ${MOST_GAIN} 的数，1 是原样`);
    set.gain = gainAt(track, times);
  }
  const items = Object.entries(set), who = `「${track.name}」`;
  need(items.length > 0 && items.every(([name]) => name === 'gain' || name === 'mute'), 'set 写 gain（音量）、mute（静音）');
  const { gain, mute, ...rest } = track, next = { gain, mute, ...set };
  const fixed = (...lacks) => lacks.find((lack) => track.lacks?.includes(lack));
  if (next.gain !== undefined && next.gain !== null && 'gain' in set) {
    need(Number.isFinite(next.gain) && next.gain >= 0 && next.gain <= MOST_GAIN, `音量是 0 到 ${MOST_GAIN} 的数，1 是原样`);
    need(!fixed(SAY.volumeMoves), `${who}的音量有自动化管着，改不了`);
    need(!fixed(SAY.volumeUnit), `${who}的${SAY.volumeUnit}，改不了`);
    next.gain = q(next.gain);
  }
  if (next.mute !== undefined && next.mute !== null && 'mute' in set) {
    need(typeof next.mute === 'boolean', '静音写 true 或 false');
    need(!fixed(SAY.muteMoves), `${who}的静音有自动化管着，改不了`);
  }
  const keep = (value, own) => value !== undefined && value !== null && value !== own;
  return { ...rest, ...(keep(next.gain, track.level) ? { gain: next.gain } : {}), ...(keep(next.mute, track.muted ?? false) ? { mute: next.mute } : {}) };
}

export const LISTEN_ONLY = '单条录音只听只说，不改';
/** 一条录音当一首歌的，不改。 */
export const isSingle = (documents) => Object.values(documents.get('timeline')?.media ?? {}).some(({ in: where }) => where === 'self');

/**
 * 记着的一步站不站得住，站不住回一句话。自己收的（{@link act}）都站得住；绕过它直接写文档的那几个口子（采纳、恢复）靠这一道。
 * 只看它自己和原件；和别的几步凑在一起写不写得进，问 put.mjs 的 refusal。
 */
export function unsound(t, path, edit) {
  const bad = (what) => `${path} 不是一步改动：${what}`;
  if (!isObject(edit) || typeof edit.id !== 'string' || !ID.test(edit.id) || path !== `edits/${edit.id}`) return bad('编号对不上');
  if (edit.src !== t.src) return `${path} 是照另一份原件记的`;
  const whole = (n, least) => Number.isSafeInteger(n) && n >= least;
  if (!Array.isArray(edit.order) || edit.order.length !== 2 || !whole(edit.order[0], 1) || !whole(edit.order[1], 0)) return bad('没有次序号');
  try {
    const { src, id, order } = edit, hid = edit.hid.map(({ part, at }) => {
      need(Number.isFinite(at) && q(at) === at && at >= 0 && at <= t.length, '盖掉的那几截写得不对');
      return { part: partIn(t, part), at };
    });
    if (!equal(edit, { src, id, order, hid, op: opIn(t, edit.op) })) return bad('有多写的');
  } catch (error) {
    return bad(error instanceof BufferError ? error.message : '写得不对');
  }
  return undefined;
}

/** 一个动作 → Map(路径 → 新的样子)。写得不对、不能改的抛 BufferError，整步不做。 */
export function act(action, documents) {
  if (isSingle(documents)) throw new BufferError('read_only', LISTEN_ONLY);
  if (action?.do === 'edit') {
    const t = index(documents), edits = [...documents].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
    const edit = taken(t, edits, action.edit), path = `edits/${edit.id}`;
    need(!documents.has(path), '这个编号已经用过了');
    return new Map([[path, edit]]);
  }
  need(action?.do === 'level', `不会做：${String(action?.do).slice(0, 20)}`);
  const keys = action.tracks ?? [action.track];
  need(isList(keys) && new Set(keys).size === keys.length, '要动的轨写成 [键, …]，一条只写一回');
  return new Map(keys.map((key) => {
    const path = `tracks/${key}`, track = documents.get(path);
    if (!track) throw new BufferError('missing_document', '那条轨已经不在了，这一步没做', { paths: [{ path }] });
    return [path, levelled(track, action.set)];
  }));
}
