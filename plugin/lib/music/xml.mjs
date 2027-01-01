// 一个小的严格 XML 扫描器。不引 node:。
// 每个元素的开标签、闭标签和每个属性值都记着在原文里的**字节**位置：改完写回时只换那几段，别的一个字节不动。
// 见到 DOCTYPE 整份拒掉，所以没有外部实体、没有自定义实体。不递归，层数、个数都有上限。

export const XML_LIMITS = Object.freeze({
  bytes: 64 * 1024 * 1024,
  depth: 256,
  elements: 500_000,
  attributes: 128, // 一个元素上
});

export class XmlError extends Error {}
const need = (ok, why) => {
  if (!ok) throw new XmlError(why);
};

const SPACE = /[ \t\r\n]*/y;
// 按字节当一个字符读（latin1），所以 ≥0x80 的都是某个多字节字符的一部分，名字里放行。
const NAME = /[A-Za-z_:\x80-\xff][A-Za-z0-9_.:\x80-\xff-]*/y;
/** 一个属性，值里没有要换的字；里头不留的元素按它一个个跳过去，别的写法走下面逐段认的那条路。 */
const PLAIN = new RegExp(`[ \\t\\r\\n]+${NAME.source}[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"[^"<&]*"|'[^'<&]*')`, 'y');
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** 字节 → 一个字节一个字符的串，下标就是字节偏移。 */
function latin1(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
  return text;
}
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** 把 latin1 串里的一段还原成原来的字。 */
function decoded(text) {
  if (!/[\x80-\xff]/.test(text)) return text;
  return utf8.decode(Uint8Array.from(text, (one) => one.charCodeAt(0)));
}

const allowed = (code) => code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);

/** `&…;` 换回字。只认那五个和数字写法。 */
function unescape(raw) {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&([^&;]*;?)/g, (whole, body) => {
    need(body.endsWith(';'), '有个 & 后面没写完');
    const name = body.slice(0, -1);
    if (Object.hasOwn(NAMED, name)) return NAMED[name];
    const digits = /^#(?:x([0-9a-fA-F]{1,8})|([0-9]{1,8}))$/.exec(name);
    need(digits !== null, '用了没有定义的实体');
    const code = digits[1] !== undefined ? parseInt(digits[1], 16) : parseInt(digits[2], 10);
    need(allowed(code), '字符编号不合法');
    return String.fromCodePoint(code);
  });
}

/**
 * bytes → 根元素。元素：{ name, attrs: Map<名字, { value, from, to }>, children, start, openEnd, closeStart, end }，
 * 位置都是字节偏移，`from`、`to` 是引号里面那一段；自己闭合的 closeStart 为 null。
 * `closed`：哪几个名字的元素里头不留（叫什么由叫它的人定）。里头照样核写得对不对、标签成没成对、套了几层、一个元素上几个属性，
 * 不建节点、不记属性（写了两遍的也就不查），不数进元素个数：`children` 是空的，只有 `filled` 说里头有没有元素。它自己的属性和位置照记。
 * 读不了抛 XmlError。
 */
