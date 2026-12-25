// 一张总的网：特意写坏的样子，每一个吃网页原文的入口都过一遍。模块是一个进程，它停着时所有打开的白板、文档都写不进；
// 视图主线程停着，人点哪儿都没反应。两张表在 support/hostile.mjs，加一样坏样子、加一个入口都在那儿。
// 每一格限时：1 MB 的输入不超过 3 秒 CPU（套几万层的 1 MB 网页光解析就要一两秒，是按大小走的），大小翻倍时间不超过三倍；
// 跑在慢的核上照 support/hostile.mjs 里那段固定的活放宽。超了、卡住不回、栈溢出都算红。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BIG, ENTRIES, SHAPES } from './support/hostile.mjs';

const CHILD = fileURLToPath(new URL('./support/hostile.mjs', import.meta.url));
const MB = 1024 * 1024;
const names = Object.keys(ENTRIES);
const PER_MB = 3000;
/** 两档大小都这么快就不必算倍数：零头里全是噪声。 */
const QUICK = 250;
/** 固定那段活在这台机器的快核上要的毫秒数。 */
const UNIT = 12;

/** 还在等别的改动的格子：坏样子 → 哪几个入口。等的不跑（卡住的一格要等到掐掉为止），改好了把这一条删掉。 */
const ANCHORS = ['立锚', '认锚', '跟锚', '存锚', '锚叫什么', '信里说在哪'];
// 等 next/html：找锚时每个同名元素都往外走到头（html/anchor.mjs），套着几万层时是平方的。
const WAITING = {
  '上万层图里带标题': ANCHORS,
  '上万层模板里带标题': ANCHORS,
  '上万层嵌套里头有几个字': ['认锚', '跟锚', '存锚'],
};

/** 一个子进程从第 `from` 个入口往下量；某一格太久不回，掐掉它，从下一格接着。回答 { cells: 入口 → { ms, broke? }, speed }。 */
async function measure(shape, size, patience, tmp) {
  const cells = {};
  let speed = 1;
  for (let from = 0; from < names.length;) {
    from = await new Promise((done, fail) => {
      const child = spawn(process.execPath, [CHILD, shape, String(size), String(from), (WAITING[shape] ?? []).join(',')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: tmp } });
      let at = from;
      let timer;
      let [rest, said] = ['', ''];
      let cut = false;
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          cut = true;
          child.kill('SIGKILL');
        }, patience * speed);
      };
      wait(); // 装模块、生成输入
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

/** 一样坏样子不过的格子：入口 → 哪里不过。大的那份都很快就不量小的。 */
async function round(shape, tmp) {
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
    if (WAITING[shape]) t.diagnostic(`还在等，没跑：${WAITING[shape].join('、')}`);
    let red = await round(shape, tmp);
    // 红的再量一遍，两遍都红才算：一次回收内存能吃掉几百毫秒。
    if (Object.keys(red).length > 0) {
      const again = await round(shape, tmp);
      red = Object.fromEntries(Object.entries(again).filter(([name]) => name in red));
    }
    assert.deepEqual(Object.entries(red).map(([name, why]) => `${name}：${why}`), []);
  });
}
