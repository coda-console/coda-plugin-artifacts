// 人在图片上的一个动作（/act，docs/module-api.md 第 24 节）→ 哪几份文档变成什么样。照这一刻的文档算，做不了的抛 BufferError。
// 该由模块填的几样（by、place、of、about）和名字跟着字走都在这里；最后收不收由适配器的 validate、normalize 定。
import { BufferError } from '../errors.mjs';
import { circled, framed, placesOver, plainAdjust, shifted } from './doc.mjs';
import { filled, problemOfWritten } from './fill.mjs';
import { itemsOf, putItem } from './items.mjs';
import { sizeOfMask } from './mask.mjs';
import { fitPicture } from './serve.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message) => new BufferError('invalid', message);
const pathOf = (id) => `layers/${id}`;
const PHOTO = 'photo';
const MOST = 8;
// `set` 收哪几项。字的五样键、调色的键和值对不对，照文档的规矩查。调色只收两段的：一种颜色是一整项，写成 `adjust.greens.hue` 的，putItem 会写坏别的两个数。
// 圈：`area` 是整个换（null 是不圈了、回到整张），`area.feather`、`area.invert` 只拨一样，圈着谁、那一刻一个字不动。
const RING = ['area', 'area.feather', 'area.invert'];
const TAKES = {
  photo: (item) => RING.includes(item),
  text: (item) => ['at', 'glow'].includes(item) || item.startsWith('text.'),
  picture: (item) => ['at', 'size', 'opacity', ...RING].includes(item),
  adjust: (item) => ['opacity', ...RING].includes(item) || (/^adjust\.[^.]+$/.test(item) && item !== 'adjust.type'),
};
const FRAME = ['box', 'pose', 'pad', 'round', 'size', 'fill'];
const fitBox = (fit) => Array.isArray(fit) && fit.length === 4 && fit.every(Number.isInteger) && fit[2] >= 1 && fit[3] >= 1;

/** 照字的头一行取的名字：超过 9 个字取前 8 个加「…」。 */
export function nameOf(t) {
  const all = [...t.trim().split('\n')[0].trim()];
  return all.length > 9 ? `${all.slice(0, 8).join('')}…` : all.join('');
}

function layerAt(documents, id) {
  if (typeof id !== 'string') throw invalid('没说是哪一层');
  const found = documents.get(pathOf(id));
  if (!found) throw new BufferError('missing_document', '那一层已经不在了，这一步没做', { paths: [{ path: pathOf(id) }] });
  return found;
}

/** 放在 `after` 的紧上面（不写放最上面）：{ place: 它自己的, aside: 让开的那几层 Map(路径 → 新的样子) }。 */
function placeOver(documents, layer, after) {
  if (after === layer) throw invalid('放不到自己上面');
  if (after !== undefined) layerAt(documents, after);
  const [[, place], ...others] = placesOver(documents, layer, after);
  return { place, aside: new Map(others.map(([path, where]) => [path, putItem(path, documents.get(path), 'place', where)])) };
}

function check(path, data, before) {
  const wrong = problemOfWritten(path, data, before);
  if (wrong) throw invalid(`${path}：${wrong}`);
}

/** 这一层别的都改完了，再把人圈的一块写全（doc.mjs 的 circled，圈不了的抛出来）：圈着自己的照改完的框记，所以别的几样先得是对的。 */
function ringed(documents, path, data) {
  const { area, ...bare } = data, before = documents.get(path) ?? null;
  check(path, bare, before);
  const ring = circled(new Map([...documents, [path, bare]]), area, before?.area, path.slice('layers/'.length));
  if (typeof ring === 'string') throw invalid(ring);
  return { ...data, area: ring };
}

function added({ layer, data, after }, documents) {
  const path = pathOf(layer);
  if (typeof layer !== 'string') throw invalid('没说是哪一层');
  if (documents.has(path)) throw invalid(`已经有 ${layer} 这个编号了`);
  if (!isObject(data)) throw invalid('data 应为对象');
  const { fit, ...rest } = data;
  const given = { ...rest };
  if (given.kind === 'picture' && fit !== undefined) {
    // 照原来的比例放进框的正中。
    if (!fitBox(fit)) throw invalid('fit 应为 [x, y, 宽, 高]，整数，宽高至少 1');
    const [w, h] = given.of ?? [1, 1], scale = Math.min(fit[2] / w, fit[3] / h);
    given.size = [w, h].map((side) => Math.max(1, Math.round(side * scale)));
    given.at = [0, 1].map((i) => Math.round(fit[i] + (fit[i + 2] - given.size[i]) / 2));
  }
  const { place, aside } = placeOver(documents, layer, after);
  given.place = place;
  const whole = isObject(given.area) ? ringed(documents, path, given) : given;
  check(path, whole, null);
  return new Map([...filled(new Map([...documents, [path, whole]]), [path], documents, 'person'), ...aside]);
}

