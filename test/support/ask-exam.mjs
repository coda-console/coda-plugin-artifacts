// 「请助手做」的考题：每个词在哪张图上考、量什么。做法从技能的 asks.md 里取（support/asks.mjs），经真的工具写进去，再把画面取出来量。
// 每把尺分两半，都回答一句句哪里不对：`did` 该变的变够了没有，`kept` 不该变的变了没有。两样一起考时，头一样只看 `did`：后一样本来就要动它的「不该变」。
import { imageKit } from '../../plugin/lib/proposal/kits/image.mjs';
import { ARTIFACT_KIND } from '../../plugin/lib/protocols.mjs';
import { bareOf } from '../../plugin/lib/image/frame.mjs';
import { CARD, H, KIN, LEAN, outline, picture, SKY, SPOT, STAR, sticker, W } from './ask-pictures.mjs';
import { fill, follow, tight } from './asks.mjs';
import { imageEnv } from './image-env.mjs';
import { look } from './image-files.mjs';

const PHOTO = '样本.png', LOGO = 'logo.png';
const FRAMES = new Map(); // 样本画一次就够
const sample = (kind, kin) => { const key = `${kind} ${kin}`; return FRAMES.get(key) ?? FRAMES.set(key, picture(kind, { kin })).get(key); };

// ---- 台子 ----
const TEXTS = {
  // 压在主角身上的一行；旁边还有一行小的，左对齐
  title: { kind: 'text', name: '标题', at: [300, 250], text: { t: '这个周末欢迎大家都来领养小动物', size: 26, weight: 500, color: '#ffffff', align: 'center', line: 1.2 } },
  note: { kind: 'text', name: '小字', at: [36, 300], text: { t: '周六上午十点', size: 20, weight: 400, color: '#ffffff', align: 'left', line: 1.2 } },
};
/** 开一张样本。`texts`：带上两行字；`logo`：小图摆在 [x, y]，`mark` 是哪一种小图，`kin` 是照片里那块同类的样子。 */
export async function open(t, kind, { texts = false, logo, mark, kin, frame } = {}) {
  const env = await imageEnv(t, { [PHOTO]: sample(kind, kin), ...(logo ? { [LOGO]: sticker(mark) } : {}) });
  await env.open();
  const write = async (writes) => {
    const answer = await env.call('write', { writes });
    if (!answer.written) throw new Error(JSON.stringify(answer));
    return answer;
  };
  const set = (layers) => write(Object.entries(layers).map(([id, data]) => ({ op: 'set', path: `layers/${id}`, data })));
  if (texts) await set(TEXTS);
  if (logo) await set({ logo: { kind: 'picture', name: '角标', src: LOGO, at: logo, size: [120, 80] } });
  /** 裁剪那一份；没裁过是 null。`crop(几项)`：写进去，没有就加，有了就改。 */
  const cropped = async () => (await env.documents()).get('frame') ?? null;
  const crop = async (items) => {
    const { frame: now } = await env.call('read');
    return write([now ? { op: 'update', path: 'frame', patch: items, ifMatch: now.hash } : { op: 'set', path: 'frame', data: JSON.parse(JSON.stringify(items), (_, value) => value ?? undefined) }]);
  };
  if (frame) await crop(frame);
  const layers = async () => new Map((await env.documents()).entries().filter(([path]) => path.startsWith('layers/')).map(([path, data]) => [path.slice(7), data]));
  return {
    env, write, set, layers, cropped, crop,
    level: async () => (await env.call('read', { ids: ['frame'] })).full[0].level,
    /** 整张，照原图取：裁过的也是，尺子量的位置才对得上。 */
    shot: async () => {
      const answer = await env.mock.openStream(ARTIFACT_KIND, 'look', { file: env.path, area: [0, 0, W, H] }, 's1');
      if (answer.status !== 200) throw new Error(await answer.text());
      return look(Buffer.from(await answer.arrayBuffer()));
    },
    numbers: async (area = [0, 0, W, H]) => (await env.call('read', { area })).numbers,
    boxes: async () => new Map((await env.call('read')).layers.filter(({ box }) => box).map(({ id, box }) => [id, box])),
    /** 改已有的层：`patches` 是 { 编号: patch }。 */
    async update(patches) {
      const hashes = new Map((await env.call('read')).layers.map(({ id, hash }) => [id, hash]));
      return write(Object.entries(patches).map(([id, patch]) => ({ op: 'update', path: `layers/${id}`, patch, ifMatch: hashes.get(id) })));
    },
  };
}

