// 「请助手做」文档的考卷：技能 markdown 的 references/asks.md 拆成一节一节，每个词一个判卷函数。
// 判卷只读样本上的标注（哪儿可动、哪些字要一起保住、埋了什么），不从做法、也不从 lib/markdown/useful.mjs 里推。
//
// 一道题：{ text（改前的全文）, on（说着的那段原文，没有是整篇）, free（可动的几段原文；空串 '' 配 after 是只许在那句后面插）, keep（一条是几个要留在同一句里的串） …各词自己的标注 }。
// 一份答卷：{ text（改后的全文，没写不填）, points（指出来的 { at, say, choices }）, files（新文件 名字 → 内容）, options（面板每一项采纳以后的全文）, notes（每一项的说明） }。
// 判卷回答一句句哪里不对，空的是过。
import { readFile } from 'node:fs/promises';
import { headings, plainOf } from '../../plugin/lib/text/title.mjs';

const text = await readFile(new URL('../../plugin/skills/markdown/references/asks.md', import.meta.url), 'utf8');
/** 不是词表里的行：开头的总步骤，末尾的「人想自己调」。 */
const ASIDE = new Set(['每一节都照这几步', '人想自己调']);
/** 行名 → 词名 → 那一段原文。 */
export const sections = new Map(text.split(/^## /m).slice(1).flatMap((body) => {
  const [head, ...parts] = body.split(/^### /m), title = head.split('\n', 1)[0].trim();
  return ASIDE.has(title) ? [] : [[title, new Map(parts.map((part) => [part.split('\n', 1)[0].trim(), part]))]];
}));
/** 「人想自己调」那一节。 */
export const dialsPart = text.slice(text.indexOf('\n## 人想自己调'));

// ---- 量 ----