function setItems({ layer, set }, now) {
  const items = isObject(set) ? Object.entries(set) : [];
  if (items.length < 1 || items.length > MOST) throw invalid(`set 应为 { 哪一项: 新值 }，1～${MOST} 项`);
  const path = pathOf(layer);
  const next = items.reduce((data, [item, value]) => {
    if (!TAKES[now.kind](item)) throw invalid(RING.includes(item) ? `${layer} 现在不收圈：字还不能只露一块` : `${layer} 不收这一项：${item}`);
    if (item === 'area.feather' || item === 'area.invert') {
      if (!data.area) throw invalid(`${layer} 没有圈`);
      const { invert, ...area } = data.area;
      if (item === 'area.invert') return { ...data, area: value === null || value === false ? area : { ...area, invert: value } };
      return { ...data, area: { ...data.area, feather: value } };
    }
    return putItem(path, data, item, value ?? undefined);
  }, now);
  return next.kind === 'adjust' ? { ...next, adjust: plainAdjust(next.adjust) } : next;
}

/** 裁剪换几项。对不对、和照片重叠多少，和助手写进来的在同一处查（formats/image.mjs 的 validate、normalize）。 */
function cropped({ set }, documents) {
  const items = isObject(set) ? Object.keys(set) : [];
  if (items.length < 1) throw invalid('set 应为 { 哪一项: 新值 }，null 是去掉');
  for (const item of items) if (!FRAME.includes(item)) throw invalid(`裁剪没有这一项：${item.slice(0, 20)}`);
  return new Map([['frame', framed(documents.get('frame'), set)]]);
}

/** 打长、打短了字，中心还要在照片的同一点：页面算好差多少，加到这一刻的位置上。 */
function moved(data, offset) {
  if (offset === undefined) return data;
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isInteger)) throw invalid('offset 应为两个整数 [dx, dy]');
  if (!Array.isArray(data.at)) throw invalid('调色挪不了');
  return shifted(data, offset);
}

/** 名字原来就是照字取的，字改了跟着换。 */
const renamed = (was, data) => (was.kind === 'text' && was.text.t !== data.text?.t && typeof data.text?.t === 'string' && was.name === nameOf(was.text.t) && nameOf(data.text.t) !== '' ? { ...data, name: nameOf(data.text.t) } : data);

/** 一个动作 → Map(路径 → 新的样子，null 是去掉)。 */
export function act(action, documents) {
  const { do: what, layer } = action;
  if (what === 'add') return added(action, documents);
  if (what === 'frame') return cropped(action, documents);
  if (!['move', 'order', 'hide', 'set', 'remove'].includes(what)) throw invalid(`不会做：${String(what).slice(0, 20)}`);
  const now = layerAt(documents, layer), path = pathOf(layer);
  const put = (item, value) => new Map([[path, putItem(path, now, item, value)]]);
  if (what === 'hide') {
    if (typeof action.hidden !== 'boolean') throw invalid('hidden 应为 true 或 false');
    return put('hidden', action.hidden || undefined);
  }
  if (now.kind === PHOTO && what !== 'set') throw invalid('原图动不了，只能藏起来、只露一块');
  if (what === 'remove') return new Map([[path, null]]);
  if (what === 'order') {
    if (typeof action.after !== 'string') throw invalid('after 应为放在哪一层上面');
    const { place, aside } = placeOver(documents, layer, action.after);
    return new Map([...put('place', place), ...aside]);
  }
  if (what === 'move') {
    if (!itemsOf(path, now).has('at')) throw invalid('调色挪不了');
    return put('at', action.to);
  }
  if (action.offset !== undefined && Object.hasOwn(action.set ?? {}, 'at')) throw invalid('at 和 offset 只给一样');
  const next = moved(renamed(now, setItems(action, now)), action.offset);
  return new Map([[path, isObject(action.set.area) && isObject(next.area) ? ringed(documents, path, next) : next]]);
}

/** 照的是哪张底图。 */
export const baseOf = (documents) => documents.get('canvas')?.src ?? null;

/** 排队之前先做的：放图的量出原来多大，不能直接用的（太大、四色、HEIC、16 位）转一份；圈的蒙版核过、量好。 */
export async function ready(action, { held, put, convert }) {
  const { do: what, layer, data, set } = action;
  let [inside, given] = what === 'add' ? ['data', data] : what === 'set' ? ['set', set] : [];
  if (isObject(given?.area)) {
    const { of, ...area } = given.area, size = await sizeOfMask(area, null, held); // 不在队里，不知道账上是哪一圈：总是核
    given = { ...given, area: size ? { ...area, of: size } : area };
    action = { ...action, [inside]: given };
  }
  if (what !== 'add' || !isObject(given) || given.kind !== 'picture' || typeof given.px !== 'string') return { action };
  const path = /^[0-9a-f]{64}$/.test(given.px) ? await held(given.px) : null;
  if (path === null) throw new BufferError('missing_pieces', '这张图还没交上来，或者坏了，这一步没做');
  const fit = await fitPicture(path, convert);
  const px = fit.path === path ? given.px : await put(fit.path);
  return { action: { ...action, data: { ...given, px, of: fit.of } }, ...(fit.from ? { shrunk: { [layer]: { from: fit.from, to: fit.of } } } : {}) };
}