// ---- 量 ----
const overlaps = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
const grown = ([x, y, w, h], by) => [x - by, y - by, w + 2 * by, h + 2 * by];
const within = ([x, y, w, h], edge = 0) => x >= edge - 1 && y >= edge - 1 && x + w <= W - edge + 1 && y + h <= H - edge + 1;
/** 一块（不给是整张）里每一点的亮度、冷暖、浓淡的统计。`where(r,g,b)`：只算原图里合这一条的点。 */
function stats(shot, box = [0, 0, W, H], where, from = shot) {
  const lum = [], [x0, y0, w, h] = box;
  let warm = 0, chroma = 0, clip = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = (y * W + x) * 4, [r, g, b] = [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
    if (where && !where(lumOf(from, i))) continue;
    lum.push(lumOf(shot, i));
    warm += r - b;
    chroma += Math.max(r, g, b) - Math.min(r, g, b);
    clip += Math.max(r, g, b) === 0 || Math.min(r, g, b) === 255 ? 1 : 0;
  }
  const n = lum.length, mean = lum.reduce((a, b) => a + b, 0) / n, sorted = Float64Array.from(lum).sort();
  return { n, mean, warm: warm / n, chroma: chroma / n, clip: clip / n, low: sorted[Math.floor(n * 0.01)], high: sorted[Math.floor(n * 0.99)], spread: Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / n) };
}
const lumOf = ({ data }, i) => 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
/** 逐点比：平均差多少、最多差多少（`skip` 里的不看）。 */
function apart(a, b, { box = [0, 0, W, H], skip, by = 'rgb' } = {}) {
  let sum = 0, most = 0, n = 0;
  const [x0, y0, w, h] = box;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    if (skip && x >= skip[0] && x < skip[0] + skip[2] && y >= skip[1] && y < skip[1] + skip[3]) continue;
    const i = (y * W + x) * 4, d = by === 'light' ? Math.abs(lumOf(a, i) - lumOf(b, i)) : Math.max(...[0, 1, 2].map((k) => Math.abs(a.data[i + k] - b.data[i + k])));
    sum += d;
    most = Math.max(most, d);
    n += 1;
  }
  return { mean: sum / n, most };
}
/** 从椭圆圆心往外一圈圈看：每圈亮度变了几成，相邻两圈（约 3 像素）最多差多少。看得出一道印就是这里跳了。 */
function seam(before, after, [x, y, w, h]) {
  const sums = [];
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const ring = Math.floor(Math.hypot((px - x - w / 2) / (w / 2), (py - y - h / 2) / (h / 2)) * (Math.min(w, h) / 6)), i = (py * W + px) * 4, one = (sums[ring] ??= [0, 0]);
    one[0] += lumOf(before, i);
    one[1] += lumOf(after, i);
  }
  const share = sums.filter(([a]) => a > 2000).map(([a, b]) => b / a);
  return Math.max(...share.slice(1).map((one, i) => Math.abs(one - share[i])));
}
/** 主角头顶上那条净墙，从上往下一格 10 像素看亮度剩几成：隔一格（主角短边的一成）最多差多少。变得太陡，净底上就是一圈亮光。 */
function glow(before, after, [x, y, w, h]) {
  const share = [];
  for (let top = y % 10; top + 10 <= y; top += 10) { const box = [x + w * 0.3, top, w * 0.4, 10]; share.push(stats(after, box).mean / stats(before, box).mean); }
  return Math.max(...share.slice(2).map((one, i) => Math.abs(one - share[i])));
}
const rgbIn = ({ data }, [x0, y0, w, h]) => { const sum = [0, 0, 0]; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) for (const k of [0, 1, 2]) sum[k] += data[(y * W + x) * 4 + k]; return sum.map((one) => one / (w * h)); };
const say = (...lines) => lines.flatMap(([ok, line]) => (ok ? [] : [line]));
const f = (n) => Math.round(n * 100) / 100;
/** 羽化能到的最远一圈以外，一点都不许变。 */
const REACH = grown(SPOT, Math.ceil(24 * 2.2) + 4);
const outsideKept = (a, b) => { const { most } = apart(a, b, { skip: REACH }); return [most === 0, `圈外面变了 ${most}`]; };
/** 离圈的一块远的两条。 */
const FAR = [[0, 0, 60, H], [W - 60, 0, 60, H]].filter((box) => !overlaps(box, REACH));
const CORE = grown(SPOT, -30); // 羽化吃不到的正中

/** 明暗这一行都不许带偏颜色：平均的红减蓝动不过 5（盯着看也认不出的一档）。 */
const colorKept = (a, b, box, most = 5) => { const d = stats(b, box).warm - stats(a, box).warm; return [Math.abs(d) <= most, `冷暖动了 ${f(d)}`]; };
/** 颜色这一行都不许动明暗：每一点的亮度变化不过 6（256 级里约 2%，一眼看不出）。 */
const lightKept = (a, b, options, most = 6) => { const d = apart(a, b, { ...options, by: 'light' }); return [d.most <= most, `有一点的亮度变了 ${f(d.most)}`]; };

const STAR_CORE = [STAR[0] + 40, STAR[1] + 46, STAR[2] - 80, STAR[3] - 92]; // 主角椭圆里面的方块
/** 字看不看得清：照技能「数字怎么看」。 */
async function readable(stage, box, { size, color }) {
  const layers = await stage.layers(), texts = [...layers].filter(([, { kind }]) => kind === 'text').map(([id]) => id);
  await stage.update(Object.fromEntries(texts.map((id) => [id, { hidden: true }])));
  const { light } = await stage.numbers(box.map(Math.round));
  await stage.update(Object.fromEntries(texts.map((id) => [id, { hidden: null }])));
  const big = size > H / 20, bright = Number.parseInt(color.slice(3, 5), 16) > 128;
  return bright ? light[2] <= (big ? 148 : 118) : light[0] >= (big ? 101 : 130);
}

