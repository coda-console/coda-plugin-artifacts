// 「采纳」时这一次拨动了的控件要写的东西，一定要在写下去的那一份里（docs/runtime.md 第 4.2 节）。
//
// 一段段挑着归（proposal/reach.mjs）认的是文字：规则里原来没有的声明、先后换过的几条，没处对，会丢。这里在归好的那一份上
// 再按样式的结构核对一遍：哪条规则（选择器和 @ 条件）的哪个属性，拨过的控件定的值在不在；不在就照现成算法的写法换上或补上。
// 认不准写到哪、写不进去的不硬写，说出来。
//
// 「拨过的控件定的」：算出来的（own）和把拨过的控件放回原处的（still）不一样的那些。没再动过的控件两边一样，人在文件里
// 删掉的不会被它补回来。
import { htmlKit } from '../proposal/kits/html.mjs';

const PARSED = Symbol.for('coda.html.parsed');
const read = (text) => {
  // 第二个参数照 kit 自己接着用时的样子给：省掉装入时认颜色那一步。
  const page = htmlKit({ docs: { 'text/body': { text } } }, { root: text, covers: new Set(), notes: new WeakMap(), lexed: new Map(), painted: new Map() })[PARSED]();
  const sheet = new Map(); // 「选择器和条件」→ { rules, props: 属性 → 声明们 }
  const attrs = [];
  for (const rule of page.rules) {
    if (rule.attr === null && rule.path.length === 0) continue;
    let found;
    if (rule.attr !== null) attrs.push((found = { rules: [rule], props: new Map() }));
    else {
      const key = JSON.stringify([rule.path, rule.at]);
      found = sheet.get(key) ?? sheet.set(key, { rules: [], props: new Map() }).get(key);
      found.rules.push(rule);
    }
    for (const decl of rule.decls) (found.props.get(decl.name) ?? found.props.set(decl.name, []).get(decl.name)).push(decl);
  }
  return { text, sheet, attrs, words: page.texts.map(({ start, end }) => text.slice(start, end)), sheets: page.sheets };
};

const said = (decl) => (decl.important ? `${decl.value} !important` : decl.value);
const winner = (list) => list.findLast((decl) => decl.important) ?? list.at(-1);
const groupOf = (page, { key, index }) => (key === undefined ? page.attrs[index] : page.sheet.get(key));
const declsOf = (page, item) => groupOf(page, item)?.props.get(item.prop) ?? [];

/** `values` 里比 `base` 多出来的那几个（按个数）。 */
function extra(values, base) {
  const left = new Map();
  for (const value of base) left.set(value, (left.get(value) ?? 0) + 1);
  return values.filter((value) => !(left.get(value) > 0 && left.set(value, left.get(value) - 1)));
}

/** `own` 和 `other` 不一样的几处：样式表里的、行内 style 的（按在页面里第几个）、正文的字。 */
function differences(own, other) {
  const items = [];
  const compare = (mine, theirs, where) => {
    for (const prop of new Set([...(mine?.props.keys() ?? []), ...(theirs?.props.keys() ?? [])])) {
      const [a, b] = [mine, theirs].map((group) => (group?.props.get(prop) ?? []).map(said).join('\0'));
      if (a !== b) items.push({ ...where, prop });
    }
  };
  for (const key of new Set([...own.sheet.keys(), ...other.sheet.keys()])) compare(own.sheet.get(key), other.sheet.get(key), { key });
  for (let index = 0; index < Math.max(own.attrs.length, other.attrs.length); index += 1) compare(own.attrs[index], other.attrs[index], { index });
  if (own.words.length !== other.words.length) items.push({ words: extra(own.words, other.words) });
  else own.words.forEach((word, at) => word !== other.words[at] && items.push({ word: at }));
  return items;
}

/** 这一处在 `result` 里写上了没有。 */
function landed(item, result, own, still) {
  if (item.words) return extra(item.words, result.words).length === 0;
  if (item.word !== undefined) {
    if (result.words.length === own.words.length) return result.words[item.word] === own.words[item.word];
    return result.words.includes(own.words[item.word]);
  }
  const [r, o, s] = [result, own, still].map((page) => declsOf(page, item));
  // 删掉了的：归好的那一份里不能还留着放回原处时的那个值。
  if (o.length === 0) return r.length === 0 || said(winner(r)) !== said(winner(s));
  if (r.length === o.length && o.every((decl, at) => (s[at] && said(s[at]) === said(decl)) || said(r[at]) === said(decl))) return true;
  return r.length >= o.length && said(winner(r)) === said(winner(o));
}

