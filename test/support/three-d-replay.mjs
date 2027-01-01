// 撤销跨过换文件的对照：不看编号、不借 carry.mjs，照每个节点身上的记号（extras.tag）记一本流水——
// 人、助手的每一下挪、转、缩、换色是一条，外面换文件变了的也是一条。真退掉的那几条拿掉，从头重放一遍，
// 每个节点该在哪、每一片该是什么样就都有了，再和文件里的比。
// 一条记的是相对上一层的那一下（上一层后来退没退都不碍事）；转和缩绕的是零件身上的那一点，挪回去它跟着走。
import { inverse, times, worlds } from '../../plugin/lib/three-d/parts.mjs';
import { itemsOf, shiftOf, toHex } from '../../plugin/lib/three-d/edit.mjs';

const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const shift = ([x, y, z]) => [...ONE.slice(0, 12), x, y, z, 1];
const at = (m, p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
const bare = (m) => [...m.slice(0, 12), 0, 0, 0, 1];
const turnOf = ({ rotate, scale }) => shiftOf({ rotate: rotate ?? [0, 0, 0], scale: scale ?? 1 }, [0, 0, 0]);
const off = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));

/** 一份描述里带记号的节点：记号 → { parent 往上最近的带记号的（没有是 null）, w 到模型坐标, i 节点号, looks 每一片的样子 }。 */
function seen(json) {
  const up = new Map(), out = new Map(), world = worlds(json);
  json.nodes.forEach((node, i) => node.children?.forEach((child) => up.set(child, i)));
  const tagOf = (i) => json.nodes[i].extras?.tag;
  const live = new Set(json.scenes[json.scene ?? 0].nodes);
  for (const i of live) for (const child of json.nodes[i].children ?? []) live.add(child);
  for (const i of live) {
    if (tagOf(i) === undefined) continue;
    let above = up.get(i);
    while (above !== undefined && tagOf(above) === undefined) above = up.get(above);
    const looks = (json.meshes[json.nodes[i].mesh]?.primitives ?? []).map((one) => {
      const { pbrMetallicRoughness: pbr = {} } = json.materials?.[one.material] ?? {};
      return { color: toHex(pbr.baseColorFactor ?? [1, 1, 1]), rough: pbr.roughnessFactor ?? 1, metal: pbr.metallicFactor ?? 1, plain: `${pbr.baseColorTexture?.index ?? ''} ${one.attributes.COLOR_0 ?? ''}` };
    });
    out.set(tagOf(i), { parent: above === undefined ? null : tagOf(above), w: world.get(i), i, skinned: json.nodes[i].skin !== undefined, looks });
  }
  return out;
}

