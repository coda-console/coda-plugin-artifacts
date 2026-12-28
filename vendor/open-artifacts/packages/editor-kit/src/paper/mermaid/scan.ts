// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图的源码里有哪几格：每种图一个扫描器，回答每一格「是哪一类、是谁的、写在哪几个字」。画出来的那一边在 cells.ts，两边对得上的才算。
 *
 * 不求把语法认全：看不懂的一句记下 `clean = false`，对的时候就更小心（cells.ts）。位置都从这一段源码的头上数。
 */
export interface Piece {
  kind: string;
  from: number;
  to: number;
  words: string;
  /** 是谁的；`null` 是认不出。 */
  id?: string | null;
  /** 可能是这几个编号里的哪一个（连线、甘特图的事）。 */
  ids?: readonly string[];
  /** 连着哪两头。 */
  ends?: readonly string[];
  /** 画出来的字可能是另一种写法（类图的 `~T~` 画成 `<T>`）；画的时候后面多出来的。 */
  alt?: string;
  tail?: string;
}
type More = Omit<Piece, 'kind' | 'from' | 'to' | 'words'>;
type Span = [number, number];

/** 去掉两头的空白、成对的引号。 */
function inner(code: string, from: number, to: number): Span {
  const trim = (): void => {
    while (from < to && /\s/.test(code[from]!)) from += 1;
    while (to > from && /\s/.test(code[to - 1]!)) to -= 1;
  };
  trim();
  for (const quotes of [/["']/, /`/]) {
    if (to - from < 2 || !quotes.test(code[from]!) || code[to - 1] !== code[from]) break;
    from += 1;
    to -= 1;
    trim();
  }
  return [from, to];
}

const blank = (text: string): string => text.replace(/[^\n]/g, ' ');
/** 开头的设置、整行的注释、给读屏的说明盖成空格：位置不变，字没了。 */
export const mask = (code: string): string =>
  code
    .replace(/^\s*---[ \t]*\n[\s\S]*?\n\s*---[ \t]*(?=\n|$)/, blank)
    .replace(/%%\{[\s\S]*?\}%%/g, blank)
    .replace(/^[ \t]*%%[^\n]*/gm, blank)
    .replace(/^[ \t]*accDescr\s*\{[\s\S]*?\}/gm, blank)
    .replace(/^[ \t]*acc(?:Title|Descr)\s*:[^\n]*/gm, blank);

/** 一行一行：去掉两头空白的字，和它从哪里起、这一行从哪里起。 */
function* rowsOf(code: string): Generator<{ text: string; from: number; start: number }> {
  let start = 0;
  for (const line of code.split('\n')) {
    yield { text: line.trim(), from: start + line.length - line.trimStart().length, start };
    start += line.length + 1;
  }
}

export class Pieces {
  readonly all: Piece[] = [];
  /** 每一句都看懂了。 */
  clean = true;
  /** 状态图：没有套层。 */
  flat = true;
  private readonly code: string;
  constructor(code: string) {
    this.code = code;
  }
  add(kind: string, from: number, to: number, more: More = {}): void {
    const [start, end] = inner(this.code, from, to);
    if (end > start) this.all.push({ kind, from: start, to: end, words: this.code.slice(start, end), ...more });
  }
  /** 一格里用 <br> 分几行写的，画出来各是一格：各记各的。 */
  rows(kind: string, from: number, to: number): void {
    const text = this.code.slice(from, to);
    let at = 0;
    for (const { index, 0: mark } of [...text.matchAll(/<br\s*\/?>/gi), { index: text.length, 0: '' }]) {
      this.add(kind, from + at, from + index);
      at = index + mark.length;
    }
  }
}

/* ---- 流程图 ---- */

/** 开头的括号 → 收尾的几种。长的在前。 */
const SHAPES: readonly [string, readonly string[]][] = [
  ['(((', [')))']], ['((', ['))']], ['([', ['])']], ['[[', [']]']], ['[(', [')]']], ['[/', ['/]', '\\]']], ['[\\', ['\\]', '/]']],
  ['{{', ['}}']], ['(-', ['-)']], ['[', [']']], ['(', [')']], ['{', ['}']], ['>', [']']],
];
const LINK = /\s*[xo<]?(?:--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?|~~~+)\s*/y;
/** 字写在中间的连线（`-- 字 -->`）：前一半、后一半。 */
const HALVES: readonly [RegExp, RegExp][] = [
  [/\s*[xo<]?--\s*/y, /\s*[xo<]?--+[-xo>]/g],
  [/\s*[xo<]?==\s*/y, /\s*[xo<]?==+[=xo>]/g],
  [/\s*[xo<]?-\.\s*/y, /\s*[xo<]?\.+-[xo>]?/g],
];
const NODE_ID = /(?:[\p{L}\p{N}_!"#$%'*+.`?\\/]|-(?![-.>])|=(?!=))+/uy;
const FLOW_ASIDE = /(?:end|direction|style|classDef|class|click|linkStyle)\b(?!\s*(?:[xo<]?--|[xo<]?==|-\.|&|[\[({>]))/y;

function flow(code: string): Pieces {
  const out = new Pieces(code);
  /** 编号 → 头一次写它的地方；写过名字的是最后一次写名字的地方（前面写的不起作用）。 */
  const nodes = new Map<string, Span>();
  const pairs = new Map<string, number>();
  let i = 0;
  const take = (what: RegExp): RegExpExecArray | null => {
    what.lastIndex = i;
    const found = what.exec(code);
    if (found) i = what.lastIndex;
    return found;
  };
  const toEnd = (): void => {
    while (i < code.length && code[i] !== '\n' && code[i] !== ';') i += 1;
  };
  /** 格子里的字；没写回答 `null`，写坏了回答 `false`。 */
  const label = (): Span | null | false => {
    if (code.startsWith('@{', i)) {
      const from = i;
      const got = take(/@\{(?:[^}"]|"[^"]*")*\}/y);
      if (!got) return false;
      const at = /(?:^|[\s,{])label\s*:\s*("[^"]*"|'[^']*'|[^,}\n]+)/.exec(got[0]);
      return at ? [from + at.index + at[0].length - at[1]!.length, from + at.index + at[0].length] : null;
    }
    const shape = SHAPES.find(([open]) => code.startsWith(open, i));
    if (!shape) return null;
    const [open, closes] = shape;
    const from = (i += open.length);
    if (!take(/\s*"[^"]*"\s*/y)) while (i < code.length && !/[\]})(\[{\n]/.test(code[i]!) && !closes.some((close) => code.startsWith(close, i))) i += 1;
    const close = closes.find((one) => code.startsWith(one, i));
    if (!close) return false;
    const to = i;
    i += close.length;
    return [from, to];
  };
  const node = (): string | null => {
    const from = i;
    const id = take(NODE_ID)?.[0];
    if (id === undefined || id.includes('"')) return null;
    if (!nodes.has(id)) nodes.set(id, [from, from + id.length]);
    const got = label();
    if (got === false) return null;
    if (got) {
      const [start, end] = inner(code, ...got);
      if (end > start) nodes.set(id, [start, end]);
    }
    take(/:::[\w-]+/y);
    const more = code.startsWith('@{', i) ? label() : null;
    if (more) nodes.set(id, inner(code, ...more));
    return id;
  };
  const group = (): string[] | null => {
    const all: string[] = [];
    for (;;) {
      const id = node();
      if (id === null) return null;
      all.push(id);
      if (!take(/\s*&\s*/y)) return all;
    }
  };
  /** 一条连线，和它上面的字；没有连线回答 `null`，写坏了回答 `false`。 */
  const link = (): { words: Span | null } | null | false => {
    if (take(LINK)) {
      if (!take(/\|/y)) return { words: null };
      const from = i;
      if (!take(/\s*"[^"]*"\s*\|/y)) {
        while (i < code.length && code[i] !== '|' && code[i] !== '\n') i += 1;
        i += 1;
      }
      if (code[i - 1] !== '|') return false;
      const to = i - 1;
      take(/\s*/y);
      return { words: [from, to] };
    }
    for (const [open, close] of HALVES) {
      if (!take(open)) continue;
      const from = i;
      const quoted = /\s*"[^"]*"/y;
      quoted.lastIndex = i;
      close.lastIndex = quoted.test(code) ? quoted.lastIndex : i;
      const end = close.exec(code);
      if (!end || code.slice(from, end.index).includes('\n')) return false;
      i = close.lastIndex;
      take(/\s*/y);
      return { words: [from, end.index] };
    }
    return null;
  };
  /** 一句：几个格子，中间几条连线。回答看懂了没有。 */
  const chain = (): boolean => {
    let left = group();
    if (!left) return false;
    for (;;) {
      const back = i;
      const named = take(/[ \t]*([^\s"@;&]+)@(?=[ \t]*[xo<]?(?:--|==|-\.|~~~))/y);
      const found = link();
      if (found === false) return false;
      if (found === null) {
        i = back;
        return true;
      }
      const right = group();
      if (!right) return false;
      const ids: string[] = [];
      for (const a of left) {
        for (const b of right) {
          const pair = `${a}\0${b}`;
          const n = pairs.get(pair) ?? 0;
          pairs.set(pair, n + 1);
          ids.push(named && a === left[0] && b === right[0] ? named[1]! : `L_${a}_${b}_${n}`);
        }
      }
      if (found.words) out.add('edge', ...found.words, { ids });
      left = right;
    }
  };

  take(/\s*(?:flowchart-elk|flowchart|graph|swimlane-beta)\b[^\n;]*/y);
  while (i < code.length) {
    if (take(/[\s;]+/y)) continue;
    const start = i;
    if (take(/subgraph\b[ \t]*/y)) {
      const from = i;
      toEnd();
      const line = code.slice(from, i).trimEnd();
      const named = /^("[^"]*"|[^\s\[]+)[ \t]*\[([\s\S]*)\]$/.exec(line);
      if (named) out.add('cluster', from + line.indexOf('[', named[1]!.length) + 1, from + line.length - 1, { id: named[1]!.replace(/"/g, '') });
      else if (line) out.add('cluster', from, from + line.length, { id: /[\s"]/.test(line) ? null : line });
    } else if (take(FLOW_ASIDE)) toEnd();
    else if (!chain() || !/^[ \t]*(?:[\n;]|$)/.test(code.slice(i, i + 200).replace(/^[ \t]+$/, ''))) {
      out.clean = false;
      if (i === start) i += 1;
      toEnd();
    }
  }
  for (const [id, [from, to]] of nodes) out.add('node', from, to, { id });
  return out;
}

/* ---- 时序图 ---- */

const ARROW = /<<-->>|<<->>|-->>|->>|--\|\\|--\|\/|--\\\\|--\/\/|-\|\\|-\|\/|-\\\\|-\/\/|\/\|--|\\\|--|\/\/--|\\\\--|\/\|-|\\\|-|\/\/-|\\\\-|-->|->|--x|-x|--\)|-\)/;
const BOX_COLOUR = /^(?:rgba?\([^)]*\)|transparent|aqua|black|blue|gr[ae]y|green|purple|red|white|yellow|orange|pink)\s*/i;

function sequence(code: string): Pieces {
  const out = new Pieces(code);
  const actors = new Map<string, Span>();
  const seen = (from: number, to: number): void => {
    const [start, end] = inner(code, from, to);
    const id = code.slice(start, end);
    if (id && !actors.has(id)) actors.set(id, [start, end]);
  };
  const say = (text: string, from: number): void => {
    /** 这一句末尾的 `words` 是一格。 */
    const last = (kind: string, words: string): void => out.add(kind, from + text.length - words.length, from + text.length);
    let m: RegExpExecArray | null;
    if (!text || /^(?:sequenceDiagram|autonumber|end|activate|deactivate|destroy|links?|properties|details|rect)\b/i.test(text)) return;
    if ((m = /^(?:create\s+)?(?:participant|actor)\s+(.+)$/i.exec(text))) {
      const at = from + text.length - m[1]!.length;
      const as = /^(.*?)(?:@\{[^}]*\})?\s+as\s+(.+)$/i.exec(m[1]!);
      const id = (as ? as[1]! : m[1]!).replace(/@\{.*$/, '').trim();
      actors.set(id, as ? [from + text.length - as[2]!.length, from + text.length] : [at, at + id.length]);
    } else if ((m = /^note\s+(?:left of|right of|over)\s+([^:]+):(.*)$/i.exec(text))) out.rows('note', from + text.length - m[2]!.length, from + text.length);
    else if ((m = /^(loop|alt|opt|par|par_over|critical|break|else|and|option)\b(.*)$/i.exec(text))) last('loop', m[2]!);
    else if ((m = /^title\s*:?\s(.*)$/i.exec(text))) last('title', m[1]!);
    else if ((m = /^box\s+(.*)$/i.exec(text))) last('box', m[1]!.replace(BOX_COLOUR, ''));
    else if ((m = ARROW.exec(text)) && text.indexOf(':', m.index) >= 0) {
      const colon = text.indexOf(':', m.index);
      const after = m.index + m[0].length;
      seen(from, from + m.index);
      seen(from + after + /^\s*(?:\(\))?\s*[+-]?\s*/.exec(text.slice(after))![0].length, from + colon);
      const wrap = /^\s*(?:no)?wrap:/i.exec(text.slice(colon + 1))?.[0].length ?? 0;
      out.rows('message', from + colon + 1 + wrap, from + text.length);
    } else out.clean = false;
  };
  let start = 0;
  for (const line of code.split('\n')) {
    let at = start;
    // `;` 也断句，除非是 `#35;` 这样写的一个字；`#` 后面是说明。
    for (const part of line.split(/(?<!#\w{1,12});/)) {
      const text = part.replace(/#(?!\w+;).*$/, '');
      say(text.trim(), at + text.length - text.trimStart().length);
      at += part.length + 1;
    }
    start += line.length + 1;
  }
  for (const [id, [from, to]] of actors) out.add('actor', from, to, { id });
  return out;
}

/* ---- 状态图 ---- */

function state(code: string): Pieces {
  const out = new Pieces(code);
  const nodes = new Map<string, { at: Span; named: boolean; many?: true }>();
  let note: { id: string; from: number | null } | null = null;
  const seen = (id: string, from: number): void => {
    if (id !== '[*]' && !nodes.has(id)) nodes.set(id, { at: [from, from + id.length], named: false });
  };
  const name = (id: string, from: number, to: number): void => {
    const known = nodes.get(id);
    if (known?.named) known.many = true;
    else nodes.set(id, { at: inner(code, from, to), named: true });
  };
  for (const { text, from, start } of rowsOf(code)) {
    const end = from + text.length;
    let m: RegExpExecArray | null;
    if (note) {
      if (/^end note$/i.test(text)) {
        out.add('note', note.from ?? start, start, { id: note.id });
        note = null;
      } else note.from ??= start;
      continue;
    }
    if (!text || text === '}' || text === '--' || /^(?:stateDiagram|direction|classDef|class|style|click|hide empty|scale)\b/i.test(text)) continue;
    if ((m = /^note\s+(?:left of|right of)\s+(\S+?)\s*:(.*)$/i.exec(text))) out.add('note', end - m[2]!.length, end, { id: m[1]! });
    else if ((m = /^note\s+(?:left of|right of)\s+(\S+)$/i.exec(text))) note = { id: m[1]!, from: null };
    else if ((m = /^state\s+"([^"]*)"\s+as\s+([^\s{:]+)\s*(\{)?/i.exec(text))) {
      const at = from + text.indexOf('"') + 1;
      name(m[2]!, at, at + m[1]!.length);
      if (m[3]) out.flat = false;
    } else if ((m = /^state\s+([^\s{<\[]+)\s*(\{|<<\w+>>|\[\[\w+\]\])?\s*\}?$/i.exec(text))) {
      seen(m[1]!, from + text.indexOf(m[1]!, 5));
      if (m[2] === '{') out.flat = false;
    } else if ((m = /^(\[\*\]|[^\s:-]+)(?::::[\w-]+)?\s*-->\s*(\[\*\]|[^\s:-]+)(?::::[\w-]+)?\s*(?::(.*))?$/.exec(text))) {
      seen(m[1]!, from);
      seen(m[2]!, from + text.indexOf(m[2]!, text.indexOf('-->') + 3));
      if (m[3]) out.add('edge', end - m[3].length, end);
    } else if ((m = /^([^\s:-]+)\s*:(?!::)(.*)$/.exec(text))) name(m[1]!, end - m[2]!.length, end);
    else if ((m = /^([^\s:-]+)(?::::[\w-]+)?$/.exec(text))) seen(m[1]!, from);
    else out.clean = false;
  }
  for (const [id, { at, many }] of nodes) if (!many) out.add('node', ...at, { id });
  return out;
}

/* ---- 类图 ---- */

const BOND = /\s*(?:"([^"]*)")?\s*((?:<\||\*|o|<|\(\))?(?:--|\.\.)(?:\|>|\*|o(?=\s|")|>|\(\))?)\s*(?:"([^"]*)")?\s*/;

function klass(code: string): Pieces {
  const out = new Pieces(code);
  const names = new Map<string, { at: Span; alt?: string }>();
  let inside: string | null = null;
  const generic = (text: string): string => {
    let open = false;
    return text.replace(/~/g, () => ((open = !open) ? '<' : '>'));
  };
  const idOf = (text: string): string => text.replace(/`/g, '').replace(/~.*$/, '').trim();
  const seen = (raw: string, from: number, label?: Span): void => {
    const id = idOf(raw);
    if (label) names.set(id, { at: label });
    else if (!names.has(id)) {
      const at = from + (raw.startsWith('`') ? 1 : 0);
      names.set(id, { at: [at, at + raw.trimEnd().replace(/`/g, '').length], alt: generic(raw.trim()) });
    }
  };
  const member = (from: number, text: string, id: string): void => {
    if (/^<<.+>>$/.test(text)) out.add('annotation', from + 2, from + text.length - 2, { id });
    else out.add('member', from, from + text.length, { id, alt: generic(text.replace(/\)\s*([*$]?)\s*:?\s*([^\s*$:].*)$/, ') : $2')) });
  };
  for (const { text, from } of rowsOf(code)) {
    const end = from + text.length;
    let m: RegExpExecArray | null;
    if (inside !== null) {
      if (text === '}') inside = null;
      else if (text) member(from, text, inside);
      continue;
    }
    if (!text || text === '}' || /^(?:classDiagram|direction|classDef|cssClass|style|click|link|callback|namespace)\b/.test(text)) continue;
    if ((m = /^class\s+(`[^`]+`|[^\s\[{:"]+)\s*(?:\["([^"]*)"\])?\s*(?::::[\w-]+)?\s*(\{)?\s*(\})?$/.exec(text))) {
      const quote = from + text.indexOf('["') + 2;
      seen(m[1]!, from + text.indexOf(m[1]!, 5), m[2] === undefined ? undefined : [quote, quote + m[2].length]);
      if (m[3] && !m[4]) inside = idOf(m[1]!);
    } else if ((m = /^note(?:\s+for\s+\S+)?\s+"([^"]*)"$/.exec(text))) out.add('note', end - m[1]!.length - 1, end - 1);
    else if ((m = /^<<(.+?)>>\s+(\S+)$/.exec(text))) out.add('annotation', from + 2, from + 2 + m[1]!.length, { id: idOf(m[2]!) });
    else if ((m = BOND.exec(text)) && m.index > 0 && !text.slice(0, m.index).includes(':')) {
      const left = text.slice(0, m.index);
      const after = m.index + m[0].length;
      const right = /^(`[^`]+`|[^\s:]+)\s*(?::(.*))?$/.exec(text.slice(after));
      if (!right) {
        out.clean = false;
        continue;
      }
      seen(left, from);
      seen(right[1]!, from + after);
      if (right[2]) out.add('edge', end - right[2].length, end, { ends: [idOf(left), idOf(right[1]!)] });
    } else if ((m = /^(`[^`]+`|[^\s:]+)\s*:(?!::)\s*(.+)$/.exec(text))) {
      seen(m[1]!, from);
      member(end - m[2]!.length, m[2]!, idOf(m[1]!));
    } else out.clean = false;
  }
  for (const [id, { at, alt }] of names) out.add('node', ...at, { id, ...(alt === undefined ? {} : { alt }) });
  return out;
}

/* ---- 关系图 ---- */

const ER_NAME = '("[^"]*"|[^\\s\\[\\]{}:"]+)';
const ER_ALIAS = '(?:\\[\\s*("[^"]*"|[^\\]]+?)\\s*\\])?';
const ER_COUNT = '(?:\\|\\||\\|o|o\\||\\}o|o\\{|\\}\\||\\|\\{|one or (?:zero|more|many)|zero or (?:one|more|many)|only one|one|many\\([01]\\)|many|1|[01]\\+)';
const ER_BLOCK = new RegExp(`^${ER_NAME}\\s*${ER_ALIAS}\\s*(?::::[\\w,-]+)?\\s*(\\{)?\\s*(\\})?$`);
const ER_BOND = new RegExp(`^${ER_NAME}\\s*${ER_ALIAS}\\s*${ER_COUNT}\\s*(?:--|\\.\\.|\\.-|-\\.|optionally to|to)\\s*${ER_COUNT}\\s*${ER_NAME}\\s*${ER_ALIAS}\\s*(?::(.*))?$`);
const ER_FIELD = /^(\S+)\s+(\S+?)(?:\s+((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*))?(?:\s+"([^"]*)")?$/;

function er(code: string): Pieces {
  const out = new Pieces(code);
  const names = new Map<string, Span>();
  let inside: string | null = null;
  const seen = (raw: string, at: number, alias: string | undefined, aliasAt: number): string => {
    const id = raw.replace(/"/g, '');
    if (alias) names.set(id, inner(code, aliasAt, aliasAt + alias.length));
    else if (!names.has(id)) names.set(id, inner(code, at, at + raw.length));
    return id;
  };
  for (const { text, from } of rowsOf(code)) {
    const end = from + text.length;
    let m: RegExpExecArray | null;
    if (inside !== null) {
      const id = inside;
      if (text === '}') inside = null;
      if (text === '}' || !text) continue;
      m = ER_FIELD.exec(text);
      if (!m) {
        out.clean = false;
        continue;
      }
      const [, type, name, keys, comment] = m as unknown as [string, string, string, string | undefined, string | undefined];
      const at = from + text.indexOf(name, type.length);
      out.add('type', from, from + type.length, { id });
      out.add('name', at, at + name.length, { id });
      if (keys) {
        const there = from + text.indexOf(keys, at - from + name.length);
        out.add('keys', there, there + keys.length, { id });
      }
      if (comment) out.add('comment', end - 1 - comment.length, end - 1, { id });
      continue;
    }
    if (!text || /^(?:erDiagram|direction|classDef|class|style|subgraph|end|title)\b/.test(text)) continue;
    if ((m = ER_BOND.exec(text))) {
      const words = m[5];
      const head = words === undefined ? text : text.slice(0, text.length - words.length - 1);
      const left = seen(m[1]!, from, m[2], from + text.indexOf('[') + 1);
      const at = m[4] ? head.lastIndexOf(m[3]!, head.lastIndexOf('[')) : head.trimEnd().length - m[3]!.length;
      const right = seen(m[3]!, from + at, m[4], from + head.lastIndexOf('[') + 1);
      if (words) out.add('edge', end - words.length, end, { ends: [left, right] });
    } else if ((m = ER_BLOCK.exec(text))) {
      const id = seen(m[1]!, from, m[2], from + text.indexOf('[') + 1);
      if (m[3] && !m[4]) inside = id;
    } else out.clean = false;
  }
  for (const [id, at] of names) out.add('node', ...at, { id });
  return out;
}

/* ---- 一行一件的几种 ---- */

function gantt(code: string): Pieces {
  const out = new Pieces(code);
  let on = false;
  for (const { text, from } of rowsOf(code)) {
    const end = from + text.length;
    let m: RegExpExecArray | null;
    if (!on) {
      on = /^gantt\b/.test(text);
      continue;
    }
    if (!text || /^(?:dateFormat|axisFormat|tickInterval|inclusiveEndDates|topAxis|includes|excludes|todayMarker|weekday|weekend|click)\b/.test(text)) continue;
    if ((m = /^(title|section)\s+(.*)$/.exec(text))) {
      // 段名是纯数字的：Mermaid 把它的字画到最前面，挨着别的段，算整张图。
      if (m[1] === 'title' || !/^\d+$/.test(m[2]!.trim())) out.add(m[1]!, end - m[2]!.length, end);
    } else if ((m = /^([^:]+?)\s*:(.*)$/.exec(text))) out.add('task', from, from + m[1]!.length, { ids: m[2]!.split(',').map((one) => one.trim()) });
    else out.clean = false;
  }
  return out;
}

function pie(code: string): Pieces {
  const out = new Pieces(code);
  for (const m of code.matchAll(/^[ \t]*(?:pie\b[ \t]*(?:showData\b[ \t]*)?)?title[ \t]+([^\n]+)/gm)) out.add('title', m.index + m[0].length - m[1]!.length, m.index + m[0].length);
  for (const m of code.matchAll(/^[ \t]*("[^"\n]*"|'[^'\n]*')[ \t]*:[ \t]*([\d.]+)/gm)) {
    const at = m.index + m[0].indexOf(m[1]!);
    out.add('slice', at, at + m[1]!.length, { tail: `[${Number(m[2])}]` });
  }
  return out;
}

function mindmap(code: string): Pieces {
  const out = new Pieces(code);
  let n = 0;
  let on = false;
  for (const { text, from } of rowsOf(code)) {
    if (!on) {
      on = /^mindmap\b/.test(text);
      continue;
    }
    if (!text || /^(?:::icon\(|:::)/.test(text)) continue;
    const shaped = /^([^(\[{)]*?)(\(\(|\{\{|\)\)|\(-|\(|\[|\))([\s\S]*?)(\)\)|\}\}|\(\(|-\)|\)|\]|\()$/.exec(text);
    const id = `node_${n++}`;
    if (shaped) {
      const at = from + shaped[1]!.length + shaped[2]!.length;
      out.add('node', at, at + shaped[3]!.length, { id });
    } else if (/[()[\]{}]/.test(text)) out.clean = false;
    else out.add('node', from, from + text.length, { id });
  }
  return out;
}

function timeline(code: string): Pieces {
  const out = new Pieces(code);
  for (const { text, from } of rowsOf(code)) {
    if (!text || /^timeline\b/.test(text)) continue;
    const headed = /^(title|section)\s+(.*)$/.exec(text);
    if (headed) {
      out.add(headed[1]!, from + text.length - headed[2]!.length, from + text.length);
      continue;
    }
    let at = from;
    for (const [n, part] of text.split(/:\s/).entries()) {
      out.add(n === 0 ? 'task' : 'event', at, at + part.length);
      at += part.length + 2;
    }
  }
  return out;
}

export const SCAN = { flow, sequence, state, class: klass, er, gantt, pie, mindmap, timeline };
export type Kind = keyof typeof SCAN;
