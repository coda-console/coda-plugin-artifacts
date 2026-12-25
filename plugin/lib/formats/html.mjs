// 网页（.html、.htm）的格式适配器（接口见 formats/index.mjs）。整份文字的那些做法在 text-file.mjs，这里只有网页自己的：标题怎么认、批注怎么锚在元素上。
// 给了路径才打得开：没有 home（不进「全部文件」）。可调面板的现成算法是 proposal/kits/html.mjs，页面里（view/host/formats/html.mjs）跑的是同一份。
//
// 批注的 location：{ text, element, view? }，见 html/anchor.mjs；只有 text 的（选中的地方不在任何元素里）和文档一样，按一段文字算；指着整页、源码里又没有写 <body> 的是 { whole, view? }。
import { flat, headings, lineOf, pageOf } from '../html/page.mjs';
import { anchorAround, anchorOf, findAnchor, followAnchor, isElementAnchor, stayed } from '../html/anchor.mjs';
import { heavy } from '../html/folds.mjs';
import { htmlKit } from '../proposal/kits/html.mjs';
import { BufferError } from '../errors.mjs';
import { isPageTag, kindOf, quoted, sectionOf } from '../html/say.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../protocols.mjs';
import { makeAnchor } from '../text/anchor.mjs';
import { FOLDED, folded, foldsOf } from '../folds.mjs';
import { oneLine } from '../text.mjs';
import { TEXT_PATH, body, placesLabel, placesOf, textMembers, textOf } from './text-file.mjs';

const FILE = '网页';
/** 网页常把图片、字体、脚本库整个写在里面，比文档大得多。 */
export const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const mb = (bytes) => (Math.ceil((bytes / 1024 ** 2) * 10) / 10).toFixed(1).replace(/\.0$/, '');
/** 太大没打开：码还是 bad_file（文件读不了），另带 tooLarge：现在多大、最多多大（字节），外壳凭它和「文件坏了」分开。 */
const tooLarge = (bytes) => new BufferError('bad_file', `这个网页有 ${mb(bytes)} MB，最大 ${mb(MAX_PAGE_BYTES)} MB，没有打开。只想看它的话，用 Coda 自带的预览`, { tooLarge: { bytes, max: MAX_PAGE_BYTES } });
const plain = textMembers({ headings, file: FILE, maxBytes: MAX_PAGE_BYTES, tooLarge });

const said = (words) => quoted(words);
const tagOf = (text, one) => `\`${oneLine(text.slice(one.start, one.tagEnd), 80)}\``;
/** 一个元素的说法：开始标签和它的字。 */
const nameOf = (text, one) => `${tagOf(text, one)}${said(one.words)}`;
/** 记下来的样子：认不回来时只能照它说。 */
const recorded = ({ tag, attrs, words }) => `\`${oneLine(`<${tag}${attrs.filter(([name]) => name === 'id' || name === 'class').map(([name, value]) => ` ${name}="${value}"`).join('')}>`, 80)}\`${said(words)}`;
const quoteOf = ({ quote, tail }) => flat(tail === undefined ? quote : `${quote}…${tail}`);

function rowsOf(page, start, end) {
  const [first, last] = [lineOf(page, start), lineOf(page, Math.max(start, end - 1))];
  return `第 ${first === last ? first : `${first}～${last}`} 行`;
}

const FAR = 200; // 一样东西横竖都不到这么大，点在它的哪里就不用说
const at = ({ at: [x, y] }) => `从左 ${Math.round(x * 100)}%、从上 ${Math.round(y * 100)}%`;
/** 指着空处时后面跟的那几样。 */
const around = ({ beside, wide, ...view }) => `（${at(view)}${beside ? `，旁边最近的是${kindOf(beside.tag, beside.words)}` : ''}；当时网页宽 ${wide}）`;
/** 一样东西够大时，点在它的哪里。 */
const pointed = (view) => (view?.at && !view.empty && Math.max(...view.of) > FAR ? `；点在${at(view)} 处` : '');
/** 源码里没有写 <body> 的网页上，指着整页或整页里的一点。 */
const wholePage = ({ seen, view }) => (seen ? `脚本画出来的${said(seen.words) || '一块'}${view.empty ? `的空白处${around(view)}` : pointed(view)}；源码里没有装着它的标签` : view.empty ? `整页的空白处${around(view)}` : '整页');

/** 一份模板在画面上抄出了好几份，指的是哪一份。 */
const copies = ({ seen }) => (seen?.copy ? `；它在画面上有 ${seen.copy[1]} 份，指的是第 ${seen.copy[0] + 1} 份${said(seen.words)}` : '');

