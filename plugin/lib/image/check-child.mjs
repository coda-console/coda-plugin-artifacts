// 「算图能不能用」的子进程（check.mjs 起它）：画一小块带中文字的图，存成 JPG 再读回来，对得上就算能用。
// 标准输出只写一行：{ ok: true } 或 { ok: false, reason }。reason 是给人看的一句话，不带路径和系统报错的原文。
// 三个库只在这种子进程里载入，模块自己不载入。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const CANVAS = '@napi-rs/canvas';
const FONT = '@fontsource-variable/noto-sans-sc';
const TEXT = '算图';
const [WIDTH, HEIGHT] = [96, 64];

class Unusable extends Error {}

const missing = (name) => new Unusable(`库没装上（${name}）`);

async function load(name) {
  try {
    require.resolve(name);
  } catch {
    throw missing(name);
  }
  try {
    return await import(name);
  } catch {
    if (name !== CANVAS) throw new Unusable(`库载不进来（${name}）`);
    // 画布库按系统和芯片另带一个原生组件，它的清单里列着有哪些。
    const here = `${process.platform}-${process.arch}`;
    const built = Object.keys(require(`${CANVAS}/package.json`).optionalDependencies ?? {})
      .some((one) => one === `${CANVAS}-${here}` || one.startsWith(`${CANVAS}-${here}-`));
    throw new Unusable(built ? `这台机器（${here}）的原生组件没装上或载不进来` : `不支持这种系统或芯片（${here}）`);
  }
}

/** 按字体包 index.css 写的范围，只登记这几个字用得到的那几块，回答登记成的名字。 */
function register(fonts) {
  let css;
  try {
    css = require.resolve(`${FONT}/index.css`);
  } catch {
    throw missing(FONT);
  }
  const wanted = [...TEXT].map((char) => char.codePointAt(0));
  const covers = (range) => range.split(',').some((part) => {
    const [from, to = from] = part.trim().slice(2).split('-').map((hex) => parseInt(hex, 16));
    return wanted.some((code) => code >= from && code <= to);
  });
  const family = 'CodaImagingCheck';
  let chunks = 0;
  for (const [, block] of readFileSync(css, 'utf8').matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const file = /url\(\.\/([^)]+)\)/.exec(block)?.[1];
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!file || !range || !covers(range)) continue;
    // 字重要写明，不写会一律按 400 画。
    if (!fonts.registerFromPath(join(dirname(css), file), family, { weight: '100 900' })) throw new Unusable('中文字体装了但登记不上');
    chunks += 1;
  }
  if (!chunks) throw new Unusable('中文字体里找不到要画的字');
  return family;
}

async function check() {
  const { createCanvas, GlobalFonts } = await load(CANVAS);
  const { default: jpeg } = await load('jpeg-js');
  const family = register(GlobalFonts);
  const paint = (font) => {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = '#d02020';
    context.fillRect(64, 0, WIDTH - 64, HEIGHT);
    context.fillStyle = '#000';
    context.font = `32px ${font}`;
    context.fillText(TEXT, 0, 44);
    return { canvas, pixels: context.getImageData(0, 0, WIDTH, HEIGHT).data };
  };
  const drawn = paint(family);
  // 没有的字体会悄悄换成系统字、不报错：和一个肯定没有的名字画得一样，就是没用上。
  const fallback = paint('CodaImagingCheckNone').pixels;
  if (drawn.pixels.every((value, i) => value === fallback[i])) throw new Unusable('中文字体没用上');

  const back = jpeg.decode(drawn.canvas.toBuffer('image/jpeg', 92), { useTArray: true });
  let off = 0, ink = 0;
  for (let i = 0; i < drawn.pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) off += Math.abs(back.data[i + c] - drawn.pixels[i + c]);
    if (back.data[i] < 128 && back.data[i + 1] < 128) ink += 1; // 黑字；红块的红色道是亮的
  }
  const red = (32 * WIDTH + 80) * 4;
  const same = back.width === WIDTH && back.height === HEIGHT && off / (WIDTH * HEIGHT * 3) < 6 && ink > 100
    && [208, 32, 32].every((value, c) => Math.abs(back.data[red + c] - value) < 24);
  if (!same) throw new Unusable('画出来的和存成 JPG 再读回来的对不上');
}

let result = { ok: true };
try {
  await check();
} catch (error) {
  result = { ok: false, reason: error instanceof Unusable ? error.message : `画图时出错（${error?.code ?? error?.name ?? '原因不明'}）` };
}
process.stdout.write(`${JSON.stringify(result)}\n`);
