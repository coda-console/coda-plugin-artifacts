// 写进来的一层，有几样由模块填、写了也不认：by（谁加的）、place（不给就放最上面）、of（原料多大）、about 里的 was 和 saw（圈的时候那几层在哪、什么样）。
// 调色收成正写法也在这里（doc.mjs 的 plainAdjust）：照的是合并好的整份，不是改动单。
// 要在写入那一刻照整批写完的样子填，所以在缓冲层的队里跑（formats/image.mjs 的 normalize）；人的动作也用它。纯函数。
import { BufferError } from '../errors.mjs';
import { equal, matrixOf, placesOver, plainAdjust, problemOf, sawOf } from './doc.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (path, why) => new BufferError('invalid', `${path}：${why}`);
const KINDS = { photo: '原图', picture: '小图', text: '字', adjust: '调色' };
/** 不写圈的是谁，就是圈在原图上。 */
const PHOTO = Object.freeze([{ layer: 'photo' }]);
const layerList = (about) => about.map(({ layer }) => layer);

function aboutOf(documents, path, area, old) {
  const asked = area.about ?? PHOTO;
  // 点没动、圈的还是那几层：照原来圈的那一刻，不重记。was、saw 自己写的不认。
  if (old && equal(old.points, area.points) && equal(layerList(old.about), layerList(asked)) && asked.every(({ was, saw }) => was && saw)) return old.about;
  return layerList(asked).map((layer) => {
    const it = documents.get(`layers/${layer}`);
    if (!it) throw invalid(path, `圈的那一层不在：${layer}`);
    if (it.kind === 'adjust') throw invalid(path, `圈不了调色层（${layer}）：圈原图、字或小图`);
    return { layer, was: matrixOf(it), saw: sawOf(it) };
  });
}

/**
 * `documents`：这一批写完、还没填的全部文档；`paths`：写到的（按先后，没给先后的依次往上放）；`before`：写之前的；`by`：谁在写，新的层记它。
 * 回答填好的 Map(路径 → 文档)：`paths` 里的层，和放最上面放不下时让开的那几层（`follow: false` 时别的层不动：查锁只看这一批自己写的）。圈的那层不在、圈不了的抛 invalid。
 */
export function filled(documents, paths, before, by, { follow = true } = {}) {
  const next = new Map(documents), layers = paths.filter((path) => path.startsWith('layers/') && isObject(documents.get(path)));
  for (const path of layers) {
    const was = before.get(path), it = { ...documents.get(path), by: was?.by ?? by };
    if (was && was.kind !== it.kind) throw invalid(path, `已经是${KINDS[was.kind]}了，换不成别的。删掉它，另起一个编号加`);
    if (it.kind === 'picture' && was && was.px === it.px) it.of = was.of;
    if (it.kind === 'adjust') it.adjust = plainAdjust(it.adjust);
    if (was && (it.kind === 'photo' || it.place === undefined)) it.place = was.place;
    next.set(path, it);
  }
  const written = new Set(layers);
  for (const path of layers) {
    if (next.get(path).place !== undefined) continue;
    for (const [one, place] of placesOver(new Map([...next].filter(([, data]) => data.place)), path.slice(7))) {
      if (!follow && one !== path) continue;
      next.set(one, { ...next.get(one), place });
      written.add(one);
    }
  }
  for (const path of layers) {
    const it = next.get(path);
    if (it.kind === 'adjust' && it.area) next.set(path, { ...it, area: { ...it.area, about: aboutOf(next, path, it.area, before.get(path)?.area) } });
  }
  return new Map([...written].map((path) => [path, next.get(path)]));
}

const WAS = [1, 0, 0, 1, 0, 0], SAW = { px: '0'.repeat(64) };
/** 写进来的一份收不收：一层里由模块填的那几样先当填好了，别的照 problemOf。 */
export function problemOfWritten(path, data, before) {
  if (!isObject(data) || path === 'canvas' || path === 'frame') return problemOf(path, data);
  const it = { ...data, by: 'agent', place: data.place ?? before?.place ?? { in: null, ord: '1' } };
  if (it.kind === 'picture' && before && before.px === it.px) it.of = before.of;
  if (it.kind === 'adjust' && isObject(it.adjust)) it.adjust = plainAdjust(it.adjust);
  if (it.kind === 'adjust' && isObject(it.area)) {
    const about = it.area.about ?? PHOTO;
    it.area = { ...it.area, about: Array.isArray(about) ? about.map((one) => (isObject(one) ? { ...one, was: WAS, saw: SAW } : one)) : about };
  }
  return problemOf(path, it);
}
