// 已修改（Coda Artifacts）：新增文件。问到才送进框的那一段：一样东西现在的样子由哪条声明决定、改那条会带动几处。见 vendor/open-artifacts/CHANGES.md。
/**
 * 走一遍活着的样式表：谁配得上、谁赢、继承自谁、变量在哪定的。浏览器不直接说谁赢，层叠的次序是这里照规范排的。
 * 回答里只有「哪张表的第几条规则、哪个属性、写的什么值」，行号和原文由外面照源码认（`plugin/lib/html/why.mjs`）。
 *
 * - 平时不在网页里：`inside.ts` 问到时才让它跑一次，算出来是 {@link why}，那一次运行里留着用。
 * - 外面的样式表直接读不到，照网页正用着的那个地址、不带凭据另取一份来读，一次运行里一个地址只取一次；取不到就在 `unread` 里说。
 *   外面的表自己又引了别的：浏览器读另取的那一份时会顺带把里面的也取一次，那一次读不到内容，所以里面的每张一共多取两次。
 * - 有几样要「放上去看」：放在一个封闭的影子根里，答完就撤掉。
 * - 不答的：封闭的影子树、`::before`、`::after`。
 */
import type { Found, InsideHears, InsideSays, Later, Source, UsedVar } from './inside-talk.ts';
import { attr, create, drop, getter, insertBefore, firstChild, isConnected, isElement, later as wait, listen, localName, matches, method, now as clock, outer, parentNode, root, shadowOf, styleOf, unlisten, visible, within } from './inside-dom.ts';

const slotOf = getter(Element, 'assignedSlot');
const spaceOf = getter(Element, 'namespaceURI');
const treeOf = method(Node, 'getRootNode') as (node: Node) => Document | ShadowRoot;
const movesOf = method(Element, 'getAnimations');
const inlineOf = (el: Element): CSSStyleDeclaration | null => (el instanceof HTMLElement ? htmlStyle(el) : el instanceof SVGElement ? svgStyle(el) : null);
const htmlStyle = getter(HTMLElement, 'style');
const svgStyle = getter(SVGElement, 'style');

/** 另取一份样式表最多等多久、一次问话里数「带动几处」最多花多久（从头一次数的时候算起），毫秒。 */
const FETCH_MS = 2000;
const COUNT_MS = 300;
const SVG = 'http://www.w3.org/2000/svg';

const words = (text: string): string[] => text.split(' ');
const STATE = ':(?:hover|active|focus-visible|focus-within|focus)(?![\\w-])';
const STATES = new RegExp(STATE, 'g');
const NOT_STATE = new RegExp(`:not\\(${STATE}\\)`, 'g');
const PSEUDO = /::[\w-]+(?:\([^)]*\))?|:(?:before|after|first-line|first-letter)(?![\w-])/;
const INHERITED = new Set(words('color font-size font-weight font-family font-style font-variant-caps line-height letter-spacing word-spacing text-align text-transform text-indent white-space white-space-collapse text-wrap-mode visibility cursor list-style-type list-style-position list-style-image direction fill stroke stroke-width fill-opacity stroke-opacity text-anchor'));
const SHORTS = words('font padding margin border border-top border-right border-bottom border-left border-color border-width border-style background border-radius gap flex inset place-items place-content grid-template grid list-style text-decoration overflow white-space all padding-inline padding-block margin-inline margin-block border-inline border-block outline transition animation flex-flow');
/** 横排、从左往右时，`margin-left` 也可能写成 `margin-inline-start`。 */
const LOGICAL: Record<string, string> = { width: 'inline-size', height: 'block-size' };
for (const [side, flow] of [['left', 'inline-start'], ['right', 'inline-end'], ['top', 'block-start'], ['bottom', 'block-end']] as const) {
  for (const box of ['margin', 'padding']) LOGICAL[`${box}-${side}`] = `${box}-${flow}`;
  for (const what of ['width', 'style', 'color']) LOGICAL[`border-${side}-${what}`] = `border-${flow}-${what}`;
}
const PHYSICAL = Object.fromEntries(Object.entries(LOGICAL).map(([side, flow]) => [flow, side]));
/** 不是样式、却定样子的几个老属性：属性 → 管着什么、写在哪些标签上才算。 */
const HINTS: Record<string, [prop: string, tags: string]> = {
  bgcolor: ['background-color', 'body,table,thead,tbody,tfoot,tr,td,th'], background: ['background-image', 'body,table,thead,tbody,tfoot,tr,td,th'],
  text: ['color', 'body'], color: ['color', 'font'], size: ['font-size', 'font'], face: ['font-family', 'font'],
};
/** 浏览器自己给这种标签定了的，靠它认：外面一层设成这些少见的值，看传不传得进去。 */
const RARE: Record<string, string> = {
  color: 'rgb(1, 2, 3)', 'font-size': '13.5px', 'font-weight': '350', 'font-family': 'zzz', 'font-style': 'oblique 7deg', 'line-height': '33px', 'letter-spacing': '3px', 'word-spacing': '3px', 'text-align': 'end',
  'text-transform': 'capitalize', 'text-indent': '7px', 'white-space-collapse': 'break-spaces', cursor: 'crosshair', visibility: 'hidden', 'list-style-type': 'square', fill: 'rgb(1, 2, 3)', stroke: 'rgb(1, 2, 3)',
};

