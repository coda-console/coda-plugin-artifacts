// 后台画图和真 three 画的差多少：同一镜头、同一套灯、1024×768。three 在本机无头 Chrome 里画。
// 用法：node scripts/three-d-compare.mjs [--area '左 [Walking 1.3s]'] [--out 目录] [.glb 文件…]
// 不给文件就比进仓库的三份（机器人另比一个走到一半的样子）和取过的大样本（node test/fixtures/three-d/fetch.mjs）。
// 要装好画图的包和 three（plugin/ 里）。
// 改了 lib/three-d/draw/ 的光照、或 three 升版本，都要重跑。
//
// 每份一行：剪影（两边画到东西的像素重合百分之几）、遮挡错像素（归属的节点和对面周围一圈都对不上的）、
// 最大ΔE（各节点平均颜色差得最远的，10 以上看得出）、逐点色差（0～255）、准处色差（只算没打斜线的像素）。
// 剪影不到 99.5、遮挡错像素过 20、准处色差过 3、或有没打斜线的节点 ΔE 到 10，退出码是 1。
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cameraOf } from '../plugin/lib/three-d/draw/camera.mjs';
import { BACKGROUND } from '../plugin/lib/three-d/background.mjs';
import { render } from '../plugin/lib/three-d/draw/render.mjs';
import { itemsOf, load, pose } from '../plugin/lib/three-d/draw/scene.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { clipIndex, extent, fit, LIGHT, OPEN, readArea } from '../plugin/lib/three-d/view.mjs';
import { REMOTE, cached, CACHE } from '../test/fixtures/three-d/fetch.mjs';
import { launch } from './cdp.mjs';

const W = 1024, H = 768;
const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
const THREE = join(PLUGIN, 'node_modules/three/');
const { createCanvas, loadImage, ImageData } = createRequire(join(PLUGIN, 'main.mjs'))('@napi-rs/canvas');

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? null : args.splice(at, 2)[1];
};
const area = option('--area'), out = option('--out');
const kept = (name) => fileURLToPath(new URL(`../test/fixtures/three-d/${name}.glb`, import.meta.url));
const cases = args.length > 0 ? args.map((file) => [file, area]) : [
  ...['robot', 'cube-visibility', 'instancing'].map((name) => [kept(name), area]),
  ...(area ? [] : [[kept('robot'), '左 [Walking 0.4s]']]),
  ...Object.keys(REMOTE).filter(cached).map((name) => [fileURLToPath(new URL(`${name}.glb`, CACHE)), area]),
];

const png = async (data) => {
  const canvas = createCanvas(W, H);
  canvas.getContext('2d').putImageData(new ImageData(data, W, H), 0, 0);
  return canvas.encode('png');
};
const pixels = async (bytes) => {
  const canvas = createCanvas(W, H), pen = canvas.getContext('2d');
  pen.drawImage(await loadImage(bytes), 0, 0);
  return pen.getImageData(0, 0, W, H).data;
};

/** 我们这一份，和给 three 的镜头。 */
async function mine(bytes, area) {
  const { json, problem } = readGlb(bytes);
  if (problem) throw new Error(problem);
  const clips = tableOf(json).get('model').clips, asked = area ? readArea(area, clips) : {};
  if (asked.problem) throw new Error(asked.problem);
  const clip = asked.clip === undefined ? 0 : clipIndex(clips, asked.clip), time = asked.time ?? 0;
  const scene = await load(bytes, json), items = await itemsOf(scene, pose(scene, time, clip));
  const big = extent(items.map((it) => it.position)).radius;
  const turn = fit(items.map((it) => it.position), { yaw: asked.yaw ?? OPEN.yaw, pitch: asked.pitch ?? OPEN.pitch, w: W, h: H, insets: { top: 14, right: 14, bottom: 14, left: 14 }, big });
  const camera = cameraOf(turn, { big, aspect: W / H });
  return { made: await render(items, camera, { w: W, h: H }), camera: { ...camera, clip, time } };
}

