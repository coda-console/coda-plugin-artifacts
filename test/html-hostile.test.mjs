// 一张总的网：特意写坏的样子，每一个吃网页原文的入口都过一遍。模块是一个进程，它停着时所有打开的白板、文档都写不进；
// 视图主线程停着，人点哪儿都没反应。两张表在 support/hostile.mjs，加一样坏样子、加一个入口都在那儿。
//
// 两档。
// - 日常档（默认，随整套单测跑）：每样用一个小尺寸（DAILY_KB），一种样子一个子进程。只查卡住不回、栈溢出、报错、超过一个宽松的死限，
//   不算倍数（忙的机器上必然偶红）。小了看不出来的另有单独的用例（本文件最后两条）。
// - 全尺寸档：`CODA_HOSTILE_FULL=1 node --test test/html-hostile.test.mjs`。1 MB（几样长串 8 MB）、每 MB 3 秒 CPU（套几万层的 1 MB
//   网页光解析就要一两秒，是按大小走的）、大小翻倍时间不超过三倍。普通机器上跑两分钟上下、只用省电核六分钟上下。合并前、改到解析、锚、面板试算时手动跑一遍，
//   别和别的量时间的事一起跑。
// 量的是 CPU 时间；跑在慢的核上照 support/hostile.mjs 里那段固定的活放宽。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { foldsOf, folded } from '../plugin/lib/folds.mjs';
import { heavy } from '../plugin/lib/html/folds.mjs';
import { headings, pageOf } from '../plugin/lib/html/page.mjs';
import { titleOfPage } from '../plugin/lib/html/title.mjs';
import { BIG, ENTRIES, SHAPES, textOf, unit } from './support/hostile.mjs';

const FULL = process.env.CODA_HOSTILE_FULL === '1';
const CHILD = fileURLToPath(new URL('./support/hostile.mjs', import.meta.url));
const KB = 1024;
const MB = 1024 * KB;
const names = Object.keys(ENTRIES);
/** 固定那段活在这台机器的快核上要的毫秒数。 */
const UNIT = 12;
/** 这台机器现在比快核慢几倍。全尺寸档由每个子进程自己量，日常档量这一次。 */
const SPEED = FULL ? 1 : Math.max(1, unit() / UNIT);

/** 日常档每格的死限（快核 CPU 毫秒）。现在最慢的格子几百毫秒，改回旧写法的是几秒到卡死。 */
const DAILY_LIMIT = 3000;
/** 日常档每样多大（KB），没写的 16。大一些的是小了看不出毛病；小一些的是现在找锚在那样上太慢。 */
const DAILY_KB = {
  '选择框里没写完的标签': 256, '选择框里带引号的半截标签': 256, '选择框里层层的格式标签': 256, '选择框里的和后面的格式标签各不一样': 256,
  '颜色混合层层套着': 512, '渐变层层套着': 512, '变量的回退层层套着': 512, '计算层层套着': 512, '变量首尾相接': 256,
  '点号连成的层名': 64, '样式里成串的空白': 128, '变量的回退值前面成串空白': 128, '同一个变量定义几万次': 2048,
  '上万层嵌套里头有几个字': 8,
};

// 下面三样只管全尺寸档。
const PER_MB = 3000;
/** 两档大小都这么快就不必算倍数：零头里全是噪声。 */
const QUICK = 250;

/** 还在等别的改动的格子：坏样子 → 哪几个入口。等的不跑（卡住的一格要等到掐掉为止），改好了把这一条删掉。 */
const ANCHORS = ['立锚', '认锚', '跟锚', '存锚', '锚叫什么', '信里说在哪'];
// 这几条等 next/html 的找锚改法（html/anchor.mjs：每个同名元素都往外走到头，套着几万层时是平方的），并上就删。
// 只有「上万层嵌套里头有几个字」的跟锚并上以后也还要留着：大小翻倍时间约 3.3 倍，卡在倍数那条线上、时红时不红，走的还是
// html/anchor.mjs，以后再治。只是全尺寸档不跑它；日常档不算倍数，这一格照跑。
const WAITING = {
  '上万层图里带标题': ANCHORS,
  '上万层模板里带标题': ANCHORS,
  '上万层嵌套里头有几个字': ['认锚', '跟锚', '存锚'],
};