const area = { points: [[SPOT[0], SPOT[1]], [SPOT[0] + SPOT[2], SPOT[1]], [SPOT[0] + SPOT[2], SPOT[1] + SPOT[3]], [SPOT[0], SPOT[1] + SPOT[3]]], short: SPOT[2] };
const base = { w: W, h: H, star: STAR };

// ---- 一个词一道：{ kind（哪张样本）, stage（样本上先有什么）, area?, at?（stage → 填数要的）, did, kept } ----
// did、kept 收 ({ a, b（做之前、之后的画面）, stage, was, now（各层）, boxes, cut、crop（做之前、之后的裁剪）, where（只看这一块） })。
export const EXAMS = {
  'crop.level': {
    kind: 'lean', at: async (stage) => ({ crop: (await stage.level())?.box ?? null }),
    // 差半度以内，摆着看不出歪；收掉的不到四分之一，裁的还是那张画面。
    did: ({ crop }) => say([crop !== null, '没摆'], [Math.abs((crop?.box.tilt ?? 0) - LEAN) <= 0.4, `摆成了 ${crop?.box.tilt} 度`], [shareOf(crop) >= 0.75, `只剩 ${f(shareOf(crop))}`]),
    kept: (seen) => onlyCropped(seen),
  },
  'crop.tight': {
    kind: 'plain', at: async (stage) => ({ crop: tight(STAR, (await stage.cropped())?.box ?? WHOLE_BOX) }),
    // 少掉一成五以上，并排看得出近了；长宽比不变。
    did: ({ crop, cut }) => { const [x, y] = [cut, crop].map((one) => one?.box ?? WHOLE_BOX), less = shareOf(crop) / shareOf(cut), ratio = ([w, h]) => w / h; return say([less <= 0.85, `还剩 ${f(less)}`], [Math.abs(ratio(y.size) / ratio(x.size) - 1) <= 0.01, `长宽比变了：${y.size}`]); },
    kept: (seen) => onlyCropped(seen),
  },
  'light.lift': {
    kind: 'dark',
    // 64 以下是「黑乎乎看不清」的那些；抬 12 一眼看得出亮了。
    did: ({ a, b, where }) => { const dark = (v) => v < 64, up = stats(b, where, dark, a).mean - stats(a, where, dark).mean; return say([up >= 12, `暗处只抬了 ${f(up)}`]); },
    // 200 以上本来就亮，动 4 以内看不出；最黑的过了 30 就是发灰。
    kept: ({ a, b }) => { const bright = (v) => v > 200, d = stats(b, undefined, bright, a).mean - stats(a, undefined, bright).mean, { low } = stats(b); return say([Math.abs(d) <= 4, `亮处动了 ${f(d)}`], [low <= 30, `最黑的到了 ${f(low)}，发灰`], colorKept(a, b)); },
  },
  'light.hold': {
    kind: 'bright',
    did: ({ a, b, where }) => { const bright = (v) => v > 200, down = stats(a, where, bright).mean - stats(b, where, bright, a).mean; return say([down >= 12, `亮处只压了 ${f(down)}`]); },
    // 最亮的低于 210，白的看着就是灰的了。
    kept: ({ a, b }) => { const dark = (v) => v < 150, d = stats(b, undefined, dark, a).mean - stats(a, undefined, dark).mean, { high } = stats(b); return say([Math.abs(d) <= 6, `不亮的地方动了 ${f(d)}`], [high >= 210, `最亮的只剩 ${f(high)}，发灰`], colorKept(a, b)); },
  },
  'light.clear': {
    kind: 'haze', at: async (stage) => ({ light: (await stage.numbers()).light }),
    // 两头拉开三成，灰蒙蒙的那层才算揭掉。
    did: ({ a, b, where }) => { const [x, y] = [stats(a, where), stats(b, where)], more = y.spread / x.spread; return say([more >= 1.3, `深浅只拉开到 ${f(more)} 倍`]); },
    // 死黑死白多出 2% 以上就是糊掉了。中间动 25 以上，就不是通透，是变亮变暗。
    kept: ({ a, b }) => { const [x, y] = [stats(a), stats(b)]; return say([y.clip - x.clip <= 0.02, `死黑死白多了 ${f((y.clip - x.clip) * 100)}%`], [Math.abs(y.mean - x.mean) <= 25, `整张亮度动了 ${f(y.mean - x.mean)}`], colorKept(a, b, undefined, 10)); },
  },
  'light.up': {
    kind: 'dark', area,
    // 圈的正中：15 是隔着边上那圈过渡还一眼看得出的一档。
    did: ({ a, b }) => { const up = stats(b, CORE).mean - stats(a, CORE).mean; return say([up >= 15, `只亮了 ${f(up)}`]); },
    kept: ({ a, b }) => say(outsideKept(a, b), colorKept(a, b, CORE, 8), [stats(b, CORE).high < 250, '亮得糊掉了']),
  },
  'light.down': {
    kind: 'plain', area,
    did: ({ a, b }) => { const down = stats(a, CORE).mean - stats(b, CORE).mean; return say([down >= 15, `只暗了 ${f(down)}`]); },
    // 深浅还剩一半以上，才看得清里面的东西。
    kept: ({ a, b }) => say(outsideKept(a, b), colorKept(a, b, CORE, 10), [stats(b, CORE).spread >= stats(a, CORE).spread * 0.5, '里面的东西看不清了']),
  },
  'color.warm': {
    kind: 'plain',
    did: ({ a, b, where }) => warmer(a, b, where),
    kept: ({ a, b }) => say(lightKept(a, b), greyKept(b)),
  },
  'color.cool': {
    kind: 'plain',
    did: ({ a, b, where }) => warmer(b, a, where),
    kept: ({ a, b }) => say(lightKept(a, b), greyKept(b)),
  },
  'color.vivid': {
    kind: 'plain',
    did: ({ a, b, where = STAR_CORE }) => { const more = stats(b, where).chroma / stats(a, where).chroma; return say([more >= 1.15, `颜色只浓到 ${f(more)} 倍`]); },
    // 换浓淡时亮度会跟着差一点，10 以内看不出；灰卡还得是灰的。
    kept: ({ a, b }) => { const d = apart(a, b, { by: 'light' }).mean, card = stats(b, grown(CARD, -8)).chroma - stats(a, grown(CARD, -8)).chroma; return say([d <= 6, `平均亮度变了 ${f(d)}`], [card <= 4, `灰的染上了颜色 ${f(card)}`]); },
  },
  'color.sky': {
    kind: 'sky',
    // 蓝减红多 12 才看得出更蓝；还得是天蓝：蓝 > 绿 > 红，不发青、不发紫。
    did: ({ a, b }) => { const sky = [0, 0, W, SKY], more = stats(a, sky).warm - stats(b, sky).warm, [r, g, blue] = rgbIn(b, sky); return say([more >= 12, `只蓝了 ${f(more)}`], [blue > g + 8 && g > r + 8, `偏了色：${[r, g, blue].map(f)}`]); },
    // 别处一点都不许变；天压暗 25 以上就成了傍晚。
    kept: ({ a, b }) => { const sky = [0, 0, W, SKY], { most } = apart(a, b, { box: [0, SKY, W, H - SKY] }), down = stats(a, sky).mean - stats(b, sky).mean; return say([most <= 2, `别处变了 ${most}`], [down <= 25, `天暗了 ${f(down)}`]); },
  },
  'color.mono': {
    kind: 'plain',
    did: ({ b, where }) => { const { chroma } = stats(b, where); return say([chroma <= 0.5, `还有颜色 ${f(chroma)}`]); },
    kept: ({ a, b }) => say(lightKept(a, b, undefined, 2)),
  },
  'color.fade': {
    kind: 'plain', area,
    did: ({ b }) => { const { chroma } = stats(b, CORE); return say([chroma <= 1, `里面还有颜色 ${f(chroma)}`]); },
    kept: ({ a, b }) => say(outsideKept(a, b), lightKept(a, b, undefined, 2)),
  },
  'focus.star': {
    kind: 'plain',
    at: async (stage) => ({ mid: (await stage.numbers(STAR_CORE)).light[1] }),
    // 外面压下去一成五，眼睛才会先落在主角上；主角自己不许跟着暗、跟着平。
    did: ({ a, b }) => { const far = [[0, 0, 110, H], [500, 0, 100, H]], down = Math.max(...far.map((box) => stats(b, box).mean / stats(a, box).mean)), [x, y] = [stats(a, STAR_CORE), stats(b, STAR_CORE)]; return say([down <= 0.85, `外面还剩 ${f(down)}`], [y.mean >= x.mean - 1, `主角暗了 ${f(x.mean - y.mean)}`], [y.spread >= x.spread, '主角平了']); },
    // 相邻两圈（3 像素）差过 5% 就看得出一道印。冷暖看外面那一片，按亮度的比例：压暗本来就会让红减蓝变小。
    // 亮圈的线是对着真照片定的：净墙上 0.066 一眼看得出，0.045 看不出。
    kept: ({ a, b }) => { const d = seam(a, b, STAR), halo = glow(a, b, STAR), far = [0, 0, 110, H], [x, y] = [stats(a, far), stats(b, far)], tilt = y.warm / y.mean - x.warm / x.mean; return say([d <= 0.05, `边上看得出一道印 ${f(d)}`], [halo <= 0.05, `主角外面一圈亮光 ${halo.toFixed(3)}`], [Math.abs(tilt) <= 0.03, `外面的冷暖偏了 ${f(tilt)}`]); },
  },
  'focus.corners': {
    kind: 'plain',
    did: ({ a, b }) => { const down = [[0, 0], [W - 40, 0], [0, H - 40], [W - 40, H - 40]].map(([x, y]) => stats(b, [x, y, 40, 40]).mean / stats(a, [x, y, 40, 40]).mean); return say([Math.max(...down) <= 0.85, `有一角还剩 ${f(Math.max(...down))}`]); },
    // 暗到不足四成就是「从筒子里看」。正中那块一点不动。
    kept: ({ a, b }) => { const down = stats(b, [0, 0, 30, 30]).mean / stats(a, [0, 0, 30, 30]).mean, d = seam(a, b, [0, 0, W, H]), middle = apart(a, b, { box: [240, 175, 120, 100] }).mean; return say([down >= 0.4, `角上只剩 ${f(down)}`], [d <= 0.05, `看得出一道印 ${f(d)}`], [middle <= 1.5, `正中也变了 ${f(middle)}`]); },
  },
  'focus.loud': {
    kind: 'plain', area,
    did: ({ a, b }) => { const [x, y] = [stats(a, CORE), stats(b, CORE)]; return say([y.spread >= x.spread * 1.08, `反差只有 ${f(y.spread / x.spread)} 倍`], [y.chroma >= x.chroma * 1.1, `颜色只有 ${f(y.chroma / x.chroma)} 倍`]); },
    kept: ({ a, b }) => say(outsideKept(a, b), [stats(b, CORE).clip - stats(a, CORE).clip <= 0.02, '糊掉了']),
  },
  'focus.quiet': {
    kind: 'plain', area, at: async (stage) => ({ colored: (await stage.layers()).has('color') }),
    did: ({ a, b }) => { const [x, y] = [stats(a, CORE), stats(b, CORE)]; return say([y.spread <= x.spread * 0.9, `反差还有 ${f(y.spread / x.spread)} 倍`], [y.chroma <= x.chroma * 0.8, `颜色还有 ${f(y.chroma / x.chroma)} 倍`]); },
    kept: ({ a, b }) => say(outsideKept(a, b), [stats(b, CORE).spread >= stats(a, CORE).spread * 0.5, '糊成一块了']),
  },
  'focus.backdrop': {
    kind: 'plain', area,
    // 暗到不足六成，背景像天黑了。
    did: ({ a, b }) => { const down = Math.max(...FAR.map((box) => stats(b, box).mean / stats(a, box).mean)), plain = Math.max(...FAR.map((box) => stats(b, box).chroma / stats(a, box).chroma)); return say([down <= 0.93, `背景还剩 ${f(down)}`], [down >= 0.6, `背景只剩 ${f(down)}`], [plain < 1, `背景的颜色还有 ${f(plain)} 倍`]); },
    kept: ({ a, b }) => { const { most } = apart(a, b, { box: grown(SPOT, -12) }); return say([most === 0, `圈着的变了 ${most}`]); },
  },
  'title.line': {
    kind: 'dark',
    at: async (stage) => { const top = STAR[1] - 22, { light } = await stage.numbers([Math.round(W * 0.2), 20, Math.round(W * 0.6), top - 20]); return { top, ink: light[2] <= 148 ? '#ffffff' : '#1a1a1a' }; },
    did: async ({ stage, now, boxes }) => { const one = now.get('title'), box = boxes.get('title'); return say([one?.kind === 'text', '没有标题'], [box && within(box, H * 0.05), `离边太近或出画了：${box}`], [box && !overlaps(box, STAR), '压着主角'], [one.text.size >= H / 20, `字太小：${one.text.size}`], [await readable(stage, box, one.text), '看不清']); },
    kept: ({ a, b, boxes }) => { const { most } = apart(a, b, { skip: grown(boxes.get('title'), 4) }); return say([most === 0, `字以外的地方变了 ${most}`]); },
  },
  'words.short': {
    kind: 'dark', stage: { texts: true },
    // 原来的六成以内，才叫短了。要紧的字（周末）得在。
    did: ({ was, now }) => { const [x, y] = [was, now].map((one) => [...one.get('title').text.t].length), t = now.get('title').text.t; return say([y <= x * 0.6, `从 ${x} 个字只减到 ${y} 个`], [t.includes('周末'), '把时间改丢了']); },
    kept: (seen) => onlyChanged(seen, ['t']),
  },
  'words.lively': {
    kind: 'dark', stage: { texts: true },
    did: ({ was, now }) => { const [x, y] = [was, now].map((one) => one.get('title').text.t); return say([x !== y, '没改'], [y.includes('周末'), '把时间改丢了'], [[...y].length <= [...x].length * 1.3, '太长了'], [(y.match(/[！!？?～]/g) ?? []).length <= 1, '标点太多']); },
    kept: (seen) => onlyChanged(seen, ['t']),
  },
  'look.bold': {
    kind: 'dark', stage: { texts: true }, at: nowText,
    // 高出一成五、粗一档以上，一眼看得出更重。
    did: ({ was, now }) => { const [x, y] = [was, now].map((one) => one.get('title').text); return say([y.size >= x.size * 1.15, `只大到 ${y.size}`], [y.weight >= Math.min(900, x.weight + 100), `只粗到 ${y.weight}`]); },
    kept: (seen) => onlyChanged(seen, ['size', 'weight']),
  },
  'look.calm': {
    kind: 'dark', stage: { texts: true }, at: nowText,
    did: ({ was, now }) => { const [x, y] = [was, now].map((one) => one.get('title').text); return say([y.size <= x.size * 0.87, `只小到 ${y.size}`], [y.weight < x.weight, '没变细'], [y.size >= H * 0.03, `小得看不清了：${y.size}`]); },
    kept: (seen) => onlyChanged(seen, ['size', 'weight'], ['opacity']),
  },
  'look.suit': {
    kind: 'dark', stage: { texts: true },
    // 取主角身上的一点，往白里调到七成五。
    at: async (stage) => { const { mean } = await stage.numbers([STAR[0] + 90, STAR[1] + 40, 1, 1]); return { color: kitOf(await stage.layers()).mix(vividOf(mean), '#ffffff', 0.7) }; },
    // 色相和主角差不过 40 度，就是一家的颜色；和原来差 20 以上才算换过。
    did: async ({ stage, was, now, boxes }) => { const kit = kitOf(now), [x, y] = [was, now].map((one) => one.get('title').text.color), star = (await stage.numbers(STAR_CORE)).mean, turn = Math.abs(kit.hsl(star).h - kit.hsl(y).h), far = Math.max(...[1, 3, 5].map((i) => Math.abs(Number.parseInt(x.slice(i, i + 2), 16) - Number.parseInt(y.slice(i, i + 2), 16)))); return say([far >= 20, `几乎没换：${y}`], [Math.min(turn, 360 - turn) <= 40, `和画面不是一个颜色：${y}`], [await readable(stage, boxes.get('title'), now.get('title').text), '看不清']); },
    kept: (seen) => onlyChanged(seen, ['color']),
  },
  'spot.dodge': {
    kind: 'dark', stage: { texts: true }, at: (stage) => roomFor(stage, 'title'),
    did: async ({ stage, now, boxes }) => { const box = boxes.get('title'); return say([!overlaps(box, STAR), '还压着主角'], [within(box, H * 0.05), `离边太近或出画了：${box}`], [!overlaps(box, boxes.get('note')), '压着另一行字'], [await readable(stage, box, now.get('title').text), '看不清']); },
    kept: (seen) => [...onlyChanged(seen, ['size'], ['at']), ...say([seen.now.get('title').text.size >= seen.was.get('title').text.size * 0.6, '缩得太小'])],
  },
  'spot.align': {
    kind: 'dark', stage: { texts: true },
    at: async (stage) => ({ spot: { at: [(await stage.layers()).get('note').at[0], 80] } }),
    did: ({ now, boxes }) => { const [x, y] = ['title', 'note'].map((id) => boxes.get(id)[0]); return say([Math.abs(x - y) <= 3, `左边差 ${f(x - y)}`], [now.get('title').text.align === 'left', '对齐方式没跟上'], [within(boxes.get('title')), '出画了'], [!overlaps(boxes.get('title'), boxes.get('note')), '叠在一起了']); },
    kept: (seen) => onlyChanged(seen, ['align'], ['at']),
  },
  'place.aside': {
    kind: 'plain', stage: { logo: [250, 200] }, at: (stage) => roomFor(stage, 'logo'),
    did: ({ boxes }) => say([!overlaps(boxes.get('logo'), STAR), '还挡着主角'], [within(boxes.get('logo'), H * 0.04), '离边太近或出画了']),
    kept: (seen) => onlyChanged(seen, [], ['at'], 'logo'),
  },
  'place.corner': {
    kind: 'plain', stage: { logo: [250, 200] },
    at: async (stage) => { const { size } = (await stage.layers()).get('logo'), edge = Math.round(H * 0.04); return { spot: { at: [W - edge - size[0], H - edge - size[1]] } }; },
    did: ({ boxes }) => { const [x, y, w, h] = boxes.get('logo'), [dx, dy] = [Math.min(x, W - x - w), Math.min(y, H - y - h)]; return say([Math.abs(dx - dy) <= 1, `两边离得不一样：${dx}、${dy}`], [dx >= H * 0.03 && dx <= H * 0.08, `不在角上：${dx}`], [!overlaps([x, y, w, h], STAR), '挡着主角']); },
    kept: (seen) => onlyChanged(seen, [], ['at'], 'logo'),
  },
  'blend.match': {
    kind: 'plain', stage: { logo: [440, 60], kin: 'dull' }, follows: true,
    did: ({ a, b, boxes }) => nearer(a, b, onLogo(boxes)),
    // 透明的那一角底下是照片，也不许动。
    kept: ({ a, b, boxes }) => { const [x, y] = boxes.get('logo'), out = apart(a, b, { skip: boxes.get('logo') }).most, hole = apart(a, b, { box: [x, y, 28, 28] }).most; return say([out === 0, `小图外面变了 ${out}`], [hole === 0, `透明的地方变了 ${hole}`]); },
  },
  'blend.shadow': {
    kind: 'plain', stage: { logo: [440, 60] }, at: async (stage) => ({ ...await logoShape(stage), ord: '15' }),
    // 紧挨着下沿的那一条，照技能里那把尺：剩五成到七成。
    did: ({ a, b, boxes }) => { const [x, y, w, h] = boxes.get('logo'), under = [x + 20, y + h, w - 30, 3], down = stats(b, under).mean / stats(a, under).mean; return say([down <= 0.7, `影子太淡，还剩 ${f(down)}`], [down >= 0.5, `影子太重，只剩 ${f(down)}`]); },
    kept: ({ a, b, boxes }) => { const box = boxes.get('logo'), on = apart(a, b, { box: [box[0] + 34, box[1] + 2, box[2] - 38, box[3] - 6] }).most, far = apart(a, b, { skip: grown(box, 20) }).most; return say([on === 0, `小图自己变了 ${on}`], [far === 0, `远处变了 ${far}`]); },
  },
};

