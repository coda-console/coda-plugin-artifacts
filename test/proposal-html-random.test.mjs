// 随机页面、随机调几个方法，和一份笨办法比：页面先造成「块、规则、声明、值里的一个个记号」的模型，再带着杂物排成文字；
// 笨办法只在模型上改、照样排一遍，结果要和 kit 逐字节一样（该变的变了，别的字节没动），压在一起的两边都要认得出。
// 笨办法这一半不调用被测的函数。红了按打印的种子重放：HTML_SEED=<种子> node --test test/proposal-html-random.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';

const ROUNDS = Number(process.env.HTML_ROUNDS ?? 1500);
const FIRST = Number(process.env.HTML_SEED ?? 1);

function randomOf(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 造页面 ----

const SELECTORS = ['.a', '.b', '.card h3', 'a:hover', '#top > li'];
const CHROMATIC_HEX = ['#3b6cf6', '#3B6CF6', '#e63c3c', '#14a05a', '#e33', '#17c', '#3b6cf680'];
const GRAY_HEX = ['#ffffff', '#000', '#808080', '#eeeeee'];

function generator(random) {
  const int = (n) => Math.floor(random() * n);
  const pick = (list) => list[int(list.length)];
  const chance = (p) => random() < p;
  const some = (make, min, max) => Array.from({ length: min + int(max - min + 1) }, (_, i) => make(i));

  let attributeQuote = null; // 正在排 style 属性时是它的引号：和它一样的引号、& 只能写成实体
  const comment = () => pick(['/* 8px #e33 */', '/* } { ; */', attributeQuote === null ? '/* " */' : `/* ${attributeQuote === '"' ? '&quot;' : '&#39;'} &amp; */`, '/*:*/']);
  const space = (eol) => pick(['', ' ', ' ', '  ', eol, `${eol}  `, '\t']);
  const gap = (eol, p = 0.12) => (chance(p) ? `${space(eol)}${comment()}${space(eol)}` : space(eol));

  const raw = (text) => ({ k: 'raw', text });
  const len = () => ({ k: 'num', num: pick(['1', '2', '4', '8', '12', '16', '1.5', '.5', '-6', '+3', '0', '0.25']), unit: pick(['px', 'px', 'rem', 'em', 'PX', 'vw']) });
  const unitless = () => ({ k: 'num', num: pick(['1.5', '1.2', '1', '.9', '2']), unit: '' });
  const percent = () => ({ k: 'num', num: pick(['150', '100', '50', '120']), unit: '%' });
  const color = (named) => {
    const kind = pick(named ? ['hex', 'hex', 'rgb', 'rgba', 'space', 'name'] : ['hex', 'rgb', 'rgba', 'space']);
    const gray = chance(0.25);
    const [r, g, b] = gray ? pick([[0, 0, 0], [255, 255, 255], [128, 128, 128]]) : pick([[59, 108, 246], [230, 60, 60], [20, 160, 90]]);
    if (kind === 'hex') return { k: 'color', gray, kind, text: pick(gray ? GRAY_HEX : CHROMATIC_HEX) };
    if (kind === 'name') return { k: 'color', gray, kind, text: pick(gray ? ['white', 'gray', 'black'] : ['red', 'tomato', 'RebeccaPurple']) };
    if (kind === 'rgb') return { k: 'color', gray, kind, text: `rgb(${r},${pick(['', ' '])}${g}, ${b})` };
    if (kind === 'rgba') return { k: 'color', gray, kind, alpha: pick(['.5', '0.25', '1']), text: '' };
    return { k: 'color', gray, kind, alpha: pick(['50%', '.4']), rgb: [r, g, b], text: '' };
  };
  const finish = (piece) => {
    if (piece.k === 'color' && piece.text === '') {
      const [r, g, b] = piece.rgb ?? (piece.gray ? [128, 128, 128] : [59, 108, 246]);
      piece.text = piece.kind === 'rgba' ? `rgba(${r}, ${g}, ${b}, ${piece.alpha})` : `rgb(${r} ${g} ${b} / ${piece.alpha})`;
    }
    return piece;
  };
  const paint = (named = true) => finish(color(named));
  const call = (name, inner) => ({ k: 'call', name, inner });
  const variable = (name, fallback = null) => ({ k: 'var', name, fallback });

  const amount = () => pick([
    len, len, len, () => raw('0'), () => raw('auto'), percent,
    () => call('calc', [len(), raw(' + '), len()]),
    () => call('calc', [percent(), raw(' - '), len(), raw(' * 2')]),
    () => call(pick(['min', 'max']), [len(), raw(', '), len()]),
    () => variable('--a'), () => variable('--b'),
    () => variable('--nope', [len()]), () => variable('--a', [len()]), () => variable('--a', [len(), raw(` ${comment()}`)]),
  ])();

  const words = (list) => list.flatMap((one, i) => (i ? [raw(chance(0.08) ? ` ${comment()} ` : ' '), one] : [one]));
  const values = {
    padding: () => words(some(amount, 1, 3)),
    'padding-left': () => [amount()],
    margin: () => words(some(amount, 1, 4)),
    'margin-top': () => [amount()],
    gap: () => words(some(amount, 1, 2)),
    'row-gap': () => [amount()],
    'border-radius': () => [pick([len, len, () => ({ k: 'num', num: pick(['9999', '99', '100']), unit: 'px' }), percent, () => variable('--a')])()],
    'border-top-left-radius': () => [len()],
    'font-size': () => [pick([len, () => variable('--a'), () => call('clamp', [len(), raw(', '), len(), raw(', '), len()])])()],
    'line-height': () => [pick([unitless, unitless, percent, len, () => raw('normal')])()],
    font: () => [raw(pick(['600 ', 'italic bold ', ''])), len(), ...(chance(0.6) ? [raw(pick(['/', ' / '])), pick([unitless, len, percent])()] : []), raw(pick([' serif', ' "A; {12px}", Tan']))],
    width: () => [len()],
    color: () => [pick([paint, paint, () => variable('--c'), () => variable('--c', [paint()]), () => call('light-dark', [paint(), raw(', '), paint()]), () => raw('currentColor'), () => raw('transparent')])()],
    background: () => pick([
      () => [paint()],
      () => [call('linear-gradient', [raw('90deg, '), paint(), raw(', '), paint(), raw(' 50%')])],
      () => words([raw(pick(['url(data:image/png;base64,AB{;}12px==)', 'url("x}{;.png")', 'url(#e33)'])), paint()]),
    ])(),
    border: () => words([len(), raw('solid'), paint()]),
    'box-shadow': () => words([raw('0'), len(), len(), paint()]),
    content: () => [raw(pick(['"} ; { 12px #e33 /*"', "'\\'} ;'", '"a\\"b"']))],
    'font-family': () => [raw(pick(['Tan, serif', '"A; {", red', 'system-ui']))],
    'animation-name': () => [raw('red')],
    '--x': () => [pick([len, paint, () => raw('red, serif')])()],
  };
  const PROPS = Object.keys(values);

  const declaration = (eol, prop, value, attr) => ({
    t: 'decl',
    pre: gap(eol),
    prop,
    name: prop.startsWith('--') || !chance(0.1) ? prop : prop.toUpperCase(),
    a: chance(0.08) ? ` ${comment()} ` : pick(['', '', ' ']),
    b: chance(0.08) ? ` ${comment()} ` : pick(['', ' ', ' ']),
    value: value ?? values[prop](),
    imp: chance(0.1) ? pick([' !important', '!important', ' ! IMPORTANT']) : '',
    c: attr ? pick(['', ' ']) : pick(['', '', ' ', eol, ` ${comment()}`]),
    semi: true,
  });
  const block = (eol, items, extra) => {
    const last = items.at(-1);
    if (last?.t === 'decl' && chance(0.4)) last.semi = false;
    return { s1: space(eol), items, tail: space(eol), ...extra };
  };

  const rule = (eol, depth) => {
    const items = some(() => declaration(eol, pick(PROPS)), 0, 4);
    if (depth === 0 && chance(0.15)) items.push({ t: 'rule', pre: space(eol), selector: pick(['&:hover', '& .x', '> em']), ...block(eol, some(() => declaration(eol, pick(PROPS)), 1, 2)) });
    if (depth === 0 && chance(0.08)) items.push({ t: 'group', pre: space(eol), head: '@media (max-width: 600px)', ...block(eol, some(() => declaration(eol, pick(PROPS)), 1, 2)) });
    if (items.length > 1 && chance(0.1)) items.splice(int(items.length), 0, declaration(eol, pick(PROPS)));
    // 后面还跟着别的东西的声明一定带分号。
    items.forEach((one, i) => {
      if (one.t === 'decl' && i < items.length - 1) one.semi = true;
    });
    return { t: 'rule', pre: gap(eol), selector: pick(SELECTORS), ...block(eol, items) };
  };
  const item = (eol, depth) => {
    if (depth < 2 && chance(0.18)) {
      const head = pick(['@media (max-width: 600px)', '@media print', '@supports (display: grid)', '@layer base', '@layer theme']);
      return { t: 'group', pre: gap(eol), head, ...block(eol, some(() => item(eol, depth + 1), 1, 3)) };
    }
    return rule(eol, 0);
  };

  return function page() {
    const eol = chance(0.3) ? '\r\n' : '\n';
    const root = [
      declaration(eol, '--a', [{ k: 'num', num: pick(['4', '8', '10']), unit: 'px' }]),
      declaration(eol, '--b', [call('calc', [variable('--a'), raw(' * 2 + '), { k: 'num', num: '3', unit: 'px' }])]),
      declaration(eol, '--c', [paint()]),
    ];
    for (const one of root) one.imp = '';
    const items = [{ t: 'rule', pre: '', selector: ':root', ...block(eol, root) }, ...some(() => item(eol, 0), 1, 6)];
    if (chance(0.25)) items.push({ t: 'group', pre: eol, head: '@media (prefers-color-scheme: dark)', ...block(eol, [{ t: 'rule', pre: ' ', selector: ':root', ...block(eol, [declaration(eol, '--a', [{ k: 'num', num: '6', unit: 'px' }])]) }]) });
    const parts = [{ raw: `<!doctype html>${eol}<!-- <style>.a{padding:1px}</style> -->${eol}` }, { open: '<style>', items, end: `${space(eol)}</style>` }];
    const fillers = [
      '<script>const s = \'<p style="padding:1px">\'; const c = "#e33 } {";</script>',
      '<p title="style=&quot;padding:1px&quot;">padding: 8px; #e33</p>',
      '<textarea><p style="padding:1px"></textarea>',
      '<template><style>.a{padding:1px}</style></template>',
    ];
    for (const one of some(() => null, 0, 4)) {
      void one;
      parts.push({ raw: `${eol}${pick(fillers)}` });
      if (chance(0.7)) {
        const quote = pick(['"', "'"]);
        attributeQuote = quote;
        const attr = some(() => declaration(eol, pick(['padding', 'margin', 'color', 'font-size', 'width', 'line-height', 'border-radius', 'gap']), undefined, true), 1, 3);
        if (chance(0.2)) attr.push(declaration(eol, 'font-family', [raw('&quot;A;B&quot;, serif')], true));
        if (chance(0.5)) attr.at(-1).semi = false;
        attributeQuote = null;
        parts.push({ open: `${eol}<div class="x" style=${quote}`, items: attr, attr: true, end: `${quote}>字</div>` });
      }
    }
    return { eol, parts };
  };
}

// ---- 模型排成文字 ----

const piece = (one) => {
  if (one.k === 'num') return `${one.num}${one.unit}`;
  if (one.k === 'call') return `${one.name}(${one.inner.map(piece).join('')})`;
  if (one.k === 'var') return `var(${one.name}${one.fallback ? `, ${one.fallback.map(piece).join('')}` : ''})`;
  return one.text;
};
const valueOf = (decl) => decl.value.map(piece).join('');
const node = (one) => {
  if (one.t === 'decl') return `${one.pre}${one.name}${one.a}:${one.b}${valueOf(one)}${one.imp}${one.c}${one.semi ? ';' : ''}`;
  return `${one.pre}${one.t === 'rule' ? one.selector : one.head}${one.s1}{${one.items.map(node).join('')}${one.tail}}`;
};
const render = (model) => model.parts.map((part) => part.raw ?? `${part.open}${part.items.map(node).join('')}${part.end}`).join('');

// ---- 笨办法 ----

/** 模型里的全部规则记录：{ path, at, layer, decls, holder（放声明的那个块） , attr }，按文档顺序；另给层的先后。 */
function survey(model) {
  const rules = [];
  const layers = [];
  const walk = (holder, path, at, layer, attr) => {
    const record = { path, at, layer, holder, attr, decls: [] };
    rules.push(record);
    for (const one of holder.items) {
      if (one.t === 'decl') record.decls.push(one);
      else if (one.t === 'rule') walk(one, [...path, one.selector], at, layer, attr);
      else if (one.head.startsWith('@layer')) {
        // 套着写的层，全名是外层.里层。
        const full = [...layer, one.head.slice(7)];
        if (!layers.includes(full.join('.'))) layers.push(full.join('.'));
        walk(one, path, at, full, attr);
      } else walk(one, path, [...at, one.head], layer, attr);
    }
  };
  for (const part of model.parts) if (part.items) walk(part, [], [], [], Boolean(part.attr));
  const order = new Map();
  let n = 0;
  const number = (holder) => holder.items.forEach((one) => (one.t === 'decl' ? order.set(one, n++) : number(one)));
  for (const part of model.parts) if (part.items) number(part);
  return { rules, layers, order };
}
const COVERS = { padding: ['padding-left'], margin: ['margin-top'], gap: ['row-gap'], font: ['font-size', 'line-height', 'font-family'], 'border-radius': ['border-top-left-radius'], border: [] };
const covers = (short, long) => (COVERS[short] ?? []).includes(long);
const definitions = (info, name) => info.rules.flatMap((rule) => rule.decls.filter((decl) => decl.prop === name).map((decl) => ({ decl, rule })));
const keyOf = (rule) => (rule.attr ? null : JSON.stringify([rule.path, rule.at]));

const round = (value, like) => {
  const rounded = Math.abs(value) >= 1 ? Math.round(value * 1000) / 1000 : Number(value.toPrecision(3));
  let out = String(rounded + 0);
  if (/^[+-]?\./.test(like)) out = out.replace(/^(-?)0\./, '$1.');
  return like.startsWith('+') && rounded > 0 ? `+${out}` : out;
};
const renumbered = (one, next) => {
  if (Math.abs(next - Number(one.num)) < 1e-9) return null;
  const num = round(next, one.num);
  return Number(num) === Number(one.num) ? null : { k: 'num', num, unit: one.unit };
};

const wantsProp = (wanted, prop) => prop === wanted || prop.startsWith(`${wanted}-`) || (wanted === 'gap' && prop === 'row-gap') || (wanted === 'border-radius' && prop === 'border-top-left-radius');

/** 一个方法在模型上要做的事：{ swaps: [[记号, 新记号, 声明, 规则]], sets: [[声明, 新值, 规则]], adds: [{ rule, prop, value, important }] }。 */
function intend(info, op) {
  const change = { swaps: [], sets: [], adds: [] };
  const inScope = (rule) => op.in === undefined || (!rule.attr && rule.path.length === 1 && rule.path[0] === op.in);
  const lengths = (name) => name === '--a' || name === '--b';

  if (op.kind === 'scale' || op.kind === 'leading') {
    const f = op.factor;
    if (f === 1) return change;
    const seen = new Set();
    const amount = (one, full) => {
      const value = Number(one.num);
      if (op.kind === 'leading') {
        if (one.unit === '') return value > 1 ? renumbered(one, 1 + (value - 1) * f) : null;
        if (one.unit === '%') return value > 100 ? renumbered(one, 100 + (value - 100) * f) : null;
        return renumbered(one, value * f);
      }
      return one.unit === '' || one.unit === '%' || (full && Math.abs(value) >= 99) ? null : renumbered(one, value * f);
    };
    const walk = (list, decl, rule, full) => {
      for (const one of list) {
        if (one.k === 'num') {
          const next = amount(one, full);
          if (next) change.swaps.push([one, next, decl, rule]);
        } else if (one.k === 'call') walk(one.inner, decl, rule, full);
        else if (one.k === 'var') {
          const found = definitions(info, one.name);
          if (found.length === 0) {
            if (one.fallback) walk(one.fallback, decl, rule, full);
            continue;
          }
          const inside = found.filter((def) => inScope(def.rule));
          if (inside.length === 0) {
            if (lengths(one.name)) change.swaps.push([one, { k: 'call', name: 'calc', inner: [structuredClone(one), { k: 'raw', text: ` * ${round(f, '')}` }] }, decl, rule]);
          } else {
            for (const def of inside) {
              if (seen.has(`${info.order.get(def.decl)}/${full}`)) continue;
              seen.add(`${info.order.get(def.decl)}/${full}`);
              walk(def.decl.value, def.decl, def.rule, full);
            }
          }
        }
      }
    };
    for (const rule of info.rules) {
      for (const decl of rule.decls) {
        if (!inScope(rule)) continue;
        if (op.kind === 'leading') {
          if (decl.prop === 'line-height') walk(decl.value, decl, rule, false);
          if (decl.prop === 'font') {
            const slash = decl.value.findIndex((one) => one.k === 'raw' && one.text.trim() === '/');
            if (slash >= 0) walk([decl.value[slash + 1]], decl, rule, false);
          }
        } else if (op.props.some((wanted) => wantsProp(wanted, decl.prop))) walk(decl.value, decl, rule, decl.prop.includes('radius'));
        else if (decl.prop === 'font' && op.props.includes('font-size')) walk([decl.value[1]], decl, rule, false);
      }
    }
  } else if (op.kind === 'recolor') {
    const written = (one) => {
      const upper = /[A-F]/.test(one.text);
      if (one.kind === 'hex') {
        const alpha = one.text.length === 9 ? one.text.slice(7) : '';
        return `#${upper ? '2468AC' : '2468ac'}${alpha}`;
      }
      if (one.kind === 'name') return '#2468ac';
      if (one.kind === 'rgb') return 'rgb(36, 104, 172)';
      if (one.kind === 'rgba') return `rgba(36, 104, 172, ${one.alpha})`;
      return `rgb(36 104 172 / ${one.alpha})`;
    };
    const walk = (list, decl, rule) => {
      for (const one of list) {
        if (one.k === 'color' && !one.gray) {
          const text = written(one);
          if (text !== one.text) change.swaps.push([one, { k: 'color', gray: false, kind: one.kind === 'name' ? 'hex' : one.kind, alpha: one.alpha, text }, decl, rule]);
        } else if (one.k === 'call') walk(one.inner, decl, rule);
        else if (one.k === 'var' && one.fallback) walk(one.fallback, decl, rule);
      }
    };
    for (const rule of info.rules) for (const decl of rule.decls) walk(decl.value, decl, rule);
  } else {
    const matched = info.rules.filter((rule) => !rule.attr && rule.path.length === 1 && rule.path[0] === op.selector && rule.at.length === 0);
    // 一层层比：同一级里后出现的层赢，不在层里的赢过所有层。
    const rank = (rule) => [...rule.layer.map((_, i) => info.layers.indexOf(rule.layer.slice(0, i + 1).join('.'))), 1000];
    const compare = (a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const i = x.findIndex((one, n) => one !== y[n]);
      return i < 0 || i >= y.length ? 0 : x[i] - y[i];
    };
    const higher = (a, b) => {
      const [x, y] = [a.decl.imp !== '', b.decl.imp !== ''];
      if (x !== y) return x;
      const layer = compare(a.rule, b.rule);
      if (layer !== 0) return x ? layer < 0 : layer > 0;
      return info.order.get(a.decl) > info.order.get(b.decl);
    };
    const best = matched.flatMap((rule) => rule.decls.filter((decl) => decl.prop === op.prop || covers(decl.prop, op.prop)).map((decl) => ({ decl, rule })))
      .reduce((found, one) => (!found || higher(one, found) ? one : found), null);
    if (best && best.decl.prop === op.prop) {
      const comments = remarks(best.decl.value);
      if (valueOf(best.decl) !== op.value) change.sets.push([best.decl, [structuredClone(op.piece), ...comments.map((text) => ({ k: 'raw', text: ` ${text}` }))], best.rule]);
    } else {
      const rule = best?.rule ?? matched.reduce((found, one) => (!found || compare(one, found) >= 0 ? one : found), null);
      change.adds.push({ rule, prop: op.prop, value: op.value, piece: op.piece, important: (best?.decl.imp ?? '') !== '' });
    }
  }
  return change;
}

/** 一个值里夹着的注释，照先后；回退值、函数里面的也算，引号里长得像的不算。 */
const remarks = (list) => list.flatMap((one) => {
  if (one.k === 'raw') return /^\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*$/.test(one.text) ? [one.text.trim()] : [];
  return remarks(one.inner ?? one.fallback ?? []);
});

/** 几个方法合起来：压在一起而没有确定答案的回答 null，否则把模型改掉。 */
function apply(info, changes) {
  const swaps = new Map();
  const sets = new Map();
  const adds = new Map();
  const touched = []; // [规则的键, 属性]
  for (const change of changes) {
    for (const [one, next, decl, rule] of change.swaps) {
      if (swaps.has(one) && piece(swaps.get(one).next) !== piece(next)) return null;
      swaps.set(one, { next, decl });
      touched.push([keyOf(rule), decl.prop]);
    }
    for (const [decl, value, rule] of change.sets) {
      const text = value.map(piece).join('');
      if (sets.has(decl) && sets.get(decl).text !== text) return null;
      sets.set(decl, { value, text });
      touched.push([keyOf(rule), decl.prop]);
    }
    for (const add of change.adds) {
      const key = `${keyOf(add.rule)}\n${add.prop}`;
      const other = adds.get(key);
      if (other && (other.value !== add.value || other.important !== add.important)) return null;
      adds.set(key, add);
    }
  }
  if ([...swaps.values()].some(({ decl }) => sets.has(decl))) return null;
  for (const add of adds.values()) if (touched.some(([key, prop]) => key === keyOf(add.rule) && (prop === add.prop || covers(add.prop, prop)))) return null;

  for (const [one, { next }] of swaps) {
    for (const key of Object.keys(one)) delete one[key];
    Object.assign(one, next);
  }
  for (const [decl, { value }] of sets) decl.value = value;
  // 补声明：按规则分组，简写在前；接在那条规则最后一条声明后面。
  const byRule = new Map();
  for (const add of adds.values()) byRule.set(keyOf(add.rule), [...(byRule.get(keyOf(add.rule)) ?? []), add]);
  for (const group of byRule.values()) {
    const depth = (add) => group.filter((other) => covers(other.prop, add.prop)).length;
    group.sort((a, b) => depth(a) - depth(b) || (a.prop < b.prop ? -1 : 1));
    // 同一个选择器写了几处时，各补各的那一处。
    for (const add of group) {
      const { items } = add.rule.holder;
      const at = items.findLastIndex((one) => one.t === 'decl');
      const last = items[at];
      const fresh = { t: 'decl', pre: ' ', prop: add.prop, name: add.prop, a: '', b: ' ', value: [structuredClone(add.piece)], imp: add.important ? ' !important' : '', c: '', semi: true };
      if (last && !last.semi) Object.assign(fresh, { c: last.c, semi: false });
      if (last && !last.semi) Object.assign(last, { c: '', semi: true });
      items.splice(at + 1, 0, fresh);
    }
  }
  return true;
}

/** 样式拆成「在哪几层块里、哪个属性」的一串：结果还拆得回同样的结构。 */
function skeleton(text) {
  const out = [];
  for (const [, css, double, single] of text.replace(/<!--[\s\S]*?-->|<(script|textarea|template)>[\s\S]*?<\/\1>/g, '').matchAll(/<style>([\s\S]*?)<\/style>|<div class="x" style=(?:"([^"]*)"|'([^']*)')/g)) {
    const source = (css ?? double ?? single ?? '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const stack = [];
    let word = '';
    let quote = '';
    let depth = 0;
    const flush = () => {
      const found = /^\s*(--[\w-]+|[A-Za-z-]+)\s*:/.exec(word);
      if (found) out.push([...stack, found[1].toLowerCase()].join(' | '));
      word = '';
    };
    for (let i = 0; i < source.length; i += 1) {
      const c = source[i];
      if (quote) {
        if (c === '\\') i += 1;
        else if (c === quote) quote = '';
      } else if (c === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        assert.ok(close >= 0, `注释没合上：${source}`);
        i = close + 1;
        continue;
      }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      else if (depth === 0 && c === '{') {
        stack.push(word.trim().replace(/\s+/g, ' '));
        word = '';
        continue;
      } else if (depth === 0 && (c === '}' || c === ';')) {
        flush();
        if (c === '}') stack.pop();
        continue;
      }
      word += c;
    }
    flush();
    out.push('——');
  }
  return out;
}

// ---- 随机调几个方法 ----

const run = (kit, op) => {
  const scope = op.in === undefined ? undefined : { in: op.in };
  if (op.kind === 'scale') return kit.scale(op.props, op.factor, scope);
  if (op.kind === 'leading') return kit.leading(op.factor, scope);
  if (op.kind === 'recolor') return kit.recolor(() => '#2468ac');
  return kit.set(op.selector, op.prop, op.value);
};

function operations(random, info) {
  const int = (n) => Math.floor(random() * n);
  const pick = (list) => list[int(list.length)];
  const existing = [...new Set(info.rules.filter((rule) => !rule.attr && rule.path.length === 1 && rule.at.length === 0).map((rule) => rule.path[0]))];
  const scoped = [...new Set(info.rules.filter((rule) => !rule.attr && rule.path.length === 1).map((rule) => rule.path[0]))];
  const factor = () => pick([0.5, 0.8, 1, 1.5, 1.5, 2]);
  return Array.from({ length: 1 + int(3) }, () => pick([
    () => ({ kind: 'scale', props: [...new Set([pick(['padding', 'margin', 'gap', 'border-radius', 'font-size', 'width']), pick(['padding', 'margin', 'gap'])])], factor: factor() }),
    () => ({ kind: 'scale', props: [pick(['padding', 'margin', 'font-size'])], factor: factor(), in: pick(scoped) }),
    () => ({ kind: 'leading', factor: factor() }),
    () => ({ kind: 'recolor' }),
    () => {
      const prop = pick(['padding', 'padding-left', 'margin-top', 'color', 'gap', 'row-gap', 'width', 'font-size', '--a', '--new']);
      const value = prop === 'color' ? { k: 'color', gray: false, kind: 'hex', text: '#abcdef' } : { k: 'num', num: pick(['33', '44']), unit: 'px' };
      const selector = prop === '--a' ? ':root' : pick(existing);
      return { kind: 'set', selector, prop, value: piece(value), piece: value };
    },
  ])());
}

test(`随机页面上随机调方法，和笨办法逐字节一样（${ROUNDS} 轮，从种子 ${FIRST} 起）`, () => {
  const tally = { same: 0, changed: 0, conflicts: 0, chained: 0, bytes: 0 };
  for (let seed = FIRST; seed < FIRST + ROUNDS; seed += 1) {
    const random = randomOf(seed);
    const model = generator(random)();
    const text = render(model);
    const label = () => `种子 ${seed}\n${text}`;
    let kit;
    try {
      kit = htmlKit({ docs: { 'text/body': { text } } });
      tally.bytes += text.length;
      // 默认取值零改动。
      assert.deepEqual(kit.merge(kit.scale(['padding', 'margin', 'gap', 'font-size', 'border-radius', 'width'], 1), kit.leading(1), kit.recolor((color) => color, { grays: true })), [], label());

      const info = survey(model);
      if (info.rules.every((rule) => rule.attr || rule.path.length !== 1)) continue;
      const ops = operations(random, info);
      const chain = random() < 0.3;
      const said = () => `${label()}\n${JSON.stringify(ops)}${chain ? ' 依次' : ' 合起来'}`;
      if (chain) {
        // 一步接一步：笨办法改完模型再接着看；kit 用 after。
        tally.chained += 1;
        let current = kit;
        let writes = [];
        for (const op of ops) {
          writes = run(current, op);
          current = current.after(writes);
          assert.ok(apply(survey(model), [intend(survey(model), op)]), said());
          assert.equal(current.text(), render(model), said());
        }
        const last = writes.length ? writes[0].patch.text : text;
        assert.equal(last, render(model), said());
        continue;
      }
      const before = skeleton(text);
      const changes = ops.map((op) => intend(info, op));
      const fine = apply(info, changes);
      if (!fine) {
        tally.conflicts += 1;
        assert.throws(() => kit.merge(...ops.map((op) => run(kit, op))), /压在一起|值不一样|盖住/, said());
        continue;
      }
      const expected = render(model);
      const writes = kit.merge(...ops.map((op) => run(kit, op)));
      const out = writes.length ? writes[0].patch.text : text;
      assert.equal(out, expected, said());
      assert.equal(writes.length, expected === text ? 0 : 1, said());
      // 换个顺序合，结果一样。
      const reversed = kit.merge(...[...ops].reverse().map((op) => run(kit, op)));
      assert.equal(reversed.length ? reversed[0].patch.text : text, expected, said());
      // 拆回去：原来的结构都在，只多了补的那几条。
      const after = skeleton(out);
      const added = changes.flatMap((change) => change.adds).length;
      assert.ok(after.length >= before.length && after.length <= before.length + added, said());
      let at = 0;
      for (const line of after) if (line === before[at]) at += 1;
      assert.equal(at, before.length, said());
      tally[expected === text ? 'same' : 'changed'] += 1;
    } catch (error) {
      console.log(label());
      throw error;
    }
  }
  console.log(`随机页面 ${ROUNDS} 份（共 ${Math.round(tally.bytes / 1024)} KB）：改了 ${tally.changed}，没改 ${tally.same}，压在一起报错 ${tally.conflicts}，依次接着改 ${tally.chained}`);
});

// ---- 乱来的值和乱来的页面 ----

const soup = (random, pieces, length) => Array.from({ length }, () => pieces[Math.floor(random() * pieces.length)]).join('');

test('set 的值随便给什么：要么拒收，要么只换掉这一个值', () => {
  const pieces = ['a', '1', 'px', ' ', ' ', '(', ')', '[', ']', '{', '}', ';', ':', ',', '"', "'", '/', '*', '/*', '*/', '\\', '<', '>', '&', '!', '\n', '</style>', 'url(', '@', '#'];
  const page = '<style>.a { color: red; width: 1px }\n@media print { .a { x: 1 } }\n.b { y: 2 }</style><p style="z: 3">字</p>';
  const kit = htmlKit({ docs: { 'text/body': { text: page } } });
  let taken = 0;
  for (let seed = 1; seed <= 20_000; seed += 1) {
    const random = randomOf(seed);
    const value = soup(random, pieces, 1 + Math.floor(random() * 7));
    let writes;
    try {
      writes = kit.set('.a', random() < 0.5 ? 'color' : 'added', value);
    } catch (error) {
      assert.match(error.message, /值里不能有|要是非空字符串/, `种子 ${seed} ${JSON.stringify(value)}`);
      continue;
    }
    taken += 1;
    const out = writes.length ? writes[0].patch.text : page;
    const next = htmlKit({ docs: { 'text/body': { text: out } } });
    const label = `种子 ${seed} ${JSON.stringify(value)}\n${out}`;
    const strip = (rules) => rules.map((rule) => ({ ...rule, declarations: rule.declarations.filter((one) => one.prop !== 'added').map((one) => (one.prop === 'color' ? { prop: 'color' } : one)) }));
    assert.deepEqual(strip(next.rules()), strip(kit.rules()), label);
    // 读回来就是写进去的那个值。
    const wrote = next.rules('.a')[0].declarations.filter((one) => one.prop === (out.includes('added:') ? 'added' : 'color')).at(-1).value;
    assert.equal(wrote, writes.length ? value.trim() : 'red', label);
    assert.ok(out.endsWith('.b { y: 2 }</style><p style="z: 3">字</p>'), label);
  }
  assert.ok(taken > 2000, `收下的太少：${taken}`);
});

test('没合上、写坏了的页面：不崩、不卡，缩放只动数字', () => {
  const pieces = ['<style>', '</style>', '<p style="', '">', "style='", '<script>', '</script>', '<!--', '-->', '<template>', '</template>', '<svg>', '</svg>', '<textarea>', '<', '>', '"', "'", '{', '}', '(', ')', ';', ':', '/*', '*/', '\\', '=', ' ', '\r\n',
    '.a {', '.a {', '.a {', 'padding: 8px;', 'padding: 8px;', 'margin: 1.5em', '--g: 2px;', 'padding: var(--g) 4px;', '}', '}', '.a', 'padding', 'margin', ': ', '8px', '1.5', '--g', 'var(--g)', 'var(', 'url(', 'calc(', '#e33', 'red', 'font', '@media x', '@layer', '@', '&amp;', '&x;', '!important', 'é', '字'];
  const digits = (text) => text.replace(/[0-9.]+/g, '#');
  let changed = 0;
  for (let seed = 1; seed <= 20_000; seed += 1) {
    const random = randomOf(seed);
    const page = `${random() < 0.8 ? '<style>' : ''}${soup(random, pieces, Math.floor(random() * 30))}`;
    const label = `种子 ${seed} ${JSON.stringify(page)}`;
    let kit;
    assert.doesNotThrow(() => {
      kit = htmlKit({ docs: { 'text/body': { text: page } } });
      kit.vars();
      kit.rules();
    }, label);
    assert.deepEqual(kit.merge(kit.scale(['padding', 'margin', '--g'], 1), kit.leading(1), kit.recolor((color) => color, { grays: true })), [], label);
    const writes = kit.scale(['padding', 'margin', '--g'], 3);
    if (writes.length) {
      changed += 1;
      assert.equal(digits(writes[0].patch.text), digits(page), label);
    }
    assert.doesNotThrow(() => kit.recolor(() => '#123456'), label);
  }
  assert.ok(changed > 200, `改到的太少：${changed}`);
});
