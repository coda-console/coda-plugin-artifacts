// 网页上一样东西的样子由哪条声明决定：源码这一侧。框里那一段（editor-kit/src/frame/inside-why.ts）只说「第几个 <style> 的第几条规则、哪个属性」，
// 这里换成第几行、原文、改的时候用的地址，再写成几句话。纯函数，不引 node: 模块；要浏览器的只有 parseMarked。
//
// 怎么对上：向 htmlKit 要每条声明的位置，在每条前面插一个记号 `--coda-<第几条>:;`，让浏览器解析插了记号的样式，看每个属性前面最近的是哪个记号。
// 写坏的、写重的、简写拆成什么，都由浏览器说。important 的记号也写成 important：浏览器把 important 的排在一起，不这样就隔开了。
import { oneLine } from '../text.mjs';
import { htmlKit } from '../proposal/kits/html.mjs';
import { anchorOf } from './anchor.mjs';
import { MAX_LOOK } from './look.mjs';
import { lineOf, pageOf } from './page.mjs';

/** 写成话的几样。 */
export const LOOK_PROPS = Object.freeze(['color', 'background-color', 'background-image', 'font-size']);
const MAX_RAWS = 500;

const marked = (text, from, to, decls) => {
  let out = '';
  let at = from;
  decls.forEach((one, k) => {
    out += `${text.slice(at, one.start)}--coda-${k}:${one.important ? '!important' : ''};`;
    at = one.start;
  });
  return out + text.slice(at, to);
};

/** 一份网页里的每条声明在哪。`sheets`：<style> 的编号 → { decls, css（插了记号的）}；`tags`：标签的编号 → 同样两样，css 包成一条规则。 */
export function sourcesOf(text) {
  const page = pageOf(text);
  const { elements } = page;
  const all = htmlKit({ docs: { 'text/body': { text } } }).sources();
  const sheets = new Map();
  let next = 0; // 两边都按先后，各走一遍
  const loose = all.filter(({ inline }) => !inline);
  for (const one of elements) {
    if (one.tag !== 'style') continue;
    const to = one.endTag?.start ?? one.end;
    while (loose[next]?.start < one.tagEnd) next += 1;
    const from = next;
    while (loose[next]?.start < to) next += 1;
    const decls = loose.slice(from, next);
    sheets.set(one.n, { decls, css: marked(text, one.tagEnd, to, decls) });
  }
  const tags = new Map();
  let n = 0;
  for (const one of all) {
    if (!one.inline) continue;
    while (elements[n + 1]?.start <= one.start) n += 1;
    (tags.get(n) ?? tags.set(n, { decls: [] }).get(n)).decls.push(one);
  }
  // 属性里可能有实体，不能照原文切：一条一条重写出来，先后不变
  for (const one of tags.values()) one.css = `x{${one.decls.map((decl, k) => `--coda-${k}:${decl.important ? '!important' : ''};${decl.prop}:${decl.value}${decl.important ? '!important' : ''};`).join('')}}`;
  return { text, page, sheets, tags };
}

/**
 * 让浏览器解析一份插了记号的样式（不挂出来）。回答 规则在哪（`0.2.1`，不数 @import）→ { selector, of: 属性 → 第几条声明, value: 属性 → 浏览器读出来的值 }。
 * `make`：测试在没有浏览器的地方换掉。
 */
export function parseMarked(css, make = () => new CSSStyleSheet()) {
  const sheet = make();
  sheet.replaceSync(css);
  const out = new Map();
  const go = (rules, path) => {
    let next = 0;
    for (const rule of rules) {
      const kind = rule.constructor.name;
      if (kind === 'CSSImportRule') continue;
      const here = [...path, next];
      next += 1;
      if (rule.style && kind !== 'CSSKeyframeRule') {
        const [of, value] = [new Map(), new Map()];
        let k = null;
        for (const prop of rule.style) {
          const mark = /^--coda-(\d+)$/.exec(prop);
          if (mark) k = Number(mark[1]);
          else {
            of.set(prop, k);
            value.set(prop, rule.style.getPropertyValue(prop));
          }
        }
        out.set(here.join('.'), { selector: rule.selectorText ?? null, of, value });
      }
      if (rule.cssRules && kind !== 'CSSKeyframesRule') go(rule.cssRules, here);
    }
  };
  go(sheet.cssRules, []);
  return out;
}

