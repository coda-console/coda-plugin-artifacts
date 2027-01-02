// 判卷用的一套小层叠：每个元素在每种 @media 条件下各样声明定成什么。不经过插件的 kit 和脚本，专用来核对它们改到了哪。
// 只认测试样本里用得到的写法：类型、类、id、属性、后代、子代和紧挨着的兄弟、:root、:is、:where，伪元素和 :hover 另记一栏；不认嵌套和 @layer。
import { pageOf } from '../../plugin/lib/html/page.mjs';

const INHERITED = /^(?:--|color$|font|line-height$|letter-spacing$|text-align$|white-space$)/;
const SIDES = ['top', 'right', 'bottom', 'left'];

/** 在顶层按 mark 切开（括号、引号里的不算）；切开处的字符留在下一段开头时用 keep。 */
function split(text, mark, keep = false) {
  const out = [''];
  let depth = 0;
  let quote = '';
  for (const c of text) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (depth === 0 && mark.test(c)) {
      out.push(keep ? c : '');
      continue;
    }
    out[out.length - 1] += c;
  }
  return out;
}

const declsOf = (body) => split(body, /;/).flatMap((one) => {
  const colon = one.indexOf(':');
  if (colon < 0) return [];
  const raw = one.slice(colon + 1).trim();
  const important = /!\s*important$/i.test(raw);
  return [{ prop: one.slice(0, colon).trim(), value: raw.replace(/\s*!\s*important$/i, ''), important }];
});

/** 简写摊开，好让两种写法比得出谁压谁。 */
function expand({ prop, value, important }) {
  const parts = split(value, /\s/).filter(Boolean);
  const four = () => [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]];
  const make = (names, values) => names.map((name, i) => ({ prop: name, value: values[i], important }));
  if (/var\(/.test(value) && parts.length === 1 && /^(?:padding|margin|gap|border-color)$/.test(prop)) {
    return make(prop === 'gap' ? ['row-gap', 'column-gap'] : SIDES.map((side) => (prop === 'border-color' ? `border-${side}-color` : `${prop}-${side}`)), Array(4).fill(value));
  }
  if (prop === 'padding' || prop === 'margin') return make(SIDES.map((side) => `${prop}-${side}`), four());
  if (prop === 'border-color') return make(SIDES.map((side) => `border-${side}-color`), four());
  if (prop === 'padding-inline') return make(['padding-left', 'padding-right'], [parts[0], parts[1] ?? parts[0]]);
  if (prop === 'gap' || prop === 'grid-gap') return make(['row-gap', 'column-gap'], [parts[0], parts[1] ?? parts[0]]);
  return [{ prop, value, important }];
}

function rulesOf(css, at, out) {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) return;
    const head = css.slice(i, open).replace(/^[^]*;/, '').trim();
    let depth = 1;
    let end = open + 1;
    for (; end < css.length && depth > 0; end += 1) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
    const body = css.slice(open + 1, end - 1);
    if (/^@(?:media|supports)\b/.test(head)) rulesOf(body, [...at, head.replace(/\s+/g, '')], out);
    else if (!head.startsWith('@')) out.push({ sels: split(head, /,/).map((one) => one.trim()), decls: declsOf(body), at });
    i = end;
  }
}

