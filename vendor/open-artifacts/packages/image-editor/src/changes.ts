// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 采纳改了哪几处。一层里一项一项地记（`text.size`、`adjust.light`、`adjust.greens`、`at`……），不按整份文档：
 * 采纳以后人又挪了这一层，采纳的大小还在，不算退回去了；退回去也只退那几项。项 `''` 是整一层加上、去掉。
 * 哪些算一项，照模块按步撤销的那份分法（plugin/lib/image/items.mjs）：一种颜色的三个数是一项，圈是一项。
 * 面板那几根跟着停，另按数认：一项拆到一个个数，调色里没写的当 0。
 */
import type { LayersCode, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs } from '@openartifactsai/runtime';
import { writtenOver, type AdoptionOf, type Docs } from '@openartifactsai/editor-kit/proposals';
import { same } from './desk.ts';

/** `tone`：是调色里的一样，没写就是 0。 */
interface Pair { path: string; item: string; before: unknown; after: unknown; tone: boolean }
export interface PictureAdoption extends AdoptionOf { pairs: readonly Pair[] }

const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** 一项里的一个个数：`''` 是它自己就是一个数，别的是里头的名字（`saturation`、`feather`）。列表不拆。 */
const numbersIn = (value: unknown, under = ''): string[] => (plain(value) ? Object.entries(value).flatMap(([key, one]) => numbersIn(one, under ? `${under}.${key}` : key)) : [under]);
const within = (value: unknown, name: string): unknown => (name === '' ? value : name.split('.').reduce<unknown>((one, key) => (plain(one) ? one[key] : undefined), value));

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

/** `blankOf` 说没有的那一份当什么（plugin/lib/image/doc.mjs）：有这么一说的，没有它和一项都没有是一回事。 */
export function changesOf({ doc: { blankOf }, items: { itemsOf, putItem } }: Pick<LayersCode, 'doc' | 'items'>): Changes {
  const held = (docs: Docs, path: string): unknown => docs[path] ?? blankOf(path);
  const at = (docs: Docs, path: string, item: string): unknown => {
    const data = held(docs, path);
    return item === '' || data === undefined ? data : itemsOf(path, data).get(item);
  };
  const toned = (data: unknown, item: string): boolean => item.startsWith('adjust.') && (data as { adjust?: { type?: string } } | undefined)?.adjust?.type === 'tone';
  const pairsOf = (before: Docs, after: Docs): Pair[] => Object.keys(changesBetween(before, after)).flatMap((path) => {
    const [was, now] = [held(before, path), held(after, path)];
    if (was === undefined || now === undefined) return [{ path, item: '', before: was, after: now, tone: false }];
    const [one, two] = [itemsOf(path, was), itemsOf(path, now)];
    return [...new Set([...one.keys(), ...two.keys()])].map((item) => ({ path, item, before: one.get(item), after: two.get(item), tone: toned(now, item) })).filter((pair) => !same(pair.before, pair.after));
  });
  /** 一处改动拆到一个个数，只留变了的。`now` 照那时的文档读。 */
  const numbersOf = ({ path, item, before, after, tone }: Pair): { after: unknown; now(docs: Docs): unknown }[] => {
    const read = (value: unknown, name: string, zero = tone): unknown => within(value, name) ?? (zero ? 0 : undefined);
    return [...new Set([...numbersIn(before), ...numbersIn(after)])].filter((name) => name !== '' || (!plain(before) && !plain(after)))
      .map((name) => ({ name, was: read(before, name), after: read(after, name) }))
      .filter((one) => !same(one.was, one.after))
      .map(({ name, after: to }) => ({ after: to, now: (docs) => read(at(docs, path, item), name, toned(held(docs, path), item)) }));
  };
  return {
    ownChange: (own, before, after) => ({ version: own.version, inputs: own.inputs, pairs: pairsOf(before, after) }),
    adoptionOf(own, before, after, earlier) {
      const pairs = new Map(pairsOf(before, after).map((one) => [`${one.path} ${one.item}`, one]));
      for (const { path, item, before: first, tone } of earlier?.pairs ?? []) pairs.set(`${path} ${item}`, { path, item, before: first, after: at(after, path, item), tone });
      return { version: own.version, inputs: own.inputs, pairs: [...pairs.values()] };
    },
    stands: ({ pairs }, docs) => pairs.every(({ path, item, after }) => same(at(docs, path, item), after)),
    startOf({ pairs }, now) {
      const back: Record<string, unknown> = {};
      for (const { path, item, before } of pairs) {
        if (item === '') back[path] = before ?? null;
        else {
          const data = (back[path] ?? held(now.docs, path)) as object | null | undefined;
          if (data) back[path] = putItem(path, data, item, before);
        }
      }
      for (const path of Object.keys(back)) if (same(back[path], blankOf(path))) back[path] = null; // 退完才收成没有：中间退空了，后面几项接着空的算
      return { docs: writtenOver(now.docs, back as ProposalChanges), boxes: {} };
    },
    follow(proposal, { inputs, pairs }, docs) {
      const out: Record<string, unknown> = {};
      const numbers = pairs.filter(({ item }) => item !== '').flatMap(numbersOf);
      for (const control of proposal.controls) {
        const value = inputs[control.id];
        const hits = numbers.filter(({ after }) => same(after, value));
        if (value === undefined || hits.length !== 1 || proposal.controls.some(({ id }) => id !== control.id && same(inputs[id], value))) continue;
        const now = hits[0]!.now(docs);
        if (typeof now !== typeof value || Array.isArray(now)) continue;
        out[control.id] = 'min' in control ? Math.min(control.max, Math.max(control.min, now as number)) : now;
      }
      return out;
    },
  };
}
