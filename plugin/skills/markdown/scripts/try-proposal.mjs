#!/usr/bin/env node
// 交方案之前先在自己这边跑一遍：node try-proposal.mjs <方案.json> <某.md> [--compute <函数.js>] [--inputs '<JSON>']
// 不带 --inputs：默认取值、各控件单独动、控件之间的组合、预设都试一遍，列出要改的地方。
// 带 --inputs：只试这一组，按行打印改前改后；再带 --full，另印改完之后的全文。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（两种格式共用）；这里只有文字自己的检查。
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ defaultInputs }, { applyWrites }, { createRunner }, { markdownFormat, TEXT_PATH }, { markdownKit }, { diff, lines }, { findOnce }, { brief, enable, gather, json, valuesOf }, { tryProposal }, { nodeSpawn }] = await Promise.all(
  ['proposal/schema.mjs', 'proposal/apply.mjs', 'proposal/sandbox.mjs', 'formats/markdown.mjs', 'proposal/kits/markdown.mjs', 'text/diff.mjs', 'text/edits.mjs', 'proposal/tryout.mjs', 'try-cli.mjs', 'node-spawn.mjs'].map(load),
);

const MAX_STEPS = 200; // 滑块最多走这么多档
const SHOWN_LINES = 60; // --inputs 时改前改后最多打这么多行
const mark = (n) => `〔人改${n}〕`; // 模拟「人后来在这一行加了几个字」，每行一个编号

const bare = (line) => line.replace(/\r?\n$/, '');
const clip = (text, max = 60) => (text.length > max ? `${text.slice(0, max)}…` : text);
const quote = (text) => `「${clip(text.replace(/\r?\n/g, '↵'), 40)}」`;
const docsOf = (text) => new Map([[TEXT_PATH, { text }]]);

// ---- 改前改后 ----

/** 按行的改动段：[{ line（原文里从第几行起）, removed, added }]。 */
function hunksOf(before, after) {
  const a = lines(before);
  const b = lines(after);
  return diff(a, b).map(({ as, ae, bs, be }) => ({ line: as + 1, removed: a.slice(as, ae).map(bare), added: b.slice(bs, be).map(bare) }));
}
const lineCount = (hunks) => hunks.reduce((total, { removed, added }) => total + Math.max(removed.length, added.length), 0);
function printed(hunks) {
  const out = hunks.flatMap(({ line, removed, added }) => [
    removed.length > 0 ? `  第 ${line} 行` : `  第 ${line} 行前插入`,
    ...removed.map((one) => `  - ${clip(one, 100)}`),
    ...added.map((one) => `  + ${clip(one, 100)}`),
  ]);
  return out.length > SHOWN_LINES ? [...out.slice(0, SHOWN_LINES), `  …还有 ${out.length - SHOWN_LINES} 行`] : out;
}
/** 头两处改动，压成一句（每处只引第一行有字的）。 */
function said(hunks) {
  const first = (rows) => quote(rows.find((row) => row.trim() !== '') ?? '');
  const one = ({ line, removed, added }) => {
    if (added.every((row) => row.trim() === '')) return `第 ${line} 行起删掉${first(removed)}`;
    if (removed.every((row) => row.trim() === '')) return `第 ${line} 行插入${first(added)}`;
    return `第 ${line} 行${first(removed)}→${first(added)}`;
  };
  return hunks.slice(0, 2).map(one).join('；') + (hunks.length > 2 ? ' 等' : '');
}

// ---- 版面有没有改坏 ----

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const SEPARATOR = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const cells = (row) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).length;

