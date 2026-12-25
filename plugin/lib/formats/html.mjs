// 网页（.html、.htm）的格式适配器（接口见 formats/index.mjs）。整份文字的那些做法在 text-file.mjs，这里只有网页自己的：标题怎么认、批注怎么锚在元素上。
// 界面里还不能打开这种文件：没有 home（不进「全部文件」）、没有 kit（不收面板）。
//
// 批注的 location：{ text, element }，见 html/anchor.mjs；只有 text 的（选中的地方不在任何元素里）和文档一样，按一段文字算。
import { flat, headings, lineOf, pageOf } from '../html/page.mjs';
import { anchorAround, findAnchor, followAnchor, isElementAnchor } from '../html/anchor.mjs';
import { heavy } from '../html/folds.mjs';
import { BufferError } from '../errors.mjs';
import { TEXT_KIND } from '../protocols.mjs';
import { makeAnchor } from '../text/anchor.mjs';
import { FOLDED, folded, foldsOf } from '../text/folds.mjs';
import { oneLine } from '../text.mjs';
import { TEXT_PATH, body, placesLabel, placesOf, textMembers, textOf } from './text-file.mjs';

const FILE = '网页';
/** 网页常把图片、字体、脚本库整个写在里面，比文档大得多。 */
export const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const mb = (bytes) => (Math.ceil((bytes / 1024 ** 2) * 10) / 10).toFixed(1).replace(/\.0$/, '');
/** 太大没打开：码还是 bad_file（文件读不了），另带 tooLarge：现在多大、最多多大（字节），外壳凭它和「文件坏了」分开。 */
const tooLarge = (bytes) => new BufferError('bad_file', `这个网页有 ${mb(bytes)} MB，最大 ${mb(MAX_PAGE_BYTES)} MB，没有打开。只想看它的话，用 Coda 自带的预览`, { tooLarge: { bytes, max: MAX_PAGE_BYTES } });
const plain = textMembers({ headings, file: FILE, maxBytes: MAX_PAGE_BYTES, tooLarge });

const said = (words) => (words ? `「${oneLine(words, 60)}」` : '');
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

/** 批注锚着的元素现在在哪、把握几成，写给助手看。 */
function where(text, location) {
  const { element: was, text: anchor } = location;
  const page = pageOf(text);
  const found = findAnchor(text, location);
  const one = found.element;
  if (was.seen !== undefined) {
    const what = `脚本画出来的${said(was.seen) || '一块'}`;
    if (!one) return `${what}，原来在 ${recorded(was)} 里，这个元素已经找不到了`;
    const at = was.seen ? text.indexOf(was.seen) : -1;
    const source = !was.seen ? '' : at < 0 ? '；源码里没有这几个字' : `；源码第 ${lineOf(page, at)} 行有这几个字`;
    return `${what}，在${found.sure === 'exact' ? '' : found.sure === 'likely' ? '（多半是）' : '（说不准，可能是）'}第 ${lineOf(page, one.start)} 行 ${tagOf(text, one)} 里${source}`;
  }
  const mine = was.part ? `${said(quoteOf(anchor))}，在 ${recorded(was)} 里` : recorded(was);
  if (!one) return `原来的 ${mine}，已经找不到了（删掉了，或改得认不出）`;
  const twins = found.twins ? `；一模一样的有 ${found.twins.count} 个，这是第 ${found.twins.index} 个` : '';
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
    if (location.element.seen !== undefined) return undefined;
    const { touched, location: next } = followAnchor(location, textOf(before) ?? '', textOf(after) ?? '');
    return { touched, location: next };
  },
  /** 助手写成之后，锚着的元素到哪去了（见 formats/index.mjs）。 */
  moveAnchor(location, before, after, spans) {
    if (!isElementAnchor(location)) return undefined;
    const { element: was, text: anchor } = location;
    const old = findAnchor(before, location);
    if (!old.element) return null;
    const moved = followAnchor(location, before, after, spans);
    const quote = oneLine(was.seen ?? (was.part ? quoteOf(anchor) : nameOf(before, old.element)), 80);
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
    if (!isElementAnchor(location)) return plain.anchorSummary(thread);
    return { quote: location.element.part || location.element.seen !== undefined ? oneLine(location.element.seen ?? quoteOf(location.text), 80) : recorded(location.element) };
  },
  describeAnchor(thread, documents) {
    return isElementAnchor(thread.location) ? where(body(documents) ?? '', thread.location) : plain.describeAnchor(thread, documents);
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
