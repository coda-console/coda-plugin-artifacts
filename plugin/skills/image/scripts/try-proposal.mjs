#!/usr/bin/env node
// 交面板之前先在自己这边跑一遍：node try-proposal.mjs <面板.json> <图层.json> [--compute <函数.js>] [--start <函数.js>] [--inputs '<JSON>']
// 图层.json 是 artifact_read 带 ids 的回答，原样存的：图片的层不在图片文件里，这里读不到。
// 不带 --inputs：默认取值、各控件单独动、组合、预设都试一遍，列出要改的地方。带 --inputs：只试这一组，逐项打印。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（几种格式共用）；这里只有图片自己的检查。图变成什么样这里看不到。
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ applyWrites }, { imageFormatOn }, { imageKit }, { frameProblem }, { boxesFor }, { brief, gather, json }, { tryProposal }, { nodeSpawn }] = await Promise.all(
  ['proposal/apply.mjs', 'formats/image.mjs', 'proposal/kits/image.mjs', 'image/frame.mjs', 'image/serve.mjs', 'proposal/tryout.mjs', 'try-cli.mjs', 'node-spawn.mjs'].map(load),
);

const imageFormat = imageFormatOn({}); // 这里不算图，用不到台面
const idOf = (path) => path.replace('layers/', '');
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function open(text) {
  let answer;
  try {
    answer = JSON.parse(text);
  } catch (error) {
    throw new Error(`图层.json 不是合法的 JSON：${error.message}`);
  }
  const documents = new Map((Array.isArray(answer?.full) ? answer.full : []).filter((one) => one?.data).map(({ path, data }) => [path, data]));
  // 只动裁剪的面板，没裁过的图：full 里的 frame 是空的，照样能试。
  if (!documents.has('canvas') || (answer.full.length < 2)) throw new Error('图层.json 要是 artifact_read 的回答，ids 里带上 canvas 和面板要动的每一层（回答里有 full）');
  if (answer.frame && !documents.has('frame')) throw new Error('图裁过，ids 里带上 frame 重读一次，不然是照没裁过的样子试');
  const boxes = Object.fromEntries((answer.layers ?? []).filter(({ box }) => box).map(({ id, box: [x, y, w, h] }) => [id, { x, y, w, h }]));
  return { documents, boxes };
}

/** 一层里哪几项不一样：[[项, 前, 后]]。 */
function fields(before, after, prefix = '') {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].flatMap((key) => {
    const [a, b] = [before?.[key], after?.[key]];
    if (json(a) === json(b)) return [];
    return isObject(a) && isObject(b) ? fields(a, b, `${prefix}${key}.`) : [[`${prefix}${key}`, a, b]];
  });
}
const said = (before, after) => (after === null ? '删掉' : fields(before, after).map(([key, a, b]) => `${key}: ${brief(a)} → ${brief(b)}`).join('，'));

const kitOf = (documents, boxes) => imageKit({ docs: Object.fromEntries(documents), boxes });
/** 这几层里出画的：编号 → part 或 all。调色没有自己的位置。 */
const outside = (documents, kit, ids) => new Map(ids.filter((id) => ['text', 'picture'].includes(documents.get(`layers/${id}`)?.kind)).flatMap((id) => {
  const { x, y, w, h } = kit.box(id), { out } = boxesFor(documents, new Map([[id, [x, y, w, h].map(Math.round)]]))[id];
  return out ? [[id, out]] : [];
}));

async function attempt(runner, { documents, boxes }, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const { changed, skippedLocked, problems } = applyWrites(documents, result.writes, { isPath: imageFormat.isPath, isLocked: imageFormat.isLocked, blankOf: imageFormat.blankOf });
  const errors = problems.map(({ message }) => message);
  for (const [path, data] of changed) {
    const before = documents.get(path) ?? null, wrong = imageFormat.refusesProposal(path, before, data) ?? (data === null ? undefined : imageFormat.validate(path, data, before));
    if (wrong !== undefined) errors.push(wrong);
  }
  if (errors.length > 0) return { errors };
  const next = new Map(documents);
  for (const [path, data] of changed) data === null ? next.delete(path) : next.set(path, data);
  const framed = frameProblem(next, documents);
  if (framed) return { errors: [`frame：${framed}`] };
  // 改了裁剪的，没动过的字和小图也可能给裁到外面去。
  const ids = [...(changed.has('frame') ? next : changed)].filter(([, data]) => data).map(([path]) => idOf(path)), was = outside(documents, kitOf(documents, boxes), ids);
  const out = [...outside(next, kitOf(documents, boxes).after(result.writes), ids)].filter(([id, how]) => was.get(id) !== how);
  return { errors, ms: result.ms, changed, count: changed.size, skippedLocked, out };
}

const format = {
  fileHint: '图层.json',
  spawn: nodeSpawn,
  kit: imageKit,
  unit: '层',
  // 和文档一样：按手机宽度的气泡量的（估）。
  panel: { room: 300, wide: 306 },
  open,
  artifact: ({ documents, boxes }) => ({ docs: documents, boxes }),
  attempt,
  defaultChanged: ({ documents }, { changed }) => `默认取值下就改了图，默认值应当是现在的样子（带上 start 最省事）：${[...changed].map(([path, data]) => `${idOf(path)} 的 ${said(documents.get(path), data)}`).join('；')}`,
  collector({ documents }) {
    const locked = new Map(), out = new Map();
    return {
      add(tried, inputs) {
        for (const path of tried.skippedLocked) gather(locked, idOf(path), 1, inputs);
        for (const [id, how] of tried.out) gather(out, `${id} ${how === 'all' ? '整个' : '有一部分'}跑到画面外面`, 1, inputs);
      },
      todo: (where) => [...out].map(([key, entry]) => `${key}（${where(entry)}；字没量过时照字数估）`),
      notes: () => [...locked.keys()].map((id) => `${id} 锁着，采纳时不改它`),
      show(tried, inputs) {
        console.log(`取值 ${json(inputs)}：改了 ${tried.count} 层，用时 ${tried.ms.toFixed(1)} 毫秒`);
        for (const [path, data] of tried.changed) console.log(`  ${idOf(path)}：${said(documents.get(path), data)}`);
      },
    };
  },
};

// 直接运行时才跑。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await tryProposal(process.argv.slice(2), format);
