// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 选着的几件：一列位置，锚是 `{ part, src }`，点出来的多带那一点。画面描线、清单亮哪几行、选中条写什么、报给助手的，
 * 读的都是这一列；加减经共用的 `picks`（`createPicks`），它从 `hand` 读写这里。
 */
import type { Place, PickAct, Picks } from '@openartifactsai/editor-kit';
import { modelOf, MODEL, stillPicked, type ModelCode, type Table } from './host.ts';
import { peek } from './remarks.ts';
import type { Hit } from './three.ts';
import type { Part, World } from './world.ts';

export interface Picked {
  /** 交给 `createRemarks` 的那一只手。 */
  readonly hand: { read(): readonly Place<string>[]; write(places: readonly Place<string>[]): void };
  /** 选着的是哪几件（表里没有的不算），先后照选的先后。 */
  parts(): string[];
  /** 这一件写成锚：点出来的带着那一点。 */
  anchor(world: World, part: Part, hit: Hit | null): string;
  /** 正好选着一件时的那一处。 */
  one(): Place<string> | null;
  /** 「多选」那一条中间放的几颗。 */
  acts(places: readonly Place<string>[]): readonly PickAct[];
  bigger(): void;
  smaller(): void;
  /** 这一件大一圈按过几次：有几颗可退。 */
  steps(): number;
  /** 换了文件：认得准的留下，认不准的放下。 */
  carry(before: Table, after: World): readonly Place<string>[];
  /** 换成选着这几件，都不带点。 */
  choose(parts: readonly string[]): void;
  clear(): void;
}

export function newPicked({ code, world, picks, changed, hand }: { code: ModelCode; world(): World | null; picks(): Picks<string>; changed(): void; /** 对选着的几件一起动手的那几颗。 */ hand(): readonly PickAct[] }): Picked {
  let chosen: readonly Place<string>[] = [];
  /** 大一圈按过的那几层，照这一处的编号记。 */
  const ups = new Map<string, string[]>();
  const partOf = (place: Place<string>): string => peek(place.anchor)!.part;
  const plain = (part: string, src: string): string => JSON.stringify({ part, src });
  const src = (): string => world()!.model.src.slice(0, 16);
  const write = (places: readonly Place<string>[]): void => {
    chosen = places;
    for (const id of ups.keys()) if (!places.some((one) => one.id === id)) ups.delete(id);
    changed();
  };
  const one = (): Place<string> | null => (chosen.length === 1 ? chosen[0]! : null);
  const chain = (): string[] => ups.get(one()?.id ?? '') ?? [];
  function bigger(): void {
    const place = one();
    const part = place && world()?.part(partOf(place));
    if (!place || !part?.up) return;
    const was = chain();
    if (picks().swap(place.id, plain(part.up.id, src())) === 'added') ups.set(place.id, [...was, part.id]);
    changed();
  }
  function smaller(): void {
    const place = one();
    const was = chain();
    const back = was.at(-1);
    if (!place || back === undefined) return;
    if (picks().swap(place.id, plain(back, src())) === 'added') ups.set(place.id, was.slice(0, -1));
    changed();
  }
  return {
    hand: { read: () => chosen, write },
    parts: () => chosen.map(partOf),
    anchor: (now, part, hit) => JSON.stringify({ ...(hit ? now.spot(part, hit) : { part: part.id }), src: now.model.src.slice(0, 16) }),
    one,
    acts(places) {
      const part = places.length === 1 ? world()?.part(partOf(places[0]!)) : undefined;
      const ladder = places.length !== 1 ? [] : [...(part?.up ? [{ id: 'bigger', label: '大一圈', run: bigger }] : []), ...(chain().length > 0 ? [{ id: 'smaller', label: '小一圈', run: smaller }] : [])];
      return [...ladder, ...hand()];
    },
    bigger, smaller,
    steps: () => chain().length,
    carry(before, after) {
      ups.clear();
      return chosen.flatMap((place) => {
        const said = peek(place.anchor)!;
        const to = stillPicked(code, said.part, before, after.table);
        if (to === null || !after.part(to)) return [];
        // 认准的那一件：点留不留照跟批注的同一个函数。
        const moved = code.places.follow(said, { path: MODEL, before: modelOf(before), after: after.model, documents: { before, after: after.table } }).location;
        return [{ ...place, anchor: JSON.stringify(moved.sure === undefined && moved.part === to ? moved : { part: to, src: after.model.src.slice(0, 16) }) }];
      });
    },
    choose(parts) {
      ups.clear();
      picks().pick(parts.map((part) => plain(part, src())));
    },
    clear() {
      ups.clear();
      write([]);
    },
  };
}