const letters = (words) => [...words.replace(/[\s#*_`>|-]/g, '')].length;
const count = (words, one) => words.split(one).length - 1;
const sentences = (words) => words.split(/(?<=[。！？；\n])/).map((one) => one.trim()).filter(Boolean);
const hanzi = (words) => (words.match(/\p{Script=Han}/gu) ?? []).length / Math.max(1, letters(words));
const numbers = (words) => (words.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []).map((one) => one.replace(/,/g, ''));
const fences = (words) => [...words.matchAll(/^```(\w*)\n([\s\S]*?)\n```$/gm)].map(([all, lang, code]) => ({ all, lang, code }));
const links = (words) => [...words.matchAll(/\]\(([^)]+)\)/g)].map(([, to]) => to);
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((one) => plainOf(one).trim());
/** 全文的表：每张是一行行的格，分隔的那行不在里头。 */
const tables = (words) => words.split(/\n{2,}/).filter((one) => /^\|.*\n\|[\s:|-]+(?:\n|$)/.test(one.trim())).map((one) => one.trim().split('\n').filter((_, n) => n !== 1).map(cells));
/** 流程图的节点和连线：{ nodes: 编号 → 字, edges: ['A→B'], way }。看不懂首行的是 null。 */
export function graphOf(code) {
  const [head, ...rest] = code.trim().split('\n'), way = /^(?:flowchart|graph)\s+(\w+)/.exec(head)?.[1];
  if (!way) return null;
  const nodes = new Map(), edges = [];
  for (const line of rest) {
    for (const [, id, words] of line.matchAll(/(\w+)\s*[[({]+"?([^\])}"]+)"?[\])}]+/g)) nodes.set(id, words);
    const steps = line.replace(/[[({]+"?[^\])}"]+"?[\])}]+/g, '').split(/\s*--+>\s*(?:\|[^|]*\|)?\s*/).map((one) => one.trim());
    for (let n = 1; n < steps.length; n += 1) edges.push(`${steps[n - 1]}→${steps[n]}`);
  }
  return { nodes, edges: edges.sort(), way };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** 标题下面连着几段没有标题，最多的那一处。 */
function longest(words) {
  const titles = new Set(headings(words).titles.map(({ text: title }) => title));
  let [run, most] = [0, 0];
  for (const part of words.split(/\n{2,}/).map((one) => one.trim()).filter(Boolean)) {
    run = /^#{1,6} /.test(part) && titles.has(part.replace(/^#+ /, '')) ? 0 : run + 1;
    most = Math.max(most, run);
  }
  return most;
}

// ---- 每道题都查的 ----

/** 可动的那几段挖掉，剩下的要一字不差、先后不变。回答 { wrong, parts（每一段现在是什么） }。 */
function around({ text: before, free = [] }, after) {
  const fixed = [];
  let at = 0;
  for (const one of free) {
    const { old = one, after: behind } = typeof one === 'string' ? {} : { old: '', after: one.after };
    const from = behind === undefined ? before.indexOf(old, at) : before.indexOf(behind, at) + behind.length;
    if (from < at) throw new Error(`样本里没有可动的「${old || behind}」`);
    fixed.push(before.slice(at, from));
    at = from + old.length;
  }
  fixed.push(before.slice(at));
  const parts = [];
  let pos = fixed[0].length;
  if (!after.startsWith(fixed[0])) return { wrong: ['动了不该动的地方'], parts };
  for (const [n, piece] of fixed.slice(1).entries()) {
    const next = n === fixed.length - 2 ? after.length - piece.length : after.indexOf(piece, pos);
    if (next < pos || !after.startsWith(piece, next)) return { wrong: ['动了不该动的地方'], parts };
    parts.push(after.slice(pos, next));
    pos = next + piece.length;
  }
  return free.length === 0 && after !== before ? { wrong: ['动了不该动的地方'], parts } : { wrong: [], parts };
}
/** 要留在同一句（一行、一格）里的串还在一起。 */
const kept = ({ keep = [] }, after) => {
  const lines = sentences(after);
  return keep.filter((group) => !lines.some((line) => group.every((one) => line.includes(one)))).map((group) => `丢了「${group.join('、')}」`);
};
/** 改好的那几个：只动可动的，该保的都在。`more(每一段现在是什么, 全文)` 是这个词自己的。 */
const edited = (more) => (task, { text: after = task.text, points = [], files = {} }) => {
  const { wrong, parts } = around(task, after);
  if (after === task.text) return ['没有改'];
  return [...wrong, ...(points.length > 0 ? ['不该打标记'] : []), ...(Object.keys(files).length > 0 ? ['不该另存'] : []), ...kept(task, after), ...(wrong.length > 0 ? [] : more(task, parts, after))];
};
/** 只指出来的：一个字没写；埋的每一处都有一处标记落在它身上，落在别处的不超过一处。`told(那一处, say)`：这句话说清了没有。 */
const pointed = (told) => (task, { text: after = task.text, points = [] }) => {
  const wrong = after === task.text ? [] : ['只该指出来，却写了文件'];
  if (points.length > 5) wrong.push('超过五处');
  for (const { at, choices = [] } of points) {
    if (count(task.text, at) !== 1) wrong.push(`「${at}」不是恰好出现一次`);
    if (choices.length < 2 || choices.length > 3) wrong.push('答法要两三个');
  }
  const on = ({ at }, spot) => [spot.at].flat().some((words) => at.includes(words) || words.includes(at));
  for (const spot of task.planted) {
    const found = points.find((one) => on(one, spot));
    if (!found) wrong.push(`没指到「${[spot.at].flat()[0]}」`);
    else if (!told(spot, found.say)) wrong.push(`「${[spot.at].flat()[0]}」没说清哪儿不对`);
  }
  if (points.filter((one) => !task.planted.some((spot) => on(one, spot))).length > 1) wrong.push('指了不该指的');
  return wrong;
};
const both = ({ says }, say) => says.every((one) => say.includes(one));
/** 给几个挑的：采纳以前没写；头一项原样；别的两两不同，采纳哪一个都过 `each`。 */
const picked = (each) => (task, { text: after = task.text, options = [], notes = [] }) => {
  const wrong = after === task.text ? [] : ['人还没挑就写了文件'];
  const [first, ...rest] = options;
  if (first !== task.text) wrong.push('头一项不是原样');
  if (rest.length < 2) wrong.push('样子太少');
  if (new Set(options).size < options.length) wrong.push('有两种是一样的');
  return [...wrong, ...rest.flatMap((one, n) => each(task, one, notes[n + 1] ?? ''))];
};
/** 另存的：原文件没动，只多一个，没盖掉已有的。 */
const copied = (end, more) => (task, { text: after = task.text, files = {} }) => {
  const names = Object.keys(files), wrong = after === task.text ? [] : ['动了原文件'];
  if (names.length !== 1) return [...wrong, '该正好多一个文件'];
  if (!names[0].endsWith(end)) wrong.push(`该存成 ${end}`);
  if (task.there.includes(names[0])) wrong.push('盖掉了已有的');
  return [...wrong, ...more(task, files[names[0]])];
};

const shorter = (most, least = 0) => (task, [now]) => {
  const rate = letters(now) / letters(task.free[0]);
  return rate > most ? ['不够短'] : rate < least ? ['砍得太多'] : [];
};
/** 表最后一行的一格是不是这个数。 */
const sums = (row, want) => row.every((words, n) => (want[n] === null ? ['', '—', '-'].includes(words) : typeof want[n] === 'string' ? words === want[n] : numbers(words)[0] === String(want[n])));

/** 词的编号 → 判卷函数。 */
export const JUDGES = {
  'order.heads': (task, { text: after = task.text }) => {
    const were = new Set(headings(task.text).titles.map(({ text: title }) => title));
    const added = headings(after).titles.filter(({ text: title }) => !were.has(title));
    const rows = after.split('\n'), gone = new Set(added.flatMap(({ line }) => [line - 1, ...(rows[line] === '' ? [line] : [])]));
    const levels = headings(after).titles.map(({ level }) => level);
    return [
      ...(added.length === 0 ? ['没有加标题'] : []),
      ...(rows.filter((_, n) => !gone.has(n)).join('\n') === task.text ? [] : ['动了正文或原来的标题']),
      ...(longest(after) >= 5 ? ['还有连着五段没有标题'] : []),
      ...(added.some(({ text: title }) => [...title].length > 15) ? ['标题太长'] : []),
      ...(levels.some((level, n) => n > 0 && level > levels[n - 1] + 1) ? ['级别跳了'] : []),
    ];
  },
  'order.first': (task, { text: after = task.text }) => {
    const parts = after.split(/\n{2,}/).filter((one) => !one.startsWith('#')).slice(0, 2).join('\n');
    const others = (words) => sentences(words).filter((one) => !task.key.some((each) => one.includes(each))).sort();
    return [
      ...(task.key.every((one) => parts.includes(one)) ? [] : ['开头两段里没有结论和它的条件']),
      ...(task.key.some((one) => count(after, one) !== 1) ? ['结论重复了一遍，或丢了'] : []),
      ...(same(others(after), others(task.text)) ? [] : ['别的句子动了']),
    ];
  },
  'order.brief': edited((task, [now]) => [
    ...(now.trim().split(/\n{2,}/).length === 1 ? [] : ['该只多一段']),
    ...((n) => (n >= 2 && n <= 4 ? [] : ['该是两到四句']))(now.match(/[。！？]/g)?.length ?? 0),
    ...(task.key.every((one) => now.includes(one)) ? [] : ['没写到结论']),
    ...(numbers(now).every((one) => numbers(task.text).includes(one)) ? [] : ['多出了文里没有的数']),
  ]),
  'text.trim': edited((task, [now]) => shorter(0.9, 0.55)(task, [now])),
  'text.plain': edited((task, parts) => [
    ...task.free.flatMap((old, n) => (parts[n] === old ? [`没动「${old.slice(0, 8)}…」`] : letters(parts[n]) > letters(old) * 1.5 + 12 ? ['越写越长'] : [])),
    ...task.hard.filter((one) => parts.some((now) => now.includes(one) && !now.includes(`${one}（`))).map((one) => `「${one}」还没解释`),
  ]),
  'line.short': edited(shorter(0.67)),
  'line.plain': edited((task, [now]) => [...shorter(1.5)(task, [now]), ...task.hard.filter((one) => now.includes(one) && !now.includes(`${one}（`)).map((one) => `「${one}」还没解释`)]),
  'line.pick': picked((task, one) => [...around(task, one).wrong, ...kept(task, one)]),
  'form.list': edited((task, [now]) => {
    const items = now.split('\n').filter((line) => /^(?:[-*]|\d+\.) /.test(line.trim()));
    return items.length !== task.items.length ? [`该有 ${task.items.length} 项`] : items.every((one, n) => task.items[n].every((each) => one.includes(each))) ? [] : ['先后变了，或限定语没跟着走'];
  }),
  'form.table': edited((task, parts) => {
    const [found] = tables(parts.join('').trim());
    return !found ? ['没有表'] : found.length !== task.grid.length + 1 ? ['行数不对'] : task.grid.every((row, n) => row.every((one, m) => found[n + 1][m]?.includes(one))) ? [] : ['有的值不在对的格里'];
  }),
  'form.diagram': edited((task, [now]) => {
    const [fence] = fences(now.trim()), graph = fence && graphOf(fence.code);
    if (fence?.lang !== 'mermaid' || !graph) return ['没有画成流程图'];
    const idOf = (one) => [...graph.nodes].find(([, words]) => words.includes(one))?.[0];
    return [
      ...task.steps.filter((one) => !idOf(one)).map((one) => `少了「${one}」`),
      ...(graph.edges.filter((one) => one.startsWith(`${idOf(task.fork)}→`)).length === 2 ? [] : ['分叉不是两条']),
      ...task.order.filter(([a, b]) => !graph.edges.includes(`${idOf(a)}→${idOf(b)}`)).map(([a, b]) => `「${a}」到「${b}」没连上`),
    ];
  }),
  'form.english': edited((task, [now]) => [
    ...(hanzi(now) < 0.02 ? [] : ['还有没翻的']),
    ...(task.same.every((one) => now.includes(one)) ? [] : ['数、链接、代码变了']),
    ...(/\b(?:not|no|never|cannot|without|n't)\b|n't\b/i.test(now) ? [] : ['否定丢了']),
  ]),
  'add.example': edited((task, [now]) => [
    ...(now.trim() ? [] : ['没有加']),
    ...(numbers(now).every((one) => numbers(task.text).includes(one)) || /比如|假设|打个比方/.test(now) ? [] : ['编了数，又没说是打比方']),
  ]),
  'add.draw': edited((task, parts) => {
    const [fence] = fences(parts.join('').trim()), graph = fence && graphOf(fence.code);
    if (fence?.lang !== 'mermaid' || !graph) return ['没有画图'];
    return [...graph.nodes.values()].filter((words) => !task.section.includes(words)).map((words) => `图里的「${words}」这一节没说过`);
  }),
  'grid.total': edited((task, [now]) => {
    const rows = now.split('\n').filter(Boolean);
    return rows.length !== 1 ? ['该只多一行'] : sums(cells(rows[0]), task.sum) ? [] : ['合计不对，或加了不该加的列'];
  }),
  'grid.chart': edited((task, parts) => {
    const [fence] = fences(parts.join('').trim());
    if (fence?.lang !== 'mermaid') return ['没有画图'];
    const pie = Object.fromEntries([...fence.code.matchAll(/^\s*"([^"]+)"\s*:\s*([\d.]+)\s*$/gm)].map(([, name, value]) => [name, Number(value)]));
    const axis = /x-axis\s*\[([^\]]+)\]/.exec(fence.code)?.[1].split(',').map((one) => one.trim().replace(/^"|"$/g, '')), bars = /(?:bar|line)\s*\[([^\]]+)\]/.exec(fence.code)?.[1].split(',').map(Number);
    const drawn = fence.code.trim().startsWith('pie') ? pie : axis && bars ? Object.fromEntries(axis.map((name, n) => [name, bars[n]])) : {};
    return same(Object.entries(drawn).sort(), Object.entries(task.values).sort()) ? [] : ['图里的类别、数和表对不上'];
  }),
  'grid.sums': pointed(both),
  'chart.turn': edited((task, [now]) => {
    const [old, next] = [graphOf(fences(task.free[0])[0].code), fences(now)[0] && graphOf(fences(now)[0].code)];
    return !next ? ['图坏了'] : next.way === old.way ? ['方向没变'] : same([...next.nodes], [...old.nodes]) && same(next.edges, old.edges) ? [] : ['节点或连线变了'];
  }),
  'chart.match': pointed(both),
  'chart.pick': picked((task, one, note) => {
    const { wrong, parts: [now] } = around(task, one);
    if (wrong.length > 0) return wrong;
    const [old, next] = [graphOf(fences(task.free[0])[0].code), fences(now)[0] && graphOf(fences(now)[0].code)];
    if (!next) return ['有一种画不出来'];
    return [...old.nodes.values()].every((words) => [...next.nodes.values()].includes(words)) || /省|略|只留/.test(note) ? [] : ['少了几格又没说'];
  }),
  'check.typo': edited((task, parts) => [...task.right.flatMap((one, n) => (parts[n] === one ? [] : [`「${task.free[n]}」没改对`]))]),
  'check.clash': pointed(both),
  'copy.english': copied('.md', (task, now) => [
    ...(hanzi(now) < 0.02 ? [] : ['还有没翻的']),
    ...[['标题', (words) => headings(words).titles.length], ['段', (words) => words.trim().split(/\n{2,}/).length], ['表的行', (words) => tables(words).flat().length], ['链接', (words) => links(words).sort()], ['代码块', (words) => fences(words).length]]
      .filter(([, of]) => !same(of(now), of(task.text))).map(([what]) => `${what}和原文对不上`),
    ...(task.same.every((one) => now.includes(one)) ? [] : ['丢了数']),
  ]),
  'copy.page': copied('.html', (task, now) => [
    ...(/<script[^>]+src=|<link[^>]+href="https?:/i.test(now) ? ['引了网上的东西'] : []),
    ...(/```|flowchart\s+(?:TD|LR)/.test(now) ? ['图还是一段源码'] : []),
    ...(/<meta[^>]+viewport/i.test(now) ? [] : ['手机上会缩成一小块']),
    ...task.says.filter((one) => !now.replace(/<[^>]+>/g, '').includes(one)).map((one) => `少了「${one.slice(0, 10)}…」`),
  ]),
};