/** 没写上的那几处怎么改 `result` 的文字：[{ start, end, text }]，写不进去的不给。 */
function placing(items, result, own) {
  const edits = [];
  const appends = new Map(); // 规则 → 要补的几条
  const fresh = new Map(); // 要新添的规则（页面里现在没有的选择器）→ { rule, decls }
  for (const item of items) {
    if (item.prop === undefined) continue; // 正文的字认不准摆哪
    const [r, o] = [declsOf(result, item), declsOf(own, item)];
    if (o.length === 0) continue; // 删声明现成算法没有这一手
    const wanted = winner(o);
    const inline = item.key === undefined;
    // 行内 style 按先后认是哪一个：个数变了、这一个上有算出来的里没有的属性，就认不准了。
    if (inline && (result.attrs.length !== own.attrs.length || [...(result.attrs[item.index]?.props.keys() ?? [])].some((prop) => !own.attrs[item.index]?.props.has(prop)))) continue;
    const rules = groupOf(result, item)?.rules;
    const quote = rules?.[0].quote;
    if (quote && (wanted.value.includes(quote) || wanted.value.includes('&'))) continue;
    if (r.length >= o.length) {
      const target = winner(r);
      if (target.important === wanted.important) edits.push({ start: target.pos(0), end: target.pos(target.value.length), text: wanted.value });
      continue;
    }
    const line = `${wanted.name}: ${said(wanted)}`;
    if (rules) {
      const rule = rules.at(-1);
      appends.set(rule, [...(appends.get(rule) ?? []), line]);
    } else if (!inline) {
      const rule = own.sheet.get(item.key).rules.at(-1);
      if (rule.path.length !== 1) continue;
      (fresh.get(item.key) ?? fresh.set(item.key, { rule, lines: [] }).get(item.key)).lines.push(line);
    }
  }
  for (const [rule, lines] of appends) {
    const last = rule.decls.at(-1);
    if ((last && last.semi === null && !last.clean) || (!last && rule.open < 0)) continue;
    const at = last ? (last.semi ?? last.end) : rule.open;
    const body = lines.join('; ');
    edits.push({ start: at, end: at, text: last && last.semi === null ? `; ${body}` : ` ${body};` });
  }
  const sheet = result.sheets.findLast((one) => one.plain && one.open);
  for (const { rule, lines } of sheet ? fresh.values() : []) {
    const inner = `${rule.raw[0]} { ${lines.join('; ')}; }`;
    edits.push({ start: sheet.at, end: sheet.at, text: ` ${rule.at.reduceRight((body, condition) => `${condition} { ${body} }`, inner)}` });
  }
  return edits;
}

function apply(text, edits) {
  let out = '';
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.start < at) continue;
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/**
 * `result` 是归好的那一份，`own` 是算出来的，`still` 是把拨过的控件放回原处算的；`by`：[[控件编号, [只换它一个算的几份]]]。
 * 回答 { text（补好的）, missed: [还是没写进去的那几处归哪些控件] }。
 */
export function pulled(result, own, still, by) {
  if (result === own || own === still) return { text: result, missed: [] };
  const [mine, rest] = [read(own), read(still)];
  let now = read(result);
  const items = differences(mine, rest);
  let left = items.filter((item) => !landed(item, now, mine, rest));
  if (left.length > 0) {
    const edits = placing(left, now, mine);
    if (edits.length > 0) {
      now = read(apply(result, edits));
      left = items.filter((item) => !landed(item, now, mine, rest));
    }
  }
  if (left.length === 0) return { text: now.text, missed: [] };
  // 哪个控件的：只换它一个、这一处就跟着变的。哪个单换都不变（两个控件管同一处），算给全部。
  const changes = by.map(([control, probes]) => [control, probes.flatMap((probe) => differences(mine, read(probe)))]);
  const same = (a, b) => a.key === b.key && a.index === b.index && a.prop === b.prop && a.word === b.word;
  const missed = new Set();
  for (const item of left) {
    const owners = changes.filter(([, found]) => found.some((one) => same(one, item)));
    for (const [control] of owners.length > 0 ? owners : changes) missed.add(control);
  }
  return { text: now.text, missed: [...missed] };
}
