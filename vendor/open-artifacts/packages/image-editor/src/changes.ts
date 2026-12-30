// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 采纳改了哪几处。一层里一项一项地记（`text.size`、`adjust.light`、`at`……），不按整份文档：
 * 采纳以后人又挪了这一层，采纳的大小还在，不算退回去了；退回去也只退那几项。项 `''` 是整一层加上、去掉。
 */
import type { LayersCode, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs } from '@openartifactsai/runtime';
import { writtenOver, type AdoptionOf, type Docs } from '@openartifactsai/editor-kit/proposals';
import { itemOf, same, withValues } from './desk.ts';

interface Pair { path: string; item: string; before: unknown; after: unknown }
export interface PictureAdoption extends AdoptionOf { pairs: readonly Pair[] }

const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
function itemsOf(data: unknown, under = ''): string[] {
  return plain(data) ? Object.entries(data).flatMap(([key, value]) => itemsOf(value, under ? `${under}.${key}` : key)) : [under];
}

/** `before` 到 `after` 要写的；一样的不在里面。 */
export function changesBetween(before: Docs, after: Docs): ProposalChanges {
  const changes: Record<string, ProposalChanges[string]> = {};
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) if (!same(before[path], after[path])) changes[path] = (after[path] ?? null) as ProposalChanges[string];
  return changes;
}

export interface Changes {
  ownChange(own: AdoptionOf, before: Docs, after: Docs): PictureAdoption;
  /** 连着采纳几次的，退回去要退到第一次之前：`earlier` 是它停在上面的那一次。 */
  adoptionOf(own: AdoptionOf, before: Docs, after: Docs, earlier: PictureAdoption | undefined): PictureAdoption;
  /** 它改的那几处现在还是它改成的。 */
  stands(adoption: PictureAdoption, docs: Docs): boolean;
  startOf(adoption: PictureAdoption, now: ProposalArtifact): ProposalArtifact;
  /**
   * 采纳以后，人在「这一层」里又拨了、助手又改了：面板照那一处现在的数停，不跳回去。
   * 只认说得准的：控件采纳时的取值，正好是它改成的那几处里唯一的一处。
   */
  follow(proposal: Proposal, adoption: PictureAdoption, docs: Docs): ProposalInputs;
}

/** `blankOf` 说没有的那一份当什么（plugin/lib/image/doc.mjs）。有这么一说的，没有它和一项都没有是一回事，头一级每个键就是整个一项：和模块按步撤销的分法一样。 */
export function changesOf(blankOf: LayersCode['doc']['blankOf']): Changes {
  const partsOf = (path: string, data: unknown): string[] => (blankOf(path) ? Object.keys(data as object) : itemsOf(data));
  const held = (docs: Docs, path: string): unknown => docs[path] ?? blankOf(path);
  const at = (docs: Docs, path: string, item: string): unknown => {
    const data = held(docs, path);
    return item === '' || data === undefined ? data : itemOf(data as object, item);
  };
  const pairsOf = (before: Docs, after: Docs): Pair[] => Object.keys(changesBetween(before, after)).flatMap((path) => {
    const [was, now] = [held(before, path), held(after, path)];
    if (was === undefined || now === undefined) return [{ path, item: '', before: was, after: now }];
    return [...new Set([...partsOf(path, was), ...partsOf(path, now)])].map((item) => ({ path, item, before: at(before, path, item), after: at(after, path, item) })).filter((one) => !same(one.before, one.after));
  });
  return {
    ownChange: (own, before, after) => ({ version: own.version, inputs: own.inputs, pairs: pairsOf(before, after) }),
    adoptionOf(own, before, after, earlier) {
      const pairs = new Map(pairsOf(before, after).map((one) => [`${one.path} ${one.item}`, one]));
      for (const { path, item, before: first } of earlier?.pairs ?? []) pairs.set(`${path} ${item}`, { path, item, before: first, after: at(after, path, item) });
      return { version: own.version, inputs: own.inputs, pairs: [...pairs.values()] };
    },
    stands: ({ pairs }, docs) => pairs.every(({ path, item, after }) => same(at(docs, path, item), after)),
    startOf({ pairs }, now) {
      const back: Record<string, unknown> = {};
      for (const { path, item, before } of pairs) {
        if (item === '') back[path] = before ?? null;
        else {
          const data = (back[path] ?? held(now.docs, path)) as object | null | undefined;
          if (data) back[path] = withValues(data, { [item]: before ?? null });
        }
      }
      for (const path of Object.keys(back)) if (same(back[path], blankOf(path))) back[path] = null; // 退完才收成没有：中间退空了，后面几项接着空的算
      return { docs: writtenOver(now.docs, back as ProposalChanges), boxes: {} };
    },
    follow(proposal, { inputs, pairs }, docs) {
      const out: Record<string, unknown> = {};
      for (const control of proposal.controls) {
        const value = inputs[control.id];
        const hits = pairs.filter(({ item, after }) => item !== '' && same(after, value));
        if (value === undefined || hits.length !== 1 || proposal.controls.some(({ id }) => id !== control.id && same(inputs[id], value))) continue;
        const now = at(docs, hits[0]!.path, hits[0]!.item);
        if (typeof now !== typeof value || Array.isArray(now)) continue;
        out[control.id] = 'min' in control ? Math.min(control.max, Math.max(control.min, now as number)) : now;
      }
      return out;
    },
  };
}
