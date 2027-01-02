// 「请助手做」在网页上的三问：说着的是哪一类、外面一圈是什么、一个词眼下有没有用。另有卡片第一行怎么叫它。纯函数，不引 node: 模块，页面和测试问同一份。
// 说着的那几处是批注存的 location（anchor.mjs 开头）：页面手里的锚解开就是它。词的编号在 editor-kit 的 ask/page.ts；
// 每个词怎么做在技能 html 的 references/asks.md。
import { htmlKit } from '../proposal/kits/html.mjs';
import { oneLine } from '../text.mjs';
import { anchorOf, findAnchor, isElementAnchor } from './anchor.mjs';
import { pageOf } from './page.mjs';
import { labelOf, quoted, sectionOf } from './say.mjs';

// ---- 哪一类 ----

const INLINE = new Set('span em strong b i u s small big sub sup mark code kbd samp var q cite abbr dfn time data br wbr ins del bdi bdo ruby rt rp font nobr'.split(' '));
/** 装着字的那些：里面没有成块的东西，就算「字」。 */
const TEXTS = new Set([...'h1 h2 h3 h4 h5 h6 p li td th label legend caption figcaption dt dd blockquote pre address'.split(' '), ...INLINE]);
const BLOCKS = new Set('div p h1 h2 h3 h4 h5 h6 ul ol li dl table section article aside header footer nav main form figure blockquote pre fieldset details'.split(' '));
const PICTURES = new Set(['img', 'picture', 'svg']);
/** 画布、视频、嵌着的框、填东西的框：一个词也没有，只能打字。 */
const OTHERS = new Set('canvas video audio iframe object embed input select textarea progress meter map'.split(' '));
const PRESS_INPUT = /^(?:button|submit|reset|image)$/;

const attr = (one, name) => one.attrs.find(([key]) => key === name)?.[1] ?? '';
const role = (one) => attr(one, 'role').trim().toLowerCase();
const pressed = (one) => one.tag === 'button' || one.tag === 'a' || one.tag === 'summary' || /^(?:button|link)$/.test(role(one));
const holdsBlock = (one) => one.kids.some((kid) => BLOCKS.has(kid.tag));

/** 一个元素是哪一类：`block`、`words`、`button`、`picture`，没有词的是 `other`。照它自己的标签和角色认。 */
function kindOfElement(one) {
  if (PICTURES.has(one.tag) || role(one) === 'img') return 'picture';
  if (one.tag === 'input') return PRESS_INPUT.test(attr(one, 'type').toLowerCase()) ? 'button' : 'other';
  if (OTHERS.has(one.tag)) return 'other';
  if (pressed(one)) return holdsBlock(one) ? 'block' : 'button';
  if (one.tag === 'figure') return one.kids.some((kid) => PICTURES.has(kid.tag)) && one.kids.every((kid) => PICTURES.has(kid.tag) || kid.tag === 'figcaption') ? 'picture' : 'block';
  if (TEXTS.has(one.tag)) return holdsBlock(one) || !one.words ? 'block' : 'words';
  if (one.tag === 'div') return one.words && one.kids.every((kid) => INLINE.has(kid.tag)) ? 'words' : 'block';
  return 'block';
}

const WHOLE = Object.freeze({ kind: 'whole', one: null, words: '' });
const isPage = (tag) => tag === 'html' || tag === 'body';
/** 人看见的字：输入框做的按钮，字在 value 里。 */
const wordsOf = (one) => (one.tag === 'input' ? attr(one, 'value') : one.words);

/**
 * 一处指的是什么：`one` 是源码里的那个元素（脚本画的是装着它的那个，整页、没了的是 null），`words` 是它的字。
 * `part`：指着里面几个字；`blank`：指着里面空着的一处；`drawn`：脚本画出来的。
 */
