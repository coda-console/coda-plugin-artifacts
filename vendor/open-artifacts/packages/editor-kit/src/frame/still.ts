// 已修改（Coda Artifacts）：新增文件。网页没在跑的时候的替身：同一份网页净化后的静态样子。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一份网页的替身：把它净化后画在影子树里。不跑脚本，不联网，样式不漏到外面，点什么都不会把视图带走。
 *
 * - 内容过 DOMPurify；会去取东西的地址只留内嵌的（data:）。插件自己的地址也不行：视图的策略放行它，相对地址又按插件的入口算。
 * - 样式不当标签放进去，由浏览器解析成规则、改写后再套上：`:root`、`html`、`body` 指到影子树里的两层替身，`rem` 按这张网页自己的根字号算，
 *   `vw`、`vh` 和按宽高写的媒体查询按这一块的大小算（不然看的是整个视图的宽）。
 * - 只求看着差不多，不求和浏览器一模一样：真的样子要等框跑得起来。
 */
import DOMPurify, { type Config } from 'dompurify';

/** 读出来的一张网页。 */
export interface StaticPage {
  doc: Document;
  css: { text: string; media: string }[];
  /** 有没有脚本：没有的话，静态的样子就是它全部的样子。 */
  scripted: boolean;
  /** 引了几个外面的文件（样式、脚本、图片、嵌的网页），这里都不去取。 */
  outside: number;
}

const INLINE = /^\s*(?:data:|blob:|about:|#|$)/i;
const CSS_URL = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*))\s*\)/gi;
const FETCHED: readonly (readonly [selector: string, attribute: string])[] = [
  ['link[rel~="stylesheet" i]', 'href'], ['script[src]', 'src'], ['img[src], source[src], video[src], audio[src], iframe[src], embed[src], input[src]', 'src'],
  ['video[poster]', 'poster'], ['object[data]', 'data'], ['image[href], use[href]', 'href'],
];

export function readPage(html: string): StaticPage {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const node of doc.querySelectorAll('noscript, template')) node.remove(); // 前一样是给不跑脚本的浏览器看的，「请打开脚本」之类；后一样本来就不画
  const css = [...doc.querySelectorAll('style')].map((node) => ({ text: node.textContent ?? '', media: node.getAttribute('media') ?? '' }));
  const outside = new Set<string>();
  const add = (url: string | null | undefined): void => {
    if (url && !INLINE.test(url)) outside.add(url.trim());
  };
  for (const [selector, attribute] of FETCHED) for (const node of doc.querySelectorAll(selector)) add(node.getAttribute(attribute));
  for (const node of doc.querySelectorAll('[srcset]')) for (const one of node.getAttribute('srcset')!.split(/,\s+/)) add(one.trim().split(/\s/)[0]);
  for (const text of [...css.map((one) => one.text), ...[...doc.querySelectorAll('[style]')].map((node) => node.getAttribute('style')!)]) {
    const plain = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, a, b, c] of plain.matchAll(CSS_URL)) add(a ?? b ?? c);
    for (const [, url] of plain.matchAll(/@import\s+["']([^"']+)["']/gi)) add(url);
  }
  const scripted = doc.querySelector('script:not([type*="json" i])') !== null
    || [...doc.querySelectorAll('*')].some((node) => [...node.attributes].some(({ name, value }) => /^on/i.test(name) || /^\s*javascript:/i.test(value)));
  return { doc, css, scripted, outside: outside.size };
}

/* ---- 内容 ---- */

const CONFIG: Config = {
  RETURN_DOM_FRAGMENT: true,
  FORBID_TAGS: ['style', 'dialog'],
  FORBID_ATTR: ['autofocus', 'contenteditable', 'tabindex', 'accesskey', 'action', 'formaction', 'target', 'ping', 'srcset', 'background', 'autoplay', 'popovertarget', 'slot', 'part'],
  // 影子树里的 id、name 顶不掉页面上的名字，留着：样式要靠它们。
  SANITIZE_DOM: false,
};
let made: ReturnType<typeof DOMPurify> | undefined;
function purifier(): ReturnType<typeof DOMPurify> {
  if (made) return made;
  made = DOMPurify(window);
  made.addHook('afterSanitizeAttributes', (node) => {
    for (const { name, value } of [...node.attributes]) {
      const link = name === 'href' && node.localName === 'a';
      const fetches = /^(?:src|poster|data|href|xlink:href)$/.test(name) && !link && !INLINE.test(value);
      if (fetches || (name !== 'style' && [...value.matchAll(CSS_URL)].some(([, a, b, c]) => !INLINE.test(a ?? b ?? c ?? '')))) node.removeAttribute(name);
    }
  });
  return made;
}

/* ---- 样式 ---- */

