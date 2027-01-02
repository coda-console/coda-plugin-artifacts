#!/usr/bin/env node
// 整页批量改颜色、改间距（references/asks.md）：node kit.mjs <页面.html> '<kit 的写法>' [--only '原文里恰好出现一次的一小段']
// 写法和面板的 compute 里一样（tweak-panel.md）：kit.recolor、kit.scale、kit.set、kit.vars，几样用 kit.merge(甲, 乙) 合起来。
// 改的是声明写在哪就改哪：样式表里的规则和变量、元素上的 style。打印：头一行是 coda-artifacts_text_write 的 edits，后面是改了哪几条。只算，不写文件。
// --only：只改那一段所在的元素和它里面的。共用的规则不动，给那个元素添一个类，把用得着的规则抄一份只对它里面生效。
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ htmlKit }, { applyWrites }, { applyEdits, findOnce }, { foldsOf, folded }, { heavy }, { pageOf }, { diff }, { TEXT_PATH }] = await Promise.all(
  ['proposal/kits/html.mjs', 'proposal/apply.mjs', 'text/edits.mjs', 'folds.mjs', 'html/folds.mjs', 'html/page.mjs', 'text/diff.mjs', 'formats/text-file.mjs'].map(load),
);

const MOST = 50; // text_write 一次最多几条
const SHOWN = 60;

const kitOf = (text) => htmlKit({ docs: { [TEXT_PATH]: { text } } });
const rulesOf = (text) => kitOf(text).rules();

/** 改了哪几条声明：两份的规则一一对着。[{ rule, n, was, now }]；规则条数对不上（新添了规则）回答 null。 */
function changes(before, after) {
  const [a, b] = [rulesOf(before), rulesOf(after)];
  if (a.length !== b.length) return null;
  return a.flatMap((rule, i) => rule.declarations.flatMap((was, n) => {
    const now = b[i].declarations[n];
    return now && (now.value !== was.value || Boolean(now.important) !== Boolean(was.important)) ? [{ rule, n, was, now }] : [];
  }));
}

// ---- 只改一处 ----

