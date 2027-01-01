// 三维画图在模块这一侧的台面：把「看哪儿」定成一组数、派给进程（child.mjs）。只在模块里跑，不引画图的那些库。
// 排队、起进程、喊停、同一张不画两遍、死过两次不再试在 ../desk/lane.mjs；三维自己一套，不和图片的挤。
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile, utimes, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { lanesFor, remember } from '../desk/lane.mjs';
import { BufferError } from '../errors.mjs';
import { madeKey } from '../matter.mjs';
import { editedIn, editsByPath, nowOf } from './edit.mjs';
import { ALL, shownAt, writeShown } from './shown.mjs';
import { clipKey, momentAt, OPEN, readArea } from './view.mjs';

const CHILD = fileURLToPath(new URL('./child.mjs', import.meta.url));
/** 内存上限，MB。 */
export const MEGABYTES = Object.freeze({ three: 1500 });
/** 画布库和 macOS 的分配器放掉的大块当场还，理由见 ../image/desk.mjs 的 THRIFTY。 */
const SPAWNING = { env: { MallocLargeCache: '0', MIMALLOC_DISALLOW_ARENA_ALLOC: '1' } };
/** 进程多久没动静算画不动了。画的时候隔一阵就报一次。 */
const QUIET_MS = 30_000;
/** 「离底下多远」一次最多算多久；到点没算完的照实说没算。 */
const UNDER_MS = 2000;
/** 外形手上留几份原件的。 */
const OUTLINES = 4;
const SAY = {
  died: '没画成，文件没动',
  large: '这个模型太大，画不出来，文件没动',
  late: '画得太久，停了，文件没动',
  slow: '没画成（进程 12 秒还没起来）',
};

let version = null;
/** 算法版本：画图用到的代码和库的版本合起来的哈希，改了哪一行都会变。 */
function by() {
  if (version) return version;
  const hash = createHash('sha256');
  const draw = readdirSync(new URL('./draw/', import.meta.url)).filter((name) => name.endsWith('.mjs')).sort().map((name) => `./draw/${name}`);
  for (const file of [...draw, './child.mjs', './edit.mjs', './extent.mjs', './glb.mjs', './parts.mjs', './shape.mjs', './shown.mjs', './size.mjs', './view.mjs', '../desk/worker.mjs', '../image/type.mjs', '../image/icc.mjs', '../image/pixels.mjs']) hash.update(readFileSync(new URL(file, import.meta.url)));
  hash.update(JSON.stringify(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).dependencies));
  return (version = hash.digest('hex').slice(0, 16));
}

const invalid = (message) => new BufferError('invalid_input', message);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/** 批注里记的「从哪看」→ 查过的一份；没记回 null。 */
function turnOf(turn) {
  if (turn === undefined || turn === null) return null;
  const { yaw, pitch, dist, target } = turn;
  if (![yaw, pitch, dist].every(finite) || !(dist > 0) || !(Array.isArray(target) && target.length === 3 && target.every(finite))) throw invalid('记下的角度读不出来');
  return { yaw, pitch, dist, target: [...target] };
}

/**
 * 看哪儿 → 进程要的那组数（draw/picture.mjs 的 `view`）。
 * - `only`：凑近这一件（'parts/<n>'）；`area`：从哪看、哪一刻的那串字；`place`：一条批注记的位置 { part, point, turn, clip, time }。
 * - 角度：`area` 写的 → 批注记的 → 刚打开时。时刻同样，都没有是第一段动画的开头。
 * - 批注记的时刻可能是照换过之前的文件说的：那段没了画第一段的开头，短了画最后一刻；图下那行写的是画的这一刻。
 * - 只有批注记的角度、又没有另说角度和凑近谁时，远近和对着哪也照记的，看到的就是那人看到的。
 * - 批注指的那一件这一版里没有，就不描框。
 * - 藏什么照批注当时的（shown.mjs 的 shownAt：带着角度的用它记的，说着的那一件总画）；没给批注的全画。
 * - 件都照现在的样子看（edit.mjs 的 nowOf）。件上的点记的是件自己的坐标；整个模型上的点记的是原件的坐标，整个挪过的跟着乘过去。
 */
export function viewOf(given, { only, area, place } = {}) {
  const documents = nowOf(given), { all } = editedIn(documents);
  const clips = documents.get('model').clips;
  if (only !== undefined && !documents.has(only)) throw new BufferError('not_found', `没有这一件：${only}`);
  const asked = area === undefined ? {} : readArea(area, clips);
  if (asked.problem) throw invalid(asked.problem);
  const turn = turnOf(place?.turn), view = { yaw: asked.yaw ?? turn?.yaw ?? OPEN.yaw, pitch: asked.pitch ?? turn?.pitch ?? OPEN.pitch };
  if (turn && asked.yaw === undefined && only === undefined) Object.assign(view, { dist: turn.dist, target: turn.target });
  // area 里写的那一刻 readArea 核过了，末尾的写法仍要经 momentAt 还原；没写才用批注记的。
  const moment = momentAt(documents.get('model'), asked.clip === undefined ? place : asked);
  if (asked.clip === undefined && moment && moment.changed !== 'gone' && place.time !== undefined && !(finite(place.time) && place.time >= 0)) throw invalid('记下的时刻读不出来');
  if (clips.length > 0) Object.assign(view, { clip: moment?.clip ?? clipKey(clips, 0), time: moment?.time ?? 0 });
  if (moment?.changed) view.changed = moment.changed;
  if (place) Object.assign(view, writeShown(shownAt(documents, place, ALL)));
  if (only !== undefined && only !== 'model') view.near = only;
  const mark = only ?? (documents.has(place?.part) ? place.part : undefined);
  if (mark !== undefined && mark !== 'model') view.mark = mark;
  const { part, point } = place ?? {};
  if (point !== undefined && documents.has(part)) {
    if (!(Array.isArray(point) && point.length === 3 && point.every(finite))) throw invalid('记下的点读不出来');
    const moved = part === 'model' && all ? [0, 1, 2].map((k) => all[k] * point[0] + all[4 + k] * point[1] + all[8 + k] * point[2] + all[12 + k]) : point;
    view.spot = { part, point: moved };
  }
  return view;
}

