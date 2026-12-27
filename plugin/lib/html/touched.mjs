// 从一份网页换到另一份，动到的是画面上哪几样：给调整面板描边用。纯函数，不引 node: 模块。
//
// 选择器选中了谁只有画面知道，这里只说「去问哪几条」：[{ s: 选择器, m?: [@media 的条件……], in?: [选择器……] }]，`in` 是得在它们哪一个里面。
// 框里照着找的是 vendor/open-artifacts/packages/editor-kit/src/frame/inside-tune.ts。
// - 改了字、属性：就是那个元素，写成 `[data-coda-n="几"]`。
// - 改了一条声明：它选中的元素。改的是变量：用到它的那些声明选中的、又在它管的那一片里的；没有谁用，才算它自己选中的。
// - 改了 @keyframes 里的：用这个动画的。
// - 悬停、按下这类状态和 ::before 这类画出来的，算在元素自己身上。
import { compare } from './compare.mjs';
import { patchOf } from './patch.mjs';
import { STAMP } from './stamp.mjs';
import { sourcesOf } from './why.mjs';

const numbered = (n) => `[${STAMP}="${n}"]`;

/** 不看状态的选择器；去掉以后什么都不剩的（`::selection`）是空的。 */
function still(selector) {
  return selector
    .replace(/::[\w-]+(?:\([^()]*\))?|:(?:before|after|first-line|first-letter)\b/g, '')
    .replace(/:(?:not|is|where)\(\s*:(?:hover|active|focus|focus-visible|focus-within|visited|target)\s*\)/g, '')
    .replace(/:(?:hover|active|focus|focus-visible|focus-within|visited|target)(?![\w-])/g, '')
    .replace(/([>+~])\s*(?=,|$)/g, '$1 *')
    .trim();
}

/** 最外面一层的逗号切开。 */
function split(list) {
  const out = [''];
  let deep = 0;
  for (const c of list) {
    if (c === '(' || c === '[') deep += 1;
    else if (c === ')' || c === ']') deep -= 1;
    if (c === ',' && deep === 0) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((one) => one.trim()).filter(Boolean);
}

/** 一层套一层的规则写成一个选择器。 */
function flatten(rule) {
  return rule.reduce((outer, layer) => {
    const around = `:is(${outer})`;
    return outer === '' ? layer : split(layer).map((one) => (one.includes('&') ? one.replaceAll('&', around) : `${around} ${one}`)).join(',');
  }, '');
}

/** 一条声明选中的：`on` 是写在第几个标签上，写在 <style> 里的没有。 */
function pickOf({ decl, on }) {
  if (on !== undefined) return [{ s: numbered(on) }];
  const m = decl.at.flatMap((one) => /^@media\s+(.+)$/is.exec(one)?.[1] ?? []);
  const s = split(flatten(decl.rule)).map(still).filter(Boolean).join(',');
  return s ? [{ s, ...(m.length > 0 ? { m } : {}) }] : [];
}

const all = ({ sheets, tags }) => [...[...sheets.values()].flatMap(({ decls }) => decls.map((decl) => ({ decl }))), ...[...tags].flatMap(([on, { decls }]) => decls.map((decl) => ({ decl, on })))];
const usesOf = (value) => [...value.matchAll(/var\(\s*(--[^\s,)]+)/g)].map(([, name]) => name);

/** 一条变了的声明，落在画面上的是哪几条。 */
function landing(one, list) {
  const { decl } = one;
  const frames = decl.at.map((at) => /^@(?:-webkit-)?keyframes\s+["']?([^\s"']+)/i.exec(at)?.[1]).find(Boolean);
  if (frames) return list.filter(({ decl: { prop, value } }) => /^(?:-webkit-)?animation(?:-name)?$/.test(prop) && value.split(/[\s,"']+/).includes(frames)).flatMap(pickOf);
  if (!decl.prop.startsWith('--')) return pickOf(one);
  const names = new Set([decl.prop]);
  for (let more = true; more;) {
    more = false;
    for (const { decl: other } of list) {
      if (!other.prop.startsWith('--') || names.has(other.prop) || !usesOf(other.value).some((name) => names.has(name))) continue;
      names.add(other.prop);
      more = true;
    }
  }
  const users = list.filter(({ decl: other }) => !other.prop.startsWith('--') && usesOf(other.value).some((name) => names.has(name)));
  const within = pickOf(one).map(({ s }) => s);
  return users.length > 0 ? users.flatMap(pickOf).map((pick) => ({ ...pick, in: within })) : pickOf(one);
}

/** 两串声明里不一样的，两边的都要；只换了先后的不算。 */
function apart(before, after) {
  const key = ({ rule, at, prop }) => JSON.stringify([rule, at, prop]);
  const same = (a, b) => a.value === b.value && a.important === b.important;
  const left = Map.groupBy(before, key);
  const [gone, come] = [[], []];
  for (const decl of after) {
    const was = left.get(key(decl))?.shift();
    if (!was || !same(was, decl)) come.push(decl);
    if (was && !same(was, decl)) gone.push(was);
  }
  return { gone: [...gone, ...[...left.values()].flat()], come };
}

/** 从 `before` 换到 `afters` 里的随便哪一份，要问的几条；一样的只问一回。编号照 `before` 的。 */
export function touched(before, afters) {
  const picks = new Map();
  const add = (list) => { for (const one of list) picks.set(JSON.stringify(one), one); };
  let old = null;
  for (const after of new Set(afters)) {
    const changes = patchOf(before, after);
    // 换不了现成画面的：说得出原来的哪几样变了，就描那几样。
    if (!changes) {
      add(compare(before, after).parts.map((n) => ({ s: numbered(n) })));
      continue;
    }
    let now = null;
    for (const { n, tag, name } of changes) {
      const part = tag === 'style' && name === undefined ? 'sheets' : name === 'style' ? 'tags' : null;
      if (!part) {
        add([{ s: numbered(n) }]);
        continue;
      }
      now ??= sourcesOf(after);
      const [was, is] = [(old ??= sourcesOf(before)), now];
      const on = part === 'tags' ? n : undefined;
      const { gone, come } = apart(was[part].get(n)?.decls ?? [], is[part].get(n)?.decls ?? []);
      for (const [decls, sources] of [[gone, was], [come, is]]) {
        if (decls.length === 0) continue;
        const list = all(sources);
        for (const decl of decls) add(landing({ decl, ...(on === undefined ? {} : { on }) }, list));
      }
    }
  }
  return [...picks.values()];
}
