#!/usr/bin/env node
// 交方案之前先在自己这边跑一遍：node try-proposal.mjs <方案.json> <页面.html> [--compute <函数.js>] [--start <函数.js>] [--inputs '<JSON>']
// 不带 --inputs：默认取值、各控件单独动、控件之间的组合、预设都试一遍，列出要改的地方。
// 带 --inputs：只试这一组，打印改了哪几处。--list <页面.html>：列出页面里能调的变量和规则。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（几种格式共用）；这里只有网页自己的检查。
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ defaultInputs }, { applyWrites }, { createRunner }, { htmlFormat }, { TEXT_PATH }, { htmlKit }, { patchOf }, { diff }, { brief, enable, json, valuesOf }, { tryProposal }, { nodeSpawn }, { unitsOf }] = await Promise.all(
  ['proposal/schema.mjs', 'proposal/apply.mjs', 'proposal/sandbox.mjs', 'formats/html.mjs', 'formats/text-file.mjs', 'proposal/kits/html.mjs', 'html/patch.mjs', 'text/diff.mjs', 'proposal/tryout.mjs', 'try-cli.mjs', 'node-spawn.mjs', 'html/units.mjs'].map(load),
);

const SHOWN = 60; // --inputs 时最多打这么多处
const RULES = 300; // 对比度最多看这么多条规则

const clip = (text, max = 100) => (text.length > max ? `${text.slice(0, max)}…` : text);
const docsOf = (text) => new Map([[TEXT_PATH, { text }]]);
const kitOf = (text) => htmlKit({ docs: { [TEXT_PATH]: { text } } });

/** 改了哪几处：按声明、标签、行切开来比。[{ line, removed, added }]。 */
function hunksOf(before, after) {
  const pieces = (text) => text.split(/(?<=[;{}>\n])|(?=<)/);
  const [a, b] = [pieces(before), pieces(after)];
  let line = 1;
  let at = 0;
  return diff(a, b).map(({ as, ae, bs, be }) => {
    for (; at < as; at += 1) if (a[at].endsWith('\n')) line += 1;
    return { line, removed: a.slice(as, ae).join('').trim(), added: b.slice(bs, be).join('').trim() };
  });
}
const printed = (hunks) => [
  ...hunks.slice(0, SHOWN).map(({ line, removed, added }) => `  第 ${line} 行：${clip(removed) || '（添上）'} → ${clip(added) || '（删掉）'}`),
  ...(hunks.length > SHOWN ? [`  …还有 ${hunks.length - SHOWN} 处`] : []),
];
const said = (hunks) => hunks.slice(0, 2).map(({ line, removed, added }) => `第 ${line} 行「${clip(removed, 40)}」→「${clip(added, 40)}」`).join('；') + (hunks.length > 2 ? ' 等' : '');

async function attempt(runner, text, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const { changed, problems } = applyWrites(docsOf(text), result.writes, { isPath: htmlFormat.isPath });
  const errors = problems.map((problem) => problem.message);
  const data = changed.get(TEXT_PATH);
  if (data === null) errors.push('不能把整份网页删掉');
  else if (data !== undefined) {
    const reason = htmlFormat.validate(TEXT_PATH, data);
    if (reason !== undefined) errors.push(reason);
  }
  if (errors.length > 0) return { errors };
  return { errors, ms: result.ms, text: data?.text ?? text };
}

function runnerFor(proposal, text) {
  const runner = createRunner({ spawn: nodeSpawn, kit: htmlKit });
  runner.load({ proposal, artifact: { docs: docsOf(text) } });
  return runner;
}

/** 单独动一个控件的那组取值（它的 when 要的一起给上）。 */
const alone = (proposal, base, control, value) => ({ ...base, ...enable(proposal, control, { ...base, [control.id]: value }), [control.id]: value });
/** 一个控件挑头、中、尾几个和打开时不一样的值。 */
const few = (control) => {
  const all = valuesOf(control).filter((value) => json(value) !== json(control.value));
  return [...new Set([all[0], all[all.length >> 1], all.at(-1)].filter((value) => value !== undefined))];
};

/** 字色和纯色底写在同一条规则里的，改完有没有看不清的。 */
function faint(before, after) {
  const [was, is] = [kitOf(before), kitOf(after)];
  const out = [];
  const rules = was.rules().filter((rule) => rule.selector !== null && !rule.at);
  for (const { selector } of rules.slice(0, RULES)) {
    const old = was.contrast(selector);
    if (old === null || old < 4.5) continue;
    const next = is.contrast(selector);
    if (next !== null && next < 4.5) out.push({ selector: [selector].flat().join(' ▸ '), old, next });
  }
  return out;
}

/**
 * 画面上试不试得了、改完看不看得清、人采纳过某个取值以后重新打开会怎样。
 * 只看挑出来的几组（各控件两头和中间、预设）：网页大时整份解析不便宜。
 */
