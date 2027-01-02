// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一份打开了的模型：three 的对象树，和零件表对上。哪些算一件、叫什么全照表（`lib/three-d/parts.mjs`），这里只问「这片网格归哪个节点、那个节点归哪一件」。
 *
 * 一点记成那一件自己的坐标（见 `lib/three-d/README.md`「批注里的位置」）：平常的件是节点的局部坐标；带骨骼的是网格没摆姿势时的坐标，画的时候跟着最近的那几个顶点走。
 */
import { newWorn, type Edits, type Piece } from './worn.ts';
import { MODEL, modelOf, type ModelCode, type ModelData, type PartData, type Table } from './host.ts';
import type { Clip, Gltf, Hit, Libs, Manager, Mesh, Action, Mixer, Obj, Renderer, Texture, Three, Vec3 } from './three.ts';

export type Point = [number, number, number];
/** 说的是哪一件的哪一点。 */
export interface Spot { part: string; point: Point; normal?: Point }
/** 记下来的一处说了什么：哪一件，带没带点。 */
export interface Recorded { part: string; point?: Point }

export interface Part {
  /** 文档路径：`parts/<节点号>`；整个模型是 `model`。 */
  id: string;
  up: Part | null;
  label: string;
  path: string;
  lacks: readonly string[];
  obj: Obj;
  /** 它自己的几片；连下面各件的一起是 `all`。 */
  own: readonly Mesh[];
  all: readonly Mesh[];
}

export interface World {
  /** 现在什么样：改动合在里头。 */
  readonly table: Table;
  /** 照这一份原件自己认的，没有改动：挪、转、改大小的数都照它算（`placeIn`、`dragged` 要的就是它加上改动）。 */
  readonly facts: Table;
  /** 原件里描述场景的那一段。 */
  readonly json: unknown;
  readonly model: ModelData;
  readonly root: Obj;
  readonly top: Part;
  readonly clips: readonly Clip[];
  part(id: string): Part | null;
  /** 有自己几片的那些件：数「有几件画不准」用。 */
  readonly leaves: readonly Part[];
  partOf(mesh: Mesh): Part;
  /** 这一件最靠外的那些点此刻在哪：量屏幕上多大、看全部要离多远。藏着的几片不算，`all` 连它们也算。 */
  points(part: Part, all?: boolean): Vec3[];
  hits(from: { intersectObjects(list: readonly Obj[], deep: boolean): Hit[] }): Hit[];
  /** 点中的地方写成 `part` 自己的坐标。 */
  spot(part: Part, hit: Hit): Spot;
  /** 那一点此刻在哪；那一件不在这一版里是 `null`。 */
  at(spot: Spot): Vec3 | null;
  /** 那一点此刻朝哪。 */
  facing(spot: Spot): Vec3 | null;
  /** 换成这张表的样子，穿上这些改动。放不回文件的抛，画面不动。 */
  wear(table: Table, edits: Edits): void;
  /** 这一件的上面此刻比原件静止时多出来的摆法，模型坐标里的十六个数。单挪不了的抛。 */
  above(part: string): number[];
  /**
   * 这几件此刻的中心，模型坐标里：各件静止时的中心过一遍它此刻的摆法，几件的取正中间。手柄、「位置」、转和缩绕着的点都是它，别处不另算。
   * 不用外框的中心：框是估的，转一下就跑。
   */
  center(parts: readonly string[]): Point;
  /** 这一件（连底下的、藏着的几片）此刻最低的那一点有多高，模型坐标里；没有网格可量是 `null`。一个顶点一个顶点量，不用估的外框。 */
  lowest(part: string): number | null;
  /** 每一件自己的网格最靠外的那些点，照原件静止、没带改动的样子（模型坐标）。头一次问才量，之后是同一份。 */
  outlines(): Record<string, number[]>;
  /** 这几件用着的料，另外还有几件也在用。 */
  sharers(parts: readonly string[]): number;
  /** 那一点落在哪一件的网格上（离它最近的那一片归谁），一处只找一回；没带点、那一件不在这一版里是 `null`。 */
  landing(said: Recorded): string | null;
  /** 放哪一段。 */
  choose(clip: number): void;
  /** 摆成这一段的这一刻。 */
  pose(time: number): void;
  /** 显卡里的先放掉，再画时自己传回去。 */
  rest(): void;
  stop(): void;
}

