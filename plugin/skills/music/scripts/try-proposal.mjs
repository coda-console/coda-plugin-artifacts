#!/usr/bin/env node
// 交面板之前先在自己这边跑一遍：node try-proposal.mjs <面板.json> <曲.dawproject> [--compute <函数.js>] [--start <函数.js>] [--inputs '<JSON>']
// 不带 --inputs：默认取值、各控件单独动、组合、预设都试一遍，列出要改的地方。带 --inputs：只试这一组，逐步打印。
// 读方案、取值组合、调 Worker、归并和打印在 lib/try-cli.mjs（几种格式共用）；这里只有音乐自己的检查：每一步收不收（和页面、采纳同一个 carryOut），写不写得进工程文件。
// 工程是照磁盘上这份现认的，地址不管写第几版都照它：改过几步的工程，片段地址和「原来的几倍」会对不上，轨和时间的地址照样准。好不好听这里听不到。
import { realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 技能目录可能是经符号链接铺到别处的：按本文件的真实路径找 lib/。
const lib = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '../../../lib');
const load = (path) => import(pathToFileURL(join(lib, path)).href);
const [{ applyWrites }, { musicFormat }, { musicKit }, { PANEL_APPLY, settleOn }, { stepsSaid }, { isSingle, LISTEN_ONLY, timesOf }, { hashOf, sourceOf }, { json }, { tryProposal }, { nodeSpawn }] = await Promise.all(
  ['proposal/apply.mjs', 'formats/music.mjs', 'proposal/kits/music.mjs', 'music/asked.mjs', 'music/say.mjs', 'music/edit.mjs', 'matter.mjs', 'proposal/tryout.mjs', 'try-cli.mjs', 'node-spawn.mjs'].map(load),
);

async function openPath(path) {
  const source = sourceOf(resolve(path), await hashOf(path), (await stat(path)).size), { documents } = await musicFormat.parse(source, {});
  if (isSingle(documents)) throw new Error(`${LISTEN_ONLY}，没有可调的面板`);
  return { documents, source, file: basename(path), fits: new Map() };
}
const over = (documents, changes) => new Map([...documents, ...changes]);
/** 几步各说成一句，照先后。 */
const saidOf = (documents, changes) => [
  ...stepsSaid(over(documents, changes)).map(({ say }) => say),
  ...[...changes].filter(([path]) => path.startsWith('tracks/')).map(([path, track]) => {
    const was = documents.get(path), [now, before] = [timesOf(track), timesOf(was)];
    return `「${track.name}」${[...(now === before ? [] : [`音量是原来的 ${Math.round(now * 100)}%`]), ...(track.mute === was.mute ? [] : [track.mute ?? track.muted ? '静音' : '取消静音'])].join('、')}`;
  }),
];
const unversioned = (code) => /(['"`])#?(?:time|tracks\/[\w+-]+)\[/.test(code);

async function attempt(runner, { documents, source, file, fits }, inputs) {
  const result = await runner.run(inputs);
  if (!result.ok) return { errors: [result.message] };
  const given = { file, v: 1, at: () => documents }, { changed } = applyWrites(documents, result.writes, PANEL_APPLY);
  const { changes, unreadable, idle } = settleOn(given)(documents, changed);
  if (unreadable.length > 0) return { errors: unreadable.map(({ reason }) => reason) };
  // 写不写得进：同样的结果只问一回。
  const key = json([...changes]);
  if (!fits.has(key)) fits.set(key, musicFormat.factsFit(over(documents, changes), source));
  if (fits.get(key)) return { errors: [`写不进工程文件：${fits.get(key)}`] };
  // 比改没改、抢不抢同一处，照单子上写的比：换算过的那一份编号会跟着内容变。
  const shown = new Map([...changed].filter((_, n) => !idle.includes(n + 1)));
  return { errors: [], ms: result.ms, changed: shown, changes, count: shown.size };
}

const format = {
  fileHint: '曲.dawproject',
  spawn: nodeSpawn,
  kit: musicKit,
  unit: '步',
  // 和图片一样：按手机宽度的气泡量的（估）。
  panel: { room: 300, wide: 306 },
  openPath,
  artifact: ({ documents }) => ({ docs: documents }),
  attempt,
  defaultChanged: ({ documents }, { changes }) => `默认取值下就改了曲子，默认值应当是现在的样子（头一项写「原样」，compute 回 []）：${saidOf(documents, changes).join('；')}`,
  collector: ({ documents }) => ({
    add() {},
    todo: () => [],
    notes: () => [],
    show({ changes, count, ms }, inputs) {
      console.log(`取值 ${json(inputs)}：${count} 步，用时 ${ms.toFixed(1)} 毫秒`);
      for (const say of saidOf(documents, changes)) console.log(`  ${say}`);
    },
  }),
  after: ({ proposal }) => ({ notes: unversioned([proposal.compute, proposal.start, JSON.stringify(proposal.controls)].join('\n')) ? ['有地址没写是第几版：照 read 给的整行抄（曲.dawproject@3#time[8b:16b]），交了以后你自己再改曲子也不会认错拍'] : [] }),
};

// 直接运行时才跑。经符号链接调用也要认得出来。
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await tryProposal(process.argv.slice(2), format);