async function after({ proposal, opened: { text }, inputs, single }) {
  const defaults = defaultInputs(proposal);
  const picked = single ? inputs : [
    ...proposal.controls.flatMap((control) => few(control).map((value) => alone(proposal, defaults, control, value))),
    ...proposal.presets.map((preset) => ({ ...defaults, ...preset.inputs })),
  ];
  const todo = [];
  const notes = [];
  const blind = [];
  const dim = new Map();
  const states = [];
  const first = runnerFor(proposal, text);
  try {
    for (const one of picked) {
      const tried = await attempt(first, text, one);
      if (tried.errors.length > 0 || tried.text === text) continue;
      if (patchOf(text, tried.text) === null) blind.push(one);
      for (const { selector, old, next } of faint(text, tried.text)) if (!dim.has(selector)) dim.set(selector, `「${selector}」的字在取值 ${json(one)} 下看不清了（对比度 ${old} → ${next}）：改完接一次 kit.after(…).legible(选择器)`);
      states.push({ inputs: one, text: tried.text });
    }
  } finally {
    first.close();
  }
  if (blind.length > 0) notes.push(`有 ${blind.length} 组取值在画面上试不了（动了网页结构或脚本里的东西），人要点了采纳才看得到，如 ${json(blind[0])}`);
  notes.push(...[...dim.values()].slice(0, 4));
  if (single) return { todo, notes };

  const stale = new Map();
  for (const state of states.slice(0, 24)) {
    const runner = runnerFor(proposal, state.text);
    try {
      const measured = proposal.start ? await runner.measure() : null;
      const at = measured?.ok ? { ...defaults, ...measured.values } : defaults;
      const rest = await attempt(runner, state.text, at);
      const was = `采纳过 ${json(state.inputs)} 之后重新打开`;
      if (measured && !measured.ok) stale.set('start', `${was}，start 出错：${measured.message}`);
      else if (rest.errors.length > 0) stale.set('error', `${was}，算不出来：${rest.errors.join('；')}`);
      else if (rest.text !== state.text) {
        const what = said(hunksOf(state.text, rest.text));
        if (!proposal.start) todo.push(`人改过的会被写回旧的：${was}，默认取值又改了回去：${what}。控件停在打开时的值就什么都别写，或者带 start`);
        else notes.push(`${was}，照 start 的取值算还有改动：${what}。start 量的和 compute 改的不是一回事`);
        if (!proposal.start) break;
      }
      for (const [id, value] of Object.entries(measured?.ok ? measured.values : {})) {
        if (json(state.inputs[id]) !== json(defaults[id]) && json(value) !== json(state.inputs[id])) stale.set(`kept:${id}`, `${was}，「${id}」停在 ${brief(value)} 而不是采纳的 ${brief(state.inputs[id])}`);
      }
    } finally {
      runner.close();
    }
  }
  return { todo: todo.slice(0, 3), notes: [...notes, ...[...stale.values()].slice(0, 4)] };
}

const format = {
  fileHint: '页面.html',
  spawn: nodeSpawn,
  kit: htmlKit,
  unit: '处',
  units: unitsOf,
  // 和文档一样：按手机宽度的气泡量的（估）。
  panel: { room: 300, wide: 306 },
  open: (content) => ({ text: htmlFormat.parse(content).documents.get(TEXT_PATH).text }),
  artifact: ({ text }) => ({ docs: docsOf(text) }),
  async attempt(runner, { text }, inputs) {
    const tried = await attempt(runner, text, inputs);
    if (tried.errors.length > 0) return tried;
    const hunks = hunksOf(text, tried.text);
    return { ...tried, hunks, count: hunks.length, changed: tried.text === text ? new Map() : docsOf(tried.text) };
  },
  defaultChanged: (_opened, initial) => `默认取值下就改了网页，默认值应当是现在的样子（控件停在打开时的值就什么都别写，或者带 start）：${said(initial.hunks)}`,
  collector: () => ({
    add() {},
    todo: () => [],
    notes: () => [],
    show(tried, inputs) {
      console.log(`取值 ${json(inputs)}：改了 ${tried.count} 处，用时 ${tried.ms.toFixed(1)} 毫秒`);
      for (const line of printed(tried.hunks)) console.log(line);
    },
  }),
  after,
};

/** `--list 页面.html`：能调的东西有哪些（变量、规则和声明），写 compute 时名字照着抄。 */
function list(file) {
  if (file === undefined) throw new Error('用法：node try-proposal.mjs --list <页面.html>');
  const kit = kitOf(format.open(readFileSync(file, 'utf8')).text);
  console.log(JSON.stringify({ vars: kit.vars(), rules: kit.rules() }));
}

// 直接运行时才跑。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args[0] !== '--list') await tryProposal(args, format);
  else {
    try {
      list(args[1]);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