export function replay(first) {
  const log = [];
  let base = null, json = null; // 换进来的那份里看到的；base.whole：那一刻整个模型挪成了什么样

  /** 流水从头放一遍 → { whole, nodes: 记号 → { parent, l }, looks: 记号 → 每一片 }。 */
  function run() {
    const state = { whole: ONE, nodes: new Map(), looks: new Map() };
    for (const one of log) {
      if (one.off) continue;
      if (one.kind === 'swap') {
        for (const tag of one.gone) { state.nodes.delete(tag); state.looks.delete(tag); }
        for (const [tag, node] of one.nodes) state.nodes.set(tag, node);
        for (const [tag, k, field, v] of one.looks) {
          if (k === null) state.looks.set(tag, structuredClone(v));
          else state.looks.get(tag)[k][field] = v;
        }
      } else if (one.kind === 'paint') {
        for (const [tag, k, field, v] of one.looks) state.looks.get(tag)[k][field] = v;
      } else if (one.whole) state.whole = times(one.by(state.whole), state.whole);
      else {
        const step = one.by(state.nodes.get(one.tags[0])?.l);
        for (const tag of one.tags) {
          const node = state.nodes.get(tag);
          state.nodes.set(tag, { ...node, l: times(step, node.l) });
        }
      }
    }
    return state;
  }

  /**
   * 换进来一份。`prev`：换之前的那份文件（打开时没有）。摆法变没变和它比，不和流水放出来的比：
   * 写进文件的角度只留三位小数，撤销换算过的和流水差着零头；当成「外面挪了它」记一条绝对的摆法，会盖住后面重做回来的那一下。
   */
  function swapped(next, prev) {
    json = next;
    const now = seen(json), old = prev && seen(prev), state = run();
    /** 相对上一层的那一下。 */
    const local = (all, { parent, w }) => times(inverse(parent === null ? state.whole : all.get(parent).w), w);
    const one = { kind: 'swap', gone: [...state.nodes.keys()].filter((tag) => !now.has(tag)), nodes: [], looks: [] };
    for (const [tag, { parent, w, looks }] of now) {
      const l = local(now, { parent, w }), had = old?.get(tag), was = state.looks.get(tag);
      if (!had || had.parent !== parent || off(local(old, had), l) > 1e-5 * Math.max(1, ...l.map(Math.abs))) one.nodes.push([tag, { parent, l }]);
      if (!was || was.length !== looks.length) one.looks.push([tag, null, null, looks]);
      else looks.forEach((look, k) => { for (const field of Object.keys(look)) if (look[field] !== was[k][field]) one.looks.push([tag, k, field, look[field]]); });
    }
    log.push(one);
    base = { seen: now, whole: state.whole };
  }
  swapped(first);

  /** 一件最上面的几个带记号的节点。 */
  const topsOf = (path, data) => {
    if (path === 'model') return [];
    const own = new Set(data.nodes.map((i) => json.nodes[i].extras?.tag).filter((tag) => tag !== undefined && base.seen.has(tag)));
    return [...own].filter((tag) => !own.has(base.seen.get(tag).parent)).sort();
  };
  return {
    swapped,
    topsOf,
    /** 一份文档从 `had` 改成 `has`，文件从 `a` 成了 `b`：一项一条。→ [一条]。 */
    did(path, had, has, a, b) {
      const [x, y] = [itemsOf(had), itemsOf(has)], out = [], tags = topsOf(path, has);
      const frame = path === 'model' ? ONE : ((parent) => (parent === null ? base.whole : base.seen.get(parent).w))(base.seen.get(tags[0])?.parent ?? null);
      const back = inverse(frame), pivot = [0, 1, 2].map((k) => has.box.center[k] + (had.move?.[k] ?? 0));
      let going = pivot;
      for (const [item, v] of y) {
        if (item === '' || off([x.get(item)].flat().map((one) => (typeof one === 'number' ? one : 0)), [v].flat().map((one) => (typeof one === 'number' ? one : 0))) === 0 && typeof v === 'number') continue;
        if (typeof v !== 'number' && JSON.stringify(x.get(item)) === JSON.stringify(v)) continue;
        const [head, k, field] = item.split('.');
        let one;
        if (head === 'paint') {
          const [p, q] = [seen(a), seen(b)];
          const looks = [...q].flatMap(([tag, { i, looks: now }]) => (!has.nodes || has.nodes.includes(i) ? now.flatMap((look, n) => (look[field] === p.get(tag).looks[n][field] ? [] : [[tag, n, field, look[field]]])) : []));
          one = { kind: 'paint', looks, path, item };
        } else {
          let by;
          if (head === 'move') {
            const delta = [0, 0, 0];
            delta[k] = v - x.get(item);
            by = () => times(times(back, shift(delta)), frame);
            going = going.map((n, m) => n + delta[m]);
          } else {
            const turn = head === 'rotate' ? times(turnOf({ rotate: v }), inverse(turnOf({ rotate: x.get(item) }))) : turnOf({ scale: v / x.get(item) });
            const round = bare(times(times(back, turn), frame)), here = at(back, going);
            const state = run(), held = at(inverse(path === 'model' ? state.whole : state.nodes.get(tags[0]).l), here); // 绕的那一点钉在零件身上
            by = (l) => { const p = at(l, held); return times(times(shift(p), round), shift(p.map((n) => -n))); };
          }
          one = { kind: 'put', whole: path === 'model', tags, by, path, item };
        }
        one.on = json; // 照哪份原件改的
        log.push(one);
        out.push(one);
      }
      return out;
    },
    /** 文件里的和流水放出来的对不上的第一处，说成字；都对上是 null。`size`：模型的对角线，挪多少是照它归的步长。 */
    wrong(now, size) {
      const state = run(), real = seen(now), done = new Map();
      const world = (tag) => {
        if (tag === null) return state.whole;
        if (!done.has(tag)) { const { parent, l } = state.nodes.get(tag); done.set(tag, times(world(parent), l)); }
        return done.get(tag);
      };
      if (String([...real.keys()].sort()) !== String([...state.nodes.keys()].sort())) return '节点多了或少了';
      for (const [tag, { w, looks, skinned }] of real) {
        if (!skinned && off(world(tag), w) > 1e-4 * size) return `节点 ${tag} 在 ${w.map((v) => +v.toFixed(4))}，该在 ${world(tag).map((v) => +v.toFixed(4))}`;
        if (JSON.stringify(looks) !== JSON.stringify(state.looks.get(tag))) return `节点 ${tag} 是 ${JSON.stringify(looks)}，该是 ${JSON.stringify(state.looks.get(tag))}`;
      }
      return null;
    },
  };
}
