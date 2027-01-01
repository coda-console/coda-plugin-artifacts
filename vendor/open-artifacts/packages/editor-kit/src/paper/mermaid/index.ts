// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 用 Mermaid 把一段源码画成图。认得 Mermaid 的只有这个文件夹；外面只见到「一个元素加一张表」（drawers.ts 的 Figure）。
 * 用到才载入：没有图的文档连这个文件夹都不取。Mermaid 自己在插件里压着放（plugin/view/mermaid/），解开的那份向模块取，地址由宿主给。
 *
 * 图可能是别人写的，也可能是助手从网上抄来的，画的时候一个请求都不许出去。光靠画完再净化不够：Mermaid 量字时先把字和样式放进真页面，
 * 那时就去取了。所以画之前堵四处：它自己那道净化不收图片、内联样式、能取东西的属性；它的 `Image` 换成取不出东西的；
 * 安全和样子的设置图里自带的改不动；样式里要取东西的整张不画（{@link reachesOut}）。画完照样再净化一遍。
 */
import DOMPurify from 'dompurify';
import type { Drawer, Figure, Trouble } from '../drawers.ts';
import { cellsOf } from './cells.ts';
import { FAILED, REACHES_OUT, TOO_BIG, say } from './say.ts';

/** 线条：标准的。手绘是 `handDrawn`，只有一小半图种认它。 */
const LOOK = 'classic';
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif';
const COLOURS = {
  light: { page: '#ffffff', text: '#1f1e1c', dim: '#76736c', line: '#e4e2dc', soft: '#f5f4f0', edge: '#98938a', rim: '#cbc7bc', deep: '#ebe8e0', group: '#fbfaf8', hue: ['#e6dfcd', '#d5dfd4', '#d6dde6', '#e5d6d3'] },
  dark: { page: '#20201e', text: '#ecebe6', dim: '#9b988f', line: '#37362f', soft: '#2a2a27', edge: '#7f7b70', rim: '#4c4a42', deep: '#33322d', group: '#242421', hue: ['#4d4737', '#3b4a3c', '#3a4552', '#52403d'] },
};
/** 深色里看过、字都看得清的几种。别的不认深色，画成浅的、垫一块浅底。 */
const DARK = /^\s*(?:flowchart|graph|swimlane|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|quadrantChart|xychart|mindmap|timeline|journey|gitGraph|kanban|block|treemap|requirement)/;

interface Mermaid {
  initialize(config: object): void;
  render(id: string, text: string): Promise<{ svg: string; diagramType: string }>;
}

/* ---- 载入 ---- */

/** 图片格会 `new Image()` 去取：在它那份脚本里换成取不出东西的，别处不受影响。圈起来用花括号，不用函数：它靠顶层的 `var` 把自己挂到全局。 */
const WALL = ['{ const Image = class { set src(_) {} decode() { return Promise.reject(new Error("no-image")); } };\n', '\n}'] as const;
let loading: Promise<Mermaid> | null = null;

/** 宿主的 `libs` 能力（plugin/view/host/capabilities/index.mjs）里用到的。 */
interface Libs {
  mermaid: string;
}

async function fetched(): Promise<Mermaid> {
  const runtime = (globalThis as { openartifacts?: { use(name: 'libs'): Promise<Libs | null> } }).openartifacts;
  const address = (await runtime?.use('libs'))?.mermaid;
  if (!address) throw new Error('宿主没给画图脚本的地址');
  const answer = await fetch(address);
  if (!answer.ok) throw new Error(`没取到画图脚本：${answer.status}`);
  const script = await answer.blob();
  const url = URL.createObjectURL(new Blob([WALL[0], script, WALL[1]], { type: 'text/javascript' }));
  const tag = document.createElement('script');
  try {
    await new Promise<unknown>((done, failed) => {
      tag.onload = done;
      tag.onerror = () => failed(new Error('画图的脚本没跑起来'));
      tag.src = url;
      document.head.append(tag);
    });
  } finally {
    URL.revokeObjectURL(url);
    tag.remove();
  }
  return (globalThis as unknown as { mermaid: Mermaid }).mermaid;
}
/** 没取到的不记着，下次再取。 */
const load = (): Promise<Mermaid> =>
  (loading ??= fetched().catch((error) => {
    loading = null;
    throw error;
  }));

