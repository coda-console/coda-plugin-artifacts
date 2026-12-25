// 拿一份真的网页量「样子由谁决定」准不准，两把尺：
// - 调试协议（只有 Chrome）：它按次序列出配得上的声明，不说谁赢；这里挑最后一个，`@layer` 里带 !important 的会挑错，差出来的要人看一眼。
// - 改掉再看：把说赢的那条改成别的值，那一样真的变了才算说对；全页哪些地方跟着变，和答的「动几处」比。变量的定义也这么试。
// 用法：node scripts/why-rulers.mjs <网页> [--webkit] [--count=40]（取几样；一份一分钟以内）[--show=8]（差的列几条）。只读网页，不写。
import { readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { sourcesOf } from '../plugin/lib/html/why.mjs';
import { lineOf } from '../plugin/lib/html/page.mjs';
import { TARGET, startWhy } from './why-rig.mjs';

const option = (name, usual) => Number(process.argv.find((one) => one.startsWith(`--${name}=`))?.split('=')[1] ?? usual);
const path = process.argv.slice(2).find((one) => !one.startsWith('--'));
if (!path) {
  console.error('用法：node scripts/why-rulers.mjs <网页> [--webkit] [--count=40] [--show=8]');
  process.exit(2);
}
const [system, COUNT, SHOW] = [process.argv.includes('--webkit'), option('count', 40), option('show', 8)];
const PROPS = 'color background-color background-image font-size font-weight font-family line-height letter-spacing text-align text-transform padding-top padding-right padding-bottom padding-left margin-top margin-right margin-bottom margin-left border-top-width border-top-color border-top-style border-left-width border-left-color border-top-left-radius box-shadow width height max-width min-height display flex-direction align-items justify-content row-gap column-gap grid-template-columns position opacity transform fill white-space-collapse'.split(' ');
const INHERITED = new Set('color font-size font-weight font-family line-height letter-spacing text-align text-transform fill white-space-collapse'.split(' '));

/* ---- 网页里：改掉再看 ---- */

const MUTATE = `(() => {
  const quiet = new CSSStyleSheet();
  quiet.replaceSync('*,*::before,*::after{transition:none!important;animation:none!important}');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, quiet];
  const PROPS = ${JSON.stringify(PROPS)};
  const every = [];
  const go = (tree) => { for (const el of tree.querySelectorAll('*')) { if (el.localName === 'coda-hand') continue; every.push(el); if (el.shadowRoot) go(el.shadowRoot); } };
  go(document);
  const VALUE = { display: ['inline-table', 'grid'], position: ['relative', 'absolute'], opacity: ['0.37'], transform: ['rotate(3deg)'], 'text-align': ['end', 'justify'], 'text-transform': ['capitalize'], 'font-family': ['zzz'], 'font-weight': ['350'],
    'line-height': ['3.3'], 'flex-direction': ['column-reverse'], 'align-items': ['last baseline'], 'justify-content': ['space-evenly'], 'box-shadow': ['1px 2px 3px rgb(1, 2, 3)'], 'background-image': ['linear-gradient(red, blue)'],
    'grid-template-columns': ['13px 14px'], 'white-space-collapse': ['break-spaces'], 'border-top-style': ['dotted'] };
  const others = (prop) => VALUE[prop] ?? (/color|fill/.test(prop) ? ['rgb(1, 2, 3)'] : ['13.5px', '77px']);
  const read = (props) => every.map((el) => { const its = getComputedStyle(el); return props.map((one) => its.getPropertyValue(one)).join('|'); });
  const styleAt = ([n, path]) => {
    const node = every.find((el) => el.localName === 'style' && el.dataset.codaN === String(n));
    let rule = node?.sheet;
    for (const at of path) rule = [...(rule?.cssRules ?? [])].filter((one) => one.constructor.name !== 'CSSImportRule')[at];
    return rule?.style;
  };
  const outermost = (changed) => [...changed].filter((el) => { for (let up = el.assignedSlot ?? el.parentElement ?? el.getRootNode().host; up; up = up.assignedSlot ?? up.parentElement ?? up.getRootNode().host) if (changed.has(up)) return false; return true; }).length;
  // 回答 null：找不到那条；不然是 { changed: 那一样变了没有, blocks: 全页最外面有几块变了 }
  window.__mutate = (el, prop, rule, name, important, values) => {
    const style = styleAt(rule);
    if (!style) return null;
    const props = prop ? [prop] : [...PROPS, 'border-right-color', 'border-bottom-color', 'outline-color', 'stroke'];
    const [was, before] = [style.cssText, read(props)];
    let changed = new Set();
    for (const value of values ?? others(prop)) {
      style.setProperty(name, value, important ? 'important' : '');
      const after = read(props);
      changed = new Set(every.filter((_, i) => after[i] !== before[i]));
      style.cssText = was;
      if (changed.has(el)) break;
    }
    return { changed: changed.has(el), blocks: outermost(changed) };
  };
})()`;

/* ---- 调试协议 ---- */

async function protocol(h, text, targets, answers) {
  const frame = h.page().frame();
  const { page, sheets } = sourcesOf(text);
  const covers = new Map(Object.entries(JSON.parse(await frame.evaluate(`(() => { const style = document.createElement('div').style, out = {}; for (const name of ${JSON.stringify('font padding margin border border-top border-right border-bottom border-left border-color border-width border-style background border-radius gap flex inset grid white-space padding-inline padding-block margin-inline margin-block border-inline border-block'.split(' '))}) { style.cssText = ''; style.setProperty(name, 'inherit'); out[name] = [...style].map((one) => one.replace(/-inline-start/, '-left').replace(/-inline-end/, '-right').replace(/-block-start/, '-top').replace(/-block-end/, '-bottom')); } return JSON.stringify(out); })()`))));
  for (const domain of ['DOM', 'CSS']) await frame.call(`${domain}.enable`);
  await frame.call('DOM.getDocument', { depth: -1, pierce: true });
  const known = new Map(); // 样式表 → { from 在源码里从哪开始, text }
  const sheetOf = async (id) => {
    if (!known.has(id)) {
      const { text: css } = await frame.call('CSS.getStyleSheetText', { styleSheetId: id }).catch(() => ({ text: null }));
      const n = [...sheets.keys()].find((one) => css !== null && text.slice(page.elements[one].tagEnd, page.elements[one].endTag?.start ?? page.elements[one].end) === css);
      known.set(id, { from: n === undefined ? null : page.elements[n].tagEnd, css });
    }
    return known.get(id);
  };
  const lineIn = ({ from, css }, { startLine, startColumn }) => {
    let at = 0;
    for (let i = 0; i < startLine; i += 1) at = css.indexOf('\n', at) + 1;
    return lineOf(page, from + at + startColumn);
  };
  const seen = { all: 0, same: 0, declared: 0, off: [] };
  for (const [e, answer] of answers.entries()) {
    if (!answer) continue;
    const { result } = await frame.call('Runtime.evaluate', { expression: `__els[${targets[e].at}]` });
    const { nodeId } = await frame.call('DOM.requestNode', { objectId: result.objectId });
    const got = await frame.call('CSS.getMatchedStylesForNode', { nodeId });
    const level = (rules, inline, attrs) => [...(attrs ? [{ style: attrs, origin: 'attr' }] : []), ...rules.map(({ rule }) => ({ style: rule.style, origin: rule.origin })), ...(inline ? [{ style: inline, origin: 'inline' }] : [])];
    const levels = [level(got.matchedCSSRules, got.inlineStyle, got.attributesStyle), ...got.inherited.map((one) => level(one.matchedCSSRules, one.inlineStyle))];
    const pick = (list, prop) => {
      let best = null;
      for (const from of list) for (const one of from.style.cssProperties) {
        if (one.disabled || one.parsedOk === false || (!one.range && !['attr', 'user-agent'].includes(from.origin))) continue;
        if (one.name !== prop && !one.longhandProperties?.some(({ name }) => name === prop) && !covers.get(one.name)?.includes(prop)) continue;
        if (!best?.one.important || one.important) best = { from, one };
      }
      return best;
    };
    for (const [i, fact] of answer.facts.entries()) {
      const { prop } = fact;
      const hinted = answer.said[i].by?.in === 'attr'; // 从外层的 fill="…" 继承来的，协议不列
      const word = (one) => one?.one.value.replace(/\s*!important/, '').trim();
      let theirs = pick(levels[0], prop);
      const follows = INHERITED.has(prop) || word(theirs) === 'inherit';
      for (let up = 1; follows && up < levels.length && (!theirs || word(theirs) === 'inherit'); up += 1) theirs = pick(levels[up], prop) ?? theirs;
      const { origin } = theirs?.from ?? { origin: 'user-agent' };
      let same = origin === 'user-agent' ? fact.by === null || Boolean(fact.failed) || (hinted && fact.up > 0) : origin === 'attr' ? hinted : origin === 'inline' ? fact.by?.at === 'tag' || fact.by?.at === 'script' : null;
      let line;
      if (same === null) {
        const sheet = await sheetOf(theirs.from.style.styleSheetId);
        if (sheet.from === null) same = fact.by?.at === 'file' || fact.by?.at === 'script';
        else {
          line = lineIn(sheet, theirs.one.range);
          const its = fact.failed ?? fact.by;
          same = its?.line === line && its.prop.toLowerCase() === theirs.one.name;
        }
      }
      seen.all += 1;
      if (fact.by) seen.declared += 1;
      if (same) seen.same += 1;
      else seen.off.push(`${targets[e].name} ${prop}：这里说 ${fact.by ? `${fact.by.at} ${fact.by.line ?? ''} ${fact.by.css.slice(0, 50)}` : '浏览器自己的'}，协议说 ${origin} ${line ?? ''} ${theirs ? `${theirs.one.name}: ${theirs.one.value.slice(0, 50)}` : ''}`);
    }
  }
  return seen;
}

/* ---- 跑 ---- */

const text = await readFile(path, 'utf8');
const h = await startWhy({ folder: dirname(resolve(path)), webkit: system });
const began = Date.now();
try {
  await h.open(basename(path));
  await new Promise((done) => setTimeout(done, 500)); // 等网页自己的脚本画完
  const targets = await h.inside(`(() => {
    const all = [...document.querySelectorAll('body *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 4 && !['script', 'style', 'br'].includes(el.localName));
    const forms = all.filter((el) => /^(input|button|select|textarea|h[1-6]|a|code|b)$/.test(el.localName)).slice(0, Math.floor(${COUNT} / 5));
    window.__els = all.length <= ${COUNT} ? all : [...new Set([...forms, ...Array.from({ length: ${COUNT} - forms.length }, (_, i) => all[Math.floor(i * all.length / (${COUNT} - forms.length))])])];
    const target = ${TARGET};
    return __els.map((el, at) => ({ at, name: el.localName + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : ''), to: target(el) }));
  })()`);
  /** 问一句，连同框里答的原话（规则在哪、浏览器的属性名）。 */
  const ask = (to, props) => h.run(`(async () => { rig.answers.length = 0; const got = await rig.view.why(() => (${JSON.stringify(to)}), ${JSON.stringify(props)}); return got && { ...got, said: rig.answers.at(-1).found }; })()`);
  const answers = [];
  for (const { to } of targets) answers.push(await ask(to, PROPS));
  const found = answers.filter(Boolean).length;
  console.log(`${basename(path)}：取 ${targets.length} 样，找得到 ${found} 样，每样问 ${PROPS.length} 个属性，用了 ${((Date.now() - began) / 1000).toFixed(1)} 秒${answers.find(Boolean)?.unread.length ? `；读不到 ${answers.find(Boolean).unread.join('、')}` : ''}`);
  if (!system) {
    const { all, same, declared, off } = await protocol(h, text, targets, answers);
    console.log(`调试协议：${all} 个里一致 ${same}（${((same / all) * 100).toFixed(1)}%），其中有声明决定的 ${declared} 个；差的 ${off.length} 个`);
    for (const one of off.slice(0, SHOW)) console.log(`  ${one}`);
  }

  // 每条声明只试一次，再从里面匀着挑
  const [decls, vars] = [new Map(), new Map()];
  answers.forEach((answer, e) => answer?.said.forEach((fact) => {
    if (fact.moving || (/^border-.*-width$/.test(fact.prop) && fact.now === '0px')) return; // 没有边框线时改宽度看不出来
    if (fact.by?.in === 'sheet') decls.set(`${fact.by.rule}|${fact.prop}`, { e, prop: fact.prop, by: fact.by });
    const dig = (list) => { for (const one of list) { if (one.by?.in === 'sheet') vars.set(`${one.by.rule}|${one.name}`, { e, prop: fact.prop, name: one.name, by: one.by, value: one.value }); dig(one.vars); } };
    dig(fact.vars);
  }));
  const some = (map, most) => { const all = [...map.values()]; return all.length <= most ? all : Array.from({ length: most }, (_, i) => all[Math.floor((i * all.length) / most)]); };
  const tries = [];
  for (const one of some(decls, 60)) tries.push({ ...one, reach: (await ask(targets[one.e].to, [one.prop]))?.said[0].by?.reach });
  const defs = [];
  for (const one of some(vars, 25)) {
    const seek = (list) => list.reduce((got, its) => got ?? (its.name === one.name ? its : seek(its.vars)), null);
    const its = seek((await ask(targets[one.e].to, [one.prop]))?.said[0].vars ?? []);
    const color = await h.inside(`CSS.supports('color', getComputedStyle(__els[${one.e}]).getPropertyValue(${JSON.stringify(one.name)}))`);
    if (its && (color || /^\d*\.?\d+(px|rem|em)$/.test(one.value))) defs.push({ ...one, reach: its.by?.reach, values: [color ? 'rgb(1, 2, 3)' : '13.5px'] });
  }
  await h.inside(MUTATE);
  const judge = async (list, name) => {
    const sum = { tried: 0, changed: 0, exact: 0, notes: [] };
    for (const one of list) {
      const long = one.values ? one.name : one.by.long[0];
      const got = await h.inside(`__mutate(__els[${targets[one.e].at}], ${one.values ? 'null' : JSON.stringify(one.prop)}, ${JSON.stringify(one.by.rule)}, ${JSON.stringify(long)}, ${one.by.important === true}, ${JSON.stringify(one.values ?? null)})`);
      if (!got) continue;
      sum.tried += 1;
      if (got.changed) sum.changed += 1;
      if (one.reach?.blocks === got.blocks) sum.exact += 1;
      if (!got.changed || one.reach?.blocks !== got.blocks) sum.notes.push(`${targets[one.e].name} ${one.values ? one.name : one.prop}（${one.by.selector ?? ''}）：${got.changed ? '' : '没变；'}说动 ${one.reach?.blocks ?? '？'} 处，变了 ${got.blocks} 处`);
    }
    console.log(`改掉再看，${name}：试 ${sum.tried} 条，真变了 ${sum.changed} 条，几处一个不差 ${sum.exact} 条`);
    for (const one of sum.notes.slice(0, SHOW)) console.log(`  ${one}`);
  };
  await judge(tries, '声明');
  await judge(defs, '变量');
  console.log(`共 ${((Date.now() - began) / 1000).toFixed(1)} 秒`);
} finally {
  await h.close();
}
process.exit(0);