/** 按行认一遍：哪些在元数据块、代码块里，列表项分在哪几个列表，表格有哪几张。 */
function scan(text) {
  const rows = text.split(/\r?\n/);
  const items = []; // { text, group, indent, number }
  const plain = new Set(); // 不是列表项的行
  const tables = []; // 每张：几行原文
  const blanks = []; // { after（前面那一行）, count }
  const code = new Set(); // 元数据块和代码块里的行号
  let fence = null;
  let group = 0;
  let open = false; // 正在一个列表里
  let gap = 0; // 前面连着几个空行
  let previous = '';
  let table = null;
  let start = 0;
  if (rows[0] === '---') {
    const end = rows.findIndex((row, n) => n > 0 && (row === '---' || row === '...'));
    if (end > 0) start = end + 1;
    for (let n = 0; n < start; n += 1) code.add(n);
  }
  for (let n = start; n < rows.length; n += 1) {
    const row = rows[n];
    if (fence) {
      code.add(n);
      if (row.trimStart().startsWith(fence) && row.trim().replace(/^(`+|~+)/, '') === '') fence = null;
      continue;
    }
    if (/^[ \t]*$/.test(row)) {
      gap += 1;
      table = null;
      continue;
    }
    if (gap > 1 && previous !== '') blanks.push({ after: previous, count: gap });
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(row);
    const item = RULE.test(row) ? null : ITEM.exec(row);
    if (/^[ \t]*\|/.test(row)) {
      if (!table) tables.push((table = []));
      table.push(row);
      open = false;
    } else {
      table = null;
      if (opening) {
        fence = opening[1];
        code.add(n);
        if (!/^[ \t]/.test(row)) open = false;
      } else if (item) {
        if (!open) group += 1;
        open = true;
        items.push({ text: item[3].trim(), group, indent: item[1].length, number: /^\d/.test(item[2]) ? Number.parseInt(item[2], 10) : null });
      } else {
        plain.add(row.trim());
        // 缩进的行、紧跟着的普通行接在列表项后面；标题和隔了空行的普通段落结束这个列表。
        if (HEADING.test(row) || RULE.test(row) || (gap > 0 && !/^[ \t]/.test(row))) open = false;
      }
    }
    previous = row.trim();
    gap = 0;
  }
  return { items, plain, tables, blanks, unclosed: fence !== null, code };
}

/** 有标题、下面什么也没有的那些节。 */
function emptyHeadings(text) {
  const found = new Set();
  const walk = (node, path) => {
    const here = node.title === null ? path : [...path, node.title];
    if (node.title !== null && node.paragraphs.length === 0 && node.children.length === 0) found.add(here.join('／'));
    for (const child of node.children) walk(child, here);
  };
  walk(markdownKit({ docs: { [TEXT_PATH]: { text } } }).outline(), []);
  return found;
}

/** 改出来的样子新添的版面问题：[{ soft（只提醒）, message }]。原来就有的不算。 */
function broken(before, after) {
  const a = scan(before);
  const b = scan(after);
  const found = [];
  const hard = (message) => found.push({ soft: false, message });
  const soft = (message) => found.push({ soft: true, message });
  if (b.unclosed && !a.unclosed) hard('代码块的 ``` 没合上，后面的内容全成了代码');
  const empty = emptyHeadings(before);
  for (const title of emptyHeadings(after)) if (!empty.has(title)) hard(`标题「${title}」下面空了（要删就整节 drop）`);

  // 列表：原来挨着的两项还在，现在却不在一个列表里了；或者开头的记号没了。
  const pool = [...b.items];
  const now = new Map(a.items.map((item) => {
    const at = pool.findIndex((one) => one.text === item.text);
    return [item, at < 0 ? null : pool.splice(at, 1)[0]];
  }));
  let last = null;
  for (const item of a.items) {
    const same = now.get(item);
    if (same) {
      if (last && last.item.group === item.group && last.same.group !== same.group) hard(`列表断开了：${quote(last.item.text)}和${quote(item.text)}之间`);
      last = { item, same };
    } else if (item.text !== '' && b.plain.has(item.text) && !a.plain.has(item.text)) hard(`${quote(item.text)}原来是列表项，现在开头的记号没了`);
  }
  // 有序列表跳号。
  const jumps = ({ items }) => items.flatMap((item, n) => {
    const next = items[n + 1];
    return item.number !== null && next?.number !== null && next?.group === item.group && next.indent === item.indent && next.number > item.number + 1 ? [`${item.number}、${next.number}（${quote(next.text)}前面）`] : [];
  });
  const jumped = new Set(jumps(a));
  for (const jump of jumps(b)) if (!jumped.has(jump)) soft(`有序列表跳号了：${jump}`);

  // 表格。
  const wrong = (table) => {
    if (table.length < 2 || !SEPARATOR.test(table[1])) return '缺表头下面那一行分隔';
    const odd = table.findIndex((row) => cells(row) !== cells(table[0]));
    return odd < 0 ? null : `第 ${odd + 1} 行有 ${cells(table[odd])} 格，表头是 ${cells(table[0])} 格`;
  };
  const bad = new Set(a.tables.filter(wrong).map((table) => table[0]));
  for (const table of b.tables) {
    const why = wrong(table);
    if (why && !bad.has(table[0])) hard(`表格坏了（${quote(table[0])}起的这一张：${why}）`);
    else if (!why && table.length === 2 && a.tables.some((one) => one[0] === table[0] && one.length > 2)) soft(`表格只剩表头了：${quote(table[0])}`);
  }

  const spaced = new Set(a.blanks.map((one) => one.after));
  for (const { after: line, count } of b.blanks) if (!spaced.has(line)) soft(`${quote(line)}后面连着 ${count} 个空行`);
  return found;
}

// ---- 算一组 ----

async function attempt(runner, text, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const { changed, problems } = applyWrites(docsOf(text), result.writes, { isPath: markdownFormat.isPath });
  const errors = problems.map((problem) => problem.message);
  const data = changed.get(TEXT_PATH);
  if (data === null) errors.push('不能把整份正文删掉');
  else if (data !== undefined) {
    const reason = markdownFormat.validate(TEXT_PATH, data);
    if (reason !== undefined) errors.push(reason);
  }
  if (errors.length > 0) return { errors };
  return { errors, ms: result.ms, text: data?.text ?? text };
}

const nearest = (text, snippet) => {
  const found = findOnce(text, snippet);
  return found.nearest ? `最像的是第 ${found.nearest.line} 行${quote(found.nearest.text)}` : '';
};
/** 报错里说找不到哪句原文的，补上文里最像的那一行。 */
function explained(message, text) {
  const missing = /文里找不到「([^」]+?)…?」/.exec(message);
  const hint = missing ? nearest(text, missing[1].replace(/↵/g, '\n')) : '';
  return hint ? `${message}。${hint}` : message;
}

/** 起一个装着这份文字的 Worker。 */
function runnerFor(proposal, text) {
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit });
  runner.load({ proposal, artifact: { docs: docsOf(text) } });
  return runner;
}

/** 单独动一个控件的那组取值（它的 when 要的一起给上）。 */
const alone = (proposal, control, value) => ({ ...enable(proposal, control, { ...defaultInputs(proposal), [control.id]: value }), [control.id]: value });

// ---- 滑块走哪些档 ----

/** 滑块和步进器每一档都算一遍，改出来一样的只留一个：几步的渐变不会正好漏掉中间哪一步。 */
async function values({ proposal, runner, opened }) {
  const distinct = new Map();
  for (const control of proposal.controls) {
    if (control.kind !== 'slider' && control.kind !== 'stepper') continue;
    const steps = Math.round((control.max - control.min) / control.step);
    const count = Math.min(steps, MAX_STEPS);
    const seen = new Map();
    for (let n = 0; n <= count; n += 1) {
      const step = Math.round((n * steps) / count);
      const value = n === count ? control.max : Math.round((control.min + step * control.step) * 1e9) / 1e9;
      const tried = await attempt(runner, opened.text, alone(proposal, control, value));
      const key = tried.errors.length > 0 ? tried.errors.join('；') : tried.text;
      if (!seen.has(key)) seen.set(key, value);
    }
    distinct.set(control.id, [...new Set([...seen.values(), control.max])]);
  }
  return (control) => distinct.get(control.id) ?? valuesOf(control);
}

// ---- 悄悄什么都没做 ----

// 交给 Worker 的诊断版：原来的 compute 一字不动，只是给它的 kit 包了一层，记下 cut、drop、带 skip 的 wording
// 指的东西文里没有的那几次。after 之后的不记（前面改掉了再找不到是正常的）。结果用报错带出来（最长 500 字）。
const diagnosing = (compute) => `function (inputs, artifact, kit) {
  const run = (
${compute}
  );
  const missed = [];
  const first = (place) => String(typeof place === 'string' ? place : Object.values(place)[0]).slice(0, 60);
  run(inputs, artifact, {
    ...kit,
    cut: (...places) => {
      for (const place of places) if (kit.count(place) === 0) missed.push(['cut', first(place)]);
      return kit.cut(...places);
    },
    drop: (key) => {
      const said = [key].flat().map((one) => (typeof one === 'object' && one !== null ? Object.values(one).join('｜') : one)).join('／');
      try { kit.section(key); } catch (error) { if (String(error.message).startsWith('没有')) missed.push(['drop', said.slice(0, 60)]); }
      return kit.drop(key);
    },
    wording: (sets, which, options) => {
      // 和 kit 认的一样：只给了一组时就是那一组。
      const one = !Array.isArray(sets) || sets.every((set) => typeof set === 'string');
      if (options && options.skip) for (const set of one ? [sets] : sets) if (kit.count(set) === 0) missed.push(['wording', first(set)]);
      return kit.wording(sets, which, options);
    },
    rewrite: (rows, want) => {
      // 认不出的行 rewrite 会静悄悄跳过：在没改过的文字上，每一行都该认得出一种写法。
      for (const row of Array.isArray(rows) ? rows : [rows]) {
        const texts = Object.entries(row || {}).filter(([name]) => name !== 'at').flatMap(([, list]) => [list].flat()).filter((one) => typeof one === 'string' && one !== '');
        if (texts.length > 0 && kit.count(texts) === 0) missed.push(['rewrite', first(texts)]);
      }
      return kit.rewrite(rows, want);
    },
  });
  if (missed.length === 0) return [];
  let said = [];
  for (const one of missed) if (JSON.stringify([...said, one]).length < 440) said = [...said, one];
  throw new Error('MISSED' + JSON.stringify(said));
}`;

async function missed(proposal, text, sets) {
  if (!proposal.compute) return [];
  const runner = runnerFor({ ...proposal, compute: diagnosing(proposal.compute) }, text);
  const found = new Map(); // 哪一步和原文 → 第一组发现它的取值
  try {
    for (const inputs of sets) {
      const result = await runner.run(inputs);
      if (result.ok || !result.message.startsWith('MISSED')) continue; // 别的错主流程报过了
      for (const [what, place] of JSON.parse(result.message.slice('MISSED'.length))) {
        if (!found.has(json([what, place]))) found.set(json([what, place]), { what, place, inputs });
      }
    }
  } finally {
    runner.close();
  }
  return [...found.values()].map(({ what, place, inputs }) => {
    const headings = [...text.matchAll(/^ {0,3}#{1,6}[ \t]+(.*?)[ \t#]*$/gm)].map((one) => one[1]).join('、');
    const message = {
      cut: `cut 的原文${quote(place)}文里没有，这一步什么都没删。${nearest(text, place)}`,
      drop: `drop 的标题「${place}」没有，这一节什么都没删。现有标题：${headings}`,
      wording: `wording 里${quote(place)}这一组说法文里一种都没有，skip 让它悄悄跳过了。${nearest(text, place)}`,
      rewrite: `rewrite 里${quote(place)}这一行哪种写法文里都没有，这一步什么都没做。${nearest(text, place)}`,
    }[what];
    return `${message}（取值 ${json(inputs)}）`;
  });
}

// ---- 人改过的字会不会被写回旧的 ----

/** 在每一行正文后面加几个字（标题、代码、元数据块、表格的分隔行不动：原文照样找得到）。 */
function marked(text) {
  const { code } = scan(text);
  const originals = [];
  const out = text.split('\n').map((raw, n) => {
    const row = raw.replace(/\r$/, '');
    if (code.has(n) || row.trim() === '' || HEADING.test(row) || RULE.test(row) || SEPARATOR.test(row) || /^ {0,3}(=+|-+)[ \t]*$/.test(row) || /^ {0,3}(`{3,}|~{3,})/.test(row)) return raw;
    originals.push({ row, mark: mark(originals.length) });
    const added = originals.at(-1).mark;
    const next = /\|[ \t]*$/.test(row) ? row.replace(/\|([ \t]*)$/, `${added}|$1`) : `${row}${added}`;
    return raw.endsWith('\r') ? `${next}\r` : next;
  });
  return { text: out.join('\n'), originals };
}

/** 整份手写的改动：人在别处加的字，动一动控件就没了。 */
async function overwritten(proposal, text, values) {
  const edited = marked(text);
  const runner = runnerFor(proposal, edited.text);
  const sets = [defaultInputs(proposal), ...proposal.controls.flatMap((control) => values(control).map((value) => alone(proposal, control, value)))];
  const found = new Map();
  // 带 start 的面板，没拨过的控件由视图保证不写回去（lib/proposal/reach.mjs）；控件全拨过时不过滤，所以写死的照报。
  const times = new Map();
  let runs = 0;
  try {
    for (const inputs of new Map(sets.map((one) => [json(one), one])).values()) {
      const tried = await attempt(runner, edited.text, inputs);
      if (tried.errors.length > 0) continue;
      runs += 1;
      const rows = new Set(tried.text.split(/\r?\n/));
      // 原样的那一行回来了、加的字哪儿都没有了。只是在原句后面接了新话的，记号还在。
      for (const { row, mark: added } of edited.originals) {
        if (!rows.has(row) || tried.text.includes(added)) continue;
        times.set(row, (times.get(row) ?? 0) + 1);
        if (!found.has(row)) found.set(row, inputs);
      }
    }
  } finally {
    runner.close();
  }
  if (proposal.start) for (const row of [...found.keys()]) if (times.get(row) < runs) found.delete(row);
  const shown = [...found].slice(0, 3).map(([row, inputs]) => `人改过的字会被写回旧的：人在${quote(row)}后面加了几个字，取值 ${json(inputs)} 又写回了原样。别在 compute 里写死整段原文，用 kit 按原文改`);
  return found.size > 3 ? [...shown, `同类的还有 ${found.size - 3} 行`] : shown;
}

// 一句句地比：列表记号和标题序号不算（挪一节、删一节序号会跟着变）。
const sentences = (text) => text.split(/\r?\n/)
  .map((row) => row.replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/, '').replace(/^( {0,3}#{1,6}[ \t]+)(?:第?[0-9一二三四五六七八九十]+(?:[、．)）章节]|部分|\.(?![0-9]))|[（(][0-9一二三四五六七八九十]+[)）])[ \t]*/, '$1'))
  .flatMap((row) => row.split(/(?<=[。！？!?；;])/))
  .map((one) => one.trim())
  .filter(Boolean);
const tally = (list) => list.reduce((map, one) => map.set(one, (map.get(one) ?? 0) + 1), new Map());

/** 采纳（original → adopted）换掉、删掉的句子，在 next 里又回来了：回答 { old, gone?, line }，没有回答 null。 */
function reverted(original, adopted, next) {
  const [before, taken, now] = [original, adopted, next].map((text) => tally(sentences(text)));
  const count = (map, one) => map.get(one) ?? 0;
  const back = (one) => count(before, one) > count(taken, one) && count(now, one) > count(taken, one);
  for (const { line, removed, added } of hunksOf(adopted, next)) {
    const old = sentences(added.join('\n')).find(back);
    if (old === undefined) continue;
    const gone = sentences(removed.join('\n')).find((one) => count(taken, one) > count(before, one) && count(now, one) < count(taken, one));
    return { old, gone, line };
  }
  return null;
}

/** 档数多的只取头、尾和中间均匀的几个。 */
const spread = (list, most = 6) => (list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.round((i * (list.length - 1)) / (most - 1))]));

/**
 * 人采纳过某个取值（或自己改成了那样）之后重新打开面板：控件都停在打开时的值，什么都不该改；
 * 只动别的控件不该把刚采纳的字改回去；再调也最好算得出来。
 */
async function reopened(proposal, text, values) {
  const defaults = defaultInputs(proposal);
  const todo = new Map();
  const undone = new Map();
  const notes = new Map();
  const first = runnerFor(proposal, text);
  const states = [];
  try {
    for (const control of proposal.controls) {
      for (const value of spread(values(control).filter((one) => json(one) !== json(defaults[control.id])))) {
        const tried = await attempt(first, text, alone(proposal, control, value));
        if (tried.errors.length === 0 && tried.text !== text) states.push({ control, value, text: tried.text });
      }
    }
  } finally {
    first.close();
  }
  for (const state of states.slice(0, 48)) {
    const was = `「${state.control.label}」调成 ${brief(state.value)}`;
    const runner = runnerFor(proposal, state.text);
    try {
      // 带 start 的面板重新打开时控件停在 start 答的地方，没拨过的不会写回旧字：只看算不算得出来。
      const measured = proposal.start ? await runner.measure() : null;
      const at = measured?.ok ? { ...defaults, ...measured.values } : defaults;
      const rest = await attempt(runner, state.text, at);
      if (rest.errors.length > 0) {
        if (!todo.has(state.control.id)) todo.set(state.control.id, proposal.start
          ? `采纳过${was} 之后重新打开，照 start 的取值算不出来：${rest.errors.join('；')}`
          : `采纳过${was} 之后重新打开，默认取值就算不出来：${rest.errors.join('；')}。控件停在打开时的值就什么都别写`);
        continue;
      }
      if (!proposal.start && rest.text !== state.text) {
        if (!todo.has(state.control.id)) todo.set(state.control.id, `人改过的字会被写回旧的：${was} 的样子（人采纳过，或自己改成了这样）下，默认取值又改了回去：${said(hunksOf(state.text, rest.text))}。控件停在打开时的值就什么都别写`);
        continue;
      }
      for (const control of proposal.controls) {
        for (const value of values(control)) {
          if (json(value) === json(defaults[control.id])) continue;
          const inputs = proposal.start ? { ...at, ...enable(proposal, control, { ...at, [control.id]: value }), [control.id]: value } : alone(proposal, control, value);
          const tried = await attempt(runner, state.text, inputs);
          if (tried.errors.length === 0) {
            if (proposal.start) continue;
            // 只动别的控件（它的 when 要先动刚采纳的那个时不算），刚采纳的字不该回去。
            const pair = `${state.control.id}\n${control.id}`;
            if (control.id === state.control.id || undone.has(pair) || json(inputs[state.control.id]) !== json(defaults[state.control.id])) continue;
            const found = reverted(text, state.text, tried.text);
            if (found) {
              const what = found.gone === undefined ? `采纳时去掉的${quote(found.old)}又回来了` : `第 ${found.line} 行的${quote(found.gone)}被改回了${quote(found.old)}`;
              undone.set(pair, `采纳过的字会被改回去：先把${was} 采纳，再只动「${control.label}」（调成 ${brief(value)}），${what}。没动的控件要保持文里现在的样子`);
            }
            continue;
          }
          const key = `${control.id}\n${tried.errors.join('；')}`;
          if (!notes.has(key)) notes.set(key, `采纳过${was} 之后再调「${control.label}」会算不出来：${tried.errors.join('；')}`);
        }
      }
    } finally {
      runner.close();
    }
  }
  return { todo: [...todo.values(), ...[...undone.values()].slice(0, 4)], notes: [...notes.values()].slice(0, 4) };
}

// ---- 接到共用的命令行上 ----

function collector(opened) {
  const hard = new Map();
  const soft = new Map();
  const listed = (found, where) => [...found].slice(0, 8).map(([message, entry]) => `${message}（${where(entry)}）`);
  return {
    add(tried, inputs) {
      for (const { soft: mild, message } of tried.broken) gather(mild ? soft : hard, message, 1, inputs);
    },
    todo: (where) => listed(hard, where),
    notes: (where) => listed(soft, where),
    show(tried, inputs, { full = false } = {}) {
      console.log(`取值 ${json(inputs)}：改了 ${tried.count} 行，用时 ${tried.ms.toFixed(1)} 毫秒`);
      for (const line of printed(tried.hunks)) console.log(line);
      if (!full) return;
      console.log('———— 改完之后的全文 ————');
      console.log(tried.text.replace(/\r?\n$/, ''));
    },
  };
}

const format = {
  fileHint: '某.md',
  spawn: nodeSpawn,
  kit: markdownKit,
  unit: '行',
  switches: ['--full'],
  // 按样子里手机宽度的气泡量的（估）：气泡最高约 397，减去标题栏和助手一行话；面板里一行能放 306。产品视图做出来后要再量。
  panel: { room: 300, wide: 306 },
  open(content) {
    return { text: markdownFormat.parse(content).documents.get(TEXT_PATH).text };
  },
  artifact: ({ text }) => ({ docs: docsOf(text) }),
  async attempt(runner, { text }, inputs) {
    const tried = await attempt(runner, text, inputs);
    if (tried.errors.length > 0) return { errors: tried.errors.map((message) => explained(message, text)) };
    const hunks = hunksOf(text, tried.text);
    const changed = tried.text === text ? new Map() : docsOf(tried.text);
    return { ...tried, hunks, changed, count: lineCount(hunks), broken: broken(text, tried.text) };
  },
  defaultChanged: (_opened, initial) => `默认取值下就改了字，默认值应当是现在的样子（控件停在打开时的值就什么都别写）：${said(initial.hunks)}`,
  values,
  collector,
  async after({ proposal, opened: { text }, inputs, single, values: tried }) {
    const todo = await missed(proposal, text, inputs);
    if (single) return { todo };
    const back = await reopened(proposal, text, tried);
    return { todo: [...todo, ...(await overwritten(proposal, text, tried)), ...back.todo], notes: back.notes };
  },
};

// 直接运行时才跑。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await tryProposal(process.argv.slice(2), format);
