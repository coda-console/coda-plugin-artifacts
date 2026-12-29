// HEIC 的盒子：主图是哪一张、它的属性、它的拍摄信息在哪、只写在说明（XMP）里的拍摄时间，和另存成 PNG 带不过去的别的图。只读，不解像素。
//
// 一份 HEIC 是若干「件」：主图、拼主图的小块、缩略图、副图、拍摄信息各是一件，写在 meta 盒子里；件之间的关系写在 iref，内容在哪写在 iloc。
import { dated } from './exif.mjs';
import { boxes, cut, MOST_PARTS, strange } from './parts.mjs';

/** 拍摄信息最多收多大：写坏了的长度不照着去拿。 */
const MOST = 1 << 24;
/** 一个数占几个字节是文件自己说的，0 就是没写。 */
const number = (data, at, size) => {
  if (![0, 2, 4, 8].includes(size)) throw cut();
  return size === 0 ? 0 : size === 8 ? Number(data.readBigUInt64BE(at)) : data.readUIntBE(at, size);
};
const pick = (list, kind) => list.find((box) => box.kind === kind)?.data;

/** 副图的名字最多看多长：几万件可以指着同一个很大的盒子。 */
const NAME = 256;

/**
 * 打开目录：{ open（再拆一层盒子，个数和前面的合着算）, top, inside, main（主图的编号）, mine（主图的属性盒子）, used（各件用到过的盒子，一个只记一次）, firstOf }。
 * `firstOf(编号的 Set, 种类)` → Map(编号 → 它头一个这种盒子的内容)。属性表可以有几百万行，所以不替每一行留东西，要谁的再走一遍。
 */
export function shelfOf(bytes) {
  const count = { boxes: 0 }, open = (data) => boxes(data, count), top = open(bytes), meta = pick(top, 'meta');
  if (!meta || !pick(top, 'mdat')) throw cut();
  const inside = open(meta.subarray(4)), first = pick(inside, 'pitm'), shelf = pick(inside, 'iprp');
  if (!first || !shelf) throw strange();
  const lists = open(shelf), all = open(pick(lists, 'ipco')), table = pick(lists, 'ipma');
  const wide = table[0] > 0, long = table[3] & 1;
  /** 一行一行走：`row(编号)` 开一行，回一个收盒子的，不要这一行就回空。 */
  const walk = (row) => {
    for (let i = table.readUInt32BE(4), at = 8; i > 0; i--) {
      const take = row(wide ? table.readUInt32BE(at) : table.readUInt16BE(at)), n = table[at + (wide ? 4 : 2)];
      at += wide ? 5 : 3;
      for (let k = 0; take && k < n; k++) {
        const box = all[(long ? table.readUInt16BE(at + k * 2) & 0x7fff : table[at + k] & 0x7f) - 1];
        if (box) take(box);
      }
      at += n * (long ? 2 : 1);
    }
  };
  const main = first[0] ? first.readUInt32BE(4) : first.readUInt16BE(4), used = new Set(), use = (box) => used.add(box);
  let mine = [];
  // 主图写了两行的，后一行算数。
  walk((id) => {
    if (id !== main) return use;
    mine = [];
    return (box) => {
      use(box);
      mine.push(box);
    };
  });
  const firstOf = (ids, kind) => {
    const found = new Map();
    walk((id) => {
      if (!ids.has(id)) return null;
      return (box) => {
        if (box.kind === kind && !found.has(id)) found.set(id, box.data);
      };
    });
    return found;
  };
  return { open, top, inside, main, mine, used, firstOf };
}

/** 每一件是哪种：Map(编号 → 种类)；说明（XMP）是 `xmp`。 */
function kindsOf({ open, inside }) {
  const list = pick(inside, 'iinf');
  return new Map(open(list.subarray(list[0] ? 8 : 6)).filter(({ kind, data }) => kind === 'infe' && data[0] >= 2).map(({ data }) => {
    const wide = data[0] > 2, kind = data.toString('latin1', wide ? 10 : 8, wide ? 14 : 12);
    return [wide ? data.readUInt32BE(4) : data.readUInt16BE(4), kind === 'mime' && data.includes('application/rdf+xml') ? 'xmp' : kind];
  }));
}

/** 一格里写着的几个编号。先按总数的上限挡过再叫：几百个字节也能写着有几千万个。 */
const idsIn = (data, at, count, size) => Array.from({ length: count }, (_, i) => data.readUIntBE(at + i * size, size));

/** 件之间的关系：[{ kind, from, to: [编号] }]。一共提到多少个编号有上限。 */
function linksOf({ open, inside }) {
  const list = pick(inside, 'iref'), size = list?.[0] ? 4 : 2;
  let total = 0;
  return list ? open(list.subarray(4)).map(({ kind, data }) => {
    const count = data.readUInt16BE(size);
    total += count;
    if (total > MOST_PARTS) throw strange();
    return { kind, from: data.readUIntBE(0, size), to: idsIn(data, size + 2, count, size) };
  }) : [];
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
        if (start > end || end > home.length || all > MOST) return null;
        pieces.push(home.subarray(start, end));
      }
      return pieces.length ? Buffer.concat(pieces) : null;
    }
    at += n * step;
  }
  return null;
}

