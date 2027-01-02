// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 采纳改了哪几处。一份文档里一项一项地记，不按整份：采纳以后人又动了同一份的别的项，采纳的那几项还在，不算退回去了；
 * 退回去也只退那几项。项 `''` 是整份加上、去掉。哪些算一项由格式说，和它按步撤销的是同一份分法。
 * 面板那几根跟着停，另按数认：一项拆到一个个数。
 */
import type { Proposal, ProposalArtifact, ProposalChanges, ProposalInputs } from '@openartifactsai/runtime';
import { writtenOver, type AdoptionOf, type Docs } from '../proposals.ts';
import { same } from './same.ts';

/** 一份文档怎么切，格式交的。 */
export interface ItemCode {
  /** 有哪几项：项 → 值。`''` 只许指整份（整份就是一项的，值是它自己）；两份都在时不该变，变了就当整份换了。 */
  itemsOf(path: string, data: unknown): ReadonlyMap<string, unknown>;
  /** 换掉一项，回新的一份；`undefined` 是去掉这一项。 */
  putItem(path: string, data: unknown, item: string, value: unknown): unknown;
  /** 没有的那一份当什么：有这么一说的，没有它和一项都没有是一回事。不给就是没有就是没有。 */
  blankOf?(path: string): Readonly<Record<string, unknown>> | undefined;
  /** 这一项里没写的数当不当 0。不给就是不当。 */
  zero?(data: unknown, item: string): boolean;
}

/** `zero`：没写就是 0。 */
export interface ItemPair { path: string; item: string; before: unknown; after: unknown; zero: boolean }
export interface ItemAdoption extends AdoptionOf { pairs: readonly ItemPair[] }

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

/** `docs` 盖上 `changes` 以后的样子；原来那份不动。 */
export function docsOver<D>(docs: ReadonlyMap<string, D>, changes: ProposalChanges): ReadonlyMap<string, D> {
  const next = new Map(docs);
  for (const [path, data] of Object.entries(changes)) data === null ? next.delete(path) : next.set(path, data as D);
  return next;
}

/** 采纳改了哪几处怎么记、怎么认、怎么退。切得成项的由 {@link changesOf} 答；有自己一套退法的格式自己给。 */
export interface AdoptionCode<A extends AdoptionOf> {
  ownChange(own: AdoptionOf, before: Docs, after: Docs): A;
  /** 连着采纳几次的，退回去要退到第一次之前：`earlier` 是它停在上面的那一次。 */
  adoptionOf(own: AdoptionOf, before: Docs, after: Docs, earlier: A | undefined): A;
  /** 它改的那几处现在还是它改成的。 */
  stands(adoption: A, docs: Docs): boolean;
  /** 现在的样子退掉它；退不掉的照现在的样子起。 */
  startOf(adoption: A, now: ProposalArtifact): ProposalArtifact;
  /** 采纳以后面板照内容现在的样子停在哪。不给就停在采纳时的取值上。 */
  follow?(proposal: Proposal, adoption: A, docs: Docs): ProposalInputs;
  /** 它改到哪几份文档，拿去说「这块面板动的是哪几样」。不给就只认批注说着的那几样。 */
  touched?(adoption: A): readonly string[];
}
export interface Changes extends AdoptionCode<ItemAdoption> {
  /**
   * 采纳以后，人自己又拨了、助手又改了：面板照那一处现在的数停，不跳回去。
   * 只认说得准的：控件采纳时的取值，正好是它改成的那几处里唯一的一处。
   */
  follow(proposal: Proposal, adoption: ItemAdoption, docs: Docs): ProposalInputs;
  touched(adoption: ItemAdoption): readonly string[];
}

export function changesOf({ itemsOf, putItem, blankOf = () => undefined, zero = () => false }: ItemCode): Changes {
  const held = (docs: Docs, path: string): unknown => docs[path] ?? blankOf(path);
  const at = (docs: Docs, path: string, item: string): unknown => {
    const data = held(docs, path);
    return item === '' || data === undefined ? data : itemsOf(path, data).get(item);
  };
  const pairsOf = (before: Docs, after: Docs): ItemPair[] => Object.keys(changesBetween(before, after)).flatMap((path) => {
    const [was, now] = [held(before, path), held(after, path)];
    if (was === undefined || now === undefined) return [{ path, item: '', before: was, after: now, zero: false }];
    const [one, two] = [itemsOf(path, was), itemsOf(path, now)];
    return [...new Set([...one.keys(), ...two.keys()])].map((item) => ({ path, item, before: one.get(item), after: two.get(item), zero: zero(now, item) })).filter((pair) => !same(pair.before, pair.after));
  });
  /** 一处改动拆到一个个数，只留变了的。`now` 照那时的文档读。 */
  const numbersOf = ({ path, item, before, after, zero: blank }: ItemPair): { after: unknown; now(docs: Docs): unknown }[] => {
    const read = (value: unknown, name: string, empty = blank): unknown => within(value, name) ?? (empty ? 0 : undefined);
    return [...new Set([...numbersIn(before), ...numbersIn(after)])].filter((name) => name !== '' || (!plain(before) && !plain(after)))
      .map((name) => ({ name, was: read(before, name), after: read(after, name) }))
      .filter((one) => !same(one.was, one.after))
      .map(({ name, after: to }) => ({ after: to, now: (docs) => read(at(docs, path, item), name, zero(held(docs, path), item)) }));
  };
  return {
    ownChange: (own, before, after) => ({ version: own.version, inputs: own.inputs, pairs: pairsOf(before, after) }),
    adoptionOf(own, before, after, earlier) {
      const pairs = new Map(pairsOf(before, after).map((one) => [`${one.path} ${one.item}`, one]));
      for (const { path, item, before: first, zero: blank } of earlier?.pairs ?? []) pairs.set(`${path} ${item}`, { path, item, before: first, after: at(after, path, item), zero: blank });
      return { version: own.version, inputs: own.inputs, pairs: [...pairs.values()] };
    },
    stands: ({ pairs }, docs) => pairs.every(({ path, item, after }) => same(at(docs, path, item), after)),
    startOf({ pairs }, now) {
      const back: Record<string, unknown> = {};
      for (const { path, item, before } of pairs) {
        if (item === '') back[path] = before ?? null;
        else {
          const data = back[path] ?? held(now.docs, path);
          if (data) back[path] = putItem(path, data, item, before);
        }
      }
      for (const path of Object.keys(back)) if (same(back[path], blankOf(path))) back[path] = null; // 退完才收成没有：中间退空了，后面几项接着空的算
      return { docs: writtenOver(now.docs, back as ProposalChanges), boxes: {} };
    },
    touched: ({ pairs }) => pairs.map(({ path }) => path),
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