/**
 * `host`：要有 spawn。`note(一句话)`：认不得的回话、没画成的原因记一笔。`script`、`megabytes`、`idleMs`、`clock` 只给测试换。
 */
export function deskFor(host, { note, script = CHILD, megabytes = MEGABYTES, idleMs, clock } = {}) {
  const lanes = lanesFor(host, { script, spawning: SPAWNING, megabytes, by, say: SAY, note, idleMs, clock }), lane = lanes.lane('three');
  const outlines = new Map(); // 原件的那份外形的编号 → 读好的
  /** 改过的几件 → 派活要带的；没改过是空的。 */
  const editsOf = (documents) => {
    const changed = editsByPath(documents);
    return changed.size > 0 ? { edits: Object.fromEntries(changed) } : {};
  };
  /** 外形点那一份在不在，不在就算 → 它的编号。 */
  async function outlined({ documents, source, store, signal }) {
    const { src } = documents.get('model');
    const [{ key }] = await lane.ask(lanes.kept(store, [{ how: ['three-outline'], from: [src] }], async (_, [to], hand) => {
      const { parts } = await hand.talk({ do: 'outline', src: await source(src), key: src, to }, QUIET_MS);
      return [{ parts }];
    }), { signal });
    return key;
  }
  return {
    /**
     * 看一眼，存成 PNG → { key, w, h }。`documents`：这一版的零件表（parts.mjs 的 tableOf）；`source(原件哈希)` → Promise<绝对路径>；
     * `store`：图放哪一格（matter.mjs 的 shelfAt）。`only`、`area`、`place` 见 {@link viewOf}。
     * 小图另给：`width`、`height` 画面多大，`as: 'webp'`，`bare` 不要图底那条字；`last`：别的都画完了才画。
     * `unwritten`：`documents` 里有几处改动还没写进文件，图底写明（算进键里：真写了以后不拿这张当）。
   * `file`：照磁盘上哪个文件画的。给了就记进这张图的键：内容一样的两份各画各的，一份半路换了不连累另一份。
     */
    async look({ documents, source, store, only, area, place, unwritten, width, height, as, bare, file, last, signal, progress }) {
      const view = { ...viewOf(documents, { only, area, place }), ...(unwritten ? { unwritten } : {}) }, { src } = documents.get('model');
      const size = { ...(width && { width, height }), ...(as && { as }), ...(bare && { bare }) };
      // 改过的：算图进程照原件和改的那几样先放回一遍再画；图照这几样记，改了就另画。
      const edits = editsOf(documents);
      const how = ['three-look', view, ...(Object.keys(size).length > 0 ? [size] : []), ...(edits.edits ? [edits] : []), ...(file ? [{ file }] : [])];
      const [made] = await lane.ask({
        ...lanes.kept(store, [{ how, from: [src] }], async (_, [to], hand) => {
          const { w, h } = await hand.talk({ do: 'look', src: await source(src), key: src, view, ...size, ...edits, to }, QUIET_MS);
          return [{ w, h }];
        }),
        progress,
      }, { signal, last });
      return made;
    },
    /**
     * 试跑面板要的那一份（技能 three-d 的 scripts/try-proposal.mjs 读它）→ 它在哪：{ documents: 连同人改过的整张零件表, boxes: 外形点那一份在哪 }。
     * 和页面喂给面板的是一样的东西。
     */
    async trial(given) {
      const { documents, store } = given, text = JSON.stringify({ documents: [...documents], boxes: store.path(await outlined(given)) }), key = madeKey({ how: ['three-trial', text], from: [], by: '' }), now = new Date();
      if (!await store.has(key)) await store.take([key], ([to]) => writeFile(to, text));
      await utimes(store.path(key), now, now); // 清的时候照上回用到的日子算
      return store.path(key);
    },
    /** 原件里每一件最靠外的点（extent.mjs 的 `outlines`）→ { 路径: [x, y, z, …] }。改动不在里头，同一份原件只解一遍；算好的放进 `store`。 */
    async outlines(given) {
      const key = await outlined(given);
      if (!outlines.has(key)) remember(outlines, key, JSON.parse(await readFile(given.store.path(key), 'utf8')), OUTLINES);
      return outlines.get(key);
    },
    /**
     * `parts` 几件（连底下的）离底下那样东西多远 → { under: { 路径: { gap, on } }, late? }，见 draw/under.mjs；整个模型就这一件的不在里面。
     * 照改过以后的样子量。最多算 {@link UNDER_MS}：没算完的不在里面，`late` 是 true。
     */
    async under({ documents, source, store, parts, signal }) {
      const { src } = documents.get('model'), edits = editsOf(documents), key = madeKey({ how: ['three-under', parts, edits], from: [src], by: by() });
      return lane.ask({
        ...lanes.jobIn(store, key),
        ready: () => lanes.answers.get(key),
        async work(hand) {
          const { under, late } = await hand.talk({ do: 'under', src: await source(src), key: src, ...edits, parts, most: UNDER_MS }, QUIET_MS);
          const answer = { under, ...(late ? { late } : {}) };
          if (!late) remember(lanes.answers, key, answer);
          return answer;
        },
      }, { signal });
    },
    busy: lanes.busy,
    close: lanes.close,
  };
}
