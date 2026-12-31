// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一份打开了的模型：three 的对象树，和零件表对上。哪些算一件、叫什么全照表（`lib/three-d/parts.mjs`），这里只问「这片网格归哪个节点、那个节点归哪一件」。
 *
 * 一点记成那一件自己的坐标（见 `lib/three-d/README.md`「批注里的位置」）：平常的件是节点的局部坐标；带骨骼的是网格没摆姿势时的坐标，画的时候跟着最近的那几个顶点走。
 */
import { MODEL, modelOf, type ModelCode, type ModelData, type PartData, type Table } from './host.ts';
import type { Clip, Gltf, Hit, Libs, Manager, Mesh, Mixer, Obj, Renderer, Texture, Three, Vec3 } from './three.ts';

export type Point = [number, number, number];
/** 说的是哪一件的哪一点。 */
export interface Spot { part: string; point: Point; normal?: Point }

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
  readonly table: Table;
  readonly model: ModelData;
  readonly root: Obj;
  readonly top: Part;
  readonly clips: readonly Clip[];
  part(id: string): Part | null;
  /** 有自己几片的那些件：数「有几件画不准」用。 */
  readonly leaves: readonly Part[];
  partOf(mesh: Mesh): Part;
  /** 这一件最靠外的那些点此刻在哪：量屏幕上多大、看全部要离多远。 */
  points(part: Part): Vec3[];
  hits(from: { intersectObjects(list: readonly Obj[], deep: boolean): Hit[] }): Hit[];
  /** 点中的地方写成 `part` 自己的坐标。 */
  spot(part: Part, hit: Hit): Spot;
  /** 那一点此刻在哪；那一件不在这一版里是 `null`。 */
  at(spot: Spot): Vec3 | null;
  /** 那一点此刻朝哪。 */
  facing(spot: Spot): Vec3 | null;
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

export function newWorld(T: Three, code: ModelCode, table: Table, gltf: Gltf): World {
  const root = gltf.scene;
  const lights: Obj[] = [];
  root.traverse((one) => {
    if (one.isLight) lights.push(one);
  });
  for (const light of lights) light.removeFromParent();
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
  /** 三个数最近的那个三角：先找最近的顶点，再在挨着它的几片里挑这一点落得最里面的。 */
  const stuck = new Map<string, Corner | null>();
  function corner({ part, point }: Spot): Corner | null {
    const key = `${part}${point.join()}`;
    const known = stuck.get(key);
    if (known !== undefined) return known;
    const p = new T.Vector3(...point);
    const v = new T.Vector3();
    let near: { mesh: Mesh; n: number; far: number } | null = null;
    for (const mesh of skinned(all.get(part)!)) {
      const at = mesh.geometry.attributes.position!;
      for (let n = 0; n < at.count; n += 1) {
        const away = v.fromBufferAttribute(at, n).distanceToSquared(p);
        if (!near || away < near.far) near = { mesh, n, far: away };
      }
    }
    let found: Corner | null = null;
    if (near) {
      const { mesh, n: nearest } = near;
      const { index, attributes } = mesh.geometry;
      const spot = raw(mesh, nearest);
      const count = index?.count ?? attributes.position!.count;
      const vertex = (n: number): number => index?.getX(n) ?? n;
      let miss = Infinity;
      for (let n = 0; n + 2 < count; n += 3) {
        const corners = [vertex(n), vertex(n + 1), vertex(n + 2)] as const;
        if (!corners.some((one) => one === nearest || v.fromBufferAttribute(attributes.position!, one).distanceToSquared(spot) === 0)) continue;
        const at = corners.map((one) => raw(mesh, one));
        const weights = T.Triangle.getBarycoord(p, at[0]!, at[1]!, at[2]!, new T.Vector3());
        if (!weights) continue;
        const off = Math.max(0, -Math.min(weights.x, weights.y, weights.z)) + mix(at, weights).distanceTo(p) / (at[0]!.distanceTo(at[1]!) + 1e-9);
        if (off < miss) [miss, found] = [off, [mesh, corners, weights]];
      }
      // 一片都挨不着：就跟着那个顶点。
      found ??= [mesh, [nearest, nearest, nearest], new T.Vector3(1, 0, 0)];
    }
    if (stuck.size > 2000) stuck.clear();
    stuck.set(key, found);
    return found;
  }
  const posed = ([mesh, corners]: Corner): Vec3[] => corners.map((n) => mesh.localToWorld(mesh.getVertexPosition(n, new T.Vector3())));

  /* ---- 动画 ---- */

  const mixer: Mixer | null = gltf.animations.length > 0 ? new T.AnimationMixer(root) : null;
  function settle(): void {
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
  }

  return {
    table, model: modelOf(table), root, top, clips: gltf.animations, rest,
    leaves: [...all.values()].filter((part) => part.own.length > 0),
    part: (id) => all.get(id) ?? null,
    partOf: (mesh) => owners.get(mesh) ?? top,
    points: (part) => part.all.flatMap(outward),
    hits: (ray) => ray.intersectObjects(meshes, false),
    spot(part, { object: mesh, point, face, instanceId }) {
      if (mesh.isSkinnedMesh && face && skinned(part).includes(mesh)) {
        const corners = [face.a, face.b, face.c] as const;
        const now = corners.map((n) => mesh.localToWorld(mesh.getVertexPosition(n, new T.Vector3())));
        const weights = T.Triangle.getBarycoord(point, now[0]!, now[1]!, now[2]!, new T.Vector3()) ?? new T.Vector3(1, 0, 0);
        const still = corners.map((n) => raw(mesh, n));
        return { part: part.id, point: rounded(mix(still, weights)), normal: short(across(still)) };
      }
      const normal = face?.normal.clone();
      if (normal && mesh.isInstancedMesh && instanceId !== undefined) {
        mesh.getMatrixAt(instanceId, placed);
        normal.transformDirection(placed);
      }
      normal?.transformDirection(mesh.matrixWorld).transformDirection(part.obj.matrixWorld.clone().invert());
      return { part: part.id, point: rounded(part.obj.worldToLocal(point.clone())), ...(normal ? { normal: short(normal) } : {}) };
    },
    at(spot) {
      const part = all.get(spot.part);
      if (!part) return null;
      const on = skinned(part).length > 0 ? corner(spot) : null;
      return on ? mix(posed(on), on[2]) : part.obj.localToWorld(new T.Vector3(...spot.point));
    },
    facing(spot) {
      const part = all.get(spot.part);
      if (!part) return null;
      const on = skinned(part).length > 0 ? corner(spot) : null;
      const way = on ? across(posed(on)) : spot.normal && new T.Vector3(...spot.normal).transformDirection(part.obj.matrixWorld);
      return way && way.lengthSq() > 0.5 ? way : null;
    },
    choose(clip) {
      if (!mixer || !gltf.animations[clip]) return;
      mixer.stopAllAction();
      mixer.clipAction(gltf.animations[clip]).reset().play();
    },
    pose(time) {
      mixer?.setTime(time);
      settle();
    },
    stop() {
      rest();
      mixer?.stopAllAction();
      mixer?.uncacheRoot(root);
      for (const { source } of textures) source.data?.close?.();
      stuck.clear();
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