/** 指着空处的：哪一节、哪一块、在它的哪里。 */
function blank(text, { element: was, view }, { sure, element: one }) {
  if (!one) return `原来的 ${recorded(was)} 的空白处${around(view)}，这一块已经找不到了（删掉了，或改得认不出）`;
  const line = `第 ${lineOf(pageOf(text), one.start)} 行`;
  const section = isPageTag(one.tag) ? null : sectionOf(one);
  const now = isPageTag(one.tag) ? `整页的空白处${around(view)}；源码${line}的 ${tagOf(text, one)}`
    : section?.own ? `${said(section.words)}这一节的空白处${around(view)}；源码${line}的 ${tagOf(text, one)}`
      : `${section ? `${said(section.words)}这一节里，` : ''}${line} ${tagOf(text, one)} 的空白处${around(view)}`;
  return sure === 'exact' ? now : sure === 'likely' ? `多半是${now}（改过，照样子认的）` : `说不准，可能是${now}；原来的是 ${recorded(was)} 的空白处`;
}

/** 批注锚着的元素现在在哪、把握几成，写给助手看。 */
function where(text, location) {
  const { element: was, text: anchor, view } = location;
  const page = pageOf(text);
  const found = findAnchor(text, location);
  const one = found.element;
  if (was.seen?.trail) {
    const what = `脚本画出来的${said(was.seen.words) || '一块'}${view?.empty ? `的空白处${around(view)}` : pointed(view)}`;
    if (!one) return `${what}，原来在 ${recorded(was)} 里，这个元素已经找不到了`;
    const written = was.seen.words ? text.indexOf(was.seen.words.trim()) : -1;
    const source = !was.seen.words || view?.empty ? '' : written < 0 ? '；源码里没有这几个字' : `；源码第 ${lineOf(page, written)} 行有这几个字`;
    return `${what}，在${found.sure === 'exact' ? '' : found.sure === 'likely' ? '（多半是）' : '（说不准，可能是）'}第 ${lineOf(page, one.start)} 行 ${tagOf(text, one)} 里${source}`;
  }
  const twins = `${found.twins ? `；一模一样的有 ${found.twins.count} 个，这是第 ${found.twins.index} 个` : ''}${one ? copies(was) : ''}${pointed(view)}`;
  if (view?.empty) return `${blank(text, location, found)}${twins}`;
  const mine = was.part ? `${said(quoteOf(anchor))}，在 ${recorded(was)} 里` : recorded(was);
  if (!one) return `原来的 ${mine}，已经找不到了（删掉了，或改得认不出）`;
  const now = !was.part ? `${rowsOf(page, one.start, one.end)} ${nameOf(text, one)}`
    : found.part ? `${rowsOf(page, found.part.start, found.part.end)}${said(text.slice(found.part.start, found.part.end))}，在 ${tagOf(text, one)} 里`
      : `${rowsOf(page, one.start, one.end)} ${nameOf(text, one)} 里，原来说的${said(quoteOf(anchor))}改过或删掉了`;
  if (found.sure === 'exact') return `${now}${twins}`;
  if (found.sure === 'likely') return `多半是${now}${twins}（改过，照样子认的）`;
  return `说不准，可能是${now}${twins}；原来的是 ${mine}`;
}

