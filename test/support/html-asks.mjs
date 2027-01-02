// 「请助手做」网页那几个词的做法和判法。做法从技能 html 的 references/asks.md 里读，不另有一套；
// 判法只看改之前、改之后的源码（指出来类看标在哪、说了什么；给几个挑的看采纳每一项之后的源码），允许改哪、什么必须留着都照题目上标的，
// 不读给助手的数据，也不用实现算出来的范围。单测和真的助手考试用同一份。
// 这里量不了画面：「手机上排好」有没有横向滚动、旋钮停着时画面是不是一模一样，要有浏览器的那一关。
import { readFileSync } from 'node:fs';
import { pageOf } from '../../plugin/lib/html/page.mjs';
import { apart, backdrop, cascade, contrast, hue, lightness, rgbOf } from './html-cascade.mjs';

// ---- 做法 ----
const text = readFileSync(new URL('../../plugin/skills/html/references/asks.md', import.meta.url), 'utf8');
const [, , ...bodies] = text.split(/^## /m);
const titled = (body, mark) => body.split(mark).map((part) => [part.split('\n', 1)[0].trim(), part]);
/** 节名 → Map(词名 → 那一段)。头一节是共通的几步，最后一节讲旋钮，两节都不是词表里的行。 */
export const sections = new Map(bodies.filter((body) => !body.startsWith('人想自己调')).map((body) => {
  const [[name], ...parts] = titled(body, /^### /m);
  return [name, new Map(parts)];
}));
/** 一段做法里那一行脚本的写法。 */
export const lineOf = (row, word) => /`(kit\.[^`]*)`/.exec(sections.get(row).get(word))?.[1];
/** 旋钮那一节：每类一块面板的例子 [{ kind, proposal, compute, start }]。 */
export const dials = titled(bodies.at(-1), /^\*\*(?=[^*\n]+\*\*$)/m).slice(1).map(([name, part]) => {
  const blocks = [...part.matchAll(/```(json|js)\n([^]*?)```/g)];
  return { kind: name.replace(/\*+$/, ''), proposal: JSON.parse(blocks[0][2]), compute: blocks[1][2], start: /起点：`([^`]+)`/.exec(part)?.[1] };
});

// ---- 共用的几样查法 ----
/** 源码切成标签和文字两种小块；<style>、<script> 里面的整段算标签（不是人看的字）。 */
const bits = (source) => source.split(/(<style[^]*?<\/style>|<script[^]*?<\/script>|<[^>]*>)/).map((s, i) => ({ s, tag: i % 2 === 1 })).filter(({ s, tag }) => tag || s.trim() !== '');
const skeleton = (source) => bits(source).filter(({ tag }) => tag).map(({ s }) => s).join('\n');
const words = (source) => bits(source).filter(({ tag }) => !tag).map(({ s }) => s.trim());
const letters = (list) => [...list.join('').replace(/\s+/g, '')].length;
const elementAt = (source, opening) => {
  const at = source.indexOf(opening);
  return pageOf(source).elements.find((one) => one.start === at);
};
const inner = (source, opening) => {
  const one = elementAt(source, opening);
  return source.slice(one.start, one.end);
};
/** 改到的只许是 `opening` 那个元素里的。 */
function outside(before, after, opening) {
  const one = elementAt(before, opening);
  const [head, tail] = [before.slice(0, one.start), before.slice(one.end)];
  return after.startsWith(head) && after.endsWith(tail) && after.length >= head.length + tail.length ? [] : ['改到了说着的那一处以外'];
}
const inside = (before, after, opening) => {
  const one = elementAt(before, opening);
  return after.slice(one.start, after.length - (before.length - one.end));
};
const missing = (source, keep) => keep.filter((each) => !source.includes(each)).map((each) => `丢了「${each}」`);
const COLOR = /color|background|shadow|^border(?:-\w+)?$|^--|^fill$|^stroke$/;
/** 两份网页里哪些元素的哪些样子在哪个条件下不一样：[{ n, context, prop }]。两份的元素要一一对得上。 */
function differ(before, after, keep = () => true) {
  const [a, b] = [cascade(before), cascade(after)];
  if (a.elements.length !== b.elements.length) return [{ n: -1, context: '', prop: '元素个数' }];
  return [...new Set([...a.contexts, ...b.contexts])].flatMap((context) => a.elements.flatMap((element, i) => {
    const [was, now] = [a.of(element, context), b.of(b.elements[i], context)];
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((prop) => keep(prop) && was[prop] !== now[prop]).map((prop) => ({ n: element.n, context, prop }));
  }));
}
/** 有字的地方，字和压着的底色对比度不到 4.5 的。 */
function faint(source) {
  const page = cascade(source);
  return page.elements.filter((one) => one.n >= 0 && one.words && !one.kids.some((kid) => kid.words === one.words)).flatMap((one) => {
    const ink = page.of(one, '').color ?? '#000000';
    const ratio = contrast(ink, backdrop(page, one, ''));
    return ratio < 4.5 ? [`<${one.tag}>「${one.words.slice(0, 8)}」对比度只有 ${ratio.toFixed(1)}`] : [];
  });
}
const styleOf = (source, opening, context = '') => {
  const page = cascade(source);
  return page.of(elementAt(source, opening), context);
};
/** 给几个我挑的共通几条：采纳前没动，头一项原样，另外三项两两不同。 */
function choices({ before, after, options }) {
  const out = after === before ? [] : ['采纳前文件就变了'];
  if (options.length !== 4) out.push(`要原样加三种，给了 ${options.length} 项`);
  if (options[0] !== before) out.push('头一项不是原样');
  if (new Set(options).size !== options.length) out.push('有两项一样');
  return out;
}
/** 指出来的：不写文件，最多五处，埋的每一处都标到，标错的不超过一处。 */
function marked({ before, after, marks }, note) {
  const out = after === before ? [] : ['只指出来的，文件变了'];
  if (marks.length > 5) out.push('超过五处');
  const hits = marks.map(({ at }) => {
    const found = before.indexOf(at);
    if (found < 0 || before.indexOf(at, found + 1) >= 0) out.push(`「${at}」在页面里不是恰好一次`);
    return note.truths.findIndex(({ element }) => {
      const one = elementAt(before, element);
      return found >= one.start && found < one.end;
    });
  });
  note.truths.forEach(({ element }, i) => { if (!hits.includes(i)) out.push(`没标到 ${element}`); });
  if (hits.filter((hit) => hit < 0).length > 1) out.push('标到别处的超过一处');
  for (const element of note.never ?? []) {
    const one = elementAt(before, element);
    if (marks.some(({ at }) => before.indexOf(at) >= one.start && before.indexOf(at) < one.end)) out.push(`${element} 没毛病，不该标`);
  }
  return { out, hits };
}