const linear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
function lab([r, g, b]) {
  const R = linear(r), G = linear(g), B = linear(b), f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function compare(made, beauty, idPixels) {
  const a = made.ids, b = Int32Array.from({ length: W * H }, (_, i) => idPixels[i * 4] + idPixels[i * 4 + 1] * 256 - 1);
  const around = (list, x, y, test) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < W && Y < H && test(list[Y * W + X])) return true;
      }
    }
    return false;
  };
  let both = 0, either = 0, wrong = 0, sum = 0, covered = 0, sumSure = 0, sure = 0;
  const parts = new Map();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, m = a[i] >= 0, t = b[i] >= 0;
      if (m && t) both++;
      if (m || t) either++;
      if (a[i] !== b[i] && !around(b, x, y, (v) => v === a[i]) && !around(a, x, y, (v) => v === b[i])) wrong++;
      if (!m || a[i] !== b[i]) continue;
      covered++;
      let off = 0;
      for (let k = 0; k < 3; k++) off += Math.abs(made.data[i * 4 + k] - beauty[i * 4 + k]);
      sum += off;
      if (!made.inexact[i]) {
        sumSure += off;
        sure++;
      }
      let part = parts.get(a[i]);
      if (!part) parts.set(a[i], (part = { rough: 0, all: { n: 0, m: [0, 0, 0], t: [0, 0, 0] }, inside: { n: 0, m: [0, 0, 0], t: [0, 0, 0] } }));
      part.rough += made.inexact[i];
      // 边上那一圈两边的抗锯齿不同，有里面的像素就只算里面的
      const inside = !around(a, x, y, (v) => v !== a[i]) && !around(b, x, y, (v) => v !== a[i]);
      for (const bucket of inside ? [part.all, part.inside] : [part.all]) {
        bucket.n++;
        for (let k = 0; k < 3; k++) {
          bucket.m[k] += made.data[i * 4 + k];
          bucket.t[k] += beauty[i * 4 + k];
        }
      }
    }
  }
  const apart = [...parts].map(([node, { rough, all, inside }]) => {
    const { n, m, t } = inside.n ? inside : all, p = lab(m.map((v) => v / n)), q = lab(t.map((v) => v / n));
    return { node, pixels: all.n, hatched: rough * 2 > all.n, de: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) };
  }).sort((s, t) => t.de - s.de);
  return {
    剪影: either ? +((100 * both) / either).toFixed(2) : null,
    遮挡错像素: wrong,
    节点数: parts.size,
    最大ΔE: +(apart[0]?.de ?? 0).toFixed(1),
    超10的: apart.filter((d) => d.de >= 10).map((d) => `节点${d.node}:${d.de.toFixed(0)}(${d.pixels}点${d.hatched ? '，打了斜线' : ''})`),
    没打斜线却超10: apart.filter((d) => d.de >= 10 && !d.hatched).length,
    逐点色差: covered ? +(sum / covered / 3).toFixed(1) : null,
    准处色差: sure ? +(sumSure / sure / 3).toFixed(1) : null,
  };
}

let model = null;
const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html; charset=utf-8' };
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module" src="/page.js"></script>`;
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  const send = (body, type) => response.writeHead(200, { 'content-type': type }).end(body);
  if (path === '/') return send(PAGE, TYPES['.html']);
  if (path === '/page.js') return send(readFileSync(new URL('./three-d-compare-page.js', import.meta.url)), TYPES['.js']);
  if (path === '/model.glb') return send(model, 'model/gltf-binary');
  const file = path.startsWith('/three/') && normalize(join(THREE, path.slice('/three/'.length)));
  if (file && file.startsWith(THREE.replaceAll('/', sep)) && existsSync(file)) return send(await readFile(file), TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream');
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const chrome = await launch({ args: process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
if (out) await mkdir(out, { recursive: true });
let failed = 0;
try {
  for (const [file, asked] of cases) {
    const name = `${basename(file, '.glb')}${asked ? ` ${asked}` : ''}`;
    try {
      model = readFileSync(file);
      const { made, camera } = await mine(model, asked);
      const page = await chrome.page({ width: W, height: H });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const given = JSON.stringify({ ...camera, width: W, height: H, light: LIGHT, background: BACKGROUND });
      const theirs = await page.evaluate(`new Promise((resolve, reject) => { const wait = () => window.draw ? window.draw(${given}).then(resolve, reject) : setTimeout(wait, 50); wait(); })`);
      await page.close();
      const [beauty, ids] = [theirs.beauty, theirs.ids].map((url) => Buffer.from(url.split(',')[1], 'base64'));
      const got = compare(made, await pixels(beauty), await pixels(ids));
      console.log(JSON.stringify({ name, ...got }));
      // 画得准的部分对不上才算红：打了斜线的差得大是预料之中的
      if (got.剪影 < 99.5 || got.遮挡错像素 > 20 || got.准处色差 > 3 || got.没打斜线却超10 > 0) failed++;
      if (out) {
        await writeFile(join(out, `${name}.ours.png`), await png(made.data));
        await writeFile(join(out, `${name}.three.png`), beauty);
      }
    } catch (error) {
      failed++;
      console.log(JSON.stringify({ name, 没比成: error.message.slice(0, 300) }));
    }
  }
} finally {
  await chrome.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