/** 一份网页准备好了能问：`raw` 是问的时候带进去的（浏览器读不出原文、又用了变量的几条）；`explain(框里的回答)` 换成源码里的说法。 */
export function askAbout(text, parse = parseMarked) {
  const sources = sourcesOf(text);
  const { page, sheets, tags } = sources;
  const parsed = new Map([...sheets].map(([n, { css }]) => [n, parse(css)]));
  const raw = [];
  for (const [n, rules] of parsed) for (const [path, { of, value }] of rules) for (const [prop, k] of of) {
    const decl = k !== null && value.get(prop) === '' ? sheets.get(n).decls[k] : null;
    if (decl?.value.includes('var(') && raw.length < MAX_RAWS) raw.push([[n, path.split('.').map(Number)], prop, decl.prop, decl.value]);
  }
  const line = (position) => lineOf(page, position);
  const more = (source) => ({ ...(source.reach ? { reach: source.reach } : {}), ...(source.when ? { when: source.when } : {}) });
  const written = (decl, source) => ({
    at: 'style', line: line(decl.start), prop: decl.prop, value: decl.value, css: `${decl.prop}: ${decl.value}${decl.important ? ' !important' : ''}`, ...more(source),
  });
  /** 对不上源码的：脚本写的，或脚本改过的。 */
  const scripted = (source) => ({ at: 'script', ...(source.selector ? { selector: source.selector } : {}), prop: source.prop, value: source.value, css: `${source.prop}: ${source.value}`, ...more(source) });
  function spot(source) {
    if (source === null) return null;
    const { prop, value, selector } = source;
    if (source.in === 'sheet') {
      const [n, path] = source.rule;
      const sheet = sheets.get(n);
      const rule = parsed.get(n)?.get(path.join('.'));
      const [name, its] = source.long;
      if (!sheet || !rule || (selector !== undefined && rule.selector !== selector) || rule.value.get(name) !== its) return scripted(source);
      const decl = sheet.decls[rule.of.get(name)];
      // 不当样式扫的那几种（<template> 里的）：只说得出是哪个 <style>
      if (!decl) return { ...scripted(source), at: 'style', line: line(page.elements[n].start) };
      return { ...written(decl, source), selector: decl.rule.join(' ▸ '), address: { path: 'text/body', rule: decl.rule, at: decl.at, prop: decl.prop } };
    }
    if (source.in === 'file') return { ...scripted(source), at: 'file', file: source.href ?? '' };
    const on = page.elements[source.n];
    if (source.in === 'attr') return on ? { at: 'attr', line: line(on.start), prop, value, css: `${prop}="${value}"`, ...more(source) } : scripted(source);
    if (source.in !== 'tag' || !on || on.attrs.find(([name]) => name === 'style')?.[1] !== source.whole) return scripted(source);
    const tag = tags.get(source.n);
    const decl = tag?.decls[parse(tag.css).get('0')?.of.get(source.long[0])];
    if (!decl) return { ...scripted(source), at: 'tag', line: line(on.start) };
    return { ...written(decl, source), at: 'tag', address: { path: 'text/body', element: anchorOf(text, on.n), prop: decl.prop } };
  }
  const later = (list) => list.map((one) => ({ when: one.when, by: spot(one.by) }));
  const used = (one) => ({ name: one.name, value: one.value, by: spot(one.by), later: later(one.later), vars: one.vars.map(used) });
  const shaky = (list) => list.some((one) => one.by?.at === 'script' || shaky(one.vars));
  /** 每样一条：{ prop, now, sure（exact、likely、guess）, by（null 是浏览器自己的）, up, vars, later, … }，其余几项照 inside-talk.ts 的 Found。 */
  const explain = ({ found, unread }) => found?.map(({ by, vars, later: then, rest, failed, tested, unsure, ...its }) => {
    const [from, names] = [spot(by), vars.map(used)];
    const sure = unread.length > 0 || unsure || its.moving || from?.at === 'script' || shaky(names) ? 'guess' : tested ? 'likely' : 'exact';
    return { ...its, sure, by: from, vars: names, later: later(then), ...(rest === undefined ? {} : { rest: spot(rest) }), ...(failed ? { failed: spot(failed) } : {}) };
  }) ?? null;
  return { raw, explain };
}

/* ---- 写成话 ---- */

