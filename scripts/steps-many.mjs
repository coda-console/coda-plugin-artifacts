#!/usr/bin/env node
// 撤销和重做的随机测试一次跑几千颗：分成几份一起跑，每一份照旧核对；「每一样都碰到了」按整批加起来的数查，不按每一份查。
//   node scripts/steps-many.mjs 700001-703000 [--only=picture|image|crop|tone|area] [--each=250] [--at-once=4]
// 五样各跑这一段：picture 是测试自带的假格式，image 是真的图片，crop 是图片里再混进裁剪，tone 是再混进阴影、高光、鲜艳度和单独一种颜色，area 是再混进像素圈、反过来、照片只露一块。红了会写是哪一颗，照它给的命令单独再跑那一颗。
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FORMATS = {
  picture: { file: 'test/steps-random.test.mjs', seeds: 'STEPS_SEEDS', name: '^随机撤销：' },
  image: { file: 'test/image-acts.test.mjs', seeds: 'IMAGE_STEPS_SEEDS', name: '^随机撤销（图片）：' },
  crop: { file: 'test/image-crop.test.mjs', seeds: 'CROP_SEEDS', name: '^随机裁剪：' },
  tone: { file: 'test/image-tone-steps.test.mjs', seeds: 'TONE_SEEDS', name: '^随机调色：' },
  area: { file: 'test/image-area-steps.test.mjs', seeds: 'AREA_SEEDS', name: '^随机圈：' },
};
const option = (name, fallback) => process.argv.find((one) => one.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const [from, to] = (process.argv[2] ?? '').split('-').map(Number);
const only = option('only', '');
const each = Number(option('each', 250));
const atOnce = Number(option('at-once', 4));
if (!(from > 0 && to >= from && each > 0 && atOnce > 0) || (only && !FORMATS[only])) {
  console.error('用法：node scripts/steps-many.mjs 从-到 [--only=picture|image|crop|tone|area] [--each=250] [--at-once=4]');
  process.exit(2);
}
const root = join(import.meta.dirname, '..');
const place = await mkdtemp(join(tmpdir(), 'steps-many-'));
const formats = Object.keys(FORMATS).filter((one) => !only || one === only);
const parts = formats.flatMap((format) => Array.from({ length: Math.ceil((to - from + 1) / each) }, (_, index) => ({
  format, first: from + index * each, last: Math.min(to, from + (index + 1) * each - 1),
})));

function run({ format, first, last }) {
  const { file, seeds, name } = FORMATS[format];
  const args = ['--test', '--test-force-exit', '--test-timeout=180000', '--test-reporter=tap', `--test-name-pattern=${name}`, file];
  const env = { ...process.env, [seeds]: `${first}-${last}`, STEPS_TALLY: join(place, `${format}.jsonl`) };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { said += chunk; });
    child.on('close', (code) => {
      const passed = Number(/^# pass (\d+)$/m.exec(said)?.[1] ?? 0);
      const good = code === 0 && passed >= last - first + 2; // 每颗一条，再加记数的那一条
      console.log(`${format} ${first}-${last}：${good ? '过' : `红（退出 ${code}，过 ${passed} 条）`}`);
      if (!good) console.log(said.split('\n').filter((line) => /^\s*not ok|^\s+error:/.test(line)).slice(0, 12).join('\n'));
      resolve(good);
    });
  });
}

let bad = 0;
const waiting = [...parts];
await Promise.all(Array.from({ length: atOnce }, async () => {
  for (let part = waiting.shift(); part; part = waiting.shift()) if (!await run(part)) bad += 1;
}));
for (const format of formats) {
  const lines = (await readFile(join(place, `${format}.jsonl`), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const total = {};
  for (const one of lines) for (const [name, count] of Object.entries(one.total)) total[name] = (total[name] ?? 0) + count;
  const missing = (lines[0]?.names ?? ['一份都没记下来']).filter((name) => !(total[name] > 0));
  const wanted = parts.filter((one) => one.format === format).length;
  console.log(`${format} 整批：${JSON.stringify(total)}`);
  if (missing.length || lines.length !== wanted) {
    bad += 1;
    console.log(`${format} 整批：红（记了 ${lines.length}／${wanted} 份；一次都没有：${missing.join('、') || '没有这样的'}）`);
  }
}
await rm(place, { recursive: true });
console.log(bad ? `红 ${bad} 处` : '全过');
process.exit(bad ? 1 : 0);
