// 白板改完比原来多出哪些毛病：两样压住了、东西跑出了分区（docs/runtime.md 第 4.4 节）。
// 试跑脚本（skills/board/scripts/try-proposal.mjs）和调整面板用这一份。不引 node: 模块，也不认是哪一头在问：
// `kit` 是改之前那块白板的 boardKit（proposal/kits/board.mjs），大小有量过的用量过的，没有就是它估的。

const json = JSON.stringify;
const pairOf = (...ids) => json(ids.sort());

/** 画出来占的地方：转过的元素取转过之后的外框。 */
export function extent(kit, id) {
  const box = kit.box(id);
  const element = kit.element(id);
  const radians = (((element.turn ?? 0) + (element.type === 'note' ? (element.tilt ?? 0) : 0)) * Math.PI) / 180;
  const [sin, cos] = [Math.abs(Math.sin(radians)), Math.abs(Math.cos(radians))];
  const w = box.w * cos + box.h * sin;
  const h = box.w * sin + box.h * cos;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
const outside = (frame, one) => Math.max(frame.x - one.x, frame.y - one.y, one.x + one.w - frame.x - frame.w, one.y + one.h - frame.y - frame.h);

/** 本来就有的重叠，和分区里本来整个装着的元素：之后只说多出来的。 */
export function troublesBefore(kit) {
  return {
    kit,
    pairs: new Set(kit.overlaps().map(({ a, b }) => pairOf(a, b))),
    sections: kit.ids('container').map((id) => {
      const frame = kit.box(id);
      return { id, inner: kit.members(id).filter((one) => outside(frame, extent(kit, one)) <= 0.5) };
    }),
  };
}

/**
 * 写上 `writes` 以后多出来的：[{ kind: 'out', at: [元素, 分区], by } 或 { kind: 'over', at: [下面的, 上面的], by }]，`by` 是出去、压进去多少，深的在前。
 * 出了分区又压着它的边的只说出了分区。分区长大把外面的东西吞进去也算压住了。
 */
export function troublesAfter({ kit, pairs, sections }, writes) {
  if (writes.length === 0) return [];
  const next = kit.after(writes);
  const out = [];
  for (const { id, inner } of sections) {
    if (!next.element(id)) continue;
    const frame = next.box(id);
    for (const one of inner) {
      const by = next.element(one) ? outside(frame, extent(next, one)) : 0;
      if (by > 0.5) out.push({ kind: 'out', at: [one, id], by });
    }
  }
  const gone = new Set(out.map(({ at }) => pairOf(...at)));
  // 在改动前的 kit 上查改动后的样子：这样才认得出是不是新吞进去的。
  const over = kit.overlaps(undefined, writes).filter(({ a, b }) => !pairs.has(pairOf(a, b)) && !gone.has(pairOf(a, b))).map(({ a, b, depth }) => ({ kind: 'over', at: [a, b], by: depth }));
  return [...out, ...over].sort((one, other) => other.by - one.by);
}

const known = new WeakMap(); // 改之前的那一份（大小变了也换一个对象）→ 它本来就有的毛病
/** `changes`（路径 → 写后的文档，null 是删掉）画在 `artifact` 上比原来多出哪些；`drawn`：画出来以后量的大小，编号 → 框。 */
export function boardTroubles(boardKit, artifact, changes, drawn = {}) {
  let before = known.get(artifact.docs);
  if (!before) known.set(artifact.docs, (before = troublesBefore(boardKit(artifact))));
  const kit = boardKit({ docs: artifact.docs, boxes: artifact.boxes, drawn });
  return troublesAfter({ ...before, kit }, Object.entries(changes).map(([path, data]) => (data === null ? { op: 'delete', path } : { op: 'set', path, data })));
}
