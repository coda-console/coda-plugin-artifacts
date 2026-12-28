// HEIC 的盒子：主图是哪一张、它的属性、它的拍摄信息在哪，和另存成 PNG 带不过去的别的图。只读，不解像素。
//
// 一份 HEIC 是若干「件」：主图、拼主图的小块、缩略图、副图、拍摄信息各是一件，写在 meta 盒子里；件之间的关系写在 iref，内容在哪写在 iloc。
import { boxes, cut, strange } from './parts.mjs';

/** 拍摄信息最多收多大：写坏了的长度不照着去拿。 */
const MOST = 1 << 24;
/** 一个数占几个字节是文件自己说的，0 就是没写。 */
const number = (data, at, size) => {
  if (![0, 2, 4, 8].includes(size)) throw cut();
  return size === 0 ? 0 : size === 8 ? Number(data.readBigUInt64BE(at)) : data.readUIntBE(at, size);
};
const pick = (list, kind) => list.find((box) => box.kind === kind)?.data;

/** 打开目录：{ top, inside, main（主图的编号）, props: Map(编号 → 它的属性盒子) }。 */
export function shelfOf(bytes) {
  const top = boxes(bytes), meta = pick(top, 'meta');
  if (!meta || !pick(top, 'mdat')) throw cut();
  const inside = boxes(meta.subarray(4)), first = pick(inside, 'pitm'), shelf = pick(inside, 'iprp');
  if (!first || !shelf) throw strange();
  const lists = boxes(shelf), all = boxes(pick(lists, 'ipco')), table = pick(lists, 'ipma'), props = new Map();
  const wide = table[0] > 0, long = table[3] & 1;
  for (let i = table.readUInt32BE(4), at = 8; i > 0; i--) {
    const id = wide ? table.readUInt32BE(at) : table.readUInt16BE(at), n = table[at + (wide ? 4 : 2)];
    at += wide ? 5 : 3;
    props.set(id, Array.from({ length: n }, (_, k) => all[(long ? table.readUInt16BE(at + k * 2) & 0x7fff : table[at + k] & 0x7f) - 1]).filter(Boolean));
    at += n * (long ? 2 : 1);
  }
  return { top, inside, main: first[0] ? first.readUInt32BE(4) : first.readUInt16BE(4), props };
}

/** 每一件是哪种：Map(编号 → 种类)。 */
function kindsOf({ inside }) {
  const list = pick(inside, 'iinf');
  return new Map(boxes(list.subarray(list[0] ? 8 : 6)).filter(({ kind, data }) => kind === 'infe' && data[0] >= 2).map(({ data }) => {
    const wide = data[0] > 2;
    return [wide ? data.readUInt32BE(4) : data.readUInt16BE(4), data.toString('latin1', wide ? 10 : 8, wide ? 14 : 12)];
  }));
}

/** 件之间的关系：[{ kind, from, to: [编号] }]。 */
function linksOf({ inside }) {
  const list = pick(inside, 'iref'), size = list?.[0] ? 4 : 2;
  return list ? boxes(list.subarray(4)).map(({ kind, data }) => ({
    kind, from: data.readUIntBE(0, size), to: Array.from({ length: data.readUInt16BE(size) }, (_, i) => data.readUIntBE(size + 2 + i * size, size)),
  })) : [];
}

/** 一件的内容；放在别的文件里的、太大的、没有的回 null。 */
function contentOf(bytes, { inside }, wanted) {
  const table = pick(inside, 'iloc'), version = table[0], id = version < 2 ? 2 : 4, extra = version > 0;
  const [offset, length, base, index] = [table[4] >> 4, table[4] & 15, table[5] >> 4, extra ? table[5] & 15 : 0];
  let at = 6 + id;
  for (let left = table.readUIntBE(6, id); left > 0; left--) {
    const found = table.readUIntBE(at, id) === wanted;
    at += id;
    const how = extra ? table.readUInt16BE(at) & 15 : 0;
    at += extra ? 2 : 0;
    const away = table.readUInt16BE(at), from = number(table, at + 2, base), n = table.readUInt16BE(at + 2 + base), step = index + offset + length;
    at += 4 + base;
    if (found) {
      const home = how === 0 ? bytes : how === 1 ? pick(inside, 'idat') : null, pieces = [];
      if (away || !home) return null;
      for (let k = 0, all = 0; k < n; k++) {
        const start = from + number(table, at + k * step + index, offset), size = number(table, at + k * step + index + offset, length);
        const end = size ? start + size : home.length;
        all += end - start;
        if (end > home.length || all > MOST) return null;
        pieces.push(home.subarray(start, end));
      }
      return pieces.length ? Buffer.concat(pieces) : null;
    }
    at += n * step;
  }
  return null;
}

