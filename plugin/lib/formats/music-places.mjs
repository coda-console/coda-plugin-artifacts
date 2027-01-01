// 音乐里的一处：三问接公共时间线（timeline/places.mjs，位置的样子见 timeline/README.md）。这里只加四样：
// 叫法、存不下的当场拒、文档不全时说「说不准」、说的时候怎么听着的跟着一起走。
import { BufferError } from '../errors.mjs';
import { index } from '../music/documents.mjs';
import { evidence } from '../music/match.mjs';
import { MAX_FIELD } from '../places.mjs';
import { keyOf, placesFor, reveal, TIMELINE, under } from '../timeline/places.mjs';
import { isSpan } from '../timeline/q.mjs';
import { cut } from '../text.mjs';

export const WHOLE = '整首';
const LABEL = 200;

function clipName(key, documents) {
  for (const [path, data] of documents) {
    if (!path.startsWith('tracks/')) continue;
    const clip = data.clips.find((one) => one.key === key);
    if (clip) return clip.name || `${data.name || path.slice('tracks/'.length)} 的片段`;
  }
  return `片段 ${key}`;
}

/** 公共时间线的三问，不设字数线：助手 read 拿它认地址，圈多大都行。换过原件的，照 music/match.mjs 给的凭据走，没有凭据就是说不准。 */
export const timelinePlaces = placesFor({ index, evidence, names: { whole: WHOLE, clip: clipName } });

/** 时间线和它列的每条轨都在，才读得出一版。 */
const readable = (documents) => Boolean(documents?.get(TIMELINE)?.order?.every((key) => documents.has(`tracks/${key}`)));

function readPlace(list, documents) {
  const spot = timelinePlaces.readPlace(list, documents);
  for (const location of [spot.location, ...spot.places ?? []]) {
    const length = JSON.stringify(location).length;
    if (length > MAX_FIELD) throw new BufferError('invalid', `这一处圈着的片段太多，一条批注记不下（要记 ${length} 字，最多 ${MAX_FIELD}）：圈短一点，或少圈几条轨`);
  }
  return { ...spot, label: cut(spot.label, LABEL) };
}

/** 一份听法里的时刻、轨，写成公共时间线认得的一处，和从那一处读回来。 */
const LISTENED = [
  {
    has: ({ at, loop }) => at !== undefined || loop !== undefined,
    place: ({ at, loop = [] }) => ({ parts: [...(at === undefined ? [] : [{ time: { at } }]), ...loop.map(([start, end]) => ({ time: { start, end } }))] }),
    back({ parts }) {
      const at = parts.find(({ time }) => 'at' in time), loop = parts.flatMap(({ time }) => ('at' in time ? [] : [[time.start, time.end]]));
      return { ...(at ? { at: at.time.at } : {}), ...(loop.length > 0 ? { loop } : {}) };
    },
  },
  { has: ({ solo }) => solo !== undefined, place: ({ solo }) => ({ tracks: solo }), back: ({ tracks }) => ({ solo: tracks }) },
];

/** 听法是页面写来的，模块没收拾过：写得不成样子的不跟。 */
const legible = ({ src, at, loop, solo }) => typeof src === 'string' && (at === undefined || Number.isFinite(at))
  && (loop === undefined || (Array.isArray(loop) && loop.every(isSpan))) && (solo === undefined || (Array.isArray(solo) && solo.every((key) => typeof key === 'string')));

/**
 * 说的时候怎么听着的（timeline/places.mjs 的 hearing 记的）跟一步，和说着的那一处照同一份凭据：换算过的记在 `as` 里，当初的留着。
 * 有一样没凭据就整份不换算，用的时候说接不上。
 */
export function followHearing(hear, change) {
  const src = change.after?.src;
  if (src === undefined || !legible(hear) || (hear.as && !legible(hear.as)) || under(hear, src)) return hear;
  const as = { src };
  for (const { has, place, back } of LISTENED) {
    if (!has(hear)) continue;
    const { location } = step({ src: hear.src, ...place(hear), ...(hear.as ? { as: { src: hear.as.src, ...place(hear.as) } } : {}) }, change);
    if (location.as?.src !== src) return hear;
    Object.assign(as, back(location.as));
  }
  return { ...hear, as };
}

/** 一处和当时的听法带回眼前（timeline/places.mjs 的 reveal）：听法照哪一份原件说，和位置一个规矩；都对不上的原样给它，由它说接不上。 */
export const revealed = (location, plan, hear) => reveal(location, plan, hear && (under(hear, plan.src) ?? hear));

function step(location, change) {
  const { documents } = change;
  const whole = readable(documents?.before) && readable(documents?.after);
  return timelinePlaces.follow(location, whole ? change : { ...change, documents: undefined });
}

/** 听法不算位置：它跟没跟上、变没变，都不算碰过这一处。 */
function follow(location, change) {
  const gone = step(location, change), { hear } = gone.location, next = hear ? followHearing(hear, change) : hear;
  return next === hear ? gone : { ...gone, location: { ...gone.location, hear: next } };
}

function tell(location, documents) {
  if (documents === undefined || readable(documents)) return timelinePlaces.tell(location, documents);
  const told = timelinePlaces.tell(location);
  return told.moves ? { ...told, sure: 'guess' } : told;
}

/** 比是不是同一处的一串：公共时间线的那一条，当时怎么听着的、叫什么不算。 */
export const placeKey = ({ hear: _, words: __, ...location }, src) => keyOf(location, src);

export const musicPlaces = Object.freeze({ readPlace, follow, tell, placeKey: (location, documents) => placeKey(location, documents?.get(TIMELINE)?.src) });