type Weight = [ids: number, classes: number, tags: number];
/** 一条选择器里逗号隔开的一段。`bare`：去掉 `:hover` 这类状态以后的。 */
interface Part { sel: string; pseudo: string; states: string[]; bare: string; weight: Weight }
/** 一层条件。`on`：现在成不成立，`null` 是浏览器不告诉。 */
interface Condition { text: string; on: boolean | null; scope?: [string | null, string | null] }
interface From { kind: 'style' | 'link' | 'adopted'; n: number; href: string | null; again?: boolean }
/** 一条规则。 */
interface Entry { style: CSSStyleDeclaration; parts: Part[]; props: Map<string, number>; conds: Condition[]; layer: string[]; from: From; path: number[]; own: string | null; order: number; tree: Document | ShadowRoot }
interface Hit { entry: Entry; weight: Weight; when: string[]; unsure: boolean }
/** 一条声明落在一样东西上。`entry` 是 `null`：写在它自己的 `style` 里。 */
interface Decl { entry: Entry | null; el: Element; name: string; at: number; weight: Weight; important: boolean; when: string[]; unsure: boolean; tested?: boolean }
interface Scope { tree: Document | ShadowRoot; entries: Entry[]; naming: Map<string, Entry[]>; rank(layer: string[]): number[] }
/** 说了算的那条，写在往外第几层上。`hint` 是标签的属性。两样都没有：浏览器自己的。`on` 是找到哪里为止。 */
interface Origin { on: Element; up: number; decl?: Decl; hint?: string; loose?: true; failed?: Decl }
interface Context { path: number[]; layer: string[]; conds: Condition[]; parent: string[] | null; from: From; base: string }

/* ---- 选择器 ---- */

/** 按最外层的逗号拆开；引号、括号里的不算。 */
function split(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '\\') i += 1;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(text.slice(from).trim());
  return out;
}
/** `from` 是左括号的下一个字，回答配对的右括号在哪。 */
function closing(text: string, from: number, open = '(', close = ')'): number {
  let depth = 1;
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '\\') i += 1;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === open) depth += 1;
    else if (c === close && (depth -= 1) === 0) return i;
  }
  return text.length;
}
const heavier = (a: Weight, b: Weight): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const heaviest = (list: Weight[]): Weight => list.sort(heavier).at(-1) ?? [0, 0, 0];
const weights = new Map<string, Weight>();
/** 特异性。只拆浏览器整理过的选择器。 */
function weigh(sel: string): Weight {
  const known = weights.get(sel);
  if (known) return known;
  const sum: Weight = [0, 0, 0];
  const add = (more: Weight): void => more.forEach((n, i) => { sum[i]! += n; });
  const name = /(?:\\.|[\w-]|[^\x00-\x7f])*/y;
  let i = 0;
  const word = (): string => {
    name.lastIndex = i;
    const got = name.exec(sel)![0];
    i += got.length;
    return got;
  };
  const args = (): string | null => {
    if (sel[i] !== '(') return null;
    const from = i + 1;
    const to = closing(sel, from);
    i = to + 1;
    return sel.slice(from, to);
  };
  while (i < sel.length) {
    const c = sel[i]!;
    if (c === '#' || c === '.') {
      i += 1;
      word();
      sum[c === '#' ? 0 : 1] += 1;
    } else if (c === '[') {
      i = closing(sel, i + 1, '[', ']') + 1;
      sum[1] += 1;
    } else if (c === ':' && sel[i + 1] === ':') {
      i += 2;
      word();
      args();
      sum[2] += 1;
    } else if (c === ':') {
      i += 1;
      const its = word();
      const inner = args();
      if (its === 'where') continue;
      if (['is', 'not', 'has', 'matches', '-webkit-any'].includes(its)) add(heaviest(split(inner ?? '').map(weigh)));
      else {
        sum[1] += 1;
        const of = its.startsWith('nth-') ? / of (.+)$/.exec(inner ?? '')?.[1] : its === 'host' ? inner : null;
        if (of) add(heaviest(split(of).map(weigh)));
      }
    } else if (/[\w\\-]|[^\x00-\x7f]/.test(c)) {
      word();
      sum[2] += 1;
    } else i += 1;
  }
  weights.set(sel, sum);
  return sum;
}
const parts = new Map<string, Part>();
function partOf(sel: string): Part {
  let part = parts.get(sel);
  if (!part) {
    const states = [...new Set(sel.replace(NOT_STATE, '').match(STATES) ?? [])];
    const bare = states.length > 0 ? sel.replace(NOT_STATE, '').replace(STATES, '').replace(/(^|[\s>+~(,])(?=$|[\s>+~),])/g, '$1*').replace(/\*\*/g, '*') : sel;
    parts.set(sel, (part = { sel, pseudo: PSEUDO.exec(sel)?.[0] ?? '', states, bare, weight: weigh(sel) }));
  }
  return part;
}
const fits = (el: Element, sel: string): boolean => {
  try {
    return matches(el, sel);
  } catch {
    return false;
  }
};

/* ---- 外面的样式表 ---- */

/** 地址 → 另取来的那一份，取不到是 `null`；被策略挡下的是空的：网页自己那一份也没载入。留到这次运行结束。 */
const again = new Map<string, Iterable<CSSRule> | null>();
const folder = location.href.replace(/[^/]*$/, '');
/** 网页旁边的说成相对的。 */
const short = (href: string): string => (href.startsWith(folder) ? decodeURI(href.slice(folder.length)) : href);
const rulesOf = (sheet: CSSStyleSheet | null | undefined): CSSRuleList | null => {
  try {
    return sheet?.cssRules ?? null;
  } catch {
    return null;
  }
};
const isImport = (rule: CSSRule): rule is CSSImportRule => rule.constructor.name === 'CSSImportRule';
const resolve = (href: string, base: string): string => {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
};
const hrefOf = (rule: CSSImportRule, base: string): string => rule.styleSheet?.href ?? resolve(rule.href, base);

