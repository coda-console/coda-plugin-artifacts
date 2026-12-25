// 从左到右扫一遍网页源码，说出标签和注释各在哪：不建树，断在半截、写得再坏也只走一遍。纯函数，不引 node: 模块。
//
// 不用正则去配「一直到某个结尾」：没写完的标签、没闭合的注释一长串时，每一个开头都要找到末尾才知道配不上，耗时是长度的平方。
// 这里碰到没写完的就到末尾为止（和浏览器一样，后面的都算它里面的），不回头。要树的用 page.mjs。

const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']); // 里面全是字，写着标签也不是标签

/** 从 `at` 起第一个 `</tag`（后面是空白、`/`、`>`）在哪，没有是 -1。 */
function closing(text, tag, at) {
  const wanted = new RegExp(`</${tag}[\\s/>]`, 'gi');
  wanted.lastIndex = at;
  return wanted.exec(text)?.index ?? -1;
}

/** 标签到哪为止（`>` 之后），`at` 在标签名之后；没写完是 -1。引号只在等号后面才算引号。 */
function tagEnd(text, at) {
  let value = false; // 刚过了等号，还没到值
  for (let i = at; i < text.length; i += 1) {
    const char = text[i];
    if (char === '>') return i + 1;
    if (value && (char === '"' || char === "'")) {
      i = text.indexOf(char, i + 1);
      if (i < 0) return -1;
      value = false;
    } else if (char === '=') value = true;
    else if (!/\s/.test(char)) value = false;
  }
  return -1;
}

/** 注释到哪为止，`at` 在 `<!--` 之后；没闭合是 -1。`<!-->`、`<!--->` 是空的。 */
function commentEnd(text, at) {
  if (text[at] === '>') return at + 1;
  if (text.startsWith('->', at)) return at + 2;
  const wanted = /--!?>/g;
  wanted.lastIndex = at;
  const found = wanted.exec(text);
  return found ? found.index + found[0].length : -1;
}

/**
 * 一样一样给：`{ kind: 'open' | 'close' | 'comment', tag, start, end }`，`tag` 小写。只有字的标签（脚本、样式、标题……）另带 `inner: [从, 到]`，`end` 在它的结束标签之后。
 * 没写完的是最后一样：标签没写完的不给，注释和只有字的 `end` 是末尾、`open` 是 true。`skip(tag)`：回答 true 的也照只有字的算。
 */
export function* tagsIn(text, skip = () => false) {
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at)) {
    const start = at;
    if (text.startsWith('<!--', at)) {
      const end = commentEnd(text, at + 4);
      yield { kind: 'comment', tag: '', start, end: end < 0 ? text.length : end, ...(end < 0 ? { open: true } : {}) };
      if (end < 0) return;
      at = end;
      continue;
    }
    const named = /<(\/?)([a-z][^\s/>]*)/iy;
    named.lastIndex = at;
    const found = named.exec(text);
    if (!found) {
      // `<!doctype>`、`<?…>`、`</ >`：浏览器当注释，到 `>` 为止。别的（`a < b`）只是一个字。
      if (!/[!?/]/.test(text[at + 1] ?? '')) { at += 1; continue; }
      const end = text.indexOf('>', at);
      if (end < 0) return;
      at = end + 1;
      yield { kind: 'comment', tag: '', start, end: at };
      continue;
    }
    const tag = found[2].toLowerCase();
    const end = tagEnd(text, named.lastIndex);
    if (end < 0) return;
    at = end;
    if (found[1]) yield { kind: 'close', tag, start, end };
    else if (RAW.has(tag) || skip(tag)) {
      const to = closing(text, tag, end);
      const last = to < 0 ? -1 : tagEnd(text, to + 2 + tag.length);
      at = last < 0 ? text.length : last;
      yield { kind: 'open', tag, start, end: at, inner: [end, to < 0 ? text.length : to], ...(to < 0 ? { open: true } : {}) };
    } else yield { kind: 'open', tag, start, end };
  }
}

/** 去掉注释，一处换成一个空格；没闭合的去到末尾。 */
export function withoutComments(text) {
  if (!text.includes('<!--')) return text;
  let out = '';
  let from = 0;
  for (let at = text.indexOf('<!--'); at >= 0; at = text.indexOf('<!--', from)) {
    out += `${text.slice(from, at)} `;
    const end = commentEnd(text, at + 4);
    if (end < 0) return out;
    from = end;
  }
  return out + text.slice(from);
}