/** 一段复合选择器 → 元素对不对得上和分量。 */
function compound(text, element) {
  const spec = [0, 0, 0];
  const attr = (name) => element.attrs.find(([key]) => key === name)?.[1];
  let rest = text;
  let ok = true;
  while (rest) {
    let found;
    if ((found = /^\*/.exec(rest))) rest = rest.slice(1);
    else if ((found = /^[a-zA-Z][\w-]*/.exec(rest))) [ok, spec[2]] = [ok && element.tag === found[0].toLowerCase(), spec[2] + 1];
    else if ((found = /^#([\w-]+)/.exec(rest))) [ok, spec[0]] = [ok && attr('id') === found[1], spec[0] + 1];
    else if ((found = /^\.([\w-]+)/.exec(rest))) [ok, spec[1]] = [ok && (attr('class') ?? '').split(/\s+/).includes(found[1]), spec[1] + 1];
    else if ((found = /^\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]/.exec(rest))) [ok, spec[1]] = [ok && (found[2] === undefined ? attr(found[1]) !== undefined : attr(found[1]) === found[2]), spec[1] + 1];
    else if ((found = /^:root/.exec(rest))) [ok, spec[1]] = [ok && element.tag === 'html', spec[1] + 1];
    else if ((found = /^:(is|where)\(/.exec(rest))) {
      let depth = 1;
      let end = found[0].length;
      for (; depth > 0; end += 1) depth += rest[end] === '(' ? 1 : rest[end] === ')' ? -1 : 0;
      const each = split(rest.slice(found[0].length, end - 1), /,/).map((one) => matches(one.trim(), element));
      ok = ok && each.some((one) => one.ok);
      if (found[1] === 'is') each.map((one) => one.spec).sort(compare).at(-1).forEach((n, i) => { spec[i] += n; });
      rest = rest.slice(end);
      continue;
    } else throw new Error(`这套层叠不认识的写法：${rest}`);
    rest = rest.slice(found[0].length);
  }
  return { ok, spec };
}
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function matches(selector, element) {
  const parts = split(selector.replace(/\s*([>+])\s*/g, '$1'), /[\s>+]/, true).map((one) => ({ by: /^[>+]/.test(one) ? one[0] : ' ', text: one.replace(/^[\s>+]/, '') })).filter((one) => one.text);
  const last = compound(parts.at(-1).text, element);
  const spec = [...last.spec];
  let ok = last.ok;
  // 从右往左认；分量不管对没对上都要算全。
  const up = (i, from) => {
    if (i < 0) return true;
    const { by } = parts[i + 1];
    if (by === '+') {
      const beside = from.prev && { ...from.prev, parent: from.parent };
      return Boolean(beside) && compound(parts[i].text, beside).ok && up(i - 1, beside);
    }
    for (let one = from.parent; one; one = one.parent) {
      if (compound(parts[i].text, one).ok && up(i - 1, one)) return true;
      if (by === '>') return false;
    }
    return false;
  };
  parts.slice(0, -1).forEach((part) => compound(part.text, element).spec.forEach((n, i) => { spec[i] += n; }));
  return { ok: ok && up(parts.length - 2, element), spec };
}

/**
 * 一份网页 → { elements（pageOf 的，外加一个 <html>）, contexts（'' 和每个 @media 条件）, of(element, context) → { 属性: 值 } }。
 * 伪元素、:hover 的记成「属性|::before」「属性|:hover」。var() 解开，calc 原样。
 */
export function cascade(text) {
  const page = pageOf(text);
  // 紧挨在前面的那个兄弟。
  const last = new Map();
  for (const one of page.elements) {
    one.prev = last.get(one.parent) ?? null;
    last.set(one.parent, one);
  }
  const root = { tag: 'html', attrs: [], parent: null, kids: [], n: -1, start: 0, end: text.length };
  const explicit = page.elements.find(({ tag }) => tag === 'html');
  const elements = [explicit ?? root, ...page.elements.filter((one) => one !== explicit && !['meta', 'style', 'script', 'title', 'head', 'link'].includes(one.tag))];
  const wrapped = new Map();
  const wrap = (one) => {
    if (one === elements[0]) return one;
    if (!wrapped.has(one)) wrapped.set(one, { ...one, parent: one.parent ? wrap(one.parent === explicit ? elements[0] : one.parent) : elements[0] });
    return wrapped.get(one);
  };
  const rules = [];
  for (const style of page.elements.filter(({ tag, endTag }) => tag === 'style' && endTag)) rulesOf(text.slice(style.tagEnd, style.endTag.start).replace(/\/\*[^]*?\*\//g, ''), [], rules);
  const contexts = ['', ...new Set(rules.flatMap(({ at }) => at))];
  const memo = new Map();
  function of(element, context) {
    const one = element === elements[0] ? element : wrap(element);
    const key = `${one.n}|${context}`;
    if (memo.has(key)) return memo.get(key);
    const won = new Map();
    const offer = (name, value, rank) => {
      const had = won.get(name);
      if (!had || rank.map((n, i) => n - had.rank[i]).find((n) => n !== 0) >= 0) won.set(name, { value, rank });
    };
    rules.forEach((rule, order) => {
      if (!rule.at.every((condition) => condition === context)) return;
      for (const selector of rule.sels) {
        const pseudo = /(?:::[\w-]+|:(?:before|after|hover|focus|active))$/.exec(selector)?.[0] ?? '';
        const found = matches(selector.slice(0, selector.length - pseudo.length) || '*', one);
        if (!found.ok) continue;
        rule.decls.flatMap(expand).forEach((decl, i) => offer(pseudo ? `${decl.prop}|${pseudo}` : decl.prop, decl.value, [decl.important ? 1 : 0, 0, ...found.spec, order, i]));
      }
    });
    const style = one.attrs.find(([name]) => name === 'style')?.[1];
    if (style) declsOf(style).flatMap(expand).forEach((decl, i) => offer(decl.prop, decl.value, [decl.important ? 1 : 0, 1, 0, 0, 0, rules.length, i]));
    const above = one.parent ? of(one.parent, context) : {};
    const values = Object.fromEntries(Object.entries(above).filter(([name]) => INHERITED.test(name)));
    for (const [name, { value }] of won) values[name] = value;
    const resolve = (value, seen = 0) => (seen > 8 ? value : value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (said, name, other) => {
      const found = values[name] ?? other;
      return found === undefined ? said : resolve(found, seen + 1);
    }));
    const out = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, resolve(value)]));
    memo.set(key, out);
    return out;
  }
  return { text, elements, contexts, of };
}

// ---- 颜色 ----
const NAMED = { white: '#ffffff', black: '#000000' };
export function rgbOf(value) {
  const found = /#([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(NAMED[value] ?? value ?? '');
  if (!found) return null;
  const hex = found[1].length === 3 ? [...found[1]].map((c) => c + c).join('') : found[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}
const luminance = (value) => rgbOf(value).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
export const lightness = (value) => (Math.max(...rgbOf(value)) + Math.min(...rgbOf(value))) / 2;
export function hue(value) {
  const [r, g, b] = rgbOf(value);
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (high === low) return null;
  const raw = high === r ? (g - b) / (high - low) : high === g ? 2 + (b - r) / (high - low) : 4 + (r - g) / (high - low);
  return (raw * 60 + 360) % 360;
}
export const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
/** 一个元素实际压着的底色：自己或往上头一个写了纯色底的；都没写是白。 */
export function backdrop(page, element, context) {
  for (let one = element; one; one = one.parent) {
    const style = page.of(one, context);
    const found = [style['background-color'], style.background].find((value) => rgbOf(value));
    if (found) return found;
  }
  return '#ffffff';
}
