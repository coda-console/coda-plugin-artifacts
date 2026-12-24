// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看着效果时人拖了几样：记下拖之前、放下之后**画着**的样子，算效果时放进 `artifact.arranged`（`docs/runtime.md` 4.2），
 * 面板按新的位置排，拖开的不弹回去。只在拖的那几样还在放下的地方时带上。纯数据，单测直接测。
 */
import type { ProposalArtifact } from '@openartifactsai/runtime';

type Box = { x: number; y: number; w: number; h: number };
export type Boxes = Readonly<Record<string, Box>>;
type Places = Readonly<Record<string, { x: number; y: number }>>;

export interface Arrangement {
  before: Boxes;
  after: Boxes;
  /** 拖的那几样认得的地方：放下的；采纳挪过它们的话还有采纳以后的（撤销采纳回到前一个）。整组对得上一处才作数。 */
  places: readonly Places[];
}

/** 一样东西在文件里的位置和大小。箭头没有。 */
type Placed = { x?: unknown; y?: unknown; w?: unknown; h?: unknown; turn?: unknown };

/**
 * 按下到抬手之间挪了哪几样（大小、角度没变、位置变了）。`selected` 一样都不在里面就不算人拖的：那是别处的改动进来了。
 */
export function droppedOf(before: ReadonlyMap<string, Placed>, now: ReadonlyMap<string, Placed>, selected: Iterable<string>): Places | null {
  const moved: Record<string, { x: number; y: number }> = {};
  for (const [id, is] of now) {
    const was = before.get(id);
    if (!was || typeof is.x !== 'number' || typeof is.y !== 'number' || (was.x === is.x && was.y === is.y)) continue;
    if (was.w !== is.w || was.h !== is.h || was.turn !== is.turn) continue;
    moved[id] = { x: is.x, y: is.y };
  }
  for (const id of selected) if (Object.hasOwn(moved, id)) return moved;
  return null;
}

const at = (places: Places, docs: ProposalArtifact['docs']): boolean =>
  Object.entries(places).every(([id, { x, y }]) => {
    const doc = docs[`elements/${id}`] as Placed | undefined;
    return doc !== undefined && doc.x === x && doc.y === y;
  });

/** 现在这份内容里拖的那几样各在哪（有一样没了就 `null`）。 */
export function placesIn(ids: Iterable<string>, docs: ProposalArtifact['docs']): Places | null {
  const found: Record<string, { x: number; y: number }> = {};
  for (const id of ids) {
    const doc = docs[`elements/${id}`] as Placed | undefined;
    if (!doc || typeof doc.x !== 'number' || typeof doc.y !== 'number') return null;
    found[id] = { x: doc.x, y: doc.y };
  }
  return found;
}

/** 同样的两份回答同一个对象：内容对象换了，沙箱要重新装入，面板也当内容变了。 */
const made = new WeakMap<ProposalArtifact, WeakMap<Arrangement, ProposalArtifact>>();

export function arrangedOn(artifact: ProposalArtifact, arrangement: Arrangement | undefined): ProposalArtifact {
  if (!arrangement || !arrangement.places.some((places) => at(places, artifact.docs))) return artifact;
  let by = made.get(artifact);
  if (!by) made.set(artifact, (by = new WeakMap()));
  let next = by.get(arrangement);
  if (!next) by.set(arrangement, (next = { ...artifact, arranged: { before: arrangement.before, after: arrangement.after } }));
  return next;
}