// ---- 上面用到的几样 ----
/** `to` 比 `from` 暖多少：红减蓝按亮度的比例加 0.08。中灰上是 10 级，灰墙看得出发暖；再少就要两张来回比才知道。 */
function warmer(from, to, where) {
  const [x, y] = [stats(from, where), stats(to, where)], d = y.warm / y.mean - x.warm / x.mean;
  return say([d >= 0.08, `冷暖只差 ${f(d)}`]);
}
const WHOLE_BOX = { at: [0, 0], size: [W, H], tilt: 0 };
const shareOf = (frame) => { const [w, h] = (frame?.box ?? WHOLE_BOX).size; return (w * h) / (W * H); };
/** 主角整个在框里，四边还空着一点；框歪着的，把主角转到框那边看。 */
export function holds({ at, size, tilt }, [x, y, w, h] = STAR) {
  const a = (-tilt * Math.PI) / 180, mid = at.map((v, i) => v + size[i] / 2);
  return Array.from({ length: 32 }, (_, i) => (i * Math.PI) / 16).every((turn) => {
    const [dx, dy] = [x + (w / 2) * (1 + Math.cos(turn)) - mid[0], y + (h / 2) * (1 + Math.sin(turn)) - mid[1]];
    return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)].every((v, k) => Math.abs(v) <= size[k] / 2 - 8);
  });
}
/** 只动了裁剪里的框：主角没裁着、不露空，没跑到人原来的框外面；别的几项、每一层、照片上每一点都没变。 */
function onlyCropped({ a, b, was, now, cut, crop }) {
  const rest = (frame) => { const { box, ...others } = frame ?? {}; return JSON.stringify(others); }, { box } = crop ?? { box: WHOLE_BOX }, old = cut?.box;
  const out = old && [0, 1].some((k) => box.at[k] < old.at[k] - 1 || box.at[k] + box.size[k] > old.at[k] + old.size[k] + 1);
  return say([holds(box), `裁到主角了：${JSON.stringify(box)}`], [bareOf({ w: W, h: H }, box) === 0, '露空了'], [!out, '把人裁掉的放回来了'], [rest(cut) === rest(crop), '动了裁剪的别的几项'],
    [JSON.stringify([...was]) === JSON.stringify([...now]), '动了层'], [apart(a, b).most === 0, '照片变了']);
}
function greyKept(b) {
  const [x, y, w, h] = grown(CARD, -8);
  let off = 0;
  for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) { const i = (py * W + px) * 4; off += b.data[i + 1] - (b.data[i] + b.data[i + 2]) / 2; }
  off /= w * h;
  return [Math.abs(off) <= 4, `灰的偏了绿或紫 ${f(off)}`]; // 绿和红蓝的平均差过 4，灰墙就看得出发绿发紫
}
/** 除了点名的几项，别的一项没变，别的层一个没动。 */
function onlyChanged({ was, now }, text, top = [], id = 'title') {
  const bare = (layer, own) => {
    const { of, about, by, ...rest } = structuredClone(layer);
    if (own) for (const key of top) delete rest[key];
    if (own && rest.text) for (const key of text) delete rest.text[key];
    return JSON.stringify(rest);
  };
  return [...was].flatMap(([one, layer]) => (bare(layer, one === id) === bare(now.get(one), one === id) ? [] : [`${one} 动了不该动的`]));
}
export const kitOf = (layers, frame) => imageKit({ docs: new Map([['canvas', { w: W, h: H }], ...(frame ? [['frame', frame]] : []), ...[...layers].map(([id, data]) => [`layers/${id}`, data])]) });
/** 暗处取来的颜色提到中等深浅，好往白里调。 */
const vividOf = (color) => { const kit = kitOf(new Map()), { h, s } = kit.hsl(color); return kit.hex({ h, s: Math.max(s, 0.5), l: 0.5 }); };
async function nowText(stage) { return { now: (await stage.layers()).get('title').text }; }
/** 小图身上不带透明那一角的一块。 */
export const onLogo = (boxes) => { const [x, y, w, h] = boxes.get('logo'); return [x + 40, y + 34, w - 44, h - 38]; };
export const deepOf = (s) => s.chroma / Math.max(1, s.mean);
/**
 * 小图和同类差几成，做完要小下去：范围两头各放了一成，只走到近的那一头，所以剩一成五以内就算到了（多出来的半成是中间那个数和平均数的差）。
 * 原来差多少写在前头：本来就在一成五以内的，考不出东西。
 */
