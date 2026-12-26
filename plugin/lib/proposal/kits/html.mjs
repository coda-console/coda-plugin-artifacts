// 网页（.html）的现成算法（docs/runtime.md 第 4.2 节的 kit），给助手的写法见技能 html 的 references/tweak-panel.md。
// htmlKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面不能引用函数外的东西。
// 内容和文档一样是一个路径 text/body 的 { text }；改的方法回答一组 writes（不带 ifMatch）：和原文一样时是 []，否则是一条换掉整份文字的 update。
//
// 改哪里：
// - 样式方法只动 `<style>` 里和 `style="…"`、`style='…'` 里的声明（换值、补一条声明；set 带 create 时在 `<style>` 末尾添一条规则）。
// - replace、wording 只动正文里看得见的字（标签之间），不动标签、属性、脚本、样式、注释。
// - 不认、不动：不带引号的 style=…；值里有认不全的实体的 style；type 不是 CSS 的 <style>；带 < 或 & 的 SVG <style>；
//   注释、<script>、<template>、<textarea>、<title>、<noscript> 里长得像样式的；@font-face、@property、@page 里的描述符。
//
// 几组改动怎么合（merge）。一组改动 = 「值里的一段换成什么」「某条规则补一条声明」「添一条规则」「正文里的一段换成什么」：
// - 同一段换成同样的东西：算一次。同一条声明里不相交的几段（比如一组缩长度、一组换颜色）：合起来。
// - 段相交而结果不同（set 整个值碰上别的改动、两个倍数缩同一个数）：报错。
// - 同一个选择器补同一个属性而值不同：报错。补的声明会把另一组改过的声明盖住：报错。
// - 补的几条声明按属性排（简写在前），和 merge 的参数顺序无关。
export function htmlKit(artifact, inherited) {
  const PATH = 'text/body';
  const docs = artifact?.docs ?? {};
  const doc = docs instanceof Map ? docs.get(PATH) : docs[PATH];
  const now = typeof doc?.text === 'string' ? doc.text : '';
  // root：最早那份文字（回答的改动是对它说的）；covers：now 里已经并进去的那几组改动；notes：改动 → 记录。
  // lexed、painted：值 → 拆好的记号、里面的颜色（after 出来的 kit 接着用，同样的值只拆一次）。
  const { root, covers, notes, lexed, painted } = inherited ?? { root: now, covers: new Set(), notes: new WeakMap(), lexed: new Map(), painted: new Map() };

  const brief = (words) => (words.length > 40 ? `${words.slice(0, 40)}…` : words).replace(/\r?\n/g, '↵');
  const plain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, finite(value) ? value : min));

  // ---- CSS：扫一段 ----

  const SPACE = ' \t\n\r\f';
  const DEPTH = 32; // 层名、变量套变量、函数套函数：超过这么深的不再往里走。真的样式到不了，特意写的会把栈压爆
  const stringEnd = (css, i) => {
    const quote = css[i];
    for (let j = i + 1; j < css.length; j += 1) {
      const c = css[j];
      if (c === '\\') j += 1;
      else if (c === quote) return { end: j + 1, closed: true };
      else if (c === '\n' || c === '\r' || c === '\f') return { end: j, closed: false };
    }
    return { end: css.length, closed: false };
  };
  // 不带引号的 url( … )：里面的分号、花括号、/* 都是地址的一部分。回答 ) 后面的位置；没合上回答 长度 + 1；不是这种写法回答 0。
  const bareUrlEnd = (css, paren) => {
    if (css.slice(paren - 3, paren).toLowerCase() !== 'url' || /[\w-]/.test(css[paren - 4] ?? '')) return 0;
    let j = paren + 1;
    while (j < css.length && SPACE.includes(css[j])) j += 1;
    if (css[j] === '"' || css[j] === "'") return 0;
    for (; j < css.length; j += 1) {
      if (css[j] === '\\') j += 1;
      else if (css[j] === ')') return j + 1;
    }
    return css.length + 1;
  };
  // 从 from 起读到顶层的 stops 里的一个字（括号、字符串、注释里的不算）。braces：花括号当括号配对，不当终止。
  // 回答 { end（终止字的位置或末尾）, term, sig（最后一个不是空白和注释的字后面）, clean（括号、字符串、注释都合上了） }。
  const JUMP = /["'\\/(){}[\];,]/g;
  const segment = (css, from, stops, braces) => {
    const closers = [];
    const comments = [];
    let clean = true;
    let i = from;
    let term = '';
    while (i < css.length) {
      JUMP.lastIndex = i;
      const found = JUMP.exec(css);
      if (!found) {
        i = css.length;
        break;
      }
      i = found.index;
      const c = css[i];
      if (c === '/') {
        if (css[i + 1] !== '*') {
          i += 1;
          continue;
        }
        const close = css.indexOf('*/', i + 2);
        const end = close < 0 ? css.length : close + 2;
        if (close < 0) clean = false;
        comments.push([i, end]);
        i = end;
      } else if (c === '\\') i += 2;
      else if (c === '"' || c === "'") {
        const string = stringEnd(css, i);
        if (!string.closed) clean = false;
        i = string.end;
      } else if (c === '(') {
        const url = bareUrlEnd(css, i);
        if (url > css.length) clean = false;
        if (url) i = url;
        else {
          closers.push(')');
          i += 1;
        }
      } else if (c === '[') {
        closers.push(']');
        i += 1;
      } else if (closers.length === 0 && stops.includes(c)) {
        term = c;
        break;
      } else {
        if (c === '{' && (braces || closers.length > 0)) closers.push('}');
        else if (c === closers.at(-1)) closers.pop();
        i += 1;
      }
    }
    const end = Math.min(i, css.length);
    let sig = end;
    for (let last = comments.length - 1; ;) {
      if (sig > from && SPACE.includes(css[sig - 1])) sig -= 1;
      else if (last >= 0 && comments[last][1] === sig) sig = comments[last--][0];
      else break;
    }
    return { end, term, sig, clean: clean && closers.length === 0 };
  };
  // 跳过空白和注释。loose：跳过去的注释有没合上的（那一份后面接不了东西）。
  let loose = false;
  const skip = (css, i) => {
    for (;;) {
      if (i < css.length && SPACE.includes(css[i])) i += 1;
      else if (css[i] === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2);
        if (close < 0) loose = true;
        i = close < 0 ? css.length : close + 2;
      } else return i;
    }
  };

  // 选择器、值里带引号的串可能有几 MB：按下标走到头，不用正则整段吃（会把栈压爆）。
  /** 从 i 处的引号起，过了收尾引号的位置；没合上是末尾。 */
  const quoted = (text, i) => {
    for (let j = i + 1; j < text.length; j += 1) {
      if (text[j] === '\\') j += 1;
      else if (text[j] === text[i]) return j + 1;
    }
    return text.length;
  };
  /** 比选择器、@ 条件时用的样子：注释去掉、空白并一个、组合符两边不留空、引号统一。 */
  const tidy = (text) => {
    const STOPS = /["']|\/\*|\s+/g;
    let out = '';
    let at = 0;
    for (let found; (found = STOPS.exec(text));) {
      const i = found.index;
      out += text.slice(at, i);
      if (found[0] === '"' || found[0] === "'") {
        at = quoted(text, i);
        out += text.slice(i, at);
      } else {
        const close = found[0] === '/*' ? text.indexOf('*/', i + 2) : -1;
        at = found[0] !== '/*' ? i + found[0].length : close < 0 ? text.length : close + 2;
        out += ' ';
      }
      STOPS.lastIndex = at;
    }
    return (out + text.slice(at)).replace(/ +/g, ' ').trim();
  };
  /** 单引号的串换成双引号的；里面带着双引号、没合上的原样。 */
  const requote = (text) => {
    let out = '';
    let at = 0; // 抄到哪了
    for (let i = text.indexOf("'"), j; i >= 0; i = text.indexOf("'", j + 1)) {
      for (j = i + 1; j < text.length && text[j] !== "'" && text[j] !== '"'; j += 1) if (text[j] === '\\') j += 1;
      if (text[j] === "'") {
        out += `${text.slice(at, i)}"${text.slice(i + 1, j)}"`;
        at = j + 1;
      }
    }
    return out + text.slice(at);
  };
  const norm = (text) => requote(tidy(text)).replace(/ ?([>+~,()]) ?/g, '$1');
  /** 去掉带引号的串。 */
  const unquoted = (text) => {
    const QUOTE = /["']/g;
    let out = '';
    let at = 0;
    for (let found; (found = QUOTE.exec(text));) {
      out += text.slice(at, found.index);
      at = QUOTE.lastIndex = quoted(text, found.index);
    }
    return out + text.slice(at);
  };
  /** 字符串、注释、转义、成对的圆括号之外还有 `;`、`}` 没有。 */
  const stray = (text) => {
    let closes = true; // 后面还有没有 )
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if (c === ';' || c === '}') return true;
      if (c === '\\') i += 1;
      else if (c === '"' || c === "'") i = quoted(text, i) - 1;
      else if (c === '/' && text[i + 1] === '*') {
        const close = text.indexOf('*/', i + 2);
        i = close < 0 ? text.length : close + 1;
      } else if (c === '(' && closes) {
        const close = text.indexOf(')', i + 1);
        if (close < 0) closes = false;
        else i = close;
      }
    }
    return false;
  };
  const normAt = (text) => norm(text).replace(/ ?: ?/g, ':').replace(/^@[\w-]+/, (word) => word.toLowerCase()).replace(/^(@[\w-]+)\(/, '$1 (');
  const list = (selector) => {
    const out = [];
    let from = 0;
    for (;;) {
      const part = segment(selector, from, ',', false);
      out.push(selector.slice(from, part.end));
      if (!part.term) return out.map(norm);
      from = part.end + 1;
    }
  };

  // ---- CSS：拆成规则和声明 ----

  const NAME = /^(?:--[^\s:;{}()"'\\/]+|-?[A-Za-z_][\w-]*)/;
  // 是不是自定义属性的声明：名字后面隔着空白、注释才是冒号。注释用 skip 跳，不用正则：几段连着时正则有指数种切法。
  const CUSTOM = /^--[^\s:;{}()"'\\/]+/;
  const isCustom = (part) => {
    const head = CUSTOM.exec(part);
    if (!head) return false;
    const was = loose; // 这里只看一眼
    const colon = part[skip(part, head[0].length)];
    loose = was;
    return colon === ':';
  };
  // 末尾的 !important（`!` 后面可以夹空白和注释）从哪开始，没有是 -1。从左到右走一遍，字符串、注释里的 ! 不算。
  const bangAt = (value) => {
    if (!/important$/i.test(value)) return -1;
    for (let i = 0; i < value.length;) {
      const c = value[i];
      if (c === '"' || c === "'") i = stringEnd(value, i).end;
      else if (c === '\\') i += 2;
      else if (c === '/' && value[i + 1] === '*') i = skip(value, i);
      else if (c === '!' && value.length - skip(value, i + 1) === 'important'.length) return i;
      else i += 1;
    }
    return -1;
  };
  const GROUPS = ['media', 'supports', 'container', 'scope', 'starting-style', 'document', '-moz-document'];

  // css 是一个 <style> 的内容或一个 style 属性（解过实体的）。at(i)：css 里第 i 个字在整页里的位置。
  const parseCss = (table, css, at, { attr = null, quote = null, conditions = [] } = {}) => {
    const sheet = { open: true };
    // 同样的选择器和条件是同一个键。选择器记成号：很长的外层选择器里套几万条规则时，不能每条都把它抄一遍。
    const numbered = (one) => table.names.get(one) ?? table.names.set(one, table.names.size).get(one);
    const keyOf = (path, context) => `${path.map(numbered)};${context.map(numbered)}`;
    const record = (path, raw, context, layer, open) => {
      const rule = { path, raw, at: context, layer, open: open < 0 ? -1 : at(open), decls: [], attr, quote, key: attr === null ? keyOf(path, context) : null };
      table.rules.push(rule);
      return rule;
    };
    const declaration = (rule, from, seg) => {
      const head = NAME.exec(css.slice(from, seg.end));
      if (!head) return;
      const colon = skip(css, from + head[0].length);
      if (css[colon] !== ':') return;
      let start = skip(css, colon + 1);
      let end = Math.max(start, seg.sig);
      let important = false;
      const bang = bangAt(css.slice(start, end));
      const last = end;
      if (bang >= 0) {
        important = true;
        end = segment(css.slice(0, start + bang), start, '', true).sig;
      }
      start = Math.min(start, end);
      const prop = head[0];
      const decl = {
        prop,
        start: at(from),
        name: prop.startsWith('--') ? prop : prop.toLowerCase(),
        value: css.slice(start, end),
        pos: (i) => at(start + i),
        important,
        semi: seg.term === ';' ? at(seg.end + 1) : null,
        end: at(last),
        clean: seg.clean,
        order: table.order++,
        rule,
      };
      rule.decls.push(decl);
    };
    const layerOf = (parent, name) => {
      const full = [...parent, name ?? `#${table.anonymous++}`].slice(0, DEPTH);
      for (let i = parent.length + 1; i <= full.length; i += 1) {
        const key = full.slice(0, i).join('.');
        if (!table.layers.has(key)) table.layers.set(key, table.layers.size);
      }
      return full;
    };
    // 一个花括号里面（或整张表）。rule：声明记在哪条规则上，顶层和 @ 块直接放规则的地方是 null。回答 } 后面的位置。
    const block = (from, { rule, path, raw, context, layer, nested, depth }) => {
      let i = from;
      for (;;) {
        i = skip(css, i);
        if (i >= css.length) {
          if (nested) sheet.open = false;
          return i;
        }
        const c = css[i];
        if (nested && c === '}') return i + 1;
        if (nested && c === ';') {
          i += 1;
          continue;
        }
        if (!nested && css.startsWith('<!--', i)) {
          i += 4;
          continue;
        }
        if (!nested && css.startsWith('-->', i)) {
          i += 3;
          continue;
        }
        const inRule = rule !== null;
        if (c === '@') {
          const seg = segment(css, i, inRule || nested ? '{;}' : '{;', false);
          const text = css.slice(i, seg.end);
          const keyword = (/^@([\w-]+)/.exec(text)?.[1] ?? '').toLowerCase();
          if (seg.term !== '{') {
            if (!seg.term) sheet.open = false;
            if (keyword === 'layer') for (const one of text.slice(6).split(',')) if (one.trim()) layerOf(layer, one.trim());
            i = seg.term === ';' ? seg.end + 1 : seg.end;
            continue;
          }
          const inner = { rule: null, path, raw, context, layer, nested: true, depth: depth + 1 };
          const group = GROUPS.includes(keyword);
          if (depth > 40 || (!group && keyword !== 'layer' && !keyword.endsWith('keyframes'))) {
            const close = segment(css, seg.end + 1, '}', true);
            if (!close.term) sheet.open = false;
            i = close.end + 1;
            continue;
          }
          if (keyword === 'layer') {
            const name = text.slice(6).trim();
            inner.layer = name ? name.split('.', DEPTH).reduce((parent, one) => layerOf(parent, one.trim()), layer) : layerOf(layer);
          } else inner.context = [...context, normAt(text)];
          // 写在一条样式规则里面的 @media 等：直接写的声明还是那条规则的选择器的。
          if (path.length > 0 && !keyword.endsWith('keyframes')) inner.rule = record(path, raw, inner.context, inner.layer, seg.end + 1);
          if (keyword.endsWith('keyframes')) Object.assign(inner, { path: [], raw: [] });
          i = block(seg.end + 1, inner);
          continue;
        }
        let seg = segment(css, i, inRule ? '{;}' : nested ? '{}' : '{', false);
        const custom = inRule && isCustom(css.slice(i, seg.end));
        if (seg.term === '{' && !custom) {
          const selector = css.slice(i, seg.end);
          const deeper = { path: [...path, norm(selector)], raw: [...raw, tidy(selector)], context, layer };
          if (depth > 40) {
            i = segment(css, seg.end + 1, '}', true).end + 1;
            continue;
          }
          // 顶层混进 ; 或 } 的选择器，浏览器整条丢掉：照样走过去，记下来的规则扔掉。
          const broken = !seg.clean || (!inRule && stray(selector));
          const before = table.rules.length;
          i = block(seg.end + 1, { ...deeper, rule: record(deeper.path, deeper.raw, context, layer, seg.end + 1), nested: true, depth: depth + 1 });
          if (broken) table.rules.length = before;
          continue;
        }
        if (!inRule) {
          // @media 这类块里的半截话到它的 } 为止。
          if (seg.term === '}') {
            i = seg.end;
            continue;
          }
          sheet.open = false;
          return css.length;
        }
        if (custom) seg = segment(css, i, ';}', true);
        declaration(rule, i, seg);
        if (!seg.clean) sheet.open = false;
        i = seg.term === ';' ? seg.end + 1 : seg.end;
      }
    };
    loose = false;
    if (attr === null) block(0, { rule: null, path: [], raw: [], context: conditions, layer: [], nested: false, depth: 0 });
    else {
      const rule = record([], [], [], [], -1);
      for (let i = skip(css, 0); i < css.length; i = skip(css, i)) {
        const seg = segment(css, i, ';', true);
        declaration(rule, i, seg);
        i = seg.end + 1;
      }
    }
    if (loose) sheet.open = false;
    return sheet;
  };

  // ---- HTML：样式和正文在哪 ----

  const RAW = ['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'];
  const BREAKOUT = /^(?:b|big|blockquote|body|br|center|code|dd|div|dl|dt|em|embed|h[1-6]|head|hr|i|img|li|listing|menu|meta|nobr|ol|p|pre|ruby|s|small|span|strong|strike|sub|sup|table|tt|u|ul|var)$/;
  const BLANK = /[\t\n\f\r ]*/y;
  const WORD = /[^\t\n\f\r />]*/y;
  const ATTRIBUTE = /[^\t\n\f\r />][^\t\n\f\r />=]*/y;
  const UNQUOTED = /[^\t\n\f\r >]*/y;
  const read = (pattern, text, at) => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0] ?? '';
  };

  // style 属性的原文 → 解过实体的 CSS 和位置对照；认不全的实体回答 null（整个属性不动）。
  const decoded = (raw, base) => {
    if (!raw.includes('&')) return { css: raw, at: (i) => base + i };
    const known = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: '\u00a0' };
    let css = '';
    const map = [];
    for (let i = 0; i < raw.length;) {
      const found = raw[i] === '&' ? /^&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*)(;?)/.exec(raw.slice(i, i + 40)) : null;
      let char = raw[i];
      let length = 1;
      if (found) {
        const [all, name, semi] = found;
        const number = name[0] === '#' ? Number.parseInt(name.slice(name[1] === 'x' || name[1] === 'X' ? 2 : 1), name[1] === 'x' || name[1] === 'X' ? 16 : 10) : null;
        if (semi) {
          if (number !== null && number > 0 && number < 0xd800) char = String.fromCharCode(number);
          else if (number === null && Object.hasOwn(known, name)) char = known[name];
          else return null;
          length = all.length;
        } else if (number !== null || raw[i + all.length] !== '=') return null;
      }
      map.push(base + i);
      css += char;
      i += length;
    }
    map.push(base + raw.length);
    return { css, at: (i) => map[i] };
  };

  // 脚本里 <!-- 之后又出现 <script 时，第一个 </script> 并不结束脚本。
  const scriptEnd = (html, from) => {
    const marks = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi;
    marks.lastIndex = from;
    let state = 0;
    for (let found = marks.exec(html); found; found = marks.exec(html)) {
      if (found[0] === '<!--') {
        if (state === 0) state = 1;
        marks.lastIndex = found.index + 2;
      } else if (found[0] === '-->') state = 0;
      else if (found[1]) {
        if (state < 2) return found.index;
        state = 1;
      } else if (state === 1) state = 2;
    }
    return html.length;
  };

  const parse = (html) => {
    const table = { rules: [], order: 0, layers: new Map(), anonymous: 0, texts: [], sheets: [], names: new Map() };
    const foreign = []; // 'svg'、'math'，里面的 'html'
    const inForeign = () => foreign.length > 0 && foreign.at(-1) !== 'html';
    let template = 0;
    let i = 0;
    const text = (to) => {
      if (template === 0 && to > i && /[^\t\n\f\r ]/.test(html.slice(i, to))) table.texts.push({ start: i, end: to });
    };
    const past = (mark, from) => {
      const found = html.indexOf(mark, from);
      return found < 0 ? html.length : found + mark.length;
    };
    while (i < html.length) {
      let open = html.indexOf('<', i);
      while (open >= 0 && !/[A-Za-z!/?]/.test(html[open + 1] ?? '')) open = html.indexOf('<', open + 1);
      if (open < 0) {
        text(html.length);
        break;
      }
      text(open);
      if (html.startsWith('<!--', open)) {
        if (html[open + 4] === '>') i = open + 5;
        else if (html.startsWith('->', open + 4)) i = open + 6;
        else {
          const found = /--!?>/g;
          found.lastIndex = open + 4;
          i = found.exec(html) ? found.lastIndex : html.length;
        }
        continue;
      }
      if (inForeign() && html.startsWith('<![CDATA[', open)) {
        i = past(']]>', open);
        continue;
      }
      const closing = html[open + 1] === '/';
      if (html[open + 1] === '!' || html[open + 1] === '?' || (closing && !/[A-Za-z]/.test(html[open + 2] ?? ''))) {
        i = past('>', open);
        continue;
      }
      const start = open + (closing ? 2 : 1);
      const name = read(WORD, html, start).toLowerCase();
      const attributes = new Map();
      let at = start + name.length;
      let selfClosing = false;
      let complete = false;
      while (at < html.length) {
        at += read(BLANK, html, at).length;
        if (html[at] === '>') {
          at += 1;
          complete = true;
          break;
        }
        if (html[at] === '/') {
          selfClosing = html[at + 1] === '>';
          at += 1;
          continue;
        }
        const key = read(ATTRIBUTE, html, at);
        if (!key) break;
        at += key.length;
        at += read(BLANK, html, at).length;
        let value = null;
        if (html[at] === '=') {
          at += 1;
          at += read(BLANK, html, at).length;
          const quote = html[at];
          if (quote === '"' || quote === "'") {
            const end = html.indexOf(quote, at + 1);
            if (end < 0) {
              at = html.length;
              break;
            }
            value = { start: at + 1, end, quoted: true };
            at = end + 1;
          } else {
            const bare = read(UNQUOTED, html, at);
            value = { start: at, end: at + bare.length, quoted: false };
            at += bare.length;
          }
        }
        const lower = key.toLowerCase();
        if (!attributes.has(lower)) attributes.set(lower, value);
      }
      if (!complete) break;
      i = at;
      const given = (key) => {
        const value = attributes.get(key);
        return value ? html.slice(value.start, value.end) : '';
      };
      if (closing) {
        if (name === 'template' && template > 0) template -= 1;
        const depth = foreign.lastIndexOf(['foreignobject', 'desc', 'title'].includes(name) ? 'html' : name);
        if (depth >= 0) foreign.length = depth;
        continue;
      }
      if (inForeign() && BREAKOUT.test(name)) while (inForeign()) foreign.pop();
      const style = attributes.get('style');
      if (template === 0 && style?.quoted) {
        const source = decoded(html.slice(style.start, style.end), style.start);
        if (source) parseCss(table, source.css, source.at, { attr: brief(html.slice(open, at)), quote: html[style.start - 1] });
      }
      const wasForeign = inForeign();
      if (wasForeign && selfClosing) continue;
      if (name === 'svg' || name === 'math') {
        if (!selfClosing) foreign.push(name);
      } else if (wasForeign && (name === 'foreignobject' || name === 'desc' || name === 'title')) foreign.push('html');
      else if (name === 'template') template += 1;
      else if (name === 'plaintext') break;
      if (!RAW.includes(name) || (wasForeign && name === 'title')) continue;
      let end;
      if (name === 'script') end = scriptEnd(html, at);
      else {
        const found = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'ig');
        found.lastIndex = at;
        end = found.exec(html)?.index ?? html.length;
      }
      if (name === 'style' && template === 0) {
        const css = html.slice(at, end);
        const type = given('type').trim().toLowerCase();
        const media = normAt(given('media'));
        if ((type === '' || type === 'text/css') && !(wasForeign && /[<&]/.test(css))) {
          const conditions = media && media !== 'all' && media !== 'screen' ? [`@media ${media}`] : [];
          const sheet = parseCss(table, css, (n) => at + n, { conditions });
          let last = at + css.length;
          while (last > at && SPACE.includes(html[last - 1])) last -= 1; // `[…]+$` 对中间的一长串空白是平方的
          table.sheets.push({ at: last, open: sheet.open && end < html.length, plain: conditions.length === 0 && !wasForeign, foreign: wasForeign });
        }
      }
      i = end;
    }
    return table;
  };

  // 用到时才扫：拼改动时临时建的 kit 多半用不着。
  let parsed = null;
  const table = () => (parsed ??= parse(now));

  // ---- 认规则 ----

  const styleRules = () => table().rules.filter((rule) => rule.attr === null && rule.path.length > 0);
  const shown = (rule) => (rule.raw.length === 1 ? rule.raw[0] : [...rule.raw]);
  const pathOf = (selector) => {
    const path = [selector].flat();
    if (path.length === 0 || !path.every((one) => typeof one === 'string' && one.trim() !== '')) throw new Error('选择器要是非空字符串，嵌套的写成从外到里的数组');
    return path.map(norm);
  };
  const samePath = (a, b) => a.length === b.length && a.every((one, i) => one === b[i]);
  const atOf = (at) => (at === undefined || at === null ? null : [at].flat().map(normAt));
  const said = (selector) => [selector].flat().join(' ▸ ');
  const missing = (selector) => {
    const path = pathOf(selector);
    const wider = styleRules().filter((rule) => rule.path.length === path.length && list(rule.path.at(-1)).includes(path.at(-1)));
    if (wider.length > 0) return `「${said(selector)}」只出现在「${said(shown(wider[0]))}」里，要改就把选择器写全`;
    const near = new Set(); // 每一段截短了再拼：几万条规则套在一个很长的选择器里，整个拼出来放不下
    for (const rule of styleRules()) if (near.add(said([shown(rule)].flat().map(brief))).size > 20) break;
    return `没有「${said(selector)}」这条规则（现有：${[...near].slice(0, 20).join('、') || '一条也没有'}${near.size > 20 ? '…' : ''}）`;
  };

  // ---- 层叠：几处写了同一个属性，哪处赢 ----

  const layerRank = (layer) => [...layer.map((_, i) => table().layers.get(layer.slice(0, i + 1).join('.'))), Infinity];
  const above = (a, b) => {
    if (a.important !== b.important) return a.important;
    const x = layerRank(a.rule.layer);
    const y = layerRank(b.rule.layer);
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return a.important ? x[i] < y[i] : x[i] > y[i];
    return a.order > b.order;
  };
  const winner = (decls) => decls.reduce((best, one) => (best === null || above(one, best) ? one : best), null);

  // 简写盖得住哪些属性。
  const SIDES = '(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?';
  const covering = (short, long) => {
    if (short === long) return false;
    if (short === 'gap') return /^(?:grid-)?(?:row-|column-)?gap$/.test(long);
    if (short === 'inset') return /^(?:top|right|bottom|left)$/.test(long) || long.startsWith('inset-');
    if (short === 'border-radius') return /^border-(?:top|bottom|start|end)-(?:left|right|start|end)-radius$/.test(long);
    if (short === 'font') return /^(?:font-(?:size|style|variant|weight|stretch|family)|line-height)$/.test(long);
    if (short === 'border') return long.startsWith('border-') && !/radius|collapse|spacing/.test(long);
    const edge = /^border-(color|style|width)$/.exec(short);
    if (edge) return new RegExp(`^border-${SIDES}-${edge[1]}$`).test(long);
    if (short === 'place-items' || short === 'place-content' || short === 'place-self') return long === short.replace('place', 'align') || long === short.replace('place', 'justify');
    if (!/^(?:padding|margin|background|outline|flex|font-variant|text-decoration|list-style|transition|animation|overflow|scroll-padding|scroll-margin|column-rule|mask|grid|grid-area|grid-template|border-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)$/.test(short)) return false;
    return long.startsWith(`${short}-`);
  };
  const crossing = (a, b) => [[a, b], [b, a]].some(([x, y]) => new RegExp(`^border-${SIDES}$`).test(x) && /^border-(?:color|style|width)$/.test(y));

  // ---- 值拆成一个个记号 ----

  const TOKEN = /(\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]+|\\[\s\S])*"?|'(?:[^'\\\n]+|\\[\s\S])*'?)|([Uu][Rr][Ll]\(\s*(?!["'\s])(?:[^)\\]+|\\[\s\S])*\)?)|(#(?:\\[\s\S]|[\w-]|[^\x00-\x7f])+)|([+-]?(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?)(%|-?[A-Za-z_][\w-]*)?|((?:--|-?(?:[A-Za-z_]|[^\x00-\x7f]|\\[\s\S]))(?:[\w-]|[^\x00-\x7f]|\\[\s\S])*)(\()?|(\s+)|([\s\S])/g;
  const lex = (value) => {
    const known = lexed.get(value);
    if (known) return known;
    const out = [];
    lexed.set(value, out);
    for (const m of value.matchAll(TOKEN)) {
      const [text, comment, string, url, hash, number, unit, word, paren, space, char] = m;
      const token = { s: m.index, e: m.index + text.length, text };
      if (comment) token.type = 'comment';
      else if (string) token.type = 'string';
      else if (url) token.type = 'url';
      else if (hash) token.type = 'hash';
      else if (number !== undefined) Object.assign(token, { type: 'number', number, unit: unit ?? '' });
      else if (word !== undefined) Object.assign(token, { type: paren ? 'function' : 'word', word: word.toLowerCase() });
      else if (space) token.type = 'space';
      else Object.assign(token, { type: 'char', char });
      out.push(token);
    }
    return out;
  };
  // 从 tokens[i]（函数名或左括号）起配对的右括号下标。一串记号只配一遍：一层套一层时每个都往后找是平方的。
  const paired = new WeakMap();
  const closing = (tokens, i) => {
    let found = paired.get(tokens);
    if (!found) {
      paired.set(tokens, (found = []));
      const open = [];
      tokens.forEach((token, n) => {
        if (token.type === 'function' || token.char === '(') open.push(n);
        else if (token.char === ')' && open.length > 0) found[open.pop()] = n;
      });
    }
    return found[i] ?? tokens.length - 1;
  };
  const meaningful = (tokens) => tokens.filter((one) => one.type !== 'space' && one.type !== 'comment');

  // ---- 一组改动怎么成文 ----

  const combine = (edits) => {
    const all = [];
    const adds = [];
    for (const edit of edits) (edit.kind === 'span' ? all : adds).push(edit);
    all.sort((a, b) => a.start - b.start || a.end - b.end);
    const spans = []; // 同一段、同样结果的只留一个
    let far = null;
    for (const one of all) {
      const last = spans.at(-1);
      if (last && last.start === one.start && last.end === one.end && last.text === one.text) continue;
      spans.push(one);
      if (far && (one.start < far.end || (one.start === far.start && (one.start === one.end || far.start === far.end)))) {
        const where = far.prop ? `${far.prop}: ${brief(now.slice(far.start, Math.max(far.end, one.end)))}` : brief(now.slice(far.start, far.end));
        throw new Error(`两处改动压在一起：「${where}」要改成「${brief(far.text)}」还是「${brief(one.text)}」？一处只能听一个改动的；要接着改用 kit.after(前面的)`);
      }
      if (!far || one.end >= far.end) far = one;
    }
    if (adds.length === 0) return spans;
    const byProp = new Map();
    for (const add of adds) {
      const key = `${add.key}\n${add.prop}`;
      const other = byProp.get(key);
      if (other && (other.value !== add.value || other.important !== add.important)) throw new Error(`两处改动都要给同一条规则加 ${add.prop}，值不一样：${other.value} 和 ${add.value}`);
      byProp.set(key, add);
    }
    const added = [...byProp.values()];
    for (const add of added) {
      const hidden = spans.find((one) => one.key === add.key && (one.prop === add.prop || covering(add.prop, one.prop)));
      if (hidden) throw new Error(`两处改动碰到一起：新加的 ${add.prop} 会把改过的 ${hidden.prop} 盖住。要接着改用 kit.after(前面的)`);
      const cross = added.find((one) => one.key === add.key && crossing(one.prop, add.prop));
      if (cross) throw new Error(`同一条规则里同时加 ${add.prop} 和 ${cross.prop}，谁盖谁说不准：用 kit.after(前面的) 分个先后`);
    }
    return [...spans, ...added];
  };

  const render = (edits) => {
    const pieces = edits.filter((one) => one.kind === 'span');
    const groups = new Map();
    for (const add of edits.filter((one) => one.kind !== 'span')) {
      const key = JSON.stringify([add.kind, add.start, add.key]);
      groups.set(key, [...(groups.get(key) ?? []), add]);
    }
    for (const group of groups.values()) {
      const depth = (add) => group.filter((other) => covering(other.prop, add.prop)).length;
      group.sort((a, b) => depth(a) - depth(b) || (a.prop < b.prop ? -1 : a.prop > b.prop ? 1 : 0));
      const body = group.map((one) => `${one.prop}: ${one.value}${one.important ? ' !important' : ''}`).join('; ');
      const [{ kind, start, lead, selector, context, key }] = group;
      let text;
      if (kind === 'add') text = lead ? `; ${body}` : ` ${body};`;
      else text = context.reduceRight((inner, condition) => `${condition} { ${inner} }`, `${selector} { ${body}; }`);
      if (kind === 'rule') text = ` ${text}`;
      pieces.push({ start, end: start, text, rank: kind === 'add' ? 1 : 2, key });
    }
    // 同一个位置：先换值（空值的那种），再补声明，最后添规则。
    if (groups.size > 0) pieces.sort((a, b) => a.start - b.start || a.end - b.end || (a.rank ?? 0) - (b.rank ?? 0) || (a.key < b.key ? -1 : 1));
    let out = '';
    let at = 0;
    for (const piece of pieces) {
      out += now.slice(at, piece.start) + piece.text;
      at = Math.max(at, piece.end);
    }
    return out + now.slice(at);
  };

  // 把「对 now 的这几处改动」交出去：writes 是对 root 说的，记录挂在数组和那一条上。
  const give = (edits, inside = covers) => {
    const all = combine(edits);
    // 全文用到时才拼：拼在一起之前的那几组多半用不上，一份接近 2 MB 的页面拼几遍就超时了。
    let made = all.length > 0 ? null : now;
    const note = {
      from: now,
      edits: all,
      covers: inside,
      get to() {
        return (made ??= render(all));
      },
    };
    // 每处改动都和原来不一样（不一样才出），所以直接对着 root 算的，有改动就不等于它。
    const unchanged = now === root ? all.length === 0 : note.to === root;
    const writes = unchanged ? [] : [{ op: 'update', path: PATH, patch: { get text() {
      return note.to;
    } } }];
    notes.set(writes, note);
    if (writes.length > 0) notes.set(writes[0], note);
    return writes;
  };
  const notesOf = (group) => {
    const whole = notes.get(group);
    if (whole) return [whole];
    return [group].flat(Infinity).map((write) => {
      const note = notes.get(write);
      if (!note) throw new Error('这里只能拼 kit 回答的改动，不能掺自己写的 writes');
      return note;
    });
  };

  // 写进 style 属性的字照原属性的引号和 & 转回去：值是解过实体的，原样写回时注释、回退值里带的引号会把标签切断。
  const attributed = (text, quote) => text.replaceAll('&', '&amp;').replaceAll(quote, quote === '"' ? '&quot;' : '&#39;');
  // 换掉一条声明值里的一段（[s, e) 是值里的下标），`text` 是 CSS。
  const span = (decl, s, e, text) => ({ kind: 'span', start: decl.pos(s), end: decl.pos(e), text: decl.rule.quote ? attributed(text, decl.rule.quote) : text, key: decl.rule.key, prop: decl.name });

  // ---- 长度 ----

  const LENGTH = /^(?:px|rem|em|ex|ch|ic|lh|rlh|cap|vw|vh|vmin|vmax|vi|vb|[sld]v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|pt|pc|in|cm|mm|q|s|ms)$/i;
  const MATH = /^(?:-(?:webkit|moz)-)?(?:calc|min|max|clamp)$/;

  const figure = (value, like) => {
    const rounded = Math.abs(value) >= 1 ? Math.round(value * 1000) / 1000 : Number(value.toPrecision(3));
    let out = String(rounded + 0);
    if (out.includes('e')) out = rounded.toFixed(10).replace(/\.?0+$/, '');
    if (/^[+-]?\./.test(like)) out = out.replace(/^(-?)0\./, '$1.');
    if (like.startsWith('+') && rounded > 0) out = `+${out}`;
    return out;
  };
  // 一个数换成新值：没变就回答 null（原来怎么写的就怎么留着）。
  const renumber = (token, next) => {
    const old = Number(token.number);
    if (!Number.isFinite(next) || Math.abs(next - old) < 1e-9) return null;
    const out = figure(next, token.number);
    return Number(out) === old ? null : out + token.unit;
  };

  const definitions = () => {
    if (table().defined) return table().defined;
    const map = new Map();
    for (const rule of table().rules) {
      for (const decl of rule.decls) if (decl.name.startsWith('--')) (map.get(decl.name) ?? map.set(decl.name, []).get(decl.name)).push(decl);
    }
    return (table().defined = map);
  };
  // 一个值是什么量：'length'、'number'（单个的量）、'zero'、'other'（里面没有长度：颜色、关键字……）、
  // 'mixed'（带长度，但不是单个的量，套不了 calc）。
  const kindOf = (value, seen) => {
    const tokens = meaningful(lex(value));
    const [first] = tokens;
    if (!first) return 'other';
    if (tokens.length === 1 && first.type === 'number') {
      if (first.unit === '') return Number(first.number) === 0 ? 'zero' : 'number';
      return LENGTH.test(first.unit) ? 'length' : 'other';
    }
    const inner = tokens.flatMap((one, i) => (one.type === 'function' && one.word === 'var' ? [shapeOf(tokens[i + 1]?.text, seen)] : []));
    const measured = tokens.some((one) => one.type === 'number' && LENGTH.test(one.unit));
    if (first.type === 'function' && closing(tokens, 0) === tokens.length - 1) {
      if (MATH.test(first.word)) return measured || inner.includes('length') ? 'length' : inner.includes('mixed') ? 'mixed' : 'number';
      if (first.word === 'var' && inner.length === 1) return inner[0];
    }
    return measured || inner.some((one) => one === 'length' || one === 'mixed') ? 'mixed' : 'other';
  };
  // 每个变量只算一次：层层引两次的不记着是指数的。
  const shapeOf = (name, seen = new Set()) => {
    const shapes = (table().shapes ??= new Map());
    if (shapes.has(name)) return shapes.get(name);
    if (seen.has(name) || seen.size >= DEPTH) return 'other';
    seen.add(name);
    const kinds = new Set((definitions().get(name) ?? []).map((decl) => kindOf(decl.value, seen)));
    seen.delete(name);
    if (kinds.size > 1) kinds.delete('zero');
    const shape = kinds.size <= 1 ? ([...kinds][0] ?? 'other') : 'mixed';
    shapes.set(name, shape);
    return shape;
  };

  // 缩放长度、调行距共用：走一遍选中的声明（和它们用到的变量），回答改动。
  // wanted(decl) → 这条声明里要缩哪一段（记号的下标范围），不要回答 null。
  const resize = ({ factor, mode, wanted, scope, vars }) => {
    if (!finite(factor) || factor < 0) throw new Error('倍数要是不小于 0 的数');
    if (vars !== undefined && vars !== 'define' && vars !== 'use') throw new Error('vars 要是 define 或 use');
    const edits = [];
    if (factor === 1) return edits;
    const done = new Set();
    const queued = []; // 还要缩的变量定义处：一个接一个走，不递归
    const walked = new Set(); // 哪个变量（连着圆角的那种算法）已经排过
    const known = new Map(); // 变量 → { inside（范围里的定义）, big, loose }：用它的地方再多也只看一遍定义
    const about = (name) => {
      let got = known.get(name);
      if (!got) {
        const found = definitions().get(name) ?? [];
        known.set(name, (got = {
          found,
          inside: scope ? found.filter(scope) : found,
          big: found.every((one) => meaningful(lex(one.value)).some((t) => t.type === 'number' && Math.abs(Number(t.number)) >= 99)),
          tight: found.some((one) => Number(one.value) <= 1),
        }));
      }
      return got;
    };
    const worked = new Map(); // 同样的数在这一次里只换算一次
    const change = (token, full) => {
      const key = full ? `!${token.text}` : token.text;
      let out = worked.get(key);
      if (out === undefined) worked.set(key, (out = renumber(token, next(token, full))));
      return out;
    };
    const excess = (value, one) => (value > one ? one + (value - one) * factor : value);
    const next = (token, full) => {
      const value = Number(token.number);
      if (mode === 'leading') {
        if (token.unit === '') return excess(value, 1);
        if (token.unit === '%') return excess(value, 100);
        return LENGTH.test(token.unit) ? value * factor : value;
      }
      return !LENGTH.test(token.unit) || (full && Math.abs(value) >= 99) ? value : value * factor;
    };
    const walk = (decl, tokens, from, to, full) => {
      // calc 里乘除的那个数不是量：行距只改单独写的数。
      let math = 0;
      for (let i = from; i < to; i += 1) {
        const token = tokens[i];
        if (token.type === 'function' && token.word === 'var') {
          const end = closing(tokens, i);
          let first = i + 1; // 不切一段出来找：回退一层套一层时每层都抄一遍是平方的
          while (first < end && (tokens[first].type === 'space' || tokens[first].type === 'comment')) first += 1;
          const name = first < end ? tokens[first].text : '';
          const { found, inside, big: large, tight } = about(name);
          if (found.length === 0) continue;
          const use = vars === 'use' || (vars === undefined && inside.length === 0);
          if (use) {
            const shape = shapeOf(name);
            if (shape === 'mixed') throw new Error(`${name} 不是单个的量（几个值，或几处写法不一类），改不了用它的那一处：给 { vars: 'define' } 改变量本身`);
            const big = full && large;
            const source = () => decl.value.slice(token.s, tokens[end].e);
            const times = figure(factor, '');
            if (mode === 'scale' && shape === 'length' && !big) edits.push(span(decl, token.s, tokens[end].e, `calc(${source()} * ${times})`));
            if (mode === 'leading' && shape === 'length') edits.push(span(decl, token.s, tokens[end].e, `calc(${source()} * ${times})`));
            // 无单位的行距只动超出 1 的部分；有一处不大于 1 的就不套（套了会把它压得更紧）。
            if (mode === 'leading' && shape === 'number' && !tight) edits.push(span(decl, token.s, tokens[end].e, `calc(1 + (${source()} - 1) * ${times})`));
          } else if (!walked.has(`${name}/${full}`)) {
            walked.add(`${name}/${full}`);
            for (const one of vars === 'define' ? found : inside) {
              const key = `${one.order}/${full}`;
              if (done.has(key)) continue;
              done.add(key);
              queued.push({ decl: one, full });
            }
          }
          i = end;
          continue;
        }
        if (token.type === 'function' || token.char === '(') {
          if (math > 0 || MATH.test(token.word ?? '')) math += 1;
        } else if (token.char === ')') {
          if (math > 0) math -= 1;
        } else if (token.type === 'number' && !(mode === 'leading' && math > 0 && token.unit === '')) {
          const out = change(token, full);
          if (out !== null) edits.push(span(decl, token.s, token.e, out));
        }
      }
    };
    for (const rule of table().rules) {
      for (const decl of rule.decls) {
        const picked = wanted(decl, rule);
        if (!picked) continue;
        const full = /radius/.test(picked.prop);
        walk(decl, picked.tokens, picked.from, picked.to, full);
        for (let k = 0; k < queued.length; k += 1) {
          const tokens = lex(queued[k].decl.value);
          walk(queued[k].decl, tokens, 0, tokens.length, queued[k].full);
        }
        queued.length = 0;
      }
    }
    return edits;
  };

  // font 简写里字号和行距各是哪几个记号。
  const SIZES = /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/;
  const fontParts = (tokens) => {
    const parts = []; // 顶层的一个个成分：[起, 止)
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.type === 'space' || token.type === 'comment') continue;
      const end = token.type === 'function' || token.char === '(' ? closing(tokens, i) : i;
      parts.push({ from: i, to: end + 1, token });
      i = end;
    }
    const slash = parts.findIndex((one) => one.token.char === '/');
    if (slash >= 0) return { size: parts[slash - 1] ?? null, leading: parts[slash + 1] ?? null };
    const size = parts.find(({ token }) => (token.type === 'number' && token.unit !== '') || (token.type === 'function' && MATH.test(token.word)) || SIZES.test(token.word ?? ''))
      // 字号写成变量又没带行距的：认装着一个长度的那个。
      ?? parts.find((one) => one.token.word === 'var' && shapeOf(tokens[one.from + 1]?.text) === 'length');
    return { size: size ?? null, leading: null };
  };

  const names = (props) => {
    const out = [props].flat();
    if (out.length === 0 || !out.every((one) => typeof one === 'string' && one !== '')) throw new Error('属性要是名字，或几个名字组成的数组');
    return out.map((one) => (one.startsWith('--') ? one : one.toLowerCase()));
  };
  const matches = (name, wanted) => name === wanted
    || (name.startsWith(`${wanted}-`) && !wanted.startsWith('--'))
    || (wanted === 'gap' && /^(?:grid-)?(?:row-|column-)?gap$/.test(name))
    || (wanted === 'border-radius' && covering('border-radius', name));

  // 范围：`in` 是一个选择器，或几个（嵌套的那个写成里层数组）；`at` 是 @ 条件。回答 (decl) → 在不在范围里，没有范围回答 null。
  const scopeOf = (options) => {
    const given = typeof options === 'string' || Array.isArray(options) ? { in: options } : (options ?? {});
    if (!plain(given)) throw new Error('范围要是选择器，或 { in, at }');
    const unknown = Object.keys(given).filter((key) => !['in', 'at', 'vars', 'from', 'grays'].includes(key));
    if (unknown.length > 0) throw new Error(`不认识的选项 ${unknown.join('、')}`);
    const within = given.in === undefined ? null : [given.in].flat().map((one) => {
      const path = pathOf(one);
      if (!styleRules().some((rule) => samePath(rule.path, path))) throw new Error(missing(one));
      return path;
    });
    const context = atOf(given.at);
    if (context && !styleRules().some((rule) => samePath(rule.at, context))) throw new Error(`样式里没有 ${context.join(' ')} 这样的块`);
    const scope = within || context
      ? (decl) => decl.rule.attr === null && (!within || within.some((path) => samePath(decl.rule.path, path))) && (!context || samePath(decl.rule.at, context))
      : null;
    return { ...given, scope };
  };

  /**
   * 长度乘 `factor`。`props`：属性名（padding 连 padding-left 一起，gap 连 row-gap，font-size 连 font 简写里的字号）。
   * 带长度、时间单位的数才缩；0、百分比、无单位的数、auto 不动；圆角里 99 以上的算「满」，不缩。
   * `options`：选择器（或几个），或 { in, at, vars }。vars：'define' 改变量定义处，'use' 只在用的地方套 calc；
   * 不给时，没给范围就改定义处，给了范围就只改范围里的定义、范围里没有定义就改用的地方。
   */
  const scale = (props, factor, options) => {
    const list_ = names(props);
    const { scope, vars } = scopeOf(options);
    return give(resize({
      factor,
      mode: 'scale',
      scope,
      vars,
      wanted: (decl) => {
        if (scope && !scope(decl)) return null;
        const direct = list_.find((one) => matches(decl.name, one));
        const short = decl.name === 'font' && list_.includes('font-size');
        if (!direct && !short) return null;
        const tokens = lex(decl.value);
        // 变量名直接写在 props 里的，上面 direct 已经认了。
        if (short && direct !== 'font') {
          const { size } = fontParts(tokens);
          return size ? { prop: 'font-size', tokens, from: size.from, to: size.to } : null;
        }
        return { prop: decl.name, tokens, from: 0, to: tokens.length };
      },
    }));
  };

  /** 行距：超出 1 倍（100%）的部分乘 `factor`；带单位的行距整个乘；normal 和不大于 1 的不动。 */
  const leading = (factor, options) => {
    const { scope, vars } = scopeOf(options);
    return give(resize({
      factor,
      mode: 'leading',
      scope,
      vars,
      wanted: (decl) => {
        if (scope && !scope(decl)) return null;
        if (decl.name !== 'line-height' && decl.name !== 'font') return null;
        const tokens = lex(decl.value);
        if (decl.name === 'line-height') return { prop: decl.name, tokens, from: 0, to: tokens.length };
        const part = fontParts(tokens).leading;
        return part ? { prop: 'line-height', tokens, from: part.from, to: part.to } : null;
      },
    }));
  };

  // ---- 颜色 ----

  const NAMED = Object.fromEntries(('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 '
    + 'cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a '
    + 'darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc '
    + 'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 '
    + 'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 '
    + 'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 '
    + 'navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 '
    + 'purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f '
    + 'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32').split(' ').reduce((out, word, i, all) => (i % 2 ? out : [...out, [word, all[i + 1]]]), []));
  // 颜色名只在这些属性里认：别处的同一个词是字体、动画的名字。
  const COLORED = /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(?:-color)?|text-emphasis(?:-color)?|column-rule(?:-color)?|scrollbar-color|stop-color|flood-color|lighting-color|filter|backdrop-filter|-webkit-text-(?:fill|stroke)(?:-color)?|-webkit-tap-highlight-color)$/;

  const channel = (value) => clamp(value, 0, 255);
  const fromHex = (hex) => {
    if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null;
    const full = hex.length < 5 ? [...hex].map((one) => one + one).join('') : hex;
    const [r, g, b, a = 255] = full.match(/../g).map((one) => Number.parseInt(one, 16));
    return { r, g, b, a: a / 255 };
  };
  const toHsl = ({ r, g, b, a }) => {
    const [x, y, z] = [r / 255, g / 255, b / 255];
    const max = Math.max(x, y, z);
    const min = Math.min(x, y, z);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return { h: 0, s: 0, l, a };
    const h = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
    return { h: (h * 60 + 360) % 360, s: d / (1 - Math.abs(2 * l - 1)), l, a };
  };
  const fromHsl = ({ h, s, l, a = 1 }) => {
    const hue = (((finite(h) ? h : 0) % 360) + 360) % 360;
    const sat = clamp(s, 0, 1);
    const light = clamp(l, 0, 1);
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const base = light - c / 2;
    const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hue / 60) % 6];
    return { r: (r + base) * 255, g: (g + base) * 255, b: (b + base) * 255, a: clamp(a, 0, 1) };
  };
  const ANGLES = { '': 1, deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
  // rgb()、hsl() 括号里的几个数；掺了变量、calc、none 的回答 null。
  const fromCall = (word, args) => {
    const parts = meaningful(args).filter((one) => one.char !== ',' && one.char !== '/');
    if (parts.length < 3 || parts.length > 4 || !parts.every((one) => one.type === 'number')) return null;
    const share = (one, full) => (one.unit === '%' ? (Number(one.number) / 100) * full : one.unit === '' ? Number(one.number) : null);
    const alpha = parts[3] ? share(parts[3], 1) : 1;
    if (alpha === null) return null;
    if (word.startsWith('rgb')) {
      const [r, g, b] = parts.map((one) => share(one, 255));
      return r === null || g === null || b === null ? null : { r: channel(r), g: channel(g), b: channel(b), a: clamp(alpha, 0, 1) };
    }
    const turn = ANGLES[parts[0].unit.toLowerCase()];
    const [s, l] = [parts[1], parts[2]].map((one) => (one.unit === '%' || one.unit === '' ? Number(one.number) / 100 : null));
    return turn === undefined || s === null || l === null ? null : fromHsl({ h: Number(parts[0].number) * turn, s, l, a: alpha });
  };
  /** 一段字是不是一个颜色（整段）：回答 { r, g, b, a } 或 null。 */
  const colorOf = (value) => {
    if (typeof value !== 'string') return null;
    const tokens = meaningful(lex(value));
    const [first] = tokens;
    if (!first) return null;
    if (tokens.length === 1) {
      if (first.type === 'hash') return fromHex(first.text.slice(1));
      if (first.word === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      return first.type === 'word' && Object.hasOwn(NAMED, first.word) ? fromHex(NAMED[first.word]) : null;
    }
    return first.type === 'function' && /^(?:rgb|hsl)a?$/.test(first.word) && closing(tokens, 0) === tokens.length - 1 ? fromCall(first.word, tokens.slice(1, -1)) : null;
  };
  const need = (value, what) => {
    const color = colorOf(value);
    if (!color) throw new Error(`${what}要是一个认得的颜色（#rrggbb、rgb()、hsl()、颜色名），现在是 ${JSON.stringify(value)}`);
    return color;
  };
  const bytes = ({ r, g, b, a }) => [Math.round(r), Math.round(g), Math.round(b), Math.round(a * 1000) / 1000];
  const sameColor = (a, b) => Math.round(a.r) === Math.round(b.r) && Math.round(a.g) === Math.round(b.g) && Math.round(a.b) === Math.round(b.b) && Math.round(a.a * 1000) === Math.round(b.a * 1000);
  const two = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  const hexOf = (color, like = '#000000') => {
    const [r, g, b, a] = bytes(color);
    const had = like.length === 5 || like.length === 9;
    let digits = two(r) + two(g) + two(b) + (a < 1 || had ? two(a * 255) : '');
    if (like.length < 6 && digits.match(/../g).every((pair) => pair[0] === pair[1])) digits = digits.match(/../g).map((pair) => pair[0]).join('');
    return `#${/[A-F]/.test(like) ? digits.toUpperCase() : digits}`;
  };
  // 按原来的写法写回：hex 回 hex，rgb() 回 rgb()（逗号、百分比照旧），hsl() 回 hsl()；颜色名写成 hex。
  const written = (color, token, call) => {
    if (!call) return hexOf(color, token.type === 'hash' ? token.text : '#000000');
    const inner = meaningful(call.args);
    const parts = inner.filter((one) => one.type === 'number');
    const commas = inner.some((one) => one.char === ',');
    const alpha = figure(Math.round(color.a * 1000) / 1000, parts[3]?.number ?? '');
    let channels;
    if (call.word.startsWith('rgb')) channels = [color.r, color.g, color.b].map((one, i) => (parts[i].unit === '%' ? `${figure(Math.round(one / 0.255) / 10, parts[i].number)}%` : String(Math.round(one))));
    else {
      const { h, s, l } = toHsl(color);
      const percent = (one) => `${Math.round(one * 1000) / 10}${parts[1].unit}`;
      channels = [`${Math.round(h / ANGLES[parts[0].unit.toLowerCase()] * 1000) / 1000}${parts[0].unit}`, percent(s), percent(l)];
    }
    const before = call.args.map((one) => (one.type === 'comment' ? one.text : '')).join('');
    let body = channels.join(commas ? ', ' : ' ');
    if (parts[3] || color.a < 1) {
      const kept = parts[3] && Math.abs((parts[3].unit === '%' ? Number(parts[3].number) / 100 : Number(parts[3].number)) - color.a) < 1e-9;
      body += `${commas ? ', ' : ' / '}${kept ? parts[3].number + parts[3].unit : alpha}`;
    }
    return `${call.name}(${body}${before})`;
  };

  // 一条声明里写着的颜色：[{ s, e, color, token, call? }]。
  const colorsIn = (decl) => {
    const tokens = lex(decl.value);
    const names = COLORED.test(decl.name) || (decl.name.startsWith('--') && meaningful(tokens).length === 1);
    const key = `${names ? 1 : 0}${decl.value}`;
    const known = painted.get(key);
    if (known) return known;
    const found = [];
    painted.set(key, found);
    const walk = (from, to, painted, depth = 0) => {
      for (let i = from; i < to; i += 1) {
        const token = tokens[i];
        if (token.type === 'hash') {
          const color = fromHex(token.text.slice(1));
          if (color) found.push({ s: token.s, e: token.e, color, token });
        } else if (token.type === 'word' && painted && Object.hasOwn(NAMED, token.word)) {
          found.push({ s: token.s, e: token.e, color: fromHex(NAMED[token.word]), token });
        } else if (token.type === 'function') {
          const end = closing(tokens, i);
          if (/^(?:rgb|hsl)a?$/.test(token.word) && end - i <= 200) { // 一个颜色写不了这么长；套着几万层的不能每层都抄一遍
            const args = tokens.slice(i + 1, end);
            const color = fromCall(token.word, args);
            if (color) {
              found.push({ s: token.s, e: tokens[end].e, color, token, call: { word: token.word, name: token.text.slice(0, -1), args } });
              i = end;
              continue;
            }
          }
          if (/gradient$|^color-mix$|^light-dark$|^drop-shadow$/.test(token.word) && depth < DEPTH) {
            walk(i + 1, end, true, depth + 1);
            i = end;
          }
        }
      }
    };
    walk(0, tokens.length, names);
    return found;
  };

  const GRAY = ({ s, l, a }) => s < 0.3 || l > 0.95 || l < 0.08 || a === 0;

  /**
   * 整体换色。`to` 是函数或目标色。
   * 函数：(颜色) => 新颜色，颜色是 { h（0 到 360）, s, l, a（0 到 1）, hex, prop }；回答 { h, s, l, a? }、颜色字串，或 null（不动）。
   * 目标色：有彩色的颜色换成它的色相，深浅鲜艳照旧；给了 from 时只换和 from 同一色系（色相差 30 度内）的，和 from 一样的换成目标色本身。
   * 灰、黑、白、透明默认不动（grays: true 才交给函数）。`options` 另有 { in, at, from }。
   */
  const recolor = (to, options) => {
    const { scope, from, grays, vars } = scopeOf(options);
    if (vars !== undefined && vars !== 'define') throw new Error('recolor 只认 vars: \'define\'');
    const target = typeof to === 'function' ? null : toHsl(need(to, 'recolor 的目标色'));
    const origin = from === undefined ? null : need(from, 'from ');
    const paint = ({ color, token }, decl) => {
      const was = toHsl(color);
      if (target) {
        if (origin) {
          if (bytes(origin).slice(0, 3).join() === bytes(color).slice(0, 3).join() && color.a > 0) return { ...fromHsl(target), a: color.a };
          const base = toHsl(origin);
          const apart = Math.abs(((was.h - base.h + 540) % 360) - 180);
          if (GRAY(was) || GRAY({ ...base, a: 1 }) || apart > 30) return null;
        } else if (GRAY(was)) return null;
        return fromHsl({ ...was, h: target.h });
      }
      if (!grays && GRAY(was)) return null;
      const out = to({ ...was, hex: hexOf(color), prop: decl.name });
      if (out === null || out === undefined) return null;
      if (typeof out !== 'string') return fromHsl({ a: was.a, ...out });
      const given = need(out, '换色函数回答的颜色');
      // 回答的字串没写透明度时沿用原来的。
      return given.a === 1 ? { ...given, a: was.a } : given;
    };
    let picked = null;
    if (scope && vars === 'define') {
      picked = new Set();
      const named = new Set(); // 看过的变量
      const todo = table().rules.flatMap((rule) => rule.decls.filter(scope));
      for (let decl = todo.pop(); decl; decl = todo.pop()) {
        if (picked.has(decl)) continue;
        picked.add(decl);
        for (const [, name] of decl.value.matchAll(/var\(\s*(--[^\s,)]+)/g)) {
          if (named.has(name)) continue;
          named.add(name);
          for (const one of definitions().get(name) ?? []) todo.push(one);
        }
      }
    }
    const edits = [];
    const worked = new Map(); // 属性和原来的写法 → 换成什么（不换是 null）
    for (const rule of table().rules) {
      for (const decl of rule.decls) {
        if (scope && !(picked ? picked.has(decl) : scope(decl))) continue;
        for (const found of (decl.colors ??= colorsIn(decl))) {
          const key = `${decl.name}:${decl.value.slice(found.s, found.e)}`;
          let out = worked.get(key);
          if (out === undefined) {
            const next = paint(found, decl);
            worked.set(key, (out = next && !sameColor(next, found.color) ? written(next, found.token, found.call) : null));
          }
          if (out !== null) edits.push(span(decl, found.s, found.e, out));
        }
      }
    }
    return give(edits);
  };

  // ---- 对比度 ----

  const luminance = ({ r, g, b }) => {
    const [x, y, z] = [r, g, b].map((one) => (one / 255 <= 0.04045 ? one / 255 / 12.92 : ((one / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const ratio = (fg, bg) => {
    const over = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
    const [high, low] = [luminance(over), luminance(bg)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
  };
  // 一个值最后是什么颜色：直接写的，或一个 var()（定义处说得准时）。
  const resolved = (value, path, seen = new Set()) => {
    const direct = colorOf(value);
    if (direct) return direct;
    const found = /^var\(\s*(--[^\s,)]+)\s*(?:,([\s\S]*))?\)$/.exec(value.trim());
    if (!found || seen.has(found[1]) || seen.size >= DEPTH) return null;
    seen.add(found[1]);
    const all = (definitions().get(found[1]) ?? []).filter((one) => one.rule.at.length === 0);
    const own = all.filter((one) => one.rule.attr === null && samePath(one.rule.path, path));
    const usual = all.filter((one) => one.rule.attr === null && one.rule.path.length === 1 && /^(?::root|html)$/.test(one.rule.path[0]));
    const best = winner(own.length > 0 ? own : usual);
    if (!best) return all.length === 0 && found[2] !== undefined ? resolved(found[2].trim(), path, seen) : null;
    // 别的选择器又定义了不一样的值：用在哪个元素上说不准。
    if (own.length === 0 && all.some((one) => !usual.includes(one) && one.value !== best.value)) return null;
    return resolved(best.value, path, seen);
  };
  const pair = (selector) => {
    const path = pathOf(selector);
    const decls = styleRules().filter((rule) => rule.at.length === 0 && samePath(rule.path, path)).flatMap((rule) => rule.decls);
    const text = winner(decls.filter((one) => one.name === 'color'));
    const back = winner(decls.filter((one) => one.name === 'background' || one.name === 'background-color'));
    if (!text || !back) return null;
    const fg = resolved(text.value, path);
    const bg = resolved(back.value, path);
    return fg && bg && bg.a === 1 ? { fg, bg, text } : null;
  };
  /** 对比度。contrast(选择器)：这条规则自己写了字色和不透明的纯色底时回答那个数，否则 null（只看不带 @ 条件的那一套）。contrast(字色, 底色)：直接算。 */
  const contrast = (first, second) => {
    if (second === undefined) {
      const found = pair(first);
      return found ? ratio(found.fg, found.bg) : null;
    }
    const bg = need(second, '底色');
    return bg.a === 1 ? ratio(need(first, '字色'), bg) : null;
  };
  // 色相、鲜艳不动，只把深浅往黑或白挪到够 min；挪得少的那一边。
  const lifted = (fg, bg, min) => {
    if (ratio(fg, bg) >= min) return null;
    const base = toHsl(fg);
    const rounded = (l) => {
      const out = fromHsl({ ...base, l, a: 1 });
      return { r: Math.round(out.r), g: Math.round(out.g), b: Math.round(out.b), a: 1 };
    };
    const tries = [0, 1].flatMap((end) => {
      if (ratio(rounded(end), bg) < min) return [];
      let [low, high] = [base.l, end];
      for (let i = 0; i < 30; i += 1) {
        const middle = (low + high) / 2;
        if (ratio(rounded(middle), bg) >= min) high = middle;
        else low = middle;
      }
      return [{ color: rounded(high), far: Math.abs(high - base.l) }];
    });
    if (tries.length > 0) return tries.sort((a, b) => a.far - b.far)[0].color;
    return [rounded(0), rounded(1)].sort((a, b) => ratio(b, bg) - ratio(a, bg))[0];
  };
  /** 字色在这个底色上不够 min 就调深浅到够：回答颜色（够的话原样回答）。底色不是不透明纯色时回答 null。 */
  const readable = (fg, bg, min = 4.5) => {
    const back = colorOf(bg);
    const front = colorOf(fg);
    if (!back || !front || back.a !== 1) return null;
    const next = lifted(front, back, min);
    return next ? hexOf(next) : fg;
  };
  /** 这条规则的字对它的底不到 min 就改字色。配不出对（contrast 回答 null）时不改。 */
  const legible = (selector, min = 4.5) => {
    const found = pair(selector);
    const next = found && lifted(found.fg, found.bg, min);
    return give(next ? [span(found.text, 0, found.text.value.length, hexOf(next))] : []);
  };

  // ---- 读 ----

  /** 变量：[{ name, value, selector（写在 style 属性里的是 null，另带 element）, at?, uses（被 var() 用了几处） }]。 */
  const vars = () => {
    const uses = new Map();
    for (const rule of table().rules) {
      for (const decl of rule.decls) for (const found of decl.value.matchAll(/var\(\s*(--[^\s,)]+)/g)) uses.set(found[1], (uses.get(found[1]) ?? 0) + 1);
    }
    return [...definitions().values()].flat().sort((a, b) => a.order - b.order).map((decl) => ({
      name: decl.name,
      value: decl.value,
      ...where(decl.rule),
      uses: uses.get(decl.name) ?? 0,
    }));
  };
  const where = (rule) => (rule.attr === null
    ? { selector: rule.path.length > 0 ? shown(rule) : null, ...(rule.at.length > 0 ? { at: [...rule.at] } : {}) }
    : { selector: null, element: rule.attr });
  /** 规则和声明：[{ selector, at?, element?, declarations: [{ prop, value, important? }] }]。给了选择器只回答这个选择器的。 */
  const rules = (selector) => {
    const path = selector === undefined ? null : pathOf(selector);
    return table().rules
      .filter((rule) => rule.decls.length > 0 && (!path || (rule.attr === null && samePath(rule.path, path))))
      .map((rule) => ({ ...where(rule), declarations: rule.decls.map((one) => ({ prop: one.prop, value: one.value, ...(one.important ? { important: true } : {}) })) }));
  };
  /** 每条声明在全文的哪里，照先后（只给 lib/html/why.mjs，不写进说明书）：start 是名字的起点；rule、at 照 set 收的写法；inline 是写在标签的 style 里的。 */
  const sources = () => table().rules.flatMap((rule) => rule.decls.map((one) => ({
    start: one.start, end: one.end, prop: one.prop, value: one.value, important: one.important, rule: [...rule.raw], at: [...rule.at], inline: rule.attr !== null,
  }))).sort((a, b) => a.start - b.start);
  /** 现在的全文。 */
  const text = () => now;

  // ---- 量现状（给 start 用）----

  // var() 换成它的定义：不带 @ 的 :root、html 里那一份优先；认不出、绕了圈的回答 null。
  const unvar = (value, seen = new Set(), known = new Map()) => {
    const tokens = lex(value);
    let out = '';
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.type !== 'function' || token.word !== 'var') {
        out += token.text;
        continue;
      }
      const end = closing(tokens, i);
      const inside = tokens.slice(i + 1, end);
      const name = meaningful(inside)[0]?.text;
      const comma = inside.findIndex((one) => one.char === ',');
      if (seen.has(name) || seen.size >= DEPTH) return null;
      let deeper = known.get(name);
      if (deeper === undefined) {
        const found = definitions().get(name) ?? [];
        const top = winner(found.filter((decl) => decl.rule.attr === null && decl.rule.at.length === 0 && decl.rule.path.length === 1 && list(decl.rule.path[0]).some((one) => one === ':root' || one === 'html'))) ?? winner(found);
        const next = top ? top.value : comma < 0 ? null : inside.slice(comma + 1).map((one) => one.text).join('').trim();
        if (next === null) return null;
        deeper = unvar(next, new Set([...seen, name]), known);
        if (top) known.set(name, deeper); // 回退值是这一处自己写的，不记
      }
      if (deeper === null) return null;
      out += deeper;
      if (out.length > 4096) return null; // 层层引两次能长到放不下；一个数、一个颜色写不了这么长
      i = end;
    }
    return out;
  };
  /** 现在这条声明的值（var() 换成定义），没有、认不出回答 null。规则和 `set` 认的一样；字号、行距写在 font 简写里的也认。 */
  const value = (selector, prop, options = {}) => {
    const unknown = Object.keys(options).filter((key) => key !== 'at');
    if (unknown.length > 0) throw new Error(`不认识的选项 ${unknown.join('、')}`);
    const name = String(prop).startsWith('--') ? prop : String(prop).toLowerCase();
    const path = pathOf(selector);
    const context = atOf(options.at) ?? [];
    const all = styleRules().filter((rule) => samePath(rule.path, path) && samePath(rule.at, context)).flatMap((rule) => rule.decls);
    const best = winner(all.filter((one) => one.name === name || covering(one.name, name)));
    if (!best) return null;
    let found = best.value;
    if (best.name !== name) {
      if (best.name !== 'font' || (name !== 'font-size' && name !== 'line-height')) return null;
      const tokens = lex(best.value);
      const part = fontParts(tokens)[name === 'font-size' ? 'size' : 'leading'];
      if (!part) return null;
      found = tokens.slice(part.from, part.to).map((one) => one.text).join('');
    }
    const out = unvar(found);
    return out === null ? null : out.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '').trim() || null;
  };
  /** `value` 里的第一个数：只认 px 和不带单位的，别的回答 null（换算不出来，控件别动它）。 */
  const number = (selector, prop, options) => {
    const found = value(selector, prop, options);
    const first = found === null ? undefined : meaningful(lex(found))[0];
    return first?.type === 'number' && (first.unit === '' || first.unit.toLowerCase() === 'px') ? Number(first.number) : null;
  };

  // ---- set ----

  const PROPERTY = /^(?:--[^\s:;{}()"'\\/<>&]+|-?[A-Za-z][\w-]*)$/;
  // 写进样式的一个值：不能带出这条声明。
  const checked = (value, what) => {
    let out = finite(value) ? figure(Math.round(value * 10000) / 10000, '') : value;
    if (typeof out !== 'string' || out.trim() === '') throw new Error(`${what}要是非空字符串或数`);
    out = out.trim();
    const seg = segment(out, 0, ';{}', false);
    // 多出来的右括号浏览器认、这里的扫描会放过，单独数一遍。
    let depth = 0;
    for (const token of lex(out)) {
      if (token.type === 'function' || token.char === '(' || token.char === '[') depth += 1;
      else if (token.char === ')' || token.char === ']') depth -= 1;
      if (depth < 0 || token.char === '{' || token.char === '}') break;
    }
    const bare = unquoted(out);
    if (seg.term || !seg.clean || depth !== 0 || /[<&\n\r\f]/.test(out) || /\/\*|[!{}]/.test(bare) || /(?:^|[^\\])(?:\\\\)*\\$/.test(out)) {
      throw new Error(`${what}里不能有 ; { } ! < & 注释、换行或没合上的括号引号：${JSON.stringify(brief(out))}`);
    }
    // 控件算出来的长尾巴小数收一收。
    return out.replace(/\d*\.\d{7,}/g, (digits) => figure(Math.round(Number(digits) * 10000) / 10000, digits));
  };
  // 比两个值写的是不是一回事。
  const gist = (value) => {
    const color = colorOf(value);
    if (color) return `色${bytes(color)}`;
    return meaningful(lex(value)).map((one) => {
      if (one.type === 'number') return `${Number(one.number)}${one.unit.toLowerCase()}`;
      if (one.type === 'hash') return one.text.toLowerCase();
      if (one.type === 'string') return `"${one.text.slice(1, -1)}`;
      return one.text.startsWith('--') || one.type === 'url' ? one.text : one.text.toLowerCase();
    }).join(' ');
  };

  /**
   * 设一条声明。规则里有就改赢着的那处，没有就在规则末尾（同一行）补一条。
   * 默认只认不带 @ 条件的规则；{ at: '@media (…)' } 指别的。规则不存在时报错，{ create: true } 才在最后一个 <style> 末尾添一条。
   */
  const set = (selector, prop, value, options = {}) => {
    const unknown = Object.keys(options).filter((key) => key !== 'at' && key !== 'create');
    if (unknown.length > 0) throw new Error(`不认识的选项 ${unknown.join('、')}`);
    if (typeof prop !== 'string' || !PROPERTY.test(prop)) throw new Error(`不像一个属性名：${JSON.stringify(prop)}`);
    const name = prop.startsWith('--') ? prop : prop.toLowerCase();
    const next = checked(value, `${name} 的值`);
    const path = pathOf(selector);
    const context = atOf(options.at) ?? [];
    const found = styleRules().filter((rule) => samePath(rule.path, path) && samePath(rule.at, context));
    if (found.length === 0) {
      if (!options.create) {
        const elsewhere = styleRules().filter((rule) => samePath(rule.path, path));
        if (elsewhere.length > 0) throw new Error(`「${said(selector)}」只写在 ${[...new Set(elsewhere.map((rule) => rule.at.join(' ') || '最外层'))].join('、')} 里：用 { at: … } 指明`);
        throw new Error(`${missing(selector)}。确实要新添一条就给 { create: true }`);
      }
      const raw = [selector].flat();
      if (raw.length !== 1 || segment(raw[0], 0, ';{}@<&', false).term || !segment(raw[0], 0, '', false).clean || /\/\*|<|^\s*@/.test(raw[0])) throw new Error(`添不了「${said(selector)}」这样的规则：选择器要是一个普通的选择器`);
      if (context.some((one) => !/^@(?:media|supports|container) [^;{}<]+$/.test(one))) throw new Error('新规则只能放在 @media、@supports、@container 里');
      const sheet = table().sheets.findLast((one) => one.plain && one.open);
      if (!sheet) throw new Error('页面里没有能接着写的 <style>，添不了规则');
      return give([{ kind: 'rule', start: sheet.at, key: JSON.stringify([path, context]), selector: raw[0].trim(), context, prop: name, value: next, important: false }]);
    }
    const all = found.flatMap((rule) => rule.decls);
    const best = winner(all.filter((one) => one.name === name || covering(one.name, name)));
    if (best && best.name === name) {
      if (gist(best.value) === gist(next)) return give([]);
      // 值里夹着的注释接在新值后面，不丢。
      const comments = lex(best.value).filter((one) => one.type === 'comment').map((one) => ` ${one.text}`).join('');
      return give([span(best, 0, best.value.length, next + comments)]);
    }
    const rule = best ? best.rule : winner(found.map((one, i) => ({ important: false, order: i, rule: one }))).rule;
    const last = rule.decls.at(-1);
    if (last && last.semi === null && !last.clean) throw new Error(`「${said(selector)}」最后一条声明没写完整（括号、引号没合上），补不了声明`);
    const start = last ? (last.semi ?? last.end) : rule.open;
    return give([{ kind: 'add', start, lead: Boolean(last) && last.semi === null, key: rule.key, prop: name, value: next, important: best?.important ?? false }]);
  };

  // ---- 改正文的字 ----

  const escaped = (words) => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // 一处原文：一个字符串，或几种说法（数组，或 { 名字: 说法 }），认现在页面里有的那一种。
  const variantsOf = (place) => {
    const all = typeof place === 'string' ? [place] : Array.isArray(place) ? place : plain(place) ? Object.values(place) : [];
    if (all.length === 0 || !all.every((one) => typeof one === 'string' && one !== '')) throw new Error('原文要是非空字符串，或几种说法组成的数组、对象');
    return [...new Set(all.map((one) => one.replace(/\r\n/g, '\n')))];
  };
  // 这个位置是不是在一个实体（&amp; 这种）中间。
  const splits = (part, at) => {
    const amp = part.lastIndexOf('&', at - 1);
    const entity = amp < 0 ? null : /^&#?\w+;/.exec(part.slice(amp, amp + 40));
    return entity !== null && amp + entity[0].length > at;
  };
  const hits = (place) => {
    const found = [];
    for (const variant of variantsOf(place)) {
      const forms = new Set([variant, escaped(variant)].flatMap((one) => [one, one.replace(/\n/g, '\r\n')]));
      for (const { start, end } of table().texts) {
        const part = now.slice(start, end);
        for (const form of forms) {
          for (let at = part.indexOf(form); at >= 0 && found.length < 200; at = part.indexOf(form, at + 1)) {
            if (!splits(part, at) && !splits(part, at + form.length)) found.push({ start: start + at, end: start + at + form.length, said: variant });
          }
        }
      }
    }
    return found;
  };
  // 整个落在更长的一处里面的不算另一处。
  const locateAll = (places) => {
    const lists = places.map(hits);
    const all = lists.flat();
    return lists.map((one, index) => {
      const found = one.filter((hit, n) => !all.some((other) => other.start <= hit.start && other.end >= hit.end && other.end - other.start > hit.end - hit.start)
        && !one.slice(0, n).some((other) => other.start === hit.start && other.end === hit.end));
      if (found.length > 1) throw new Error(`「${brief(variantsOf(places[index])[0])}」在页面的字里出现 ${found.length} 次，多带几个字，要恰好一次`);
      return found[0] ?? null;
    });
  };
  const must = (place) => {
    const [found] = locateAll([place]);
    if (!found) throw new Error(`页面的字里找不到「${brief(variantsOf(place)[0])}」（可能已经改过，或中间隔着标签）`);
    return found;
  };
  const writing = ({ start, end }, words) => {
    const eol = now.includes('\r\n') ? '\r\n' : '\n';
    const next = escaped(words.replace(/\r\n/g, '\n')).replace(/\n/g, eol);
    return next === now.slice(start, end) ? [] : [{ kind: 'span', start, end, text: next, key: null, prop: '' }];
  };
  /** 按原文换正文里的字：要恰好出现一次，不跨标签。 */
  const replace = (place, words) => {
    if (typeof words !== 'string') throw new Error('replace 的第二个参数要是字符串');
    return give(writing(must(place), words));
  };
  /**
   * 换一组写好的说法：`sets` 里每一项是一处话的几种写法（{ 名字: 说法 } 或数组），`which` 是名字或下标。
   * 现在是哪一种认哪一种，已经是要的那种就不动。哪一种都找不到报错；`skip` 为真时跳过。
   */
  const wording = (sets, which, { skip: skipMissing = false } = {}) => {
    const all = plain(sets) || (Array.isArray(sets) && sets.length > 0 && sets.every((one) => typeof one === 'string')) ? [sets] : sets;
    if (!Array.isArray(all)) throw new Error('wording 的第一个参数是几组说法的数组：[{ 名字: 说法, … }, …]');
    const places = locateAll(all);
    return give(all.flatMap((set_, index) => {
      const wanted = typeof set_ === 'object' && set_ !== null ? set_[which] : undefined;
      if (typeof wanted !== 'string') throw new Error(`这组说法里没有 ${JSON.stringify(which)} 这一种：「${brief(variantsOf(set_)[0])}」`);
      const found = places[index];
      if (!found && !skipMissing) must(set_);
      return found ? writing(found, wanted) : [];
    }));
  };

  // ---- 组合 ----

  /** 把几组改动拼成一组。其中接着另一组算出来的（after），带着那一组。 */
  const merge = (...groups) => {
    const all = groups.flatMap(notesOf);
    const inside = new Set(covers);
    for (const note of all) for (const one of note.covers) inside.add(one);
    // 已经包在别的组里的去掉；什么都没改、又是从最早那份算的，也不用管。
    const rest = all.filter((note) => !inside.has(note) && !(note.edits.length === 0 && note.from === root));
    for (const note of all) inside.add(note);
    if (rest.length === 0) return give([], inside);
    const { from } = rest[0];
    if (!rest.every((note) => note.from === from)) throw new Error('要拼的几组改动不是在同一份页面上算的。先把前面的 merge 起来，再用 kit.after(它) 算后面的');
    if (from === now) return give(rest.flatMap((note) => note.edits), inside);
    // 都是在同一个改过的样子上算的：到那个样子上去拼。
    return htmlKit({ docs: { [PATH]: { text: from } } }, { root, covers: rest[0].covers, notes, lexed, painted }).merge(...rest.map((note) => {
      const writes = [];
      notes.set(writes, note);
      return writes;
    }));
  };
  /** 套上 `writes` 之后的样子上的 kit。它回答的改动带着前面这些。 */
  const after = (writes) => {
    const all = notesOf(writes);
    const note = all.length === 1 ? all[0] : notesOf(merge(writes))[0];
    if (note.from !== now && ![...covers].every((one) => note.covers.has(one))) throw new Error('after 要接着现在这份页面算出来的改动');
    return htmlKit({ docs: { [PATH]: { text: note.to } } }, { root, covers: new Set([...covers, ...note.covers, note]), notes, lexed, painted });
  };
  /** 渐变：`steps` 是按轻重排好的几组改动，按 t（0 到 1）用掉前几成。 */
  const ladder = (steps, t) => {
    merge(...steps);
    return merge(...steps.slice(0, Math.round(clamp(t, 0, 1) * steps.length)));
  };
  /** compute 交回结果时过一遍（sandbox.mjs）：几组改动直接拼成一个数组交回的，按处合并。 */
  const settle = (writes) => (Array.isArray(writes) && writes.length > 1 ? merge(writes) : writes);

  // 装入那一次时限宽（2 秒），拖动时每次只有 250 毫秒：能先做的在这里做掉。
  if (!inherited) for (const rule of table().rules) for (const decl of rule.decls) decl.colors = colorsIn(decl);

  // 认出来的样式和正文（lib/html/pulled.mjs 用；不是给 compute 的方法）。
  return { [Symbol.for('coda.html.parsed')]: table, text, vars, rules, sources, value, number, set, scale, leading, recolor, contrast, readable, legible, replace, wording, merge, after, ladder, clamp, settle };
}