/** 二十六个方向：每片网格留这几个方向上最靠外的点。 */
const DIRECTIONS: Point[] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRECTIONS.push([x, y, z]);
/** 挑最靠外的点时，全部网格一共看多少个顶点。 */
const LOOKED = 4e5;

const isMesh = (one: Obj): one is Mesh => one.isMesh === true;
const materialsOf = (mesh: Mesh): import('./three.ts').Material[] => [mesh.material].flat();
const isTexture = (value: unknown): value is Texture => (value as Texture | null)?.isTexture === true;
/** 会自己变形的：点跟着顶点走，不能一次算好。 */
const bends = (mesh: Mesh): boolean => mesh.isSkinnedMesh === true || (mesh.morphTargetInfluences?.length ?? 0) > 0;

export function newWorld(T: Three, code: ModelCode, first: Table, gltf: Gltf, read: { json: unknown; bin: unknown }): World {
  let table = first;
  const root = gltf.scene;
  // 文件里带的灯不照：两边画的都只有那一盏加天地光。不拆下来，动画里可能有它的轨。
  root.traverse((one) => {
    if (one.isLight) one.layers.mask = 0;
  });
  root.updateMatrixWorld(true);

  /* ---- 和表对上 ---- */

  const names = code.parts.labelsOf(table);
  const make = (id: string, obj: Obj, up: Part | null): Part => ({ id, obj, up, ...(names.get(id) ?? { label: id, path: id }), lacks: (table.get(id) as PartData).lacks, own: [], all: [] });
  const top = make(MODEL, root, null);
  const all = new Map<string, Part>([[MODEL, top]]);
  const nodes = new Map<number, Obj>();
  root.traverse((one) => {
    const node = gltf.parser.associations.get(one)?.nodes;
    if (node !== undefined && !nodes.has(node)) nodes.set(node, one);
  });
  const partAt = (id: string): Part => {
    const had = all.get(id);
    if (had) return had;
    const { up } = table.get(id) as PartData;
    const part = make(id, nodes.get(Number(id.slice('parts/'.length))) ?? root, up === null ? top : partAt(`parts/${up}`));
    all.set(id, part);
    return part;
  };
  for (const id of table.keys()) if (id !== MODEL) partAt(id);
  const owner = new Map<number, Part>();
  const partOfNode = (node: number): Part => {
    const known = owner.get(node);
    if (known) return known;
    const id = code.parts.partOfNode(table, node);
    const part = id === null ? top : all.get(id)!;
    owner.set(node, part);
    return part;
  };
  const meshes: Mesh[] = [];
  const owners = new Map<Obj, Part>();
  root.traverse((one) => {
    if (!isMesh(one)) return;
    let at: Obj | null = one;
    while (at && gltf.parser.associations.get(at)?.nodes === undefined) at = at.parent;
    const part = at ? partOfNode(gltf.parser.associations.get(at)!.nodes!) : top;
    meshes.push(one);
    owners.set(one, part);
    (part.own as Mesh[]).push(one);
    for (let up: Part | null = part; up; up = up.up) (up.all as Mesh[]).push(one);
    if (bends(one)) one.frustumCulled = false; // 外框是没摆姿势时的，挡不准
  });

  /* ---- 改动 ---- */

  const facts = code.edit.factsOf(read.json, { src: modelOf(first).src, bin: read.bin });
  let units: ReturnType<ModelCode['edit']['unitsIn']> | null = null;
  const pieces = new Map<string, readonly Piece[]>();
  /** 一件自己的几片各是第几种料：次序问 `edit.mjs`，和写进文件的是同一份。 */
  function piecesOf(id: string): readonly Piece[] {
    let made = pieces.get(id);
    if (made) return made;
    units ??= code.edit.unitsIn(read.json);
    const slots = code.edit.slotsOf(units.get(id)!.unit);
    const json = read.json as { nodes: { mesh?: number }[]; meshes: { primitives: { material?: number }[] }[] };
    const { associations } = gltf.parser;
    made = all.get(id)!.own.map((mesh) => {
      let at: Obj = mesh;
      while (associations.get(at)?.nodes === undefined) at = at.parent!;
      const { primitives } = json.meshes[json.nodes[associations.get(at)!.nodes!]!.mesh!]!;
      // 一份摆多处的那种，载入器没记是第几个图元：照它在那个节点底下排第几。
      const nth = associations.get(mesh)?.primitives ?? (at === mesh ? 0 : at.children.filter(isMesh).indexOf(mesh));
      return { mesh, slot: slots.indexOf(primitives[nth]?.material ?? -1) };
    });
    pieces.set(id, made);
    return made;
  }
  const worn = newWorn(T, { code, json: read.json, facts, gltf, nodes, pieces: piecesOf, meshes: (id) => all.get(id)!.all });

  /* ---- 最靠外的点 ---- */

  const placed = new T.Matrix4();
  const far = new Map<Mesh, (number | Vec3)[]>();
  const each = LOOKED / Math.max(1, meshes.length);
  for (const mesh of meshes) {
    const at = mesh.geometry.attributes.position;
    if (!at) continue;
    const best: [number, number | Vec3 | null][] = DIRECTIONS.map(() => [-Infinity, null]);
    const copies = mesh.isInstancedMesh ? mesh.count : 1;
    const step = Math.max(1, Math.ceil((at.count * copies) / Math.min(6000, Math.max(60, each))));
    const v = new T.Vector3();
    const loose = bends(mesh);
    for (let copy = 0, n = 0; copy < copies; copy += 1) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(copy, placed);
      for (n = mesh.isInstancedMesh ? copy % Math.min(step, at.count) : 0; n < at.count; n += step) {
        v.fromBufferAttribute(at, n);
        if (mesh.isInstancedMesh) v.applyMatrix4(placed);
        DIRECTIONS.forEach(([x, y, z], k) => {
          const reach = v.x * x + v.y * y + v.z * z;
          if (reach > best[k]![0]) best[k] = [reach, loose ? n : v.clone()];
        });
      }
    }
    far.set(mesh, [...new Set(best.map((one) => one[1]).filter((one) => one !== null))]);
  }
  const outward = (mesh: Mesh): Vec3[] => (far.get(mesh) ?? []).map((p) => (typeof p === 'number' ? mesh.localToWorld(mesh.getVertexPosition(p, new T.Vector3())) : p.clone().applyMatrix4(mesh.matrixWorld)));

  /* ---- 最低的那一点 ---- */

  /** 每片网格真用到的顶点：几片共用一份顶点数据、各取各的，别人那些不算。 */
  const used = new Map<Mesh, readonly number[]>();
  let outlined: Record<string, number[]> | null = null;
  function usedBy(mesh: Mesh): readonly number[] {
    let list = used.get(mesh);
    if (list) return list;
    const { index, attributes } = mesh.geometry;
    const count = attributes.position?.count ?? 0;
    const seen = new Uint8Array(count);
    for (let n = 0; index && n < index.count; n += 1) seen[index.getX(n)] = 1;
    list = Array.from({ length: count }, (_, n) => n).filter((n) => !index || seen[n] === 1);
    used.set(mesh, list);
    return list;
  }
  /** 朝上的高只看摆法的第二行：它的朝向没变，最低的还是那一点，挪、改大小不重算。会自己变形的另外认「摆过几回」。 */
  const lows = new Map<Mesh, { of: string; low: number }>();
  let stance = 0;
  function lowOf(mesh: Mesh): number {
    const e = mesh.matrixWorld.elements;
    const long = Math.hypot(e[1]!, e[5]!, e[9]!);
    if (long === 0) return e[13]!;
    const [a, b, c] = [e[1]! / long, e[5]! / long, e[9]! / long];
    const loose = bends(mesh);
    const of = `${a.toFixed(9)} ${b.toFixed(9)} ${c.toFixed(9)}${loose ? ` ${stance}` : ''}`;
    let known = lows.get(mesh);
    if (known?.of !== of) {
      const at = mesh.geometry.attributes.position!;
      const v = new T.Vector3();
      let low = Infinity;
      for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy += 1) {
        if (mesh.isInstancedMesh) mesh.getMatrixAt(copy, placed);
        for (const n of usedBy(mesh)) {
          if (loose) mesh.getVertexPosition(n, v);
          else v.fromBufferAttribute(at, n);
          if (mesh.isInstancedMesh) v.applyMatrix4(placed);
          const y = a * v.x + b * v.y + c * v.z;
          if (y < low) low = y;
        }
      }
      known = { of, low };
      lows.set(mesh, known);
    }
    return known.low * long + e[13]!;
  }

  /* ---- 一点 ---- */

  type Corner = readonly [mesh: Mesh, corners: readonly [number, number, number], weights: Vec3];
  const rounded = (v: Vec3): Point => code.view.readPoint(code.view.writePoint(v.toArray()).slice(1, -1))!;
  const short = (v: Vec3): Point => v.toArray().map((n) => Math.round(n * 1000) / 1000 + 0) as Point;
  const raw = (mesh: Mesh, n: number): Vec3 => new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position!, n);
  const mix = (corners: readonly Vec3[], weights: Vec3): Vec3 => corners.reduce((sum, corner, n) => sum.addScaledVector(corner, [weights.x, weights.y, weights.z][n]!), new T.Vector3());
  const across = ([a, b, c]: readonly Vec3[]): Vec3 => {
    const [u, v] = [b!.clone().sub(a!), c!.clone().sub(a!)];
    return new T.Vector3(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x).normalize();
  };
  const skinned = (part: Part): Mesh[] => part.own.filter((mesh) => mesh.isSkinnedMesh);
  /** 离这三个数最近的那个三角，和落在它里头的哪儿。面大的模型，最近的顶点不一定是那一片的，所以一片片量。 */
  const stuck = new Map<string, Corner | null>();
  function corner({ part, point }: Spot): Corner | null {
    const key = `${part}${point.join()}`;
    const known = stuck.get(key);
    if (known !== undefined) return known;
    const p = new T.Vector3(...point);
    const face = new T.Triangle();
    const on = new T.Vector3();
    let best: { mesh: Mesh; corners: readonly [number, number, number]; at: Vec3; away: number } | null = null;
    for (const mesh of skinned(all.get(part)!)) {
      const { index, attributes } = mesh.geometry;
      const at = attributes.position!;
      const count = index?.count ?? at.count;
      const vertex = (n: number): number => index?.getX(n) ?? n;
      for (let n = 0; n + 2 < count; n += 3) {
        const corners = [vertex(n), vertex(n + 1), vertex(n + 2)] as const;
        face.a.fromBufferAttribute(at, corners[0]);
        face.b.fromBufferAttribute(at, corners[1]);
        face.c.fromBufferAttribute(at, corners[2]);
        const away = face.closestPointToPoint(p, on).distanceToSquared(p);
        if (!best || away < best.away) best = { mesh, corners, at: on.clone(), away };
      }
    }
    let found: Corner | null = null;
    if (best) {
      const { mesh, corners, at } = best;
      const [a, b, c] = corners.map((n) => raw(mesh, n));
      found = [mesh, corners, T.Triangle.getBarycoord(at, a!, b!, c!, new T.Vector3()) ?? new T.Vector3(1, 0, 0)]; // 压扁成一条的三角算不出，跟着头一个角
    }
    if (stuck.size > 2000) stuck.clear();
    stuck.set(key, found);
    return found;
  }
  /** 件自己坐标里的一点此刻在哪。说在整个模型上的记的是原件里的坐标，另跟着整个模型挪。 */
  function standing(part: Part, point: Point): Vec3 {
    const at = new T.Vector3(...point);
    const whole = part === top ? worn.whole() : null;
    return part.obj.localToWorld(whole ? at.applyMatrix4(whole) : at);
  }
  /** 说在整个模型上的朝向跟着整个模型转。 */
  const turned = (part: Part, way: Vec3): Vec3 => {
    const whole = part === top ? worn.whole() : null;
    return whole ? way.transformDirection(whole) : way;
  };
  const posed = ([mesh, corners]: Corner): Vec3[] => corners.map((n) => mesh.localToWorld(mesh.getVertexPosition(n, new T.Vector3())));

  /* ---- 一点落在哪一片 ---- */

  const landed = new Map<string, string>();
  const landingKey = (part: string, point: Point): string => `${part} ${point.join()}`;
  /** 这几片里离 `p`（世界坐标）最近的那一片。 */
  function closest(among: readonly Mesh[], p: Vec3): Mesh | null {
    const face = new T.Triangle();
    const on = new T.Vector3();
    let best: Mesh | null = null;
    let away = Infinity;
    for (const mesh of among) {
      const { index, attributes } = mesh.geometry;
      const vertices = attributes.position?.count ?? 0;
      const count = index?.count ?? vertices;
      for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy += 1) {
        if (mesh.isInstancedMesh) mesh.getMatrixAt(copy, placed);
        const at = Array.from({ length: vertices }, (_, n) => {
          const v = mesh.getVertexPosition(n, new T.Vector3());
          if (mesh.isInstancedMesh) v.applyMatrix4(placed);
          return v.applyMatrix4(mesh.matrixWorld);
        });
        for (let n = 0; n + 2 < count; n += 3) {
          face.a.copy(at[index?.getX(n) ?? n]!);
          face.b.copy(at[index?.getX(n + 1) ?? n + 1]!);
          face.c.copy(at[index?.getX(n + 2) ?? n + 2]!);
          const far = face.closestPointToPoint(p, on).distanceToSquared(p);
          if (far < away) [best, away] = [mesh, far];
        }
      }
    }
    return best;
  }
  function landing({ part: id, point }: Recorded): string | null {
    const part = all.get(id);
    if (!part || !point) return null;
    const known = landed.get(landingKey(id, point));
    if (known !== undefined) return known;
    const among = new Set(part.all.map((mesh) => owners.get(mesh)!));
    let on = part;
    if (among.size === 1) on = [...among][0]!;
    // 带骨骼的件，点记的是它自己网格没摆姿势时的坐标（`corner` 一样），就是它自己。
    else if (among.size > 1 && skinned(part).length === 0) {
      const mesh = closest(part.all, standing(part, point));
      if (mesh) on = owners.get(mesh)!;
    }
    landed.set(landingKey(id, point), on.id);
    return on.id;
  }

  /* ---- 动画 ---- */

  let action: Action | null = null;
  const mixer: Mixer | null = gltf.animations.length > 0 ? new T.AnimationMixer(root) : null;
  function settle(): void {
    stance += 1;
    root.updateMatrixWorld(true);
    // 点中没有先看外框，姿势变了要重算。
    for (const mesh of meshes) if (mesh.isSkinnedMesh) mesh.boundingSphere = mesh.boundingBox = null;
  }
  const textures = new Set<Texture>();
  for (const mesh of meshes) for (const material of materialsOf(mesh)) for (const value of Object.values(material)) if (isTexture(value)) textures.add(value);
  function rest(): void {
    root.traverse((one) => {
      if (!('geometry' in one)) return;
      const drawn = one as Mesh;
      drawn.geometry.dispose();
      for (const material of materialsOf(drawn)) material.dispose();
      drawn.skeleton?.dispose();
      if (drawn.isInstancedMesh) drawn.dispose?.();
    });
    for (const texture of textures) texture.dispose();
    for (const material of worn.materials()) material.dispose();
  }

  return {
    get table() {
      return table;
    },
    facts, json: read.json, get model() {
      return modelOf(table);
    },
    root, top, clips: gltf.animations, rest,
    leaves: [...all.values()].filter((part) => part.own.length > 0),
    part: (id) => all.get(id) ?? null,
    partOf: (mesh) => owners.get(mesh) ?? top,
    landing,
    points: (part, all = false) => part.all.filter((mesh) => all || mesh.layers.mask !== 0).flatMap(outward),
    wear(next, edits) {
      worn.put(edits);
      table = next;
      settle();
    },
    above: (part) => [...worn.above(part).elements],
    center(parts) {
      return code.edit.middleOf(facts, parts, (part) => worn.since(part).elements) as Point;
    },
    sharers(parts) {
      units ??= code.edit.unitsIn(read.json);
      const slotsOf = (id: string): number[] => code.edit.slotsOf(units!.get(id)!.unit).filter((slot) => slot >= 0);
      const mine = new Set(parts.flatMap(slotsOf));
      return [...units.keys()].filter((id) => !parts.includes(id) && slotsOf(id).some((slot) => mine.has(slot))).length;
    },
    outlines() {
      if (outlined) return outlined;
      outlined = {};
      const at = new T.Matrix4(), v = new T.Vector3(), sum = new T.Vector3();
      for (const [id, part] of all) {
        if (part.own.length === 0) continue;
        const shape = code.extent.outliner();
        for (const mesh of part.own) {
          const { index, attributes: { position } } = mesh.geometry;
          if (!position) continue;
          const skin = (mesh.isSkinnedMesh && mesh.skeleton) || null;
          // 连着骨骼的不跟节点走：照静止时的骨头摆。
          const bones = skin?.bones.map((bone, n) => worn.still(bone).clone().multiply(skin.boneInverses[n]!));
          const points = new Float64Array(position.count * 3);
          for (let n = 0; n < position.count; n += 1) {
            v.fromBufferAttribute(position, n);
            if (bones) {
              v.applyMatrix4(mesh.bindMatrix!);
              sum.set(0, 0, 0);
              const { skinIndex, skinWeight } = mesh.geometry.attributes;
              for (let k = 0; k < 4; k += 1) {
                const weight = skinWeight!.getComponent(n, k);
                if (weight !== 0) sum.addScaledVector(v.clone().applyMatrix4(bones[skinIndex!.getComponent(n, k)]!), weight);
              }
              v.copy(sum);
            }
            v.toArray(points, n * 3);
          }
          for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy += 1) {
            const to = worn.still(mesh).clone();
            if (mesh.isInstancedMesh) {
              mesh.getMatrixAt(copy, at);
              to.multiply(at);
            }
            shape.add(points, index ? (index.array as ArrayLike<number>) : null, bones ? null : [...to.elements]);
          }
        }
        const points = shape.points();
        if (points) outlined[id] = points;
      }
      return outlined;
    },
    lowest(part) {
      let low = Infinity;
      for (const mesh of all.get(part)?.all ?? []) if (mesh.geometry.attributes.position) low = Math.min(low, lowOf(mesh));
      return Number.isFinite(low) ? low : null;
    },
    hits: (ray) => ray.intersectObjects(meshes, false),
    spot(part, { object: mesh, point, face, instanceId }) {
      // 打中的是哪一片这里知道，不用事后再找。
      const noted = (spot: Spot): Spot => {
        landed.set(landingKey(spot.part, spot.point), (owners.get(mesh) ?? part).id);
        return spot;
      };
      if (mesh.isSkinnedMesh && face && skinned(part).includes(mesh)) {
        const corners = [face.a, face.b, face.c] as const;
        const now = corners.map((n) => mesh.localToWorld(mesh.getVertexPosition(n, new T.Vector3())));
        const weights = T.Triangle.getBarycoord(point, now[0]!, now[1]!, now[2]!, new T.Vector3()) ?? new T.Vector3(1, 0, 0);
        const still = corners.map((n) => raw(mesh, n));
        return noted({ part: part.id, point: rounded(mix(still, weights)), normal: short(across(still)) });
      }
      // 说在整个模型上的，记的是原件里的坐标：整个模型挪过的先换回去。
      const still = part === top ? worn.whole()?.clone().invert() ?? null : null;
      const normal = face?.normal.clone();
      if (normal && mesh.isInstancedMesh && instanceId !== undefined) {
        mesh.getMatrixAt(instanceId, placed);
        normal.transformDirection(placed);
      }
      normal?.transformDirection(mesh.matrixWorld).transformDirection(part.obj.matrixWorld.clone().invert());
      const at = part.obj.worldToLocal(point.clone());
      if (still) [at.applyMatrix4(still), normal?.transformDirection(still)];
      return noted({ part: part.id, point: rounded(at), ...(normal ? { normal: short(normal) } : {}) });
    },
    at(spot) {
      const part = all.get(spot.part);
      // 只说了是哪一件、还没地方定点的（remarks.ts 的 pinned）：没有那一点可画。
      if (!part || !spot.point) return null;
      const on = skinned(part).length > 0 ? corner(spot) : null;
      if (on) return mix(posed(on), on[2]);
      return standing(part, spot.point);
    },
    facing(spot) {
      const part = all.get(spot.part);
      if (!part) return null;
      const on = skinned(part).length > 0 ? corner(spot) : null;
      const way = on ? across(posed(on)) : spot.normal && turned(part, new T.Vector3(...spot.normal)).transformDirection(part.obj.matrixWorld);
      return way && way.lengthSq() > 0.5 ? way : null;
    },
    choose(clip) {
      if (!mixer || !gltf.animations[clip]) return;
      mixer.stopAllAction();
      action = mixer.clipAction(gltf.animations[clip]).reset().play();
    },
    pose(time) {
      if (mixer && action) {
        action.time = time;
        mixer.update(0);
      }
      settle();
    },
    stop() {
      rest();
      mixer?.stopAllAction();
      mixer?.uncacheRoot(root);
      for (const { source } of textures) source.data?.close?.();
      stuck.clear();
      landed.clear();
    },
  };
}