/** 主图的拍摄信息那一段，原样；没有回 null。写坏了的会抛。 */
export function shotIn(bytes) {
  const shelf = shelfOf(bytes), links = linksOf(shelf).filter(({ kind }) => kind === 'cdsc');
  const about = (id) => links.filter(({ from }) => from === id), all = [...kindsOf(shelf)].flatMap(([id, kind]) => (kind === 'Exif' ? [id] : []));
  const id = all.find((one) => about(one).some(({ to }) => to.includes(shelf.main))) ?? all.find((one) => about(one).length === 0); // 没写说的是谁的，就是主图的
  const data = id === undefined ? null : contentOf(bytes, shelf, id);
  return data && data.subarray(4 + data.readUInt32BE(0)); // 开头四个字节说正文前面还垫了多少
}

const OTHER = '别的图';
/** 副图是干什么用的；画面带得过去的（透明）回 null。 */
function useOf(props) {
  const said = props.find(({ kind }) => kind === 'auxC')?.data.subarray(4).toString('latin1') ?? '', name = said.slice(0, said.indexOf('\0') < 0 ? undefined : said.indexOf('\0'));
  if (/auxid:1$|:alpha$/.test(name)) return null;
  if (/hdrgainmap$/i.test(name)) return 'HDR 的增益图';
  return /auxid:2$|:depth$/.test(name) ? '景深图' : OTHER;
}

/**
 * 除了看得见的那一张，里面还有哪些图：['立体照片的另一张', …]，说不清的是「别的图」。没有就是空的。
 * 不算的：拼主图用的小块、缩略图、透明。
 */
export function othersIn(shelf) {
  const { top, inside, main, props } = shelf, kinds = kindsOf(shelf), links = linksOf(shelf), of = (kind) => links.filter((one) => one.kind === kind);
  const pictures = [...kinds].filter(([, kind]) => !['Exif', 'mime', 'uri '].includes(kind)).map(([id]) => id);
  const spare = new Set([main, ...of('dimg').flatMap(({ to }) => to), ...of('thmb').map(({ from }) => from), ...of('auxl').map(({ from }) => from)]);
  const pairs = boxes(pick(inside, 'grpl') ?? Buffer.alloc(0)).filter(({ kind }) => kind === 'ster').map(({ data }) => Array.from({ length: data.readUInt32BE(8) }, (_, i) => data.readUInt32BE(12 + i * 4)));
  const eyes = new Set(pairs.filter((pair) => pair.includes(main)).flat()), left = pictures.filter((id) => !spare.has(id)), found = [];
  const plain = left.filter((id) => !eyes.has(id) && kinds.get(id) !== 'tmap');
  if (left.some((id) => eyes.has(id))) found.push('立体照片的另一张');
  if (plain.length > 0) found.push(plain.length === 1 && !found.length ? '第二张图' : `另外 ${plain.length} 张图`);
  if (left.some((id) => kinds.get(id) === 'tmap')) found.push('HDR 的增益图'); // 照标准写的 HDR：主图和增益图合成的那一件
  found.push(...of('auxl').filter(({ to }) => to.includes(main)).map(({ from }) => useOf(props.get(from) ?? [])).filter(Boolean));
  if (pick(top, 'moov')) found.push(OTHER); // 一串会动的
  return [...new Set(found)].sort((a, b) => (a === OTHER) - (b === OTHER));
}