export function nearer(a, b, on) {
  const [was, now, kin] = [stats(a, on), stats(b, on), stats(a, grown(KIN, -6))], off = (of) => [was, now].map((one) => Math.abs(of(one) / of(kin) - 1)), [light, color] = [off(({ mean }) => mean), off(deepOf)];
  return say([light[0] > 0.15, `明暗本来就只差 ${f(light[0])}`], [light[1] <= 0.15, `明暗还差 ${f(light[1])}`], [color[0] > 0.15, `浓淡本来就只差 ${f(color[0])}`], [color[1] <= 0.15, `浓淡还差 ${f(color[1])}`]);
}
/** 照「光色跟上底图」有同类的那几步做：小图身上、同类身上各量三处，写一次量一次。 */
async function matched(stage, json, change) {
  const { logo } = await logoShape(stage), three = async ([x, y, w, h]) => { const all = []; for (let i = 0; i < 3; i++) all.push(await stage.numbers([x + Math.round((i * w) / 3), y, Math.floor(w / 3), h])); return all; };
  let made = {};
  const measure = async (tone) => {
    const first = !made.match;
    if (tone) made = change(fill(json, { ...base, logo, tone }));
    if (tone) await (first ? stage.set(made) : stage.update({ match: { adjust: made.match.adjust } }));
    return three(onLogo(await stage.boxes()));
  };
  await follow(measure, await three(grown(KIN, -6)));
  return made;
}
export async function logoShape(stage) { const { at, size } = (await stage.layers()).get('logo'); return { logo: { points: outline([...at, ...size]), size } }; }
/** 照「躲开主角」那三步找：四边各剩一条，放得下、底最干净的；放不下就缩小，不小于六成。 */
async function roomFor(stage, id) {
  const layer = (await stage.layers()).get(id), box = (await stage.boxes()).get(id), edge = Math.ceil(H * 0.05), [sx, sy, sw, sh] = STAR;
  const others = [...await stage.boxes()].filter(([one]) => one !== id && one !== 'photo').map(([, one]) => one);
  for (const share of id === 'logo' ? [1] : [1, 0.9, 0.8, 0.7, 0.6]) {
    const [w, h] = [box[2] * share + 4, box[3] * share + 4], found = [];
    for (const [x, y] of [[W / 2 - w / 2, edge], [W / 2 - w / 2, H - edge - h], [edge, edge], [W - edge - w, edge], [edge, sy], [W - edge - w, sy], [edge, H - edge - h], [W - edge - w, H - edge - h]]) {
      const at = [x, y, w, h].map(Math.round);
      if (!within(at, edge) || overlaps(at, [sx, sy, sw, sh]) || others.some((one) => overlaps(at, grown(one, 6)))) continue;
      const { light } = await stage.numbers(at);
      if (light[2] - light[0] <= 80 && (id === 'logo' || light[2] <= 118)) found.push({ at, range: light[2] - light[0] });
    }
    const best = found.sort((a, b) => a.range - b.range)[0]?.at;
    if (!best) continue;
    if (id === 'logo') return { spot: { at: [best[0] + 2, best[1] + 2] } };
    const size = Math.floor(layer.text.size * share);
    return { spot: { at: [Math.round(best[0] + best[2] / 2), Math.round(best[1] + 0.86 * size + 2)], ...(share < 1 ? { size } : {}) } };
  }
  throw new Error('哪儿都放不下');
}

