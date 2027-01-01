// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 把「改的」穿到打开了的对象树上。画面和写出的文件用的是同一个数：挪、转、改大小照 `placeIn` 说的，在那个节点外面套一层组；
 * 换色照「这一件的第几种料」克隆一份，原来的不动。没有改动的件什么都不套，改动没了就拆掉。
 */
import type { ModelEdits } from '@openartifactsai/runtime';
import { MODEL, type ModelCode, type PartData, type Table } from './host.ts';
import type { Gltf, Mat4, Material, Mesh, Obj, Three } from './three.ts';

export type Edits = ReadonlyMap<string, ModelEdits>;
type Paint = NonNullable<ModelEdits['paint']>[string];

export interface Worn {
  /** 换成穿着这些。放不回文件的（`placeIn` 抛的）一样都不换，原样抛。 */
  put(edits: Edits): void;
  /** 这一件的上面此刻比原件静止时多出来的摆法，模型坐标里；动画摆着的也算。 */
  above(part: string): Mat4;
  /** 这一件连着它上面的，此刻比原件静止时多出来的摆法，模型坐标里：上面几层、改动、它自己的动画都在里头。 */
  since(part: string): Mat4;
  /** 原件里的一个对象静止时在哪。 */
  still(one: Obj): Mat4;
  /** 整个模型那一下；没有是 `null`。 */
  whole(): Mat4 | null;
  /** 换色用的那几份和它们替下的原来那几份：显卡里的一起放掉。 */
  materials(): Material[];
}

/** 一件自己的一片：哪一片网格、用的是这一件的第几种料。 */
export interface Piece { mesh: Mesh; slot: number }

