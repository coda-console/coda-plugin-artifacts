// 一眼：一份 .glb、从哪看、哪一刻、指着哪一件哪一点 → 一张带记号和字的图。
import { readGlb } from '../glb.mjs';
import { labelsOf, partOfNode, tableOf } from '../parts.mjs';
import { seenIn } from '../shown.mjs';
import { clipIndex, clipKey, closer, extent, fit, MARGIN } from '../view.mjs';
import { cameraOf, project } from './camera.mjs';
import { captioned } from './caption.mjs';
import { hatch, outline, pin } from './marks.mjs';
import { render } from './render.mjs';
import { itemsOf, load, pose, Unfit } from './scene.mjs';
import { covered, spotAt } from './spot.mjs';

/** 画面（不算底下那条字）多大、每边几倍超采样。 */
export const WIDTH = 1024, HEIGHT = 768;
const OVERSAMPLE = 2;
/** 整个放进画面时四边各留多少。 */
const EDGE = Object.freeze({ top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN });

/** 节点归哪一件，从它自己往上一直到整个模型：['parts/12', 'parts/3', 'model']。 */
function chains(table) {
  const known = new Map();
  return (node) => {
    let chain = known.get(node);
    if (chain) return chain;
    chain = [];
    for (let id = partOfNode(table, node); id !== null;) {
      chain.push(id);
      const { up } = table.get(id);
      id = up === null ? null : `parts/${up}`;
    }
    chain.push('model');
    known.set(node, chain);
    return chain;
  };
}

/**
 * `view`：{ yaw, pitch, dist?, target?, clip?, time?, near?, mark?, spot?, hidden?, solo?, unwritten? }。
 * `hidden`、`solo`（shown.mjs）：看不见的几件不画、不挡东西，取景也不算它们；镜头的尺度照整个模型。
 * 给了 `dist` 和 `target` 照它摆；不给就把 `near` 那件放到跟前，`near` 也没有就整个放进画面。
 * `mark`：描橙框的那一件。`near`、`mark` 是 'parts/<n>'，'model' 和不给一样。
 * `spot`：{ part, point }，批注指着的那一点（那一件自己的坐标），画一颗圆点；落在画面外就不画。
 * `unwritten`：有几处改动还没写进文件，只写在底下那条字里。
 * `bare`：小图用，不接图底那条字，画不准的也不打斜线（没有那条字说不清斜线是什么）。
 * → { width, height, data: RGBA, turn: 实际用的镜头 }。
 */
export async function picture(bytes, view, { tick = async () => {}, width = WIDTH, height = HEIGHT, ss = OVERSAMPLE, bare = false, textureBytes } = {}) {
  const read = readGlb(bytes);
  if (read.problem) throw new Unfit('bad_file', read.problem);
  const table = tableOf(read.json);
  for (const id of [view.near, view.mark, view.spot?.part]) if (id && !table.has(id)) throw new Unfit('bad_file', `文件里没有这一件：${id}`);
  const scene = await load(bytes, read.json, { bin: read.bin, tick: () => tick(0.1), ...(textureBytes && { textureBytes }) });
  const clips = table.get('model').clips, clip = view.clip === undefined ? 0 : clipIndex(clips, view.clip);
  if (clip < 0) throw new Unfit('bad_file', `没有叫「${view.clip}」的动画`);
  await tick(0.2);
  const posed = pose(scene, view.time ?? 0, clip), every = await itemsOf(scene, posed, () => tick(0.25));

  const chainOf = chains(table), seen = seenIn(table, { hidden: view.hidden ?? [], solo: view.solo ?? [] });
  const items = every.filter((it) => seen(chainOf(it.node)[0])), within = (id) => items.filter((it) => chainOf(it.node).includes(id));
  const arrays = (list) => list.map((it) => it.position), big = extent(arrays(every)).radius;
  const how = { yaw: view.yaw, pitch: view.pitch, w: width, h: height, insets: EDGE, big };
  const near = view.near && view.near !== 'model' ? within(view.near) : [];
  const turn = view.dist !== undefined && view.target
    ? { yaw: view.yaw, pitch: view.pitch, dist: view.dist, target: view.target }
    : near.length > 0 ? closer(fit(arrays(near), how), big) : fit(arrays(items), how);
  const camera = cameraOf(turn, { big, aspect: width / height });
  await tick(0.3);

  const made = await render(items, camera, { w: width, h: height, ss, tick: (at) => tick(0.3 + at * 0.6) });
  if (!bare) hatch(made);
  const mark = view.mark && view.mark !== 'model' ? view.mark : null;
  if (mark) {
    const marked = within(mark);
    outline(made, marked, camera, new Set(marked.map((it) => it.node)));
  }
  if (view.spot) {
    const spot = spotAt(items, posed, view.spot, (node) => chainOf(node)[0] === view.spot.part);
    const on = project(camera, spot, width, height);
    if (on) pin(made, on, await covered(items, camera.eye, spot, big, () => tick(0.92)));
  }

  // 几件画不准：只数画面上看得见的，和打了斜线的对得上。
  const unsure = new Set();
  let others = false;
  for (let p = 0; p < made.ids.length; p++) {
    if (!made.inexact[p]) continue;
    const [id] = chainOf(made.ids[p]);
    if (id !== 'model' && table.get(id).lacks.length > 0) unsure.add(id);
    else others = true;
  }
  const reasons = [...new Set([...unsure].flatMap((id) => table.get(id).lacks))];
  await tick(0.95);
  if (bare) return { width, height, data: made.data, turn };
  const done = captioned(made, {
    view: { yaw: turn.yaw, pitch: turn.pitch, ...(clips.length > 0 && { clip: view.clip ?? clipKey(clips, clip), time: view.time ?? 0 }), changed: view.changed },
    marked: mark ? labelsOf(table).get(mark).path : null,
    inexact: unsure.size > 0 || others ? { parts: unsure.size, reasons: unsure.size > 0 ? reasons : table.get('model').lacks } : null,
    hidden: view.hidden?.length,
    solo: view.solo?.length,
    empty: every.length === 0,
    unwritten: view.unwritten,
  });
  return { ...done, turn };
}