/* ---- 从字节到对象树 ---- */

/** 三个载入器，一页一套：几何、花纹的解码器用到才取，起了几个后台线程就收几个。 */
export interface Loading {
  parse(bytes: ArrayBuffer): Promise<Gltf>;
  stop(): void;
}

/** 花纹长边超过 `most` 的缩到它以内。压着的那种丢掉最细的几级。 */
async function shrink(gltf: Gltf, most: number): Promise<void> {
  const seen = new Set<object>();
  const jobs: Promise<void>[] = [];
  gltf.scene.traverse((one) => {
    if (!isMesh(one)) return;
    for (const material of materialsOf(one)) for (const value of Object.values(material)) {
      if (!isTexture(value) || seen.has(value)) continue;
      seen.add(value);
      if (value.isCompressedTexture) {
        while (value.mipmaps.length > 1 && Math.max(value.mipmaps[0]!.width, value.mipmaps[0]!.height) > most) value.mipmaps.shift();
        const [first] = value.mipmaps;
        if (first && !seen.has(value.source)) value.image = { ...value.image, width: first.width, height: first.height };
        seen.add(value.source);
        continue;
      }
      const { source } = value;
      const { width = 0, height = 0 } = source.data ?? {};
      const by = most / Math.max(width, height);
      if (seen.has(source) || !(by < 1)) continue;
      seen.add(source);
      jobs.push(createImageBitmap(source.data as ImageBitmap, { resizeWidth: Math.max(1, Math.round(width * by)), resizeHeight: Math.max(1, Math.round(height * by)), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then((small) => {
        source.data!.close?.();
        source.data = small;
        source.needsUpdate = true;
      }));
    }
  });
  await Promise.all(jobs);
}

export function newLoading({ three: T, GLTFLoader, DRACOLoader, DRACO_GLTF_CONFIG, KTX2Loader, MeshoptDecoder }: Libs, gl: Renderer, { most }: { most: number | null }): Loading {
  const draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG);
  const ktx = new KTX2Loader().detectSupport(gl);
  /** 文件里指着外面的一律不取：打开一份模型不往别处要东西。 */
  const manager: Manager = new T.LoadingManager();
  manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'));
  return {
    async parse(bytes) {
      const gltf = await new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
      if (most !== null) await shrink(gltf, most);
      return gltf;
    },
    stop() {
      draco.dispose();
      ktx.dispose();
    },
  };
}
