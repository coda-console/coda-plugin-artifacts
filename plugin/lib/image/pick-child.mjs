// 点选的进程（desk.mjs 起它，自己一条队）：`node pick-child.mjs pick 1000 [闲多少毫秒就退]`，第二个数是内存上限（MB）。
// 说话的样子和 child.mjs 一样。只有一样活：载模型（头一回）、看图（或读回看过的结果）、照人点的地方出分数、换成像素圈写到 `to`。
// 只吃缩好的小图，从不解原图。占得多不退（模型和看图用的内存只有进程退了才还，每件都退等于每件重起），闲久了才退。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Worker } from 'node:worker_threads';
import * as ort from '../ort/ort.mjs';
import { SEEN_BYTES, promptOf, ringsFrom, smallSize, unpackSmall } from './pick.mjs';
import { greyPng } from './png.mjs';

const [, limit, idle = '30000'] = process.argv.slice(2);
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
setFlagsFromString('--expose-gc');
const sweep = runInNewContext('gc');

function say(line) {
  let left = Buffer.from(`${JSON.stringify(line)}\n`);
  while (left.length > 0) {
    try {
      left = left.subarray(writeSync(1, left));
    } catch (error) {
      if (error.code !== 'EAGAIN') process.exit(0); // 模块没了
    }
  }
}

/** 手上的文件不对（模型被换过、缩图残了），这一件做不了；模块照 `what` 处理。 */
class Bad extends Error {
  constructor(what) {
    super(what);
    this.what = what;
  }
}

/** 下好的文件叫它内容的 sha256：载之前核一遍。换了一个字节的模型照样载得进、只是算错，错的看图结果还会被记下来。 */
function weights(path) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== basename(path)) throw new Bad('model');
  return bytes;
}

let started = false;
const sessions = new Map();
async function session(path, runtime) {
  if (!started) {
    ort.env.wasm.wasmBinary = weights(runtime);
    ort.env.wasm.numThreads = THREADS;
    ort.env.logLevel = 'error';
    started = true;
  }
  if (!sessions.has(path)) sessions.set(path, await ort.InferenceSession.create(weights(path), { executionProviders: ['wasm'], logSeverityLevel: 3 }));
  return sessions.get(path);
}

const tensor = (data, dims) => new ort.Tensor('float32', data, dims);

/** 看图：读缩图、过编码器、结果写到 `keep`。 */
async function look(id, { models, small, size, keep }) {
  const shrunk = unpackSmall(readFileSync(small), size);
  if (!shrunk) throw new Bad('small');
  const { w, h, data } = shrunk, input = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    input[i * 3] = data[i * 4];
    input[i * 3 + 1] = data[i * 4 + 1];
    input[i * 3 + 2] = data[i * 4 + 2];
  }
  const encoder = await session(models.encoder, models.runtime);
  say({ id, at: 0.2 });
  const made = (await encoder.run({ [encoder.inputNames[0]]: tensor(input, [h, w, 3]) }))[encoder.outputNames[0]].data;
  writeFileSync(keep, Buffer.from(made.buffer, made.byteOffset, made.byteLength));
  return made;
}

function seenAt(path) {
  const bytes = readFileSync(path);
  if (bytes.length !== SEEN_BYTES) throw new Error('看图结果长短不对');
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

/**
 * `models`：{ encoder, decoder, runtime } 三个文件；`size`：照片 [宽, 高]；`see`：看过的结果，没有就给 `small`（缩图）和 `keep`（结果写哪）。
 * `points`：人点的 { on, not, box }，不给就只看图。回 { found: { of, box, share } | null }，蒙版写到 `to`（没认出写个空文件）。
 * `every`：几种大小都要，`to` 是几个路径，回 { found: [{ of, box, share }, …] }，一张对一个路径，多出来的路径写空文件。
 */
async function pick({ id, models, small, size, see, keep, points, every = false, to }) {
  const embedding = see ? seenAt(see) : await look(id, { models, small, size, keep });
  say({ id, at: 0.6 });
  const decoder = await session(models.decoder, models.runtime);
  if (!points) return {};
  const [w, h] = smallSize(...size), { coords, labels, one } = promptOf(points, size, [w, h]);
  const answer = await decoder.run({
    image_embeddings: tensor(embedding, [1, 256, 64, 64]),
    point_coords: tensor(coords, [1, labels.length, 2]),
    point_labels: tensor(labels, [1, labels.length]),
    mask_input: tensor(new Float32Array(256 * 256), [1, 1, 256, 256]),
    has_mask_input: tensor(new Float32Array(1), [1]),
    orig_im_size: tensor(Float32Array.of(h, w), [2]),
  });
  const rings = ringsFrom(answer.masks.data, answer.iou_predictions.data, { one, every }, [w, h], size);
  [to].flat().forEach((path, i) => writeFileSync(path, rings[i] ? greyPng({ w: rings[i].of[0], h: rings[i].of[1], data: rings[i].data }) : Buffer.alloc(0)));
  const found = rings.map(({ of, box, share }) => ({ of, box, share }));
  return { found: every ? found : found[0] ?? null };
}

// ---- 一件接一件 ----
const queue = [];
let busy = false, timer;
function rest() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    say({ bye: 'idle' });
    process.exit(0);
  }, Number(idle));
}
async function next() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return rest();
  clearTimeout(timer);
  busy = true;
  let answer;
  try {
    if (job.do !== 'pick') throw new Error(`不会做：${job.do}`);
    answer = { id: job.id, ok: true, ...await pick(job) };
  } catch (error) {
    answer = error instanceof Bad ? { id: job.id, ok: true, bad: error.what } : { id: job.id, ok: false, code: 'failed', why: String(error.message) };
  }
  busy = false;
  sweep();
  say(answer);
  next();
}

// 自己盯内存，和 child.mjs 一样另起一条线程。
const dog = new Worker(`
  const { parentPort } = require('node:worker_threads'), { writeSync } = require('node:fs');
  setInterval(() => {
    const now = Math.round(process.memoryUsage.rss() / 1e6);
    if (now <= ${Number(limit)}) return;
    try { writeSync(1, '\\n' + JSON.stringify({ over: now }) + '\\n'); } catch {}
    process.kill(process.pid, 'SIGKILL');
  }, 100);
  parentPort.postMessage('up');`, { eval: true });
await new Promise((resolve) => dog.once('message', resolve));

say({ up: process.pid });
// 算着的时候停不住：喊停（cancel）不接话，模块等不到回话会停掉进程。
createInterface({ input: process.stdin }).on('line', (line) => {
  let job;
  try {
    job = JSON.parse(line);
  } catch {
    return; // 半行：模块正在关
  }
  if (job.cancel !== undefined) return;
  queue.push(job);
  next();
}).on('close', () => process.exit(0));
rest();