/* ---- 设置 ---- */

/** 图里自带的设置（开头的 ---、%%{init}%%）改不动的：安全、上限，和跟着我们走的样子。 */
const LOCKED = [
  'secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'dompurifyConfig', 'theme', 'themeCSS', 'themeVariables', 'darkMode', 'look', 'handDrawnSeed',
  'fontFamily', 'altFontFamily', 'fontSize', 'htmlLabels', 'deterministicIds', 'deterministicIDSeed', 'logLevel', 'arrowMarkerAbsolute', 'legacyMathML', 'forceLegacyMathML',
];
/** Mermaid 量字以前自己先过的那一道。 */
const FIRST_WASH = {
  FORBID_TAGS: [
    'style', 'img', 'image', 'picture', 'source', 'video', 'audio', 'iframe', 'object', 'embed', 'link', 'form', 'input', 'button', 'textarea', 'select', 'a', 'use', 'feImage', 'foreignObject',
    'animate', 'set', 'animateTransform', 'animateMotion', 'script',
  ],
  FORBID_ATTR: ['style', 'src', 'srcset', 'background', 'poster', 'href', 'xlink:href', 'mask', 'filter', 'clip-path', 'cursor', 'marker-start', 'marker-mid', 'marker-end'],
};

function settings(dark: boolean): Record<string, unknown> {
  const c = COLOURS[dark ? 'dark' : 'light'];
  const wide = { useMaxWidth: false };
  const hues = Array.from({ length: 12 }, (_, n) => {
    const hue = c.hue[n % 4]!;
    return {
      [`cScale${n}`]: hue, [`cScaleLabel${n}`]: c.text, [`cScaleInv${n}`]: c.edge, [`cScalePeer${n}`]: c.edge, [`pie${n + 1}`]: hue,
      [`git${n % 8}`]: hue, [`gitBranchLabel${n % 8}`]: c.text, [`fillType${n % 8}`]: hue,
    };
  });
  return {
    startOnLoad: false, securityLevel: 'strict', secure: LOCKED, dompurifyConfig: FIRST_WASH, suppressErrorRendering: true, deterministicIds: true, logLevel: 5,
    theme: 'base', look: LOOK, handDrawnSeed: 7, darkMode: dark, fontFamily: FONT, fontSize: 15, htmlLabels: true, maxTextSize: 50_000, maxEdges: 500,
    themeVariables: {
      darkMode: dark, fontFamily: FONT, fontSize: '15px', background: c.page, mainBkg: c.soft, primaryColor: c.soft, primaryTextColor: c.text, primaryBorderColor: c.edge,
      secondaryColor: c.deep, secondaryTextColor: c.text, secondaryBorderColor: c.edge, tertiaryColor: c.page, tertiaryTextColor: c.text, tertiaryBorderColor: c.line,
      lineColor: c.dim, textColor: c.text, titleColor: c.text, nodeBorder: c.edge, nodeTextColor: c.text, clusterBkg: c.group, clusterBorder: c.rim, edgeLabelBackground: c.page,
      ...Object.assign({}, ...hues),
      pieStrokeColor: c.edge, pieOuterStrokeColor: c.edge, pieStrokeWidth: '1px', pieOuterStrokeWidth: '1px', pieOpacity: '1',
      xyChart: {
        backgroundColor: c.page, titleColor: c.text, xAxisLabelColor: c.text, xAxisTitleColor: c.text, xAxisTickColor: c.edge, xAxisLineColor: c.edge,
        yAxisLabelColor: c.text, yAxisTitleColor: c.text, yAxisTickColor: c.edge, yAxisLineColor: c.edge, plotColorPalette: [c.hue[2], c.edge, c.hue[1], c.hue[3]].join(','),
      },
      noteBkgColor: c.deep, noteTextColor: c.text, noteBorderColor: c.edge, labelBoxBkgColor: c.soft, labelBoxBorderColor: c.edge, labelTextColor: c.text,
      actorBkg: c.soft, actorBorder: c.edge, actorTextColor: c.text, actorLineColor: c.edge, signalColor: c.dim, signalTextColor: c.text,
    },
    // 连线上的字原来是半透明的底，线会从字里穿过去；底色跟着放它的那一页。图标（套在里面的 svg）的颜色写在内联样式里，被净化掉了，在这里补。
    themeCSS: `.edgeLabel rect, .edgeLabel .background, .labelBkg { opacity: 1 !important; } .edgeLabel rect { fill: var(--md-page) !important; } .labelBkg, .edgeLabel p { background-color: var(--md-page) !important; }
      svg * { fill: none; stroke: ${c.dim}; stroke-width: 2px; } svg text { fill: ${c.dim}; stroke: none; } svg > g > rect:first-child { fill: ${c.soft}; stroke: none; }`,
    flowchart: { htmlLabels: true, ...wide, subGraphTitleMargin: { top: 4, bottom: 10 } }, class: { htmlLabels: true, ...wide },
    sequence: wide, state: wide, er: wide, gantt: wide, pie: wide, mindmap: wide, timeline: wide, journey: wide,
  };
}

