// 音乐里的一处：三问接公共时间线（timeline/places.mjs，位置的样子见 timeline/README.md）。这里只加三样：
// 叫法、存不下的当场拒、文档不全时说「说不准」。
import { BufferError } from '../errors.mjs';
import { index } from '../music/documents.mjs';
import { placesFor, TIMELINE } from '../timeline/places.mjs';
import { cut } from '../text.mjs';

export const WHOLE = '整首';
/** 批注账收一处位置最多这么多字（comments.mjs 的 MAX_FIELD，按 JSON 数）。 */
export const MOST_PLACE = 4096;
const LABEL = 200;

function clipName(key, documents) {
  for (const [path, data] of documents) {
    if (!path.startsWith('tracks/')) continue;
    const clip = data.clips.find((one) => one.key === key);
    if (clip) return clip.name || `${data.name || path.slice('tracks/'.length)} 的片段`;
  }
  return `片段 ${key}`;
}

/** 公共时间线的三问，不设字数线：助手 read 拿它认地址，圈多大都行。换过原件一律说不准（还没有凭据）。 */
export const timelinePlaces = placesFor({ index, evidence: () => [], names: { whole: WHOLE, clip: clipName } });

/** 时间线和它列的每条轨都在，才读得出一版。 */
const readable = (documents) => Boolean(documents?.get(TIMELINE)?.order?.every((key) => documents.has(`tracks/${key}`)));

function readPlace(list, documents) {
  const spot = timelinePlaces.readPlace(list, documents);
  for (const location of [spot.location, ...spot.places ?? []]) {
    const length = JSON.stringify(location).length;
    if (length > MOST_PLACE) throw new BufferError('invalid', `这一处圈着的片段太多，一条批注记不下（要记 ${length} 字，最多 ${MOST_PLACE}）：圈短一点，或少圈几条轨`);
  }
  return { ...spot, label: cut(spot.label, LABEL) };
}

function follow(location, change) {
  const { documents } = change;
  const whole = readable(documents?.before) && readable(documents?.after);
  return timelinePlaces.follow(location, whole ? change : { ...change, documents: undefined });
}

function tell(location, documents) {
  if (documents === undefined || readable(documents)) return timelinePlaces.tell(location, documents);
  const told = timelinePlaces.tell(location);
  return told.moves ? { ...told, sure: 'guess' } : told;
}

export const musicPlaces = Object.freeze({ readPlace, follow, tell });