function sight(location, text) {
  if (!location) return WHOLE;
  const seen = location.element?.seen ?? location.seen;
  const drawn = Boolean(seen?.trail?.length);
  const blank = location.view?.empty === true;
  const one = isElementAnchor(location) ? findAnchor(text, location).element ?? null : null;
  if (drawn) {
    const tag = seen.trail.at(-1)[0];
    // 画出来的只知道标签和字，里面有什么不知道：div 多半是装东西的，算一块。
    const kind = blank || tag === 'div' ? 'block' : kindOfElement({ tag, attrs: [], kids: [], words: seen.words ?? '' });
    return { kind, one, words: seen.words ?? '', drawn, blank, tag };
  }
  // 整份的、源码里没有标签装着的：点了一处空白的算那一块。
  if (!isElementAnchor(location)) return blank ? { kind: 'block', one: null, words: '', blank } : WHOLE;
  const { tag, words } = one ?? location.element;
  if (location.element.part) return { kind: 'words', one, words: location.text.quote, part: true, tag };
  if (isPage(tag)) return blank ? { kind: 'block', one, words: one?.words ?? '', blank, tag } : WHOLE;
  const found = one ?? { tag, words, attrs: location.element.attrs ?? [], kids: [] };
  return { kind: blank ? 'block' : kindOfElement(found), one, words: wordsOf(found), blank, tag };
}

/** 说着的几处是词表里的哪一类：没有就是整页；几处都一样的算那一类，不一样的是 `mixed`（没有词）。 */
export function kindOf(places, text) {
  const kinds = places.map((one) => sight(one, text).kind);
  if (kinds.length === 0 || kinds.includes('whole')) return 'whole';
  return kinds.every((one) => one === kinds[0]) ? kinds[0] : 'mixed';
}

/**
 * 外面一圈：一处 → 一处（`{ whole: true }` 是整页），整页外面没有了是 null。照源码的套法答：几个字、空处外面是装着它的那一层；
 * 只装着它的壳跳过去。页面上那颗「大一圈」走的是画面量出来的圈（框一样大的几层算一层），源码量不出大小。
 */
export function outer(place, text) {
  const at = sight(place, text);
  if (at.kind === 'whole') return null;
  let one = at.one;
  if (one && !at.part && !at.blank && !at.drawn) {
    let up = one.parent;
    while (up && !isPage(up.tag) && up.kids.length === 1 && up.words === one.words) up = up.parent;
    one = up;
  }
  return one && !isPage(one.tag) ? anchorOf(text, one.n) : { whole: true };
}

// ---- 叫什么 ----

const SHORT = 12;

/** 卡片第一行那个叫法：`一块「慢慢读」`、`字「……」`、`按钮「报名」`、`整页`。 */
export function nameOf(places, text) {
  if (places.length === 0) return '整页';
  const [first] = places;
  const at = sight(first, text);
  const name = (() => {
    if (at.kind === 'whole') return '整页';
    if (at.blank || at.drawn || !at.one || at.kind === 'other') return labelOf(text, first);
    if (at.part) return `字${labelOf(text, first)}`;
    const { one } = at;
    if (at.kind === 'picture') return `图片${quoted(attr(one, 'alt') || attr(one, 'aria-label') || attr(one, 'title'), SHORT)}`;
    if (at.kind === 'button') return `${one.tag === 'a' && role(one) !== 'button' ? '链接' : '按钮'}${quoted(at.words || attr(one, 'aria-label') || attr(one, 'title'), SHORT)}`;
    if (at.kind === 'words') return `字${quoted(at.words, SHORT)}`;
    // 一块：里面有唯一的小标题就叫它，没有就叫它开头的几个字。
    const title = sectionOf(one);
    const said = title?.own ? title.words : oneLine(at.words, SHORT);
    return `一块${quoted(said, SHORT)}`;
  })();
  return places.length > 1 ? `${name} 等 ${places.length} 处` : name;
}

// ---- 眼下有没有用 ----