interface Size {
  width: number;
  height: number;
}
/** 一串声明里要改的：地址、字符串（原样跳过）、取图的函数、按视图算的长度。 */
const VALUE = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*))\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:-webkit-)?image-set\(|\bsrc\(|\\|(?<![\w#.-])(-?(?:\d+\.?\d*|\.\d+))(rem|[sld]?v(?:w|h|i|b|min|max))\b/gi;
function plainValues(text: string): string {
  return text.replace(VALUE, (all: string, a?: string, b?: string, c?: string, count?: string, unit?: string) => {
    if (unit) return unit.toLowerCase() === 'rem' ? `calc(${count} * var(--ca-rem, 16px))` : `${count}cq${unit.toLowerCase().replace(/^[sld]?v/, '')}`;
    if (all === '\\') return ''; // 拿转义写出来的函数名躲得过上面几条
    if (/^(?:-webkit-)?image-set|^src/i.test(all)) return 'none(';
    if (!/^url/i.test(all)) return all;
    return INLINE.test(a ?? b ?? c ?? '') ? all : 'url("data:,")';
  });
}
const plainSelector = (text: string): string => text.replace(/"(?:[^"\\]|\\.)*"|\[[^\]]*\]|:root\b|(^|[\s,>+~(])(html|body)(?![\w-])/gi,
  (all: string, before?: string, tag?: string) => (tag ? `${before ?? ''}ca-${tag.toLowerCase()}` : all.toLowerCase() === ':root' ? '[data-ca-root]' : all));
/** 按这一块的宽高当场答：写宽高的媒体查询。 */
function plainMedia(text: string, size: Size): string {
  const say = (yes: boolean): string => (yes ? '(min-width: 0px)' : '(max-width: 0px)');
  const px = (count: string, unit: string): number => Number(count) * (unit.toLowerCase() === 'px' ? 1 : 16);
  return text
    .replace(/\((min|max)-(width|height):\s*([\d.]+)(px|r?em)\)/gi, (_, end: string, side: string, count: string, unit: string) => {
      const mine = size[side.toLowerCase() as keyof Size];
      return say(end.toLowerCase() === 'min' ? mine >= px(count, unit) : mine <= px(count, unit));
    })
    .replace(/\((width|height)\s*(<=|>=|<|>)\s*([\d.]+)(px|r?em)\)/gi, (_, side: string, than: string, count: string, unit: string) => {
      const [mine, other] = [size[side.toLowerCase() as keyof Size], px(count, unit)];
      return say(than === '<' ? mine < other : than === '>' ? mine > other : than === '<=' ? mine <= other : mine >= other);
    });
}

const isFont = (rule: CSSRule): boolean => rule instanceof CSSFontFaceRule;
function rewrite(holder: CSSStyleSheet | CSSGroupingRule | CSSKeyframesRule, size: Size): void {
  for (let i = holder.cssRules.length - 1; i >= 0; i -= 1) {
    const rule = holder.cssRules[i]! as CSSRule & { style?: CSSStyleDeclaration; selectorText?: string; media?: MediaList; cssRules?: CSSRuleList };
    // `:host` 会改到外面那一层；取外面字体的规则没有用。
    const drop = /:host|::slotted/i.test(rule.selectorText ?? '') || (isFont(rule) && [...rule.cssText.matchAll(CSS_URL)].some(([, a, b, c]) => !INLINE.test(a ?? b ?? c ?? '')));
    if (drop && 'deleteRule' in holder) {
      if (!(holder instanceof CSSKeyframesRule)) holder.deleteRule(i);
      continue;
    }
    if (rule.selectorText !== undefined) {
      const wanted = plainSelector(rule.selectorText);
      if (wanted !== rule.selectorText) rule.selectorText = wanted;
    }
    if (rule.style && !isFont(rule)) restyle(rule.style);
    if (rule.media) {
      const wanted = plainMedia(rule.media.mediaText, size);
      if (wanted !== rule.media.mediaText) rule.media.mediaText = wanted;
    }
    if (rule.cssRules) rewrite(rule as unknown as CSSGroupingRule, size);
  }
}
function restyle(style: CSSStyleDeclaration): void {
  const wanted = plainValues(style.cssText);
  if (wanted !== style.cssText) style.cssText = wanted;
}

const BASE = `
:host { all: initial; display: block; position: absolute; inset: 0; contain: strict; container-type: size; user-select: none; -webkit-user-select: none; }
ca-scroll { display: block; height: 100%; overflow: auto; overscroll-behavior: contain; touch-action: pan-x pan-y; }
ca-html { display: flow-root; box-sizing: border-box; min-height: 100%; color-scheme: light; color: CanvasText; font: 16px/normal serif; }
ca-body { display: block; margin: 8px; }
input, textarea, select, button { pointer-events: none !important; }`;

/** 画好的替身。 */
export interface Drawn {
  /** 一个字、一张图都没有。 */
  empty: boolean;
}

const painted = (style: CSSStyleDeclaration): boolean => style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none';

/** 把网页画进 `host` 的影子树，换掉原来画的。`size`：画内容的那一块多大（不含外面的缩放）；`style`：排在网页自己的样式前面，和给框的那一份加的同一句（`boot.ts` 的 withBoot）。 */
export function drawStill(host: HTMLElement, { doc, css }: StaticPage, size: Size, style = ''): Drawn {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const sheets = [{ text: BASE, media: '' }, { text: style, media: '' }, ...css].map(({ text, media }, n) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(media ? `@media ${media} {${text}}` : text);
    if (n > 0) rewrite(sheet, size);
    return sheet;
  });
  const [scroll, html, body] = ['ca-scroll', 'ca-html', 'ca-body'].map((name) => document.createElement(name)) as [HTMLElement, HTMLElement, HTMLElement];
  for (const [from, to] of [[doc.documentElement, html], [doc.body, body]] as const) {
    for (const name of ['id', 'class', 'style', 'lang', 'dir']) if (from.hasAttribute(name)) to.setAttribute(name, from.getAttribute(name)!);
    for (const { name, value } of from.attributes) if (name.startsWith('data-')) to.setAttribute(name, value);
  }
  html.setAttribute('data-ca-root', '');
  const scheme = doc.querySelector('meta[name="color-scheme" i]')?.getAttribute('content');
  if (scheme && !html.style.colorScheme) html.style.colorScheme = scheme;
  body.append(purifier().sanitize(doc.body.innerHTML, CONFIG) as unknown as DocumentFragment);
  html.append(body);
  scroll.append(html);
  for (const node of [html, ...html.querySelectorAll<HTMLElement>('[style]')]) if (node.hasAttribute('style')) restyle(node.style);
  for (const image of body.querySelectorAll('img:not([src])')) image.setAttribute('alt', image.getAttribute('alt') ?? '');
  root.adoptedStyleSheets = sheets;
  root.replaceChildren(scroll);

  // 根字号：量 100em 有多宽。读计算出来的字号，在设了最小字号的浏览器里会偏大。
  const ruler = document.createElement('div');
  ruler.style.cssText = 'position:absolute;visibility:hidden;width:100em;margin:0;padding:0;border:0';
  html.append(ruler);
  html.style.setProperty('--ca-rem', `${ruler.offsetWidth / 100}px`);
  ruler.remove();
  // 浏览器里根元素没写底色就用 body 的，都没写是这张网页自己那套深浅的底。
  if (!painted(getComputedStyle(html))) {
    const own = getComputedStyle(body);
    if (painted(own)) {
      const { backgroundColor, backgroundImage, backgroundSize, backgroundPosition, backgroundRepeat } = own;
      Object.assign(html.style, { backgroundColor, backgroundImage, backgroundSize, backgroundPosition, backgroundRepeat });
      body.style.setProperty('background', 'none', 'important');
    } else html.style.backgroundColor = 'Canvas';
  }
  const seen = body.innerText.trim() !== '' || body.querySelector('img[src], svg > *, input, textarea, button') !== null;
  return { empty: !seen };
}

/** 替身上的点按：网页链接交给 `open`，页内的锚自己滚过去，别的写法的链接原样交给 `elsewhere`（不给就不动）；按在别处照常是外面的。回答一个收掉它们的函数。 */
export function wireStill(host: HTMLElement, open: (url: string) => void, elsewhere?: (href: string) => void): () => void {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const at = (event: Event, selector: string): Element | null => (event.target instanceof Element ? event.target.closest(selector) : null);
  const click = (event: Event): void => {
    const link = at(event, 'a, area');
    if (!link) return;
    event.preventDefault();
    if (event.type !== 'click') return;
    const href = link.getAttribute('href') ?? '';
    if (/^https?:/i.test(href)) return open(href);
    if (href !== '' && !href.startsWith('#')) return elsewhere?.(href);
    const scroll = root.querySelector('ca-scroll');
    const target = /^#./.test(href) ? root.getElementById(decodeURIComponent(href.slice(1))) : null;
    if (scroll && target) scroll.scrollTop += (target.getBoundingClientRect().top - scroll.getBoundingClientRect().top) / (scroll.getBoundingClientRect().height / (scroll as HTMLElement).offsetHeight || 1);
  };
  // 点得动的东西、手指滚得动的内容，按下去归它；别的归外面（拖动这一块之类）。
  const press = (event: Event): void => {
    const scroll = root.querySelector('ca-scroll');
    const scrolls = scroll !== null && (scroll.scrollHeight > scroll.clientHeight || scroll.scrollWidth > scroll.clientWidth);
    if (at(event, 'a, area, summary, label') || ((event as PointerEvent).pointerType === 'touch' && scrolls)) event.stopPropagation();
  };
  const stay = (event: Event): void => event.preventDefault();
  // 键盘一直是外面的：点标签会把光标带进输入框，退出来。
  const focus = (event: Event): void => (event.target as HTMLElement).blur();
  const wired: [string, (event: Event) => void][] = [['click', click], ['auxclick', click], ['pointerdown', press], ['submit', stay], ['dragstart', stay], ['mousedown', stay], ['focusin', focus]];
  for (const [type, hear] of wired) root.addEventListener(type, hear);
  return () => {
    for (const [type, hear] of wired) root.removeEventListener(type, hear);
  };
}