/** 封闭的影子根，挂着的时候才算得出样子。`use` 完了就撤。 */
function aside<T>(use: (tree: ShadowRoot) => T, after: (hidden: HTMLElement) => void = drop): T {
  const hidden = create('coda-hand');
  hidden.style.cssText = 'all:initial;position:absolute;width:0;height:0;overflow:hidden';
  const tree = hidden.attachShadow({ mode: 'closed' });
  const top = root(document)!;
  insertBefore(top, hidden, firstChild(top));
  try {
    return use(tree);
  } finally {
    after(hidden);
  }
}
/** 照这些地址各取一份；读过的、不是网上的不取。里面再引的，读得到就不另取。 */
async function fetchAll(hrefs: string[]): Promise<void> {
  const wanted = [...new Set(hrefs)].filter((href) => !again.has(href));
  for (const href of wanted) again.set(href, null);
  const real = wanted.filter((href) => /^https?:/i.test(href));
  if (real.length === 0) return;
  let hidden: HTMLElement;
  const inner: string[] = [];
  const blocked = ({ blockedURI }: SecurityPolicyViolationEvent): void => real.forEach((href) => blockedURI && href.startsWith(blockedURI) && again.set(href, []));
  listen(document, 'securitypolicyviolation', blocked as (event: Event) => void);
  await aside((tree) => Promise.all(real.map((href) => new Promise<void>((done) => {
    const link = create('link') as HTMLLinkElement;
    const end = (): void => {
      const rules = rulesOf(link.sheet);
      again.set(href, rules);
      for (const rule of rules ?? []) if (isImport(rule) && !rulesOf(rule.styleSheet)) inner.push(hrefOf(rule, href));
      done();
    };
    Object.assign(link, { rel: 'stylesheet', crossOrigin: 'anonymous', media: 'not all', href, onload: end, onerror: () => wait(done, 50) }); // 挡下的那句话可能晚一步
    wait(done, FETCH_MS);
    insertBefore(tree, link, null);
  }))), (el) => { hidden = el; }).finally(() => {
    unlisten(document, 'securitypolicyviolation', blocked as (event: Event) => void);
    drop(hidden);
  });
  await fetchAll(inner);
}
/**
 * 还没用上的样式表，等它们用上：换了字、引着外面一份的 `<style>`，WebKit 等那份载完才换上，之前算出来的都还是旧的；
 * 网页还没载完时，`<link>` 的那份也可能在路上。最多等 {@link FETCH_MS}，等过一回的不再等。回答到底没用上的那几份的地址。
 */
const given = new WeakSet<Element>();
async function landed(trees: Iterable<Document | ShadowRoot>): Promise<string[]> {
  const idle = (): HTMLStyleElement[] | HTMLLinkElement[] => [...trees].flatMap((tree) => {
    const used = new Set<CSSStyleSheet>(tree.styleSheets);
    return within(tree === document ? root(document)! : (tree as ShadowRoot), 'style,link[rel~="stylesheet" i]').filter((one) => {
      const { sheet, disabled } = one as HTMLLinkElement;
      return sheet ? !used.has(sheet) : localName(one) === 'link' && !disabled && document.readyState !== 'complete';
    }) as HTMLLinkElement[];
  });
  const due = clock() + FETCH_MS;
  while (idle().some((one) => !given.has(one)) && clock() < due) await new Promise<void>((done) => { wait(done, 16); });
  return idle().flatMap((one) => {
    given.add(one);
    return 'href' in one ? [one.href] : [...(rulesOf(one.sheet) ?? [])].filter(isImport).map((rule) => hrefOf(rule, document.baseURI));
  });
}
/** 网页正用着、又读不到的。 */
function shut(tree: Document | ShadowRoot): string[] {
  const out: string[] = [];
  const look = (rules: CSSRuleList, base: string): void => {
    for (const rule of rules) {
      if (!isImport(rule) || !rule.styleSheet) continue;
      const its = rulesOf(rule.styleSheet);
      if (its) look(its, hrefOf(rule, base));
      else out.push(hrefOf(rule, base));
    }
  };
  for (const sheet of tree.styleSheets) {
    const rules = rulesOf(sheet);
    if (rules) look(rules, sheet.href ?? document.baseURI);
    else if (sheet.href) out.push(sheet.href);
  }
  return out;
}

/* ---- 一次问话 ---- */

type Asked = Extract<InsideHears, { kind: 'why' }>;
type Answered = Pick<Extract<InsideSays, { kind: 'why' }>, 'found' | 'unread'>;

export async function why(el: Element, { props, raw }: Asked, wordsOf: (el: Element) => string): Promise<Answered> {
  const trees = new Set<Document | ShadowRoot>([document]);
  for (let at: Element | null = el; at; at = outer(at)) for (const tree of [treeOf(at), shadowOf(at), slotOf(at) && treeOf(slotOf(at)!)]) if (tree) trees.add(tree);
  const missed = await landed(trees);
  await fetchAll([...trees].flatMap(shut));
  if (!isConnected(el)) return { found: null, unread: [] };
  return aside((room) => answer(el, props, raw, wordsOf, room, missed));
}