const quote = (text, most = 60) => `「${oneLine(text, most)}」`;
/** 算出来的颜色说成人写的样子。 */
export function colorWords(value) {
  const [, r, g, b, a] = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value) ?? [];
  if (r === undefined) return oneLine(value, 40);
  if (a === '0') return '透明';
  const hex = `#${[r, g, b].map((one) => Number(one).toString(16).padStart(2, '0')).join('')}`;
  return a === undefined ? hex : `${hex}（${Math.round(Number(a) * 100)}% 不透明）`;
}
const place = (spot) => ({
  style: () => `第 ${spot.line} 行${quote(spot.selector ?? 'style')}的`,
  tag: () => `第 ${spot.line} 行标签上写的`,
  attr: () => `第 ${spot.line} 行标签上的`,
  file: () => `另一份文件${quote(spot.file, 80)}里${quote(spot.selector ?? '')}的`,
  script: () => `脚本写的${spot.selector ? `${quote(spot.selector)}的` : ''}`,
})[spot.at]();
const whole = (spot) => place(spot) + quote(spot.css);
/** `up`：那条写在外面第几层上。写在外面的，动的是外面那一整块，不能说成只动这一处。 */
function moves({ reach }, up, full) {
  if (!reach || reach.blocks === 0) return '';
  if (reach.blocks === 1) return up > 0 ? '，改它那一整块都跟着变' : '，只动这一处';
  const names = full && reach.names.length > 0 ? `（${reach.names.map((name) => oneLine(name, 12)).join('、')}${reach.blocks > reach.names.length ? '…' : ''}）` : reach.seen < reach.blocks ? `（现在看得见 ${reach.seen} 处）` : '';
  return `，改它动 ${reach.blocks} 处${names}`;
}
const NAMES = { color: '字色', 'background-color': '底色', 'background-image': '底图', 'font-size': '字号' };
const HOVER = ':hover';

/** 几句话，一行，不超过 MAX_LOOK 字；没什么可说的是空串。`facts`：explain 的回答；`unread`：读不到的样式表。放不下时依次不要名字、变量、带动几处。 */
export function lookWords(facts, unread = []) {
  const say = (level) => {
    const out = [];
    for (const fact of facts) {
      const { prop, by, up, vars, failed } = fact;
      if (!(prop in NAMES) || (prop === 'background-image' && fact.now === 'none')) continue;
      const now = prop === 'background-image' ? '' : ` ${/color/.test(prop) ? colorWords(fact.now) : oneLine(fact.now, 20)}`;
      let text = NAMES[prop] + now;
      const parts = [];
      if (failed) parts.push(`${whole(failed)}代进去不成立，没算数`);
      if (by === null) parts.push(prop === 'background-color' ? '没有写' : '没有写，是浏览器自己的');
      else {
        parts.push(`${up > 0 ? `跟着外面第 ${up} 层：` : ''}${whole(by)}${level < 3 ? moves(by, up, level < 1) : ''}`);
        if (fact.loose) parts.push('写的是跟着外面，外面没有写');
        if (fact.rest !== undefined) parts.push(`这是${by.when?.includes(HOVER) ? '鼠标指着它' : '它正在用'}时的样子，平时${fact.rest ? `是${whole(fact.rest)}` : '没有另写'}`);
        if (level < 2) for (const one of vars.slice(0, 2)) parts.push(one.by ? `${oneLine(one.name, 40)} 在${whole(one.by)}${moves(one.by, up, false)}` : `${oneLine(one.name, 40)} 没有定义`);
      }
      if (fact.moving) parts.push('动画还没停，这个数是猜的');
      else if (fact.sure !== 'exact' && unread.length === 0) parts.push(fact.sure === 'likely' ? '推的' : '猜的');
      text += `：${parts.join('；')}`;
      out.push(text);
    }
    const hover = facts.filter(({ prop }) => prop in NAMES).flatMap(({ prop, later }) => {
      const last = later.filter(({ when }) => when.every((one) => one === HOVER)).at(-1);
      return last ? [`${NAMES[prop]}换成${whole(last.by)}`] : [];
    });
    if (hover.length > 0) out.push(`鼠标指着时：${hover.join('；')}`);
    if (unread.length > 0) out.push(`有样式表读不到（${unread.slice(0, 3).map((one) => oneLine(one, 60)).join('、')}），上面的是猜的`);
    return out.length > 0 ? `${out.join('。')}。` : '';
  };
  for (let level = 0; level < 4; level += 1) {
    const text = say(level);
    if (text.length <= MAX_LOOK) return text;
  }
  return oneLine(say(3), MAX_LOOK);
}