/** 两个属性管不管得着同一样。宁可多抄：一起抬高的几条，多抄一条不改谁压谁。 */
const OTHERS = [/(?:^|-)gap$/, /^(?:font|line-height)$/, /^(?:inset|top|right|bottom|left)(?:-|$)/];
function related(a, b) {
  if (a.startsWith('--') || b.startsWith('--')) return a === b;
  const [x, y] = [a, b].map((prop) => prop.replace(/^-\w+-/, ''));
  return x === 'all' || y === 'all' || x.split('-')[0] === y.split('-')[0] || OTHERS.some((family) => family.test(x) && family.test(y));
}
const animated = (rule) => (rule.at ?? []).some((one) => /^@(?:-\w+-)?keyframes\b/.test(one));
/** 在顶层按 `mark` 切开（括号、引号里的不算）。 */
function split(selector, mark) {
  const out = [''];
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '\\') {
      out[out.length - 1] += c + (selector[(i += 1)] ?? '');
      continue;
    }
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (depth === 0 && mark.test(c)) {
      out.push('');
      continue;
    }
    out[out.length - 1] += c;
  }
  return out;
}
const PSEUDO = /(?:::[\w-]+(?:\([^)]*\))?|:(?:before|after|first-line|first-letter))+$/;
/** 只对 `.name` 和它里面生效的写法：多一个类的分量，几条抄出来的之间谁压谁照旧。 */
const within = (name, one) => {
  const pseudo = PSEUDO.exec(one)?.[0] ?? '';
  const base = one.slice(0, one.length - pseudo.length).trim();
  return `:is(.${name}, .${name} *)${base && !/[\s>+~]$/.test(base) ? `:is(${base})` : base ? `:is(${base} *)` : ''}${pseudo}`;
};
/** 这条选择器有没有可能选中那几个元素里的：最右一截要的标签、类、id 有人带着。说不准的算有。 */
function mayMatch(one, inside) {
  const last = split(one.replace(PSEUDO, '').trim(), /[\s>+~]/).filter(Boolean).at(-1) ?? '';
  if (/^:root\b/i.test(last)) return false; // 这一处在 <html> 里面，碰不着它自己
  if (last === '' || /[(\\]/.test(last)) return true;
  const bare = last.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
  const tag = /^[a-zA-Z][\w-]*/.exec(bare)?.[0]?.toLowerCase();
  const names = [...bare.matchAll(/([.#])([^.#\s]+)/g)];
  return inside.some((element) => {
    const value = (key) => element.attrs.find(([name]) => name === key)?.[1] ?? '';
    const classes = value('class').split(/\s+/);
    return (!tag || element.tag === tag) && names.every(([, kind, name]) => (kind === '.' ? classes.includes(name) : value('id') === name));
  });
}

function only(text, wanted, snippet) {
  const at = findOnce(text, snippet);
  if (at.start === undefined) throw new Error(at.reason === 'ambiguous' ? `--only 那一段出现了 ${at.count} 次，写长一点到只有一处` : '--only 那一段在页面里找不到');
  const page = pageOf(text);
  const one = page.elements.filter((element) => element.start <= at.start && element.end >= at.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
  if (!one || /^(?:html|body|head)$/.test(one.tag)) throw new Error('那一段指的是整页：整页的改法不要带 --only');
  if (/@layer\b/.test(text)) throw new Error('页面用了 @layer，抄出来的规则压不过它：照做法第 2 步自己给这一处添类、写规则');
  const changed = changes(text, wanted);
  if (changed === null) throw new Error('--only 只改已经写着的声明：要添新的，照做法第 2 步自己写');
  const inside = [];
  const walk = (element) => {
    inside.push(element);
    element.kids.forEach(walk);
  };
  walk(one);
  const outside = page.elements.filter((element) => element !== one && element.start <= one.start && element.end >= one.end);

  let name = 'x-only';
  for (let n = 2; text.includes(name); n += 1) name = `x-only${n}`;
  const rules = rulesOf(text);
  const key = (rule, n) => `${JSON.stringify(rule)}\n${n}`;
  const next = new Map(changed.map(({ rule, n, now }) => [key(rule, n), now]));
  const root = (rule) => typeof rule.selector === 'string' && split(rule.selector, /,/).every((each) => /^\s*(?::root|html|body|\*)\s*$/i.test(each));
  // 动画里的步子抄不到一处上：留着不动，打印出来。
  const moving = changed.filter(({ rule }) => animated(rule));
  const sheet = changed.filter(({ rule }) => !rule.element && !animated(rule));
  const refuse = (why) => new Error(`${why}：照做法第 2 步自己给这一处添类、写规则`);
  if (sheet.some(({ rule }) => typeof rule.selector !== 'string')) throw refuse('要改的是嵌套写法里的规则');
  // 页面上定的变量在这一处重定一遍（引着它的变量跟着重定）；别的照原来的次序抄管得着同一样的规则。
  const vars = new Set(sheet.filter(({ rule, was }) => was.prop.startsWith('--') && root(rule)).map(({ was }) => was.prop));
  for (let size = -1; size !== vars.size;) {
    size = vars.size;
    for (const rule of rules) if (root(rule)) for (const { prop, value } of rule.declarations) if (prop.startsWith('--') && [...vars].some((used) => new RegExp(`var\\(\\s*${used}(?![\\w-])`).test(value))) vars.add(prop);
  }
  // 在这一处重定的变量不能盖掉本来管着它的：只认定在整页那一层的。
  const level = (each) => (/^\s*\*/.test(each) ? '*' : /^\s*body/i.test(each) ? 'body' : ':root');
  for (const name of vars) {
    const defined = rules.filter((rule) => rule.declarations.some(({ prop }) => prop === name));
    const global = defined.filter(root);
    if (new Set(global.flatMap((rule) => split(rule.selector, /,/).map(level))).size > 1) throw refuse(`变量 ${name} 在 html、body 几层上各定了一份`);
    const set = (element) => element.attrs.some(([key, value]) => key === 'style' && value.includes(`${name}:`));
    if (outside.some(set) || defined.some((rule) => !rule.element && !root(rule) && (typeof rule.selector !== 'string' || split(rule.selector, /,/).some((each) => mayMatch(each.trim(), outside))))) {
      throw refuse(`变量 ${name} 在它外面的元素上另定过`);
    }
  }
  const props = sheet.filter(({ rule, was }) => !(vars.has(was.prop) && root(rule))).map(({ was }) => was.prop);
  const line = ({ prop, value, important }) => `${prop}: ${value}${important ? ' !important' : ''};`;
  const wrap = (conditions, rule) => (conditions ?? []).reduceRight((body, condition) => `${condition} { ${body} }`, rule);
  const added = [];
  const reached = new Set();
  const write = (rule, selector, declarations) => {
    for (const { n, now } of declarations) if (now) reached.add(key(rule, n));
    added.push(wrap(rule.at, `${selector} { ${declarations.map(({ was, now }) => line(now ?? was)).join(' ')} }`));
  };
  for (const rule of rules) {
    if (rule.element || animated(rule)) continue;
    const declarations = rule.declarations.map((was, n) => ({ was, n, now: next.get(key(rule, n)) }));
    const own = root(rule) ? declarations.filter(({ was }) => vars.has(was.prop)) : [];
    // 不带分量：这一处里面自己另定了同名变量的，照旧听它的。
    if (own.length > 0) write(rule, `:where(.${name})`, own);
    const family = declarations.filter((each) => !own.includes(each) && props.some((prop) => related(each.was.prop, prop)));
    if (family.length === 0) continue;
    if (typeof rule.selector !== 'string') throw refuse('同一样东西另有嵌套写法的规则，抄出来的会压过它');
    const selectors = split(rule.selector, /,/).map((each) => each.trim()).filter((each) => mayMatch(each, inside));
    if (selectors.length > 0) write(rule, selectors.map((each) => within(name, each)).join(', '), family);
  }
  let used = reached.size;
  const missed = sheet.filter(({ rule, n, was }) => !reached.has(key(rule, n)) && !was.prop.startsWith('--') && split(rule.selector, /,/).some((each) => /^\s*(?::root|\*)\s*$/.test(each) || mayMatch(each.trim(), outside)));

  // 元素上写着的 style：只换这一处里面的开始标签。
  const after = pageOf(wanted).elements;
  const tags = inside.flatMap((element) => {
    const [was, now] = [text.slice(element.start, element.tagEnd), wanted.slice(after[element.n].start, after[element.n].tagEnd)];
    return was === now && element !== one ? [] : [{ element, was, now }];
  });
  used += tags.filter(({ was, now }) => was !== now).length;
  if (used === 0) throw new Error('这一处用不到要改的那几条声明：它的样子是别处定的，或者是默认的。照做法第 2 步自己给它添类、写规则');
  const named = (tag) => (/\sclass\s*=\s*(["'])/i.test(tag) ? tag.replace(/(\sclass\s*=\s*)(["'])(.*?)\2/i, (_, head, quote, value) => `${head}${quote}${value} ${name}${quote}`)
    : /\sclass\s*=/i.test(tag) ? tag.replace(/(\sclass\s*=\s*)([^\s>]+)/i, `$1"$2 ${name}"`) : tag.replace(/^<[^\s/>]+/, `$& class="${name}"`));
  const edits = tags.map(({ element, now }) => ({ start: element.start, end: element.tagEnd, text: element === one ? named(now) : now }));
  if (added.length > 0) {
    const style = page.elements.filter(({ tag, endTag, attrs }) => tag === 'style' && endTag && !attrs.some(([key]) => key === 'media')).at(-1);
    const block = added.map((rule) => `  ${rule}\n`).join('');
    const head = page.elements.find(({ tag, endTag }) => tag === 'head' && endTag);
    const spot = style ? style.endTag.start : head ? head.endTag.start : text.length;
    edits.push({ start: spot, end: spot, text: style ? block : `<style>\n${block}</style>\n` });
  } else if (!edits.some(({ start }) => start === one.start)) edits.push({ start: one.start, end: one.tagEnd, text: named(text.slice(one.start, one.tagEnd)) });
  let out = text;
  for (const { start, end, text: put } of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, start) + put + out.slice(end);
  const where = `只改 <${one.tag}>（第 ${text.slice(0, one.start).split('\n').length} 行）里面：给它添了类 ${name}，样式表末尾添了 ${added.length} 条只对它生效的规则`;
  const listed = (all) => all.map(({ rule, was, now }) => `\n  ${rule.selector} ${was.prop}: ${was.value} → ${now.value}`).join('');
  const left = listed(missed);
  const still = moving.length > 0 ? `\n动画里的步子没动：${listed(moving)}` : '';
  return { text: out, said: (left ? `${where}\n下面几条写在它外面的元素上，没有带进来；这一处也要的话，自己给 .${name} 补上：${left}` : where) + still };
}

// ---- 写成 edits ----

/** 两份之间的改动写成 text_write 的 edits：old 在原文里恰好一处、互不重叠、最多五十条；大段内嵌内容照读到的占位写。 */
function editsOf(before, after) {
  const pieces = (text) => text.split(/(?<=[;{}>\n])|(?=<)/);
  const [a, b] = [pieces(before), pieces(after)];
  const starts = (list) => list.reduce((all, one) => [...all, all.at(-1) + one.length], [0]);
  const [at, to] = [starts(a), starts(b)];
  const raw = diff(a, b).map(({ as, ae, bs, be }) => ({ start: at[as], end: at[ae], text: after.slice(to[bs], to[be]) }));
  const folds = foldsOf(before, heavy);
  const once = ({ start, end }) => end > start && before.indexOf(before.slice(start, end)) === start && before.indexOf(before.slice(start, end), start + 1) < 0;
  /** 往两头长到只有一处，不从占位中间切开。 */
  function widen(group) {
    let { start, end } = group;
    for (;;) {
      for (const fold of folds) if (fold.start < end && fold.end > start) [start, end] = [Math.min(start, fold.start), Math.max(end, fold.end)];
      if (once({ start, end }) || (start === 0 && end === before.length)) return { start, end };
      start = at.findLast((one) => one < start) ?? 0;
      end = at.find((one) => one > end) ?? before.length;
    }
  }
  const joined = (groups) => groups.reduce((out, next) => {
    const last = out.at(-1);
    if (last && next.start <= last.end) out[out.length - 1] = widen({ start: last.start, end: Math.max(last.end, next.end) });
    else out.push(next);
    return out.length > 1 && out.at(-1).start <= out.at(-2).end ? joined(out) : out;
  }, []);
  let groups = joined(raw.map(widen));
  while (groups.length > MOST) {
    let near = 1;
    for (let i = 2; i < groups.length; i += 1) if (groups[i].start - groups[i - 1].end < groups[near].start - groups[near - 1].end) near = i;
    groups = joined([...groups.slice(0, near - 1), widen({ start: groups[near - 1].start, end: groups[near].end }), ...groups.slice(near + 1)]);
  }
  const whole = groups.map(({ start, end }) => {
    let next = before.slice(start, end);
    for (const change of raw.filter((one) => one.start >= start && one.end <= end).reverse()) next = next.slice(0, change.start - start) + change.text + next.slice(change.end - start);
    return { start, end, next };
  });
  // 交出去以前照写工具的换法换一遍，对不上就不给。
  const check = applyEdits(before, whole.map(({ start, end, next }) => ({ old: before.slice(start, end), new: next })));
  if (!check.ok || check.text !== after) throw new Error('算出来的改动拼不回去（页面里有拆不开的重复）：改用 content 整份写');
  return whole.map(({ start, end, next }) => ({
    old: folded(before, folds, start, end),
    new: folds.reduce((out, fold) => out.split(before.slice(fold.start, fold.end)).join(fold.mark), next),
  }));
}

// ---- 跑 ----

const args = process.argv.slice(2);
const flag = args.indexOf('--only');
const snippet = flag < 0 ? null : args.splice(flag, 2)[1];
const [file, code, ...more] = args;
try {
  if (!code || more.length > 0 || snippet === undefined) throw new Error("用法：node kit.mjs <页面.html> 'kit.scale([\"padding\", \"gap\"], 1.2)' [--only '原文里的一小段']，写法整个用单引号括起来");
  const text = await readFile(file, 'utf8');
  const kit = kitOf(text);
  const writes = kit.settle(new Function('kit', `'use strict'; return (${code}\n);`)(kit));
  if (!Array.isArray(writes)) throw new Error('写法要回一组改动：kit.recolor、kit.scale 这些，几样用 kit.merge(甲, 乙) 合起来');
  const { changed, problems } = applyWrites(new Map([[TEXT_PATH, { text }]]), writes, { isPath: (path) => path === TEXT_PATH });
  if (problems.length > 0) throw new Error(problems.map(({ message }) => message).join('；'));
  const wanted = changed.get(TEXT_PATH)?.text ?? text;
  const result = wanted === text ? { text } : snippet === null ? { text: wanted } : only(text, wanted, snippet);
  if (result.text === text) console.log('和现在的样子一样，没有要写的');
  else {
    console.log(JSON.stringify(editsOf(text, result.text)));
    if (result.said) console.log(result.said);
    else {
      const all = changes(text, wanted) ?? [];
      for (const { rule, was, now } of all.slice(0, SHOWN)) console.log(`  ${[...(rule.at ?? []), rule.element ?? [rule.selector].flat().join(' ▸ ')].join(' ')} ${was.prop}: ${was.value} → ${now.value}`);
      if (all.length > SHOWN) console.log(`  …还有 ${all.length - SHOWN} 条`);
      if (all.length === 0) console.log('  添了新规则（kit.set 带 create）');
    }
  }
} catch (error) {
  console.error(`出错：${error.message}`);
  process.exitCode = 1;
}
