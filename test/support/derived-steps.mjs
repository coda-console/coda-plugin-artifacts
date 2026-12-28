// 假的成品格式（derived-format.mjs）按步撤销要的几样：切成项、人的动作、说成一句话。和图片的那几样（plugin/lib/image/items.mjs）一个形状，
// 另写一份：撤销那一处（steps.mjs）不认识图片，在这上面测。
// 一层的 `text` 是对象，里面一个键算一项；`around` 是圈着哪几层；`px` 是放进来的图，`of` 是它多大，合成一项。
import { BufferError } from '../../plugin/lib/errors.mjs';

const pathOf = (id) => `layers/${id}`;
const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function itemsOf(path, data) {
  if (path === 'canvas') return new Map([['', data]]);
  const items = new Map([['', true]]);
  for (const [name, value] of Object.entries(data)) {
    if (name === 'px') items.set('px+of', { px: value, of: data.of });
    else if (name === 'text') for (const [key, inner] of Object.entries(value)) items.set(`text.${key}`, inner);
    else if (name !== 'kind' && name !== 'of') items.set(name, value);
  }
  return items;
}

function putItem(path, data, item, value) {
  if (item === '') return value === undefined ? null : clone(value);
  const next = clone(data);
  if (item === 'px+of') return Object.assign(next, clone(value));
  const [name, key] = item.split('.');
  const holder = key === undefined ? next : (next[name] ??= {});
  if (value === undefined) delete holder[key ?? name];
  else holder[key ?? name] = clone(value);
  return next;
}

const VERBS = { at: '换先后', spot: '挪', hidden: '藏', 'text.t': '改字' };
function sayOf(before, after) {
  return [...after].map(([path, data]) => {
    const was = before.get(path) ?? null;
    if (path === 'canvas') return '换画布';
    if (was === null || data === null) return `${was === null ? '加' : '删'} ${path.slice(7)}`;
    const [a, b] = [itemsOf(path, was), itemsOf(path, data)];
    const changed = [...new Set([...a.keys(), ...b.keys()])].filter((item) => !equal(a.get(item), b.get(item)));
    return `${VERBS[changed[0]] ?? '调'} ${path.slice(7)}`;
  }).join('，');
}

/** 人的动作，照接口第 2 节的几种。做不了的抛错。 */
function act(action, documents) {
  const { do: what, layer, to, after, hidden, set, data } = action;
  if (typeof layer !== 'string' || !/^[a-z0-9]+$/.test(layer)) throw new BufferError('invalid', '没说是哪一层');
  const path = pathOf(layer);
  const now = documents.get(path);
  if (what === 'add') {
    if (now) throw new BufferError('invalid', `已经有 ${layer} 了`);
    return new Map([[path, clone(data)]]);
  }
  if (!now) throw new BufferError('missing_document', `没有这一层：${layer}`, { paths: [{ path }] });
  if (layer === 'base' && what !== 'hide') throw new BufferError('invalid', '原图动不了');
  const put = (item, value) => new Map([[path, putItem(path, now, item, value)]]);
  if (what === 'move') return put('spot', to);
  if (what === 'order') return put('at', after);
  if (what === 'hide') return put('hidden', hidden || undefined);
  if (what === 'remove') return new Map([[path, null]]);
  if (what === 'set') return new Map([[path, Object.entries(set).reduce((one, [item, value]) => putItem(path, one, item, value ?? undefined), now)]]);
  throw new BufferError('invalid', `不会做：${what}`);
}

/** 字和大小合起来有个上限：各改各的都收得下，凑到一起可能就不行。 */
export const TOO_BIG = 60;
export const tooBig = ({ text }) => (text?.t && text.size && text.t.length * text.size > TOO_BIG ? '排出来太大' : undefined);

export const stepMembers = {
  itemsOf, putItem, sayOf, act,
  heldBy: (documents, path) => [...documents].filter(([, { around }]) => around?.includes(path.slice(7))).map(([other]) => other),
  baseOf: (documents) => documents.get('layers/base')?.key ?? null,
};