const classes = (one) => attr(one, 'class').split(/\s+/).filter(Boolean).sort().join(' ');
/** 旁边有没有标签和类都一样的。 */
const hasTwin = (one) => Boolean(one.parent?.kids.some((kid) => kid !== one && kid.tag === one.tag && classes(kid) === classes(one)));

const pressable = (text) => {
  const { elements } = pageOf(text);
  return elements.some((one) => one.tag === 'a' || one.tag === 'button' || /^(?:button|link)$/.test(role(one)) || (one.tag === 'input' && PRESS_INPUT.test(attr(one, 'type').toLowerCase())));
};

const COLOR = /#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^()]*\)|\b[a-z]+\b/gi;
/** body、html 写的底色有几分亮（0 黑到 1 白）；没写、认不出是 null。 */
function ground(text) {
  const kit = htmlKit({ docs: { 'text/body': { text } } });
  const vars = new Map(kit.vars().filter(({ at }) => !at).map(({ name, value }) => [name, value]));
  const unvar = (value, deep = 0) => value.replace(/var\(\s*(--[^\s,)]+)\s*(?:,([^()]*))?\)/g, (_, name, back = '') => (deep < 8 ? unvar(vars.get(name) ?? back, deep + 1) : ''));
  const light = (value) => {
    const found = (unvar(value).replace(/url\([^)]*\)/gi, '').match(COLOR) ?? []).flatMap((color) => {
      if (/^transparent$/i.test(color)) return [];
      try {
        const ratio = kit.contrast(color, '#000000');
        return ratio === null ? [] : [ratio * 0.05 - 0.05]; // 对着纯黑的对比度里就是亮度
      } catch {
        return []; // no-repeat、center 这类不是颜色的字
      }
    });
    return found.length > 0 ? found.reduce((sum, one) => sum + one, 0) / found.length : null;
  };
  const paint = { html: null, body: null };
  for (const { selector, element, at, declarations } of kit.rules()) {
    if (at) continue;
    const names = element ? [/^<(html|body)\b/i.exec(element)?.[1]?.toLowerCase()] : typeof selector === 'string' ? selector.split(',').map((one) => one.trim().toLowerCase()) : [];
    for (const { prop, value } of declarations) {
      if (prop !== 'background' && prop !== 'background-color') continue;
      const is = light(value);
      if (is === null) continue;
      if (names.includes('body')) paint.body = is;
      if (names.includes('html') || names.includes(':root')) paint.html = is;
    }
  }
  // 老写法的 <body bgcolor>：样式里没写才轮到它。
  const attribute = pageOf(text).byTag.get('body')?.map((one) => attr(one, 'bgcolor')).find(Boolean);
  return paint.body ?? (attribute ? light(attribute) : null) ?? paint.html;
}
/** 亮度不到这个算深底：中灰（#777）上下。 */
const DARK = 0.18;

/**
 * `id`：词的编号（`layout.more`），两颗整的是 `see`、`dials`，一直用得上。`places`：说着的那几处。
 * 回答 `true` 出、`false` 不出（editor-kit 的 ask/table.ts 的 `Useful`），网页没有「差一步」的那一种。
 */
export function useful(id, text, places) {
  if (id === 'color.dark') {
    const is = ground(text);
    return is === null || is >= DARK;
  }
  if (id === 'check.dead') return pressable(text);
  const row = id.split('.')[0];
  if (id !== 'layout.more' && row !== 'text' && row !== 'line') return true;
  const seen = places.map((one) => sight(one, text));
  if (id === 'layout.more') return seen.length === 1 && seen[0].kind === 'block' && !seen[0].drawn && !seen[0].blank && Boolean(seen[0].one) && hasTwin(seen[0].one);
  const said = (one) => /\S/.test(one.words ?? '');
  // 一块里有字就能改字句；几个字、按钮的说法要每一处都有字（只有图标的按钮没有）。
  return row === 'text' ? seen.some(said) : seen.length > 0 && seen.every(said);
}
