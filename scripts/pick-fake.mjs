// 走查里认东西的假进程：说话的样子和 plugin/lib/image/pick-child.mjs 一样，认法是颜色连成一片。不载模型。
// 一处给两种大小：和点的地方一个颜色的那一片（自评低），连着的、不是底色的一整片（自评高）。左上角那一点的颜色算底色，点在底色上就是没认出来。
import { EventEmitter } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { SEEN_BYTES, packSmall, promptOf, ringsFrom, smallSize, unpackSmall } from '../plugin/lib/image/pick.mjs';
import { greyPng } from '../plugin/lib/image/png.mjs';

const NEAR = 40;

/** 连着的一片：`is(i)` 的点从 `from` 漫开，在里面的 +4，外面的 −4。 */
function spread(w, h, from, is) {
  const out = new Float32Array(w * h).fill(-4), stack = [];
  const put = (i) => { if (out[i] < 0 && is(i)) { out[i] = 4; stack.push(i); } };
  put(from);
  while (stack.length > 0) {
    const i = stack.pop(), x = i % w;
    if (x > 0) put(i - 1);
    if (x < w - 1) put(i + 1);
    if (i >= w) put(i - w);
    if (i < w * (h - 1)) put(i + w);
  }
  return out;
}

export function pickFake() {
  let gate = null, open = () => {}, broken = 0;
  const heard = []; // 听到过的几件：{ points, every }
  async function answer({ small, size, see, keep, points, every = false, to }) {
    const shape = smallSize(...size), long = packSmall(size, { w: shape[0], h: shape[1], data: Buffer.alloc(shape[0] * shape[1] * 4) }).length;
    const seen = see ? (await readFile(see)).subarray(0, long) : await readFile(small);
    if (!see) await writeFile(keep, Buffer.concat([seen, Buffer.alloc(SEEN_BYTES - seen.length)]));
    if (!points) return {};
    const { w, h, data } = unpackSmall(seen, size), { coords, one } = promptOf(points, size, [w, h]);
    const spot = Math.min(h - 1, Math.floor(coords[1])) * w + Math.min(w - 1, Math.floor(coords[0]));
    const off = (a, b) => Math.hypot(...[0, 1, 2].map((c) => data[a * 4 + c] - data[b * 4 + c]));
    const masks = new Float32Array(w * h * 4).fill(-4);
    if (off(spot, 0) > NEAR) {
      masks.set(spread(w, h, spot, (i) => off(i, spot) < NEAR), w * h);
      masks.set(spread(w, h, spot, (i) => off(i, 0) > NEAR), w * h * 2);
    }
    const rings = ringsFrom(masks, Float32Array.of(0, 0.9, 0.95, 0.1), { one, every }, [w, h], size);
    await Promise.all([to].flat().map((path, i) => writeFile(path, rings[i] ? greyPng({ w: rings[i].of[0], h: rings[i].of[1], data: rings[i].data }) : Buffer.alloc(0))));
    const found = rings.map(({ of, box, share }) => ({ of, box, share }));
    return { found: every ? found : found[0] ?? null };
  }
  return {
    heard,
    /** 往后的都先不答，叫了它回答的那个函数才答。 */
    hold() {
      this.free();
      gate = new Promise((done) => { open = done; });
      return () => this.free();
    },
    /** 扣着的都答；往后的不扣了，也不叫它做不成。 */
    free() {
      gate = null;
      broken = 0;
      open();
    },
    /** 往后 `n` 件说做不成。 */
    fail(n) { broken = n; },
    /** 照 host.spawn 的样子起一个；不是点选的进程就回 null。 */
    spawn(args) {
      if (!args[0]?.endsWith('/pick-child.mjs')) return null;
      const stdout = Object.assign(new EventEmitter(), { resume() {} });
      let finish;
      const exited = new Promise((resolve) => { finish = resolve; });
      const end = () => { stdout.emit('end'); finish({ code: 0, signal: null }); };
      let last = Promise.resolve();
      const work = async (job) => {
        heard.push({ points: job.points ?? null, every: job.every ?? false });
        await gate;
        const say = broken > 0 && job.points ? { ok: false, code: 'failed', why: '走查叫它做不成' } : { ok: true, ...await answer(job) };
        if (!say.ok) broken -= 1;
        stdout.emit('data', Buffer.from(`${JSON.stringify({ id: job.id, ...say })}\n`));
      };
      return {
        pid: 0, stdout, stderr: { resume() {} }, exited, kill: end,
        stdin: { on() {}, end, write(text) {
          const job = JSON.parse(text);
          if (job.cancel === undefined) last = last.then(() => work(job)).catch((error) => console.error('假的认东西出错：', error));
        } },
      };
    },
  };
}