/** 一个子进程从第 `from` 个入口往下量；某一格太久不回，掐掉它，从下一格接着。回答 { cells: 入口 → { ms, broke? }, speed }。 */
async function measure(shape, size, patience, tmp) {
  const cells = {};
  let speed = SPEED;
  const how = [(FULL ? WAITING[shape] ?? [] : []).join(','), ...(FULL ? [] : ['no-unit'])];
  for (let from = 0; from < names.length;) {
    from = await new Promise((done, fail) => {
      const child = spawn(process.execPath, [CHILD, shape, String(size), String(from), ...how], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: tmp } });
      let at = from;
      let timer;
      let [rest, said] = ['', ''];
      let cut = false;
      const wait = (extra = 0) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          cut = true;
          child.kill('SIGKILL');
        }, patience * speed + extra);
      };
      wait(20_000); // 装模块、生成输入
      child.stderr.on('data', (data) => { said = `${said}${data}`.slice(-2000); });
      child.stdout.on('data', (data) => {
        const lines = (rest + data).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          const { ready, unit, name, ...result } = JSON.parse(line);
          if (ready) speed = Math.max(speed, unit / UNIT);
          else {
            cells[name] = result;
            at += 1;
          }
          wait();
        }
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (at >= names.length) return done(at);
        if (at === from && !cut && Object.keys(cells).length === 0) return fail(new Error(`子进程起不来（退出 ${code}）：${said}`));
        cells[names[at]] = { ms: Infinity, broke: cut ? '太久没回' : `子进程退出 ${code}：${said.split('\n').find((line) => /Error/.test(line)) ?? ''}` };
        done(at + 1);
      });
    });
  }
  return { cells, speed };
}

/** 日常档一样坏样子不过的格子：入口 → 哪里不过。 */
async function daily(shape, tmp) {
  const limit = DAILY_LIMIT * SPEED;
  const { cells } = await measure(shape, (DAILY_KB[shape] ?? 16) * KB, 2 * DAILY_LIMIT, tmp);
  return Object.fromEntries(names.flatMap((name) => {
    const { ms, broke } = cells[name];
    if (broke) return [[name, broke]];
    return ms > limit ? [[name, `${ms} 毫秒，限 ${Math.round(limit)}`]] : [];
  }));
}

/** 全尺寸档的一轮。大的那份都很快就不量小的。 */
async function full(shape, tmp) {
  const size = BIG.has(shape) ? 8 * MB : MB;
  const patience = 5 * PER_MB * (size / MB) + 15_000;
  const big = await measure(shape, size, patience, tmp);
  const slow = names.filter((name) => big.cells[name].broke || big.cells[name].ms > QUICK * big.speed);
  if (slow.length === 0) return {};
  const small = await measure(shape, size / 2, patience, tmp);
  const speed = Math.max(big.speed, small.speed);
  const limit = PER_MB * (size / MB) * speed;
  return Object.fromEntries(slow.flatMap((name) => {
    const [one, half] = [big.cells[name], small.cells[name]];
    if (one.broke || half.broke) return [[name, one.broke ?? `小一半的那份：${half.broke}`]];
    if (one.ms > limit) return [[name, `${one.ms} 毫秒，限 ${Math.round(limit)}`]];
    if (one.ms > 3 * Math.max(half.ms, (QUICK * speed) / 3)) return [[name, `大小翻倍，时间从 ${half.ms} 到 ${one.ms} 毫秒`]];
    return [];
  }));
}

for (const shape of Object.keys(SHAPES)) {
  test(`特意写坏的网页停不住任何入口：${shape}`, async (t) => {
    const tmp = await mkdtemp(join(tmpdir(), 'coda-hostile-'));
    t.after(() => rm(tmp, { recursive: true, force: true }));
    if (FULL && WAITING[shape]) t.diagnostic(`还在等，没跑：${WAITING[shape].join('、')}`);
    const round = FULL ? full : daily;
    let red = await round(shape, tmp);
    // 红的再量一遍，两遍都红才算：一次回收内存能吃掉几百毫秒。
    if (Object.keys(red).length > 0) {
      const again = await round(shape, tmp);
      red = Object.fromEntries(Object.entries(again).filter(([name]) => name in red));
    }
    assert.deepEqual(Object.entries(red).map(([name, why]) => `${name}：${why}`), []);
  });
}

// 日常档的尺寸小，下面两样非大了看不出来，单独量（都在本进程里，不起子进程）。
test('几 MB 的一长串折叠起来不会压爆栈', () => {
  for (const shape of ['一张很大的内嵌图', '脚本里一长串字母']) {
    const text = textOf(shape, 8 * MB);
    assert.ok(folded(text, foldsOf(text, heavy)).length < 4 * KB, shape);
  }
});

test('套着几万层的图里几万个 <title>：找网页叫什么、按标题分行不是平方的', () => {
  const text = `<svg>${'<g>'.repeat(20_000)}${'<title>x</title>'.repeat(20_000)}`;
  pageOf(text); // 解析记着了，不算在内
  const began = process.cpuUsage();
  assert.equal(titleOfPage(text), '');
  headings(text);
  const used = process.cpuUsage(began);
  const ms = (used.user + used.system) / 1000;
  const limit = 300 * Math.max(1, unit() / UNIT);
  assert.ok(ms < limit, `${Math.round(ms)} 毫秒，限 ${Math.round(limit)}`);
});
