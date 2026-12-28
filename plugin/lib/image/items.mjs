// 图片的一份文档切成一项一项：撤销重做照项退（steps.mjs），历史里那句话也照项说。纯函数。

const APART = ['text', 'adjust']; // 这两样里面一个键算一项，别的都是整个一项
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 一份文档有哪几项：Map(项 → 值)。`''` 是「有没有这一层」，值总是 true；`px` 和 `of` 合成一项；
 * `text`、`adjust` 写成 `text.color` 这样；`area`、`glow`、`place` 是整个一项。`kind` 建了就不能改，不算。canvas 只有 `''`，值是整份。
 */
export function itemsOf(path, data) {
  if (data === null || data === undefined) return new Map();
  if (path === 'canvas') return new Map([['', data]]);
  const items = new Map([['', true]]);
  for (const [name, value] of Object.entries(data)) {
    if (name === 'kind' || name === 'of') continue;
    if (name === 'px') items.set('px+of', data.of ? { px: value, of: data.of } : { px: value });
    else if (APART.includes(name)) for (const [key, inner] of Object.entries(value)) items.set(`${name}.${key}`, inner);
    else items.set(name, value);
  }
  return items;
}

/** 换掉一项，回新的一份，原来那份不动。`value` 是 undefined 就是去掉这一项；`''` 的值是整份文档，去掉就是 null。 */
export function putItem(path, data, item, value) {
  if (item === '') return value === undefined ? null : structuredClone(value);
  const next = structuredClone(data), [name, key] = item === 'px+of' ? [item] : item.split('.');
  const put = (holder, k) => {
    if (value === undefined) delete holder[k];
    else holder[k] = structuredClone(value);
  };
  if (item === 'px+of') Object.assign(next, structuredClone(value));
  else if (key === undefined) put(next, name);
  else put(next[name] ??= {}, key);
  return next;
}

/** 圈着这一层的那几层的路径。 */
export function heldBy(documents, path) {
  const id = path.slice('layers/'.length);
  return [...documents].filter(([, data]) => data.area?.about.some(({ layer }) => layer === id)).map(([other]) => other);
}

const named = (data) => `「${data.name}」`;
const VERBS = [ // 从上往下找第一样变了的
  [['text.t'], (n) => `改了${n}的字`],
  [['size', 'text.size'], (n) => `改了${n}的大小`],
  [['at'], (n) => `挪了${n}`],
  [['place'], (n) => `换了${n}的先后`],
  [['px+of'], (n) => `换了${n}的图`],
  [['area'], (n) => `改了${n}圈的地方`],
  [['name'], (n, after, before) => `把${named(before)}改名叫${n}`],
];

const SWAPPED = '换了原图';
/** 一份文档改了什么，一句；没变、说不出的是空串。头一次打开时的画布和原图不算「加了一层」。 */
export function sayOne(path, was, data) {
  if (equal(was ?? null, data ?? null)) return '';
  if (path === 'canvas' || path === 'layers/photo') {
    if (!was || !data) return '';
    if (path === 'canvas' || was.px !== data.px) return SWAPPED;
  }
  if (!was) return `加了${named(data)}`;
  if (!data) return `删了${named(was)}`;
  const [a, b] = [itemsOf(path, was), itemsOf(path, data)], changed = (item) => !equal(a.get(item), b.get(item));
  if (changed('hidden')) return `${data.hidden ? '藏了' : '显示了'}${named(data)}`;
  if (changed('locked')) return `${data.locked ? '锁了' : '解锁了'}${named(data)}`;
  return VERBS.find(([items]) => items.some(changed))?.[1](named(data), data, was) ?? `调了${named(data)}`;
}

/** 几份各自的话合成一句。`says`：[{ path, say }]，按先后；同一层改了几回的都说，最多三样。 */
export function joinSays(says) {
  const said = says.filter(({ say }) => say);
  if (said.length === 0) return '';
  if (said.some(({ say }) => say === SWAPPED)) return SWAPPED;
  const layers = new Set(said.map(({ path }) => path)).size;
  return layers === 1 ? [...new Set(said.map(({ say }) => say))].slice(0, 3).join('，') : `${said[0].say}，还有 ${layers - 1} 层`;
}

/** 一批改了什么，一句话。`before`、`after` 是这批碰到的文档前后的样子：Map(路径 → 文档或 null)。 */
export const sayOf = (before, after) => joinSays([...after].map(([path, data]) => ({ path, say: sayOne(path, before.get(path) ?? null, data) })));
