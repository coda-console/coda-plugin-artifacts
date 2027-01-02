#!/usr/bin/env node
// 交面板之前先在自己这边跑一遍：node try-proposal.mjs <面板.json> <试跑用的那份> [--compute <函数.js>] [--start <函数.js>] [--inputs '<JSON>']
// 第二个是 artifact_read 带 ids 时回答里的 `trial`：零件表（连同人改过的）和每件量好的外形，和页面喂给面板的一样。
// 不带 --inputs：默认取值、各控件单独动、组合、预设都试一遍，列出要改的地方。带 --inputs：只试这一组，逐项打印。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（几种格式共用）；这里只有三维自己的检查。模型变成什么样这里看不到。
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ applyWrites }, { threeDFormat }, { threeDKit }, { brief, fields, json }, { sizeOf }, { tryProposal }, { nodeSpawn }] = await Promise.all(
  ['proposal/apply.mjs', 'formats/three-d.mjs', 'proposal/kits/three-d.mjs', 'proposal/tryout.mjs', 'three-d/edit.mjs', 'try-cli.mjs', 'node-spawn.mjs'].map(load),
);

export function open(text) {
  let given;
  try {
    given = JSON.parse(text);
  } catch (error) {
    throw new Error(`试跑用的那份不是合法的 JSON：${error.message}`);
  }
  if (!Array.isArray(given?.documents) || typeof given.boxes !== 'string') throw new Error('第二个参数要是 artifact_read 带 ids 时回答里 `trial` 写的那个路径，不是 .glb，也不是回答本身');
  try {
    return { documents: new Map(given.documents), boxes: JSON.parse(readFileSync(given.boxes, 'utf8')) };
  } catch {
    throw new Error('量好的外形不在了（放久了会清）：重新 artifact_read 带上 ids，用新答的 `trial`');
  }
}

export const kitOf = ({ documents, boxes }) => threeDKit({ docs: documents, boxes });
/** 改过的几件，每件两行：哪几样从多少到多少、多大。 */
export function told(opened, after, paths) {
  const was = kitOf(opened), now = kitOf({ ...opened, documents: after }), tiny = 1e-6 * sizeOf(opened.documents.get('model'));
  return paths.map((path) => `  ${nameOf(opened.documents, path)}：${said(opened, after, path)}\n    ${sized(was.box(path), tiny)} → ${sized(now.box(path), tiny)}`).join('\n');
}
const nameOf = (documents, path) => (path === 'model' ? '整个模型' : `「${documents.get(path).name}」（${path.slice(6)}）`);
/** 一件改了什么：改的那几样前后各是多少，有几种料的按第几种写。 */
function said(opened, after, path) {
  const [was, now] = [opened, { ...opened, documents: after }].map((one) => {
    const { move, rotate, scale, looks } = kitOf(one).get(path.replace('parts/', ''));
    return { move, rotate, scale, looks: Object.fromEntries(looks.map((look, k) => [k, look])) };
  });
  return fields(was, now).map(([key, a, b]) => `${key}: ${brief(a)} → ${brief(b)}`).join('，');
}
/** `tiny`：比它还小的是算出来的零头，当 0。 */
const sized = ({ min, size }, tiny) => {
  const short = (v) => (Math.abs(v) < tiny ? 0 : Number(v.toPrecision(3)));
  return `宽高深 ${size.map(short).join(' × ')}，最低 ${short(min[1])}`;
};

async function attempt(runner, { documents, boxes }, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const { changed, problems } = applyWrites(documents, result.writes, { isPath: threeDFormat.isPath });
  const errors = problems.map(({ message }) => message);
  for (const [path, data] of changed) {
    const wrong = threeDFormat.refusesProposal(path, documents.get(path) ?? null, data) ?? threeDFormat.validate(path, data);
    if (wrong !== undefined) errors.push(wrong);
  }
  return errors.length > 0 ? { errors } : { errors, ms: result.ms, changed, count: changed.size, after: new Map([...documents, ...changed]) };
}

const format = {
  fileHint: '试跑用的那份',
  spawn: nodeSpawn,
  kit: threeDKit,
  unit: '件',
  // 和别的几种一样：按手机宽度的气泡量的（估）。
  panel: { room: 300, wide: 306 },
  open,
  artifact: ({ documents, boxes }) => ({ docs: documents, boxes }),
  // 左右、高低各算一处：一个管左右、一个管高低不是抢。
  items: { itemsOf: threeDFormat.itemsOf, putItem: threeDFormat.putItem },
  attempt,
  defaultChanged: (opened, { changed, after }) => `默认取值下就改了模型，默认值应当是现在的样子（带上 start 最省事）：${[...changed.keys()].map((path) => `${nameOf(opened.documents, path)} 的 ${said(opened, after, path)}`).join('；')}`,
  collector: (opened) => ({
    add() {},
    todo: () => [],
    notes: () => [],
    show({ changed, after, count, ms }, inputs) {
      console.log(`取值 ${json(inputs)}：改了 ${count} 件，用时 ${ms.toFixed(1)} 毫秒`);
      if (count > 0) console.log(told(opened, after, [...changed.keys()]));
    },
  }),
};

// 直接运行时才跑。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await tryProposal(process.argv.slice(2), format);