export const htmlFormat = Object.freeze({
  name: 'html',
  extensions: ['.html', '.htm'],
  labels: { file: FILE, entity: '元素', persistedPaths: TEXT_PATH, at: '原文片段', atMany: '片段' },
  ...plain,
  kit: htmlKit,
  panelGuide: '写法见技能 html 的 references/tweak-panel.md',
  proposalHint: (toolName) => `人说不准要改成什么样、想自己挑时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：at 填要改处的一小段原文（恰好出现一次），compute 里用 kit 改样式（写法见技能 html 的 references/tweak-panel.md）。`,
  splitText: true,
  folds: heavy,
  versionForAgent(documents, how) {
    const text = body(documents);
    if (!how.full || text === null) return plain.versionForAgent(documents, how);
    const folds = foldsOf(text, heavy);
    return { text: folded(text, folds), ...(folds.length > 0 ? { folded: FOLDED } : {}) };
  },
  /** 整个文件就是一份网页（pages.mjs）。 */
  page: { path: (card) => (card === undefined ? TEXT_PATH : null), text: textOf },

  /** 碰没碰到锚着的元素，以及锚跟到新文字上的样子。脚本画出来的不知道出自哪一段源码：回答 undefined，整份里任何改动都算。 */
  anchorTouched(location, before, after) {
    if (!isElementAnchor(location)) return plain.anchorTouched(location, before, after);
    if (location.element.seen?.trail) return undefined;
    const { touched, location: next } = followAnchor(location, textOf(before) ?? '', textOf(after) ?? '');
    return { touched, location: next };
  },
  /**
   * 文件变了（助手直接改文件、人在别处改、经工具改都算），存下的锚该换成什么样；不用换回答 null。只靠两份文字认，不知道换了哪几段。
   * 旧锚自己还认得出同一个的不换：账不用每次都写，改回去时也还是原来的凭据。跟到的最多和原来一样准，猜的记下来还是猜的。
   */
  followAnchor(location, changes) {
    const change = changes.find((one) => one.path === TEXT_PATH);
    const [before, after] = [textOf(change?.before), textOf(change?.after)];
    if (!isElementAnchor(location) || before === null || after === null || before === after) return null;
    const moved = followAnchor(location, before, after);
    const again = findAnchor(after, location);
    const guessed = ({ element, part }) => {
      const { element: { seen, part: few }, view } = location;
      const next = anchorOf(after, element.n, { seen, view, sure: 'guess', ...(few && part ? { from: part.start, to: part.end } : {}) });
      return { ...location, ...next, ...(few && !part ? { text: location.text, element: { ...next.element, part: true } } : {}) };
    };
    if (!moved.element) {
      const near = again.element ? null : stayed(location, before, after);
      return near && guessed(near);
    }
    if (moved.sure === 'guess') return again.element ? null : guessed(moved);
    if (again.sure === 'exact' && moved.sure !== 'exact') return null; // 又和留话时一字不差了：改回去、放回来的
    if (again.element === moved.element) {
      const same = again.part?.start === moved.part?.start && again.part?.end === moved.part?.end;
      return same && again.sure === moved.sure ? null : moved.location;
    }
    if (moved.sure === 'likely') {
      // 认到的这一个改之前就在，那时它不是指着的那一个：指着的删掉了，不挂到旁边长得像的上。
      const old = pageOf(before).byHash.get(moved.element.hash);
      if (old && !old.includes(findAnchor(before, location).element)) return null;
    }
    return moved.location;
  },
  /** 助手写成之后，锚着的元素到哪去了（见 formats/index.mjs）。 */
  moveAnchor(location, before, after, spans) {
    if (!isElementAnchor(location)) return undefined;
    const { element: was, text: anchor } = location;
    const old = findAnchor(before, location);
    if (!old.element) return null;
    const moved = followAnchor(location, before, after, spans);
    const quote = oneLine(was.seen?.trail ? was.seen.words : was.part ? quoteOf(anchor) : nameOf(before, old.element), 80);
    if (!moved.element) return { touched: true, quote, now: null, location: null, renew: false };
    const place = moved.part ?? moved.element;
    const again = moved.sure === 'exact' ? findAnchor(after, location) : null;
    return {
      touched: moved.touched,
      quote,
      now: { line: lineOf(pageOf(after), place.start), quote: oneLine(moved.part ? after.slice(place.start, place.end) : nameOf(after, moved.element), 80), ...(moved.sure === 'exact' ? {} : { sure: moved.sure }) },
      location: moved.sure === 'guess' ? null : moved.location,
      renew: again !== null && (again.sure !== 'exact' || again.element !== moved.element),
    };
  },
  anchorSummary(thread) {
    const { location } = thread;
    if (location?.whole === true && location.view) return { quote: location.seen?.words || (location.view.empty ? '整页的空白处' : '整页') };
    if (!isElementAnchor(location)) return plain.anchorSummary(thread);
    const { element: was, view } = location;
    const quote = was.seen?.trail ? oneLine(was.seen.words, 80) || '脚本画出来的一块' : was.part ? oneLine(quoteOf(location.text), 80) : recorded(was);
    return { quote: view?.empty ? `${quote}的空白处` : quote };
  },
  describeAnchor(thread, documents) {
    const { location } = thread;
    if (location?.whole === true && location.view) return wholePage(location);
    return isElementAnchor(location) ? where(body(documents) ?? '', location) : plain.describeAnchor(thread, documents);
  },
  /** 助手在一处原文上新开批注时的锚点：`snippets` 是原文片段，每个都要恰好出现一次；锚在包住第一个的最里面那个元素上。 */
  anchorFor(snippets, documents) {
    const text = body(documents) ?? '';
    const places = placesOf(text, snippets);
    const [{ start, end }] = places;
    return { anchor: '', label: placesLabel(text, places), location: anchorAround(text, start, end) ?? { text: makeAnchor(text, start, end) } };
  },
  editHint: (toolName) => `要改网页：先用 ${toolName(TEXT_KIND, 'read')} 读，再用 ${toolName(TEXT_KIND, 'write')} 改要改的那几处，不要把整份重新排版；不要直接改文件，那样归不到条目上（见技能 html）。`,
});