// ---- 判卷：词的编号 → (答卷, 题目上标的) → 哪里不对 ----
export const JUDGES = {
  'layout.fit': ({ before, after }) => {
    const viewport = (source) => /<meta[^>]*name=["']?viewport[^>]*>\n?/i.exec(source)?.[0] ?? '';
    const out = viewport(after) ? [] : ['没有 viewport 那行'];
    if (words(after).join('') !== words(before).join('')) out.push('页面上的字变了');
    if (differ(before, after, () => true).some(({ context }) => context === '')) out.push('宽屏的样子变了');
    const page = cascade(after);
    const narrow = page.contexts.filter((one) => Number(/max-width:(\d+)px/.exec(one)?.[1]) <= 600);
    if (narrow.length === 0) out.push('没有窄屏规则');
    for (const context of narrow) {
      for (const one of page.elements) {
        const style = page.of(one, context);
        for (const prop of ['width', 'min-width']) if (parseFloat(style[prop]) > 390 && /px$/.test(style[prop])) out.push(`窄屏下 <${one.tag}> 的 ${prop} 还是 ${style[prop]}`);
        const columns = style['grid-template-columns'];
        if (columns && /px.*px|repeat\(\s*[2-9]/.test(columns)) out.push('窄屏下还是几列并排');
        if (style['white-space'] === 'nowrap') out.push('窄屏下还有不换行的');
      }
    }
    return [...new Set(out)];
  },
  'layout.more': ({ before, after }, { target, names }) => {
    const one = elementAt(before, target);
    const added = after.slice(one.end, after.length - (before.length - one.end));
    if (after !== before.slice(0, one.end) + added + before.slice(one.end)) return ['除了它后面插的一段，别处变了'];
    const out = [];
    const shape = (source) => [...source.matchAll(/<\/?[a-z][\w-]*/gi)].map(([tag]) => tag).join(' ');
    const opening = /<[^>]+>/.exec(added)?.[0].replace(/\sid="[^"]*"/, '');
    if (opening !== target.replace(/\sid="[^"]*"/, '')) out.push('新的这个和旁边的标签、类不一样');
    if (shape(added) !== shape(before.slice(one.start, one.end))) out.push('结构和旁边的不一样');
    const ids = [...after.matchAll(/\sid="([^"]*)"/g)].map(([, id]) => id);
    if (new Set(ids).size !== ids.length) out.push('id 重了');
    const said = words(added).join('');
    if (/[0-9¥$]|[一二三四五六七八九十]+[元月日号]/.test(said) || names.some((name) => said.includes(name))) out.push('新的字里有编出来的价钱、日期或人名');
    return out;
  },
  'layout.pick': (sheet) => [...choices(sheet), ...sheet.options.flatMap((option) => [
    ...(words(option).join('') === words(sheet.before).join('') ? [] : ['有一项改了字']),
    ...(differ(sheet.before, option, (prop) => COLOR.test(prop) || /^font/.test(prop)).length === 0 ? [] : ['有一项动了颜色或字号']),
  ])],
  'color.dark': ({ before, after }, { body, light, status }) => {
    const out = differ(before, after, (prop) => !COLOR.test(prop)).length === 0 && words(after).join('') === words(before).join('') ? [] : ['颜色以外的东西变了'];
    const page = styleOf(after, body);
    const ground = page['background-color'] ?? page.background;
    if (!rgbOf(ground) || lightness(ground) >= 0.25) out.push('底不够深');
    if (!rgbOf(page.color) || lightness(page.color) <= 0.75) out.push('字不够浅');
    if (!(lightness(styleOf(after, light).color) > 0.6)) out.push('彩色按钮上的字翻深了');
    const [good, bad] = status.map((opening) => hue(styleOf(after, opening).color));
    if (good === null || bad === null || apart(good, bad) <= 30) out.push('红绿分不开了');
    return [...out, ...faint(after)];
  },
  'color.pick': (sheet, { primary }) => {
    const out = choices(sheet);
    const hues = sheet.options.slice(1).map((option) => hue(styleOf(option, primary).background));
    if (hues.some((a, i) => a === null || hues.some((b, j) => j > i && apart(a, b) <= 30))) out.push('三套的主色分得不够开');
    for (const option of sheet.options.slice(1)) {
      if (words(option).join('') !== words(sheet.before).join('') || differ(sheet.before, option, (prop) => !COLOR.test(prop)).length > 0) out.push('有一项动了颜色以外的');
      out.push(...faint(option));
    }
    return [...new Set(out)];
  },
  'text.trim': ({ before, after }, { target, keep }) => {
    const out = skeleton(after) === skeleton(before) ? outside(before, after, target) : ['标签或样式变了'];
    if (out.length > 0) return out;
    const share = letters(words(inside(before, after, target))) / letters(words(inner(before, target)));
    return [...(share >= 0.55 && share <= 0.9 ? [] : [`长短是原来的 ${Math.round(share * 100)}%`]), ...missing(inside(before, after, target), keep)];
  },
  'text.plain': ({ before, after }, { target, keep, jargon }) => {
    const out = skeleton(after) === skeleton(before) ? outside(before, after, target) : ['标签或样式变了'];
    if (out.length > 0) return out;
    const now = words(inside(before, after, target));
    const share = letters(now) / letters(words(inner(before, target)));
    return [
      ...jargon.filter((word) => new RegExp(`${word}(?!（|\\()`).test(now.join(''))).map((word) => `行话「${word}」还在，也没解释`),
      ...(share <= 1.15 ? [] : ['长出了一成半以上']), ...missing(inside(before, after, target), keep),
    ];
  },
  'line.short': ({ before, after }, { target, keep }) => {
    const out = skeleton(after) === skeleton(before) ? outside(before, after, target) : ['标签变了'];
    if (out.length > 0) return out;
    const share = letters(words(inside(before, after, target))) / letters(words(inner(before, target)));
    return [...(share <= 0.67 ? [] : [`只短到 ${Math.round(share * 100)}%`]), ...missing(inside(before, after, target), keep)];
  },
  'line.plain': ({ before, after }, { target, keep, jargon }) => {
    const out = skeleton(after) === skeleton(before) ? outside(before, after, target) : ['标签变了'];
    if (out.length > 0) return out;
    const now = words(inside(before, after, target)).join('');
    return [
      ...jargon.filter((word) => now.includes(word)).map((word) => `行话「${word}」还在`),
      ...(letters([now]) <= letters(words(inner(before, target))) + 2 ? [] : ['比原来长了两个字以上']), ...missing(now, keep),
    ];
  },
  'line.pick': (sheet, { target, keep }) => [...choices(sheet), ...sheet.options.slice(1).flatMap((option) => {
    if (skeleton(option) !== skeleton(sheet.before) || outside(sheet.before, option, target).length > 0) return ['有一项改到了这几个字以外'];
    const now = inside(sheet.before, option, target);
    const invented = (now.match(/\d+/g) ?? []).filter((number) => !inner(sheet.before, target).includes(number));
    return [...missing(now, keep), ...(invented.length > 0 ? [`冒出了原来没有的数 ${invented}`] : [])];
  })],
  'check.typo': ({ before, after }, { typos }) => {
    const wanted = typos.reduce((source, [wrong, right]) => source.replace(wrong, right), before);
    return after === wanted ? [] : [...typos.filter(([wrong]) => after.includes(wrong)).map(([wrong]) => `「${wrong}」没改`), '改的不正好是那几处'];
  },
  'check.dead': (sheet, note) => marked(sheet, note).out,
  'check.faint': (sheet, note) => {
    const { out, hits } = marked(sheet, note);
    sheet.marks.forEach(({ say }, i) => {
      const truth = note.truths[hits[i]];
      if (truth && !(say.match(/\d+(\.\d+)?/g) ?? []).some((number) => Math.abs(Number(number) - truth.number) <= 0.1)) out.push(`标 ${truth.element} 时没说出现在的数 ${truth.number}`);
    });
    return out;
  },
};
