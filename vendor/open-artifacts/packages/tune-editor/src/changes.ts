// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 采纳改了哪几个参数。一个参数一个文档，值不会只变一半，所以记「哪几个、原来是什么、改成什么」就够。
 * `undefined`：那时没有这个参数。
 */
import type { ProposalArtifact, ProposalChanges } from '@openartifactsai/runtime';
import { writtenOver, type AdoptionOf, type Docs } from '@openartifactsai/editor-kit/proposals';

type Value = unknown;
export interface TuneAdoption extends AdoptionOf {
  pairs: ReadonlyMap<string, readonly [before: Value, after: Value]>;
}

export const valueAt = (docs: Docs, path: string): Value => (docs[path] as { value?: unknown } | undefined)?.value;

/** `before` 到 `after` 要写的；一样的不在里面。 */
export function changesBetween(before: Docs, after: Docs): ProposalChanges {
  const changes: Record<string, ProposalChanges[string]> = {};
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (valueAt(before, path) !== valueAt(after, path)) changes[path] = (after[path] ?? null) as ProposalChanges[string];
  }
  return changes;
}

const pairsOf = (before: Docs, after: Docs): Map<string, readonly [Value, Value]> =>
  new Map(Object.keys(changesBetween(before, after)).map((path) => [path, [valueAt(before, path), valueAt(after, path)] as const]));

export const ownChange = (own: AdoptionOf, before: Docs, after: Docs): TuneAdoption => ({ version: own.version, inputs: own.inputs, pairs: pairsOf(before, after) });

/** 连着采纳几次的，退回去要退到第一次之前：`earlier` 是它停在上面的那一次。 */
export function adoptionOf(own: AdoptionOf, before: Docs, after: Docs, earlier: TuneAdoption | undefined): TuneAdoption {
  const pairs = pairsOf(before, after);
  for (const [path, [first]] of earlier?.pairs ?? []) pairs.set(path, [first, valueAt(after, path)]);
  return { version: own.version, inputs: own.inputs, pairs };
}

/** 它改的那几个现在还是它改成的。 */
export const stands = ({ pairs }: TuneAdoption, docs: Docs): boolean => [...pairs].every(([path, [, after]]) => valueAt(docs, path) === after);

export function startOf({ pairs }: TuneAdoption, now: ProposalArtifact): ProposalArtifact {
  const back = Object.fromEntries([...pairs].map(([path, [before]]) => [path, before === undefined ? null : { value: before }]));
  return { docs: writtenOver(now.docs, back as ProposalChanges), boxes: {} };
}