function answer(target: Element, asked: string[], raw: Asked['raw'], wordsOf: (el: Element) => string, room: ShadowRoot, missed: string[]): Answered {
  const unread = new Set<string>(missed.map(short));
  const raws = new Map(raw.map(([[n, path], long, prop, value]) => [`${n}|${path}|${long}`, { prop, value }]));
  const scopes = new Map<Document | ShadowRoot, Scope>();

  /* 把一棵树上的样式表走一遍 */

  function scopeOf(tree: Document | ShadowRoot): Scope {
    const known = scopes.get(tree);
    if (known) return known;
    const entries: Entry[] = [];
    const layers = new Map<string, number>();
    let unnamed = 0;
    const deep = (base: string[], name: string | null): string[] => {
      const path = [...base, ...(name ? name.split('.') : [`#${(unnamed += 1)}`])];
      path.forEach((_, i) => {
        const key = path.slice(0, i + 1).join('.');
        if (!layers.has(key)) layers.set(key, layers.size);
      });
      return path;
    };
    const enter = (style: CSSStyleDeclaration, selectors: string[], own: string | null, { conds, layer, from, path }: Context): void => {
      const its = selectors.map(partOf).filter(({ pseudo }) => !pseudo || pseudo.startsWith('::slotted'));
      if (its.length > 0) entries.push({ style, parts: its, props: new Map([...style].map((prop, i) => [prop, i])), conds, layer, from, path, own, order: entries.length, tree });
    };
    const media = (list: MediaList | null | undefined): Condition[] => {
      const text = list?.mediaText;
      return text && text !== 'all' ? [{ text: `@media ${text}`, on: matchMedia(text).matches }] : [];
    };
    const walk = (rules: Iterable<CSSRule>, at: Context): void => {
      let next = 0;
      for (const rule of rules) {
        if (isImport(rule)) { // 不占号：外面照源码解析时没有它
          if (!rule.styleSheet) continue; // 没载入，网页没用上
          const href = hrefOf(rule, at.base);
          const own = rulesOf(rule.styleSheet);
          const inner = own ?? again.get(href);
          if (!inner) unread.add(short(href));
          else walk(inner, { ...at, path: [], parent: null, base: href, from: { kind: 'link', n: -1, href, again: !own || at.from.again === true }, layer: rule.layerName === null || rule.layerName === undefined ? at.layer : deep(at.layer, rule.layerName), conds: [...at.conds, ...media(rule.media)] });
          continue;
        }
        const its: Context = { ...at, path: [...at.path, next] };
        next += 1;
        const kind = rule.constructor.name;
        const kids = (rule as CSSGroupingRule).cssRules;
        const into = (text: string, on: boolean | null, scope?: [string | null, string | null]): void => walk(kids, { ...its, conds: [...at.conds, { text, on, ...(scope ? { scope } : {}) }] });
        if (kind === 'CSSStyleRule') {
          const { selectorText, style } = rule as CSSStyleRule;
          const outerOnes = at.parent && `:is(${at.parent.join(',')})`;
          const full = split(selectorText).map((one) => (outerOnes === null ? one : one.includes('&') ? one.replace(/&/g, outerOnes) : `${outerOnes} ${one}`));
          enter(style, full, selectorText, its);
          if (kids?.length > 0) walk(kids, { ...its, parent: full });
        } else if (kind === 'CSSNestedDeclarations') enter((rule as CSSStyleRule).style, at.parent ?? [], null, its);
        else if (kind === 'CSSMediaRule') into(`@media ${(rule as CSSMediaRule).media.mediaText}`, matchMedia((rule as CSSMediaRule).media.mediaText).matches);
        else if (kind === 'CSSSupportsRule') into(`@supports ${(rule as CSSSupportsRule).conditionText}`, CSS.supports((rule as CSSSupportsRule).conditionText));
        else if (kind === 'CSSContainerRule') into(`@container ${(rule as CSSContainerRule).conditionText}`, null);
        else if (kind === 'CSSScopeRule') into(`@scope (${(rule as CSSScopeRule).start})`, true, [(rule as CSSScopeRule).start, (rule as CSSScopeRule).end]);
        else if (kind === 'CSSLayerBlockRule') walk(kids, { ...its, layer: deep(at.layer, (rule as CSSLayerBlockRule).name) });
        else if (kind === 'CSSLayerStatementRule') for (const name of (rule as CSSLayerStatementRule).nameList) deep(at.layer, name);
      }
    };
    for (const sheet of [...tree.styleSheets, ...tree.adoptedStyleSheets]) {
      const node = sheet.ownerNode as Element | null;
      const n = Number((node && attr(node, 'data-coda-n')) ?? -1);
      if (sheet.disabled || (node && n < 0 && node.textContent === ':where(html){background:Canvas}')) continue; // 引导脚本垫的底色
      const own = rulesOf(sheet);
      const rules = own ?? again.get(sheet.href ?? '');
      if (!rules) {
        unread.add(short(sheet.href ?? '?'));
        continue;
      }
      walk(rules, { path: [], layer: [], parent: null, conds: media(sheet.media), base: sheet.href ?? document.baseURI, from: { kind: node === null ? 'adopted' : localName(node) === 'link' ? 'link' : 'style', n, href: sheet.href, again: !own } });
    }
    const naming = new Map<string, Entry[]>();
    for (const entry of entries) for (const name of entry.props.keys()) naming.get(name)?.push(entry) ?? naming.set(name, [entry]);
    const scope: Scope = { tree, entries, naming, rank: (layer) => [...layer.map((_, i) => layers.get(layer.slice(0, i + 1).join('.'))!), Infinity] };
    scopes.set(tree, scope);
    return scope;
  }

  /* 配得上的 */

  const inScope = (el: Element, [start, end]: [string | null, string | null]): boolean => {
    for (let at: Node | null = el; isElement(at); at = parentNode(at)) {
      if (end && fits(at, end)) return false;
      if (!start || fits(at, start)) return true;
    }
    return false;
  };
  const best = <T extends { weight: Weight }>(list: T[]): T | undefined => list.sort((a, b) => heavier(a.weight, b.weight)).at(-1);
  type Role = 'own' | 'host' | 'slotted';
  interface Matched { now: Hit | null; maybe: Hit[] }
  const known = new Map<Element, Map<Entry, Matched>>();
  const NONE: Matched = { now: null, maybe: [] };
  /** 一条规则配不配得上：`now` 现在就算数的，`maybe` 换个状态、换个条件才算数的。`role`：它自己那棵树的，里面那棵影子树管外壳的，外面那棵管塞进来的。 */
  function matched(el: Element, entry: Entry, role: Role): Matched {
    let mine = known.get(el);
    if (!mine) known.set(el, (mine = new Map()));
    let its = mine.get(entry);
    if (!its) mine.set(entry, (its = match(el, entry, role)));
    return its;
  }
  function match(el: Element, entry: Entry, role: Role): Matched {
    const slot = role === 'slotted' ? slotOf(el)! : null;
    const suits = (sel: string): boolean => {
      if (role === 'own') return fits(el, sel);
      if (role === 'host') {
        const [all, inner] = /^:host(?:\((.+)\))?$/.exec(sel) ?? [];
        return all !== undefined && (!inner || fits(el, inner));
      }
      const [all, before, inner] = /^(.*)::slotted\((.+)\)$/.exec(sel) ?? [];
      return all !== undefined && (!before || fits(slot!, before)) && fits(el, inner!);
    };
    const own = entry.parts.filter(({ pseudo }) => (role === 'slotted' ? pseudo : !pseudo));
    const hits = own.filter(({ sel }) => suits(sel));
    const hit = best(hits);
    const thens = own.filter((part) => part.states.length > 0 && !hits.includes(part) && suits(part.bare));
    if (!hit && thens.length === 0) return NONE;
    const missing = entry.conds.filter((one) => one.on === false || (one.scope && !inScope(el, one.scope))).map(({ text }) => text);
    const maybe = thens.map((then): Hit => ({ entry, weight: then.weight, when: [...then.states, ...missing], unsure: false }));
    if (thens.length === 0 && hit && missing.length > 0) maybe.push({ entry, weight: hit.weight, when: [...hit.states, ...missing], unsure: false });
    return { maybe, now: hit && missing.length === 0 ? { entry, weight: hit.weight, when: hits.some(({ states }) => states.length === 0) ? [] : hit.states, unsure: entry.conds.some(({ on }) => on === null) } : null };
  }
  /** 写了 `name` 的规则里配得上 `el` 的。里面那棵影子树管外壳的、外面那棵管塞进来的在前。 */
  function hitsOf(el: Element, name: string): Matched[] {
    const out: Matched[] = [];
    const look = (tree: Document | ShadowRoot | null, role: Role): void => {
      for (const entry of (tree && scopeOf(tree).naming.get(name)) ?? []) {
        const its = matched(el, entry, role);
        if (its !== NONE) out.push(its);
      }
    };
    look(shadowOf(el), 'host');
    const slot = slotOf(el);
    look(slot && treeOf(slot), 'slotted');
    look(treeOf(el) as Document | ShadowRoot, 'own');
    return out;
  }

  /* 层叠 */

  /** `a` 压得过 `b`。`scope`：那样东西自己在哪棵树上。 */
  function above(a: Decl, b: Decl, scope: Scope): boolean {
    if (a.important !== b.important) return a.important;
    if (!a.entry || !b.entry) return a.entry === b.entry ? a.at > b.at : !a.entry;
    if (a.entry.tree !== b.entry.tree) return (a.entry.tree === scope.tree) !== a.important;
    const its = scopeOf(a.entry.tree);
    const [x, y] = [its.rank(a.entry.layer), its.rank(b.entry.layer)];
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i]! > y[i]! !== a.important;
    const more = heavier(a.weight, b.weight);
    if (more !== 0) return more > 0;
    return a.entry === b.entry ? a.at > b.at : a.entry.order > b.entry.order;
  }
  const namesOf = (prop: string): string[] => (LOGICAL[prop] ? [prop, LOGICAL[prop]!] : [prop]);
  const isImportant = (style: CSSStyleDeclaration, name: string): boolean => style.getPropertyPriority(name) === 'important';
  const declared = (el: Element, prop: string, hits: (its: Matched) => Hit[]): Decl[] => namesOf(prop).flatMap((name) => hitsOf(el, name).flatMap(hits)
    .map(({ entry, weight, when, unsure }) => ({ entry, el, name, at: entry.props.get(name)!, weight, when, unsure, important: isImportant(entry.style, name) })));
  /** 赢的那条。`calm`：不靠鼠标指着这类状态的里面谁赢。 */
  function winner(el: Element, prop: string, calm = false): Decl | null {
    const scope = scopeOf(treeOf(el));
    const all = declared(el, prop, ({ now }) => (now && !(calm && now.when.length > 0) ? [now] : []));
    const style = inlineOf(el);
    if (style && style.length > 0) for (const name of namesOf(prop)) {
      const at = [...style].indexOf(name);
      if (at >= 0) all.push({ entry: null, el, name, at, weight: [0, 0, 0], when: [], unsure: false, important: isImportant(style, name) });
    }
    for (const one of all.sort((a, b) => (above(a, b, scope) ? -1 : 1))) {
      if (!one.unsure) return one;
      const same = tried(el, prop, one);
      if (same !== false) return { ...one, tested: same === true };
    }
    return null;
  }

  /* 写的什么值 */

  const styled = (decl: Decl): CSSStyleDeclaration => (decl.entry ? decl.entry.style : inlineOf(decl.el)!);
  const blank = create('div').style;
  const spread = new Map<string, Set<string>>();
  const covers = (name: string, prop: string): boolean => {
    if (!spread.has(name)) {
      blank.cssText = '';
      blank.setProperty(name, 'inherit');
      spread.set(name, new Set(blank));
    }
    return spread.get(name)!.has(prop);
  };
  const rawOf = (entry: Entry | null, name: string): { prop: string; value: string } | undefined => (entry ? raws.get(`${entry.from.n}|${entry.path}|${name}`) : undefined);
  /** 照写的那样：简写就说简写，它带着变量时浏览器才留着整个原文。 */
  function written(decl: Decl): { prop: string; value: string } {
    const style = styled(decl);
    const own = style.getPropertyValue(decl.name).trim();
    const raw = own ? undefined : rawOf(decl.entry, decl.name);
    if (own || raw) return raw ?? { prop: decl.name, value: own };
    for (const name of SHORTS) {
      const value = style.getPropertyValue(name);
      if (value.includes('var(') && covers(name, decl.name)) return { prop: name, value: value.trim() };
    }
    return { prop: decl.name, value: '' };
  }
  const varsIn = (value: string): string[] => [...new Set([...value.matchAll(/var\(\s*(--[^\s,)]+)/g)].map((one) => one[1]!))];
  /** 把变量换成它们在 `el` 上现在的值；没有定义又没给后备的是 `null`。前后垫一个注释：换上去以后和旁边的字不会连成一个词。 */
  function filled(el: Element, value: string): string | null {
    const at = value.indexOf('var(');
    if (at < 0) return value;
    const end = closing(value, at + 4);
    const [name, ...spare] = split(value.slice(at + 4, end));
    const now = styleOf(el).getPropertyValue(name!).trim();
    const its = now || origin(el, name!).decl ? now : spare.length > 0 ? filled(el, spare.join(',')) : null;
    const rest = filled(el, value.slice(end + 1));
    return its === null || rest === null ? null : `${value.slice(0, at)}/**/${its}/**/${rest}`;
  }
  /** 变量代进去不成立，浏览器当它没写：换成现在的值放上去，浏览器不收的就是。 */
  function dead(decl: Decl): boolean {
    const { prop, value } = written(decl);
    if (!value.includes('var(')) return false;
    const real = filled(decl.el, value);
    if (real === null) return true;
    if (prop.startsWith('--')) return false;
    blank.cssText = '';
    blank.setProperty(prop, real);
    return blank.length === 0;
  }
  /** 把值放上去，算出来是不是现在的样子；比不了是 `undefined`。 */
  function tried(el: Element, prop: string, decl: Decl): boolean | undefined {
    const value = filled(el, written(decl).value);
    if (!value || /%|auto|inherit|revert|unset|initial/.test(value)) return undefined;
    const [box, one] = [create('div'), create('div')];
    const up = outer(el);
    box.style.fontSize = styleOf(prop === 'font-size' && up ? up : el).fontSize;
    one.style.setProperty(written(decl).prop, value);
    insertBefore(box, one, null);
    insertBefore(room, box, null);
    const same = styleOf(one).getPropertyValue(prop) === styleOf(el).getPropertyValue(prop);
    drop(box);
    return same;
  }

  /* 从哪来的 */

  const born = new Map<string, Set<string>>();
  /** 浏览器自己给这种标签定了的（输入框不跟外面的字，标题自带粗细）：放一个同样的标签，问浏览器，不列表。 */
  function builtIn(el: Element, prop: string): boolean {
    if (!(prop in RARE)) return false;
    const [space, tag, type, href] = [spaceOf(el), localName(el), attr(el, 'type') ?? '', attr(el, 'href') !== null];
    const key = [space, tag, type, href].join(' ');
    if (!born.has(key)) {
      const box = create('div');
      for (const [name, value] of Object.entries(RARE)) box.style.setProperty(name, value);
      const one = document.createElementNS(space, tag.includes('-') || /^(?:script|iframe|link|object|embed|img|video|audio)$/.test(tag) ? 'span' : tag);
      if (type) one.setAttribute('type', type);
      if (href) one.setAttribute('href', '#');
      insertBefore(box, one, null);
      insertBefore(room, box, null);
      const [its, given] = [styleOf(one), styleOf(box)];
      born.set(key, new Set(Object.keys(RARE).filter((name) => its.getPropertyValue(name) !== given.getPropertyValue(name))));
      drop(box);
    }
    return born.get(key)!.has(prop);
  }
  /** 写在标签的别的属性上的。 */
  function hintOf(el: Element, prop: string): string | undefined {
    if (spaceOf(el) === SVG) return attr(el, prop) === null ? undefined : prop;
    return Object.keys(HINTS).find((name) => HINTS[name]![0] === prop && attr(el, name) !== null && fits(el, HINTS[name]![1]));
  }
  const inherits = (prop: string): boolean => INHERITED.has(prop) || prop.startsWith('--');
  const above1 = (el: Element): Element | null => slotOf(el) ?? outer(el);
  const origins = new Map<string, Map<Element, Origin>>();
  /** 一路往外找到真正说了算的那条。 */
  function origin(el: Element, prop: string): Origin {
    let its = origins.get(prop);
    if (!its) origins.set(prop, (its = new Map()));
    const old = its.get(el);
    if (old) return old;
    its.set(el, { on: el, up: 0 }); // 变量绕成一圈时到这里为止
    const from = (): Origin | null => {
      const up = above1(el);
      const found = up && origin(up, prop);
      return found && { ...found, up: found.up + 1 };
    };
    const decl = winner(el, prop);
    const word = decl ? written(decl).value : '';
    let found: Origin = { on: el, up: 0 };
    if (decl && dead(decl)) found = { ...((inherits(prop) && from()) || found), failed: decl };
    else if (decl && word !== 'inherit' && !(inherits(prop) && word === 'unset')) found.decl = decl;
    else if (decl) {
      const up = from();
      found = up && (up.decl || up.hint) ? up : { ...found, decl, loose: true };
    } else {
      const hint = hintOf(el, prop);
      if (hint) found.hint = hint;
      else if (inherits(prop) && !builtIn(el, prop)) found = from() ?? found;
    }
    its.set(el, found);
    return found;
  }

  /* 带动几处 */

  let stop = 0;
  let every: Element[] | null = null;
  const everyone = (): Element[] => {
    if (every) return every;
    const out: Element[] = [];
    const go = (all: Element[]): void => all.forEach((one) => {
      if (localName(one) === 'coda-hand') return;
      out.push(one);
      const inner = shadowOf(one);
      if (inner) go(within(inner, '*'));
    });
    go([root(document)!, ...within(root(document)!, '*')]);
    return (every = out);
  };
  /** 合 `hit` 的里面最外面的那几样。继承来的不用数：定它的那一样在它外面，已经算进去了。来不及数完是 `undefined`。 */
  function count(hit: (el: Element) => boolean): Source['reach'] {
    const all = new Set<Element>();
    for (const [i, one] of everyone().entries()) {
      if (i % 16 === 0 && clock() > stop) return undefined;
      if (hit(one)) all.add(one);
    }
    const blocks = [...all].filter((one) => {
      for (let up = above1(one); up; up = above1(up)) if (all.has(up)) return false;
      return true;
    });
    const shown = blocks.filter(visible);
    const names: string[] = [];
    for (const one of shown.slice(0, 20)) {
      const name = wordsOf(one).slice(0, 12);
      if (name && !names.includes(name) && names.push(name) === 3) break;
    }
    return { blocks: blocks.length, seen: shown.length, names };
  }
  const owns = ({ decl }: Origin, entry: Entry): boolean => decl?.entry === entry;
  /** 这条规则现在管不管得着 `el`。 */
  const rules = (el: Element, entry: Entry): boolean => (['own', 'host', 'slotted'] as const).some((role) => {
    const from = role === 'own' ? el : role === 'host' ? shadowOf(el) : slotOf(el);
    return from && (role === 'host' ? from : treeOf(from)) === entry.tree && matched(el, entry, role).now;
  });
  const reach = (entry: Entry, prop: string): Source['reach'] => count((el) => rules(el, entry) && owns(origin(el, prop), entry));
  const allEntries = (): Entry[] => [...scopes.values()].flatMap(({ entries }) => entries);
  const leaning = new Map<string, boolean>();
  /** 简写里带着变量的，变量不一定管到拆开后的这一样（`border: 1px solid var(--line)` 的粗细不归它）：换个值写上去，这一样跟着变才算。 */
  function leans(decl: Decl, prop: string, name: string): boolean {
    const { prop: short, value } = written(decl);
    if (prop.startsWith('--') || short === decl.name) return true;
    const key = [short, value, decl.name, name].join('\n');
    const old = leaning.get(key);
    if (old !== undefined) return old;
    const swap = (other: string | null): string | null => { // 照别的变量现在的值，只换这一个
      const real = filled(decl.el, other === null ? value : value.replace(/var\(\s*(--[^\s,)]+)[^()]*\)/g, (all, one) => (one === name ? other : all)));
      if (real === null) return null;
      blank.cssText = '';
      blank.setProperty(short, real);
      return blank.length === 0 ? null : blank.getPropertyValue(decl.name);
    };
    const now = swap(null);
    const tries = ['rgb(1, 2, 3)', '13.5px', '0.37', 'dotted'].map(swap).filter((one) => one !== null);
    const its = now === null || tries.length === 0 || tries.some((one) => one !== now);
    leaning.set(key, its);
    return its;
  }
  /** 变量的那条定义：哪些声明用到它（可以隔几层变量），那些声明又管着谁。 */
  function reachVar(entry: Entry, name: string): Source['reach'] {
    const names = new Set([name]);
    for (const el of everyone()) if (shadowOf(el)) scopeOf(shadowOf(el)!);
    const list = allEntries();
    const uses = (value: string): boolean => varsIn(value).some((one) => names.has(one));
    for (let more = true; more;) {
      more = false;
      for (const one of list) for (const prop of one.props.keys()) {
        if (!prop.startsWith('--') || names.has(prop) || !uses(one.style.getPropertyValue(prop))) continue;
        names.add(prop);
        more = true;
      }
    }
    const props = new Set<string>();
    const using = new Set<Entry | Element>();
    const look = (style: CSSStyleDeclaration, from: Entry | null, on: Entry | Element): void => {
      const shorts = SHORTS.filter((one) => uses(style.getPropertyValue(one)));
      for (const prop of style) if (!prop.startsWith('--') && (uses(style.getPropertyValue(prop) || rawOf(from, prop)?.value || '') || shorts.some((one) => covers(one, prop)))) {
        props.add(PHYSICAL[prop] ?? prop);
        using.add(on);
      }
    };
    for (const one of list) look(one.style, one, one);
    for (const el of everyone()) {
      if (attr(el, 'style') !== null) look(inlineOf(el)!, null, el);
      if (spaceOf(el) === SVG) for (const its of el.attributes) if (uses(its.value)) {
        props.add(its.name);
        using.add(el);
      }
    }
    const through = (el: Element, one: string, seen: string[]): boolean => {
      if (seen.includes(one)) return false;
      const from = origin(el, one);
      if (!from.decl) return false;
      return (one === name && owns(from, entry)) || varsIn(written(from.decl).value).some((next) => through(from.on, next, [...seen, one]));
    };
    const direct = [...using].filter((one): one is Entry => !(one instanceof Element));
    return count((el) => (using.has(el) || direct.some((one) => rules(el, one))) && [...props].some((prop) => {
      const { decl, hint, on } = origin(el, prop);
      const value = decl ? written(decl).value : hint ? attr(on, hint) : null;
      return value !== null && varsIn(value).some((one) => names.has(one) && (!decl || leans(decl, prop, one)) && through(on, one, []));
    }));
  }

  /* 说出来 */

  const stamp = (el: Element): number => Number(attr(el, 'data-coda-n') ?? -1);
  function source(decl: Decl, more: Partial<Source> = {}): Source {
    const { entry, el, name, important, when } = decl;
    const its = { ...written(decl), long: [name, styled(decl).getPropertyValue(name)] as [string, string], ...(important ? { important } : {}), ...(when.length > 0 ? { when } : {}), ...more };
    if (!entry) return { in: 'tag', n: stamp(el), whole: attr(el, 'style') ?? '', ...its };
    const { kind, n, href } = entry.from;
    return {
      in: kind === 'link' ? 'file' : kind === 'style' && n >= 0 ? 'sheet' : 'script', rule: [n, entry.path],
      ...(entry.own === null ? {} : { selector: entry.own }), ...(kind === 'link' && href ? { href: short(href) } : {}), ...its,
    };
  }
  const reached = (entry: Entry | null, its: () => Source['reach']): Partial<Source> => {
    if (!entry) return {};
    stop ||= clock() + COUNT_MS;
    const got = clock() < stop ? its() : undefined;
    return got ? { reach: got } : {};
  };
  const by = ({ decl, hint, on }: Origin, prop: string): Source | null => {
    if (decl) return source(decl, reached(decl.entry, () => (prop.startsWith('--') ? reachVar(decl.entry!, prop) : reach(decl.entry!, prop))));
    return hint ? { in: 'attr', n: stamp(on), prop: hint, value: attr(on, hint) ?? '', long: [hint, attr(on, hint) ?? ''] } : null;
  };
  /** 换个状态、换个条件会赢过现在的。从 `el` 数到定它的那一层：外面那几层的一换，里面也跟着变。 */
  function laters(el: Element, prop: string, on: Element): Later[] {
    const out: Later[] = [];
    for (let at: Element | null = el; at; at = at === on || !inherits(prop) ? null : above1(at)) {
      const scope = scopeOf(treeOf(at));
      const now = winner(at, prop);
      for (const one of declared(at, prop, ({ maybe }) => maybe)) if (now === null || above(one, now, scope)) out.push({ when: one.when, by: source(one) });
    }
    return out.slice(-12);
  }
  function used(el: Element, name: string, seen: string[] = []): UsedVar {
    const from = origin(el, name);
    const value = from.decl ? written(from.decl).value : '';
    return { name, value, by: by(from, name), later: laters(el, name, from.on), vars: seen.length < 8 && !seen.includes(name) ? varsIn(value).map((one) => used(from.on, one, [...seen, name])) : [] };
  }
  const touched = new Map<Element, string[]>();
  /** 动画、过渡正在改的几个属性。 */
  const touching = (el: Element): string[] => {
    if (!touched.has(el)) {
      const frames = movesOf(el).flatMap(({ effect }) => (effect instanceof KeyframeEffect ? effect.getKeyframes() : []));
      touched.set(el, [...new Set(frames.flatMap((one) => Object.keys(one)))].map((name) => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))));
    }
    return touched.get(el)!;
  };
  function moving(el: Element, prop: string, on: Element, value: string, vars: UsedVar[]): boolean {
    const names = (list: UsedVar[]): string[] => list.flatMap((one) => [one.name, ...names(one.vars)]);
    const also = [...names(vars), ...(prop === 'font-size' ? [prop] : []), ...(/currentcolor/i.test(value) ? ['color'] : [])];
    let near = true;
    for (let at: Element | null = el; at; at = above1(at)) {
      if (touching(at).some((name) => also.includes(name) || (near && (name === prop || covers(name, prop))))) return true;
      if (at === on) near = false;
    }
    return false;
  }

  const found = asked.map((prop): Found => {
    const from = origin(target, prop);
    const { decl, up, on, loose, failed } = from;
    const value = decl ? written(decl).value : (from.hint && attr(on, from.hint)) || '';
    const vars = varsIn(value).map((name) => used(on, name));
    const rest = decl && decl.when.length > 0 ? winner(on, prop, true) : undefined;
    return {
      prop, now: styleOf(target).getPropertyValue(prop), by: by(from, prop), up, vars, later: laters(target, prop, on),
      ...(rest === undefined ? {} : { rest: rest && source(rest) }), ...(failed ? { failed: source(failed) } : {}), ...(loose ? { loose } : {}),
      ...(decl?.tested ? { tested: true as const } : {}), ...((decl?.unsure && !decl.tested) || decl?.entry?.from.again ? { unsure: true as const } : {}),
      ...(moving(target, prop, on, value, vars) ? { moving: true as const } : {}),
    };
  });
  return { found, unread: [...unread].slice(0, 20) };
}