export function parseXml(bytes, limits = XML_LIMITS, closed = new Set()) {
  need(bytes.length <= limits.bytes, 'XML 太大');
  try {
    utf8.decode(bytes);
  } catch {
    throw new XmlError('XML 不是 UTF-8');
  }
  const text = latin1(bytes);
  need(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text), 'XML 里有控制字符');
  let at = text.startsWith('\xef\xbb\xbf') ? 3 : 0;

  const take = (pattern) => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match === null) return null;
    at = pattern.lastIndex;
    return match[0];
  };
  const until = (mark, what) => {
    const found = text.indexOf(mark, at);
    need(found !== -1, `${what}没写完`);
    const inside = text.slice(at, found);
    at = found + mark.length;
    return inside;
  };

  const declared = /^<\?xml[ \t\r\n][^>]*?encoding[ \t\r\n]*=[ \t\r\n]*["']([^"']*)["']/.exec(text.slice(at, at + 200));
  need(declared === null || /^(utf-8|us-ascii)$/i.test(declared[1]), 'XML 不是 UTF-8');

  let root = null;
  let count = 0;
  const stack = [];
  let shut = null; // 正在跳过里头的那个元素
  const names = []; // 它里头开着的标签
  /** 一个开标签里名字后面的部分，走到 `>` 为止；每个属性交给 `keep`。回它是不是自己闭合的。 */
  const attributes = (keep) => {
    let seen = 0;
    const one = () => need((seen += 1) <= limits.attributes, '属性太多');
    for (;;) {
      PLAIN.lastIndex = at;
      while (keep === null && PLAIN.test(text)) {
        at = PLAIN.lastIndex;
        one();
      }
      const spaced = take(SPACE).length > 0;
      if (text[at] === '>') {
        at += 1;
        return false;
      }
      if (text.startsWith('/>', at)) {
        at += 2;
        return true;
      }
      need(spaced, '标签没写完');
      const key = take(NAME);
      need(key !== null, '属性写得不对');
      take(SPACE);
      need(text[at] === '=', '属性没有值');
      at += 1;
      take(SPACE);
      const quote = text[at];
      need(quote === '"' || quote === "'", '属性的值没有引号');
      at += 1;
      const from = at;
      const raw = until(quote, '属性的值');
      need(!raw.includes('<'), '属性的值里有 <');
      const value = unescape(decoded(raw.replace(/\r\n|[\t\r\n]/g, ' ')));
      keep?.(decoded(key), { value, from, to: from + raw.length });
      one();
    }
  };
  while (at < text.length) {
    if (text[at] !== '<') {
      const next = text.indexOf('<', at);
      const run = text.slice(at, next === -1 ? text.length : next);
      if (stack.length === 0) need(/^[ \t\r\n]*$/.test(run), '根元素外面还有文字');
      else {
        need(!run.includes(']]>'), '正文里有不该有的 ]]>');
        unescape(run);
      }
      at += run.length;
      continue;
    }
    const start = at;
    if (text.startsWith('<!--', at)) {
      at += 4;
      until('-->', '注释');
    } else if (text.startsWith('<![CDATA[', at)) {
      need(stack.length > 0, '根元素外面有 CDATA');
      at += 9;
      until(']]>', 'CDATA');
    } else if (text.startsWith('<!', at)) {
      throw new XmlError('不收带 DOCTYPE 的 XML');
    } else if (text.startsWith('<?', at)) {
      at += 2;
      until('?>', '处理指令');
    } else if (text.startsWith('</', at)) {
      at += 2;
      const name = take(NAME);
      take(SPACE);
      need(name !== null && text[at] === '>', '闭标签写得不对');
      at += 1;
      if (names.length > 0) {
        need(names.pop() === name, '标签没有成对');
        continue;
      }
      shut = null;
      const element = stack.pop();
      need(element !== undefined && element.name === decoded(name), '标签没有成对');
      element.closeStart = start;
      element.end = at;
    } else {
      at += 1;
      const name = take(NAME);
      need(name !== null, '标签写得不对');
      const deep = () => need(stack.length + names.length < limits.depth, 'XML 套得太深');
      if (shut !== null) {
        shut.filled = true;
        if (attributes(null)) continue;
        deep();
        names.push(name);
        continue;
      }
      need((count += 1) <= limits.elements, '元素太多');
      const element = { name: decoded(name), attrs: new Map(), children: [], start, openEnd: 0, closeStart: null, end: 0 };
      if (stack.length > 0) stack[stack.length - 1].children.push(element);
      else {
        need(root === null, '有不止一个根元素');
        root = element;
      }
      const alone = attributes((key, one) => {
        need(!element.attrs.has(key), '属性写了两遍');
        element.attrs.set(key, one);
      });
      element.openEnd = at;
      if (closed.has(element.name)) element.filled = false;
      if (alone) element.end = at;
      else {
        deep();
        stack.push(element);
        if (closed.has(element.name)) shut = element;
      }
    }
  }
  need(stack.length === 0, 'XML 在半截断了');
  need(root !== null, 'XML 是空的');
  return root;
}

/** 一个元素和它里面的全部，照原文的先后。 */
export function* everyone(element) {
  const stack = [element];
  while (stack.length > 0) {
    const one = stack.pop();
    yield one;
    for (let n = one.children.length - 1; n >= 0; n -= 1) stack.push(one.children[n]);
  }
}
/** DAWproject 里指着别的元素编号的几个属性（规格里的 IDREF）。 */
export const REFERENCES = Object.freeze(['track', 'reference', 'parameter', 'destination']);

const raw = new TextDecoder('latin1');
const MENTIONS = new RegExp(`[ \\t\\r\\n](?:id|${REFERENCES.join('|')})[ \\t\\r\\n]*=`);
/** 里头不留的那一个，里头有没有编号、有没有指着编号的。音符里几乎都没有，所以先按字节问一遍，有才打开。 */
export const mentions = (bytes, element) => element.filled === true && MENTIONS.test(raw.decode(bytes.subarray(element.openEnd, element.closeStart)));
/** 把一个元素连里头全部再读一遍，这回都留着；位置还是整份原文里的。 */
export function opened(bytes, element, limits = XML_LIMITS) {
  const whole = parseXml(bytes.subarray(element.start, element.end), limits);
  for (const one of everyone(whole)) {
    for (const at of ['start', 'openEnd', 'closeStart', 'end']) if (one[at] !== null) one[at] += element.start;
    for (const value of one.attrs.values()) {
      value.from += element.start;
      value.to += element.start;
    }
  }
  return whole;
}
/** 同 everyone，里头不留的 `name` 要是有编号、有指着编号的，打开来一起走。 */
export function* everyoneIn(bytes, element, name) {
  for (const one of everyone(element)) {
    if (one.name === name && mentions(bytes, one)) yield* everyone(opened(bytes, one));
    else yield one;
  }
}
/** 一个元素里头全部的编号，里头不留的也算：只要名字，不建节点。 */
export function* idsWithin(bytes, element) {
  for (const one of everyone(element)) {
    if (one.attrs.has('id')) yield one.attrs.get('id').value;
    if (!one.filled) continue;
    for (const [, a, b] of utf8.decode(bytes.subarray(one.openEnd, one.closeStart)).matchAll(/[ \t\r\n]id[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/g)) yield a ?? b;
  }
}
