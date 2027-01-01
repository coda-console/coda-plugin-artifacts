// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」的词表：一种格式一张，一行一个方面，词是「往哪边动」。行的次序就是助手动手的次序。
 * 只有数据和纯函数，不碰页面也不引 `node:`：页面画卡片、模块写给助手的附注、测试出考题，三处都读它。
 */

export interface AskWord {
  name: string;
  title: string;
  /** 写进那句话里的说法，里面不带标点。不写就是「行名＋词」。 */
  say?: string;
  /** 同一行里 `one` 一样的互相换掉；没有的能一起要。 */
  one?: string;
  /** 改到合适以后再留几颗旋钮。不写就是直接改好。 */
  back?: 'dial';
  /** 只对这几类有用；不写就跟着行。 */
  on?: readonly string[];
  /** 打字时也搜得到的别的叫法，空格隔开。 */
  find?: string;
}

export interface AskRow {
  name: string;
  title: string;
  /** 专业叫法：悬停提示、搜索、给助手的附注都用它。 */
  description: string;
  /** 选中哪几类东西时出现。 */
  on: readonly string[];
  words: readonly AskWord[];
  /** 行尾有「给几个我挑」，这是它写进那句话里的说法。 */
  pick?: string;
}

/** 摊平了的一个词。 */
export interface Ask {
  /** `<行>.<词>`；行尾的「给几个我挑」是 `<行>.pick`。 */
  id: string;
  row: string;
  rowTitle: string;
  title: string;
  say: string;
  one?: string;
  back: 'edit' | 'dial' | 'pick';
  on: readonly string[];
  /** 搜索时对着它找。 */
  about: string;
}

export interface AskLine { name: string; title: string; description: string; words: readonly Ask[] }

export const PICK = '给几个我挑';
/** 两颗整的：只看、只摆旋钮，不写作品。每种格式、选中什么都有。 */
export const WHOLE_ASKS = { see: '帮我看看哪里能更好', dials: '给我几颗旋钮' } as const;
/** 一类东西最多几行，一行最多几个词（行尾的「给几个我挑」不算）。 */
export const MOST = { rows: 6, words: 5 } as const;

const MARKS = /([，。、；：！？,.;:!?\n]+)/;
/** 按标点切开：双数位是字，单数位是标点。 */
export const pieces = (text: string): string[] => text.split(MARKS);
const bits = (text: string): string[] => pieces(text).filter((_, i) => i % 2 === 0).map((one) => one.trim()).filter(Boolean);
/** 光凭这几个字对上的不算。 */
const COMMON = new Set('的了把它一点这那更个给我不要让');

export interface Asks {
  /** 所有词，按表的次序：也是动手的次序。 */
  all: readonly Ask[];
  /** 选中的是这一类时有哪几行。`useful`：这个词眼下有没有用，没用的不摆；不给就只看哪一类。 */
  rowsFor(kind: string, useful?: (word: Ask) => boolean): AskLine[];
  /** 那句话按标点切开，有一截和说法一字不差的才算点着了。按表的次序给。 */
  wordsIn(text: string): Ask[];
  /** 随那句话存下的一项：说的是哪一类、认出哪几个词（这一类用不上的、`useful` 说眼下没用的不算）。正好是两颗整的原话就只有它一个。 */
  asksIn(text: string, on: string, useful?: (word: Ask) => boolean): { on: string; words: string[] };
  /** 打的这一小截对得上哪些词，最像的在前，最多五个。按整张表找，不只这一类。 */
  match(bit: string): Ask[];
  /** 正在打的这一小截：最后一个标点后面的。已经是一个词的说法、或者空的，就是没在打字。 */
  typingOf(text: string): string;
  /** 表写得对不对：回一句句哪里不对，没有就是对的。 */
  check(): string[];
}

/** 往那句话末尾加一截。 */
export function addTo(text: string, say: string): string {
  const kept = text.replace(/[\s，,、；;。.]+$/, '');
  return kept ? `${kept}，${say}。` : `${say}。`;
}

/** 拿掉那一截，连同它带的一个标点；别的字、别的标点照旧。 */
export function dropFrom(text: string, say: string): string {
  const parts = pieces(text);
  const at = parts.findIndex((one, i) => i % 2 === 0 && one.trim() === say);
  if (at < 0) return text;
  const more = parts.slice(at + 2).some((one, i) => i % 2 === 0 && one.trim() !== '');
  if (more) parts.splice(at, 2);
  else if (at > 0) parts.splice(at - 1, 2);
  else parts.splice(at, 2);
  const left = parts.join('');
  return bits(left).length > 0 ? left : '';
}

