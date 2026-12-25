// 照规则把界面走一遍：每一步按种子从看得见、点得到的东西里挑一样做掉，查「最多两级」、四个地方、尺寸、只看不改、有反应这几条。
//   node scripts/harness-walk.mjs --format=board|doc --size=320x800 [--ios] --seed=1 --seconds=60
//   --steps=150     一个种子走几步；走满换下一个种子，直到时间到
//   --look=<html>   对着设计样子走（整屏的那一份）；不给就走产品（真的模块和视图）
//   --selftest      往页面里种毛病，看每一条认不认得出
//   --out=<目录>    红的每一条另存一张图和走到那里的那一串（默认 .cache/harness-walk/…）
// 重放一条红：照它后面那行命令跑（起始尺寸、种子、步数都写在里面，不给 --seconds）；默认另开一个目录，不动原来那份。
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';
import { walker, newReport } from './walk-core.mjs';
import { openLook } from './walk-look.mjs';
import { HOST } from './walk-host.mjs';
import { productHost } from './walk-product.mjs';
import { selftest } from './walk-selftest.mjs';

const option = (name, otherwise) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? otherwise;
const touch = process.argv.includes('--ios');
const format = option('format', 'board');
const sizeOf = (text) => { const [width, height] = text.split('x').map(Number); return { width, height }; };
const sizes = (touch ? ['390x760', '390x380'] : ['320x800', '760x800']).map(sizeOf);
const size = sizeOf(option('size', `${sizes[0].width}x${sizes[0].height}`));
const seed = Number(option('seed', 1));
const seconds = option('seconds', null);
const steps = Number(option('steps', 150));
const look = option('look', null);
const out = resolve(option('out', join(fileURLToPath(new URL('..', import.meta.url)), '.cache', 'harness-walk', `${format}-${size.width}x${size.height}${touch ? '-ios' : ''}${seconds === null ? `-replay-${seed}-${steps}` : ''}`)));
// 自检不写账，也就不动任何目录。
if (!process.argv.includes('--selftest')) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
}

// 产品页用不是安全上下文的假域名，和真机一样。
const browser = await launch(look ? {} : { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] });
const product = look ? null : await productHost({ browser, format, touch });
const open = () => {
  const all = sizes.some((one) => one.width === size.width && one.height === size.height) ? sizes : [size, ...sizes];
  return look ? openLook({ browser, path: resolve(look), format, touch, size, sizes: all }) : product.open({ size, sizes: all });
};
let failed = false;
let stuck = '';
try {
  if (process.argv.includes('--selftest')) {
    const results = await selftest({
      touch,
      open: async () => {
        const session = await open();
        session.config.mutate = session.mutate;
        return session;
      },
      start: async (session) => {
        const report = newReport();
        return { report, walker: await walker({ session, report, seed: 1, out: null }) };
      },
    });
    for (const one of results) console.log(`${one.caught ? '✓' : '✗'} ${one.rule}${one.caught ? '' : `（认出的是：${one.seen.join('、') || '什么都没有'}）`}`);
    failed = results.some((one) => !one.caught);
    console.log(`自检 ${results.filter((one) => one.caught).length}/${results.length}`);
  } else {
    const report = newReport();
    const paths = {};
    const started = Date.now();
    const until = () => seconds !== null && Date.now() - started > Number(seconds) * 1000;
    let last = seed;
    for (let now = seed; ; now += 1) {
      try {
        const session = await browser.during(open());
        const one = await browser.during(walker({ session, report, seed: now, out, log: console.log }));
        paths[now] = one.path;
        await browser.during(one.run(steps, until));
        await session.close();
      } catch (error) {
        if (!browser.lost) throw error;
        stuck = `停在种子 ${now} 的第 ${paths[now]?.length ?? 0} 步，后面的没跑：${browser.lost.message}`;
        last = now;
        break;
      }
      last = now;
      if (seconds === null || until()) break;
    }
    const reds = [...report.reds.values()];
    await writeFile(join(out, 'report.json'), JSON.stringify({ format, touch, size, steps: report.steps, states: report.states.size, counts: report.counts, reds, paths }, null, 2));
    console.log(`种子 ${seed}–${last}，${report.steps} 步，${report.states.size} 种情形，${Math.round((Date.now() - started) / 1000)} 秒`);
    console.log(Object.entries(report.counts).sort().map(([name, n]) => `${name} ${n}`).join('　'));
    for (const red of reds) console.log(`✗ ${red.rule}：${red.what}${red.more ? `（${red.more}）` : ''}　×${red.count}　（红在 ${red.size}）${red.shot ? `　图 ${red.shot}` : ''}\n  重放：--format=${format} --size=${size.width}x${size.height}${touch ? ' --ios' : ''} --seed=${red.seed} --steps=${red.step}\n  ${red.path.join(' → ') || '（开页就是这样）'}`);
    console.log(`${reds.length} 条红；账在 ${join(out, 'report.json')}`);
    // 一样都没走到，多半是记号变了、没摸着东西：当作没过。
    const swipes = !touch ? [] : format === 'doc' ? ['滑动查·文档往下', '滑动查·文档往回'] : ['滑动查·白板'];
    const missing = ['点 opens', '点 goto', '点在 layer', '点在 block', ...swipes].filter((name) => !report.counts[name]);
    if (missing.length && report.steps >= 100) console.log(`✗ 一次都没走到：${missing.join('、')}`);
    if (stuck) console.log(`✗ ${stuck}`);
    failed = stuck !== '' || reds.length > 0 || (missing.length > 0 && report.steps >= 100);
  }
} finally {
  await browser.close();
  await product?.close();
}
process.exitCode = failed ? 1 : 0;