/* ---- 不画的 ---- */

/** 太大、或者几个字就能让它转半天的：Mermaid 在页面这条线上算，开始了就停不下来。上限是量出来的，都在一秒上下。 */
export function tooBig(code: string): boolean {
  const body = code.replace(/^\s*%%.*$/gm, '');
  const rows = body.split('\n').filter((line) => line.trim() !== '').length;
  const kind = /^\s*(?:---[\s\S]*?\n\s*---\s*)?\s*([a-zA-Z-]+)/.exec(body)?.[1] ?? '';
  return code.length > 20_000 || rows > 400 || (kind === 'mindmap' && rows > 160) || (body.match(/^\s*subgraph\b/gm)?.length ?? 0) > 100
    || (kind.startsWith('block') && /:\s*\d{3,}|columns\s+\d{4,}/.test(body)) || (kind.startsWith('packet') && /\d{5,}/.test(body));
}

const point = (n: number): string => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ');
/** `#117;`、`\75` 这种写法还原成字。 */
const spelled = (text: string): string =>
  text.replace(/#(\d{1,6});/g, (_, n: string) => point(Number(n))).replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) => point(parseInt(hex, 16))).replace(/\\(.)/g, '$1');
/** 会取东西的 CSS 函数；名字前面连着字的（`getImage(`）不算。 */
const calls = (names: string): RegExp => new RegExp(`(?<!\\w)(?:${names})\\s*\\(|@import`, 'i');
const ANY_CALL = calls('url|image|image-set|(?:-webkit-)?cross-fade|element|paint|src');
/** 其中现在的浏览器真会去取的。 */
const REAL_CALL = calls('url|(?:-webkit-)?image-set');
const writes = (text: string, call: RegExp): boolean => {
  const bare = text.replace(/<[^>]*>/g, '');
  return [text, bare, spelled(text), spelled(bare)].some((one) => call.test(one));
};
/**
 * 图里的样式写了要去取的东西。只看真写样式的地方：开头的设置整块；`classDef`、`style` 这些词往后（同一行查全，再往后只查真会取的：有的图样式能折行）；
 * 象限图点后面的颜色。样式里引号挡不住，Mermaid 按逗号拆开再拼。
 */
export function reachesOut(code: string): boolean {
  const front = /^\s*---[\s\S]*?(?:\n\s*---|$(?![\s\S]))/.exec(code)?.[0] ?? '';
  if ([front, ...(code.match(/%%\{[\s\S]*?(?:\}%%|$(?![\s\S]))/g) ?? [])].some((one) => writes(one, ANY_CALL))) return true;
  const styled = /^\s*quadrantChart\b/m.test(code) ? /(?:color|fill|stroke|classDef|style)/gi : /(?:^|[\s;}])(?:classDef|style|linkStyle|cssClass|Update\w+Style|rect|box)(?=[\s(])/gim;
  const at = [...code.matchAll(styled)].map((one) => one.index);
  return at.length > 0 && (writes(code.slice(at[0]), REAL_CALL) || at.some((from) => writes(/^\s*[^\n\r]*/.exec(code.slice(from))![0], ANY_CALL)));
}

/* ---- 画完再净化 ---- */

const HERE_ONLY = /^(?:[^(]*url\(\s*["']?#[\w.:-]+["']?\s*\))+[^(]*$/i;
const purifier = DOMPurify(window);
purifier.addHook('uponSanitizeAttribute', (_, data) => {
  const { attrName, attrValue } = data;
  if (attrName === 'href' || attrName === 'xlink:href') data.keepAttr = /^#[\w-]+$/.test(attrValue);
  else if (/url\(/i.test(attrValue) && !HERE_ONLY.test(attrValue)) data.keepAttr = false;
});
purifier.addHook('uponSanitizeElement', (node) => {
  if (node.nodeName.toLowerCase() !== 'style') return;
  const css = node.textContent ?? '';
  if (/@import|@font-face|image-set|image\(|src\s*:|\\/i.test(css) || /url\((?!\s*["']?#)/i.test(css)) node.textContent = '';
});
function wash(svg: string): SVGSVGElement | null {
  // 带 click 的格子，位置写在外面那层 <a> 上：换成 <g>，链接没了、位置还在。
  const fragment = purifier.sanitize(svg.replace(/<(\/?)a(?=[\s>])/g, '<$1g'), {
    USE_PROFILES: { svg: true, svgFilters: true, html: true, mathMl: true }, ADD_TAGS: ['foreignObject', 'use'], ADD_ATTR: ['dominant-baseline'], HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_TAGS: [
      'script', 'image', 'img', 'a', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio', 'source', 'link', 'meta', 'base',
      'animate', 'animateMotion', 'animateTransform', 'animateColor', 'set', 'feImage',
    ],
    ALLOW_DATA_ATTR: true, RETURN_DOM_FRAGMENT: true,
  }) as unknown as DocumentFragment;
  return fragment.querySelector('svg');
}

/* ---- 放进页面以后 ---- */

/**
 * 分组的标题挪到左上角，盖到连线上面、垫一块分组的底色：不管线从哪进来都压不着它。状态图、泳道的标题本来就有自己的一条。
 * 挪走以后标题不在分组那个元素里了，所以对位置的表（cells.ts）先做好，记着 `label`。
 */
function aside(svg: SVGSVGElement): void {
  for (const box of svg.querySelectorAll<SVGGElement>('g.cluster')) {
    if (box.closest('.statediagram') || box.matches('.swimlane')) continue;
    const label = box.querySelector<SVGGElement>(':scope > .cluster-label');
    const y = /translate\([^,]+,\s*([^)]+)\)/.exec(label?.getAttribute('transform') ?? '')?.[1];
    const edge = [...box.querySelectorAll<SVGGraphicsElement>('rect, path')].find((one) => !label?.contains(one) && one.getBBox().width > 0);
    if (!label || y === undefined || !edge) continue;
    const { x, width } = edge.getBBox();
    if (label.getBBox().width + 24 < width) label.setAttribute('transform', `translate(${x + 12}, ${y})`);
    label.querySelector<HTMLElement>('foreignObject > div')?.style.setProperty('background', 'var(--md-group)');
    const layer = box.closest('g.clusters')?.parentElement;
    if (!layer) continue;
    label.classList.add('cluster');
    layer.append(label);
  }
}
/** 图里最小的字多大。 */
function smallest(svg: SVGSVGElement): number {
  let least = Infinity;
  for (const one of svg.querySelectorAll('text, foreignObject')) {
    if (one.textContent?.trim()) least = Math.min(least, parseFloat(getComputedStyle(one.querySelector('span, p, tspan') ?? one).fontSize) || Infinity);
  }
  return least;
}

function figure(svg: SVGSVGElement, cells: Figure['cells'], own: 'light' | null, dark: boolean): Figure {
  const { width, height } = svg.viewBox.baseVal;
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.style.cssText = `display: block; max-width: none; --md-group: ${COLOURS[dark ? 'dark' : 'light'].group}`;
  if (own) svg.style.cssText += '; --md-page: #ffffff; background: #ffffff; color: #1f1e1c; border-radius: 8px';
  let least = 0;
  const size = (scale: number): void => {
    svg.style.width = `${Math.floor(width * scale)}px`;
    svg.style.height = `${Math.ceil(height * scale)}px`;
  };
  size(1);
  return {
    element: svg,
    cells,
    fit(room, words) {
      // 没露出来时量不了，下次再说。
      if (least === 0) {
        if (svg.getBoundingClientRect().width === 0) return;
        aside(svg);
        least = smallest(svg);
      }
      size(Math.min(1, Math.max(room / width, Math.min(1, words / least))));
    },
  };
}

/* ---- 画 ---- */

let count = 0;
/** 现在照哪一套设置画。 */
let set: string | null = null;

async function render(mermaid: Mermaid, code: string, dark: boolean): Promise<{ svg: string; diagramType: string }> {
  const config = settings(dark);
  const use = (name: string, more: object = {}): void => {
    if (set === name) return;
    mermaid.initialize({ ...config, ...more });
    set = name;
  };
  use(dark ? 'dark' : 'light');
  count += 1;
  try {
    return await mermaid.render(`md-figure-${count}`, code);
  } catch (error) {
    // 思维导图碰上某些个数会算出一条没有路径的边，抛它内部的错：换一点间距就过。
    if (!(error instanceof TypeError) || !/^\s*mindmap\b/m.test(code)) throw error;
    use('mindmap', { mindmap: { useMaxWidth: false, padding: 11 } });
    return await mermaid.render(`md-figure-${count}`, code);
  }
}

const kindOnly = (code: string): string => code.replace(/^\s*---[\s\S]*?\n\s*---[ \t]*\n/, '').replace(/%%\{[\s\S]*?\}%%/g, '').replace(/^\s*%%.*$/gm, '').trim();

async function draw(code: string, dark: boolean): Promise<Figure | Trouble> {
  if (tooBig(code)) return { line: null, words: TOO_BIG };
  if (reachesOut(code)) return { line: null, words: REACHES_OUT };
  const mermaid = await load();
  const own = dark && !DARK.test(kindOnly(code)) ? 'light' : null;
  try {
    const { svg, diagramType } = await render(mermaid, code, dark && !own);
    const element = wash(svg);
    if (!element?.viewBox.baseVal?.width) return { line: null, words: FAILED };
    return figure(element, cellsOf(code, diagramType, element), own, dark && !own);
  } catch (error) {
    return /no-image/.test(String((error as Error)?.message)) ? { line: null, words: REACHES_OUT } : say(error, code);
  }
}

let last: Promise<unknown> = Promise.resolve();
export const drawer: Drawer = {
  load,
  /** 一张画完再画下一张：设置是整个 Mermaid 共用的一份，两张同时画会串。脚本没取到就抛错。 */
  draw(code, dark) {
    const drawn = last.then(() => draw(code, dark));
    last = drawn.catch(() => {});
    return drawn;
  },
};