/** 说主图的那一件（`wanted` 是哪种）的内容；没有回 null。写坏了的会抛。 */
function saidOf(bytes, shelf, wanted) {
  const links = linksOf(shelf).filter(({ kind }) => kind === 'cdsc'), all = [...kindsOf(shelf)].flatMap(([id, kind]) => (kind === wanted ? [id] : []));
  const told = new Set(links.map(({ from }) => from)), ours = new Set(links.filter(({ to }) => to.includes(shelf.main)).map(({ from }) => from));
  const id = all.find((one) => ours.has(one)) ?? all.find((one) => !told.has(one)); // 没写说的是谁的，就是主图的
  return id === undefined ? null : contentOf(bytes, shelf, id);
}

/** 主图的拍摄信息那一段，原样；没有回 null。写坏了的会抛。 */
export function shotIn(bytes, shelf = shelfOf(bytes)) {
  const data = saidOf(bytes, shelf, 'Exif');
  return data && data.subarray(4 + data.readUInt32BE(0)); // 开头四个字节说正文前面还垫了多少
}

const WHEN = ['exif:DateTimeOriginal', 'photoshop:DateCreated', 'xmp:CreateDate'].map((name) => new RegExp(`${name}\\s*(?:>|=\\s*["'])([^<"']*)`));
/** 主图的说明（XMP）里写的拍摄时间，照拍摄信息的写法：[[编号, 字]]，日期时间、时区；没写是空的，写着、认不准是 null。 */
export function whenIn(bytes, shelf = shelfOf(bytes)) {
  let all = [];
  try {
    const text = saidOf(bytes, shelf, 'xmp')?.toString('latin1') ?? '';
    all = WHEN.flatMap((name) => name.exec(text)?.[1].trim() || []);
  } catch {
    // 说明写坏了：当没有
  }
  for (const said of all) {
    const [, day, time, zone] = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?(Z|(?:GMT)?[+-](?:0\d|1[0-4]):[0-5]\d)?$/.exec(said) ?? [], at = new Date(`${day}T${time}Z`);
    if (Number.isNaN(+at) || !at.toISOString().startsWith(`${day}T${time}`)) continue; // 没有这一天的不算
    return [[0x9003, `${day.replaceAll('-', ':')} ${time}`], ...(zone ? [[0x9011, zone === 'Z' ? '+00:00' : zone.slice(-6)]] : [])];
  }
  return all.length ? null : [];
}

const OTHER = '别的图';
/** 副图是干什么用的（`data` 是它的 auxC，没有就不给）；画面带得过去的（透明）回 null。 */
function useOf(data) {
  const said = data?.toString('latin1', 4, 4 + NAME) ?? '', name = said.slice(0, said.indexOf('\0') < 0 ? undefined : said.indexOf('\0'));
  if (/auxid:1$|:alpha$/.test(name)) return null;
  if (/hdrgainmap$/i.test(name)) return 'HDR 的增益图';
  return /auxid:2$|:depth$/.test(name) ? '景深图' : OTHER;
}

/**
 * 另存时带不过去的：除了看得见的那一张，里面还有哪些图，['立体照片的另一张', …]，说不清的是「别的图」；认不准的「拍摄时间」。没有就是空的。
 * 不算的：拼主图用的小块、缩略图、透明。
 */
export function othersIn(bytes, shelf) {
  const { open, top, inside, main, firstOf } = shelf, kinds = kindsOf(shelf), links = linksOf(shelf), of = (kind) => links.filter((one) => one.kind === kind);
  const pictures = [...kinds].filter(([, kind]) => !['Exif', 'xmp', 'mime', 'uri '].includes(kind)).map(([id]) => id);
  const spare = new Set([main, ...of('dimg').flatMap(({ to }) => to), ...of('thmb').map(({ from }) => from), ...of('auxl').map(({ from }) => from)]);
  const eyes = new Set();
  let total = 0;
  for (const { kind, data } of open(pick(inside, 'grpl') ?? Buffer.alloc(0))) {
    if (kind !== 'ster') continue;
    const count = data.readUInt32BE(8);
    total += count;
    if (total > MOST_PARTS) throw strange();
    const pair = idsIn(data, 12, count, 4);
    if (pair.includes(main)) for (const id of pair) eyes.add(id);
  }
  const left = pictures.filter((id) => !spare.has(id)), found = [];
  const plain = left.filter((id) => !eyes.has(id) && kinds.get(id) !== 'tmap');
  if (left.some((id) => eyes.has(id))) found.push('立体照片的另一张');
  if (plain.length > 0) found.push(plain.length === 1 && !found.length ? '第二张图' : `另外 ${plain.length} 张图`);
  if (left.some((id) => kinds.get(id) === 'tmap')) found.push('HDR 的增益图'); // 照标准写的 HDR：主图和增益图合成的那一件
  const extra = new Set(of('auxl').filter(({ to }) => to.includes(main)).map(({ from }) => from)), names = firstOf(extra, 'auxC');
  found.push(...[...new Set([...extra].map((id) => useOf(names.get(id))))].filter(Boolean));
  if (whenIn(bytes, shelf) === null && !dated(shotIn(bytes, shelf))) found.push('拍摄时间');
  if (pick(top, 'moov')) found.push(OTHER); // 一串会动的
  return [...new Set(found)].sort((a, b) => (a === OTHER) - (b === OTHER));
}