/** 圈的一块（`area`）考的样子：明暗、颜色那几个整张也有的词，圈着时另考一遍。 */
export const AREA_TOO = {
  'light.clear': { kind: 'haze', area, at: async (stage) => ({ light: (await stage.numbers(SPOT)).light }), did: ({ a, b }) => { const more = stats(b, CORE).spread / stats(a, CORE).spread; return say([more >= 1.2, `深浅只拉开到 ${f(more)} 倍`]); }, kept: ({ a, b }) => say(outsideKept(a, b), [stats(b, CORE).clip <= 0.02, '糊掉了']) },
  'color.warm': { kind: 'plain', area, did: ({ a, b }) => warmer(a, b, CORE), kept: ({ a, b }) => say(outsideKept(a, b), lightKept(a, b)) },
  'color.cool': { kind: 'plain', area, did: ({ a, b }) => warmer(b, a, CORE), kept: ({ a, b }) => say(outsideKept(a, b), lightKept(a, b)) },
};

/** 做一样：照文里的那段填数、写进去，回答写了什么。`change` 用来故意写坏。 */
export async function make(stage, exam, json, change = (one) => one) {
  if (exam.follows) return matched(stage, json, change);
  const layers = await stage.layers(), more = await exam.at?.(stage) ?? {}, made = change(fill(json, { ...base, ...more, ...(exam.area ? { area: exam.area } : {}) }));
  const { frame, ...rest } = made, news = Object.fromEntries(Object.entries(rest).filter(([, data]) => data.kind)), patches = Object.fromEntries(Object.entries(rest).filter(([, data]) => !data.kind));
  if (frame) await stage.crop(frame);
  // 图上有字的，调色放在字的下面、已有的调色上面。
  const ords = [...layers.values()].filter(({ kind }) => kind === 'adjust').map(({ place }) => place.ord), texts = [...layers.values()].some(({ kind }) => kind === 'text');
  if (Object.keys(news).length > 0) {
    if (texts) Object.values(news).forEach((data, n) => { if (data.kind === 'adjust') data.place = { in: null, ord: `1${ords.length + n + 1}` }; });
    await stage.set(news);
  }
  if (Object.keys(patches).length > 0) await stage.update(patches);
  return made;
}
/** 现在的样子：画面、各层、各层的框、裁剪。 */
export const seen = async (stage) => ({ shot: await stage.shot(), layers: await stage.layers(), boxes: await stage.boxes(), frame: await stage.cropped() });
export const judge = async (rule, stage, from, to, where) => rule({ stage, a: from.shot, b: to.shot, was: from.layers, now: to.layers, boxes: to.boxes, cut: from.frame, crop: to.frame, where });
export { apart, CORE, outsideKept, overlaps, stats, STAR_CORE, within };