export function createAsks(rows: readonly AskRow[]): Asks {
  /** 词自己的叫法，不算行的。 */
  const names = new Map<string, string>();
  const all: Ask[] = rows.flatMap((row) => {
    const about = (title: string, say: string, more = ''): string => `${title} ${say} ${more} ${row.title} ${row.description}`;
    const own = row.words.map((word): Ask => {
      const say = word.say ?? `${row.title}${word.title}`;
      names.set(`${row.name}.${word.name}`, `${word.title} ${say} ${word.find ?? ''}`);
      return {
        id: `${row.name}.${word.name}`, row: row.name, rowTitle: row.title, title: word.title, say,
        ...(word.one === undefined ? {} : { one: word.one }), back: word.back ?? 'edit', on: word.on ?? row.on, about: about(word.title, say, word.find),
      };
    });
    if (row.pick === undefined) return own;
    return [...own, { id: `${row.name}.pick`, row: row.name, rowTitle: row.title, title: PICK, say: row.pick, back: 'pick', on: row.on, about: about(PICK, row.pick) }];
  });

  const rowsFor = (kind: string, useful: (word: Ask) => boolean = () => true): AskLine[] => rows
    .map(({ name, title, description }) => ({ name, title, description, words: all.filter((one) => one.row === name && one.on.includes(kind) && useful(one)) }))
    .filter(({ words }) => words.length > 0);

  const wordsIn = (text: string): Ask[] => {
    const has = new Set(bits(text));
    return all.filter((one) => has.has(one.say));
  };

  const asksIn = (text: string, on: string, useful: (word: Ask) => boolean = () => true): { on: string; words: string[] } => {
    const whole = Object.entries(WHOLE_ASKS).find(([, say]) => say === text.trim());
    return { on, words: whole ? [whole[0]] : wordsIn(text).filter((one) => one.on.includes(on) && useful(one)).map(({ id }) => id) };
  };

  const typingOf = (text: string): string => {
    const last = (pieces(text).at(-1) ?? '').trim();
    return all.some((one) => one.say === last) ? '' : last;
  };

  const match = (bit: string): Ask[] => {
    const letters = [...bit];
    if (letters.every((one) => COMMON.has(one))) return [];
    const pairs = letters.slice(1).map((one, i) => letters[i]! + one).filter((pair) => ![...pair].every((one) => COMMON.has(one)));
    const score = (one: Ask): number => (one.about.includes(bit) ? 10 : 0) + (one.title.includes(bit) ? 5 : 0) + (names.get(one.id)?.includes(bit) ? 3 : 0) + 2 * pairs.filter((pair) => one.about.includes(pair)).length;
    return all.map((one, at) => ({ one, at, by: score(one) })).filter(({ by }) => by >= 2).sort((a, b) => b.by - a.by || a.at - b.at).slice(0, 5).map(({ one }) => one);
  };

  const check = (): string[] => {
    const wrong: string[] = [];
    const twice = (list: readonly string[]): string[] => list.filter((one, i) => list.indexOf(one) !== i);
    for (const id of twice(all.map((one) => one.id))) wrong.push(`编号 ${id} 有两个`);
    for (const say of twice(all.map((one) => one.say))) wrong.push(`说法「${say}」有两个`);
    for (const { id, say } of all) if (bits(say).length !== 1 || pieces(say).length !== 1) wrong.push(`${id} 的说法「${say}」里有标点`);
    for (const row of rows) {
      const ones = row.words.flatMap(({ one }) => (one === undefined ? [] : [one]));
      for (const one of new Set(ones)) if (ones.filter((other) => other === one).length < 2) wrong.push(`${row.name} 里 one 是 ${one} 的只有一个词`);
    }
    for (const kind of new Set(all.flatMap(({ on }) => on))) {
      const shown = rowsFor(kind);
      if (shown.length > MOST.rows) wrong.push(`${kind} 有 ${shown.length} 行`);
      for (const { name, words } of shown) if (words.filter(({ back }) => back !== 'pick').length > MOST.words) wrong.push(`${kind} 的 ${name} 超过 ${MOST.words} 个词`);
    }
    return wrong;
  };

  return { all, rowsFor, wordsIn, asksIn, match, typingOf, check };
}