export function newWorn(T: Three, { code, json, facts, gltf, nodes, pieces, meshes }: {
  code: ModelCode; json: unknown; facts: Table; gltf: Gltf;
  /** 第几个节点是哪个对象。 */
  nodes: ReadonlyMap<number, Obj>;
  /** 一件自己的几片。 */
  pieces(part: string): readonly Piece[];
  /** 一件连底下各件的每片网格。 */
  meshes(part: string): readonly Mesh[];
}): Worn {
  const { edit } = code;
  const root = gltf.scene;
  /** 原件静止时各个对象摆在哪。套上去的组不在里头。 */
  const rest = new Map<Obj, Mat4>();
  root.traverse((one) => rest.set(one, one.matrixWorld.clone()));

  /* ---- 摆法 ---- */

  const groups = new Map<string, { group: Obj; of: string }>();
  const places = new Map<string, number | null>();
  const sign = ({ move, rotate, scale }: ModelEdits): string => (move || rotate || scale !== undefined ? JSON.stringify([move, rotate, scale]) : '');
  const withEdits = (part: string, edits: ModelEdits): Table => new Map(facts).set(part, { ...facts.get(part)!, ...edits });
  /** `inside` 里的都搬进一个新组，组站在头一个原来的位置上。 */
  function wrap(parent: Obj, inside: Obj[]): Obj {
    const group = new T.Group();
    group.matrixAutoUpdate = false;
    const at = parent.children.indexOf(inside[0]!);
    parent.children.splice(at, inside.length, group);
    group.parent = parent;
    group.children.push(...inside);
    for (const one of inside) one.parent = group;
    return group;
  }
  function unwrap(group: Obj): void {
    const parent = group.parent!;
    parent.children.splice(parent.children.indexOf(group), 1, ...group.children);
    for (const one of group.children) one.parent = parent;
    group.children.length = 0;
    group.parent = null;
  }
  function arrange(edits: Edits): void {
    // 先都算好：有一件放不回去就一件都不动。
    const next = new Map<string, { of: string; at: number | null; matrix: number[] }>();
    for (const [part, one] of edits) {
      const of = sign(one);
      if (of === '' || groups.get(part)?.of === of) continue;
      const { move, rotate, scale } = one;
      const placed = edit.placeIn(json, withEdits(part, { ...(move ? { move } : {}), ...(rotate ? { rotate } : {}), ...(scale === undefined ? {} : { scale }) }), part);
      if (placed) next.set(part, { of, ...placed });
    }
    for (const [part, { group }] of groups) {
      if (next.has(part) || (edits.has(part) && groups.get(part)!.of === sign(edits.get(part)!))) continue;
      unwrap(group);
      groups.delete(part);
    }
    for (const [part, { of, at, matrix }] of next) {
      // 整个模型挪的那个节点不会同时是别的哪一件的：只有一个根时那个根就归它，几个根时套在所有根的外面。
      const group = groups.get(part)?.group ?? (at === null ? wrap(root, [...root.children]) : wrap(nodes.get(at)!.parent!, [nodes.get(at)!]));
      group.matrix.fromArray(matrix);
      groups.set(part, { group, of });
    }
  }
  /** 这一件最上面那个节点：问 `placeIn` 它挪一下动的是谁。单挪不了的照样抛。 */
  function topOf(part: string): number | null {
    if (!places.has(part)) places.set(part, edit.placeIn(json, withEdits(part, { move: [edit.sizeOf(facts.get(MODEL) as never) || 1, 0, 0] }), part)!.at);
    return places.get(part)!;
  }

  /** 这个对象此刻比原件静止时多出来的摆法。静止时缩成零、压成一片的除不回去：算它上一层的，只少了它自己的动画。 */
  function more(one: Obj): Mat4 {
    for (let at = one; ; at = at.parent!) {
      let base = at; // 套上去的组原件里没有，静止时就是它的上一层
      while (!rest.has(base)) base = base.parent!;
      const still = rest.get(base)!;
      if (still.determinant() !== 0) return at.matrixWorld.clone().multiply(still.clone().invert());
    }
  }
  /**
   * 一件跟着哪个对象走：它的网格都挂在底下的、最低的那个。外面套着空壳、动画在里头的，也跟得上。
   * 连着骨骼的网格不跟节点走：单挪不了的看它跟着谁挪，里头有骨架的看那一件本身。
   */
  const holders = new Map<string, Obj>();
  function holderOf(part: string): Obj {
    const known = holders.get(part);
    if (known) return known;
    const { carrier } = facts.get(part) as PartData;
    const all = meshes(part);
    let found: Obj;
    if (carrier !== undefined) found = holderOf(carrier === null ? MODEL : `parts/${carrier}`);
    else if (all.some((mesh) => mesh.isSkinnedMesh)) found = part === MODEL ? root : nodes.get(Number(part.slice('parts/'.length)))!;
    else {
      const lines = all.map((mesh) => {
        const line: Obj[] = [];
        for (let at: Obj | null = mesh; at; at = at.parent) if (rest.has(at)) line.unshift(at);
        return line;
      });
      found = (lines[0] ?? []).filter((one, n) => lines.every((line) => line[n] === one)).at(-1) ?? root;
    }
    holders.set(part, found);
    return found;
  }

  /* ---- 料 ---- */

  const dyed = new Map<Mesh, { was: Material; of: string; now: Material }>();
  const made = new Map<string, Material>();
  function dress(was: Material, paint: Paint): Material {
    const now = was.clone();
    if (paint.color !== undefined) (now.color as { set(c: string): unknown } | undefined)?.set(paint.color);
    if (paint.rough !== undefined && 'roughness' in now) now.roughness = paint.rough;
    if (paint.metal !== undefined && 'metalness' in now) now.metalness = paint.metal;
    if (paint.plain) [now.map, now.vertexColors] = [null, false];
    return now;
  }
  function dye(edits: Edits): void {
    const want = new Map<Mesh, { key: string; paint: Paint }>();
    for (const [part, { paint }] of edits) {
      if (!paint) continue;
      for (const { mesh, slot } of pieces(part)) {
        const one = paint[slot];
        if (one) want.set(mesh, { key: JSON.stringify(one), paint: one });
      }
    }
    const used = new Set<Material>();
    for (const mesh of new Set([...dyed.keys(), ...want.keys()])) {
      const had = dyed.get(mesh);
      const was = had?.was ?? (mesh.material as Material);
      const one = want.get(mesh);
      if (!one) {
        mesh.material = was;
        dyed.delete(mesh);
        continue;
      }
      const of = `${was.uuid} ${one.key}`;
      if (!made.has(of)) made.set(of, dress(was, one.paint));
      const now = made.get(of)!;
      used.add(now);
      mesh.material = now;
      dyed.set(mesh, { was, of, now });
    }
    for (const [key, one] of made) if (!used.has(one)) {
      one.dispose();
      made.delete(key);
    }
  }

  return {
    put(edits) {
      arrange(edits);
      dye(edits);
      root.updateMatrixWorld(true);
    },
    above(part) {
      const at = part === MODEL ? null : topOf(part);
      return at === null ? new T.Matrix4() : more((groups.get(part)?.group ?? nodes.get(at)!).parent!);
    },
    still: (one) => rest.get(one)!,
    since(part) {
      const one = holderOf(part);
      // 整个模型那一下套在场景底下，场景自己不动。
      return more(one === root ? groups.get(MODEL)?.group ?? root : one);
    },
    whole: () => groups.get(MODEL)?.group.matrix ?? null,
    materials: () => [...new Set([...dyed.values()].flatMap(({ was, now }) => [was, now]))],
  };
}
